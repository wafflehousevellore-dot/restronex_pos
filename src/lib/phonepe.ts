import crypto from "crypto";
import type { Prisma } from "@/generated/prisma/client";
import { decryptSecret } from "@/lib/encryption";
import { withOptionalRlsTransaction, type RlsContextParams } from "@/lib/rls-context";

export interface PhonePeConfig {
  merchantId: string;
  saltKey: string;
  saltIndex: string;
  hostUrl: string;
  isUat: boolean;
}

const UAT_HOST = "https://api-preprod.phonepe.com/apis/pg-sandbox";
const PROD_HOST = "https://api.phonepe.com/apis/hermes";

/**
 * Resolves explicit PhonePe credentials for a restaurant tenant or environment.
 * Rejects unconfigured setups instead of silently falling back to UAT credentials.
 */
export async function getPhonePeConfig(
  tenantId: string,
  options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
): Promise<PhonePeConfig> {
  const ctx: RlsContextParams = options?.rlsContext ?? {
    tenantId,
    accessMode: "webhook_system",
  };

  const config = await withOptionalRlsTransaction(
    ctx,
    (tx) =>
      tx.tenantPaymentGatewayConfig.findUnique({
        where: { tenantId },
      }),
    { tx: options?.tx }
  );

  // Case 1: Custom PhonePe credentials configured in DB
  if (config && config.provider === "PHONEPE" && config.isEnabled && config.keyId) {
    const saltKey = decryptSecret(config.keySecretEncrypted);
    if (!saltKey) {
      throw new Error("Tenant PhonePe salt key cannot be decrypted or is missing");
    }
    const saltIndex = decryptSecret(config.webhookSecretEncrypted) || "1";
    const isUat = config.keyId.startsWith("PGTEST");
    if (isUat && process.env.NODE_ENV === "production" && process.env.PHONEPE_ALLOW_UAT !== "true") {
      throw new Error("PhonePe UAT credentials cannot be used in production");
    }
    return {
      merchantId: config.keyId,
      saltKey,
      saltIndex,
      hostUrl: isUat ? UAT_HOST : PROD_HOST,
      isUat,
    };
  }

  // Case 2: Explicitly configured environment variables
  const envMid = process.env.PHONEPE_MERCHANT_ID || "";
  const envSaltKey = process.env.PHONEPE_SALT_KEY || "";
  const envSaltIndex = process.env.PHONEPE_SALT_INDEX || "1";
  if (envMid && envSaltKey) {
    const isUat = envMid.startsWith("PGTEST");
    if (isUat && process.env.NODE_ENV === "production" && process.env.PHONEPE_ALLOW_UAT !== "true") {
      throw new Error("PhonePe UAT credentials cannot be used in production");
    }
    return {
      merchantId: envMid,
      saltKey: envSaltKey,
      saltIndex: envSaltIndex,
      hostUrl: isUat ? UAT_HOST : PROD_HOST,
      isUat,
    };
  }

  throw new Error("PhonePe credentials are not configured");
}

/**
 * Initiates an official PhonePe Payment Request (Pay Page with UPI Intent & Cards)
 */
