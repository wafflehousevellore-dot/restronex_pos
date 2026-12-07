import React, { useMemo, useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Barcode, SlidersHorizontal } from "lucide-react-native";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { stockAdjustmentInputSchema } from "@restronex/validation";
import type { InventoryItemDTO } from "@restronex/shared-types";
import { useAppSession } from "@/context/AppSessionContext";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Header,
  Input,
  Screen,
  Skeleton,
} from "@/components/ui";
import { colors, formatDateTime, formatMoney, spacing } from "@/theme/tokens";
import { enqueueOfflineMutation, generateIdempotencyKey } from "@/lib/offline-queue";
import { hasMobilePermission } from "@/lib/permissions";

interface StockMovementDTO {
  id: string;
  type: string;
  quantity: number;
  previousStock: number;
  newStock: number;
  unit: string;
  reference?: string | null;
  createdAt: string;
  inventoryItem?: { name: string } | null;
}

type AdjustAction =
  | "SUPPLIER_DELIVERY"
  | "RESTOCK"
  | "CUSTOMER_RETURN"
  | "WASTE"
  | "DAMAGE"
  | "EXPIRY"
  | "ADJUST";

const ACTIONS: Array<{ id: AdjustAction; label: string }> = [
  { id: "SUPPLIER_DELIVERY", label: "Supplier Delivery (+)" },
  { id: "RESTOCK", label: "Restock (+)" },
  { id: "CUSTOMER_RETURN", label: "Customer Return (+)" },
  { id: "WASTE", label: "Wastage (-)" },
  { id: "DAMAGE", label: "Damage (-)" },
  { id: "EXPIRY", label: "Expiry (-)" },
  { id: "ADJUST", label: "Physical Count (=)" },
];

