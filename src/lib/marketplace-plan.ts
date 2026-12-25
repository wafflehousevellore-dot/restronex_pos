import type { Prisma } from "@/generated/prisma/client";
import { findCurrentSubscription } from "@/lib/current-subscription";
import { accessEndsAt } from "@/lib/subscription-rules";

export type MarketplaceTier = "STARTER" | "GROWTH" | "SCALE";

/** Business is the top plan on sale. The catalogue still calls that level SCALE. */
export function marketplaceTier(slug: string | null | undefined): MarketplaceTier {
  const s = (slug || "").toLowerCase();
  if (s.includes("business") || s.includes("scale")) return "SCALE";
  return s.includes("growth") ? "GROWTH" : "STARTER";
}

/** The plan the add-ons go by: the same one the billing page shows, while it still gives access. */
export async function findMarketplacePlan(tx: Prisma.TransactionClient, tenantId: string, now = new Date()) {
  const sub = await findCurrentSubscription(tx, tenantId);
  const usable = sub && (sub.status === "ACTIVE" || sub.status === "PAST_DUE") && accessEndsAt(sub) >= now;
  const plan = usable ? sub.plan : null;
  return { name: plan?.name ?? null, tier: marketplaceTier(plan?.slug) };
}
