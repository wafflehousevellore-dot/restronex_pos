import { normalizeTimeZone } from "@/lib/timezone";
import type { Prisma } from "@/generated/prisma/client";
import { broadcastKdsEvent } from "./kds-events";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";

type KdsBroadcast = Parameters<typeof broadcastKdsEvent>[0];
type AtomicRunner = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) => Promise<T>;

export interface IngestionOptions {
  /**
   * When set, every read and write runs inside one transaction bound to this RLS context and
   * KDS broadcasts are emitted only after COMMIT.
   */
  rlsContext?: RlsContextParams;
  /**
   * Reuse an active transaction client already bound to a verified RLS context.
   */
  tx?: Prisma.TransactionClient;
}

export type OrderSource = "POS" | "SWIGGY" | "ZOMATO" | "WEBSITE" | "TABLE_QR";

export interface NormalizedOrderItem {
  id?: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  totalPaise?: number;
  variantName?: string;
  modifiersJson?: string;
  notes?: string;
  station?: string;
}

export interface NormalizedOrderPayload {
  tenantId: string;
  outletId: string;
  orderNumber: string;
  source: OrderSource;
  externalOrderId?: string;
  serviceMode?: "DINE_IN" | "TAKEAWAY" | "DELIVERY";
  tableId?: string;
  tableNumber?: string;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  notes?: string;
  cookingInstructions?: string;
  items: NormalizedOrderItem[];
  subtotalPaise: number;
  taxPaise: number;
  discountPaise?: number;
  deliveryChargePaise?: number;
  packagingChargePaise?: number;
  totalPaise: number;
  isPaid?: boolean;
  paymentMethod?: string;
  idempotencyKey?: string;
  riderDetails?: {
    name?: string;
    phone?: string;
    etaMinutes?: number;
  };
  metadataJson?: string;
}

export interface IngestionResult {
  ok: boolean;
  isDuplicate?: boolean;
  orderId?: string;
  orderNumber?: string;
  ticketId?: string;
  status: string;
  source: OrderSource;
  error?: string;
}

/**
 * Central Order Ingestion Service
 * Ingests orders from POS, Swiggy, Zomato, Online Website, or Table QR into RestroNex.
 * Guarantees idempotency: never creates two kitchen tickets for the same incoming order.
 */
export async function ingestOrder(
  payload: NormalizedOrderPayload,
  options?: IngestionOptions
): Promise<IngestionResult> {
  if (options?.tx) {
    const deferred: KdsBroadcast[] = [];
    const res = await ingestOrderWithClient(
      payload,
      options.tx,
      (fn) => fn(options.tx!),
      (e) => deferred.push(e)
    );
    if (res.ok && !res.isDuplicate) {
      for (const event of deferred) broadcastKdsEvent(event);
    }
    return res;
  }

  if (!options?.rlsContext) {
    throw new Error(
      "RLS_CONTEXT_REQUIRED: ingestOrder requires an explicit rlsContext or active transaction client"
    );
  }

  const deferred: KdsBroadcast[] = [];
  let result: IngestionResult;
  try {
    result = await withRlsTransaction(
      options.rlsContext,
      async (tx) => {
        const res = await ingestOrderWithClient(payload, tx, (fn) => fn(tx), (e) => deferred.push(e));
        if (!res.ok && !res.isDuplicate) {
          const err: any = new Error(res.error || "Failed to ingest order into kitchen system");
          err.ingestionResult = res;
          throw err;
        }
        return res;
      },
      { maxWait: 15000, timeout: 20000 }
    );
  } catch (err: any) {
    return (
      err?.ingestionResult ?? {
        ok: false,
        status: "FAILED",
        source: payload.source,
        error: err?.message || "Failed to ingest order into kitchen system",
      }
    );
  }
  for (const event of deferred) broadcastKdsEvent(event);
  return result;
}

