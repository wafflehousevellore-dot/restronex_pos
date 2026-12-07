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
  EmptyState,
  ErrorState,
  Header,
  Input,
  Screen,
  Skeleton,
} from "@/components/ui";
import { colors, formatMoney, spacing } from "@/theme/tokens";

interface CustomerRecord {
  id: string;
  name: string;
  phone: string;
  email?: string;
  loyaltyPoints?: number;
  totalSpentPaise?: number;
  visitsCount?: number;
}

interface OfferRecord {
  id: string;
  code: string;
  title?: string;
  discountPercent?: number;
  isActive?: boolean;
}

interface FeedbackRecord {
  id: string;
  rating: number;
  comment?: string;
  customerName?: string;
}

export default function CustomersCrmScreen() {
  const qc = useQueryClient();
  const { api, context, showToast } = useAppSession();
  const [tab, setTab] = useState<"DIRECTORY" | "LOYALTY" | "CAMPAIGNS" | "OFFERS" | "FEEDBACK">("DIRECTORY");
  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [campOpen, setCampOpen] = useState(false);
  const [campTitle, setCampTitle] = useState("");
  const [campSegment, setCampSegment] = useState("ALL");
  const [campTemplate, setCampTemplate] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");

  const canManageCrm = ["OWNER", "MANAGER", "HEAD_OFFICE"].includes(
    (context?.activeRole || "").toUpperCase()
  );

  const customersQuery = useQuery({
    queryKey: ["customers", context?.activeTenantId, search],
    queryFn: () =>
      api.get<{ customers?: CustomerRecord[] } | CustomerRecord[]>(
        `${API_ENDPOINTS.customers}?search=${encodeURIComponent(search)}`
      ),
    enabled: Boolean(context?.activeTenantId),
  });

  const offersQuery = useQuery({
    queryKey: ["offers", context?.activeTenantId],
    queryFn: () =>
      api.get<{ offers?: OfferRecord[] } | OfferRecord[]>(API_ENDPOINTS.customersOffers),
    enabled: Boolean(context?.activeTenantId) && tab === "OFFERS",
  });

  const feedbackQuery = useQuery({
    queryKey: ["feedback", context?.activeTenantId],
    queryFn: () =>
      api.get<{ feedback?: FeedbackRecord[]; reviews?: FeedbackRecord[] } | FeedbackRecord[]>(
        API_ENDPOINTS.customersFeedback
      ),
    enabled: Boolean(context?.activeTenantId) && tab === "FEEDBACK",
  });

  const loyaltyQuery = useQuery({
    queryKey: ["customers-loyalty", context?.activeTenantId],
    queryFn: () => api.get<any>(API_ENDPOINTS.customersLoyalty),
    enabled: Boolean(context?.activeTenantId) && tab === "LOYALTY",
  });

  const campaignsQuery = useQuery({
    queryKey: ["customers-campaigns", context?.activeTenantId],
    queryFn: () => api.get<any>(API_ENDPOINTS.customersCampaigns),
    enabled: Boolean(context?.activeTenantId) && tab === "CAMPAIGNS",
  });

  const createCampaignMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.customersCampaigns, {
        action: "CREATE_CAMPAIGN",
        title: campTitle.trim(),
        segment: campSegment,
        messageTemplate: campTemplate.trim(),
      }),
    onSuccess: () => {
      showToast("Campaign created");
      setCampOpen(false);
      setCampTitle("");
      setCampTemplate("");
      void qc.invalidateQueries({ queryKey: ["customers-campaigns"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to create campaign", "error"),
  });

  const createCustomerMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.customers, {
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim() || undefined,
      }),
    onSuccess: () => {
      showToast("Customer saved");
      setAddOpen(false);
      setName("");
      setPhone("");
      setEmail("");
      void qc.invalidateQueries({ queryKey: ["customers"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to save customer", "error"),
  });

  const customers: CustomerRecord[] = Array.isArray(customersQuery.data)
    ? customersQuery.data
    : customersQuery.data?.customers ?? [];
  const offers: OfferRecord[] = Array.isArray(offersQuery.data)
    ? offersQuery.data
    : offersQuery.data?.offers ?? [];
  const feedbackList: FeedbackRecord[] = Array.isArray(feedbackQuery.data)
    ? feedbackQuery.data
    : feedbackQuery.data?.feedback ?? feedbackQuery.data?.reviews ?? [];

  return (
    <Screen>
      <Header
        title="Customers & Loyalty"
        subtitle={`${customers.length} customer(s)`}
        right={<Button title="+ Customer" onPress={() => setAddOpen(true)} />}
      />

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {(["DIRECTORY", "LOYALTY", "CAMPAIGNS", "OFFERS", "FEEDBACK"] as const).map((t) => (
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

      {tab === "DIRECTORY" ? (
        <>
          <Input placeholder="Search name or phone..." value={search} onChangeText={setSearch} />
          {customersQuery.isLoading ? (
            <Skeleton height={90} />
          ) : customersQuery.isError ? (
            <ErrorState
              message={(customersQuery.error as any)?.message || "Failed to load customers"}
              onRetry={() => void customersQuery.refetch()}
            />
          ) : customers.length === 0 ? (
            <EmptyState title="No customers found" description="Add customers to track loyalty & order history." />
          ) : (
            <View style={{ gap: spacing.sm }}>
              {customers.map((c) => (
                <Card key={c.id} style={{ gap: 4 }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
                      {c.name}
                    </Text>
                    <Badge label={`${c.loyaltyPoints ?? 0} pts`} tone="primary" />
                  </View>
                  <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                    {c.phone} {c.totalSpentPaise != null ? `· Spent ${formatMoney(c.totalSpentPaise)}` : ""}
                  </Text>
                </Card>
              ))}
            </View>
          )}
        </>
      ) : tab === "LOYALTY" ? (
        loyaltyQuery.isLoading ? (
          <Skeleton height={90} />
        ) : loyaltyQuery.isError ? (
          <ErrorState
            message={(loyaltyQuery.error as any)?.message || "Failed to load loyalty"}
            onRetry={() => void loyaltyQuery.refetch()}
          />
        ) : (
          <View style={{ gap: spacing.sm }}>
            <Card style={{ gap: 6 }}>
              <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
                Loyalty Program Overview
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                Total Points Balance: {loyaltyQuery.data?.stats?.totalBalance ?? 0} pts · Active Members: {loyaltyQuery.data?.stats?.activeMembers ?? 0}
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                Issued: +{loyaltyQuery.data?.stats?.recentIssued ?? 0} · Redeemed: -{loyaltyQuery.data?.stats?.recentRedeemed ?? 0}
              </Text>
            </Card>
            {(loyaltyQuery.data?.transactions ?? []).slice(0, 15).map((tx: any) => (
              <Card key={tx.id} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 13 }}>
                    {tx.customer?.name || tx.customer?.phone || "Member"}
                  </Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                    {tx.reason || tx.type || "POINTS"}
                  </Text>
                </View>
                <Badge
                  label={`${tx.points > 0 ? "+" : ""}${tx.points} pts`}
                  tone={tx.points >= 0 ? "success" : "warning"}
                />
              </Card>
            ))}
          </View>
        )
      ) : tab === "CAMPAIGNS" ? (
        <View style={{ gap: spacing.sm }}>
          {canManageCrm ? (
            <Button title="+ Create Campaign" onPress={() => setCampOpen(true)} />
          ) : null}
          {campaignsQuery.isLoading ? (
            <Skeleton height={90} />
          ) : (campaignsQuery.data?.campaigns ?? []).length === 0 ? (
            <EmptyState title="No campaigns" description="Create WhatsApp/CRM campaigns for guest segments." />
          ) : (
            (campaignsQuery.data?.campaigns ?? []).map((camp: any) => (
              <Card key={camp.id} style={{ gap: 4 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 14 }}>
                    {camp.title}
                  </Text>
                  <Badge label={camp.status || "DRAFT"} tone="primary" />
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  Segment: {camp.segment || "ALL"} · Channel: {camp.channel || "WHATSAPP"}
                </Text>
              </Card>
            ))
          )}
        </View>
      ) : tab === "OFFERS" ? (
        offersQuery.isLoading ? (
          <Skeleton height={90} />
        ) : offers.length === 0 ? (
          <EmptyState title="No active offers" description="Configured coupons and loyalty tiers appear here." />
        ) : (
          <View style={{ gap: spacing.sm }}>
            {offers.map((o) => (
              <Card key={o.id} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <View>
                  <Text style={{ color: colors.textPrimary, fontWeight: "800" }}>{o.code}</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{o.title || "Promo Offer"}</Text>
                </View>
                <Badge label={o.isActive ? "ACTIVE" : "INACTIVE"} tone={o.isActive ? "success" : "neutral"} />
              </Card>
            ))}
          </View>
        )
      ) : feedbackQuery.isLoading ? (
        <Skeleton height={90} />
      ) : feedbackList.length === 0 ? (
        <EmptyState title="No guest feedback yet" description="Guest ratings and reviews appear here." />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {feedbackList.map((f) => (
            <Card key={f.id} style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                  {f.customerName || "Guest"}
                </Text>
                <Badge label={`${f.rating} ★`} tone={f.rating >= 4 ? "success" : "warning"} />
              </View>
              {f.comment ? <Text style={{ color: colors.textSecondary }}>{f.comment}</Text> : null}
            </Card>
          ))}
        </View>
      )}

      <BottomSheet visible={addOpen} title="Add Customer" onClose={() => setAddOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Name" value={name} onChangeText={setName} placeholder="Priya Nair" />
          <Input label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="9876543210" />
          <Input label="Email (optional)" value={email} onChangeText={setEmail} keyboardType="email-address" />
          <Button
            title="Save Customer"
            onPress={() => createCustomerMutation.mutate()}
            loading={createCustomerMutation.isPending}
          />
        </View>
      </BottomSheet>

      <BottomSheet visible={campOpen} title="Create Marketing Campaign" onClose={() => setCampOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Campaign Title" value={campTitle} onChangeText={setCampTitle} placeholder="Weekend Biryani Special" />
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            {["ALL", "VIP", "INACTIVE_30D", "BIRTHDAY_MONTH"].map((seg) => (
              <Button
                key={seg}
                title={seg}
                variant={campSegment === seg ? "primary" : "secondary"}
                onPress={() => setCampSegment(seg)}
              />
            ))}
          </View>
          <Input
            label="Message Template"
            value={campTemplate}
            onChangeText={setCampTemplate}
            multiline
            numberOfLines={3}
            placeholder="Get 15% off this weekend at RestroNex!"
          />
          <Button
            title="Save Campaign"
            onPress={() => createCampaignMutation.mutate()}
            loading={createCampaignMutation.isPending}
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}
