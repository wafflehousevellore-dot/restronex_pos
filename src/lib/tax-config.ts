import type { Prisma } from "@/generated/prisma/client";
import { resolveTenantTaxRates, splitGstPct } from "@/lib/money";

/**
 * Splits a combined GST percentage equally across active CGST and SGST rows
 * under a per-tenant transaction advisory lock and records an audit entry.
 */
export async function upsertTenantGstRate(
  tx: Prisma.TransactionClient,
  params: { tenantId: string; userId: string; gstPct: unknown }
): Promise<{ totalRateBps: number } | null> {
  const gst = splitGstPct(params.gstPct);
  if (!gst) return null;
  const { cgstBps, sgstBps, totalBps } = gst;

  await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(${`tax_rates:${params.tenantId}`}))`;
  const rows = await tx.taxConfig.findMany({
    where: { tenantId: params.tenantId },
    orderBy: { id: "asc" },
  });

  for (const [name, bps] of [["CGST", cgstBps], ["SGST", sgstBps]] as const) {
    const [keep, ...extra] = rows.filter((r) =>
      r.name.trim().toUpperCase().startsWith(name)
    );
    if (keep) {
      await tx.taxConfig.update({
        where: { id: keep.id },
        data: { name, rateBps: bps, isActive: true },
      });
    } else {
      await tx.taxConfig.create({
        data: { tenantId: params.tenantId, name, rateBps: bps, isActive: true },
      });
    }
    if (extra.length > 0) {
      await tx.taxConfig.updateMany({
        where: { id: { in: extra.map((r) => r.id) }, tenantId: params.tenantId },
        data: { isActive: false },
      });
    }
  }

  await tx.auditLog.create({
    data: {
      tenantId: params.tenantId,
      userId: params.userId,
      action: "TAX_RATE_UPDATED",
      entity: "TaxConfig",
      metadataJson: JSON.stringify({
        from: resolveTenantTaxRates(rows).totalBps,
        to: totalBps,
      }),
    },
  });

  return { totalRateBps: totalBps };
}
