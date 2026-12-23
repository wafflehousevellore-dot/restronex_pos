import { normalizeTimeZone } from "@/lib/timezone";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { withOptionalRlsTransaction, type RlsContextParams } from "./rls-context";
import { formatINR } from "./money";
import { decryptSecret, encryptSecret } from "./encryption";
import {
  buildSignedInvoicePdfUrl,
  generateAndPersistInvoicePdf,
} from "./invoice-storage";

export interface FormattedWhatsAppBillParams {
  restaurantName: string;
  customerName: string;
  invoiceNumber: string;
  orderType: string;
  tableNumber?: string | null;
  invoiceDate: string;
  invoiceTime: string;
  items: {
    name: string;
    quantity: number;
    unitPricePaise: number;
    totalPaise: number;
    modifiers?: Array<{ name: string; pricePaise?: number }>;
  }[];
  subtotalPaise: number;
  discountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  otherTaxesPaise?: number;
  totalPaise: number;
  paymentMethod: string;
  paymentStatus: "PAID" | "UNPAID" | "REFUNDED";
  transactionId?: string | null;
  outletName: string;
  pdfUrl?: string | null;
}

export type ResolvedWhatsAppConfig = {
  source: "OUTLET" | "TENANT" | "NONE";
  enabled: boolean;
  sendPdfTaxInvoice: boolean;
  sendPaymentConfirmation: boolean;
  sendOrderConfirmation: boolean;
  phoneNumberId: string | null;
  wabaId: string | null;
  displayPhone: string | null;
  accessToken: string | null;
  templateName: string;
  connectionMode: string;
  isCoexistence: boolean;
  status: string;
  connectedAt: Date | null;
  lastVerifiedAt: Date | null;
};

export type WhatsAppTransportResult = {
  ok: boolean;
  wamid?: string | null;
  error?: string | null;
};

export type WhatsAppTransport = (req: {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  templateName: string;
  pdfUrl: string | null;
  invoiceNumber: string;
  messageText: string;
  bodyParams: string[];
}) => Promise<WhatsAppTransportResult>;

export function encryptAccessToken(plainToken: string): string {
  const clean = plainToken.trim();
  if (!clean) return "";
  return encryptSecret(clean);
}

export function decryptAccessToken(storedToken: string | null | undefined): string | null {
  if (!storedToken) return null;
  const parts = storedToken.split(":");
  if (parts.length === 3) {
    return decryptSecret(storedToken);
  }
  return storedToken;
}

/**
 * Reads a stored access token. `unreadable` is true when a ciphertext is stored but no key in
 * the current key ring can decrypt it (e.g. encrypted under a retired key or a placeholder):
 * such a sender must be shown as RECONNECT_REQUIRED and must not be used, never as CONNECTED.
 */
export function readStoredAccessToken(stored: string | null | undefined): { token: string | null; unreadable: boolean } {
  if (!stored) return { token: null, unreadable: false };
  const token = decryptAccessToken(stored);
  return { token, unreadable: !token };
}

/**
 * Resolves WhatsApp Business API config strictly within a tenant/outlet.
 * Checks outlet-specific override first, then tenant-level RestaurantSetting.
 */
