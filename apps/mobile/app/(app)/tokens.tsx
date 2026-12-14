import React, { useState } from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { useAppSession } from "@/context/AppSessionContext";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Header,
  Input,
  Screen,
  Skeleton,
} from "@/components/ui";
import { formatDateTime, spacing } from "@/theme/tokens";
import { hasMobilePermission } from "@/lib/permissions";

interface TokenItem {
  id: string;
  tokenNumber: string | number;
  customerName?: string;
  status: string;
  createdAt: string;
}

export default function QsrTokensScreen() {
  const colors = useThemeColors();
  const qc = useQueryClient();
  const { api, context, activeOutletId, showToast } = useAppSession();
  const [customerName, setCustomerName] = useState("");
  const canManage = hasMobilePermission(context?.activeRole, "tables.manage");

  const tokensQuery = useQuery({
    queryKey: ["tokens", activeOutletId],
    queryFn: () =>
      api.get<{ tokens?: TokenItem[] } | TokenItem[]>(
        `${API_ENDPOINTS.tokens}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId),
  });

  const issueMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.tokens, {
        outletId: activeOutletId,
        customerName: customerName.trim() || "Walk-in",
      }),
    onSuccess: () => {
      showToast("Token issued");
      setCustomerName("");
      void qc.invalidateQueries({ queryKey: ["tokens"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to issue token", "error"),
  });

  const bumpMutation = useMutation({
    mutationFn: (tokenId: string) =>
      api.patch(API_ENDPOINTS.tokens, {
        id: tokenId,
        tokenId,
        status: "READY",
        outletId: activeOutletId,
      }),
    onSuccess: () => {
      showToast("Token marked ready");
      void qc.invalidateQueries({ queryKey: ["tokens"] });
    },
    onError: (err: any) => showToast(err?.message || "Token update failed", "error"),
  });

  const tokens: TokenItem[] = Array.isArray(tokensQuery.data)
    ? tokensQuery.data
    : tokensQuery.data?.tokens ?? [];

  return (
    <Screen>
      <Header
        title="QSR Token Queue"
        subtitle={`${tokens.length} token(s)`}
        right={<Button title="Refresh" variant="secondary" onPress={() => void tokensQuery.refetch()} />}
      />

      {canManage ? (
        <Card style={{ gap: spacing.sm }}>
          <Input
            label="Guest / Order Label"
            placeholder="Walk-in Guest"
            value={customerName}
            onChangeText={setCustomerName}
          />
          <Button
            title="Issue Next Token"
            onPress={() => issueMutation.mutate()}
            loading={issueMutation.isPending}
          />
        </Card>
      ) : null}

      {tokensQuery.isLoading ? (
        <Skeleton height={90} />
      ) : tokensQuery.isError ? (
        <ErrorState
          message={(tokensQuery.error as any)?.message || "Failed to load tokens"}
          onRetry={() => void tokensQuery.refetch()}
        />
      ) : tokens.length === 0 ? (
        <EmptyState title="No active QSR tokens" description="Issue a token to begin queue tracking." />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {tokens.map((tk) => (
            <Card key={tk.id} style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <View>
                  <Text style={{ color: colors.textPrimary, fontWeight: "900", fontSize: 18 }}>
                    Token #{tk.tokenNumber}
                  </Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                    {tk.customerName || "Walk-in"} · {formatDateTime(tk.createdAt)}
                  </Text>
                </View>
                <Badge
                  label={tk.status}
                  tone={tk.status === "READY" ? "success" : "warning"}
                />
              </View>
              {canManage && tk.status !== "READY" ? (
                <Button
                  title="Mark Ready & Bump"
                  variant="secondary"
                  onPress={() => bumpMutation.mutate(tk.id)}
                />
              ) : null}
            </Card>
          ))}
        </View>
      )}
    </Screen>
  );
}
