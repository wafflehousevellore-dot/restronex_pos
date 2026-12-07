import React from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useClerk } from "@clerk/clerk-expo";
import { useAppSession } from "@/context/AppSessionContext";
import { useTheme } from "@/context/ThemeContext";
import { Badge, Button, Card, Header, Screen } from "@/components/ui";
import { ACCENT_SWATCHES, spacing } from "@/theme/tokens";
import type {
  AccentPreset,
  AppearanceMode,
  DensityMode,
  TextScaleMode,
} from "@restronex/shared-types";

const ACCENT_LABELS: Record<AccentPreset, string> = {
  EMERALD: "Emerald",
  TEAL: "Teal",
  FOREST: "Forest",
  AMBER: "Amber",
};

export default function SettingsScreen() {
  const router = useRouter();
  const { signOut } = useClerk();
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
  const {
    preferences,
    resolvedScheme,
    palette,
    syncing,
    updatePreferences,
    resetPreferences,
  } = useTheme();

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
        <Text style={{ color: palette.textPrimary, fontWeight: "800", fontSize: 15 }}>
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
        <Text style={{ color: palette.textPrimary, fontWeight: "800", fontSize: 15 }}>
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

      <Card style={{ gap: spacing.md }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: palette.textPrimary, fontWeight: "800", fontSize: 15 }}>
              Appearance & Theme
            </Text>
            <Text style={{ color: palette.textSecondary, fontSize: 12, marginTop: 2 }}>
              Synced across web and mobile ({resolvedScheme === "dark" ? "Dark" : "Light"} active)
            </Text>
          </View>
          <Badge label={syncing ? "Syncing..." : preferences.mode} tone="primary" />
        </View>

        <View style={{ gap: 6 }}>
          <Text style={{ color: palette.textSecondary, fontWeight: "700", fontSize: 12 }}>
            Theme Mode
          </Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {(["LIGHT", "DARK", "SYSTEM"] as AppearanceMode[]).map((mode) => (
              <Button
                key={mode}
                title={mode === "LIGHT" ? "Light" : mode === "DARK" ? "Dark" : "System"}
                variant={preferences.mode === mode ? "primary" : "secondary"}
                onPress={() => void updatePreferences({ mode }, api)}
                style={{ flex: 1, minHeight: 40, paddingHorizontal: 8 }}
              />
            ))}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={{ color: palette.textSecondary, fontWeight: "700", fontSize: 12 }}>
            Brand Accent
          </Text>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            {(["EMERALD", "TEAL", "FOREST", "AMBER"] as AccentPreset[]).map((accent) => {
              const selected = preferences.accent === accent;
              const swatch = ACCENT_SWATCHES[accent];
              return (
                <Pressable
                  key={accent}
                  onPress={() => void updatePreferences({ accent }, api)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    borderRadius: 10,
                    borderWidth: 1.5,
                    borderColor: selected ? palette.primary : palette.border,
                    backgroundColor: selected ? palette.primarySoft : palette.cardSurface,
                  }}
                >
                  <View
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: 7,
                      backgroundColor: resolvedScheme === "dark" ? swatch.dark : swatch.light,
                    }}
                  />
                  <Text
                    style={{
                      color: palette.textPrimary,
                      fontWeight: selected ? "700" : "600",
                      fontSize: 12,
                    }}
                  >
                    {ACCENT_LABELS[accent]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={{ color: palette.textSecondary, fontWeight: "700", fontSize: 12 }}>
            Density & Text Scale
          </Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {(["COMFORTABLE", "COMPACT"] as DensityMode[]).map((density) => (
              <Button
                key={density}
                title={density === "COMFORTABLE" ? "Comfortable" : "Compact"}
                variant={preferences.density === density ? "primary" : "secondary"}
                onPress={() => void updatePreferences({ density }, api)}
                style={{ flex: 1, minHeight: 40, paddingHorizontal: 8 }}
              />
            ))}
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {(["DEFAULT", "LARGE"] as TextScaleMode[]).map((textScale) => (
              <Button
                key={textScale}
                title={textScale === "DEFAULT" ? "Default Text" : "Large Text"}
                variant={preferences.textScale === textScale ? "primary" : "secondary"}
                onPress={() => void updatePreferences({ textScale }, api)}
                style={{ flex: 1, minHeight: 40, paddingHorizontal: 8 }}
              />
            ))}
          </View>
        </View>

        <View
          style={{
            borderRadius: 12,
            borderWidth: 1,
            borderColor: palette.border,
            backgroundColor: palette.cardSurface,
            padding: 12,
            gap: 6,
          }}
        >
          <Text style={{ color: palette.textSecondary, fontSize: 11, fontWeight: "700" }}>
            LIVE PREVIEW
          </Text>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: palette.textPrimary, fontWeight: "700", fontSize: 14 }}>
              Table T-04 · Order #1042
            </Text>
            <Badge label="PAID" tone="success" />
          </View>
          <Text style={{ color: palette.textSecondary, fontSize: 12 }}>
            Surface, contrast, and accent tokens update immediately.
          </Text>
        </View>

        <Button
          title="Reset Appearance to Defaults"
          variant="secondary"
          onPress={() => void resetPreferences(api)}
        />
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ color: palette.textPrimary, fontWeight: "800", fontSize: 15 }}>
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
