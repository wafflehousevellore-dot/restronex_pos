"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { ArrowRight, Building2, User } from "lucide-react";
import { AuthLoading, AuthNotice, AuthScreen, ClerkFormCard, authAppearance } from "@/components/auth/AuthScreen";
import { authInput, authPrimaryButton } from "@/components/auth/auth-styles";
import { useUser, useAuth, SignIn } from "@clerk/nextjs";

function AcceptInvitationContent({ initialToken }: { initialToken?: string }) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const urlToken = initialToken || searchParams.get("token") || "";
  const { isSignedIn, user, isLoaded } = useUser();
  const { getToken } = useAuth();

  const [tokenInput, setTokenInput] = useState(urlToken);
  const [invitation, setInvitation] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    let activeToken = urlToken;
    if (urlToken) {
      try {
        sessionStorage.setItem("restronex_invite_token", urlToken);
        localStorage.setItem("restronex_invite_token", urlToken);
      } catch {}
    } else {
      try {
        activeToken =
          sessionStorage.getItem("restronex_invite_token") ||
          localStorage.getItem("restronex_invite_token") ||
          "";
      } catch {}
    }

    if (activeToken) {
      setTokenInput(activeToken);
      verifyToken(activeToken);
      return;
    }

    // Auto-detect invitation by email when user is signed into Clerk
    if (isLoaded && isSignedIn && user?.primaryEmailAddress?.emailAddress) {
      verifyByEmail(user.primaryEmailAddress.emailAddress);
    }
  }, [urlToken, isLoaded, isSignedIn, user?.primaryEmailAddress?.emailAddress]);

  async function verifyByEmail(email: string) {
    if (!email.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/staff/invitations?email=${encodeURIComponent(email.trim().toLowerCase())}`);
      const data = await res.json();
      if (res.ok && data.alreadyMember) {
        setSuccess("Active workspace found! Entering your station...");
        setTimeout(() => {
          router.replace(data.redirectTo || "/staff/auth-callback");
        }, 600);
        return;
      }
      if (res.ok && data.valid) {
        setInvitation(data);
        if (data.token) {
          setTokenInput(data.token);
          try {
            sessionStorage.setItem("restronex_invite_token", data.token);
            localStorage.setItem("restronex_invite_token", data.token);
          } catch {}
        }
      }
    } catch {
      // ignore network errors for background email detection
    } finally {
      setLoading(false);
    }
  }

  async function verifyToken(t: string) {
    if (!t.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/staff/invitations?token=${encodeURIComponent(t.trim())}`);
      const data = await res.json();
      if (res.ok && data.alreadyMember) {
        setSuccess("Active workspace found! Entering your station...");
        setTimeout(() => {
          router.replace(data.redirectTo || "/staff/auth-callback");
        }, 600);
        return;
      }
      if (!res.ok) {
        setError(data.error || "Failed to verify invitation token");
        setInvitation(null);
      } else {
        setInvitation(data);
      }
    } catch {
      setError("Network error while verifying invitation");
    } finally {
      setLoading(false);
    }
  }

  async function handleAccept() {
    let tokenToUse = tokenInput.trim() || urlToken.trim() || invitation?.token || "";
    if (!tokenToUse) {
      try {
        tokenToUse =
          sessionStorage.getItem("restronex_invite_token") ||
          localStorage.getItem("restronex_invite_token") ||
          "";
      } catch {}
    }

    setAccepting(true);
    setError(null);
    try {
      let clerkJwt = "";
      try {
        clerkJwt = (await getToken()) || "";
      } catch {}

      const res = await fetch("/api/staff/invitations/accept", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(clerkJwt ? { Authorization: `Bearer ${clerkJwt}` } : {}),
        },
        body: JSON.stringify({
          token: tokenToUse || null,
          clerkUserId: user?.id || null,
          email: user?.primaryEmailAddress?.emailAddress || invitation?.email || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to accept invitation");
      } else {
        try {
          sessionStorage.removeItem("restronex_invite_token");
          localStorage.removeItem("restronex_invite_token");
        } catch {}
        setSuccess(data.message || "Invitation accepted! Redirecting to workspace...");
        setTimeout(() => {
          router.push(data.redirectTo || "/staff/dashboard");
        }, 1200);
      }
    } catch {
      setError("Network error while accepting invitation");
    } finally {
      setAccepting(false);
    }
  }

  return (
    <AuthScreen
      title="Accept Team Invitation"
      subtitle="Join your restaurant team on RestroNex."
      footer={
        <Link href="/staff/login" className="font-semibold text-primary hover:underline">
          Already have an active staff account? Sign In
        </Link>
      }
    >
      {error && (
        <AuthNotice tone="error" title="Unable to Process Invitation">
          {error}
        </AuthNotice>
      )}
      {success && (
        <AuthNotice tone="success" title="Invitation Accepted!">
          {success}
        </AuthNotice>
      )}

      {!invitation && !loading && !urlToken && !tokenInput && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            verifyToken(tokenInput);
          }}
          className="space-y-5 rounded-2xl border border-border bg-surface p-5 sm:p-6"
        >
          <div>
            <label htmlFor="invite-token" className="mb-2 block text-sm font-semibold">
              Invitation Token
            </label>
            <input
              id="invite-token"
              type="text"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste your 64-character invite token..."
              className={authInput}
              autoComplete="off"
              required
            />
            <p className="mt-2 text-sm text-muted-foreground">It is the last part of the link in your invitation.</p>
          </div>
          <button type="submit" className={authPrimaryButton}>
            Verify Invitation Token
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      )}

      {loading && (
        <div role="status" className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted-foreground">
          Verifying invitation credentials...
        </div>
      )}

      {invitation && (
        <>
          <div className="flex items-start gap-4 rounded-2xl border border-border bg-surface p-5">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
              <Building2 className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <h2 className="text-lg font-bold">{invitation.tenantName}</h2>
              <p className="text-sm text-muted-foreground">
                Invited as <span className="font-semibold text-foreground">{invitation.role}</span>
              </p>
              {invitation.outlets && invitation.outlets.length > 0 && (
                <p className="mt-1 text-sm text-muted-foreground">
                  Assigned Outlets: <span className="text-foreground">{invitation.outlets.join(", ")}</span>
                </p>
              )}
            </div>
          </div>

          {isLoaded && !isSignedIn && (
            <>
              <p className="text-sm text-muted-foreground">
                Please sign in or authenticate with Clerk to complete workspace activation:
              </p>
              <ClerkFormCard>
                <SignIn routing="hash" appearance={authAppearance} />
              </ClerkFormCard>
            </>
          )}

          {isLoaded && isSignedIn && (
            <>
              <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                <User className="h-4 w-4 shrink-0" />
                <span className="min-w-0 break-words">
                  Signed in as <b className="text-foreground">{user?.primaryEmailAddress?.emailAddress}</b>
                </span>
              </p>
              <button type="button" onClick={handleAccept} disabled={accepting} className={authPrimaryButton}>
                {accepting ? "Activating Workspace..." : "Accept & Enter Staff Workspace"}
                <ArrowRight className="h-4 w-4" />
              </button>
            </>
          )}
        </>
      )}
    </AuthScreen>
  );
}

export default function AcceptInvitationPage({ initialToken }: { initialToken?: string } = {}) {
  return (
    <Suspense fallback={<AuthLoading title="Loading invitation..." />}>
      <AcceptInvitationContent initialToken={initialToken} />
    </Suspense>
  );
}

