import React, { useState } from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Alert, Pressable, Text, View } from "react-native";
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
import { formatDateTime, formatMoney, spacing } from "@/theme/tokens";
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
  const colors = useThemeColors();
  const qc = useQueryClient();
  const { api, context, activeOutletId, showToast } = useAppSession();
  const [tab, setTab] = useState<"SUPPLIERS" | "PURCHASES">("SUPPLIERS");
  const [addSupOpen, setAddSupOpen] = useState(false);
  const [supName, setSupName] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [supEmail, setSupEmail] = useState("");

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

  const deleteSupplierMutation = useMutation({
    mutationFn: (supplierId: string) =>
      api.delete(`${API_ENDPOINTS.suppliers}?supplierId=${encodeURIComponent(supplierId)}`),
    onSuccess: () => {
      showToast("Supplier deleted");
      void qc.invalidateQueries({ queryKey: ["suppliers"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to delete supplier", "error"),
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

      <View style={{ flexDirection: "row", gap: 8 }}>
        {(["SUPPLIERS", "PURCHASES"] as const).map((t) => (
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
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 13 }}>
              {t === "SUPPLIERS" ? "Suppliers" : "Purchase Orders"}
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
              <Card key={s.id} style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
                      {s.name}
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                      {s.phone || "No phone"} {s.email ? `· ${s.email}` : ""}
                    </Text>
                  </View>
                  {canManage ? (
                    <Button
                      title="Delete"
                      variant="danger"
                      onPress={() =>
                        Alert.alert("Delete Supplier", `Delete supplier "${s.name}"?`, [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Delete",
                            style: "destructive",
                            onPress: () => deleteSupplierMutation.mutate(s.id),
                          },
                        ])
                      }
                    />
                  ) : null}
                </View>
              </Card>
            ))}
          </View>
        )
      ) : purchasesQuery.isLoading ? (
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
      )}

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
