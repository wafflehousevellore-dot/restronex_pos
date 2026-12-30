import React, { useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { useAppSession } from "@/context/AppSessionContext";
import { useThemeColors } from "@/theme/ThemeProvider";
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
  const [formOpen, setFormOpen] = useState(false);
  const [editingOutletId, setEditingOutletId] = useState<string | null>(null);
  const [outletName, setOutletName] = useState("");
  const [outletAddress, setOutletAddress] = useState("");
  const [outletCity, setOutletCity] = useState("");
  const [outletPhone, setOutletPhone] = useState("");
  const [taxRate, setTaxRate] = useState("");
  const [gstin, setGstin] = useState("");
  const [fssai, setFssai] = useState("");

  const role = (context?.activeRole || "").toUpperCase();
  const isOwner = ["OWNER", "HEAD_OFFICE"].includes(role);
  const canManageTax = ["OWNER", "HEAD_OFFICE", "MANAGER"].includes(role);

  const outletsQuery = useQuery({
    queryKey: ["outlets-list", context?.activeTenantId],
    queryFn: () => api.get<{ outlets?: any[] } | any[]>(API_ENDPOINTS.outlets),
    enabled: Boolean(context?.activeTenantId),
  });

  const taxQuery = useQuery({
    queryKey: ["tax-config", context?.activeTenantId, activeOutletId],
    queryFn: () => api.get<any>(`${API_ENDPOINTS.tax}?outletId=${activeOutletId || ""}`),
    enabled: Boolean(context?.activeTenantId),
  });

  useEffect(() => {
    if (!taxQuery.data) return;
    if (taxQuery.data.totalRateBps != null) {
      setTaxRate(String(Number(taxQuery.data.totalRateBps) / 100));
    }
    setGstin(taxQuery.data.policy?.gstNumber || "");
    setFssai(taxQuery.data.fssaiNumber || "");
  }, [taxQuery.data]);

  const openCreateModal = () => {
    setEditingOutletId(null);
    setOutletName("");
    setOutletAddress("");
    setOutletCity("");
    setOutletPhone("");
    setFormOpen(true);
  };

  const openEditModal = (o: any) => {
    setEditingOutletId(o.id);
    setOutletName(o.name || "");
    setOutletAddress(o.address || "");
    setOutletCity(o.city || "");
    setOutletPhone(o.phone || "");
    setFormOpen(true);
  };

  const saveOutletMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: outletName.trim(),
        address: outletAddress.trim(),
        city: outletCity.trim(),
        phone: outletPhone.trim(),
      };
      if (editingOutletId) {
        return api.patch(API_ENDPOINTS.outlets, { outletId: editingOutletId, ...payload });
      }
      return api.post(API_ENDPOINTS.outlets, payload);
    },
    onSuccess: async () => {
      showToast(editingOutletId ? "Outlet updated" : "Outlet created");
      setFormOpen(false);
      setEditingOutletId(null);
      await refreshContext();
      void qc.invalidateQueries({ queryKey: ["outlets-list"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to save outlet", "error"),
  });

  const deleteOutletMutation = useMutation({
    mutationFn: (outletId: string) =>
      api.delete(`${API_ENDPOINTS.outlets}?outletId=${encodeURIComponent(outletId)}`),
    onSuccess: async () => {
      showToast("Outlet deactivated");
      await refreshContext();
      void qc.invalidateQueries({ queryKey: ["outlets-list"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to deactivate outlet", "error"),
  });

  const saveTaxMutation = useMutation({
    mutationFn: async () => {
      await api.post(API_ENDPOINTS.tax, {
        gstPct: Number(taxRate || 0),
      });
      await api.patch(API_ENDPOINTS.tax, {
        gstNumber: gstin.replace(/\s/g, "").toUpperCase(),
        fssaiNumber: fssai.replace(/\s/g, ""),
      });
    },
    onSuccess: async () => {
      showToast("GST rate and tax numbers updated");
      await refreshContext();
      void qc.invalidateQueries({ queryKey: ["tax-config"] });
      void qc.invalidateQueries({ queryKey: ["restaurant-settings"] });
    },
    onError: (err: any) => showToast(err?.message || "Tax update failed", "error"),
  });

  const outlets = Array.isArray(outletsQuery.data)
    ? outletsQuery.data
    : outletsQuery.data?.outlets ?? context?.outlets ?? [];

  const currentGstPct =
    taxQuery.data?.totalRateBps != null
      ? Number(taxQuery.data.totalRateBps) / 100
      : null;

  return (
    <Screen>
      <Header
        title="Outlets & Tax Settings"
        subtitle={`${outlets.length} outlet(s)`}
        right={isOwner ? <Button title="+ Outlet" onPress={openCreateModal} /> : undefined}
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
              <Card key={o.id} style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
                      {o.name}
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                      {[o.address, o.city].filter(Boolean).join(", ") || "India"} · {o.status || "ACTIVE"}
                    </Text>
                  </View>
                  <Badge label={active ? "ACTIVE" : o.status === "INACTIVE" ? "INACTIVE" : "READY"} tone={active ? "primary" : "neutral"} />
                </View>
                <View style={{ flexDirection: "row", gap: spacing.sm }}>
                  {!active && o.status !== "INACTIVE" ? (
                    <Button
                      title="Select"
                      variant="secondary"
                      onPress={() => void selectOutlet(o.id)}
                      style={{ flex: 1 }}
                    />
                  ) : null}
                  {isOwner ? (
                    <Button
                      title="Edit"
                      variant="secondary"
                      onPress={() => openEditModal(o)}
                      style={{ flex: 1 }}
                    />
                  ) : null}
                  {isOwner && outlets.length > 1 && o.status !== "INACTIVE" ? (
                    <Button
                      title="Deactivate"
                      variant="danger"
                      onPress={() =>
                        Alert.alert(
                          "Deactivate Outlet",
                          `Deactivate "${o.name}"? Active open orders must be closed first.`,
                          [
                            { text: "Cancel", style: "cancel" },
                            { text: "Deactivate", style: "destructive", onPress: () => deleteOutletMutation.mutate(o.id) },
                          ]
                        )
                      }
                      style={{ flex: 1 }}
                    />
                  ) : null}
                </View>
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
          Current GST Rate: {currentGstPct !== null ? `${currentGstPct}%` : "Loading..."}
        </Text>
        {canManageTax ? (
          <>
            <Input
              label="Update GST Rate (%)"
              placeholder="5"
              value={taxRate}
              onChangeText={setTaxRate}
              keyboardType="decimal-pad"
            />
            <Input
              label="GSTIN (15-character tax number)"
              placeholder="Leave empty if not GST-registered"
              value={gstin}
              onChangeText={(t) => setGstin(t.toUpperCase())}
              autoCapitalize="characters"
            />
            <Input
              label="FSSAI Licence Number"
              placeholder="14-digit FSSAI number"
              value={fssai}
              onChangeText={setFssai}
              keyboardType="number-pad"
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

      <BottomSheet
        visible={formOpen}
        title={editingOutletId ? "Edit Outlet" : "Add New Outlet"}
        onClose={() => setFormOpen(false)}
      >
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Outlet Name" value={outletName} onChangeText={setOutletName} placeholder="HSR Layout" />
          <Input label="Street Address" value={outletAddress} onChangeText={setOutletAddress} placeholder="100 Feet Road, Indiranagar" />
          <Input label="City" value={outletCity} onChangeText={setOutletCity} placeholder="Bengaluru" />
          <Input label="Phone" value={outletPhone} onChangeText={setOutletPhone} placeholder="+91 98765 43210" keyboardType="phone-pad" />
          <Button
            title={editingOutletId ? "Save Outlet Changes" : "Create Outlet"}
            onPress={() => saveOutletMutation.mutate()}
            loading={saveOutletMutation.isPending}
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}
