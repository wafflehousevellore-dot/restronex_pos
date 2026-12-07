const REDACTED_KEYS = new Set([
  "authorization",
  "token",
  "accesstoken",
  "secret",
  "password",
  "razorpay_signature",
  "keysecret",
  "clerksecretkey",
]);

function redactValue(input: unknown): unknown {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) return input.map(redactValue);
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactValue(v);
      }
    }
    return out;
  }
  return input;
}

export const logger = {
  info(event: string, meta?: Record<string, unknown>) {
    if (typeof __DEV__ !== "undefined" && __DEV__) {
      console.log(`[RestroNex] ${event}`, meta ? redactValue(meta) : "");
    }
  },
  warn(event: string, meta?: Record<string, unknown>) {
    console.warn(`[RestroNex] ${event}`, meta ? redactValue(meta) : "");
  },
  error(event: string, err?: unknown, meta?: Record<string, unknown>) {
    const msg = err instanceof Error ? err.message : String(err ?? "Unknown error");
    console.error(`[RestroNex] ${event}: ${msg}`, meta ? redactValue(meta) : "");
  },
};
