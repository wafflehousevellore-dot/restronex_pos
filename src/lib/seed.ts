import type { Prisma } from "@/generated/prisma/client";
import { withOptionalRlsTransaction, type RlsContextParams } from "./rls-context";
import { pricingPlans } from "./brand";

const LEGACY_MONTHLY_PAISE: Record<string, number> = {
  starter: 20000,
  growth: 30000,
  business: 50000,
};

export async function ensureSeedPlans(options?: {
  tx?: Prisma.TransactionClient;
  rlsContext?: RlsContextParams;
}) {
  const readCtx: RlsContextParams = options?.rlsContext ?? {
    accessMode: "signup_flow",
  };

  const existingPlans = await withOptionalRlsTransaction(
    readCtx,
    (tx) =>
      tx.subscriptionPlan.findMany({
        where: { slug: { in: pricingPlans.map((p) => p.slug) } },
      }),
    { tx: options?.tx }
  );

  const bySlug = new Map(existingPlans.map((p) => [p.slug, p]));
  const needsWrite = pricingPlans.some((bp) => {
    const existing = bySlug.get(bp.slug);
    return !existing || existing.priceMonthlyPaise === LEGACY_MONTHLY_PAISE[bp.slug];
  });

  if (!needsWrite) {
    return;
  }

  await withOptionalRlsTransaction(
    { accessMode: "platform_admin" },
    async (tx) => {
      for (let idx = 0; idx < pricingPlans.length; idx++) {
        const bp = pricingPlans[idx];
        const targetMonthlyPaise = bp.priceMonthly * 100;
        const targetAnnualPaise = bp.priceAnnual * 100;
        const featuresJson = JSON.stringify(bp.features);

        const existing = await tx.subscriptionPlan.findUnique({ where: { slug: bp.slug } });
        if (!existing) {
          await tx.subscriptionPlan.create({
            data: {
              name: bp.name,
              slug: bp.slug,
              priceMonthlyPaise: targetMonthlyPaise,
              priceAnnualPaise: targetAnnualPaise,
              maxOutlets: bp.maxOutlets,
              maxUsers: bp.maxUsers,
              featuresJson,
              sortOrder: idx + 1,
            },
          });
        } else if (existing.priceMonthlyPaise === LEGACY_MONTHLY_PAISE[bp.slug]) {
          await tx.subscriptionPlan.update({
            where: { id: existing.id },
            data: {
              name: bp.name,
              priceMonthlyPaise: targetMonthlyPaise,
              priceAnnualPaise: targetAnnualPaise,
              maxOutlets: bp.maxOutlets,
              maxUsers: bp.maxUsers,
              featuresJson,
              sortOrder: idx + 1,
            },
          });
        }
      }
    },
    { tx: options?.tx }
  );
}