export async function resolveWhatsAppConfig(
  tenantId: string,
  outletId?: string | null,
  options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
): Promise<ResolvedWhatsAppConfig> {
  const queryConfig = async (db: Prisma.TransactionClient | typeof prisma) => {
    const setting = await db.restaurantSetting.findUnique({ where: { tenantId } });
    const outletConfigs = await db.outletWhatsAppConfig.findMany({
      where: { tenantId },
      orderBy: { createdAt: "asc" },
    });
    return { setting, outletConfigs };
  };

  const { setting, outletConfigs } =
    options?.tx || options?.rlsContext
      ? await withOptionalRlsTransaction(
          options.rlsContext || { tenantId, outletId: outletId ?? null, accessMode: "tenant_member" },
          (dbTx) => queryConfig(dbTx),
          { tx: options?.tx }
        )
      : await queryConfig(prisma);

  const outletCfg = outletId ? outletConfigs.find((o) => o.outletId === outletId) || null : null;
  const defaultOutletCfg =
    outletConfigs.find((o) => o.isDefaultSender && o.status === "CONNECTED") || null;
  const explicitDefaultOutlet = setting?.defaultWhatsAppOutletId
    ? outletConfigs.find(
        (o) => o.outletId === setting.defaultWhatsAppOutletId && o.status === "CONNECTED"
      ) || null
    : defaultOutletCfg;

  const sendPdfTaxInvoice = setting?.whatsappSendPdfTaxInvoice ?? true;
  const sendPaymentConfirmation = setting?.whatsappSendPaymentConfirm ?? true;
  const sendOrderConfirmation = setting?.whatsappSendOrderConfirm ?? false;

  if (
    outletCfg &&
    outletCfg.status !== "DISCONNECTED" &&
    (outletCfg.connectionMode === "PLATFORM_GATEWAY" || (outletCfg.phoneNumberId && outletCfg.accessTokenEnc))
  ) {
    const stored = readStoredAccessToken(outletCfg.accessTokenEnc);
    return {
      source: "OUTLET",
      enabled: stored.unreadable ? false : outletCfg.enabled,
      sendPdfTaxInvoice,
      sendPaymentConfirmation,
      sendOrderConfirmation,
      phoneNumberId: outletCfg.phoneNumberId || "PLATFORM_MANAGED",
      wabaId: outletCfg.wabaId,
      displayPhone: outletCfg.displayPhone,
      accessToken: outletCfg.accessTokenEnc ? stored.token : "PLATFORM_MANAGED_TOKEN",
      templateName: outletCfg.templateName || setting?.whatsappTemplateName || "order_invoice_utility",
      connectionMode: outletCfg.connectionMode || "PLATFORM_GATEWAY",
      isCoexistence: Boolean(outletCfg.isCoexistence),
      status: stored.unreadable ? "RECONNECT_REQUIRED" : outletCfg.status || "CONNECTED",
      connectedAt: outletCfg.connectedAt || null,
      lastVerifiedAt: outletCfg.lastVerifiedAt || null,
    };
  }

  if (
    explicitDefaultOutlet &&
    explicitDefaultOutlet.phoneNumberId &&
    explicitDefaultOutlet.accessTokenEnc
  ) {
    const stored = readStoredAccessToken(explicitDefaultOutlet.accessTokenEnc);
    return {
      source: "OUTLET",
      enabled: stored.unreadable
        ? false
        : setting
          ? setting.autoSendWhatsAppInvoice && explicitDefaultOutlet.enabled
          : explicitDefaultOutlet.enabled,
      sendPdfTaxInvoice,
      sendPaymentConfirmation,
      sendOrderConfirmation,
      phoneNumberId: explicitDefaultOutlet.phoneNumberId,
      wabaId: explicitDefaultOutlet.wabaId,
      displayPhone: explicitDefaultOutlet.displayPhone,
      accessToken: stored.token,
      templateName: explicitDefaultOutlet.templateName || setting?.whatsappTemplateName || "order_invoice_utility",
      connectionMode: explicitDefaultOutlet.connectionMode || "EMBEDDED_SIGNUP",
      isCoexistence: Boolean(explicitDefaultOutlet.isCoexistence),
      status: stored.unreadable ? "RECONNECT_REQUIRED" : explicitDefaultOutlet.status || "CONNECTED",
      connectedAt: explicitDefaultOutlet.connectedAt || null,
      lastVerifiedAt: explicitDefaultOutlet.lastVerifiedAt || null,
    };
  }

  if (setting) {
    const isPlatformGateway = setting.whatsappConnectionMode === "PLATFORM_GATEWAY";
    const stored = readStoredAccessToken(setting.whatsappAccessToken);
    const token = stored.token;
    const hasCreds = Boolean((setting.whatsappPhoneNumberId && token) || isPlatformGateway);
    const notDisconnected = setting.whatsappConnectionStatus !== "DISCONNECTED";
    return {
      source: hasCreds ? "TENANT" : "NONE",
      enabled: stored.unreadable ? false : setting.autoSendWhatsAppInvoice,
      sendPdfTaxInvoice,
      sendPaymentConfirmation,
      sendOrderConfirmation,
      phoneNumberId: notDisconnected ? (setting.whatsappPhoneNumberId || (isPlatformGateway ? "PLATFORM_MANAGED" : null)) : null,
      wabaId: setting.whatsappWabaId || null,
      displayPhone: setting.whatsappDisplayPhone || null,
      accessToken: notDisconnected ? (token || (isPlatformGateway ? "PLATFORM_MANAGED_TOKEN" : null)) : null,
      templateName: setting.whatsappTemplateName || "order_invoice_utility",
      connectionMode: setting.whatsappConnectionMode || (isPlatformGateway ? "PLATFORM_GATEWAY" : "EMBEDDED_SIGNUP"),
      isCoexistence: Boolean(setting.whatsappCoexistence),
      status: stored.unreadable
        ? "RECONNECT_REQUIRED"
        : hasCreds && notDisconnected
          ? setting.whatsappConnectionStatus || "CONNECTED"
          : setting.whatsappConnectionStatus || "NOT_CONFIGURED",
      connectedAt: setting.whatsappConnectedAt || null,
      lastVerifiedAt: setting.whatsappLastVerifiedAt || null,
    };
  }

  return {
    source: "NONE",
    enabled: false,
    sendPdfTaxInvoice: true,
    sendPaymentConfirmation: true,
    sendOrderConfirmation: false,
    phoneNumberId: null,
    wabaId: null,
    displayPhone: null,
    accessToken: null,
    templateName: "order_invoice_utility",
    connectionMode: "EMBEDDED_SIGNUP",
    isCoexistence: false,
    status: "NOT_CONFIGURED",
    connectedAt: null,
    lastVerifiedAt: null,
  };
}

