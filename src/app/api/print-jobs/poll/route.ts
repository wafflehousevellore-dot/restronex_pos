import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  requireStaffContext,
  getTenantOutletScope,
  authErrorResponse,
} from "@/lib/server-auth";

export const dynamic = "force-dynamic";

/** A slip nobody printed for this long is out of date: a bridge that connects later must not print it. */
const MAX_WAIT_MS = 2 * 60 * 60 * 1000;

/**
 * Allows a counter POS terminal or Local Print Bridge agent belonging to the active tenant
 * to atomically claim pending QUEUED print jobs strictly scoped to tenant & outlet.
 */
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
      async (tx) => {
        const staleCutoff = new Date(Date.now() - 5 * 60 * 1000);
        const oldestAllowed = new Date(Date.now() - MAX_WAIT_MS);
        await tx.printJob.updateMany({
          where: {
            tenantId,
            outletId: { in: allowedOutlets },
            status: "PRINT_REQUESTED",
            attempts: { lt: 3 },
            // Set when a browser or Bluetooth printer got the slip; a bridge claim clears it.
            // Only a bridge's own unfinished slips go back in the queue, or bills print twice.
            dispatchedAt: null,
            updatedAt: { gte: oldestAllowed, lt: staleCutoff },
          },
          data: {
            status: "QUEUED",
            lastError: "Requeued after stale PRINT_REQUESTED claim (>5m)",
          },
        });

        const candidates = await tx.printJob.findMany({
          where: {
            tenantId,
            outletId: { in: allowedOutlets },
            status: "QUEUED",
            attempts: { lt: 3 },
            // A retry touches the slip, so staff can still print an old one on purpose
            updatedAt: { gte: oldestAllowed },
            OR: [
              { orderId: null },
              { order: { status: { notIn: ["CANCELLED", "REJECTED"] } } },
              // Staff asked for a copy of a cancelled bill
              { jobType: "BILL", idempotencyKey: { contains: "reprint" } },
            ],
          },
          include: {
            printer: {
              select: { id: true, name: true, type: true, paperWidth: true, connectionString: true, bridgeUrl: true },
            },
          },
          orderBy: { createdAt: "asc" },
          take: 10,
        });

        if (candidates.length === 0) return [];

        const candidateIds = candidates.map((j) => j.id);
        const claimedRows = await tx.$queryRaw<Array<{ id: string }>>`
          UPDATE "PrintJob"
          SET "status" = 'PRINT_REQUESTED',
              "attempts" = "attempts" + 1,
              "dispatchedAt" = NULL,
              "updatedAt" = NOW()
          WHERE "id" = ANY(${candidateIds}::text[])
            AND "tenantId" = ${tenantId}
            AND "status" = 'QUEUED'
          RETURNING "id"
        `;
        const claimedSet = new Set(claimedRows.map((r) => r.id));
        return candidates.filter((j) => claimedSet.has(j.id));
      }
    );

    return NextResponse.json({
      ok: true,
      jobs: jobs.map((j) => ({
        id: j.id,
        orderId: j.orderId,
        outletId: j.outletId,
        jobType: j.jobType,
        paperWidth: j.paperWidth,
        printer: j.printer,
        payload: j.contentJson ? JSON.parse(j.contentJson) : {},
        createdAt: j.createdAt,
      })),
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

