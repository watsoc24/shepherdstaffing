import crypto from "node:crypto";
import { sha256, timingSafeEqual } from "../security/crypto";

/**
 * RFC 6238 TOTP (HMAC-SHA1, 30-second step, 6 digits), implemented on Node
 * crypto so admin two-factor needs no new dependency. Secrets are base32
 * (RFC 4648, no padding), 160 bits, the size authenticator apps expect.
 * Secrets are never stored in plaintext: callers encrypt before persisting
 * (see src/lib/auth/mfa.ts) and backup codes are stored only as SHA-256 hashes.
 */

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const MFA_ISSUER = "Fit For Ministry";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/=+$/, "").replace(/[\s-]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error("Invalid base32 character");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** A fresh 160-bit secret, base32 encoded (32 chars). */
export const generateTotpSecret = () => base32Encode(crypto.randomBytes(20));

export const totpStep = (atMs: number) => Math.floor(atMs / 1000 / TOTP_STEP_SECONDS);

/** The 6-digit code for one step counter. Exported for tests and enrollment checks. */
export function totpAtStep(secretBase32: string, step: number): string {
  const key = base32Decode(secretBase32);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

export const totpNow = (secretBase32: string, atMs: number = Date.now()) => totpAtStep(secretBase32, totpStep(atMs));

/**
 * Verifies a user-entered code with a plus or minus one step window for clock
 * drift. Returns the matched step, or null. A matched step at or below
 * `lastStep` is rejected, so a code can never be replayed (the caller
 * persists the returned step as the new lastStep).
 */
export function verifyTotp(
  secretBase32: string,
  code: string,
  opts: { atMs?: number; window?: number; lastStep?: number | null } = {},
): number | null {
  const clean = code.replace(/[\s-]/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const current = totpStep(opts.atMs ?? Date.now());
  const window = opts.window ?? 1;
  for (let delta = -window; delta <= window; delta++) {
    const step = current + delta;
    if (opts.lastStep != null && step <= opts.lastStep) continue;
    if (timingSafeEqual(totpAtStep(secretBase32, step), clean)) return step;
  }
  return null;
}

/** otpauth:// URI for authenticator apps (scan as a QR code or paste the URI / secret manually). */
export function otpauthUri(secretBase32: string, accountEmail: string): string {
  const label = encodeURIComponent(`${MFA_ISSUER}:${accountEmail}`);
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer: MFA_ISSUER,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ───────────────────────── Backup codes ─────────────────────────

export const BACKUP_CODE_COUNT = 8;

/** Human-friendly one-time codes, shown to the admin exactly once at enrollment. */
export function generateBackupCodes(count: number = BACKUP_CODE_COUNT): string[] {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no look-alikes
  const one = () =>
    Array.from({ length: 8 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("");
  return Array.from({ length: count }, () => {
    const raw = one();
    return `${raw.slice(0, 4)}-${raw.slice(4)}`;
  });
}

export const normalizeBackupCode = (code: string) => code.toUpperCase().replace(/[\s-]/g, "");
export const hashBackupCode = (code: string) => sha256(normalizeBackupCode(code));

/** Returns the index of the matching stored hash, or -1. The caller removes that hash (single use). */
export function matchBackupCode(storedHashes: string[], code: string): number {
  const candidate = hashBackupCode(code);
  return storedHashes.findIndex((h) => timingSafeEqual(h, candidate));
}
