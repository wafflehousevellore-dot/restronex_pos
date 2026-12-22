"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

/** Shows the GST rate bills are charged at, and lets the owner or a manager correct it. */
export function GstRateCard() {
  const [current, setCurrent] = useState<number | null>(null);
  const [rate, setRate] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    apiFetch("/api/tax")
      .then(async (r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        setCurrent(data.totalRateBps / 100);
        setRate(String(data.totalRateBps / 100));
      })
      .catch(() => {});
  }, []);

  if (current === null) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!window.confirm(`Charge ${rate}% GST on new bills from now on? Bills already made do not change.`)) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await apiFetch("/api/tax", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gstPct: rate }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setMsg({ ok: false, text: data.error || "The rate could not be saved." });
      setCurrent(data.totalRateBps / 100);
      setMsg({ ok: true, text: "Saved. Reload POS on every device that has it open." });
    } catch {
      setMsg({ ok: false, text: "Network error. The rate may not be saved." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="bg-surface border-border shadow-xs">
      <CardHeader>
        <CardTitle className="text-foreground">GST on bills</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm text-muted-foreground">
        <p>
          Bills now charge <b className="text-foreground">{current}%</b>, half as CGST and half as SGST. Confirm the right rate with your accountant.
        </p>
        <form onSubmit={save} className="flex flex-wrap items-end gap-3">
          <div>
            <Label htmlFor="gst-rate">GST rate (%)</Label>
            <Input id="gst-rate" type="number" min="0" max="40" step="0.01" inputMode="decimal" required value={rate} onChange={(e) => setRate(e.target.value)} className="mt-1 h-11 w-32" />
          </div>
          <Button type="submit" className="h-11" disabled={saving || rate === "" || Number(rate) === current}>
            {saving ? "Saving..." : "Save rate"}
          </Button>
        </form>
        {msg && (
          <p role="status" className={msg.ok ? "font-semibold text-primary" : "font-semibold text-destructive"}>
            {msg.text}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
