export const dynamic = "force-dynamic";
import { getSession, resolveTenantId } from "@/lib/auth";
import { redirect } from "next/navigation";
import POSClient from "@/components/app/POSClient";
import { getEntitlements } from "@/lib/entitlements";
import { pricingPlans } from "@/lib/brand";
import { ensureSeedPlans } from "@/lib/seed";
import { withRlsTransaction } from "@/lib/rls-context";
import { normalizeValidUpiVpa } from "@/lib/upi";
import { resolveTenantTaxRates } from "@/lib/money";
import Link from "next/link";
import { cookies } from "next/headers";

export default async function POSPage(){
  const { userId, clerkUserId, user } = await getSession();
  if(!userId) redirect("/sign-in?next=/app/pos");
  const tenantId = await resolveTenantId(userId);
  if(!tenantId) redirect("/app/onboarding");

  const rlsCtx = {
    userId,
    clerkUserId: clerkUserId ?? null,
    userEmail: user?.email?.toLowerCase() ?? null,
    tenantId,
    accessMode: "tenant_member" as const,
  };

  // Enforce entitlements server-side — do not trust browser, enforce tenant isolation.
  // Mobile navigation latency: tenant, entitlements and (when POS is usable) the whole POS
  // payload are read in ONE tenant-scoped RLS transaction. Each separate withRlsTransaction
  // costs BEGIN + set_config + COMMIT round trips to the database, which dominated the ~2 s
  // route time. The RLS context and every row filter are unchanged.
  const pageData = await withRlsTransaction(rlsCtx, async (tx) => {
    const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
    const ent = await getEntitlements(tenantId, {
      tx,
      userId,
      clerkUserId: clerkUserId ?? null,
    });
    if (!ent.hasActiveSubscription || !tenant || !tenant.onboardingComplete) {
      return { tenant, ent, data: null };
    }
    const outlets = await tx.outlet.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
    const tables = await tx.table.findMany({ where: { tenantId }, orderBy: { number: "asc" } });
    const menuItems = await tx.menuItem.findMany({
      where: { tenantId, isActive: true },
      include: {
        category: true,
        variants: { where: { isActive: true }, orderBy: { pricePaise: "asc" } },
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
    });
    const setting = await tx.restaurantSetting.findUnique({
      where: { tenantId },
      select: { receiptHeader: true, gstNumber: true, fssaiNumber: true },
    });
    const paymentGateway = await tx.tenantPaymentGatewayConfig.findUnique({
      where: { tenantId },
      select: { provider: true, isEnabled: true, keyId: true, merchantName: true },
    });
    const taxConfigs = await tx.taxConfig.findMany({
      where: { tenantId },
      select: { name: true, rateBps: true, isActive: true },
    });
    return { tenant, ent, data: { outlets, tables, menuItems, setting, paymentGateway, taxConfigs } };
  });
  const { tenant, ent } = pageData;

  // If no active subscription on this tenant, render an informative In-App Card instead of an abrupt redirect
  if (!ent.hasActiveSubscription) {
    await ensureSeedPlans({ rlsContext: rlsCtx });
    const [dbPlans, otherActiveMemberships] = await Promise.all([
      withRlsTransaction(rlsCtx, (tx) =>
        tx.subscriptionPlan.findMany({ orderBy: { sortOrder: "asc" } })
      ),
      withRlsTransaction(
        {
          userId,
          clerkUserId: clerkUserId ?? null,
          accessMode: "tenant_discovery",
        },
        (tx) =>
          tx.membership.findMany({
            where: {
              userId,
              tenantId: { not: tenantId },
              tenant: {
                subscriptions: {
                  some: { status: "ACTIVE", currentPeriodEnd: { gte: new Date() } }
                }
              }
            },
            include: {
              tenant: {
                include: {
                  subscriptions: {
                    where: { status: "ACTIVE", currentPeriodEnd: { gte: new Date() } },
                    include: { plan: true }
                  }
                }
              }
            }
          })
      ),
    ]);
    const starterPlan = dbPlans.find((p) => p.slug === "starter");
    const growthPlan = dbPlans.find((p) => p.slug === "growth");
    const starterRupees = starterPlan
      ? Math.round(starterPlan.priceMonthlyPaise / 100)
      : pricingPlans[0].priceMonthly;
    const growthRupees = growthPlan
      ? Math.round(growthPlan.priceMonthlyPaise / 100)
      : pricingPlans[1].priceMonthly;

    return (
      <div className="max-w-3xl mx-auto space-y-6 py-6 text-foreground">
        <div className="rounded-2xl border border-border bg-surface p-8 shadow-sm">
          <div className="inline-flex items-center gap-2 rounded-full border border-warning/30 bg-warning/10 px-3.5 py-1 text-xs font-semibold text-warning mb-4">
            <span className="h-2 w-2 rounded-full bg-warning animate-pulse" /> Subscription Required for POS
          </div>
          <h1 className="text-2xl font-black text-foreground tracking-tight">
            Activate POS Billing for {tenant?.name || "this Organization"}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
            Live billing, KOT generation, and table ordering require an active restaurant plan. Choose a plan below to activate your POS terminal instantly.
          </p>

          {otherActiveMemberships.length > 0 && (
            <div className="mt-6 rounded-2xl border border-success/30 bg-success/12 p-4">
              <div className="text-xs font-bold text-success uppercase tracking-wider">
                Active Organization Available
              </div>
              <p className="text-xs text-foreground mt-1">
                You already have an active subscription for <b>{otherActiveMemberships[0].tenant.name}</b> ({otherActiveMemberships[0].tenant.subscriptions[0]?.plan?.name || "Active"} Plan).
              </p>
              <div className="mt-3">
                <Link
                  href="/app/organization"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-5 py-2 text-xs font-bold text-primary-foreground hover:bg-primary-hover shadow-xs transition"
                >
                  Switch to {otherActiveMemberships[0].tenant.name} →
                </Link>
              </div>
            </div>
          )}

          <div className="mt-6 grid sm:grid-cols-2 gap-4">
            <div className="rounded-2xl border-2 border-primary bg-surface p-5 shadow-xs relative">
              <span className="absolute -top-2.5 right-4 rounded-full bg-primary text-primary-foreground text-[11px] font-bold px-2.5 py-0.5">
                RECOMMENDED
              </span>
              <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Growth Plan</div>
              <div className="text-2xl font-black text-foreground mt-1">₹{growthRupees} <span className="text-xs font-normal text-muted-foreground">/ month + GST</span></div>
              <p className="text-xs text-muted-foreground mt-2">Up to 5 outlets • 25 staff accounts • Inventory • Advanced reports</p>
              <Link
                href="/checkout?plan=growth&cycle=MONTHLY"
                className="mt-4 block w-full rounded-xl bg-primary py-2.5 text-center text-xs font-bold text-primary-foreground hover:bg-primary-hover shadow-xs transition"
              >
                Subscribe to Growth →
              </Link>
            </div>

            <div className="rounded-2xl border border-border bg-surface-secondary p-5 shadow-2xs">
              <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Starter Plan</div>
              <div className="text-2xl font-black text-foreground mt-1">₹{starterRupees} <span className="text-xs font-normal text-muted-foreground">/ month + GST</span></div>
              <p className="text-xs text-muted-foreground mt-2">1 outlet • 5 staff • Core POS billing • Essential reports</p>
              <Link
                href="/checkout?plan=starter&cycle=MONTHLY"
                className="mt-4 block w-full rounded-xl border border-border bg-surface py-2.5 text-center text-xs font-bold text-foreground hover:bg-surface-elevated shadow-2xs transition"
              >
                Subscribe to Starter →
              </Link>
            </div>
          </div>

          {!tenant?.onboardingComplete && (
            <div className="mt-6 pt-6 border-t border-border flex items-center justify-between text-xs text-muted-foreground">
              <span>Setting up your restaurant details?</span>
              <Link href="/app/onboarding" className="font-bold text-primary hover:underline">
                Continue 8-Step Onboarding →
              </Link>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Block POS access if onboarding is incomplete
  if (!tenant || !tenant.onboardingComplete) {
    redirect("/app/onboarding");
  }
  const { outlets, tables, menuItems, setting, paymentGateway, taxConfigs } = pageData.data!;
  const items = menuItems.flatMap((m) => {
    const card = {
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
    };
    // Every size has its own card and price. The id format is read back in POSClient (VARIANT_SEPARATOR).
    return m.variants.length === 0
      ? [card]
      : m.variants.map((v) => ({
          ...card,
          id: `${m.id}::${v.id}`,
          name: `${m.name} (${v.name})`,
          baseName: m.name,
          variantName: v.name,
          pricePaise: v.pricePaise,
        }));
  });
  const tableData = tables.map(t=> ({
    id: t.id,
    number: t.number,
    status: t.status,
    area: t.area,
    currentOrderId: t.currentOrderId,
    orderTotalPaise: t.orderTotalPaise,
    outletId: t.outletId,
  }));
  const outletData = outlets.map(o=> ({ id:o.id, name:o.name }));
  const brandSettings = {
    restaurantName: setting?.receiptHeader?.trim() || tenant.name?.trim() || null,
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
  const cookieStore = await cookies();
  const preferredOutletId = cookieStore.get("restronex_outlet")?.value;
  return (
    <POSClient
      key={tenantId}
      tenantId={tenantId}
      soleOutletId={outlets.length === 1 ? outlets[0].id : null}
      initialItems={items}
      initialTables={tableData}
      initialOutlets={outletData}
      initialBrandSettings={brandSettings}
      initialPaymentSettings={paymentSettings}
      initialTaxRates={initialTaxRates}
      initialSelectedOutletId={preferredOutletId}
    />
  );
}
