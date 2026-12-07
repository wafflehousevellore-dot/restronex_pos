import React, { useState } from "react";
import { Alert, Pressable, Share, Text, View } from "react-native";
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
import { colors, formatMoney, spacing } from "@/theme/tokens";

export default function MenuManagementScreen() {
  const qc = useQueryClient();
  const { api, context, activeOutletId, showToast } = useAppSession();
  const [tab, setTab] = useState<"ITEMS" | "ADDONS">("ITEMS");
  const [search, setSearch] = useState("");
  const [selectedCat, setSelectedCat] = useState<string>("ALL");
  const [addOpen, setAddOpen] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [addonOpen, setAddonOpen] = useState(false);
  const [linkItem, setLinkItem] = useState<MenuItemDTO | null>(null);
  const [linkedGroupIds, setLinkedGroupIds] = useState<string[]>([]);
  const [groupName, setGroupName] = useState("");
  const [selectionType, setSelectionType] = useState<"SINGLE" | "MULTIPLE">("MULTIPLE");
  const [optionName, setOptionName] = useState("");
  const [optionPriceRupees, setOptionPriceRupees] = useState("30");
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
        `${API_ENDPOINTS.menu}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId),
  });

  const addonsQuery = useQuery({
    queryKey: ["menu-addons", activeOutletId],
    queryFn: () =>
      api.get<{ groups?: any[] } | any[]>(
        `${API_ENDPOINTS.menuAddons}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId) && (tab === "ADDONS" || Boolean(linkItem)),
  });

  const createGroupMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.menuAddons, {
        action: "create_group",
        outletId: activeOutletId || undefined,
        name: groupName.trim(),
        selectionType,
        minSelections: 0,
        maxSelections: selectionType === "SINGLE" ? 1 : 5,
        options: optionName.trim()
          ? [{ name: optionName.trim(), pricePaise: Math.round(Number(optionPriceRupees || 0) * 100) }]
          : [],
      }),
    onSuccess: () => {
      showToast("Add-on group created");
      setAddonOpen(false);
      setGroupName("");
      setOptionName("");
      void qc.invalidateQueries({ queryKey: ["menu-addons"] });
      void qc.invalidateQueries({ queryKey: ["menu"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to create add-on group", "error"),
  });

  const deleteGroupMutation = useMutation({
    mutationFn: (id: string) =>
      api.delete(`${API_ENDPOINTS.menuAddons}?id=${encodeURIComponent(id)}`),
    onSuccess: () => {
      showToast("Add-on group archived");
      void qc.invalidateQueries({ queryKey: ["menu-addons"] });
    },
    onError: (err: any) => showToast(err?.message || "Delete failed", "error"),
  });

  const setProductGroupsMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.menuAddons, {
        action: "set_product_groups",
        menuItemId: linkItem?.id,
        addonGroupIds: linkedGroupIds,
        outletId: activeOutletId || undefined,
      }),
    onSuccess: () => {
      showToast("Product add-ons updated");
      setLinkItem(null);
      void qc.invalidateQueries({ queryKey: ["menu-manage"] });
      void qc.invalidateQueries({ queryKey: ["menu"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to link add-ons", "error"),
  });

  const toggleMutation = useMutation({
    mutationFn: (item: MenuItemDTO) =>
      api.patch(API_ENDPOINTS.menu, {
        id: item.id,
        itemId: item.id,
        isAvailable: !item.isAvailable,
      }),
    onSuccess: () => {
      showToast("Menu availability updated");
      void qc.invalidateQueries({ queryKey: ["menu-manage"] });
      void qc.invalidateQueries({ queryKey: ["menu"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to update item", "error"),
  });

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

  const categories = menuQuery.data?.categories ?? [];
  const items = (menuQuery.data?.items ?? []).filter((i) => {
    const matchCat = selectedCat === "ALL" || i.categoryId === selectedCat;
    const matchSearch =
      !search.trim() || i.name.toLowerCase().includes(search.toLowerCase());
    return matchCat && matchSearch;
  });

  return (
    <Screen>
      <Header
        title="Menu & Pricing"
        subtitle={`${items.length} menu item(s)`}
        right={
          <View style={{ flexDirection: "row", gap: 6 }}>
            <Button
              title="CSV"
              variant="secondary"
              onPress={() => setCsvOpen(true)}
            />
            {canEdit ? (
              <Button
                title={tab === "ADDONS" ? "+ Group" : "+ Item"}
                onPress={() => (tab === "ADDONS" ? setAddonOpen(true) : setAddOpen(true))}
              />
            ) : null}
          </View>
        }
      />

      <View style={{ flexDirection: "row", gap: 8 }}>
        {(["ITEMS", "ADDONS"] as const).map((t) => (
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            style={{
              flex: 1,
              paddingVertical: 9,
              borderRadius: 10,
              alignItems: "center",
              backgroundColor: tab === t ? colors.primary : colors.cardSurface,
              borderWidth: 1,
              borderColor: tab === t ? colors.primary : colors.border,
            }}
          >
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 12 }}>
              {t === "ITEMS" ? "MENU ITEMS" : "ADD-ON GROUPS"}
            </Text>
          </Pressable>
        ))}
      </View>

      {tab === "ADDONS" ? (
        <View style={{ gap: spacing.sm }}>
          {addonsQuery.isLoading ? (
            <Skeleton height={90} />
          ) : addonsQuery.isError ? (
            <ErrorState
              message={(addonsQuery.error as any)?.message || "Failed to load add-ons"}
              onRetry={() => void addonsQuery.refetch()}
            />
          ) : (
            (() => {
              const groups = Array.isArray(addonsQuery.data)
                ? addonsQuery.data
                : addonsQuery.data?.groups ?? [];
              if (groups.length === 0) {
                return (
                  <EmptyState
                    title="No add-on groups"
                    description="Create add-on groups like Extra Cheese, Toppings, or Spice Level."
                  />
                );
              }
              return groups.map((g: any) => (
                <Card key={g.id} style={{ gap: 6 }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                    <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
                      {g.name}
                    </Text>
                    <Badge label={g.selectionType || "MULTIPLE"} tone="default" />
                  </View>
                  <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                    {(g.options || []).map((o: any) => `${o.name} (+${formatMoney(o.pricePaise || 0)})`).join(", ") || "No options yet"}
                  </Text>
                  {canEdit ? (
                    <Button
                      title="Archive Group"
                      variant="danger"
                      onPress={() =>
                        Alert.alert("Archive Add-on Group", `Archive "${g.name}"?`, [
                          { text: "Cancel", style: "cancel" },
                          { text: "Archive", style: "destructive", onPress: () => deleteGroupMutation.mutate(g.id) },
                        ])
                      }
                    />
                  ) : null}
                </Card>
              ));
            })()
          )}
        </View>
      ) : (
        <>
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

      {menuQuery.isLoading ? (
        <Skeleton height={100} />
      ) : menuQuery.isError ? (
        <ErrorState
          message={(menuQuery.error as any)?.message || "Failed to load menu"}
          onRetry={() => void menuQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState title="No menu items" description="Add categories and items to start selling." />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {items.map((item) => (
            <Card key={item.id} style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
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
                    title="Add-ons"
                    variant="secondary"
                    onPress={() => {
                      setLinkItem(item);
                      setLinkedGroupIds((item as any).addonGroupIds || []);
                    }}
                  />
                </View>
              ) : null}
            </Card>
          ))}
        </View>
      )}
        </>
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

      <BottomSheet visible={addonOpen} title="Create Add-on Group" onClose={() => setAddonOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Group Name" value={groupName} onChangeText={setGroupName} placeholder="Extra Toppings" />
          <View style={{ flexDirection: "row", gap: 8 }}>
            {(["SINGLE", "MULTIPLE"] as const).map((st) => (
              <Button
                key={st}
                title={st}
                variant={selectionType === st ? "primary" : "secondary"}
                onPress={() => setSelectionType(st)}
                style={{ flex: 1 }}
              />
            ))}
          </View>
          <Input label="First Option Name (optional)" value={optionName} onChangeText={setOptionName} placeholder="Extra Cheese" />
          <Input label="Option Price (₹)" value={optionPriceRupees} onChangeText={setOptionPriceRupees} keyboardType="decimal-pad" />
          <Button
            title="Create Group"
            onPress={() => createGroupMutation.mutate()}
            loading={createGroupMutation.isPending}
          />
        </View>
      </BottomSheet>

      <BottomSheet
        visible={Boolean(linkItem)}
        title={`Link Add-ons: ${linkItem?.name || ""}`}
        onClose={() => setLinkItem(null)}
      >
        <View style={{ gap: spacing.sm, paddingBottom: 24 }}>
          {(Array.isArray(addonsQuery.data) ? addonsQuery.data : addonsQuery.data?.groups ?? []).map((g: any) => {
            const active = linkedGroupIds.includes(g.id);
            return (
              <Button
                key={g.id}
                title={`${active ? "✓ " : ""}${g.name}`}
                variant={active ? "primary" : "secondary"}
                onPress={() =>
                  setLinkedGroupIds((prev) =>
                    prev.includes(g.id) ? prev.filter((id) => id !== g.id) : [...prev, g.id]
                  )
                }
              />
            );
          })}
          <Button
            title="Save Product Add-ons"
            onPress={() => setProductGroupsMutation.mutate()}
            loading={setProductGroupsMutation.isPending}
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}
