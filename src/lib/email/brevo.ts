import { env } from "../env";
import { log } from "../log";

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  tag?: string;
}

/**
 * Transactional email transport (Resend). The file keeps its original
 * brevo.ts name because the GitHub snapshot sync cannot delete files;
 * the transport inside is Resend's API and no Brevo code remains.
 */

/** Messages "sent" without a Resend key (test/dev). Tests read this; it's never used in production. */
export const outbox: Email[] = [];

export async function sendEmail(email: Email): Promise<void> {
  const e = env();
  if (!e.RESEND_API_KEY) {
    if (e.isProd) throw new Error("RESEND_API_KEY missing");
    outbox.push(email);
    if (e.NODE_ENV === "development") console.info(`[email:dev] to=${email.to} subject="${email.subject}"\n${email.text}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${e.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: `${e.EMAIL_FROM_NAME} <${e.EMAIL_FROM}>`,
      to: [email.to],
      subject: email.subject,
      text: email.text,
      html: email.html,
      tags: email.tag ? [{ name: "tag", value: email.tag }] : undefined,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    log.error("email.send_failed", { status: res.status, tag: email.tag });
    throw new Error(`Resend responded ${res.status}`);
  }
}

/** For non-critical notifications: log and continue instead of failing the request. */
export async function sendEmailSafe(email: Email) {
  try {
    await sendEmail(email);
  } catch (err) {
    log.error("email.send_failed_safe", { tag: email.tag, err: String(err) });
  }
}
