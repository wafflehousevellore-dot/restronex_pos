"use client";

import React, { useState } from "react";
import {
  Award,
  Save,
  Coins,
  Settings2,
  Calendar,
  Gift,
  CheckCircle2,
  AlertCircle,
  Clock,
  ArrowUpRight,
  ArrowDownLeft,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { LoyaltyConfig } from "@/lib/crm-service";

interface LoyaltyProgramViewProps {
  config: LoyaltyConfig;
  stats: {
    totalBalance: number;
    activeMembers: number;
    recentIssued: number;
    recentRedeemed: number;
  };
  transactions: any[];
  onSaveConfig: (updated: Partial<LoyaltyConfig>) => Promise<void>;
  loading: boolean;
}

export function LoyaltyProgramView({
  config,
  stats,
  transactions,
  onSaveConfig,
  loading,
}: LoyaltyProgramViewProps) {
  const [form, setForm] = useState<LoyaltyConfig>(config);
  const [saving, setSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      await onSaveConfig(form);
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 3000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-warning/30 bg-warning/7 p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-warning">
              Circulating Balance
            </span>
            <Coins className="h-4 w-4 text-warning" />
          </div>
          <div className="mt-2 text-2xl font-black text-warning">
            {stats.totalBalance.toLocaleString()} <span className="text-xs font-bold">pts</span>
          </div>
          <p className="mt-1 text-[11px] text-warning">Worth ₹{stats.totalBalance.toLocaleString()} credit</p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Active Earners
            </span>
            <Award className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 text-2xl font-black text-foreground">
            {stats.activeMembers.toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">Diners with points balance</p>
        </div>

        <div className="rounded-2xl border border-success/30 bg-success/6 p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-success">
              Recent Points Issued
            </span>
            <ArrowUpRight className="h-4 w-4 text-success" />
          </div>
          <div className="mt-2 text-2xl font-black text-success">
            +{stats.recentIssued.toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-success">Earned on paid orders</p>
        </div>

        <div className="rounded-2xl border border-violet/30 bg-violet/6 p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-violet">
              Recent Redemptions
            </span>
            <ArrowDownLeft className="h-4 w-4 text-violet" />
          </div>
          <div className="mt-2 text-2xl font-black text-violet">
            -{stats.recentRedeemed.toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-violet">Redeemed for bill discounts</p>
        </div>
      </div>

      {/* Program Configuration Form */}
      <div className="rounded-2xl border border-border bg-surface shadow-xs overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-6 py-4 bg-surface-secondary">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-warning/15 text-warning shrink-0">
              <Settings2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-black text-foreground">Loyalty & Rewards Program Rules</h2>
              <p className="text-xs text-muted-foreground">
                Configure earning rate, redemption thresholds, points-to-rupee valuation and bonus perks
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-bold text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                className="h-4 w-4 rounded text-primary focus:ring-primary"
              />
              <span>Program Enabled</span>
            </label>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {savedSuccess && (
            <div className="rounded-xl bg-success/10 border border-success/30 p-3 text-xs font-bold text-success flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-success" />
              Loyalty program rules saved successfully!
            </div>
          )}

          {/* Core Earning & Redemption */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <Label className="text-xs font-bold text-foreground">Points per ₹100 Spent</Label>
              <div className="mt-1 relative">
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={form.pointsPerHundredRupees}
                  onChange={(e) =>
                    setForm({ ...form, pointsPerHundredRupees: Number(e.target.value) })
                  }
                  className="bg-surface-secondary border-border text-xs h-9 rounded-xl text-foreground pr-12 font-bold"
                />
                <span className="absolute right-3 top-2.5 text-[11px] text-muted-foreground font-bold">
                  pts
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">e.g. 5 pts = 5% rewards return</p>
            </div>

            <div>
              <Label className="text-xs font-bold text-foreground">Value per Point (₹)</Label>
              <div className="mt-1 relative">
                <Input
                  type="number"
                  min={0.1}
                  step={0.1}
                  value={form.rupeesPerPoint}
                  onChange={(e) => setForm({ ...form, rupeesPerPoint: Number(e.target.value) })}
                  className="bg-surface-secondary border-border text-xs h-9 rounded-xl text-foreground pr-8 font-bold"
                />
                <span className="absolute right-3 top-2.5 text-[11px] text-muted-foreground font-bold">
                  ₹
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">1 pt = ₹1 discount on bill</p>
            </div>

            <div>
              <Label className="text-xs font-bold text-foreground">Min Redemption Points</Label>
              <div className="mt-1 relative">
                <Input
                  type="number"
                  min={0}
                  value={form.minRedemptionPoints}
                  onChange={(e) =>
                    setForm({ ...form, minRedemptionPoints: Number(e.target.value) })
                  }
                  className="bg-surface-secondary border-border text-xs h-9 rounded-xl text-foreground pr-12 font-bold"
                />
                <span className="absolute right-3 top-2.5 text-[11px] text-muted-foreground font-bold">
                  pts
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Threshold required to redeem</p>
            </div>

            <div>
              <Label className="text-xs font-bold text-foreground">Max Points per Bill</Label>
              <div className="mt-1 relative">
                <Input
                  type="number"
                  min={0}
                  value={form.maxRedemptionPoints}
                  onChange={(e) =>
                    setForm({ ...form, maxRedemptionPoints: Number(e.target.value) })
                  }
                  className="bg-surface-secondary border-border text-xs h-9 rounded-xl text-foreground pr-12 font-bold"
                />
                <span className="absolute right-3 top-2.5 text-[11px] text-muted-foreground font-bold">
                  pts
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Cap per individual bill (0 = uncapped)</p>
            </div>
          </div>

          {/* Caps & Bonuses */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 pt-3 border-t border-border">
            <div>
              <Label className="text-xs font-bold text-foreground">Max Bill Discount Cap (%)</Label>
              <div className="mt-1 relative">
                <Input
                  type="number"
                  min={5}
                  max={100}
                  value={form.maxDiscountPercentage}
                  onChange={(e) =>
                    setForm({ ...form, maxDiscountPercentage: Number(e.target.value) })
                  }
                  className="bg-surface-secondary border-border text-xs h-9 rounded-xl text-foreground pr-8 font-bold"
                />
                <span className="absolute right-3 top-2.5 text-[11px] text-muted-foreground font-bold">
                  %
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Max % of subtotal paid by points</p>
            </div>

            <div>
              <Label className="text-xs font-bold text-foreground">Points Validity (Days)</Label>
              <div className="mt-1 relative">
                <Input
                  type="number"
                  min={30}
                  value={form.pointsExpiryDays}
                  onChange={(e) =>
                    setForm({ ...form, pointsExpiryDays: Number(e.target.value) })
                  }
                  className="bg-surface-secondary border-border text-xs h-9 rounded-xl text-foreground pr-12 font-bold"
                />
                <span className="absolute right-3 top-2.5 text-[11px] text-muted-foreground font-bold">
                  days
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Expiry window (e.g. 365 days)</p>
            </div>

            <div>
              <Label className="text-xs font-bold text-foreground flex items-center gap-1">
                <Gift className="h-3.5 w-3.5 text-violet" /> Birthday Bonus Points
              </Label>
              <div className="mt-1 relative">
                <Input
                  type="number"
                  min={0}
                  value={form.birthdayBonusPoints}
                  onChange={(e) =>
                    setForm({ ...form, birthdayBonusPoints: Number(e.target.value) })
                  }
                  className="bg-surface-secondary border-border text-xs h-9 rounded-xl text-foreground pr-12 font-bold"
                />
                <span className="absolute right-3 top-2.5 text-[11px] text-muted-foreground font-bold">
                  pts
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Credited during birthday month</p>
            </div>

            <div>
              <Label className="text-xs font-bold text-foreground flex items-center gap-1">
                <Award className="h-3.5 w-3.5 text-success" /> Welcome Enrollment Bonus
              </Label>
              <div className="mt-1 relative">
                <Input
                  type="number"
                  min={0}
                  value={form.welcomeBonusPoints}
                  onChange={(e) =>
                    setForm({ ...form, welcomeBonusPoints: Number(e.target.value) })
                  }
                  className="bg-surface-secondary border-border text-xs h-9 rounded-xl text-foreground pr-12 font-bold"
                />
                <span className="absolute right-3 top-2.5 text-[11px] text-muted-foreground font-bold">
                  pts
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Granted upon diner signup</p>
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-border">
            <Button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold px-6 shadow-xs cursor-pointer gap-1.5"
            >
              <Save className="h-4 w-4" />
              {saving ? "Saving..." : "Save Loyalty Rules"}
            </Button>
          </div>
        </form>
      </div>

      {/* Cross-Restaurant Points Ledger Table */}
      <div className="rounded-2xl border border-border bg-surface shadow-xs overflow-hidden">
        <div className="border-b border-border px-6 py-4 bg-surface-secondary flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-black text-foreground">
              Live Loyalty Points Activity Ledger ({transactions.length})
            </h3>
          </div>
          <span className="text-[11px] text-muted-foreground font-semibold">
            Real-time earn & burn audit feed
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-secondary border-b border-border text-muted-foreground font-bold uppercase text-[11px] tracking-wider">
              <tr>
                <th className="py-3 px-4">Date & Time</th>
                <th className="py-3 px-3">Diner Name & Phone</th>
                <th className="py-3 px-3">Transaction Type</th>
                <th className="py-3 px-3">Order / Reason Reference</th>
                <th className="py-3 px-4 text-right">Points Impact</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {transactions.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-14 text-center text-xs text-muted-foreground">
                    No loyalty transactions recorded yet. Points will be automatically awarded on billed orders.
                  </td>
                </tr>
              ) : (
                transactions.map((t) => (
                  <tr key={t.id} className="hover:bg-surface-elevated transition-colors">
                    <td className="py-3 px-4 text-[11px] text-muted-foreground">
                      {new Date(t.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-bold text-foreground">{t.customer?.name || "Guest"}</div>
                      <div className="text-[11px] text-muted-foreground">{t.customer?.phone}</div>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-black uppercase ${
                          t.type === "EARNED"
                            ? "bg-success/10 text-success border border-success/30"
                            : t.type === "REDEEMED"
                            ? "bg-violet/10 text-violet border border-violet/30"
                            : t.type === "BONUS"
                            ? "bg-warning/10 text-warning border border-warning/30"
                            : t.type === "REFUND_REVERSAL"
                            ? "bg-destructive/10 text-destructive border border-destructive/30"
                            : "bg-info/10 text-info border border-info/30"
                        }`}
                      >
                        {t.type}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-medium text-foreground">
                      {t.reference || "Transaction"}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <span
                        className={`font-black text-sm ${
                          t.points > 0 ? "text-success" : "text-destructive"
                        }`}
                      >
                        {t.points > 0 ? `+${t.points}` : t.points} pts
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
