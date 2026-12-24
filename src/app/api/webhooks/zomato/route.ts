import { NextRequest, NextResponse } from "next/server";
import { ZomatoIntegrationProvider } from "@/lib/integrations/providers/zomato/adapter";
import { AggregatorOrderIngestionService } from "@/lib/integrations/services/order-ingestion-service";
import { AggregatorConnectionService } from "@/lib/integrations/services/connection-service";
import { canTakeOrders } from "@/lib/current-subscription";
import { withRlsTransaction } from "@/lib/rls-context";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const provider = new ZomatoIntegrationProvider();

  let payload: any = null;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Malformed JSON payload" }, { status: 400 });
  }

  const rawStoreId = payload?.res_id || payload?.restaurant_id || payload?.store_id;
  const rawOrderId = payload?.order_id ? String(payload.order_id) : undefined;
  const untrustedTenantId =
    typeof (payload?.tenantId || payload?.tenant_id) === "string"
      ? String(payload?.tenantId || payload?.tenant_id).trim()
      : null;

  // PHASE A: Read-only webhook_lookup to resolve unique tenant & outlet mapping
  const lookup = await withRlsTransaction(
    { accessMode: "webhook_lookup" },
    async (tx) => {
      let tenantId: string | null = null;
      let outletId: string | null = null;

      if (rawStoreId) {
        const mappings = await tx.aggregatorOutletMapping.findMany({
          where: { provider: "ZOMATO", providerStoreId: String(rawStoreId) },
        });
        if (mappings.length === 0) return { errorStatus: 404, error: "Unknown store mapping" };
        if (mappings.length > 1) return { errorStatus: 409, error: "Ambiguous store mapping" };
        tenantId = mappings[0].tenantId;
        outletId = mappings[0].outletId;
      } else if (rawOrderId) {
        const refs = await tx.aggregatorOrderReference.findMany({
          where: { provider: "ZOMATO", providerOrderId: rawOrderId },
        });
        if (refs.length === 0) return { errorStatus: 404, error: "Unknown order reference" };
        if (refs.length > 1) return { errorStatus: 409, error: "Ambiguous order reference" };
        tenantId = refs[0].tenantId;
        outletId = refs[0].outletId;
      } else {
        return { errorStatus: 400, error: "Missing store or order identifier" };
      }

      const conn = await tx.aggregatorConnection.findUnique({
        where: { tenantId_provider: { tenantId, provider: "ZOMATO" } },
      });
      const creds = AggregatorConnectionService.decryptCredentials(conn?.credentialsEncrypted);
      return {
        errorStatus: null,
        error: null,
        tenantId,
        outletId,
        secret: creds?.webhookSecret || creds?.apiKey || process.env.ZOMATO_WEBHOOK_SECRET || null,
      };
    }
  );

  if (lookup.errorStatus || !lookup.tenantId || !lookup.outletId) {
    return NextResponse.json(
      { error: lookup.error || "Unable to resolve store mapping" },
      { status: lookup.errorStatus || 404 }
    );
  }

  if (untrustedTenantId && untrustedTenantId !== lookup.tenantId) {
    return NextResponse.json({ error: "Payload tenant mismatch" }, { status: 403 });
  }

  // Cryptographic signature / token verification (fail closed when unconfigured)
  if (!lookup.secret || !provider.verifyWebhookSignature(req.headers, rawBody, lookup.secret)) {
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  }

  const resolvedTenantId = lookup.tenantId;
  const resolvedOutletId = lookup.outletId;
  const eventType = payload.event_type || (payload.items ? "ORDER_PLACED" : "ORDER_STATUS_UPDATE");
  const eventId = payload.event_id || payload.delivery_id || `zom_evt_${Date.now()}_${Math.random().toString(36).substring(7)}`;
  const orderId = rawOrderId;
  const systemCtx = {
    tenantId: resolvedTenantId,
    outletId: resolvedOutletId,
    accessMode: "webhook_system" as const,
  };

  // PHASE B: Tenant-pinned webhook_system execution
  try {
    const outcome = await withRlsTransaction(systemCtx, async (tx) => {
      const existingEvt = await tx.aggregatorWebhookEvent.findUnique({
        where: { provider_eventId: { provider: "ZOMATO", eventId } },
      });
      if (existingEvt && existingEvt.status === "PROCESSED") {
        return { deduped: true as const };
      }

      await tx.aggregatorWebhookEvent.upsert({
        where: { provider_eventId: { provider: "ZOMATO", eventId } },
        create: {
          tenantId: resolvedTenantId,
          provider: "ZOMATO",
          eventId,
          eventType,
          payloadJson: rawBody,
          status: "RECEIVED",
        },
        update: {
          tenantId: resolvedTenantId,
          payloadJson: rawBody,
        },
      });

      if (eventType === "ORDER_PLACED" || payload.items) {
        // Kept in the exception list, so the order is not lost silently
        if (!(await canTakeOrders(tx, resolvedTenantId))) {
          throw new Error("The restaurant's RestroNex plan has ended, so new orders are not accepted");
        }
        const normalized = provider.parseOrderPayload(rawBody);
        await AggregatorOrderIngestionService.processOrder(normalized, {
          expectedTenantId: resolvedTenantId,
          tx,
          rlsContext: systemCtx,
        });
      } else if (payload.status === "REJECTED" || payload.status === "CANCELLED" || payload.rejection_reason) {
        await AggregatorOrderIngestionService.cancelOrder({
          provider: "ZOMATO",
          providerOrderId: String(payload.order_id),
          tenantId: resolvedTenantId,
          reason: payload.rejection_reason || payload.cancel_reason,
          tx,
          rlsContext: systemCtx,
        });
      } else if (payload.delivery_boy) {
        await AggregatorOrderIngestionService.updateRiderStatus({
          provider: "ZOMATO",
          providerOrderId: String(payload.order_id),
          tenantId: resolvedTenantId,
          riderName: payload.delivery_boy.name,
          riderPhone: payload.delivery_boy.phone_number,
          riderStatus: payload.delivery_boy.status,
          tx,
          rlsContext: systemCtx,
        });
      }

      await tx.aggregatorWebhookEvent.updateMany({
        where: { provider: "ZOMATO", eventId },
        data: { status: "PROCESSED", processedAt: new Date() },
      });

      return { deduped: false as const };
    });

    if (outcome.deduped) {
      return NextResponse.json({ ok: true, deduped: true, eventId });
    }

    const ack = provider.formatWebhookAck(eventType, orderId, "SUCCESS");
    return NextResponse.json(ack.body, { status: ack.status });
  } catch (err: any) {
    console.error("[Zomato Webhook Processing Error]:", err);

    await withRlsTransaction(systemCtx, (tx) =>
      tx.aggregatorExceptionQueue.create({
        data: {
          tenantId: resolvedTenantId,
          outletId: resolvedOutletId,
          provider: "ZOMATO",
          externalOrderId: orderId,
          errorType: err.name === "UnmappedStoreError" ? "OUTLET_UNMAPPED" : "PROCESSING_ERROR",
          reason: err.message || "Failed to process Zomato order webhook",
          payloadJson: rawBody,
        },
      })
    ).catch(() => null);

    const ack = provider.formatWebhookAck(eventType, orderId, "FAILURE", err.message);
    return NextResponse.json(ack.body, { status: ack.status });
  }
}

export async function GET() {
  return NextResponse.json({
    status: "ACTIVE",
    provider: "ZOMATO",
    service: "RestroNex Universal Aggregator Webhook Gateway",
    signatureVerification: "Bearer / Secret Token",
    multiTenantEnabled: true,
  });
}
