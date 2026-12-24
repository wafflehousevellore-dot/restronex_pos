import { getTimeZoneDateString } from "@/lib/timezone";
import { NextRequest, NextResponse } from "next/server";
import { calcOrderTotals, resolveTenantTaxRates } from "@/lib/money";
import { appCache, getOrSetCache } from "@/lib/cache";
import { validateAndPriceCartItems } from "@/lib/addon-pricing";
import { queueAndSendWhatsAppInvoice } from "@/lib/whatsapp-invoice";
import { queueAndDispatchBillPrintJob } from "@/lib/thermal-printer";
import { generateAndPersistInvoicePdf } from "@/lib/invoice-storage";
import { resolveTenantGateway } from "@/lib/tenant-gateway";
import { verifyOrderPaymentViaRazorpayApi, verifyPaymentSignature } from "@/lib/razorpay";
import { checkPhonePeStatus } from "@/lib/phonepe";
import { canTakeOrders } from "@/lib/current-subscription";
import { withRlsTransaction } from "@/lib/rls-context";
import { buildRateLimitErrorResponse, checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { isPhonePeEnvConfigured, normalizeValidUpiVpa } from "@/lib/upi";
import { stripInternalScopeIds } from "@/lib/public-payload";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  if (!token) return NextResponse.json({ error: "Missing QR token" }, { status: 400 });

  // 1. Cached Table Lookup with active order state (never exposes guest PII or gateway secrets)
  const cachedTableData = await getOrSetCache(
    `qr_table_${token}`,
    async () => {
      return withRlsTransaction(
        { qrToken: token, accessMode: "public_qr" },
        async (tx) => {
          const table = await tx.table.findFirst({
            where: { qrToken: token },
            include: {
              outlet: { select: { id: true, name: true, city: true, address: true, phone: true } },
              tenant: { select: { id: true, name: true, currency: true, logoUrl: true } },
            },
          });
          if (!table) return null;

          let activeOrder = null;
          if (table.currentOrderId) {
            activeOrder = await tx.order.findUnique({
              where: { id: table.currentOrderId },
              select: {
                id: true,
                orderNumber: true,
                status: true,
                totalPaise: true,
                isPaid: true,
                paidAt: true,
                createdAt: true,
                items: {
                  select: {
                    id: true,
                    name: true,
                    quantity: true,
                    unitPricePaise: true,
                    totalPaise: true,
                    notes: true,
                  },
                },
              },
            });
          }

          const summaryRows = await tx.$queryRaw<
            Array<{
              provider: string;
              isEnabled: boolean;
              keyId: string | null;
              merchantName: string | null;
              cashEnabled: boolean;
              cardTerminalEnabled: boolean;
              upiManualEnabled: boolean;
            }>
          >`SELECT * FROM public.get_public_qr_gateway_summary(${table.tenantId})`;
          const gatewayConfig = summaryRows[0] ?? null;

          const enabledKeyId = gatewayConfig?.isEnabled ? gatewayConfig.keyId : null;
          const upiId =
            gatewayConfig?.isEnabled && gatewayConfig?.upiManualEnabled !== false
              ? normalizeValidUpiVpa(enabledKeyId)
              : null;
          const merchantName = gatewayConfig?.merchantName || table.tenant.name;
          const provider = gatewayConfig?.isEnabled ? gatewayConfig.provider : null;
          const phonepeEnabled = Boolean(
            (gatewayConfig?.isEnabled &&
              gatewayConfig.provider === "PHONEPE" &&
              gatewayConfig.keyId) ||
              isPhonePeEnvConfigured()
          );
          const razorpayKeyId =
            enabledKeyId && provider !== "PHONEPE" && provider !== "DIRECT_UPI"
              ? enabledKeyId
              : null;

          const taxConfigs = await tx.taxConfig.findMany({
            where: { tenantId: table.tenantId },
            select: { name: true, rateBps: true, isActive: true },
          });
          const taxRates = resolveTenantTaxRates(taxConfigs);

          return {
            table: {
              id: table.id,
              number: table.number,
              area: table.area,
              status: table.status,
              qrOrderingEnabled: table.qrOrderingEnabled,
              tenantId: table.tenantId,
              outletId: table.outletId,
            },
            outlet: table.outlet,
            restaurant: {
              id: table.tenant.id,
              name: table.tenant.name,
              currency: table.tenant.currency,
              logoUrl: table.tenant.logoUrl,
            },
            taxRates,
            paymentConfig: {
              isOnlinePaymentEnabled: Boolean(phonepeEnabled || razorpayKeyId || upiId),
              provider: provider || (phonepeEnabled ? "PHONEPE" : null),
              upiId,
              merchantName,
              phonepeEnabled,
              razorpayKeyId,
              cashEnabled: gatewayConfig?.cashEnabled ?? true,
              upiManualEnabled: gatewayConfig?.upiManualEnabled ?? Boolean(upiId),
            },
            activeOrder,
          };
        }
      );
    },
    15
  );

  if (!cachedTableData) {
    return NextResponse.json({ error: "Invalid or expired Table QR Code" }, { status: 404 });
  }

  if (!cachedTableData.table.qrOrderingEnabled) {
    return NextResponse.json(
      { error: "Contactless QR ordering is temporarily disabled for this table. Please order with your steward." },
      { status: 403 }
    );
  }

  const categories = await getOrSetCache(
    `qr_menu_${cachedTableData.table.tenantId}`,
    async () => {
      return withRlsTransaction(
        {
          tenantId: cachedTableData.table.tenantId,
          outletId: cachedTableData.table.outletId,
          qrToken: token,
          accessMode: "public_qr",
        },
        (tx) =>
          tx.menuCategory.findMany({
            where: { tenantId: cachedTableData.table.tenantId, isActive: true },
            orderBy: { sortOrder: "asc" },
            include: {
              items: {
                where: { isActive: true, isSoldOut: false },
                orderBy: { name: "asc" },
                include: {
                  variants: { where: { isActive: true } },
                  modifiers: { where: { isActive: true } },
                  addonLinks: {
                    where: {
                      isActive: true,
                      OR: [{ outletId: null }, { outletId: cachedTableData.table.outletId }],
                    },
                    include: {
                      addonGroup: {
                        include: {
                          options: {
                            where: { isActive: true },
                            orderBy: { sortOrder: "asc" },
                          },
                        },
                      },
                    },
                    orderBy: { sortOrder: "asc" },
                  },
                },
              },
            },
          })
      );
    },
    30
  );

  // FRD-API-01: this response is public (anyone holding the QR link). Internal row IDs
  // (tenant, outlet, table, restaurant) are kept server-side for the menu lookup above but
  // never sent; the guest page only needs display fields, and orders use the QR token.
  const { id: _tableId, tenantId: _tenantId, outletId: _outletId, ...publicTable } = cachedTableData.table;
  const { id: _outletRowId, ...publicOutlet } = (cachedTableData.outlet ?? {}) as Record<string, unknown>;
  const { id: _restaurantId, ...publicRestaurant } = cachedTableData.restaurant;
  void [_tableId, _tenantId, _outletId, _outletRowId, _restaurantId];
  // Menu rows come from Prisma `include` (full rows), so categories, items, variants and add-on
  // groups also carry tenantId/outletId; strip those keys at every depth. Row `id`s of menu items,
  // variants and add-on groups/options stay: the guest needs them to place an order.
  const response = NextResponse.json(
    stripInternalScopeIds({
      table: publicTable,
      outlet: cachedTableData.outlet ? publicOutlet : null,
      restaurant: publicRestaurant,
      taxRates: cachedTableData.taxRates,
      paymentConfig: cachedTableData.paymentConfig,
      categories: categories || [],
      activeOrder: cachedTableData.activeOrder,
    })
  );

  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

// Guest places contactless QR order with tenant-scoped idempotency; online payment settled ONLY via verified gateway flows
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  const ip = getClientIp(req);
  const ipLimit = await checkRateLimit(`qr:ip:${ip}`, { limit: 30, windowSeconds: 60 });
  if (!ipLimit.allowed) {
    const err = buildRateLimitErrorResponse(ipLimit, "Too many QR order requests. Please wait a moment.");
    return NextResponse.json(err.body, { status: err.status, headers: err.headers });
  }
  if (token) {
    const tokenLimit = await checkRateLimit(`qr:token:${token}`, { limit: 60, windowSeconds: 60 });
    if (!tokenLimit.allowed) {
      const err = buildRateLimitErrorResponse(tokenLimit, "Too many orders for this table QR. Please wait.");
      return NextResponse.json(err.body, { status: err.status, headers: err.headers });
    }
  }
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const {
    items,
    customerName,
    customerPhone,
    notes,
    whatsappConsent,
    idempotencyKey,
  } = body || {};

  if (!token) return NextResponse.json({ error: "Missing token" }, { status: 400 });
  if (!Array.isArray(items) || items.length === 0) {
    return NextResponse.json({ error: "Cart is empty" }, { status: 400 });
  }

  let tenantId = "";
  let outletId = "";
  let tableId = "";
  let tableStatus = "AVAILABLE";
  let qrOrderingEnabled = true;
  let timeZone: string | undefined;

  // Authorization reads the table from the database on every order, never from the per-instance
  // display cache: a rotated QR token, a table with QR ordering disabled, or a deleted table must
  // stop accepting orders immediately, on every server instance.
  {
    const table = await withRlsTransaction(
      { qrToken: token, accessMode: "public_qr" },
      (tx) =>
        tx.table.findFirst({
          where: { qrToken: token },
          select: {
            id: true,
            tenantId: true,
            outletId: true,
            qrOrderingEnabled: true,
            status: true,
            tenant: { select: { timeZone: true } },
          },
        })
    );
    if (!table) return NextResponse.json({ error: "Invalid Table QR Code" }, { status: 404 });
    tenantId = table.tenantId;
    outletId = table.outletId;
    tableId = table.id;
    tableStatus = table.status;
    qrOrderingEnabled = table.qrOrderingEnabled;
    timeZone = table.tenant?.timeZone;
  }

  if (!qrOrderingEnabled) return NextResponse.json({ error: "QR Ordering disabled" }, { status: 403 });

  const qrRlsCtx = {
    tenantId,
    outletId,
    qrToken: token,
    accessMode: "public_qr" as const,
  };

  // Tenant-scoped idempotency check
  if (idempotencyKey) {
    const existing = await withRlsTransaction(qrRlsCtx, (tx) =>
      tx.order.findFirst({
        where: { tenantId, idempotencyKey: String(idempotencyKey).trim() },
      })
    );
    if (existing) {
      return NextResponse.json({
        ok: true,
        orderId: existing.id,
        orderNumber: existing.orderNumber,
        status: existing.status,
        isPaid: existing.isPaid,
        message: "Order already received (idempotent replay)",
      });
    }
  }

  // The guest's own database context cannot read the plan
  const open = await withRlsTransaction({ tenantId, accessMode: "cron_system" }, (tx) => canTakeOrders(tx, tenantId));
  if (!open) {
    return NextResponse.json(
      { error: "This restaurant is not taking online orders right now. Please ask the staff." },
      { status: 403 }
    );
  }

  const pricingResult = await validateAndPriceCartItems({
    tenantId,
    outletId,
    items: items.map((it: any) => ({
      menuItemId: it.menuItemId,
      quantity: it.quantity,
      variantName: it.variantName,
      notes: it.notes,
      selectedAddons: it.selectedAddons || it.modifiers,
      modifiers: it.modifiers,
    })),
    rlsContext: qrRlsCtx,
  });

  if (!pricingResult.ok) {
    return NextResponse.json({ error: pricingResult.error || "Order validation failed" }, { status: 400 });
  }

  const taxConfigs = await withRlsTransaction(qrRlsCtx, (tx) =>
    tx.taxConfig.findMany({
      where: { tenantId },
      select: { name: true, rateBps: true, isActive: true },
    })
  );
  const taxRates = resolveTenantTaxRates(taxConfigs);

  const totals = calcOrderTotals({
    lineTotalsPaise: pricingResult.items.map((it) => it.lineTotalPaise),
    discountPaise: 0,
    taxRateBps: taxRates.totalBps,
    serviceChargeBps: 0,
  });

  const now = new Date();
  const dateStr = getTimeZoneDateString(now, timeZone).replace(/-/g, "");
  const randCode = Math.random().toString(36).slice(2, 6).toUpperCase();
  const orderNumber = `QR-${dateStr}-${randCode}`;

  // Security: never mark an order paid from unverified client POST fields (such as payOnline: true).
  const isPaid = false;

  const order = await withRlsTransaction(
    qrRlsCtx,
    async (tx) => {
      const o = await tx.order.create({
        data: {
          tenantId,
          outletId,
          orderNumber,
          type: "QR",
          serviceMode: "DINE_IN",
          status: "PLACED",
          tableId,
          customerName: customerName?.trim() || "Table Guest",
          customerPhone: customerPhone?.trim() || null,
          notes: notes || null,
          subtotalPaise: totals.subtotal,
          taxPaise: totals.tax,
          discountPaise: 0,
          serviceChargePaise: totals.service,
          totalPaise: totals.total,
          kotStatus: "PENDING",
          isPaid,
          paidAt: null,
          billClosedAt: null,
          whatsappConsent: Boolean(whatsappConsent),
          idempotencyKey: idempotencyKey ? String(idempotencyKey).trim() : null,
        },
      });

      for (const it of pricingResult.items) {
        const orderItem = await tx.orderItem.create({
          data: {
            orderId: o.id,
            menuItemId: it.menuItemId,
            name: it.name,
            quantity: it.quantity,
            unitPricePaise: it.unitPricePaise,
            variantName: it.variantName || null,
            modifiersJson: it.modifiersJson || null,
            notes: it.notes || null,
            totalPaise: it.lineTotalPaise,
            kotStatus: "PENDING",
          },
        });

        if (it.addons && it.addons.length > 0) {
          await tx.orderItemAddon.createMany({
            data: it.addons.map((a) => ({
              orderItemId: orderItem.id,
              addonGroupId: a.groupId,
              addonOptionId: a.optionId,
              groupNameSnapshot: a.groupName,
              optionNameSnapshot: a.name,
              pricePaiseSnapshot: a.pricePaise,
              quantity: a.quantity || 1,
            })),
          });
        }
      }

      await tx.kitchenTicket.create({
        data: {
          orderId: o.id,
          tenantId,
          outletId,
          station: "MAIN",
          status: "RECEIVED",
        },
      });

      await tx.table.update({
        where: { id: tableId },
        data: {
          ...(tableStatus !== "OCCUPIED" ? { status: "OCCUPIED" } : {}),
          currentOrderId: o.id,
          orderTotalPaise: totals.total,
        },
      });

      await tx.printJob.create({
        data: {
          tenantId,
          outletId,
          orderId: o.id,
          jobType: "KOT",
          contentJson: JSON.stringify({
            source: "QR_GUEST_ORDER",
            orderNumber,
            table: tableId,
            isPaid: false,
            paymentMethod: "UNPAID",
            items: pricingResult.items.map((i) => ({
              name: i.name,
              quantity: i.quantity,
              notes: i.notes,
              addons: i.addons,
            })),
          }),
          // The print bridge only picks up QUEUED jobs
          status: "QUEUED",
        },
      });

      return o;
    },
    {
      maxWait: 15000,
      timeout: 20000,
    }
  );

  appCache.del(`qr_table_${token}`);
  appCache.delPrefix(`kds_${order.tenantId}`);
  appCache.delPrefix(`report_${order.tenantId}`);

  return NextResponse.json({
    ok: true,
    orderId: order.id,
    orderNumber: order.orderNumber,
    totals,
    status: order.status,
    isPaid: false,
    paymentMethod: null,
    message: "Order placed successfully! Kitchen has received your ticket.",
  });
}