async function ingestOrderWithClient(
  payload: NormalizedOrderPayload,
  db: Prisma.TransactionClient,
  atomic: AtomicRunner,
  emit: (event: KdsBroadcast) => void
): Promise<IngestionResult> {
  try {
    const {
      tenantId,
      outletId,
      orderNumber,
      source,
      externalOrderId,
      serviceMode = source === "POS" ? "DINE_IN" : "DELIVERY",
      tableId,
      customerName,
      customerPhone,
      notes,
      cookingInstructions,
      items,
      subtotalPaise,
      taxPaise,
      discountPaise = 0,
      totalPaise,
      isPaid = true,
      paymentMethod = source === "SWIGGY" ? "SWIGGY_PAY" : source === "ZOMATO" ? "ZOMATO_PAY" : "UPI",
      idempotencyKey = `ingest_${source}_${externalOrderId || orderNumber}`,
      riderDetails,
    } = payload;

    if (!tenantId || !outletId || !orderNumber) {
      return { ok: false, status: "REJECTED", source, error: "Missing required tenantId, outletId or orderNumber" };
    }

    if (!Array.isArray(items) || items.length === 0) {
      return { ok: false, status: "REJECTED", source, error: "Order must contain at least one item" };
    }

    // 1. Idempotency Check: check if order already exists in this tenant
    const existingOrder = await db.order.findFirst({
      where: {
        tenantId,
        OR: [
          { idempotencyKey },
          { orderNumber },
          ...(externalOrderId ? [{ aggregatorOrderId: externalOrderId }] : []),
        ],
      },
      include: {
        kotTickets: true,
      },
    });

    if (existingOrder) {
      const existingTicket = existingOrder.kotTickets?.[0];

      return {
        ok: true,
        isDuplicate: true,
        orderId: existingOrder.id,
        orderNumber: existingOrder.orderNumber,
        ticketId: existingTicket?.id,
        status: existingOrder.status,
        source,
      };
    }

    // 2. Resolve or create fallback MenuItem for foreign key requirements
    let fallbackMenuItem = await db.menuItem.findFirst({
      where: { tenantId },
    });

    if (!fallbackMenuItem) {
      let defaultCat = await db.menuCategory.findFirst({
        where: { tenantId },
      });
      if (!defaultCat) {
        defaultCat = await db.menuCategory.create({
          data: {
            tenantId,
            name: "Menu",
            slug: `menu-${Date.now()}`,
          },
        });
      }
      fallbackMenuItem = await db.menuItem.create({
        data: {
          tenantId,
          categoryId: defaultCat.id,
          name: "Standard Item",
          pricePaise: 10000,
          isVeg: true,
        },
      });
    }

    // 2b. Map items against tenant menu items
    const tenantMenuItems = await db.menuItem.findMany({
      where: { tenantId },
      select: { id: true, name: true, pricePaise: true },
    });

    const resolvedItems = items.map((it) => {
      // 1) Match by tenant menu item name (case-insensitive)
      const directNameMatch = tenantMenuItems.find(
        (m) => m.name.toLowerCase().trim() === it.name.toLowerCase().trim()
      );

      let matchedMenuItemId = directNameMatch?.id;
      let isUnmapped = false;

      // 2) Fallback to default menuItem if no direct match
      if (!matchedMenuItemId) {
        matchedMenuItemId = fallbackMenuItem!.id;
        isUnmapped = true;
      }

      const itemNotes = [
        it.notes,
        isUnmapped ? "[STANDARD ITEM - NO DIRECT MATCH]" : null,
      ]
        .filter(Boolean)
        .join(" • ");

      return {
        ...it,
        menuItemId: matchedMenuItemId,
        notes: itemNotes || null,
        isUnmapped,
      };
    });

    // 3. Compile special notes including rider details and cooking instructions
    const combinedNotes = [
      cookingInstructions ? `Instructions: ${cookingInstructions}` : null,
      notes ? `Note: ${notes}` : null,
      riderDetails?.name ? `Rider: ${riderDetails.name}${riderDetails.phone ? ` (${riderDetails.phone})` : ""}` : null,
      resolvedItems.some((i) => i.isUnmapped) ? "⚠️ Contains unmapped aggregator items" : null,
    ]
      .filter(Boolean)
      .join(" • ") || undefined;

    // 4. Transform items data
    const orderItemsCreate = resolvedItems.map((it) => {
      const itTotal = it.totalPaise || it.quantity * it.unitPricePaise;
      return {
        menuItemId: it.menuItemId,
        name: it.name,
        quantity: Math.max(1, it.quantity),
        unitPricePaise: it.unitPricePaise,
        totalPaise: itTotal,
        variantName: it.variantName || null,
        modifiersJson: it.modifiersJson || null,
        notes: it.notes || null,
        kotStatus: "RECEIVED",
      };
    });

    // Determine primary station (defaults to MAIN or item station)
    const primaryStation = items.find((i) => i.station && i.station !== "MAIN")?.station || "MAIN";

    // 5. Atomic transaction to create Order, OrderItems, Payment, KitchenTicket, and PrintJob
    const result = await atomic(async (tx) => {
      const safeTotalPaise = totalPaise ?? (items.reduce((acc, i) => acc + (i.totalPaise || (i.unitPricePaise * i.quantity)), 0) + (taxPaise || 0) - (discountPaise || 0));
      const safeSubtotalPaise = (subtotalPaise !== undefined && !isNaN(subtotalPaise)) ? subtotalPaise : items.reduce((acc, i) => acc + (i.totalPaise || (i.unitPricePaise * i.quantity)), 0);
      const safeTaxPaise = taxPaise ?? 0;

      const order = await tx.order.create({
        data: {
          tenant: { connect: { id: tenantId } },
          outlet: { connect: { id: outletId } },
          orderNumber,
          type: source,
          channel: source,
          aggregatorOrderId: externalOrderId || null,
          aggregatorStatus: "CONFIRMED",
          serviceMode,
          ...(tableId ? { table: { connect: { id: tableId } } } : {}),
          status: "PLACED",
          customerName: customerName || `${source} Customer`,
          customerPhone: customerPhone || null,
          notes: combinedNotes,
          subtotalPaise: safeSubtotalPaise,
          taxPaise: safeTaxPaise,
          discountPaise: discountPaise || 0,
          totalPaise: safeTotalPaise,
          isPaid,
          paidAt: isPaid ? new Date() : null,
          kotStatus: "SENT",
          idempotencyKey,
          items: {
            create: orderItemsCreate,
          },
          payments: {
            create: {
              tenantId,
              outletId,
              method: paymentMethod,
              amountPaise: safeTotalPaise,
              status: isPaid ? "COMPLETED" : "PENDING",
              reference: externalOrderId ? `${source} Order #${externalOrderId}` : `POS ${orderNumber}`,
            },
          },
          kotTickets: {
            create: {
              tenantId,
              outletId,
              station: primaryStation,
              status: "RECEIVED",
              priority: source === "SWIGGY" || source === "ZOMATO" ? 1 : 0,
            },
          },
        },
        include: {
          items: true,
          kotTickets: true,
        },
      });

      const ticket = order.kotTickets[0];
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { timeZone: true } });

      // Format KOT content for thermal receipt printing
      const kotLines = [
        "========================================",
        "         KITCHEN ORDER TICKET (KOT)     ",
        "========================================",
        `Order: ${order.orderNumber}  Source: ${source}`,
        `Type:  ${serviceMode}        Station: ${ticket.station}`,
        `Time:  ${new Date().toLocaleTimeString("en-IN", { timeZone: normalizeTimeZone(tenant?.timeZone), hour: "2-digit", minute: "2-digit" })}`,
        ...(payload.tableNumber ? [`Table: ${payload.tableNumber}`] : []),
        ...(customerName ? [`Customer: ${customerName}`] : []),
        "----------------------------------------",
        "ITEM                              QTY   ",
        "----------------------------------------",
        ...items.map((it) => {
          const itemLines = [
            `${(it.name.length > 28 ? it.name.slice(0, 26) + ".." : it.name).padEnd(30, " ")} ×${String(it.quantity).padStart(2, " ")}`,
          ];
          if (it.variantName) {
            itemLines.push(`   [${it.variantName}]`);
          }
          if (it.modifiersJson) {
            try {
              const mods = JSON.parse(it.modifiersJson);
              if (Array.isArray(mods)) {
                for (const m of mods) {
                  itemLines.push(`   + ${m.name || m.optionNameSnapshot}`);
                }
              }
            } catch { }
          }
          if (it.notes) {
            itemLines.push(`   Note: ${it.notes}`);
          }
          return itemLines.join("\n");
        }),
        "----------------------------------------",
        ...(combinedNotes ? [`SPECIAL INSTRUCTIONS:\n"${combinedNotes}"`, "----------------------------------------"] : []),
        `Ticket ID: ${ticket.id.slice(-8)}`,
        "========================================",
      ].join("\n");

      // Auto-create KOT Print Job
      await tx.printJob.create({
        data: {
          tenantId,
          outletId,
          orderId: order.id,
          idempotencyKey: `kot_print_${ticket.id}`,
          jobType: "KOT",
          paperWidth: "80mm",
          contentJson: JSON.stringify({
            ticketId: ticket.id,
            orderNumber: order.orderNumber,
            source,
            station: ticket.station,
            createdAt: ticket.createdAt,
            textPlain: kotLines,
            items: items.map((it) => ({
              name: it.name,
              quantity: it.quantity,
              variant: it.variantName,
              notes: it.notes,
            })),
            notes: combinedNotes,
          }),
          status: "QUEUED",
        },
      });

      return { order, ticket };
    });

    // 6. Broadcast Realtime KDS Event
    const itemsSummary = items.map((i) => `${i.quantity}x ${i.name}`).join(", ");
    emit({
      type: "NEW_ORDER",
      tenantId,
      outletId,
      ticketId: result.ticket.id,
      orderId: result.order.id,
      orderNumber: result.order.orderNumber,
      source,
      status: "RECEIVED",
      customerName: result.order.customerName || undefined,
      itemsSummary,
      payload: {
        orderId: result.order.id,
        orderNumber: result.order.orderNumber,
        source,
        tableNumber: payload.tableNumber,
        itemsCount: items.length,
        notes: combinedNotes,
      },
    });


    return {
      ok: true,
      isDuplicate: false,
      orderId: result.order.id,
      orderNumber: result.order.orderNumber,
      ticketId: result.ticket.id,
      status: "RECEIVED",
      source,
    };
  } catch (err: any) {
    console.error("[OrderIngestion] Ingestion error:", err);

    return {
      ok: false,
      status: "FAILED",
      source: payload.source,
      error: err?.message || "Failed to ingest order into kitchen system",
    };
  }
}

