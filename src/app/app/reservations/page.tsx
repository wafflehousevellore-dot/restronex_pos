"use client";
import { apiFetch, fetchOutlets } from "@/lib/api";
import { useEffect, useState } from "react";
import { DarkCard, DarkCardContent, DarkCardHeader, DarkCardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export default function Reservations() {
  const [list, setList] = useState<any[]>([]);
  const [form, setForm] = useState({ outletId: "", date: "", partySize: "2", name: "", phone: "" });
  const [outlets, setOutlets] = useState<any[]>([]);

  async function load() {
    const j = await apiFetch("/api/reservations").then((r) => r.json()).catch(() => []);
    if (Array.isArray(j)) setList(j);
  }

  async function loadOutlets() {
    const o = await fetchOutlets();
    if (Array.isArray(o)) setOutlets(o);
  }

  useEffect(() => {
    load();
    loadOutlets();
  }, []);

  async function create() {
    if (!form.outletId || !form.date) return alert("Choose the outlet and the date and time.");
    const res = await apiFetch("/api/reservations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        partySize: parseInt(form.partySize || "2"),
        date: new Date(form.date).toISOString(),
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return alert(err.error || "The booking could not be saved.");
    }
    load();
  }

  return (
    <div className="space-y-6 text-foreground">
      <div>
        <h1 className="text-2xl font-black text-foreground">Reservations — Table Reservation Manager</h1>
        <p className="text-xs text-muted-foreground mt-1">Manage guest party bookings, table allocations, and SMS confirmation.</p>
      </div>

      <DarkCard>
        <DarkCardHeader>
          <DarkCardTitle className="text-base font-bold text-foreground">New Reservation</DarkCardTitle>
        </DarkCardHeader>
        <DarkCardContent className="grid sm:grid-cols-3 lg:grid-cols-6 gap-3">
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
            <Label htmlFor="reservation-date" className="text-xs font-semibold text-muted-foreground">Date and time</Label>
            <Input
              id="reservation-date"
              type="datetime-local"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
              className="mt-1 bg-surface border-border text-foreground"
            />
          </div>
          <div>
            <Label className="text-xs font-semibold text-muted-foreground">Name</Label>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Amit"
              className="mt-1 bg-surface border-border text-foreground"
            />
          </div>
          <div>
            <Label className="text-xs font-semibold text-muted-foreground">Phone</Label>
            <Input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="+91"
              className="mt-1 bg-surface border-border text-foreground"
            />
          </div>
          <div>
            <Label className="text-xs font-semibold text-muted-foreground">Party</Label>
            <Input
              value={form.partySize}
              onChange={(e) => setForm({ ...form, partySize: e.target.value })}
              type="number"
              className="mt-1 bg-surface border-border text-foreground"
            />
          </div>
          <div className="flex items-end">
            <button
              onClick={create}
              className="w-full rounded-full bg-primary hover:bg-primary-hover py-2.5 text-sm font-bold text-primary-foreground transition shadow-xs"
            >
              Book
            </button>
          </div>
        </DarkCardContent>
      </DarkCard>

      <DarkCard>
        <DarkCardHeader>
          <DarkCardTitle className="text-base font-bold text-foreground">Upcoming — {list.length}</DarkCardTitle>
        </DarkCardHeader>
        <DarkCardContent className="space-y-2">
          {list.map((r) => (
            <div
              key={r.id}
              className="flex justify-between items-center rounded-xl bg-surface-secondary border border-border px-4 py-3"
            >
              <div>
                <div className="text-sm font-bold text-foreground">
                  {r.name} • {r.partySize} pax •{" "}
                  <span className="text-primary font-semibold">{r.status}</span>
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  {r.phone} • {new Date(r.date).toLocaleString()}
                </div>
              </div>
              <span className="text-xs rounded-full bg-surface border border-border px-3 py-1 font-medium text-muted-foreground">
                {r.outlet?.name || r.outletId.slice(0, 8)}
              </span>
            </div>
          ))}
          {list.length === 0 && (
            <div className="text-sm text-muted-foreground text-center py-8 border border-dashed border-border rounded-xl">
              No reservations found. Book an entry above.
            </div>
          )}
        </DarkCardContent>
      </DarkCard>
    </div>
  );
}
