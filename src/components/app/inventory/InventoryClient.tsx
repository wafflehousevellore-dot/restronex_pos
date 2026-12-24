"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { apiFetch, fetchOutlets } from "@/lib/api";
import { useFirstOutletId } from "@/components/app/FirstOutlet";
import {
  Boxes,
  RefreshCw,
  Plus,
  Check,
  X,
  SlidersHorizontal,
  ArrowRightLeft
} from "lucide-react";
import dynamic from "next/dynamic";
import { InventoryMetricsCards } from "./InventoryMetricsCards";
import { InventoryTabsNav, InventoryTabType } from "./InventoryTabsNav";
import { IngredientsTable } from "./IngredientsTable";
import { IngredientModal } from "./IngredientModal";
import { cn } from "@/lib/utils";
import { useLiveRefresh } from "@/lib/live-client";
import { PhoneChips, PhoneHeader, PhoneSelect, phoneIconButton } from "@/components/app/phone/PhoneUI";
import { PhoneStockList, StockMovementList } from "@/components/app/phone/PhoneStock";

const TabLoadingSkeleton = () => (
  <div className="rounded-2xl border border-border bg-surface p-8 text-center min-h-[300px] flex items-center justify-center animate-pulse">
    <div className="text-xs font-semibold text-muted-foreground">Loading inventory module...</div>
  </div>
);

const RecipeManager = dynamic(() => import("./RecipeManager").then(m => m.RecipeManager), { ssr: false, loading: TabLoadingSkeleton });
const PurchaseOrderManager = dynamic(() => import("./PurchaseOrderManager").then(m => m.PurchaseOrderManager), { ssr: false, loading: TabLoadingSkeleton });
const SupplierManager = dynamic(() => import("./SupplierManager").then(m => m.SupplierManager), { ssr: false, loading: TabLoadingSkeleton });
const StockAdjustmentModal = dynamic(() => import("./StockAdjustmentModal").then(m => m.StockAdjustmentModal), { ssr: false });
const StockTransferModal = dynamic(() => import("./StockTransferModal").then(m => m.StockTransferModal), { ssr: false });
const BulkSalesManager = dynamic(() => import("./BulkSalesManager").then(m => m.BulkSalesManager), { ssr: false, loading: TabLoadingSkeleton });
const InventoryReportsView = dynamic(() => import("./InventoryReportsView").then(m => m.InventoryReportsView), { ssr: false, loading: TabLoadingSkeleton });
const StockTransfersPanel = dynamic(() => import("./StockTransfersPanel").then(m => m.StockTransfersPanel), { ssr: false, loading: TabLoadingSkeleton });
const LowStockAlertsPanel = dynamic(() => import("./LowStockAlertsPanel").then(m => m.LowStockAlertsPanel), { ssr: false, loading: TabLoadingSkeleton });

const INVENTORY_TABS: InventoryTabType[] = [
  "STOCK",
  "LOW_STOCK",
  "IN_OUT",
  "BULK_SALES",
  "PURCHASES",
  "RECIPES",
  "TRANSFERS",
  "SUPPLIERS",
  "REPORTS",
];

const PHONE_TABS = [
  { id: "STOCK", label: "Stock" },
  { id: "IN_OUT", label: "In / Out" },
  { id: "SUPPLIERS", label: "Suppliers" },
  { id: "LOW_STOCK", label: "Alerts" },
  { id: "PURCHASES", label: "Purchases" },
  { id: "TRANSFERS", label: "Transfers" },
  { id: "RECIPES", label: "Recipes" },
  { id: "BULK_SALES", label: "Bulk sales" },
  { id: "REPORTS", label: "Ledger" },
];