/**
 * Builds the exact transactional invoice WhatsApp message copy.
 */
export function formatWhatsAppBillMessage(params: FormattedWhatsAppBillParams): string {
  const formattedTotal = formatINR(params.totalPaise).replace(/^₹\s*/, "");
  const paymentSummary = `${params.paymentStatus}${params.paymentMethod ? ` (${params.paymentMethod})` : ""}`;

  return (
    `Hello ${params.customerName || "Valued Guest"},\n\n` +
    `Thank you for visiting ${params.restaurantName}!\n\n` +
    `Your bill ${params.invoiceNumber} has been generated.\n\n` +
    `Amount: ₹${formattedTotal}\n` +
    `Payment: ${paymentSummary}\n\n` +
    `Your invoice is attached as a PDF.\n\n` +
    `Thank you for choosing us!\n\n` +
    `Powered by RestroNex.`
  );
}

/**
 * Validates & normalizes customer phone numbers with explicit country-code checking (E.164 digits without '+').
 */
export function validateAndNormalizeWhatsAppPhone(
  rawPhone: string,
  defaultCountryCode = "91"
): { valid: true; waDigits: string; e164: string } | { valid: false; error: string } {
  const trimmed = (rawPhone || "").trim();
  if (!trimmed) {
    return { valid: false, error: "Customer mobile number is required for WhatsApp delivery." };
  }
  // Reject non-phone alphabetic characters
  if (/[a-zA-Z]/.test(trimmed) || !/^[\d\s+\-().]+$/.test(trimmed)) {
    return { valid: false, error: "Phone number contains invalid characters." };
  }

  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");

  if (hasPlus) {
    if (digits.length < 8 || digits.length > 15 || digits.startsWith("0")) {
      return { valid: false, error: "Enter a valid international number with country code (e.g. +91 9876543210)." };
    }
    if (digits.startsWith("91")) {
      const local = digits.slice(2);
      if (!/^[6-9]\d{9}$/.test(local)) {
        return { valid: false, error: "Enter a valid 10-digit Indian mobile number after +91." };
      }
    }
    return { valid: true, waDigits: digits, e164: `+${digits}` };
  }

  // Without leading '+': handle standard 10-digit Indian numbers or 12-digit 91xxxxxxxxxx
  if (digits.length === 10 && defaultCountryCode === "91") {
    if (!/^[6-9]\d{9}$/.test(digits)) {
      return { valid: false, error: "Enter a valid 10-digit Indian mobile number starting with 6–9 or include country code (+)." };
    }
    const full = `91${digits}`;
    return { valid: true, waDigits: full, e164: `+${full}` };
  }

  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]\d{9}$/.test(digits.slice(2))) {
    return { valid: true, waDigits: digits, e164: `+${digits}` };
  }

  if (digits.length >= 11 && digits.length <= 15 && !digits.startsWith("0")) {
    return { valid: true, waDigits: digits, e164: `+${digits}` };
  }

  return {
    valid: false,
    error: "Invalid phone number or missing country code (e.g. +91 9876543210).",
  };
}