/**
 * Handles order cancellation from Swiggy, Zomato, POS or Website.
 * Updates the specific order and ticket, triggers cancellation alert on KDS.
 */
export async function cancelOrder(params: {
  tenantId: string;
  outletId?: string;
  orderNumber?: string;
  externalOrderId?: string;
  reason?: string;
  source: string;
}, options?: IngestionOptions): Promise<{ ok: boolean; orderId?: string; orderNumber?: string; error?: string }> {
  if (options?.tx) {
    const deferred: KdsBroadcast[] = [];
    const result = await cancelOrderWithClient(params, options.tx, (e) => deferred.push(e), true);
    if (result.ok) for (const event of deferred) broadcastKdsEvent(event);
    return result;
  }
  if (!options?.rlsContext) {
    throw new Error(
      "RLS_CONTEXT_REQUIRED: cancelOrder requires an explicit rlsContext or active transaction client"
    );
  }
  const deferred: KdsBroadcast[] = [];
  try {
    const result = await withRlsTransaction(options.rlsContext, (tx) =>
      cancelOrderWithClient(params, tx, (e) => deferred.push(e), true)
    );
    if (result.ok) for (const event of deferred) broadcastKdsEvent(event);
    return result;
  } catch (err: any) {
    return { ok: false, error: err?.message || "Failed to cancel order" };
  }
}

