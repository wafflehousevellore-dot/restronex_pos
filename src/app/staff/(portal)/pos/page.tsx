export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { withRlsTransaction } from "@/lib/rls-context";
import { requireStaffContext } from "@/lib/server-auth";
import { normalizeValidUpiVpa } from "@/lib/upi";
import { resolveTenantTaxRates } from "@/lib/money";
import POSClient from "@/components/app/POSClient";
import Link from "next/link";
import { AlertCircle, Lock } from "lucide-react";

export const metadata = {
  title: "POS Billing Terminal — RestroNex Staff",
};

export default async function StaffPOSPage() {
  let context;
  try {
    context = await requireStaffContext({
      permission: "pos.view",
      requireSubscription: true,
    });
  } catch (err: any) {
    if (err.status === 402) {
      return (
        <div className="max-w-2xl mx-auto py-12 text-center bg-surface rounded-2xl p-8 border border-border">
          <div className="w-12 h-12 rounded-2xl bg-warning/10 text-warning flex items-center justify-center mx-auto mb-4 shrink-0">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold text-foreground">
            Restaurant Subscription Inactive
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Live POS billing requires an active restaurant subscription. Please notify your restaurant administrator to renew the plan.
          </p>
          <div className="mt-6">
            <Link
              href="/staff/dashboard"
              className="inline-flex items-center justify-center px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-semibold"
            >
              Back to Dashboard
            </Link>
          </div>
        </div>
      );
    }
    if (err.status === 403) {
      return (
        <div className="max-w-md mx-auto py-12 text-center bg-surface rounded-2xl p-8 border border-destructive/30">
          <AlertCircle className="w-10 h-10 text-destructive mx-auto mb-3" />
          <h2 className="text-lg font-bold text-foreground">Access Restricted</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            You do not have permission to access the POS Billing Terminal. Please contact your manager.
          </p>
        </div>
      );
    }
    redirect("/staff/login");
  }

  const { user, membership } = context;
  const tenantId = membership.tenantId;

  // Filter outlets strictly by the staff member's authorized list (fail-closed if empty)
  const authorizedOutletIds = membership.authorizedOutlets.map((o) => o.id);
  const rlsCtx = {
    userId: user.id,
    clerkUserId: user.clerkUserId ?? null,
    userEmail: user.email?.toLowerCase() ?? null,
    tenantId,
    outletId: authorizedOutletIds.length === 1 ? authorizedOutletIds[0] : null,
    accessMode: "tenant_member" as const,
  };

  const { outlets, tables, menuItems, setting, paymentGateway, taxConfigs } = await withRlsTransaction(
    rlsCtx,
    async (tx) => {
      const [outlets, tables, menuItems, setting, paymentGateway, taxConfigs] = await Promise.all([
        tx.outlet.findMany({
          where: { tenantId, status: "ACTIVE", id: { in: authorizedOutletIds } },
          orderBy: { createdAt: "asc" },
        }),
        tx.table.findMany({
          where: { tenantId, outletId: { in: authorizedOutletIds } },
          orderBy: { number: "asc" },
        }),
        tx.menuItem.findMany({
          where: { tenantId, isActive: true },
          include: {
            category: true,
            addonLinks: {
              where: { isActive: true },
              include: {
                addonGroup: {
                  include: {
                    options: {
                      where: { isActive: true },
                      orderBy: { sortOrder: "asc" },
                    },
                  },
                },
              },
              orderBy: { sortOrder: "asc" },
            },
          },
          orderBy: { name: "asc" },
        }),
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
      ]);
      return { outlets, tables, menuItems, setting, paymentGateway, taxConfigs };
    }
  );

  const items = menuItems.map((m) => ({
    id: m.id,
    name: m.name,
    pricePaise: m.pricePaise,
    categoryId: m.categoryId,
    isVeg: m.isVeg,
    imageUrl: m.imageUrl,
    description: m.description,
    isSoldOut: m.isSoldOut,
    category: m.category ? { name: m.category.name } : undefined,
    addonLinks: m.addonLinks,
  }));

  const tableData = tables.map((t) => ({
    id: t.id,
    number: t.number,
    status: t.status,
    area: t.area,
    currentOrderId: t.currentOrderId,
    orderTotalPaise: t.orderTotalPaise,
    outletId: t.outletId,
  }));

  const outletData = outlets.map((o) => ({ id: o.id, name: o.name }));
  const brandSettings = {
    restaurantName: setting?.receiptHeader?.trim() || membership.tenant.name?.trim() || null,
    gstin: setting?.gstNumber?.trim() || null,
    fssai: setting?.fssaiNumber?.trim() || null,
  };
  const paymentSettings = {
    upiId:
      paymentGateway?.isEnabled !== false
        ? normalizeValidUpiVpa(paymentGateway?.keyId)
        : null,
    merchantName: paymentGateway?.merchantName?.trim() || brandSettings.restaurantName || null,
  };

  const initialTaxRates = resolveTenantTaxRates(taxConfigs);

  return (
    <div className="space-y-4">
      {/* No soleOutletId: this page only knows the outlets this person may use, not all of them */}
      <POSClient
        key={tenantId}
        tenantId={tenantId}
        initialItems={items}
        initialTables={tableData}
        initialOutlets={outletData}
        initialBrandSettings={brandSettings}
        initialPaymentSettings={paymentSettings}
        initialTaxRates={initialTaxRates}
      />
    </div>
  );
}