/**
 * Normalizes phone numbers to international standard format (E.164 digits without '+' for Meta API).
 */
export function normalizeWhatsAppPhone(rawPhone: string): string {
  const digits = (rawPhone || "").replace(/\D/g, "");
  if (digits.length === 10) {
    return `91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits;
  }
  return digits;
}

export async function defaultMetaWhatsAppTransport(req: {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  templateName: string;
  pdfUrl: string | null;
  invoiceNumber: string;
  messageText: string;
  bodyParams: string[];
}): Promise<WhatsAppTransportResult> {
  const isPlatform = req.phoneNumberId === "PLATFORM_MANAGED" || req.accessToken === "PLATFORM_MANAGED_TOKEN";
  const platformPhoneId = process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID?.trim();
  const platformToken = process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN?.trim();

  if (isPlatform && (!platformPhoneId || !platformToken)) {
    return {
      ok: false,
      error: "NOT_CONFIGURED: Platform WhatsApp gateway credentials are not configured on the server.",
    };
  }

  const effectivePhoneId = isPlatform ? platformPhoneId! : req.phoneNumberId;
  const effectiveToken = isPlatform ? platformToken! : req.accessToken;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const templateComponents: any[] = [];
    if (req.pdfUrl) {
      templateComponents.push({
        type: "header",
        parameters: [
          {
            type: "document",
            document: {
              link: req.pdfUrl,
              filename: `${req.invoiceNumber}.pdf`,
            },
          },
        ],
      });
    }
    templateComponents.push({
      type: "body",
      parameters: req.bodyParams.map((txt) => ({ type: "text", text: txt })),
    });

    const endpoint = `https://graph.facebook.com/v21.0/${effectivePhoneId}/messages`;
    const metaRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${effectiveToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: req.to,
        type: "template",
        template: {
          name: req.templateName || "order_invoice_utility",
          language: { code: "en" },
          components: templateComponents,
        },
      }),
      signal: controller.signal,
    });

    const metaJson = await metaRes.json().catch(() => ({}));
    if (!metaRes.ok) {
      return {
        ok: false,
        error: metaJson.error?.message || `Meta Cloud API HTTP ${metaRes.status}`,
      };
    }

    return {
      ok: true,
      wamid: metaJson.messages?.[0]?.id || null,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.name === "AbortError" ? "Meta WhatsApp API request timed out" : err?.message || "Network error",
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Automatically checks consent & credentials, generates signed private invoice PDF,
 * creates an idempotent delivery job, and sends via official Meta Cloud API.
 * Never throws or blocks POS bill closing.
 */
export async function queueAndSendWhatsAppInvoice(
  orderId: string,
  options?: {
    skipImmediateDispatch?: boolean;
    baseUrl?: string;
    transport?: WhatsAppTransport;
    rlsContext?: RlsContextParams;
  }
): Promise<{
  queued: boolean;
  queueId?: string;
  status: string;
  reason?: string;
}> {
  const runDb = async <T>(
    fn: (db: Prisma.TransactionClient | typeof prisma, tx?: Prisma.TransactionClient) => Promise<T>,
    rlsOverride?: RlsContextParams
  ): Promise<T> => {
    const ctx = rlsOverride || options?.rlsContext;
    if (ctx) {
      return withOptionalRlsTransaction(ctx, (dbTx) => fn(dbTx, dbTx));
    }
    return fn(prisma, undefined);
  };

  try {
    const prep = await runDb(async (db, dbTx) => {
      const order = await db.order.findUnique({
        where: { id: orderId },
        include: {
          tenant: { include: { settings: true } },
          outlet: true,
          items: {
            include: {
              addons: true,
            },
          },
          invoice: true,
          table: true,
          payments: { orderBy: { createdAt: "desc" }, take: 1 },
        },
      });

      if (!order) return { early: { queued: false, status: "NOT_CONFIGURED", reason: "Order not found" } };

      const rawPhone = (order.customerPhone || "").trim();
      if (!rawPhone) {
        await db.order
          .update({ where: { id: order.id }, data: { whatsappStatus: "NOT_CONFIGURED" } })
          .catch(() => {});
        return { early: { queued: false, status: "NOT_CONFIGURED", reason: "Customer phone not provided" } };
      }

      const cfg = await resolveWhatsAppConfig(order.tenantId, order.outletId, { tx: dbTx });

      if (!cfg.enabled || !cfg.phoneNumberId || !cfg.accessToken || cfg.status === "DISCONNECTED") {
        await db.order
          .update({ where: { id: order.id }, data: { whatsappStatus: "NOT_CONFIGURED" } })
          .catch(() => {});
        return {
          early: {
            queued: false,
            status: "NOT_CONFIGURED",
            reason: !cfg.enabled
              ? "Automatic WhatsApp invoice delivery is disabled"
              : "WhatsApp Business account is not connected",
          },
        };
      }

      const phoneCheck = validateAndNormalizeWhatsAppPhone(rawPhone);
      if (!phoneCheck.valid && "error" in phoneCheck) {
        await db.order
          .update({ where: { id: order.id }, data: { whatsappStatus: "FAILED" } })
          .catch(() => {});
        await db.whatsAppDeliveryLog.create({
          data: {
            tenantId: order.tenantId,
            outletId: order.outletId,
            orderId: order.id,
            recipientPhone: rawPhone.slice(0, 32),
            templateName: cfg.templateName,
            status: "FAILED",
            errorMessage: phoneCheck.error,
            metadataJson: JSON.stringify({ validationFailure: true }),
          },
        });
        return {
          early: {
            queued: false,
            status: "FAILED",
            reason: phoneCheck.error,
          },
        };
      }
      if (!("waDigits" in phoneCheck)) {
        return { early: { queued: false, status: "FAILED", reason: "Invalid phone number" } };
      }
      const normalizedPhone = phoneCheck.waDigits;

      // Strict transactional consent & STOP opt-out enforcement (sequential inside single tx client)
      const consentRecord = await db.customerConsent.findUnique({
        where: {
          tenantId_phone_channel: {
            tenantId: order.tenantId,
            phone: normalizedPhone,
            channel: "WHATSAPP",
          },
        },
      });
      const rawConsent = await db.customerConsent.findUnique({
        where: {
          tenantId_phone_channel: {
            tenantId: order.tenantId,
            phone: rawPhone,
            channel: "WHATSAPP",
          },
        },
      });

      const explicitlyOptedOut = consentRecord?.optIn === false || rawConsent?.optIn === false;
      const hasConsent =
        !explicitlyOptedOut &&
        (order.whatsappConsent === true || consentRecord?.optIn === true || rawConsent?.optIn === true);

      if (!hasConsent) {
        const reasonMsg = explicitlyOptedOut
          ? "Customer opted out of WhatsApp invoice delivery"
          : "Customer WhatsApp consent required at checkout";
        await db.order
          .update({ where: { id: order.id }, data: { whatsappStatus: "OPTED_OUT" } })
          .catch(() => {});
        return {
          early: {
            queued: false,
            status: "OPTED_OUT",
            reason: reasonMsg,
          },
        };
      }

      if (!cfg.sendPdfTaxInvoice && !cfg.sendPaymentConfirmation) {
        await db.order
          .update({ where: { id: order.id }, data: { whatsappStatus: "NOT_CONFIGURED" } })
          .catch(() => {});
        return {
          early: {
            queued: false,
            status: "NOT_CONFIGURED",
            reason: "PDF invoice and payment confirmation messages are turned off in settings",
          },
        };
      }

      const idempotencyKey = `inv_bill_${order.id}`;
      const existingQueue = await db.whatsAppMessageQueue.findUnique({
        where: {
          tenantId_idempotencyKey: {
            tenantId: order.tenantId,
            idempotencyKey,
          },
        },
      });

      if (existingQueue) {
        return {
          early: {
            queued: true,
            queueId: existingQueue.id,
            status: existingQueue.status,
            reason: "Already queued/processed idempotently",
          },
        };
      }

      return { early: null, order, cfg, normalizedPhone, idempotencyKey };
    });

    if (prep.early) return prep.early;
    const { order, cfg, normalizedPhone, idempotencyKey } = prep;

    // Generate & save invoice PDF OUTSIDE open DB transaction (external Storage upload)
    let pdfUrl: string | null = null;
    const invoiceNumber = order.invoice?.invoiceNumber || `INV-${order.orderNumber.replace("ORD-", "")}`;
    if (cfg.sendPdfTaxInvoice) {
      pdfUrl = order.invoice?.fileUrl || null;
      try {
        const persisted = await generateAndPersistInvoicePdf(order.id, options?.baseUrl, {
          rlsContext: options?.rlsContext,
        });
        if (persisted?.signedPdfUrl) {
          pdfUrl = persisted.signedPdfUrl;
        }
      } catch (pdfErr) {
        console.warn("[WhatsApp] PDF storage persistence warning:", pdfErr);
      }
      if (!pdfUrl) {
        pdfUrl = buildSignedInvoicePdfUrl(order.tenantId, invoiceNumber, options?.baseUrl);
      }
    }

    const orderDate = new Date(order.createdAt);
    const dateStr = orderDate.toLocaleDateString("en-IN", {
      timeZone: normalizeTimeZone(order.tenant.timeZone),
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
    const timeStr = orderDate.toLocaleTimeString("en-IN", {
      timeZone: normalizeTimeZone(order.tenant.timeZone),
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    const payment = order.payments?.[0];
    const isPaid = order.isPaid || payment?.status === "COMPLETED";

    const messageText = formatWhatsAppBillMessage({
      restaurantName: order.tenant.settings?.receiptHeader || order.tenant.name,
      customerName: order.customerName || "Valued Guest",
      invoiceNumber,
      orderType: order.type,
      tableNumber: order.table?.number || null,
      invoiceDate: dateStr,
      invoiceTime: timeStr,
      items: order.items.map((it: any) => {
        let modifiers: any[] = [];
        if (Array.isArray(it.addons) && it.addons.length > 0) {
          modifiers = it.addons.map((a: any) => ({
            name: a.optionNameSnapshot,
            pricePaise: a.pricePaiseSnapshot,
          }));
        } else if (it.modifiersJson) {
          try {
            const parsed = JSON.parse(it.modifiersJson);
            if (Array.isArray(parsed)) modifiers = parsed;
          } catch {}
        }
        return {
          name: it.name,
          quantity: it.quantity,
          unitPricePaise: it.unitPricePaise,
          totalPaise: it.totalPaise,
          modifiers,
        };
      }),
      subtotalPaise: order.subtotalPaise,
      discountPaise: order.discountPaise,
      cgstPaise: Math.floor(order.taxPaise / 2),
      sgstPaise: order.taxPaise - Math.floor(order.taxPaise / 2),
      otherTaxesPaise: order.serviceChargePaise || 0,
      totalPaise: order.totalPaise,
      paymentMethod: payment?.method || (isPaid ? "UPI" : "UNPAID"),
      paymentStatus: isPaid ? "PAID" : "UNPAID",
      transactionId: payment?.reference || order.orderNumber,
      outletName: order.outlet.name,
      pdfUrl,
    });

    let queueRecord;
    try {
      queueRecord = await runDb(async (db) => {
        const created = await db.whatsAppMessageQueue.create({
          data: {
            tenantId: order.tenantId,
            outletId: order.outletId,
            orderId: order.id,
            invoiceId: order.invoice?.id || null,
            invoiceNumber,
            recipientPhone: normalizedPhone,
            customerName: order.customerName || "Valued Guest",
            messageType: "INVOICE_BILL",
            idempotencyKey,
            status: "QUEUED",
            pdfUrl,
            messageText,
          },
        });
        await db.order
          .update({
            where: { id: order.id },
            data: { whatsappStatus: "QUEUED" },
          })
          .catch(() => {});
        return created;
      });
    } catch (createErr: any) {
      if (createErr?.code === "P2002") {
        const raceExisting = await runDb((db) =>
          db.whatsAppMessageQueue.findUnique({
            where: {
              tenantId_idempotencyKey: {
                tenantId: order.tenantId,
                idempotencyKey,
              },
            },
          })
        );
        if (raceExisting) {
          return {
            queued: true,
            queueId: raceExisting.id,
            status: raceExisting.status,
            reason: "Already queued idempotently",
          };
        }
      }
      throw createErr;
    }

    if (options?.skipImmediateDispatch) {
      return { queued: true, queueId: queueRecord.id, status: "QUEUED" };
    }

    const dispatchResult = await dispatchWhatsAppQueueItem(queueRecord.id, options?.transport, {
      rlsContext: options?.rlsContext,
    });
    return {
      queued: true,
      queueId: queueRecord.id,
      status: dispatchResult.status,
      reason: dispatchResult.error,
    };
  } catch (err: any) {
    console.error("[WhatsApp] queueAndSendWhatsAppInvoice error:", err);
    return {
      queued: false,
      status: "FAILED",
      reason: err.message || "Failed to queue WhatsApp message",
    };
  }
}

/**
 * Dispatches an individual queued WhatsApp bill item using the official Meta Cloud API.
 */
export async function dispatchWhatsAppQueueItem(
  queueId: string,
  transport: WhatsAppTransport = defaultMetaWhatsAppTransport,
  options?: { rlsContext?: RlsContextParams }
): Promise<{
  success: boolean;
  status: string;
  error?: string;
  wamid?: string | null;
}> {
  const runDb = async <T>(
    fn: (db: Prisma.TransactionClient | typeof prisma, tx?: Prisma.TransactionClient) => Promise<T>
  ): Promise<T> => {
    if (options?.rlsContext) {
      return withOptionalRlsTransaction(options.rlsContext, (dbTx) => fn(dbTx, dbTx));
    }
    return fn(prisma, undefined);
  };

  const preflight = await runDb(async (db, dbTx) => {
    const item = await db.whatsAppMessageQueue.findUnique({
      where: { id: queueId },
      include: {
        tenant: { include: { settings: true } },
        order: { include: { outlet: true, invoice: true, payments: { take: 1, orderBy: { createdAt: "desc" } } } },
      },
    });

    if (!item) return { early: { success: false, status: "NOT_FOUND", error: "Queue item not found" } };

    // Avoid duplicating already-delivered/sent jobs during retry worker passes unless explicitly reset to QUEUED
    if (item.status === "SENT" || item.status === "DELIVERED" || item.status === "READ") {
      return { early: { success: true, status: item.status, wamid: item.wamid } };
    }

    const cfg = await resolveWhatsAppConfig(item.tenantId, item.outletId, { tx: dbTx });

    if (!cfg.phoneNumberId || !cfg.accessToken) {
      await db.whatsAppMessageQueue.update({
        where: { id: queueId },
        data: {
          status: "NOT_CONFIGURED",
          lastError: "WhatsApp Business Phone Number ID or Access Token missing",
          updatedAt: new Date(),
        },
      });
      await db.order
        .update({ where: { id: item.orderId }, data: { whatsappStatus: "NOT_CONFIGURED" } })
        .catch(() => {});
      return {
        early: {
          success: false,
          status: "NOT_CONFIGURED",
          error: "WhatsApp Business credentials not configured",
        },
      };
    }

    // Atomic conditional claim so concurrent cron workers cannot dispatch the same job twice
    const claimed = await db.whatsAppMessageQueue.updateMany({
      where: {
        id: queueId,
        tenantId: item.tenantId,
        status: { in: ["QUEUED", "FAILED", "NOT_CONFIGURED"] },
      },
      data: { status: "SENDING", updatedAt: new Date() },
    });
    if (claimed.count === 0) {
      return {
        early: {
          success: item.status === "SENT" || item.status === "DELIVERED" || item.status === "READ",
          status: item.status === "SENDING" ? "IN_PROGRESS" : item.status,
          wamid: item.wamid,
        },
      };
    }

    return { early: null, item, cfg };
  });

  if (preflight.early) return preflight.early;
  const { item, cfg } = preflight;

  const order = item.order;
  const restaurantName = item.tenant.settings?.receiptHeader || item.tenant.name;
  const invoiceNumber = item.invoiceNumber || order?.invoice?.invoiceNumber || order?.orderNumber || "INV";
  const cleanAmount = formatINR(order?.totalPaise || 0).replace(/^₹\s*/, "");
  const payment = order?.payments?.[0];
  const isPaid = order?.isPaid || payment?.status === "COMPLETED";
  const paymentSummary = `${isPaid ? "PAID" : "UNPAID"}${payment?.method ? ` (${payment.method})` : ""}`;

  // External Meta HTTP call executes OUTSIDE open DB transaction
  const transportRes = await transport({
    phoneNumberId: cfg.phoneNumberId!,
    accessToken: cfg.accessToken!,
    to: item.recipientPhone,
    templateName: cfg.templateName,
    pdfUrl: item.pdfUrl,
    invoiceNumber,
    messageText: item.messageText || "",
    bodyParams: [
      item.customerName || "Valued Guest",
      restaurantName,
      invoiceNumber,
      cleanAmount,
      paymentSummary,
    ],
  });

  const now = new Date();
  const nextStatus = transportRes.ok ? "SENT" : "FAILED";
  const wamid = transportRes.ok ? transportRes.wamid || null : null;
  const errorMsg = transportRes.ok ? null : transportRes.error || "Meta Cloud API delivery failed";

  const nextRetryCount = item.retryCount + (nextStatus === "FAILED" ? 1 : 0);
  const nextRetryAt =
    nextStatus === "FAILED" && nextRetryCount < item.maxRetries
      ? new Date(Date.now() + 60_000 * Math.pow(2, item.retryCount))
      : null;

  await runDb(async (db) => {
    await db.whatsAppMessageQueue.update({
      where: { id: queueId },
      data: {
        status: nextStatus,
        wamid,
        lastError: errorMsg,
        sentAt: nextStatus === "SENT" ? now : undefined,
        retryCount: nextRetryCount,
        nextRetryAt,
        updatedAt: now,
      },
    });

    if (item.orderId) {
      await db.order
        .update({
          where: { id: item.orderId },
          data: { whatsappStatus: nextStatus },
        })
        .catch(() => {});
    }

    await db.whatsAppDeliveryLog.create({
      data: {
        tenantId: item.tenantId,
        outletId: item.outletId,
        orderId: item.orderId,
        recipientPhone: item.recipientPhone,
        templateName: cfg.templateName,
        messageId: wamid,
        status: nextStatus,
        errorMessage: errorMsg,
        invoiceUrl: item.pdfUrl,
        metadataJson: JSON.stringify({
          invoiceNumber,
          queueId: item.id,
          retryCount: nextRetryCount,
          configSource: cfg.source,
        }),
      },
    });
  });

  return {
    success: nextStatus === "SENT",
    status: nextStatus,
    error: errorMsg || undefined,
    wamid,
  };
}
