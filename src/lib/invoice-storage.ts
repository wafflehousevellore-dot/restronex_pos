import { normalizeTimeZone } from "@/lib/timezone";
import crypto from "crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { withOptionalRlsTransaction, type RlsContextParams } from "./rls-context";
import { generateInvoicePDF, InvoicePDFData } from "./invoice-pdf";
import { resolveInvoiceTaxBreakdown } from "./money";
import { createSupabaseAdminClient } from "./supabase";
import { STORAGE_BUCKETS } from "./supabase-storage";

const MIN_INVOICE_SECRET_LENGTH = 32;
let warnedMissingInvoiceSecret = false;

function getOptionalInvoiceSigningKey(): string | null {
  const secret = process.env.INVOICE_SIGNING_SECRET?.trim();
  if (secret && secret.length >= MIN_INVOICE_SECRET_LENGTH) {
    return secret;
  }
  if (!warnedMissingInvoiceSecret) {
    warnedMissingInvoiceSecret = true;
    console.error(
      "[security] INVOICE_SIGNING_SECRET is missing or shorter than 32 characters. Invoice token signing/verification is disabled (fail-closed)."
    );
  }
  return null;
}

function getInvoiceSigningKey(): string {
  const secret = getOptionalInvoiceSigningKey();
  if (!secret) {
    throw new Error(
      "INVOICE_SIGNING_SECRET_MISSING: configure INVOICE_SIGNING_SECRET (minimum 32 characters)"
    );
  }
  return secret;
}

