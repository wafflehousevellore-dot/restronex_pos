import React, { useState } from "react";
import { Pressable, Share, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { useAppSession } from "@/context/AppSessionContext";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  ErrorState,
  Header,
  Input,
  Screen,
  Skeleton,
} from "@/components/ui";
import { colors, formatDateTime, formatMoney, spacing } from "@/theme/tokens";
import { hasMobilePermission } from "@/lib/permissions";

export default function ReportsAndExpensesScreen() {
  const qc = useQueryClient();
  const { api, context, activeOutletId, showToast } = useAppSession();
  const [tab, setTab] = useState<"SUMMARY" | "SCHEDULES" | "DAY_END" | "AUDIT">("SUMMARY");
  const [range, setRange] = useState<"today" | "7d" | "30d">("7d");

  // Expense modal
  const [expOpen, setExpOpen] = useState(false);
  const [expCategory, setExpCategory] = useState("SUPPLIES");
  const [expAmount, setExpAmount] = useState("");
  const [expNote, setExpNote] = useState("");

  // Schedule modal
  const [schedOpen, setSchedOpen] = useState(false);
  const [schedTitle, setSchedTitle] = useState("Daily Sales Summary");
  const [schedFreq, setSchedFreq] = useState<"DAILY" | "WEEKLY" | "MONTHLY">("DAILY");
  const [schedEmail, setSchedEmail] = useState(context?.user.email || "");

  // Day-end closing inputs
  const [openingFloat, setOpeningFloat] = useState("1000");
  const [cashAdditions, setCashAdditions] = useState("0");
  const [cashWithdrawals, setCashWithdrawals] = useState("0");
  const [countedCash, setCountedCash] = useState("");
  const [managerNotes, setManagerNotes] = useState("");
  const [lastZReport, setLastZReport] = useState<any>(null);

  const canFinancial = hasMobilePermission(context?.activeRole, "reports.financial");
  const canSchedule = hasMobilePermission(context?.activeRole, "reports.schedule");
  const canDayEnd = hasMobilePermission(context?.activeRole, "shifts.manage");
  const canExpense = ["OWNER", "MANAGER", "ACCOUNTANT", "HEAD_OFFICE"].includes(
    (context?.activeRole || "").toUpperCase()
  );

  const reportsQuery = useQuery({
    queryKey: ["reports", activeOutletId, range],
    queryFn: () =>
      api.get<any>(`${API_ENDPOINTS.reports}?outletId=${activeOutletId || ""}&range=${range}`),
    enabled: Boolean(context?.activeTenantId),
  });

  const expensesQuery = useQuery({
    queryKey: ["expenses", activeOutletId],
    queryFn: () =>
      api.get<{ expenses?: any[] } | any[]>(
        `${API_ENDPOINTS.expenses}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId),
  });

  const schedulesQuery = useQuery({
    queryKey: ["report-schedules", context?.activeTenantId],
    queryFn: () => api.get<any[]>(API_ENDPOINTS.reportsSchedules),
    enabled: Boolean(context?.activeTenantId) && tab === "SCHEDULES" && canSchedule,
  });

  const dayEndQuery = useQuery({
    queryKey: ["day-end", activeOutletId],
    queryFn: () =>
      api.get<any[]>(`${API_ENDPOINTS.dayEnd}?outletId=${activeOutletId || ""}`),
    enabled: Boolean(context?.activeTenantId) && tab === "DAY_END",
  });

  const auditQuery = useQuery({
    queryKey: ["audit-logs", activeOutletId],
    queryFn: () =>
      api.get<{ logs?: any[] } | any[]>(
        `${API_ENDPOINTS.reportsAudit}?outletId=${activeOutletId || ""}&limit=40`
      ),
    enabled: Boolean(context?.activeTenantId) && tab === "AUDIT" && canFinancial,
  });

  const reconQuery = useQuery({
    queryKey: ["reconciliation", activeOutletId],
    queryFn: () =>
      api.get<any>(`${API_ENDPOINTS.reconciliation}?outletId=${activeOutletId || ""}&limit=20`),
    enabled: Boolean(context?.activeTenantId) && tab === "DAY_END" && canFinancial,
  });

  const addExpenseMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.expenses, {
        outletId: activeOutletId,
        category: expCategory.trim() || "SUPPLIES",
        amountPaise: Math.round(Number(expAmount || 0) * 100),
        note: expNote.trim(),
      }),
    onSuccess: () => {
      showToast("Expense recorded");
      setExpOpen(false);
      setExpAmount("");
      setExpNote("");
      void qc.invalidateQueries({ queryKey: ["expenses"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to record expense", "error"),
  });

  const scheduleMutation = useMutation({
    mutationFn: (payload: any) => api.post(API_ENDPOINTS.reportsSchedules, payload),
    onSuccess: () => {
      showToast("Schedule updated");
      setSchedOpen(false);
      void qc.invalidateQueries({ queryKey: ["report-schedules"] });
    },
    onError: (err: any) => showToast(err?.message || "Schedule update failed", "error"),
  });

  const closeDayEndMutation = useMutation({
    mutationFn: () =>
      api.post<any>(API_ENDPOINTS.dayEnd, {
        outletId: activeOutletId,
        openingFloatPaise: Math.round(Number(openingFloat || 0) * 100),
        cashAdditionsPaise: Math.round(Number(cashAdditions || 0) * 100),
        cashWithdrawalsPaise: Math.round(Number(cashWithdrawals || 0) * 100),
        countedCashPaise: countedCash.trim()
          ? Math.round(Number(countedCash) * 100)
          : undefined,
        managerNotes: managerNotes.trim() || undefined,
        forceCloseWithOpenOrders: true,
      }),
    onSuccess: (res) => {
      showToast("Day-end Z-Report closed");
      setLastZReport(res?.zReport || res?.summary || res);
      void qc.invalidateQueries({ queryKey: ["day-end"] });
    },
    onError: (err: any) => showToast(err?.message || "Day-end close failed", "error"),
  });

  const resolveReconMutation = useMutation({
    mutationFn: (orderId: string) =>
      api.post(API_ENDPOINTS.reconciliation, {
        orderId,
        status: "RESOLVED",
        notes: "Resolved via RestroNex Mobile",
      }),
    onSuccess: () => {
      showToast("Discrepancy marked resolved");
      void qc.invalidateQueries({ queryKey: ["reconciliation"] });
    },
    onError: (err: any) => showToast(err?.message || "Reconciliation failed", "error"),
  });

  const summary = reportsQuery.data?.summary ?? reportsQuery.data ?? {};
  const expenses = Array.isArray(expensesQuery.data)
    ? expensesQuery.data
    : expensesQuery.data?.expenses ?? [];

  const shareReport = async () => {
    const text = `RestroNex Report (${range})\nRevenue: ${formatMoney(
      summary.totalRevenuePaise ?? summary.revenuePaise ?? 0
    )}\nOrders: ${summary.totalOrders ?? summary.orderCount ?? 0}\nTax/GST: ${formatMoney(
      summary.totalTaxPaise ?? summary.taxPaise ?? 0
    )}`;
    await Share.share({ message: text });
  };

  return (
    <Screen>
      <Header
        title="Reports, GST & Day-End"
        subtitle={`Active: ${tab}`}
        right={<Button title="Share" variant="secondary" onPress={() => void shareReport()} />}
      />

      <View style={{ flexDirection: "row", gap: 6 }}>
        {(["SUMMARY", "SCHEDULES", "DAY_END", "AUDIT"] as const).map((t) => (
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            style={{
              flex: 1,
              paddingVertical: 9,
              borderRadius: 10,
              alignItems: "center",
              backgroundColor: tab === t ? colors.primary : colors.cardSurface,
              borderWidth: 1,
              borderColor: tab === t ? colors.primary : colors.border,
            }}
          >
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 12 }}>
              {t === "DAY_END" ? "DAY-END" : t}
            </Text>
          </Pressable>
        ))}
      </View>

      {tab === "SUMMARY" ? (
        <>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {(["today", "7d", "30d"] as const).map((r) => (
              <Pressable
                key={r}
                onPress={() => setRange(r)}
                style={{
                  flex: 1,
                  paddingVertical: 9,
                  borderRadius: 10,
                  alignItems: "center",
                  backgroundColor: range === r ? colors.primary : colors.cardSurface,
                  borderWidth: 1,
                  borderColor: range === r ? colors.primary : colors.border,
                }}
              >
                <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 12 }}>
                  {r.toUpperCase()}
                </Text>
              </Pressable>
            ))}
          </View>

          {reportsQuery.isLoading ? (
            <Skeleton height={120} />
          ) : reportsQuery.isError ? (
            <ErrorState
              message={(reportsQuery.error as any)?.message || "Failed to load reports"}
              onRetry={() => void reportsQuery.refetch()}
            />
          ) : (
            <Card style={{ gap: 8 }}>
              <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: "700" }}>
                SALES & GST SUMMARY
              </Text>
              <Text style={{ color: colors.textPrimary, fontSize: 28, fontWeight: "800" }}>
                {formatMoney(summary.totalRevenuePaise ?? summary.revenuePaise ?? 0)}
              </Text>
              <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                <Badge label={`Orders: ${summary.totalOrders ?? summary.orderCount ?? 0}`} tone="primary" />
                {canFinancial ? (
                  <Badge
                    label={`GST: ${formatMoney(summary.totalTaxPaise ?? summary.taxPaise ?? 0)}`}
                    tone="success"
                  />
                ) : null}
              </View>
            </Card>
          )}

          <Card style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
                Recent Expenses ({expenses.length})
              </Text>
              {canExpense ? (
                <Button title="+ Expense" variant="secondary" onPress={() => setExpOpen(true)} />
              ) : null}
            </View>
            {expenses.slice(0, 6).map((e: any) => (
              <View
                key={e.id}
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  borderTopWidth: 1,
                  borderTopColor: colors.border,
                  paddingTop: 6,
                }}
              >
                <Text style={{ color: colors.textSecondary }}>
                  {e.category} {e.note ? `· ${e.note}` : ""}
                </Text>
                <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                  {formatMoney(e.amountPaise ?? 0)}
                </Text>
              </View>
            ))}
          </Card>
        </>
      ) : tab === "SCHEDULES" ? (
        <View style={{ gap: spacing.sm }}>
          {canSchedule ? (
            <Button title="+ New Scheduled Report" onPress={() => setSchedOpen(true)} />
          ) : (
            <Card>
              <Text style={{ color: colors.textSecondary }}>
                Requires reports.schedule permission.
              </Text>
            </Card>
          )}
          {(schedulesQuery.data || []).map((s: any) => (
            <Card key={s.id} style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>{s.title}</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                    {s.frequency} · {s.deliveryTime} · {s.recipientEmail}
                  </Text>
                </View>
                <Badge label={s.enabled ? "ACTIVE" : "PAUSED"} tone={s.enabled ? "success" : "neutral"} />
              </View>
              {canSchedule ? (
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button
                    title={s.enabled ? "Pause" : "Enable"}
                    variant="secondary"
                    onPress={() => scheduleMutation.mutate({ action: "TOGGLE", scheduleId: s.id })}
                    style={{ flex: 1 }}
                  />
                  <Button
                    title="Delete"
                    variant="danger"
                    onPress={() => scheduleMutation.mutate({ action: "DELETE", scheduleId: s.id })}
                  />
                </View>
              ) : null}
            </Card>
          ))}
        </View>
      ) : tab === "DAY_END" ? (
        <View style={{ gap: spacing.sm }}>
          {canDayEnd ? (
            <Card style={{ gap: spacing.sm }}>
              <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
                Day-End Cash Drawer Closing
              </Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Input label="Opening Float (₹)" value={openingFloat} onChangeText={setOpeningFloat} keyboardType="decimal-pad" />
                </View>
                <View style={{ flex: 1 }}>
                  <Input label="Counted Cash (₹)" value={countedCash} onChangeText={setCountedCash} keyboardType="decimal-pad" placeholder="Auto" />
                </View>
              </View>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Input label="Cash In (₹)" value={cashAdditions} onChangeText={setCashAdditions} keyboardType="decimal-pad" />
                </View>
                <View style={{ flex: 1 }}>
                  <Input label="Cash Out (₹)" value={cashWithdrawals} onChangeText={setCashWithdrawals} keyboardType="decimal-pad" />
                </View>
              </View>
              <Input label="Manager Notes" value={managerNotes} onChangeText={setManagerNotes} placeholder="Shift handover notes" />
              <Button
                title="Close Day-End & Generate Z-Report"
                loading={closeDayEndMutation.isPending}
                onPress={() => closeDayEndMutation.mutate()}
              />
            </Card>
          ) : null}

          {lastZReport ? (
            <Card style={{ gap: 4 }}>
              <Text style={{ color: colors.primary, fontWeight: "800" }}>Z-Report Generated</Text>
              <Text style={{ color: colors.textPrimary }}>
                Expected Cash: {formatMoney(lastZReport.expectedCashPaise ?? 0)} · Counted:{" "}
                {formatMoney(lastZReport.countedCashPaise ?? 0)}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                Variance: {formatMoney(lastZReport.cashVariancePaise ?? 0)} · Total Sales:{" "}
                {formatMoney(lastZReport.totalSalesPaise ?? 0)}
              </Text>
            </Card>
          ) : null}

          {(dayEndQuery.data || []).slice(0, 5).map((d: any) => (
            <Card key={d.id} style={{ gap: 2 }}>
              <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                {d.outlet?.name || "Outlet"} · {formatDateTime(d.closedAt || d.date)}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                Sales: {formatMoney(d.totalSalesPaise ?? 0)} · Variance: {formatMoney(d.cashVariancePaise ?? 0)}
              </Text>
            </Card>
          ))}

          {canFinancial && reconQuery.data?.items ? (
            <Card style={{ gap: 8 }}>
              <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
                Payment Reconciliation ({reconQuery.data.summary?.discrepancyCount ?? 0} discrepancies)
              </Text>
              {reconQuery.data.items.slice(0, 6).map((item: any) => (
                <View
                  key={item.orderId}
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    borderTopWidth: 1,
                    borderTopColor: colors.border,
                    paddingTop: 6,
                    gap: 8,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 13 }}>
                      #{item.orderNumber}
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                      Order {formatMoney(item.orderTotalPaise)} · Paid {formatMoney(item.netPaidPaise)}
                    </Text>
                  </View>
                  <Badge
                    label={item.status}
                    tone={item.status === "MATCHED" ? "success" : "warning"}
                  />
                  {item.status === "DISCREPANCY" ? (
                    <Button
                      title="Resolve"
                      variant="secondary"
                      onPress={() => resolveReconMutation.mutate(item.orderId)}
                    />
                  ) : null}
                </View>
              ))}
            </Card>
          ) : null}
        </View>
      ) : (
        <View style={{ gap: spacing.sm }}>
          <Card style={{ gap: 6 }}>
            <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
              Security & Compliance Audit Trail
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
              Live tenant-scoped audit log from PostgreSQL (shared with web).
            </Text>
          </Card>
          {!canFinancial ? (
            <Card>
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                Audit logs require financial/owner permissions.
              </Text>
            </Card>
          ) : auditQuery.isLoading ? (
            <Skeleton height={100} />
          ) : auditQuery.isError ? (
            <ErrorState
              message={(auditQuery.error as any)?.message || "Failed to load audit logs"}
              onRetry={() => void auditQuery.refetch()}
            />
          ) : (
            (Array.isArray(auditQuery.data)
              ? auditQuery.data
              : auditQuery.data?.logs ?? []
            )
              .slice(0, 25)
              .map((log: any) => (
                <Card key={log.id} style={{ gap: 4 }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                    <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 13 }}>
                      {log.action}
                    </Text>
                    <Badge label={log.entity || "SYSTEM"} tone="neutral" />
                  </View>
                  <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                    {log.createdAt ? formatDateTime(log.createdAt) : ""}
                    {log.entityId ? ` · ${log.entityId}` : ""}
                  </Text>
                </Card>
              ))
          )}
        </View>
      )}

      <BottomSheet visible={expOpen} title="Record Expense" onClose={() => setExpOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Category" value={expCategory} onChangeText={setExpCategory} />
          <Input
            label="Amount (₹)"
            value={expAmount}
            onChangeText={setExpAmount}
            keyboardType="decimal-pad"
            placeholder="500"
          />
          <Input label="Note" value={expNote} onChangeText={setExpNote} placeholder="Kitchen gas refill" />
          <Button
            title="Save Expense"
            onPress={() => addExpenseMutation.mutate()}
            loading={addExpenseMutation.isPending}
          />
        </View>
      </BottomSheet>

      <BottomSheet visible={schedOpen} title="New Report Schedule" onClose={() => setSchedOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Schedule Title" value={schedTitle} onChangeText={setSchedTitle} />
          <Input
            label="Recipient Email (Active Org Member)"
            value={schedEmail}
            onChangeText={setSchedEmail}
            autoCapitalize="none"
            keyboardType="email-address"
          />
          <View style={{ flexDirection: "row", gap: 6 }}>
            {(["DAILY", "WEEKLY", "MONTHLY"] as const).map((fq) => (
              <Button
                key={fq}
                title={fq}
                variant={schedFreq === fq ? "primary" : "secondary"}
                onPress={() => setSchedFreq(fq)}
                style={{ flex: 1 }}
              />
            ))}
          </View>
          <Button
            title="Save Schedule"
            loading={scheduleMutation.isPending}
            onPress={() =>
              scheduleMutation.mutate({
                action: "SAVE",
                schedule: {
                  reportType: "DAILY_SALES",
                  title: schedTitle.trim() || "Daily Sales",
                  frequency: schedFreq,
                  deliveryTime: "22:00",
                  recipientEmail: schedEmail.trim(),
                  outletScope: activeOutletId || "ALL",
                  enabled: true,
                },
              })
            }
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}
