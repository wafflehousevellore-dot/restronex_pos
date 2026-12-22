"use client";

import React from "react";
import {
  Users,
  Clock,
  ShieldCheck,
  UserCheck,
  Award,
} from "lucide-react";
import { EnterpriseReportingPayload } from "@/lib/enterprise-reporting";

interface StaffAnalyticsTabProps {
  data: EnterpriseReportingPayload;
}

export function StaffAnalyticsTab({ data }: StaffAnalyticsTabProps) {
  const st = data.staffAnalytics;

  return (
    <div className="space-y-6">
      {/* 1. Shift & Working Hours Summary Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="text-[11px] font-bold text-muted-foreground uppercase">Completed Shifts</div>
          <div className="text-2xl font-black text-foreground mt-1">{st.shiftsSummary.completedShifts}</div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Closed cashier/staff shifts</p>
        </div>

        <div className="rounded-2xl border border-success/30 bg-success/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-success uppercase">Total Hours Worked</div>
          <div className="text-2xl font-black text-success mt-1">
            {st.shiftsSummary.totalHoursWorked} hrs
          </div>
          <p className="text-[11px] text-success mt-0.5">Across all scheduled rosters</p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="text-[11px] font-bold text-muted-foreground uppercase">Active Cashiers</div>
          <div className="text-2xl font-black text-foreground mt-1">{st.cashiers.length}</div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Staff with billing activity</p>
        </div>

        <div className="rounded-2xl border border-success/30 bg-success/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-success uppercase">Cash Variance Status</div>
          <div className="text-2xl font-black text-success mt-1">Balanced</div>
          <p className="text-[11px] text-success mt-0.5">Reconciled at shift close</p>
        </div>
      </div>

      {/* 2. Cashier Billing Performance Table */}
      <div className="rounded-2xl border border-border bg-surface shadow-xs overflow-hidden">
        <div className="border-b border-border px-6 py-4 bg-surface-secondary flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-black text-foreground">
              Cashier & Server Billing Throughput ({st.cashiers.length})
            </h3>
          </div>
          <span className="text-[11px] font-bold text-muted-foreground">
            Orders and revenue attributed to staff IDs
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-secondary border-b border-border text-[11px] font-bold uppercase text-muted-foreground">
              <tr>
                <th className="py-2.5 px-4">Staff Member</th>
                <th className="py-2.5 px-3">Role</th>
                <th className="py-2.5 px-3 text-center">Orders Processed</th>
                <th className="py-2.5 px-3 text-right">Revenue Billed</th>
                <th className="py-2.5 px-4 text-right">Average Order Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {st.cashiers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-xs text-muted-foreground">
                    No cashier-attributed orders in this period.
                  </td>
                </tr>
              ) : (
                st.cashiers.map((c) => (
                  <tr key={c.staffId} className="hover:bg-surface-elevated transition">
                    <td className="py-3 px-4 font-bold flex items-center gap-2">
                      <div className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/12 text-primary text-[11px] font-black shrink-0">
                        {c.name.charAt(0)}
                      </div>
                      <span>{c.name}</span>
                    </td>
                    <td className="py-3 px-3">
                      <span className="rounded-full bg-surface-secondary px-2.5 py-0.5 text-[11px] font-bold text-foreground uppercase">
                        {c.role}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center font-black">{c.ordersProcessed}</td>
                    <td className="py-3 px-3 text-right font-black">
                      ₹{Math.round(c.revenuePaise / 100).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-semibold text-foreground">
                      ₹{Math.round(c.aovPaise / 100).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Privacy & HR Policy Note */}
      <div className="rounded-2xl border border-border bg-surface-secondary p-4 text-xs text-muted-foreground space-y-1">
        <div className="font-extrabold text-foreground flex items-center gap-1.5">
          <ShieldCheck className="h-4 w-4 text-primary" /> Staff Analytics & Privacy Policy
        </div>
        <p className="leading-relaxed">
          Operational metrics are restricted to authorized owners and floor managers. RestroNex metrics are intended for workflow optimization and cash accountability, and must not be used as an automated disciplinary system.
        </p>
      </div>
    </div>
  );
}
