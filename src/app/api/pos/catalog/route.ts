import { NextResponse } from "next/server";
import { readPosMenu, toPosItems, toPosTables } from "@/lib/pos-catalog";
import { resolveTenantTaxRates } from "@/lib/money";
import { normalizeValidUpiVpa } from "@/lib/upi";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, requireStaffContext } from "@/lib/server-auth";

/** The dishes, tables, and live restaurant billing settings of an open POS. */
export async function GET() {
  try {
    const { user, membership } = await requireStaffContext({ permission: "pos.view", requireSubscription: true });
    const { tenantId } = membership;
    const outletIds = membership.authorizedOutlets.map((o) => o.id);
    const { menu, tables, tenant, setting, paymentGateway, taxConfigs, outlets } = await withRlsTransaction(
      { userId: user.id, clerkUserId: user.clerkUserId ?? null, tenantId, accessMode: "tenant_member" },
      async (tx) => {
        const [menu, tables, tenant, setting, paymentGateway, taxConfigs, outlets] = await Promise.all([
          readPosMenu(tx, tenantId),
          tx.table.findMany({ where: { tenantId, outletId: { in: outletIds } }, orderBy: { number: "asc" } }),
          tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
          tx.restaurantSetting.findUnique({
            where: { tenantId },
            select: { receiptHeader: true, gstNumber: true, fssaiNumber: true },
          }),
          tx.tenantPaymentGatewayConfig.findUnique({
            where: { tenantId },
            select: { provider: true, isEnabled: true, keyId: true, merchantName: true },
          }),
          tx.taxConfig.findMany({
            where: { tenantId },
            select: { name: true, rateBps: true, isActive: true },
          }),
          tx.outlet.findMany({
            where: { tenantId, id: { in: outletIds }, status: "ACTIVE" },
            select: { id: true, name: true },
            orderBy: { createdAt: "asc" },
          }),
        ]);
        return { menu, tables, tenant, setting, paymentGateway, taxConfigs, outlets };
      }
    );
    const brandSettings = {
      restaurantName: setting?.receiptHeader?.trim() || tenant?.name?.trim() || null,
      gstin: setting?.gstNumber?.trim() || null,
      fssai: setting?.fssaiNumber?.trim() || null,
    };
    const paymentSettings = {
      upiId: paymentGateway?.isEnabled !== false ? normalizeValidUpiVpa(paymentGateway?.keyId) : null,
      merchantName: paymentGateway?.merchantName?.trim() || brandSettings.restaurantName || null,
    };
    const taxRates = resolveTenantTaxRates(taxConfigs);
    return NextResponse.json(
      {
        items: toPosItems(menu),
        tables: toPosTables(tables),
        outlets,
        brandSettings,
        paymentSettings,
        taxRates,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
