import { toCsv } from "@/lib/csv";
import { NextRequest, NextResponse } from "next/server";
import {
  requireStaffContext,
  getTenantOutletScope,
  requireOutletAccess,
  authErrorResponse,
} from "@/lib/server-auth";
import { getTimeZoneDayBoundsUtc, normalizeTimeZone } from "@/lib/timezone";
import { applyTransactionRlsContext, withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";

function httpError(status: number, message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

export interface AttendanceItem {
  id: string;
  tenantId: string;
  outletId: string;
  outletName?: string;
  membershipId: string;
  employeeName: string;
  employeeCode?: string;
  role: string;
  date: string; // YYYY-MM-DD
  checkInTime: string; // ISO
  checkOutTime?: string | null; // ISO
  status: "PRESENT" | "LATE" | "HALF_DAY" | "ABSENT";
  checkInMethod: "SELF_POS" | "PIN" | "MANAGER_LOG" | "QR_CODE";
  shiftName?: string;
  hoursWorked?: number;
  notes?: string;
  verifiedBy?: string;
  createdAt: string;
}

const ATTENDANCE_PROVIDER = "staff_attendance_ledger";

/**
 * GET /api/staff/attendance?outletId=...&date=...&export=true
 * Retrieves attendance punch records or generates CSV export.
 */
export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const outletId = req.nextUrl.searchParams.get("outletId");
    const dateParam = req.nextUrl.searchParams.get("date");
    const isExport = req.nextUrl.searchParams.get("export") === "true";

    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "attendance.view",
    });
    const tenantId = membership.tenantId;
    const allowedList = await getTenantOutletScope(membership, outletId);
    const allowedOutlets = new Set(allowedList);

    const config = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        tenantId,
        outletId: allowedList.length === 1 ? allowedList[0] : null,
        accessMode: "tenant_member",
      },
      (tx) =>
        tx.integrationConfig.findUnique({
          where: { tenantId_provider: { tenantId, provider: ATTENDANCE_PROVIDER } },
        })
    );

    let records: AttendanceItem[] = [];
    if (config?.configJson) {
      try {
        records = JSON.parse(config.configJson);
      } catch {
        records = [];
      }
    }

    records = records.filter((r) => allowedOutlets.has(r.outletId));

    if (dateParam) {
      records = records.filter((r) => r.date === dateParam);
    }

    if (isExport) {
      // Generate CSV
      const timeZone = normalizeTimeZone(membership.tenant.timeZone);
      const headers = ["ID", "Date", "Employee Name", "Employee Code", "Role", "Outlet", "Check In", "Check Out", "Status", "Method", "Hours Worked"];
      const rows = records.map((r) => {
        const checkIn = r.checkInTime ? new Date(r.checkInTime).toLocaleTimeString("en-US", { timeZone }) : "";
        const checkOut = r.checkOutTime ? new Date(r.checkOutTime).toLocaleTimeString("en-US", { timeZone }) : "";
        return [r.id, r.date, r.employeeName, r.employeeCode || "", r.role, r.outletName || "", checkIn, checkOut, r.status, r.checkInMethod, r.hoursWorked || 0];
      });

      return new Response(toCsv(headers, rows), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="attendance-${dateParam || "all"}.csv"`,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      records,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

/**
 * POST /api/staff/attendance
 * Check-in punch (self or manager logged).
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
      checkInMethod = "SELF_POS",
      shiftName = "Morning",
      scheduledStartTime = "09:00",
      notes,
    } = body;

    if (!outletId || !membershipId) {
      return NextResponse.json({ error: "outletId and membershipId are required" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      outletId: String(outletId),
      permission: "attendance.manage",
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

    const now = new Date();

    const newRecord = await withRlsTransaction(rlsCtx, async (tx) => {
      const targetMember = await tx.membership.findFirst({
        where: { id: String(membershipId), tenantId, status: "ACTIVE" },
        select: { id: true },
      });
      if (!targetMember) {
        throw httpError(403, "Target staff membership not found in organization");
      }

      const outlet = await tx.outlet.findFirst({
        where: { id: String(outletId), tenantId, status: "ACTIVE" },
        select: { id: true, name: true, tenant: { select: { timeZone: true } } },
      });
      if (!outlet) {
        throw httpError(403, "Target outlet is inactive or does not belong to organization");
      }

      // The day and "late" go by the restaurant's clock; the server's clock is UTC
      const today = getTimeZoneDayBoundsUtc(null, outlet.tenant?.timeZone, now);
      const todayStr = today.date;
      const [schedH, schedM] = String(scheduledStartTime || "").split(":").map(Number);
      const minutesIntoDay = (now.getTime() - today.startOfDay.getTime()) / 60_000;
      const status: AttendanceItem["status"] =
        Number.isFinite(schedH) && minutesIntoDay > schedH * 60 + (schedM || 0) + 15 ? "LATE" : "PRESENT";

      const recordId = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const rec: AttendanceItem = {
        id: recordId,
        tenantId,
        outletId: String(outletId),
        outletName: outlet.name,
        membershipId: String(membershipId),
        employeeName: employeeName || "Staff Member",
        employeeCode: employeeCode || undefined,
        role: role || "STAFF",
        date: todayStr,
        checkInTime: now.toISOString(),
        checkOutTime: null,
        status,
        checkInMethod,
        shiftName,
        notes: notes || undefined,
        verifiedBy: userId,
        createdAt: now.toISOString(),
      };

      // One JSON list holds every record, so two people saving at once must take turns
      await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(${`${ATTENDANCE_PROVIDER}:${tenantId}`}))`;
      const existingConfig = await tx.integrationConfig.findUnique({
        where: { tenantId_provider: { tenantId, provider: ATTENDANCE_PROVIDER } },
      });

      let records: AttendanceItem[] = [];
      if (existingConfig?.configJson) {
        try {
          records = JSON.parse(existingConfig.configJson);
        } catch {
          records = [];
        }
      }

      const existingActive = records.find(
        (r) => r.membershipId === membershipId && r.date === todayStr && !r.checkOutTime
      );
      if (existingActive) {
        throw httpError(400, "Employee is already clocked in today. Please punch check-out first.");
      }

      records.unshift(rec);
      if (records.length > 1000) records = records.slice(0, 1000);

      await tx.integrationConfig.upsert({
        where: { tenantId_provider: { tenantId, provider: ATTENDANCE_PROVIDER } },
        create: {
          tenantId,
          provider: ATTENDANCE_PROVIDER,
          status: "ACTIVE",
          configJson: JSON.stringify(records),
          lastSyncAt: new Date(),
        },
        update: {
          configJson: JSON.stringify(records),
          lastSyncAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "STAFF_ATTENDANCE_CHECKIN",
          entity: "StaffAttendance",
          entityId: recordId,
          metadataJson: JSON.stringify({
            employeeName,
            status,
            checkInMethod,
            outletId: String(outletId),
          }),
        },
      });

      return rec;
    });

    return NextResponse.json({ ok: true, record: newRecord });
  } catch (err) {
    return authErrorResponse(err);
  }
}

