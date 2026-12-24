export const dynamic = "force-dynamic";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { sortSubscriptionsByRelevance } from "@/lib/current-subscription";
import { OPEN_REVIEW } from "@/lib/deletion-review";
import { isEmailConfigured } from "@/lib/email";
import { platformQuery } from "@/lib/platform-query";
import { isRazorpayConfigured, isWebhookConfigured } from "@/lib/razorpay";
import { daysUntilEnd, lifecycleState, retentionEndsAt } from "@/lib/subscription-rules";
import { normalizeTimeZone } from "@/lib/timezone";
import DeletionReviews from "./DeletionReviews";

const day = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: normalizeTimeZone(), day: "numeric", month: "short", year: "numeric" });
const moment = (d: Date) => d.toLocaleString("en-IN", { timeZone: normalizeTimeZone(), dateStyle: "medium", timeStyle: "short" });

const TONE: Record<string, string> = {
  ACTIVE: "bg-success/12 text-success",
  EXPIRING_SOON: "bg-warning/12 text-warning",
  PAST_DUE: "bg-warning/12 text-warning",
  PENDING_PAYMENT: "bg-surface-secondary text-muted-foreground",
};
const label = (state: string) => state.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export default async function PlatformLifecyclePage() {
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const data = await platformQuery("platform.subscriptions.view", async (tx) => ({
    tenants: await tx.tenant.findMany({
      select: { id: true, name: true, status: true, timeZone: true, subscriptions: { include: { plan: { select: { name: true } } } } },
    }),
    reviews: await tx.tenantDeletionReview.findMany({ where: { status: { in: OPEN_REVIEW } }, orderBy: { eligibleAt: "asc" } }),
    undelivered: await tx.subscriptionNotification.findMany({
      where: { channel: "EMAIL", status: { in: ["PENDING", "FAILED", "BOUNCED", "COMPLAINED"] } },
      select: { id: true, title: true, status: true, attempts: true, lastError: true, createdAt: true, tenant: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    runs: await tx.backgroundJobRun.findMany({ orderBy: { startedAt: "desc" }, take: 14 }),
    failedWebhooks: await tx.webhookEvent.count({ where: { status: "FAILED", createdAt: { gte: weekAgo } } }),
  }));

  const open = new Set(data.reviews.map((r) => r.tenantId));
  const rows = data.tenants
    .map((t) => {
      const sub = sortSubscriptionsByRelevance(t.subscriptions, now)[0] ?? null;
      const state = lifecycleState(sub, { timeZone: t.timeZone, now, tenantStatus: t.status, deletionReviewOpen: open.has(t.id) });
      return { id: t.id, name: t.name, sub, state, daysLeft: sub ? daysUntilEnd(sub.currentPeriodEnd, t.timeZone, now) : null, keptUntil: sub ? retentionEndsAt(sub, t.timeZone) : null };
    })
    .sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
  const lastRun = data.runs.find((r) => r.job === "subscription-lifecycle");
  const jobLate = !lastRun || now.getTime() - lastRun.startedAt.getTime() > 26 * 3_600_000;

  const health: [string, string, boolean][] = [
    ["Daily job", lastRun ? `${label(lastRun.status)}, ${moment(lastRun.startedAt)}` : "Has not run yet", !jobLate && lastRun?.status === "OK"],
    ["Email", isEmailConfigured() ? "Set up" : "No provider set up, reminders are waiting", isEmailConfigured()],
    ["Razorpay", isRazorpayConfigured() && isWebhookConfigured() ? "Set up" : "Not complete", isRazorpayConfigured() && isWebhookConfigured()],
    ["Failed payment messages, 7 days", String(data.failedWebhooks), data.failedWebhooks === 0],
  ];

  return (
    <div className="space-y-6 text-foreground">
      <div>
        <h1 className="text-2xl font-black text-foreground">Lifecycle &amp; Jobs</h1>
        <p className="text-sm text-muted-foreground">When each plan ends, how long data is kept, and whether the background work runs.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {health.map(([name, value, ok]) => (
          <Card key={name} className="bg-surface border-border shadow-xs">
            <CardContent className="pt-5 pb-5">
              <div className="text-xs font-semibold text-muted-foreground">{name}</div>
              <div className={`mt-1 text-sm font-bold ${ok ? "text-success" : "text-warning"}`}>{value}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="bg-surface border-border shadow-xs">
        <CardHeader>
          <CardTitle className="text-base font-bold">Ready for a deletion decision</CardTitle>
        </CardHeader>
        <CardContent>
          <DeletionReviews
            reviews={data.reviews.map((r) => ({
              id: r.id,
              name: r.tenantName,
              status: r.status,
              ended: day(r.expiredAt),
              keptUntil: day(r.retentionEndsAt),
              purgeAfter: r.purgeAfter ? day(r.purgeAfter) : null,
              note: r.note,
            }))}
          />
        </CardContent>
      </Card>

      <Card className="bg-surface border-border shadow-xs">
        <CardHeader>
          <CardTitle className="text-base font-bold">Plans and data retention</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="text-muted-foreground">
              <tr className="border-b border-border">
                {["Restaurant", "State", "Plan", "Plan ends", "Data kept until"].map((h) => (
                  <th key={h} className="py-2.5 pr-4 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-border">
                  <td className="py-3 pr-4 font-bold text-foreground">{r.name}</td>
                  <td className="py-3 pr-4">
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${TONE[r.state] ?? "bg-destructive/10 text-destructive"}`}>{label(r.state)}</span>
                  </td>
                  <td className="py-3 pr-4 text-muted-foreground">{r.sub?.plan.name ?? "None"}</td>
                  <td className="py-3 pr-4 text-muted-foreground">
                    {r.sub && r.state !== "PENDING_PAYMENT" ? `${day(r.sub.currentPeriodEnd)} (${r.daysLeft! >= 0 ? `${r.daysLeft} days left` : `${-r.daysLeft!} days ago`})` : "Not paid yet"}
                  </td>
                  <td className="py-3 pr-4 text-muted-foreground">{r.keptUntil && r.daysLeft! < 0 && r.state !== "PENDING_PAYMENT" ? day(r.keptUntil) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <div className="py-4 text-center text-sm text-muted-foreground">No restaurants yet.</div>}
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader>
            <CardTitle className="text-base font-bold">Emails not delivered</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-xs">
            {data.undelivered.map((n) => (
              <div key={n.id} className="border-b border-border py-2.5">
                <div className="flex justify-between gap-3">
                  <strong className="text-foreground">{n.tenant.name}</strong>
                  <span className="shrink-0 font-bold text-warning">{label(n.status)}{n.attempts ? `, ${n.attempts} tries` : ""}</span>
                </div>
                <div className="mt-0.5 text-muted-foreground">{n.title}</div>
                {n.lastError && <div className="mt-0.5 text-muted-foreground">{n.lastError}</div>}
              </div>
            ))}
            {data.undelivered.length === 0 && <div className="py-4 text-center text-sm text-muted-foreground">Nothing is waiting.</div>}
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardHeader>
            <CardTitle className="text-base font-bold">Background jobs</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-xs">
            {data.runs.map((r) => (
              <div key={r.id} className="flex justify-between gap-3 border-b border-border py-2.5">
                <span>
                  <strong className="text-foreground">{label(r.job.replace(/-/g, "_"))}</strong>
                  <span className="text-muted-foreground"> {moment(r.startedAt)}</span>
                  {r.error && <span className="block text-muted-foreground">{r.error}</span>}
                </span>
                <span className={`shrink-0 font-bold ${r.status === "OK" ? "text-success" : "text-warning"}`}>{r.status === "OK" ? "OK" : label(r.status)}</span>
              </div>
            ))}
            {data.runs.length === 0 && <div className="py-4 text-center text-sm text-muted-foreground">No job has run yet.</div>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
