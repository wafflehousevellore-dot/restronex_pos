import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  requireStaffContext,
  assertOutletOwnedByTenant,
  requireOutletAccess,
  authErrorResponse,
} from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export interface ScheduledReportItem {
  id: string;
  reportType: "DAILY_SALES" | "WEEKLY_BUSINESS" | "MONTHLY_FINANCIAL" | "LOW_STOCK" | "DAY_END";
  title: string;
  frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  deliveryTime: string; // e.g. "23:30"
  recipientEmail: string;
  outletScope: string; // "ALL" or outletId
  channel: "EMAIL" | "IN_APP";
  enabled: boolean;
  lastRunAt?: string | null;
  createdAt: string;
}

const DEFAULT_SCHEDULES: ScheduledReportItem[] = [
  {
    id: "sched-daily-sales",
    reportType: "DAILY_SALES",
    title: "Daily Sales & Revenue Z-Report",
    frequency: "DAILY",
    deliveryTime: "23:30",
    recipientEmail: "owner@restaurant.com",
    outletScope: "ALL",
    channel: "IN_APP",
    enabled: true,
    lastRunAt: new Date(Date.now() - 86400000).toISOString(),
    createdAt: new Date().toISOString(),
  },
  {
    id: "sched-low-stock",
    reportType: "LOW_STOCK",
    title: "Morning Low Stock & Spoilage Alert",
    frequency: "DAILY",
    deliveryTime: "08:00",
    recipientEmail: "kitchen@restaurant.com",
    outletScope: "ALL",
    channel: "IN_APP",
    enabled: true,
    lastRunAt: new Date(Date.now() - 86400000).toISOString(),
    createdAt: new Date().toISOString(),
  },
  {
    id: "sched-weekly-financial",
    reportType: "WEEKLY_BUSINESS",
    title: "Weekly Financial Summary & COGS Margins",
    frequency: "WEEKLY",
    deliveryTime: "09:00",
    recipientEmail: "accountant@restaurant.com",
    outletScope: "ALL",
    channel: "IN_APP",
    enabled: true,
    lastRunAt: new Date(Date.now() - 7 * 86400000).toISOString(),
    createdAt: new Date().toISOString(),
  },
];

async function getSchedules(tx: Prisma.TransactionClient, tenantId: string): Promise<ScheduledReportItem[]> {
  try {
    const config = await tx.integrationConfig.findUnique({
      where: { tenantId_provider: { tenantId, provider: "reports_scheduler" } },
    });
    if (!config?.configJson) return DEFAULT_SCHEDULES;
    const parsed = JSON.parse(config.configJson);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_SCHEDULES;
  } catch {
    return DEFAULT_SCHEDULES;
  }
}

async function saveSchedules(
  tx: Prisma.TransactionClient,
  tenantId: string,
  items: ScheduledReportItem[]
): Promise<void> {
  await tx.integrationConfig.upsert({
    where: { tenantId_provider: { tenantId, provider: "reports_scheduler" } },
    create: {
      tenantId,
      provider: "reports_scheduler",
      status: "CONNECTED",
      configJson: JSON.stringify(items),
      lastSyncAt: new Date(),
    },
    update: {
      status: "CONNECTED",
      configJson: JSON.stringify(items),
      lastSyncAt: new Date(),
    },
  });
}

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "reports.schedule",
    });
    const tenantId = membership.tenantId;

    const schedules = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      (tx) => getSchedules(tx, tenantId)
    );
    return NextResponse.json(schedules);
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      permission: "reports.schedule",
    });
    const tenantId = membership.tenantId;

    const { action, schedule, scheduleId } = body;

    const rlsCtx = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    if (action === "TOGGLE") {
      const updated = await withRlsTransaction(rlsCtx, async (tx) => {
        const current = await getSchedules(tx, tenantId);
        const next = current.map((s) => (s.id === scheduleId ? { ...s, enabled: !s.enabled } : s));
        await saveSchedules(tx, tenantId, next);
        return next;
      });
      return NextResponse.json({ success: true, schedules: updated });
    }

    if (action === "SAVE") {
      const outletScope = schedule?.outletScope || "ALL";
      if (outletScope !== "ALL") {
        await assertOutletOwnedByTenant(String(outletScope), tenantId, {
          userId: user.id,
          clerkUserId: user.clerkUserId ?? null,
        });
        await requireOutletAccess(membership, String(outletScope));
      }

      const recipientEmail = String(schedule?.recipientEmail || user.email).trim().toLowerCase();
      if (!recipientEmail || !recipientEmail.includes("@")) {
        return NextResponse.json({ error: "Valid recipient email is required" }, { status: 400 });
      }

      const outcome = await withRlsTransaction(rlsCtx, async (tx) => {
        const authorizedRecipient = await tx.membership.findFirst({
          where: {
            tenantId,
            status: "ACTIVE",
            user: { email: { equals: recipientEmail, mode: "insensitive" } },
          },
          select: { id: true },
        });
        if (!authorizedRecipient) {
          return {
            error: "Scheduled reports can only be delivered to active organization members.",
            status: 403 as const,
          };
        }

        const current = await getSchedules(tx, tenantId);
        const newRecord: ScheduledReportItem = {
          id: schedule?.id || `sched-${Date.now()}`,
          reportType: schedule?.reportType || "DAILY_SALES",
          title: schedule?.title || "Automated Report",
          frequency: schedule?.frequency || "DAILY",
          deliveryTime: schedule?.deliveryTime || "23:00",
          recipientEmail,
          outletScope,
          channel: "IN_APP",
          enabled: schedule?.enabled ?? true,
          createdAt: new Date().toISOString(),
        };

        const existingIndex = current.findIndex((s) => s.id === newRecord.id);
        const updated = [...current];
        if (existingIndex >= 0) {
          updated[existingIndex] = newRecord;
        } else {
          updated.unshift(newRecord);
        }

        await saveSchedules(tx, tenantId, updated);
        return { success: true as const, schedule: newRecord, schedules: updated };
      });

      if ("error" in outcome) {
        return NextResponse.json({ error: outcome.error }, { status: outcome.status });
      }
      return NextResponse.json(outcome);
    }

    if (action === "DELETE") {
      const updated = await withRlsTransaction(rlsCtx, async (tx) => {
        const current = await getSchedules(tx, tenantId);
        const next = current.filter((s) => s.id !== scheduleId);
        await saveSchedules(tx, tenantId, next);
        return next;
      });
      return NextResponse.json({ success: true, schedules: updated });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    return authErrorResponse(err);
  }
}
