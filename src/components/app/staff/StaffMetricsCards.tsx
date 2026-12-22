"use client";

import React from "react";
import { Users, Clock, CheckCircle2, ShieldCheck, AlertCircle, Building2 } from "lucide-react";

interface StaffMetricsProps {
  totalStaff: number;
  activeStaff: number;
  clockedInCount: number;
  pendingInvitesCount: number;
  openShiftsCount: number;
  outletsCount: number;
}

export function StaffMetricsCards({
  totalStaff,
  activeStaff,
  clockedInCount,
  pendingInvitesCount,
  openShiftsCount,
  outletsCount,
}: StaffMetricsProps) {
  const attendanceRate = totalStaff > 0 ? Math.round((clockedInCount / totalStaff) * 100) : 0;

  const cards = [
    {
      title: "Total Staff Roster",
      value: totalStaff,
      subtext: `${activeStaff} active • ${totalStaff - activeStaff} inactive`,
      icon: Users,
      color: "text-success bg-success/10 border-success/30",
    },
    {
      title: "Clocked In / On Duty",
      value: clockedInCount,
      subtext: `${attendanceRate}% current attendance rate`,
      icon: Clock,
      color: "text-success bg-success/10 border-success/30",
    },
    {
      title: "Active Cashier Registers",
      value: openShiftsCount,
      subtext: openShiftsCount > 0 ? "Registers balanced & live" : "No open shift registers",
      icon: CheckCircle2,
      color: "text-warning bg-warning/10 border-warning/30",
    },
    {
      title: "Pending Invitations",
      value: pendingInvitesCount,
      subtext: pendingInvitesCount > 0 ? "Awaiting employee acceptance" : "All staff onboarded",
      icon: AlertCircle,
      color: pendingInvitesCount > 0 ? "text-info bg-info/10 border-info/30" : "text-foreground bg-surface-secondary border-border",
    },
    {
      title: "Outlet Coverage",
      value: `${outletsCount} Outlets`,
      subtext: "Multi-branch permissions active",
      icon: Building2,
      color: "text-info bg-info/10 border-info/30",
    },
    {
      title: "Security & RBAC",
      value: "Enforced",
      subtext: "Server-side tenant isolation",
      icon: ShieldCheck,
      color: "text-violet bg-violet/10 border-violet/30",
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
      {cards.map((c, idx) => {
        const Icon = c.icon;
        return (
          <div
            key={idx}
            className="flex flex-col justify-between rounded-xl border border-border bg-surface p-4 shadow-xs transition hover:shadow-sm"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground truncate">{c.title}</span>
              <div className={`flex h-7 w-7 items-center justify-center rounded-lg border ${c.color}`}>
                <Icon className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3">
              <div className="text-xl font-bold tracking-tight text-foreground">{c.value}</div>
              <div className="mt-1 text-[11px] text-muted-foreground truncate">{c.subtext}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
