import React, { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as AuthSession from "expo-auth-session";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";
import { useSignIn, useSSO, useAuth, useClerk } from "@clerk/clerk-expo";
import { ShieldCheck } from "lucide-react-native";
import Svg, { Path } from "react-native-svg";
import { BrandLogo } from "@/components/BrandLogo";
import { Button, Card, Input, Screen } from "@/components/ui";
import { colors, MIN_TOUCH_TARGET, radii, spacing } from "@/theme/tokens";
import { logger } from "@/lib/logger";
import {
  formatClerkError,
  selectVerificationFactor,
  type AuthStep,
  type ClerkSignInResultLike,
  type FactorSelection,
} from "@/lib/clerk-auth-flow";
import { executeClerkSsoFlow, type SsoProviderStrategy } from "@/lib/clerk-oauth";

WebBrowser.maybeCompleteAuthSession();

export default function LoginScreen() {
  const router = useRouter();
  const { isLoaded, signIn, setActive } = useSignIn();
  const { startSSOFlow } = useSSO();
  const { isSignedIn } = useAuth();
  const { signOut } = useClerk();

  const [ssoLoading, setSsoLoading] = useState<SsoProviderStrategy | null>(null);

  useEffect(() => {
    if (Platform.OS === "android") {
      void WebBrowser.warmUpAsync();
      return () => {
        void WebBrowser.coolDownAsync();
      };
    }
    return undefined;
  }, []);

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

  const handleOAuthSignIn = async (strategy: SsoProviderStrategy) => {
    if (loading || ssoLoading) return;
    setError(null);
    setInfo(null);
    setSsoLoading(strategy);
    try {
      const configuredScheme = Array.isArray(Constants.expoConfig?.scheme)
        ? Constants.expoConfig?.scheme[0]
        : Constants.expoConfig?.scheme;
      const redirectUrl = AuthSession.makeRedirectUri({
        scheme: configuredScheme || "restronex",
        path: "sso-callback",
      });
      const outcome = await executeClerkSsoFlow(startSSOFlow, strategy, redirectUrl);
      if (outcome.status === "complete") {
        logger.info("clerk_oauth_success", { strategy });
        router.replace("/");
      } else if (outcome.status === "cancelled") {
        logger.info("clerk_oauth_cancelled", { strategy });
      } else if (outcome.status === "incomplete") {
        logger.warn("clerk_oauth_incomplete", { strategy });
        setError(outcome.message);
      } else {
        logger.warn("clerk_oauth_error", { strategy, code: outcome.code });
        setError(outcome.message);
      }
    } finally {
      setSsoLoading(null);
    }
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

            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginVertical: 2 }}>
              <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
              <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: "600" }}>
                or continue with
              </Text>
              <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
            </View>

            <Pressable
              onPress={() => void handleOAuthSignIn("oauth_google")}
              disabled={loading || ssoLoading !== null}
              accessibilityRole="button"
              accessibilityLabel="Continue with Google"
              style={({ pressed }) => ({
                minHeight: MIN_TOUCH_TARGET,
                borderRadius: radii.md,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                opacity: loading || ssoLoading !== null ? 0.6 : pressed ? 0.85 : 1,
              })}
            >
              {ssoLoading === "oauth_google" ? (
                <ActivityIndicator color={colors.foreground} size="small" />
              ) : (
                <>
                  <Svg width={18} height={18} viewBox="0 0 24 24">
                    <Path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <Path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <Path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <Path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </Svg>
                  <Text style={{ color: colors.foreground, fontSize: 15, fontWeight: "700" }}>
                    Continue with Google
                  </Text>
                </>
              )}
            </Pressable>

            <Pressable
              onPress={() => void handleOAuthSignIn("oauth_apple")}
              disabled={loading || ssoLoading !== null}
              accessibilityRole="button"
              accessibilityLabel="Continue with Apple"
              style={({ pressed }) => ({
                minHeight: MIN_TOUCH_TARGET,
                borderRadius: radii.md,
                borderWidth: 1,
                borderColor: colors.foreground,
                backgroundColor: colors.foreground,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                opacity: loading || ssoLoading !== null ? 0.6 : pressed ? 0.85 : 1,
              })}
            >
              {ssoLoading === "oauth_apple" ? (
                <ActivityIndicator color={colors.white} size="small" />
              ) : (
                <>
                  <Svg width={17} height={17} viewBox="0 0 24 24">
                    <Path
                      fill="#FFFFFF"
                      d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43Zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45Z"
                    />
                  </Svg>
                  <Text style={{ color: colors.white, fontSize: 15, fontWeight: "700" }}>
                    Continue with Apple
                  </Text>
                </>
              )}
            </Pressable>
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
