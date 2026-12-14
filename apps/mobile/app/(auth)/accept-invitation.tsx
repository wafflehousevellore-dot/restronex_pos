import React, { useState } from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Text } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { useAppSession } from "@/context/AppSessionContext";
import { Button, Card, Header, Input, Screen } from "@/components/ui";
import { spacing } from "@/theme/tokens";

export default function AcceptInvitationScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const params = useLocalSearchParams<{ token?: string }>();
  const { api, refreshContext, showToast } = useAppSession();

  const [token, setToken] = useState(params.token || "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAccept = async () => {
    if (!token.trim()) {
      setError("Please enter your staff invitation token.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await api.post(API_ENDPOINTS.staffInvitationAccept, { token: token.trim() });
      showToast("Invitation accepted!");
      await refreshContext();
      router.replace("/");
    } catch (err: any) {
      setError(err?.message || "Invalid or expired invitation token");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Header title="Accept Staff Invite" subtitle="Join your restaurant outlet team" />
      <Card style={{ gap: spacing.md }}>
        {error ? <Text style={{ color: colors.danger, fontSize: 13 }}>{error}</Text> : null}
        <Input
          label="Invitation Token"
          value={token}
          onChangeText={setToken}
          autoCapitalize="none"
          placeholder="Paste invitation token"
        />
        <Button title="Join Restaurant" onPress={() => void handleAccept()} loading={loading} />
        <Button title="Back to Sign In" variant="ghost" onPress={() => router.back()} />
      </Card>
    </Screen>
  );
}
