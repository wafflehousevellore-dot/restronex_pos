export type AuthStep =
  | "credentials"
  | "first_factor"
  | "second_factor"
  | "new_password"
  | "forgot_email"
  | "forgot_code";

export type SupportedCodeStrategy =
  | "email_code"
  | "phone_code"
  | "totp"
  | "backup_code";

export interface FactorSelection {
  step: "first_factor" | "second_factor";
  strategy: SupportedCodeStrategy;
  safeIdentifier?: string;
  emailAddressId?: string;
  phoneNumberId?: string;
  needsPrepare: boolean;
}

export interface ClerkFactorLike {
  strategy: string;
  safeIdentifier?: string;
  emailAddressId?: string;
  phoneNumberId?: string;
}

export interface ClerkSignInResultLike {
  status: string | null;
  createdSessionId?: string | null;
  supportedFirstFactors?: ClerkFactorLike[] | null;
  supportedSecondFactors?: ClerkFactorLike[] | null;
}

export function selectVerificationFactor(
  step: "first_factor" | "second_factor",
  factors: ClerkFactorLike[] | null | undefined
): FactorSelection | null {
  if (!factors || factors.length === 0) return null;

  const preferredOrder: SupportedCodeStrategy[] = [
    "email_code",
    "totp",
    "phone_code",
    "backup_code",
  ];

  for (const strategy of preferredOrder) {
    const match = factors.find((f) => f.strategy === strategy);
    if (match) {
      return {
        step,
        strategy,
        safeIdentifier: match.safeIdentifier,
        emailAddressId: match.emailAddressId,
        phoneNumberId: match.phoneNumberId,
        needsPrepare: strategy === "email_code" || strategy === "phone_code",
      };
    }
  }

  return null;
}

export function formatClerkError(err: unknown): {
  code: string;
  message: string;
} {
  const anyErr = err as any;
  const first = Array.isArray(anyErr?.errors) ? anyErr.errors[0] : null;
  const code = String(first?.code || anyErr?.code || "unknown_error");
  const rawMessage = String(
    first?.longMessage || first?.message || anyErr?.message || "Authentication failed"
  );

  if (code === "form_password_incorrect") {
    return { code, message: "Incorrect email or password." };
  }
  if (code === "form_identifier_not_found") {
    return { code, message: "No account found with that email address." };
  }
  if (code === "form_code_incorrect") {
    return { code, message: "Invalid verification code. Please check and try again." };
  }
  if (code === "verification_expired") {
    return { code, message: "Verification code expired. Tap Resend Code to get a new one." };
  }
  if (code === "too_many_requests" || /too many/i.test(rawMessage)) {
    return { code: "too_many_requests", message: "Too many attempts. Please wait a minute and try again." };
  }
  if (code === "strategy_for_user_invalid" || code === "form_identifier_not_found_reset") {
    return { code, message: "Password reset by email isn't available for this account." };
  }
  if (rawMessage.toLowerCase().includes("network")) {
    return { code: "network_error", message: "Network unavailable. Check your internet connection." };
  }

  return { code, message: rawMessage };
}
