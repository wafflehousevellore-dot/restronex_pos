import type { Prisma } from "@/generated/prisma/client";
import { offerDiscountPaise } from "@/lib/offers";
import { getOfferPeriod } from "@/lib/timezone";
import { withOptionalRlsTransaction, type RlsContextParams } from "@/lib/rls-context";

export interface CrmRlsOptions {
  tx?: Prisma.TransactionClient;
  rlsContext?: RlsContextParams;
}

export interface CrmCustomerMeta {
  birthday?: string; // YYYY-MM-DD
  anniversary?: string; // YYYY-MM-DD
  tags?: string[];
  notes?: string;
  preferredOutletId?: string;
}

export interface LoyaltyConfig {
  enabled: boolean;
  pointsPerHundredRupees: number; // e.g. 5 = 5 pts per ₹100 spent (5%)
  rupeesPerPoint: number; // e.g. 1 = 1 pt is worth ₹1
  minRedemptionPoints: number; // min points to redeem, e.g. 50
  maxRedemptionPoints: number; // max points redeemable per bill, e.g. 500
  maxDiscountPercentage: number; // max % of bill that can be paid via points, e.g. 30%
  pointsExpiryDays: number; // e.g. 365
  birthdayBonusPoints: number; // e.g. 100
  welcomeBonusPoints: number; // e.g. 50
}

export interface MembershipTier {
  id: string;
  name: string;
  minSpendPaise: number; // e.g. 0, 500000 (₹5k), 1500000 (₹15k), 3500000 (₹35k)
  pointsMultiplier: number; // 1.0, 1.25, 1.5, 2.0
  discountPercent: number; // e.g. 0%, 5%, 10%, 15%
  color: string;
  badge: string;
}

export interface Coupon {
  id: string;
  code: string;
  title: string;
  discountType: "FLAT" | "PERCENT";
  discountValue: number; // ₹100 or 15%
  minOrderValuePaise: number;
  maxDiscountPaise: number;
  validFrom: string; // YYYY-MM-DD at the restaurant (older offers: ISO)
  validUntil: string; // last day the offer works, same form
  usageLimitTotal: number;
  usageLimitPerCustomer: number;
  usedCount: number;
  usesCounted?: boolean; // set once the POS has counted a use
  applicableSegments: string[]; // ["ALL"] or ["VIP", "NEW"]
  outletIds: string[]; // empty means all outlets
  isActive: boolean;
  allowStackingWithLoyalty?: boolean;
}

export interface CrmComplaint {
  id: string;
  feedbackId?: string;
  customerPhone: string;
  customerName: string;
  rating: number;
  comment?: string;
  status: "OPEN" | "IN_PROGRESS" | "RESOLVED";
  assignedStaff?: string;
  resolutionNotes?: string;
  resolvedAt?: string;
  createdAt: string;
}

export interface MarketingCampaign {
  id: string;
  title: string;
  type: "BIRTHDAY" | "WINBACK" | "INACTIVE" | "WELCOME" | "LOYALTY_MILESTONE" | "ANNOUNCEMENT";
  segment: string;
  channel: "WHATSAPP";
  status: "DRAFT" | "SCHEDULED" | "RUNNING" | "COMPLETED" | "FAILED";
  scheduledAt?: string;
  sentAt?: string;
  targetAudienceCount: number;
  deliveredCount: number;
  readCount: number;
  failedCount: number;
  messageTemplate: string;
  couponCode?: string;
  createdAt: string;
}

const DEFAULT_LOYALTY_CONFIG: LoyaltyConfig = {
  enabled: true,
  pointsPerHundredRupees: 5,
  rupeesPerPoint: 1,
  minRedemptionPoints: 50,
  maxRedemptionPoints: 500,
  maxDiscountPercentage: 30,
  pointsExpiryDays: 365,
  birthdayBonusPoints: 100,
  welcomeBonusPoints: 50,
};

const DEFAULT_TIERS: MembershipTier[] = [
  { id: "tier-bronze", name: "Bronze Member", minSpendPaise: 0, pointsMultiplier: 1.0, discountPercent: 0, color: "text-warning bg-warning/10 border-warning/30", badge: "BRONZE" },
  { id: "tier-silver", name: "Silver Gourmet", minSpendPaise: 500000, pointsMultiplier: 1.25, discountPercent: 5, color: "text-muted-foreground bg-surface-secondary border-border", badge: "SILVER" },
  { id: "tier-gold", name: "Gold Connoisseur", minSpendPaise: 1500000, pointsMultiplier: 1.5, discountPercent: 10, color: "text-warning bg-warning/15 border-warning", badge: "GOLD" },
  { id: "tier-platinum", name: "Platinum Royal", minSpendPaise: 3500000, pointsMultiplier: 2.0, discountPercent: 15, color: "text-success bg-success/15 border-success", badge: "PLATINUM" },
];

