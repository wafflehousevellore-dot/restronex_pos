"use client";

import React, { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Unplug,
} from "lucide-react";

declare global {
  interface Window {
    FB?: any;
    fbAsyncInit?: () => void;
  }
}

export interface WhatsAppConfigResponse {
  metaPartnerConfigured: boolean;
  metaAppId: string | null;
  embeddedSignupConfigId: string | null;
  missingMetaPrerequisites: string[];
  source: string;
  status: string;
  displayPhone: string | null;
  connectionMode: string;
  isCoexistence: boolean;
  connectedAt: string | null;
  lastVerifiedAt: string | null;
  verificationError: string | null;
  whatsappOnboardingSkipped: boolean;
  deliverySettings: {
    enabled: boolean;
    sendPdfTaxInvoice: boolean;
    sendPaymentConfirmation: boolean;
    sendOrderConfirmation: boolean;
    defaultWhatsAppOutletId: string | null;
  };
  availableSenders: {
    scope: string;
    outletId: string | null;
    label: string;
    displayPhone: string;
    status: string;
    isDefaultSender: boolean;
    isCoexistence: boolean;
    connectedAt: string | null;
    lastVerifiedAt: string | null;
  }[];
  lastSuccessfulDelivery: {
    id: string;
    at: string;
    status: string;
  } | null;
  recentLogs: {
    id: string;
    orderId: string | null;
    orderNumber: string;
    recipientPhone: string;
    status: string;
    errorMessage: string | null;
    createdAt: string;
  }[];
}

function loadFacebookSdk(appId: string): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Browser required"));
  if (window.FB) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    window.fbAsyncInit = function () {
      try {
        window.FB.init({
          appId,
          autoLogAppEvents: true,
          xfbml: false,
          version: "v21.0",
        });
        resolve();
      } catch (err) {
        reject(err);
      }
    };

    const existingScript = document.getElementById("facebook-jssdk");
    if (existingScript) return;
    const js = document.createElement("script");
    js.id = "facebook-jssdk";
    js.async = true;
    js.defer = true;
    js.crossOrigin = "anonymous";
    js.src = "https://connect.facebook.net/en_US/sdk.js";
    js.onerror = () => reject(new Error("Failed to load Meta Facebook SDK."));
    document.body.appendChild(js);
  });
}

