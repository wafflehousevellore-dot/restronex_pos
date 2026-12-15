import React from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Linking, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { useAppSession } from "@/context/AppSessionContext";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Header,
  Screen,
  Skeleton,
} from "@/components/ui";
import { formatMoney, spacing } from "@/theme/tokens";
import { resolveApiBaseUrl } from "@/lib/api-client";

export default function SubscriptionAndBillingScreen() {
  const colors = useThemeColors();
  const qc = useQueryClient();
  const { api, context, showToast } = useAppSession();
  const isOwner = (context?.activeRole || "").toUpperCase() === "OWNER";

  const statusQuery = useQuery({
    queryKey: ["subscription-status", context?.activeTenantId],
    queryFn: () => api.get<any>(API_ENDPOINTS.subscriptionStatus),
    enabled: Boolean(context?.activeTenantId),
  });

  const plansQuery = useQuery({
    queryKey: ["subscription-plans"],
    queryFn: () => api.get<{ plans?: any[] } | any[]>(API_ENDPOINTS.subscriptionPlans),
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.post(API_ENDPOINTS.subscriptionCancel, {}),
    onSuccess: () => {
      showToast("Subscription cancellation requested");
      void qc.invalidateQueries({ queryKey: ["subscription-status"] });
    },
    onError: (err: any) => showToast(err?.message || "Cancellation failed", "error"),
  });

  const plans = Array.isArray(plansQuery.data)
    ? plansQuery.data
    : plansQuery.data?.plans ?? [];
  const sub = statusQuery.data?.subscription ?? statusQuery.data;

  return (
    <Screen>
      <Header
        title="Subscription & Billing"
        subtitle={context?.entitlements?.planName || "Plan & Entitlements"}
      />

      {statusQuery.isLoading ? (
        <Skeleton height={110} />
      ) : statusQuery.isError ? (
        <ErrorState
          message={(statusQuery.error as any)?.message || "Failed to load subscription"}
          onRetry={() => void statusQuery.refetch()}
        />
      ) : (
        <Card style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 17 }}>
              {sub?.plan?.name || sub?.planName || context?.entitlements?.planName || "Active Plan"}
            </Text>
            <Badge
              label={sub?.status || (context?.entitlements?.hasActiveSubscription ? "ACTIVE" : "INACTIVE")}
              tone={context?.entitlements?.hasActiveSubscription ? "success" : "warning"}
            />
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
            Max Outlets: {context?.entitlements?.maxOutlets ?? sub?.plan?.maxOutlets ?? sub?.maxOutlets ?? "—"}
          </Text>
          {isOwner ? (
            <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
              <Button
                title="Manage / Renew Billing"
                onPress={() => void Linking.openURL(`${resolveApiBaseUrl()}/app/subscription`)}
                style={{ flex: 1 }}
              />
              <Button
                title="Cancel Plan"
                variant="danger"
                onPress={() => cancelMutation.mutate()}
                loading={cancelMutation.isPending}
              />
            </View>
          ) : null}
        </Card>
      )}

      <Card style={{ gap: spacing.sm }}>
        <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
          Available RestroNex Plans
        </Text>
        {plans.map((p: any) => (
          <View
            key={p.id || p.slug}
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              borderTopWidth: 1,
              borderTopColor: colors.border,
              paddingTop: 8,
            }}
          >
            <View>
              <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>{p.name}</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                Up to {p.maxOutlets ?? 1} outlet(s)
              </Text>
            </View>
            <Text style={{ color: colors.primary, fontWeight: "800" }}>
              {formatMoney(p.priceMonthlyPaise ?? p.monthlyPricePaise ?? p.pricePaise ?? 0)}/mo
            </Text>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
