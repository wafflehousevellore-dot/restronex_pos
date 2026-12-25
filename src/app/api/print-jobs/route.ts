import { normalizeTimeZone } from "@/lib/timezone";
import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  requireStaffContext,
  getTenantOutletScope,
  requireOutletAccess,
  authErrorResponse,
} from "@/lib/server-auth";
import {
  dispatchPrintJob,
  formatThermalReceiptForPrinter,
  queueAndDispatchBillPrintJob,
} from "@/lib/thermal-printer";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const outletId = req.nextUrl.searchParams.get("outletId");
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "pos.view",
    });
    const tenantId = membership.tenantId;
    const allowedOutlets = await getTenantOutletScope(membership, outletId);

    const jobs = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      (tx) =>
        tx.printJob.findMany({
          where: { tenantId, outletId: { in: allowedOutlets } },
          include: {
            printer: { select: { name: true, type: true, paperWidth: true } },
            outlet: { select: { name: true } },
            order: { select: { orderNumber: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 40,
        })
    );

    return NextResponse.json(jobs);
  } catch (err) {
    return authErrorResponse(err);
  }
}

// Trigger Test Print or Reprint Order Receipt
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { printerId, orderId, jobType = "TEST", paperWidth } = body;

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      permission: "pos.view",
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

    if (orderId) {
      const ownedOrder = await withRlsTransaction(rlsCtx, (tx) =>
        tx.order.findFirst({ where: { id: orderId, tenantId } })
      );
      if (!ownedOrder) return NextResponse.json({ error: "Order not found" }, { status: 404 });
      await requireOutletAccess(membership, ownedOrder.outletId);

      const res = await queueAndDispatchBillPrintJob(orderId, {
        forcePaperWidth: paperWidth === "58mm" ? "58mm" : undefined,
        baseUrl: req.nextUrl.origin,
        rlsContext: rlsCtx,
        isReprint: true,
      });
      return NextResponse.json({
        ok: res.status !== "FAILED" && res.status !== "OFFLINE" && res.status !== "NOT_CONFIGURED",
        ...res,
        deduplicated: false,
      });
    }

    if (!printerId) return NextResponse.json({ error: "printerId required" }, { status: 400 });

    const printer = await withRlsTransaction(rlsCtx, (tx) =>
      tx.printerDevice.findFirst({
        where: { id: printerId, tenantId },
        include: { outlet: true, tenant: { include: { settings: true } } },
      })
    );
    if (!printer) return NextResponse.json({ error: "Printer device not found" }, { status: 404 });
    await requireOutletAccess(membership, printer.outletId);

    const width: "58mm" | "80mm" =
      (paperWidth || printer.paperWidth) === "58mm" ? "58mm" : "80mm";

    const now = new Date();
    const timeZone = normalizeTimeZone(printer.tenant.timeZone);
    const formatted = await formatThermalReceiptForPrinter(
      {
        restaurantName: printer.tenant.settings?.receiptHeader || printer.tenant.name,
        outletName: printer.outlet.name,
        outletAddress: printer.outlet.address,
        outletCity: printer.outlet.city,
        outletPhone: printer.outlet.phone,
        gstin: printer.tenant.settings?.gstNumber,
        invoiceNumber: `TEST-${Date.now().toString().slice(-6)}`,
        orderNumber: "TEST-DIAG",
        dateStr: now.toLocaleDateString("en-IN", { timeZone }),
        timeStr: now.toLocaleTimeString("en-IN", { timeZone, hour: "2-digit", minute: "2-digit" }),
        orderType: "DIAGNOSTIC",
        items: [
          { name: "Test Thermal Item (80/58)", quantity: 1, unitPricePaise: 10000, totalPaise: 10000 },
          // Tamil line on purpose: the diagnostic slip exercises the same raster path as Tamil bills.
          { name: "தமிழ் சோதனை - வணக்கம்", quantity: 1, unitPricePaise: 0, totalPaise: 0 },
        ],
        subtotalPaise: 10000,
        discountPaise: 0,
        cgstPaise: 900,
        sgstPaise: 900,
        otherTaxesPaise: 0,
        totalPaise: 11800,
        paymentMethod: "TEST",
        paymentStatus: "PAID",
        transactionId: "TEST-OK",
        qrData: printer.qrEnabled ? `${req.nextUrl.origin}/app/settings/integrations` : null,
        footerText: `${printer.name} (${width} | ${printer.type})`,
      },
      width
    );

    const job = await withRlsTransaction(
      { ...rlsCtx, outletId: printer.outletId },
      (tx) =>
        tx.printJob.create({
          data: {
            tenantId: printer.tenantId,
            outletId: printer.outletId,
            printerId: printer.id,
            jobType,
            paperWidth: width,
            contentJson: JSON.stringify({
              printerName: printer.name,
              printerType: printer.type,
              paperWidth: width,
              textLines: formatted.textLines,
              escPosBase64: formatted.escPosBase64,
            }),
            status: "QUEUED",
          },
        })
    );

    const dispatchRes = await dispatchPrintJob(job.id, undefined, {
      rlsContext: { ...rlsCtx, outletId: printer.outletId },
    });

    return NextResponse.json({
      ok: dispatchRes.status === "PRINTED" || dispatchRes.status === "QUEUED",
      jobId: job.id,
      status: dispatchRes.status,
      requiresClientDispatch: dispatchRes.requiresClientDispatch,
      printerType: printer.type,
      paperWidth: width,
      escPosBase64: formatted.escPosBase64,
      textLines: formatted.textLines,
      error: dispatchRes.error,
      message:
        dispatchRes.status === "PRINTED"
          ? `Printed diagnostic slip to ${printer.name} (${width}).`
          : dispatchRes.status === "OFFLINE"
          ? `Printer ${printer.name} appears offline: ${dispatchRes.error}`
          : `Print job queued for ${printer.name} (${printer.type}). Confirming hardware dispatch…`,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
