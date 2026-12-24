import { NextRequest, NextResponse } from "next/server";
import { processDueBackgroundJobs } from "@/lib/background-jobs";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { processSubscriptionRenewalReminders, recordJobRun } from "@/lib/renewal-reminders";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Once a day: expiry, reminders, missed payments, deletion reviews, and message retries that are due. */
export async function GET(req: NextRequest) {
  if (!isAuthorizedCronRequest(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedAt = new Date();
  try {
    const r = await processSubscriptionRenewalReminders({ budgetMs: 240_000 });
    const summary = {
      restaurants: r.processedCount,
      remaining: r.remaining,
      reminders: r.remindersSent.length,
      statusChanges: r.statusUpdates.length,
      emailConfigured: r.emailConfigured,
      emailsSent: r.emailsSent,
      emailsFailed: r.emailsFailed,
      paymentsRecovered: r.paymentsRecovered,
      deletionReviewsOpened: r.deletionReviewsOpened,
      errors: r.errors.length,
    };
    const partial = r.errors.length > 0 || r.remaining > 0;
    await recordJobRun("subscription-lifecycle", startedAt, partial ? "PARTIAL" : "OK", summary, r.errors[0]?.error);

    const jobsStarted = new Date();
    await processDueBackgroundJobs().then(
      (jobs) => recordJobRun("message-retries", jobsStarted, "OK", jobs),
      (err) => recordJobRun("message-retries", jobsStarted, "FAILED", null, (err as Error).message)
    );
    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    console.error("[Subscription job] failed:", (err as Error).message);
    await recordJobRun("subscription-lifecycle", startedAt, "FAILED", null, (err as Error).message);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