async function cancelOrderWithClient(
  params: Parameters<typeof cancelOrder>[0],
  db: Prisma.TransactionClient,
  emit: (event: KdsBroadcast) => void,
  enforceOutlet: boolean
): Promise<{ ok: boolean; orderId?: string; orderNumber?: string; error?: string }> {
  try {
    const { tenantId, orderNumber, externalOrderId, reason = "Cancelled by aggregator", source } = params;

    const searchTerms = Array.from(
      new Set(
        [
          orderNumber,
          externalOrderId,
          orderNumber ? `SWIGGY-${orderNumber.replace(/^(SWIGGY|ZOMATO)-/, "")}` : null,
          orderNumber ? `ZOMATO-${orderNumber.replace(/^(SWIGGY|ZOMATO)-/, "")}` : null,
          externalOrderId ? `SWIGGY-${externalOrderId}` : null,
          externalOrderId ? `ZOMATO-${externalOrderId}` : null,
        ].filter(Boolean) as string[]
      )
    );

    const targetOrder = await db.order.findFirst({
      where: {
        tenantId,
        ...(enforceOutlet && params.outletId ? { outletId: params.outletId } : {}),
        OR: [
          ...searchTerms.map((t) => ({ orderNumber: t })),
          ...searchTerms.map((t) => ({ aggregatorOrderId: t })),
        ],
      },
      include: {
        kotTickets: true,
      },
    });

    if (!targetOrder) {
      return { ok: false, error: `Order not found for cancellation (Order: ${orderNumber || externalOrderId})` };
    }

    // Update order status
    await db.order.updateMany({
      where: { id: targetOrder.id, tenantId, outletId: targetOrder.outletId },
      data: {
        status: "CANCELLED",
        cancelReason: reason,
        aggregatorStatus: "CANCELLED",
        kotStatus: "CANCELLED",
      },
    });

    // Update ONLY this specific order's kitchen tickets
    await db.kitchenTicket.updateMany({
      where: {
        tenantId,
        outletId: targetOrder.outletId,
        id: { in: targetOrder.kotTickets.map((t) => t.id) },
      },
      data: {
        status: "CANCELLED",
      },
    });

    // Broadcast cancellation event to trigger cancellation audio alarm on kitchen displays
    emit({
      type: "ORDER_CANCELLED",
      tenantId,
      outletId: targetOrder.outletId,
      orderId: targetOrder.id,
      orderNumber: targetOrder.orderNumber,
      source: targetOrder.type || source,
      status: "CANCELLED",
      cancelReason: reason,
      payload: {
        orderNumber: targetOrder.orderNumber,
        reason,
        source: targetOrder.type || source,
      },
    });

    return { ok: true, orderId: targetOrder.id, orderNumber: targetOrder.orderNumber };
  } catch (err: any) {
    console.error("[OrderIngestion] Cancellation error:", err);
    return { ok: false, error: err?.message || "Failed to cancel order" };
  }
}

