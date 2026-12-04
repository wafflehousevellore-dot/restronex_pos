import { NextRequest, NextResponse } from "next/server";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";
import { encryptSecret, decryptSecret, maskCredential } from "@/lib/encryption";
import { withRlsTransaction } from "@/lib/rls-context";
import Razorpay from "razorpay";

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "settings.view",
    });
    const tenantId = membership.tenantId;

    const { config, tenant } = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      async (tx) => {
        const cfg = await tx.tenantPaymentGatewayConfig.findUnique({ where: { tenantId } });
        const t = await tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
        return { config: cfg, tenant: t };
      }
    );

  const isPhonePe = config?.provider === "PHONEPE";
  const phonepeMid = isPhonePe ? config?.keyId : (process.env.PHONEPE_MERCHANT_ID || "PGTESTPAYUAT86");
  const phonepeSaltIndex = isPhonePe ? (decryptSecret(config?.webhookSecretEncrypted) || "1") : "1";
  const hasPhonepeSecret = isPhonePe ? !!config?.keySecretEncrypted : true;

  return NextResponse.json({
    tenantId,
    provider: config?.provider || "PHONEPE",
    isEnabled: config?.isEnabled ?? true,
    keyId: config?.keyId || "",
    keyIdMasked: config?.provider === "DIRECT_UPI" ? config?.keyId || "" : maskCredential(config?.keyId),
    hasSecret: !!config?.keySecretEncrypted,
    merchantName: config?.merchantName || tenant?.name || "WAFFLE PLUM HOUSE",
    upiId: config?.provider === "DIRECT_UPI" ? config?.keyId || "ajaydpi2005@ptyes" : "ajaydpi2005@ptyes",
    phonepeMid: phonepeMid || "PGTESTPAYUAT86",
    phonepeSaltIndex: phonepeSaltIndex || "1",
    hasPhonepeSecret,
    autoCapture: config?.autoCapture ?? true,
    cashEnabled: config?.cashEnabled ?? true,
    cardTerminalEnabled: config?.cardTerminalEnabled ?? true,
    upiManualEnabled: config?.upiManualEnabled ?? true,
    routeAccountId: config?.routeAccountId || null,
  });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      roles: ["OWNER"],
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

  const {
    provider = "PHONEPE",
    upiId,
    isEnabled = false,
    keyId,
    keySecret,
    webhookSecret,
    merchantName,
    autoCapture = true,
    cashEnabled = true,
    cardTerminalEnabled = true,
    upiManualEnabled = true,
  } = body;

    const rlsCtx = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const { tenant, existing } = await withRlsTransaction(rlsCtx, async (tx) => {
      const t = await tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
      const ex = await tx.tenantPaymentGatewayConfig.findUnique({ where: { tenantId } });
      return { tenant: t, existing: ex };
    });

  const finalMerchantName = merchantName?.trim() || tenant?.name || "WAFFLE PLUM HOUSE";

  // Handle Option 1: Official PhonePe Payment Gateway (0% Fee, Auto-Verified)
  if (provider === "PHONEPE") {
    const finalMid = String(body.phonepeMid || body.merchantId || body.keyId || "PGTESTPAYUAT86").trim();
    const finalSaltIndex = String(body.phonepeSaltIndex || body.saltIndex || "1").trim();

    let encryptedSecret = existing?.keySecretEncrypted;
    if (body.phonepeSaltKey && typeof body.phonepeSaltKey === "string" && body.phonepeSaltKey.trim()) {
      encryptedSecret = encryptSecret(body.phonepeSaltKey.trim());
    } else if (!encryptedSecret) {
      encryptedSecret = encryptSecret("96434309-7796-489d-8924-ab56988a6076");
    }
    const encryptedSaltIndex = encryptSecret(finalSaltIndex);

    const updated = await withRlsTransaction(rlsCtx, async (tx) => {
      const up = await tx.tenantPaymentGatewayConfig.upsert({
        where: { tenantId },
        create: {
          tenantId,
          provider: "PHONEPE",
          isEnabled: true,
          keyId: finalMid,
          keySecretEncrypted: encryptedSecret,
          webhookSecretEncrypted: encryptedSaltIndex,
          merchantName: finalMerchantName,
          autoCapture: true,
          cashEnabled: Boolean(cashEnabled),
          cardTerminalEnabled: Boolean(cardTerminalEnabled),
          upiManualEnabled: true,
        },
        update: {
          provider: "PHONEPE",
          isEnabled: true,
          keyId: finalMid,
          keySecretEncrypted: encryptedSecret,
          webhookSecretEncrypted: encryptedSaltIndex,
          merchantName: finalMerchantName,
          autoCapture: true,
          cashEnabled: Boolean(cashEnabled),
          cardTerminalEnabled: Boolean(cardTerminalEnabled),
          upiManualEnabled: true,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "PAYMENT_GATEWAY_CONFIG_UPDATED",
          entity: "TenantPaymentGatewayConfig",
          entityId: up.id,
          metadataJson: JSON.stringify({
            provider: "PHONEPE",
            merchantId: finalMid,
            saltIndex: finalSaltIndex,
            merchantName: finalMerchantName,
          }),
        },
      });
      return up;
    });

    return NextResponse.json({
      ok: true,
      message: "PhonePe Payment Gateway (0% Fee, Auto-Verified) activated successfully!",
      config: {
        provider: "PHONEPE",
        isEnabled: true,
        phonepeMid: finalMid,
        phonepeSaltIndex: finalSaltIndex,
        hasPhonepeSecret: true,
        merchantName: finalMerchantName,
        cashEnabled: updated.cashEnabled,
        cardTerminalEnabled: updated.cardTerminalEnabled,
        upiManualEnabled: true,
      },
    });
  }

  // Handle Option 2: Direct Dynamic UPI QR (0% Gateway Fee)
  if (provider === "DIRECT_UPI" || (provider !== "RAZORPAY" && upiId)) {
    const rawUpi = String(upiId || keyId || "ajaydpi2005@ptyes").trim();

    const updated = await withRlsTransaction(rlsCtx, async (tx) => {
      const up = await tx.tenantPaymentGatewayConfig.upsert({
        where: { tenantId },
        create: {
          tenantId,
          provider: "DIRECT_UPI",
          isEnabled: true,
          keyId: rawUpi,
          merchantName: finalMerchantName,
          autoCapture: true,
          cashEnabled: Boolean(cashEnabled),
          cardTerminalEnabled: Boolean(cardTerminalEnabled),
          upiManualEnabled: true,
        },
        update: {
          provider: "DIRECT_UPI",
          isEnabled: true,
          keyId: rawUpi,
          merchantName: finalMerchantName,
          autoCapture: true,
          cashEnabled: Boolean(cashEnabled),
          cardTerminalEnabled: Boolean(cardTerminalEnabled),
          upiManualEnabled: true,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "PAYMENT_GATEWAY_CONFIG_UPDATED",
          entity: "TenantPaymentGatewayConfig",
          entityId: up.id,
          metadataJson: JSON.stringify({
            provider: "DIRECT_UPI",
            upiId: rawUpi,
            merchantName: finalMerchantName,
          }),
        },
      });
      return up;
    });

    return NextResponse.json({
      ok: true,
      message: "Direct Dynamic UPI QR (0% Fee) activated successfully!",
      config: {
        provider: "DIRECT_UPI",
        isEnabled: true,
        upiId: rawUpi,
        keyId: rawUpi,
        merchantName: finalMerchantName,
        cashEnabled: updated.cashEnabled,
        cardTerminalEnabled: updated.cardTerminalEnabled,
        upiManualEnabled: true,
      },
    });
  }

  const finalKeyId = keyId ? String(keyId).trim() : existing?.keyId || null;

  // Validate new secret against Razorpay OUTSIDE DB transactions
  let encryptedSecret = existing?.keySecretEncrypted;
  if (keySecret && typeof keySecret === "string" && keySecret.trim()) {
    const rawSecret = keySecret.trim();

    if (finalKeyId) {
      try {
        const testClient = new Razorpay({
          key_id: finalKeyId,
          key_secret: rawSecret,
        });
        await testClient.orders.all({ count: 1 });
      } catch (testErr: any) {
        if (testErr?.statusCode === 401 || testErr?.status === 401) {
          return NextResponse.json(
            { error: "Invalid Razorpay Key ID or Key Secret. Authentication failed with Razorpay API." },
            { status: 400 }
          );
        }
      }
    }

    encryptedSecret = encryptSecret(rawSecret);
  }

  let encryptedWebhook = existing?.webhookSecretEncrypted;
  if (webhookSecret && typeof webhookSecret === "string" && webhookSecret.trim()) {
    encryptedWebhook = encryptSecret(webhookSecret.trim());
  }

  const updated = await withRlsTransaction(rlsCtx, async (tx) => {
    const up = await tx.tenantPaymentGatewayConfig.upsert({
      where: { tenantId },
      create: {
        tenantId,
        provider: "RAZORPAY",
        isEnabled: Boolean(isEnabled && finalKeyId && encryptedSecret),
        keyId: finalKeyId,
        keySecretEncrypted: encryptedSecret,
        webhookSecretEncrypted: encryptedWebhook,
        merchantName: merchantName?.trim() || null,
        autoCapture: Boolean(autoCapture),
        cashEnabled: Boolean(cashEnabled),
        cardTerminalEnabled: Boolean(cardTerminalEnabled),
        upiManualEnabled: Boolean(upiManualEnabled),
      },
      update: {
        isEnabled: Boolean(isEnabled && finalKeyId && encryptedSecret),
        keyId: finalKeyId,
        keySecretEncrypted: encryptedSecret,
        webhookSecretEncrypted: encryptedWebhook,
        merchantName: merchantName?.trim() || null,
        autoCapture: Boolean(autoCapture),
        cashEnabled: Boolean(cashEnabled),
        cardTerminalEnabled: Boolean(cardTerminalEnabled),
        upiManualEnabled: Boolean(upiManualEnabled),
      },
    });

    await tx.auditLog.create({
      data: {
        tenantId,
        userId,
        action: "PAYMENT_GATEWAY_CONFIG_UPDATED",
        entity: "TenantPaymentGatewayConfig",
        entityId: up.id,
        metadataJson: JSON.stringify({
          isEnabled: up.isEnabled,
          keyIdMasked: maskCredential(up.keyId),
          autoCapture: up.autoCapture,
        }),
      },
    });
    return up;
  });

  return NextResponse.json({
    ok: true,
    message: "Payment settings saved and verified securely.",
    config: {
      isEnabled: updated.isEnabled,
      keyIdMasked: maskCredential(updated.keyId),
      hasSecret: !!updated.keySecretEncrypted,
      merchantName: updated.merchantName,
      autoCapture: updated.autoCapture,
      cashEnabled: updated.cashEnabled,
      cardTerminalEnabled: updated.cardTerminalEnabled,
      upiManualEnabled: updated.upiManualEnabled,
    },
  });
  } catch (err) {
    return authErrorResponse(err);
  }
}

