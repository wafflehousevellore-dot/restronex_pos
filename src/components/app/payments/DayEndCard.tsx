"use client";

import { useEffect, useState } from "react";
import { apiFetch, fetchOutlets } from "@/lib/api";
import { formatINR } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

const toPaise = (rupees: string) => Math.round(parseFloat(rupees || "0") * 100);

/** Closes today for one outlet and shows the cash the drawer should hold against the cash counted. */
export function DayEndCard({ onClosed }: { onClosed?: () => void }) {
  const [outlets, setOutlets] = useState<Array<{ id: string; name: string }>>([]);
  const [outletId, setOutletId] = useState("");
  const [opening, setOpening] = useState("");
  const [counted, setCounted] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; canForce: boolean } | null>(null);
  const [report, setReport] = useState<any>(null);

  useEffect(() => {
    fetchOutlets()
      .then((list) => {
        if (!Array.isArray(list)) return;
        setOutlets(list);
        setOutletId((current) => current || list[0]?.id || "");
      })
      .catch(() => {});
  }, []);

  async function closeDay(force: boolean) {
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const res = await apiFetch("/api/day-end", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outletId,
          openingFloatPaise: toPaise(opening),
          countedCashPaise: toPaise(counted),
          forceCloseWithOpenOrders: force,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError({ text: data.error || "The day could not be closed.", canForce: res.status === 409 });
        return;
      }
      setReport(data.zReport);
      onClosed?.();
    } catch {
      setError({ text: "Network error. The day may not be closed. Please try again.", canForce: false });
    } finally {
      setBusy(false);
    }
  }

  const rows: Array<[string, number]> = report
    ? [
        ["Sales", report.totalSalesPaise],
        ["Refunds", report.refundedPaise],
        ["Cash", report.cashSalesPaise],
        ["UPI", report.upiSalesPaise],
        ["Card", report.cardSalesPaise],
        ["Online", report.onlineSalesPaise],
        ["Cash expected in drawer", report.expectedCashPaise],
        ["Cash counted", report.countedCashPaise],
        ["Difference", report.cashVariancePaise],
      ]
    : [];

  return (
    <Card className="bg-surface border-border shadow-xs">
      <CardHeader>
        <CardTitle className="text-base font-bold text-foreground">Close the day</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            closeDay(false);
          }}
          className="grid gap-3 sm:grid-cols-4 sm:items-end"
        >
          <div>
            <Label htmlFor="day-end-outlet">Outlet</Label>
            <select
              id="day-end-outlet"
              value={outletId}
              onChange={(e) => setOutletId(e.target.value)}
              className="mt-1 h-11 w-full rounded-xl border border-border bg-surface-secondary px-3 text-sm text-foreground"
              required
            >
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="day-end-opening">Cash at start (₹)</Label>
            <Input id="day-end-opening" type="number" min="0" step="0.01" inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} className="mt-1 h-11" placeholder="0" />
          </div>
          <div>
            <Label htmlFor="day-end-counted">Cash counted now (₹)</Label>
            <Input id="day-end-counted" type="number" min="0" step="0.01" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} className="mt-1 h-11" required />
          </div>
          <Button type="submit" disabled={busy || !outletId} className="h-11">
            {busy ? "Closing..." : "Close today"}
          </Button>
        </form>

        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            <span>{error.text}</span>
            {error.canForce && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => closeDay(true)}>
                Close anyway
              </Button>
            )}
          </div>
        )}

        {report && (
          <div role="status" className="space-y-2">
            <p className="text-sm font-bold text-foreground">
              {report.outletName} is closed for {report.date}. {report.ordersCount} bills.
            </p>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
              {rows.map(([label, paise]) => (
                <div key={label} className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-semibold text-foreground">{formatINR(paise)}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
