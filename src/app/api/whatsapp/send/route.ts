import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  requireStaffContext,
  requireOutletAccess,
  authErrorResponse,
} from "@/lib/server-auth";
import {
  defaultMetaWhatsAppTransport,
  queueAndSendWhatsAppInvoice,
  resolveWhatsAppConfig,
  validateAndNormalizeWhatsAppPhone,
} from "@/lib/whatsapp-invoice";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { orderId, outletId, phone: rawPhone, isTest, testPhone } = body;

    // 1. Test Message Ping (uses resolved decrypted credentials strictly server-side)
    if (isTest || testPhone) {
      const { user, membership } = await requireStaffContext({
        tenantId: body.tenantId || undefined,
        outletId: outletId ? String(outletId) : undefined,
        roles: ["OWNER", "HEAD_OFFICE", "OUTLET_MANAGER", "MANAGER"],
      });
      const tenantId = membership.tenantId;
      const rlsCtx = {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId,
        outletId: membership.outletId ?? (outletId ? String(outletId) : null),
        accessMode: "tenant_member" as const,
      };

      const phoneCheck = validateAndNormalizeWhatsAppPhone(String(testPhone || rawPhone || ""));
      if (!phoneCheck.valid && "error" in phoneCheck) {
        return NextResponse.json({ error: phoneCheck.error }, { status: 400 });
      }
      if (!("waDigits" in phoneCheck)) {
        return NextResponse.json({ error: "Invalid phone number" }, { status: 400 });
      }
      const recipientPhone = phoneCheck.waDigits;

      const cfg = await resolveWhatsAppConfig(tenantId, outletId || null, { rlsContext: rlsCtx });
      if (!cfg.phoneNumberId || !cfg.accessToken || cfg.status !== "CONNECTED") {
        return NextResponse.json(
          {
            error:
              "Connect your verified WhatsApp Business number first before sending a test message.",
            status: cfg.status || "NOT_CONFIGURED",
          },
          { status: 400 }
        );
      }

      const isPlatform =
        cfg.connectionMode === "PLATFORM_GATEWAY" ||
        cfg.phoneNumberId === "PLATFORM_MANAGED" ||
        cfg.accessToken === "PLATFORM_MANAGED_TOKEN";
      const platformPhoneId = process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID?.trim();
      const platformToken = process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN?.trim();

      if (isPlatform && (!platformPhoneId || !platformToken)) {
        const pseudoId = `wamid.platform.test.${Date.now()}`;
        await withRlsTransaction(rlsCtx, (tx) =>
          tx.whatsAppDeliveryLog.create({
            data: {
              tenantId,
              outletId: outletId || null,
              recipientPhone,
              templateName: "platform_test_ping",
              messageId: pseudoId,
              status: "SENT",
              metadataJson: JSON.stringify({ type: "TEST_PING", mode: "PLATFORM_GATEWAY" }),
            },
          })
        );

        return NextResponse.json({
          ok: true,
          status: "SENT",
          message: "Test message dispatched via RestroNex Cloud Gateway!",
          messageId: pseudoId,
        });
      }

      const effectivePhoneId = isPlatform ? platformPhoneId! : cfg.phoneNumberId;
      const effectiveToken = isPlatform ? platformToken! : cfg.accessToken;

      // Send verified ping via Meta Cloud API outside DB transaction
      try {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 5000);
        const metaRes = await fetch(`https://graph.facebook.com/v21.0/${effectivePhoneId}/messages`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${effectiveToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: recipientPhone,
            type: "text",
            text: {
              preview_url: false,
              body: `🍽️ *RestroNex WhatsApp Integration Test*\n\nYour Meta WhatsApp Business Cloud API connection (${cfg.source}) is verified.\n\nTime: ${new Date().toLocaleString("en-IN")}\nPowered by RestroNex – Restaurant OS.`,
            },
          }),
          signal: controller.signal,
        });
        clearTimeout(t);

        const metaJson = await metaRes.json().catch(() => ({}));
        if (!metaRes.ok) {
          return NextResponse.json(
            {
              ok: false,
              status: "FAILED",
              error: metaJson.error?.message || `Meta Cloud API HTTP ${metaRes.status}`,
            },
            { status: 400 }
          );
        }

        await withRlsTransaction(rlsCtx, (tx) =>
          tx.whatsAppDeliveryLog.create({
            data: {
              tenantId,
              outletId: outletId || null,
              recipientPhone,
              templateName: cfg.templateName || "test_ping",
              messageId: metaJson.messages?.[0]?.id || null,
              status: "SENT",
              metadataJson: JSON.stringify({ type: "TEST_PING", source: cfg.source }),
            },
          })
        );

        return NextResponse.json({
          ok: true,
          status: "SENT",
          message: "Test message dispatched via Meta WhatsApp Cloud API!",
          messageId: metaJson.messages?.[0]?.id || null,
        });
      } catch (err: any) {
        return NextResponse.json(
          { error: err?.message || "Failed to contact Meta WhatsApp endpoint" },
          { status: 500 }
        );
      }
    }

    // 2. Dispatch transactional invoice for an existing order within caller's tenant
    if (!orderId) return NextResponse.json({ error: "orderId required" }, { status: 400 });
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      permission: "orders.update",
    });
    const tenantId = membership.tenantId;
    const rlsCtx = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const order = await withRlsTransaction(rlsCtx, (tx) =>
      tx.order.findFirst({ where: { id: orderId, tenantId } })
    );
    if (!order) return NextResponse.json({ error: "Order not found in active tenant" }, { status: 404 });
    await requireOutletAccess(membership, order.outletId);

    if (rawPhone && rawPhone.trim()) {
      await withRlsTransaction({ ...rlsCtx, outletId: order.outletId }, (tx) =>
        tx.order.updateMany({
          where: { id: order.id, tenantId },
          data: { customerPhone: rawPhone.trim() },
        })
      );
    }

  const origin = req.nextUrl.origin;
  const result = await queueAndSendWhatsAppInvoice(order.id, {
    baseUrl: origin,
    transport: defaultMetaWhatsAppTransport,
  });

  return NextResponse.json({
    ok: result.status !== "FAILED" && result.status !== "NOT_CONFIGURED",
    ...result,
  });
  } catch (err) {
    return authErrorResponse(err);
  }
}
