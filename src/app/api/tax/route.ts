import { taxIdError } from "@/lib/tax-ids";
import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { appCache } from "@/lib/cache";
import { resolveTenantTaxRates } from "@/lib/money";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";

const TAX_SETTINGS_PROVIDER = "restaurant_tax_policy";

export interface RestaurantTaxPolicy {
  pricingMode: "INCLUSIVE" | "EXCLUSIVE"; // Tax included in menu prices vs added at checkout
  gstScheme: "REGULAR" | "COMPOSITION";  // 5% no-ITC composition vs regular GST
  gstNumber?: string | null;
  legalEntityName?: string | null;
  defaultSacCode: string;
  enableCgstSgstSplit: boolean;
  enableIgstForInterstate: boolean;
  roundOffTotal: boolean;
}

const DEFAULT_TAX_POLICY: RestaurantTaxPolicy = {
  pricingMode: "EXCLUSIVE",
  gstScheme: "REGULAR",
  defaultSacCode: "996331", // Restaurant & food delivery service
  enableCgstSgstSplit: true,
  enableIgstForInterstate: true,
  roundOffTotal: true,
};

/**
 * GET /api/tax
 * Retrieves tenant tax configuration, active tax rates, and GST policy.
 */
export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "settings.view",
    });
    const tenantId = membership.tenantId;
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const { taxConfigs, setting, configRow, categories } = await withRlsTransaction(
      rlsCtx,
      async (tx) => {
        const taxConfigs = await tx.taxConfig.findMany({
          where: { tenantId },
          orderBy: { rateBps: "asc" },
        });
        const setting = await tx.restaurantSetting.findUnique({
          where: { tenantId },
          select: { gstNumber: true, fssaiNumber: true, serviceChargePct: true },
        });
        const configRow = await tx.integrationConfig.findUnique({
          where: { tenantId_provider: { tenantId, provider: TAX_SETTINGS_PROVIDER } },
        });
        const categories = await tx.menuCategory.findMany({
          where: { tenantId },
          select: { id: true, name: true },
        });
        return { taxConfigs, setting, configRow, categories };
      }
    );

    let policy: RestaurantTaxPolicy = { ...DEFAULT_TAX_POLICY };
    if (configRow?.configJson) {
      try {
        policy = { ...DEFAULT_TAX_POLICY, ...JSON.parse(configRow.configJson) };
      } catch {
        policy = { ...DEFAULT_TAX_POLICY };
      }
    }

    if (setting?.gstNumber) {
      policy.gstNumber = setting.gstNumber;
    }

    return NextResponse.json({
      ok: true,
      policy,
      taxConfigs,
      // What bills really charge, including the default when no rate was ever saved
      totalRateBps: resolveTenantTaxRates(taxConfigs).totalBps,
      categories,
      serviceChargePct: setting?.serviceChargePct || 0,
      fssaiNumber: setting?.fssaiNumber || null,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

/**
 * POST /api/tax
 * Create or update a tax rate item in TaxConfig.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    // The settings form sends one GST percentage; half goes to CGST and half to SGST, saved together
    if (body.gstPct !== undefined) {
      const totalBps = Math.round(Number(body.gstPct) * 100);
      if (body.gstPct === "" || body.gstPct === null || !Number.isFinite(totalBps) || totalBps < 0 || totalBps > 4000) {
        return NextResponse.json({ error: "Enter a GST rate between 0 and 40%" }, { status: 400 });
      }
      const cgstBps = Math.floor(totalBps / 2);
      await withRlsTransaction(rlsCtx, async (tx) => {
        await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(${`tax_rates:${tenantId}`}))`;
        const rows = await tx.taxConfig.findMany({ where: { tenantId }, orderBy: { id: "asc" } });
        for (const [name, bps] of [["CGST", cgstBps], ["SGST", totalBps - cgstBps]] as const) {
          const [keep, ...extra] = rows.filter((r) => r.name.trim().toUpperCase().startsWith(name));
          if (keep) await tx.taxConfig.update({ where: { id: keep.id }, data: { name, rateBps: bps, isActive: true } });
          else await tx.taxConfig.create({ data: { tenantId, name, rateBps: bps, isActive: true } });
          if (extra.length > 0) {
            await tx.taxConfig.updateMany({ where: { id: { in: extra.map((r) => r.id) }, tenantId }, data: { isActive: false } });
          }
        }
        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "TAX_RATE_UPDATED",
            entity: "TaxConfig",
            metadataJson: JSON.stringify({ from: resolveTenantTaxRates(rows).totalBps, to: totalBps }),
          },
        });
      });
      appCache.delPrefix("qr_table_");
      return NextResponse.json({ ok: true, totalRateBps: totalBps });
    }

    const { id, name, ratePct, rateBps, isActive } = body;
    if (!name) return NextResponse.json({ error: "Tax rate name required" }, { status: 400 });

    const computedBps = rateBps !== undefined ? Number(rateBps) : Math.round((Number(ratePct) || 0) * 100);
    if (!Number.isInteger(computedBps) || computedBps < 0 || computedBps > 4000) {
      return NextResponse.json({ error: "Enter a rate between 0 and 40%" }, { status: 400 });
    }

    const taxItem = await withRlsTransaction(rlsCtx, async (tx) => {
      let item;
      if (id) {
        const existingTax = await tx.taxConfig.findFirst({
          where: { id: String(id), tenantId },
          select: { id: true },
        });
        if (!existingTax) {
          return null;
        }
        item = await tx.taxConfig.update({
          where: { id: existingTax.id },
          data: {
            name: name.trim(),
            rateBps: computedBps,
            isActive: isActive !== undefined ? !!isActive : true,
          },
        });
      } else {
        item = await tx.taxConfig.create({
          data: {
            tenantId,
            name: name.trim(),
            rateBps: computedBps,
            isActive: isActive !== undefined ? !!isActive : true,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: id ? "TAX_RATE_UPDATED" : "TAX_RATE_CREATED",
          entity: "TaxConfig",
          entityId: item.id,
          metadataJson: JSON.stringify({ name, rateBps: computedBps }),
        },
      });

      return item;
    });

    if (!taxItem) {
      return NextResponse.json({ error: "Tax rate not found in organization" }, { status: 404 });
    }

    return NextResponse.json({ ok: true, taxConfig: taxItem });
  } catch (err) {
    return authErrorResponse(err);
  }
}

/**
 * PATCH /api/tax
 * Update GST Policy (pricing mode, GSTIN, scheme, SAC code).
 */
export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const {
      pricingMode,
      gstScheme,
      gstNumber,
      legalEntityName,
      defaultSacCode,
      enableCgstSgstSplit,
      enableIgstForInterstate,
      roundOffTotal,
      serviceChargePct,
      fssaiNumber,
    } = body;

    const cleanGstin = gstNumber === undefined ? undefined : String(gstNumber ?? "").replace(/\s/g, "").toUpperCase() || null;
    const cleanFssai = fssaiNumber === undefined ? undefined : String(fssaiNumber ?? "").replace(/\s/g, "") || null;
    const idError = taxIdError(cleanGstin, cleanFssai);
    if (idError) return NextResponse.json({ error: idError }, { status: 400 });

    const policy = await withRlsTransaction(rlsCtx, async (tx) => {
      const existingConfig = await tx.integrationConfig.findUnique({
        where: { tenantId_provider: { tenantId, provider: TAX_SETTINGS_PROVIDER } },
      });

      let nextPolicy: RestaurantTaxPolicy = { ...DEFAULT_TAX_POLICY };
      if (existingConfig?.configJson) {
        try {
          nextPolicy = { ...DEFAULT_TAX_POLICY, ...JSON.parse(existingConfig.configJson) };
        } catch {
          nextPolicy = { ...DEFAULT_TAX_POLICY };
        }
      }

      if (pricingMode) nextPolicy.pricingMode = pricingMode;
      if (gstScheme) nextPolicy.gstScheme = gstScheme;
      if (cleanGstin !== undefined) nextPolicy.gstNumber = cleanGstin;
      if (legalEntityName !== undefined) nextPolicy.legalEntityName = legalEntityName?.trim() || null;
      if (defaultSacCode) nextPolicy.defaultSacCode = defaultSacCode.trim();
      if (enableCgstSgstSplit !== undefined) nextPolicy.enableCgstSgstSplit = !!enableCgstSgstSplit;
      if (enableIgstForInterstate !== undefined) nextPolicy.enableIgstForInterstate = !!enableIgstForInterstate;
      if (roundOffTotal !== undefined) nextPolicy.roundOffTotal = !!roundOffTotal;

      await tx.integrationConfig.upsert({
        where: { tenantId_provider: { tenantId, provider: TAX_SETTINGS_PROVIDER } },
        create: {
          tenantId,
          provider: TAX_SETTINGS_PROVIDER,
          status: "ACTIVE",
          configJson: JSON.stringify(nextPolicy),
          lastSyncAt: new Date(),
        },
        update: {
          configJson: JSON.stringify(nextPolicy),
          lastSyncAt: new Date(),
        },
      });

      if (cleanGstin !== undefined || cleanFssai !== undefined || serviceChargePct !== undefined) {
        await tx.restaurantSetting.upsert({
          where: { tenantId },
          create: {
            tenantId,
            gstNumber: cleanGstin ?? null,
            fssaiNumber: cleanFssai ?? null,
            serviceChargePct: Number(serviceChargePct) || 0,
          },
          update: {
            ...(cleanGstin !== undefined ? { gstNumber: cleanGstin } : {}),
            ...(cleanFssai !== undefined ? { fssaiNumber: cleanFssai } : {}),
            ...(serviceChargePct !== undefined ? { serviceChargePct: Number(serviceChargePct) || 0 } : {}),
          },
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "TAX_POLICY_UPDATED",
          entity: "RestaurantSetting",
          metadataJson: JSON.stringify(nextPolicy),
        },
      });

      return nextPolicy;
    });

    return NextResponse.json({ ok: true, policy });
  } catch (err) {
    return authErrorResponse(err);
  }
}
