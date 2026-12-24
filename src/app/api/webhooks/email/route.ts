import { NextRequest, NextResponse } from "next/server";
import { verifyEmailWebhook } from "@/lib/email";
import { withRlsTransaction } from "@/lib/rls-context";

const OUTCOME: Record<string, string> = {
  "email.delivered": "DELIVERED",
  "email.bounced": "BOUNCED",
  "email.complained": "COMPLAINED",
  "email.failed": "BOUNCED",
};

/** The email provider reports here whether a reminder really arrived. */
export async function POST(req: NextRequest) {
  const body = await req.text();
  const signed = verifyEmailWebhook(body, {
    id: req.headers.get("svix-id"),
    timestamp: req.headers.get("svix-timestamp"),
    signature: req.headers.get("svix-signature"),
  });
  if (!signed) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });

  let event: { type?: string; data?: { email_id?: string; tags?: Record<string, string>; bounce?: { message?: string } } };
  try {
    event = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const status = OUTCOME[event.type || ""];
  const tenantId = event.data?.tags?.tenant;
  const messageId = event.data?.email_id;
  if (!status || !tenantId || !messageId) return NextResponse.json({ ok: true, ignored: true });

  const { count } = await withRlsTransaction({ tenantId, accessMode: "cron_system" }, (tx) =>
    tx.subscriptionNotification.updateMany({
      // Events can arrive out of order: a bounce or complaint is final
      where: { tenantId, providerMessageId: messageId, status: { in: ["SENT", "DELIVERED"] } },
      data: {
        status,
        ...(status === "DELIVERED" ? { deliveredAt: new Date() } : { lastError: (event.data?.bounce?.message || event.type || "").slice(0, 300) }),
      },
    })
  );
  return NextResponse.json({ ok: true, updated: count });
}
