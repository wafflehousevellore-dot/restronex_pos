import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { requireStaffContext, requireOutletAccess, authErrorResponse } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

const ALLOWED_ACK_STATUSES = new Set([
  "PRINTING",
  "PRINT_REQUESTED",
  "PRINTED",
  "OFFLINE",
  "FAILED",
]);

/**
 * Receives genuine hardware / browser print execution feedback for a specific PrintJob.
 * Guarantees PRINTED is recorded only when hardware or local bridge explicitly confirms.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await req.json();
    const status = String(body?.status || "").toUpperCase();
    const lastError = body?.lastError ? String(body.lastError) : null;

    if (!ALLOWED_ACK_STATUSES.has(status)) {
      return NextResponse.json({ error: "Invalid print ack status" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      tenantId: body?.tenantId || undefined,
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

    const job = await withRlsTransaction(rlsCtx, (tx) =>
      tx.printJob.findFirst({ where: { id, tenantId } })
    );
    if (!job) return NextResponse.json({ error: "Print job not found" }, { status: 404 });

    await requireOutletAccess(membership, job.outletId);

    const now = new Date();
    const updated = await withRlsTransaction(
      { ...rlsCtx, outletId: job.outletId },
      async (tx) => {
        const updatedJob = await tx.printJob.update({
          where: { id: job.id },
          data: {
            status,
            lastError,
            printedAt: status === "PRINTED" ? now : undefined,
            nextRetryAt:
              (status === "OFFLINE" || status === "FAILED") && job.attempts < job.maxRetries
                ? new Date(Date.now() + 60_000 * Math.pow(2, Math.max(0, job.attempts - 1)))
                : null,
          },
        });

        if (job.printerId && (status === "PRINTED" || status === "OFFLINE" || status === "FAILED")) {
          await tx.printerDevice
            .updateMany({
              where: { id: job.printerId, tenantId: job.tenantId },
              data: {
                status: status === "PRINTED" ? "CONNECTED" : status === "OFFLINE" ? "OFFLINE" : "ERROR",
                lastActiveAt: status === "PRINTED" ? now : undefined,
              },
            })
            .catch(() => {});
        }

        if (job.orderId) {
          await tx.order
            .updateMany({
              where: { id: job.orderId, tenantId: job.tenantId },
              data: { printStatus: status },
            })
            .catch(() => {});
        }

        return updatedJob;
      }
    );

    return NextResponse.json({ ok: true, jobId: updated.id, status: updated.status });
  } catch (err) {
    return authErrorResponse(err);
  }
}

