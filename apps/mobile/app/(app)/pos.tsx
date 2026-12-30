import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { FlatList, Linking, Pressable, ScrollView, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShoppingCart } from "lucide-react-native";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import type {
  MenuItemDTO,
  OrderDTO,
  PaymentMethod,
  ServiceMode,
} from "@restronex/shared-types";
import { useAppSession } from "@/context/AppSessionContext";
import { useResponsive } from "@/hooks/useResponsive";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Header,
  Input,
  QuantitySelector,
  Screen,
  Skeleton,
} from "@/components/ui";
import { formatMoney, spacing } from "@/theme/tokens";
import { getCachedJson, setCachedJson } from "@/lib/storage";
import { fetchMenu, menuQueryKey } from "@/lib/menu-query";
import { getSessionScopeUser, posDraftKey } from "@/lib/session-scope";
import { generateIdempotencyKey } from "@/lib/offline-queue";
import { createRetryKey } from "@/lib/retry-key";
import { normalizeCreatedOrderResponse, type NormalizedOrderReceipt } from "@/lib/order-response";
import { shareReceiptText } from "@/lib/printer";
import { connectRememberedPrinter, printServerJobViaBluetooth } from "@/lib/bluetooth-printer";
import { hasMobilePermission } from "@/lib/permissions";

interface CartLine {
  menuItem: MenuItemDTO;
  variantId?: string;
  variantName?: string;
  addonIds?: string[];
  addonNames?: string[];
  unitPricePaise: number;
  quantity: number;
}


// Memoized so a cart tap or search keystroke re-renders only the cards whose data changed,
// not the whole grid.
const ProductCard = React.memo(function ProductCard({
  item,
  quantity,
  onPick,
}: {
  item: MenuItemDTO;
  quantity: number;
  onPick: (item: MenuItemDTO) => void;
}) {
  const colors = useThemeColors();
  const sizes = (item.variants ?? []).map((v) => v.pricePaise);
  const price = sizes.length > 0 ? `From ${formatMoney(Math.min(...sizes))}` : formatMoney(item.pricePaise);
  return (
    <Pressable
      style={{ flex: 1 }}
      onPress={() => onPick(item)}
      disabled={item.isSoldOut}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(item.isSoldOut) }}
      accessibilityLabel={`${item.name}, ${price}, ${item.isVeg ? "vegetarian" : "non-vegetarian"}. ${
        item.isSoldOut ? "Sold out" : quantity > 0 ? `${quantity} on this order. Tap to add` : "Tap to add"
      }`}
    >
      <Card
        style={{
          gap: 10,
          minHeight: 148,
          justifyContent: "space-between",
          borderWidth: 2,
          borderColor: quantity > 0 ? colors.primary : colors.border,
          opacity: item.isSoldOut ? 0.5 : 1,
        }}
      >
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Badge label={item.isVeg ? "VEG" : "NON-VEG"} tone={item.isVeg ? "success" : "danger"} />
          {item.isSoldOut ? <Badge label="SOLD OUT" tone="danger" /> : null}
          {quantity > 0 ? (
            <View
              style={{
                minWidth: 32,
                height: 32,
                paddingHorizontal: 8,
                borderRadius: 10,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: colors.primary,
              }}
            >
              <Text style={{ color: colors.white, fontSize: 16, fontWeight: "800" }}>{quantity}</Text>
            </View>
          ) : null}
        </View>
        <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 18 }} numberOfLines={3}>
          {item.name}
        </Text>
        <Text style={{ color: colors.primary, fontWeight: "800", fontSize: 20 }}>
          {price}
        </Text>
      </Card>
    </Pressable>
  );
});

