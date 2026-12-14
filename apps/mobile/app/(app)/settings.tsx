import React from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useClerk } from "@clerk/clerk-expo";
import { useAppSession } from "@/context/AppSessionContext";
import { Badge, Button, Card, Header, Screen } from "@/components/ui";
import { spacing } from "@/theme/tokens";
import { useTheme } from "@/theme/ThemeProvider";

export default function SettingsScreen() {
  const router = useRouter();
  const { signOut } = useClerk();
  const { preference, setTheme, colors } = useTheme();
  const {
    api,
    context,
    activeTenantId,
    activeOutletId,
    selectTenant,
    selectOutlet,
    pendingSyncCount,
    syncNow,
  } = useAppSession();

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
