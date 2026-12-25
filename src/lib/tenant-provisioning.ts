import type { Prisma } from "@/generated/prisma/client";
import { isPostgreSqlBackend } from "./rls-context";
import { typedAddress } from "./outlet-address";

/**
 * Canonical tenant provisioning service (Phase 1).
 *
 * Every tenant-creation path (paid checkout, authenticated tenant creation,
 * Clerk org lazy-sync / webhook sync, and onboarding Step 1) MUST provision
 * through here so every tenant consistently receives:
 *   - exactly one OWNER membership for the creating user (when known),
 *   - one valid default ACTIVE outlet (never a duplicate),
 *   - one RestaurantSetting row (only created when missing),
 *   - default CGST/SGST TaxConfig rows (only created when the tenant has none),
 *   - optionally one PENDING (non-entitled) Subscription record.
 *
 * Idempotency: re-running against an existing tenant never creates duplicate
 * outlets, settings, tax configs, memberships, or subscriptions, and never
 * overwrites existing tenant/outlet/setting data. Concurrent healing of the
 * SAME tenant is serialized with a transaction-scoped advisory lock (see
 * TENANT_PROVISIONING_LOCK_CLASS_ID below) so the check-then-create sequence
 * below is race-safe even for tables without unique constraints (TaxConfig,
 * Subscription); different tenants proceed independently (a hashtext objid
 * collision would only add brief serialization, never incorrectness).
 *
 * Subscription enforcement: the optional PENDING record is deliberately
 * non-entitled (status PENDING with an already-elapsed period/grace), so it
 * can never satisfy `getEntitlements` / `checkSubscriptionEntitlement`.
 * Paid activation remains exclusively owned by the checkout verification
 * routes, which update/replace this record when payment is verified.
 *
 * RLS: this helper runs inside the caller's transaction and does not change
 * the transaction RLS context. Callers must ensure the active context permits
 * the inserts (e.g. `signup_flow` for a just-created tenant,
 * `webhook_system` for Clerk webhooks, or `tenant_member` as OWNER/admin
 * when healing an existing tenant).
 */

export interface DefaultOutletSpec {
  name?: string | null;
  slug?: string | null;
  address?: string | null;
  city?: string | null;
  phone?: string | null;
}

export interface EnsureTenantDefaultsOptions {
  outlet?: DefaultOutletSpec;
  gstNumber?: string | null;
  receiptHeader?: string | null;
  /** Create a non-entitled PENDING subscription if the tenant has none and the plan exists. */
  ensurePendingSubscription?: boolean;
  /** Plan slug used for the PENDING record. Defaults to "starter". */
  pendingSubscriptionPlanSlug?: string;
}

export interface EnsureTenantDefaultsResult {
  outlet: { id: string; name: string; slug: string; status: string } | null;
  createdOutlet: boolean;
  createdSetting: boolean;
  createdTaxConfigs: boolean;
  pendingSubscription: { id: string; status: string } | null;
  createdPendingSubscription: boolean;
}

/**
 * Advisory-lock class id (first key of the two-int lock form) reserved for
 * tenant provisioning serialization. Stable forever — changing it would only
 * weaken mutual exclusion against in-flight deploys during rollout.
 */
export const TENANT_PROVISIONING_LOCK_CLASS_ID = 1958058;

function sanitizeOutletSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return cleaned || "main-outlet";
}

/**
 * Idempotently ensures an existing tenant has a default outlet, restaurant
 * setting, and default tax configs. Existing rows are always preserved.
 */