type SampleTerms = Pick<
  Coupon,
  "code" | "title" | "discountType" | "discountValue" | "minOrderValuePaise" | "maxDiscountPaise" | "usageLimitTotal"
>;

/** Offers every restaurant used to be given without asking. */
const OLD_SAMPLE_OFFERS: Record<string, SampleTerms> = {
  "c-welcome": {
    code: "WELCOME100",
    title: "Welcome Flat ₹100 Off",
    discountType: "FLAT",
    discountValue: 100,
    minOrderValuePaise: 50000,
    maxDiscountPaise: 10000,
    usageLimitTotal: 1000,
  },
  "c-vip20": {
    code: "ROYAL20",
    title: "20% Exclusive Off for VIP Guests",
    discountType: "PERCENT",
    discountValue: 20,
    minOrderValuePaise: 120000,
    maxDiscountPaise: 50000,
    usageLimitTotal: 250,
  },
  "c-winback15": {
    code: "COMEBACK15",
    title: "15% Win-Back Delight",
    discountType: "PERCENT",
    discountValue: 15,
    minOrderValuePaise: 60000,
    maxDiscountPaise: 30000,
    usageLimitTotal: 500,
  },
};

/**
 * Saving any offer used to store the samples too, so drop the ones nobody edited. Counts saved before
 * the POS could use offers were made up, so they start at 0.
 */
function realCoupons(coupons: Coupon[] | undefined): Coupon[] {
  return (coupons || [])
    .filter((c) => {
      const sample = OLD_SAMPLE_OFFERS[c.id];
      return !sample || (Object.keys(sample) as (keyof SampleTerms)[]).some((key) => c[key] !== sample[key]);
    })
    .map((c) => (c.usesCounted ? c : { ...c, usedCount: 0 }));
}

const DEFAULT_CAMPAIGNS: MarketingCampaign[] = [
  {
    id: "camp-welcome",
    title: "First-Timer Welcome & Special Offer",
    type: "WELCOME",
    segment: "NEW",
    channel: "WHATSAPP",
    status: "COMPLETED",
    sentAt: new Date(Date.now() - 2 * 86400000).toISOString(),
    targetAudienceCount: 45,
    deliveredCount: 43,
    readCount: 39,
    failedCount: 2,
    messageTemplate: "Hi {{name}}! Thank you for dining with us at RestroNex. Use code WELCOME100 on your next visit for flat ₹100 off your meal!",
    couponCode: "WELCOME100",
    createdAt: new Date(Date.now() - 5 * 86400000).toISOString(),
  },
  {
    id: "camp-winback",
    title: "We Miss You — 15% Comeback Treat",
    type: "WINBACK",
    segment: "AT_RISK",
    channel: "WHATSAPP",
    status: "COMPLETED",
    sentAt: new Date(Date.now() - 6 * 86400000).toISOString(),
    targetAudienceCount: 28,
    deliveredCount: 27,
    readCount: 22,
    failedCount: 1,
    messageTemplate: "Hey {{name}}, it has been a while! Treat yourself this week with 15% off using code COMEBACK15. Valid until Sunday!",
    couponCode: "COMEBACK15",
    createdAt: new Date(Date.now() - 8 * 86400000).toISOString(),
  },
  {
    id: "camp-bday",
    title: "Birthday Month Special Celebration",
    type: "BIRTHDAY",
    segment: "BIRTHDAY_MONTH",
    channel: "WHATSAPP",
    status: "SCHEDULED",
    scheduledAt: new Date(Date.now() + 2 * 86400000).toISOString(),
    targetAudienceCount: 14,
    deliveredCount: 0,
    readCount: 0,
    failedCount: 0,
    messageTemplate: "Happy Birthday Month, {{name}}! 🎉 Celebrate with us and enjoy a complimentary Chef's Dessert & 100 bonus loyalty points on your bill!",
    createdAt: new Date(Date.now() - 1 * 86400000).toISOString(),
  },
];