export function signInvoiceAccessToken(
  tenantId: string,
  invoiceNumber: string,
  ttlSeconds = 60 * 60 * 24 * 7
): { exp: number; sig: string } {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${tenantId}:${invoiceNumber}:${exp}`;
  const sig = crypto
    .createHmac("sha256", getInvoiceSigningKey())
    .update(payload)
    .digest("base64url");
  return { exp, sig };
}

export function verifyInvoiceAccessToken(
  tenantId: string,
  invoiceNumber: string,
  expStr: string | null,
  sig: string | null
): boolean {
  if (!expStr || !sig) return false;
  const key = getOptionalInvoiceSigningKey();
  if (!key) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Math.floor(Date.now() / 1000) > exp) return false;

  const expected = crypto
    .createHmac("sha256", key)
    .update(`${tenantId}:${invoiceNumber}:${exp}`)
    .digest("base64url");

  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function buildSignedInvoicePdfUrl(
  tenantId: string,
  invoiceNumber: string,
  baseUrl?: string
): string {
  const origin =
    (baseUrl || process.env.NEXT_PUBLIC_APP_URL || "https://www.restronexpos.com").replace(/\/$/, "");
  const { exp, sig } = signInvoiceAccessToken(tenantId, invoiceNumber);
  return `${origin}/api/invoices/${encodeURIComponent(invoiceNumber)}/pdf?tid=${encodeURIComponent(tenantId)}&exp=${exp}&sig=${encodeURIComponent(sig)}`;
}

export async function loadInvoicePdfPayload(
  invoiceNumber: string,
  tenantId?: string,
  options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
) {
  const runQuery = async (db: Prisma.TransactionClient | typeof prisma) => {
    const inv = await db.invoiceRecord.findFirst({
      where: tenantId
        ? {
            tenantId,
            OR: [{ invoiceNumber }, { order: { orderNumber: invoiceNumber } }],
          }
        : {
            OR: [{ invoiceNumber }, { order: { orderNumber: invoiceNumber } }],
          },
      include: {
        tenant: { include: { settings: true } },
        order: {
          include: {
            items: {
              include: {
                addons: true,
              },
            },
            outlet: true,
            table: true,
            payments: { orderBy: { createdAt: "desc" }, take: 1 },
          },
        },
      },
    });
    if (!inv) return null;
    const taxConfigs = await db.taxConfig
      .findMany({
        where: { tenantId: inv.tenantId },
        select: { name: true, rateBps: true, isActive: true },
      })
      .catch(() => []);
    return { inv, taxConfigs };
  };

  const loaded =
    options?.tx || options?.rlsContext
      ? await withOptionalRlsTransaction(
          options.rlsContext || { tenantId: tenantId ?? null, accessMode: "tenant_member" },
          (tx) => runQuery(tx),
          { tx: options?.tx }
        )
      : await runQuery(prisma);

  if (!loaded || !loaded.inv || !loaded.inv.order) return null;
  const { inv: invoice, taxConfigs } = loaded;

  const order = invoice.order;
  const tenant = invoice.tenant;
  const outlet = order.outlet;
  const setting = tenant.settings;
  const payment = order.payments?.[0];

  const orderDate = new Date(order.createdAt);
  const dateFormatted = orderDate.toLocaleDateString("en-IN", {
    timeZone: normalizeTimeZone(tenant.timeZone),
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const timeFormatted = orderDate.toLocaleTimeString("en-IN", {
    timeZone: normalizeTimeZone(tenant.timeZone),
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  const isPaid = order.isPaid || payment?.status === "COMPLETED";

  const taxablePaise = Math.max(0, invoice.subtotalPaise - invoice.discountPaise);
  const taxBreakdown = resolveInvoiceTaxBreakdown({
    taxConfigs,
    taxablePaise,
    recordedTaxPaise: invoice.taxPaise,
  });

  const pdfData: InvoicePDFData = {
    restaurantName: setting?.receiptHeader || tenant.name || "RestroNex Restaurant",
    outletName: outlet.name,
    outletAddress: outlet.address,
    outletCity: outlet.city,
    outletPhone: outlet.phone,
    gstin: setting?.gstNumber || null,
    fssai: setting?.fssaiNumber || null,
    invoiceNumber: invoice.invoiceNumber,
    orderNumber: order.orderNumber,
    date: dateFormatted,
    time: timeFormatted,
    orderType: order.type,
    tableName: order.table?.number || null,
    staffName: "Staff POS",
    customerName: invoice.customerName || order.customerName || "Valued Guest",
    customerPhone: invoice.customerPhone || order.customerPhone || null,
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
        notes: it.notes || null,
      };
    }),
    subtotalPaise: invoice.subtotalPaise,
    discountPaise: invoice.discountPaise,
    cgstPaise: taxBreakdown.cgstPaise,
    sgstPaise: taxBreakdown.sgstPaise,
    otherTaxesPaise: (order.serviceChargePaise || 0) + taxBreakdown.otherTaxPaise,
    cgstRateBps: taxBreakdown.cgstBps,
    sgstRateBps: taxBreakdown.sgstBps,
    otherTaxRateBps: taxBreakdown.otherTaxBps,
    totalPaise: invoice.totalPaise,
    paymentMethod: payment?.method || (order.isPaid ? "UPI" : "UNPAID"),
    paymentStatus: isPaid ? "PAID" : "UNPAID",
    transactionId: payment?.reference || order.orderNumber,
  };

  return { invoice, pdfData };
}

export interface InvoiceStorageBucketHandle {
  upload: (
    path: string,
    fileBody: Buffer | Uint8Array,
    fileOptions?: { contentType?: string; upsert?: boolean }
  ) => Promise<{ data: { path: string } | null; error: { message?: string } | null }>;
}

export interface InvoiceStorageAdminClient {
  storage: {
    from: (bucket: string) => InvoiceStorageBucketHandle;
  };
}

export interface PersistedInvoicePdfResult {
  invoiceNumber: string;
  pdfBuffer: Buffer;
  pdfStoragePath: string | null;
  signedPdfUrl: string;
  storagePersisted: boolean;
  storageSkippedReason: string | null;
  storageError: string | null;
  storageAttempts: number;
  metadataUpdated: boolean;
}

export interface PersistInvoicePdfOptions {
  tx?: Prisma.TransactionClient;
  rlsContext?: RlsContextParams;
  storageClient?: InvoiceStorageAdminClient;
  maxUploadAttempts?: number;
  retryDelayMs?: number;
  skipIfAlreadyStored?: boolean;
}

async function uploadPdfWithRetry(params: {
  storageClient: InvoiceStorageAdminClient;
  targetPath: string;
  pdfBuffer: Buffer;
  maxAttempts: number;
  retryDelayMs: number;
}): Promise<{ path: string | null; error: string | null; attempts: number }> {
  let attempts = 0;
  let lastError: string | null = null;

  for (let attempt = 1; attempt <= params.maxAttempts; attempt++) {
    attempts = attempt;
    try {
      const { data, error } = await params.storageClient.storage
        .from(STORAGE_BUCKETS.PRIVATE_DOCS)
        .upload(params.targetPath, params.pdfBuffer, {
          contentType: "application/pdf",
          upsert: true,
        });

      if (!error && data?.path) {
        return { path: data.path, error: null, attempts };
      }
      lastError = error?.message || "Unknown Supabase Storage upload error";
    } catch (err: any) {
      lastError = err?.message || String(err);
    }

    if (attempt < params.maxAttempts && params.retryDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, params.retryDelayMs * attempt));
    }
  }

  return { path: null, error: lastError, attempts };
}

/**
 * Generates invoice PDF and persists to Supabase Storage private bucket `restaurant-documents`
 * under tenant-isolated path `${tenantId}/receipts/${invoiceNumber}.pdf`.
 */
export async function generateAndPersistInvoicePdf(
  orderId: string,
  baseUrl?: string,
  options?: PersistInvoicePdfOptions
): Promise<PersistedInvoicePdfResult | null> {
  const runScoped = async <T>(fn: (db: Prisma.TransactionClient | typeof prisma) => Promise<T>): Promise<T> => {
    if (options?.tx || options?.rlsContext) {
      return withOptionalRlsTransaction(
        options.rlsContext || { accessMode: "tenant_member" },
        (dbTx) => fn(dbTx),
        { tx: options?.tx }
      );
    }
    return fn(prisma);
  };

  const loaded = await runScoped(async (db) => {
    const inv = await db.invoiceRecord.findUnique({ where: { orderId } });
    if (!inv) return null;
    const payload = await loadInvoicePdfPayload(inv.invoiceNumber, inv.tenantId, {
      tx: db === prisma ? undefined : (db as Prisma.TransactionClient),
    });
    if (!payload) return null;
    return { inv, payload };
  });

  if (!loaded) {
    console.warn("[InvoiceStorage] Skipped PDF generation: invoice record not found", {
      orderId,
      hasRlsContext: Boolean(options?.rlsContext),
    });
    return null;
  }
  const { inv, payload } = loaded;

  const pdfBuffer = await generateInvoicePDF(payload.pdfData);
  const signedPdfUrl =
    options?.skipIfAlreadyStored && inv.fileUrl && inv.pdfStoragePath
      ? inv.fileUrl
      : buildSignedInvoicePdfUrl(inv.tenantId, inv.invoiceNumber, baseUrl);
  const targetPath = `${inv.tenantId}/receipts/${inv.invoiceNumber}.pdf`;
  let storedPath: string | null = inv.pdfStoragePath || null;
  let storagePersisted = Boolean(inv.pdfStoragePath);
  let storageSkippedReason: string | null = null;
  let storageError: string | null = null;
  let storageAttempts = 0;

  const hasEnvStorageConfig = Boolean(
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() && process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  );
  const storageClient =
    options?.storageClient || (hasEnvStorageConfig ? createSupabaseAdminClient() : null);

  if (options?.skipIfAlreadyStored && inv.pdfStoragePath) {
    storageSkippedReason = "ALREADY_PERSISTED";
  } else if (!storageClient) {
    storagePersisted = false;
    storageSkippedReason = "MISSING_SUPABASE_STORAGE_CONFIG";
    console.warn("[InvoiceStorage] Storage upload skipped: missing Supabase configuration", {
      tenantId: inv.tenantId,
      invoiceNumber: inv.invoiceNumber,
      orderId,
    });
  } else {
    const maxAttempts = Math.max(1, options?.maxUploadAttempts ?? 2);
    const retryDelayMs = Math.max(0, options?.retryDelayMs ?? 150);
    const uploadRes = await uploadPdfWithRetry({
      storageClient,
      targetPath,
      pdfBuffer,
      maxAttempts,
      retryDelayMs,
    });
    storageAttempts = uploadRes.attempts;

    if (uploadRes.path) {
      storedPath = uploadRes.path;
      storagePersisted = true;
    } else {
      storagePersisted = false;
      storageError = uploadRes.error || "Storage upload failed";
      console.error("[InvoiceStorage] Private Supabase Storage upload failed after retries:", {
        tenantId: inv.tenantId,
        invoiceNumber: inv.invoiceNumber,
        orderId,
        attempts: storageAttempts,
        error: storageError,
      });
    }
  }

  let metadataUpdated = false;
  if (!(options?.skipIfAlreadyStored && inv.pdfStoragePath && inv.fileUrl)) {
    try {
      await runScoped((db) =>
        db.invoiceRecord.update({
          where: { id: inv.id },
          data: {
            pdfStoragePath: storedPath,
            fileUrl: signedPdfUrl,
          },
        })
      );
      metadataUpdated = true;
    } catch (updateErr: any) {
      console.warn("[InvoiceStorage] Failed to update InvoiceRecord metadata:", {
        tenantId: inv.tenantId,
        invoiceNumber: inv.invoiceNumber,
        orderId,
        error: updateErr?.message || String(updateErr),
      });
    }
  }

  return {
    invoiceNumber: inv.invoiceNumber,
    pdfBuffer,
    pdfStoragePath: storedPath,
    signedPdfUrl,
    storagePersisted,
    storageSkippedReason,
    storageError,
    storageAttempts,
    metadataUpdated,
  };
}

