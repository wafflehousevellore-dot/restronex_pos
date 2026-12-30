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
import { formatDateTime, spacing } from "@/theme/tokens";
import { hasMobilePermission } from "@/lib/permissions";

interface TableItem {
  id: string;
  number: string;
  capacity: number;
  area?: string;
  status: string;
}

interface ReservationItem {
  id: string;
  customerName: string;
  customerPhone?: string;
  partySize: number;
  reservedAt: string;
  status: string;
}

export default function TablesAndReservationsScreen() {
  const colors = useThemeColors();
  const qc = useQueryClient();
  const { api, context, activeOutletId, showToast } = useAppSession();
  const [tab, setTab] = useState<"TABLES" | "RESERVATIONS">("TABLES");
  const [createTableOpen, setCreateTableOpen] = useState(false);
  const [tableNumber, setTableNumber] = useState("");
  const [capacity, setCapacity] = useState("4");
  const [area, setArea] = useState("Main Hall");

  const [resOpen, setResOpen] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [partySize, setPartySize] = useState("2");

  const canManage = hasMobilePermission(context?.activeRole, "tables.manage");

  const tablesQuery = useQuery({
    queryKey: ["tables", activeOutletId],
    queryFn: () =>
      api.get<{ tables?: TableItem[] } | TableItem[]>(
        `${API_ENDPOINTS.tables}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId),
  });

  const reservationsQuery = useQuery({
    queryKey: ["reservations", activeOutletId],
    queryFn: () =>
      api.get<{ reservations?: ReservationItem[] } | ReservationItem[]>(
        `${API_ENDPOINTS.reservations}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId) && tab === "RESERVATIONS",
  });

  const createTableMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.tables, {
        outletId: activeOutletId,
        number: tableNumber.trim(),
        capacity: Number(capacity || 4),
        area: area.trim() || "Main Hall",
      }),
    onSuccess: () => {
      showToast("Table added");
      setCreateTableOpen(false);
      setTableNumber("");
      void qc.invalidateQueries({ queryKey: ["tables"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to create table", "error"),
  });

  const updateTableStatusMutation = useMutation({
    mutationFn: (payload: { tableId: string; status: string }) =>
      api.patch(API_ENDPOINTS.tables, {
        id: payload.tableId,
        tableId: payload.tableId,
        status: payload.status,
        outletId: activeOutletId,
      }),
    onSuccess: () => {
      showToast("Table status updated");
      void qc.invalidateQueries({ queryKey: ["tables"] });
    },
    onError: (err: any) => showToast(err?.message || "Table update failed", "error"),
  });

  const deleteTableMutation = useMutation({
    mutationFn: (tableId: string) =>
      api.delete(`${API_ENDPOINTS.tables}?tableId=${encodeURIComponent(tableId)}`),
    onSuccess: (_res, tableId) => {
      qc.setQueryData<{ tables?: TableItem[] } | TableItem[]>(["tables", activeOutletId], (prev) => {
        if (!prev) return prev;
        return Array.isArray(prev)
          ? prev.filter((t) => t.id !== tableId)
          : { ...prev, tables: prev.tables?.filter((t) => t.id !== tableId) };
      });
      showToast("Table deleted");
      void qc.invalidateQueries({ queryKey: ["tables"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to delete table", "error"),
  });

  const createReservationMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.reservations, {
        outletId: activeOutletId,
        customerName: guestName.trim(),
        customerPhone: guestPhone.trim(),
        partySize: Number(partySize || 2),
        reservedAt: new Date(Date.now() + 3600_000).toISOString(),
      }),
    onSuccess: () => {
      showToast("Reservation created");
      setResOpen(false);
      setGuestName("");
      setGuestPhone("");
      void qc.invalidateQueries({ queryKey: ["reservations"] });
    },
    onError: (err: any) => showToast(err?.message || "Reservation failed", "error"),
  });

  const tables: TableItem[] = Array.isArray(tablesQuery.data)
    ? tablesQuery.data
    : tablesQuery.data?.tables ?? [];
  const reservations: ReservationItem[] = Array.isArray(reservationsQuery.data)
    ? reservationsQuery.data
    : reservationsQuery.data?.reservations ?? [];

  return (
    <Screen>
      <Header
        title="Tables & Reservations"
        subtitle={`${tables.length} table(s)`}
        right={
          canManage ? (
            <Button
              title={tab === "TABLES" ? "+ Table" : "+ Booking"}
              onPress={() => (tab === "TABLES" ? setCreateTableOpen(true) : setResOpen(true))}
            />
          ) : undefined
        }
      />

      <View style={{ flexDirection: "row", gap: 8 }}>
        {(["TABLES", "RESERVATIONS"] as const).map((t) => (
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
              {t === "TABLES" ? "Floor Plan" : "Reservations"}
            </Text>
          </Pressable>
        ))}
      </View>

      {tab === "TABLES" ? (
        tablesQuery.isLoading ? (
          <Skeleton height={100} />
        ) : tablesQuery.isError ? (
          <ErrorState
            message={(tablesQuery.error as any)?.message || "Failed to load tables"}
            onRetry={() => void tablesQuery.refetch()}
          />
        ) : tables.length === 0 ? (
          <EmptyState title="No tables configured" description="Add tables for dine-in service." />
        ) : (
          <View style={{ gap: spacing.sm }}>
            {tables.map((t) => {
              const nextStatus = t.status === "AVAILABLE" ? "OCCUPIED" : "AVAILABLE";
              return (
                <Card key={t.id} style={{ gap: 8 }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                    <View>
                      <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 16 }}>
                        Table {t.number}
                      </Text>
                      <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                        {t.area || "Main Hall"} · Seats {t.capacity}
                      </Text>
                    </View>
                    <Badge
                      label={t.status}
                      tone={t.status === "AVAILABLE" ? "success" : "warning"}
                    />
                  </View>
                  {canManage ? (
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <Button
                        title={`Mark ${nextStatus}`}
                        variant="secondary"
                        onPress={() =>
                          updateTableStatusMutation.mutate({ tableId: t.id, status: nextStatus })
                        }
                        style={{ flex: 1 }}
                      />
                      <Button
                        title="Delete"
                        variant="danger"
                        onPress={() =>
                          Alert.alert(
                            "Delete Table",
                            `Remove Table ${t.number}? Active unpaid bills must be settled first.`,
                            [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Delete",
                                style: "destructive",
                                onPress: () => deleteTableMutation.mutate(t.id),
                              },
                            ]
                          )
                        }
                      />
                    </View>
                  ) : null}
                </Card>
              );
            })}
          </View>
        )
      ) : reservationsQuery.isLoading ? (
        <Skeleton height={90} />
      ) : reservations.length === 0 ? (
        <EmptyState title="No upcoming reservations" description="Create a booking to reserve a table." />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {reservations.map((r) => (
            <Card key={r.id} style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
                  {r.customerName} ({r.partySize} guests)
                </Text>
                <Badge label={r.status} tone="primary" />
              </View>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                {r.customerPhone || "No phone"} · {formatDateTime(r.reservedAt)}
              </Text>
            </Card>
          ))}
        </View>
      )}

      <BottomSheet visible={createTableOpen} title="Add Table" onClose={() => setCreateTableOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Table Number" value={tableNumber} onChangeText={setTableNumber} placeholder="T-01" />
          <Input label="Capacity" value={capacity} onChangeText={setCapacity} keyboardType="number-pad" />
          <Input label="Floor Area" value={area} onChangeText={setArea} placeholder="Main Hall" />
          <Button
            title="Create Table"
            onPress={() => createTableMutation.mutate()}
            loading={createTableMutation.isPending}
          />
        </View>
      </BottomSheet>

      <BottomSheet visible={resOpen} title="New Reservation" onClose={() => setResOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Guest Name" value={guestName} onChangeText={setGuestName} placeholder="Aarav Sharma" />
          <Input label="Phone" value={guestPhone} onChangeText={setGuestPhone} keyboardType="phone-pad" />
          <Input label="Party Size" value={partySize} onChangeText={setPartySize} keyboardType="number-pad" />
          <Button
            title="Save Reservation"
            onPress={() => createReservationMutation.mutate()}
            loading={createReservationMutation.isPending}
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}
