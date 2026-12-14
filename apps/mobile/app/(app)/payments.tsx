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
  Screen,
  Skeleton,
} from "@/components/ui";
import { formatDateTime, formatMoney, spacing } from "@/theme/tokens";
import { hasMobilePermission } from "@/lib/permissions";

interface PaymentItem {
  id: string;
  orderId?: string;
  method: string;
  status: string;
  amountPaise: number;
  createdAt: string;
}

export default function PaymentsAndRefundsScreen() {
  const colors = useThemeColors();
  const qc = useQueryClient();
  const { api, context, activeOutletId, showToast } = useAppSession();
  const [filterMethod, setFilterMethod] = useState<string>("ALL");
  const canRefund = hasMobilePermission(context?.activeRole, "pos.refund");

  const paymentsQuery = useQuery({
    queryKey: ["payments-ledger", activeOutletId],
    queryFn: () =>
      api.get<{ payments?: PaymentItem[] } | PaymentItem[]>(
        `${API_ENDPOINTS.payments}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId),
  });

  const refundMutation = useMutation({
    mutationFn: (p: PaymentItem) =>
      api.post(API_ENDPOINTS.paymentsRefund, {
        paymentId: p.id,
        orderId: p.orderId,
        amountPaise: p.amountPaise,
        reason: "Mobile POS refund",
      }),
    onSuccess: () => {
      showToast("Refund processed");
      void qc.invalidateQueries({ queryKey: ["payments-ledger"] });
      void qc.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (err: any) => showToast(err?.message || "Refund failed", "error"),
  });

  const allPayments: PaymentItem[] = Array.isArray(paymentsQuery.data)
    ? paymentsQuery.data
    : paymentsQuery.data?.payments ?? [];
  const payments =
    filterMethod === "ALL"
      ? allPayments
      : allPayments.filter((p) => p.method === filterMethod);

  return (
    <Screen>
      <Header
        title="Payments & Settlements"
        subtitle={`${payments.length} transaction(s)`}
        right={<Button title="Refresh" variant="secondary" onPress={() => void paymentsQuery.refetch()} />}
      />

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {["ALL", "CASH", "UPI", "CARD", "RAZORPAY", "PHONEPE"].map((m) => (
          <Button
            key={m}
            title={m}
            variant={filterMethod === m ? "primary" : "secondary"}
            onPress={() => setFilterMethod(m)}
          />
        ))}
      </View>

      {paymentsQuery.isLoading ? (
        <Skeleton height={90} />
      ) : paymentsQuery.isError ? (
        <ErrorState
          message={(paymentsQuery.error as any)?.message || "Failed to load payments"}
          onRetry={() => void paymentsQuery.refetch()}
        />
      ) : payments.length === 0 ? (
        <EmptyState title="No payment records" description="Completed order payments appear here." />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {payments.map((p) => (
            <Card key={p.id} style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 16 }}>
                  {formatMoney(p.amountPaise)}
                </Text>
                <Badge
                  label={`${p.method} · ${p.status}`}
                  tone={p.status === "COMPLETED" ? "success" : "warning"}
                />
              </View>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                {formatDateTime(p.createdAt)}
              </Text>
              {canRefund && p.status === "COMPLETED" ? (
                <Button
                  title="Issue Full Refund"
                  variant="danger"
                  onPress={() => refundMutation.mutate(p)}
                  loading={refundMutation.isPending}
                />
              ) : null}
            </Card>
          ))}
        </View>
      )}
    </Screen>
  );
}
