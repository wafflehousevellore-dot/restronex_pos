import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  requireStaffContext,
  getTenantOutletScope,
  assertOutletOwnedByTenant,
  requireOutletAccess,
  authErrorResponse,
} from "@/lib/server-auth";
import { getPrinterCompatibility } from "@/lib/thermal-printer";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const requestedOutletId = req.nextUrl.searchParams.get("outletId");
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "settings.view",
    });
    const tenantId = membership.tenantId;
    const allowedOutlets = await getTenantOutletScope(membership, requestedOutletId);

    const printers = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      (tx) =>
        tx.printerDevice.findMany({
          where: { tenantId, outletId: { in: allowedOutlets } },
          include: {
            routingRules: true,
            outlet: { select: { id: true, name: true } },
          },
          orderBy: [{ isDefaultBilling: "desc" }, { createdAt: "desc" }],
        })
    );

    return NextResponse.json(
      printers.map((p) => ({
        ...p,
        compatibility: getPrinterCompatibility(p.type),
      })),
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;

    let outletId = body.outletId;
    if (!outletId) {
      const allowedOutlets = await getTenantOutletScope(membership);
      if (allowedOutlets.length === 0) return NextResponse.json({ error: "Create an outlet first" }, { status: 400 });
      outletId = allowedOutlets[0];
    } else {
      await assertOutletOwnedByTenant(String(outletId), tenantId, {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
      });
      await requireOutletAccess(membership, String(outletId));
    }

    const {
      name,
      type,
      paperWidth = "80mm",
      connectionString,
      bridgeUrl,
      station = "BILLING",
      isDefaultBilling = true,
      isDefaultKOT = false,
      autoPrintEnabled = true,
      qrEnabled = true,
    } = body;

    if (!name || !type) {
      return NextResponse.json({ error: "Printer name and connection type are required" }, { status: 400 });
    }

    const compat = getPrinterCompatibility(type);

    const printer = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId,
        outletId: membership.outletId ?? String(outletId),
        accessMode: "tenant_member",
      },
      async (tx) => {
        if (isDefaultBilling) {
          await tx.printerDevice.updateMany({
            where: { tenantId, outletId, isDefaultBilling: true },
            data: { isDefaultBilling: false },
          });
        }

        const created = await tx.printerDevice.create({
          data: {
            tenantId,
            outletId,
            name: String(name).trim(),
            type,
            paperWidth: paperWidth === "58mm" ? "58mm" : "80mm",
            connectionString: connectionString?.trim() || null,
            bridgeUrl: bridgeUrl?.trim() || null,
            station,
            isDefaultBilling: Boolean(isDefaultBilling),
            isDefaultKOT: Boolean(isDefaultKOT),
            autoPrintEnabled: Boolean(autoPrintEnabled),
            qrEnabled: Boolean(qrEnabled),
            compatibilityNote: compat.limitationNote,
            status: "CONNECTED",
            lastActiveAt: new Date(),
          },
        });

        await tx.printerRoutingRule.create({
          data: {
            tenantId,
            outletId,
            printerId: created.id,
            station,
            printKOT: Boolean(isDefaultKOT) || station !== "BILLING",
            printBill: Boolean(isDefaultBilling) || station === "BILLING",
          },
        });

        await tx.restaurantSetting.upsert({
          where: { tenantId },
          create: { tenantId, autoPrintBill: true, printerOnboardingSkipped: false },
          update: { printerOnboardingSkipped: false },
        });

        return created;
      }
    );

    return NextResponse.json({ ok: true, printer: { ...printer, compatibility: compat } });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      printerId,
      isDefaultBilling,
      autoPrintEnabled,
      paperWidth,
      qrEnabled,
      status,
      name,
      connectionString,
      bridgeUrl,
    } = body;

    if (!printerId) return NextResponse.json({ error: "printerId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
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

    const printer = await withRlsTransaction(rlsCtx, (tx) =>
      tx.printerDevice.findFirst({ where: { id: String(printerId), tenantId } })
    );
    if (!printer) return NextResponse.json({ error: "Printer not found" }, { status: 404 });

    await requireOutletAccess(membership, printer.outletId);

    const updated = await withRlsTransaction(
      { ...rlsCtx, outletId: printer.outletId },
      async (tx) => {
        if (isDefaultBilling === true) {
          await tx.printerDevice.updateMany({
            where: { tenantId: printer.tenantId, outletId: printer.outletId, isDefaultBilling: true },
            data: { isDefaultBilling: false },
          });
        }

        return tx.printerDevice.update({
          where: { id: printer.id },
          data: {
            ...(name !== undefined ? { name: String(name).trim() } : {}),
            ...(connectionString !== undefined ? { connectionString: connectionString?.trim() || null } : {}),
            ...(bridgeUrl !== undefined ? { bridgeUrl: bridgeUrl?.trim() || null } : {}),
            ...(paperWidth !== undefined ? { paperWidth: paperWidth === "58mm" ? "58mm" : "80mm" } : {}),
            ...(isDefaultBilling !== undefined ? { isDefaultBilling: Boolean(isDefaultBilling) } : {}),
            ...(autoPrintEnabled !== undefined ? { autoPrintEnabled: Boolean(autoPrintEnabled) } : {}),
            ...(qrEnabled !== undefined ? { qrEnabled: Boolean(qrEnabled) } : {}),
            ...(status !== undefined ? { status: String(status) } : {}),
          },
        });
      }
    );

    return NextResponse.json({ ok: true, printer: updated });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const printerId = req.nextUrl.searchParams.get("printerId");
    if (!printerId) return NextResponse.json({ error: "printerId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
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

    const printer = await withRlsTransaction(rlsCtx, (tx) =>
      tx.printerDevice.findFirst({ where: { id: printerId, tenantId } })
    );
    if (!printer) return NextResponse.json({ error: "Printer not found" }, { status: 404 });

    await requireOutletAccess(membership, printer.outletId);

    await withRlsTransaction({ ...rlsCtx, outletId: printer.outletId }, (tx) =>
      tx.printerDevice.deleteMany({ where: { id: printerId, tenantId: printer.tenantId } })
    );
    return NextResponse.json({ ok: true, deleted: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
