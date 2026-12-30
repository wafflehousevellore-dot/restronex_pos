import React, { useEffect, useMemo, useState } from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Linking, Pressable, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { createBulkSaleInputSchema } from "@restronex/validation";
import type {
  BulkSaleDTO,
  BulkSalePaymentStatus,
  InventoryItemDTO,
} from "@restronex/shared-types";
import { useAppSession } from "@/context/AppSessionContext";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  EmptyState,
  Header,
  Input,
  QuantitySelector,
  Screen,
} from "@/components/ui";
import { formatDateTime, formatMoney, spacing } from "@/theme/tokens";
import { generateIdempotencyKey } from "@/lib/offline-queue";
import { createRetryKey } from "@/lib/retry-key";
import { shareReceiptText } from "@/lib/printer";

interface WholesaleLine {
  item: InventoryItemDTO;
  quantity: number;
  unitPricePaise: number;
}

export default function WholesaleScreen() {
  const colors = useThemeColors();
  const qc = useQueryClient();
  const { api, context, activeOutletId, selectOutlet, isOnline, showToast } = useAppSession();
  const activeTenant = context?.memberships.find((m) => m.tenantId === context.activeTenantId)?.tenant;
  const resolvedRestaurantName =
    activeTenant?.settings?.receiptHeader?.trim() || activeTenant?.name || "RestroNex Wholesale";

  const [search, setSearch] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [paymentStatus, setPaymentStatus] = useState<BulkSalePaymentStatus>("PAID");
  const [lines, setLines] = useState<WholesaleLine[]>([]);
  const [createdInvoice, setCreatedInvoice] = useState<BulkSaleDTO | null>(null);

  const invQuery = useQuery({
    queryKey: ["inventory-wholesale", activeOutletId],
    queryFn: () =>
      api.get<{ items?: InventoryItemDTO[] } | InventoryItemDTO[]>(
        `${API_ENDPOINTS.inventory}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(activeOutletId),
  });

  const salesQuery = useQuery({
    queryKey: ["bulk-sales-history", activeOutletId],
    queryFn: () =>
      api.get<BulkSaleDTO[] | { bulkSales?: BulkSaleDTO[] }>(
        `${API_ENDPOINTS.bulkSales}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(activeOutletId),
  });

  const recentSales = Array.isArray(salesQuery.data)
    ? salesQuery.data
    : salesQuery.data?.bulkSales ?? [];

  const items: InventoryItemDTO[] = Array.isArray(invQuery.data)
    ? invQuery.data
    : invQuery.data?.items ?? [];

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => !q || i.name.toLowerCase().includes(q));
  }, [items, search]);

  const addItem = (item: InventoryItemDTO) => {
    setLines((prev) => {
      const existing = prev.find((l) => l.item.id === item.id);
      if (existing) {
        return prev.map((l) =>
          l.item.id === item.id ? { ...l, quantity: l.quantity + 1 } : l
        );
      }
      return [
        ...prev,
        {
          item,
          quantity: 1,
          unitPricePaise: item.sellingPricePaise || item.costPerUnitPaise || 0,
        },
      ];
    });
  };

  const totalPaise = lines.reduce((acc, l) => acc + l.quantity * l.unitPricePaise, 0);

  const [saleKey] = useState(() => createRetryKey(() => generateIdempotencyKey("ws")));
  useEffect(() => {
    if (lines.length === 0) saleKey.clear();
  }, [lines.length, saleKey]);

  const submitSale = useMutation({
    mutationFn: async () => {
      if (!isOnline) throw new Error("Wholesale sale requires an active internet connection.");
      if (!activeOutletId) throw new Error("Please select an authorized outlet.");

      const sale = {
        outletId: activeOutletId,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        paymentMethod: "CASH" as const,
        paymentStatus,
        items: lines.map((l) => ({
          inventoryItemId: l.item.id,
          quantity: l.quantity,
          sellingUnit: l.item.sellingUnit || l.item.unit,
          unitPricePaise: l.unitPricePaise,
        })),
      };
      const idempotencyKey = saleKey.keyFor(sale);
      const payload = { ...sale, idempotencyKey };

      const parsed = createBulkSaleInputSchema.safeParse(payload);
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);

      const res = await api.post<{ bulkSale: BulkSaleDTO }>(
        API_ENDPOINTS.bulkSales,
        parsed.data,
        idempotencyKey
      );
      return res.bulkSale;
    },
    onSuccess: (sale) => {
      saleKey.clear();
      setLines([]);
      setCustomerName("");
      setCustomerPhone("");
      setCreatedInvoice(sale);
      showToast(`Invoice ${sale.invoiceNumber} generated`);
      void qc.invalidateQueries({ queryKey: ["inventory-wholesale"] });
      void qc.invalidateQueries({ queryKey: ["bulk-sales-history"] });
      void qc.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (err: any) => showToast(err?.message || "Wholesale sale failed", "error"),
  });

  return (
    <Screen>
      <Header title="Wholesale Sales" subtitle="Multi-item B2B & bulk stock dispatch" />

      <Card style={{ gap: 8 }}>
        <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: "700" }}>
          FULFILLING OUTLET
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {(context?.outlets || []).map((o) => (
            <Button
              key={o.id}
              title={o.name}
              variant={o.id === activeOutletId ? "primary" : "secondary"}
              onPress={() => void selectOutlet(o.id)}
              style={{ minHeight: 40 }}
            />
          ))}
        </View>
      </Card>

      <Card style={{ gap: 10 }}>
        <Input
          label="Customer / Buyer Name"
          value={customerName}
          onChangeText={setCustomerName}
          placeholder="Hotel Grand"
        />
        <Input
          label="Buyer Phone"
          value={customerPhone}
          onChangeText={setCustomerPhone}
          keyboardType="phone-pad"
          placeholder="9876543210"
        />
        <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: "700" }}>
          PAYMENT STATUS
        </Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {(["PAID", "PARTIAL", "PENDING"] as const).map((st) => (
            <Button
              key={st}
              title={st}
              variant={paymentStatus === st ? "primary" : "secondary"}
              onPress={() => setPaymentStatus(st)}
              style={{ flex: 1, minHeight: 40 }}
            />
          ))}
        </View>
      </Card>

      <Input value={search} onChangeText={setSearch} placeholder="Search products to add..." />

      <View style={{ gap: 8 }}>
        {filteredItems.slice(0, 8).map((item) => (
          <Pressable key={item.id} onPress={() => addItem(item)}>
            <Card style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <View>
                <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>{item.name}</Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  Available: {item.currentStock} {item.unit}
                </Text>
              </View>
              <Badge label={`+ Add (${formatMoney(item.sellingPricePaise || item.costPerUnitPaise)})`} tone="primary" />
            </Card>
          </Pressable>
        ))}
      </View>

      <Card style={{ gap: 10 }}>
        <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: "800" }}>
          Selected Line Items ({lines.length})
        </Text>
        {lines.length === 0 ? (
          <EmptyState title="No items added yet" description="Tap products above to add to wholesale invoice." />
        ) : (
          lines.map((line) => (
            <View
              key={line.item.id}
              style={{
                gap: 8,
                paddingVertical: 8,
                borderTopWidth: 1,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "700", flex: 1 }}>
                  {line.item.name}
                </Text>
                <QuantitySelector
                  value={line.quantity}
                  onChange={(q) =>
                    setLines((prev) =>
                      q <= 0
                        ? prev.filter((l) => l.item.id !== line.item.id)
                        : prev.map((l) => (l.item.id === line.item.id ? { ...l, quantity: q } : l))
                    )
                  }
                />
              </View>
              <Input
                label={`Unit Price (₹ / ${line.item.unit})`}
                keyboardType="decimal-pad"
                value={(line.unitPricePaise / 100).toString()}
                onChangeText={(val) => {
                  const paise = Math.max(0, Math.round((parseFloat(val) || 0) * 100));
                  setLines((prev) =>
                    prev.map((l) => (l.item.id === line.item.id ? { ...l, unitPricePaise: paise } : l))
                  );
                }}
              />
            </View>
          ))
        )}
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingTop: 6 }}>
          <Text style={{ color: colors.textSecondary, fontWeight: "700" }}>Invoice Total</Text>
          <Text style={{ color: colors.textPrimary, fontSize: 20, fontWeight: "800" }}>
            {formatMoney(totalPaise)}
          </Text>
        </View>
        <Button
          title="Confirm Wholesale Sale"
          disabled={lines.length === 0 || !activeOutletId}
          loading={submitSale.isPending}
          onPress={() => submitSale.mutate()}
        />
      </Card>

      {recentSales.length > 0 ? (
        <Card style={{ gap: 10 }}>
          <Text style={{ color: colors.textPrimary, fontSize: 15, fontWeight: "800" }}>
            Recent Wholesale Invoices
          </Text>
          {recentSales.slice(0, 6).map((sale) => (
            <Pressable
              key={sale.id}
              onPress={() => setCreatedInvoice(sale)}
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                paddingVertical: 8,
                borderTopWidth: 1,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 13 }}>
                  {sale.invoiceNumber}
                  {sale.customerName ? ` · ${sale.customerName}` : ""}
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                  {formatDateTime(sale.createdAt)} · {sale.paymentMethod}
                </Text>
              </View>
              <View style={{ alignItems: "flex-end", gap: 4 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "800" }}>
                  {formatMoney(sale.totalPaise)}
                </Text>
                <Badge
                  label={sale.paymentStatus}
                  tone={
                    sale.paymentStatus === "PAID"
                      ? "success"
                      : sale.paymentStatus === "PARTIAL"
                      ? "warning"
                      : "danger"
                  }
                />
              </View>
            </Pressable>
          ))}
        </Card>
      ) : null}

      <BottomSheet
        visible={Boolean(createdInvoice)}
        title={createdInvoice ? `Invoice ${createdInvoice.invoiceNumber}` : ""}
        onClose={() => setCreatedInvoice(null)}
      >
        {createdInvoice ? (
          <View style={{ gap: 12, paddingBottom: 24 }}>
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 16 }}>
              Total: {formatMoney(createdInvoice.totalPaise)} · {createdInvoice.paymentStatus}
            </Text>
            <Button
              title="Share Invoice"
              onPress={() =>
                void shareReceiptText({
                  restaurantName: resolvedRestaurantName,
                  gstin: activeTenant?.settings?.gstNumber ?? null,
                  fssai: activeTenant?.settings?.fssaiNumber ?? null,
                  invoiceNumber: createdInvoice.invoiceNumber,
                  date: new Date(createdInvoice.createdAt).toLocaleString("en-IN"),
                  items: [],
                  subtotalPaise: createdInvoice.subtotalPaise,
                  taxPaise: createdInvoice.taxPaise,
                  discountPaise: createdInvoice.discountPaise,
                  totalPaise: createdInvoice.totalPaise,
                  paymentMethod: createdInvoice.paymentMethod,
                  paymentStatus: createdInvoice.paymentStatus,
                })
              }
            />
            <Button
              title="Send via WhatsApp"
              variant="secondary"
              onPress={() =>
                void Linking.openURL(
                  `https://wa.me/?text=${encodeURIComponent(
                    `Wholesale Invoice ${createdInvoice.invoiceNumber} — ${formatMoney(createdInvoice.totalPaise)} (${createdInvoice.paymentStatus})`
                  )}`
                )
              }
            />
          </View>
        ) : null}
      </BottomSheet>
    </Screen>
  );
}
