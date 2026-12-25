"use client";

import React from "react";
import { formatINR } from "@/lib/money";
import { 
  Handshake, 
  ShieldCheck, 
  CheckCircle2, 
  Building2, 
  Users, 
  Award, 
  FileCheck,
  TrendingUp 
} from "lucide-react";

interface FranchiseManagerViewProps {
  outlets: any[];
}

export function FranchiseManagerView({ outlets }: FranchiseManagerViewProps) {
  return (
    <div className="space-y-6">
      {/* Overview Banner */}
      <div className="border border-border bg-surface-elevated text-foreground p-6 rounded-2xl shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <Handshake className="h-5 w-5 text-success" />
          <span className="text-xs font-black uppercase tracking-widest text-success">
            Chain & Franchise Governance
          </span>
        </div>
        <h2 className="text-xl font-black">
          Head Office Quality Standards & Brand Compliance
        </h2>
        <p className="text-xs text-muted-foreground max-w-2xl leading-relaxed">
          Ensure unified customer experience across all branch locations. Manage franchisee partner compliance, enforce master recipe costing, centralize billing configurations, and track royalty contributions in real-time.
        </p>
      </div>

      {/* Franchise Standards Checklist */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="bg-surface p-4 rounded-2xl border border-border shadow-xs space-y-2">
          <div className="flex items-center gap-2 text-success">
            <CheckCircle2 className="h-5 w-5 text-success" />
            <span className="text-xs font-black">Master Menu Sync</span>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Base items, variants and modifiers locked to Head Office specifications.
          </p>
        </div>

        <div className="bg-surface p-4 rounded-2xl border border-border shadow-xs space-y-2">
          <div className="flex items-center gap-2 text-success">
            <CheckCircle2 className="h-5 w-5 text-success" />
            <span className="text-xs font-black">Recipe BOM Control</span>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Strict portion control and ingredient deduction per sales ticket.
          </p>
        </div>

        <div className="bg-surface p-4 rounded-2xl border border-border shadow-xs space-y-2">
          <div className="flex items-center gap-2 text-success">
            <CheckCircle2 className="h-5 w-5 text-success" />
            <span className="text-xs font-black">Tax & GST Invoicing</span>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Automated tax calculation, invoice series numbering and digital receipting.
          </p>
        </div>

        <div className="bg-surface p-4 rounded-2xl border border-border shadow-xs space-y-2">
          <div className="flex items-center gap-2 text-success">
            <CheckCircle2 className="h-5 w-5 text-success" />
            <span className="text-xs font-black">Audited Stock Moves</span>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Immutable movement history for inter-branch transfers and kitchen wastage.
          </p>
        </div>
      </div>

      {/* Franchise Outlets Directory */}
      <div className="bg-surface rounded-2xl border border-border overflow-hidden shadow-xs">
        <div className="p-4 border-b border-border bg-surface-secondary flex items-center justify-between">
          <div>
            <h3 className="text-sm font-black text-foreground">
              Branch Operational Profiles & Governance
            </h3>
            <p className="text-xs text-muted-foreground">
              Operating model, manager assignment, and sales contribution
            </p>
          </div>
          <span className="text-xs font-bold text-primary bg-success/15 px-3 py-1 rounded-full">
            {outlets.length} Governed Outlets
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-secondary border-b border-border text-muted-foreground uppercase text-[11px] font-black tracking-wider">
              <tr>
                <th className="py-3 px-4">Branch Location</th>
                <th className="py-3 px-4">Operating Model</th>
                <th className="py-3 px-4">Service Standards</th>
                <th className="py-3 px-4">Sales Performance</th>
                <th className="py-3 px-4">Staff Members</th>
                <th className="py-3 px-4 text-right">Brand Compliance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {outlets.map((outlet, idx) => {
                const isCompanyOwned = idx === 0;

                return (
                  <tr key={outlet.id} className="hover:bg-surface-elevated transition">
                    <td className="py-3.5 px-4">
                      <div className="font-extrabold text-foreground text-sm">{outlet.name}</div>
                      <div className="text-[11px] text-muted-foreground">{outlet.city || "City not set"}</div>
                    </td>

                    <td className="py-3.5 px-4">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase ${
                          isCompanyOwned
                            ? "bg-info/15 text-info"
                            : "bg-violet/15 text-violet"
                        }`}
                      >
                        {isCompanyOwned ? "Company Flagship" : "Franchise Partner"}
                      </span>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="text-xs font-semibold text-foreground">
                        {outlet.openingHours || "11:00 AM - 11:00 PM"}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {outlet.serviceModes || "Dine-in, Takeaway"}
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="font-black text-foreground text-sm">
                        {formatINR(outlet.revenuePaise || 0)}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {outlet.orderCount || 0} customer orders
                      </div>
                    </td>

                    <td className="py-3.5 px-4 font-bold text-foreground">
                      {outlet.staffCount || 0} assigned
                    </td>

                    <td className="py-3.5 px-4 text-right">
                      <span className="inline-flex items-center gap-1 text-[11px] font-extrabold uppercase px-2.5 py-0.5 rounded-full bg-success/15 text-success">
                        <ShieldCheck className="h-3 w-3" />
                        Verified
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
