import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";
import { appCache } from "@/lib/cache";
import { taxIdError } from "@/lib/tax-ids";
import { typedAddress } from "@/lib/outlet-address";
import { GST_RATE_ERROR, resolveTenantTaxRates } from "@/lib/money";
import { upsertTenantGstRate } from "@/lib/tax-config";

export const dynamic = "force-dynamic";

function optTrimmed(val: unknown): string | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  const s = String(val).trim();
  return s || null;
}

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
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member",
    };

    const data = await withRlsTransaction(rlsCtx, async (tx) => {
      const [tenant, settings, taxConfigs] = await Promise.all([
        tx.tenant.findUnique({
          where: { id: tenantId },
          select: {
            id: true,
            name: true,
            businessType: true,
            email: true,
            phone: true,
            address: true,
            city: true,
            state: true,
            pincode: true,
            country: true,
            timeZone: true,
            currency: true,
            logoUrl: true,
          },
        }),
        tx.restaurantSetting.findUnique({
          where: { tenantId },
          select: {
            receiptHeader: true,
            receiptFooter: true,
            gstNumber: true,
            fssaiNumber: true,
            serviceChargePct: true,
            enableKOT: true,
            enableTableMgmt: true,
            autoAcceptQROrders: true,
            autoPrintKOT: true,
            autoPrintBill: true,
          },
        }),
        tx.taxConfig.findMany({
          where: { tenantId },
          select: { name: true, rateBps: true, isActive: true },
        }),
      ]);
      return { tenant, settings, taxConfigs };
    });

    if (!data.tenant) {
      return NextResponse.json({ error: "Restaurant not found" }, { status: 404 });
    }

    return NextResponse.json(
      {
        ok: true,
        tenant: data.tenant,
        settings: data.settings,
        totalRateBps: resolveTenantTaxRates(data.taxConfigs).totalBps,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      tenantId: typeof body.tenantId === "string" ? body.tenantId.trim() || undefined : undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    const nextName = body.name === undefined ? undefined : String(body.name ?? "").trim();
    if (nextName !== undefined && !nextName) {
      return NextResponse.json({ error: "Restaurant name cannot be empty" }, { status: 400 });
    }
    const nextBusinessType =
      body.businessType === undefined ? undefined : String(body.businessType ?? "").trim();
    if (nextBusinessType !== undefined && !nextBusinessType) {
      return NextResponse.json({ error: "Business type cannot be empty" }, { status: 400 });
    }
    const nextEmail = body.email === undefined ? undefined : String(body.email ?? "").trim();
    if (nextEmail !== undefined && (!nextEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail))) {
      return NextResponse.json({ error: "Enter a valid business email address" }, { status: 400 });
    }
    const nextPhone = body.phone === undefined ? undefined : String(body.phone ?? "").trim();
    if (nextPhone !== undefined && nextPhone.length < 6) {
      return NextResponse.json({ error: "Enter a valid restaurant phone number" }, { status: 400 });
    }

    const cleanGstin =
      body.gstNumber === undefined
        ? undefined
        : String(body.gstNumber ?? "").replace(/\s/g, "").toUpperCase() || null;
    const cleanFssai =
      body.fssaiNumber === undefined
        ? undefined
        : String(body.fssaiNumber ?? "").replace(/\s/g, "") || null;
    const idError = taxIdError(cleanGstin, cleanFssai);
    if (idError) {
      return NextResponse.json({ error: idError }, { status: 400 });
    }

    let cleanServiceCharge: number | undefined;
    if (body.serviceChargePct !== undefined) {
      const n = Number(body.serviceChargePct);
      if (!Number.isInteger(n) || n < 0 || n > 30) {
        return NextResponse.json(
          { error: "Service charge percentage must be a whole number between 0 and 30" },
          { status: 400 }
        );
      }
      cleanServiceCharge = n;
    }

    const requestedGstPct = body.gstPct !== undefined ? body.gstPct : body.gstRate;

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member",
    };

    const result = await withRlsTransaction(rlsCtx, async (tx) => {
      const before = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { address: true, city: true, name: true },
      });
      if (!before) {
        throw Object.assign(new Error("Restaurant not found"), { statusCode: 404 });
      }

      const tenantUpdate: Record<string, unknown> = {};
      if (nextName !== undefined) tenantUpdate.name = nextName;
      if (nextBusinessType !== undefined) tenantUpdate.businessType = nextBusinessType;
      if (nextEmail !== undefined) tenantUpdate.email = nextEmail;
      if (nextPhone !== undefined) tenantUpdate.phone = nextPhone;
      if (body.address !== undefined) tenantUpdate.address = optTrimmed(body.address);
      if (body.city !== undefined) tenantUpdate.city = optTrimmed(body.city);
      if (body.state !== undefined) tenantUpdate.state = optTrimmed(body.state);
      if (body.pincode !== undefined) tenantUpdate.pincode = optTrimmed(body.pincode);
      if (typeof body.timeZone === "string" && body.timeZone.trim()) {
        tenantUpdate.timeZone = body.timeZone.trim();
      }
      if (typeof body.currency === "string" && body.currency.trim()) {
        tenantUpdate.currency = body.currency.trim().toUpperCase();
      }

      const tenant =
        Object.keys(tenantUpdate).length > 0
          ? await tx.tenant.update({
              where: { id: tenantId },
              data: tenantUpdate,
              select: {
                id: true,
                name: true,
                businessType: true,
                email: true,
                phone: true,
                address: true,
                city: true,
                state: true,
                pincode: true,
                country: true,
                timeZone: true,
                currency: true,
                logoUrl: true,
              },
            })
          : await tx.tenant.findUniqueOrThrow({
              where: { id: tenantId },
              select: {
                id: true,
                name: true,
                businessType: true,
                email: true,
                phone: true,
                address: true,
                city: true,
                state: true,
                pincode: true,
                country: true,
                timeZone: true,
                currency: true,
                logoUrl: true,
              },
            });

      // Keep the primary outlet's bill address/phone synced if it still mirrored the restaurant
      if (body.address !== undefined || body.city !== undefined || nextPhone !== undefined) {
        const primaryOutlet = await tx.outlet.findFirst({
          where: { tenantId },
          orderBy: { createdAt: "asc" },
          select: { id: true, address: true, city: true, phone: true },
        });
        if (primaryOutlet) {
          const outletSync: Record<string, unknown> = {};
          const ownAddr = typedAddress(primaryOutlet.address);
          const ownCity = typedAddress(primaryOutlet.city);
          if (
            body.address !== undefined &&
            (!ownAddr || primaryOutlet.address === before.address)
          ) {
            outletSync.address = optTrimmed(body.address) ?? "";
          }
          if (body.city !== undefined && (!ownCity || primaryOutlet.city === before.city)) {
            outletSync.city = optTrimmed(body.city) ?? "";
          }
          if (nextPhone !== undefined && !primaryOutlet.phone?.trim()) {
            outletSync.phone = nextPhone;
          }
          if (Object.keys(outletSync).length > 0) {
            await tx.outlet.update({ where: { id: primaryOutlet.id }, data: outletSync });
          }
        }
      }

      const settingData: Record<string, unknown> = {};
      if (body.receiptHeader !== undefined) settingData.receiptHeader = optTrimmed(body.receiptHeader);
      if (body.receiptFooter !== undefined) settingData.receiptFooter = optTrimmed(body.receiptFooter);
      if (cleanGstin !== undefined) settingData.gstNumber = cleanGstin;
      if (cleanFssai !== undefined) settingData.fssaiNumber = cleanFssai;
      if (cleanServiceCharge !== undefined) settingData.serviceChargePct = cleanServiceCharge;
      if (body.enableKOT !== undefined) settingData.enableKOT = Boolean(body.enableKOT);
      if (body.enableTableMgmt !== undefined) settingData.enableTableMgmt = Boolean(body.enableTableMgmt);
      if (body.autoAcceptQROrders !== undefined) {
        settingData.autoAcceptQROrders = Boolean(body.autoAcceptQROrders);
      }
      if (body.autoPrintKOT !== undefined) settingData.autoPrintKOT = Boolean(body.autoPrintKOT);
      if (body.autoPrintBill !== undefined) settingData.autoPrintBill = Boolean(body.autoPrintBill);

      const settings = await tx.restaurantSetting.upsert({
        where: { tenantId },
        create: {
          tenantId,
          receiptHeader: (settingData.receiptHeader as string | null | undefined) ?? tenant.name,
          ...settingData,
        },
        update: settingData,
        select: {
          receiptHeader: true,
          receiptFooter: true,
          gstNumber: true,
          fssaiNumber: true,
          serviceChargePct: true,
          enableKOT: true,
          enableTableMgmt: true,
          autoAcceptQROrders: true,
          autoPrintKOT: true,
          autoPrintBill: true,
        },
      });

      let totalRateBps: number | undefined;
      if (requestedGstPct !== undefined) {
        const rateOutcome = await upsertTenantGstRate(tx, {
          tenantId,
          userId,
          gstPct: requestedGstPct,
        });
        if (!rateOutcome) {
          throw Object.assign(new Error(GST_RATE_ERROR), { statusCode: 400 });
        }
        totalRateBps = rateOutcome.totalRateBps;
      } else {
        const taxConfigs = await tx.taxConfig.findMany({
          where: { tenantId },
          select: { name: true, rateBps: true, isActive: true },
        });
        totalRateBps = resolveTenantTaxRates(taxConfigs).totalBps;
      }

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "RESTAURANT_SETTINGS_UPDATED",
          entity: "Tenant",
          entityId: tenantId,
          metadataJson: JSON.stringify({
            updatedTenantFields: Object.keys(tenantUpdate),
            updatedSettingFields: Object.keys(settingData),
          }),
        },
      });

      return { tenant, settings, totalRateBps };
    });

    appCache.delPrefix(`outlets_${tenantId}`);
    appCache.delPrefix("qr_table_");
    return NextResponse.json(
      { ok: true, ...result },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
