"use client";

import React, { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { messageStatusLabel, wasMessageSent } from "@/lib/messaging/message-status";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RefreshCw, MessageSquare, Send, CheckCircle2, AlertCircle, RotateCcw } from "lucide-react";
import { formatINR } from "@/lib/money";

export interface DeliveryLog {
  id: string;
  orderId: string;
  recipientPhone: string;
  channel: "WHATSAPP" | "SMS";
  provider: string;
  status: string;
  providerMessageId?: string | null;
  errorMessage?: string | null;
  messageBody?: string | null;
  sentAt?: string | null;
  createdAt: string;
  order?: {
    orderNumber: string;
    totalPaise: number;
  };
}

export default function MessageDeliveryLogsPanel({ outletId }: { outletId?: string }) {
  const [logs, setLogs] = useState<DeliveryLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [channelFilter, setChannelFilter] = useState<string>("ALL");
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    loadLogs();
  }, [outletId, channelFilter]);

  async function loadLogs() {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (outletId) params.set("outletId", outletId);
      if (channelFilter !== "ALL") params.set("channel", channelFilter);
      params.set("limit", "50");

      const res = await apiFetch(`/api/messages/logs?${params.toString()}`);
      const data = await res.json();
      if (res.ok && Array.isArray(data.logs)) {
        setLogs(data.logs);
      }
    } catch (e: any) {
      console.warn("Error loading message logs:", e);
    } finally {
      setLoading(false);
    }
  }

  async function handleRetry(log: DeliveryLog) {
    setRetryingId(log.id);
    setMsg(null);
    try {
      const res = await apiFetch("/api/messages/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: log.orderId, channel: log.channel }),
      });
      const data = await res.json();
      if (res.ok) {
        const sent = log.channel === "WHATSAPP" ? data.whatsapp : data.sms;
        setMsg(
          wasMessageSent(sent?.status, sent?.provider)
            ? { type: "success", text: `${log.channel} bill sent again.` }
            : { type: "error", text: sent?.error || `The ${log.channel} bill was not sent.` }
        );
        await loadLogs();
      } else {
        setMsg({ type: "error", text: data.error || "Retry failed." });
      }
    } catch (err: any) {
      setMsg({ type: "error", text: err.message || "Retry failed." });
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <Card className="rounded-2xl border border-border bg-surface shadow-xs">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-black text-foreground">
              Customer Message Delivery Logs
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Real-time audit trail and delivery tracking for all customer WhatsApp and SMS receipts.
            </CardDescription>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex bg-surface-secondary p-0.5 rounded-xl border border-border text-xs font-bold">
              {["ALL", "WHATSAPP", "SMS"].map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannelFilter(ch)}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                    channelFilter === ch
                      ? "bg-surface text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={loadLogs}
              disabled={loading}
              className="p-2 rounded-xl border border-border bg-surface-elevated hover:bg-surface-hover text-muted-foreground hover:text-foreground transition cursor-pointer disabled:opacity-50"
              title="Refresh Logs"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {msg && (
          <div
            className={`p-3 rounded-2xl text-xs font-bold border ${
              msg.type === "success"
                ? "bg-success/12 border-border text-success"
                : "bg-destructive/10 border-destructive/30 text-destructive"
            }`}
          >
            {msg.text}
          </div>
        )}

        {logs.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground text-xs">
            {loading ? "Loading delivery logs..." : "No message delivery logs recorded yet."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground font-bold">
                <tr>
                  <th className="py-2.5 px-3">Date &amp; Time</th>
                  <th className="py-2.5 px-3">Order</th>
                  <th className="py-2.5 px-3">Channel</th>
                  <th className="py-2.5 px-3">Recipient</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {logs.map((log) => {
                  const dateStr = new Date(log.createdAt).toLocaleString("en-IN", {
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  });

                  const isSuccess = wasMessageSent(log.status, log.provider);
                  const isFailed = log.status === "FAILED";

                  return (
                    <tr key={log.id} className="hover:bg-surface-elevated transition">
                      <td className="py-3 px-3 text-muted-foreground whitespace-nowrap font-mono text-[11px]">
                        {dateStr}
                      </td>
                      <td className="py-3 px-3 font-bold text-foreground whitespace-nowrap">
                        {log.order?.orderNumber || log.orderId.slice(-6)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            log.channel === "WHATSAPP"
                              ? "bg-primary/12 text-primary"
                              : "bg-info/10 text-info"
                          }`}
                        >
                          {log.channel === "WHATSAPP" ? (
                            <MessageSquare className="h-3 w-3" />
                          ) : (
                            <Send className="h-3 w-3" />
                          )}
                          <span>{log.channel}</span>
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono text-foreground whitespace-nowrap">
                        {log.recipientPhone}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            isSuccess
                              ? "bg-primary/12 text-primary"
                              : isFailed
                              ? "bg-destructive/10 text-destructive"
                              : "bg-surface-secondary text-muted-foreground"
                          }`}
                        >
                          {isSuccess ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : isFailed ? (
                            <AlertCircle className="h-3 w-3" />
                          ) : null}
                          <span>{messageStatusLabel(log.status, log.provider)}</span>
                        </span>
                        {log.errorMessage && (
                          <div className="text-[11px] text-destructive max-w-xs truncate mt-0.5">
                            {log.errorMessage}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        {isFailed && (
                          <button
                            type="button"
                            onClick={() => handleRetry(log)}
                            disabled={retryingId === log.id}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-primary hover:underline cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className={`h-3 w-3 ${retryingId === log.id ? "animate-spin" : ""}`} />
                            <span>{retryingId === log.id ? "Retrying..." : "Retry"}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
