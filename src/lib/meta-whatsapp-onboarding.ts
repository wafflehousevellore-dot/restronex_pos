import crypto from "crypto";
import { withOptionalRlsTransaction, type RlsContextParams } from "./rls-context";
import { encryptAccessToken, decryptAccessToken } from "./whatsapp-invoice";
import { getEncryptionKeyCandidates } from "./encryption";
import { metaGraphVersion } from "./meta-graph";
import { sampleBillPdf } from "./sample-bill-pdf";
import { isPlatformWhatsAppReady, PLATFORM_WHATSAPP_NOT_READY } from "./whatsapp-gateway";

export interface MetaAppCapabilityStatus {
  configured: boolean;
  metaAppId: string | null;
  configId: string | null;
  graphVersion: string;
  webhookVerifyTokenConfigured: boolean;
  appSecretConfigured: boolean;
  missingPrerequisites: string[];
}

export function getMetaAppCapabilityStatus(): MetaAppCapabilityStatus {
  const metaAppId = (process.env.NEXT_PUBLIC_META_APP_ID || "").trim() || null;
  const configId = (process.env.NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID || "").trim() || null;
  const appSecret = (process.env.META_APP_SECRET || process.env.WHATSAPP_APP_SECRET || "").trim();
  const verifyToken = (process.env.WHATSAPP_VERIFY_TOKEN || "").trim();
  const graphVersion = metaGraphVersion();

  const missing: string[] = [];
  if (!metaAppId) missing.push("Meta App ID (NEXT_PUBLIC_META_APP_ID)");
  if (!configId) missing.push("Meta Embedded Signup Configuration ID (NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID)");
  if (!appSecret) missing.push("Meta App Secret (META_APP_SECRET)");
  if (!verifyToken) missing.push("Dedicated Webhook Verify Token (WHATSAPP_VERIFY_TOKEN)");

  return {
    configured: Boolean(metaAppId && configId && appSecret),
    metaAppId,
    configId,
    graphVersion,
    webhookVerifyTokenConfigured: Boolean(verifyToken),
    appSecretConfigured: Boolean(appSecret),
    missingPrerequisites: missing,
  };
}

export interface MetaDiscoveredPhone {
  id: string;
  display_phone_number: string;
  verified_name?: string;
  code_verification_status?: string; // VERIFIED | NOT_VERIFIED | EXPIRED
  quality_rating?: string;
  status?: string; // CONNECTED | PENDING | FLAGGED | RESTRICTED | DISCONNECTED
  platform_type?: string; // CLOUD_API once registered for sending | NOT_APPLICABLE
  is_on_biz_app?: boolean; // true: the number also stays in the WhatsApp Business phone app
}

/** The number is shared with the WhatsApp Business phone app, so we must never register it ourselves. */
function isOnBusinessApp(phone: MetaDiscoveredPhone): boolean {
  return phone.is_on_biz_app === true || phone.platform_type === "SMB";
}

function isPhoneVerified(phone: MetaDiscoveredPhone): boolean {
  return phone.status === "CONNECTED" || phone.code_verification_status === "VERIFIED";
}

/** Meta only sends from a number registered for the Cloud API. A verified number is not enough. */
function isPhoneRegistered(phone: MetaDiscoveredPhone): boolean {
  if (isOnBusinessApp(phone)) return true;
  if (phone.status === "PENDING") return false;
  return phone.platform_type ? phone.platform_type === "CLOUD_API" : phone.status === "CONNECTED";
}

/** Same number always gives the same 6-digit PIN, so it can be registered again without storing it. */
export function registrationPin(phoneNumberId: string): string {
  const digest = crypto
    .createHmac("sha256", getEncryptionKeyCandidates()[0])
    .update(`whatsapp-registration-pin:${phoneNumberId}`)
    .digest();
  return String(digest.readUInt32BE(0) % 1_000_000).padStart(6, "0");
}

/** Whether Meta lets us send the bill message yet. */
export type BillMessageStatus = "APPROVED" | "PENDING" | "REJECTED" | "NOT_CREATED";

function toBillMessageStatus(res: { ok: boolean; status?: string }): BillMessageStatus {
  const status = String(res.status || "").toUpperCase();
  if (status === "APPROVED") return "APPROVED";
  if (["REJECTED", "PAUSED", "DISABLED"].includes(status)) return "REJECTED";
  return res.ok ? "PENDING" : "NOT_CREATED";
}

export interface MetaGraphTransport {
  exchangeCode: (args: {
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri?: string;
  }) => Promise<{ ok: boolean; accessToken?: string; error?: string }>;

  discoverWaba: (args: {
    accessToken: string;
    clientId: string;
    clientSecret: string;
  }) => Promise<{ ok: boolean; wabaId?: string; phoneNumberId?: string; businessId?: string; error?: string }>;

