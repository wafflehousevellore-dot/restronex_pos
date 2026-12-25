"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Users,
  Sparkles,
  Star,
  MessageSquare,
  BarChart3,
  CreditCard,
  Calendar,
  Award,
  ExternalLink,
  Send,
  Mail,
  PieChart,
  Clock,
  FileCheck,
  TrendingUp,
  Building2,
  QrCode,
  Coins,
  ShieldAlert,
  Table2,
  ChefHat,
  FileText,
  Wallet,
  Plug,
  Smartphone,
  Box,
  ShoppingCart,
  ArrowDownUp,
  Printer,
  Receipt,
  Bell,
  ShieldCheck,
  Database,
  Cpu,
  Scale,
  Mic,
  Brain,
  Car,
  Tag,
  Globe,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  Search,
  Filter,
  ArrowRight,
  Settings,
  RefreshCw,
  PowerOff,
  Lock,
} from "lucide-react";

const ICON_MAP: Record<string, any> = {
  Users,
  Sparkles,
  Star,
  MessageSquare,
  BarChart3,
  CreditCard,
  Calendar,
  Award,
  ExternalLink,
  Send,
  Mail,
  PieChart,
  Clock,
  FileCheck,
  TrendingUp,
  Building2,
  QrCode,
  Coins,
  ShieldAlert,
  Table2,
  ChefHat,
  FileText,
  Wallet,
  Plug,
  Smartphone,
  Box,
  ShoppingCart,
  ArrowDownUp,
  Printer,
  Receipt,
  Bell,
  ShieldCheck,
  Database,
  Cpu,
  Scale,
  Mic,
  Brain,
  Car,
  Tag,
  Globe,
  FileSpreadsheet,
};

/** The catalogue calls the top level SCALE; the plan on sale is called Business. */
const tierLabel = (tier: string) => (tier === "SCALE" ? "BUSINESS" : tier);

interface MarketplaceServiceDTO {
  id: string;
  name: string;
  category: "crm" | "analytics" | "service" | "operations";
  description: string;
  iconName: string;
  badge?: string | null;
  implementationStatus: "OPERATIONAL" | "CONFIG_REQUIRED" | "PLANNED";
  requiredPlanTier: "STARTER" | "GROWTH" | "SCALE";
  targetRoute?: string | null;
  configRoute?: string | null;
  isCoreDefault: boolean;
  lifecycleStatus: string;
  isRestricted: boolean;
  activatedAt?: string | null;
  applicableOutletId?: string | null;
}

interface MarketplaceApiResponse {
  services: MarketplaceServiceDTO[];
  totalCount: number;
  planTier: "STARTER" | "GROWTH" | "SCALE";
  planName: string;
  activeAddonsCount: number;
  allowedAddonsLimit: number;
  isOwnerOrManager: boolean;
  tenantId: string;
}

