import React, { useState } from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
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
import { formatMoney, spacing } from "@/theme/tokens";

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
  const colors = useThemeColors();
  const qc = useQueryClient();
  const { api, context, showToast } = useAppSession();
  const [tab, setTab] = useState<"DIRECTORY" | "OFFERS" | "FEEDBACK">("DIRECTORY");
  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");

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

      <View style={{ flexDirection: "row", gap: 6 }}>
        {(["DIRECTORY", "OFFERS", "FEEDBACK"] as const).map((t) => (
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            style={{
              flex: 1,
              paddingVertical: 10,
              borderRadius: 10,
              alignItems: "center",
              backgroundColor: tab === t ? colors.primary : colors.cardSurface,
              borderWidth: 1,
              borderColor: tab === t ? colors.primary : colors.border,
            }}
          >
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 12 }}>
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
    </Screen>
  );
}
