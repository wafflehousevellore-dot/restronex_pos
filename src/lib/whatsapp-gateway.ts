/** Whether this server has the keys for the shared RestroNex WhatsApp number. */
export function isPlatformWhatsAppReady(): boolean {
  return Boolean(
    process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID?.trim() && process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN?.trim()
  );
}

export const PLATFORM_WHATSAPP_NOT_READY =
  "Automatic WhatsApp bills are not set up on RestroNex yet. You can still send each bill with the Send on WhatsApp button.";

/** A shop on the shared number is only connected when the server can really send from it. */
export function usesUnreadyPlatformWhatsApp(cfg: {
  phoneNumberId?: string | null;
  connectionMode?: string | null;
}): boolean {
  return (
    (cfg.phoneNumberId === "PLATFORM_MANAGED" || cfg.connectionMode === "PLATFORM_GATEWAY") &&
    !isPlatformWhatsAppReady()
  );
}

/** The status to show people: "CONNECTED" becomes "SETUP_REQUIRED" when nothing can be sent. */
export function shownWhatsAppStatus(
  status: string,
  cfg: { phoneNumberId?: string | null; connectionMode?: string | null }
): string {
  return status === "CONNECTED" && usesUnreadyPlatformWhatsApp(cfg) ? "SETUP_REQUIRED" : status;
}
