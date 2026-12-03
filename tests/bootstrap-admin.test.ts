import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Bootstrap-admin behavior at the service layer, with the data layer mocked
 * out (the end-to-end version of these cases lives in tests/auth.test.ts and
 * runs where a test database exists). ADMIN_EMAILS in tests/setup.ts is
 * "boss@fitforministry.com".
 */

const h = vi.hoisted(() => {
  const store = new Map<string, Record<string, unknown>>();
  const sent: Array<{ to: string; subject: string; text: string; tag?: string }> = [];
  const profiles = { candidate: [] as string[], church: [] as string[] };
  const consents: string[] = [];
  let seq = 0;
  return { store, sent, profiles, consents, nextId: () => `u${++seq}` };
});

vi.mock("../src/lib/db", () => ({
  users: {
    findByEmail: async (email: string) => [...h.store.values()].find((u) => u.email === email.toLowerCase()) ?? null,
    findByVerifyTokenHash: async (hash: string) => [...h.store.values()].find((u) => u.verifyTokenHash === hash) ?? null,
    create: async (input: Record<string, unknown>) => {
      const u: Record<string, unknown> = {
        id: h.nextId(),
        emailVerified: false,
        trialStartDate: null,
        trialEndDate: null,
        subscriptionStatus: "none",
        sessionVersion: 1,
        failedLoginCount: 0,
        lockedUntil: null,
        deactivatedAt: null,
        deletedAt: null,
        ...input,
        email: String(input.email).toLowerCase(),
      };
      h.store.set(String(u.id), u);
      return u;
    },
    markVerified: async (id: string, trial: { start: Date; end: Date } | null, makeAdmin = false) => {
      const u = h.store.get(id)!;
      Object.assign(u, {
        emailVerified: true,
        verifyTokenHash: null,
        verifyTokenExpires: null,
        ...(trial ? { trialStartDate: trial.start, trialEndDate: trial.end, subscriptionStatus: "trial" } : {}),
        ...(makeAdmin ? { role: "admin" } : {}),
      });
      return u;
    },
    setVerifyToken: async (id: string, hash: string, expires: Date) => {
      const u = h.store.get(id)!;
      u.verifyTokenHash = hash;
      u.verifyTokenExpires = expires;
      return u;
    },
    clearFailedLogins: async (id: string) => {
      const u = h.store.get(id)!;
      u.failedLoginCount = 0;
      u.lockedUntil = null;
      return u;
    },
    recordFailedLogin: async () => {},
  },
  candidates: {
    createForUser: async (userId: string) => {
      h.profiles.candidate.push(userId);
    },
  },
  churches: {
    createForUser: async (userId: string) => {
      h.profiles.church.push(userId);
    },
  },
  consents: {
    record: async (userId: string) => {
      h.consents.push(userId);
    },
  },
}));

vi.mock("../src/lib/security/audit", () => ({ audit: vi.fn(async () => {}) }));

vi.mock("../src/lib/email/brevo", () => ({
  sendEmail: async (e: (typeof h.sent)[number]) => {
    h.sent.push(e);
  },
  sendEmailSafe: async (e: (typeof h.sent)[number]) => {
    h.sent.push(e);
  },
}));

import { login, signup, verifyEmail } from "../src/lib/auth/service";
import { hashPassword } from "../src/lib/auth/password";

const PW = "quiet morning prayer walk";
const BOOTSTRAP = "boss@fitforministry.com";

const fakeRes = () => {
  const headers: Record<string, unknown> = {};
  return {
    getHeader: (k: string) => headers[k],
    setHeader: (k: string, v: unknown) => {
      headers[k] = v;
    },
  } as never;
};

const verifyTokenFor = (to: string) => {
  const mail = [...h.sent].reverse().find((m) => m.to === to && m.text.includes("/verify-email?token="))!;
  return decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]);
};

const storedUser = (email: string) => [...h.store.values()].find((u) => u.email === email)!;

