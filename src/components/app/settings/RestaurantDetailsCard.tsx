"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { useLiveRefresh } from "@/lib/live-client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

interface RestaurantForm {
  name: string;
  businessType: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  receiptHeader: string;
  receiptFooter: string;
  serviceChargePct: string;
}

const EMPTY_FORM: RestaurantForm = {
  name: "",
  businessType: "",
  phone: "",
  email: "",
  address: "",
  city: "",
  state: "",
  pincode: "",
  receiptHeader: "",
  receiptFooter: "",
  serviceChargePct: "0",
};

/** Lets owners and managers update restaurant profile, address, and bill receipt details across devices. */
export function RestaurantDetailsCard() {
  const router = useRouter();
  const [form, setForm] = useState<RestaurantForm>(EMPTY_FORM);
  const [savedSnapshot, setSavedSnapshot] = useState<string>("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const loadDetails = useCallback(() => {
    apiFetch("/api/settings/restaurant")
      .then(async (r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data?.tenant) return;
        const next: RestaurantForm = {
          name: data.tenant.name || "",
          businessType: data.tenant.businessType || "",
          phone: data.tenant.phone || "",
          email: data.tenant.email || "",
          address: data.tenant.address || "",
          city: data.tenant.city || "",
          state: data.tenant.state || "",
          pincode: data.tenant.pincode || "",
          receiptHeader: data.settings?.receiptHeader || "",
          receiptFooter: data.settings?.receiptFooter || "",
          serviceChargePct: String(data.settings?.serviceChargePct ?? 0),
        };
        setForm(next);
        setSavedSnapshot(JSON.stringify(next));
        setLoaded(true);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadDetails();
  }, [loadDetails]);

  useLiveRefresh(["settings"], loadDetails);

  if (!loaded) return null;

  const isDirty = JSON.stringify(form) !== savedSnapshot;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await apiFetch("/api/settings/restaurant", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name.trim(),
          businessType: form.businessType.trim(),
          phone: form.phone.trim(),
          email: form.email.trim(),
          address: form.address.trim(),
          city: form.city.trim(),
          state: form.state.trim(),
          pincode: form.pincode.trim(),
          receiptHeader: form.receiptHeader.trim(),
          receiptFooter: form.receiptFooter.trim(),
          serviceChargePct: Number(form.serviceChargePct || 0),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ ok: false, text: data.error || "Could not save restaurant details." });
        return;
      }
      const refreshed: RestaurantForm = {
        name: data.tenant?.name ?? form.name.trim(),
        businessType: data.tenant?.businessType ?? form.businessType.trim(),
        phone: data.tenant?.phone ?? form.phone.trim(),
        email: data.tenant?.email ?? form.email.trim(),
        address: data.tenant?.address ?? form.address.trim(),
        city: data.tenant?.city ?? form.city.trim(),
        state: data.tenant?.state ?? form.state.trim(),
        pincode: data.tenant?.pincode ?? form.pincode.trim(),
        receiptHeader: data.settings?.receiptHeader ?? form.receiptHeader.trim(),
        receiptFooter: data.settings?.receiptFooter ?? form.receiptFooter.trim(),
        serviceChargePct: String(data.settings?.serviceChargePct ?? (Number(form.serviceChargePct || 0) || 0)),
      };
      setForm(refreshed);
      setSavedSnapshot(JSON.stringify(refreshed));
      setNotice({ ok: true, text: "Restaurant details saved and synced across open devices." });
      router.refresh();
    } catch {
      setNotice({ ok: false, text: "Network error while saving restaurant details." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="bg-surface border-border shadow-xs">
      <CardHeader>
        <CardTitle className="text-foreground">Restaurant Profile &amp; Receipt Details</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="space-y-4 text-sm">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="rest-name">Restaurant Name *</Label>
              <Input
                id="rest-name"
                required
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
            <div>
              <Label htmlFor="rest-type">Business Type *</Label>
              <Input
                id="rest-type"
                required
                value={form.businessType}
                onChange={(e) => setForm((f) => ({ ...f, businessType: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
            <div>
              <Label htmlFor="rest-phone">Phone *</Label>
              <Input
                id="rest-phone"
                required
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
            <div>
              <Label htmlFor="rest-email">Business Email *</Label>
              <Input
                id="rest-email"
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <Label htmlFor="rest-address">Street Address</Label>
              <Input
                id="rest-address"
                value={form.address}
                onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
            <div>
              <Label htmlFor="rest-city">City</Label>
              <Input
                id="rest-city"
                value={form.city}
                onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
            <div>
              <Label htmlFor="rest-pincode">Pincode</Label>
              <Input
                id="rest-pincode"
                value={form.pincode}
                onChange={(e) => setForm((f) => ({ ...f, pincode: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3 border-t border-border pt-4">
            <div>
              <Label htmlFor="rest-header">Receipt Header Name</Label>
              <Input
                id="rest-header"
                placeholder={form.name || "Shown at top of bill"}
                value={form.receiptHeader}
                onChange={(e) => setForm((f) => ({ ...f, receiptHeader: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
            <div>
              <Label htmlFor="rest-footer">Receipt Footer Message</Label>
              <Input
                id="rest-footer"
                placeholder="Thank you for dining with us!"
                value={form.receiptFooter}
                onChange={(e) => setForm((f) => ({ ...f, receiptFooter: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
            <div>
              <Label htmlFor="rest-svc">Service Charge (%)</Label>
              <Input
                id="rest-svc"
                type="number"
                min="0"
                max="30"
                step="1"
                value={form.serviceChargePct}
                onChange={(e) => setForm((f) => ({ ...f, serviceChargePct: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" className="h-11" disabled={saving || !isDirty}>
              {saving ? "Saving..." : "Save Restaurant Details"}
            </Button>
            {notice && (
              <p
                role="status"
                className={notice.ok ? "font-semibold text-primary" : "font-semibold text-destructive"}
              >
                {notice.text}
              </p>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
