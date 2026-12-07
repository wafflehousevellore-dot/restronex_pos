import { formatClerkError } from "./clerk-auth-flow";

export type SsoProviderStrategy = "oauth_google" | "oauth_apple";

export interface SsoFlowResultLike {
  createdSessionId: string | null;
  authSessionResult?: { type?: string; url?: string } | null;
  setActive?: (params: { session: string }) => Promise<void>;
  signIn?: { status?: string | null } | null;
  signUp?: { status?: string | null } | null;
}

export type SsoOutcome =
  | { status: "complete"; sessionId: string }
  | { status: "cancelled" }
  | { status: "incomplete"; message: string }
  | { status: "error"; code: string; message: string };

/**
 * Executes a Clerk SSO flow (Google or Apple) and normalizes cancellation,
 * incomplete onboarding, session activation, and provider errors without
 * auto-granting restaurant-owner privileges.
 */
export async function executeClerkSsoFlow(
  startSSOFlow: (params: {
    strategy: SsoProviderStrategy;
    redirectUrl: string;
  }) => Promise<SsoFlowResultLike>,
  strategy: SsoProviderStrategy,
  redirectUrl: string
): Promise<SsoOutcome> {
  try {
    const res = await startSSOFlow({ strategy, redirectUrl });

    const authType = res.authSessionResult?.type;
    if (authType === "cancel" || authType === "dismiss") {
      return { status: "cancelled" };
    }

    if (res.createdSessionId && res.setActive) {
      await res.setActive({ session: res.createdSessionId });
      return { status: "complete", sessionId: res.createdSessionId };
    }

    const pendingStatus = res.signUp?.status || res.signIn?.status;
    if (pendingStatus === "missing_requirements") {
      return {
        status: "incomplete",
        message:
          "Additional account verification is required. Complete sign-up or contact your restaurant owner for an invite.",
      };
    }

    return {
      status: "incomplete",
      message:
        "Sign-in could not be completed. Ensure this provider is enabled and redirect URI is whitelisted in Clerk.",
    };
  } catch (err) {
    const formatted = formatClerkError(err);
    return {
      status: "error",
      code: formatted.code,
      message: formatted.message,
    };
  }
}