export default function MarketplaceClient() {
  const [data, setData] = useState<MarketplaceApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [deactivatingId, setDeactivatingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [selectedStatus, setSelectedStatus] = useState<string>("ALL");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const loadCatalog = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiFetch("/api/marketplace");
      if (res.ok) {
        const json = await res.json();
        setData(json);
      } else {
        const err = await res.json().catch(() => ({}));
        setFeedback({ type: "error", message: err.error || "Failed to load marketplace data" });
      }
    } catch {
      setFeedback({ type: "error", message: "Network connection error" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  async function handleActivate(serviceId: string) {
    setActivatingId(serviceId);
    setFeedback(null);
    try {
      const res = await apiFetch("/api/marketplace/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serviceId }),
      });
      const result = await res.json();
      if (res.ok) {
        setFeedback({ type: "success", message: result.message || "Service activated successfully!" });
        await loadCatalog();
      } else {
        setFeedback({ type: "error", message: result.error || "Failed to activate service" });
      }
    } catch {
      setFeedback({ type: "error", message: "Failed to connect to marketplace server" });
    } finally {
      setActivatingId(null);
    }
  }

  async function handleDeactivate(serviceId: string) {
    if (!confirm("Are you sure you want to deactivate this add-on module?")) return;
    setDeactivatingId(serviceId);
    setFeedback(null);
    try {
      const res = await apiFetch("/api/marketplace/deactivate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serviceId }),
      });
      const result = await res.json();
      if (res.ok) {
        setFeedback({ type: "success", message: result.message || "Service deactivated successfully." });
        await loadCatalog();
      } else {
        setFeedback({ type: "error", message: result.error || "Failed to deactivate service" });
      }
    } catch {
      setFeedback({ type: "error", message: "Failed to deactivate service" });
    } finally {
      setDeactivatingId(null);
    }
  }

  const services = data?.services;

  // Filter and search catalog items
  const filteredServices = useMemo(() => {
    if (!services) return [];
    return services.filter((svc) => {
      // Category filter
      if (selectedCategory !== "ALL" && svc.category !== selectedCategory) {
        return false;
      }
      // Status filter
      if (selectedStatus === "ACTIVE" && svc.lifecycleStatus !== "ACTIVE") return false;
      if (selectedStatus === "CONFIG_REQUIRED" && svc.lifecycleStatus !== "CONFIGURATION_REQUIRED") return false;
      if (selectedStatus === "AVAILABLE" && svc.lifecycleStatus !== "AVAILABLE") return false;
      if (selectedStatus === "PLANNED" && svc.lifecycleStatus !== "PLANNED") return false;

      // Text search
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchName = svc.name.toLowerCase().includes(q);
        const matchDesc = svc.description.toLowerCase().includes(q);
        const matchCat = svc.category.toLowerCase().includes(q);
        const matchBadge = svc.badge?.toLowerCase().includes(q);
        if (!matchName && !matchDesc && !matchCat && !matchBadge) {
          return false;
        }
      }
      return true;
    });
  }, [services, selectedCategory, selectedStatus, search]);

  // Counts for pills
  const counts = useMemo(() => {
    if (!services) return { all: 0, active: 0, config: 0, available: 0, planned: 0 };
    return {
      all: services.length,
      active: services.filter((s) => s.lifecycleStatus === "ACTIVE").length,
      config: services.filter((s) => s.lifecycleStatus === "CONFIGURATION_REQUIRED").length,
      available: services.filter((s) => s.lifecycleStatus === "AVAILABLE").length,
      planned: services.filter((s) => s.lifecycleStatus === "PLANNED").length,
    };
  }, [services]);

  return (
    <div className="space-y-6 text-foreground">
      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-primary/12 text-primary border border-border mb-2">
            <Plug className="h-3.5 w-3.5 text-primary" />
            <span>Centralized Restaurant Module Activation Engine</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-black tracking-tight text-foreground">
            RestroNex Marketplace &amp; Add-on Hub
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Activate POS extensions, automated marketing, hardware drivers, and analytics modules in real time.
          </p>
        </div>

        {data && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="rounded-xl bg-surface border border-border p-3 shadow-2xs text-right">
              <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Subscription Tier
              </div>
              <div className="flex items-center gap-1.5 justify-end mt-0.5">
                <span className="text-sm font-black text-foreground">{data.planName}</span>
                <span className="rounded-full bg-primary/12 border border-primary/30 px-2 py-0.5 text-[11px] font-bold text-primary">
                  {tierLabel(data.planTier)}
                </span>
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                {data.planTier === "SCALE"
                  ? "All 40+ modules included"
                  : data.planTier === "GROWTH"
                  ? `${data.activeAddonsCount} of ${data.allowedAddonsLimit} add-ons active`
                  : "Base POS • Upgrade for add-ons"}
              </div>
            </div>

            <Link
              href="/app/subscription"
              className="rounded-xl border border-border bg-surface-elevated hover:bg-surface-hover px-4 py-2 text-xs font-bold text-primary shadow-2xs transition"
            >
              Manage Plan →
            </Link>
          </div>
        )}
      </div>

      {/* Alert / Notification Feedback */}
      {feedback && (
        <div
          className={`rounded-xl p-4 text-xs font-semibold flex items-center justify-between border ${
            feedback.type === "success"
              ? "bg-success/12 border-success/30 text-success"
              : "bg-destructive/10 border-destructive/30 text-destructive"
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button onClick={() => setFeedback(null)} className="hover:opacity-75 font-bold">
            Dismiss
          </button>
        </div>
      )}

      {/* Search & Category Filter Controls */}
      <Card className="bg-surface border-border shadow-xs">
        <CardContent className="pt-5 pb-5 space-y-4">
          <div className="flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search services by name, category, or capability (e.g. KDS, Loyalty, Thermal, UPI, QR Menus)..."
                className="pl-10 bg-surface-secondary border-border text-sm text-foreground rounded-xl focus:bg-surface-elevated"
              />
            </div>

            {/* Category Filter Pills */}
            <div className="flex flex-wrap gap-1.5 items-center">
              {[
                { id: "ALL", label: "All Categories" },
                { id: "crm", label: "CRM & Loyalty" },
                { id: "analytics", label: "Analytics" },
                { id: "service", label: "Service & KDS" },
                { id: "operations", label: "Operations" },
              ].map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedCategory(c.id)}
                  className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                    selectedCategory === c.id
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "bg-surface-secondary text-muted-foreground hover:bg-primary/20 hover:text-foreground border border-border"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          {/* Status Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
            <div className="flex flex-wrap gap-2 text-xs">
              <button
                onClick={() => setSelectedStatus("ALL")}
                className={`font-semibold px-2.5 py-1 rounded-md transition ${
                  selectedStatus === "ALL"
                    ? "bg-primary/12 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                All ({counts.all})
              </button>
              <button
                onClick={() => setSelectedStatus("ACTIVE")}
                className={`font-semibold px-2.5 py-1 rounded-md transition ${
                  selectedStatus === "ACTIVE"
                    ? "bg-primary/12 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Active ({counts.active})
              </button>
              <button
                onClick={() => setSelectedStatus("CONFIG_REQUIRED")}
                className={`font-semibold px-2.5 py-1 rounded-md transition ${
                  selectedStatus === "CONFIG_REQUIRED"
                    ? "bg-warning/15 text-warning"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Requires Setup ({counts.config})
              </button>
              <button
                onClick={() => setSelectedStatus("AVAILABLE")}
                className={`font-semibold px-2.5 py-1 rounded-md transition ${
                  selectedStatus === "AVAILABLE"
                    ? "bg-primary/12 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Available to Add ({counts.available})
              </button>
              <button
                onClick={() => setSelectedStatus("PLANNED")}
                className={`font-semibold px-2.5 py-1 rounded-md transition ${
                  selectedStatus === "PLANNED"
                    ? "bg-surface-secondary text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Roadmap / Planned ({counts.planned})
              </button>
            </div>

            <button
              onClick={loadCatalog}
              title="Refresh Catalog"
              className="p-1.5 rounded-lg border border-border bg-surface-elevated text-muted-foreground hover:text-foreground hover:bg-surface-hover transition"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </CardContent>
      </Card>

      {/* Services Grid */}
      {loading && !data ? (
        <div className="py-24 text-center text-sm text-muted-foreground border border-dashed border-border rounded-2xl bg-surface">
          <RefreshCw className="h-6 w-6 animate-spin mx-auto text-primary mb-2" />
          Loading verified marketplace services...
        </div>
      ) : filteredServices.length === 0 ? (
        <div className="py-20 text-center text-sm text-muted-foreground border border-dashed border-border rounded-2xl bg-surface">
          No services matching your search criteria. Try adjusting the category or search keywords.
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredServices.map((svc) => {
            const IconComponent = ICON_MAP[svc.iconName] || Plug;
            const isActivating = activatingId === svc.id;
            const isDeactivating = deactivatingId === svc.id;

            return (
              <div
                key={svc.id}
                className={`rounded-2xl border bg-surface p-5 flex flex-col justify-between shadow-2xs hover:shadow-xs transition relative ${
                  svc.lifecycleStatus === "ACTIVE"
                    ? "border-success/30 ring-1 ring-success/30"
                    : svc.lifecycleStatus === "CONFIGURATION_REQUIRED"
                    ? "border-warning/30"
                    : svc.lifecycleStatus === "PLANNED"
                    ? "border-dashed border-border bg-surface-secondary"
                    : "border-border"
                }`}
              >
                <div>
                  {/* Top Bar: Icon, Category & Badges */}
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div
                      className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 border ${
                        svc.lifecycleStatus === "ACTIVE"
                          ? "bg-success/12 border-success/30 text-success"
                          : svc.lifecycleStatus === "CONFIGURATION_REQUIRED"
                          ? "bg-warning/10 border-warning/30 text-warning"
                          : svc.lifecycleStatus === "PLANNED"
                          ? "bg-surface-secondary border-border text-muted-foreground"
                          : "bg-surface-secondary border-border text-foreground"
                      }`}
                    >
                      <IconComponent className="h-5 w-5" />
                    </div>

                    <div className="flex flex-col items-end gap-1">
                      {svc.lifecycleStatus === "ACTIVE" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-success/12 border border-success/30 px-2.5 py-0.5 text-[11px] font-bold text-success">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>ACTIVE</span>
                        </span>
                      ) : svc.lifecycleStatus === "CONFIGURATION_REQUIRED" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-warning/10 border border-warning/30 px-2.5 py-0.5 text-[11px] font-bold text-warning">
                          <Settings className="h-3 w-3" />
                          <span>SETUP REQUIRED</span>
                        </span>
                      ) : svc.lifecycleStatus === "PLANNED" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-surface-secondary border border-border px-2.5 py-0.5 text-[11px] font-bold text-muted-foreground">
                          <span>ROADMAP</span>
                        </span>
                      ) : svc.isRestricted ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 border border-destructive/30 px-2.5 py-0.5 text-[11px] font-bold text-destructive">
                          <Lock className="h-3 w-3" />
                          <span>{tierLabel(svc.requiredPlanTier)} PLAN</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-surface-secondary border border-border px-2.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
                          AVAILABLE
                        </span>
                      )}

                      {svc.badge && (
                        <span className="text-[11px] font-semibold text-muted-foreground">
                          {svc.badge}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Title & Description */}
                  <h3 className="text-base font-bold text-foreground tracking-tight">{svc.name}</h3>
                  <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed line-clamp-3">
                    {svc.description}
                  </p>
                </div>

                {/* Bottom Actions */}
                <div className="pt-4 mt-4 border-t border-border flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    {svc.category}
                  </span>

                  <div className="flex items-center gap-2">
                    {/* Active State Actions */}
                    {svc.lifecycleStatus === "ACTIVE" && (
                      <>
                        {!svc.isCoreDefault && (
                          <button
                            onClick={() => handleDeactivate(svc.id)}
                            disabled={isDeactivating}
                            title="Deactivate Add-on"
                            className="p-2 rounded-xl text-muted-foreground hover:text-destructive hover:bg-destructive/18 transition border border-border"
                          >
                            <PowerOff className="h-3.5 w-3.5" />
                          </button>
                        )}

                        {svc.targetRoute && (
                          <Link
                            href={svc.targetRoute}
                            className="rounded-xl bg-primary hover:bg-primary-hover px-3.5 py-1.5 text-xs font-bold text-primary-foreground shadow-2xs transition flex items-center gap-1"
                          >
                            <span>Open</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        )}
                      </>
                    )}

                    {/* Setup Required State Actions */}
                    {svc.lifecycleStatus === "CONFIGURATION_REQUIRED" && (
                      <Link
                        href={svc.configRoute || svc.targetRoute || "/app/settings"}
                        className="rounded-xl bg-warning hover:bg-warning/85 px-3.5 py-1.5 text-xs font-bold text-warning-foreground shadow-2xs transition flex items-center gap-1"
                      >
                        <Settings className="h-3.5 w-3.5" />
                        <span>Setup →</span>
                      </Link>
                    )}

                    {/* Available State Action */}
                    {svc.lifecycleStatus === "AVAILABLE" && (
                      <button
                        onClick={() => handleActivate(svc.id)}
                        disabled={isActivating}
                        className="rounded-xl bg-surface-elevated hover:bg-primary/20 hover:text-primary border border-border px-4 py-1.5 text-xs font-bold text-foreground shadow-2xs transition disabled:opacity-50 flex items-center gap-1"
                      >
                        {isActivating ? (
                          <>
                            <RefreshCw className="h-3 w-3 animate-spin" />
                            <span>Adding...</span>
                          </>
                        ) : (
                          <span>+ Add</span>
                        )}
                      </button>
                    )}

                    {/* Restricted State Action */}
                    {svc.lifecycleStatus === "RESTRICTED" && (
                      <Link
                        href="/app/subscription"
                        className="rounded-xl bg-surface-elevated hover:bg-primary/20 border border-border px-3 py-1.5 text-xs font-semibold text-primary transition flex items-center gap-1"
                      >
                        <Lock className="h-3 w-3" />
                        <span>Upgrade</span>
                      </Link>
                    )}

                    {/* Planned State Action */}
                    {svc.lifecycleStatus === "PLANNED" && (
                      <button
                        onClick={() =>
                          alert(`Thank you for your interest in ${svc.name}! Our engineering team has logged your interest for early beta access.`)
                        }
                        className="rounded-xl bg-surface-elevated hover:bg-surface-hover border border-border px-3 py-1.5 text-xs font-semibold text-foreground transition"
                      >
                        Notify Me
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Info Callout */}
      <Card className="bg-surface border-border">
        <CardContent className="pt-5 pb-5 text-xs text-muted-foreground leading-relaxed flex flex-col md:flex-row items-center justify-between gap-4">
          <div>
            <strong className="text-foreground">RestroNex Module Entitlement Policy:</strong> Core POS, floor tables, day-end reconciliation, and basic reporting are active by default on all plans. Growth tier grants any 5 advanced add-ons free. Business tier unlocks all 40+ POS add-ons with zero individual connector fees.
          </div>
          <Link
            href="/app/subscription"
            className="rounded-xl bg-primary/12 text-primary border border-border px-4 py-1.5 font-bold hover:bg-primary hover:text-foreground transition whitespace-nowrap"
          >
            Review Subscription Plan →
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
