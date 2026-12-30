"use client";
import { apiFetch, fetchOutlets } from "@/lib/api";
import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function Tokens() {
  const [tokens, setTokens] = useState<any[]>([]);
  const [outletId, setOutletId] = useState("");
  const [outlets, setOutlets] = useState<any[]>([]);

  async function loadOutlets() {
    const o = await fetchOutlets();
    if (Array.isArray(o)) setOutlets(o);
  }

  const load = useCallback(async () => {
    if (!outletId) return;
    const j = await apiFetch(`/api/tokens?outletId=${encodeURIComponent(outletId)}`)
      .then((r) => r.json())
      .catch(() => []);
    if (Array.isArray(j)) setTokens(j);
  }, [outletId]);

  useEffect(() => {
    loadOutlets();
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function issue() {
    if (!outletId) return alert("Choose the outlet first.");
    const res = await apiFetch("/api/tokens", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outletId }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return alert(err.error || "The token could not be issued.");
    }
    load();
  }

  async function advance(id: string) {
    const res = await apiFetch("/api/tokens", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tokenId: id, status: "COMPLETED" }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return alert(err.error || "Could not advance token.");
    }
    setTokens((prev) => prev.map((t) => (t.id === id ? { ...t, status: "COMPLETED" } : t)));
    void load();
  }

  return (
    <div className="space-y-6 text-foreground">
      <div>
        <h1 className="text-2xl font-black text-foreground">Token Management — QSR Queue</h1>
        <p className="text-xs text-muted-foreground mt-1">Live order token queue for the counter.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base font-bold text-foreground">Issue Token</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <select
            value={outletId}
            onChange={(e) => setOutletId(e.target.value)}
            className="rounded-xl border border-border bg-surface-secondary px-3.5 py-2 text-sm text-foreground focus:outline-none focus:border-primary"
          >
            <option value="">Select outlet</option>
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <button
            onClick={issue}
            className="rounded-xl bg-primary hover:bg-primary-hover px-6 py-2 text-sm font-bold text-primary-foreground transition shadow-xs"
          >
            Issue Token
          </button>
          <button
            onClick={load}
            className="rounded-xl border border-border bg-surface-elevated px-4 py-2 text-sm font-semibold text-foreground hover:bg-surface-hover transition shadow-xs"
          >
            Refresh
          </button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base font-bold text-foreground">Active Queue — {tokens.length}</CardTitle>
        </CardHeader>
        <CardContent className="grid sm:grid-cols-3 gap-3">
          {tokens.map((t) => (
            <div
              key={t.id}
              className={`rounded-2xl border p-5 text-center transition ${
                t.status === "WAITING"
                  ? "bg-surface-secondary border-border text-foreground"
                  : "bg-primary/12 text-primary border-primary/30"
              }`}
            >
              <div className="text-3xl font-black">#{t.tokenNo}</div>
              <div className="text-xs font-semibold mt-1">
                {t.status} • Queue #{t.queuePos}
              </div>
              <div className="text-xs text-muted-foreground mt-1">{new Date(t.createdAt).toLocaleTimeString()}</div>
              {t.status === "WAITING" && (
                <button
                  onClick={() => advance(t.id)}
                  className="mt-3 rounded-xl bg-primary text-primary-foreground hover:bg-primary-hover px-4 py-1.5 text-xs font-bold transition shadow-xs"
                >
                  Mark Ready & Bump
                </button>
              )}
            </div>
          ))}
          {tokens.length === 0 && (
            <div className="text-sm text-muted-foreground col-span-full text-center py-8 border border-dashed border-border rounded-xl">
              No active tokens in queue.
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6 text-xs text-muted-foreground leading-relaxed">
          To show the queue to guests, open this page on a second screen.
        </CardContent>
      </Card>
    </div>
  );
}
