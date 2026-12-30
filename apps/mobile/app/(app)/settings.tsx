import React, { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useClerk } from "@clerk/clerk-expo";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { useAppSession } from "@/context/AppSessionContext";
import { Badge, Button, Card, Header, Input, Screen } from "@/components/ui";
import { spacing } from "@/theme/tokens";
import { useTheme } from "@/theme/ThemeProvider";

export default function SettingsScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const { signOut } = useClerk();
  const { preference, setTheme, colors } = useTheme();
  const {
    api,
    context,
    activeTenantId,
    activeOutletId,
    selectTenant,
    selectOutlet,
    refreshContext,
    pendingSyncCount,
    syncNow,
    showToast,
  } = useAppSession();

  const canEditRestaurant = ["OWNER", "HEAD_OFFICE", "MANAGER"].includes(
    (context?.activeRole || "").toUpperCase()
  );

  const [restName, setRestName] = useState("");
  const [restPhone, setRestPhone] = useState("");
  const [restEmail, setRestEmail] = useState("");
  const [restAddress, setRestAddress] = useState("");
  const [restCity, setRestCity] = useState("");
  const [receiptHeader, setReceiptHeader] = useState("");
  const [receiptFooter, setReceiptFooter] = useState("");

  const restaurantQuery = useQuery({
    queryKey: ["restaurant-settings", activeTenantId],
    queryFn: () => api.get<any>(API_ENDPOINTS.settingsRestaurant),
    enabled: Boolean(activeTenantId && canEditRestaurant),
  });

  useEffect(() => {
    const t = restaurantQuery.data?.tenant;
    const s = restaurantQuery.data?.settings;
    if (!t) return;
    setRestName(t.name || "");
    setRestPhone(t.phone || "");
    setRestEmail(t.email || "");
    setRestAddress(t.address || "");
    setRestCity(t.city || "");
    setReceiptHeader(s?.receiptHeader || "");
    setReceiptFooter(s?.receiptFooter || "");
  }, [restaurantQuery.data]);

  const saveRestaurantMutation = useMutation({
    mutationFn: () =>
      api.patch(API_ENDPOINTS.settingsRestaurant, {
        name: restName.trim(),
        phone: restPhone.trim(),
        email: restEmail.trim(),
        address: restAddress.trim(),
        city: restCity.trim(),
        receiptHeader: receiptHeader.trim(),
        receiptFooter: receiptFooter.trim(),
      }),
    onSuccess: async () => {
      showToast("Restaurant details saved & synced");
      await refreshContext();
      void qc.invalidateQueries({ queryKey: ["restaurant-settings"] });
      void qc.invalidateQueries({ queryKey: ["outlets-list"] });
      void qc.invalidateQueries({ queryKey: ["tax-config"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to update details", "error"),
  });

  const handleSignOut = async () => {
    await signOut();
    router.replace("/(auth)/login");
  };

  return (
    <Screen>
      <Header
        title="Workspace & Settings"
        subtitle={context?.user.email || "Account & Outlet Selection"}
      />

      {canEditRestaurant ? (
        <Card style={{ gap: spacing.sm }}>
          <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
            Restaurant Details & Receipts
          </Text>
          <Input label="Restaurant Name" value={restName} onChangeText={setRestName} />
          <Input label="Phone" value={restPhone} onChangeText={setRestPhone} keyboardType="phone-pad" />
          <Input label="Business Email" value={restEmail} onChangeText={setRestEmail} keyboardType="email-address" autoCapitalize="none" />
          <Input label="Street Address" value={restAddress} onChangeText={setRestAddress} />
          <Input label="City" value={restCity} onChangeText={setRestCity} />
          <Input label="Receipt Header Name" value={receiptHeader} onChangeText={setReceiptHeader} placeholder={restName || "Shown on printed bills"} />
          <Input label="Receipt Footer Message" value={receiptFooter} onChangeText={setReceiptFooter} placeholder="Thank you for dining with us!" />
          <Button
            title="Save Restaurant Details"
            onPress={() => saveRestaurantMutation.mutate()}
            loading={saveRestaurantMutation.isPending}
          />
        </Card>
      ) : null}

      <Card style={{ gap: spacing.sm }}>
        <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
          Appearance
        </Text>
        <View style={{ flexDirection: "row", gap: spacing.sm }}>
          <Button
            title="Light"
            variant={preference === "light" ? "primary" : "secondary"}
            onPress={() => setTheme("light", api)}
            style={{ flex: 1 }}
          />
          <Button
            title="Dark"
            variant={preference === "dark" ? "primary" : "secondary"}
            onPress={() => setTheme("dark", api)}
            style={{ flex: 1 }}
          />
          <Button
            title="System"
            variant={preference === "system" ? "primary" : "secondary"}
            onPress={() => setTheme("system", api)}
            style={{ flex: 1 }}
          />
        </View>
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
          Organization (Tenant)
        </Text>
        {(context?.memberships || []).map((m) => (
          <Button
            key={m.id}
            title={`${m.tenant.name} (${m.role})`}
            variant={m.tenantId === activeTenantId ? "primary" : "secondary"}
            onPress={() => void selectTenant(m.tenantId)}
          />
        ))}
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
          Authorized Outlet Branch
        </Text>
        {(context?.outlets || []).map((o) => (
          <Button
            key={o.id}
            title={`${o.name} · ${o.city}`}
            variant={o.id === activeOutletId ? "primary" : "secondary"}
            onPress={() => void selectOutlet(o.id)}
          />
        ))}
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
            Offline Sync Queue
          </Text>
          <Badge
            label={`${pendingSyncCount} pending`}
            tone={pendingSyncCount > 0 ? "warning" : "success"}
          />
        </View>
        <Button title="Sync Queued Operations" variant="secondary" onPress={() => void syncNow()} />
      </Card>

      <Button title="Sign Out & Switch Account" variant="danger" onPress={() => void handleSignOut()} />
    </Screen>
  );
}
