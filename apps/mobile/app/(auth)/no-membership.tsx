import React from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useClerk } from "@clerk/clerk-expo";
import { ShieldAlert } from "lucide-react-native";
import { Button, Card, Header, Screen } from "@/components/ui";
import { spacing } from "@/theme/tokens";

export default function NoMembershipScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { signOut } = useClerk();

  const handleSwitch = async () => {
    await signOut();
    router.replace("/(auth)/login");
  };

  return (
    <Screen>
      <Header title="Access Required" subtitle="No active restaurant membership found" />
      <Card style={{ gap: spacing.md, alignItems: "center" }}>
        <View
          style={{
            width: 56,
            height: 56,
            borderRadius: 28,
            backgroundColor: colors.warningSoft,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <ShieldAlert size={28} color={colors.warning} />
        </View>
        <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 16, textAlign: "center" }}>
          Your account is not linked to an active restaurant or has been suspended.
        </Text>
        <Text style={{ color: colors.textSecondary, fontSize: 13, textAlign: "center" }}>
          Accept a staff invitation from your owner, register a new restaurant, or switch accounts.
        </Text>
        <Button
          title="Accept Staff Invitation"
          variant="secondary"
          onPress={() => router.push("/(auth)/accept-invitation")}
          style={{ width: "100%" }}
        />
        <Button
          title="Sign Out & Switch Account"
          onPress={() => void handleSwitch()}
          style={{ width: "100%" }}
        />
      </Card>
    </Screen>
  );
}
