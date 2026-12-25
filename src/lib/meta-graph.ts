/** Meta settings shared by the server and the connect screen (nothing secret here). */
export const DEFAULT_META_GRAPH_VERSION = "v27.0";

export function metaGraphVersion(): string {
  return (process.env.META_GRAPH_API_VERSION || DEFAULT_META_GRAPH_VERSION).trim();
}

/** Embedded Signup v5: numbers from the WhatsApp Business app are allowed unless we opt out. */
export function embeddedSignupExtras(useBusinessAppNumber: boolean) {
  return {
    version: "v5",
    ...(useBusinessAppNumber
      ? {}
      : { features: [{ name: "whatsapp_business_app_onboarding", enabled: false }] }),
  };
}

export interface EmbeddedSignupSession {
  event: string;
  wabaId?: string;
  phoneNumberId?: string;
  businessId?: string;
  errorMessage?: string;
}

/** Reads the message Meta's sign-up window posts back; null for anything else. */
export function readEmbeddedSignupMessage(origin: string, raw: unknown): EmbeddedSignupSession | null {
  if (!/^https:\/\/([a-z0-9-]+\.)*facebook\.com$/i.test(origin)) return null;
  try {
    const payload = typeof raw === "string" ? JSON.parse(raw) : (raw as any);
    if (payload?.type !== "WA_EMBEDDED_SIGNUP") return null;
    const data = payload.data || {};
    // v5 renamed waba_id to messaging_account_ids; the IDs are the same
    const waba = data.messaging_account_ids?.[0] ?? data.waba_id;
    const text = (value: unknown) => (value ? String(value) : undefined);
    return {
      event: String(payload.event || ""),
      wabaId: text(waba),
      phoneNumberId: text(data.phone_number_id),
      businessId: text(data.business_id),
      errorMessage: text(data.error_message),
    };
  } catch {
    return null;
  }
}
