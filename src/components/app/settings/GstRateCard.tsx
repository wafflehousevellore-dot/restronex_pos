"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { useLiveRefresh } from "@/lib/live-client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { GST_WITHOUT_NUMBER, taxIdError } from "@/lib/tax-ids";

type Notice = { ok: boolean; text: string } | null;

function NoticeText({ msg }: { msg: Notice }) {
  if (!msg) return null;
  return (
    <p role="status" className={msg.ok ? "font-semibold text-primary" : "font-semibold text-destructive"}>
      {msg.text}
    </p>
  );
}

/** Shows the GST rate and the tax numbers used on bills, and lets the owner or a manager correct them. */
export function GstRateCard() {
  const router = useRouter();
  const [current, setCurrent] = useState<number | null>(null);
  const [rate, setRate] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<Notice>(null);
  const [gstin, setGstin] = useState("");
  const [fssai, setFssai] = useState("");
  const [savedIds, setSavedIds] = useState({ gstin: "", fssai: "" });
  const [idsMsg, setIdsMsg] = useState<Notice>(null);

  const loadTax = useCallback(() => {
    apiFetch("/api/tax")
      .then(async (r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        setCurrent(data.totalRateBps / 100);
        setRate(String(data.totalRateBps / 100));
        const ids = { gstin: data.policy?.gstNumber || "", fssai: data.fssaiNumber || "" };
        setSavedIds(ids);
        setGstin(ids.gstin);
        setFssai(ids.fssai);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadTax();
  }, [loadTax]);

  useLiveRefresh(["settings"], loadTax);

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
      setMsg({ ok: true, text: "Saved. Live POS screens update automatically." });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: "Network error. The rate may not be saved." });
    } finally {
      setSaving(false);
    }
  }

  async function saveIds(e: React.FormEvent) {
    e.preventDefault();
    const ids = { gstin: gstin.replace(/\s/g, "").toUpperCase(), fssai: fssai.replace(/\s/g, "") };
    const problem = taxIdError(ids.gstin, ids.fssai);
    if (problem) return setIdsMsg({ ok: false, text: problem });
    setSaving(true);
    setIdsMsg(null);
    try {
      const res = await apiFetch("/api/tax", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gstNumber: ids.gstin, fssaiNumber: ids.fssai }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setIdsMsg({ ok: false, text: data.error || "The numbers could not be saved." });
      setSavedIds(ids);
      setGstin(ids.gstin);
      setFssai(ids.fssai);
      setIdsMsg({ ok: true, text: "Saved. Live POS screens update automatically." });
      router.refresh();
    } catch {
      setIdsMsg({ ok: false, text: "Network error. The numbers may not be saved." });
    } finally {
      setSaving(false);
    }
  }

  const savedProblem = taxIdError(savedIds.gstin, savedIds.fssai);

  return (
    <Card className="bg-surface border-border shadow-xs">
      <CardHeader>
        <CardTitle className="text-foreground">GST on bills</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm text-muted-foreground">
        <p>
          Bills now charge <b className="text-foreground">{current}%</b>, half as CGST and half as SGST. Confirm the right rate with your accountant.
        </p>
        {current > 0 && !savedIds.gstin && <NoticeText msg={{ ok: false, text: GST_WITHOUT_NUMBER }} />}
        <form onSubmit={save} className="flex flex-wrap items-end gap-3">
          <div>
            <Label htmlFor="gst-rate">GST rate (%)</Label>
            <Input id="gst-rate" type="number" min="0" max="40" step="0.01" inputMode="decimal" required value={rate} onChange={(e) => setRate(e.target.value)} className="mt-1 h-11 w-32" />
          </div>
          <Button type="submit" className="h-11" disabled={saving || rate === "" || Number(rate) === current}>
            {saving ? "Saving..." : "Save rate"}
          </Button>
        </form>
        <NoticeText msg={msg} />
        <form onSubmit={saveIds} className="space-y-3 border-t border-border pt-4">
          <p>These numbers are printed on every bill. Leave a box empty to leave that line off.</p>
          {savedProblem && !idsMsg && <NoticeText msg={{ ok: false, text: `Bills print a wrong number now. ${savedProblem}` }} />}
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <Label htmlFor="gstin">GST number (GSTIN)</Label>
              <Input id="gstin" autoComplete="off" autoCapitalize="characters" maxLength={20} value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} className="mt-1 h-11 w-56" />
            </div>
            <div>
              <Label htmlFor="fssai">FSSAI licence number</Label>
              <Input id="fssai" autoComplete="off" inputMode="numeric" maxLength={20} value={fssai} onChange={(e) => setFssai(e.target.value)} className="mt-1 h-11 w-48" />
            </div>
            <Button type="submit" className="h-11" disabled={saving || (gstin === savedIds.gstin && fssai === savedIds.fssai)}>
              {saving ? "Saving..." : "Save numbers"}
            </Button>
          </div>
          <NoticeText msg={idsMsg} />
        </form>
      </CardContent>
    </Card>
  );
}
