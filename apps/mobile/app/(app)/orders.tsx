import React, { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import type { OrderDTO, OrderStatus } from "@restronex/shared-types";
import { useAppSession } from "@/context/AppSessionContext";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Header,
  Screen,
  Skeleton,
} from "@/components/ui";
import { colors, formatDateTime, formatMoney, spacing } from "@/theme/tokens";
import { enqueueOfflineMutation, generateIdempotencyKey } from "@/lib/offline-queue";
import { hasAnyMobilePermission, hasMobilePermission } from "@/lib/permissions";
import { shareReceiptText } from "@/lib/printer";

const STATUS_TABS: Array<"ALL" | OrderStatus> = [
  "ALL",
  "NEW",
  "ACCEPTED",
  "PREPARING",
  "READY",
  "COMPLETED",
  "CANCELLED",
];

const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  NEW: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "READY",
  READY: "COMPLETED",
};

export default function OrdersScreen() {
  const qc = useQueryClient();
  const { api, context, activeOutletId, isOnline, showToast } = useAppSession();
  const [filter, setFilter] = useState<"ALL" | OrderStatus>("ALL");
  const [selectedOrder, setSelectedOrder] = useState<OrderDTO | null>(null);

  const ordersQuery = useQuery({
    queryKey: ["orders", activeOutletId],
    queryFn: () =>
      api.get<{ orders?: OrderDTO[] } | OrderDTO[]>(
        `${API_ENDPOINTS.orders}?outletId=${activeOutletId || ""}`
      ),
  });

  const updateStatus = useMutation({
    mutationFn: async ({ orderId, status }: { orderId: string; status: OrderStatus }) => {
      if (!isOnline) {
        await enqueueOfflineMutation({
          kind: "ORDER_STATUS",
          endpoint: API_ENDPOINTS.orders,
          method: "PATCH",
          payload: { orderId, status, outletId: activeOutletId },
          idempotencyKey: generateIdempotencyKey("ord_stat"),
        });
        return { queued: true };
      }
      return api.patch(API_ENDPOINTS.orders, { orderId, status, outletId: activeOutletId });
    },
    onSuccess: (res: any) => {
      showToast(res?.queued ? "Status update queued offline" : "Order status updated");
      setSelectedOrder(null);
      void qc.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (err: any) => showToast(err?.message || "Update failed", "error"),
  });

  const reprintMutation = useMutation({
    mutationFn: (orderId: string) =>
      api.post<any>(API_ENDPOINTS.printJobs, {
        outletId: activeOutletId,
        orderId,
        jobType: "BILL",
      }),
    onSuccess: (res: any) => {
      showToast(res?.message || "Bill reprint queued");
      void qc.invalidateQueries({ queryKey: ["print-jobs"] });
    },
    onError: (err: any) => showToast(err?.message || "Reprint failed", "error"),
  });

  const orders: OrderDTO[] = Array.isArray(ordersQuery.data)
    ? ordersQuery.data
    : ordersQuery.data?.orders ?? [];
  const filtered = filter === "ALL" ? orders : orders.filter((o) => o.status === filter);

  return (
    <Screen>
      <Header title="Orders & Kitchen" subtitle={`${filtered.length} order(s)`} />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 48 }}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {STATUS_TABS.map((s) => (
            <Pressable
              key={s}
              onPress={() => setFilter(s)}
              style={{
                paddingHorizontal: 14,
                height: 40,
                borderRadius: 999,
                justifyContent: "center",
                backgroundColor: filter === s ? colors.primary : colors.primarySurface,
                borderWidth: 1,
                borderColor: filter === s ? colors.primary : colors.border,
              }}
            >
              <Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: "700" }}>
                {s}
              </Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>

      {ordersQuery.isLoading ? <Skeleton height={110} /> : null}
      {ordersQuery.isError ? (
        <ErrorState
          message={(ordersQuery.error as Error).message}
          onRetry={() => void ordersQuery.refetch()}
        />
      ) : null}

      {!ordersQuery.isLoading && filtered.length === 0 ? (
        <EmptyState title="No orders in this status" description="New POS & QR orders appear here." />
      ) : null}

      <View style={{ gap: spacing.md }}>
        {filtered.map((order) => (
          <Pressable key={order.id} onPress={() => setSelectedOrder(order)}>
            <Card style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: "800" }}>
                  #{order.orderNumber}
                </Text>
                <Badge
                  label={order.status}
                  tone={
                    order.status === "COMPLETED"
                      ? "success"
                      : order.status === "CANCELLED"
                      ? "danger"
                      : "primary"
                  }
                />
              </View>
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                {order.serviceMode}
                {order.tableNumber ? ` · Table ${order.tableNumber}` : ""}
                {order.customerName ? ` · ${order.customerName}` : ""}
              </Text>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  {formatDateTime(order.createdAt)}
                </Text>
                <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: "800" }}>
                  {formatMoney(order.totalPaise)}
                </Text>
              </View>
            </Card>
          </Pressable>
        ))}
      </View>

      <BottomSheet
        visible={Boolean(selectedOrder)}
        title={selectedOrder ? `Order #${selectedOrder.orderNumber}` : ""}
        onClose={() => setSelectedOrder(null)}
      >
        {selectedOrder ? (
          <View style={{ gap: 12, paddingBottom: 24 }}>
            <Text style={{ color: colors.textSecondary }}>
              Status: {selectedOrder.status} · Total: {formatMoney(selectedOrder.totalPaise)}
            </Text>
            {(selectedOrder.items || []).map((it) => (
              <View
                key={it.id}
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  paddingVertical: 6,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                }}
              >
                <Text style={{ color: colors.textPrimary }}>
                  {it.name} x{it.quantity}
                </Text>
                <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                  {formatMoney(it.totalPaise)}
                </Text>
              </View>
            ))}
            {NEXT_STATUS[selectedOrder.status] &&
            hasAnyMobilePermission(context?.activeRole, ["orders.update", "kitchen.update_status"]) ? (
              <Button
                title={`Mark as ${NEXT_STATUS[selectedOrder.status]}`}
                loading={updateStatus.isPending}
                onPress={() =>
                  updateStatus.mutate({
                    orderId: selectedOrder.id,
                    status: NEXT_STATUS[selectedOrder.status]!,
                  })
                }
              />
            ) : null}
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button
                title="Reprint Bill"
                variant="secondary"
                loading={reprintMutation.isPending}
                onPress={() => reprintMutation.mutate(selectedOrder.id)}
                style={{ flex: 1 }}
              />
              <Button
                title="Share Receipt"
                variant="secondary"
                onPress={() =>
                  void shareReceiptText({
                    restaurantName: context?.memberships[0]?.tenant?.name || "RestroNex",
                    invoiceNumber: selectedOrder.orderNumber,
                    date: formatDateTime(selectedOrder.createdAt),
                    items: (selectedOrder.items || []).map((it) => ({
                      name: it.name,
                      quantity: it.quantity,
                      unitPricePaise: it.unitPricePaise,
                      totalPaise: it.totalPaise,
                    })),
                    subtotalPaise: selectedOrder.subtotalPaise ?? selectedOrder.totalPaise,
                    taxPaise: selectedOrder.taxPaise ?? 0,
                    discountPaise: selectedOrder.discountPaise ?? 0,
                    totalPaise: selectedOrder.totalPaise,
                    paymentMethod: selectedOrder.paymentMethod || "COUNTER",
                    paymentStatus: selectedOrder.paymentStatus || "PAID",
                  })
                }
                style={{ flex: 1 }}
              />
            </View>
            {selectedOrder.status !== "CANCELLED" &&
            selectedOrder.status !== "COMPLETED" &&
            hasMobilePermission(context?.activeRole, "orders.cancel") ? (
              <Button
                title="Cancel Order"
                variant="danger"
                loading={updateStatus.isPending}
                onPress={() =>
                  updateStatus.mutate({ orderId: selectedOrder.id, status: "CANCELLED" })
                }
              />
            ) : null}
          </View>
        ) : null}
      </BottomSheet>
    </Screen>
  );
}
