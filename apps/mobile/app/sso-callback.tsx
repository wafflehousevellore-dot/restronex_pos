import React, { useEffect } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useAuth } from "@clerk/clerk-expo";
import { colors } from "@/theme/tokens";

WebBrowser.maybeCompleteAuthSession();

/**
 * Handles native Android/iOS deep-link callbacks to `restronex://sso-callback`
 * so Expo Router never flashes an unmatched route during Clerk OAuth handoff.
 */
export default function SsoCallbackScreen() {
  const router = useRouter();
  const { isLoaded, isSignedIn } = useAuth();

  useEffect(() => {
    if (!isLoaded) return;
    if (isSignedIn) {
      router.replace("/");
      return;
    }
    const fallbackTimer = setTimeout(() => {
      router.replace("/(auth)/login");
    }, 4000);
    return () => clearTimeout(fallbackTimer);
  }, [isLoaded, isSignedIn, router]);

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
      <ActivityIndicator color={colors.primary} size="large" />
      <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: "600" }}>
        Completing sign-in...
      </Text>
    </View>
  );
}