export function InventoryClient() {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [activeTab, setActiveTab] = useState<InventoryTabType>(() => {
    if (tabParam && INVENTORY_TABS.includes(tabParam as InventoryTabType)) {
      return tabParam as InventoryTabType;
    }
    return "STOCK";
  });

  useEffect(() => {
    if (tabParam && INVENTORY_TABS.includes(tabParam as InventoryTabType)) {
      setActiveTab(tabParam as InventoryTabType);
    }
  }, [tabParam]);
  const [items, setItems] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [metrics, setMetrics] = useState({
    totalItems: 0,
    totalStockValuePaise: 0,
    lowStockCount: 0,
    outOfStockCount: 0,
    pendingPurchaseOrders: 0,
    todayConsumptionPaise: 0,
    todayWastagePaise: 0,
  });
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [outlets, setOutlets] = useState<any[]>([]);
  const [selectedOutlet, setSelectedOutlet] = useState<string>("");
  const [loading, setLoading] = useState(true);

  // Modals state
  const [editingItem, setEditingItem] = useState<any | null>(null);
  const [showItemModal, setShowItemModal] = useState(false);

  const [adjustmentItem, setAdjustmentItem] = useState<any | null>(null);
  const [adjustmentAction, setAdjustmentAction] = useState<any>("RESTOCK");
  const [showAdjustmentModal, setShowAdjustmentModal] = useState(false);

  const [showTransferModal, setShowTransferModal] = useState(false);

  // Toast notification
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const showToast = (type: "success" | "error", text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  };

  useEffect(() => {
    let active = true;
    Promise.all([
      apiFetch("/api/suppliers").then((r) => r.json()).catch(() => []),
      fetchOutlets(),
    ]).then(([supRes, outRes]) => {
      if (!active) return;
      if (Array.isArray(supRes)) setSuppliers(supRes);
      if (Array.isArray(outRes)) {
        setOutlets(outRes);
        if (outRes.length > 0) {
          setSelectedOutlet((prev) => prev || outRes[0].id);
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Only the newest request may fill the page: a late reply can belong to another outlet
  const latestLoad = useRef(0);
  const firstOutletId = useFirstOutletId();
  // The outlet the newest request asked for, so choosing the first outlet does not load it twice
  const requestedOutlet = useRef("");
  const loadData = useCallback(async () => {
    const load = ++latestLoad.current;
    try {
      const loadStock = (outletId: string) => {
        requestedOutlet.current = outletId;
        const q = new URLSearchParams();
        if (outletId) q.set("outletId", outletId);
        return apiFetch(`/api/inventory?${q.toString()}`)
          .then((r) => r.json())
          .catch(() => ({}));
      };
      const outletId = selectedOutlet || firstOutletId();
      let invRes = await loadStock(outletId);
      if (load !== latestLoad.current) return;
      if (!selectedOutlet && outletId && !invRes.items) {
        // This person may not use that outlet: ask for all of theirs
        invRes = await loadStock("");
        if (load !== latestLoad.current) return;
      }

      if (invRes.items && Array.isArray(invRes.items)) {
        setItems(invRes.items);
      }
      if (invRes.movements && Array.isArray(invRes.movements)) {
        setMovements(invRes.movements);
      }
      if (invRes.metrics) {
        setMetrics(invRes.metrics);
      }
    } catch {
      showToast("error", "Failed to sync inventory data");
    } finally {
      if (load === latestLoad.current) setLoading(false);
    }
  }, [selectedOutlet, firstOutletId]);

  useEffect(() => {
    if (!selectedOutlet || requestedOutlet.current !== selectedOutlet) loadData();
    const interval = setInterval(loadData, 20000);
    return () => clearInterval(interval);
  }, [loadData, selectedOutlet]);
  useLiveRefresh(["stock", "orders"], loadData);

  // Save Ingredient
  const handleSaveIngredient = async (payload: any) => {
    try {
      if (payload.id) {
        // Update
        const res = await apiFetch("/api/inventory", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            itemId: payload.id,
            name: payload.name,
            sku: payload.sku,
            barcode: payload.barcode,
            category: payload.category,
            unit: payload.unit || payload.baseUnit,
            baseUnit: payload.baseUnit || payload.unit,
            purchaseUnit: payload.purchaseUnit,
            sellingUnit: payload.sellingUnit,
            conversionRatio: payload.conversionRatio,
            currentStock: payload.currentStock,
            lowStockThreshold: payload.lowStockThreshold,
            reorderLevel: payload.reorderLevel,
            costPerUnitPaise: payload.costPerUnitPaise || payload.purchasePricePaise,
            purchasePricePaise: payload.purchasePricePaise || payload.costPerUnitPaise,
            sellingPricePaise: payload.sellingPricePaise,
            taxRateBps: payload.taxRateBps,
            supplierId: payload.supplierId,
            expiryDate: payload.expiryDate,
            batchNumber: payload.batchNumber,
          }),
        });
        const j = await res.json();
        if (!res.ok) {
          showToast("error", j.error || "Failed to update ingredient");
          return false;
        }
        showToast("success", `Ingredient ${payload.name} updated`);
      } else {
        // Create
        const scopedOutletId =
          selectedOutlet && selectedOutlet !== "ALL"
            ? selectedOutlet
            : outlets[0]?.id || undefined;
        const res = await apiFetch("/api/inventory", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            ...(scopedOutletId ? { outletId: scopedOutletId } : {}),
          }),
        });
        const j = await res.json();
        if (!res.ok) {
          showToast("error", j.error || "Failed to create ingredient");
          return false;
        }
        showToast("success", `Ingredient ${payload.name} added to inventory`);
      }
      loadData();
      return true;
    } catch {
      showToast("error", "Error saving ingredient");
      return false;
    }
  };

  // Save Stock Adjustment
  const handleSaveAdjustment = async (payload: any) => {
    try {
      const scopedOutletId =
        selectedOutlet && selectedOutlet !== "ALL" ? selectedOutlet : undefined;
      const res = await apiFetch("/api/inventory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          ...(scopedOutletId ? { outletId: scopedOutletId } : {}),
        }),
      });
      const j = await res.json();
      if (!res.ok) {
        showToast("error", j.error || "Adjustment failed");
        return false;
      }
      showToast("success", `Stock adjustment recorded successfully`);
      loadData();
      return true;
    } catch {
      showToast("error", "Error recording adjustment");
      return false;
    }
  };

  // Save Branch Transfer via /api/inventory/transfers
  const handleSaveTransfer = async (payload: any) => {
    try {
      const fromOutletId =
        payload.fromOutletId ||
        (payload.outletId && payload.outletId !== "ALL" ? payload.outletId : "");
      const toOutletId = payload.toOutletId || payload.targetOutletId || "";
      if (!fromOutletId || fromOutletId === "ALL" || !toOutletId || toOutletId === "ALL") {
        showToast("error", "Please select valid source and destination outlets");
        return false;
      }
      if (fromOutletId === toOutletId) {
        showToast("error", "Source and destination outlets must differ");
        return false;
      }
      const itemObj = items.find((i) => i.id === payload.itemId);
      const res = await apiFetch("/api/inventory/transfers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromOutletId,
          toOutletId,
          notes: payload.notes,
          items: [
            {
              inventoryItemId: payload.itemId,
              quantity: parseFloat(payload.quantity || "0"),
              unit: payload.unit || itemObj?.unit || "PCS",
            },
          ],
        }),
      });
      const j = await res.json();
      if (!res.ok) {
        showToast("error", j.error || "Transfer creation failed");
        return false;
      }
      showToast("success", `Transfer ${j.transfer?.transferNumber || ""} created (Pending Dispatch)`);
      setActiveTab("TRANSFERS");
      loadData();
      return true;
    } catch {
      showToast("error", "Error creating stock transfer");
      return false;
    }
  };

  // Delete Ingredient
  const handleDeleteItem = async (itemId: string) => {
    if (!confirm("Are you sure you want to delete this raw ingredient?")) return;
    try {
      const res = await apiFetch(`/api/inventory?itemId=${itemId}`, {
        method: "DELETE",
      });
      const j = await res.json();
      if (!res.ok) {
        showToast("error", j.error || "Failed to delete item");
      } else {
        showToast("success", "Ingredient removed from stock");
        loadData();
      }
    } catch {
      showToast("error", "Error deleting ingredient");
    }
  };

  // Quick Restock shortcut
  const handleQuickRestock = (item: any) => {
    setAdjustmentItem(item);
    setAdjustmentAction("RESTOCK");
    setShowAdjustmentModal(true);
  };

  // Quick Spoilage shortcut
  const handleQuickWaste = (item: any) => {
    setAdjustmentItem(item);
    setAdjustmentAction("WASTE");
    setShowAdjustmentModal(true);
  };

  const openAddStock = () => {
    setAdjustmentItem(null);
    setAdjustmentAction("RESTOCK");
    setShowAdjustmentModal(true);
  };
  const openNewItem = () => {
    setEditingItem(null);
    setShowItemModal(true);
  };
  const openEditItem = (item: any) => {
    setEditingItem(item);
    setShowItemModal(true);
  };

  return (
    <div className="space-y-4 md:space-y-6 text-foreground pb-12">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 p-3.5 rounded-2xl shadow-lg flex items-center gap-2 text-xs font-bold animate-in fade-in slide-in-from-top-2 duration-150 ${toast.type === "success"
            ? "bg-surface-elevated text-foreground border border-success/30"
            : "bg-destructive text-destructive-foreground border border-destructive"
            }`}
        >
          {toast.type === "success" ? <Check className="h-4 w-4 text-success" /> : <X className="h-4 w-4" />}
          <span>{toast.text}</span>
        </div>
      )}

      <PhoneHeader
        title="Inventory"
        picker={
          outlets.length > 0 && (
            <PhoneSelect
              label="Outlet"
              value={selectedOutlet}
              options={outlets.length > 1 ? [{ id: "ALL", name: "All outlets" }, ...outlets] : outlets}
              onChange={setSelectedOutlet}
            />
          )
        }
      >
        <button type="button" aria-label="Refresh stock levels" className={phoneIconButton} onClick={loadData}>
          <RefreshCw className="h-4.5 w-4.5" />
        </button>
        <button type="button" aria-label="New ingredient" className={phoneIconButton} onClick={openNewItem}>
          <Plus className="h-5 w-5" />
        </button>
      </PhoneHeader>
      <PhoneChips
        label="Inventory section"
        chips={PHONE_TABS}
        active={activeTab}
        onSelect={(id) => setActiveTab(id as InventoryTabType)}
      />

      {/* Top Header */}
      <div className="max-md:hidden flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black tracking-tight text-foreground">
              Inventory & Recipe Management
            </h1>
            <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-primary/10 text-primary">
              RestroNex Operations
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Real-time stock valuation • Automatic POS recipe consumption • Purchase orders • Food costing & waste control
          </p>
        </div>

        {/* Right Header Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          {outlets.length > 1 && (
            <select
              value={selectedOutlet}
              onChange={(e) => setSelectedOutlet(e.target.value)}
              className="rounded-xl border border-border bg-surface-secondary px-4 py-2 text-xs font-bold text-foreground focus:outline-none focus:border-primary shadow-xs cursor-pointer"
            >
              <option value="ALL">All Branch Outlets</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} {o.city ? `(${o.city})` : ""}
                </option>
              ))}
            </select>
          )}

          {/* Refresh Button */}
          <button
            type="button"
            onClick={loadData}
            className="p-2 rounded-full border border-border bg-surface text-muted-foreground hover:text-foreground shadow-xs transition cursor-pointer"
            title="Refresh stock levels"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className={cn(activeTab !== "REPORTS" && "max-md:hidden")}>
        <InventoryMetricsCards metrics={metrics} />
      </div>

      {/* Navigation Tabs Bar */}
      <div className="max-md:hidden">
      <InventoryTabsNav
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onOpenAddIngredient={openNewItem}
        onOpenAdjustment={openAddStock}
        onOpenTransfer={() => setShowTransferModal(true)}
        itemsCount={items.length}
        lowStockCount={metrics.lowStockCount + metrics.outOfStockCount}
        recipesCount={items.reduce((s, i) => s + (i.recipesCount || 0), 0)}
        posCount={metrics.pendingPurchaseOrders}
        suppliersCount={suppliers.length}
      />
      </div>

      {/* Active Tab View */}
      {activeTab === "STOCK" && (
        <>
          <div className="max-md:hidden">
            <IngredientsTable
              items={items}
              onQuickRestock={handleQuickRestock}
              onQuickWaste={handleQuickWaste}
              onEditItem={openEditItem}
              onDeleteItem={handleDeleteItem}
            />
          </div>
          <div className="md:hidden">
            <PhoneStockList
              items={items}
              loading={loading}
              onRestock={handleQuickRestock}
              onWaste={handleQuickWaste}
              onEdit={openEditItem}
              onDelete={handleDeleteItem}
            />
          </div>
        </>
      )}

      {activeTab === "IN_OUT" && <StockMovementList movements={movements} items={items} />}

      {(activeTab === "STOCK" || activeTab === "IN_OUT") && items.length > 0 && (
        <div className="md:hidden fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30">
          <button
            type="button"
            onClick={openAddStock}
            className="flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-sm font-bold text-primary-foreground shadow-xl transition active:scale-[0.99] cursor-pointer"
          >
            <Plus className="h-5 w-5" />
            Add Stock
          </button>
        </div>
      )}

      {activeTab === "BULK_SALES" && (
        <BulkSalesManager
          outlets={outlets}
          selectedOutlet={selectedOutlet}
        />
      )}

      {activeTab === "RECIPES" && (
        <RecipeManager inventoryItems={items} />
      )}

      {activeTab === "PURCHASES" && (
        <PurchaseOrderManager
          suppliers={suppliers}
          inventoryItems={items}
          onStockUpdated={loadData}
        />
      )}

      {activeTab === "LOW_STOCK" && (
        <LowStockAlertsPanel
          items={items}
          onQuickRestock={handleQuickRestock}
          onRefresh={loadData}
        />
      )}

      {activeTab === "TRANSFERS" && (
        <StockTransfersPanel
          outlets={outlets}
          selectedOutlet={selectedOutlet}
          onOpenNewTransfer={() => setShowTransferModal(true)}
          onStockUpdated={loadData}
        />
      )}

      {activeTab === "SUPPLIERS" && (
        <SupplierManager
          suppliers={suppliers}
          onRefresh={loadData}
        />
      )}

      {activeTab === "REPORTS" && (
        <InventoryReportsView
          movements={movements}
          items={items}
        />
      )}

      {/* Ingredient Modal */}
      {showItemModal && (
        <IngredientModal
          item={editingItem}
          suppliers={suppliers}
          onClose={() => {
            setShowItemModal(false);
            setEditingItem(null);
          }}
          onSave={handleSaveIngredient}
        />
      )}

      {/* Stock Adjustment Modal */}
      {showAdjustmentModal && (
        <StockAdjustmentModal
          initialItem={adjustmentItem}
          allItems={items}
          initialAction={adjustmentAction}
          onClose={() => {
            setShowAdjustmentModal(false);
            setAdjustmentItem(null);
          }}
          onSave={handleSaveAdjustment}
        />
      )}

      {/* Inter-Branch Transfer Modal */}
      {showTransferModal && (
        <StockTransferModal
          outlets={outlets}
          currentOutletId={selectedOutlet}
          allItems={items}
          onClose={() => setShowTransferModal(false)}
          onSave={handleSaveTransfer}
        />
      )}
    </div>
  );
}
