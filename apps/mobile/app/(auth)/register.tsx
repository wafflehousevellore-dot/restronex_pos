import React, { useState } from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Linking, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { pendingRegistrationInputSchema } from "@restronex/validation";
import { useAppSession } from "@/context/AppSessionContext";
import { Button, Card, Header, Input, Screen } from "@/components/ui";
import { spacing } from "@/theme/tokens";
import { resolveApiBaseUrl } from "@/lib/api-client";

export default function RegisterScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { api, showToast } = useAppSession();

  const [businessName, setBusinessName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [planSlug, setPlanSlug] = useState<"starter" | "growth" | "business">("growth");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRegister = async () => {
    setError(null);
    const parsed = pendingRegistrationInputSchema.safeParse({
      businessName,
      ownerName,
      email,
      phone,
      planSlug,
      billingCycle: "MONTHLY",
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    setLoading(true);
    try {
      const res = await api.post<{ ok: boolean; pendingId: string; next: string }>(
        API_ENDPOINTS.pendingRegistrations,
        parsed.data
      );
      showToast("Registration saved! Complete Clerk & Razorpay checkout.");
      const baseUrl = resolveApiBaseUrl();
      await Linking.openURL(`${baseUrl}${res.next}`);
    } catch (err: any) {
      setError(err?.message || "Failed to register restaurant");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Header title="Register Restaurant" subtitle="Create your multi-outlet workspace" />
      <Card style={{ gap: spacing.md }}>
        {error ? (
          <Text style={{ color: colors.danger, fontSize: 13, fontWeight: "600" }}>{error}</Text>
        ) : null}
        <Input
          label="Restaurant / Brand Name"
          value={businessName}
          onChangeText={setBusinessName}
          placeholder="Spice Garden Kitchen"
        />
        <Input
          label="Owner Full Name"
          value={ownerName}
          onChangeText={setOwnerName}
          placeholder="Arjun Mehta"
        />
        <Input
          label="Work Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          placeholder="arjun@spicegarden.in"
        />
        <Input
          label="Phone Number"
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          placeholder="9876543210"
        />
        <View style={{ flexDirection: "row", gap: 8 }}>
          {(["starter", "growth", "business"] as const).map((p) => (
            <Button
              key={p}
              title={p.toUpperCase()}
              variant={planSlug === p ? "primary" : "secondary"}
              onPress={() => setPlanSlug(p)}
              style={{ flex: 1 }}
            />
          ))}
        </View>
        <Button title="Continue to Checkout" onPress={() => void handleRegister()} loading={loading} />
        <Button title="Back to Sign In" variant="ghost" onPress={() => router.back()} />
      </Card>
    </Screen>
  );
}