export default function PosScreen() {
  const colors = useThemeColors();
  const qc = useQueryClient();
  const { isTablet } = useResponsive();
  const { api, context, activeOutletId, activeOutlet, isOnline, showToast } = useAppSession();
  const activeTenant = useMemo(
    () => context?.memberships.find((m) => m.tenantId === context.activeTenantId)?.tenant ?? null,
    [context]
  );
  const resolvedRestaurantName =
    activeTenant?.settings?.receiptHeader?.trim() || activeTenant?.name || "RestroNex POS";

  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [serviceMode, setServiceMode] = useState<ServiceMode>("DINE_IN");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | "SPLIT">("CASH");
  const [customerPhone, setCustomerPhone] = useState("");
  const [discountRupees, setDiscountRupees] = useState("");
  const [orderNotes, setOrderNotes] = useState("");
  const [splitCashRupees, setSplitCashRupees] = useState("");
  const [splitUpiRupees, setSplitUpiRupees] = useState("");
  const [splitCardRupees, setSplitCardRupees] = useState("");
  const [cartSheetOpen, setCartSheetOpen] = useState(false);
  const [variantTarget, setVariantTarget] = useState<MenuItemDTO | null>(null);
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([]);
  const [lastOrder, setLastOrder] = useState<NormalizedOrderReceipt | null>(null);
  const [checkoutKey] = useState(() => createRetryKey(() => generateIdempotencyKey("pos")));
  const [printing, setPrinting] = useState(false);
  const [printStatusMsg, setPrintStatusMsg] = useState<string | null>(null);
  const canDiscount = hasMobilePermission(context?.activeRole, "pos.apply_discount");
  // Device caches are keyed by signed-in user + restaurant so a shared counter phone never
  // shows one user's menu or unsent cart to another.
  const scopeUserId = getSessionScopeUser();
  const draftKey = posDraftKey(scopeUserId, context?.activeTenantId);

  // Same query key + fetcher as the session-time prefetch (src/lib/menu-query.ts), so the
  // first visit to POS reads the already-warmed cache instead of starting a request.
  const menuQuery = useQuery({
    queryKey: menuQueryKey(scopeUserId, context?.activeTenantId),
    queryFn: fetchMenu(api, scopeUserId, context?.activeTenantId),
    enabled: Boolean(context?.activeTenantId),
  });

  // An emptied cart ends the order, so the next one is new even if it is identical.
  useEffect(() => {
    if (cart.length === 0) checkoutKey.clear();
  }, [cart.length, checkoutKey]);

  const draftLoadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!draftKey) return;
    draftLoadedFor.current = null;
    setCart([]);
    void getCachedJson<CartLine[]>(draftKey).then((draft) => {
      if (draft && draft.length > 0) setCart(draft);
      draftLoadedFor.current = draftKey;
    });
  }, [draftKey]);

  useEffect(() => {
    // Only persist once this user's draft has been loaded, so an empty initial cart never
    // overwrites a saved draft, and one user's cart is never written under another key.
    if (!draftKey || draftLoadedFor.current !== draftKey) return;
    void setCachedJson(draftKey, cart);
  }, [cart, draftKey]);

  // Stable references: rebuilding these arrays on every render made `filteredItems` (and so
  // the product grid's data) change on every cart tap and keystroke, re-rendering every card.
  const categories = useMemo(() => menuQuery.data?.categories ?? [], [menuQuery.data]);
  const items = useMemo(
    () => (menuQuery.data?.items ?? []).filter((i) => i.isAvailable !== false),
    [menuQuery.data]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      const catMatch = selectedCategory === "ALL" || item.categoryId === selectedCategory;
      const qMatch = !q || item.name.toLowerCase().includes(q);
      return catMatch && qMatch;
    });
  }, [items, selectedCategory, search]);

  const addToCart = useCallback((
    item: MenuItemDTO,
    variant?: { id: string; name: string; pricePaise: number },
    addons?: Array<{ id: string; name: string; pricePaise: number }>
  ) => {
    const addonTotal = (addons || []).reduce((acc, a) => acc + Number(a.pricePaise || 0), 0);
    const unitPricePaise = (variant ? variant.pricePaise : item.pricePaise) + addonTotal;
    const addonKey = (addons || []).map((a) => a.id).sort().join(",");
    setCart((prev) => {
      const idx = prev.findIndex(
        (l) =>
          l.menuItem.id === item.id &&
          l.variantId === variant?.id &&
          (l.addonIds || []).slice().sort().join(",") === addonKey
      );
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + 1 };
        return copy;
      }
      return [
        ...prev,
        {
          menuItem: item,
          variantId: variant?.id,
          variantName: variant?.name,
          addonIds: (addons || []).map((a) => a.id),
          addonNames: (addons || []).map((a) => a.name),
          unitPricePaise,
          quantity: 1,
        },
      ];
    });
  }, []);

  const onPickProduct = useCallback(
    (item: MenuItemDTO) => {
      if ((item.variants && item.variants.length > 0) || (item.addons && item.addons.length > 0)) {
        setSelectedAddonIds([]);
        setVariantTarget(item);
      } else {
        addToCart(item);
      }
    },
    [addToCart]
  );

  const quantities = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const line of cart) counts[line.menuItem.id] = (counts[line.menuItem.id] ?? 0) + line.quantity;
    return counts;
  }, [cart]);

  const renderProduct = useCallback(
    ({ item }: { item: MenuItemDTO }) => (
      <ProductCard item={item} quantity={quantities[item.id] ?? 0} onPick={onPickProduct} />
    ),
    [onPickProduct, quantities]
  );

  const updateLineQty = (idx: number, nextQty: number) => {
    setCart((prev) => {
      if (nextQty <= 0) return prev.filter((_, i) => i !== idx);
      const copy = [...prev];
      copy[idx] = { ...copy[idx], quantity: nextQty };
      return copy;
    });
  };

  const estimatedSubtotal = cart.reduce((acc, l) => acc + l.unitPricePaise * l.quantity, 0);
  const totalCount = cart.reduce((acc, l) => acc + l.quantity, 0);

  const checkoutMutation = useMutation({
    mutationFn: async () => {
      if (!activeOutletId) throw new Error("Select an authorized outlet first");
      if (!isOnline) {
        throw new Error("Offline: draft saved locally. Reconnect to complete checkout & payment.");
      }
      const discountPaise = canDiscount
        ? Math.max(0, Math.round(Number(discountRupees || 0) * 100))
        : 0;
      const splitList =
        paymentMethod === "SPLIT"
          ? [
              { method: "CASH", amountPaise: Math.round(Number(splitCashRupees || 0) * 100) },
              { method: "UPI", amountPaise: Math.round(Number(splitUpiRupees || 0) * 100) },
              { method: "CARD", amountPaise: Math.round(Number(splitCardRupees || 0) * 100) },
            ].filter((s) => s.amountPaise > 0)
          : undefined;
      if (paymentMethod === "SPLIT" && (!splitList || splitList.length === 0)) {
        throw new Error("Enter at least one split tender amount (Cash, UPI, or Card).");
      }
      const payload = {
        outletId: activeOutletId,
        type: serviceMode,
        serviceMode,
        paymentMethod,
        splitPayments: splitList,
        discountPaise,
        customerPhone: customerPhone.trim() || undefined,
        notes: orderNotes.trim() || undefined,
        items: cart.map((l) => ({
          menuItemId: l.menuItem.id,
          name: l.menuItem.name,
          variantId: l.variantId,
          variantName: l.variantName,
          selectedAddons: (l.addonIds || []).map((optionId) => ({ optionId })),
          unitPricePaise: l.unitPricePaise,
          quantity: l.quantity,
        })),
      };
      const idempotencyKey = checkoutKey.keyFor(payload);
      const res = await api.post<{ order?: OrderDTO } & OrderDTO>(
        API_ENDPOINTS.orders,
        { ...payload, idempotencyKey },
        idempotencyKey
      );
      return normalizeCreatedOrderResponse(res);
    },
    onSuccess: (order) => {
      checkoutKey.clear();
      connectRememberedPrinter(); // usually ready by the time Print Receipt is tapped
      setCart([]);
      setCustomerPhone("");
      setDiscountRupees("");
      setOrderNotes("");
      setSplitCashRupees("");
      setSplitUpiRupees("");
      setSplitCardRupees("");
      setPrintStatusMsg(null);
      setCartSheetOpen(false);
      setLastOrder(order);
      showToast(`Order #${order.orderNumber} created`);
      void qc.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (err: any) => showToast(err?.message || "Checkout failed", "error"),
  });

  const renderCartPanel = () => (
    <View style={{ gap: spacing.md, paddingBottom: 24 }}>
      <View style={{ flexDirection: "row", gap: 6 }}>
        {(["DINE_IN", "TAKEAWAY", "DELIVERY"] as const).map((m) => (
          <Button
            key={m}
            title={m.replace("_", " ")}
            variant={serviceMode === m ? "primary" : "secondary"}
            onPress={() => setServiceMode(m)}
            style={{ flex: 1 }}
          />
        ))}
      </View>

      {cart.length === 0 ? (
        <EmptyState title="Cart is empty" description="Tap menu items to add to order." />
      ) : (
        cart.map((line, idx) => (
          <View
            key={`${line.menuItem.id}_${line.variantId || "base"}_${(line.addonIds || []).slice().sort().join("-")}`}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingVertical: 8,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
              gap: 8,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                {line.menuItem.name}
                {line.variantName ? ` (${line.variantName})` : ""}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                {formatMoney(line.unitPricePaise)} each
              </Text>
            </View>
            <QuantitySelector value={line.quantity} onChange={(q) => updateLineQty(idx, q)} />
          </View>
        ))
      )}

      <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
        {(["CASH", "UPI", "CARD", "SPLIT"] as const).map((pm) => (
          <Button
            key={pm}
            title={pm}
            variant={paymentMethod === pm ? "primary" : "secondary"}
            onPress={() => setPaymentMethod(pm)}
            style={{ flex: 1, minWidth: 72 }}
          />
        ))}
      </View>

      {paymentMethod === "SPLIT" ? (
        <View style={{ flexDirection: "row", gap: 6 }}>
          <View style={{ flex: 1 }}>
            <Input
              label="Cash (₹)"
              value={splitCashRupees}
              onChangeText={setSplitCashRupees}
              keyboardType="decimal-pad"
              placeholder="0"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Input
              label="UPI (₹)"
              value={splitUpiRupees}
              onChangeText={setSplitUpiRupees}
              keyboardType="decimal-pad"
              placeholder="0"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Input
              label="Card (₹)"
              value={splitCardRupees}
              onChangeText={setSplitCardRupees}
              keyboardType="decimal-pad"
              placeholder="0"
            />
          </View>
        </View>
      ) : null}

      <Input
        label="Customer Phone (Optional)"
        value={customerPhone}
        onChangeText={setCustomerPhone}
        keyboardType="phone-pad"
        placeholder="9876543210"
      />
      {canDiscount ? (
        <Input
          label="Discount (₹, Optional)"
          value={discountRupees}
          onChangeText={setDiscountRupees}
          keyboardType="decimal-pad"
          placeholder="0"
        />
      ) : null}
      <Input
        label="Order Notes (Optional)"
        value={orderNotes}
        onChangeText={setOrderNotes}
        placeholder="No onion, extra spicy..."
      />

      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: colors.textSecondary, fontWeight: "600" }}>
          Estimated Subtotal (Server calculates tax)
        </Text>
        <Text style={{ color: colors.textPrimary, fontSize: 18, fontWeight: "800" }}>
          {formatMoney(estimatedSubtotal)}
        </Text>
      </View>

      <Button
        title={isOnline ? "Place Order" : "Offline — Draft Saved"}
        disabled={cart.length === 0 || !isOnline}
        loading={checkoutMutation.isPending}
        onPress={() => checkoutMutation.mutate()}
      />
    </View>
  );

  return (
    <Screen scroll={false}>
      <View style={{ flex: 1, flexDirection: isTablet ? "row" : "column" }}>
        <View style={{ flex: 1, padding: spacing.lg, gap: spacing.md }}>
          <Header
            title="POS Terminal"
            subtitle={isOnline ? "Live menu & server pricing" : "Offline cached menu"}
            right={
              !isTablet ? (
                <Pressable
                  onPress={() => setCartSheetOpen(true)}
                  style={{
                    minHeight: 44,
                    paddingHorizontal: 14,
                    borderRadius: 12,
                    backgroundColor: colors.primary,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <ShoppingCart size={16} color={colors.white} />
                  <Text style={{ color: colors.white, fontWeight: "800" }}>
                    {totalCount} · {formatMoney(estimatedSubtotal)}
                  </Text>
                </Pressable>
              ) : null
            }
          />

          <Input
            value={search}
            onChangeText={setSearch}
            placeholder="Search menu items..."
          />

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 52, flexGrow: 0 }}>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Pressable
                onPress={() => setSelectedCategory("ALL")}
                style={{
                  paddingHorizontal: 20,
                  height: 52,
                  borderRadius: 999,
                  justifyContent: "center",
                  backgroundColor: selectedCategory === "ALL" ? colors.primary : colors.primarySurface,
                  borderWidth: 1,
                  borderColor: selectedCategory === "ALL" ? colors.primary : colors.border,
                }}
              >
                <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: "700" }}>
                  ALL
                </Text>
              </Pressable>
              {categories.map((c) => (
                <Pressable
                  key={c.id}
                  onPress={() => setSelectedCategory(c.id)}
                  style={{
                    paddingHorizontal: 20,
                    height: 52,
                    borderRadius: 999,
                    justifyContent: "center",
                    backgroundColor:
                      selectedCategory === c.id ? colors.primary : colors.primarySurface,
                    borderWidth: 1,
                    borderColor: selectedCategory === c.id ? colors.primary : colors.border,
                  }}
                >
                  <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: "700" }}>
                    {c.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>

          {menuQuery.isError && !menuQuery.data ? (
            <ErrorState
              message={(menuQuery.error as Error)?.message || "Could not load the menu"}
              onRetry={() => void menuQuery.refetch()}
            />
          ) : menuQuery.isPending ? (
            <View style={{ gap: 10 }}>
              <Skeleton height={104} />
              <Skeleton height={104} />
              <Skeleton height={104} />
            </View>
          ) : null}

          <FlatList
            ListEmptyComponent={
              menuQuery.isPending || (menuQuery.isError && !menuQuery.data) ? (
                <View />
              ) : (
                <EmptyState
                  title={search.trim() ? "No matching items" : "No items in this category"}
                  description={
                    search.trim() ? "Try a different search." : "Pick another category or add items in Menu."
                  }
                />
              )
            }
            data={filteredItems}
            keyExtractor={(item) => item.id}
            numColumns={isTablet ? 3 : 2}
            key={isTablet ? "tablet" : "phone"}
            columnWrapperStyle={{ gap: 10 }}
            contentContainerStyle={{ gap: 10, paddingBottom: 24 }}
            renderItem={renderProduct}
            initialNumToRender={12}
            maxToRenderPerBatch={12}
            windowSize={7}
            removeClippedSubviews
            keyboardShouldPersistTaps="handled"
          />
        </View>

        {isTablet ? (
          <View
            style={{
              width: 340,
              backgroundColor: colors.primarySurface,
              borderLeftWidth: 1,
              borderLeftColor: colors.border,
              padding: spacing.lg,
            }}
          >
            <Text style={{ color: colors.textPrimary, fontSize: 18, fontWeight: "800", marginBottom: 12 }}>
              Current Order ({totalCount})
            </Text>
            <ScrollView showsVerticalScrollIndicator={false}>{renderCartPanel()}</ScrollView>
          </View>
        ) : null}
      </View>

      <BottomSheet visible={cartSheetOpen} title="Current Order" onClose={() => setCartSheetOpen(false)}>
        {renderCartPanel()}
      </BottomSheet>

      <BottomSheet
        visible={Boolean(variantTarget)}
        title={variantTarget?.name || "Select Option"}
        onClose={() => setVariantTarget(null)}
      >
        <View style={{ gap: 10, paddingBottom: 24 }}>
          {(variantTarget?.addons || []).length > 0 ? (
            <View style={{ gap: 8 }}>
              <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: "700" }}>
                ADD-ONS (OPTIONAL)
              </Text>
              {(variantTarget?.addons || []).map((a) => {
                const selected = selectedAddonIds.includes(a.id);
                return (
                  <Button
                    key={a.id}
                    title={`${selected ? "✓ " : "+ "}${a.name} (${formatMoney(a.pricePaise)})`}
                    variant={selected ? "primary" : "secondary"}
                    onPress={() =>
                      setSelectedAddonIds((prev) =>
                        prev.includes(a.id) ? prev.filter((id) => id !== a.id) : [...prev, a.id]
                      )
                    }
                  />
                );
              })}
            </View>
          ) : null}

          {(variantTarget?.variants || []).length > 0 ? (
            (variantTarget?.variants || []).map((v) => (
              <Button
                key={v.id}
                title={`${v.name} — ${formatMoney(v.pricePaise)}`}
                variant="secondary"
                onPress={() => {
                  if (variantTarget) {
                    const chosenAddons = (variantTarget.addons || []).filter((a) =>
                      selectedAddonIds.includes(a.id)
                    );
                    addToCart(variantTarget, v, chosenAddons);
                  }
                  setVariantTarget(null);
                }}
              />
            ))
          ) : (
            <Button
              title="Add to Cart"
              onPress={() => {
                if (variantTarget) {
                  const chosenAddons = (variantTarget.addons || []).filter((a) =>
                    selectedAddonIds.includes(a.id)
                  );
                  addToCart(variantTarget, undefined, chosenAddons);
                }
                setVariantTarget(null);
              }}
            />
          )}
        </View>
      </BottomSheet>

      <BottomSheet
        visible={Boolean(lastOrder)}
        title={lastOrder ? `Order #${lastOrder.orderNumber} Confirmed` : ""}
        onClose={() => setLastOrder(null)}
      >
        {lastOrder ? (
          <View style={{ gap: 12, paddingBottom: 24 }}>
            <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: "700" }}>
              Total: {formatMoney(lastOrder.totalPaise)}
            </Text>
            <Button
              title="Share Receipt"
              onPress={() =>
                void shareReceiptText({
                  restaurantName:
                    lastOrder.receiptMeta?.restaurantName?.trim() || resolvedRestaurantName,
                  outletName: lastOrder.receiptMeta?.outletName || activeOutlet?.name || null,
                  gstin:
                    lastOrder.receiptMeta?.gstin !== undefined
                      ? lastOrder.receiptMeta.gstin
                      : activeTenant?.settings?.gstNumber ?? null,
                  fssai:
                    lastOrder.receiptMeta?.fssai !== undefined
                      ? lastOrder.receiptMeta.fssai
                      : activeTenant?.settings?.fssaiNumber ?? null,
                  footerText: activeTenant?.settings?.receiptFooter ?? null,
                  invoiceNumber: lastOrder.orderNumber,
                  date: new Date(lastOrder.createdAt).toLocaleString("en-IN"),
                  items: (lastOrder.items || []).map((i) => ({
                    name: i.name,
                    quantity: i.quantity,
                    unitPricePaise: i.unitPricePaise,
                    totalPaise: i.totalPaise,
                  })),
                  subtotalPaise: lastOrder.subtotalPaise,
                  taxPaise: lastOrder.taxPaise,
                  discountPaise: lastOrder.discountPaise,
                  totalPaise: lastOrder.totalPaise,
                  paymentMethod: paymentMethod === "SPLIT" ? "SPLIT" : paymentMethod,
                  paymentStatus: "RECORDED",
                })
              }
            />
            <Button
              title="Print Receipt"
              variant="secondary"
              loading={printing}
              onPress={async () => {
                setPrinting(true);
                // Same server job as before (de-duplicated per order, so retries never duplicate);
                // a Bluetooth printer paired with this phone is written to directly.
                try {
                  const res = await printServerJobViaBluetooth(api, { orderId: lastOrder.id });
                  setPrintStatusMsg(`${res.status}: ${res.message}`);
                  showToast(`${res.status}: ${res.message}`, res.status === "PRINTED" ? "success" : "error");
                } catch (err: any) {
                  setPrintStatusMsg(`FAILED: ${err?.message || "Print dispatch failed"}`);
                  showToast(err?.message || "Print dispatch failed", "error");
                } finally {
                  setPrinting(false);
                }
              }}
            />
            {printStatusMsg ? (
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                {printStatusMsg}
              </Text>
            ) : null}
            <Button
              title="Share via WhatsApp"
              variant="secondary"
              onPress={() =>
                void Linking.openURL(
                  `https://wa.me/?text=${encodeURIComponent(
                    `${
                      lastOrder.receiptMeta?.restaurantName?.trim() || resolvedRestaurantName
                    } Order #${lastOrder.orderNumber} — Total ${formatMoney(lastOrder.totalPaise)}`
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
