"use client";

import { AuditLogsTab } from "@/components/app/reports/AuditLogsTab";

export default function AuditLogsPage() {
  return (
    <div className="space-y-6 text-foreground">
      <div>
        <h1 className="text-2xl font-black tracking-tight text-foreground">Security & Operational Audit Logs</h1>
        <p className="text-sm text-muted-foreground">
          Immutable, tamper-resistant audit records across orders, staff, menu pricing, inventory and configuration.
        </p>
      </div>

      <AuditLogsTab />
    </div>
  );
}
