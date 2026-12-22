"use client";

import React, { useState, useEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import { apiFetch } from "@/lib/api";
import { ReportsHeaderBar } from "./ReportsHeaderBar";
import { ReportsNavigationTabs, ReportsTabKey } from "./ReportsNavigationTabs";
import { OverviewTab } from "./OverviewTab";
const SalesAnalyticsTab = dynamic(() => import("./SalesAnalyticsTab").then((m) => m.SalesAnalyticsTab), { ssr: false });
const ProductAnalyticsTab = dynamic(() => import("./ProductAnalyticsTab").then((m) => m.ProductAnalyticsTab), { ssr: false });
const InventoryAnalyticsTab = dynamic(() => import("./InventoryAnalyticsTab").then((m) => m.InventoryAnalyticsTab), { ssr: false });
const FinancialAccountingTab = dynamic(() => import("./FinancialAccountingTab").then((m) => m.FinancialAccountingTab), { ssr: false });
const GstTaxReportsTab = dynamic(() => import("./GstTaxReportsTab").then((m) => m.GstTaxReportsTab), { ssr: false });
const OutletPerformanceTab = dynamic(() => import("./OutletPerformanceTab").then((m) => m.OutletPerformanceTab), { ssr: false });
const StaffAnalyticsTab = dynamic(() => import("./StaffAnalyticsTab").then((m) => m.StaffAnalyticsTab), { ssr: false });
const CustomerAnalyticsTab = dynamic(() => import("./CustomerAnalyticsTab").then((m) => m.CustomerAnalyticsTab), { ssr: false });
const AuditLogsTab = dynamic(() => import("./AuditLogsTab").then((m) => m.AuditLogsTab), { ssr: false });
const ExportCenterTab = dynamic(() => import("./ExportCenterTab").then((m) => m.ExportCenterTab), { ssr: false });
const ScheduledReportsModal = dynamic(() => import("./ScheduledReportsModal").then((m) => m.ScheduledReportsModal), { ssr: false });
import { EnterpriseReportingPayload, ReportFilters } from "@/lib/enterprise-reporting";

export function ReportsClient() {
  const [activeTab, setActiveTab] = useState<ReportsTabKey>("OVERVIEW");
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<EnterpriseReportingPayload | null>(null);
  const [scheduledModalOpen, setScheduledModalOpen] = useState(false);

  const [filters, setFilters] = useState<ReportFilters>({
    tenantId: "",
    outletId: null,
    rangePreset: "LAST_30_DAYS",
    orderType: "ALL",
    paymentMethod: "ALL",
  });

  const loadReport = useCallback(async (currentFilters: ReportFilters) => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (currentFilters.outletId) params.set("outletId", currentFilters.outletId);
      if (currentFilters.rangePreset) params.set("rangePreset", currentFilters.rangePreset);
      if (currentFilters.startDate) params.set("startDate", currentFilters.startDate);
      if (currentFilters.endDate) params.set("endDate", currentFilters.endDate);
      if (currentFilters.orderType && currentFilters.orderType !== "ALL") {
        params.set("orderType", currentFilters.orderType);
      }
      if (currentFilters.paymentMethod && currentFilters.paymentMethod !== "ALL") {
        params.set("paymentMethod", currentFilters.paymentMethod);
      }

      const res = await apiFetch(`/api/reports?${params.toString()}`).then((r) => r.json());
      if (res && res.executiveSummary) {
        setData(res);
      }
    } catch (err) {
      console.error("Failed to load enterprise reporting data:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReport(filters);
  }, [filters, loadReport]);

  const handleFilterChange = (updates: Partial<ReportFilters>) => {
    setFilters((prev) => ({ ...prev, ...updates }));
  };

  return (
    <div className="space-y-6 text-foreground">
      {/* Page Title & Scope Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">
            Enterprise Reports, Analytics & Financial Intelligence
          </h1>
          <p className="text-sm text-muted-foreground">
            Executive dashboards, sales velocity, GSTR-1 tax, inventory valuation, cash variance & audit trails
          </p>
        </div>
        {data && (
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-surface border border-border px-3.5 py-1 text-xs text-muted-foreground font-bold shadow-2xs">
              Period: {data.dateRange.label}
            </span>
          </div>
        )}
      </div>

      {/* Global Filter Bar */}
      <ReportsHeaderBar
        filters={filters}
        onFilterChange={handleFilterChange}
        outlets={data?.outlets || []}
        onRefresh={() => loadReport(filters)}
        loading={loading}
        onOpenExports={() => setActiveTab("EXPORTS")}
        onOpenSchedules={() => setScheduledModalOpen(true)}
      />

      {/* Navigation Tabs */}
      <ReportsNavigationTabs
        activeTab={activeTab}
        onTabChange={setActiveTab}
        unresolvedAlertsCount={data?.inventoryAnalytics?.lowStockCount || 0}
      />

      {/* Active Tab Panel */}
      {loading && !data ? (
        <div className="py-24 text-center text-xs text-muted-foreground animate-pulse">
          Computing enterprise analytics from authorized database records...
        </div>
      ) : data ? (
        <>
          {activeTab === "OVERVIEW" && <OverviewTab data={data} />}
          {activeTab === "SALES" && <SalesAnalyticsTab data={data} />}
          {activeTab === "PRODUCTS" && <ProductAnalyticsTab data={data} />}
          {activeTab === "INVENTORY" && <InventoryAnalyticsTab data={data} />}
          {activeTab === "FINANCIAL" && <FinancialAccountingTab data={data} />}
          {activeTab === "GST_TAX" && <GstTaxReportsTab data={data} />}
          {activeTab === "OUTLETS" && <OutletPerformanceTab data={data} />}
          {activeTab === "STAFF" && <StaffAnalyticsTab data={data} />}
          {activeTab === "CUSTOMERS" && <CustomerAnalyticsTab data={data} />}
          {activeTab === "AUDIT" && <AuditLogsTab />}
          {activeTab === "EXPORTS" && (
            <ExportCenterTab filters={filters} dateRangeLabel={data.dateRange.label} />
          )}
          {activeTab === "SCHEDULES" && (
            <div className="rounded-2xl border border-border bg-surface p-6 text-center space-y-3">
              <h3 className="text-base font-black text-foreground">Scheduled Reports & Automation</h3>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                Configure automated end-of-day sales Z-reports, weekly financial digests, and low stock alert dispatches.
              </p>
              <button
                onClick={() => setScheduledModalOpen(true)}
                className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold px-5 py-2.5 shadow-xs cursor-pointer"
              >
                Manage Scheduled Dispatches
              </button>
            </div>
          )}
        </>
      ) : null}

      {/* Scheduled Reports Modal */}
      <ScheduledReportsModal
        isOpen={scheduledModalOpen}
        onClose={() => setScheduledModalOpen(false)}
        outlets={data?.outlets || []}
      />
    </div>
  );
}
