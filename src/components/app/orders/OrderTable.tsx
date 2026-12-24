"use client";

import React, { useState } from "react";
import { formatINR } from "@/lib/money";
import {
  Clock,
  Printer,
  ChevronRight,
  ExternalLink,
  Utensils,
  Smartphone,
  Globe,
  Receipt,
  User,
  MapPin,
  Check,
  Play,
  CheckCircle2,
  AlertTriangle,
  ArrowUpDown,
} from "lucide-react";

export interface OrderRecord {
  id: string;
  orderNumber: string;
  tenantId: string;
  outletId: string;
  type: string;
  status: string;
  serviceMode?: string;
  tableId?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  subtotalPaise: number;
  taxPaise: number;
  discountPaise: number;
  serviceChargePaise?: number;
  totalPaise: number;
  notes?: string | null;
  kotStatus?: string;
  isPaid: boolean;
  paidAt?: string | null;
  billClosedAt?: string | null;
  aggregatorOrderId?: string | null;
  aggregatorStatus?: string | null;
  channel?: string | null;
  cancelReason?: string | null;
  createdAt: string;
  items?: Array<{
    id: string;
    name: string;
    quantity: number;
    unitPricePaise: number;
    totalPaise: number;
    variantName?: string | null;
    modifiersJson?: string | null;
    notes?: string | null;
    addons?: Array<{
      id: string;
      groupNameSnapshot: string;
      optionNameSnapshot: string;
      pricePaiseSnapshot: number;
    }>;
  }>;
  payments?: Array<{
    id: string;
    method: string;
    amountPaise: number;
    refundedPaise?: number;
    status: string;
    reference?: string | null;
  }>;
  table?: {
    id: string;
    number: string;
    area?: string | null;
  } | null;
  outlet?: {
    id: string;
    name: string;
    city?: string | null;
  } | null;
  aggregatorReference?: {
    provider: string;
    providerOrderId: string;
    displayOrderId?: string | null;
    riderName?: string | null;
    riderPhone?: string | null;
    riderStatus?: string | null;
    orderStatus?: string;
  } | null;
  invoice?: {
    id: string;
    invoiceNumber: string;
    publicToken?: string | null;
    fileUrl?: string | null;
  } | null;
  timeline?: Array<{
    id: string;
    action: string;
    userId?: string | null;
    metadataJson?: string | null;
    createdAt: string;
  }>;
}

interface OrderTableProps {
  orders: OrderRecord[];
  onSelectOrder: (order: OrderRecord) => void;
  onQuickStatusChange: (orderId: string, nextStatus: string) => void;
  onQuickPrint: (order: OrderRecord) => void;
  isLoading: boolean;
}