/**
 * PATCH /api/staff/attendance
 * Check-out punch: calculates total hours worked and sets HALF_DAY status if < 4 hours.
 */
export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { recordId, notes, tenantId: requestedTenantId } = body;

    if (!recordId) {
      return NextResponse.json({ error: "recordId is required" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId || undefined,
      permission: "attendance.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const target = await withRlsTransaction(rlsCtx, async (tx) => {
      // One JSON list holds every record, so two people saving at once must take turns
      await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(${`${ATTENDANCE_PROVIDER}:${tenantId}`}))`;
      const existingConfig = await tx.integrationConfig.findUnique({
        where: { tenantId_provider: { tenantId, provider: ATTENDANCE_PROVIDER } },
      });

      let records: AttendanceItem[] = [];
      if (existingConfig?.configJson) {
        try {
          records = JSON.parse(existingConfig.configJson);
        } catch {
          records = [];
        }
      }

      const idx = records.findIndex((r) => r.id === recordId);
      if (idx === -1) {
        throw httpError(404, "Attendance record not found");
      }

      const rec = records[idx];
      await requireOutletAccess(membership, rec.outletId, tx);
      await applyTransactionRlsContext(tx, { ...rlsCtx, outletId: rec.outletId });

      const now = new Date();
      rec.checkOutTime = now.toISOString();

      const checkInDate = new Date(rec.checkInTime);
      const diffHours = Math.max(0, (now.getTime() - checkInDate.getTime()) / (1000 * 60 * 60));
      rec.hoursWorked = Number(diffHours.toFixed(1));

      if (rec.hoursWorked < 4 && rec.status !== "LATE") {
        rec.status = "HALF_DAY";
      }

      if (notes) {
        rec.notes = notes;
      }

      records[idx] = rec;

      await tx.integrationConfig.update({
        where: { tenantId_provider: { tenantId, provider: ATTENDANCE_PROVIDER } },
        data: {
          configJson: JSON.stringify(records),
          lastSyncAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "STAFF_ATTENDANCE_CHECKOUT",
          entity: "StaffAttendance",
          entityId: recordId,
          metadataJson: JSON.stringify({
            employeeName: rec.employeeName,
            hoursWorked: rec.hoursWorked,
            status: rec.status,
          }),
        },
      });

      return rec;
    });

    return NextResponse.json({ ok: true, record: target });
  } catch (err) {
    return authErrorResponse(err);
  }
}
