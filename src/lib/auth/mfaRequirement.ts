/**
 * The admin two-factor gate as a pure rule, kept dependency free so it can be
 * unit tested without a database: what an admin still owes before admin
 * access opens, or null when clear.
 *  - "enroll": no MFA on the account yet. Enrollment is mandatory, not optional.
 *  - "verify": MFA is on the account, but this session has not passed the challenge.
 */
export function mfaRequirement(
  user: { role: string; mfaEnabled: boolean },
  sessionMfaVerified: boolean,
): "enroll" | "verify" | null {
  if (user.role !== "admin") return null;
  if (!user.mfaEnabled) return "enroll";
  if (!sessionMfaVerified) return "verify";
  return null;
}
