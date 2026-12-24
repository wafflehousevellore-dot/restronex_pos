"use client";

import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Bell, Search, RefreshCw, CheckCircle2, Clock, Building2 } from "lucide-react";

export default function NotificationsAdminClient({
  initialNotifications,
  totalCount,
}: {
  initialNotifications: any[];
  totalCount: number;
}) {
  const [notifications, setNotifications] = useState(initialNotifications);
  const [searchTerm, setSearchTerm] = useState("");
  const [channelFilter, setChannelFilter] = useState("ALL");
  const [isProcessing, setIsProcessing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const filtered = notifications.filter((n) => {
    const matchesSearch =
      n.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      n.message.toLowerCase().includes(searchTerm.toLowerCase()) ||
      n.tenant.name.toLowerCase().includes(searchTerm.toLowerCase());

    const matchesChannel = channelFilter === "ALL" || n.channel === channelFilter;
    return matchesSearch && matchesChannel;
  });

  async function triggerManualEvaluation() {
    setIsProcessing(true);
    setMsg(null);
    try {
      const res = await fetch("/api/subscription/reminders", { method: "POST" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Evaluation failed");

      setMsg(`✓ Checked ${j.result?.processedCount || 0} subscriptions. Dispatched ${j.result?.remindersSent?.length || 0} new reminders.`);
      // Refresh list
      const fetchRes = await fetch("/api/platform/notifications");
      if (fetchRes.ok) {
        const fresh = await fetchRes.json();
        setNotifications(fresh.notifications);
      }
    } catch (e: any) {
      alert(e.message);
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="space-y-6 text-foreground">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-foreground">Platform Notifications &amp; Alert Center</h1>
          <p className="text-sm text-muted-foreground">
            Automated lifecycle digests, renewal reminders (7, 5, 3, 1 and 0 days before, 1 to 85 days after), and transactional alerts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {msg && (
            <span className="text-xs font-bold text-primary bg-primary/12 border border-primary/30 px-3.5 py-1.5 rounded-full">
              {msg}
            </span>
          )}
          <Button
            size="sm"
            onClick={triggerManualEvaluation}
            disabled={isProcessing}
            className="rounded-xl bg-primary text-primary-foreground px-4 py-1.5 text-xs font-bold hover:bg-primary-hover shadow-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isProcessing ? "animate-spin" : ""}`} />
            Run Lifecycle Check
          </Button>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs flex flex-wrap gap-3 items-center justify-between">
        <div className="relative flex-1 min-w-[260px]">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search by restaurant name, title, or message..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-xl border border-border bg-surface-secondary text-xs font-medium text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:border-primary focus:bg-surface-elevated transition"
          />
        </div>

        <div className="flex items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 bg-surface-secondary border border-border px-3 py-1.5 rounded-xl">
            <span className="text-muted-foreground font-semibold">Channel:</span>
            <select
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              className="bg-transparent font-bold text-foreground focus:outline-hidden"
            >
              <option value="ALL">All Channels</option>
              <option value="IN_APP">In-App Alerts</option>
              <option value="EMAIL">Email</option>
            </select>
          </div>
          <div className="text-muted-foreground font-semibold px-2">
            Showing {filtered.length} of {totalCount} total alerts
          </div>
        </div>
      </div>

      {/* Notifications List */}
      <div className="space-y-3">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-surface p-8 text-center text-xs text-muted-foreground">
            No notifications found matching your search.
          </div>
        ) : (
          filtered.map((n) => (
            <Card key={n.id} className="bg-surface border-border shadow-xs">
              <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-primary/12 p-1.5 text-primary">
                      <Bell className="h-3.5 w-3.5" />
                    </span>
                    <strong className="text-sm font-bold text-foreground">{n.title}</strong>
                    <span className="rounded-full bg-surface-secondary border border-border px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
                      {n.channel}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                        n.status === "SENT" || n.status === "DELIVERED"
                          ? "bg-success/10 text-success border-success/30"
                          : "bg-warning/10 text-warning border-warning/30"
                      }`}
                    >
                      {n.status}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground pl-7">{n.message}</p>
                </div>

                <div className="text-right sm:self-center shrink-0 pl-7 sm:pl-0">
                  <div className="text-xs font-bold text-foreground flex items-center gap-1 justify-end">
                    <Building2 className="h-3.5 w-3.5 text-primary" />
                    <span>{n.tenant.name}</span>
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {new Date(n.status === "SENT" || n.status === "DELIVERED" ? n.sentAt : n.createdAt).toLocaleString("en-IN", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
