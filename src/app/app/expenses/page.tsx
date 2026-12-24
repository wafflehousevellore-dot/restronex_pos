"use client";
import { apiFetch, fetchOutlets } from "@/lib/api";
import { useEffect, useState } from "react";
import { DarkCard, DarkCardContent, DarkCardHeader, DarkCardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { formatINR } from "@/lib/money";

export default function Expenses() {
  const [list, setList] = useState<any[]>([]);
  // Every matching expense, not only the newest ones listed below
  const [totals, setTotals] = useState<{ count: number; amountPaise: number } | null>(null);
  const [form, setForm] = useState({ outletId: "", category: "Rent", amount: "", note: "" });
  const [outlets, setOutlets] = useState<any[]>([]);

  async function load() {
    const res = await apiFetch("/api/expenses").catch(() => null);
    const j = await res?.json().catch(() => null);
    if (!res || !Array.isArray(j)) return;
    setList(j);
    setTotals({
      count: Number(res.headers.get("X-Total-Count")),
      amountPaise: Number(res.headers.get("X-Total-Amount-Paise")),
    });
  }

  async function loadOutlets() {
    const o = await fetchOutlets();
    if (Array.isArray(o)) setOutlets(o);
  }

  useEffect(() => {
    load();
    loadOutlets();
  }, []);

  async function add() {
    if (!form.outletId || !(parseFloat(form.amount) > 0)) return alert("Choose the outlet and enter the amount.");
    const res = await apiFetch("/api/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        amountPaise: Math.round(parseFloat(form.amount || "0") * 100),
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return alert(err.error || "The expense could not be saved.");
    }
    setForm({ ...form, amount: "", note: "" });
    load();
  }

  return (
    <div className="space-y-6 text-foreground">
      <div>
        <h1 className="text-2xl font-black text-foreground">Expenses & P&L</h1>
        <p className="text-xs text-muted-foreground mt-1">Track operating expenditures, rent, staff costs, and daily cash outflow.</p>
      </div>

      <DarkCard>
        <DarkCardHeader>
          <DarkCardTitle className="text-base font-bold text-foreground">Add Expense</DarkCardTitle>
        </DarkCardHeader>
        <DarkCardContent className="grid sm:grid-cols-5 gap-3">
          <div>
            <Label className="text-xs font-semibold text-muted-foreground">Outlet</Label>
            <select
              value={form.outletId}
              onChange={(e) => setForm({ ...form, outletId: e.target.value })}
              className="mt-1 w-full rounded-xl border border-border bg-surface-secondary px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary"
            >
              <option value="">Select</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label className="text-xs font-semibold text-muted-foreground">Category</Label>
            <select
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="mt-1 w-full rounded-xl border border-border bg-surface-secondary px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary"
            >
              <option>Rent</option>
              <option>Staff</option>
              <option>Utilities</option>
              <option>Marketing</option>
              <option>Other</option>
            </select>
          </div>
          <div>
            <Label className="text-xs font-semibold text-muted-foreground">Amount ₹</Label>
            <Input
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              placeholder="5000"
              className="mt-1 bg-surface border-border text-foreground"
            />
          </div>
          <div>
            <Label className="text-xs font-semibold text-muted-foreground">Note</Label>
            <Input
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              placeholder="Monthly rent"
              className="mt-1 bg-surface border-border text-foreground"
            />
          </div>
          <div className="flex items-end">
            <button
              onClick={add}
              className="w-full rounded-full bg-primary hover:bg-primary-hover py-2.5 text-sm font-bold text-primary-foreground transition shadow-xs"
            >
              Add
            </button>
          </div>
        </DarkCardContent>
      </DarkCard>

      <div className="grid sm:grid-cols-3 gap-4">
        <DarkCard>
          <DarkCardHeader>
            <DarkCardTitle className="text-sm font-bold text-muted-foreground">Total Expense</DarkCardTitle>
          </DarkCardHeader>
          <DarkCardContent>
            <div className="text-2xl font-black text-foreground">{totals ? formatINR(totals.amountPaise) : "–"}</div>
            <div className="text-xs text-muted-foreground mt-1">Day-end P&L = sales - COGS - expense</div>
          </DarkCardContent>
        </DarkCard>
        <DarkCard>
          <DarkCardHeader>
            <DarkCardTitle className="text-sm font-bold text-muted-foreground">Entries</DarkCardTitle>
          </DarkCardHeader>
          <DarkCardContent>
            <div className="text-2xl font-black text-foreground">{totals ? totals.count : "–"}</div>
            <div className="text-xs text-muted-foreground mt-1">Recorded expense line items</div>
          </DarkCardContent>
        </DarkCard>
        <DarkCard>
          <DarkCardHeader>
            <DarkCardTitle className="text-sm font-bold text-muted-foreground">Night Audit</DarkCardTitle>
          </DarkCardHeader>
          <DarkCardContent>
            <a href="/app/reports" className="text-sm font-bold text-primary hover:underline">
              View Night Audit Reports →
            </a>
          </DarkCardContent>
        </DarkCard>
      </div>

      <DarkCard>
        <DarkCardHeader>
          <DarkCardTitle className="text-base font-bold text-foreground">Recent Entries</DarkCardTitle>
        </DarkCardHeader>
        <DarkCardContent className="space-y-2">
          {list.map((e) => (
            <div
              key={e.id}
              className="flex justify-between items-center rounded-xl bg-surface-secondary border border-border px-4 py-3"
            >
              <div>
                <div className="text-sm font-bold text-foreground">
                  {e.category} • <span className="text-foreground">{formatINR(e.amountPaise)}</span>
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  {e.note || "—"} • {new Date(e.createdAt).toLocaleDateString()}
                </div>
              </div>
              <span className="text-xs text-muted-foreground font-medium bg-surface border border-border px-3 py-1 rounded-full">
                {e.outlet?.name || e.outletId.slice(0, 8)}
              </span>
            </div>
          ))}
          {list.length === 0 && (
            <div className="text-sm text-muted-foreground text-center py-8 border border-dashed border-border rounded-xl">
              No expenses recorded yet.
            </div>
          )}
        </DarkCardContent>
      </DarkCard>
    </div>
  );
}
