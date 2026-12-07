import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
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
import { hasMobilePermission } from "@/lib/permissions";

interface SupplierItem {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  gstin?: string;
}

interface PurchaseOrderItem {
  id: string;
  poNumber?: string;
  status: string;
  totalPaise?: number;
  supplier?: { name: string };
  createdAt: string;
}

export default function SuppliersAndPurchasesScreen() {
  const qc = useQueryClient();
  const { api, context, activeOutletId, showToast } = useAppSession();
  const [tab, setTab] = useState<"SUPPLIERS" | "PURCHASES" | "PRICES">("SUPPLIERS");
  const [addSupOpen, setAddSupOpen] = useState(false);
  const [supName, setSupName] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [supEmail, setSupEmail] = useState("");
  const [priceModalOpen, setPriceModalOpen] = useState(false);
  const [priceSupplierId, setPriceSupplierId] = useState("");
  const [priceItemId, setPriceItemId] = useState("");
  const [priceRupees, setPriceRupees] = useState("");

  const canManage = hasMobilePermission(context?.activeRole, "inventory.manage");
  const canApprove = hasMobilePermission(context?.activeRole, "inventory.approve");

  const suppliersQuery = useQuery({
    queryKey: ["suppliers", context?.activeTenantId],
    queryFn: () =>
      api.get<{ suppliers?: SupplierItem[] } | SupplierItem[]>(API_ENDPOINTS.suppliers),
    enabled: Boolean(context?.activeTenantId),
  });

  const purchasesQuery = useQuery({
    queryKey: ["purchases", activeOutletId],
    queryFn: () =>
      api.get<{ purchases?: PurchaseOrderItem[]; orders?: PurchaseOrderItem[] } | PurchaseOrderItem[]>(
        `${API_ENDPOINTS.purchases}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId) && tab === "PURCHASES",
  });

  const pricesQuery = useQuery({
    queryKey: ["supplier-prices", context?.activeTenantId],
    queryFn: () => api.get<any[]>(API_ENDPOINTS.supplierPrices),
    enabled: Boolean(context?.activeTenantId) && tab === "PRICES",
  });

  const inventoryItemsQuery = useQuery({
    queryKey: ["inventory-for-prices", activeOutletId],
    queryFn: () =>
      api.get<{ items?: any[] } | any[]>(`${API_ENDPOINTS.inventory}?outletId=${activeOutletId || ""}`),
    enabled: Boolean(context?.activeTenantId) && priceModalOpen,
  });

  const savePriceMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.supplierPrices, {
        supplierId: priceSupplierId || suppliers[0]?.id,
        inventoryItemId: priceItemId,
        pricePaise: Math.round(Number(priceRupees || 0) * 100),
      }),
    onSuccess: () => {
      showToast("Supplier price saved");
      setPriceModalOpen(false);
      setPriceRupees("");
      void qc.invalidateQueries({ queryKey: ["supplier-prices"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to save supplier price", "error"),
  });

  const createSupplierMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.suppliers, {
        name: supName.trim(),
        phone: supPhone.trim() || undefined,
        email: supEmail.trim() || undefined,
      }),
    onSuccess: () => {
      showToast("Supplier added");
      setAddSupOpen(false);
      setSupName("");
      setSupPhone("");
      setSupEmail("");
      void qc.invalidateQueries({ queryKey: ["suppliers"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to add supplier", "error"),
  });

  const receivePoMutation = useMutation({
    mutationFn: (purchaseId: string) =>
      api.patch(API_ENDPOINTS.purchases, {
        id: purchaseId,
        purchaseId,
        action: "RECEIVE_PO",
        outletId: activeOutletId,
      }),
    onSuccess: () => {
      showToast("Purchase order received into stock");
      void qc.invalidateQueries({ queryKey: ["purchases"] });
      void qc.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (err: any) => showToast(err?.message || "PO receive failed", "error"),
  });

  const suppliers: SupplierItem[] = Array.isArray(suppliersQuery.data)
    ? suppliersQuery.data
    : suppliersQuery.data?.suppliers ?? [];
  const purchases: PurchaseOrderItem[] = Array.isArray(purchasesQuery.data)
    ? purchasesQuery.data
    : purchasesQuery.data?.purchases ?? purchasesQuery.data?.orders ?? [];

  return (
    <Screen>
      <Header
        title="Suppliers & Purchases"
        subtitle={`${suppliers.length} supplier(s)`}
        right={
          canManage && tab === "SUPPLIERS" ? (
            <Button title="+ Supplier" onPress={() => setAddSupOpen(true)} />
          ) : undefined
        }
      />

      <View style={{ flexDirection: "row", gap: 6 }}>
        {(["SUPPLIERS", "PURCHASES", "PRICES"] as const).map((t) => (
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            style={{
              flex: 1,
              paddingVertical: 10,
              borderRadius: 10,
              alignItems: "center",
              backgroundColor: tab === t ? colors.primary : colors.cardSurface,
              borderWidth: 1,
              borderColor: tab === t ? colors.primary : colors.border,
            }}
          >
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 12 }}>
              {t === "SUPPLIERS" ? "Suppliers" : t === "PURCHASES" ? "POs" : "Prices"}
            </Text>
          </Pressable>
        ))}
      </View>

      {tab === "SUPPLIERS" ? (
        suppliersQuery.isLoading ? (
          <Skeleton height={90} />
        ) : suppliersQuery.isError ? (
          <ErrorState
            message={(suppliersQuery.error as any)?.message || "Failed to load suppliers"}
            onRetry={() => void suppliersQuery.refetch()}
          />
        ) : suppliers.length === 0 ? (
          <EmptyState title="No suppliers added" description="Add vendors to track purchases and inward stock." />
        ) : (
          <View style={{ gap: spacing.sm }}>
            {suppliers.map((s) => (
              <Card key={s.id} style={{ gap: 4 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
                  {s.name}
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  {s.phone || "No phone"} {s.email ? `· ${s.email}` : ""}
                </Text>
              </Card>
            ))}
          </View>
        )
      ) : tab === "PURCHASES" ? (
        purchasesQuery.isLoading ? (
          <Skeleton height={90} />
        ) : purchases.length === 0 ? (
          <EmptyState title="No purchase orders" description="Inward purchase orders appear here." />
        ) : (
          <View style={{ gap: spacing.sm }}>
            {purchases.map((po) => (
              <Card key={po.id} style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <View>
                    <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
                      {po.poNumber || po.id.slice(0, 8)}
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                      {po.supplier?.name || "Vendor"} · {formatDateTime(po.createdAt)}
                    </Text>
                  </View>
                  <Badge
                    label={po.status}
                    tone={po.status === "RECEIVED" ? "success" : "warning"}
                  />
                </View>
                {po.totalPaise != null ? (
                  <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                    Total: {formatMoney(po.totalPaise)}
                  </Text>
                ) : null}
                {canApprove && po.status !== "RECEIVED" ? (
                  <Button
                    title="Receive PO into Stock"
                    variant="secondary"
                    onPress={() => receivePoMutation.mutate(po.id)}
                  />
                ) : null}
              </Card>
            ))}
          </View>
        )
      ) : (
        <View style={{ gap: spacing.sm }}>
          {canManage ? (
            <Button title="+ Set Supplier Price" onPress={() => setPriceModalOpen(true)} />
          ) : null}
          {pricesQuery.isLoading ? (
            <Skeleton height={90} />
          ) : (pricesQuery.data ?? []).length === 0 ? (
            <EmptyState title="No supplier prices" description="Set negotiated vendor rates per ingredient." />
          ) : (
            (pricesQuery.data ?? []).map((sp: any) => (
              <Card key={sp.id} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 14 }}>
                    {sp.inventoryItem?.name || "Item"}
                  </Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                    {sp.supplier?.name || "Supplier"}
                  </Text>
                </View>
                <Text style={{ color: colors.primary, fontWeight: "800", fontSize: 15 }}>
                  {formatMoney(sp.pricePaise)}
                </Text>
              </Card>
            ))
          )}
        </View>
      )}

      <BottomSheet visible={priceModalOpen} title="Set Supplier Price" onClose={() => setPriceModalOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>Select Supplier:</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {suppliers.slice(0, 6).map((s) => (
              <Button
                key={s.id}
                title={s.name}
                variant={(priceSupplierId || suppliers[0]?.id) === s.id ? "primary" : "secondary"}
                onPress={() => setPriceSupplierId(s.id)}
              />
            ))}
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>Select Inventory Item:</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(Array.isArray(inventoryItemsQuery.data)
              ? inventoryItemsQuery.data
              : inventoryItemsQuery.data?.items ?? []
            )
              .slice(0, 8)
              .map((inv: any) => (
                <Button
                  key={inv.id}
                  title={inv.name}
                  variant={priceItemId === inv.id ? "primary" : "secondary"}
                  onPress={() => setPriceItemId(inv.id)}
                />
              ))}
          </View>
          <Input
            label="Unit Price (₹)"
            value={priceRupees}
            onChangeText={setPriceRupees}
            keyboardType="decimal-pad"
            placeholder="120"
          />
          <Button
            title="Save Price"
            onPress={() => savePriceMutation.mutate()}
            loading={savePriceMutation.isPending}
          />
        </View>
      </BottomSheet>

      <BottomSheet visible={addSupOpen} title="Add Supplier" onClose={() => setAddSupOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Supplier Name" value={supName} onChangeText={setSupName} placeholder="Fresh Dairy Co." />
          <Input label="Phone" value={supPhone} onChangeText={setSupPhone} keyboardType="phone-pad" />
          <Input label="Email" value={supEmail} onChangeText={setSupEmail} keyboardType="email-address" />
          <Button
            title="Save Supplier"
            onPress={() => createSupplierMutation.mutate()}
            loading={createSupplierMutation.isPending}
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}
