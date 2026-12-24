"use client";

import { useRestaurantToday } from "@/components/app/RestaurantTimeZone";
import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
import { apiFetch, fetchOutlets } from "@/lib/api";
import { orderAudio } from "@/lib/audio-engine";
import { dispatchClientPrintJob } from "@/lib/client-print";
import { OrderMetricsCards, OrderMetrics } from "./OrderMetricsCards";
import { OrderTabsNav } from "./OrderTabsNav";
import { OrderFilterBar, OrderFilterState } from "./OrderFilterBar";
import { OrderTable, OrderRecord } from "./OrderTable";
const OrderDetailsDrawer = dynamic(
  () => import("./OrderDetailsDrawer").then((m) => m.OrderDetailsDrawer),
  { ssr: false }
);
const OrderCancelModal = dynamic(
  () => import("./OrderCancelModal").then((m) => m.OrderCancelModal),
  { ssr: false }
);
import { ShoppingBag, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { countHeldOrders } from "@/lib/held-orders";
import { useLiveRefresh } from "@/lib/live-client";
import { PhoneChips, PhoneHeader, PhoneSelect, phoneIconButton } from "@/components/app/phone/PhoneUI";
import { PhoneOrderList } from "@/components/app/phone/PhoneOrderList";

const RUNNING_STATUSES = ["OPEN", "PLACED", "PENDING", "ACCEPTED", "IN_PROGRESS", "PREPARING"];

interface OrdersClientProps {
  /** Restaurant this page was rendered for; null shows no held bills */
  tenantId: string | null;
  initialOrders?: OrderRecord[];
  initialOutlets?: Array<{ id: string; name: string }>;
}

export function OrdersClient({
  tenantId,
  initialOrders = [],
  initialOutlets = [],
}: OrdersClientProps) {
  const restaurantToday = useRestaurantToday();
  const [orders, setOrders] = useState<OrderRecord[]>(initialOrders);
  const [outlets, setOutlets] = useState<Array<{ id: string; name: string }>>(initialOutlets);
  const [isLoading, setIsLoading] = useState(initialOrders.length === 0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  /** Totals of every matching order; the list itself stops at the newest 150 */
  const [summary, setSummary] = useState<Array<{ status: string; count: number; totalPaise: number }> | null>(null);

  // Tab & Filters State
  const [activeTab, setActiveTab] = useState("ALL");
  const [phoneFiltersOpen, setPhoneFiltersOpen] = useState(false);

  // Phones open on "Running" (new, accepted and preparing together); the wide layout has no such tab.
  useEffect(() => {
    const phone = window.matchMedia("(max-width: 767px)");
    const sync = () =>
      setActiveTab((tab) => (phone.matches ? (tab === "ALL" ? "RUNNING" : tab) : tab === "RUNNING" ? "ALL" : tab));
    sync();
    phone.addEventListener("change", sync);
    return () => phone.removeEventListener("change", sync);
  }, []);

  const [filters, setFilters] = useState<OrderFilterState>({
    search: "",
    outletId: "ALL",
    source: "ALL",
    dateRange: "TODAY",
    paymentStatus: "ALL",
  });

  // Modal / Drawer State
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [cancelModalOrder, setCancelModalOrder] = useState<OrderRecord | null>(null);

  // Audio & Notification State
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [heldOrdersCount, setHeldOrdersCount] = useState(0);

  // Initialize sound settings and held orders count
  useEffect(() => {
    setSoundEnabled(orderAudio.isSoundEnabled());
  }, []);
  useEffect(() => {
    setHeldOrdersCount(countHeldOrders(tenantId, filters.outletId === "ALL" ? undefined : filters.outletId));
  }, [tenantId, filters.outletId]);

  // Fetch Outlets if not provided
  useEffect(() => {
    if (outlets.length === 0) {
      fetchOutlets()
        .then((data) => {
          if (Array.isArray(data)) {
            setOutlets(data.map((o: any) => ({ id: o.id, name: o.name })));
          }
        })
        .catch(() => {});
    }
  }, [outlets.length]);

  // The list is searched once typing pauses, not once per letter
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (filters.search === search) return;
    const timer = setTimeout(() => setSearch(filters.search), filters.search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [filters.search, search]);

  // Load Orders with current filters. Only the newest request may fill the page: a late reply can
  // belong to an earlier search or another outlet
  const { outletId, source, dateRange, paymentStatus } = filters;
  const latestLoad = useRef(0);
  const listed = useRef<{ load: unknown; ids: Set<string> }>({ load: null, ids: new Set() });
  const loadOrders = useCallback(async (isSilent = false) => {
    const load = ++latestLoad.current;
    if (!isSilent) setIsLoading(true);
    setIsRefreshing(true);

    try {
      const params = new URLSearchParams();
      if (outletId !== "ALL") params.set("outletId", outletId);
      if (source !== "ALL") params.set("channel", source);
      if (search) params.set("search", search);
      if (paymentStatus === "PAID") params.set("isPaid", "true");
      if (paymentStatus === "UNPAID") params.set("isPaid", "false");

      // Compute date boundaries
      const today = restaurantToday();
      if (dateRange === "TODAY") {
        params.set("startDate", today);
      } else if (dateRange === "YESTERDAY") {
        params.set("startDate", restaurantToday(-1));
        params.set("endDate", restaurantToday(-1));
      } else if (dateRange === "LAST_7_DAYS") {
        params.set("startDate", restaurantToday(-7));
      } else if (dateRange === "THIS_MONTH") {
        params.set("startDate", `${today.slice(0, 7)}-01`);
      }

      params.set("limit", "150");
      params.set("summary", "1");

      const res = await apiFetch(`/api/orders?${params.toString()}`);
      if (!res.ok) throw new Error(`Status ${res.status}`);
      {
        const data = await res.json();
        if (load === latestLoad.current && Array.isArray(data)) {
          setLoadFailed(false);
          const totals = res.headers.get("X-Order-Summary");
          setSummary(totals ? JSON.parse(totals) : null);
          setOrders(data);
          // The bell must also ring for an order saved by another server, which the stream does not carry
          if (listed.current.load === loadOrders) {
            const fresh = data.find((o) => !listed.current.ids.has(o.id) && o.status !== "CANCELLED" && Date.now() - new Date(o.createdAt).getTime() < 120_000);
            if (fresh) orderAudio.playNewOrderChime(fresh.id);
          }
          listed.current = { load: loadOrders, ids: new Set(data.map((o) => o.id)) };
          // If details drawer is open, keep selected order synchronized without refetching on click
          setSelectedOrder((prev) => {
            if (!prev) return prev;
            return data.find((o) => o.id === prev.id) ?? prev;
          });
        }
      }
    } catch (err) {
      console.warn("[OrdersClient] Error fetching orders:", err);
      if (load === latestLoad.current) setLoadFailed(true);
    } finally {
      if (load === latestLoad.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, [outletId, source, search, dateRange, paymentStatus, restaurantToday]);

  // Initial load & filter change reload
  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  // Real-time Order Stream via SSE (/api/kds/stream)
  useEffect(() => {
    let evtSource: EventSource | null = null;
    let retryTimeout: any = null;

    const connectSSE = () => {
      try {
        const sseUrl = `/api/kds/stream${filters.outletId !== "ALL" ? `?outletId=${filters.outletId}` : ""}`;
        evtSource = new EventSource(sseUrl);

        evtSource.addEventListener("kds_event", (e) => {
          try {
            const eventData = JSON.parse(e.data);
            if (eventData.type === "NEW_ORDER") {
              orderAudio.playNewOrderChime(eventData.orderId);
              loadOrders(true);
            } else if (
              eventData.type === "TICKET_STATUS_UPDATED" ||
              eventData.type === "ORDER_CANCELLED"
            ) {
              loadOrders(true);
            }
          } catch (parseErr) {
            console.warn("[Orders SSE] Error parsing event:", parseErr);
          }
        });

        evtSource.onerror = () => {
          evtSource?.close();
          // Auto-reconnect after 8 seconds
          retryTimeout = setTimeout(connectSSE, 8000);
        };
      } catch (err) {
        console.warn("[Orders SSE] Connection error:", err);
      }
    };

    connectSSE();

    // Fallback polling every 30 seconds
    const pollInterval = setInterval(() => {
      loadOrders(true);
    }, 30000);

    return () => {
      evtSource?.close();
      clearTimeout(retryTimeout);
      clearInterval(pollInterval);
    };
  }, [filters.outletId, loadOrders]);
  useLiveRefresh(["orders"], () => loadOrders(true));

  // Toggle Sound Notifications
  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    orderAudio.setSoundEnabled(next);
    if (next) {
      orderAudio.unlock();
      orderAudio.playActionTone();
    }
  };

  // Filter Updates
  const handleFilterChange = (updates: Partial<OrderFilterState>) => {
    setFilters((prev) => ({ ...prev, ...updates }));
  };

  const handleResetFilters = () => {
    setSearch("");
    setFilters({
      search: "",
      outletId: "ALL",
      source: "ALL",
      dateRange: "TODAY",
      paymentStatus: "ALL",
    });
  };

  // Calculate Metrics
  const metrics: OrderMetrics = useMemo(() => {
    let total = 0;
    let newCount = 0;
    let accepted = 0;
    let preparing = 0;
    let ready = 0;
    let completed = 0;
    let cancelled = 0;
    let totalValuePaise = 0;

    const groups = summary ?? orders.map((o) => ({ status: o.status, count: 1, totalPaise: o.totalPaise || 0 }));
    for (const o of groups) {
      total += o.count;
      const st = o.status;
      if (st === "OPEN" || st === "PLACED" || st === "PENDING") {
        newCount += o.count;
      } else if (st === "ACCEPTED") {
        accepted += o.count;
      } else if (st === "PREPARING" || st === "IN_PROGRESS") {
        preparing += o.count;
      } else if (st === "READY" || st === "SERVED") {
        ready += o.count;
      } else if (st === "BILLED" || st === "PAID" || st === "CLOSED" || st === "COMPLETED") {
        completed += o.count;
      } else if (st === "CANCELLED" || st === "REJECTED") {
        cancelled += o.count;
      }

      if (st !== "CANCELLED" && st !== "REJECTED") {
        totalValuePaise += o.totalPaise || 0;
      }
    }

    return {
      total,
      new: newCount,
      accepted,
      preparing,
      ready,
      completed,
      cancelled,
      totalValuePaise,
    };
  }, [orders, summary]);

  // Tab Filtering
  const filteredOrders = useMemo(() => {
    if (activeTab === "ALL") return orders;
    if (activeTab === "RUNNING") {
      return orders.filter((o) => RUNNING_STATUSES.includes(o.status));
    }
    if (activeTab === "NEW") {
      return orders.filter((o) => o.status === "OPEN" || o.status === "PLACED" || o.status === "PENDING");
    }
    if (activeTab === "ACCEPTED") {
      return orders.filter((o) => o.status === "ACCEPTED");
    }
    if (activeTab === "PREPARING") {
      return orders.filter((o) => o.status === "PREPARING" || o.status === "IN_PROGRESS");
    }
    if (activeTab === "READY") {
      return orders.filter((o) => o.status === "READY" || o.status === "SERVED");
    }
    if (activeTab === "COMPLETED") {
      return orders.filter((o) => o.status === "BILLED" || o.status === "PAID" || o.status === "CLOSED" || o.status === "COMPLETED");
    }
    if (activeTab === "CANCELLED") {
      return orders.filter((o) => o.status === "CANCELLED" || o.status === "REJECTED");
    }
    if (activeTab === "HELD") {
      // Return orders matching HELD or tagged
      return orders.filter((o) => o.status === "HELD");
    }
    return orders;
  }, [orders, activeTab]);

  // Quick Status Transition Handler
  const handleUpdateStatus = async (orderId: string, nextStatus: string, cancelReason?: string) => {
    try {
      const res = await apiFetch("/api/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          status: nextStatus,
          cancelReason,
        }),
      });

      if (res.ok) {
        orderAudio.playActionTone();
        // Optimistically update local order state
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  status: nextStatus,
                  cancelReason: cancelReason || o.cancelReason,
                }
              : o
          )
        );

        if (selectedOrder && selectedOrder.id === orderId) {
          setSelectedOrder((prev) =>
            prev
              ? {
                  ...prev,
                  status: nextStatus,
                  cancelReason: cancelReason || prev.cancelReason,
                }
              : null
          );
        }
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Failed to update order status.");
      }
    } catch {
      alert("Network error updating order status.");
    }
  };

  const handleTakePayment = async (order: OrderRecord, method: "CASH" | "UPI" | "CARD") => {
    try {
      const res = await apiFetch("/api/payments/record-offline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, method }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(data.error || "The payment could not be recorded.");
        return;
      }
      orderAudio.playActionTone();
      const paid = {
        isPaid: true,
        status: "BILLED",
        payments: [
          ...(order.payments || []),
          { id: data.paymentId, method: data.method, amountPaise: data.amountRecorded, status: "COMPLETED" },
        ],
      } as Partial<OrderRecord>;
      setOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, ...paid } : o)));
      setSelectedOrder((prev) => (prev?.id === order.id ? { ...prev, ...paid } : prev));
      if (data.printJob?.requiresClientDispatch) await dispatchClientPrintJob(data.printJob).catch(() => {});
    } catch {
      alert("Network error. Check whether the order now shows PAID before trying again.");
    }
  };

  // Reprint Bill
  const handleReprintBill = async (order: OrderRecord) => {
    try {
      const res = await apiFetch("/api/print-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.id,
          jobType: "BILL",
        }),
      });

      const data = await res.json();
      if (data.ok || data.status === "PRINTED" || data.status === "QUEUED") {
        if (data.requiresClientDispatch) {
          await dispatchClientPrintJob({
            jobId: data.jobId,
            printerType: data.printerType,
            paperWidth: data.paperWidth,
            escPosBase64: data.escPosBase64,
            textLines: data.textLines,
          });
        }
        orderAudio.playActionTone();
        alert(`Bill reprinted successfully for Order #${order.orderNumber}`);
      } else {
        alert(data.error || "Printer is offline or not configured.");
      }
    } catch {
      alert("Error triggering bill reprint.");
    }
  };

  // Print KOT
  const handlePrintKot = async (order: OrderRecord) => {
    try {
      // Build KOT lines for client thermal printer
      const lines = [
        "================================",
        "          KITCHEN ORDER TICKET   ",
        `Order: ${order.orderNumber}`,
        `Type: ${order.type} ${order.table?.number ? `• Table ${order.table.number}` : ""}`,
        `Time: ${new Date(order.createdAt).toLocaleTimeString("en-IN")}`,
        "--------------------------------",
      ];
      order.items?.forEach((it) => {
        lines.push(`${it.quantity}x ${it.name} ${it.variantName ? `(${it.variantName})` : ""}`);
        it.addons?.forEach((a) => {
          lines.push(`   + ${a.optionNameSnapshot}`);
        });
        if (it.notes) {
          lines.push(`   * Note: ${it.notes}`);
        }
      });
      lines.push("--------------------------------");
      if (order.notes) {
        lines.push(`Special: ${order.notes}`);
      }
      lines.push("================================");

      await dispatchClientPrintJob({
        jobId: `kot-${order.id}-${Date.now()}`,
        printerType: "OS_PRINT_SERVICE",
        paperWidth: "80mm",
        textLines: lines,
      });

      orderAudio.playActionTone();
    } catch {
      alert("Error printing KOT.");
    }
  };

  // Send WhatsApp Invoice
  const handleSendWhatsApp = async (order: OrderRecord) => {
    if (!order.customerPhone) {
      alert("No customer phone number recorded for this order.");
      return;
    }

    try {
      const res = await apiFetch("/api/whatsapp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.id,
          phone: order.customerPhone,
        }),
      });

      if (res.ok) {
        orderAudio.playActionTone();
        alert(`WhatsApp bill dispatched to ${order.customerPhone}`);
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "WhatsApp delivery notice: Ensure WhatsApp credentials are configured.");
      }
    } catch {
      alert("Network error dispatching WhatsApp bill.");
    }
  };

  // Export Filtered Orders to CSV
  const handleExportCsv = () => {
    if (filteredOrders.length === 0) {
      alert("No orders available to export.");
      return;
    }

    const headers = [
      "Order Number",
      "Source/Channel",
      "Service Mode",
      "Customer Name",
      "Customer Phone",
      "Table",
      "Outlet",
      "Placed At",
      "Items Count",
      "Subtotal (INR)",
      "Tax (INR)",
      "Discount (INR)",
      "Total Amount (INR)",
      "Payment Status",
      "Payment Method",
      "Order Status",
    ];

    const rows = filteredOrders.map((o) => {
      const totalItems = o.items?.reduce((s, it) => s + it.quantity, 0) || 0;
      return [
        `"${o.orderNumber}"`,
        `"${o.channel || o.type}"`,
        `"${o.serviceMode || o.type}"`,
        `"${o.customerName || "Walk-in"}"`,
        `"${o.customerPhone || ""}"`,
        `"${o.table?.number || ""}"`,
        `"${o.outlet?.name || ""}"`,
        `"${new Date(o.createdAt).toLocaleString("en-IN")}"`,
        totalItems,
        (o.subtotalPaise / 100).toFixed(2),
        (o.taxPaise / 100).toFixed(2),
        (o.discountPaise / 100).toFixed(2),
        (o.totalPaise / 100).toFixed(2),
        `"${o.isPaid ? "PAID" : "UNPAID"}"`,
        `"${o.payments?.[0]?.method || "CASH"}"`,
        `"${o.status}"`,
      ].join(",");
    });

    const csvContent = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `restronex_orders_${restaurantToday()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4 text-foreground">
      <PhoneHeader
        title="Orders"
        picker={
          outlets.length > 0 && (
            <PhoneSelect
              label="Outlet"
              value={filters.outletId}
              options={outlets.length > 1 ? [{ id: "ALL", name: "All outlets" }, ...outlets] : outlets}
              onChange={(outletId) => handleFilterChange({ outletId })}
            />
          )
        }
      >
        <button
          type="button"
          aria-label="Search and filter orders"
          aria-expanded={phoneFiltersOpen}
          className={cn(phoneIconButton, phoneFiltersOpen && "border-primary text-primary-text")}
          onClick={() => setPhoneFiltersOpen(!phoneFiltersOpen)}
        >
          <SlidersHorizontal className="h-4.5 w-4.5" />
        </button>
      </PhoneHeader>
      <PhoneChips
        label="Order status"
        active={activeTab}
        onSelect={setActiveTab}
        chips={[
          { id: "RUNNING", label: "Running", count: metrics.new + metrics.accepted + metrics.preparing },
          { id: "READY", label: "Ready", count: metrics.ready },
          { id: "COMPLETED", label: "Completed" },
          { id: "CANCELLED", label: "Cancelled" },
          { id: "ALL", label: "All" },
        ]}
      />

      {/* 1. Header with Title & Live Order Status */}
      <div className="max-md:hidden flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-black tracking-tight text-foreground flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-primary" />
            Order Management
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Enterprise unified order control terminal across POS, Dine-In, QR, and Online Aggregators.
          </p>
        </div>

        {/* Real-time Heartbeat Indicator */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-success/10 text-success border border-success/30">
            <span className="w-2 h-2 rounded-full bg-success animate-pulse" />
            Live SSE Connected
          </span>
        </div>
      </div>

      {/* 2. Operational Metrics Cards (Section 2) */}
      <div className="max-md:hidden">
        <OrderMetricsCards
          metrics={metrics}
          activeStatusFilter={activeTab}
          onSelectStatus={(st) => setActiveTab(st)}
        />
      </div>

      {/* 3. Status Tabs (Section 3) */}
      <div className="max-md:hidden">
        <OrderTabsNav
          activeTab={activeTab}
          onTabChange={(tab) => setActiveTab(tab)}
          metrics={metrics}
          heldOrdersCount={heldOrdersCount}
        />
      </div>

      {/* 4. Filter Toolbar (Section 4 & 10) */}
      <div className={cn(!phoneFiltersOpen && "max-md:hidden")}>
      <OrderFilterBar
        filters={filters}
        onFilterChange={handleFilterChange}
        onResetFilters={handleResetFilters}
        outlets={outlets}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
        onRefresh={() => loadOrders(false)}
        isRefreshing={isRefreshing}
        onExportCsv={handleExportCsv}
        totalFilteredCount={filteredOrders.length}
      />
      </div>

      {loadFailed && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-foreground"
        >
          <span>The latest orders could not be loaded. This list may be out of date.</span>
          <button
            type="button"
            onClick={() => loadOrders(false)}
            className="shrink-0 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-bold hover:bg-surface-hover"
          >
            Try again
          </button>
        </div>
      )}

      {/* 5. Main Order Table (Section 4) */}
      <div className="max-md:hidden">
        <OrderTable
          orders={filteredOrders}
          onSelectOrder={(ord) => setSelectedOrder(ord)}
          onQuickStatusChange={(orderId, next) => handleUpdateStatus(orderId, next)}
          onQuickPrint={(ord) => handleReprintBill(ord)}
          isLoading={isLoading}
        />
      </div>
      <div className="md:hidden">
        <PhoneOrderList orders={filteredOrders} onSelect={setSelectedOrder} isLoading={isLoading} />
      </div>

      {/* 6. Order Details Drawer (Section 5 & 8) */}
      <OrderDetailsDrawer
        order={selectedOrder}
        isOpen={Boolean(selectedOrder)}
        onClose={() => setSelectedOrder(null)}
        onUpdateStatus={handleUpdateStatus}
        onTakePayment={handleTakePayment}
        onRequestCancel={(ord) => setCancelModalOrder(ord)}
        onReprintBill={handleReprintBill}
        onPrintKot={handlePrintKot}
        onSendWhatsApp={handleSendWhatsApp}
      />

      {/* 7. Cancellation Confirmation Modal (Section 6) */}
      <OrderCancelModal
        order={cancelModalOrder}
        isOpen={Boolean(cancelModalOrder)}
        onClose={() => setCancelModalOrder(null)}
        onConfirmCancel={async (orderId, reason) => {
          await handleUpdateStatus(orderId, "CANCELLED", reason);
        }}
      />
    </div>
  );
}