export default function MetaWhatsAppConnectCard({
  outletId,
  compactOnboarding = false,
  onStatusLoaded,
}: {
  outletId?: string;
  compactOnboarding?: boolean;
  onStatusLoaded?: (data: WhatsAppConfigResponse) => void;
}) {
  const [data, setData] = useState<WhatsAppConfigResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [coexistenceRequested, setCoexistenceRequested] = useState(true);
  const [banner, setBanner] = useState<{
    type: "success" | "error" | "warning";
    text: string;
    detail?: string;
  } | null>(null);

  const [prefs, setPrefs] = useState({
    enabled: true,
    sendPdfTaxInvoice: true,
    sendPaymentConfirmation: true,
    sendOrderConfirmation: false,
    defaultWhatsAppOutletId: "",
  });

  const sessionMetaRef = useRef<{
    wabaId?: string;
    phoneNumberId?: string;
    businessId?: string;
    eventType?: string;
  }>({});

  async function fetchConfig() {
    setLoading(true);
    try {
      const qs = outletId ? `?outletId=${encodeURIComponent(outletId)}` : "";
      const res = await apiFetch(`/api/whatsapp/config${qs}`);
      const json: WhatsAppConfigResponse = await res.json();
      if (res.ok && json) {
        setData(json);
        setPrefs({
          enabled: json.deliverySettings?.enabled ?? true,
          sendPdfTaxInvoice: json.deliverySettings?.sendPdfTaxInvoice ?? true,
          sendPaymentConfirmation: json.deliverySettings?.sendPaymentConfirmation ?? true,
          sendOrderConfirmation: json.deliverySettings?.sendOrderConfirmation ?? false,
          defaultWhatsAppOutletId: json.deliverySettings?.defaultWhatsAppOutletId || "",
        });
        onStatusLoaded?.(json);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchConfig();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outletId]);

  // Listen to Meta Embedded Signup WA_EMBEDDED_SIGNUP postMessage session telemetry
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== "https://www.facebook.com" && event.origin !== "https://web.facebook.com") {
        return;
      }
      try {
        const payload = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
        if (payload?.type === "WA_EMBEDDED_SIGNUP") {
          if (
            payload.event === "FINISH" ||
            payload.event === "FINISH_ONLY_WABA" ||
            payload.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
          ) {
            sessionMetaRef.current = {
              wabaId: payload.data?.waba_id,
              phoneNumberId: payload.data?.phone_number_id,
              businessId: payload.data?.business_id,
              eventType: payload.event,
            };
          } else if (payload.event === "CANCEL") {
            setBanner({
              type: "warning",
              text: "WhatsApp Business connection was cancelled before Meta verification completed.",
            });
          }
        }
      } catch {
        // Ignore unrelated postMessage frames
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  async function launchEmbeddedSignup() {
    setBanner(null);

    if (!data?.metaPartnerConfigured || !data.metaAppId || !data.embeddedSignupConfigId) {
      setBanner({
        type: "warning",
        text: "Meta Tech Provider / Embedded Signup prerequisites must be provisioned before connecting.",
        detail:
          data?.missingMetaPrerequisites?.join(" • ") ||
          "Configure NEXT_PUBLIC_META_APP_ID, NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID, and META_APP_SECRET in server environment.",
      });
      return;
    }

    setConnecting(true);
    sessionMetaRef.current = {};

    try {
      await loadFacebookSdk(data.metaAppId);

      window.FB.login(
        async (response: any) => {
          const authCode = response?.authResponse?.code;
          if (!authCode) {
            setConnecting(false);
            setBanner({
              type: "error",
              text: "Meta authorization did not complete. Your existing WhatsApp Business status remains unchanged.",
            });
            return;
          }

          try {
            const verifyRes = await apiFetch("/api/whatsapp/embedded-signup", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                code: authCode,
                outletId: outletId || undefined,
                wabaId: sessionMetaRef.current.wabaId,
                phoneNumberId: sessionMetaRef.current.phoneNumberId,
                businessId: sessionMetaRef.current.businessId,
                eventType: sessionMetaRef.current.eventType,
                coexistenceRequested,
                deliverySettings: prefs,
              }),
            });
            const verifyJson = await verifyRes.json();
            if (!verifyRes.ok) {
              setBanner({
                type: verifyJson.code === "COEXISTENCE_UNAVAILABLE" ? "warning" : "error",
                text: verifyJson.error || "Backend verification failed.",
                detail: verifyJson.supportedAlternative || undefined,
              });
            } else {
              setBanner({
                type: "success",
                text: verifyJson.message || "WhatsApp Business verified and connected cleanly.",
              });
            }
            await fetchConfig();
          } catch (err: any) {
            setBanner({
              type: "error",
              text: err?.message || "Failed to finalize Meta WhatsApp verification.",
            });
          } finally {
            setConnecting(false);
          }
        },
        {
          config_id: data.embeddedSignupConfigId,
          response_type: "code",
          override_default_response_type: true,
          extras: {
            setup: {},
            featureType: coexistenceRequested ? "whatsapp_business_app_onboarding" : undefined,
            sessionInfoVersion: "3",
          },
        }
      );
    } catch (err: any) {
      setConnecting(false);
      setBanner({
        type: "error",
        text: err?.message || "Unable to open Meta Embedded Signup popup.",
      });
    }
  }

  async function verifyConnectionNow() {
    setVerifying(true);
    setBanner(null);
    try {
      const res = await apiFetch("/api/whatsapp/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "VERIFY_CONNECTION",
          outletId: outletId || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBanner({ type: "error", text: json.error || "Verification check failed." });
      } else {
        setBanner({
          type: "success",
          text: `Verified live sender status on Meta for ${json.displayPhone || "your account"}.`,
        });
      }
      await fetchConfig();
    } finally {
      setVerifying(false);
    }
  }

  async function disconnectWhatsApp() {
    if (
      !confirm(
        "Disconnect this WhatsApp Business number? Existing customer invoices, sales history, and CRM data will remain completely intact."
      )
    ) {
      return;
    }
    setDisconnecting(true);
    setBanner(null);
    try {
      const res = await apiFetch("/api/whatsapp/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "DISCONNECT",
          outletId: outletId || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBanner({ type: "error", text: json.error || "Disconnect failed." });
      } else {
        setBanner({ type: "success", text: json.message });
      }
      await fetchConfig();
    } finally {
      setDisconnecting(false);
    }
  }

  async function savePreferences() {
    setSavingPrefs(true);
    setBanner(null);
    try {
      const res = await apiFetch("/api/whatsapp/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_DELIVERY_SETTINGS",
          outletId: outletId || undefined,
          enabled: prefs.enabled,
          sendPdfTaxInvoice: prefs.sendPdfTaxInvoice,
          sendPaymentConfirmation: prefs.sendPaymentConfirmation,
          sendOrderConfirmation: prefs.sendOrderConfirmation,
          defaultWhatsAppOutletId: prefs.defaultWhatsAppOutletId || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBanner({ type: "error", text: json.error || "Failed to save delivery preferences." });
      } else {
        setBanner({ type: "success", text: "WhatsApp automatic delivery preferences saved." });
        await fetchConfig();
      }
    } finally {
      setSavingPrefs(false);
    }
  }

  const status = data?.status || "NOT_CONFIGURED";
  const isConnected = status === "CONNECTED";
  const statusChipClass =
    status === "CONNECTED"
      ? "bg-primary/12 border-primary/30 text-primary"
      : status === "DISCONNECTED" || status === "VERIFICATION_FAILED"
      ? "bg-destructive/10 border-destructive/30 text-destructive"
      : status === "SETUP_REQUIRED"
      ? "bg-warning/10 border-warning/30 text-warning"
      : "bg-surface-secondary border-border text-foreground";

  return (
    <div className="space-y-4">
      {banner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-start justify-between gap-3 ${
            banner.type === "success"
              ? "bg-success/12 border-success/30 text-success"
              : banner.type === "warning"
              ? "bg-warning/10 border-warning/30 text-warning"
              : "bg-destructive/10 border-destructive/30 text-destructive"
          }`}
        >
          <div>
            <div className="font-bold">{banner.text}</div>
            {banner.detail && <div className="mt-1 opacity-90 text-[11px] leading-relaxed">{banner.detail}</div>}
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="font-bold px-1.5 opacity-70 hover:opacity-100 cursor-pointer"
          >
            ×
          </button>
        </div>
      )}

      <Card className="bg-surface border-border shadow-xs overflow-hidden">
        <CardHeader className="pb-4 border-b border-border bg-gradient-to-r from-background to-primary/10">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="h-11 w-11 rounded-2xl bg-primary text-primary-foreground grid place-items-center shrink-0 shadow-xs">
                <MessageSquare className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-lg font-black text-foreground">
                  Connect Your WhatsApp Business
                </CardTitle>
                <CardDescription className="text-xs text-muted-foreground mt-1 max-w-xl leading-relaxed">
                  Connect your restaurant&apos;s WhatsApp number to automatically deliver customer invoices and order notifications.
                </CardDescription>
              </div>
            </div>

            <span className={`rounded-full border px-3 py-1 text-[11px] font-black uppercase ${statusChipClass}`}>
              {loading ? "Checking..." : status.replace(/_/g, " ")}
            </span>
          </div>
        </CardHeader>

        <CardContent className="pt-5 space-y-5">
          {isConnected ? (
            <div className="rounded-2xl border border-success/30 bg-success/12 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <CheckCircle2 className="h-6 w-6 text-success shrink-0" />
                  <div>
                    <div className="text-base font-black text-foreground">
                      {data?.displayPhone || "Verified WhatsApp Business Number"}
                    </div>
                    <div className="text-[11px] text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5">
                      <span>
                        Mode:{" "}
                        <b className="text-foreground">
                          {data?.isCoexistence
                            ? "WhatsApp Business App Coexistence"
                            : "Meta Cloud API (Dedicated)"}
                        </b>
                      </span>
                      {data?.connectedAt && (
                        <span>
                          Connected:{" "}
                          <b className="text-foreground">
                            {new Date(data.connectedAt).toLocaleString("en-IN")}
                          </b>
                        </span>
                      )}
                      {data?.lastVerifiedAt && (
                        <span>
                          Last Verified:{" "}
                          <b className="text-foreground">
                            {new Date(data.lastVerifiedAt).toLocaleString("en-IN")}
                          </b>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={verifyConnectionNow}
                    disabled={verifying}
                    className="rounded-xl border border-border bg-surface-elevated hover:bg-surface-hover px-3.5 py-1.5 text-xs font-bold text-foreground inline-flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${verifying ? "animate-spin" : ""}`} />
                    {verifying ? "Verifying..." : "Verify Status"}
                  </button>
                  <button
                    type="button"
                    onClick={launchEmbeddedSignup}
                    disabled={connecting}
                    className="rounded-xl bg-primary hover:bg-primary-hover px-4 py-1.5 text-xs font-bold text-primary-foreground cursor-pointer shadow-2xs"
                  >
                    {connecting ? "Connecting..." : "Reconnect WhatsApp"}
                  </button>
                  <button
                    type="button"
                    onClick={disconnectWhatsApp}
                    disabled={disconnecting}
                    className="rounded-xl border border-destructive/30 bg-surface-elevated hover:bg-destructive/18 px-3.5 py-1.5 text-xs font-bold text-destructive inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Unplug className="h-3.5 w-3.5" />
                    {disconnecting ? "Disconnecting..." : "Disconnect"}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-border bg-surface-secondary p-5 space-y-4">
              {data?.verificationError && (
                <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/30 text-xs text-destructive">
                  <b>Last Verification Note:</b> {data.verificationError}
                </div>
              )}

              {/* Meta Tech Provider Prerequisites Info when env vars missing on server */}
              {!data?.metaPartnerConfigured && !loading && (
                <div className="rounded-2xl border border-warning/30 bg-warning/7 p-4 text-xs text-warning space-y-2">
                  <div className="font-bold flex items-center gap-2 text-warning">
                    <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
                    Meta Embedded Signup Setup Required on Platform
                  </div>
                  <p className="text-[11px] leading-relaxed text-warning">
                    RestroNex uses official Meta WhatsApp Embedded Signup. Restaurant owners will authenticate directly with Facebook Login for Business without entering any API tokens or IDs manually.
                  </p>
                  {data?.missingMetaPrerequisites && data.missingMetaPrerequisites.length > 0 && (
                    <div className="pt-1">
                      <div className="font-semibold text-[11px] text-warning mb-1">
                        Required Server Environment Keys:
                      </div>
                      <ul className="list-disc pl-5 text-[11px] text-warning space-y-0.5">
                        {data.missingMetaPrerequisites.map((req) => (
                          <li key={req} className="font-mono">{req}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="pt-1 text-[11px] text-warning flex items-center gap-1">
                    <Info className="h-3.5 w-3.5 shrink-0" />
                    Strict Meta Compliance: Tokens are never stored on frontend code, and no fake connection is simulated.
                  </div>
                </div>
              )}

              {/* Coexistence Options */}
              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setCoexistenceRequested(true)}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                    coexistenceRequested
                      ? "bg-surface border-primary ring-2 ring-primary/30 shadow-2xs"
                      : "bg-surface/70 border-border hover:bg-surface-elevated"
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                    <Smartphone className="h-4 w-4 text-primary" />
                    Use Existing WhatsApp Business App (Coexistence)
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                    Keep using WhatsApp Business on your counter phone alongside RestroNex where supported by Meta. Your mobile WhatsApp app will not be disconnected.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setCoexistenceRequested(false)}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                    !coexistenceRequested
                      ? "bg-surface border-primary ring-2 ring-primary/30 shadow-2xs"
                      : "bg-surface/70 border-border hover:bg-surface-elevated"
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                    <MessageSquare className="h-4 w-4 text-primary" />
                    Connect Dedicated Cloud Number
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                    Select your Meta Business Portfolio &amp; register any dedicated business phone number with Meta OTP verification.
                  </p>
                </button>
              </div>

              {/* Primary Action Button */}
              <div className="pt-1 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={launchEmbeddedSignup}
                  disabled={connecting}
                  className="rounded-xl bg-primary hover:bg-primary-hover disabled:opacity-70 text-primary-foreground px-8 py-3 text-sm font-black shadow-sm transition inline-flex items-center gap-2 cursor-pointer"
                >
                  {connecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquare className="h-4 w-4" />}
                  {connecting
                    ? "Connecting with Meta..."
                    : status === "DISCONNECTED"
                    ? "Reconnect WhatsApp"
                    : "Connect WhatsApp"}
                </button>

                {!coexistenceRequested && (
                  <span className="text-[11px] text-muted-foreground">
                    Coexistence unavailable? A dedicated Cloud number keeps your mobile WhatsApp untouched.
                  </span>
                )}
              </div>

              {/* Standard Guarantees */}
              <ul className="space-y-2 text-xs text-foreground pt-2 border-t border-border">
                <li className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
                  <span>Secure connection powered by Meta</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-success shrink-0" />
                  <span>Use your existing WhatsApp Business number where supported.</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-success shrink-0" />
                  <span>Your restaurant retains control of its WhatsApp account.</span>
                </li>
              </ul>
            </div>
          )}

          {/* Automatic Delivery Settings */}
          <div className="rounded-2xl border border-border bg-surface p-4 space-y-3">
            <div className="text-xs font-extrabold uppercase tracking-wider text-foreground">
              Automatic Delivery Settings
            </div>

            <div className="grid sm:grid-cols-2 gap-2.5">
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-surface-secondary border border-border cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.enabled}
                  onChange={(e) => setPrefs({ ...prefs, enabled: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded text-primary"
                />
                <div className="text-xs">
                  <div className="font-bold text-foreground">Enable automatic WhatsApp delivery</div>
                  <div className="text-[11px] text-muted-foreground">Master toggle for transactional messages</div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-surface-secondary border border-border cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.sendPdfTaxInvoice}
                  onChange={(e) => setPrefs({ ...prefs, sendPdfTaxInvoice: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded text-primary"
                />
                <div className="text-xs">
                  <div className="font-bold text-foreground">Send PDF tax invoice after bill closure</div>
                  <div className="text-[11px] text-muted-foreground">Generates &amp; attaches official GST PDF bill</div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-surface-secondary border border-border cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.sendPaymentConfirmation}
                  onChange={(e) => setPrefs({ ...prefs, sendPaymentConfirmation: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded text-primary"
                />
                <div className="text-xs">
                  <div className="font-bold text-foreground">Send payment confirmation</div>
                  <div className="text-[11px] text-muted-foreground">Includes settled UPI / Cash / Card status</div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-surface-secondary border border-border cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.sendOrderConfirmation}
                  onChange={(e) => setPrefs({ ...prefs, sendOrderConfirmation: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded text-primary"
                />
                <div className="text-xs">
                  <div className="font-bold text-foreground">Send order confirmation</div>
                  <div className="text-[11px] text-muted-foreground">Notify guest when order enters kitchen queue</div>
                </div>
              </label>
            </div>

            {data?.availableSenders && data.availableSenders.length > 1 && (
              <div className="pt-1">
                <label className="text-xs font-bold text-foreground block mb-1">
                  Default Outlet Sender
                </label>
                <select
                  value={prefs.defaultWhatsAppOutletId}
                  onChange={(e) => setPrefs({ ...prefs, defaultWhatsAppOutletId: e.target.value })}
                  className="w-full rounded-xl border border-border bg-surface-secondary px-3 py-2 text-xs font-semibold text-foreground"
                >
                  <option value="">Organization Main Account</option>
                  {data.availableSenders
                    .filter((s) => s.outletId)
                    .map((s) => (
                      <option key={s.outletId!} value={s.outletId!}>
                        {s.label}
                      </option>
                    ))}
                </select>
              </div>
            )}

            {!compactOnboarding && (
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={savePreferences}
                  disabled={savingPrefs}
                  className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground px-5 py-2 text-xs font-bold cursor-pointer transition shadow-2xs"
                >
                  {savingPrefs ? "Saving..." : "Save Delivery Preferences"}
                </button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
