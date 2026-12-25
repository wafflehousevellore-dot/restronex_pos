import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { normalizeWhatsAppPhone } from "@/lib/whatsapp-invoice";
import { withRlsTransaction } from "@/lib/rls-context";

export const dynamic = "force-dynamic";

/**
 * Meta WhatsApp Cloud API Webhook Verification (hub.challenge)
 */
export async function GET(req: NextRequest) {
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  if (!verifyToken) {
    return NextResponse.json({ error: "WHATSAPP_VERIFY_TOKEN is not configured" }, { status: 500 });
  }

  const mode = req.nextUrl.searchParams.get("hub.mode");
  const token = req.nextUrl.searchParams.get("hub.verify_token");
  const challenge = req.nextUrl.searchParams.get("hub.challenge");

  if (mode === "subscribe" && token === verifyToken) {
    return new Response(challenge, { status: 200 });
  }

  return NextResponse.json({ error: "Forbidden: verification token mismatch" }, { status: 403 });
}

function verifyMetaWebhookSignature(rawBody: string, headerSig: string | null): boolean {
  const appSecret = process.env.WHATSAPP_APP_SECRET || process.env.META_APP_SECRET;
  if (!appSecret) {
    if (process.env.NODE_ENV === "production") {
      return false;
    }
    return true;
  }
  if (!headerSig || !headerSig.startsWith("sha256=")) return false;

  const expected =
    "sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const a = Buffer.from(headerSig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Meta WhatsApp Cloud API Webhook Event Receiver
 * Tracks SENT, DELIVERED, READ, FAILED delivery statuses and customer STOP opt-outs.
 */
export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const sig = req.headers.get("x-hub-signature-256");
    if (!verifyMetaWebhookSignature(rawBody, sig)) {
      return NextResponse.json({ error: "Invalid webhook signature" }, { status: 403 });
    }

    const body = JSON.parse(rawBody);
    const entries = body.entry || [];

    for (const entry of entries) {
      const changes = entry.changes || [];
      for (const change of changes) {
        const value = change.value;
        if (!value) continue;

        // 1. Handle delivery & read receipts (Phase A lookup -> Phase B tenant-pinned webhook_system)
        const statuses = value.statuses || [];
        for (const st of statuses) {
          const wamid = st.id;
          const statusStr = String(st.status || "").toUpperCase(); // SENT, DELIVERED, READ, FAILED
          const timestamp = st.timestamp ? new Date(Number(st.timestamp) * 1000) : new Date();
          if (!wamid) continue;

          const queueItem = await withRlsTransaction(
            { accessMode: "webhook_lookup" },
            (tx) => tx.whatsAppMessageQueue.findFirst({ where: { wamid } })
          );
          if (!queueItem) continue;

          const dataToUpdate: any = {
            status: statusStr,
            updatedAt: new Date(),
          };
          if (statusStr === "DELIVERED") {
            dataToUpdate.deliveredAt = timestamp;
          } else if (statusStr === "READ") {
            dataToUpdate.readAt = timestamp;
          } else if (statusStr === "FAILED") {
            dataToUpdate.lastError =
              st.errors?.[0]?.title || st.errors?.[0]?.message || "Delivery failed by provider";
          }

          await withRlsTransaction(
            {
              tenantId: queueItem.tenantId,
              outletId: queueItem.outletId ?? null,
              accessMode: "webhook_system",
            },
            async (tx) => {
              await tx.whatsAppMessageQueue.update({
                where: { id: queueItem.id },
                data: dataToUpdate,
              });

              if (queueItem.orderId) {
                await tx.order.updateMany({
                  where: { id: queueItem.orderId, tenantId: queueItem.tenantId },
                  data: { whatsappStatus: statusStr },
                });
              }

              await tx.whatsAppDeliveryLog.updateMany({
                where: { messageId: wamid, tenantId: queueItem.tenantId },
                data: {
                  status: statusStr,
                  updatedAt: new Date(),
                  errorMessage: dataToUpdate.lastError || null,
                },
              });
            }
          );
        }

        // 2. Handle customer STOP / UNSUBSCRIBE opt-out compliance messages
        const phoneNumberId = value.metadata?.phone_number_id;
        const stoppedPhones = new Set<string>();
        for (const msg of value.messages || []) {
          const text = String(msg.text?.body || "").toUpperCase().replace(/[^A-Z ]/g, "").trim();
          const phone = normalizeWhatsAppPhone(String(msg.from || ""));
          if (["STOP", "UNSUBSCRIBE", "OPT OUT", "OPTOUT"].includes(text) && phone.length >= 10) stoppedPhones.add(phone);
        }
        if (!phoneNumberId) continue;

        for (const phone of stoppedPhones) {
          const tenantIds = await withRlsTransaction({ accessMode: "webhook_lookup" }, async (tx) => {
            // The shared RestroNex number does not say which restaurant is meant: stop all that have billed this customer
            if (phoneNumberId === process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID?.trim()) {
              const sent = await tx.whatsAppMessageQueue.findMany({
                where: { recipientPhone: phone },
                distinct: ["tenantId"],
                select: { tenantId: true },
              });
              return sent.map((row) => row.tenantId);
            }
            const owner =
              (await tx.outletWhatsAppConfig.findFirst({
                where: { phoneNumberId, status: { not: "DISCONNECTED" } },
                select: { tenantId: true },
              })) ??
              (await tx.restaurantSetting.findFirst({
                where: { whatsappPhoneNumberId: phoneNumberId, whatsappConnectionStatus: { not: "DISCONNECTED" } },
                select: { tenantId: true },
              }));
            return owner ? [owner.tenantId] : [];
          });

          for (const tenantId of tenantIds) {
            const stopped = { optIn: false, marketingOptIn: false, optInSource: "WHATSAPP_STOP" };
            await withRlsTransaction({ tenantId, accessMode: "webhook_system" }, (tx) =>
              tx.customerConsent.upsert({
                where: { tenantId_phone_channel: { tenantId, phone, channel: "WHATSAPP" } },
                create: { tenantId, phone, channel: "WHATSAPP", ...stopped },
                update: { ...stopped, recordedAt: new Date() },
              })
            );
          }
        }
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error("[WhatsApp Webhook] Processing error:", err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}
