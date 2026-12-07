import React from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Settings, TrendingUp } from "lucide-react-native";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import type { InventoryItemDTO, OrderDTO } from "@restronex/shared-types";
import { useAppSession } from "@/context/AppSessionContext";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Header,
  Screen,
  Skeleton,
} from "@/components/ui";
import { colors, formatDateTime, formatMoney, spacing } from "@/theme/tokens";
import { useResponsive } from "@/hooks/useResponsive";

export default function DashboardScreen() {
  const router = useRouter();
  const { isTablet } = useResponsive();
  const { api, context, activeOutlet, activeOutletId, isOnline, lastSyncedAt, isSyncing, syncTransportMode, lastSyncLatencyMs, triggerLiveSync } = useAppSession();

  const ordersQuery = useQuery({
    queryKey: ["orders", activeOutletId],
    queryFn: () =>
      api.get<{ orders?: OrderDTO[] } | OrderDTO[]>(
        `${API_ENDPOINTS.orders}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId),
  });

  const inventoryQuery = useQuery({
    queryKey: ["inventory-summary", activeOutletId],
    queryFn: () =>
      api.get<{ items?: InventoryItemDTO[] } | InventoryItemDTO[]>(
        `${API_ENDPOINTS.inventory}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId),
  });

  const orders: OrderDTO[] = Array.isArray(ordersQuery.data)
    ? ordersQuery.data
    : ordersQuery.data?.orders ?? [];
  const items: InventoryItemDTO[] = Array.isArray(inventoryQuery.data)
    ? inventoryQuery.data
    : inventoryQuery.data?.items ?? [];

  const todayStr = new Date().toDateString();
  const todayOrders = orders.filter((o) => new Date(o.createdAt).toDateString() === todayStr);
  const todayRevenuePaise = todayOrders
    .filter((o) => o.status !== "CANCELLED")
    .reduce((acc, o) => acc + Number(o.totalPaise || 0), 0);
  const lowStockItems = items.filter(
    (i) => Number(i.currentStock) <= Number(i.lowStockThreshold || 0)
  );

  const activeTenant = context?.memberships.find(
    (m) => m.tenantId === context.activeTenantId
  )?.tenant;

  return (
    <Screen>
      <Header
        title={activeTenant?.name || "Dashboard"}
        subtitle={`${activeOutlet?.name || "All Outlets"} · ${context?.activeRole || "Staff"}`}
        right={
          <Pressable
            onPress={() => router.push("/(app)/settings")}
            testID="settings-button"
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              backgroundColor: colors.primarySurface,
              borderWidth: 1,
              borderColor: colors.border,
              alignItems: "center",
              justifyContent: "center",
            }}
            accessibilityLabel="Settings"
          >
            <Settings size={20} color={colors.textPrimary} />
          </Pressable>
        }
      />

      <Card style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
          <Badge
            label={
              !isOnline
                ? "OFFLINE"
                : isSyncing
                ? "SYNCING"
                : syncTransportMode === "sse_live"
                ? "SSE LIVE"
                : "POLL FALLBACK"
            }
            tone={isOnline ? (syncTransportMode === "sse_live" ? "success" : "primary") : "warning"}
          />
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
            {lastSyncedAt ? `Updated ${formatDateTime(lastSyncedAt)}` : "Connected"}
            {lastSyncLatencyMs != null ? ` · ${lastSyncLatencyMs}ms` : ""}
          </Text>
        </View>
        <Button title="Sync" variant="secondary" onPress={() => void triggerLiveSync("manual")} />
      </Card>

      {ordersQuery.isError ? (
        <ErrorState
          message={(ordersQuery.error as Error).message}
          onRetry={() => void ordersQuery.refetch()}
        />
      ) : null}

      {ordersQuery.isLoading ? (
        <View style={{ gap: spacing.md }}>
          <Skeleton height={96} />
          <Skeleton height={96} />
        </View>
      ) : (
        <View style={{ flexDirection: isTablet ? "row" : "column", gap: spacing.md }}>
          <Card style={{ flex: 1, gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: "700" }}>
                TODAY&apos;S REVENUE
              </Text>
              <TrendingUp size={16} color={colors.primary} />
            </View>
            <Text style={{ color: colors.textPrimary, fontSize: 26, fontWeight: "800" }}>
              {formatMoney(todayRevenuePaise)}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
              {todayOrders.length} orders today
            </Text>
          </Card>

          <Card style={{ flex: 1, gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: "700" }}>
                LOW STOCK ALERTS
              </Text>
              <AlertTriangle
                size={16}
                color={lowStockItems.length > 0 ? colors.warning : colors.success}
              />
            </View>
            <Text style={{ color: colors.textPrimary, fontSize: 26, fontWeight: "800" }}>
              {lowStockItems.length}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
              of {items.length} tracked materials
            </Text>
          </Card>
        </View>
      )}

      <Card style={{ gap: spacing.sm }}>
        <Text style={{ color: colors.textPrimary, fontSize: 15, fontWeight: "800" }}>
          Quick Operations
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button
            title="New POS Order"
            onPress={() => router.push("/(app)/pos")}
            style={{ flex: 1, minWidth: 140 }}
          />
          <Button
            title="Wholesale Sale"
            variant="secondary"
            onPress={() => router.push("/(app)/wholesale")}
            style={{ flex: 1, minWidth: 140 }}
          />
        </View>
      </Card>

      {lowStockItems.length > 0 ? (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: colors.textPrimary, fontSize: 15, fontWeight: "800" }}>
              Low Stock Warnings
            </Text>
            <Pressable onPress={() => router.push("/(app)/inventory")}>
              <Text style={{ color: colors.primary, fontWeight: "700", fontSize: 13 }}>
                Manage <ArrowRight size={12} color={colors.primary} />
              </Text>
            </Pressable>
          </View>
          {lowStockItems.slice(0, 4).map((it) => (
            <View
              key={it.id}
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                paddingVertical: 6,
                borderTopWidth: 1,
                borderTopColor: colors.border,
              }}
            >
              <Text style={{ color: colors.textPrimary, fontWeight: "600" }}>{it.name}</Text>
              <Badge label={`${it.currentStock} ${it.unit}`} tone="warning" />
            </View>
          ))}
        </Card>
      ) : null}

      <Card style={{ gap: 10 }}>
        <Text style={{ color: colors.textPrimary, fontSize: 15, fontWeight: "800" }}>
          Recent Orders
        </Text>
        {orders.slice(0, 5).map((o) => (
          <View
            key={o.id}
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
              paddingVertical: 8,
              borderTopWidth: 1,
              borderTopColor: colors.border,
            }}
          >
            <View>
              <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                #{o.orderNumber} · {o.serviceMode}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                {formatDateTime(o.createdAt)}
              </Text>
            </View>
            <View style={{ alignItems: "flex-end", gap: 4 }}>
              <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                {formatMoney(o.totalPaise)}
              </Text>
              <Badge
                label={o.status}
                tone={
                  o.status === "COMPLETED"
                    ? "success"
                    : o.status === "CANCELLED"
                    ? "danger"
                    : "primary"
                }
              />
            </View>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