// Helper to retrieve IntegrationConfig JSON safely within a transaction-scoped RLS context
async function getIntegrationData<T>(
  tenantId: string,
  provider: string,
  fallback: T,
  options?: CrmRlsOptions
): Promise<T> {
  try {
    return await withOptionalRlsTransaction(
      options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
      async (tx) => {
        const record = await tx.integrationConfig.findUnique({
          where: { tenantId_provider: { tenantId, provider } },
        });
        if (!record || !record.configJson) return fallback;
        return JSON.parse(record.configJson) as T;
      },
      { tx: options?.tx }
    );
  } catch {
    return fallback;
  }
}

// Helper to save IntegrationConfig JSON safely within a transaction-scoped RLS context
async function saveIntegrationData<T>(
  tenantId: string,
  provider: string,
  data: T,
  options?: CrmRlsOptions
): Promise<void> {
  const configJson = JSON.stringify(data);
  await withOptionalRlsTransaction(
    options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
    async (tx) => {
      await tx.integrationConfig.upsert({
        where: { tenantId_provider: { tenantId, provider } },
        create: {
          tenantId,
          provider,
          status: "CONNECTED",
          configJson,
          lastSyncAt: new Date(),
        },
        update: {
          status: "CONNECTED",
          configJson,
          lastSyncAt: new Date(),
        },
      });
    },
    { tx: options?.tx }
  );
}

/**
 * 1. Loyalty Configuration & Engine
 */
export async function getLoyaltyConfig(
  tenantId: string,
  options?: CrmRlsOptions
): Promise<LoyaltyConfig> {
  const config = await getIntegrationData<LoyaltyConfig>(
    tenantId,
    "crm_loyalty_config",
    DEFAULT_LOYALTY_CONFIG,
    options
  );
  return { ...DEFAULT_LOYALTY_CONFIG, ...config };
}

export async function saveLoyaltyConfig(
  tenantId: string,
  updates: Partial<LoyaltyConfig>,
  options?: CrmRlsOptions
): Promise<LoyaltyConfig> {
  return await withOptionalRlsTransaction(
    options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
    async (tx) => {
      const scoped = { tx };
      const current = await getLoyaltyConfig(tenantId, scoped);
      const updated: LoyaltyConfig = { ...current, ...updates };
      await saveIntegrationData(tenantId, "crm_loyalty_config", updated, scoped);
      return updated;
    },
    { tx: options?.tx }
  );
}

/**
 * 2. Membership Tiers & Promotional Offers
 */
export async function getOffersConfig(
  tenantId: string,
  options?: CrmRlsOptions
): Promise<{ membershipTiers: MembershipTier[]; coupons: Coupon[] }> {
  const data = await getIntegrationData<{ membershipTiers: MembershipTier[]; coupons: Coupon[] }>(
    tenantId,
    "crm_offers_coupons",
    { membershipTiers: DEFAULT_TIERS, coupons: [] },
    options
  );
  return {
    membershipTiers: data.membershipTiers?.length ? data.membershipTiers : DEFAULT_TIERS,
    coupons: realCoupons(data.coupons),
  };
}

export async function saveOffersConfig(
  tenantId: string,
  payload: { membershipTiers?: MembershipTier[]; coupons?: Coupon[] },
  options?: CrmRlsOptions
): Promise<{ membershipTiers: MembershipTier[]; coupons: Coupon[] }> {
  return await withOptionalRlsTransaction(
    options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
    async (tx) => {
      const scoped = { tx };
      const current = await getOffersConfig(tenantId, scoped);
      const updated = {
        membershipTiers: payload.membershipTiers || current.membershipTiers,
        coupons: payload.coupons || current.coupons,
      };
      await saveIntegrationData(tenantId, "crm_offers_coupons", updated, scoped);
      return updated;
    },
    { tx: options?.tx }
  );
}

/**
 * Call before reading offers that will be written back in the same transaction, so two tills or an
 * owner's edit cannot overwrite each other. Held until the transaction ends.
 */
