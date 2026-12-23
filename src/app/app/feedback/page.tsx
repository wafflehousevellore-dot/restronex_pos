"use client";

import { apiFetch } from "@/lib/api";
import { useEffect, useState, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Star,
  MessageSquare,
  RefreshCw,
  Copy,
} from "lucide-react";

export default function FeedbackDashboardPage() {
  const [list, setList] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [linkMessage, setLinkMessage] = useState<string | null>(null);

  const loadFeedback = useCallback(async () => {
    setLoading(true);
    try {
      const j = await apiFetch("/api/feedback").then((r) => r.json()).catch(() => []);
      if (Array.isArray(j)) setList(j);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFeedback();
  }, [loadFeedback]);

  // Statistics & NPS calculations
  const total = list.length;
  const avgRating = total ? (list.reduce((s, f) => s + f.rating, 0) / total).toFixed(1) : "–";

  const promoters = list.filter((f) => f.rating >= 4).length;
  const _passives = list.filter((f) => f.rating === 3).length;
  const detractors = list.filter((f) => f.rating <= 2).length;
  const npsScore = total ? Math.round(((promoters - detractors) / total) * 100) : 0;

  const starCounts = [5, 4, 3, 2, 1].map((s) => ({
    stars: s,
    count: list.filter((f) => f.rating === s).length,
    percentage: total ? Math.round((list.filter((f) => f.rating === s).length / total) * 100) : 0,
  }));

  const copyFeedbackLink = async () => {
    setLinkMessage(null);
    try {
      const res = await apiFetch("/api/orders?limit=50");
      if (!res.ok) throw new Error();
      const orders: any[] = await res.json();
      const bill = orders.find((o) => o.isPaid && o.invoice?.publicToken && !o.invoice.tokenRevoked);
      if (!bill) {
        setLinkMessage("No paid bill to share yet. Every paid bill gets its own feedback link.");
        return;
      }
      await navigator.clipboard.writeText(`${window.location.origin}/feedback/${bill.invoice.publicToken}`);
      setLinkMessage(`Copied the feedback link for bill ${bill.orderNumber}. It can be used once, for that bill.`);
    } catch {
      setLinkMessage("The link could not be copied. Try again.");
    }
  };

  return (
    <div className="space-y-6 text-foreground">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">Guest Feedback</h1>
          <p className="text-sm text-muted-foreground">
            Ratings and remarks guests leave from their digital bill
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            onClick={copyFeedbackLink}
            className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground px-5 py-2.5 text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
          >
            <Copy className="h-4 w-4" />
            Copy last bill&apos;s feedback link
          </Button>

          <Button
            variant="outline"
            onClick={loadFeedback}
            disabled={loading}
            className="rounded-full border-border bg-surface-elevated text-xs font-semibold hover:bg-surface-hover p-2.5"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {linkMessage && (
        <p role="status" className="rounded-xl border border-border bg-surface p-3 text-xs text-foreground">
          {linkMessage}
        </p>
      )}

      {/* Metrics Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <div className="text-[11px] font-bold text-muted-foreground uppercase">Average Rating</div>
            <div className="text-2xl font-black text-warning mt-1 flex items-center gap-1">
              <span>★</span> {avgRating} <span className="text-xs text-muted-foreground font-normal">/ 5.0</span>
            </div>
            <div className="text-[11px] text-muted-foreground mt-0.5">{total} {total === 1 ? "review" : "reviews"}</div>
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <div className="text-[11px] font-bold text-muted-foreground uppercase">Net Promoter Score (NPS)</div>
            <div className="text-2xl font-black text-primary mt-1">
              {total ? `${npsScore > 0 ? "+" : ""}${npsScore}` : "–"}
            </div>
            <div className="text-[11px] text-muted-foreground mt-0.5">{promoters} promoters • {detractors} detractors</div>
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <div className="text-[11px] font-bold text-muted-foreground uppercase">Positive Sentiment</div>
            <div className="text-2xl font-black text-success mt-1">
              {total ? `${Math.round((promoters / total) * 100)}%` : "–"}
            </div>
            <div className="text-[11px] text-muted-foreground mt-0.5">Rated 4 or 5 stars</div>
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <div className="text-[11px] font-bold text-muted-foreground uppercase">Manager Escalations</div>
            <div className="text-2xl font-black text-foreground mt-1">{detractors}</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">Rated 1 or 2 stars</div>
          </CardContent>
        </Card>
      </div>

      {/* Star distribution and how ratings arrive */}
      <div className="grid md:grid-cols-2 gap-4">
        {/* Star Rating Breakdown */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader>
            <CardTitle className="text-foreground text-base">Rating Distribution</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {starCounts.map((s) => (
              <div key={s.stars} className="flex items-center gap-3 text-xs">
                <span className="w-12 font-bold text-foreground flex items-center gap-1">
                  {s.stars} <Star className="h-3 w-3 fill-warning text-warning" />
                </span>
                <div className="flex-1 h-3 rounded-full bg-surface-secondary border border-border overflow-hidden">
                  <div
                    className="h-full bg-warning rounded-full transition-all duration-500"
                    style={{ width: `${s.percentage}%` }}
                  />
                </div>
                <span className="w-14 text-right text-[11px] text-muted-foreground font-bold">
                  {s.count} ({s.percentage}%)
                </span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardHeader>
            <CardTitle className="text-foreground text-base">How guests leave a rating</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs leading-relaxed text-muted-foreground">
            <p>
              Every paid digital bill has a <b>Rate your visit</b> button. A guest can rate each bill once, and the
              rating appears on this page.
            </p>
            <p>To ask a guest yourself, send them the link to their bill. Google review links are not available yet.</p>
          </CardContent>
        </Card>
      </div>

      {/* Guest Feedback Table */}
      <Card className="bg-surface border-border shadow-sm">
        <CardHeader className="border-b border-border pb-3">
          <CardTitle className="text-base text-foreground flex items-center justify-between">
            <span className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-primary" />
              Verified Guest Feedback Feed ({list.length})
            </span>
          </CardTitle>
        </CardHeader>

        <CardContent className="p-0 divide-y divide-border">
          {list.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              No feedback yet. Guests can rate their visit from their digital bill.
            </div>
          ) : (
            list.map((f) => (
              <div key={f.id} className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-surface-elevated transition">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-warning font-bold text-sm tracking-widest">
                      {"★".repeat(f.rating)}
                      {"☆".repeat(5 - f.rating)}
                    </span>
                    <span className="text-xs font-black text-foreground">{f.rating} / 5</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-black uppercase ${
                        f.rating >= 4
                          ? "bg-success/10 text-success border border-success/30"
                          : f.rating === 3
                          ? "bg-info/10 text-info border border-info/30"
                          : "bg-destructive/10 text-destructive border border-destructive/30"
                      }`}
                    >
                      {f.rating >= 4 ? "Promoter" : f.rating === 3 ? "Neutral" : "Detractor"}
                    </span>
                  </div>

                  <div className="text-xs text-foreground mt-1 font-medium">
                    {f.comment || <span className="text-muted-foreground italic">No written remarks submitted</span>}
                  </div>
                </div>

                <div className="text-right text-[11px] text-muted-foreground shrink-0 self-end sm:self-center">
                  {new Date(f.createdAt).toLocaleString()}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