export async function initiatePhonePePayment(opts: {
  tenantId: string;
  orderId: string;
  orderNumber: string;
  amountPaise: number;
  customerPhone?: string | null;
  customerName?: string | null;
  redirectUrl: string;
  callbackUrl: string;
  tx?: Prisma.TransactionClient;
  rlsContext?: RlsContextParams;
}) {
  const config = await getPhonePeConfig(opts.tenantId, {
    tx: opts.tx,
    rlsContext: opts.rlsContext,
  });

  const cleanOrderNum = opts.orderNumber.replace(/[^a-zA-Z0-9]/g, "").slice(-12);
  const merchantTransactionId = `MT${cleanOrderNum}${Date.now().toString(36).slice(-6)}`;
  const merchantUserId = `MUID_${(opts.customerPhone || "GUEST").replace(/\D/g, "").slice(-10)}_${Date.now().toString(36).slice(-4)}`;

  const payload = {
    merchantId: config.merchantId,
    merchantTransactionId,
    merchantUserId,
    amount: opts.amountPaise,
    redirectUrl: opts.redirectUrl,
    redirectMode: "REDIRECT",
    callbackUrl: opts.callbackUrl,
    mobileNumber: (opts.customerPhone || "9513008467").replace(/\D/g, "").slice(-10),
    paymentInstrument: {
      type: "PAY_PAGE",
    },
  };

  const base64 = Buffer.from(JSON.stringify(payload)).toString("base64");
  const stringToHash = `${base64}/pg/v1/pay${config.saltKey}`;
  const sha256 = crypto.createHash("sha256").update(stringToHash).digest("hex");
  const checksum = `${sha256}###${config.saltIndex}`;

  const res = await fetch(`${config.hostUrl}/pg/v1/pay`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-VERIFY": checksum,
    },
    body: JSON.stringify({ request: base64 }),
  });

  const data = await res.json();

  if (!res.ok || !data.success) {
    throw new Error(data.message || "Failed to initiate payment on PhonePe gateway");
  }

  const redirectUrl = data.data?.instrumentResponse?.redirectInfo?.url;
  if (!redirectUrl) {
    throw new Error("PhonePe did not return a valid payment redirect URL");
  }

  return {
    ok: true,
    merchantTransactionId,
    redirectUrl,
    merchantId: config.merchantId,
  };
}

/**
 * Checks payment status directly with PhonePe Gateway Server
 */
export async function checkPhonePeStatus(opts: {
  tenantId: string;
  merchantTransactionId: string;
  tx?: Prisma.TransactionClient;
  rlsContext?: RlsContextParams;
}) {
  const config = await getPhonePeConfig(opts.tenantId, {
    tx: opts.tx,
    rlsContext: opts.rlsContext,
  });

  const endpoint = `/pg/v1/status/${config.merchantId}/${opts.merchantTransactionId}`;
  const stringToHash = `${endpoint}${config.saltKey}`;
  const sha256 = crypto.createHash("sha256").update(stringToHash).digest("hex");
  const checksum = `${sha256}###${config.saltIndex}`;

  const res = await fetch(`${config.hostUrl}${endpoint}`, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      "X-VERIFY": checksum,
      "X-MERCHANT-ID": config.merchantId,
    },
    cache: "no-store",
  });

  const data = await res.json();

  const isSuccess = data.success === true && data.code === "PAYMENT_SUCCESS";
  const isPending = data.code === "PAYMENT_PENDING";

  return {
    isPaid: isSuccess,
    isPending,
    code: data.code,
    message: data.message,
    amountPaise: data.data?.amount || 0,
    transactionId: data.data?.transactionId || null,
    utr: data.data?.paymentInstrument?.utr || null,
    paymentInstrument: data.data?.paymentInstrument || null,
  };
}

/**
 * Verifies official PhonePe PG v1 S2S callback X-VERIFY header:
 * X-VERIFY = sha256(base64Response + saltKey) + "###" + saltIndex
 */
export function verifyPhonePeWebhook(opts: {
  base64Response: string;
  xVerifyHeader: string;
  saltKey: string;
  saltIndex: string;
}): boolean {
  if (!opts.base64Response || !opts.xVerifyHeader || !opts.saltKey || !opts.saltIndex) {
    return false;
  }

  const parts = opts.xVerifyHeader.trim().split("###");
  if (parts.length !== 2 || !parts[0] || parts[1] !== String(opts.saltIndex)) {
    return false;
  }

  try {
    const stringToHash = `${opts.base64Response}${opts.saltKey}`;
    const expectedSha256 = crypto.createHash("sha256").update(stringToHash).digest("hex");
    if (parts[0].length !== expectedSha256.length) {
      return false;
    }
    return crypto.timingSafeEqual(
      Buffer.from(expectedSha256, "utf8"),
      Buffer.from(parts[0], "utf8")
    );
  } catch {
    return false;
  }
}
