import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  requireStaffContext,
  requireOutletAccess,
  authErrorResponse,
} from "@/lib/server-auth";
import { dispatchPrintJob } from "@/lib/thermal-printer";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { jobId, orderId } = body;

    if (!jobId && !orderId) {
      return NextResponse.json({ error: "jobId or orderId required" }, { status: 400 });
    }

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

    const job = await withRlsTransaction(rlsCtx, (tx) =>
      jobId
        ? tx.printJob.findFirst({ where: { id: jobId, tenantId }, include: { printer: true } })
        : tx.printJob.findFirst({
            where: { orderId, tenantId, jobType: "BILL" },
            include: { printer: true },
            orderBy: { createdAt: "desc" },
          })
    );

    if (!job) return NextResponse.json({ error: "Print job not found" }, { status: 404 });
    await requireOutletAccess(membership, job.outletId);

    if (job.status === "PRINTED") {
      return NextResponse.json({ ok: true, jobId: job.id, status: "PRINTED", replayed: true });
    }

    const requeue = await withRlsTransaction(
      { ...rlsCtx, outletId: job.outletId },
      (tx) =>
        tx.printJob.updateMany({
          where: {
            id: job.id,
            tenantId,
            status: { notIn: ["PRINTED", "PRINT_REQUESTED", "PRINTING"] },
          },
          data: { status: "QUEUED", lastError: null, nextRetryAt: null },
        })
    );

    if (requeue.count === 0) {
      return NextResponse.json({
        ok: true,
        jobId: job.id,
        status: job.status,
        replayed: true,
      });
    }

    const dispatchRes = await dispatchPrintJob(job.id, undefined, {
      rlsContext: { ...rlsCtx, outletId: job.outletId },
    });
    const parsed = job.contentJson ? JSON.parse(job.contentJson) : {};

    return NextResponse.json({
      ok: true,
      jobId: job.id,
      status: dispatchRes.status,
      requiresClientDispatch: dispatchRes.requiresClientDispatch,
      printerType: job.printer?.type || null,
      escPosBase64: parsed.escPosBase64,
      textLines: parsed.textLines,
      error: dispatchRes.error,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

