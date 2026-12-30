import React, { useCallback, useMemo, useState } from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Alert, FlatList, Pressable, Share, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import type { MenuCategoryDTO, MenuItemDTO } from "@restronex/shared-types";
import { useAppSession } from "@/context/AppSessionContext";
import { parseMenuCsv, serializeMenuToCsv } from "@/lib/menu-csv";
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
import { formatMoney, spacing } from "@/theme/tokens";

const EMPTY_CATEGORIES: MenuCategoryDTO[] = [];

export default function MenuManagementScreen() {
  const colors = useThemeColors();
  const qc = useQueryClient();
  const { api, context, activeOutletId, showToast } = useAppSession();
  const [search, setSearch] = useState("");
  const [selectedCat, setSelectedCat] = useState<string>("ALL");
  const [addOpen, setAddOpen] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvInput, setCsvInput] = useState(
    "Product Name,Category,Price (INR),Food Classification,SKU\nGarlic Bread,Pizza,149,VEG,GB-01"
  );
  const [itemName, setItemName] = useState("");
  const [itemPriceRupees, setItemPriceRupees] = useState("");
  const [isVeg, setIsVeg] = useState(true);

  const canEdit = ["OWNER", "MANAGER", "HEAD_OFFICE"].includes(
    (context?.activeRole || "").toUpperCase()
  );

  const menuQuery = useQuery({
    queryKey: ["menu-manage", activeOutletId],
    queryFn: () =>
      api.get<{ categories?: MenuCategoryDTO[]; items?: MenuItemDTO[] }>(
        `${API_ENDPOINTS.menu}?outletId=${activeOutletId || ""}&compact=1`
      ),
    enabled: Boolean(context?.activeTenantId),
  });

  const toggleMutation = useMutation({
    mutationFn: (item: MenuItemDTO) => {
      const available = item.isActive !== false && !item.isSoldOut && item.isAvailable !== false;
      return api.patch(API_ENDPOINTS.menu, {
        action: "toggle_stock",
        id: item.id,
        itemId: item.id,
        isSoldOut: available,
        isAvailable: !available,
      });
    },
    onMutate: async (item) => {
      const available = item.isActive !== false && !item.isSoldOut && item.isAvailable !== false;
      const nextAvailable = !available;
      qc.setQueryData<{ categories?: MenuCategoryDTO[]; items?: MenuItemDTO[] }>(
        ["menu-manage", activeOutletId],
        (prev) =>
          prev
            ? {
                ...prev,
                items: prev.items?.map((it) =>
                  it.id === item.id
                    ? { ...it, isSoldOut: !nextAvailable, isAvailable: nextAvailable }
                    : it
                ),
              }
            : prev
      );
    },
    onSuccess: () => {
      showToast("Menu availability updated");
      void qc.invalidateQueries({ queryKey: ["menu-manage"] });
      void qc.invalidateQueries({ queryKey: ["menu"] });
    },
    onError: (err: any) => {
      showToast(err?.message || "Failed to update item", "error");
      void qc.invalidateQueries({ queryKey: ["menu-manage"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (item: MenuItemDTO) =>
      api.delete<{ success?: boolean; archived?: boolean; message?: string }>(
        `${API_ENDPOINTS.menu}?type=item&id=${encodeURIComponent(item.id)}`
      ),
    onSuccess: (res, item) => {
      qc.setQueryData<{ categories?: MenuCategoryDTO[]; items?: MenuItemDTO[] }>(
        ["menu-manage", activeOutletId],
        (prev) =>
          prev
            ? {
                ...prev,
                items: prev.items?.filter((it) => it.id !== item.id),
              }
            : prev
      );
      showToast(res?.message || `Removed ${item.name}`);
      void qc.invalidateQueries({ queryKey: ["menu-manage"] });
      void qc.invalidateQueries({ queryKey: ["menu"] });
      void qc.invalidateQueries({ queryKey: ["menu-for-recipes"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to delete item", "error"),
  });

  const confirmDeleteItem = useCallback(
    (item: MenuItemDTO) => {
      Alert.alert(
        "Delete Menu Item",
        `Remove "${item.name}" from active menus? Items with past orders are archived automatically.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: () => deleteMutation.mutate(item),
          },
        ]
      );
    },
    [deleteMutation]
  );

  const createMutation = useMutation({
    mutationFn: () => {
      const catId =
        selectedCat !== "ALL"
          ? selectedCat
          : menuQuery.data?.categories?.[0]?.id;
      return api.post(API_ENDPOINTS.menu, {
        type: "item",
        name: itemName.trim(),
        pricePaise: Math.round(Number(itemPriceRupees || 0) * 100),
        categoryId: catId,
        isVeg,
        isAvailable: true,
      });
    },
    onSuccess: () => {
      showToast("Menu item created");
      setAddOpen(false);
      setItemName("");
      setItemPriceRupees("");
      void qc.invalidateQueries({ queryKey: ["menu-manage"] });
      void qc.invalidateQueries({ queryKey: ["menu"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to create item", "error"),
  });

  const categories = menuQuery.data?.categories ?? EMPTY_CATEGORIES;

  const csvImportMutation = useMutation({
    mutationFn: async () => {
      const { items: parsed, errors } = parseMenuCsv(csvInput, categories);
      if (parsed.length === 0) {
        throw new Error(errors[0] || "No valid CSV rows to import.");
      }
      let imported = 0;
      for (const row of parsed) {
        await api.post(API_ENDPOINTS.menu, {
          type: "item",
          name: row.name,
          categoryId: row.categoryId,
          pricePaise: row.pricePaise,
          isVeg: row.isVeg,
          sku: row.sku,
        });
        imported++;
      }
      return { imported, errors };
    },
    onSuccess: (res) => {
      showToast(`Imported ${res.imported} menu item(s)`);
      setCsvOpen(false);
      void qc.invalidateQueries({ queryKey: ["menu-manage"] });
      void qc.invalidateQueries({ queryKey: ["menu"] });
    },
    onError: (err: any) => showToast(err?.message || "CSV import failed", "error"),
  });

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (menuQuery.data?.items ?? [])
      .filter((i) => i.isActive !== false)
      .map((i) => ({
        ...i,
        isAvailable: i.isActive !== false && i.isSoldOut !== true && i.isAvailable !== false,
      }))
      .filter((i) => {
        const matchCat = selectedCat === "ALL" || i.categoryId === selectedCat;
        const matchSearch = !q || i.name.toLowerCase().includes(q);
        return matchCat && matchSearch;
      });
  }, [menuQuery.data?.items, selectedCat, search]);

  const renderMenuItem = useCallback(
    ({ item }: { item: MenuItemDTO }) => (
      <Card style={{ gap: 8, marginBottom: spacing.sm }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
              {item.name}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
              {formatMoney(item.pricePaise)} · {item.isVeg ? "VEG" : "NON-VEG"}
              {item.variants?.length ? ` · ${item.variants.length} variants` : ""}
              {item.addons?.length ? ` · ${item.addons.length} addons` : ""}
            </Text>
          </View>
          <Badge
            label={item.isAvailable ? "AVAILABLE" : "OUT OF STOCK"}
            tone={item.isAvailable ? "success" : "danger"}
          />
        </View>
        {canEdit ? (
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              title={item.isAvailable ? "Mark Out of Stock" : "Mark Available"}
              variant="secondary"
              onPress={() => toggleMutation.mutate(item)}
              style={{ flex: 1 }}
            />
            <Button
              title="Delete"
              variant="danger"
              onPress={() => confirmDeleteItem(item)}
              loading={deleteMutation.isPending && deleteMutation.variables?.id === item.id}
            />
          </View>
        ) : null}
      </Card>
    ),
    [colors.textPrimary, colors.textSecondary, canEdit, toggleMutation, confirmDeleteItem, deleteMutation]
  );

  return (
    <Screen scroll={false}>
      <View style={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.sm }}>
        <Header
          title="Menu & Pricing"
          subtitle={`${items.length} active item(s)`}
          right={
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Button
                title="CSV"
                variant="secondary"
                onPress={() => setCsvOpen(true)}
              />
              {canEdit ? <Button title="+ Item" onPress={() => setAddOpen(true)} /> : null}
            </View>
          }
        />

        <Input placeholder="Search menu items..." value={search} onChangeText={setSearch} />

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Pressable
            onPress={() => setSelectedCat("ALL")}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 7,
              borderRadius: 999,
              backgroundColor: selectedCat === "ALL" ? colors.primary : colors.cardSurface,
            }}
          >
            <Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: "700" }}>ALL</Text>
          </Pressable>
          {categories.map((c) => (
            <Pressable
              key={c.id}
              onPress={() => setSelectedCat(c.id)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 999,
                backgroundColor: selectedCat === c.id ? colors.primary : colors.cardSurface,
              }}
            >
              <Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: "700" }}>
                {c.name}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {menuQuery.isLoading ? (
        <View style={{ paddingHorizontal: spacing.lg }}>
          <Skeleton height={100} />
        </View>
      ) : menuQuery.isError ? (
        <View style={{ paddingHorizontal: spacing.lg }}>
          <ErrorState
            message={(menuQuery.error as any)?.message || "Failed to load menu"}
            onRetry={() => void menuQuery.refetch()}
          />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={renderMenuItem}
          initialNumToRender={12}
          maxToRenderPerBatch={10}
          windowSize={5}
          removeClippedSubviews
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 36 }}
          ListEmptyComponent={
            <EmptyState title="No menu items" description="Add categories and items to start selling." />
          }
        />
      )}

      <BottomSheet visible={addOpen} title="Add Menu Item" onClose={() => setAddOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Item Name" value={itemName} onChangeText={setItemName} placeholder="Paneer Tikka" />
          <Input
            label="Price (₹)"
            value={itemPriceRupees}
            onChangeText={setItemPriceRupees}
            keyboardType="decimal-pad"
            placeholder="249"
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              title="VEG"
              variant={isVeg ? "primary" : "secondary"}
              onPress={() => setIsVeg(true)}
              style={{ flex: 1 }}
            />
            <Button
              title="NON-VEG"
              variant={!isVeg ? "primary" : "secondary"}
              onPress={() => setIsVeg(false)}
              style={{ flex: 1 }}
            />
          </View>
          <Button
            title="Create Item"
            onPress={() => createMutation.mutate()}
            loading={createMutation.isPending}
          />
        </View>
      </BottomSheet>

      <BottomSheet visible={csvOpen} title="Menu CSV Import / Export" onClose={() => setCsvOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Button
            title="Export Current Menu CSV"
            variant="secondary"
            onPress={() => {
              const csv = serializeMenuToCsv(menuQuery.data?.items ?? [], categories);
              void Share.share({ message: csv, title: "restronex-menu.csv" });
            }}
          />
          {canEdit ? (
            <>
              <Input
                label="Paste CSV Rows (Name, Category, Price, VEG/NON_VEG, SKU)"
                value={csvInput}
                onChangeText={setCsvInput}
                multiline
                numberOfLines={5}
                style={{ minHeight: 110, textAlignVertical: "top" }}
              />
              <Button
                title="Import CSV Items"
                onPress={() => csvImportMutation.mutate()}
                loading={csvImportMutation.isPending}
              />
            </>
          ) : null}
        </View>
      </BottomSheet>
    </Screen>
  );
}
