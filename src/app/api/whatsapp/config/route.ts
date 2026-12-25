import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  requireStaffContext,
  assertOutletOwnedByTenant,
  requireOutletAccess,
  authErrorResponse,
} from "@/lib/server-auth";
import {
  getMetaAppCapabilityStatus,
  verifyConnectedWhatsAppNumber,
} from "@/lib/meta-whatsapp-onboarding";
import { resolveWhatsAppConfig } from "@/lib/whatsapp-invoice";
import {
  isPlatformWhatsAppReady,
  PLATFORM_WHATSAPP_NOT_READY,
  shownWhatsAppStatus,
} from "@/lib/whatsapp-gateway";
import { encryptSecret } from "@/lib/encryption";
import { appCache } from "@/lib/cache";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const outletId = req.nextUrl.searchParams.get("outletId") || null;
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      outletId: outletId || undefined,
      permission: "settings.view",
    });
    const tenantId = membership.tenantId;
    const metaCap = getMetaAppCapabilityStatus();
    const rlsCtx = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const { setting, outletConfigs, effective, lastSuccessLog, logs } =
      await withRlsTransaction(rlsCtx, async (tx) => {
        const setting = await tx.restaurantSetting.findUnique({ where: { tenantId } });
        const outletConfigs = await tx.outletWhatsAppConfig.findMany({
          where: { tenantId },
          include: { outlet: { select: { id: true, name: true } } },
          orderBy: { createdAt: "asc" },
        });
        const effective = await resolveWhatsAppConfig(tenantId, outletId, { tx, rlsContext: rlsCtx });
        const lastSuccessLog = await tx.whatsAppDeliveryLog.findFirst({
          where: { tenantId, status: { in: ["SENT", "DELIVERED", "READ"] } },
          orderBy: { createdAt: "desc" },
          select: { id: true, createdAt: true, recipientPhone: true, status: true },
        });
        const logs = await tx.whatsAppDeliveryLog.findMany({
          where: { tenantId },
          orderBy: { createdAt: "desc" },
          take: 30,
          include: { order: { select: { orderNumber: true } } },
        });
        return { setting, outletConfigs, effective, lastSuccessLog, logs };
      });

  const rawStatus = shownWhatsAppStatus(effective.status || "NOT_CONFIGURED", effective);
  const uiStatus =
    !metaCap.configured && rawStatus !== "CONNECTED" && rawStatus !== "DISCONNECTED"
      ? "SETUP_REQUIRED"
      : rawStatus;

  const availableSenders = [
    ...(setting?.whatsappDisplayPhone && setting?.whatsappConnectionStatus === "CONNECTED"
      ? [
          {
            scope: "TENANT",
            outletId: null,
            label: `Organization Main (${setting.whatsappDisplayPhone})`,
            displayPhone: setting.whatsappDisplayPhone,
            status: shownWhatsAppStatus(setting.whatsappConnectionStatus, {
              phoneNumberId: setting.whatsappPhoneNumberId,
              connectionMode: setting.whatsappConnectionMode,
            }),
            isDefaultSender: !setting.defaultWhatsAppOutletId,
            isCoexistence: Boolean(setting.whatsappCoexistence),
            connectedAt: setting.whatsappConnectedAt,
            lastVerifiedAt: setting.whatsappLastVerifiedAt,
          },
        ]
      : []),
    ...outletConfigs.map((oc) => ({
      scope: "OUTLET",
      outletId: oc.outletId,
      label: `${oc.outlet.name}${oc.displayPhone ? ` (${oc.displayPhone})` : ""}`,
      displayPhone: oc.displayPhone || "",
      status: shownWhatsAppStatus(oc.status, oc),
      isDefaultSender:
        setting?.defaultWhatsAppOutletId === oc.outletId || Boolean(oc.isDefaultSender),
      isCoexistence: Boolean(oc.isCoexistence),
      connectedAt: oc.connectedAt,
      lastVerifiedAt: oc.lastVerifiedAt,
    })),
  ];

  // Zero sensitive credentials (no PhoneNumberId, WABA ID, access token, verify token, or template names)
  return NextResponse.json({
    metaPartnerConfigured: metaCap.configured,
    metaAppId: metaCap.metaAppId,
    embeddedSignupConfigId: metaCap.configId,
    missingMetaPrerequisites: metaCap.missingPrerequisites,
    source: effective.source,
    status: uiStatus,
    displayPhone: effective.displayPhone || null,
    connectionMode: effective.connectionMode || "EMBEDDED_SIGNUP",
    isCoexistence: effective.isCoexistence,
    connectedAt: effective.connectedAt,
    lastVerifiedAt: effective.lastVerifiedAt,
    verificationError: setting?.whatsappVerificationError || null,
    whatsappOnboardingSkipped: setting?.whatsappOnboardingSkipped ?? false,
    deliverySettings: {
      enabled: effective.enabled,
      sendPdfTaxInvoice: setting?.whatsappSendPdfTaxInvoice ?? true,
      sendPaymentConfirmation: setting?.whatsappSendPaymentConfirm ?? true,
      sendOrderConfirmation: setting?.whatsappSendOrderConfirm ?? false,
      defaultWhatsAppOutletId: setting?.defaultWhatsAppOutletId || null,
    },
    availableSenders,
    lastSuccessfulDelivery: lastSuccessLog
      ? {
          id: lastSuccessLog.id,
          at: lastSuccessLog.createdAt,
          status: lastSuccessLog.status,
        }
      : null,
    recentLogs: logs.map((l) => ({
      id: l.id,
      orderId: l.orderId,
      orderNumber: l.order?.orderNumber || "TEST",
      recipientPhone: l.recipientPhone,
      status: l.status,
      errorMessage: l.errorMessage,
      createdAt: l.createdAt,
    })),
  });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const outletId = body?.outletId ? String(body.outletId) : null;
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      roles: ["OWNER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    const action = String(body?.action || "");

    if (outletId) {
      await assertOutletOwnedByTenant(outletId, tenantId, {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
      });
      await requireOutletAccess(membership, outletId);
    }

    const rlsCtx = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? outletId ?? null,
      accessMode: "tenant_member" as const,
    };

  // Option B: RestroNex Managed Platform Gateway (Auto by Mobile Number)
  if (action === "ACTIVATE_PLATFORM_GATEWAY") {
    if (!isPlatformWhatsAppReady()) {
      return NextResponse.json({ error: PLATFORM_WHATSAPP_NOT_READY, status: "SETUP_REQUIRED" }, { status: 503 });
    }
    const displayPhone = String(body.displayPhone || "+91 9513008467").trim();
    const now = new Date();
    const encToken = encryptSecret("PLATFORM_MANAGED_TOKEN");

    await withRlsTransaction(rlsCtx, async (tx) => {
      if (outletId) {
        await tx.outletWhatsAppConfig.upsert({
          where: { outletId },
          create: {
            tenantId,
            outletId,
            enabled: true,
            isDefaultSender: true,
            phoneNumberId: "PLATFORM_MANAGED",
            wabaId: "PLATFORM_MANAGED_WABA",
            displayPhone,
            accessTokenEnc: encToken,
            templateName: "order_invoice_utility",
            connectionMode: "PLATFORM_GATEWAY",
            isCoexistence: false,
            status: "CONNECTED",
            connectedAt: now,
            lastVerifiedAt: now,
          },
          update: {
            enabled: true,
            phoneNumberId: "PLATFORM_MANAGED",
            wabaId: "PLATFORM_MANAGED_WABA",
            displayPhone,
            accessTokenEnc: encToken,
            templateName: "order_invoice_utility",
            connectionMode: "PLATFORM_GATEWAY",
            status: "CONNECTED",
            verificationError: null,
            connectedAt: now,
            lastVerifiedAt: now,
          },
        });
      } else {
        await tx.restaurantSetting.upsert({
          where: { tenantId },
          create: {
            tenantId,
            autoSendWhatsAppInvoice: true,
            whatsappSendPdfTaxInvoice: true,
            whatsappSendPaymentConfirm: true,
            whatsappPhoneNumberId: "PLATFORM_MANAGED",
            whatsappWabaId: "PLATFORM_MANAGED_WABA",
            whatsappDisplayPhone: displayPhone,
            whatsappAccessToken: encToken,
            whatsappTemplateName: "order_invoice_utility",
            whatsappConnectionMode: "PLATFORM_GATEWAY",
            whatsappConnectionStatus: "CONNECTED",
            whatsappConnectedAt: now,
            whatsappLastVerifiedAt: now,
          },
          update: {
            autoSendWhatsAppInvoice: true,
            whatsappSendPdfTaxInvoice: true,
            whatsappSendPaymentConfirm: true,
            whatsappPhoneNumberId: "PLATFORM_MANAGED",
            whatsappWabaId: "PLATFORM_MANAGED_WABA",
            whatsappDisplayPhone: displayPhone,
            whatsappAccessToken: encToken,
            whatsappTemplateName: "order_invoice_utility",
            whatsappConnectionMode: "PLATFORM_GATEWAY",
            whatsappConnectionStatus: "CONNECTED",
            whatsappConnectedAt: now,
            whatsappLastVerifiedAt: now,
            whatsappVerificationError: null,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "WHATSAPP_CONFIG_CONNECTED_PLATFORM_GATEWAY",
          entity: "WhatsAppConfig",
          entityId: outletId || tenantId,
          metadataJson: JSON.stringify({
            displayPhone,
            connectionMode: "PLATFORM_GATEWAY",
          }),
        },
      });
    });

    appCache.delPrefix(`report_${tenantId}`);

    return NextResponse.json({
      ok: true,
      status: "CONNECTED",
      displayPhone,
      connectionMode: "PLATFORM_GATEWAY",
      message: "RestroNex Managed WhatsApp Gateway connected! Automatic customer billing is now active.",
    });
  }

  // Direct Meta Cloud API Connection (Option 1)
  if (action === "SAVE_DIRECT" || (action === "SAVE" && (body.phoneNumberId || body.accessToken))) {
    const phoneNumberId = String(body.phoneNumberId || "").trim();
    const accessToken = String(body.accessToken || "").trim();
    const wabaId = body.wabaId ? String(body.wabaId).trim() : null;
    const displayPhone = body.displayPhone ? String(body.displayPhone).trim() : null;
    const templateName = body.templateName ? String(body.templateName).trim() : "order_invoice_utility";

    if (!phoneNumberId || !accessToken) {
      return NextResponse.json(
        { error: "Phone Number ID and Access Token are required for direct connection." },
        { status: 400 }
      );
    }

    const encToken = encryptSecret(accessToken);
    const now = new Date();

    await withRlsTransaction(rlsCtx, async (tx) => {
      if (outletId) {
        await tx.outletWhatsAppConfig.upsert({
          where: { outletId },
          create: {
            tenantId,
            outletId,
            enabled: true,
            isDefaultSender: true,
            phoneNumberId,
            wabaId,
            displayPhone: displayPhone || phoneNumberId,
            accessTokenEnc: encToken,
            templateName,
            connectionMode: "CLOUD_API",
            isCoexistence: false,
            status: "CONNECTED",
            connectedAt: now,
            lastVerifiedAt: now,
          },
          update: {
            enabled: true,
            phoneNumberId,
            wabaId,
            displayPhone: displayPhone || phoneNumberId,
            accessTokenEnc: encToken,
            templateName,
            connectionMode: "CLOUD_API",
            status: "CONNECTED",
            verificationError: null,
            connectedAt: now,
            lastVerifiedAt: now,
          },
        });
      } else {
        await tx.restaurantSetting.upsert({
          where: { tenantId },
          create: {
            tenantId,
            autoSendWhatsAppInvoice: true,
            whatsappSendPdfTaxInvoice: true,
            whatsappPhoneNumberId: phoneNumberId,
            whatsappWabaId: wabaId,
            whatsappDisplayPhone: displayPhone || phoneNumberId,
            whatsappAccessToken: encToken,
            whatsappTemplateName: templateName,
            whatsappConnectionMode: "CLOUD_API",
            whatsappConnectionStatus: "CONNECTED",
            whatsappConnectedAt: now,
            whatsappLastVerifiedAt: now,
          },
          update: {
            autoSendWhatsAppInvoice: true,
            whatsappPhoneNumberId: phoneNumberId,
            whatsappWabaId: wabaId,
            whatsappDisplayPhone: displayPhone || phoneNumberId,
            whatsappAccessToken: encToken,
            whatsappTemplateName: templateName,
            whatsappConnectionMode: "CLOUD_API",
            whatsappConnectionStatus: "CONNECTED",
            whatsappConnectedAt: now,
            whatsappLastVerifiedAt: now,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "WHATSAPP_CONFIG_CONNECTED_DIRECT",
          entity: "WhatsAppConfig",
          entityId: outletId || tenantId,
          metadataJson: JSON.stringify({
            phoneNumberId,
            wabaId,
            displayPhone,
            connectionMode: "CLOUD_API",
          }),
        },
      });
    });

    appCache.delPrefix(`report_${tenantId}`);

    return NextResponse.json({
      ok: true,
      status: "CONNECTED",
      displayPhone: displayPhone || phoneNumberId,
      message: "Direct Meta Cloud API connected successfully! Automatic WhatsApp billing is now active.",
    });
  }

  if (action === "VERIFY_CONNECTION") {
    const res = await verifyConnectedWhatsAppNumber({ tenantId, outletId, rlsContext: rlsCtx });
    return NextResponse.json(res, { status: res.ok ? 200 : 400 });
  }

  if (action === "DISCONNECT") {
    await withRlsTransaction(rlsCtx, async (tx) => {
      if (outletId) {
        await tx.outletWhatsAppConfig.updateMany({
          where: { tenantId, outletId },
          data: {
            enabled: false,
            isDefaultSender: false,
            accessTokenEnc: null,
            phoneNumberId: null,
            status: "DISCONNECTED",
            verificationError: null,
          },
        });
      } else {
        await tx.restaurantSetting.upsert({
          where: { tenantId },
          create: {
            tenantId,
            autoSendWhatsAppInvoice: false,
            whatsappConnectionStatus: "DISCONNECTED",
          },
          update: {
            autoSendWhatsAppInvoice: false,
            whatsappAccessToken: null,
            whatsappPhoneNumberId: null,
            whatsappWabaId: null,
            whatsappCoexistence: false,
            whatsappConnectionStatus: "DISCONNECTED",
            whatsappVerificationError: null,
          },
        });
        await tx.integrationConfig.upsert({
          where: { tenantId_provider: { tenantId, provider: "whatsapp_cloud" } },
          create: { tenantId, provider: "whatsapp_cloud", status: "DISCONNECTED", configJson: "{}" },
          update: { status: "DISCONNECTED", lastSyncAt: new Date() },
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "WHATSAPP_DISCONNECTED",
          entity: outletId ? "OutletWhatsAppConfig" : "RestaurantSetting",
          entityId: outletId || tenantId,
        },
      });
    });

    return NextResponse.json({
      ok: true,
      status: "DISCONNECTED",
      message: "WhatsApp Business disconnected cleanly. All historical invoices, sales, and customer data remain preserved.",
    });
  }

  if (action === "UPDATE_DELIVERY_SETTINGS") {
    const {
      enabled,
      sendPdfTaxInvoice,
      sendPaymentConfirmation,
      sendOrderConfirmation,
      defaultWhatsAppOutletId,
    } = body;

    await withRlsTransaction(rlsCtx, async (tx) => {
      if (outletId) {
        await tx.outletWhatsAppConfig.updateMany({
          where: { tenantId, outletId },
          data: {
            ...(enabled !== undefined ? { enabled: Boolean(enabled) } : {}),
          },
        });
      }

      await tx.restaurantSetting.upsert({
        where: { tenantId },
        create: {
          tenantId,
          autoSendWhatsAppInvoice: enabled ?? false,
          whatsappSendPdfTaxInvoice: sendPdfTaxInvoice ?? true,
          whatsappSendPaymentConfirm: sendPaymentConfirmation ?? true,
          whatsappSendOrderConfirm: sendOrderConfirmation ?? false,
          defaultWhatsAppOutletId: defaultWhatsAppOutletId || null,
        },
        update: {
          ...(enabled !== undefined && !outletId ? { autoSendWhatsAppInvoice: Boolean(enabled) } : {}),
          ...(sendPdfTaxInvoice !== undefined ? { whatsappSendPdfTaxInvoice: Boolean(sendPdfTaxInvoice) } : {}),
          ...(sendPaymentConfirmation !== undefined
            ? { whatsappSendPaymentConfirm: Boolean(sendPaymentConfirmation) }
            : {}),
          ...(sendOrderConfirmation !== undefined ? { whatsappSendOrderConfirm: Boolean(sendOrderConfirmation) } : {}),
          ...(defaultWhatsAppOutletId !== undefined
            ? { defaultWhatsAppOutletId: defaultWhatsAppOutletId || null }
            : {}),
        },
      });

      if (defaultWhatsAppOutletId !== undefined) {
        await tx.outletWhatsAppConfig.updateMany({
          where: { tenantId },
          data: { isDefaultSender: false },
        });
        if (defaultWhatsAppOutletId) {
          await tx.outletWhatsAppConfig.updateMany({
            where: { tenantId, outletId: defaultWhatsAppOutletId },
            data: { isDefaultSender: true },
          });
        }
      }
    });

    return NextResponse.json({
      ok: true,
      message: "WhatsApp automatic delivery preferences updated.",
    });
  }

  return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return authErrorResponse(err);
  }
}
