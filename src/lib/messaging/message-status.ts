/** What to tell staff about an automatic message. Practice ("MOCK") messages never reached anyone. */
export function messageStatusLabel(status?: string | null, provider?: string | null): string {
  if (provider === "MOCK") return "Not sent";
  if (status === "SKIPPED") return "No number";
  if (!status || status === "NOT_CONFIGURED") return "Not set up";
  return status;
}

export function wasMessageSent(status?: string | null, provider?: string | null): boolean {
  return provider !== "MOCK" && (status === "SENT" || status === "DELIVERED" || status === "READ");
}