export async function lockOffers(tx: Prisma.TransactionClient, tenantId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(${`crm_offers:${tenantId}`}))`;
}

/** Counts one use of an offer. The caller must hold lockOffers. */
export async function countOfferUse(tx: Prisma.TransactionClient, tenantId: string, couponId: string): Promise<void> {
  const { coupons } = await getOffersConfig(tenantId, { tx });
  await saveOffersConfig(
    tenantId,
    { coupons: coupons.map((c) => (c.id === couponId ? { ...c, usedCount: c.usedCount + 1, usesCounted: true } : c)) },
    { tx }
  );
}

/** Whether a customer belongs to one of the groups an offer is limited to. */
async function isInOfferGroup(
  tx: Prisma.TransactionClient,
  tenantId: string,
  phone: string,
  groups: string[]
): Promise<boolean> {
  const customer = await tx.customer.findUnique({ where: { tenantId_phone: { tenantId, phone } } });
  if (!customer || customer.visitCount === 0) return groups.includes("NEW");
  const lastOrder = await tx.order.findFirst({
    where: { tenantId, isPaid: true, OR: [{ customerId: customer.id }, { customerPhone: phone }] },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const group = determineCustomerSegment({
    visitCount: customer.visitCount,
    totalSpentPaise: customer.totalSpentPaise,
    lastOrderAt: lastOrder?.createdAt ?? null,
  });
  // "New" offers are for a first visit, and the form's "At-Risk & Inactive" covers both inactive groups
  if (group === "NEW") return false;
  return groups.includes(group) || (group === "CHURNED" && groups.includes("AT_RISK"));
}

/**
 * 3. Validate Coupon Eligibility at POS / Checkout
 */
export async function validateCouponEligibility(
  tenantId: string,
  code: string,
  orderSubtotalPaise: number,
  customerPhone?: string,
  outletId?: string,
  options?: CrmRlsOptions & { timeZone?: string | null; usesLoyaltyPoints?: boolean }
): Promise<{
  valid: boolean;
  discountPaise: number;
  coupon?: Coupon;
  error?: string;
}> {
  const cleanCode = code.trim().toUpperCase();
  const { coupons } = await getOffersConfig(tenantId, options);
  const coupon = coupons.find((c) => c.code.toUpperCase() === cleanCode);

  if (!coupon) {
    return { valid: false, discountPaise: 0, error: `Invalid promo coupon code "${cleanCode}".` };
  }

  if (!coupon.isActive) {
    return { valid: false, discountPaise: 0, error: `Coupon "${cleanCode}" is currently inactive.` };
  }

  const now = new Date();
  const period = getOfferPeriod(coupon.validFrom, coupon.validUntil, options?.timeZone);
  if (period.start && period.start > now) {
    return { valid: false, discountPaise: 0, error: `Coupon "${cleanCode}" is not yet active.` };
  }

  if (period.end && period.end < now) {
    return { valid: false, discountPaise: 0, error: `Coupon "${cleanCode}" has expired.` };
  }

  if (coupon.outletIds && coupon.outletIds.length > 0 && outletId) {
    if (!coupon.outletIds.includes(outletId)) {
      return { valid: false, discountPaise: 0, error: `Coupon "${cleanCode}" is not valid at this restaurant outlet.` };
    }
  }

  if (orderSubtotalPaise < coupon.minOrderValuePaise) {
    const minRs = Math.round(coupon.minOrderValuePaise / 100);
    return {
      valid: false,
      discountPaise: 0,
      error: `Minimum order subtotal of ₹${minRs} required to apply coupon "${cleanCode}".`,
    };
  }

  if (coupon.usageLimitTotal && coupon.usedCount >= coupon.usageLimitTotal) {
    return { valid: false, discountPaise: 0, error: `Coupon "${cleanCode}" total redemption limit reached.` };
  }

  if (options?.usesLoyaltyPoints && !coupon.allowStackingWithLoyalty) {
    return { valid: false, discountPaise: 0, error: `Coupon "${cleanCode}" cannot be used together with loyalty points.` };
  }

  const groups = (coupon.applicableSegments || []).filter(Boolean);
  if (groups.length > 0 && !groups.includes("ALL")) {
    const phone = customerPhone?.trim();
    if (!phone) {
      return { valid: false, discountPaise: 0, error: `Enter the customer's phone number to use coupon "${cleanCode}".` };
    }
    const allowed = await withOptionalRlsTransaction(
      options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
      (tx) => isInOfferGroup(tx, tenantId, phone, groups),
      { tx: options?.tx }
    );
    if (!allowed) {
      return { valid: false, discountPaise: 0, error: `Coupon "${cleanCode}" is not for this customer.` };
    }
  }

  const discountPaise = offerDiscountPaise(coupon, orderSubtotalPaise);

  return {
    valid: true,
    discountPaise,
    coupon,
  };
}

/**
 * 4. Customer Metadata (Birthday, Anniversary, Tags, Notes, Preferred Outlet)
 */
