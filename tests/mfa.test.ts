import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  matchBackupCode,
  normalizeBackupCode,
  otpauthUri,
  totpAtStep,
  totpNow,
  totpStep,
  verifyTotp,
} from "../src/lib/auth/totp";
import { mfaRequirement } from "../src/lib/auth/mfaRequirement";

// RFC 6238 Appendix B test secret: ASCII "12345678901234567890", base32 encoded.
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890", "ascii"));

describe("TOTP (RFC 6238)", () => {
  it("matches the RFC 6238 SHA-1 test vectors reduced to 6 digits", () => {
    // Times and 8-digit values from RFC 6238 Appendix B (SHA-1 column).
    const vectors: Array<[number, string]> = [
      [59, "287082"],
      [1111111109, "081804"],
      [1111111111, "050471"],
      [1234567890, "005924"],
      [2000000000, "279037"],
      [20000000000, "353130"],
    ];
    for (const [seconds, expected] of vectors) {
      expect(totpAtStep(RFC_SECRET, totpStep(seconds * 1000))).toBe(expected);
    }
  });

  it("round-trips base32 and generates 32-character secrets", () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(secret))).toBe(secret);
    expect(base32Decode(RFC_SECRET).toString("ascii")).toBe("12345678901234567890");
  });

  it("accepts a valid code at the current time", () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    const code = totpNow(secret, now);
    expect(verifyTotp(secret, code, { atMs: now })).toBe(totpStep(now));
  });

  it("rejects an invalid code", () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    const good = totpNow(secret, now);
    const bad = good === "000000" ? "111111" : "000000";
    expect(verifyTotp(secret, bad, { atMs: now })).toBeNull();
    expect(verifyTotp(secret, "12345", { atMs: now })).toBeNull();
    expect(verifyTotp(secret, "abcdef", { atMs: now })).toBeNull();
    expect(verifyTotp(secret, "", { atMs: now })).toBeNull();
  });

  it("tolerates one step of clock drift in either direction, but not two", () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    expect(verifyTotp(secret, totpAtStep(secret, step - 1), { atMs: now })).toBe(step - 1);
    expect(verifyTotp(secret, totpAtStep(secret, step + 1), { atMs: now })).toBe(step + 1);
    expect(verifyTotp(secret, totpAtStep(secret, step - 2), { atMs: now })).toBeNull();
    expect(verifyTotp(secret, totpAtStep(secret, step + 2), { atMs: now })).toBeNull();
    // With window 0 only the exact step passes.
    expect(verifyTotp(secret, totpAtStep(secret, step - 1), { atMs: now, window: 0 })).toBeNull();
  });

  it("rejects replay of an already accepted step", () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    const code = totpAtStep(secret, step);
    expect(verifyTotp(secret, code, { atMs: now, lastStep: null })).toBe(step);
    // The same code, once its step is recorded as used, never passes again,
    // even while it is still inside the drift window of the next step.
    expect(verifyTotp(secret, code, { atMs: now, lastStep: step })).toBeNull();
    expect(verifyTotp(secret, code, { atMs: now + 30_000, lastStep: step })).toBeNull();
    // The next step's code still works.
    expect(verifyTotp(secret, totpAtStep(secret, step + 1), { atMs: now + 30_000, lastStep: step })).toBe(step + 1);
  });

  it("builds an otpauth URI with issuer, digits and period", () => {
    const uri = otpauthUri(RFC_SECRET, "boss@fitforministry.com");
    expect(uri.startsWith("otpauth://totp/")).toBe(true);
    expect(uri).toContain(`secret=${RFC_SECRET}`);
    expect(uri).toContain("issuer=Fit+For+Ministry");
    expect(uri).toContain("digits=6");
    expect(uri).toContain("period=30");
  });
});

describe("backup codes", () => {
  it("generates 8 formatted codes and matches each exactly once by hash", () => {
    const codes = generateBackupCodes();
    expect(codes).toHaveLength(8);
    for (const c of codes) expect(c).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const hashes = codes.map(hashBackupCode);
    // Entry is forgiving about case, spaces and the dash.
    const idx = matchBackupCode(hashes, codes[3].toLowerCase().replace("-", " "));
    expect(idx).toBe(3);
    expect(normalizeBackupCode(codes[3])).toBe(codes[3].replace("-", ""));
    expect(matchBackupCode(hashes, "ZZZZ-ZZZZ")).toBe(-1);
  });
});

describe("enrollment confirmation semantics", () => {
  it("a code generated from the pending secret confirms, a wrong code does not", () => {
    // Mirrors confirmEnrollment in src/lib/auth/mfa.ts: verify against the
    // pending secret with no prior step recorded.
    const pendingSecret = generateTotpSecret();
    const now = Date.now();
    const code = totpNow(pendingSecret, now);
    expect(verifyTotp(pendingSecret, code, { atMs: now, lastStep: null })).not.toBeNull();
    const other = generateTotpSecret();
    expect(verifyTotp(pendingSecret, totpNow(other, now), { atMs: now, lastStep: null })).toBeNull();
  });
});

describe("the admin MFA gate (mfaRequirement)", () => {
  it("never gates non-admins", () => {
    expect(mfaRequirement({ role: "candidate", mfaEnabled: false }, false)).toBeNull();
    expect(mfaRequirement({ role: "church", mfaEnabled: false }, false)).toBeNull();
  });

  it("sends an unenrolled admin to enrollment", () => {
    expect(mfaRequirement({ role: "admin", mfaEnabled: false }, false)).toBe("enroll");
    expect(mfaRequirement({ role: "admin", mfaEnabled: false }, true)).toBe("enroll");
  });

  it("sends an enrolled admin with an unverified session to the challenge", () => {
    expect(mfaRequirement({ role: "admin", mfaEnabled: true }, false)).toBe("verify");
  });

  it("clears an enrolled admin whose session is verified", () => {
    expect(mfaRequirement({ role: "admin", mfaEnabled: true }, true)).toBeNull();
  });
});
