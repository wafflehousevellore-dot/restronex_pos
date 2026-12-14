import React, { useState } from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSignIn, useAuth, useClerk } from "@clerk/clerk-expo";
import { ShieldCheck } from "lucide-react-native";
import { BrandLogo } from "@/components/BrandLogo";
import { Button, Card, Input, Screen } from "@/components/ui";
import { spacing } from "@/theme/tokens";
import { logger } from "@/lib/logger";
import {
  formatClerkError,
  selectVerificationFactor,
  type AuthStep,
  type ClerkSignInResultLike,
  type FactorSelection,
} from "@/lib/clerk-auth-flow";

export default function LoginScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { isLoaded, signIn, setActive } = useSignIn();
  const { isSignedIn } = useAuth();
  const { signOut } = useClerk();

  const [step, setStep] = useState<AuthStep>("credentials");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [activeFactor, setActiveFactor] = useState<FactorSelection | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const prepareFactor = async (selection: FactorSelection) => {
    if (!signIn || !selection.needsPrepare) return;
    if (selection.step === "first_factor") {
      if (selection.strategy === "email_code" && selection.emailAddressId) {
        await signIn.prepareFirstFactor({
          strategy: "email_code",
          emailAddressId: selection.emailAddressId,
        });
      } else if (selection.strategy === "phone_code" && selection.phoneNumberId) {
        await signIn.prepareFirstFactor({
          strategy: "phone_code",
          phoneNumberId: selection.phoneNumberId,
        });
      }
    } else {
      if (selection.strategy === "email_code" && selection.emailAddressId) {
        await signIn.prepareSecondFactor({
          strategy: "email_code",
          emailAddressId: selection.emailAddressId,
        });
      } else if (selection.strategy === "phone_code" && selection.phoneNumberId) {
        await signIn.prepareSecondFactor({
          strategy: "phone_code",
          phoneNumberId: selection.phoneNumberId,
        });
      }
    }
  };

  const processSignInResult = async (result: ClerkSignInResultLike) => {
    logger.info("clerk_signin_status", {
      status: result.status,
      firstFactors: (result.supportedFirstFactors || []).map((f) => f.strategy),
      secondFactors: (result.supportedSecondFactors || []).map((f) => f.strategy),
    });

    if (result.status === "complete" && result.createdSessionId) {
      await setActive!({ session: result.createdSessionId });
      router.replace("/");
      return;
    }

    if (result.status === "needs_first_factor") {
      const sel = selectVerificationFactor("first_factor", result.supportedFirstFactors);
      if (!sel) {
        setError("Unsupported first-factor verification method required by Clerk.");
        return;
      }
      await prepareFactor(sel);
      setActiveFactor(sel);
      setCode("");
      setStep("first_factor");
      setInfo(
        sel.safeIdentifier
          ? `Verification code sent to ${sel.safeIdentifier}`
          : "Enter your verification code to continue."
      );
      return;
    }

    if (result.status === "needs_second_factor") {
      const sel = selectVerificationFactor("second_factor", result.supportedSecondFactors);
      if (!sel) {
        setError("Unsupported second-factor verification method required by Clerk.");
        return;
      }
      await prepareFactor(sel);
      setActiveFactor(sel);
      setCode("");
      setStep("second_factor");
      setInfo(
        sel.strategy === "totp"
          ? "Enter the 6-digit code from your authenticator app."
          : sel.strategy === "backup_code"
          ? "Enter one of your backup recovery codes."
          : sel.safeIdentifier
          ? `Verification code sent to ${sel.safeIdentifier}`
          : "Enter your verification code to complete sign-in."
      );
      return;
    }

    if (result.status === "needs_new_password") {
      setNewPassword("");
      setStep("new_password");
      setInfo("Your account requires setting a new password before continuing.");
      return;
    }

    setError(`Sign-in requires unsupported step: ${result.status || "unknown"}`);
  };

  const handleSignIn = async () => {
    if (!isLoaded || !signIn) return;
    if (!email.trim() || !password) {
      setError("Please enter both email and password.");
      return;
    }
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      const result = await signIn.create({
        identifier: email.trim(),
        password,
      });
      await processSignInResult(result);
    } catch (err: any) {
      const formatted = formatClerkError(err);
      logger.warn("clerk_signin_error", { code: formatted.code });
      setError(formatted.message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyCode = async () => {
    if (!isLoaded || !signIn || !activeFactor) return;
    if (!code.trim()) {
      setError("Please enter the verification code.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const result =
        activeFactor.step === "first_factor"
          ? await signIn.attemptFirstFactor({
              strategy: activeFactor.strategy as "email_code" | "phone_code",
              code: code.trim(),
            })
          : await signIn.attemptSecondFactor({
              strategy: activeFactor.strategy,
              code: code.trim(),
            });
      await processSignInResult(result);
    } catch (err: any) {
      const formatted = formatClerkError(err);
      logger.warn("clerk_verify_error", { code: formatted.code, step: activeFactor.step });
      setError(formatted.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResendCode = async () => {
    if (!activeFactor || !activeFactor.needsPrepare) return;
    setError(null);
    setLoading(true);
    try {
      await prepareFactor(activeFactor);
      setInfo(
        activeFactor.safeIdentifier
          ? `New verification code sent to ${activeFactor.safeIdentifier}`
          : "A new verification code has been sent."
      );
    } catch (err: any) {
      const formatted = formatClerkError(err);
      setError(formatted.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async () => {
    if (!isLoaded || !signIn) return;
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const result = await signIn.resetPassword({ password: newPassword });
      await processSignInResult(result);
    } catch (err: any) {
      const formatted = formatClerkError(err);
      setError(formatted.message);
    } finally {
      setLoading(false);
    }
  };

  const resetToCredentials = () => {
    setStep("credentials");
    setActiveFactor(null);
    setCode("");
    setError(null);
    setInfo(null);
  };

  return (
    <Screen>
      <View style={{ paddingTop: 24, gap: spacing.lg }}>
        <View style={{ alignItems: "center", gap: 10 }}>
          {step === "credentials" ? (
            <BrandLogo size="large" centered />
          ) : (
            <View
              style={{
                width: 56,
                height: 56,
                borderRadius: 16,
                backgroundColor: colors.primarySoft,
                borderWidth: 1,
                borderColor: colors.primary,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <ShieldCheck size={28} color={colors.primary} />
            </View>
          )}
          <Text style={{ color: colors.textSecondary, fontSize: 13, textAlign: "center" }}>
            {step === "credentials"
              ? "Owner & Staff Operations Portal"
              : "Device Verification Required"}
          </Text>
        </View>

        {isSignedIn ? (
          <Card style={{ gap: 12 }}>
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
              Active Session Detected
            </Text>
            <Button title="Continue to Workspace" onPress={() => router.replace("/")} />
            <Button
              title="Sign Out & Switch Account"
              variant="secondary"
              onPress={() => void signOut()}
            />
          </Card>
        ) : step === "credentials" ? (
          <Card style={{ gap: 14 }}>
            {error ? (
              <Text style={{ color: colors.danger, fontSize: 13, fontWeight: "600" }}>
                {error}
              </Text>
            ) : null}
            <Input
              label="Email Address"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              placeholder="owner@restaurant.com"
            />
            <Input
              label="Password"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              placeholder="Enter password"
            />
            <Button title="Sign In" onPress={() => void handleSignIn()} loading={loading} />
          </Card>
        ) : step === "new_password" ? (
          <Card style={{ gap: 14 }}>
            {info ? (
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{info}</Text>
            ) : null}
            {error ? (
              <Text style={{ color: colors.danger, fontSize: 13, fontWeight: "600" }}>
                {error}
              </Text>
            ) : null}
            <Input
              label="New Password"
              value={newPassword}
              onChangeText={setNewPassword}
              secureTextEntry
              placeholder="Minimum 8 characters"
            />
            <Button
              title="Update Password & Sign In"
              onPress={() => void handleResetPassword()}
              loading={loading}
            />
            <Button title="Back" variant="ghost" onPress={resetToCredentials} />
          </Card>
        ) : (
          <Card style={{ gap: 14 }}>
            {info ? (
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{info}</Text>
            ) : null}
            {error ? (
              <Text style={{ color: colors.danger, fontSize: 13, fontWeight: "600" }}>
                {error}
              </Text>
            ) : null}
            <Input
              label="Verification Code"
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
              autoCapitalize="none"
              placeholder="Enter 6-digit code"
            />
            <Button
              title="Verify & Sign In"
              onPress={() => void handleVerifyCode()}
              loading={loading}
            />
            {activeFactor?.needsPrepare ? (
              <Button
                title="Resend Code"
                variant="secondary"
                onPress={() => void handleResendCode()}
                disabled={loading}
              />
            ) : null}
            <Button title="Use Different Account" variant="ghost" onPress={resetToCredentials} />
          </Card>
        )}

        <View style={{ gap: 12, alignItems: "center" }}>
          <Pressable onPress={() => router.push("/(auth)/register")} style={{ padding: 8 }}>
            <Text style={{ color: colors.primary, fontWeight: "700", fontSize: 14 }}>
              New Restaurant? Register & Start
            </Text>
          </Pressable>
          <Pressable
            onPress={() => router.push("/(auth)/accept-invitation")}
            style={{ padding: 8 }}
          >
            <Text style={{ color: colors.textSecondary, fontWeight: "600", fontSize: 13 }}>
              Have a Staff Invitation Token? Accept Invite
            </Text>
          </Pressable>
        </View>
      </View>
    </Screen>
  );
}
