import type { NextApiResponse } from "next";
import { users } from "../db";
import { badRequest, forbidden } from "../api/errors";
import { decrypt, encrypt } from "../security/crypto";
import { audit } from "../security/audit";
import { setSessionCookie } from "./session";
import {
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  matchBackupCode,
  otpauthUri,
  verifyTotp,
} from "./totp";
import type { User } from "../../generated/prisma/client";

/**
 * Admin two-factor authentication (TOTP), required for role=admin.
 *
 * The privacy policy states "admins must use two-factor authentication"; this
 * module makes that true in enforcement, not just on paper:
 *  - An admin with no enrollment is gated out of every admin route and page
 *    (see requireRole in guards.ts and requirePageAuth in ssr.ts) until they
 *    enroll here.
 *  - An enrolled admin's password login starts an unverified session; the
 *    challenge below must pass before the session cookie is re-issued with
 *    the MFA flag set.
 *
 * Secrets are AES-256-GCM encrypted at rest (field-bound AAD), backup codes
 * are stored only as SHA-256 hashes and are single use, and the last accepted
 * TOTP step is persisted so a code cannot be replayed.
 */

const SECRET_FIELD = "user.mfaSecret";
const PENDING_FIELD = "user.mfaPendingSecret";

function assertAdmin(user: User) {
  if (user.role !== "admin") throw forbidden("Two-factor authentication is required for admin accounts only.");
}

export { mfaRequirement } from "./mfaRequirement";

/**
 * Starts (or restarts) enrollment: a fresh secret is stored, encrypted, as
 * PENDING only. It does not enable MFA and is never usable for the login
 * challenge until confirmEnrollment proves the admin can generate codes.
 */
export async function startEnrollment(user: User, ip: string) {
  assertAdmin(user);
  const secret = generateTotpSecret();
  await users.setMfa(user.id, { mfaPendingSecretEnc: encrypt(secret, PENDING_FIELD) });
  await audit("auth.mfa_enrollment_started", { actorUserId: user.id, targetType: "User", targetId: user.id, ip });
  return { secret, otpauthUri: otpauthUri(secret, user.email) };
}

/**
 * Confirms enrollment with a code from the pending secret. On success the
 * pending secret becomes the active secret, MFA is enabled, single-use backup
 * codes are generated (plaintext returned exactly once), the matched step is
 * recorded against replay, and this session is re-issued as MFA verified:
 * proving possession at enrollment IS the challenge for this session.
 */
export async function confirmEnrollment(user: User, code: string, ip: string, res: NextApiResponse) {
  assertAdmin(user);
  if (!user.mfaPendingSecretEnc) {
    throw badRequest("No enrollment is in progress. Start setup first.", [{ path: "code", message: "Start setup first" }]);
  }
  const secret = decrypt(user.mfaPendingSecretEnc, PENDING_FIELD);
  const step = verifyTotp(secret, code, { lastStep: null });
  if (step === null) {
    await audit("auth.mfa_failed", { actorUserId: user.id, targetType: "User", targetId: user.id, ip, meta: { stage: "enroll_confirm" } });
    throw badRequest("That code did not match. Check the time on your authenticator app and try again.", [
      { path: "code", message: "Code did not match" },
    ]);
  }
  const backupCodes = generateBackupCodes();
  const updated = await users.setMfa(user.id, {
    mfaEnabled: true,
    mfaSecretEnc: encrypt(secret, SECRET_FIELD),
    mfaPendingSecretEnc: null,
    mfaBackupCodeHashes: backupCodes.map(hashBackupCode),
    mfaLastStep: step,
  });
  await audit("auth.mfa_enabled", { actorUserId: user.id, targetType: "User", targetId: user.id, ip });
  await setSessionCookie(res, updated.id, updated.role, updated.sessionVersion, { mfaVerified: true });
  return { backupCodes };
}

/**
 * The login challenge for an enrolled admin: a current TOTP code, or a
 * single-use backup code. On success the session cookie is re-issued with
 * the MFA flag set, which is what opens the admin routes and pages.
 */
export async function verifyChallenge(user: User, code: string, ip: string, res: NextApiResponse) {
  assertAdmin(user);
  if (!user.mfaEnabled || !user.mfaSecretEnc) {
    throw badRequest("Two-factor authentication is not set up yet. Complete enrollment first.", [
      { path: "code", message: "Enrollment required first" },
    ]);
  }

  const backupIndex = matchBackupCode(user.mfaBackupCodeHashes, code);
  if (backupIndex >= 0) {
    const remaining = user.mfaBackupCodeHashes.filter((_hash: string, i: number) => i !== backupIndex);
    const updated = await users.setMfa(user.id, { mfaBackupCodeHashes: remaining });
    await audit("auth.mfa_backup_code_used", {
      actorUserId: user.id,
      targetType: "User",
      targetId: user.id,
      ip,
      meta: { backupCodesRemaining: remaining.length },
    });
    await setSessionCookie(res, updated.id, updated.role, updated.sessionVersion, { mfaVerified: true });
    return updated;
  }

  const secret = decrypt(user.mfaSecretEnc, SECRET_FIELD);
  const step = verifyTotp(secret, code, { lastStep: user.mfaLastStep });
  if (step === null) {
    await audit("auth.mfa_failed", { actorUserId: user.id, targetType: "User", targetId: user.id, ip, meta: { stage: "challenge" } });
    throw badRequest("That code did not match. Codes change every 30 seconds; try the current one.", [
      { path: "code", message: "Code did not match" },
    ]);
  }
  const updated = await users.setMfa(user.id, { mfaLastStep: step });
  await audit("auth.mfa_verified", { actorUserId: user.id, targetType: "User", targetId: user.id, ip });
  await setSessionCookie(res, updated.id, updated.role, updated.sessionVersion, { mfaVerified: true });
  return updated;
}

/**
 * Disables MFA for the admin's own account. The caller (API route) must
 * already hold an MFA verified session, and a current code is required again
 * here. Enforcement is not weakened: the account is immediately gated back
 * to enrollment before any admin access (see mfaRequirement).
 */
export async function disableMfa(user: User, code: string, ip: string, res: NextApiResponse) {
  assertAdmin(user);
  if (!user.mfaEnabled || !user.mfaSecretEnc) throw badRequest("Two-factor authentication is not enabled on this account.");
  const secret = decrypt(user.mfaSecretEnc, SECRET_FIELD);
  const step = verifyTotp(secret, code, { lastStep: user.mfaLastStep });
  if (step === null) {
    await audit("auth.mfa_failed", { actorUserId: user.id, targetType: "User", targetId: user.id, ip, meta: { stage: "disable" } });
    throw badRequest("That code did not match.", [{ path: "code", message: "Code did not match" }]);
  }
  const updated = await users.setMfa(user.id, {
    mfaEnabled: false,
    mfaSecretEnc: null,
    mfaPendingSecretEnc: null,
    mfaBackupCodeHashes: [],
    mfaLastStep: null,
  });
  await audit("auth.mfa_disabled", { actorUserId: user.id, targetType: "User", targetId: user.id, ip });
  await setSessionCookie(res, updated.id, updated.role, updated.sessionVersion, { mfaVerified: false });
  return updated;
}
