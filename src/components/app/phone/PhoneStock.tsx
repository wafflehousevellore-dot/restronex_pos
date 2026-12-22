"use client";

import * as React from "react";
import { ArrowDownLeft, ArrowUpRight, Package, Pencil, Plus, Search, Trash2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { PhoneBadge, PhoneEmpty, timeAgo, type PhoneTone } from "./PhoneUI";

export interface PhoneStockItem {
  id: string;
  name: string;
  category?: string | null;
  unit: string;
  currentStock: number;
  lowStockThreshold: number;
}

/** Low = at or below the restaurant's own alert level. Critical = half that level or less. */
export function stockLevel(item: Pick<PhoneStockItem, "currentStock" | "lowStockThreshold">): {
  label: string;
  tone: PhoneTone;
} {
  if (item.currentStock <= 0) return { label: "Out of Stock", tone: "danger" };
  if (item.currentStock <= item.lowStockThreshold / 2) return { label: "Critical", tone: "danger" };
  if (item.currentStock <= item.lowStockThreshold) return { label: "Low Stock", tone: "warning" };
  return { label: "In Stock", tone: "success" };
}

const qty = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

const rowAction =
  "flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-surface-secondary text-xs font-semibold text-foreground cursor-pointer";

export function PhoneStockList({
  items,
  loading,
  onRestock,
  onWaste,
  onEdit,
  onDelete,
}: {
  items: PhoneStockItem[];
  loading: boolean;
  onRestock: (item: PhoneStockItem) => void;
  onWaste: (item: PhoneStockItem) => void;
  onEdit: (item: PhoneStockItem) => void;
  onDelete: (id: string) => void;
}) {
  const [query, setQuery] = React.useState("");
  const [openId, setOpenId] = React.useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const visible = q ? items.filter((i) => i.name.toLowerCase().includes(q)) : items;

  return (
    <div className="space-y-2.5" data-testid="phone-stock">
      {items.length > 6 && (
        <label className="relative block">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search stock"
            aria-label="Search stock"
            className="h-11 w-full rounded-xl border border-border bg-surface pl-10 pr-3 text-base text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
        </label>
      )}

      {visible.length === 0 && (
        <PhoneEmpty>
          {loading ? "Loading stock…" : q ? "Nothing matches your search." : "No ingredients yet. Tap + to add your first one."}
        </PhoneEmpty>
      )}

      <ul className="space-y-2.5">
        {visible.map((item) => {
          const level = stockLevel(item);
          const open = openId === item.id;
          return (
            <li key={item.id} className="rounded-2xl border border-border bg-surface">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpenId(open ? null : item.id)}
                className="flex w-full items-center gap-3 p-3 text-left cursor-pointer"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface-elevated text-muted-foreground">
                  <Package className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-foreground">{item.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {qty(item.currentStock)} {item.unit}
                  </span>
                </span>
                <PhoneBadge tone={level.tone}>{level.label}</PhoneBadge>
              </button>
              {open && (
                <div className="grid grid-cols-2 gap-2 border-t border-border p-3">
                  <button type="button" className={rowAction} onClick={() => onRestock(item)}>
                    <Plus className="h-4 w-4" /> Restock
                  </button>
                  <button type="button" className={rowAction} onClick={() => onWaste(item)}>
                    <TriangleAlert className="h-4 w-4" /> Wastage
                  </button>
                  <button type="button" className={rowAction} onClick={() => onEdit(item)}>
                    <Pencil className="h-4 w-4" /> Edit
                  </button>
                  <button
                    type="button"
                    className={cn(rowAction, "text-destructive-text")}
                    onClick={() => onDelete(item.id)}
                  >
                    <Trash2 className="h-4 w-4" /> Delete
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export interface StockMovementRow {
  id: string;
  inventoryItemId: string;
  type: string;
  quantity: number;
  unit?: string | null;
  createdAt: string;
}

const MOVEMENT_LABELS: Record<string, string> = {
  OPENING_STOCK: "Opening stock",
  PURCHASE: "Purchase",
  SALE_CONSUMPTION: "Used in orders",
  RECIPE_CONSUMPTION: "Used in recipes",
  BULK_SALE: "Bulk sale",
  BULK_SALE_REFUND: "Bulk sale refund",
  WASTE: "Wastage",
  DAMAGE: "Damaged",
  EXPIRY: "Expired",
  AUDIT_ADJUSTMENT: "Stock count",
  TRANSFER_OUT: "Sent to another outlet",
  TRANSFER_IN: "Received from another outlet",
  RETURN: "Return",
};

/** Stock in and out, newest first, from the same ledger as "Valuation & Ledger". */
export function StockMovementList({ movements, items }: { movements: StockMovementRow[]; items: PhoneStockItem[] }) {
  const byId = React.useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  if (movements.length === 0) return <PhoneEmpty>No stock has moved in or out yet.</PhoneEmpty>;

  return (
    <ul className="space-y-2.5" data-testid="phone-movements">
      {movements.map((m) => {
        const item = byId.get(m.inventoryItemId);
        const incoming = m.quantity >= 0;
        const Icon = incoming ? ArrowDownLeft : ArrowUpRight;
        return (
          <li key={m.id} className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3">
            <span
              className={cn(
                "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface-elevated",
                incoming ? "text-success-text" : "text-primary-text"
              )}
            >
              <Icon className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-foreground">{item?.name ?? "Deleted ingredient"}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {MOVEMENT_LABELS[m.type] ?? m.type.replace(/_/g, " ").toLowerCase()} • {timeAgo(m.createdAt)}
              </span>
            </span>
            <span className={cn("shrink-0 text-sm font-bold tabular-nums", incoming ? "text-success-text" : "text-foreground")}>
              {incoming ? "+" : "−"}
              {qty(Math.abs(m.quantity))} {m.unit || item?.unit || ""}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