export async function getCustomerMetaMap(
  tenantId: string,
  options?: CrmRlsOptions
): Promise<Record<string, CrmCustomerMeta>> {
  return await getIntegrationData<Record<string, CrmCustomerMeta>>(
    tenantId,
    "crm_customer_meta",
    {},
    options
  );
}

export async function saveCustomerMeta(
  tenantId: string,
  key: string, // customerId or phone
  meta: Partial<CrmCustomerMeta>,
  options?: CrmRlsOptions
): Promise<void> {
  await withOptionalRlsTransaction(
    options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
    async (tx) => {
      const scoped = { tx };
      const map = await getCustomerMetaMap(tenantId, scoped);
      const current = map[key] || {};
      map[key] = { ...current, ...meta };
      await saveIntegrationData(tenantId, "crm_customer_meta", map, scoped);
    },
    { tx: options?.tx }
  );
}

/**
 * 5. Segmentation & Tier Calculations
 */
export function determineCustomerSegment(customer: {
  visitCount: number;
  totalSpentPaise: number;
  lastOrderAt?: Date | string | null;
  birthday?: string;
}): "VIP" | "REGULAR" | "NEW" | "AT_RISK" | "CHURNED" {
  if (customer.visitCount <= 1) return "NEW";
  if (customer.totalSpentPaise >= 1000000 || customer.visitCount >= 8) return "VIP"; // ₹10,000+ or 8+ visits

  if (customer.lastOrderAt) {
    const diffDays = Math.floor((Date.now() - new Date(customer.lastOrderAt).getTime()) / 86400000);
    if (diffDays > 90) return "CHURNED";
    if (diffDays > 45) return "AT_RISK";
  }

  return "REGULAR";
}

export function determineMembershipTier(totalSpentPaise: number, tiers: MembershipTier[]): MembershipTier {
  const sorted = [...tiers].sort((a, b) => b.minSpendPaise - a.minSpendPaise);
  for (const tier of sorted) {
    if (totalSpentPaise >= tier.minSpendPaise) {
      return tier;
    }
  }
  return sorted[sorted.length - 1] || DEFAULT_TIERS[0];
}

/**
 * 6. Feedback & Detractor Complaints Management
 */
export async function getComplaints(
  tenantId: string,
  options?: CrmRlsOptions
): Promise<CrmComplaint[]> {
  const config = await getIntegrationData<{ complaints: CrmComplaint[] }>(
    tenantId,
    "crm_feedback_config",
    { complaints: [] },
    options
  );
  return config.complaints || [];
}

export async function saveComplaint(
  tenantId: string,
  complaint: CrmComplaint,
  options?: CrmRlsOptions
): Promise<CrmComplaint> {
  return await withOptionalRlsTransaction(
    options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
    async (tx) => {
      const scoped = { tx };
      const complaints = await getComplaints(tenantId, scoped);
      const existingIdx = complaints.findIndex((c) => c.id === complaint.id);
      if (existingIdx >= 0) {
        complaints[existingIdx] = complaint;
      } else {
        complaints.unshift(complaint);
      }
      await saveIntegrationData(tenantId, "crm_feedback_config", { complaints }, scoped);
      return complaint;
    },
    { tx: options?.tx }
  );
}

/**
 * 7. Marketing Campaigns
 */
export async function getCampaigns(
  tenantId: string,
  options?: CrmRlsOptions
): Promise<MarketingCampaign[]> {
  const data = await getIntegrationData<{ campaigns: MarketingCampaign[] }>(
    tenantId,
    "crm_campaigns_roster",
    { campaigns: DEFAULT_CAMPAIGNS },
    options
  );
  return data.campaigns || DEFAULT_CAMPAIGNS;
}

export async function saveCampaign(
  tenantId: string,
  campaign: MarketingCampaign,
  options?: CrmRlsOptions
): Promise<MarketingCampaign> {
  return await withOptionalRlsTransaction(
    options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
    async (tx) => {
      const scoped = { tx };
      const campaigns = await getCampaigns(tenantId, scoped);
      const existingIdx = campaigns.findIndex((c) => c.id === campaign.id);
      if (existingIdx >= 0) {
        campaigns[existingIdx] = campaign;
      } else {
        campaigns.unshift(campaign);
      }
      await saveIntegrationData(tenantId, "crm_campaigns_roster", { campaigns }, scoped);
      return campaign;
    },
    { tx: options?.tx }
  );
}
