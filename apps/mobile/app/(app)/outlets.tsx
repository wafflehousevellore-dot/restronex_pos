import React, { useState } from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { useAppSession } from "@/context/AppSessionContext";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  ErrorState,
  Header,
  Input,
  Screen,
  Skeleton,
} from "@/components/ui";
import { spacing } from "@/theme/tokens";

export default function OutletsAndTaxScreen() {
  const colors = useThemeColors();
  const qc = useQueryClient();
  const { api, context, activeOutletId, selectOutlet, refreshContext, showToast } =
    useAppSession();
  const [addOpen, setAddOpen] = useState(false);
  const [outletName, setOutletName] = useState("");
  const [outletCity, setOutletCity] = useState("");
  const [taxRate, setTaxRate] = useState("");

  const isOwner = ["OWNER", "HEAD_OFFICE"].includes((context?.activeRole || "").toUpperCase());

  const outletsQuery = useQuery({
    queryKey: ["outlets-list", context?.activeTenantId],
    queryFn: () => api.get<{ outlets?: any[] } | any[]>(API_ENDPOINTS.outlets),
    enabled: Boolean(context?.activeTenantId),
  });

  const taxQuery = useQuery({
    queryKey: ["tax-config", activeOutletId],
    queryFn: () => api.get<any>(`${API_ENDPOINTS.tax}?outletId=${activeOutletId || ""}`),
    enabled: Boolean(context?.activeTenantId),
  });

  const createOutletMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.outlets, {
        name: outletName.trim(),
        city: outletCity.trim(),
      }),
    onSuccess: async () => {
      showToast("Outlet created");
      setAddOpen(false);
      setOutletName("");
      setOutletCity("");
      await refreshContext();
      void qc.invalidateQueries({ queryKey: ["outlets-list"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to create outlet", "error"),
  });

  const saveTaxMutation = useMutation({
    mutationFn: () =>
      api.patch(API_ENDPOINTS.tax, {
        outletId: activeOutletId,
        gstRate: Number(taxRate || 5),
      }),
    onSuccess: () => {
      showToast("Tax configuration updated");
      void qc.invalidateQueries({ queryKey: ["tax-config"] });
    },
    onError: (err: any) => showToast(err?.message || "Tax update failed", "error"),
  });

  const outlets = Array.isArray(outletsQuery.data)
    ? outletsQuery.data
    : outletsQuery.data?.outlets ?? context?.outlets ?? [];

  return (
    <Screen>
      <Header
        title="Outlets & Tax Settings"
        subtitle={`${outlets.length} outlet(s)`}
        right={isOwner ? <Button title="+ Outlet" onPress={() => setAddOpen(true)} /> : undefined}
      />

      {outletsQuery.isLoading ? (
        <Skeleton height={90} />
      ) : outletsQuery.isError ? (
        <ErrorState
          message={(outletsQuery.error as any)?.message || "Failed to load outlets"}
          onRetry={() => void outletsQuery.refetch()}
        />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {outlets.map((o: any) => {
            const active = o.id === activeOutletId;
            return (
              <Card key={o.id} style={{ gap: 6 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <View>
                    <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
                      {o.name}
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                      {o.city || "India"} · {o.status || "ACTIVE"}
                    </Text>
                  </View>
                  <Badge label={active ? "ACTIVE" : "SWITCH"} tone={active ? "primary" : "neutral"} />
                </View>
                {!active ? (
                  <Button
                    title="Select Outlet"
                    variant="secondary"
                    onPress={() => void selectOutlet(o.id)}
                  />
                ) : null}
              </Card>
            );
          })}
        </View>
      )}

      <Card style={{ gap: spacing.sm }}>
        <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
          GST & Tax Configuration
        </Text>
        <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
          Current GST Rate: {taxQuery.data?.gstRate ?? taxQuery.data?.taxRate ?? "Server Default"}%
        </Text>
        {isOwner ? (
          <>
            <Input
              label="Update GST Rate (%)"
              placeholder="5"
              value={taxRate}
              onChangeText={setTaxRate}
              keyboardType="decimal-pad"
            />
            <Button
              title="Save Tax Settings"
              variant="secondary"
              onPress={() => saveTaxMutation.mutate()}
              loading={saveTaxMutation.isPending}
            />
          </>
        ) : null}
      </Card>

      <BottomSheet visible={addOpen} title="Add New Outlet" onClose={() => setAddOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Outlet Name" value={outletName} onChangeText={setOutletName} placeholder="HSR Layout" />
          <Input label="City" value={outletCity} onChangeText={setOutletCity} placeholder="Bengaluru" />
          <Button
            title="Create Outlet"
            onPress={() => createOutletMutation.mutate()}
            loading={createOutletMutation.isPending}
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}
