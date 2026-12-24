import crypto from "node:crypto";

/**
 * Outgoing email over Resend's HTTP API. Nothing is sent, and nothing is reported as sent, until both
 * RESEND_API_KEY and EMAIL_FROM are set. "Accepted" is not "delivered": that comes later through
 * /api/webhooks/email.
 */
export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** The provider sends one message per key, so repeating a send that timed out is safe. */
  idempotencyKey: string;
  tags?: Record<string, string>;
}

export type EmailResult =
  | { ok: true; messageId: string }
  | { ok: false; reason: "NOT_CONFIGURED" | "REJECTED" | "TEMPORARY"; error: string };

export type EmailTransport = (email: OutgoingEmail) => Promise<EmailResult>;

export const isEmailConfigured = () => Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim());

export const isEmailAddress = (value: string | null | undefined): value is string =>
  /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(value || "");

export const sendEmail: EmailTransport = async (email) => {
  if (!isEmailConfigured()) return { ok: false, reason: "NOT_CONFIGURED", error: "Email provider is not set up" };
  if (!isEmailAddress(email.to)) return { ok: false, reason: "REJECTED", error: "Recipient address is not valid" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
        "Content-Type": "application/json",
        "Idempotency-Key": email.idempotencyKey,
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM!.trim(),
        to: [email.to],
        subject: email.subject,
        text: email.text,
        html: email.html,
        tags: Object.entries(email.tags ?? {}).map(([name, value]) => ({ name, value })),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (res.ok && body.id) return { ok: true, messageId: body.id };
    const temporary = res.status === 429 || res.status === 409 || res.status >= 500 || res.ok;
    return {
      ok: false,
      reason: temporary ? "TEMPORARY" : "REJECTED",
      error: `HTTP ${res.status}: ${body.message || "no message id returned"}`.slice(0, 300),
    };
  } catch (err) {
    return { ok: false, reason: "TEMPORARY", error: (err as Error).message.slice(0, 300) };
  }
};

/** Checks a delivery webhook's signature (Svix format, used by Resend). Old messages are refused. */
export function verifyEmailWebhook(
  body: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  secret = process.env.RESEND_WEBHOOK_SECRET || "",
  nowMs = Date.now()
): boolean {
  if (!secret || !headers.id || !headers.timestamp || !headers.signature) return false;
  const age = Math.abs(nowMs / 1000 - Number(headers.timestamp));
  if (!Number.isFinite(age) || age > 300) return false;
  const expected = crypto
    .createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64"))
    .update(`${headers.id}.${headers.timestamp}.${body}`)
    .digest();
  return headers.signature.split(" ").some((part) => {
    const given = Buffer.from(part.replace(/^v1,/, ""), "base64");
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
}