  subscribeWabaWebhook: (args: {
    wabaId: string;
    accessToken: string;
  }) => Promise<{ ok: boolean; error?: string }>;

  listPhoneNumbers: (args: {
    wabaId: string;
    accessToken: string;
  }) => Promise<{ ok: boolean; phones: MetaDiscoveredPhone[]; error?: string }>;

  inspectPhoneNumber: (args: {
    phoneNumberId: string;
    accessToken: string;
  }) => Promise<{ ok: boolean; phone?: MetaDiscoveredPhone; error?: string }>;

  registerPhone: (args: {
    phoneNumberId: string;
    accessToken: string;
    pin: string;
  }) => Promise<{ ok: boolean; error?: string }>;

  ensureUtilityTemplate: (args: {
    wabaId: string;
    accessToken: string;
    templateName: string;
    clientId?: string;
    clientSecret?: string;
  }) => Promise<{ ok: boolean; templateName: string; status?: string; error?: string }>;

  /** Meta wants this within 24 hours for numbers shared with the phone app. */
  startAppDataSync: (args: {
    phoneNumberId: string;
    accessToken: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

function metaGraphBase(): string {
  return `https://graph.facebook.com/${metaGraphVersion()}`;
}

async function fetchMetaJson(url: string, init?: RequestInit): Promise<{ ok: boolean; json: any }> {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, json };
  } finally {
    clearTimeout(tid);
  }
}

/** A template with a PDF header needs a sample file uploaded to Meta first; a web link is refused. */
async function uploadSampleBill(appId: string, tokens: string[]): Promise<{ handle?: string; error?: string }> {
  const pdf = sampleBillPdf();
  let error = "Meta did not accept the sample bill";
  for (const token of tokens) {
    const start = new URL(`${metaGraphBase()}/${appId}/uploads`);
    start.searchParams.set("file_name", "sample-bill.pdf");
    start.searchParams.set("file_length", String(pdf.length));
    start.searchParams.set("file_type", "application/pdf");
    const auth = { Authorization: `OAuth ${token}` };
    const session = await fetchMetaJson(start.toString(), { method: "POST", headers: auth });
    if (session.ok && session.json?.id) {
      const sent = await fetchMetaJson(`${metaGraphBase()}/${session.json.id}`, {
        method: "POST",
        headers: { ...auth, file_offset: "0", "Content-Type": "application/octet-stream" },
        body: new Uint8Array(pdf),
      });
      if (sent.ok && sent.json?.h) return { handle: String(sent.json.h) };
      error = sent.json?.error?.message || error;
    } else {
      error = session.json?.error?.message || error;
    }
  }
  return { error };
}

export const defaultMetaGraphTransport: MetaGraphTransport = {
  async exchangeCode({ clientId, clientSecret, code }) {
    try {
      const u = new URL(`${metaGraphBase()}/oauth/access_token`);
      u.searchParams.set("client_id", clientId);
      u.searchParams.set("client_secret", clientSecret);
      u.searchParams.set("code", code);

      const { ok, json } = await fetchMetaJson(u.toString(), { method: "GET" });
      if (!ok || !json?.access_token) {
        return {
          ok: false,
          error: json?.error?.message || "Failed to exchange Meta Embedded Signup authorization code",
        };
      }
      return { ok: true, accessToken: String(json.access_token) };
    } catch (err: any) {
      return { ok: false, error: err?.message || "Meta OAuth exchange request failed" };
    }
  },

  async discoverWaba({ accessToken, clientId, clientSecret }) {
    try {
      // 1. Inspect debug_token granular_scopes (recommended for Tech Providers)
      const appToken = `${clientId}|${clientSecret}`;
      const dbgUrl = new URL(`${metaGraphBase()}/debug_token`);
      dbgUrl.searchParams.set("input_token", accessToken);
      dbgUrl.searchParams.set("access_token", appToken);
      const dbg = await fetchMetaJson(dbgUrl.toString());
      const scopes: any[] = dbg.json?.data?.granular_scopes || [];
      let wabaId: string | undefined;
      for (const s of scopes) {
        if (
          (s.scope === "whatsapp_business_management" || s.scope === "whatsapp_business_messaging") &&
          Array.isArray(s.target_ids) &&
          s.target_ids.length > 0
        ) {
          wabaId = String(s.target_ids[0]);
          break;
        }
      }

      // 2. Fallback: query /me/businesses -> client_whatsapp_business_accounts
      if (!wabaId) {
        const bizRes = await fetchMetaJson(`${metaGraphBase()}/me/businesses?fields=id,name`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        const businesses: any[] = bizRes.json?.data || [];
        for (const biz of businesses) {
          const wabaRes = await fetchMetaJson(
            `${metaGraphBase()}/${biz.id}/client_whatsapp_business_accounts?fields=id,name`,
            { headers: { Authorization: `Bearer ${accessToken}` } }
          );
          if (wabaRes.json?.data?.[0]?.id) {
            wabaId = String(wabaRes.json.data[0].id);
            return { ok: true, wabaId, businessId: String(biz.id) };
          }
        }
      }

      if (!wabaId) {
        return {
          ok: false,
          error: "No WhatsApp Business Account (WABA) was shared during Meta authorization",
        };
      }
      return { ok: true, wabaId };
    } catch (err: any) {
      return { ok: false, error: err?.message || "Failed to discover WhatsApp Business assets" };
    }
  },

  async subscribeWabaWebhook({ wabaId, accessToken }) {
    try {
      const { ok, json } = await fetchMetaJson(`${metaGraphBase()}/${wabaId}/subscribed_apps`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
      });
      if (!ok) {
        return { ok: false, error: json?.error?.message || "Failed to subscribe webhook on WABA" };
      }
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || "Webhook subscription network error" };
    }
  },

