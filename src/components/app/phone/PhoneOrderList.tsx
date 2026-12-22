"use client";

import * as React from "react";
import { Bike, ShoppingBag, Smartphone, Utensils } from "lucide-react";
import { formatINR } from "@/lib/money";
import { PhoneBadge, PhoneEmpty, timeAgo, type PhoneTone } from "./PhoneUI";
import type { OrderRecord } from "@/components/app/orders/OrderTable";

const STATUS: Record<string, { label: string; tone: PhoneTone }> = {
  OPEN: { label: "New", tone: "warning" },
  PLACED: { label: "New", tone: "warning" },
  PENDING: { label: "New", tone: "warning" },
  ACCEPTED: { label: "Accepted", tone: "warning" },
  PREPARING: { label: "Preparing", tone: "warning" },
  READY: { label: "Ready", tone: "success" },
  SERVED: { label: "Served", tone: "success" },
  CANCELLED: { label: "Cancelled", tone: "danger" },
  REJECTED: { label: "Rejected", tone: "danger" },
};

const SOURCES: Record<string, string> = {
  SWIGGY: "Swiggy",
  ZOMATO: "Zomato",
  QR: "QR order",
  WEBSITE: "Website",
  ONLINE: "Online",
  DELIVERY: "Delivery",
  TAKEAWAY: "Takeaway",
};

/** "ORD-20261222-MV6GXB" is too long for a phone: the last part is what tells orders apart. */
export function shortOrderNumber(orderNumber: string): string {
  return orderNumber.replace(/^([A-Z]+-)?\d{8}-(?=.)/, "");
}

function describe(order: OrderRecord) {
  const source =
    [order.channel, order.type, order.serviceMode]
      .map((v) => SOURCES[(v || "").toUpperCase()])
      .find(Boolean) ?? "Dine-in";
  const Icon =
    source === "Dine-in" ? Utensils : source === "Takeaway" ? ShoppingBag : source === "QR order" ? Smartphone : Bike;
  return { Icon, text: order.table?.number ? `Table ${order.table.number} • ${source}` : source };
}

export function PhoneOrderList({
  orders,
  onSelect,
  isLoading,
}: {
  orders: OrderRecord[];
  onSelect: (order: OrderRecord) => void;
  isLoading: boolean;
}) {
  // Keeps "8 min ago" honest while the screen stays open.
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  React.useEffect(() => setNow(Date.now()), [orders]);

  if (orders.length === 0) {
    return <PhoneEmpty>{isLoading ? "Loading orders…" : "No orders here for this period."}</PhoneEmpty>;
  }

  return (
    <ul className="space-y-2.5" data-testid="phone-orders">
      {orders.map((order) => {
        const { Icon, text } = describe(order);
        const status = STATUS[order.status] ?? { label: "Completed", tone: "neutral" as const };
        const count = order.items?.reduce((sum, i) => sum + i.quantity, 0) ?? 0;
        return (
          <li key={order.id}>
            <button
              type="button"
              onClick={() => onSelect(order)}
              className="flex w-full items-center gap-3 rounded-2xl border border-border bg-surface p-3 text-left transition active:scale-[0.99] cursor-pointer"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary-text">
                <Icon className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span title={order.orderNumber} className="block truncate text-sm font-bold text-foreground">
                  #{shortOrderNumber(order.orderNumber)}
                </span>
                <span className="block truncate text-xs text-muted-foreground">{text}</span>
                <span className="block text-xs text-muted-foreground">
                  {count} {count === 1 ? "item" : "items"} • {formatINR(order.totalPaise)}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-2">
                <span className="text-[11px] text-muted-foreground">{timeAgo(order.createdAt, now)}</span>
                <PhoneBadge tone={status.tone}>{status.label}</PhoneBadge>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