beforeEach(() => {
  h.store.clear();
  h.sent.length = 0;
  h.profiles.candidate.length = 0;
  h.profiles.church.length = 0;
  h.consents.length = 0;
});

describe("bootstrap admin signup", () => {
  it("creates no candidate or church profile for a bootstrap email", async () => {
    await signup({ email: BOOTSTRAP, password: PW, name: "Boss", role: "candidate", ip: "127.0.0.1" });
    expect(h.profiles.candidate).toHaveLength(0);
    expect(h.profiles.church).toHaveLength(0);
    // The account itself, and its terms/privacy consents, are still created.
    const u = storedUser(BOOTSTRAP);
    expect(u.role).toBe("candidate"); // promotion happens at verification/login
    expect(h.consents.filter((id) => id === u.id)).toHaveLength(2);
  });

  it("sends a verification email that does not promise a trial to a bootstrap admin", async () => {
    await signup({ email: BOOTSTRAP, password: PW, name: "Boss", role: "church", ip: "127.0.0.1" });
    const mail = h.sent.find((m) => m.to === BOOTSTRAP)!;
    expect(mail.text).toContain("admin account");
    expect(mail.text).not.toContain("free trial begins");
  });

  it("still creates exactly one profile for a non-bootstrap signup, of the chosen kind", async () => {
    await signup({ email: "cand@x.com", password: PW, name: "Cand", role: "candidate", ip: "127.0.0.1" });
    await signup({ email: "church@x.com", password: PW, name: "Church", role: "church", ip: "127.0.0.1" });
    expect(h.profiles.candidate).toEqual([storedUser("cand@x.com").id]);
    expect(h.profiles.church).toEqual([storedUser("church@x.com").id]);
    const mail = h.sent.find((m) => m.to === "cand@x.com")!;
    expect(mail.text).toContain("free trial begins");
  });
});

describe("bootstrap admin verification and login", () => {
  it("promotes on verification, starts no trial, and sends no welcome-trial email", async () => {
    await signup({ email: BOOTSTRAP, password: PW, name: "Boss", role: "candidate", ip: "127.0.0.1" });
    const updated = await verifyEmail(verifyTokenFor(BOOTSTRAP), "127.0.0.1", fakeRes());
    expect(updated.role).toBe("admin");
    const u = storedUser(BOOTSTRAP);
    expect(u.trialStartDate).toBeNull();
    expect(u.trialEndDate).toBeNull();
    expect(u.subscriptionStatus).toBe("none");
    expect(h.sent.some((m) => m.tag === "welcome")).toBe(false);
  });

  it("a non-bootstrap verification still starts the 7-day trial", async () => {
    await signup({ email: "cand@x.com", password: PW, name: "Cand", role: "candidate", ip: "127.0.0.1" });
    const updated = await verifyEmail(verifyTokenFor("cand@x.com"), "127.0.0.1", fakeRes());
    expect(updated.role).toBe("candidate");
    const u = storedUser("cand@x.com");
    expect(u.subscriptionStatus).toBe("trial");
    expect(u.trialStartDate).not.toBeNull();
    expect(u.trialEndDate).not.toBeNull();
  });

  it("promotes on login when a verified bootstrap account is not yet an admin", async () => {
    const passwordHash = await hashPassword(PW);
    h.store.set("seed1", {
      id: "seed1",
      email: BOOTSTRAP,
      name: "Boss",
      role: "candidate",
      passwordHash,
      emailVerified: true,
      verifyTokenHash: null,
      verifyTokenExpires: null,
      trialStartDate: null,
      trialEndDate: null,
      subscriptionStatus: "none",
      sessionVersion: 1,
      failedLoginCount: 0,
      lockedUntil: null,
      deactivatedAt: null,
      deletedAt: null,
    });
    const current = await login(BOOTSTRAP, PW, "127.0.0.1", fakeRes());
    expect(current.role).toBe("admin");
    expect(storedUser(BOOTSTRAP).role).toBe("admin");
    expect(storedUser(BOOTSTRAP).trialStartDate).toBeNull();
  });
});