// Settle active table bill online ONLY with verified gateway proof (Razorpay signature + API OR PhonePe status API)
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  if (!token) return NextResponse.json({ error: "Missing token" }, { status: 400 });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const {
    orderId,
    merchantTransactionId,
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
    customerPhone,
    customerName,
    whatsappConsent,
  } = body || {};

  const qrLookupCtx = { qrToken: token, accessMode: "public_qr" as const };
  const table = await withRlsTransaction(qrLookupCtx, (tx) =>
    tx.table.findFirst({
      where: { qrToken: token },
      select: {
        id: true,
        number: true,
        tenantId: true,
        outletId: true,
        currentOrderId: true,
        tenant: { select: { currency: true } },
      },
    })
  );

  if (!table) return NextResponse.json({ error: "Table not found" }, { status: 404 });

  const qrRlsCtx = {
    tenantId: table.tenantId,
    outletId: table.outletId,
    qrToken: token,
    accessMode: "public_qr" as const,
  };

  const targetOrderId = orderId || table.currentOrderId;
  if (!targetOrderId) {
    return NextResponse.json({ error: "No active order on this table to settle" }, { status: 400 });
  }

  const order = await withRlsTransaction(qrRlsCtx, (tx) =>
    tx.order.findUnique({
      where: { id: targetOrderId },
      include: { payments: true },
    })
  );

  if (
    !order ||
    order.tenantId !== table.tenantId ||
    order.outletId !== table.outletId ||
    (order.tableId !== table.id && order.id !== table.currentOrderId)
  ) {
    return NextResponse.json({ error: "Order not found for this table" }, { status: 404 });
  }

  if (order.isPaid) {
    return NextResponse.json(
      {
        ok: false,
        deduped: true,
        error: "Order is already paid and settled",
        orderNumber: order.orderNumber,
      },
      { status: 409 }
    );
  }

  const expectedCurrency = (table.tenant?.currency || "INR").toUpperCase();
  let verifiedMethod: "RAZORPAY_ONLINE" | "PHONEPE_UPI";
  let verifiedAmountPaise = 0;
  let verifiedRef = "";
  let verifiedRazorpayPaymentId: string | null = null;
  let verifiedUpiVpa: string | null = null;

  if (razorpay_order_id && razorpay_payment_id && razorpay_signature) {
    const attempt = await withRlsTransaction(qrRlsCtx, (tx) =>
      tx.paymentAttempt.findFirst({
        where: {
          orderId: order.id,
          tenantId: table.tenantId,
          outletId: table.outletId,
          razorpayOrderId: String(razorpay_order_id),
          gatewayType: { in: ["DIRECT_RAZORPAY", "PLATFORM_ROUTE"] },
        },
      })
    );
    if (!attempt) {
      return NextResponse.json(
        { error: "No matching Razorpay payment attempt for this order" },
        { status: 400 }
      );
    }

    const gateway = await resolveTenantGateway(table.tenantId);
    if (!gateway.keyId || !gateway.keySecret) {
      return NextResponse.json({ error: "Tenant Razorpay gateway is not configured" }, { status: 500 });
    }

    const validSig = verifyPaymentSignature({
      razorpay_order_id: String(razorpay_order_id),
      razorpay_payment_id: String(razorpay_payment_id),
      razorpay_signature: String(razorpay_signature),
      keySecret: gateway.keySecret,
    });
    if (!validSig) {
      return NextResponse.json({ error: "Invalid Razorpay signature" }, { status: 401 });
    }

    const gwCheck = await verifyOrderPaymentViaRazorpayApi({
      keyId: gateway.keyId,
      keySecret: gateway.keySecret,
      razorpayOrderId: String(razorpay_order_id),
      razorpayPaymentId: String(razorpay_payment_id),
      expectedAmountPaise: order.totalPaise,
      expectedCurrency,
    });
    if (!gwCheck.ok) {
      return NextResponse.json({ error: gwCheck.error }, { status: gwCheck.status });
    }

    verifiedMethod = "RAZORPAY_ONLINE";
    verifiedAmountPaise = gwCheck.payment.amountPaise;
    verifiedRef = gwCheck.payment.id;
    verifiedRazorpayPaymentId = gwCheck.payment.id;
  } else if (merchantTransactionId) {
    const attempt = await withRlsTransaction(qrRlsCtx, (tx) =>
      tx.paymentAttempt.findFirst({
        where: {
          orderId: order.id,
          tenantId: table.tenantId,
          outletId: table.outletId,
          razorpayOrderId: String(merchantTransactionId),
          gatewayType: "PHONEPE",
        },
      })
    );
    if (!attempt) {
      return NextResponse.json(
        { error: "No matching PhonePe payment attempt for this order" },
        { status: 400 }
      );
    }

    let statusResult;
    try {
      statusResult = await checkPhonePeStatus({
        tenantId: table.tenantId,
        merchantTransactionId: String(merchantTransactionId),
      });
    } catch {
      return NextResponse.json({ error: "PhonePe gateway is not configured" }, { status: 500 });
    }

    if (!statusResult.isPaid || Number(statusResult.amountPaise) !== order.totalPaise) {
      return NextResponse.json(
        { error: "PhonePe transaction is not paid or amount mismatch" },
        { status: 400 }
      );
    }

    verifiedMethod = "PHONEPE_UPI";
    verifiedAmountPaise = statusResult.amountPaise;
    verifiedRef = statusResult.transactionId || String(merchantTransactionId);
    verifiedUpiVpa = statusResult.utr || null;
  } else {
    return NextResponse.json(
      { error: "Verified online payment proof (Razorpay or PhonePe) is required to settle a QR bill" },
      { status: 401 }
    );
  }

  const now = new Date();
  const phone = customerPhone?.trim() || order.customerPhone || null;
  const name = customerName?.trim() || order.customerName || "Table Guest";

  const updatedOrder = await withRlsTransaction(qrRlsCtx, async (tx) => {
    const claimed = await tx.order.updateMany({
      where: { id: order.id, tenantId: table.tenantId, isPaid: false },
      data: {
        isPaid: true,
        paidAt: now,
        billClosedAt: now,
        status: "BILLED",
        customerPhone: phone,
        customerName: name,
        whatsappConsent:
          typeof whatsappConsent === "boolean" ? whatsappConsent : order.whatsappConsent,
      },
    });
    if (claimed.count === 0) return null;

    await tx.payment.create({
      data: {
        orderId: order.id,
        tenantId: table.tenantId,
        outletId: table.outletId,
        method: verifiedMethod,
        amountPaise: verifiedAmountPaise,
        status: "COMPLETED",
        reference: verifiedRef,
        razorpayPaymentId: verifiedRazorpayPaymentId,
        isGatewayConfirmed: true,
        upiVpa: verifiedUpiVpa,
      },
    });

    await tx.paymentAttempt.updateMany({
      where: { orderId: order.id, tenantId: table.tenantId },
      data: {
        status: "CAPTURED",
        ...(verifiedRazorpayPaymentId ? { razorpayPaymentId: verifiedRazorpayPaymentId } : {}),
        verifiedAt: now,
      },
    });

    await tx.table.update({
      where: { id: table.id },
      data: { orderTotalPaise: 0 },
    });

    return tx.order.findUniqueOrThrow({ where: { id: order.id } });
  });

  if (!updatedOrder) {
    return NextResponse.json(
      { ok: false, deduped: true, error: "Order already settled" },
      { status: 409 }
    );
  }

  appCache.del(`qr_table_${token}`);
  appCache.delPrefix(`report_${table.tenantId}`);

  const origin = req.nextUrl.origin;
  generateAndPersistInvoicePdf(updatedOrder.id, origin, {
    rlsContext: { tenantId: updatedOrder.tenantId, outletId: updatedOrder.outletId, accessMode: "cron_system" },
  }).catch((e) =>
    console.error("[QR Settle Bill] PDF generation error:", e)
  );
  if (phone) {
    queueAndSendWhatsAppInvoice(updatedOrder.id, { baseUrl: origin }).catch((e) =>
      console.error("[QR Settle Bill] WhatsApp invoice dispatch error:", e)
    );
  }
  queueAndDispatchBillPrintJob(updatedOrder.id, { baseUrl: origin }).catch((e) =>
    console.error("[QR Settle Bill] Thermal receipt print error:", e)
  );

  return NextResponse.json({
    ok: true,
    isPaid: true,
    orderNumber: updatedOrder.orderNumber,
    totalPaise: updatedOrder.totalPaise,
    message: `Table ${table.number} bill of ₹${(updatedOrder.totalPaise / 100).toFixed(
      2
    )} paid successfully via ${verifiedMethod}!`,
  });
}