export type KitchenTicketStatus = "RECEIVED" | "ACCEPTED" | "PREPARING" | "READY" | "COMPLETED";

/**
 * Permitted KDS ticket transitions. READY/COMPLETED -> PREPARING is the KDS "recall" flow.
 * CANCELLED is terminal and only reachable through order cancellation.
 */
export const KITCHEN_TICKET_TRANSITIONS: Record<string, KitchenTicketStatus[]> = {
  RECEIVED: ["ACCEPTED", "PREPARING"],
  ACCEPTED: ["PREPARING", "READY"],
  PREPARING: ["READY"],
  READY: ["COMPLETED", "PREPARING"],
  COMPLETED: ["PREPARING"],
  CANCELLED: [],
};

export interface KitchenTicketMutationResult {
  ok: boolean;
  ticket?: any;
  error?: string;
  httpStatus?: number;
  event?: KdsBroadcast;
}

/**
 * Acknowledges a kitchen ticket inside the caller's RLS transaction.
 * The caller must broadcast `event` after COMMIT.
 */
export async function acknowledgeKitchenTicket(
  tx: Prisma.TransactionClient,
  params: { ticketId: string; tenantId: string; outletId: string; userName?: string }
): Promise<KitchenTicketMutationResult> {
  const { ticketId, tenantId, outletId, userName = "Kitchen Staff" } = params;

  const existing = await tx.kitchenTicket.findFirst({
    where: { id: ticketId, tenantId, outletId },
    include: { order: { select: { orderNumber: true } } },
  });
  if (!existing) return { ok: false, httpStatus: 404, error: "Kitchen ticket not found" };
  if (existing.status === "CANCELLED") {
    return { ok: false, httpStatus: 409, error: "Cancelled tickets cannot be acknowledged" };
  }

  const nextStatus = existing.status === "RECEIVED" ? "ACCEPTED" : existing.status;
  const updated = await tx.kitchenTicket.updateMany({
    where: { id: ticketId, tenantId, outletId, status: existing.status },
    data: { acknowledgedAt: new Date(), acknowledgedBy: userName, status: nextStatus },
  });
  if (updated.count !== 1) return { ok: false, httpStatus: 409, error: "Kitchen ticket changed concurrently" };

  const ticket = await tx.kitchenTicket.findFirst({ where: { id: ticketId, tenantId, outletId } });
  return {
    ok: true,
    ticket,
    event: {
      type: "TICKET_ACKNOWLEDGED",
      tenantId,
      outletId,
      ticketId,
      orderId: existing.orderId,
      orderNumber: existing.order?.orderNumber,
      status: nextStatus,
    },
  };
}

