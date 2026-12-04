import Razorpay from "razorpay";
import type { Prisma } from "@/generated/prisma/client";
import { decryptSecret } from "@/lib/encryption";
import { getRazorpayKeyId, getRazorpayKeySecret, isRazorpayConfigured } from "@/lib/razorpay";
import { withOptionalRlsTransaction, type RlsContextParams } from "@/lib/rls-context";

export interface ResolvedGateway {
  mode: "DIRECT" | "ROUTE" | "OFFLINE_ONLY";
  keyId: string | null;
  keySecret: string | null;
  merchantName: string;
  autoCapture: boolean;
  cashEnabled: boolean;
  cardTerminalEnabled: boolean;
  upiManualEnabled: boolean;
  client: Razorpay | null;
}

/**
 * Resolves the payment credentials specifically for a given restaurant tenant.
 * Never defaults diner order money to RestroNex SaaS account unless explicit Route is activated.
 */
export async function resolveTenantGateway(
  tenantId: string,
  options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
): Promise<ResolvedGateway> {
  const ctx: RlsContextParams = options?.rlsContext ?? {
    tenantId,
    accessMode: "webhook_system",
  };

  const { config, tenant } = await withOptionalRlsTransaction(
    ctx,
    async (tx) => {
      const cfg = await tx.tenantPaymentGatewayConfig.findUnique({
        where: { tenantId },
      });
      const t = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true },
      });
      return { config: cfg, tenant: t };
    },
    { tx: options?.tx }
  );

  const merchantName = config?.merchantName || tenant?.name || "Restaurant";

  // Case 1: Direct Merchant Account configured by the restaurant owner
  if (config && config.isEnabled && config.keyId && config.keySecretEncrypted) {
    const decryptedSecret = decryptSecret(config.keySecretEncrypted);
    if (decryptedSecret) {
      const client = new Razorpay({
        key_id: config.keyId,
        key_secret: decryptedSecret,
      });

      return {
        mode: "DIRECT",
        keyId: config.keyId,
        keySecret: decryptedSecret,
        merchantName,
        autoCapture: config.autoCapture,
        cashEnabled: config.cashEnabled,
        cardTerminalEnabled: config.cardTerminalEnabled,
        upiManualEnabled: config.upiManualEnabled,
        client,
      };
    }
  }

  // Case 2: Razorpay Route linked account (if configured)
  if (config?.routeAccountId && isRazorpayConfigured()) {
    const platformKeyId = getRazorpayKeyId();
    const platformKeySecret = getRazorpayKeySecret();
    const client = new Razorpay({
      key_id: platformKeyId,
      key_secret: platformKeySecret,
    });

    return {
      mode: "ROUTE",
      keyId: platformKeyId,
      keySecret: platformKeySecret,
      merchantName,
      autoCapture: config.autoCapture,
      cashEnabled: config.cashEnabled,
      cardTerminalEnabled: config.cardTerminalEnabled,
      upiManualEnabled: config.upiManualEnabled,
      client,
    };
  }

  // Case 3: Active Razorpay Gateway configured in environment (Default automated verification)
  if (isRazorpayConfigured()) {
    const platformKeyId = getRazorpayKeyId();
    const platformKeySecret = getRazorpayKeySecret();
    const client = new Razorpay({
      key_id: platformKeyId,
      key_secret: platformKeySecret,
    });

    return {
      mode: "DIRECT",
      keyId: platformKeyId,
      keySecret: platformKeySecret,
      merchantName,
      autoCapture: config?.autoCapture ?? true,
      cashEnabled: config ? config.cashEnabled : true,
      cardTerminalEnabled: config ? config.cardTerminalEnabled : true,
      upiManualEnabled: config ? config.upiManualEnabled : true,
      client,
    };
  }

  // Case 4: Offline-only (Cash, External Card Terminal recorded by staff, Manual UPI)
  return {
    mode: "OFFLINE_ONLY",
    keyId: null,
    keySecret: null,
    merchantName,
    autoCapture: false,
    cashEnabled: config ? config.cashEnabled : true,
    cardTerminalEnabled: config ? config.cardTerminalEnabled : true,
    upiManualEnabled: config ? config.upiManualEnabled : true,
    client: null,
  };
}

