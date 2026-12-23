export const dynamic = "force-dynamic";

import { getTimeZoneDayBoundsUtc } from "@/lib/timezone";
import Link from "next/link";
import { withRlsTransaction } from "@/lib/rls-context";
import { getEffectivePermissions } from "@/lib/permissions";
import { requireStaffContext } from "@/lib/server-auth";
import {
  ShoppingCart,
  ChefHat,
  Table2,
  Box,
  FileText,
  ArrowRight,
  AlertTriangle,
} from "lucide-react";

export default async function StaffDashboardPage() {
  const { user, membership } = await requireStaffContext();

  const role = membership.role.toUpperCase();
  const permissions: string[] = getEffectivePermissions(role, membership.permissions);
  const isOwner = role === "OWNER";
  const authorizedOutletIds = membership.authorizedOutlets.map((o) => o.id);
  const scopedOutletId =
    membership.outletId || (authorizedOutletIds.length === 1 ? authorizedOutletIds[0] : null);
  const outletFilter = membership.outletId
    ? { outletId: membership.outletId }
    : { outletId: { in: authorizedOutletIds } };

  // Fetch live stats based on permissions strictly inside RLS transaction
  const { startOfDay: todayStart } = getTimeZoneDayBoundsUtc(null, membership.tenant.timeZone);

  const canOrders = isOwner || permissions.includes("orders.view");
  const canTables = isOwner || permissions.includes("tables.view");
  const canKitchen = isOwner || permissions.includes("kitchen.view");
  const canInventory = isOwner || permissions.includes("inventory.view");

  const [ordersTodayCount, openTablesCount, activeTicketsCount, lowStockCount] =
    await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email?.toLowerCase() ?? null,
        tenantId: membership.tenantId,
        outletId: scopedOutletId,
        accessMode: "tenant_member",
      },
      (tx) =>
        Promise.all([
          canOrders
            ? tx.order.count({
                where: {
                  tenantId: membership.tenantId,
                  ...outletFilter,
                  createdAt: { gte: todayStart },
                },
              })
            : Promise.resolve(0),
          canTables
            ? tx.table.count({
                where: {
                  tenantId: membership.tenantId,
                  ...outletFilter,
                  status: "OCCUPIED",
                },
              })
            : Promise.resolve(0),
          canKitchen
            ? tx.kitchenTicket.count({
                where: {
                  tenantId: membership.tenantId,
                  ...outletFilter,
                  status: { in: ["RECEIVED", "PREPARING"] },
                },
              })
            : Promise.resolve(0),
          canInventory
            ? tx.inventoryItem.count({
                where: {
                  tenantId: membership.tenantId,
                  OR: [{ outletId: null }, outletFilter],
                  currentStock: { lte: 5 }, // Low stock threshold
                },
              })
            : Promise.resolve(0),
        ])
    );

  return (
    <div className="space-y-6">
      {/* Welcome Banner */}
      <div className="bg-surface rounded-2xl p-6 sm:p-8 border border-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-primary/12 text-primary">
              {role} WORKSPACE
            </span>
            <span className="text-xs text-muted-foreground">• {membership.tenant.name}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-foreground mt-1">
            Hello, {user.name} 👋
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Here is your live station overview for today.
          </p>
        </div>

        {/* Quick Launch Button based on role */}
        <div className="flex items-center gap-3">
          {(isOwner || permissions.includes("pos.view")) && (
            <Link
              href="/staff/pos"
              className="inline-flex items-center gap-2 bg-primary hover:bg-primary-hover text-primary-foreground font-semibold px-4 py-2.5 rounded-xl transition shadow-xs text-sm"
            >
              <ShoppingCart className="w-4 h-4" />
              Open POS
            </Link>
          )}

          {(isOwner || permissions.includes("kitchen.view")) && (
            <Link
              href="/staff/kitchen"
              className="inline-flex items-center gap-2 bg-surface-elevated hover:bg-surface-hover text-foreground font-semibold px-4 py-2.5 rounded-xl transition shadow-xs text-sm"
            >
              <ChefHat className="w-4 h-4" />
              Kitchen Display
            </Link>
          )}
        </div>
      </div>

      {/* Role-Specific Metric Overview Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {(isOwner || permissions.includes("orders.view")) && (
          <div className="bg-surface p-5 rounded-2xl border border-border shadow-xs">
            <div className="flex items-center justify-between text-muted-foreground mb-2">
              <span className="text-xs font-semibold">Today&apos;s Orders</span>
              <FileText className="w-4 h-4 text-primary" />
            </div>
            <p className="text-2xl font-black text-foreground">{ordersTodayCount}</p>
            <p className="text-[11px] text-muted-foreground mt-1">Total placed today</p>
          </div>
        )}

        {(isOwner || permissions.includes("tables.view")) && (
          <div className="bg-surface p-5 rounded-2xl border border-border shadow-xs">
            <div className="flex items-center justify-between text-muted-foreground mb-2">
              <span className="text-xs font-semibold">Active Tables</span>
              <Table2 className="w-4 h-4 text-info" />
            </div>
            <p className="text-2xl font-black text-foreground">{openTablesCount}</p>
            <p className="text-[11px] text-muted-foreground mt-1">Currently dining</p>
          </div>
        )}

        {(isOwner || permissions.includes("kitchen.view")) && (
          <div className="bg-surface p-5 rounded-2xl border border-border shadow-xs">
            <div className="flex items-center justify-between text-muted-foreground mb-2">
              <span className="text-xs font-semibold">Active Kitchen KOTs</span>
              <ChefHat className="w-4 h-4 text-warning" />
            </div>
            <p className="text-2xl font-black text-foreground">{activeTicketsCount}</p>
            <p className="text-[11px] text-muted-foreground mt-1">In prep or cooking</p>
          </div>
        )}

        {(isOwner || permissions.includes("inventory.view")) && (
          <div className="bg-surface p-5 rounded-2xl border border-border shadow-xs">
            <div className="flex items-center justify-between text-muted-foreground mb-2">
              <span className="text-xs font-semibold">Low Stock Warnings</span>
              <AlertTriangle className="w-4 h-4 text-destructive" />
            </div>
            <p className="text-2xl font-black text-destructive">{lowStockCount}</p>
            <p className="text-[11px] text-muted-foreground mt-1">Needs reordering</p>
          </div>
        )}
      </div>

      {/* Role-Specific Operational Hub */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {/* CASHIER & BILLING MODULE */}
        {(isOwner || role === "CASHIER" || role === "MANAGER" || permissions.includes("pos.view")) && (
          <div className="bg-surface p-6 rounded-2xl border border-border shadow-xs flex flex-col justify-between">
            <div>
              <div className="w-10 h-10 rounded-2xl bg-primary/12 flex items-center justify-center text-primary mb-4 shrink-0">
                <ShoppingCart className="w-5 h-5" />
              </div>
              <h2 className="text-lg font-bold text-foreground">POS & Billing Terminal</h2>
              <p className="text-xs text-muted-foreground mt-1">
                Enter orders, apply discounts, collect Cash / UPI / Card payments, and issue tax invoices.
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-border">
              <Link
                href="/staff/pos"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:text-primary"
              >
                Launch POS Terminal <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        )}

        {/* KITCHEN KDS MODULE */}
        {(isOwner || role === "KITCHEN_STAFF" || role === "MANAGER" || permissions.includes("kitchen.view")) && (
          <div className="bg-surface p-6 rounded-2xl border border-border shadow-xs flex flex-col justify-between">
            <div>
              <div className="w-10 h-10 rounded-2xl bg-warning/10 flex items-center justify-center text-warning mb-4 shrink-0">
                <ChefHat className="w-5 h-5" />
              </div>
              <h2 className="text-lg font-bold text-foreground">Kitchen Display System</h2>
              <p className="text-xs text-muted-foreground mt-1">
                Live aggregator & POS ticket lanes, audio alerts, preparation timers, and ready dispatch.
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-border">
              <Link
                href="/staff/kitchen"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-warning hover:text-warning"
              >
                Launch Kitchen Display <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        )}

        {/* WAITER & TABLES MODULE */}
        {(isOwner || role === "WAITER" || role === "MANAGER" || permissions.includes("tables.view")) && (
          <div className="bg-surface p-6 rounded-2xl border border-border shadow-xs flex flex-col justify-between">
            <div>
              <div className="w-10 h-10 rounded-2xl bg-info/10 flex items-center justify-center text-info mb-4 shrink-0">
                <Table2 className="w-5 h-5" />
              </div>
              <h2 className="text-lg font-bold text-foreground">Dining Floor & Tables</h2>
              <p className="text-xs text-muted-foreground mt-1">
                Seat guests, view occupancy, transfer tables, and fire dine-in orders directly to kitchen.
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-border">
              <Link
                href="/staff/tables"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-info hover:text-info"
              >
                Manage Dining Floor <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        )}

        {/* INVENTORY MANAGER MODULE */}
        {(isOwner || role === "INVENTORY_MANAGER" || role === "MANAGER" || permissions.includes("inventory.view")) && (
          <div className="bg-surface p-6 rounded-2xl border border-border shadow-xs flex flex-col justify-between">
            <div>
              <div className="w-10 h-10 rounded-2xl bg-violet/10 flex items-center justify-center text-violet mb-4 shrink-0">
                <Box className="w-5 h-5" />
              </div>
              <h2 className="text-lg font-bold text-foreground">Stock & Inventory</h2>
              <p className="text-xs text-muted-foreground mt-1">
                Track ingredient stock levels, log manual adjustments, and monitor automated recipe depletion.
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-border">
              <Link
                href="/staff/inventory"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-violet hover:text-violet"
              >
                View Inventory Catalog <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        )}

        {/* ORDERS MONITORING MODULE */}
        {(isOwner || permissions.includes("orders.view")) && (
          <div className="bg-surface p-6 rounded-2xl border border-border shadow-xs flex flex-col justify-between">
            <div>
              <div className="w-10 h-10 rounded-2xl bg-success/10 flex items-center justify-center text-success mb-4 shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <h2 className="text-lg font-bold text-foreground">Order Activity Log</h2>
              <p className="text-xs text-muted-foreground mt-1">
                Real-time stream of all orders across Dine-in, Takeaway, Delivery, and QR orders.
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-border">
              <Link
                href="/staff/orders"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-success hover:text-success"
              >
                View Order History <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
