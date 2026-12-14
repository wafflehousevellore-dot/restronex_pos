import React, { useEffect } from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { ActivityIndicator, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useAuth, useClerk } from "@clerk/clerk-expo";
import { useAppSession } from "@/context/AppSessionContext";

import { Button, Card, ErrorState, Screen } from "@/components/ui";

export default function IndexGate() {
  const colors = useThemeColors();
  const router = useRouter();
  const { isLoaded, isSignedIn } = useAuth();
  const { signOut } = useClerk();
  const { context, loadingContext, contextError, contextErrorCode, sessionExpired, refreshContext } =
    useAppSession();

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      router.replace("/(auth)/login");
      return;
    }
    if (!loadingContext && context) {
      if (context.memberships.length === 0) {
        router.replace("/(auth)/no-membership");
      } else {
        router.replace("/(app)/dashboard");
      }
    }
  }, [isLoaded, isSignedIn, loadingContext, context, router]);

  if (sessionExpired) {
    return (
      <Screen>
        <View style={{ paddingTop: 48, gap: 16 }}>
          <Card style={{ gap: 12 }}>
            <Text style={{ color: colors.textPrimary, fontSize: 18, fontWeight: "800" }}>
              Session Expired
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
              {contextError || "Please sign in again to continue."}
            </Text>
            {contextErrorCode ? (
              <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                Diagnostic code: {contextErrorCode}
              </Text>
            ) : null}
            <Button
              title="Sign Out & Sign In Again"
              onPress={async () => {
                await signOut().catch(() => {});
                router.replace("/(auth)/login");
              }}
            />
          </Card>
        </View>
      </Screen>
    );
  }

  if (contextError) {
    return (
      <Screen>
        <View style={{ paddingTop: 48 }}>
          <ErrorState message={contextError} onRetry={() => void refreshContext()} />
        </View>
      </Screen>
    );
  }

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.background,
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
      }}
    >
      <ActivityIndicator size="large" color={colors.primary} />
      <Text style={{ color: colors.textSecondary, fontSize: 14 }}>
        Loading RestroNex Workspace...
      </Text>
    </View>
  );
}
