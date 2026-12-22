"use client";

import { effectiveTaxRate } from "@/lib/tax-rate";
import React from "react";
import {
  Receipt,
  Download,
  Building2,
  ShieldCheck,
  AlertCircle,
  FileSpreadsheet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { EnterpriseReportingPayload } from "@/lib/enterprise-reporting";

interface GstTaxReportsTabProps {
  data: EnterpriseReportingPayload;
}

export function GstTaxReportsTab({ data }: GstTaxReportsTabProps) {
  const gt = data.gstTaxAnalytics;
  const ex = data.executiveSummary;

  const handleDownloadTaxReport = () => {
    const url = `/api/reports/export?type=gst_tax${
      data.filters.outletId ? `&outletId=${data.filters.outletId}` : ""
    }&rangePreset=${data.filters.rangePreset || "LAST_30_DAYS"}`;
    window.open(url, "_blank");
  };

  return (
    <div className="space-y-6">
      {/* 1. Headline GST Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="text-[11px] font-bold text-muted-foreground uppercase">Taxable Sales Revenue</div>
          <div className="text-2xl font-black text-foreground mt-1">
            ₹{Math.round(gt.taxableSalesPaise / 100).toLocaleString()}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Base net sales before GST</p>
        </div>

        <div className="rounded-2xl border border-success/30 bg-success/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-success uppercase">CGST Collected</div>
          <div className="text-2xl font-black text-success mt-1">
            ₹{Math.round(gt.cgstPaise / 100).toLocaleString()}
          </div>
          <p className="text-[11px] text-success mt-0.5">Central Goods & Services Tax</p>
        </div>

        <div className="rounded-2xl border border-success/30 bg-success/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-success uppercase">SGST Collected</div>
          <div className="text-2xl font-black text-success mt-1">
            ₹{Math.round(gt.sgstPaise / 100).toLocaleString()}
          </div>
          <p className="text-[11px] text-success mt-0.5">State Goods & Services Tax</p>
        </div>

        <div className="rounded-2xl border border-primary/30 bg-primary/12 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-primary uppercase">Total Tax Liability</div>
          <div className="text-2xl font-black text-foreground mt-1">
            ₹{Math.round(gt.totalTaxPaise / 100).toLocaleString()}
          </div>
          <p className="text-[11px] text-primary mt-0.5">Total collected for period</p>
        </div>
      </div>

      {/* 2. Outlet-wise GST Tax Matrix Table */}
      <div className="rounded-2xl border border-border bg-surface shadow-xs overflow-hidden">
        <div className="border-b border-border px-6 py-4 bg-surface-secondary flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-foreground flex items-center gap-2">
              <Receipt className="h-4 w-4 text-primary" />
              Branch & Outlet-Wise GST Tax Collection Ledger
            </h3>
            <p className="text-xs text-muted-foreground">
              GSTR-1 compliant tax snapshots recorded at time of bill generation
            </p>
          </div>

          <Button
            size="sm"
            onClick={handleDownloadTaxReport}
            className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold gap-1.5 shadow-xs cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" /> Download GSTR-1 CSV
          </Button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-secondary border-b border-border text-[11px] font-bold uppercase text-muted-foreground">
              <tr>
                <th className="py-2.5 px-4">Outlet Name</th>
                <th className="py-2.5 px-3 text-right">Taxable Net Sales</th>
                <th className="py-2.5 px-3 text-right">CGST</th>
                <th className="py-2.5 px-3 text-right">SGST</th>
                <th className="py-2.5 px-3 text-right">Total Tax Collected</th>
                <th className="py-2.5 px-4 text-center">Effective Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {gt.outletTaxSummary.map((t) => (
                <tr key={t.outletName} className="hover:bg-surface-elevated transition">
                  <td className="py-3 px-4 font-bold">{t.outletName}</td>
                  <td className="py-3 px-3 text-right font-black">
                    ₹{Math.round(t.taxablePaise / 100).toLocaleString()}
                  </td>
                  <td className="py-3 px-3 text-right font-semibold text-success">
                    ₹{Math.round(t.cgstPaise / 100).toLocaleString()}
                  </td>
                  <td className="py-3 px-3 text-right font-semibold text-success">
                    ₹{Math.round(t.sgstPaise / 100).toLocaleString()}
                  </td>
                  <td className="py-3 px-3 text-right font-black text-foreground">
                    ₹{Math.round(t.taxPaise / 100).toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-center font-bold text-[11px] text-muted-foreground">
                    {effectiveTaxRate(t)}% GST
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Statutory Compliance & Audit Note */}
      <div className="rounded-2xl border border-border bg-surface-secondary p-4 text-xs text-muted-foreground space-y-2">
        <div className="font-extrabold text-foreground flex items-center gap-1.5">
          <ShieldCheck className="h-4 w-4 text-primary" /> Indian GST Restaurant Tax Compliance Notes
        </div>
        <p className="leading-relaxed">
          • All figures are aggregated from <b>immutable invoice-level tax snapshots</b> created at POS billing. Changes to current restaurant tax settings never alter historical invoices.
        </p>
        <p className="leading-relaxed">
          • The effective rate is the tax charged divided by taxable sales, using the rates set for your restaurant. Confirm the right rate with your accountant. Download the GSTR-1 spreadsheet above for monthly accountant filing.
        </p>
      </div>
    </div>
  );
}
