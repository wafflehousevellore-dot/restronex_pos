import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useSignIn, useAuth, useClerk } from "@clerk/clerk-expo";
import NetInfo from "@react-native-community/netinfo";
import { ArrowLeft, Eye, EyeOff, ShieldCheck, WifiOff } from "lucide-react-native";
import { useThemeColors } from "@/theme/ThemeProvider";
import { BrandLogo } from "@/components/BrandLogo";
import { logger } from "@/lib/logger";
import { MIN_TOUCH_TARGET, radii } from "@/theme/tokens";
import {
  formatClerkError,
  selectVerificationFactor,
  type AuthStep,
  type ClerkSignInResultLike,
  type FactorSelection,
} from "@/lib/clerk-auth-flow";
import {
  hasErrors,
  validateCredentials,
  validateEmail,
  validateNewPassword,
  type LoginFieldErrors,
} from "@/lib/login-validation";

/**
 * Native mobile login (apps/mobile, Expo). App-first layout: brand + "Welcome back" + flat form,
 * primary Sign In, Create Account (opens the EXISTING registration screen), keyboard-aware,
 * scrolls when the keyboard covers the form. All Clerk calls and step handling are unchanged
 * from the previous screen; only the presentation and the in-app "Forgot password" step were added.
 */
export default function LoginScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { isLoaded, signIn, setActive } = useSignIn();
  const { isSignedIn } = useAuth();
  const { signOut } = useClerk();

  const [step, setStep] = useState<AuthStep>("credentials");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [activeFactor, setActiveFactor] = useState<FactorSelection | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<LoginFieldErrors>({});
  const passwordRef = useRef<React.ElementRef<typeof TextInput>>(null);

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
      setInfo("Choose a new password to finish signing in.");
      return;
    }

    setError(`Sign-in requires unsupported step: ${result.status || "unknown"}`);
  };

  /** Fails fast with a clear message instead of a spinner that ends in a vague error. */
  const ensureOnline = async (): Promise<boolean> => {
    const net = await NetInfo.fetch().catch(() => null);
    const reachable = net ? Boolean(net.isConnected && net.isInternetReachable !== false) : true;
    setOffline(!reachable);
    if (!reachable) {
      setError("You're offline. Connect to Wi-Fi or mobile data and try again.");
    }
    return reachable;
  };

  const handleSignIn = async () => {
    if (!isLoaded || !signIn || loading) return;
    Keyboard.dismiss();
    const errs = validateCredentials(email, password);
    setFieldErrors(errs);
    if (hasErrors(errs)) {
      setError(null);
      return;
    }
    setError(null);
    setInfo(null);
    if (!(await ensureOnline())) return;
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
    if (!isLoaded || !signIn || loading) return;
    const forgot = step === "forgot_code";
    if (!forgot && !activeFactor) return;
    if (!code.trim()) {
      setError("Please enter the verification code.");
      return;
    }
    Keyboard.dismiss();
    setError(null);
    if (!(await ensureOnline())) return;
    setLoading(true);
    try {
      const result = forgot
        ? await signIn.attemptFirstFactor({
            strategy: "reset_password_email_code",
            code: code.trim(),
          })
        : activeFactor!.step === "first_factor"
        ? await signIn.attemptFirstFactor({
            strategy: activeFactor!.strategy as "email_code" | "phone_code",
            code: code.trim(),
          })
        : await signIn.attemptSecondFactor({
            strategy: activeFactor!.strategy,
            code: code.trim(),
          });
      await processSignInResult(result);
    } catch (err: any) {
      const formatted = formatClerkError(err);
      logger.warn("clerk_verify_error", { code: formatted.code, step });
      setError(formatted.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResendCode = async () => {
    if (loading) return;
    setError(null);
    setLoading(true);
    try {
      if (step === "forgot_code") {
        await signIn!.create({ strategy: "reset_password_email_code", identifier: email.trim() });
        setInfo(`A new code was sent to ${email.trim()}.`);
      } else {
        if (!activeFactor || !activeFactor.needsPrepare) return;
        await prepareFactor(activeFactor);
        setInfo(
          activeFactor.safeIdentifier
            ? `New verification code sent to ${activeFactor.safeIdentifier}`
            : "A new verification code has been sent."
        );
      }
    } catch (err: any) {
      setError(formatClerkError(err).message);
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async () => {
    if (!isLoaded || !signIn || loading) return;
    const pwErr = validateNewPassword(newPassword);
    if (pwErr) {
      setFieldErrors({ password: pwErr });
      return;
    }
    Keyboard.dismiss();
    setFieldErrors({});
    setError(null);
    setLoading(true);
    try {
      const result = await signIn.resetPassword({ password: newPassword });
      await processSignInResult(result);
    } catch (err: any) {
      setError(formatClerkError(err).message);
    } finally {
      setLoading(false);
    }
  };

  const handleForgotStart = () => {
    setError(null);
    setInfo(null);
    setFieldErrors({});
    setStep("forgot_email");
  };

  const handleForgotSend = async () => {
    if (!isLoaded || !signIn || loading) return;
    const emailErr = validateEmail(email);
    if (emailErr) {
      setFieldErrors({ email: emailErr });
      return;
    }
    Keyboard.dismiss();
    setFieldErrors({});
    setError(null);
    if (!(await ensureOnline())) return;
    setLoading(true);
    try {
      await signIn.create({ strategy: "reset_password_email_code", identifier: email.trim() });
      setCode("");
      setStep("forgot_code");
      setInfo(`We sent a 6-digit code to ${email.trim()}.`);
    } catch (err: any) {
      const formatted = formatClerkError(err);
      logger.warn("clerk_forgot_error", { code: formatted.code });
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
    setFieldErrors({});
  };

  const verifying = step === "first_factor" || step === "second_factor" || step === "forgot_code";
  const heading =
    step === "credentials"
      ? "Welcome back"
      : step === "forgot_email"
      ? "Forgot password?"
      : step === "forgot_code"
      ? "Check your email"
      : step === "new_password"
      ? "Set a new password"
      : "Verify it's you";
  const subheading =
    step === "credentials"
      ? "Sign in to manage billing, orders and your restaurant."
      : step === "forgot_email"
      ? "Enter your account email and we'll send you a reset code."
      : step === "new_password"
      ? "Choose a password you haven't used before."
      : "For your security, confirm this sign-in.";

  // Brand block stays compact on small phones so the form is reachable without scrolling.
  const compact = height < 700;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={["top", "left", "right"]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            paddingHorizontal: 24,
            paddingTop: compact ? 12 : 32,
            paddingBottom: Math.max(24, insets.bottom + 16),
            gap: compact ? 20 : 28,
            width: "100%",
            maxWidth: 480,
            alignSelf: "center",
          }}
        >
          <View style={{ alignItems: "center", gap: compact ? 10 : 16 }}>
            {step === "credentials" ? (
              <BrandLogo size={compact ? "default" : "large"} centered />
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
            <View style={{ alignItems: "center", gap: 6 }}>
              <Text
                accessibilityRole="header"
                style={{ color: colors.textPrimary, fontSize: compact ? 24 : 28, fontWeight: "800", textAlign: "center" }}
              >
                {heading}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 14, textAlign: "center", lineHeight: 20 }}>
                {subheading}
              </Text>
            </View>
          </View>

          {isSignedIn ? (
            // A valid session already exists: never force a second login, just continue.
            <View style={{ gap: 12 }}>
              <PrimaryButton
                label="Continue to workspace"
                onPress={() => router.replace("/")}
                colors={colors}
              />
              <SecondaryButton
                label="Sign out & switch account"
                onPress={() => void signOut()}
                colors={colors}
              />
            </View>
          ) : (
            <View style={{ gap: 14 }}>
              {offline ? (
                <View
                  accessibilityLiveRegion="polite"
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    padding: 12,
                    borderRadius: radii.md,
                    backgroundColor: colors.warningSoft ?? colors.primarySurface,
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <WifiOff size={16} color={colors.warning} />
                  <Text style={{ color: colors.textPrimary, fontSize: 13, flex: 1 }}>No internet connection</Text>
                </View>
              ) : null}
              {info ? <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 18 }}>{info}</Text> : null}
              {error ? (
                <Text
                  accessibilityRole="alert"
                  accessibilityLiveRegion="assertive"
                  style={{ color: colors.danger, fontSize: 13, fontWeight: "600", lineHeight: 18 }}
                >
                  {error}
                </Text>
              ) : null}

              {step === "credentials" ? (
                <>
                  <Field
                    label="Email"
                    value={email}
                    onChangeText={(v) => {
                      setEmail(v);
                      if (fieldErrors.email) setFieldErrors((f) => ({ ...f, email: undefined }));
                    }}
                    error={fieldErrors.email}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="email"
                    textContentType="emailAddress"
                    returnKeyType="next"
                    placeholder="you@restaurant.com"
                    onSubmitEditing={() => passwordRef.current?.focus()}
                    blurOnSubmit={false}
                    colors={colors}
                  />
                  <Field
                    ref={passwordRef}
                    label="Password"
                    value={password}
                    onChangeText={(v) => {
                      setPassword(v);
                      if (fieldErrors.password) setFieldErrors((f) => ({ ...f, password: undefined }));
                    }}
                    error={fieldErrors.password}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="current-password"
                    textContentType="password"
                    returnKeyType="go"
                    placeholder="Enter your password"
                    onSubmitEditing={() => void handleSignIn()}
                    colors={colors}
                    right={
                      <Pressable
                        onPress={() => setShowPassword((v) => !v)}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                        style={{ width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: "center", justifyContent: "center" }}
                      >
                        {showPassword ? (
                          <EyeOff size={20} color={colors.textSecondary} />
                        ) : (
                          <Eye size={20} color={colors.textSecondary} />
                        )}
                      </Pressable>
                    }
                  />
                  <Pressable
                    onPress={handleForgotStart}
                    accessibilityRole="link"
                    accessibilityLabel="Forgot password"
                    hitSlop={8}
                    style={{ alignSelf: "flex-end", minHeight: 36, justifyContent: "center" }}
                  >
                    <Text style={{ color: colors.primary, fontWeight: "700", fontSize: 14 }}>Forgot password?</Text>
                  </Pressable>
                  <PrimaryButton label="Sign In" onPress={() => void handleSignIn()} loading={loading} colors={colors} />
                </>
              ) : null}

              {step === "forgot_email" ? (
                <>
                  <Field
                    label="Email"
                    value={email}
                    onChangeText={setEmail}
                    error={fieldErrors.email}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="email"
                    textContentType="emailAddress"
                    returnKeyType="send"
                    placeholder="you@restaurant.com"
                    onSubmitEditing={() => void handleForgotSend()}
                    colors={colors}
                  />
                  <PrimaryButton label="Send reset code" onPress={() => void handleForgotSend()} loading={loading} colors={colors} />
                  <GhostButton label="Back to sign in" icon onPress={resetToCredentials} colors={colors} />
                </>
              ) : null}

              {verifying ? (
                <>
                  <Field
                    label="Verification code"
                    value={code}
                    onChangeText={setCode}
                    keyboardType="number-pad"
                    autoCapitalize="none"
                    autoComplete="one-time-code"
                    textContentType="oneTimeCode"
                    returnKeyType="done"
                    placeholder="Enter code"
                    onSubmitEditing={() => void handleVerifyCode()}
                    colors={colors}
                  />
                  <PrimaryButton
                    label={step === "forgot_code" ? "Continue" : "Verify & sign in"}
                    onPress={() => void handleVerifyCode()}
                    loading={loading}
                    colors={colors}
                  />
                  {step === "forgot_code" || activeFactor?.needsPrepare ? (
                    <SecondaryButton label="Resend code" onPress={() => void handleResendCode()} disabled={loading} colors={colors} />
                  ) : null}
                  <GhostButton label="Use a different account" icon onPress={resetToCredentials} colors={colors} />
                </>
              ) : null}

              {step === "new_password" ? (
                <>
                  <Field
                    label="New password"
                    value={newPassword}
                    onChangeText={setNewPassword}
                    error={fieldErrors.password}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoComplete="new-password"
                    textContentType="newPassword"
                    returnKeyType="done"
                    placeholder="At least 8 characters"
                    onSubmitEditing={() => void handleResetPassword()}
                    colors={colors}
                    right={
                      <Pressable
                        onPress={() => setShowPassword((v) => !v)}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                        style={{ width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: "center", justifyContent: "center" }}
                      >
                        {showPassword ? (
                          <EyeOff size={20} color={colors.textSecondary} />
                        ) : (
                          <Eye size={20} color={colors.textSecondary} />
                        )}
                      </Pressable>
                    }
                  />
                  <PrimaryButton label="Update password & sign in" onPress={() => void handleResetPassword()} loading={loading} colors={colors} />
                  <GhostButton label="Back" icon onPress={resetToCredentials} colors={colors} />
                </>
              ) : null}
            </View>
          )}

          {!isSignedIn && step === "credentials" ? (
            <View style={{ gap: 12 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
                <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: "600" }}>New to RestroNex?</Text>
                <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
              </View>
              <SecondaryButton
                label="Create Account"
                onPress={() => router.push("/(auth)/register")}
                colors={colors}
                accessibilityHint="Opens restaurant registration"
              />
              <Pressable
                onPress={() => router.push("/(auth)/accept-invitation")}
                accessibilityRole="link"
                style={{ minHeight: 44, alignItems: "center", justifyContent: "center" }}
              >
                <Text style={{ color: colors.textSecondary, fontWeight: "600", fontSize: 13 }}>
                  Have a staff invitation? Accept invite
                </Text>
              </Pressable>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

type Colors = ReturnType<typeof useThemeColors>;

const Field = React.forwardRef<
  React.ElementRef<typeof TextInput>,
  React.ComponentProps<typeof TextInput> & { label: string; error?: string; colors: Colors; right?: React.ReactNode }
>(function Field({ label, error, colors, right, style, ...props }, ref) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: "700" }}>{label}</Text>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: 52,
          backgroundColor: colors.cardSurface,
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: error ? colors.danger : colors.border,
          paddingLeft: 14,
          paddingRight: right ? 2 : 14,
        }}
      >
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor={colors.textMuted}
          style={[{ flex: 1, minHeight: 50, color: colors.textPrimary, fontSize: 16 }, style]}
          {...props}
        />
        {right}
      </View>
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, fontSize: 12, fontWeight: "600" }}>
          {error}
        </Text>
      ) : null}
    </View>
  );
});