export function OrderTable({
  orders,
  onSelectOrder,
  onQuickStatusChange,
  onQuickPrint,
  isLoading,
}: OrderTableProps) {
  const [sortField, setSortField] = useState<"createdAt" | "totalPaise" | "status">("createdAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  const handleSort = (field: "createdAt" | "totalPaise" | "status") => {
    if (sortField === field) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortOrder("desc");
    }
  };

  const sortedOrders = [...orders].sort((a, b) => {
    if (sortField === "createdAt") {
      const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      return sortOrder === "asc" ? diff : -diff;
    }
    if (sortField === "totalPaise") {
      return sortOrder === "asc" ? a.totalPaise - b.totalPaise : b.totalPaise - a.totalPaise;
    }
    if (sortField === "status") {
      return sortOrder === "asc"
        ? a.status.localeCompare(b.status)
        : b.status.localeCompare(a.status);
    }
    return 0;
  });

  const totalPages = Math.max(1, Math.ceil(sortedOrders.length / pageSize));
  const paginatedOrders = sortedOrders.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Helper for source icon & badge
  const getSourceBadge = (order: OrderRecord) => {
    const raw = (order.channel || order.type || "").toUpperCase();
    if (raw.includes("SWIGGY") || order.aggregatorOrderId?.startsWith("SWG")) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-warning/15 text-warning border border-warning/25">
          <Utensils className="w-2.5 h-2.5" />
          Swiggy {order.aggregatorReference?.displayOrderId ? `#${order.aggregatorReference.displayOrderId}` : ""}
        </span>
      );
    }
    if (raw.includes("ZOMATO") || order.aggregatorOrderId?.startsWith("ZOM")) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-destructive/15 text-destructive border border-destructive/25">
          <Utensils className="w-2.5 h-2.5" />
          Zomato {order.aggregatorReference?.displayOrderId ? `#${order.aggregatorReference.displayOrderId}` : ""}
        </span>
      );
    }
    if (raw.includes("QR") || order.type === "QR") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-info/15 text-info border border-info/25">
          <Smartphone className="w-2.5 h-2.5" />
          QR Table {order.table?.number || ""}
        </span>
      );
    }
    if (raw.includes("ONLINE") || raw.includes("WEBSITE")) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-info/15 text-info border border-info/25">
          <Globe className="w-2.5 h-2.5" />
          Website
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-surface-secondary text-foreground border border-border">
        <Receipt className="w-2.5 h-2.5" />
        POS {order.type === "DINE_IN" ? "• Dine In" : order.type === "TAKEAWAY" ? "• Takeaway" : "• Delivery"}
      </span>
    );
  };

  // Helper for status badge
  const getStatusBadge = (status: string) => {
    switch (status) {
      case "OPEN":
      case "PLACED":
      case "PENDING":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-warning/15 text-warning border border-warning/25">
            <span className="w-1.5 h-1.5 rounded-full bg-warning animate-pulse" />
            New Order
          </span>
        );
      case "ACCEPTED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-info/15 text-info border border-info/25">
            <Clock className="w-3 h-3" />
            Accepted
          </span>
        );
      case "PREPARING":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-violet/15 text-violet border border-violet/25">
            <Utensils className="w-3 h-3" />
            Preparing
          </span>
        );
      case "READY":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-success/15 text-success border border-success/25">
            <CheckCircle2 className="w-3 h-3" />
            Ready
          </span>
        );
      case "SERVED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-success/15 text-success border border-success/25">
            Served
          </span>
        );
      case "BILLED":
      case "PAID":
      case "CLOSED":
      case "COMPLETED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-surface-secondary text-foreground border border-border">
            Completed
          </span>
        );
      case "CANCELLED":
      case "REJECTED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-destructive/15 text-destructive border border-destructive/25">
            Cancelled
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-surface-secondary text-muted-foreground">
            {status}
          </span>
        );
    }
  };

  // Format relative time
  const getRelativeTime = (dateStr: string) => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "Just now";
    if (mins === 1) return "1 min ago";
    if (mins < 60) return `${mins} mins ago`;
    const hours = Math.floor(mins / 60);
    if (hours === 1) return "1 hr ago";
    if (hours < 24) return `${hours} hrs ago`;
    return new Date(dateStr).toLocaleDateString("en-IN", { month: "short", day: "numeric" });
  };

  return (
    <div className="bg-surface rounded-xl border border-border shadow-2xs overflow-hidden flex flex-col">
      {/* Mobile Responsive Order Cards (<md) */}
      <div className="md:hidden divide-y divide-border">
        {isLoading ? (
          Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="p-4 space-y-2.5 animate-pulse">
              <div className="h-4 bg-surface-secondary rounded w-1/3" />
              <div className="h-3 bg-surface-secondary rounded w-1/2" />
              <div className="h-6 bg-surface-secondary rounded w-full" />
            </div>
          ))
        ) : paginatedOrders.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground p-4">
            <Utensils className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
            <p className="text-sm font-semibold text-foreground">No orders found</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Try adjusting your filters or check back for new orders.
            </p>
          </div>
        ) : (
          paginatedOrders.map((order) => {
            const totalItemsCount = order.items?.reduce((s, it) => s + it.quantity, 0) || 0;
            const itemsPreview = order.items
              ?.map((it) => `${it.quantity}× ${it.name}`)
              .slice(0, 3)
              .join(", ");
            const hasMoreItems = (order.items?.length || 0) > 3;

            return (
              <div
                key={order.id}
                onClick={() => onSelectOrder(order)}
                className="p-3.5 space-y-2 hover:bg-surface-secondary/80 active:bg-surface-secondary transition cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-foreground text-sm truncate">{order.orderNumber}</span>
                    {getSourceBadge(order)}
                  </div>
                  {getStatusBadge(order.status)}
                </div>

                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground truncate max-w-[180px]">
                    {order.customerName || "Walk-in Guest"}
                    {order.table && (
                      <span className="text-info font-bold ml-1.5">
                        • Table {order.table.number}
                      </span>
                    )}
                  </span>
                  <span className="text-[11px] text-muted-foreground shrink-0 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {getRelativeTime(order.createdAt)}
                  </span>
                </div>

                {order.items && order.items.length > 0 && (
                  <div className="text-[11px] text-muted-foreground line-clamp-1 bg-surface-secondary p-1.5 rounded-lg border border-border">
                    {itemsPreview}
                    {hasMoreItems && ` +${order.items.length - 3} more`}
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-extrabold text-foreground">
                      {formatINR(order.totalPaise)}
                    </span>
                    {order.isPaid ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-success bg-success/12 px-2 py-0.5 rounded-full border border-success/25">
                        <Check className="w-2.5 h-2.5" /> Paid
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-destructive bg-destructive/12 px-2 py-0.5 rounded-full border border-destructive/25">
                        Unpaid
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    {(order.status === "OPEN" || order.status === "PLACED") && (
                      <button
                        type="button"
                        onClick={() => onQuickStatusChange(order.id, "ACCEPTED")}
                        className="px-2.5 py-1 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground font-bold text-xs transition shadow-2xs"
                      >
                        Accept
                      </button>
                    )}
                    {order.status === "ACCEPTED" && (
                      <button
                        type="button"
                        onClick={() => onQuickStatusChange(order.id, "PREPARING")}
                        className="px-2.5 py-1 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground font-bold text-xs flex items-center gap-1 transition shadow-2xs"
                      >
                        <Play className="w-2.5 h-2.5 fill-current" /> Cook
                      </button>
                    )}
                    {(order.status === "PREPARING" || order.status === "IN_PROGRESS") && (
                      <button
                        type="button"
                        onClick={() => onQuickStatusChange(order.id, "READY")}
                        className="px-2.5 py-1 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground font-bold text-xs flex items-center gap-1 transition shadow-2xs"
                      >
                        <Check className="w-2.5 h-2.5" /> Ready
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onQuickPrint(order)}
                      className="p-1.5 rounded-lg border border-border text-muted-foreground hover:bg-surface-hover transition shadow-2xs"
                      title="Print Bill"
                    >
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectOrder(order)}
                      className="p-1 rounded text-muted-foreground hover:text-foreground transition"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop / Tablet Table View (hidden on mobile <md) */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-surface-secondary border-b border-border text-muted-foreground font-semibold uppercase tracking-wider text-[11px]">
            <tr>
              <th className="py-2.5 px-3">Order Info</th>
              <th className="py-2.5 px-3">Customer / Table</th>
              <th className="py-2.5 px-3">Outlet</th>
              <th
                className="py-2.5 px-3 cursor-pointer hover:text-foreground"
                onClick={() => handleSort("createdAt")}
              >
                <div className="flex items-center gap-1">
                  <span>Placed At</span>
                  <ArrowUpDown className="w-3 h-3 opacity-60" />
                </div>
              </th>
              <th className="py-2.5 px-3">Items Summary</th>
              <th
                className="py-2.5 px-3 text-right cursor-pointer hover:text-foreground"
                onClick={() => handleSort("totalPaise")}
              >
                <div className="flex items-center justify-end gap-1">
                  <span>Amount</span>
                  <ArrowUpDown className="w-3 h-3 opacity-60" />
                </div>
              </th>
              <th className="py-2.5 px-3">Payment</th>
              <th
                className="py-2.5 px-3 cursor-pointer hover:text-foreground"
                onClick={() => handleSort("status")}
              >
                <div className="flex items-center gap-1">
                  <span>Status</span>
                  <ArrowUpDown className="w-3 h-3 opacity-60" />
                </div>
              </th>
              <th className="py-2.5 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border text-foreground">
            {isLoading ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr key={idx} className="animate-pulse">
                  <td colSpan={9} className="py-3 px-3">
                    <div className="h-4 bg-surface-secondary rounded w-full" />
                  </td>
                </tr>
              ))
            ) : paginatedOrders.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-12 text-center text-muted-foreground">
                  <Utensils className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
                  <p className="text-sm font-semibold text-foreground">No orders found</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Try adjusting your filters or check back for new orders.
                  </p>
                </td>
              </tr>
            ) : (
              paginatedOrders.map((order) => {
                const totalItemsCount = order.items?.reduce((s, it) => s + it.quantity, 0) || 0;
                const itemsPreview = order.items
                  ?.map((it) => `${it.quantity}× ${it.name}`)
                  .slice(0, 3)
                  .join(", ");
                const hasMoreItems = (order.items?.length || 0) > 3;

                return (
                  <tr
                    key={order.id}
                    onClick={() => onSelectOrder(order)}
                    className="hover:bg-surface-secondary/80 cursor-pointer transition group"
                  >
                    {/* 1. Order Info */}
                    <td className="py-3 px-3">
                      <div className="flex flex-col gap-1 items-start">
                        <span className="font-bold text-foreground group-hover:text-primary transition">
                          {order.orderNumber}
                        </span>
                        {getSourceBadge(order)}
                      </div>
                    </td>

                    {/* 2. Customer / Table */}
                    <td className="py-3 px-3">
                      <div className="flex flex-col">
                        <span className="font-semibold text-foreground truncate max-w-[130px]">
                          {order.customerName || "Walk-in Guest"}
                        </span>
                        {order.customerPhone && (
                          <span className="text-[11px] text-muted-foreground font-mono">
                            {order.customerPhone}
                          </span>
                        )}
                        {order.table && (
                          <span className="text-[11px] text-info font-medium flex items-center gap-0.5">
                            <MapPin className="w-2.5 h-2.5" />
                            Table {order.table.number}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* 3. Outlet */}
                    <td className="py-3 px-3 text-muted-foreground font-medium">
                      {order.outlet?.name || "Main Outlet"}
                    </td>

                    {/* 4. Placed At */}
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex flex-col">
                        <span className="font-semibold text-foreground">
                          {new Date(order.createdAt).toLocaleTimeString("en-IN", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {getRelativeTime(order.createdAt)}
                        </span>
                      </div>
                    </td>

                    {/* 5. Items Summary */}
                    <td className="py-3 px-3 max-w-[200px]">
                      <div className="flex flex-col">
                        <span className="font-medium text-foreground truncate" title={itemsPreview}>
                          {itemsPreview || "No items"}
                          {hasMoreItems && (
                            <span className="text-[11px] text-muted-foreground ml-1 font-semibold">
                              +{order.items!.length - 3} more
                            </span>
                          )}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {totalItemsCount} {totalItemsCount === 1 ? "item" : "items"}
                        </span>
                      </div>
                    </td>

                    {/* 6. Amount */}
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <span className="text-sm font-black text-foreground">
                        {formatINR(order.totalPaise)}
                      </span>
                    </td>

                    {/* 7. Payment */}
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex flex-col items-start gap-0.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                            order.isPaid
                              ? "bg-success/15 text-success "
                              : "bg-warning/15 text-warning "
                          }`}
                        >
                          {order.isPaid ? "PAID" : "UNPAID"}
                        </span>
                        <span className="text-[11px] text-muted-foreground font-medium">
                          {order.payments?.[0]?.method || "CASH"}
                        </span>
                      </div>
                    </td>

                    {/* 8. Status */}
                    <td className="py-3 px-3 whitespace-nowrap">
                      {getStatusBadge(order.status)}
                    </td>

                    {/* 9. Actions */}
                    <td
                      className="py-3 px-3 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-end gap-1.5">
                        {/* Context-aware quick progression button */}
                        {(order.status === "OPEN" || order.status === "PLACED") && (
                          <button
                            type="button"
                            onClick={() => onQuickStatusChange(order.id, "ACCEPTED")}
                            className="px-2 py-1 rounded bg-primary hover:bg-primary-hover text-primary-foreground font-bold text-[11px] transition"
                            title="Accept Order"
                          >
                            Accept
                          </button>
                        )}
                        {order.status === "ACCEPTED" && (
                          <button
                            type="button"
                            onClick={() => onQuickStatusChange(order.id, "PREPARING")}
                            className="px-2 py-1 rounded bg-primary hover:bg-primary-hover text-primary-foreground font-bold text-[11px] transition flex items-center gap-1"
                            title="Start Cooking"
                          >
                            <Play className="w-2.5 h-2.5 fill-current" />
                            Cook
                          </button>
                        )}
                        {(order.status === "PREPARING" || order.status === "IN_PROGRESS") && (
                          <button
                            type="button"
                            onClick={() => onQuickStatusChange(order.id, "READY")}
                            className="px-2 py-1 rounded bg-primary hover:bg-primary-hover text-primary-foreground font-bold text-[11px] transition flex items-center gap-1"
                            title="Mark Food Ready"
                          >
                            <Check className="w-2.5 h-2.5" />
                            Ready
                          </button>
                        )}

                        {/* Print Bill / KOT Quick Icon */}
                        <button
                          type="button"
                          onClick={() => onQuickPrint(order)}
                          className="p-1.5 rounded text-muted-foreground hover:text-foreground hover:bg-surface-hover transition"
                          title="Print Bill / Invoice"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>

                        {/* View Arrow */}
                        <button
                          type="button"
                          onClick={() => onSelectOrder(order)}
                          className="p-1 rounded text-muted-foreground group-hover:text-foreground transition"
                          title="View order details"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      {!isLoading && sortedOrders.length > pageSize && (
        <div className="flex items-center justify-between px-4 py-2.5 border-t border-border bg-surface-secondary text-xs text-muted-foreground">
          <span>
            Showing {(currentPage - 1) * pageSize + 1}–
            {Math.min(currentPage * pageSize, sortedOrders.length)} of {sortedOrders.length}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded border border-border bg-surface text-foreground font-semibold disabled:opacity-40 hover:bg-surface-hover transition"
            >
              Previous
            </button>
            <span className="px-2 font-bold text-foreground">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded border border-border bg-surface text-foreground font-semibold disabled:opacity-40 hover:bg-surface-hover transition"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
