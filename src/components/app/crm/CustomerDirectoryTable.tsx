"use client";

import React, { useState } from "react";
import {
  Search,
  Filter,
  Download,
  UserPlus,
  RefreshCw,
  Phone,
  Mail,
  Eye,
  Edit,
  CheckCircle2,
  XCircle,
  Award,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface CustomerDirectoryTableProps {
  customers: any[];
  loading: boolean;
  onRefresh: () => void;
  onSelectCustomer: (id: string) => void;
  onEditCustomer: (customer: any) => void;
  onAddCustomer: () => void;
  outlets?: { id: string; name: string }[];
}

const SEGMENTS = [
  { key: "ALL", label: "All Diners" },
  { key: "VIP", label: "VIP Guests" },
  { key: "REGULAR", label: "Regulars" },
  { key: "NEW", label: "New Diners" },
  { key: "AT_RISK", label: "At Risk" },
  { key: "CHURNED", label: "Churned" },
];

export function CustomerDirectoryTable({
  customers,
  loading,
  onRefresh,
  onSelectCustomer,
  onEditCustomer,
  onAddCustomer,
  outlets = [],
}: CustomerDirectoryTableProps) {
  const [search, setSearch] = useState("");
  const [selectedSegment, setSelectedSegment] = useState("ALL");
  const [selectedOutlet, setSelectedOutlet] = useState("");

  const filtered = customers.filter((c) => {
    // Search filter
    if (search.trim()) {
      const q = search.toLowerCase().trim();
      const matchName = c.name?.toLowerCase().includes(q);
      const matchPhone = c.phone?.toLowerCase().includes(q);
      const matchEmail = c.email?.toLowerCase().includes(q);
      const matchTags = Array.isArray(c.tags) && c.tags.some((t: string) => t.toLowerCase().includes(q));
      if (!matchName && !matchPhone && !matchEmail && !matchTags) return false;
    }

    // Segment filter
    if (selectedSegment !== "ALL" && c.segment !== selectedSegment) {
      return false;
    }

    // Outlet filter
    if (selectedOutlet && c.preferredOutletId !== selectedOutlet) {
      return false;
    }

    return true;
  });

  const handleExportCsv = () => {
    const url = `/api/customers?export=csv${selectedSegment !== "ALL" ? `&segment=${selectedSegment}` : ""}${
      selectedOutlet ? `&outletId=${selectedOutlet}` : ""
    }${search.trim() ? `&q=${encodeURIComponent(search.trim())}` : ""}`;
    window.open(url, "_blank");
  };

  const getSegmentBadgeColor = (segment: string) => {
    switch (segment) {
      case "VIP":
        return "bg-violet/15 text-violet border-violet/30";
      case "REGULAR":
        return "bg-success/15 text-success border-success/30";
      case "NEW":
        return "bg-info/15 text-info border-info/30";
      case "AT_RISK":
        return "bg-warning/15 text-warning border-warning/30";
      case "CHURNED":
        return "bg-destructive/15 text-destructive border-destructive/30";
      default:
        return "bg-surface-secondary text-foreground border-border";
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Top Filter and Controls Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        {/* Search input */}
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, phone, email, tags..."
            className="pl-9 bg-surface border-border text-xs h-9 rounded-xl text-foreground shadow-2xs"
          />
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Outlet filter */}
          {outlets.length > 0 && (
            <select
              value={selectedOutlet}
              onChange={(e) => setSelectedOutlet(e.target.value)}
              className="bg-surface-secondary border border-border text-xs h-9 rounded-xl px-3 text-foreground shadow-2xs focus:outline-hidden"
            >
              <option value="">All Outlets</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={handleExportCsv}
            className="h-9 rounded-xl border-border bg-surface-elevated text-xs font-bold text-foreground hover:bg-surface-hover shadow-2xs cursor-pointer gap-1.5"
          >
            <Download className="h-3.5 w-3.5 text-primary" /> Export CSV
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={loading}
            className="h-9 w-9 p-0 rounded-xl border-border bg-surface-elevated text-xs font-bold hover:bg-surface-hover shadow-2xs"
          >
            <RefreshCw className={`h-4 w-4 text-muted-foreground ${loading ? "animate-spin" : ""}`} />
          </Button>

          <Button
            size="sm"
            onClick={onAddCustomer}
            className="h-9 rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold px-4 shadow-xs cursor-pointer gap-1.5"
          >
            <UserPlus className="h-4 w-4" /> Add Diner
          </Button>
        </div>
      </div>

      {/* Segment Pill Selector */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
        {SEGMENTS.map((seg) => (
          <button
            key={seg.key}
            onClick={() => setSelectedSegment(seg.key)}
            className={`rounded-xl px-3.5 py-1 text-xs font-bold transition cursor-pointer border ${
              selectedSegment === seg.key
                ? "bg-surface-elevated text-foreground border-border"
                : "bg-surface text-muted-foreground border-border hover:border-border"
            }`}
          >
            {seg.label}
          </button>
        ))}
        <span className="text-xs text-muted-foreground font-medium ml-auto pl-2 whitespace-nowrap">
          Showing <b>{filtered.length}</b> of <b>{customers.length}</b> diners
        </span>
      </div>

      {/* Diners Table Card */}
      <div className="rounded-2xl border border-border bg-surface shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-secondary border-b border-border text-muted-foreground font-bold uppercase text-[11px] tracking-wider">
              <tr>
                <th className="py-3 px-4">Diner Name & Contact</th>
                <th className="py-3 px-3">Tier & Segment</th>
                <th className="py-3 px-3">Visits & Spend</th>
                <th className="py-3 px-3">Loyalty Balance</th>
                <th className="py-3 px-3">WhatsApp Consents</th>
                <th className="py-3 px-3">Tags & Preferences</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {loading && customers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-16 text-center text-xs text-muted-foreground animate-pulse">
                    Loading customer directory...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-16 text-center text-xs text-muted-foreground">
                    No diners match the selected search and segment filters.
                  </td>
                </tr>
              ) : (
                filtered.map((c) => (
                  <tr
                    key={c.id}
                    className="hover:bg-surface-elevated transition-colors group cursor-pointer"
                    onClick={() => onSelectCustomer(c.id)}
                  >
                    {/* Name & Contact */}
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary font-black text-xs">
                          {c.name ? c.name.charAt(0).toUpperCase() : "G"}
                        </div>
                        <div>
                          <div className="font-bold text-foreground group-hover:text-primary transition">
                            {c.name || "Guest Customer"}
                          </div>
                          <div className="text-[11px] text-muted-foreground font-medium flex items-center gap-2 mt-0.5">
                            <span className="flex items-center gap-0.5">
                              <Phone className="h-3 w-3" /> {c.phone}
                            </span>
                            {c.email && (
                              <span className="flex items-center gap-0.5 truncate max-w-[140px]">
                                <Mail className="h-3 w-3" /> {c.email}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Tier & Segment */}
                    <td className="py-3.5 px-3">
                      <div className="flex flex-col gap-1 items-start">
                        {c.tier && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-black uppercase border ${c.tier.color}`}
                          >
                            {c.tier.badge}
                          </span>
                        )}
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-black uppercase border ${getSegmentBadgeColor(
                            c.segment
                          )}`}
                        >
                          {c.segment}
                        </span>
                      </div>
                    </td>

                    {/* Visits & Spend */}
                    <td className="py-3.5 px-3">
                      <div className="font-black text-foreground">
                        ₹{Math.round((c.totalSpentPaise || 0) / 100).toLocaleString()}
                      </div>
                      <div className="text-[11px] text-muted-foreground font-medium">
                        {c.visitCount || 0} visits
                      </div>
                    </td>

                    {/* Loyalty Points */}
                    <td className="py-3.5 px-3">
                      <div className="flex items-center gap-1 font-black text-warning">
                        <Award className="h-3.5 w-3.5 text-warning" />
                        <span>{c.loyaltyPoints || 0} pts</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Worth ₹{c.loyaltyPoints || 0}
                      </div>
                    </td>

                    {/* WhatsApp Consents */}
                    <td className="py-3.5 px-3">
                      <div className="flex flex-col gap-1">
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                            c.whatsappOptIn === false ? "text-destructive" : "text-success"
                          }`}
                        >
                          {c.whatsappOptIn === false ? (
                            <XCircle className="h-3 w-3" />
                          ) : (
                            <CheckCircle2 className="h-3 w-3" />
                          )}
                          Bills {c.whatsappOptIn === false ? "Opt-Out" : "Enabled"}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                            c.marketingOptIn ? "text-success" : "text-muted-foreground"
                          }`}
                        >
                          {c.marketingOptIn ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : (
                            <XCircle className="h-3 w-3" />
                          )}
                          Marketing {c.marketingOptIn ? "Opt-In" : "Disabled"}
                        </span>
                      </div>
                    </td>

                    {/* Tags */}
                    <td className="py-3.5 px-3">
                      {c.tags && c.tags.length > 0 ? (
                        <div className="flex flex-wrap gap-1 max-w-[160px]">
                          {c.tags.slice(0, 2).map((t: string) => (
                            <span
                              key={t}
                              className="rounded-full bg-surface-secondary border border-border px-2 py-0.5 text-[11px] font-bold text-foreground"
                            >
                              #{t}
                            </span>
                          ))}
                          {c.tags.length > 2 && (
                            <span className="text-[11px] text-muted-foreground font-bold">
                              +{c.tags.length - 2}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-muted-foreground italic">—</span>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="py-3.5 px-4 text-right">
                      <div
                        className="inline-flex items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onSelectCustomer(c.id)}
                          className="h-8 w-8 p-0 text-muted-foreground hover:text-primary hover:bg-primary/20 rounded-lg cursor-pointer"
                          title="View Dossier"
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onEditCustomer(c)}
                          className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground hover:bg-surface-hover rounded-lg cursor-pointer"
                          title="Edit Profile"
                        >
                          <Edit className="h-4 w-4" />
                        </Button>
                      </div>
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
