import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { useAppSession } from "@/context/AppSessionContext";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  Header,
  Input,
  Screen,
} from "@/components/ui";
import { colors, spacing } from "@/theme/tokens";

export default function IntegrationsAndChannelsScreen() {
  const qc = useQueryClient();
  const { api, context, activeOutletId, showToast } = useAppSession();
  const [tab, setTab] = useState<"AGGREGATORS" | "WHATSAPP" | "SMS" | "LOGS" | "MARKETPLACE">("AGGREGATORS");
  const [testPhone, setTestPhone] = useState("");
  const [smsProvider, setSmsProvider] = useState("FAST2SMS");
  const [smsSenderId, setSmsSenderId] = useState("RSTRNX");
  const [smsTemplateId, setSmsTemplateId] = useState("");
  const [smsApiKey, setSmsApiKey] = useState("");
  const [smsTestPhone, setSmsTestPhone] = useState("");
  const [logChannelFilter, setLogChannelFilter] = useState<"ALL" | "WHATSAPP" | "SMS">("ALL");
  const [waDirectOpen, setWaDirectOpen] = useState(false);
  const [waPhoneId, setWaPhoneId] = useState("");
  const [waAccessToken, setWaAccessToken] = useState("");
  const [waDisplayPhone, setWaDisplayPhone] = useState("");

  // Aggregator credential modal
  const [aggOpen, setAggOpen] = useState<"SWIGGY" | "ZOMATO" | null>(null);
  const [aggApiKey, setAggApiKey] = useState("");
  const [aggMerchantId, setAggMerchantId] = useState("");
  const [aggStoreId, setAggStoreId] = useState("");

  const canManageAgg = ["OWNER", "MANAGER", "HEAD_OFFICE"].includes(
    (context?.activeRole || "").toUpperCase()
  );
  const isOwner = ["OWNER", "HEAD_OFFICE"].includes(
    (context?.activeRole || "").toUpperCase()
  );

  const aggStatusQuery = useQuery({
    queryKey: ["aggregator-status", context?.activeTenantId],
    queryFn: () => api.get<any>(`${API_ENDPOINTS.integrationsAggregator}?action=status`),
    enabled: Boolean(context?.activeTenantId) && tab === "AGGREGATORS",
  });

  const aggMappingsQuery = useQuery({
    queryKey: ["aggregator-mappings", context?.activeTenantId],
    queryFn: () => api.get<any>(`${API_ENDPOINTS.integrationsAggregator}?action=outlet_mappings`),
    enabled: Boolean(context?.activeTenantId) && tab === "AGGREGATORS",
  });

  const waQuery = useQuery({
    queryKey: ["whatsapp-config", activeOutletId],
    queryFn: () =>
      api.get<any>(`${API_ENDPOINTS.whatsappConfig}?outletId=${activeOutletId || ""}`),
    enabled: Boolean(context?.activeTenantId) && tab === "WHATSAPP",
  });

  const marketplaceQuery = useQuery({
    queryKey: ["marketplace", context?.activeTenantId],
    queryFn: () => api.get<any>(API_ENDPOINTS.marketplace),
    enabled: Boolean(context?.activeTenantId) && tab === "MARKETPLACE",
  });

  const smsQuery = useQuery({
    queryKey: ["sms-config", context?.activeTenantId],
    queryFn: () => api.get<{ config?: any }>(API_ENDPOINTS.smsConfig),
    enabled: Boolean(context?.activeTenantId) && tab === "SMS",
  });

  const messageLogsQuery = useQuery({
    queryKey: ["message-logs", activeOutletId, logChannelFilter],
    queryFn: () =>
      api.get<{ logs?: any[] }>(
        `${API_ENDPOINTS.messageLogs}?outletId=${activeOutletId || ""}${
          logChannelFilter !== "ALL" ? `&channel=${logChannelFilter}` : ""
        }&limit=30`
      ),
    enabled: Boolean(context?.activeTenantId) && tab === "LOGS",
  });

  const saveSmsMutation = useMutation({
    mutationFn: (opts?: { testOnly?: boolean }) =>
      api.post(API_ENDPOINTS.smsConfig, {
        provider: smsProvider,
        senderId: smsSenderId.trim() || "RSTRNX",
        templateId: smsTemplateId.trim() || undefined,
        apiKey: smsApiKey.trim() || undefined,
        testPhone: opts?.testOnly ? smsTestPhone.trim() : undefined,
      }),
    onSuccess: (_res, vars) => {
      showToast(vars?.testOnly ? "Test SMS sent" : "SMS configuration saved");
      setSmsApiKey("");
      void qc.invalidateQueries({ queryKey: ["sms-config"] });
    },
    onError: (err: any) => showToast(err?.message || "SMS operation failed", "error"),
  });

  const retryMessageMutation = useMutation({
    mutationFn: (logId: string) => api.post(API_ENDPOINTS.messageRetry, { logId }),
    onSuccess: () => {
      showToast("Message queued for retry");
      void qc.invalidateQueries({ queryKey: ["message-logs"] });
    },
    onError: (err: any) => showToast(err?.message || "Retry failed", "error"),
  });

  const aggMutation = useMutation({
    mutationFn: (payload: any) => api.post(API_ENDPOINTS.integrationsAggregator, payload),
    onSuccess: () => {
      showToast("Aggregator updated");
      setAggOpen(null);
      setAggApiKey("");
      setAggMerchantId("");
      setAggStoreId("");
      void qc.invalidateQueries({ queryKey: ["aggregator-status"] });
      void qc.invalidateQueries({ queryKey: ["aggregator-mappings"] });
    },
    onError: (err: any) => showToast(err?.message || "Aggregator update failed", "error"),
  });

  const waConfigMutation = useMutation({
    mutationFn: (payload: any) => api.post(API_ENDPOINTS.whatsappConfig, payload),
    onSuccess: (res: any) => {
      showToast(res?.message || "WhatsApp configuration updated");
      setWaDirectOpen(false);
      setWaPhoneId("");
      setWaAccessToken("");
      void qc.invalidateQueries({ queryKey: ["whatsapp-config"] });
    },
    onError: (err: any) => showToast(err?.message || "WhatsApp update failed", "error"),
  });

  const testWaMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.whatsappSend, {
        outletId: activeOutletId,
        isTest: true,
        testPhone: testPhone.trim(),
      }),
    onSuccess: () => showToast("WhatsApp test message sent"),
    onError: (err: any) => showToast(err?.message || "WhatsApp test failed", "error"),
  });

  const toggleAddonMutation = useMutation({
    mutationFn: (payload: { key: string; active: boolean }) =>
      api.post(
        payload.active ? API_ENDPOINTS.marketplaceDeactivate : API_ENDPOINTS.marketplaceActivate,
        { moduleKey: payload.key }
      ),
    onSuccess: () => {
      showToast("Marketplace module updated");
      void qc.invalidateQueries({ queryKey: ["marketplace"] });
    },
    onError: (err: any) => showToast(err?.message || "Module update failed", "error"),
  });

  const modules = marketplaceQuery.data?.modules ?? [];
  const swiggy = aggStatusQuery.data?.swiggy;
  const zomato = aggStatusQuery.data?.zomato;
  const waData = waQuery.data;

  return (
    <Screen>
      <Header
        title="Integrations & Channels"
        subtitle="Swiggy, Zomato, WhatsApp & Marketplace"
      />

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {(["AGGREGATORS", "WHATSAPP", "SMS", "LOGS", "MARKETPLACE"] as const).map((t) => (
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 9,
              borderRadius: 10,
              alignItems: "center",
              backgroundColor: tab === t ? colors.primary : colors.cardSurface,
              borderWidth: 1,
              borderColor: tab === t ? colors.primary : colors.border,
            }}
          >
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 11 }}>
              {t}
            </Text>
          </Pressable>
        ))}
      </View>

      {tab === "AGGREGATORS" ? (
        <View style={{ gap: spacing.sm }}>
          {(["SWIGGY", "ZOMATO"] as const).map((prov) => {
            const conn = prov === "SWIGGY" ? swiggy : zomato;
            const connected = conn?.status === "CONNECTED" || conn?.hasCredentials;
            return (
              <Card key={prov} style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <View>
                    <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 16 }}>
                      {prov}
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                      {conn?.maskedApiKey ? `Key: ${conn.maskedApiKey}` : "No credentials stored"}
                    </Text>
                  </View>
                  <Badge
                    label={connected ? "CONNECTED" : "DISCONNECTED"}
                    tone={connected ? "success" : "neutral"}
                  />
                </View>
                {canManageAgg ? (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    <Button
                      title="Configure Credentials"
                      variant="secondary"
                      onPress={() => setAggOpen(prov)}
                    />
                    <Button
                      title="Push Menu Sync"
                      variant="secondary"
                      onPress={() =>
                        aggMutation.mutate({
                          action: "push_menu_sync",
                          provider: prov,
                          outletId: activeOutletId,
                        })
                      }
                    />
                    {connected ? (
                      <Button
                        title="Disconnect"
                        variant="danger"
                        onPress={() =>
                          aggMutation.mutate({ action: "disconnect", provider: prov })
                        }
                      />
                    ) : null}
                  </View>
                ) : null}
              </Card>
            );
          })}

          {(aggMappingsQuery.data?.mappings || []).map((om: any) => (
            <Card key={om.outletId} style={{ gap: 6 }}>
              <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                {om.outletName} Store Mappings
              </Text>
              {(om.mappings || []).length === 0 ? (
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  No aggregator store IDs mapped yet.
                </Text>
              ) : (
                om.mappings.map((m: any) => (
                  <View key={m.id} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                    <Text style={{ color: colors.textSecondary, fontSize: 12, flex: 1 }}>
                      {m.provider} · Store {m.providerStoreId}
                    </Text>
                    {canManageAgg ? (
                      <Button
                        title={m.isOnline ? "Online" : "Offline"}
                        variant={m.isOnline ? "primary" : "secondary"}
                        onPress={() =>
                          aggMutation.mutate({
                            action: "toggle_store_status",
                            outletId: om.outletId,
                            provider: m.provider,
                            isOnline: !m.isOnline,
                          })
                        }
                      />
                    ) : null}
                  </View>
                ))
              )}
            </Card>
          ))}
        </View>
      ) : tab === "WHATSAPP" ? (
        <View style={{ gap: spacing.sm }}>
          <Card style={{ gap: spacing.sm }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <View>
                <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
                  WhatsApp Business Invoicing
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  {waData?.displayPhone || "No sender connected"} · {waData?.connectionMode || "UNCONFIGURED"}
                </Text>
              </View>
              <Badge
                label={waData?.status || "DISCONNECTED"}
                tone={waData?.status === "CONNECTED" ? "success" : "neutral"}
              />
            </View>
            {isOwner ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                <Button
                  title="Activate Platform Gateway"
                  onPress={() =>
                    waConfigMutation.mutate({
                      action: "ACTIVATE_PLATFORM_GATEWAY",
                      outletId: activeOutletId,
                    })
                  }
                />
                <Button
                  title="Connect Direct Meta API"
                  variant="secondary"
                  onPress={() => setWaDirectOpen(true)}
                />
                <Button
                  title="Verify"
                  variant="secondary"
                  onPress={() =>
                    waConfigMutation.mutate({
                      action: "VERIFY_CONNECTION",
                      outletId: activeOutletId,
                    })
                  }
                />
              </View>
            ) : null}
          </Card>

          <Card style={{ gap: spacing.sm }}>
            <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
              Send Test WhatsApp
            </Text>
            <Input
              label="Test Recipient Phone"
              placeholder="+919876543210"
              value={testPhone}
              onChangeText={setTestPhone}
              keyboardType="phone-pad"
            />
            <Button
              title="Send Test Message"
              variant="secondary"
              onPress={() => testWaMutation.mutate()}
              loading={testWaMutation.isPending}
            />
          </Card>
        </View>
      ) : tab === "SMS" ? (
        <Card style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
              SMS Gateway Configuration
            </Text>
            <Badge
              label={smsQuery.data?.config?.status || "NOT_CONNECTED"}
              tone={smsQuery.data?.config?.status === "CONNECTED" ? "success" : "neutral"}
            />
          </View>
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            {["FAST2SMS", "TWILIO", "MOCK"].map((prov) => (
              <Button
                key={prov}
                title={prov}
                variant={smsProvider === prov ? "primary" : "secondary"}
                onPress={() => setSmsProvider(prov)}
              />
            ))}
          </View>
          <Input label="Sender ID" value={smsSenderId} onChangeText={setSmsSenderId} placeholder="RSTRNX" />
          <Input label="DLT Template ID (optional)" value={smsTemplateId} onChangeText={setSmsTemplateId} />
          <Input
            label={`API Key (${smsQuery.data?.config?.apiKey || "not set"})`}
            value={smsApiKey}
            onChangeText={setSmsApiKey}
            secureTextEntry
          />
          {canManageAgg ? (
            <Button
              title="Save SMS Config"
              onPress={() => saveSmsMutation.mutate({})}
              loading={saveSmsMutation.isPending}
            />
          ) : null}
          <Input label="Test Phone" value={smsTestPhone} onChangeText={setSmsTestPhone} keyboardType="phone-pad" placeholder="+919876543210" />
          {canManageAgg ? (
            <Button
              title="Send Test SMS"
              variant="secondary"
              onPress={() => saveSmsMutation.mutate({ testOnly: true })}
              loading={saveSmsMutation.isPending}
            />
          ) : null}
        </Card>
      ) : tab === "LOGS" ? (
        <View style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: "row", gap: 6 }}>
            {(["ALL", "WHATSAPP", "SMS"] as const).map((ch) => (
              <Button
                key={ch}
                title={ch}
                variant={logChannelFilter === ch ? "primary" : "secondary"}
                onPress={() => setLogChannelFilter(ch)}
                style={{ flex: 1 }}
              />
            ))}
          </View>
          {(messageLogsQuery.data?.logs ?? []).map((log: any) => (
            <Card key={log.id} style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 13 }}>
                  {log.channel || "MSG"} · {log.recipientPhone || log.recipient || "Customer"}
                </Text>
                <Badge
                  label={log.status || "SENT"}
                  tone={log.status === "FAILED" ? "danger" : log.status === "DELIVERED" || log.status === "SENT" ? "success" : "warning"}
                />
              </View>
              {log.order?.orderNumber ? (
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  Order #{log.order.orderNumber}
                </Text>
              ) : null}
              {log.status === "FAILED" ? (
                <Button
                  title="Retry Delivery"
                  variant="secondary"
                  onPress={() => retryMessageMutation.mutate(log.id)}
                />
              ) : null}
            </Card>
          ))}
        </View>
      ) : (
        <Card style={{ gap: 8 }}>
          <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
            Marketplace Add-ons ({modules.length})
          </Text>
          {modules.slice(0, 10).map((mod: any) => (
            <View
              key={mod.key}
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                borderTopWidth: 1,
                borderTopColor: colors.border,
                paddingTop: 8,
                gap: 8,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>{mod.name}</Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  {mod.implementationStatus || mod.category}
                </Text>
              </View>
              {mod.implementationStatus !== "PLANNED" ? (
                <Button
                  title={mod.isActive ? "Active" : "+ Add"}
                  variant={mod.isActive ? "secondary" : "primary"}
                  onPress={() =>
                    toggleAddonMutation.mutate({ key: mod.key, active: Boolean(mod.isActive) })
                  }
                />
              ) : (
                <Badge label="ROADMAP" tone="neutral" />
              )}
            </View>
          ))}
        </Card>
      )}

      <BottomSheet
        visible={Boolean(aggOpen)}
        title={`Configure ${aggOpen || ""}`}
        onClose={() => setAggOpen(null)}
      >
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input
            label="Partner API Key (Encrypted Server-Side)"
            value={aggApiKey}
            onChangeText={setAggApiKey}
            secureTextEntry
            placeholder="Enter API key"
          />
          <Input
            label="Merchant / Restaurant ID"
            value={aggMerchantId}
            onChangeText={setAggMerchantId}
            placeholder="MERCHANT_123"
          />
          <Input
            label="Outlet Store ID (Optional Mapping)"
            value={aggStoreId}
            onChangeText={setAggStoreId}
            placeholder="STORE_456"
          />
          <Button
            title="Save Encrypted Credentials"
            loading={aggMutation.isPending}
            onPress={async () => {
              await aggMutation.mutateAsync({
                action: "save_connection",
                provider: aggOpen,
                credentials: {
                  apiKey: aggApiKey.trim() || undefined,
                  merchantId: aggMerchantId.trim() || undefined,
                },
              });
              if (aggStoreId.trim() && activeOutletId) {
                await aggMutation.mutateAsync({
                  action: "map_outlet",
                  provider: aggOpen,
                  outletId: activeOutletId,
                  providerStoreId: aggStoreId.trim(),
                });
              }
            }}
          />
        </View>
      </BottomSheet>

      <BottomSheet
        visible={waDirectOpen}
        title="Connect Direct Meta WhatsApp API"
        onClose={() => setWaDirectOpen(false)}
      >
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Phone Number ID" value={waPhoneId} onChangeText={setWaPhoneId} />
          <Input
            label="System User Access Token"
            value={waAccessToken}
            onChangeText={setWaAccessToken}
            secureTextEntry
          />
          <Input
            label="Display Phone (+91...)"
            value={waDisplayPhone}
            onChangeText={setWaDisplayPhone}
            placeholder="+919876543210"
          />
          <Button
            title="Save & Verify Connection"
            loading={waConfigMutation.isPending}
            onPress={() =>
              waConfigMutation.mutate({
                action: "SAVE_DIRECT",
                outletId: activeOutletId,
                phoneNumberId: waPhoneId.trim(),
                accessToken: waAccessToken.trim(),
                displayPhone: waDisplayPhone.trim() || undefined,
              })
            }
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}
