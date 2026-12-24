"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

type Review = { id: string; name: string; status: string; ended: string; keptUntil: string; purgeAfter: string | null; note: string | null };

const field =
  "w-full rounded-xl border border-border bg-surface-secondary px-3 py-2 text-xs font-medium text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:border-primary";

export default function DeletionReviews({ reviews }: { reviews: Review[] }) {
  const router = useRouter();
  const [approving, setApproving] = useState<string | null>(null);
  const [form, setForm] = useState({ confirmName: "", backupReference: "", legalRetentionChecked: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);

  async function decide(id: string, action: "HOLD" | "RELEASE" | "APPROVE") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/platform/deletion-reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action, ...(action === "APPROVE" ? form : {}) }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "That did not work. Try again.");
      setApproving(null);
      setForm({ confirmName: "", backupReference: "", legalRetentionChecked: false });
      router.refresh();
    } catch (e) {
      setError({ id, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  if (reviews.length === 0) {
    return <div className="py-4 text-center text-sm text-muted-foreground">No restaurant has passed its 90 days.</div>;
  }
  return (
    <div className="space-y-3">
      {reviews.map((r) => (
        <div key={r.id} className="rounded-xl border border-border bg-surface-elevated p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-foreground">{r.name}</div>
              <div className="mt-0.5 text-muted-foreground">
                Plan ended {r.ended}, data kept until {r.keptUntil}.{" "}
                {r.status === "ON_HOLD" && "On hold."}
                {r.status === "APPROVED" && `Approved. Nothing is removed before ${r.purgeAfter}, and a renewal still cancels it.`}
              </div>
            </div>
            <div className="flex gap-2">
              {r.status === "ELIGIBLE" ? (
                <>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => decide(r.id, "HOLD")}>Keep on hold</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setApproving(approving === r.id ? null : r.id)}>Approve deletion</Button>
                </>
              ) : (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => decide(r.id, "RELEASE")}>
                  {r.status === "APPROVED" ? "Take approval back" : "Release hold"}
                </Button>
              )}
            </div>
          </div>
          {approving === r.id && (
            <div className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="font-semibold text-foreground">Type the name: {r.name}</span>
                <input className={field} value={form.confirmName} onChange={(e) => setForm({ ...form, confirmName: e.target.value })} />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-foreground">Backup that holds this data</span>
                <input className={field} value={form.backupReference} onChange={(e) => setForm({ ...form, backupReference: e.target.value })} />
              </label>
              <label className="flex items-center gap-2 text-foreground sm:col-span-2">
                <input type="checkbox" checked={form.legalRetentionChecked} onChange={(e) => setForm({ ...form, legalRetentionChecked: e.target.checked })} />
                Tax and accounting records of this restaurant no longer have to be kept
              </label>
              <Button size="sm" className="justify-self-start" disabled={busy} onClick={() => decide(r.id, "APPROVE")}>
                Approve, remove after 14 days
              </Button>
            </div>
          )}
          {error?.id === r.id && <div role="alert" className="mt-3 font-semibold text-destructive">{error.text}</div>}
        </div>
      ))}
    </div>
  );
}
