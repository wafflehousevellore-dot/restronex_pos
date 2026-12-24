import { NextRequest, NextResponse } from "next/server";
import {
  requireStaffContext,
  getTenantOutletScope,
  requireOutletAccess,
  hasPermission,
  authErrorResponse,
} from "@/lib/server-auth";
import type { Prisma } from "@/generated/prisma/client";
import { applyTransactionRlsContext, withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";

function httpError(status: number, message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

export interface StaffShiftItem {
  id: string;
  tenantId: string;
  outletId: string;
  outletName?: string;
  membershipId: string;
  employeeName: string;
  employeeCode?: string;
  role: string;
  shiftName: "Morning" | "Evening" | "Night" | "Full Day" | "Custom";
  scheduledDate: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  actualStartTime?: string | null;
  actualEndTime?: string | null;
  breakMinutes?: number;
  status: "SCHEDULED" | "ACTIVE" | "COMPLETED" | "MISSED" | "CANCELLED";
  notes?: string;
  // Cashier Drawer attributes
  cashierShiftId?: string | null;
  openingPaise?: number;
  closingPaise?: number | null;
  cashSalesPaise?: number;
  cardSalesPaise?: number;
  upiSalesPaise?: number;
  expectedCashPaise?: number;
  cashDifferencePaise?: number;
  reconciliationNotes?: string;
  createdAt: string;
}

const SHIFTS_PROVIDER = "staff_shifts_roster";

/** What a register took since it was opened, counted the same way as the day-end report. */
async function getDrawerFigures(
  tx: Prisma.TransactionClient,
  drawer: { tenantId: string; outletId: string; openedAt: Date; openingPaise: number }
) {
  const rows = await tx.payment.groupBy({
    by: ["method"],
    where: {
      tenantId: drawer.tenantId,
      outletId: drawer.outletId,
      status: { in: ["COMPLETED", "PARTIALLY_REFUNDED"] },
      order: { status: { not: "CANCELLED" } },
      createdAt: { gte: drawer.openedAt },
    },
    _sum: { amountPaise: true, refundedPaise: true },
  });
  const net = (method: string) =>
    rows
      .filter((r) => r.method.toUpperCase() === method)
      .reduce((sum, r) => sum + Math.max(0, (r._sum.amountPaise || 0) - (r._sum.refundedPaise || 0)), 0);
  const cashSalesPaise = net("CASH");
  return {
    cashSalesPaise,
    cardSalesPaise: net("CARD"),
    upiSalesPaise: net("UPI"),
    expectedCashPaise: drawer.openingPaise + cashSalesPaise,
  };
}

/**
 * GET /api/staff/shifts?outletId=...&date=...
 * Retrieves scheduled shifts and active cashier shifts for the tenant.
 */
export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const outletId = req.nextUrl.searchParams.get("outletId");
    const dateParam = req.nextUrl.searchParams.get("date"); // YYYY-MM-DD or empty for all

    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "shifts.view",
    });
    const tenantId = membership.tenantId;
    const allowedOutlets = await getTenantOutletScope(membership, outletId);
    const allowedSet = new Set(allowedOutlets);

    const canCloseRegister = hasPermission(membership, "shifts.manage");

    const { shifts, cashierShifts } = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        tenantId,
        outletId: allowedOutlets.length === 1 ? allowedOutlets[0] : null,
        accessMode: "tenant_member",
      },
      async (tx) => {
        const cfg = await tx.integrationConfig.findUnique({
          where: { tenantId_provider: { tenantId, provider: SHIFTS_PROVIDER } },
        });
        const cs = await tx.cashierShift.findMany({
          where: {
            tenantId,
            outletId: { in: allowedOutlets },
          },
          include: {
            outlet: { select: { id: true, name: true } },
          },
          orderBy: { openedAt: "desc" },
          take: 50,
        });

        let roster: StaffShiftItem[] = [];
        if (cfg?.configJson) {
          try {
            roster = JSON.parse(cfg.configJson);
          } catch {
            roster = [];
          }
        }

        // Filter shifts by allowed outlet scope
        roster = roster.filter((s) => allowedSet.has(s.outletId));

        // Filter shifts by date if specified
        if (dateParam) {
          roster = roster.filter((s) => s.scheduledDate === dateParam);
        }

        // Live takings of open registers, only for people who may close one
        const openIds = roster.flatMap((s) => (s.status === "ACTIVE" && s.cashierShiftId ? [s.cashierShiftId] : []));
        if (canCloseRegister && openIds.length > 0) {
          const drawers = await tx.cashierShift.findMany({
            where: { id: { in: openIds }, tenantId, outletId: { in: allowedOutlets }, status: "OPEN" },
          });
          for (const drawer of drawers) {
            const shift = roster.find((s) => s.cashierShiftId === drawer.id);
            if (shift) Object.assign(shift, await getDrawerFigures(tx, drawer));
          }
        }

        return { shifts: roster, cashierShifts: cs };
      }
    );

    return NextResponse.json({
      ok: true,
      shifts,
      cashierShifts,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

/**
 * POST /api/staff/shifts
 * Schedule a new staff shift or open a cashier drawer register.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      outletId,
      membershipId,
      employeeName,
      employeeCode,
      role,
      shiftName = "Morning",
      scheduledDate,
      startTime = "09:00",
      endTime = "17:00",
      notes,
      isCashierShift = false,
      openingPaise = 0,
    } = body;

    if (!outletId || !membershipId || !scheduledDate) {
      return NextResponse.json({ error: "Outlet, staff member, and date are required" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      outletId: String(outletId),
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: String(outletId),
      accessMode: "tenant_member",
    };

    const newShift = await withRlsTransaction(rlsCtx, async (tx) => {
      const targetMember = await tx.membership.findFirst({
        where: { id: String(membershipId), tenantId, status: "ACTIVE" },
        select: { id: true },
      });
      if (!targetMember) {
        throw httpError(403, "Target staff membership not found in organization");
      }

      const outlet = await tx.outlet.findFirst({
        where: { id: String(outletId), tenantId, status: "ACTIVE" },
        select: { id: true, name: true },
      });
      if (!outlet) {
        throw httpError(403, "Target outlet is inactive or does not belong to organization");
      }

      let cashierShiftId: string | null = null;
      if (isCashierShift) {
        const cs = await tx.cashierShift.create({
          data: {
            tenantId,
            outletId: String(outletId),
            openedById: userId,
            openingPaise: Number(openingPaise) || 0,
            status: "OPEN",
            openedAt: new Date(),
          },
        });
        cashierShiftId = cs.id;
      }

      const shiftId = `shift_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const shiftRec: StaffShiftItem = {
        id: shiftId,
        tenantId,
        outletId: String(outletId),
        outletName: outlet.name,
        membershipId: String(membershipId),
        employeeName: employeeName || "Staff Member",
        employeeCode: employeeCode || undefined,
        role: role || "STAFF",
        shiftName,
        scheduledDate,
        startTime,
        endTime,
        status: isCashierShift ? "ACTIVE" : "SCHEDULED",
        actualStartTime: isCashierShift ? new Date().toISOString() : null,
        notes: notes || undefined,
        cashierShiftId,
        openingPaise: Number(openingPaise) || 0,
        createdAt: new Date().toISOString(),
      };

      // One JSON list holds every record, so two people saving at once must take turns
      await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(${`${SHIFTS_PROVIDER}:${tenantId}`}))`;
      const existingConfig = await tx.integrationConfig.findUnique({
        where: { tenantId_provider: { tenantId, provider: SHIFTS_PROVIDER } },
      });

      let roster: StaffShiftItem[] = [];
      if (existingConfig?.configJson) {
        try {
          roster = JSON.parse(existingConfig.configJson);
        } catch {
          roster = [];
        }
      }

      roster.unshift(shiftRec);
      if (roster.length > 500) roster = roster.slice(0, 500);

      await tx.integrationConfig.upsert({
        where: { tenantId_provider: { tenantId, provider: SHIFTS_PROVIDER } },
        create: {
          tenantId,
          provider: SHIFTS_PROVIDER,
          status: "ACTIVE",
          configJson: JSON.stringify(roster),
          lastSyncAt: new Date(),
        },
        update: {
          configJson: JSON.stringify(roster),
          lastSyncAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: isCashierShift ? "CASHIER_SHIFT_OPENED" : "STAFF_SHIFT_SCHEDULED",
          entity: "StaffShift",
          entityId: shiftId,
          metadataJson: JSON.stringify({
            outletId: String(outletId),
            employeeName,
            shiftName,
            scheduledDate,
            startTime,
            endTime,
            openingPaise,
          }),
        },
      });

      return shiftRec;
    });

    return NextResponse.json({ ok: true, shift: newShift });
  } catch (err) {
    return authErrorResponse(err);
  }
}

/**
 * PATCH /api/staff/shifts
 * Update shift status (Start, Break, End) or close cashier shift drawer with cash count.
 */
export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      shiftId,
      status,
      breakMinutes,
      closingPaise,
      reconciliationNotes,
      tenantId: requestedTenantId,
    } = body;

    if (!shiftId) {
      return NextResponse.json({ error: "shiftId is required" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId || undefined,
      permission: "shifts.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const targetShift = await withRlsTransaction(rlsCtx, async (tx) => {
      // One JSON list holds every record, so two people saving at once must take turns
      await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(${`${SHIFTS_PROVIDER}:${tenantId}`}))`;
      const existingConfig = await tx.integrationConfig.findUnique({
        where: { tenantId_provider: { tenantId, provider: SHIFTS_PROVIDER } },
      });

      let roster: StaffShiftItem[] = [];
      if (existingConfig?.configJson) {
        try {
          roster = JSON.parse(existingConfig.configJson);
        } catch {
          roster = [];
        }
      }

      const shiftIndex = roster.findIndex((s) => s.id === shiftId);
      if (shiftIndex === -1) {
        throw httpError(404, "Shift record not found");
      }

      const shift = roster[shiftIndex];
      await requireOutletAccess(membership, shift.outletId, tx);
      await applyTransactionRlsContext(tx, { ...rlsCtx, outletId: shift.outletId });

      if (status) {
        shift.status = status;
        if (status === "ACTIVE" && !shift.actualStartTime) {
          shift.actualStartTime = new Date().toISOString();
        }
        if (status === "COMPLETED" && !shift.actualEndTime) {
          shift.actualEndTime = new Date().toISOString();
        }
      }

      if (breakMinutes !== undefined) {
        shift.breakMinutes = (shift.breakMinutes || 0) + Number(breakMinutes);
      }

      if (closingPaise !== undefined) {
        const countedPaise = closingPaise === null ? NaN : Math.round(Number(closingPaise));
        if (!Number.isFinite(countedPaise) || countedPaise < 0) {
          throw httpError(400, "Enter the cash counted in the register");
        }
        const drawer = shift.cashierShiftId
          ? await tx.cashierShift.findFirst({
              where: { id: shift.cashierShiftId, tenantId, outletId: shift.outletId },
            })
          : null;
        if (!drawer) {
          throw httpError(400, "This shift has no cash register to close");
        }
        if (drawer.status !== "OPEN") {
          throw httpError(409, "This cash register is already closed");
        }

        // Totals always come from recorded payments, never from the browser
        const figures = await getDrawerFigures(tx, drawer);
        Object.assign(shift, figures);
        shift.closingPaise = countedPaise;
        shift.cashDifferencePaise = countedPaise - figures.expectedCashPaise;
        shift.reconciliationNotes = reconciliationNotes || undefined;
        shift.status = "COMPLETED";
        shift.actualEndTime = new Date().toISOString();

        await tx.cashierShift.updateMany({
          where: { id: drawer.id, tenantId, outletId: shift.outletId },
          data: {
            closingPaise: countedPaise,
            status: "CLOSED",
            closedAt: new Date(),
          },
        });
      }

      roster[shiftIndex] = shift;

      await tx.integrationConfig.update({
        where: { tenantId_provider: { tenantId, provider: SHIFTS_PROVIDER } },
        data: {
          configJson: JSON.stringify(roster),
          lastSyncAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: closingPaise !== undefined ? "CASHIER_SHIFT_CLOSED" : `STAFF_SHIFT_${status || "UPDATED"}`,
          entity: "StaffShift",
          entityId: shiftId,
          metadataJson: JSON.stringify({
            status: shift.status,
            ...(closingPaise !== undefined
              ? {
                  closingPaise: shift.closingPaise,
                  cashSalesPaise: shift.cashSalesPaise,
                  cardSalesPaise: shift.cardSalesPaise,
                  upiSalesPaise: shift.upiSalesPaise,
                  expectedCashPaise: shift.expectedCashPaise,
                  cashDifferencePaise: shift.cashDifferencePaise,
                }
              : {}),
            employeeName: shift.employeeName,
          }),
        },
      });

      return shift;
    });

    return NextResponse.json({ ok: true, shift: targetShift });
  } catch (err) {
    return authErrorResponse(err);
  }
}
