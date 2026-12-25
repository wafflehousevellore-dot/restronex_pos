/** Text older sign-ups stored in place of an address. It must never reach a bill or a guest's phone. */
const FILLER = new Set(["primary outlet", "primary city"]);

/** The address or city as typed by the owner, or "" when there is none yet. */
export function typedAddress(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  return FILLER.has(text.toLowerCase()) ? "" : text;
}