export async function ensureTenantDefaults(
  tx: Prisma.TransactionClient,
  tenantId: string,
  opts: EnsureTenantDefaultsOptions = {}
): Promise<EnsureTenantDefaultsResult> {
  const result: EnsureTenantDefaultsResult = {
    outlet: null,
    createdOutlet: false,
    createdSetting: false,
    createdTaxConfigs: false,
    pendingSubscription: null,
    createdPendingSubscription: false,
  };
  if (!tenantId) return result;

  // Serialize concurrent healing for THIS tenant inside the caller's
  // transaction, before any existence checks. pg_advisory_xact_lock is
  // released automatically at COMMIT/ROLLBACK, and its two-int key
  // (fixed class id + hashtext(tenantId) objid, both Prisma-bound parameters
  // — never string-interpolated into SQL) keeps different tenants
  // independent. Non-PostgreSQL backends (local SQLite dev) have no advisory
  // locks and rely on the database's own write serialization.
  if (isPostgreSqlBackend()) {
    await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(${TENANT_PROVISIONING_LOCK_CLASS_ID}, pg_catalog.hashtext(${tenantId}))`;
  }

  // Lazily loaded tenant basics, only needed when creating missing rows.
  let tenantBasics: { name: string; address: string | null; city: string | null; phone: string } | null = null;
  const loadTenantBasics = async () => {
    if (!tenantBasics) {
      tenantBasics = await tx.tenant
        .findUnique({
          where: { id: tenantId },
          select: { name: true, address: true, city: true, phone: true },
        })
        .catch(() => null);
    }
    return tenantBasics;
  };

  // 1. Default outlet: reuse the tenant's earliest outlet when one exists.
  const existingOutlet = await tx.outlet.findFirst({
    where: { tenantId },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, slug: true, status: true },
  });
  if (existingOutlet) {
    result.outlet = existingOutlet;
  } else {
    const tenant = await loadTenantBasics();
    if (tenant) {
      const spec = opts.outlet ?? {};
      const fallbackSlug = `main-outlet-${tenantId.slice(-6)}`;
      const outletName = spec.name?.trim() || `${tenant.name} — Main Outlet`;
      const outletSlug = sanitizeOutletSlug(spec.slug?.trim() || fallbackSlug);
      // createMany (no RETURNING) with an explicit id: plain .create() under
      // signup_flow fails because INSERT...RETURNING also checks the SELECT
      // policy, which has no signup_flow disjunct for Outlet. The explicit id
      // lets callers use the outlet without a follow-up SELECT (also hidden
      // under signup_flow). Healing an EXISTING tenant must run under a
      // tenant_member/webhook context (see callers) so the findFirst above
      // can actually see existing outlets and never duplicates one.
      const outletId = `out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      await tx.outlet.createMany({
        data: [
          {
            id: outletId,
            tenantId,
            name: outletName,
            slug: outletSlug,
            address: typedAddress(spec.address) || typedAddress(tenant.address),
            city: typedAddress(spec.city) || typedAddress(tenant.city),
            phone: spec.phone?.trim() || tenant.phone,
            status: "ACTIVE",
          },
        ],
      });
      result.outlet = { id: outletId, name: outletName, slug: outletSlug, status: "ACTIVE" };
      result.createdOutlet = true;
    }
  }

  // 2. RestaurantSetting: create only when missing (tenantId is unique).
  const existingSetting = await tx.restaurantSetting.findUnique({
    where: { tenantId },
    select: { id: true },
  });
  if (!existingSetting) {
    const tenant = await loadTenantBasics();
    if (tenant) {
      // createMany avoids INSERT...RETURNING SELECT-policy visibility issues
      // under signup_flow (same reasoning as the outlet above).
      await tx.restaurantSetting.createMany({
        data: [
          {
            tenantId,
            receiptHeader: opts.receiptHeader?.trim() || tenant.name,
            gstNumber: opts.gstNumber ?? null,
          },
        ],
      });
      result.createdSetting = true;
    }
  }

  // 3. Default tax configs: only when the tenant has none at all.
  const taxCount = await tx.taxConfig.count({ where: { tenantId } });
  if (taxCount === 0) {
    await tx.taxConfig.createMany({
      data: [
        { tenantId, name: "CGST", rateBps: 900 },
        { tenantId, name: "SGST", rateBps: 900 },
      ],
    });
    result.createdTaxConfigs = true;
  }

  // 4. Optional PENDING subscription record (never entitled, never duplicated).
  if (opts.ensurePendingSubscription) {
    const existingSub = await tx.subscription.findFirst({
      where: { tenantId },
      select: { id: true, status: true },
    });
    if (existingSub) {
      result.pendingSubscription = existingSub;
    } else {
      const planSlug = opts.pendingSubscriptionPlanSlug?.trim() || "starter";
      const plan = await tx.subscriptionPlan
        .findUnique({ where: { slug: planSlug }, select: { id: true, isActive: true } })
        .catch(() => null);
      if (plan && plan.isActive !== false) {
        // Intentionally already-elapsed period + grace: a PENDING record must
        // never satisfy paid-active or grace-period entitlement checks.
        // createMany + explicit id avoids INSERT...RETURNING SELECT-visibility
        // failure under signup_flow (subscription_select has no such disjunct).
        const now = new Date();
        const subscriptionId = `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        await tx.subscription.createMany({
          data: [
            {
              id: subscriptionId,
              tenantId,
              planId: plan.id,
              status: "PENDING",
              billingCycle: "MONTHLY",
              currentPeriodStart: now,
              currentPeriodEnd: now,
              gracePeriodEndsAt: now,
              trialEndsAt: null,
            },
          ],
        });
        result.pendingSubscription = { id: subscriptionId, status: "PENDING" };
        result.createdPendingSubscription = true;
      }
    }
  }

  return result;
}

export interface ProvisionTenantInput {
  /** Explicit tenant id to use when creating (omitted = Prisma cuid). */
  tenantId?: string;
  clerkOrgId?: string | null;
  name: string;
  slug: string;
  businessType: string;
  email: string;
  phone: string;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  country?: string;
  timeZone?: string;
  currency?: string;
  onboardingStep?: number;
  /** When set, an OWNER membership is created if the user has none for this tenant. */
  ownerUserId?: string | null;
  outlet?: DefaultOutletSpec;
  gstNumber?: string | null;
  receiptHeader?: string | null;
  ensurePendingSubscription?: boolean;
  pendingSubscriptionPlanSlug?: string;
}

export interface ProvisionTenantWithDefaultsResult {
  tenant: Awaited<ReturnType<Prisma.TransactionClient["tenant"]["create"]>>;
  createdTenant: boolean;
  outlet: EnsureTenantDefaultsResult["outlet"];
  createdOutlet: boolean;
  pendingSubscription: EnsureTenantDefaultsResult["pendingSubscription"];
  createdPendingSubscription: boolean;
}

/**
 * Creates a tenant (or reuses the tenant matched by id / clerkOrgId) and
 * guarantees its default outlet, setting, tax configs, OWNER membership, and
 * optionally a PENDING subscription — all inside the caller's transaction.
 */
export async function provisionTenantWithDefaults(
  tx: Prisma.TransactionClient,
  input: ProvisionTenantInput
): Promise<ProvisionTenantWithDefaultsResult> {
  let tenant: Awaited<ReturnType<Prisma.TransactionClient["tenant"]["create"]>> | null = null;

  if (input.clerkOrgId) {
    tenant = await tx.tenant.findUnique({ where: { clerkOrgId: input.clerkOrgId } }).catch(() => null);
  }
  if (!tenant && input.tenantId) {
    tenant = await tx.tenant.findUnique({ where: { id: input.tenantId } }).catch(() => null);
  }

  let createdTenant = false;
  if (!tenant) {
    tenant = await tx.tenant.create({
      data: {
        ...(input.tenantId ? { id: input.tenantId } : {}),
        ...(input.clerkOrgId ? { clerkOrgId: input.clerkOrgId } : {}),
        name: input.name,
        slug: input.slug,
        businessType: input.businessType,
        email: input.email,
        phone: input.phone,
        address: input.address ?? null,
        city: input.city ?? null,
        state: input.state ?? null,
        pincode: input.pincode ?? null,
        country: input.country || "IN",
        timeZone: input.timeZone || "Asia/Kolkata",
        currency: input.currency || "INR",
        ...(typeof input.onboardingStep === "number" ? { onboardingStep: input.onboardingStep } : {}),
      },
    });
    createdTenant = true;
  }

  if (input.ownerUserId) {
    const existingMembership = await tx.membership.findFirst({
      where: { userId: input.ownerUserId, tenantId: tenant.id },
      select: { id: true },
    });
    if (!existingMembership) {
      await tx.membership.create({
        data: { userId: input.ownerUserId, tenantId: tenant.id, role: "OWNER" },
      });
    }
  }

  const defaults = await ensureTenantDefaults(tx, tenant.id, {
    outlet: input.outlet,
    gstNumber: input.gstNumber,
    receiptHeader: input.receiptHeader,
    ensurePendingSubscription: input.ensurePendingSubscription,
    pendingSubscriptionPlanSlug: input.pendingSubscriptionPlanSlug,
  });

  return {
    tenant,
    createdTenant,
    outlet: defaults.outlet,
    createdOutlet: defaults.createdOutlet,
    pendingSubscription: defaults.pendingSubscription,
    createdPendingSubscription: defaults.createdPendingSubscription,
  };
}
