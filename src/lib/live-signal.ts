import crypto from "crypto";
import { runAfterResponse } from "@/lib/after-response";

/**
 * Tells a restaurant's open screens that something was saved, so they load it again at once instead of
 * at their next timed refresh. A signal carries no data, only what kind of thing changed: every screen
 * reads the change through the normal, authorised API. The screens keep their timed refresh, so a lost
 * signal only means a slower update.
 *
 * Sent over Supabase Realtime Broadcast. The channel name is a keyed hash of the restaurant and the
 * day, given only to signed-in members, so it cannot be guessed from outside and does not last.
 */
export type LiveKind = "orders" | "tables" | "menu" | "stock" | "settings" | "staff";

/** What a saved change to these tables means for the screens. Bill lines and add-ons change with their parent. */
export const LIVE_MODELS: Record<string, LiveKind> = {
  order: "orders",
  kitchenTicket: "orders",
  payment: "orders",
  customer: "orders",
  table: "tables",
  menuCategory: "menu",
  menuItem: "menu",
  menuVariant: "menu",
  addonGroup: "menu",
  addonOption: "menu",
  productAddonGroup: "menu",
  offer: "menu",
  inventoryItem: "stock",
  purchaseOrder: "stock",
  stockMovement: "stock",
  supplier: "stock",
  tenant: "settings",
  outlet: "settings",
  restaurantSetting: "settings",
  taxConfig: "settings",
  integrationConfig: "settings",
  tenantPaymentGatewayConfig: "settings",
  printerDevice: "settings",
  membership: "staff",
  staffInvitation: "staff",
};
const WRITE = /^(create|update|upsert|delete)/;

function config() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const secret = process.env.INVOICE_SIGNING_SECRET;
  return url && key && secret && secret.length >= 32 ? { url, key, secret } : null;
}

function topicFor(secret: string, tenantId: string, day: Date) {
  const name = `live-topic:${tenantId}:${day.toISOString().slice(0, 10)}`;
  return `live-${crypto.createHmac("sha256", secret).update(name).digest("hex").slice(0, 40)}`;
}

/** What a signed-in member's browser needs to listen; null where live updates are not set up. */
export function liveSubscription(tenantId: string, now = new Date()) {
  const cfg = config();
  if (!cfg) return null;
  // Tomorrow's channel too, so a screen left open overnight misses nothing
  const topics = [0, 1].map((d) => topicFor(cfg.secret, tenantId, new Date(now.getTime() + d * 86_400_000)));
  return { url: cfg.url, key: cfg.key, topics };
}

export async function sendLiveSignal(tenantId: string, kinds: LiveKind[]): Promise<void> {
  const cfg = config();
  if (!cfg || kinds.length === 0) return;
  const res = await fetch(`${cfg.url}/realtime/v1/api/broadcast`, {
    method: "POST",
    headers: { apikey: cfg.key, "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: [{ topic: topicFor(cfg.secret, tenantId, new Date()), event: "changed", payload: { kinds }, private: false }],
    }),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`Live signal refused with status ${res.status}`);
}

/** Wraps a transaction so that the kinds of rows written through it can be read afterwards. */
export function watchWrites<T extends object>(tx: T): { tx: T; kinds: Set<LiveKind> } {
  const kinds = new Set<LiveKind>();
  if (!config()) return { tx, kinds };
  const watched = new Proxy(tx, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      const kind = typeof prop === "string" && Object.hasOwn(LIVE_MODELS, prop) ? LIVE_MODELS[prop] : null;
      if (!kind || !value) return value;
      return new Proxy(value as object, {
        get(model, method) {
          if (typeof method === "string" && WRITE.test(method)) kinds.add(kind);
          return Reflect.get(model, method, model);
        },
      });
    },
  });
  return { tx: watched, kinds };
}

/** Called once a transaction has been committed; never before, so no screen loads unsaved data. */
export async function signalCommitted(tenantId: string | null | undefined, kinds: Set<LiveKind>): Promise<void> {
  if (!tenantId || kinds.size === 0) return;
  await runAfterResponse("live signal", () => sendLiveSignal(tenantId, [...kinds]));
}