export default function InventoryScreen() {
  const qc = useQueryClient();
  const { api, context, activeOutletId, isOnline, showToast } = useAppSession();
  const [permission, requestPermission] = useCameraPermissions();
  const [invTab, setInvTab] = useState<"STOCK" | "TRANSFERS" | "RECIPES">("STOCK");
  const [transferToOutletId, setTransferToOutletId] = useState("");
  const [transferItemId, setTransferItemId] = useState("");
  const [transferQty, setTransferQty] = useState("1");
  const [recipeMenuItemId, setRecipeMenuItemId] = useState("");
  const [recipeIngId, setRecipeIngId] = useState("");
  const [recipeQty, setRecipeQty] = useState("1");
  const canManageInv = hasMobilePermission(context?.activeRole, "inventory.manage");

  const [search, setSearch] = useState("");
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<InventoryItemDTO | null>(null);
  const [action, setAction] = useState<AdjustAction>("SUPPLIER_DELIVERY");
  const [quantity, setQuantity] = useState("");
  const [notes, setNotes] = useState("");

  const invQuery = useQuery({
    queryKey: ["inventory", activeOutletId],
    queryFn: () =>
      api.get<{ items?: InventoryItemDTO[]; movements?: StockMovementDTO[] } | InventoryItemDTO[]>(
        `${API_ENDPOINTS.inventory}?outletId=${activeOutletId || ""}`
      ),
  });

  const transfersQuery = useQuery({
    queryKey: ["inventory-transfers", activeOutletId],
    queryFn: () =>
      api.get<any[]>(`${API_ENDPOINTS.inventoryTransfers}?outletId=${activeOutletId || "ALL"}`),
    enabled: Boolean(context?.activeTenantId) && invTab === "TRANSFERS",
  });

  const recipesQuery = useQuery({
    queryKey: ["recipes", context?.activeTenantId],
    queryFn: () => api.get<any[]>(API_ENDPOINTS.recipes),
    enabled: Boolean(context?.activeTenantId) && invTab === "RECIPES",
  });

  const menuListQuery = useQuery({
    queryKey: ["menu-for-recipes", context?.activeTenantId],
    queryFn: () => api.get<{ items?: any[] }>(API_ENDPOINTS.menu),
    enabled: Boolean(context?.activeTenantId) && invTab === "RECIPES",
  });

  const createTransferMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.inventoryTransfers, {
        fromOutletId: activeOutletId,
        toOutletId: transferToOutletId,
        items: [
          {
            inventoryItemId: transferItemId || items[0]?.id,
            quantity: Number(transferQty || 1),
            unit: items.find((i) => i.id === (transferItemId || items[0]?.id))?.unit || "KG",
          },
        ],
      }),
    onSuccess: () => {
      showToast("Stock transfer created");
      void qc.invalidateQueries({ queryKey: ["inventory-transfers"] });
    },
    onError: (err: any) => showToast(err?.message || "Transfer failed", "error"),
  });

  const transferActionMutation = useMutation({
    mutationFn: (payload: { transferId: string; action: "DISPATCH" | "RECEIVE" | "CANCEL" }) =>
      api.patch(API_ENDPOINTS.inventoryTransfers, payload),
    onSuccess: () => {
      showToast("Transfer updated");
      void qc.invalidateQueries({ queryKey: ["inventory-transfers"] });
      void qc.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (err: any) => showToast(err?.message || "Transfer update failed", "error"),
  });

  const saveRecipeMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.recipes, {
        menuItemId: recipeMenuItemId || menuListQuery.data?.items?.[0]?.id,
        yieldQty: 1,
        ingredients: [
          {
            inventoryItemId: recipeIngId || items[0]?.id,
            quantity: Number(recipeQty || 1),
          },
        ],
      }),
    onSuccess: () => {
      showToast("Recipe BOM saved");
      void qc.invalidateQueries({ queryKey: ["recipes"] });
    },
    onError: (err: any) => showToast(err?.message || "Recipe save failed", "error"),
  });

  const items: InventoryItemDTO[] = Array.isArray(invQuery.data)
    ? invQuery.data
    : invQuery.data?.items ?? [];
  const movements: StockMovementDTO[] = Array.isArray(invQuery.data)
    ? []
    : invQuery.data?.movements ?? [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      const lowMatch =
        !onlyLowStock || Number(it.currentStock) <= Number(it.lowStockThreshold || 0);
      const qMatch =
        !q ||
        it.name.toLowerCase().includes(q) ||
        (it.sku || "").toLowerCase().includes(q) ||
        (it.barcode || "").toLowerCase().includes(q);
      return lowMatch && qMatch;
    });
  }, [items, search, onlyLowStock]);

  const adjustMutation = useMutation({
    mutationFn: async () => {
      if (!selectedItem) throw new Error("Select an item");
      const qtyNum = parseFloat(quantity);
      const parsed = stockAdjustmentInputSchema.safeParse({
        itemId: selectedItem.id,
        action,
        quantity: qtyNum,
        notes: notes.trim(),
      });
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0].message);
      }

      const payload = {
        itemId: selectedItem.id,
        outletId: activeOutletId || selectedItem.outletId,
        action,
        quantity: String(qtyNum),
        notes: notes.trim(),
      };

      if (!isOnline) {
        await enqueueOfflineMutation({
          kind: "INVENTORY_ADJUST",
          endpoint: API_ENDPOINTS.inventory,
          method: "PATCH",
          payload,
          idempotencyKey: generateIdempotencyKey("inv"),
        });
        return { queued: true };
      }

      return api.patch(API_ENDPOINTS.inventory, payload);
    },
    onSuccess: (res: any) => {
      showToast(res?.queued ? "Stock draft queued offline" : "Stock ledger updated");
      setSelectedItem(null);
      setQuantity("");
      setNotes("");
      void qc.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (err: any) => showToast(err?.message || "Adjustment failed", "error"),
  });

  const openScanner = async () => {
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        showToast("Camera permission is required for barcode scanning", "error");
        return;
      }
    }
    setScannerOpen(true);
  };

  return (
    <Screen>
      <Header
        title="Inventory & Stock"
        subtitle={`${items.length} tracked materials`}
        right={
          <Pressable
            onPress={() => void openScanner()}
            style={{
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 12,
              backgroundColor: colors.primarySurface,
              borderWidth: 1,
              borderColor: colors.border,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Barcode size={18} color={colors.primary} />
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 13 }}>Scan</Text>
          </Pressable>
        }
      />

      <View style={{ flexDirection: "row", gap: 6 }}>
        {(["STOCK", "TRANSFERS", "RECIPES"] as const).map((t) => (
          <Pressable
            key={t}
            onPress={() => setInvTab(t)}
            style={{
              flex: 1,
              paddingVertical: 9,
              borderRadius: 10,
              alignItems: "center",
              backgroundColor: invTab === t ? colors.primary : colors.cardSurface,
              borderWidth: 1,
              borderColor: invTab === t ? colors.primary : colors.border,
            }}
          >
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 12 }}>
              {t}
            </Text>
          </Pressable>
        ))}
      </View>

      {invTab === "TRANSFERS" ? (
        <View style={{ gap: spacing.sm }}>
          {canManageInv ? (
            <Card style={{ gap: spacing.sm }}>
              <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
                New Outlet Stock Transfer
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {(context?.outlets || [])
                  .filter((o) => o.id !== activeOutletId)
                  .map((o) => (
                    <Button
                      key={o.id}
                      title={`To: ${o.name}`}
                      variant={transferToOutletId === o.id ? "primary" : "secondary"}
                      onPress={() => setTransferToOutletId(o.id)}
                    />
                  ))}
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {items.slice(0, 4).map((it) => (
                  <Button
                    key={it.id}
                    title={it.name}
                    variant={(transferItemId || items[0]?.id) === it.id ? "primary" : "secondary"}
                    onPress={() => setTransferItemId(it.id)}
                  />
                ))}
              </View>
              <Input label="Quantity" value={transferQty} onChangeText={setTransferQty} keyboardType="decimal-pad" />
              <Button
                title="Create Transfer"
                disabled={!transferToOutletId || items.length === 0}
                loading={createTransferMutation.isPending}
                onPress={() => createTransferMutation.mutate()}
              />
            </Card>
          ) : null}
          {(transfersQuery.data || []).map((tr: any) => (
            <Card key={tr.id} style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                  {tr.transferNumber} ({tr.fromOutlet?.name} → {tr.toOutlet?.name})
                </Text>
                <Badge label={tr.status} tone={tr.status === "RECEIVED" ? "success" : "warning"} />
              </View>
              {canManageInv && tr.status === "PENDING" ? (
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button
                    title="Dispatch"
                    onPress={() => transferActionMutation.mutate({ transferId: tr.id, action: "DISPATCH" })}
                    style={{ flex: 1 }}
                  />
                  <Button
                    title="Cancel"
                    variant="danger"
                    onPress={() => transferActionMutation.mutate({ transferId: tr.id, action: "CANCEL" })}
                  />
                </View>
              ) : null}
              {canManageInv && tr.status === "DISPATCHED" ? (
                <Button
                  title="Receive Stock"
                  onPress={() => transferActionMutation.mutate({ transferId: tr.id, action: "RECEIVE" })}
                />
              ) : null}
            </Card>
          ))}
        </View>
      ) : invTab === "RECIPES" ? (
        <View style={{ gap: spacing.sm }}>
          {canManageInv ? (
            <Card style={{ gap: spacing.sm }}>
              <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
                Map Recipe & BOM
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {(menuListQuery.data?.items || []).slice(0, 4).map((m: any) => (
                  <Button
                    key={m.id}
                    title={m.name}
                    variant={(recipeMenuItemId || menuListQuery.data?.items?.[0]?.id) === m.id ? "primary" : "secondary"}
                    onPress={() => setRecipeMenuItemId(m.id)}
                  />
                ))}
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {items.slice(0, 4).map((it) => (
                  <Button
                    key={it.id}
                    title={`${it.name} (${it.unit})`}
                    variant={(recipeIngId || items[0]?.id) === it.id ? "primary" : "secondary"}
                    onPress={() => setRecipeIngId(it.id)}
                  />
                ))}
              </View>
              <Input label="Ingredient Qty per Dish" value={recipeQty} onChangeText={setRecipeQty} keyboardType="decimal-pad" />
              <Button
                title="Save Recipe BOM"
                loading={saveRecipeMutation.isPending}
                onPress={() => saveRecipeMutation.mutate()}
              />
            </Card>
          ) : null}
          {(recipesQuery.data || []).map((rc: any) => (
            <Card key={rc.id} style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                  {rc.menuItem?.name || "Menu Item"}
                </Text>
                <Badge label={`Cost ${formatMoney(rc.recipeCostPaise || 0)} (${rc.foodCostPct || 0}%)`} tone="primary" />
              </View>
              {(rc.ingredients || []).map((ing: any) => (
                <Text key={ing.id} style={{ color: colors.textSecondary, fontSize: 12 }}>
                  • {ing.inventoryItem?.name}: {ing.quantity} {ing.inventoryItem?.unit}
                </Text>
              ))}
            </Card>
          ))}
        </View>
      ) : (
        <>
          <Input value={search} onChangeText={setSearch} placeholder="Search name, SKU or barcode..." />

      <Button
        title={onlyLowStock ? "Showing Low Stock Only" : "Filter: Low Stock"}
        variant={onlyLowStock ? "primary" : "secondary"}
        onPress={() => setOnlyLowStock((v) => !v)}
      />

      {invQuery.isLoading ? <Skeleton height={90} /> : null}
      {invQuery.isError ? (
        <ErrorState
          message={(invQuery.error as Error).message}
          onRetry={() => void invQuery.refetch()}
        />
      ) : null}

      {!invQuery.isLoading && filtered.length === 0 ? (
        <EmptyState title="No inventory items found" />
      ) : null}

      <View style={{ gap: spacing.sm }}>
        {filtered.map((item) => {
          const isLow = Number(item.currentStock) <= Number(item.lowStockThreshold || 0);
          return (
            <Pressable key={item.id} onPress={() => setSelectedItem(item)}>
              <Card style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
                    {item.name}
                  </Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                    Cost: {formatMoney(item.costPerUnitPaise)} / {item.unit}
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end", gap: 6 }}>
                  <Badge
                    label={`${item.currentStock} ${item.unit}`}
                    tone={isLow ? "warning" : "success"}
                  />
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <SlidersHorizontal size={12} color={colors.primary} />
                    <Text style={{ color: colors.primary, fontSize: 12, fontWeight: "700" }}>
                      Adjust IN/OUT
                    </Text>
                  </View>
                </View>
              </Card>
            </Pressable>
          );
        })}
      </View>

      <BottomSheet
        visible={Boolean(selectedItem)}
        title={selectedItem ? `Stock IN/OUT: ${selectedItem.name}` : ""}
        onClose={() => setSelectedItem(null)}
      >
        {selectedItem ? (
          <View style={{ gap: 12, paddingBottom: 24 }}>
            <Text style={{ color: colors.textSecondary }}>
              Current Stock: {selectedItem.currentStock} {selectedItem.unit}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {ACTIONS.map((a) => (
                <Button
                  key={a.id}
                  title={a.label}
                  variant={action === a.id ? "primary" : "secondary"}
                  onPress={() => setAction(a.id)}
                  style={{ minHeight: 40 }}
                />
              ))}
            </View>
            <Input
              label={action === "ADJUST" ? "New Exact Count" : "Quantity"}
              value={quantity}
              onChangeText={setQuantity}
              keyboardType="decimal-pad"
              placeholder="0"
            />
            <Input
              label="Mandatory Reason / Invoice Ref"
              value={notes}
              onChangeText={setNotes}
              placeholder="e.g. Supplier delivery #INV-204"
            />
            <Button
              title={isOnline ? "Apply Movement" : "Save Offline Draft"}
              loading={adjustMutation.isPending}
              onPress={() => adjustMutation.mutate()}
            />
          </View>
        ) : null}
      </BottomSheet>

      {movements.length > 0 ? (
        <Card style={{ gap: 10 }}>
          <Text style={{ color: colors.textPrimary, fontSize: 15, fontWeight: "800" }}>
            Recent Stock Movements
          </Text>
          {movements.slice(0, 8).map((mv) => (
            <View
              key={mv.id}
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                paddingVertical: 8,
                borderTopWidth: 1,
                borderTopColor: colors.border,
                gap: 8,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 13 }}>
                  {mv.inventoryItem?.name || "Material"} · {mv.type}
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 11 }} numberOfLines={1}>
                  {mv.previousStock} → {mv.newStock} {mv.unit}
                  {mv.reference ? ` · ${mv.reference}` : ""}
                </Text>
                <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                  {formatDateTime(mv.createdAt)}
                </Text>
              </View>
              <Badge
                label={`${mv.quantity > 0 ? "+" : ""}${mv.quantity} ${mv.unit}`}
                tone={mv.quantity >= 0 ? "success" : "warning"}
              />
            </View>
          ))}
        </Card>
      ) : null}

      <Modal visible={scannerOpen} animationType="slide" onRequestClose={() => setScannerOpen(false)}>
        <View style={{ flex: 1, backgroundColor: colors.background }}>
          <CameraView
            style={{ flex: 1 }}
            onBarcodeScanned={(res) => {
              const code = String(res.data || "").trim();
              setScannerOpen(false);
              setSearch(code);
              if (code) {
                void api
                  .get<{ found: boolean; item?: InventoryItemDTO }>(
                    `${API_ENDPOINTS.inventoryBarcode}?code=${encodeURIComponent(code)}`
                  )
                  .then((r) => {
                    if (r?.found && r.item) {
                      setSelectedItem(r.item);
                      showToast(`Matched: ${r.item.name}`);
                    } else {
                      showToast(`Scanned: ${code}`);
                    }
                  })
                  .catch(() => showToast(`Scanned: ${code}`));
              }
            }}
          />
          <View style={{ padding: 20, backgroundColor: colors.primarySurface }}>
            <Button title="Close Scanner" variant="secondary" onPress={() => setScannerOpen(false)} />
          </View>
        </View>
      </Modal>
        </>
      )}
    </Screen>
  );
}
