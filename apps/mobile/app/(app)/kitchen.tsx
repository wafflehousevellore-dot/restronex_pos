import React, { useState } from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Pressable, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { useAppSession } from "@/context/AppSessionContext";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Header,
  Input,
  Screen,
  Skeleton,
} from "@/components/ui";
import { formatDateTime, spacing } from "@/theme/tokens";
import { hasMobilePermission } from "@/lib/permissions";

interface KdsOrderItem {
  id: string;
  name: string;
  quantity: number;
  variantName?: string;
  notes?: string;
  prepStatus?: string;
}

interface KdsTicket {
  id: string;
  orderNumber: string;
  status: string;
  serviceMode?: string;
  type?: string;
  tableNumber?: string;
  priority?: string;
  createdAt: string;
  items?: KdsOrderItem[];
}

const KDS_FILTERS = ["ACTIVE", "PLACED", "ACCEPTED", "PREPARING", "READY", "COMPLETED"] as const;

export default function KitchenDisplayScreen() {
  const colors = useThemeColors();
  const qc = useQueryClient();
  const { api, context, activeOutletId, showToast } = useAppSession();
  const [filter, setFilter] = useState<(typeof KDS_FILTERS)[number]>("ACTIVE");
  const [search, setSearch] = useState("");
  const canUpdate = hasMobilePermission(context?.activeRole, "kitchen.update_status");
  const canManage = hasMobilePermission(context?.activeRole, "kitchen.manage_orders");

  const kdsQuery = useQuery({
    queryKey: ["kds", activeOutletId],
    queryFn: () =>
      api.get<{ orders?: KdsTicket[]; tickets?: KdsTicket[] } | KdsTicket[]>(
        `${API_ENDPOINTS.kds}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId),
    refetchInterval: 10_000,
  });

  const transitionMutation = useMutation({
    mutationFn: (payload: { orderId: string; status?: string; action?: string; priority?: string }) =>
      api.patch(API_ENDPOINTS.kds, { ...payload, outletId: activeOutletId }),
    onSuccess: () => {
      showToast("KDS ticket updated");
      void qc.invalidateQueries({ queryKey: ["kds"] });
      void qc.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (err: any) => showToast(err?.message || "KDS update failed", "error"),
  });

  const tickets: KdsTicket[] = Array.isArray(kdsQuery.data)
    ? kdsQuery.data
    : kdsQuery.data?.orders ?? kdsQuery.data?.tickets ?? [];

  const filtered = tickets.filter((t) => {
    const matchesSearch =
      !search.trim() ||
      t.orderNumber?.toLowerCase().includes(search.toLowerCase()) ||
      (t.items || []).some((i) => i.name.toLowerCase().includes(search.toLowerCase()));
    if (!matchesSearch) return false;
    if (filter === "ACTIVE") {
      return !["COMPLETED", "CANCELLED", "CLOSED"].includes(t.status);
    }
    return t.status === filter;
  });

  return (
    <Screen>
      <Header
        title="Kitchen Display (KDS)"
        subtitle={`${filtered.length} active KOT ticket(s)`}
        right={
          <Button
            title="Refresh"
            variant="secondary"
            onPress={() => void kdsQuery.refetch()}
          />
        }
      />

      <Input
        placeholder="Search order # or dish..."
        value={search}
        onChangeText={setSearch}
      />

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {KDS_FILTERS.map((f) => {
          const active = f === filter;
          return (
            <Pressable
              key={f}
              onPress={() => setFilter(f)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 999,
                backgroundColor: active ? colors.primary : colors.cardSurface,
                borderWidth: 1,
                borderColor: active ? colors.primary : colors.border,
              }}
            >
              <Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: "700" }}>
                {f}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {kdsQuery.isLoading ? (
        <View style={{ gap: 10 }}>
          <Skeleton height={110} />
          <Skeleton height={110} />
        </View>
      ) : kdsQuery.isError ? (
        <ErrorState
          message={(kdsQuery.error as any)?.message || "Failed to load KDS"}
          onRetry={() => void kdsQuery.refetch()}
        />
      ) : filtered.length === 0 ? (
        <EmptyState title="Kitchen queue is clear" description="No KOT tickets match this filter." />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {filtered.map((ticket) => {
            const nextStatus =
              ticket.status === "NEW" || ticket.status === "PLACED" || ticket.status === "OPEN"
                ? "PREPARING"
                : ticket.status === "ACCEPTED"
                ? "PREPARING"
                : ticket.status === "PREPARING"
                ? "READY"
                : ticket.status === "READY"
                ? "COMPLETED"
                : null;

            return (
              <Card key={ticket.id} style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <View>
                    <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 16 }}>
                      #{ticket.orderNumber}
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                      {ticket.serviceMode || ticket.type || "DINE_IN"}
                      {ticket.tableNumber ? ` · Table ${ticket.tableNumber}` : ""} ·{" "}
                      {formatDateTime(ticket.createdAt)}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    {ticket.priority === "RUSH" ? <Badge label="RUSH" tone="danger" /> : null}
                    <Badge
                      label={ticket.status}
                      tone={
                        ticket.status === "READY"
                          ? "success"
                          : ticket.status === "PREPARING"
                          ? "warning"
                          : "primary"
                      }
                    />
                  </View>
                </View>

                <View style={{ gap: 4, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 }}>
                  {(ticket.items || []).map((item) => (
                    <Text key={item.id} style={{ color: colors.textPrimary, fontSize: 14 }}>
                      {item.quantity}x {item.name}
                      {item.variantName ? ` (${item.variantName})` : ""}
                      {item.notes ? ` — ${item.notes}` : ""}
                    </Text>
                  ))}
                </View>

                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
                  {canUpdate && nextStatus ? (
                    <Button
                      title={`Mark ${nextStatus}`}
                      onPress={() =>
                        transitionMutation.mutate({ orderId: ticket.id, status: nextStatus })
                      }
                      loading={transitionMutation.isPending}
                      style={{ flex: 1 }}
                    />
                  ) : null}
                  {canManage ? (
                    <Button
                      title="Reprint KOT"
                      variant="secondary"
                      onPress={() =>
                        transitionMutation.mutate({ orderId: ticket.id, action: "REPRINT_KOT" })
                      }
                    />
                  ) : null}
                </View>
              </Card>
            );
          })}
        </View>
      )}
    </Screen>
  );
}
