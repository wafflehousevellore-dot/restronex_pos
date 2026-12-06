import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { withOptionalRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { ensureInvoicePublicToken } from "./invoice-token-service";
import {
  buildSmsMessage,
  buildWhatsAppMessage,
  formatINRText,
  normalizePhone,
  resolvePaymentDisplay,
} from "./message-templates";
import { getSmsProvider, SmsProviderConfig } from "./sms-providers";
import { getWhatsAppProvider } from "./whatsapp-providers";
import { decryptSecret } from "@/lib/encryption";

export type DeliveryStatus =
  | "PENDING"
  | "QUEUED"
  | "SENT"
  | "DELIVERED"
  | "FAILED"
  | "NOT_CONFIGURED"
  | "SKIPPED";

export interface CustomerMessageDispatchResult {
  ok: boolean;
  publicToken?: string;
  invoiceUrl?: string;
  whatsapp: {
    status: DeliveryStatus;
    provider: string;
    messageId?: string;
    error?: string;
  };
  sms: {
    status: DeliveryStatus;
    provider: string;
    messageId?: string;
    error?: string;
  };
}

/**
 * Resolves SMS configuration for a tenant from IntegrationConfig or env fallback.
 */
export async function resolveTenantSmsConfig(
  tenantId: string,
  options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
): Promise<SmsProviderConfig> {
  try {
    const queryConfig = (db: Prisma.TransactionClient | typeof prisma) =>
      db.integrationConfig.findUnique({
        where: {
          tenantId_provider: {
            tenantId,
            provider: "SMS",
          },
        },
      });

    const configRow =
      options?.tx || options?.rlsContext
        ? await withOptionalRlsTransaction(
            options.rlsContext || { tenantId, accessMode: "tenant_member" },
            (dbTx) => queryConfig(dbTx),
            { tx: options?.tx }
          )
        : await queryConfig(prisma);

    if (configRow?.configJson) {
      const parsed = JSON.parse(configRow.configJson);
      return {
        provider: parsed.provider || "FAST2SMS",
        apiKey: (parsed.apiKey ? decryptSecret(parsed.apiKey) : undefined) || process.env.FAST2SMS_API_KEY,
        senderId: parsed.senderId || "RSTRNX",
        templateId: parsed.templateId,
        accountSid: (parsed.accountSid ? decryptSecret(parsed.accountSid) : undefined) || process.env.TWILIO_ACCOUNT_SID,
        authToken: (parsed.authToken ? decryptSecret(parsed.authToken) : undefined) || process.env.TWILIO_AUTH_TOKEN,
        fromNumber: parsed.fromNumber || process.env.TWILIO_FROM_NUMBER,
      };
    }
  } catch (err) {
    console.warn("[CustomerMessaging] Error reading SMS config from DB:", err);
  }

  // Environment fallback or Mock provider
  if (process.env.FAST2SMS_API_KEY) {
    return {
      provider: "FAST2SMS",
      apiKey: process.env.FAST2SMS_API_KEY,
      senderId: process.env.FAST2SMS_SENDER_ID || "RSTRNX",
    };
  }

  return {
    provider: "MOCK",
  };
}

/**
 * Dispatches invoice notifications across both WhatsApp and SMS channels.
 * Completely non-blocking and idempotent.
 */
export async function dispatchCustomerInvoiceMessages(params: {
  orderId: string;
  tenantId: string;
  outletId?: string;
  baseUrl?: string;
  forceRetry?: boolean;
  channels?: Array<"WHATSAPP" | "SMS">;
  useMock?: boolean;
  rlsContext?: RlsContextParams;
}): Promise<CustomerMessageDispatchResult> {
  const { orderId, tenantId, outletId, baseUrl, forceRetry = false, rlsContext } = params;
  const activeChannels = params.channels || ["WHATSAPP", "SMS"];

  const runDb = async <T>(
    fn: (db: Prisma.TransactionClient | typeof prisma, tx?: Prisma.TransactionClient) => Promise<T>
  ): Promise<T> => {
    if (rlsContext) {
      return withOptionalRlsTransaction(rlsContext, (dbTx) => fn(dbTx, dbTx));
    }
    return fn(prisma, undefined);
  };

  // 1. Fetch order details and public token inside short DB transaction
  const orderAndToken = await runDb(async (db, dbTx) => {
    const order = await db.order.findUnique({
      where: { id: orderId },
      include: {
        tenant: { include: { settings: true } },
        outlet: true,
        invoice: true,
        payments: { orderBy: { createdAt: "asc" } },
      },
    });

    if (!order) return { order: null, publicToken: null };
    const rawPhoneCheck = order.customerPhone || order.invoice?.customerPhone;
    if (!rawPhoneCheck || !rawPhoneCheck.trim()) {
      return { order, publicToken: null };
    }

    const tokenRes = await ensureInvoicePublicToken({
      orderId: order.id,
      tenantId: order.tenantId,
      outletId: order.outletId,
      tx: dbTx,
      rlsContext,
    });
    return { order, publicToken: tokenRes.publicToken };
  });

  const order = orderAndToken.order;
  if (!order) {
    return {
      ok: false,
      whatsapp: { status: "FAILED", provider: "META", error: "Order not found" },
      sms: { status: "FAILED", provider: "SMS", error: "Order not found" },
    };
  }

  const rawPhone = order.customerPhone || order.invoice?.customerPhone;
  if (!rawPhone || !rawPhone.trim() || !orderAndToken.publicToken) {
    return {
      ok: true,
      whatsapp: { status: "SKIPPED", provider: "META", error: "No customer phone provided" },
      sms: { status: "SKIPPED", provider: "SMS", error: "No customer phone provided" },
    };
  }

  const normalizedPhone = normalizePhone(rawPhone);
  const publicToken = orderAndToken.publicToken;

  const base = baseUrl || process.env.NEXT_PUBLIC_APP_URL || "";
  const invoiceUrl = `${base}/invoice/${publicToken}`;
  const invoiceNumber = order.invoice?.invoiceNumber || `INV-${order.orderNumber.replace("ORD-", "")}`;
  const restaurantName =
    order.tenant.settings?.receiptHeader || order.tenant.name || "RestroNex Restaurant";

  // 3. Resolve payment display
  const paymentDisplay = resolvePaymentDisplay({
    totalPaise: order.totalPaise,
    payments: order.payments,
    paymentMethod: order.payments?.[0]?.method || "CASH",
    paymentStatus: order.isPaid ? "PAID" : "UNPAID",
  });

  const messageData = {
    restaurantName,
    invoiceNumber,
    totalPaise: order.totalPaise,
    paidPaise: paymentDisplay.paidPaise,
    balanceDuePaise: paymentDisplay.balanceDuePaise,
    paymentMethod: paymentDisplay.displayMethod,
    paymentStatus: paymentDisplay.displayStatus,
    invoiceUrl,
    customerName: order.customerName,
  };

  const whatsAppText = buildWhatsAppMessage(messageData);
  const smsText = buildSmsMessage(messageData);

  // 4. Dispatch channels (all HTTP/Meta/SMS calls outside DB transactions)
  const result: CustomerMessageDispatchResult = {
    ok: true,
    publicToken,
    invoiceUrl,
    whatsapp: { status: "SKIPPED", provider: "META" },
    sms: { status: "SKIPPED", provider: "SMS" },
  };

  // WhatsApp Channel
  if (activeChannels.includes("WHATSAPP")) {
    try {
      const existingWa = await runDb((db) =>
        db.customerMessageLog.findFirst({
          where: {
            orderId: order.id,
            channel: "WHATSAPP",
            status: { in: ["SENT", "DELIVERED"] },
          },
        })
      );

      if (existingWa && !forceRetry) {
        result.whatsapp = {
          status: existingWa.status as DeliveryStatus,
          provider: existingWa.provider,
          messageId: existingWa.providerMessageId || undefined,
        };
      } else {
        const waProvider = getWhatsAppProvider(params.useMock);
        const waRes = await waProvider.send(
          {
            orderId: order.id,
            recipientPhone: normalizedPhone,
            messageText: whatsAppText,
            invoiceUrl,
            invoiceNumber,
            restaurantName,
            totalAmountStr: formatINRText(order.totalPaise),
            baseUrl,
          },
          order.tenantId,
          order.outletId,
          rlsContext
        );

        result.whatsapp = {
          status: waRes.status as DeliveryStatus,
          provider: waProvider.name,
          messageId: waRes.messageId,
          error: waRes.error,
        };

        await runDb((db) =>
          db.customerMessageLog.create({
            data: {
              tenantId: order.tenantId,
              outletId: order.outletId,
              orderId: order.id,
              invoiceId: order.invoice?.id,
              recipientPhone: normalizedPhone,
              channel: "WHATSAPP",
              provider: waProvider.name,
              status: waRes.status,
              providerMessageId: waRes.messageId,
              errorMessage: waRes.error,
              messageBody: whatsAppText,
              sentAt: waRes.ok ? new Date() : undefined,
            },
          })
        );
      }
    } catch (waErr: any) {
      console.warn("[CustomerMessaging] WhatsApp non-fatal error:", waErr);
      result.whatsapp = { status: "FAILED", provider: "META", error: waErr.message };
    }
  }

  // SMS Channel
  if (activeChannels.includes("SMS")) {
    try {
      const { existingSms, smsConfig } = await runDb(async (db, dbTx) => {
        const existing = await db.customerMessageLog.findFirst({
          where: {
            orderId: order.id,
            channel: "SMS",
            status: { in: ["SENT", "DELIVERED"] },
          },
        });
        const cfg =
          existing && !forceRetry
            ? null
            : await resolveTenantSmsConfig(order.tenantId, { tx: dbTx, rlsContext });
        return { existingSms: existing, smsConfig: cfg };
      });

      if (existingSms && !forceRetry) {
        result.sms = {
          status: existingSms.status as DeliveryStatus,
          provider: existingSms.provider,
          messageId: existingSms.providerMessageId || undefined,
        };
      } else {
        const cfg = smsConfig || { provider: "MOCK" };
        const effectiveProviderType = params.useMock ? "MOCK" : cfg.provider;
        const smsProvider = getSmsProvider(effectiveProviderType);

        const smsRes = await smsProvider.send(
          {
            recipientPhone: normalizedPhone,
            messageText: smsText,
            senderId: cfg.senderId,
            dltTemplateId: cfg.templateId,
          },
          cfg
        );

        result.sms = {
          status: smsRes.status as DeliveryStatus,
          provider: smsProvider.name,
          messageId: smsRes.messageId,
          error: smsRes.error,
        };

        await runDb((db) =>
          db.customerMessageLog.create({
            data: {
              tenantId: order.tenantId,
              outletId: order.outletId,
              orderId: order.id,
              invoiceId: order.invoice?.id,
              recipientPhone: normalizedPhone,
              channel: "SMS",
              provider: smsProvider.name,
              status: smsRes.status,
              providerMessageId: smsRes.messageId,
              errorMessage: smsRes.error,
              messageBody: smsText,
              sentAt: smsRes.ok ? new Date() : undefined,
            },
          })
        );
      }
    } catch (smsErr: any) {
      console.warn("[CustomerMessaging] SMS non-fatal error:", smsErr);
      result.sms = { status: "FAILED", provider: "SMS", error: smsErr.message };
    }
  }

  return result;
}

/**
 * Retries sending a customer message for an existing failed log or order.
 */
export async function retryCustomerInvoiceMessage(params: {
  tenantId: string;
  orderId: string;
  channel: "WHATSAPP" | "SMS";
  baseUrl?: string;
  rlsContext?: RlsContextParams;
}): Promise<CustomerMessageDispatchResult> {
  return dispatchCustomerInvoiceMessages({
    orderId: params.orderId,
    tenantId: params.tenantId,
    baseUrl: params.baseUrl,
    forceRetry: true,
    channels: [params.channel],
    rlsContext: params.rlsContext,
  });
}
