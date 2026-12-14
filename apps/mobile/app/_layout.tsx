import React from "react";
import { View, Text } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { ClerkProvider } from "@clerk/clerk-expo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { clerkTokenCache } from "@/lib/storage";
import { AppSessionProvider } from "@/context/AppSessionContext";
import { colors } from "@/theme/tokens";
import { MobileThemeProvider, useTheme } from "@/theme/ThemeProvider";
import { Button, Screen } from "@/components/ui";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 2,
      staleTime: 15_000,
    },
  },
});

class MobileErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <Screen>
          <View style={{ paddingTop: 48, gap: 16 }}>
            <Text style={{ color: colors.textPrimary, fontSize: 20, fontWeight: "800" }}>
              Something went wrong
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 14 }}>
              {this.state.message}
            </Text>
            <Button
              title="Reload App"
              onPress={() => this.setState({ hasError: false, message: "" })}
            />
          </View>
        </Screen>
      );
    }
    return this.props.children;
  }
}

function ThemedNavigation() {
  const { theme, colors: activeColors } = useTheme();
  return (
    <>
      <StatusBar style={theme === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: activeColors.background },
        }}
      />
    </>
  );
}

export default function RootLayout() {
  const publishableKey =
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY || "pk_test_placeholder";

  return (
    <SafeAreaProvider>
      <MobileThemeProvider>
        <MobileErrorBoundary>
          <ClerkProvider publishableKey={publishableKey} tokenCache={clerkTokenCache}>
            <QueryClientProvider client={queryClient}>
              <AppSessionProvider>
                <ThemedNavigation />
              </AppSessionProvider>
            </QueryClientProvider>
          </ClerkProvider>
        </MobileErrorBoundary>
      </MobileThemeProvider>
    </SafeAreaProvider>
  );
}
