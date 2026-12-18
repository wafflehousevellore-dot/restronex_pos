import { NextRequest, NextResponse } from "next/server";
import { getPhonePeConfig, verifyPhonePeWebhook } from "@/lib/phonepe";
import { appCache } from "@/lib/cache";
import { generateAndPersistInvoicePdf } from "@/lib/invoice-storage";
import { queueAndSendWhatsAppInvoice } from "@/lib/whatsapp-invoice";
import { queueAndDispatchBillPrintJob } from "@/lib/thermal-printer";
import { withRlsTransaction } from "@/lib/rls-context";
import { buildRateLimitErrorResponse, checkRateLimit, getClientIp } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  const xVerifyHeader = req.headers.get("x-verify")?.trim() || "";
  if (!xVerifyHeader) {
    return NextResponse.json({ error: "Missing X-VERIFY header" }, { status: 401 });
  }

  const ip = getClientIp(req);
  const webhookLimit = await checkRateLimit(`webhook:phonepe:ip:${ip}`, {
    limit: 120,
    windowSeconds: 60,
  });
  if (!webhookLimit.allowed) {
    const err = buildRateLimitErrorResponse(webhookLimit, "Webhook rate limit exceeded");
    return NextResponse.json(err.body, { status: err.status, headers: err.headers });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const base64Response = typeof body?.response === "string" ? body.response.trim() : "";
  if (!base64Response) {
    return NextResponse.json({ error: "Missing base64 response" }, { status: 400 });
  }

  let decoded: any;
  try {
    const jsonStr = Buffer.from(base64Response, "base64").toString("utf-8");
    decoded = JSON.parse(jsonStr);
  } catch {
    return NextResponse.json({ error: "Invalid base64 payload" }, { status: 400 });
  }

  const merchantTransactionId = decoded?.data?.merchantTransactionId;
  if (typeof merchantTransactionId !== "string" || !merchantTransactionId.trim()) {
    return NextResponse.json({ error: "Missing merchantTransactionId" }, { status: 400 });
  }

  // PHASE A: Read-only webhook_lookup to resolve attempt & tenant PhonePe salt
  const lookup = await withRlsTransaction(
    { accessMode: "webhook_lookup" },
    async (tx) => {
      const attempt = await tx.paymentAttempt.findFirst({
        where: { razorpayOrderId: merchantTransactionId, gatewayType: "PHONEPE" },
        orderBy: { createdAt: "desc" },
        include: {
          order: {
            include: {
              table: true,
              tenant: { select: { id: true, currency: true } },
            },
          },
        },
      });
      if (!attempt) return { attempt: null, config: null, configError: false };
      try {
        const config = await getPhonePeConfig(attempt.tenantId, {
          tx,
          rlsContext: { accessMode: "webhook_lookup" },
        });
        return { attempt, config, configError: false };
      } catch {
        return { attempt, config: null, configError: true };
      }
    }
  );

  if (lookup.configError) {
    return NextResponse.json({ error: "PhonePe gateway is not configured for tenant" }, { status: 500 });
  }

  const attempt = lookup.attempt;
  const saltKey = lookup.config?.saltKey || process.env.PHONEPE_SALT_KEY || "";
  const saltIndex = lookup.config?.saltIndex || process.env.PHONEPE_SALT_INDEX || "1";
  const expectedMerchantId = lookup.config?.merchantId || process.env.PHONEPE_MERCHANT_ID || "";

  if (!saltKey) {
    return NextResponse.json({ error: "Invalid PhonePe webhook signature" }, { status: 401 });
  }

  const isSignatureValid = verifyPhonePeWebhook({
    base64Response,
    xVerifyHeader,
    saltKey,
    saltIndex,
  });

  if (!isSignatureValid) {
    return NextResponse.json({ error: "Invalid X-VERIFY signature" }, { status: 401 });
  }

  if (
    expectedMerchantId &&
    decoded?.data?.merchantId &&
    decoded.data.merchantId !== expectedMerchantId
  ) {
    return NextResponse.json({ error: "Merchant ID mismatch" }, { status: 400 });
  }

  if (!attempt || !attempt.order) {
    return NextResponse.json({ ok: true, message: "Attempt not found" });
  }

  const order = attempt.order;
  const transactionId = String(decoded?.data?.transactionId || merchantTransactionId);
  const callbackCode = String(decoded?.code || "CALLBACK");
  const eventId = `phonepe:${callbackCode}:${transactionId}`;
  const systemRlsCtx = {
    tenantId: attempt.tenantId,
    outletId: order.outletId,
    accessMode: "webhook_system" as const,
  };

  // PHASE B: Tenant-pinned webhook_system execution
  let webhookRecordId: string;
  try {
    const claimedWebhook = await withRlsTransaction(systemRlsCtx, async (tx) => {
      const existingWebhook = await tx.webhookEvent.findUnique({ where: { eventId } });
      if (existingWebhook && (existingWebhook.processed || existingWebhook.status === "PROCESSED" || existingWebhook.status === "DEDUPED")) {
        return { deduped: true as const, id: existingWebhook.id };
      }
      const created = existingWebhook
        ? await tx.webhookEvent.update({
            where: { id: existingWebhook.id },
            data: { status: "PENDING", attempts: { increment: 1 }, payloadJson: JSON.stringify(decoded) },
          })
        : await tx.webhookEvent.create({
        data: {
          provider: "PHONEPE",
          eventId,
          eventType: callbackCode,
          tenantId: attempt.tenantId,
          payloadJson: JSON.stringify(decoded),
          processed: false,
          status: "PENDING",
          attempts: 1,
        },
      });
      return { deduped: false as const, id: created.id };
    });

    if (claimedWebhook.deduped) {
      return NextResponse.json({ ok: true, deduped: true, eventId });
    }
    webhookRecordId = claimedWebhook.id;
  } catch (e: any) {
    if (e?.code === "P2002") {
      return NextResponse.json({ ok: true, deduped: true, eventId });
    }
    return NextResponse.json({ error: "Unable to record callback event" }, { status: 500 });
  }

  try {
    const outcome = await withRlsTransaction(systemRlsCtx, async (tx) => {
      const isSuccess =
        decoded?.success === true &&
        decoded?.code === "PAYMENT_SUCCESS" &&
        (!decoded?.data?.state || decoded.data.state === "COMPLETED");

      if (!isSuccess) {
        await tx.paymentAttempt.update({
          where: { id: attempt.id },
          data: {
            status: "FAILED",
            errorCode: String(decoded?.code || "PAYMENT_FAILED"),
            errorMessage: String(decoded?.message || "PhonePe payment did not complete"),
          },
        });
        await tx.webhookEvent.update({
          where: { id: webhookRecordId },
          data: { processed: true, status: "PROCESSED", processedAt: new Date() },
        });
        return { kind: "failed_payment" as const };
      }

      const amountPaise = Number(decoded?.data?.amount);
      const currency = String(decoded?.data?.currency || "INR").toUpperCase();
      const expectedCurrency = (order.tenant?.currency || "INR").toUpperCase();
      if (!Number.isInteger(amountPaise) || amountPaise !== order.totalPaise || currency !== expectedCurrency) {
        await tx.webhookEvent.update({
          where: { id: webhookRecordId },
          data: { processed: false, status: "FAILED", error: "Amount or currency mismatch" },
        });
        return { kind: "mismatch" as const };
      }

      if (order.isPaid) {
        await tx.webhookEvent.update({
          where: { id: webhookRecordId },
          data: { processed: true, status: "DEDUPED", processedAt: new Date() },
        });
        return { kind: "already_paid" as const };
      }

      const now = new Date();
      const utr = decoded.data?.paymentInstrument?.utr || null;

      const claimed = await tx.order.updateMany({
        where: { id: order.id, tenantId: order.tenantId, isPaid: false },
        data: {
          isPaid: true,
          status: "BILLED",
          paidAt: now,
          billClosedAt: now,
        },
      });

      if (claimed.count === 0) {
        await tx.webhookEvent.update({
          where: { id: webhookRecordId },
          data: { processed: true, status: "DEDUPED", processedAt: now },
        });
        return { kind: "already_paid" as const };
      }

      const dupPay = await tx.payment.findFirst({
        where: { orderId: order.id, reference: transactionId, status: "COMPLETED" },
      });
      if (dupPay) {
        await tx.webhookEvent.update({
          where: { id: webhookRecordId },
          data: { processed: true, status: "DEDUPED", processedAt: now },
        });
        return { kind: "already_paid" as const };
      }

      await tx.payment.create({
        data: {
          orderId: order.id,
          tenantId: order.tenantId,
          outletId: order.outletId,
          method: "PHONEPE_UPI",
          amountPaise,
          status: "COMPLETED",
          isGatewayConfirmed: true,
          reference: transactionId,
          upiVpa: utr,
        },
      });

      if (order.tableId) {
        await tx.table.updateMany({
          where: { id: order.tableId, tenantId: order.tenantId },
          data: { orderTotalPaise: 0 },
        });
      }

      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "CAPTURED",
          verifiedAt: now,
        },
      });

      const settledOrder = await tx.order.findUniqueOrThrow({ where: { id: order.id } });

      await tx.webhookEvent.update({
        where: { id: webhookRecordId },
        data: { processed: true, status: "PROCESSED", processedAt: now },
      });

      return { kind: "settled" as const, settled: settledOrder };
    });

    if (outcome.kind === "failed_payment") {
      return NextResponse.json({ ok: true, status: "FAILED" });
    }
    if (outcome.kind === "mismatch") {
      return NextResponse.json(
        { error: "Invalid payment amount or currency mismatch" },
        { status: 400 }
      );
    }
    if (outcome.kind === "already_paid") {
      return NextResponse.json({ ok: true, deduped: true, message: "Already processed" });
    }

    const settled = outcome.settled;

    // Invalidate cache
    if (order.table?.qrToken) {
      appCache.del(`qr_table_${order.table.qrToken}`);
    }
    appCache.delPrefix(`report_${order.tenantId}`);

    // Dispatch background tasks outside DB tx
    const origin = req.nextUrl.origin;
    generateAndPersistInvoicePdf(settled.id, origin, {
      rlsContext: { tenantId: settled.tenantId, outletId: settled.outletId, accessMode: "cron_system" },
    }).catch((e) =>
      console.error("[PhonePe Webhook] PDF error:", e)
    );
    if (settled.customerPhone) {
      queueAndSendWhatsAppInvoice(settled.id, { baseUrl: origin }).catch((e) =>
        console.error("[PhonePe Webhook] WhatsApp invoice error:", e)
      );
    }
    queueAndDispatchBillPrintJob(settled.id, { baseUrl: origin }).catch((e) =>
      console.error("[PhonePe Webhook] Thermal print error:", e)
    );

    return NextResponse.json({ ok: true, verified: true });
  } catch (txErr: any) {
    console.error("[PhonePe Webhook] Transaction failed:", txErr?.message || txErr);
    await withRlsTransaction(systemRlsCtx, async (tx) => {
      await tx.webhookEvent.update({
        where: { id: webhookRecordId },
        data: {
          processed: false,
          status: "FAILED",
          error: String(txErr?.message || "PhonePe settlement failed").slice(0, 500),
        },
      });
    }).catch(() => {});
    return NextResponse.json({ error: "Failed to settle PhonePe payment" }, { status: 500 });
  }
}

