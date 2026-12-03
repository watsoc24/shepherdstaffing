import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { outbox, sendEmail, sendEmailSafe } from "@/lib/email/brevo";
import { resetEnvCache } from "@/lib/env";

const sample = {
  to: "pastor@example.org",
  subject: "Confirm your email",
  text: "Confirm your email address to finish signing up.",
  html: "<p>Confirm</p>",
  tag: "verification",
};

const savedEnv = { ...process.env };

beforeEach(() => {
  outbox.length = 0;
  delete process.env.RESEND_API_KEY;
  resetEnvCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
  process.env = { ...savedEnv };
  resetEnvCache();
});

describe("email transport (Resend)", () => {
  it("posts to the Resend API with bearer auth and the expected body", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    resetEnvCache();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "em_123" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await sendEmail(sample);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer re_test_key");
    expect(JSON.parse(init.body as string)).toEqual({
      from: "Fit For Ministry <no-reply@fitforministry.com>",
      to: ["pastor@example.org"],
      subject: "Confirm your email",
      text: "Confirm your email address to finish signing up.",
      html: "<p>Confirm</p>",
      tags: [{ name: "tag", value: "verification" }],
    });
    expect(outbox).toHaveLength(0);
  });

  it("throws on a non-OK Resend response, and sendEmailSafe swallows it", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    resetEnvCache();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));

    await expect(sendEmail(sample)).rejects.toThrow(/Resend responded 500/);
    await expect(sendEmailSafe(sample)).resolves.toBeUndefined();
  });

  it("falls back to the dev outbox when no key is set outside production", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await sendEmail(sample);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(outbox).toEqual([sample]);
  });

  it("throws in production when RESEND_API_KEY is missing", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      UPSTASH_REDIS_REST_URL: "https://redis.example",
      UPSTASH_REDIS_REST_TOKEN: "tok",
      ANTHROPIC_API_KEY: "sk-ant-test",
      ANTHROPIC_MODEL: "claude-test",
      STRIPE_SECRET_KEY: "sk_test_x",
      STRIPE_WEBHOOK_SECRET: "whsec_x",
      STRIPE_PRICE_PLATFORM_MONTHLY: "price_x",
      STRIPE_PRICE_PLATFORM_ANNUAL: "price_y",
    });
    delete process.env.RESEND_API_KEY;
    resetEnvCache();

    await expect(sendEmail(sample)).rejects.toThrow(/RESEND_API_KEY/);
  });
});
