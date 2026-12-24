import { NextRequest, NextResponse } from "next/server";
import { COOLING_OFF_DAYS, deletionBlockers, OPEN_REVIEW } from "@/lib/deletion-review";
import { getPlatformAdminRlsContext, logPlatformAdminAction, requirePlatformOwnerApi } from "@/lib/platform-auth";
import { withRlsTransaction } from "@/lib/rls-context";

/**
 * The platform owner's decision on a restaurant whose data has been kept for the full period.
 * Approving removes nothing: it starts the cooling-off time, after which an operator may run
 * scripts/ops/purge-tenant.ts.
 */
export async function POST(req: NextRequest) {
  const guard = await requirePlatformOwnerApi();
  if (!guard.ok) return guard.response;
  const { user } = guard.auth;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const text = (key: string) => (typeof body?.[key] === "string" ? (body[key] as string).trim().slice(0, 500) : "");
  const id = text("id");
  const action = text("action");
  if (!id || !["HOLD", "RELEASE", "APPROVE"].includes(action)) {
    return NextResponse.json({ error: "Choose a review and what to do with it" }, { status: 400 });
  }

  const ctx = getPlatformAdminRlsContext(user);
  const now = new Date();
  const result = await withRlsTransaction(ctx, async (tx) => {
    const review = await tx.tenantDeletionReview.findUnique({ where: { id } });
    if (!review || !OPEN_REVIEW.includes(review.status)) return { status: 404, error: "This review is no longer open" };

    const data: Record<string, unknown> = { reviewedBy: user.email, reviewedAt: now, note: text("note") || review.note };
    if (action === "HOLD") Object.assign(data, { status: "ON_HOLD", purgeAfter: null });
    if (action === "RELEASE") Object.assign(data, { status: "ELIGIBLE", purgeAfter: null });
    if (action === "APPROVE") {
      if (review.status !== "ELIGIBLE") return { status: 409, error: "Release the hold first" };
      if (text("confirmName") !== review.tenantName) return { status: 400, error: "Type the restaurant's name exactly as shown" };
      if (!text("backupReference")) return { status: 400, error: "Say which backup holds this restaurant's data" };
      if (body?.legalRetentionChecked !== true) return { status: 400, error: "Confirm that tax and accounting records may be removed" };
      const blockers = await deletionBlockers(tx, review.tenantId, now);
      if (blockers.length) return { status: 409, error: blockers.join(". ") };
      Object.assign(data, {
        status: "APPROVED",
        backupReference: text("backupReference"),
        purgeAfter: new Date(now.getTime() + COOLING_OFF_DAYS * 86_400_000),
      });
    }
    // The status is part of the condition: a renewal at this moment has already closed the review
    const { count } = await tx.tenantDeletionReview.updateMany({ where: { id, status: review.status }, data });
    if (!count) return { status: 409, error: "The review changed meanwhile. Reload the page." };
    await logPlatformAdminAction({
      userId: user.id,
      tenantId: review.tenantId,
      action: `TENANT_DELETION_${action}`,
      entity: "TenantDeletionReview",
      entityId: id,
      metadata: { note: data.note, backupReference: data.backupReference },
      tx,
    });
    return { status: 200, error: null };
  });
  if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
