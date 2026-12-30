import { getTimeZoneDateString, parseFilterEnd, parseFilterStart } from "@/lib/timezone";
import { NextRequest, NextResponse } from "next/server";
import { orderCreateSchema } from "@/lib/validators";
import { countOfferUse, lockOffers, validateCouponEligibility } from "@/lib/crm-service";
import { reverseCustomerSale } from "@/lib/sale-reversal";
import { calcOrderTotals, calcTaxBreakdown, resolveInvoiceTaxBreakdown, resolveTenantTaxRates, type TaxConfigLike } from "@/lib/money";
import { validateAndPriceCartItems } from "@/lib/addon-pricing";
import { queueAndSendWhatsAppInvoice } from "@/lib/whatsapp-invoice";
import { generateUnguessableToken } from "@/lib/messaging/invoice-token-service";
import { dispatchCustomerInvoiceMessages } from "@/lib/messaging/customer-messaging-service";
import { generateAndPersistInvoicePdf, buildSignedInvoicePdfUrl } from "@/lib/invoice-storage";
import { queueAndDispatchBillPrintJob } from "@/lib/thermal-printer";
import { appCache } from "@/lib/cache";
import { broadcastKdsEvent } from "@/lib/kds-events";
import { deductQrOrderStockOnce, releaseTableAfterPayment } from "@/lib/order-settlement";
import { runAfterResponse } from "@/lib/after-response";
import { deductRecipeStockForOrder, reverseOrderStockConsumption } from "@/lib/inventory/stock-ledger";
import { applyTransactionRlsContext, withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import {
  authErrorResponse,
  getTenantOutletScope,
  requireOutletAccess,
  requirePermission,
  requireStaffContext,
} from "@/lib/server-auth";

function httpError(status: number, message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

function safeResolveInvoicePdfUrl(
  tenantId: string,
  invoiceNumber: string,
  origin: string,
  publicToken?: string | null
): string | null {
  try {
    return buildSignedInvoicePdfUrl(tenantId, invoiceNumber, origin);
  } catch (err) {
    console.warn(
      "[Orders] Signed invoice PDF URL unavailable; using publicToken URL:",
      err instanceof Error ? err.message : err
    );
    return publicToken
      ? `${origin}/api/invoices/${encodeURIComponent(invoiceNumber)}/pdf?token=${encodeURIComponent(publicToken)}`
      : null;
  }
}

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "orders.view",
    });
    const tenantId = membership.tenantId;
    const allowedOutlets = await getTenantOutletScope(membership, req.nextUrl.searchParams.get("outletId"));

    const outletId = req.nextUrl.searchParams.get("outletId");
    const status = req.nextUrl.searchParams.get("status");
    const orderId = req.nextUrl.searchParams.get("orderId");
    const tableId = req.nextUrl.searchParams.get("tableId");
    const channel = req.nextUrl.searchParams.get("channel");
    const type = req.nextUrl.searchParams.get("type");
    const search = req.nextUrl.searchParams.get("search");
    const startDate = req.nextUrl.searchParams.get("startDate");
    const endDate = req.nextUrl.searchParams.get("endDate");
    const isPaidParam = req.nextUrl.searchParams.get("isPaid");
    const limit = Math.min(Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 100), 200);
    const cursor = req.nextUrl.searchParams.get("cursor");

    const where: any = {
      tenantId,
      outletId: outletId && outletId !== "ALL" ? outletId : { in: allowedOutlets },
    };
    if (status && status !== "ALL") {
      if (status.includes(",")) {
        where.status = { in: status.split(",").map((s) => s.trim()) };
      } else {
        where.status = status;
      }
    }
    if (orderId) where.id = orderId;
    if (tableId) where.tableId = tableId;

    const andFilters: any[] = [];
    if (channel && channel !== "ALL") {
      andFilters.push({
        OR: [
          { channel: { equals: channel, mode: "insensitive" } },
          { type: { equals: channel, mode: "insensitive" } },
        ],
      });
    } else if (type && type !== "ALL") {
      where.type = type;
    }

    if (isPaidParam === "true") where.isPaid = true;
    if (isPaidParam === "false") where.isPaid = false;

    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) {
        const parsedStart = parseFilterStart(startDate, membership.tenant.timeZone);
        if (Number.isNaN(parsedStart.getTime())) {
          return NextResponse.json({ error: "Invalid startDate query parameter" }, { status: 400 });
        }
        where.createdAt.gte = parsedStart;
      }
      if (endDate) {
        const end = parseFilterEnd(endDate, membership.tenant.timeZone);
        if (Number.isNaN(end.getTime())) {
          return NextResponse.json({ error: "Invalid endDate query parameter" }, { status: 400 });
        }
        where.createdAt.lte = end;
      }
    }

    if (search && search.trim()) {
      const q = search.trim();
      andFilters.push({
        OR: [
          { orderNumber: { contains: q, mode: "insensitive" } },
          { customerName: { contains: q, mode: "insensitive" } },
          { customerPhone: { contains: q, mode: "insensitive" } },
          { aggregatorOrderId: { contains: q, mode: "insensitive" } },
        ],
      });
    }
    if (andFilters.length > 0) {
      where.AND = andFilters;
    }

    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: allowedOutlets.length === 1 ? allowedOutlets[0] : null,
      accessMode: "tenant_member",
    };

    const result = await withRlsTransaction(rlsCtx, async (tx) => {
      const orders = await tx.order.findMany({
        where,
        take: limit,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        include: {
          items: {
            include: {
              addons: true,
            },
          },
          payments: true,
          invoice: true,
          table: { select: { id: true, number: true, area: true } },
          outlet: { select: { id: true, name: true, city: true } },
          aggregatorReference: { omit: { rawPayloadJson: !orderId } },
          // No list shows these, so only a single order is read with them
          ...(orderId
            ? {
                kotTickets: true,
                whatsAppLogs: { orderBy: { createdAt: "desc" as const }, take: 2 },
                printJobs: {
                  orderBy: { createdAt: "desc" as const },
                  take: 2,
                  select: {
                    id: true,
                    status: true,
                    jobType: true,
                    paperWidth: true,
                    attempts: true,
                    lastError: true,
                    createdAt: true,
                    updatedAt: true,
                  },
                },
              }
            : {}),
        },
        orderBy: { createdAt: "desc" },
      });

      // The list is cut at `limit`; these totals cover every order the filters match
      if (!orderId && req.nextUrl.searchParams.get("summary") === "1") {
        const groups = await tx.order.groupBy({
          by: ["status"],
          where,
          _count: { _all: true },
          _sum: { totalPaise: true },
        });
        const summary = groups.map((g) => ({ status: g.status, count: g._count._all, totalPaise: g._sum.totalPaise ?? 0 }));
        return { orders, summary };
      }

      if (orderId && orders.length > 0) {
        const timeline = await tx.auditLog.findMany({
          where: { entity: "Order", entityId: orders[0].id, tenantId },
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            action: true,
            userId: true,
            metadataJson: true,
            createdAt: true,
          },
        });
        return { single: { ...orders[0], timeline } };
      }

      return { orders };
    });

    if (result.single) {
      return NextResponse.json(result.single, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    return NextResponse.json(result.orders, {
      headers: {
        "Cache-Control": "private, no-store",
        ...(result.summary ? { "X-Order-Summary": JSON.stringify(result.summary) } : {}),
      },
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

function buildReplayedOrderPayload(
  existing: any,
  taxConfigs: TaxConfigLike[] = [],
  origin = ""
) {
  const afterDiscount = Math.max(0, (existing.subtotalPaise || 0) - (existing.discountPaise || 0));
  const taxBreakdown = resolveInvoiceTaxBreakdown({
    taxConfigs,
    taxablePaise: afterDiscount,
    recordedTaxPaise: existing.taxPaise || 0,
  });
  const publicToken = existing.invoice?.publicToken || null;
  const invoiceNumber = existing.invoice?.invoiceNumber;
  const invoicePdfUrl =
    existing.invoice?.fileUrl ||
    (invoiceNumber && origin
      ? safeResolveInvoicePdfUrl(existing.tenantId, invoiceNumber, origin, publicToken)
      : null);

  return {
    ...existing,
    ok: true,
    orderId: existing.id,
    orderNumber: existing.orderNumber,
    invoiceNumber,
    invoicePdfUrl,
    publicToken,
    digitalInvoiceUrl: publicToken && origin ? `${origin}/invoice/${publicToken}` : null,
    receiptMeta: {
      restaurantName:
        existing.tenant?.settings?.receiptHeader?.trim() ||
        existing.tenant?.name?.trim() ||
        null,
      outletName: existing.outlet?.name || null,
      gstin: existing.tenant?.settings?.gstNumber?.trim() || null,
      fssai: existing.tenant?.settings?.fssaiNumber?.trim() || null,
    },
    totals: {
      subtotal: existing.subtotalPaise,
      afterDiscount,
      tax: existing.taxPaise,
      service: existing.serviceChargePaise ?? 0,
      total: existing.totalPaise,
    },
    taxBreakdown,
    whatsapp: existing.whatsAppQueue?.[0]
      ? { queued: true, queueId: existing.whatsAppQueue[0].id, status: existing.whatsAppQueue[0].status }
      : { queued: false, status: existing.whatsappStatus || "NOT_CONFIGURED" },
    printJob: existing.printJobs?.[0]
      ? { jobId: existing.printJobs[0].id, status: existing.printJobs[0].status, requiresClientDispatch: false }
      : { jobId: null, status: existing.printStatus || "NOT_CONFIGURED", requiresClientDispatch: false },
    replayed: true,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = orderCreateSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
    const d = parsed.data;

    // FRD-SUB-01: new sales need an active subscription (until the end of its final day) on every
    // client — web POS, Android app and direct API calls — not only on the web POS page.
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      outletId: d.outletId,
      permission: "pos.create_order",
      requireSubscription: true,
    });
    // Each redeemed loyalty point is worth ₹1. Any discount beyond that needs the discount permission.
    if (d.couponCode || d.discountPaise > d.loyaltyPointsRedeemed * 100) requirePermission(membership, "pos.apply_discount");
    const tenantId = membership.tenantId;
    const userId = user.id;

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: d.outletId,
      accessMode: "tenant_member",
    };

    const idempotencyKey = (body as any).idempotencyKey ? String((body as any).idempotencyKey).trim() : null;
    const requestedCustomerId = (body as any).customerId ? String((body as any).customerId).trim() : null;

    const now = new Date();
    const dateStr = getTimeZoneDateString(now, membership.tenant.timeZone).replace(/-/g, "");
    const randCode =
      now.getTime().toString(36).slice(-2).toUpperCase() +
      Math.random().toString(36).slice(2, 6).toUpperCase();
    const orderNumber = `ORD-${dateStr}-${randCode}`;
    const invoiceNumber = `INV-${dateStr}-${randCode}`;

    const isOnlineGateway = d.paymentMethod === "RAZORPAY_ONLINE";
    const initialStatus = isOnlineGateway ? "PLACED" : "BILLED";
    const publicToken = generateUnguessableToken();
    const tokenExpiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000); // 90 days retention

    let txOutcome:
      | { kind: "replayed"; existing: any; taxConfigs: TaxConfigLike[] }
      | {
          kind: "created";
          order: any;
          totals: ReturnType<typeof calcOrderTotals>;
          taxBreakdown: ReturnType<typeof calcTaxBreakdown>;
          effectiveDiscountPaise: number;
          pricedItems: any[];
          receiptMeta: {
            restaurantName: string | null;
            outletName: string | null;
            gstin: string | null;
            fssai: string | null;
          };
        };

    try {
      txOutcome = await withRlsTransaction(
        rlsCtx,
        async (tx) => {
          // 1. Idempotency check: prevent duplicate bills/invoices/notifications
          if (idempotencyKey) {
            const existing = await tx.order.findUnique({
              where: {
                tenantId_idempotencyKey: {
                  tenantId,
                  idempotencyKey,
                },
              },
              include: {
                items: true,
                payments: true,
                invoice: true,
                outlet: { select: { name: true } },
                tenant: {
                  select: {
                    name: true,
                    settings: { select: { receiptHeader: true, gstNumber: true, fssaiNumber: true } },
                  },
                },
                table: { select: { id: true, number: true, area: true } },
                whatsAppQueue: { orderBy: { createdAt: "desc" }, take: 1 },
                printJobs: { where: { jobType: "BILL" }, orderBy: { createdAt: "desc" }, take: 1 },
              },
            });
            if (existing) {
              const taxConfigs = await tx.taxConfig.findMany({
                where: { tenantId },
                select: { name: true, rateBps: true, isActive: true },
              });
              return { kind: "replayed" as const, existing, taxConfigs };
            }
          }

          // 2. Verify outlet, optional table, and optional customer belong to tenant/outlet
          const [outlet, setting, tenantRecord] = await Promise.all([
            tx.outlet.findFirst({ where: { id: d.outletId, tenantId, status: "ACTIVE" } }),
            tx.restaurantSetting.findUnique({
              where: { tenantId },
              select: { receiptHeader: true, gstNumber: true, fssaiNumber: true },
            }),
            tx.tenant.findUnique({
              where: { id: tenantId },
              select: { name: true },
            }),
          ]);
          if (!outlet) throw httpError(400, "Invalid outlet for tenant");

          if (d.tableId) {
            const ownedTable = await tx.table.findFirst({
              where: { id: d.tableId, tenantId, outletId: d.outletId },
              select: { id: true },
            });
            if (!ownedTable) {
              throw httpError(403, "Invalid table for outlet");
            }
          }

          if (requestedCustomerId) {
            const ownedCustomer = await tx.customer.findFirst({
              where: { id: requestedCustomerId, tenantId },
              select: { id: true },
            });
            if (!ownedCustomer) {
              throw httpError(403, "Invalid customer for tenant");
            }
          }

          // 3. Authoritative Server-Side Product & Add-on Pricing Verification inside active tx
          const pricingResult = await validateAndPriceCartItems({
            tenantId,
            outletId: d.outletId,
            tx,
            items: d.items.map((it) => ({
              menuItemId: it.menuItemId,
              quantity: it.quantity,
              variantName: (it as any).variantName,
              notes: (it as any).notes,
              selectedAddons: (it as any).selectedAddons || (it as any).modifiers,
              modifiers: (it as any).modifiers,
            })),
          });

          if (!pricingResult.ok) {
            throw httpError(400, pricingResult.error || "Order validation failed");
          }

          const taxConfigs = await tx.taxConfig.findMany({
            where: { tenantId },
            select: { name: true, rateBps: true, isActive: true },
          });
          const taxRates = resolveTenantTaxRates(taxConfigs);

          // An offer is worked out here from the restaurant's own rules and prices. If the till shows
          // another amount the bill is refused, so nobody collects a different sum from the one recorded.
          let offer: { id: string; code: string; discountPaise: number } | null = null;
          if (d.couponCode) {
            await lockOffers(tx, tenantId);
            const subtotal = pricingResult.items.reduce((sum, it) => sum + it.lineTotalPaise, 0);
            const result = await validateCouponEligibility(tenantId, d.couponCode, subtotal, d.customerPhone, d.outletId, {
              tx,
              timeZone: membership.tenant.timeZone,
              usesLoyaltyPoints: d.loyaltyPointsRedeemed > 0,
            });
            if (!result.valid || !result.coupon) throw httpError(409, result.error || "This offer cannot be used");
            if (d.discountPaise !== result.discountPaise + d.loyaltyPointsRedeemed * 100) {
              throw httpError(409, "The offer or the prices have changed. Remove the offer, apply it again and check the total.");
            }
            offer = { id: result.coupon.id, code: result.coupon.code, discountPaise: result.discountPaise };
          }

          const totals = calcOrderTotals({
            lineTotalsPaise: pricingResult.items.map((it) => it.lineTotalPaise),
            discountPaise: d.discountPaise || 0,
            taxRateBps: taxRates.totalBps,
            serviceChargeBps: 0,
          });
          // The cashier collected the amount on the till, so a bill with another total is never saved
          if (d.expectedTotalPaise !== undefined && d.expectedTotalPaise !== totals.total) {
            throw httpError(
              409,
              `Prices or GST have changed. This bill is now ₹${(totals.total / 100).toFixed(2)}, not ₹${(d.expectedTotalPaise / 100).toFixed(2)}. Nothing was saved. Hold the bill, reload this page and resume it to get the new prices.`
            );
          }
          const taxBreakdown = calcTaxBreakdown(totals.afterDiscount, taxRates);
          const effectiveDiscountPaise = Math.min(Math.max(0, d.discountPaise || 0), totals.subtotal);

          if (d.paymentMethod === "SPLIT" && (!d.splitPayments || d.splitPayments.length === 0)) {
            throw httpError(
              400,
              "Split payment breakdown is required when payment method is SPLIT"
            );
          }

          if (d.splitPayments && d.splitPayments.length > 0) {
            const invalidSplit = d.splitPayments.some(
              (sp) => !Number.isFinite(sp.amountPaise) || sp.amountPaise <= 0
            );
            const splitSum = d.splitPayments.reduce((acc, sp) => acc + Math.round(sp.amountPaise), 0);
            if (invalidSplit || splitSum !== totals.total) {
              throw httpError(
                400,
                `Split payments sum (${splitSum}) must equal exact order total (${totals.total})`
              );
            }
          }

          // 4. Create primary Order record
          const o = await tx.order.create({
            data: {
              tenantId,
              outletId: d.outletId,
              orderNumber,
              type: d.type,
              serviceMode: d.serviceMode || (d.type === "QR" ? "DINE_IN" : d.type),
              status: initialStatus,
              tableId: d.tableId || undefined,
              customerId: requestedCustomerId || undefined,
              customerName: d.customerName?.trim() || undefined,
              customerPhone: d.customerPhone?.trim() || undefined,
              notes: d.notes,
              subtotalPaise: totals.subtotal,
              taxPaise: totals.tax,
              discountPaise: effectiveDiscountPaise,
              serviceChargePaise: totals.service,
              totalPaise: totals.total,
              createdById: userId,
              kotStatus: "SENT",
              isPaid: !isOnlineGateway,
              paidAt: !isOnlineGateway ? now : null,
              billClosedAt: !isOnlineGateway ? now : null,
              whatsappConsent: d.whatsappConsent || false,
              whatsappStatus: null,
              printStatus: null,
              idempotencyKey: idempotencyKey || null,
            },
          });

          // 5. Create OrderItems & immutable add-on snapshots (batched)
          const createdOrderItems = await tx.orderItem.createManyAndReturn({
            data: pricingResult.items.map((it) => ({
              orderId: o.id,
              menuItemId: it.menuItemId,
              name: it.name,
              quantity: it.quantity,
              unitPricePaise: it.unitPricePaise,
              variantName: it.variantName || null,
              modifiersJson: it.modifiersJson || null,
              notes: it.notes || null,
              totalPaise: it.lineTotalPaise,
              kotStatus: "SENT",
            })),
          });

          const addonRowsToCreate = createdOrderItems.flatMap((orderItem, idx) => {
            const it = pricingResult.items[idx];
            if (!it?.addons || it.addons.length === 0) return [];
            return it.addons.map((a) => ({
              orderItemId: orderItem.id,
              addonGroupId: a.groupId,
              addonOptionId: a.optionId,
              groupNameSnapshot: a.groupName,
              optionNameSnapshot: a.name,
              pricePaiseSnapshot: a.pricePaise,
              quantity: a.quantity || 1,
            }));
          });
          if (addonRowsToCreate.length > 0) {
            await tx.orderItemAddon.createMany({ data: addonRowsToCreate });
          }

          // 6. Create Kitchen Ticket (KOT)
          await tx.kitchenTicket.create({
            data: {
              orderId: o.id,
              tenantId,
              outletId: d.outletId,
              station: "MAIN",
              status: "RECEIVED",
            },
          });

          // 7. Record Payments
          if (d.splitPayments && d.splitPayments.length > 0) {
            await tx.payment.createMany({
              data: d.splitPayments.map((sp) => ({
                orderId: o.id,
                tenantId,
                outletId: d.outletId,
                method: sp.method,
                amountPaise: sp.amountPaise,
                status: "COMPLETED",
                isGatewayConfirmed: false,
                reference: sp.reference || "Split POS Payment",
              })),
            });
          } else {
            const payMethod = d.paymentMethod || "CASH";
            await tx.payment.create({
              data: {
                orderId: o.id,
                tenantId,
                outletId: d.outletId,
                method: payMethod,
                amountPaise: totals.total,
                status: isOnlineGateway ? "PENDING" : "COMPLETED",
                isGatewayConfirmed: false,
                reference: payMethod === "CASH" ? "Cash at Counter" : payMethod === "CARD" ? "Card Terminal" : "Staff POS Recorded",
              },
            });
          }

          // 8. Create Official Invoice Record with cryptographically unguessable public token
          await tx.invoiceRecord.create({
            data: {
              tenantId,
              outletId: d.outletId,
              orderId: o.id,
              invoiceNumber,
              subtotalPaise: totals.subtotal,
              taxPaise: totals.tax,
              discountPaise: effectiveDiscountPaise,
              totalPaise: totals.total,
              customerName: d.customerName?.trim() || undefined,
              customerPhone: d.customerPhone?.trim() || undefined,
              status: "FINALIZED",
              publicToken,
              tokenExpiresAt,
            },
          });

          if (d.loyaltyPointsRedeemed > 0 && !d.customerPhone) {
            throw httpError(400, "A customer phone number is needed to use loyalty points");
          }

          // 9. Record Customer, Loyalty Rewards & Consent if phone is provided
          if (d.customerPhone) {
            const cleanPhone = d.customerPhone.trim();
            const pointsEarned = Math.floor(totals.total / 10000) * 5;
            const pointsRedeemed = Math.max(0, d.loyaltyPointsRedeemed || 0);

            const existingCustomer = await tx.customer.findUnique({
              where: { tenantId_phone: { tenantId, phone: cleanPhone } },
            });

            if (pointsRedeemed > (existingCustomer?.loyaltyPoints ?? 0)) {
              throw httpError(409, "The customer no longer has that many loyalty points. Check the points and try again.");
            }

            let customerId = "";

            if (existingCustomer) {
              customerId = existingCustomer.id;
              const newBalance = Math.max(0, existingCustomer.loyaltyPoints - pointsRedeemed + pointsEarned);
              await tx.customer.update({
                where: { id: existingCustomer.id },
                data: {
                  totalSpentPaise: existingCustomer.totalSpentPaise + totals.total,
                  visitCount: existingCustomer.visitCount + 1,
                  loyaltyPoints: newBalance,
                  name: d.customerName?.trim() || existingCustomer.name,
                },
              });
            } else {
              const newCustomer = await tx.customer.create({
                data: {
                  tenantId,
                  name: d.customerName?.trim() || "Guest Customer",
                  phone: cleanPhone,
                  loyaltyPoints: Math.max(0, pointsEarned - pointsRedeemed),
                  totalSpentPaise: totals.total,
                  visitCount: 1,
                },
              });
              customerId = newCustomer.id;
            }

            if (customerId) {
              if (pointsRedeemed > 0) {
                await tx.loyaltyTxn.create({
                  data: {
                    customerId,
                    points: -pointsRedeemed,
                    type: "REDEEM",
                    reference: `Order #${orderNumber}`,
                  },
                });
              }
              if (pointsEarned > 0) {
                await tx.loyaltyTxn.create({
                  data: {
                    customerId,
                    points: pointsEarned,
                    type: "EARN",
                    reference: `Order #${orderNumber}`,
                  },
                });
              }
            }

            if (d.whatsappConsent) {
              const cleanWaPhone = cleanPhone.replace(/\D/g, "");
              const normPhone =
                cleanWaPhone.length === 10 ? `91${cleanWaPhone}` : cleanWaPhone;
              const existingConsent = await tx.customerConsent.findUnique({
                where: { tenantId_phone_channel: { tenantId, phone: normPhone, channel: "WHATSAPP" } },
              });
              if (!existingConsent || existingConsent.optIn) {
                await tx.customerConsent.upsert({
                  where: { tenantId_phone_channel: { tenantId, phone: normPhone, channel: "WHATSAPP" } },
                  create: {
                    tenantId,
                    customerId: customerId || null,
                    phone: normPhone,
                    channel: "WHATSAPP",
                    optIn: true,
                    marketingOptIn: false,
                    optInSource: "POS_BILLING",
                  },
                  update: {
                    customerId: customerId || undefined,
                    optIn: true,
                    recordedAt: now,
                  },
                });
              }
            }
          }

          // 10. Auto-deduct inventory via the recipe BOM through the shared stock ledger
          //     (same transaction as the order: any failure rolls the whole order back).
          //     A replayed idempotent order returned earlier and never reaches this point.
          await deductRecipeStockForOrder(tx, {
            tenantId,
            outletId: d.outletId,
            orderId: o.id,
            orderNumber,
            userId,
            items: d.items
              .filter((it) => it.menuItemId)
              .map((it) => ({ menuItemId: it.menuItemId as string, quantity: it.quantity, name: it.name })),
          });

          // 11. Queue KOT only if outlet has a dedicated KOT printer configured
          const kotPrinter = await tx.printerDevice.findFirst({
            where: {
              tenantId,
              outletId: d.outletId,
              OR: [{ isDefaultKOT: true }, { station: "MAIN" }],
            },
            orderBy: { isDefaultKOT: "desc" },
          });
          if (kotPrinter) {
            await tx.printJob.create({
              data: {
                tenantId,
                outletId: d.outletId,
                printerId: kotPrinter.id,
                orderId: o.id,
                idempotencyKey: `kot_${o.id}`,
                jobType: "KOT",
                paperWidth: kotPrinter.paperWidth === "58mm" ? "58mm" : "80mm",
                contentJson: JSON.stringify({
                  orderNumber,
                  table: d.tableId,
                  type: d.type,
                  items: d.items.map((i) => ({ name: i.name, quantity: i.quantity, notes: (i as any).notes })),
                }),
                status: "QUEUED",
              },
            });
          }

          // 12. Update Table Status strictly scoped by tenantId + outletId
          if (d.tableId && o.isPaid) {
            await releaseTableAfterPayment(tx, {
              tableId: d.tableId,
              tenantId,
              outletId: d.outletId,
              paidOrderId: o.id,
            });
          } else if (d.tableId) {
            await tx.table.updateMany({
              where: { id: d.tableId, tenantId, outletId: d.outletId },
              data: { status: "OCCUPIED", currentOrderId: o.id, orderTotalPaise: totals.total },
            });
          }

          if (offer) await countOfferUse(tx, tenantId, offer.id);

          // 13. Audit Log
          await tx.auditLog.create({
            data: {
              tenantId,
              userId,
              action: "ORDER_CREATED_AND_BILLED",
              entity: "Order",
              entityId: o.id,
              metadataJson: JSON.stringify({
                orderNumber,
                total: totals.total,
                invoiceNumber,
                ...(offer ? { offerCode: offer.code, offerDiscountPaise: offer.discountPaise } : {}),
              }),
            },
          });

          return {
            kind: "created" as const,
            order: o,
            totals,
            taxBreakdown,
            effectiveDiscountPaise,
            pricedItems: pricingResult.items,
            receiptMeta: {
              restaurantName:
                setting?.receiptHeader?.trim() || tenantRecord?.name?.trim() || null,
              outletName: outlet.name,
              gstin: setting?.gstNumber?.trim() || null,
              fssai: setting?.fssaiNumber?.trim() || null,
            },
          };
        },
        {
          maxWait: 15000,
          timeout: 20000,
        }
      );
    } catch (txErr: any) {
      if (txErr?.code === "P2002" && idempotencyKey) {
        const raced = await withRlsTransaction(rlsCtx, async (tx) => {
          const [existing, taxConfigs] = await Promise.all([
            tx.order.findUnique({
              where: { tenantId_idempotencyKey: { tenantId, idempotencyKey } },
              include: {
                items: true,
                payments: true,
                invoice: true,
                outlet: { select: { name: true } },
                tenant: {
                  select: {
                    name: true,
                    settings: { select: { receiptHeader: true, gstNumber: true, fssaiNumber: true } },
                  },
                },
                whatsAppQueue: { orderBy: { createdAt: "desc" }, take: 1 },
                printJobs: { where: { jobType: "BILL" }, orderBy: { createdAt: "desc" }, take: 1 },
              },
            }),
            tx.taxConfig.findMany({
              where: { tenantId },
              select: { name: true, rateBps: true, isActive: true },
            }),
          ]);
          return existing ? { existing, taxConfigs } : null;
        });
        if (raced) {
          return NextResponse.json(
            buildReplayedOrderPayload(raced.existing, raced.taxConfigs, req.nextUrl.origin)
          );
        }
      }
      throw txErr;
    }

    if (txOutcome.kind === "replayed") {
      return NextResponse.json(
        buildReplayedOrderPayload(txOutcome.existing, txOutcome.taxConfigs, req.nextUrl.origin)
      );
    }

    const { order, totals, taxBreakdown, effectiveDiscountPaise, pricedItems, receiptMeta } = txOutcome;

    // Post-commit non-blocking PDF/Messaging/Print execution with scoped RLS contexts
    const origin = req.nextUrl.origin;
    const invoicePdfUrl = safeResolveInvoicePdfUrl(order.tenantId, invoiceNumber, origin, publicToken);

    // The invoice link builds the PDF on demand until it is stored, and a WhatsApp message that needs
    // the PDF stores it itself, so the till never waits for this
    await runAfterResponse("invoice PDF", () =>
      generateAndPersistInvoicePdf(order.id, origin, { rlsContext: rlsCtx, skipIfAlreadyStored: true })
    );

    // Independent of the customer's messages, so both run side by side
    const printing = queueAndDispatchBillPrintJob(order.id, {
      baseUrl: origin,
      rlsContext: rlsCtx,
    }).catch((printErr) => {
      console.warn("[Orders] Non-fatal print job notice:", printErr);
      return { jobId: null, status: "FAILED", requiresClientDispatch: false, error: "Print dispatch notice" };
    });

    let messagingResult: any = {
      publicToken,
      invoiceUrl: `${origin}/invoice/${publicToken}`,
      whatsapp: { status: "SKIPPED", provider: "META", error: "No customer mobile number entered" },
      sms: { status: "SKIPPED", provider: "SMS", error: "No customer mobile number entered" },
    };

    if (order.customerPhone) {
      messagingResult = await dispatchCustomerInvoiceMessages({
        orderId: order.id,
        tenantId: order.tenantId,
        outletId: order.outletId,
        baseUrl: origin,
        rlsContext: rlsCtx,
      }).catch((msgErr) => {
        console.warn("[Orders] Non-fatal messaging notice:", msgErr);
        return {
          ok: false,
          publicToken,
          invoiceUrl: `${origin}/invoice/${publicToken}`,
          whatsapp: { status: "FAILED", provider: "META", error: msgErr.message },
          sms: { status: "FAILED", provider: "SMS", error: msgErr.message },
        };
      });
    }

    const printResult = await printing;

    appCache.delPrefix(`report_${tenantId}`);
    appCache.delPrefix(`kds_${tenantId}`);
    if (d.tableId) {
      appCache.delPrefix(`table_`);
    }

    broadcastKdsEvent({
      type: "NEW_ORDER",
      tenantId: order.tenantId,
      outletId: order.outletId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      customerName: order.customerName || undefined,
      itemsSummary: pricedItems.map((i: any) => `${i.quantity}x ${i.name}`).join(", "),
    });

    return NextResponse.json({
      ok: true,
      orderId: order.id,
      orderNumber: order.orderNumber,
      invoiceNumber,
      invoicePdfUrl,
      publicToken: messagingResult.publicToken || publicToken,
      digitalInvoiceUrl: messagingResult.invoiceUrl || `${origin}/invoice/${publicToken}`,
      receiptMeta,
      discountPaise: effectiveDiscountPaise,
      totals,
      taxBreakdown,
      whatsapp: messagingResult.whatsapp,
      sms: messagingResult.sms,
      printJob: printResult,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

/** Statuses before kitchen preparation starts: cancelling from these restores consumed stock. */
const STOCK_RESTORABLE_STATUSES = ["DRAFT", "OPEN", "PLACED", "ACCEPTED"];

const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ["PLACED", "CANCELLED"],
  OPEN: ["ACCEPTED", "PREPARING", "READY", "BILLED", "CLOSED", "COMPLETED", "CANCELLED"],
  PLACED: ["ACCEPTED", "PREPARING", "CANCELLED"],
  ACCEPTED: ["PREPARING", "READY", "CANCELLED"],
  PREPARING: ["READY", "CANCELLED"],
  // Older kitchen updates saved this instead of PREPARING
  IN_PROGRESS: ["PREPARING", "READY", "CANCELLED"],
  READY: ["SERVED", "BILLED", "PAID", "CLOSED", "COMPLETED", "CANCELLED"],
  SERVED: ["BILL_REQUESTED", "BILLED", "PAID", "CLOSED", "COMPLETED", "CANCELLED"],
  BILL_REQUESTED: ["BILLED", "PAID", "CLOSED", "COMPLETED", "CANCELLED"],
  BILLED: ["PAID", "CLOSED", "COMPLETED", "CANCELLED"],
  PAID: ["CLOSED", "COMPLETED"],
  CLOSED: [],
  COMPLETED: [],
  CANCELLED: [],
};

async function applyOrderStatusTransition(params: {
  orderId: string;
  tenantHint?: string;
  nextStatus?: string;
  notes?: string;
  cancelReason?: string | null;
  requireDeletePermission?: boolean;
  origin: string;
}) {
  const { orderId, tenantHint, nextStatus, notes, cancelReason, requireDeletePermission, origin } = params;
  const isCancel = nextStatus === "CANCELLED" || Boolean(requireDeletePermission);

  const { user, membership } = await requireStaffContext({
    tenantId: tenantHint || undefined,
    // Cancelling stays possible after the plan has ended, like a refund
    requireSubscription: !isCancel,
    permission: isCancel ? "orders.cancel" : "orders.update",
  });
  if (requireDeletePermission) {
    requirePermission(membership, "orders.delete");
  }
  const userId = user.id;

  const baseRlsCtx: RlsContextParams = {
    userId,
    clerkUserId: user.clerkUserId ?? null,
    tenantId: membership.tenantId,
    accessMode: "tenant_member",
  };

  const { updated, previousStatus } = await withRlsTransaction(
    baseRlsCtx,
    async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { items: true, table: true },
      });
      if (!order) throw httpError(404, "Order not found");
      if (order.tenantId !== membership.tenantId) {
        throw httpError(403, "Forbidden: order does not belong to authorized tenant");
      }

      await requireOutletAccess(membership, order.outletId, tx);

      // Pin transaction-local outlet GUC to the verified order outlet before writes
      await applyTransactionRlsContext(tx, {
        ...baseRlsCtx,
        outletId: order.outletId,
      });

      const currentStatus = order.status;
      if (nextStatus && nextStatus !== currentStatus) {
        const validNext = ALLOWED_TRANSITIONS[currentStatus] || [];
        if (!validNext.includes(nextStatus) && membership.role !== "OWNER") {
          throw httpError(400, `Invalid status transition from ${currentStatus} to ${nextStatus}`);
        }
      }

      // Settling needs a recorded payment, or the sale would be missing from cash and payment reports
      if (
        nextStatus &&
        nextStatus !== currentStatus &&
        ["BILLED", "PAID", "CLOSED", "COMPLETED"].includes(nextStatus) &&
        !order.isPaid &&
        !order.aggregatorOrderId &&
        order.totalPaise > 0
      ) {
        throw Object.assign(httpError(409, "Take the payment for this order before completing it"), {
          code: "PAYMENT_REQUIRED",
        });
      }

      const updateData: any = {};
      if (nextStatus) updateData.status = nextStatus;
      if (notes) updateData.notes = notes;
      if (cancelReason) updateData.cancelReason = cancelReason;
      if (nextStatus === "CLOSED" || nextStatus === "COMPLETED") updateData.billClosedAt = new Date();
      if (nextStatus === "PAID") {
        updateData.isPaid = true;
        updateData.paidAt = new Date();
      }
      if (order.aggregatorOrderId && nextStatus) {
        updateData.aggregatorStatus = nextStatus;
      }

      const o = await tx.order.update({
        where: { id: order.id },
        data: updateData,
      });

      if (order.aggregatorOrderId && nextStatus) {
        await tx.aggregatorOrderReference.updateMany({
          where: { orderId: order.id, tenantId: order.tenantId },
          data: {
            orderStatus: nextStatus,
            ...(cancelReason ? { cancelReason } : {}),
          },
        });
      }

      if (nextStatus && nextStatus !== "CANCELLED" && nextStatus !== "REJECTED") {
        await deductQrOrderStockOnce(tx, { orderId: order.id, tenantId: order.tenantId, userId });
      }

      // On cancellation, restore BOM inventory, cancel pending payment attempts & WhatsApp queue, and free table
      if (nextStatus === "CANCELLED" && currentStatus !== "CANCELLED") {
        // Restore stock only if nothing was prepared yet. Once cooking started (PREPARING and
        // later) the ingredients are physically used; record waste/returns explicitly instead.
        if (STOCK_RESTORABLE_STATUSES.includes(currentStatus)) {
          await reverseOrderStockConsumption(tx, {
            tenantId: order.tenantId,
            outletId: order.outletId,
            orderNumber: order.orderNumber,
            userId,
          });
        }

        // Refunds already took their share off the customer's total
        const { _sum: refunded } = await tx.payment.aggregate({
          where: { orderId: order.id },
          _sum: { refundedPaise: true },
        });
        await reverseCustomerSale(tx, order, order.totalPaise - (refunded.refundedPaise ?? 0), true);

        await tx.paymentAttempt.updateMany({
          where: {
            orderId: order.id,
            tenantId: order.tenantId,
            outletId: order.outletId,
            status: { in: ["CREATED", "PENDING"] },
          },
          data: { status: "CANCELLED" },
        });

        await tx.whatsAppMessageQueue.updateMany({
          where: {
            orderId: order.id,
            tenantId: order.tenantId,
            outletId: order.outletId,
            status: { in: ["QUEUED", "SENDING"] },
          },
          data: { status: "CANCELLED", lastError: "Order cancelled before delivery" },
        });

        await tx.kitchenTicket.updateMany({
          where: { orderId: order.id, tenantId: order.tenantId, outletId: order.outletId, status: { not: "COMPLETED" } },
          data: { status: "CANCELLED" },
        });

        if (order.tableId) {
          await releaseTableAfterPayment(tx, {
            tableId: order.tableId,
            tenantId: order.tenantId,
            outletId: order.outletId,
            paidOrderId: order.id,
          });
        }
      }

      if ((nextStatus === "CLOSED" || nextStatus === "COMPLETED") && order.tableId) {
        await releaseTableAfterPayment(tx, {
          tableId: order.tableId,
          tenantId: order.tenantId,
          outletId: order.outletId,
          paidOrderId: order.id,
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId: order.tenantId,
          userId,
          action: requireDeletePermission ? "ORDER_CANCELLED_VIA_DELETE" : `ORDER_STATUS_${nextStatus || currentStatus}`,
          entity: "Order",
          entityId: order.id,
          metadataJson: JSON.stringify({
            from: currentStatus,
            to: nextStatus || currentStatus,
            cancelReason: cancelReason || null,
            notes: notes || null,
          }),
        },
      });

      return { updated: o, previousStatus: currentStatus };
    },
    {
      maxWait: 15000,
      timeout: 20000,
    }
  );

  broadcastKdsEvent({
    type: nextStatus === "CANCELLED" ? "ORDER_CANCELLED" : "TICKET_STATUS_UPDATED",
    tenantId: updated.tenantId,
    outletId: updated.outletId,
    orderId: updated.id,
    orderNumber: updated.orderNumber,
    status: nextStatus || previousStatus,
    cancelReason: cancelReason || undefined,
  });

  if (nextStatus === "BILLED" || nextStatus === "PAID") {
    const postCtx: RlsContextParams = {
      ...baseRlsCtx,
      outletId: updated.outletId,
    };
    // The reply says nothing about the message or the PDF, so nobody waits for them
    await runAfterResponse("invoice message and PDF", async () => {
      if (updated.customerPhone) {
        await queueAndSendWhatsAppInvoice(updated.id, { baseUrl: origin, rlsContext: postCtx });
      }
      // Always made again: a PDF stored earlier may still say UNPAID
      await generateAndPersistInvoicePdf(updated.id, origin, { rlsContext: postCtx });
    });
    await queueAndDispatchBillPrintJob(updated.id, { baseUrl: origin, rlsContext: postCtx }).catch((err) => {
      console.error("[Orders PATCH] Failed non-blocking automation:", err);
    });
  }

  appCache.delPrefix(`report_${updated.tenantId}`);
  return NextResponse.json({ ok: true, order: updated });
}

// Order Lifecycle State Transitions
export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { orderId, action, status: targetStatus, notes } = body;
    if (!orderId) return NextResponse.json({ error: "orderId required" }, { status: 400 });

    const nextStatus =
      targetStatus || (action === "CLOSE" ? "CLOSED" : action === "CANCEL" ? "CANCELLED" : targetStatus);
    const cancelReason = body.cancelReason || (nextStatus === "CANCELLED" ? notes : null);

    return await applyOrderStatusTransition({
      orderId,
      tenantHint: body.tenantId,
      nextStatus,
      notes,
      cancelReason,
      origin: req.nextUrl.origin,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

// Audited Order Cancellation via DELETE (requires orders.cancel + orders.delete permissions)
export async function DELETE(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const orderId = req.nextUrl.searchParams.get("orderId") || body.orderId;
    if (!orderId) return NextResponse.json({ error: "orderId required" }, { status: 400 });

    return await applyOrderStatusTransition({
      orderId,
      tenantHint: req.nextUrl.searchParams.get("tenantId") || body.tenantId,
      nextStatus: "CANCELLED",
      notes: body.notes,
      cancelReason: body.cancelReason || "Cancelled by authorized staff",
      requireDeletePermission: true,
      origin: req.nextUrl.origin,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