function PrimaryButton({
  label,
  onPress,
  loading,
  colors,
}: {
  label: string;
  onPress: () => void;
  loading?: boolean;
  colors: Colors;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(loading), busy: Boolean(loading) }}
      style={({ pressed }) => ({
        minHeight: 54,
        borderRadius: radii.md,
        backgroundColor: colors.primary,
        alignItems: "center",
        justifyContent: "center",
        opacity: loading ? 0.75 : pressed ? 0.9 : 1,
      })}
    >
      {loading ? (
        <ActivityIndicator color={colors.white} />
      ) : (
        <Text style={{ color: colors.white, fontSize: 16, fontWeight: "800" }}>{label}</Text>
      )}
    </Pressable>
  );
}

function SecondaryButton({
  label,
  onPress,
  disabled,
  colors,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  colors: Colors;
  accessibilityHint?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      style={({ pressed }) => ({
        minHeight: 52,
        borderRadius: radii.md,
        borderWidth: 1.5,
        borderColor: colors.primary,
        backgroundColor: pressed ? colors.primarySoft : "transparent",
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Text style={{ color: colors.primary, fontSize: 16, fontWeight: "800" }}>{label}</Text>
    </Pressable>
  );
}

function GhostButton({
  label,
  onPress,
  icon,
  colors,
}: {
  label: string;
  onPress: () => void;
  icon?: boolean;
  colors: Colors;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{ minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}
    >
      {icon ? <ArrowLeft size={16} color={colors.textSecondary} /> : null}
      <Text style={{ color: colors.textSecondary, fontSize: 14, fontWeight: "700" }}>{label}</Text>
    </Pressable>
  );
}