/**
 * Applies a validated KDS status transition and synchronises the parent order inside the
 * caller's RLS transaction. The caller must broadcast `event` after COMMIT.
 */
export async function updateKitchenTicketStatus(
  tx: Prisma.TransactionClient,
  params: { ticketId: string; tenantId: string; outletId: string; status: string; userName?: string }
): Promise<KitchenTicketMutationResult> {
  const { ticketId, tenantId, outletId, status, userName } = params;

  const existing = await tx.kitchenTicket.findFirst({
    where: { id: ticketId, tenantId, outletId },
    include: { order: true },
  });
  if (!existing) return { ok: false, httpStatus: 404, error: "Kitchen ticket not found" };
  if (existing.order.tenantId !== tenantId || existing.order.outletId !== outletId) {
    return { ok: false, httpStatus: 403, error: "Kitchen ticket order does not belong to this outlet" };
  }
  // Payments and cancellations lock the order too, so none of them can cross this change
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${existing.orderId} FOR UPDATE`;
  const order = await tx.order.findFirst({ where: { id: existing.orderId, tenantId, outletId } });
  if (!order) return { ok: false, httpStatus: 404, error: "Kitchen ticket order not found" };
  if (["CANCELLED", "REJECTED"].includes(order.status)) {
    return { ok: false, httpStatus: 409, error: `Order ${order.orderNumber} was cancelled` };
  }
  const allowed = KITCHEN_TICKET_TRANSITIONS[existing.status] ?? [];
  if (!allowed.includes(status as KitchenTicketStatus)) {
    return { ok: false, httpStatus: 409, error: `Invalid kitchen ticket transition ${existing.status} -> ${status}` };
  }

  const updateData: Prisma.KitchenTicketUpdateManyMutationInput = { status };
  if (!existing.acknowledgedAt) {
    updateData.acknowledgedAt = new Date();
    updateData.acknowledgedBy = userName || "Kitchen Staff";
  }
  const updated = await tx.kitchenTicket.updateMany({
    where: { id: ticketId, tenantId, outletId, status: existing.status },
    data: updateData,
  });
  if (updated.count !== 1) return { ok: false, httpStatus: 409, error: "Kitchen ticket changed concurrently" };

  // The kitchen never settles a bill: an unpaid order stays open until its payment is taken,
  // and a paid bill stays closed while its food is cooked.
  const billClosed = order.isPaid && ["BILLED", "PAID", "CLOSED", "COMPLETED"].includes(order.status);
  let orderStatus = order.status;
  let kotStatus = order.kotStatus;
  let aggregatorStatus = order.aggregatorStatus;

  if (status === "ACCEPTED") {
    kotStatus = "ACCEPTED";
    aggregatorStatus = "CONFIRMED";
  } else if (status === "PREPARING") {
    kotStatus = "PREPARING";
    if (!billClosed) orderStatus = "PREPARING";
    aggregatorStatus = "PREPARING";
  } else if (status === "READY") {
    kotStatus = "READY";
    aggregatorStatus = "READY_FOR_PICKUP";
  } else if (status === "COMPLETED") {
    kotStatus = "SERVED";
    if (!billClosed) orderStatus = order.isPaid || order.aggregatorOrderId ? "BILLED" : "SERVED";
    aggregatorStatus = "DELIVERED";
  }

  await tx.order.updateMany({
    where: { id: existing.orderId, tenantId, outletId },
    data: {
      kotStatus,
      status: orderStatus,
      ...(aggregatorStatus ? { aggregatorStatus } : {}),
    },
  });

  const ticket = await tx.kitchenTicket.findFirst({ where: { id: ticketId, tenantId, outletId } });
  return {
    ok: true,
    ticket,
    event: {
      type: "TICKET_STATUS_UPDATED",
      tenantId,
      outletId,
      ticketId,
      orderId: existing.orderId,
      orderNumber: existing.order.orderNumber,
      status,
    },
  };
}