  async listPhoneNumbers({ wabaId, accessToken }) {
    try {
      const url = `${metaGraphBase()}/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,code_verification_status,quality_rating,status,platform_type,is_on_biz_app`;
      const { ok, json } = await fetchMetaJson(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!ok) {
        return { ok: false, phones: [], error: json?.error?.message || "Failed to fetch WABA phone numbers" };
      }
      return { ok: true, phones: Array.isArray(json?.data) ? json.data : [] };
    } catch (err: any) {
      return { ok: false, phones: [], error: err?.message || "Phone discovery failed" };
    }
  },

  async inspectPhoneNumber({ phoneNumberId, accessToken }) {
    try {
      const url = `${metaGraphBase()}/${phoneNumberId}?fields=id,display_phone_number,verified_name,code_verification_status,quality_rating,status,platform_type,is_on_biz_app`;
      const { ok, json } = await fetchMetaJson(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!ok || !json?.id) {
        return { ok: false, error: json?.error?.message || "Phone number verification lookup failed" };
      }
      return { ok: true, phone: json as MetaDiscoveredPhone };
    } catch (err: any) {
      return { ok: false, error: err?.message || "Phone inspection request failed" };
    }
  },

  async registerPhone({ phoneNumberId, accessToken, pin }) {
    try {
      const { ok, json } = await fetchMetaJson(`${metaGraphBase()}/${phoneNumberId}/register`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ messaging_product: "whatsapp", pin }),
      });
      if (!ok) {
        return { ok: false, error: json?.error?.message || "Cloud API phone registration failed" };
      }
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || "Phone registration failed" };
    }
  },

  async ensureUtilityTemplate({ wabaId, accessToken, templateName, clientId, clientSecret }) {
    try {
      const listRes = await fetchMetaJson(
        `${metaGraphBase()}/${wabaId}/message_templates?name=${encodeURIComponent(templateName)}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!listRes.ok) {
        return { ok: false, templateName, error: listRes.json?.error?.message || "Could not read message templates" };
      }
      // Meta's name filter also returns longer names that contain this one
      const existing = (listRes.json?.data || []).find(
        (t: any) => t.name === templateName && (!t.language || t.language === "en")
      );
      if (existing) {
        return { ok: true, templateName, status: existing.status || "EXISTING" };
      }

      if (!clientId) return { ok: false, templateName, error: "Meta App ID is missing" };
      const sample = await uploadSampleBill(clientId, [
        accessToken,
        ...(clientSecret ? [`${clientId}|${clientSecret}`] : []),
      ]);
      if (!sample.handle) return { ok: false, templateName, error: sample.error };

      // Create standard transactional Utility invoice template with PDF Document header
      const createRes = await fetchMetaJson(`${metaGraphBase()}/${wabaId}/message_templates`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: templateName,
          category: "UTILITY",
          language: "en",
          components: [
            {
              type: "HEADER",
              format: "DOCUMENT",
              example: {
                header_handle: [sample.handle],
              },
            },
            {
              type: "BODY",
              text: "Hello {{1}},\n\nThank you for visiting {{2}}!\n\nYour bill {{3}} has been generated.\n\nAmount: ₹{{4}}\nPayment: {{5}}\n\nYour invoice is attached as a PDF.\n\nThank you for choosing us!\n\nPowered by RestroNex.",
              example: {
                body_text: [["Aarav", "Waffle House", "INV-2026-001", "330.40", "PAID (UPI)"]],
              },
            },
          ],
        }),
      });
      return {
        ok: createRes.ok,
        templateName,
        status: createRes.json?.status || (createRes.ok ? "PENDING" : undefined),
        error: createRes.ok ? undefined : createRes.json?.error?.message || "Meta did not accept the bill message",
      };
    } catch (err: any) {
      return { ok: false, templateName, error: err?.message };
    }
  },

  async startAppDataSync({ phoneNumberId, accessToken }) {
    // RestroNex keeps none of this data: our webhook only reads delivery updates and STOP replies.
    for (const sync_type of ["smb_app_state_sync", "history"]) {
      try {
        const { ok, json } = await fetchMetaJson(`${metaGraphBase()}/${phoneNumberId}/smb_app_data`, {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", sync_type }),
        });
        if (!ok) return { ok: false, error: json?.error?.message || "Phone app sync was not accepted" };
      } catch (err: any) {
        return { ok: false, error: err?.message || "Phone app sync failed" };
      }
    }
    return { ok: true };
  },
};

export interface CompleteEmbeddedSignupParams {
  tenantId: string;
  userId?: string | null;
  outletId?: string | null;
  code: string;
  wabaId?: string | null;
  phoneNumberId?: string | null;
  businessId?: string | null;
  coexistenceRequested?: boolean;
  eventType?: string | null; // e.g. FINISH | FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING
  pin?: string | null;
  deliverySettings?: {
    enabled?: boolean;
    sendPdfTaxInvoice?: boolean;
    sendPaymentConfirmation?: boolean;
    sendOrderConfirmation?: boolean;
    isDefaultSender?: boolean;
  };
  /** Used strictly by automated unit/integration test suites */
  appCredentialsOverride?: { clientId: string; clientSecret: string };
}

export async function completeMetaEmbeddedSignup(
  params: CompleteEmbeddedSignupParams,
  transport: MetaGraphTransport = defaultMetaGraphTransport
): Promise<
  | {
      ok: true;
      status: "CONNECTED";
      displayPhone: string;
      phoneNumberId: string;
      wabaId: string;
      connectionMode: "EMBEDDED_SIGNUP" | "COEXISTENCE";
      isCoexistence: boolean;
      billMessage: BillMessageStatus;
      connectedAt: Date;
      lastVerifiedAt: Date;
    }
  | {
      ok: false;
      status: number;
      code:
        | "META_PARTNER_SETUP_REQUIRED"
        | "INCOMPLETE_AUTHORIZATION"
        | "TOKEN_EXCHANGE_FAILED"
        | "WABA_DISCOVERY_FAILED"
        | "NO_PHONE_NUMBER"
        | "COEXISTENCE_UNAVAILABLE"
        | "NUMBER_NOT_FOUND"
        | "NUMBER_NOT_VERIFIED"
        | "NUMBER_NOT_REGISTERED"
        | "WEBHOOK_SUBSCRIPTION_FAILED";
      error: string;
      supportedAlternative?: string;
      missingPrerequisites?: string[];
    }
> {
  const cap = getMetaAppCapabilityStatus();
  const clientId = params.appCredentialsOverride?.clientId || cap.metaAppId;
  const clientSecret =
    params.appCredentialsOverride?.clientSecret ||
    (process.env.META_APP_SECRET || process.env.WHATSAPP_APP_SECRET || "").trim();

  if (!clientId || !clientSecret) {
    return {
      ok: false,
      status: 503,
      code: "META_PARTNER_SETUP_REQUIRED",
      error:
        "RestroNex Meta Tech Provider / Embedded Signup configuration is missing in this environment.",
      missingPrerequisites: cap.missingPrerequisites,
    };
  }

  const code = (params.code || "").trim();
  if (!code) {
    return {
      ok: false,
      status: 400,
      code: "INCOMPLETE_AUTHORIZATION",
      error: "Meta Embedded Signup authorization was incomplete or cancelled before completion.",
    };
  }

  const rlsCtx: RlsContextParams = {
    userId: params.userId ?? null,
    tenantId: params.tenantId,
    outletId: params.outletId ?? null,
    accessMode: "tenant_member",
  };

  // Verify outlet belongs to tenant if specified
  if (params.outletId) {
    const outlet = await withOptionalRlsTransaction(rlsCtx, (tx) =>
      tx.outlet.findFirst({
        where: { id: params.outletId!, tenantId: params.tenantId },
        select: { id: true },
      })
    );
    if (!outlet) {
      return {
        ok: false,
        status: 400,
        code: "INCOMPLETE_AUTHORIZATION",
        error: "Invalid outlet selection for this organization.",
      };
    }
  }

  // 1. Server-side OAuth authorization code exchange (token NEVER touches frontend)
  const tokenRes = await transport.exchangeCode({ clientId, clientSecret, code });
  if (!tokenRes.ok || !tokenRes.accessToken) {
    await recordSignupFailure(params.tenantId, params.outletId || null, tokenRes.error || "Code exchange failed");
    return {
      ok: false,
      status: 400,
      code: "TOKEN_EXCHANGE_FAILED",
      error: tokenRes.error || "Could not exchange Meta authorization code.",
    };
  }
  const accessToken = tokenRes.accessToken;

  // 2. Discover or confirm WABA ID
  let resolvedWabaId = (params.wabaId || "").trim() || undefined;
  let resolvedPhoneId = (params.phoneNumberId || "").trim() || undefined;

  if (!resolvedWabaId) {
    const disc = await transport.discoverWaba({ accessToken, clientId, clientSecret });
    if (!disc.ok || !disc.wabaId) {
      await recordSignupFailure(params.tenantId, params.outletId || null, disc.error || "No WABA discovered");
      return {
        ok: false,
        status: 400,
        code: "WABA_DISCOVERY_FAILED",
        error: disc.error || "No WhatsApp Business Account was returned by Meta.",
      };
    }
    resolvedWabaId = disc.wabaId;
    resolvedPhoneId = resolvedPhoneId || disc.phoneNumberId;
  }

  // 3. Subscribe app webhook to customer's WABA
  const subRes = await transport.subscribeWabaWebhook({ wabaId: resolvedWabaId, accessToken });
  if (!subRes.ok) {
    await recordSignupFailure(
      params.tenantId,
      params.outletId || null,
      subRes.error || "Webhook subscription failed"
    );
    return {
      ok: false,
      status: 502,
      code: "WEBHOOK_SUBSCRIPTION_FAILED",
      error: subRes.error || "Failed to subscribe RestroNex webhook to WhatsApp Business Account.",
    };
  }

  // 4. Inspect WABA phone numbers & confirm genuine verification/registration
  const phonesRes = await transport.listPhoneNumbers({ wabaId: resolvedWabaId, accessToken });
  if (!phonesRes.ok || phonesRes.phones.length === 0) {
    await recordSignupFailure(
      params.tenantId,
      params.outletId || null,
      phonesRes.error || "No phone number found in WABA"
    );
    return {
      ok: false,
      status: 400,
      code: "NO_PHONE_NUMBER",
      error: phonesRes.error || "No phone number was registered inside the selected WhatsApp Business Account.",
    };
  }

  // Never guess between numbers: bills must not go out from one the owner did not choose
  const fromPhoneApp = params.eventType === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING";
  const candidates = resolvedPhoneId
    ? phonesRes.phones.filter((p) => p.id === resolvedPhoneId)
    : fromPhoneApp && phonesRes.phones.some(isOnBusinessApp)
      ? phonesRes.phones.filter(isOnBusinessApp)
      : phonesRes.phones;
  if (candidates.length !== 1) {
    const msg = resolvedPhoneId
      ? "Meta did not return the number you chose. Please connect again."
      : "This Meta account has more than one WhatsApp number. Please connect again and choose one.";
    await recordSignupFailure(params.tenantId, params.outletId || null, msg);
    return { ok: false, status: 409, code: "NUMBER_NOT_FOUND", error: msg };
  }
  let matchedPhone = candidates[0];
  const isCoexistence = fromPhoneApp || isOnBusinessApp(matchedPhone);

  // The owner asked to keep the phone app. Registering this number would take it out of that app, so stop.
  if (params.coexistenceRequested && !isCoexistence) {
    const errMsg = "Meta says this number is not on the WhatsApp Business app, so it cannot be shared with your phone.";
    await recordSignupFailure(params.tenantId, params.outletId || null, errMsg);
    return {
      ok: false,
      status: 409,
      code: "COEXISTENCE_UNAVAILABLE",
      error: errMsg,
      supportedAlternative:
        "Move the number to the WhatsApp Business app and try again, or choose \"Use a separate number\" and connect a number you do not use on a phone.",
    };
  }

  // A separate number must be registered before Meta will send from it. Never do this to a phone-app number.
  if (!isCoexistence && isPhoneVerified(matchedPhone) && !isPhoneRegistered(matchedPhone)) {
    const reg = await transport.registerPhone({
      phoneNumberId: matchedPhone.id,
      accessToken,
      pin: params.pin || registrationPin(matchedPhone.id),
    });
    if (!reg.ok) {
      const msg = `Meta could not switch on ${matchedPhone.display_phone_number} for sending: ${reg.error || "registration failed"}`;
      await recordSignupFailure(params.tenantId, params.outletId || null, msg);
      return { ok: false, status: 400, code: "NUMBER_NOT_REGISTERED", error: msg };
    }
  }

  // Re-verify final live capability status of the number on Meta Graph API
  const inspectRes = await transport.inspectPhoneNumber({
    phoneNumberId: matchedPhone.id,
    accessToken,
  });
  if (inspectRes.ok && inspectRes.phone) {
    matchedPhone = inspectRes.phone;
  }

  if (!isPhoneVerified(matchedPhone)) {
    const msg = `Phone number ${matchedPhone.display_phone_number} is not yet verified/active on Meta (status: ${
      matchedPhone.status || "UNKNOWN"
    }, OTP: ${matchedPhone.code_verification_status || "NOT_VERIFIED"}).`;
    await recordSignupFailure(params.tenantId, params.outletId || null, msg);
    return {
      ok: false,
      status: 400,
      code: "NUMBER_NOT_VERIFIED",
      error: msg,
    };
  }

  if (isCoexistence) {
    const sync = await transport.startAppDataSync({ phoneNumberId: matchedPhone.id, accessToken });
    if (!sync.ok) console.warn("[WhatsApp connect] Phone app sync not started:", sync.error);
  }

  // 5. Ensure backend transactional Utility template exists (completely invisible to restaurant owner)
  const defaultTemplate = (process.env.META_INVOICE_UTILITY_TEMPLATE || "order_invoice_utility").trim();
  const templateRes = await transport.ensureUtilityTemplate({
    wabaId: resolvedWabaId,
    accessToken,
    templateName: defaultTemplate,
    clientId,
    clientSecret,
  });
  const billMessage = toBillMessageStatus(templateRes);
  if (!templateRes.ok) console.warn("[WhatsApp connect] Bill message not created:", templateRes.error);

  // 6. Encrypt access token & store strictly scoped connection records
  const now = new Date();
  const encryptedToken = encryptAccessToken(accessToken);
  const finalMode: "EMBEDDED_SIGNUP" | "COEXISTENCE" = isCoexistence ? "COEXISTENCE" : "EMBEDDED_SIGNUP";
  const finalCoexistence = isCoexistence;
  const displayPhone = matchedPhone.display_phone_number;

  await withOptionalRlsTransaction(rlsCtx, async (tx) => {
    if (params.outletId) {
      if (params.deliverySettings?.isDefaultSender) {
        await tx.outletWhatsAppConfig.updateMany({
          where: { tenantId: params.tenantId, isDefaultSender: true },
          data: { isDefaultSender: false },
        });
      }
      await tx.outletWhatsAppConfig.upsert({
        where: { outletId: params.outletId! },
        create: {
          tenantId: params.tenantId,
          outletId: params.outletId!,
          enabled: params.deliverySettings?.enabled ?? true,
          isDefaultSender: Boolean(params.deliverySettings?.isDefaultSender),
          phoneNumberId: matchedPhone.id,
          wabaId: resolvedWabaId!,
          displayPhone,
          accessTokenEnc: encryptedToken,
          templateName: defaultTemplate,
          connectionMode: finalMode,
          isCoexistence: finalCoexistence,
          status: "CONNECTED",
          verificationError: null,
          connectedAt: now,
          lastVerifiedAt: now,
        },
        update: {
          enabled: params.deliverySettings?.enabled ?? true,
          ...(params.deliverySettings?.isDefaultSender !== undefined
            ? { isDefaultSender: Boolean(params.deliverySettings.isDefaultSender) }
            : {}),
          phoneNumberId: matchedPhone.id,
          wabaId: resolvedWabaId!,
          displayPhone,
          accessTokenEnc: encryptedToken,
          templateName: defaultTemplate,
          connectionMode: finalMode,
          isCoexistence: finalCoexistence,
          status: "CONNECTED",
          verificationError: null,
          connectedAt: now,
          lastVerifiedAt: now,
        },
      });
    } else {
      const existing = await tx.restaurantSetting.findUnique({ where: { tenantId: params.tenantId } });
      if (existing) {
        await tx.restaurantSetting.update({
          where: { id: existing.id },
          data: {
            autoSendWhatsAppInvoice: params.deliverySettings?.enabled ?? true,
            ...(params.deliverySettings?.sendPdfTaxInvoice !== undefined
              ? { whatsappSendPdfTaxInvoice: Boolean(params.deliverySettings.sendPdfTaxInvoice) }
              : {}),
            ...(params.deliverySettings?.sendPaymentConfirmation !== undefined
              ? { whatsappSendPaymentConfirm: Boolean(params.deliverySettings.sendPaymentConfirmation) }
              : {}),
            ...(params.deliverySettings?.sendOrderConfirmation !== undefined
              ? { whatsappSendOrderConfirm: Boolean(params.deliverySettings.sendOrderConfirmation) }
              : {}),
            whatsappPhoneNumberId: matchedPhone.id,
            whatsappWabaId: resolvedWabaId!,
            whatsappDisplayPhone: displayPhone,
            whatsappAccessToken: encryptedToken,
            whatsappTemplateName: defaultTemplate,
            whatsappConnectionMode: finalMode,
            whatsappCoexistence: finalCoexistence,
            whatsappConnectionStatus: "CONNECTED",
            whatsappVerificationError: null,
            whatsappConnectedAt: existing.whatsappConnectedAt || now,
            whatsappLastVerifiedAt: now,
            whatsappOnboardingSkipped: false,
          },
        });
      } else {
        await tx.restaurantSetting.create({
          data: {
            tenantId: params.tenantId,
            autoSendWhatsAppInvoice: params.deliverySettings?.enabled ?? true,
            whatsappSendPdfTaxInvoice: params.deliverySettings?.sendPdfTaxInvoice ?? true,
            whatsappSendPaymentConfirm: params.deliverySettings?.sendPaymentConfirmation ?? true,
            whatsappSendOrderConfirm: params.deliverySettings?.sendOrderConfirmation ?? false,
            whatsappPhoneNumberId: matchedPhone.id,
            whatsappWabaId: resolvedWabaId!,
            whatsappDisplayPhone: displayPhone,
            whatsappAccessToken: encryptedToken,
            whatsappTemplateName: defaultTemplate,
            whatsappConnectionMode: finalMode,
            whatsappCoexistence: finalCoexistence,
            whatsappConnectionStatus: "CONNECTED",
            whatsappVerificationError: null,
            whatsappConnectedAt: now,
            whatsappLastVerifiedAt: now,
            whatsappOnboardingSkipped: false,
          },
        });
      }

      const intPayload = JSON.stringify({
        connectionMode: finalMode,
        isCoexistence: finalCoexistence,
        displayPhone,
        verifiedAt: now.toISOString(),
      });
      const existingInt = await tx.integrationConfig.findUnique({
        where: { tenantId_provider: { tenantId: params.tenantId, provider: "whatsapp_cloud" } },
      });
      if (existingInt) {
        await tx.integrationConfig.update({
          where: { id: existingInt.id },
          data: { status: "CONNECTED", configJson: intPayload, lastSyncAt: now },
        });
      } else {
        await tx.integrationConfig.create({
          data: {
            tenantId: params.tenantId,
            provider: "whatsapp_cloud",
            status: "CONNECTED",
            configJson: intPayload,
            lastSyncAt: now,
          },
        });
      }
    }

    await tx.auditLog.create({
      data: {
        tenantId: params.tenantId,
        userId: params.userId || null,
        action: "WHATSAPP_EMBEDDED_SIGNUP_CONNECTED",
        entity: params.outletId ? "OutletWhatsAppConfig" : "RestaurantSetting",
        entityId: params.outletId || params.tenantId,
        metadataJson: JSON.stringify({
          outletId: params.outletId || null,
          displayPhone,
          connectionMode: finalMode,
          isCoexistence: finalCoexistence,
          connectedAt: now.toISOString(),
        }),
      },
    });
  });

  return {
    ok: true,
    status: "CONNECTED",
    displayPhone,
    phoneNumberId: matchedPhone.id,
    wabaId: resolvedWabaId,
    connectionMode: finalMode,
    isCoexistence: finalCoexistence,
    billMessage,
    connectedAt: now,
    lastVerifiedAt: now,
  };
}

/** A failed or cancelled re-connect must not switch off a number that is already working. */
async function recordSignupFailure(tenantId: string, outletId: string | null, reason: string) {
  const current = await withOptionalRlsTransaction(
    { tenantId, outletId, accessMode: "tenant_member" },
    async (tx) =>
      outletId
        ? (await tx.outletWhatsAppConfig.findFirst({ where: { tenantId, outletId }, select: { status: true } }))?.status
        : (
            await tx.restaurantSetting.findUnique({
              where: { tenantId },
              select: { whatsappConnectionStatus: true },
            })
          )?.whatsappConnectionStatus
  );
  if (current !== "CONNECTED") await recordVerificationFailure(tenantId, outletId, reason);
}

async function recordVerificationFailure(
  tenantId: string,
  outletId: string | null,
  reason: string,
  rlsContext?: RlsContextParams
) {
  await withOptionalRlsTransaction(
    rlsContext ?? { tenantId, outletId, accessMode: "tenant_member" },
    async (tx) => {
      if (outletId) {
        await tx.outletWhatsAppConfig
          .updateMany({
            where: { tenantId, outletId },
            data: { status: "VERIFICATION_FAILED", verificationError: reason },
          })
          .catch(() => {});
      } else {
        await tx.restaurantSetting
          .upsert({
            where: { tenantId },
            create: {
              tenantId,
              whatsappConnectionStatus: "VERIFICATION_FAILED",
              whatsappVerificationError: reason,
            },
            update: {
              whatsappConnectionStatus: "VERIFICATION_FAILED",
              whatsappVerificationError: reason,
            },
          })
          .catch(() => {});
      }
    }
  );
}

export async function verifyConnectedWhatsAppNumber(
  params: { tenantId: string; outletId?: string | null; rlsContext?: RlsContextParams },
  transport: MetaGraphTransport = defaultMetaGraphTransport
): Promise<{
  ok: boolean;
  status: string;
  displayPhone?: string | null;
  billMessage?: BillMessageStatus;
  lastVerifiedAt?: Date | null;
  error?: string;
}> {
  const rlsCtx: RlsContextParams = params.rlsContext ?? {
    tenantId: params.tenantId,
    outletId: params.outletId ?? null,
    accessMode: "tenant_member",
  };

  const { outletCfg, setting } = await withOptionalRlsTransaction(rlsCtx, async (tx) => {
    const outletCfg = params.outletId
      ? await tx.outletWhatsAppConfig.findFirst({
          where: { tenantId: params.tenantId, outletId: params.outletId },
        })
      : null;
    const setting = await tx.restaurantSetting.findUnique({ where: { tenantId: params.tenantId } });
    return { outletCfg, setting };
  });

  const phoneNumberId = outletCfg?.phoneNumberId || setting?.whatsappPhoneNumberId;
  const accessToken = decryptAccessToken(outletCfg?.accessTokenEnc || setting?.whatsappAccessToken);
  const isPlatform =
    phoneNumberId === "PLATFORM_MANAGED" ||
    setting?.whatsappConnectionMode === "PLATFORM_GATEWAY" ||
    outletCfg?.connectionMode === "PLATFORM_GATEWAY";

  if (isPlatform && !isPlatformWhatsAppReady()) {
    return { ok: false, status: "SETUP_REQUIRED", error: PLATFORM_WHATSAPP_NOT_READY };
  }

  if (isPlatform) {
    const now = new Date();
    const verifiedPhone = outletCfg?.displayPhone || setting?.whatsappDisplayPhone || "+91 9513008467";
    await withOptionalRlsTransaction(rlsCtx, async (tx) => {
      if (outletCfg) {
        await tx.outletWhatsAppConfig.update({
          where: { id: outletCfg.id },
          data: {
            status: "CONNECTED",
            displayPhone: verifiedPhone,
            lastVerifiedAt: now,
            verificationError: null,
          },
        });
      } else if (setting) {
        await tx.restaurantSetting.update({
          where: { id: setting.id },
          data: {
            whatsappConnectionStatus: "CONNECTED",
            whatsappDisplayPhone: verifiedPhone,
            whatsappLastVerifiedAt: now,
            whatsappVerificationError: null,
          },
        });
      }
    });
    return {
      ok: true,
      status: "CONNECTED",
      displayPhone: verifiedPhone,
      lastVerifiedAt: now,
    };
  }

  if (!phoneNumberId || !accessToken) {
    return {
      ok: false,
      status: "NOT_CONFIGURED",
      error: "WhatsApp Business is not connected yet.",
    };
  }

  const check = await transport.inspectPhoneNumber({ phoneNumberId, accessToken });
  const now = new Date();

  if (!check.ok || !check.phone || !isPhoneVerified(check.phone) || !isPhoneRegistered(check.phone)) {
    const errText =
      check.error ||
      (check.phone && isPhoneVerified(check.phone)
        ? "Meta has not switched on this number for sending. Please connect it again."
        : `Meta reports phone number status as ${check.phone?.status || "UNVERIFIED"}`);
    await recordVerificationFailure(params.tenantId, params.outletId || null, errText, rlsCtx);
    return {
      ok: false,
      status: "VERIFICATION_FAILED",
      error: errText,
    };
  }

  const wabaId = outletCfg?.phoneNumberId ? outletCfg.wabaId : setting?.whatsappWabaId;
  const billMessage = wabaId
    ? toBillMessageStatus(
        await transport.ensureUtilityTemplate({
          wabaId,
          accessToken,
          templateName: outletCfg?.templateName || setting?.whatsappTemplateName || "order_invoice_utility",
          clientId: getMetaAppCapabilityStatus().metaAppId || undefined,
          clientSecret: (process.env.META_APP_SECRET || process.env.WHATSAPP_APP_SECRET || "").trim() || undefined,
        })
      )
    : undefined;

  const verifiedPhone = check.phone.display_phone_number;
  await withOptionalRlsTransaction(rlsCtx, async (tx) => {
    if (outletCfg) {
      await tx.outletWhatsAppConfig.update({
        where: { id: outletCfg.id },
        data: {
          status: "CONNECTED",
          displayPhone: verifiedPhone,
          lastVerifiedAt: now,
          verificationError: null,
        },
      });
    } else if (setting) {
      await tx.restaurantSetting.update({
        where: { id: setting.id },
        data: {
          whatsappConnectionStatus: "CONNECTED",
          whatsappDisplayPhone: verifiedPhone,
          whatsappLastVerifiedAt: now,
          whatsappVerificationError: null,
        },
      });
    }
  });

  return {
    ok: true,
    status: "CONNECTED",
    displayPhone: verifiedPhone,
    billMessage,
    lastVerifiedAt: now,
  };
}
