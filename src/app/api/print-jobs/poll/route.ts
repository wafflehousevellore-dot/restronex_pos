import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  requireStaffContext,
  getTenantOutletScope,
  authErrorResponse,
} from "@/lib/server-auth";

export const dynamic = "force-dynamic";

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
        const candidates = await tx.printJob.findMany({
          where: {
            tenantId,
            outletId: { in: allowedOutlets },
            status: "QUEUED",
          },
          include: {
            printer: {
              select: { id: true, name: true, type: true, paperWidth: true, connectionString: true, bridgeUrl: true },
            },
          },
          orderBy: { createdAt: "asc" },
          take: 10,
        });

        const claimed: typeof candidates = [];
        for (const job of candidates) {
          const claim = await tx.printJob.updateMany({
            where: {
              id: job.id,
              tenantId,
              outletId: job.outletId,
              status: "QUEUED",
            },
            data: {
              status: "PRINT_REQUESTED",
              attempts: { increment: 1 },
            },
          });
          if (claim.count === 1) {
            claimed.push(job);
          }
        }
        return claimed;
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

