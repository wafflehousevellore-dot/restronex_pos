/**
 * Isolated Payment Security & Transaction Integrity Regression Suite
 * Exercises real route handlers in-memory with strict mocked Prisma, Auth, Headers,
 * and external gateway fetches — zero writes or connections to Supabase/Razorpay/PhonePe.
 */
// These amounts are for a RestroNex registered for GST (18% added); test-no-gst-number.ts covers the other case
process.env.NEXT_PUBLIC_PLATFORM_GSTIN = "27AAPFU0939F1ZV";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import Module from "node:module";
import jwt from "jsonwebtoken";
import { NextRequest } from "next/server";

// Configure deterministic isolated test environment BEFORE route imports
process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test_isolated";
process.env.JWT_SECRET = "test-jwt-secret-isolated-32chars!!";
process.env.PAYMENT_ENCRYPTION_KEY = "test-enc-key-isolated-32chars!!";
process.env.RAZORPAY_KEY_ID = "rzp_test_isolated_1234";
process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = "rzp_test_isolated_1234";
process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret_isolated_32chars";
process.env.RAZORPAY_WEBHOOK_SECRET = "rzp_whsec_isolated_test_secret_32";
process.env.PHONEPE_MERCHANT_ID = "PGTESTPAYUAT99";
process.env.PHONEPE_SALT_KEY = "isolated-phonepe-salt-key-1234";
process.env.PHONEPE_SALT_INDEX = "1";
process.env.PHONEPE_ALLOW_UAT = "true";

// Track ANY unhandled async rejections, uncaught exceptions, unexpected console errors, or unmocked Prisma calls
const unexpectedErrors: string[] = [];
process.on("unhandledRejection", (reason) => {
  unexpectedErrors.push(
    `UnhandledRejection: ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`
  );
});
process.on("uncaughtException", (err) => {
  unexpectedErrors.push(`UncaughtException: ${err.stack || err.message}`);
});

const originalConsoleError = console.error.bind(console);
console.error = (...args: any[]) => {
  const joined = args.map((a) => (a instanceof Error ? a.stack || a.message : String(a))).join(" ");
  if (
    /PrismaClient|is not a function|EPERM|ECONNREFUSED|Unexpected Prisma/i.test(joined)
  ) {
    unexpectedErrors.push(`UnexpectedErrorLog: ${joined}`);
  }
  originalConsoleError(...args);
};

// Mutable mock state per test
interface AuthState {
  clerkUserId: string | null;
  orgId: string | null;
  cookies: Record<string, string>;
}

const authState: AuthState = {
  clerkUserId: null,
  orgId: null,
  cookies: {},
};

const mockedRazorpayOrders = new Map<string, any>();

// Mock Next.js headers/cookies, Clerk server SDK, and Razorpay SDK cleanly before loading app modules
const originalLoad = (Module as any)._load;
(Module as any)._load = function patchedLoad(request: string, parent: any, isMain: boolean) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({
        get: (k: string) => (authState.cookies[k] ? { name: k, value: authState.cookies[k] } : undefined),
        set: (k: string, v: string) => {
          authState.cookies[k] = v;
        },
        delete: (k: string) => {
          delete authState.cookies[k];
        },
      }),
      headers: async () => new Headers({ "x-forwarded-proto": "https" }),
    };
  }
  if (request === "@clerk/nextjs/server") {
    return {
      auth: async () => ({ userId: authState.clerkUserId, orgId: authState.orgId }),
      currentUser: async () =>
        authState.clerkUserId
          ? {
              id: authState.clerkUserId,
              emailAddresses: [{ emailAddress: `${authState.clerkUserId}@test.local` }],
              primaryEmailAddress: { emailAddress: `${authState.clerkUserId}@test.local` },
              fullName: `User ${authState.clerkUserId}`,
              imageUrl: null,
            }
          : null,
    };
  }
  if (request === "razorpay") {
    return function MockRazorpay() {
      return {
        orders: {
          create: async (opts: any) => {
            const created = {
              id: "order_created_srv",
              amount: opts.amount,
              currency: opts.currency || "INR",
              receipt: opts.receipt || "rcpt_srv",
              status: "created",
              notes: opts.notes || {},
            };
            mockedRazorpayOrders.set(created.id, created);
            return created;
          },
          fetch: async (orderId: string) => {
            const found = mockedRazorpayOrders.get(orderId);
            if (!found) throw new Error(`Razorpay order not found: ${orderId}`);
            return found;
          },
        },
      };
    };
  }
  return originalLoad.apply(this, arguments);
};

// Sign helpers
function signRazorpayCheckout(orderId: string, paymentId: string, secret = process.env.RAZORPAY_KEY_SECRET!) {
  return crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
}

function signRazorpayWebhook(rawBody: string, secret = process.env.RAZORPAY_WEBHOOK_SECRET!) {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

function signPhonePeCallback(base64Payload: string, saltKey = process.env.PHONEPE_SALT_KEY!, saltIndex = "1") {
  const hash = crypto.createHash("sha256").update(`${base64Payload}${saltKey}`).digest("hex");
  return `${hash}###${saltIndex}`;
}

async function main() {
  // Fault injection flag for verifying atomic $transaction rollback
  let failNextSubscriptionPaymentCreate = false;

  // In-memory store representing isolated DB rows
  const store = {
    users: new Map<string, any>([
      ["user_a", { id: "user_a", clerkId: "clerk_a", email: "clerk_a@test.local", name: "Owner A", isPlatformAdmin: false }],
      ["user_b", { id: "user_b", clerkId: "clerk_b", email: "clerk_b@test.local", name: "Owner B", isPlatformAdmin: false }],
      ["user_c", { id: "user_c", clerkId: "clerk_c", email: "clerk_c@test.local", name: "New User C", isPlatformAdmin: false }],
    ]),
    tenants: new Map<string, any>([
      ["tenant_a", { id: "tenant_a", clerkOrgId: "org_a", name: "Tenant A", slug: "tenant-a", status: "ACTIVE", currency: "INR", onboardingComplete: true }],
      ["tenant_b", { id: "tenant_b", clerkOrgId: "org_b", name: "Tenant B", slug: "tenant-b", status: "ACTIVE", currency: "INR", onboardingComplete: true }],
    ]),
    memberships: [
      { id: "mem_a", userId: "user_a", tenantId: "tenant_a", role: "OWNER", status: "ACTIVE", outletId: null, permissionsJson: "[]", outletMembers: [] },
      { id: "mem_b", userId: "user_b", tenantId: "tenant_b", role: "OWNER", status: "ACTIVE", outletId: null, permissionsJson: "[]", outletMembers: [] },
      { id: "mem_a_cashier_b", userId: "user_a", tenantId: "tenant_b", role: "CASHIER", status: "ACTIVE", outletId: "outlet_b", permissionsJson: "[]", outletMembers: [] },
    ],
    outlets: [
      { id: "outlet_a", tenantId: "tenant_a", name: "Main A", slug: "main-a", status: "ACTIVE", city: "BLR", address: "Addr A", phone: "111" },
      { id: "outlet_b", tenantId: "tenant_b", name: "Main B", slug: "main-b", status: "ACTIVE", city: "BLR", address: "Addr B", phone: "222" },
    ],
    plans: new Map<string, any>([
      ["growth", { id: "plan_growth", slug: "growth", name: "Growth", priceMonthlyPaise: 19900, priceAnnualPaise: 199900, maxOutlets: 5, maxUsers: 25 }],
      ["starter", { id: "plan_starter", slug: "starter", name: "Starter", priceMonthlyPaise: 9900, priceAnnualPaise: 99900, maxOutlets: 1, maxUsers: 5 }],
      ["business", { id: "plan_business", slug: "business", name: "Business", priceMonthlyPaise: 29900, priceAnnualPaise: 299900, maxOutlets: 25, maxUsers: 100 }],
    ]),
    orders: new Map<string, any>(),
    tables: new Map<string, any>([
      ["table_a1", { id: "table_a1", number: "T1", area: "Main", tenantId: "tenant_a", outletId: "outlet_a", qrToken: "tok_table_a1_secret", qrOrderingEnabled: true, status: "AVAILABLE", currentOrderId: null, orderTotalPaise: 0 }],
    ]),
    paymentAttempts: [] as any[],
    payments: [] as any[],
    subscriptionPayments: [] as any[],
    subscriptions: [] as any[],
    webhookEvents: new Map<string, any>(),
    paymentRefunds: [] as any[],
    auditLogs: [] as any[],
    pendingRegistrations: [] as any[],
    gatewayConfigs: new Map<string, any>(),
    printJobs: [] as any[],
    whatsAppLogs: [] as any[],
    whatsAppQueue: [] as any[],
    platformCoupons: new Map<string, any>(),
    invoiceRecords: new Map<string, any>(),
    platformCouponRedemptions: [] as any[],
    rateLimitBuckets: new Map<string, { count: number; resetAt: Date }>(),
  };

  function cloneValue<T>(v: T): T {
    return structuredClone(v);
  }

  function snapshotStore() {
    return {
      tenants: cloneValue(store.tenants),
      memberships: cloneValue(store.memberships),
      outlets: cloneValue(store.outlets),
      orders: cloneValue(store.orders),
      tables: cloneValue(store.tables),
      paymentAttempts: cloneValue(store.paymentAttempts),
      payments: cloneValue(store.payments),
      subscriptionPayments: cloneValue(store.subscriptionPayments),
      subscriptions: cloneValue(store.subscriptions),
      webhookEvents: cloneValue(store.webhookEvents),
      paymentRefunds: cloneValue(store.paymentRefunds),
      auditLogs: cloneValue(store.auditLogs),
      pendingRegistrations: cloneValue(store.pendingRegistrations),
    };
  }

  function restoreStore(snap: ReturnType<typeof snapshotStore>) {
    store.tenants = snap.tenants;
    store.memberships = snap.memberships;
    store.outlets = snap.outlets;
    store.orders = snap.orders;
    store.tables = snap.tables;
    store.paymentAttempts = snap.paymentAttempts;
    store.payments = snap.payments;
    store.subscriptionPayments = snap.subscriptionPayments;
    store.subscriptions = snap.subscriptions;
    store.webhookEvents = snap.webhookEvents;
    store.paymentRefunds = snap.paymentRefunds;
    store.auditLogs = snap.auditLogs;
    store.pendingRegistrations = snap.pendingRegistrations;
  }

  function seedOrder(overrides: Partial<any> = {}) {
    const o = {
      id: "ord_1",
      orderNumber: "ORD-001",
      tenantId: "tenant_a",
      outletId: "outlet_a",
      tableId: "table_a1",
      type: "QR",
      totalPaise: 50000,
      isPaid: false,
      status: "PLACED",
      customerName: "Private Guest Name",
      customerPhone: "9876543210",
      table: store.tables.get("table_a1"),
      tenant: store.tenants.get("tenant_a"),
      ...overrides,
    };
    store.orders.set(o.id, o);
    return o;
  }

  // Strict in-memory Prisma delegates — ANY unmocked model or method throws immediately and fails the test
  const mockDelegates: Record<string, any> = {
    user: {
      findUnique: async ({ where }: any) => {
        if (where?.clerkId) return [...store.users.values()].find((u) => u.clerkId === where.clerkId) || null;
        if (where?.email) return [...store.users.values()].find((u) => u.email === where.email) || null;
        if (where?.id) return store.users.get(where.id) || null;
        return null;
      },
    },
    tenant: {
      findUnique: async ({ where }: any) => {
        if (where?.id) return store.tenants.get(where.id) || null;
        if (where?.clerkOrgId) return [...store.tenants.values()].find((t) => t.clerkOrgId === where.clerkOrgId) || null;
        return null;
      },
      create: async ({ data }: any) => {
        const t = { id: `tenant_${Date.now()}_${store.tenants.size + 1}`, ...data, status: "ACTIVE" };
        store.tenants.set(t.id, t);
        return t;
      },
    },
    membership: {
      findFirst: async ({ where }: any) => {
        const found = store.memberships.find(
          (m) =>
            (!where?.userId || m.userId === where.userId) &&
            (!where?.tenantId || m.tenantId === where.tenantId) &&
            (!where?.status || m.status === where.status) &&
            (!where?.role || m.role === where.role)
        );
        if (!found) return null;
        return {
          ...found,
          tenant: store.tenants.get(found.tenantId),
          outletMembers: found.outletMembers || [],
          staffProfile: null,
        };
      },
      create: async ({ data }: any) => {
        const m = { id: `mem_${store.memberships.length + 1}`, permissionsJson: "[]", outletMembers: [], ...data, status: "ACTIVE" };
        store.memberships.push(m);
        return m;
      },
    },
    outlet: {
      findMany: async ({ where }: any) =>
        store.outlets.filter(
          (o) =>
            (!where?.tenantId || o.tenantId === where.tenantId) &&
            (!where?.status || o.status === where.status) &&
            (!where?.id?.in || where.id.in.includes(o.id))
        ),
      findFirst: async ({ where }: any) =>
        store.outlets.find(
          (o) =>
            (!where?.id || o.id === where.id) &&
            (!where?.tenantId || o.tenantId === where.tenantId) &&
            (!where?.status || o.status === where.status)
        ) || null,
      findUnique: async ({ where }: any) =>
        store.outlets.find((o) => o.id === where.id) || null,
      createMany: async ({ data }: any) => {
        const items = Array.isArray(data) ? data : [data];
        for (const item of items) {
          store.outlets.push({
            id: item.id || `out_${store.outlets.length + 1}`,
            ...item,
          });
        }
        return { count: items.length };
      },
    },
    subscriptionPlan: {
      findMany: async () => [...store.plans.values()],
      findUnique: async ({ where }: any) => store.plans.get(where.slug) || null,
      count: async () => store.plans.size,
      create: async ({ data }: any) => {
        const existing = store.plans.get(data.slug);
        if (existing) return existing;
        const created = { id: `plan_${data.slug}`, ...data };
        store.plans.set(data.slug, created);
        return created;
      },
      upsert: async ({ where, create }: any) => {
        const existing = store.plans.get(where.slug);
        if (existing) return existing;
        const created = { id: `plan_${create.slug}`, ...create };
        store.plans.set(create.slug, created);
        return created;
      },
      update: async ({ where, data }: any) => {
        const existing = where.slug
          ? store.plans.get(where.slug)
          : [...store.plans.values()].find((pl) => pl.id === where.id);
        if (existing) Object.assign(existing, data);
        return existing;
      },
      deleteMany: async () => ({ count: 0 }),
    },
    tenantPaymentGatewayConfig: {
      findUnique: async ({ where }: any) => store.gatewayConfigs.get(where.tenantId) || null,
    },
    order: {
      findUnique: async ({ where, select }: any) => {
        const o = store.orders.get(where.id);
        if (!o) return null;
        const full = {
          ...o,
          table: o.tableId ? store.tables.get(o.tableId) : null,
          outlet: store.outlets.find((out) => out.id === o.outletId) || null,
          tenant: store.tenants.get(o.tenantId) || null,
          items: [],
          payments: store.payments.filter((p) => p.orderId === o.id),
        };
        if (!select) return full;
        const projected: Record<string, any> = {};
        for (const [key, val] of Object.entries(select)) {
          if (val) projected[key] = (full as any)[key];
        }
        return projected;
      },
      findUniqueOrThrow: async ({ where }: any) => {
        const o = store.orders.get(where.id);
        if (!o) throw new Error("Order not found");
        return o;
      },
      findFirst: async ({ where }: any) =>
        [...store.orders.values()].find(
          (o) =>
            (!where?.tenantId || o.tenantId === where.tenantId) &&
            (!where?.idempotencyKey || o.idempotencyKey === where.idempotencyKey)
        ) || null,
      create: async ({ data }: any) => {
        const o = { id: `ord_${store.orders.size + 1}`, ...data };
        store.orders.set(o.id, o);
        return o;
      },
      update: async ({ where, data }: any) => {
        const o = store.orders.get(where.id);
        if (!o) throw new Error("Order not found");
        Object.assign(o, data);
        return o;
      },
      updateMany: async ({ where, data }: any) => {
        const o = store.orders.get(where.id);
        if (!o || (where.tenantId && o.tenantId !== where.tenantId) || (where.isPaid !== undefined && o.isPaid !== where.isPaid)) {
          return { count: 0 };
        }
        Object.assign(o, data);
        return { count: 1 };
      },
    },
    orderItem: { create: async ({ data }: any) => ({ id: `oi_${Date.now()}`, ...data }) },
    orderItemAddon: { createMany: async () => ({ count: 0 }) },
    kitchenTicket: { create: async ({ data }: any) => ({ id: `kt_${Date.now()}`, ...data }) },
    printJob: {
      findUnique: async () => null,
      create: async ({ data }: any) => {
        const pj = { id: `pj_${store.printJobs.length + 1}`, ...data };
        store.printJobs.push(pj);
        return pj;
      },
      createManyAndReturn: async ({ data }: any) =>
        data.map((row: any) => {
          const pj = { id: `pj_${store.printJobs.length + 1}`, ...row };
          store.printJobs.push(pj);
          return pj;
        }),
      update: async ({ where, data }: any) => {
        const pj = store.printJobs.find((x) => x.id === where.id);
        if (pj) Object.assign(pj, data);
        return pj || { id: where.id, ...data };
      },
    },
    taxConfig: {
      findMany: async () => [{ rateBps: 900 }, { rateBps: 900 }],
      count: async () => 2,
      createMany: async () => ({ count: 2 }),
    },
    restaurantSetting: {
      create: async ({ data }: any) => data,
      createMany: async ({ data }: any) => ({ count: Array.isArray(data) ? data.length : 1 }),
      findUnique: async () => null,
    },
    menuCategory: { findMany: async () => [] },
    menuItem: {
      findMany: async ({ where }: any) =>
        where?.id?.in?.map((id: string) => ({
          id,
          name: "Test Dosa",
          pricePaise: 25000,
          isActive: true,
          isSoldOut: false,
          addonLinks: [],
        })) || [],
    },
    table: {
      findFirst: async ({ where }: any) => {
        const t = [...store.tables.values()].find((x) => !where?.qrToken || x.qrToken === where.qrToken);
        if (!t) return null;
        return {
          ...t,
          outlet: store.outlets.find((o) => o.id === t.outletId),
          tenant: store.tenants.get(t.tenantId),
        };
      },
      update: async ({ where, data }: any) => {
        const t = store.tables.get(where.id);
        if (t) Object.assign(t, data);
        return t;
      },
      updateMany: async ({ where, data }: any) => {
        const t = store.tables.get(where.id);
        if (!t || (where.tenantId && t.tenantId !== where.tenantId)) return { count: 0 };
        Object.assign(t, data);
        return { count: 1 };
      },
    },
    paymentAttempt: {
      findFirst: async ({ where }: any) => {
        const att = store.paymentAttempts.find(
          (a) =>
            (!where?.id || a.id === where.id) &&
            (!where?.orderId || a.orderId === where.orderId) &&
            (!where?.tenantId || a.tenantId === where.tenantId) &&
            (!where?.outletId || a.outletId === where.outletId) &&
            (!where?.razorpayOrderId || a.razorpayOrderId === where.razorpayOrderId) &&
            (!where?.gatewayType ||
              (typeof where.gatewayType === "string"
                ? a.gatewayType === where.gatewayType
                : where.gatewayType.in.includes(a.gatewayType)))
        );
        if (!att) return null;
        const o = store.orders.get(att.orderId);
        return {
          ...att,
          order: o ? { ...o, table: o.tableId ? store.tables.get(o.tableId) : null, tenant: store.tenants.get(o.tenantId) } : null,
        };
      },
      update: async ({ where, data }: any) => {
        const a = store.paymentAttempts.find((x) => x.id === where.id);
        if (a) Object.assign(a, data);
        return a;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const a of store.paymentAttempts) {
          if ((!where?.razorpayOrderId || a.razorpayOrderId === where.razorpayOrderId) && (!where?.orderId || a.orderId === where.orderId)) {
            Object.assign(a, data);
            count += 1;
          }
        }
        return { count };
      },
    },
    payment: {
      findFirst: async ({ where }: any) =>
        store.payments.find(
          (x) =>
            (!where?.razorpayPaymentId || x.razorpayPaymentId === where.razorpayPaymentId) &&
            (!where?.orderId || x.orderId === where.orderId) &&
            (!where?.reference || x.reference === where.reference) &&
            (!where?.status || x.status === where.status)
        ) || null,
      create: async ({ data }: any) => {
        const pay = { id: `pay_${store.payments.length + 1}`, refundedPaise: 0, ...data };
        store.payments.push(pay);
        return pay;
      },
      update: async ({ where, data }: any) => {
        const pay = store.payments.find((x) => x.id === where.id);
        if (pay) Object.assign(pay, data);
        return pay;
      },
    },
    paymentRefund: {
      findFirst: async ({ where }: any) =>
        store.paymentRefunds.find((r) => !where?.razorpayRefundId || r.razorpayRefundId === where.razorpayRefundId) || null,
      create: async ({ data }: any) => {
        const r = { id: `ref_${store.paymentRefunds.length + 1}`, ...data };
        store.paymentRefunds.push(r);
        return r;
      },
      findMany: async ({ where }: any) =>
        store.paymentRefunds.filter((r) => (!where?.paymentId || r.paymentId === where.paymentId) && (!where?.status || r.status === where.status)),
    },
    subscriptionPayment: {
      findFirst: async ({ where }: any) =>
        store.subscriptionPayments.find((sp) => {
          const matchesOr =
            !where?.OR ||
            where.OR.some(
              (cond: any) =>
                (cond.providerPaymentId && sp.providerPaymentId === cond.providerPaymentId) ||
                (cond.razorpayPaymentId && sp.razorpayPaymentId === cond.razorpayPaymentId) ||
                (cond.razorpayOrderId && sp.razorpayOrderId === cond.razorpayOrderId)
            );
          const matchesStatus = !where?.status || sp.status === where.status;
          const matchesProvider = !where?.providerPaymentId || sp.providerPaymentId === where.providerPaymentId;
          return matchesOr && matchesStatus && matchesProvider;
        }) || null,
      create: async ({ data }: any) => {
        if (failNextSubscriptionPaymentCreate) {
          failNextSubscriptionPaymentCreate = false;
          throw new Error("Simulated mid-transaction DB failure");
        }
        const sp = { id: `subpay_${store.subscriptionPayments.length + 1}`, ...data };
        store.subscriptionPayments.push(sp);
        return sp;
      },
      update: async ({ where, data }: any) => {
        const sp = store.subscriptionPayments.find((x) => x.id === where.id);
        if (sp) Object.assign(sp, data);
        return sp;
      },
    },
    subscription: {
      findMany: async ({ where }: any = {}) =>
        store.subscriptions.filter(
          (s) => (!where?.tenantId || s.tenantId === where.tenantId) && (!where?.planId || s.planId === where.planId)
        ),
      findFirst: async ({ where }: any) =>
        store.subscriptions.find(
          (s) =>
            (!where?.tenantId || s.tenantId === where.tenantId) &&
            (!where?.planId || s.planId === where.planId) &&
            (!where?.status || s.status === where.status)
        ) || null,
      create: async ({ data }: any) => {
        const s = { id: `sub_${store.subscriptions.length + 1}`, ...data };
        store.subscriptions.push(s);
        return s;
      },
      update: async ({ where, data }: any) => {
        const s = store.subscriptions.find((x) => x.id === where.id);
        if (s) Object.assign(s, data);
        return s;
      },
      updateMany: async () => ({ count: 0 }),
    },
    tenantDeletionReview: { updateMany: async () => ({ count: 0 }) },
    webhookEvent: {
      findUnique: async ({ where }: any) => store.webhookEvents.get(where.eventId) || null,
      create: async ({ data }: any) => {
        if (store.webhookEvents.has(data.eventId)) {
          const err: any = new Error("Unique constraint");
          err.code = "P2002";
          throw err;
        }
        const ev = { id: `wh_${store.webhookEvents.size + 1}`, ...data };
        store.webhookEvents.set(data.eventId, ev);
        return ev;
      },
      update: async ({ where, data }: any) => {
        for (const ev of store.webhookEvents.values()) {
          if (ev.id === where.id) {
            Object.assign(ev, data);
            return ev;
          }
        }
        return null;
      },
    },
    pendingRegistration: {
      findFirst: async () => null,
      findUnique: async () => null,
      update: async ({ where, data }: any) => ({ id: where.id, ...data }),
    },
    auditLog: {
      create: async ({ data }: any) => {
        store.auditLogs.push(data);
        return data;
      },
    },
    printerDevice: { findMany: async () => [] },
    outletWhatsAppConfig: { findMany: async () => [] },
    whatsAppDeliveryLog: {
      create: async ({ data }: any) => {
        const log = { id: `walog_${store.whatsAppLogs.length + 1}`, ...data };
        store.whatsAppLogs.push(log);
        return log;
      },
    },
    whatsAppMessageQueue: {
      findUnique: async () => null,
      create: async ({ data }: any) => {
        const q = { id: `waq_${store.whatsAppQueue.length + 1}`, ...data };
        store.whatsAppQueue.push(q);
        return q;
      },
      update: async ({ where, data }: any) => ({ id: where.id, ...data }),
    },
    customerConsent: { findUnique: async () => null },
    invoiceRecord: {
      findUnique: async ({ where }: any) => store.invoiceRecords.get(where?.orderId) || null,
      findFirst: async () => null,
      create: async ({ data }: any) => {
        // One bill per order: a second invoice for the same payment is a fault
        if (store.invoiceRecords.has(data.orderId)) throw new Error(`Second invoice for ${data.orderId}`);
        store.invoiceRecords.set(data.orderId, data);
        return data;
      },
    },
    platformCoupon: {
      findUnique: async ({ where }: any) =>
        (where?.code ? store.platformCoupons.get(String(where.code).toUpperCase()) : null) || null,
      update: async ({ where, data }: any) => {
        for (const c of store.platformCoupons.values()) {
          if (c.id === where.id) {
            if (data?.redeemedCount?.increment) {
              c.redeemedCount = (c.redeemedCount || 0) + data.redeemedCount.increment;
            }
            return c;
          }
        }
        return null;
      },
    },
    platformCouponRedemption: {
      count: async ({ where }: any) =>
        store.platformCouponRedemptions.filter(
          (r) =>
            (!where?.couponId || r.couponId === where.couponId) &&
            (!where?.tenantId || r.tenantId === where.tenantId)
        ).length,
      findUnique: async ({ where }: any) => {
        const comp = where?.couponId_razorpayOrderId;
        if (!comp) return null;
        return (
          store.platformCouponRedemptions.find(
            (r) => r.couponId === comp.couponId && r.razorpayOrderId === comp.razorpayOrderId
          ) || null
        );
      },
      create: async ({ data }: any) => {
        const rec = { id: `credem_${store.platformCouponRedemptions.length + 1}`, ...data };
        store.platformCouponRedemptions.push(rec);
        return rec;
      },
    },
  };

  let strictPrisma: any;
  const makeProxy = (inTx: boolean): any =>
    new Proxy(mockDelegates, {
      get(target, prop) {
        if (prop === "then" || typeof prop === "symbol") return undefined;
        if (prop === "$transaction") {
          return async (cb: any) => {
            if (inTx) {
              const errMsg = "NestedPrismaTransactionError: nested $transaction forbidden";
              unexpectedErrors.push(errMsg);
              throw new Error(errMsg);
            }
            const snap = snapshotStore();
            try {
              return await cb(makeProxy(true));
            } catch (err) {
              restoreStore(snap);
              throw err;
            }
          };
        }
        if (inTx && prop === "$executeRaw") {
          return async (strings: TemplateStringsArray) => {
            const sqlText = Array.isArray(strings) ? strings.join("") : String(strings);
            if (
              !sqlText.includes("pg_catalog.set_config") &&
              !sqlText.includes("pg_catalog.pg_advisory_xact_lock")
            ) {
              const errMsg = `Unexpected raw SQL inside tx: ${sqlText}`;
              unexpectedErrors.push(errMsg);
              throw new Error(errMsg);
            }
            return 1;
          };
        }
        if (prop === "$queryRaw") {
          return async (strings: TemplateStringsArray, ...values: any[]) => {
            const sqlText = Array.isArray(strings) ? strings.join("") : String(strings);
            if (sqlText.includes("security.rate_limit_bucket")) {
              const bucketKey = String(values[0] ?? "");
              const windowSeconds = Math.max(1, Number(values[1] ?? 60));
              const nowMs = Date.now();
              const existing = store.rateLimitBuckets.get(bucketKey);
              if (!existing || existing.resetAt.getTime() <= nowMs) {
                const fresh = { count: 1, resetAt: new Date(nowMs + windowSeconds * 1000) };
                store.rateLimitBuckets.set(bucketKey, fresh);
                return [fresh];
              }
              existing.count += 1;
              return [{ count: existing.count, resetAt: existing.resetAt }];
            }
            // Locking one order: the mock runs a transaction in one go, so there is nothing to wait for
            if (inTx && /^SELECT id FROM "Order" WHERE id =\s+FOR UPDATE$/.test(sqlText.trim())) {
              return store.orders.has(values[0]) ? [{ id: values[0] }] : [];
            }
            if (inTx && sqlText.includes("get_public_qr_gateway_summary")) {
              const tenantId = values[0];
              const cfg = store.gatewayConfigs.get(tenantId);
              return cfg
                ? [
                    {
                      provider: cfg.provider || "RAZORPAY",
                      isEnabled: Boolean(cfg.isEnabled),
                      keyId: cfg.keyId || null,
                      merchantName: cfg.merchantName || null,
                      cashEnabled: cfg.cashEnabled ?? true,
                      cardTerminalEnabled: cfg.cardTerminalEnabled ?? true,
                      upiManualEnabled: cfg.upiManualEnabled ?? true,
                    },
                  ]
                : [];
            }
            const errMsg = `Unexpected raw SQL query inside mock (${inTx ? "tx" : "root"}): ${sqlText}`;
            unexpectedErrors.push(errMsg);
            throw new Error(errMsg);
          };
        }
        const key = String(prop);
        const delegate = target[key];
        if (!delegate) {
          const errMsg = `Unexpected Prisma model call: prisma.${key}`;
          unexpectedErrors.push(errMsg);
          throw new Error(errMsg);
        }
        return new Proxy(delegate, {
          get(dTarget, method) {
            if (typeof method === "symbol") return undefined;
            const methodName = String(method);
            if (typeof dTarget[methodName] !== "function") {
              const errMsg = `Unexpected Prisma method call: prisma.${key}.${methodName}`;
              unexpectedErrors.push(errMsg);
              throw new Error(errMsg);
            }
            return dTarget[methodName];
          },
        });
      },
    });
  strictPrisma = makeProxy(false);

  // Inject strict mocked Prisma BEFORE importing src/lib/db or any route handlers
  (globalThis as any).prisma = strictPrisma;

  const {
    verifyWebhookSignature,
    verifyPaymentSignature,
    verifyOrderPaymentViaRazorpayApi,
  } = await import("../src/lib/razorpay");
  const { getPhonePeConfig, verifyPhonePeWebhook } = await import("../src/lib/phonepe");
  const { resolveTenantGateway } = await import("../src/lib/tenant-gateway");
  const { encryptSecret } = await import("../src/lib/encryption");
  const { calcCheckoutTotals, resolveCouponDiscount } = await import("../src/lib/checkout");
  const { POST: paymentsVerifyPOST } = await import("../src/app/api/payments/verify/route");
  const { POST: razorpayWebhookPOST } = await import("../src/app/api/webhooks/razorpay/route");
  const { POST: phonepeWebhookPOST } = await import("../src/app/api/webhooks/phonepe/route");
  const { GET: checkStatusGET } = await import("../src/app/api/checkout/check-status/route");
  const { POST: checkoutVerifyPOST } = await import("../src/app/api/checkout/verify/route");
  const { POST: createOrderPOST } = await import("../src/app/api/create-order/route");
  const { POST: verifyPaymentDemoPOST } = await import("../src/app/api/verify-payment/route");
  const { GET: qrGET, POST: qrPOST, PATCH: qrPATCH } = await import("../src/app/api/qr/[token]/route");

  // Helper to sign in as an isolated test user via RestroNex JWT session cookie
  function signInAs(userId: "user_a" | "user_b" | "user_c" | null, activeTenantId?: string) {
    if (!userId) {
      delete authState.cookies["restronex_session"];
      delete authState.cookies["restronex_org"];
      authState.clerkUserId = null;
      authState.orgId = null;
      return;
    }
    const tenantId = activeTenantId ?? (userId === "user_a" ? "tenant_a" : userId === "user_b" ? "tenant_b" : "");
    authState.clerkUserId = `clerk_${userId.replace("user_", "")}`;
    authState.orgId = tenantId === "tenant_a" ? "org_a" : tenantId === "tenant_b" ? "org_b" : null;
    authState.cookies["restronex_session"] = jwt.sign(
      { sub: userId, email: `${userId}@test.local`, name: userId, isPlatformAdmin: false },
      process.env.JWT_SECRET!,
      { expiresIn: "1h" }
    );
    if (tenantId) {
      authState.cookies["restronex_org"] = tenantId;
    } else {
      delete authState.cookies["restronex_org"];
    }
  }

  // Fetch mock controller for Razorpay API
  let mockRazorpayOrderResp: any = { id: "order_mock", amount: 50000, currency: "INR", status: "paid", notes: {} };
  let mockRazorpayPaymentResp: any = { id: "pay_mock", order_id: "order_mock", amount: 50000, currency: "INR", status: "captured" };
  let mockRazorpayPaymentsList: any = { items: [] };

  (globalThis as any).fetch = async (url: string | URL) => {
    const u = String(url);
    if (u.includes("/v1/payments/")) {
      return new Response(JSON.stringify(mockRazorpayPaymentResp), { status: 200 });
    }
    if (u.endsWith("/payments")) {
      return new Response(JSON.stringify(mockRazorpayPaymentsList), { status: 200 });
    }
    if (u.includes("/v1/orders/")) {
      return new Response(JSON.stringify(mockRazorpayOrderResp), { status: 200 });
    }
    if (u.endsWith("/v1/orders")) {
      return new Response(JSON.stringify({ id: "order_created_srv", amount: 23482, currency: "INR", receipt: "rcpt_srv" }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: "unexpected fetch" }), { status: 500 });
  };

  // Helper to reset per-test transient collections
  function resetState() {
    signInAs(null);
    failNextSubscriptionPaymentCreate = false;
    store.orders.clear();
    store.paymentAttempts.length = 0;
    store.payments.length = 0;
    store.subscriptionPayments.length = 0;
    store.subscriptions.length = 0;
    store.webhookEvents.clear();
    store.paymentRefunds.length = 0;
    store.gatewayConfigs.clear();
    store.tables.set("table_a1", { id: "table_a1", number: "T1", area: "Main", tenantId: "tenant_a", outletId: "outlet_a", qrToken: "tok_table_a1_secret", qrOrderingEnabled: true, status: "AVAILABLE", currentOrderId: null, orderTotalPaise: 0 });
  }

  // --- TEST 1: Unit checks for Razorpay, PhonePe & Coupons ---
  // 1a. Reject hardcoded fallback webhook secrets
  const dummyBody = JSON.stringify({ event: "payment.captured" });
  assert.equal(verifyWebhookSignature(dummyBody, signRazorpayWebhook(dummyBody, "Restronex@2026")), false, "Hardcoded fallback secret must fail");
  assert.equal(verifyWebhookSignature(dummyBody, signRazorpayWebhook(dummyBody)), true, "Configured webhook secret must verify");

  // 1b. PhonePe & Razorpay cross-tenant env fallbacks removed when tenant is unconfigured
  await assert.rejects(() => getPhonePeConfig("tenant_a"), /not configured/i, "PhonePe must fail for unconfigured tenant even if env vars exist");
  const unconfiguredGw = await resolveTenantGateway("tenant_a");
  assert.equal(unconfiguredGw.mode, "OFFLINE_ONLY", "Unconfigured tenant must never fall back to platform Razorpay keys");
  assert.equal(unconfiguredGw.keyId, null, "Unconfigured tenant must not receive platform Razorpay keyId");
  const savedMid = process.env.PHONEPE_MERCHANT_ID;
  const savedSalt = process.env.PHONEPE_SALT_KEY;
  delete process.env.PHONEPE_MERCHANT_ID;
  delete process.env.PHONEPE_SALT_KEY;
  await assert.rejects(() => getPhonePeConfig("tenant_a"), /not configured/i, "PhonePe must fail when unconfigured");
  process.env.PHONEPE_MERCHANT_ID = savedMid;
  process.env.PHONEPE_SALT_KEY = savedSalt;

  // 1c. PhonePe X-VERIFY checksum
  const ppPayload = Buffer.from(JSON.stringify({ success: true })).toString("base64");
  assert.equal(verifyPhonePeWebhook({ base64Response: ppPayload, xVerifyHeader: signPhonePeCallback(ppPayload), saltKey: process.env.PHONEPE_SALT_KEY!, saltIndex: "1" }), true);
  assert.equal(verifyPhonePeWebhook({ base64Response: ppPayload, xVerifyHeader: "bad###1", saltKey: process.env.PHONEPE_SALT_KEY!, saltIndex: "1" }), false);
  assert.equal(verifyPhonePeWebhook({ base64Response: ppPayload, xVerifyHeader: signPhonePeCallback(ppPayload, process.env.PHONEPE_SALT_KEY!, "2"), saltKey: process.env.PHONEPE_SALT_KEY!, saltIndex: "1" }), false);

  // 1d. ₹1/₹2/FREE bypass coupons removed; valid promos preserved
  for (const bypassCode of ["PAY1", "RS1", "TEST1", "FREE", "100%", "100OFF", "PAY2"]) {
    const d = resolveCouponDiscount(bypassCode, 19900);
    assert.equal(d.discountPaise, 0, `Bypass coupon ${bypassCode} must be rejected`);
  }
  assert.equal(resolveCouponDiscount("WELCOME10", 19900).discountPaise, 1990);
  assert.equal(resolveCouponDiscount("FLAT50", 19900).discountPaise, 5000);
  assert.equal(resolveCouponDiscount("CHEF20", 19900).discountPaise, 3980);

  // --- TEST 2: /api/payments/verify (Unauthenticated, mock_verified, Ownership, Amount, Currency, Valid, Replay) ---
  resetState();
  store.gatewayConfigs.set("tenant_a", {
    tenantId: "tenant_a",
    provider: "RAZORPAY",
    isEnabled: true,
    keyId: process.env.RAZORPAY_KEY_ID!,
    keySecretEncrypted: encryptSecret(process.env.RAZORPAY_KEY_SECRET!),
    webhookSecretEncrypted: null,
    merchantName: "Tenant A",
    autoCapture: true,
    cashEnabled: true,
    cardTerminalEnabled: true,
    upiManualEnabled: true,
  });
  seedOrder({ id: "ord_t1", tenantId: "tenant_a", outletId: "outlet_a", totalPaise: 50000 });
  store.paymentAttempts.push({ id: "att_1", orderId: "ord_t1", tenantId: "tenant_a", outletId: "outlet_a", razorpayOrderId: "order_rzp_1", amountPaise: 50000, gatewayType: "DIRECT_RAZORPAY" });

  // 2a. Unauthenticated -> 401
  let res: Response = await paymentsVerifyPOST(new NextRequest("http://localhost/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ orderId: "ord_t1", razorpay_order_id: "order_rzp_1", razorpay_payment_id: "pay_1", razorpay_signature: "a".repeat(64) }),
  }));
  assert.equal(res.status, 401, "Unauthenticated payment verification must return 401");

  // 2b. Incorrect tenant ownership (User B -> Tenant A) -> 403
  signInAs("user_b");
  res = await paymentsVerifyPOST(new NextRequest("http://localhost/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ orderId: "ord_t1", razorpay_order_id: "order_rzp_1", razorpay_payment_id: "pay_1", razorpay_signature: signRazorpayCheckout("order_rzp_1", "pay_1") }),
  }));
  assert.equal(res.status, 403, "Wrong tenant ownership must return 403");

  // 2c. Fake mock_verified rejected -> 400
  signInAs("user_a");
  res = await paymentsVerifyPOST(new NextRequest("http://localhost/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ orderId: "ord_t1", razorpay_order_id: "order_rzp_1", razorpay_payment_id: "pay_1", razorpay_signature: "mock_verified" }),
  }));
  assert.equal(res.status, 400, "mock_verified signature must be rejected");
  assert.equal(store.orders.get("ord_t1").isPaid, false);

  // 2d. Invalid HMAC signature -> 400
  res = await paymentsVerifyPOST(new NextRequest("http://localhost/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ orderId: "ord_t1", razorpay_order_id: "order_rzp_1", razorpay_payment_id: "pay_1", razorpay_signature: "f".repeat(64) }),
  }));
  assert.equal(res.status, 400, "Invalid HMAC signature must be rejected");

  // 2e. Wrong captured amount on Razorpay API -> 400
  mockRazorpayOrderResp = { id: "order_rzp_1", amount: 100, currency: "INR", status: "paid", notes: {} };
  mockRazorpayPaymentResp = { id: "pay_1", order_id: "order_rzp_1", amount: 100, currency: "INR", status: "captured" };
  res = await paymentsVerifyPOST(new NextRequest("http://localhost/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ orderId: "ord_t1", razorpay_order_id: "order_rzp_1", razorpay_payment_id: "pay_1", razorpay_signature: signRazorpayCheckout("order_rzp_1", "pay_1") }),
  }));
  assert.equal(res.status, 400, "Wrong payment amount must be rejected");
  assert.equal(store.orders.get("ord_t1").isPaid, false);

  // 2f. Wrong currency on Razorpay API -> 400
  mockRazorpayOrderResp = { id: "order_rzp_1", amount: 50000, currency: "USD", status: "paid", notes: {} };
  mockRazorpayPaymentResp = { id: "pay_1", order_id: "order_rzp_1", amount: 50000, currency: "USD", status: "captured" };
  res = await paymentsVerifyPOST(new NextRequest("http://localhost/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ orderId: "ord_t1", razorpay_order_id: "order_rzp_1", razorpay_payment_id: "pay_1", razorpay_signature: signRazorpayCheckout("order_rzp_1", "pay_1") }),
  }));
  assert.equal(res.status, 400, "Wrong currency must be rejected");

  // 2g. Valid signature + amount + currency + ownership -> 200 PAID, then replay -> 409
  mockRazorpayOrderResp = { id: "order_rzp_1", amount: 50000, currency: "INR", status: "paid", notes: {} };
  mockRazorpayPaymentResp = { id: "pay_1", order_id: "order_rzp_1", amount: 50000, currency: "INR", status: "captured" };
  res = await paymentsVerifyPOST(new NextRequest("http://localhost/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ orderId: "ord_t1", razorpay_order_id: "order_rzp_1", razorpay_payment_id: "pay_1", razorpay_signature: signRazorpayCheckout("order_rzp_1", "pay_1") }),
  }));
  assert.equal(res.status, 200, "Valid payment verification must succeed");
  assert.equal(store.orders.get("ord_t1").isPaid, true);

  res = await paymentsVerifyPOST(new NextRequest("http://localhost/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ orderId: "ord_t1", razorpay_order_id: "order_rzp_1", razorpay_payment_id: "pay_1", razorpay_signature: signRazorpayCheckout("order_rzp_1", "pay_1") }),
  }));
  assert.equal(res.status, 409, "Replayed payment verification must return 409 Conflict");

  // --- TEST 3: /api/webhooks/razorpay ---
  resetState();
  seedOrder({ id: "ord_wh", tenantId: "tenant_a", outletId: "outlet_a", totalPaise: 75000 });
  const whOrderPayload = JSON.stringify({
    event: "payment.captured",
    payload: {
      payment: { entity: { id: "pay_wh_1", order_id: "order_wh_1", amount: 75000, currency: "INR", notes: { orderId: "ord_wh", tenantId: "tenant_a" } } },
    },
  });

  // 3a. Missing signature -> 401
  res = await razorpayWebhookPOST(new NextRequest("http://localhost/api/webhooks/razorpay", { method: "POST", body: whOrderPayload }));
  assert.equal(res.status, 401, "Missing Razorpay webhook signature must be rejected");

  // 3b. Invalid / hardcoded secret signature -> 401
  res = await razorpayWebhookPOST(new NextRequest("http://localhost/api/webhooks/razorpay", {
    method: "POST",
    headers: { "x-razorpay-signature": signRazorpayWebhook(whOrderPayload, "Restronex@2026") },
    body: whOrderPayload,
  }));
  assert.equal(res.status, 401, "Hardcoded fallback secret on Razorpay webhook must return 401");

  // 3c. Valid signature -> 200 PAID, duplicate webhook -> deduped: true without extra payment row
  const validWhSig = signRazorpayWebhook(whOrderPayload);
  res = await razorpayWebhookPOST(new NextRequest("http://localhost/api/webhooks/razorpay", {
    method: "POST",
    headers: { "x-razorpay-signature": validWhSig },
    body: whOrderPayload,
  }));
  assert.equal(res.status, 200);
  assert.equal(store.orders.get("ord_wh").isPaid, true);
  assert.equal(store.payments.length, 1);

  const dupRes = await razorpayWebhookPOST(new NextRequest("http://localhost/api/webhooks/razorpay", {
    method: "POST",
    headers: { "x-razorpay-signature": validWhSig },
    body: whOrderPayload,
  }));
  const dupJson = await dupRes.json();
  assert.equal(dupRes.status, 200);
  assert.equal(dupJson.deduped, true, "Duplicate webhook must deduplicate");
  assert.equal(store.payments.length, 1, "Duplicate webhook must not create extra Payment record");

  // --- TEST 4: /api/webhooks/phonepe ---
  resetState();
  store.gatewayConfigs.set("tenant_a", {
    tenantId: "tenant_a",
    provider: "PHONEPE",
    isEnabled: true,
    keyId: process.env.PHONEPE_MERCHANT_ID!,
    keySecretEncrypted: encryptSecret(process.env.PHONEPE_SALT_KEY!),
    webhookSecretEncrypted: encryptSecret(process.env.PHONEPE_SALT_INDEX || "1"),
    merchantName: "Tenant A",
    autoCapture: true,
    cashEnabled: true,
    cardTerminalEnabled: true,
    upiManualEnabled: true,
  });
  seedOrder({ id: "ord_pp", tenantId: "tenant_a", outletId: "outlet_a", totalPaise: 42000 });
  store.paymentAttempts.push({ id: "att_pp", orderId: "ord_pp", tenantId: "tenant_a", outletId: "outlet_a", razorpayOrderId: "MT_PP_1", amountPaise: 42000, gatewayType: "PHONEPE" });

  const ppBadAmtB64 = Buffer.from(JSON.stringify({ success: true, code: "PAYMENT_SUCCESS", data: { merchantId: "PGTESTPAYUAT99", merchantTransactionId: "MT_PP_1", transactionId: "T_PP_1", amount: 100, state: "COMPLETED" } })).toString("base64");
  const ppGoodB64 = Buffer.from(JSON.stringify({ success: true, code: "PAYMENT_SUCCESS", data: { merchantId: "PGTESTPAYUAT99", merchantTransactionId: "MT_PP_1", transactionId: "T_PP_2", amount: 42000, state: "COMPLETED" } })).toString("base64");

  // 4a. Missing X-VERIFY -> 401
  res = await phonepeWebhookPOST(new NextRequest("http://localhost/api/webhooks/phonepe", { method: "POST", body: JSON.stringify({ response: ppGoodB64 }) }));
  assert.equal(res.status, 401, "PhonePe callback without X-VERIFY must return 401");

  // 4b. Invalid X-VERIFY -> 401
  res = await phonepeWebhookPOST(new NextRequest("http://localhost/api/webhooks/phonepe", { method: "POST", headers: { "x-verify": "bad###1" }, body: JSON.stringify({ response: ppGoodB64 }) }));
  assert.equal(res.status, 401, "Invalid PhonePe X-VERIFY must return 401");

  // 4c. Valid X-VERIFY but wrong amount (100 vs 42000) -> 400
  res = await phonepeWebhookPOST(new NextRequest("http://localhost/api/webhooks/phonepe", { method: "POST", headers: { "x-verify": signPhonePeCallback(ppBadAmtB64) }, body: JSON.stringify({ response: ppBadAmtB64 }) }));
  assert.equal(res.status, 400, "PhonePe callback with wrong amount must return 400");
  assert.equal(store.orders.get("ord_pp").isPaid, false);

  // 4d. Valid PhonePe callback -> 200, then replay -> deduped: true
  const validPpSig = signPhonePeCallback(ppGoodB64);
  res = await phonepeWebhookPOST(new NextRequest("http://localhost/api/webhooks/phonepe", { method: "POST", headers: { "x-verify": validPpSig }, body: JSON.stringify({ response: ppGoodB64 }) }));
  assert.equal(res.status, 200);
  assert.equal(store.orders.get("ord_pp").isPaid, true);
  assert.equal(store.payments.length, 1);

  const ppReplay = await phonepeWebhookPOST(new NextRequest("http://localhost/api/webhooks/phonepe", { method: "POST", headers: { "x-verify": validPpSig }, body: JSON.stringify({ response: ppGoodB64 }) }));
  assert.equal((await ppReplay.json()).deduped, true, "Replayed PhonePe callback must deduplicate");
  assert.equal(store.payments.length, 1);

  // --- TEST 5: Checkout & Subscription Bypass Prevention (/api/create-order, /api/checkout/check-status, /api/checkout/verify) ---
  resetState();
  // 5a. Unauthenticated /api/create-order -> 401
  res = await createOrderPOST(new NextRequest("http://localhost/api/create-order", { method: "POST", body: JSON.stringify({ amount: 100 }) }));
  assert.equal(res.status, 401, "Unauthenticated /api/create-order must return 401");

  // 5b. Authenticated /api/create-order rejects arbitrary client amount=100 -> 400
  signInAs("user_a");
  res = await createOrderPOST(new NextRequest("http://localhost/api/create-order", { method: "POST", body: JSON.stringify({ amount: 100 }) }));
  assert.equal(res.status, 400, "Arbitrary client amount on /api/create-order must be rejected");

  // 5c. Authenticated /api/create-order rejects bypass coupon PAY1 (400) & enforces DB total (23482 paise) even when client tampers amount
  res = await createOrderPOST(new NextRequest("http://localhost/api/create-order", { method: "POST", body: JSON.stringify({ planSlug: "growth", billingCycle: "MONTHLY", outletCount: 1, coupon: "PAY1" }) }));
  assert.equal(res.status, 400, "Removed bypass coupon PAY1 must be rejected with 400");

  res = await createOrderPOST(new NextRequest("http://localhost/api/create-order", { method: "POST", body: JSON.stringify({ planSlug: "growth", billingCycle: "MONTHLY", outletCount: 1, amount: 100 }) }));
  assert.equal(res.status, 200);
  const createdOrderJson = await res.json();
  assert.equal(createdOrderJson.amount, 23482, "Growth plan (19900 + 18% GST = 23482) must ignore tampered client amount");

  // 5d. /api/checkout/check-status & /api/checkout/verify caller identity, tenant ownership & simulate bypass prevention
  signInAs(null);
  res = await checkStatusGET(new NextRequest("http://localhost/api/checkout/check-status?orderId=order_sim_fake"));
  assert.equal(res.status, 401, "Unauthenticated check-status must return 401");

  res = await checkoutVerifyPOST(new NextRequest("http://localhost/api/checkout/verify", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: "order_sim_fake", razorpay_payment_id: "pay_1", razorpay_signature: signRazorpayCheckout("order_sim_fake", "pay_1"), planSlug: "growth", billingCycle: "MONTHLY" }),
  }));
  assert.equal(res.status, 401, "Unauthenticated checkout verify must return 401");

  signInAs("user_a");
  mockRazorpayOrderResp = { id: "order_sim_fake", amount: 23482, currency: "INR", status: "created", notes: { userId: "user_a", tenantId: "tenant_a", planSlug: "growth", billingCycle: "MONTHLY" } };
  mockRazorpayPaymentsList = { items: [] };
  res = await checkStatusGET(new NextRequest("http://localhost/api/checkout/check-status?orderId=order_sim_fake&planSlug=growth&billingCycle=MONTHLY&simulate=true"));
  const simJson = await res.json();
  assert.equal(simJson.paid, false, "?simulate=true must never activate a subscription");
  assert.equal(store.subscriptions.length, 0);

  // Captured order missing notes.userId must be rejected (403) on BOTH check-status & verify
  mockRazorpayOrderResp = { id: "order_unowned", amount: 23482, currency: "INR", status: "paid", notes: { tenantId: "tenant_a", planSlug: "growth", billingCycle: "MONTHLY" } };
  mockRazorpayPaymentsList = { items: [{ id: "pay_unowned", order_id: "order_unowned", amount: 23482, currency: "INR", status: "captured" }] };
  res = await checkStatusGET(new NextRequest("http://localhost/api/checkout/check-status?orderId=order_unowned"));
  assert.equal(res.status, 403, "check-status must reject captured order missing notes.userId");

  mockRazorpayPaymentResp = { id: "pay_unowned", order_id: "order_unowned", amount: 23482, currency: "INR", status: "captured" };
  res = await checkoutVerifyPOST(new NextRequest("http://localhost/api/checkout/verify", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: "order_unowned", razorpay_payment_id: "pay_unowned", razorpay_signature: signRazorpayCheckout("order_unowned", "pay_unowned"), planSlug: "growth", billingCycle: "MONTHLY" }),
  }));
  assert.equal(res.status, 403, "checkout/verify must reject order missing notes.userId");

  // Order belonging to User B must fail when called by User A on check-status (even with query overrides)
  mockRazorpayOrderResp = { id: "order_user_b", amount: 23482, currency: "INR", status: "paid", notes: { userId: "user_b", tenantId: "tenant_b", planSlug: "growth", billingCycle: "MONTHLY" } };
  mockRazorpayPaymentsList = { items: [{ id: "pay_user_b", order_id: "order_user_b", amount: 23482, currency: "INR", status: "captured" }] };
  res = await checkStatusGET(new NextRequest("http://localhost/api/checkout/check-status?orderId=order_user_b&userId=user_a&tenantId=tenant_a&planSlug=starter"));
  assert.equal(res.status, 403, "check-status must reject User A accessing User B's order");

  // User A has only CASHIER membership on tenant_b (non-OWNER) -> must fail 403 on check-status & verify
  mockRazorpayOrderResp = { id: "order_wrong_role", amount: 23482, currency: "INR", status: "paid", notes: { userId: "user_a", tenantId: "tenant_b", planSlug: "growth", billingCycle: "MONTHLY" } };
  mockRazorpayPaymentsList = { items: [{ id: "pay_wrong_role", order_id: "order_wrong_role", amount: 23482, currency: "INR", status: "captured" }] };
  res = await checkStatusGET(new NextRequest("http://localhost/api/checkout/check-status?orderId=order_wrong_role"));
  assert.equal(res.status, 403, "check-status must reject non-OWNER tenant role with 403");

  mockRazorpayPaymentResp = { id: "pay_wrong_role", order_id: "order_wrong_role", amount: 23482, currency: "INR", status: "captured" };
  res = await checkoutVerifyPOST(new NextRequest("http://localhost/api/checkout/verify", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: "order_wrong_role", razorpay_payment_id: "pay_wrong_role", razorpay_signature: signRazorpayCheckout("order_wrong_role", "pay_wrong_role"), planSlug: "growth", billingCycle: "MONTHLY" }),
  }));
  assert.equal(res.status, 403, "checkout/verify must reject non-OWNER tenant role with 403");

  // Query param plan override ignored by check-status & valid activation activates once cleanly
  mockRazorpayOrderResp = { id: "order_cs_ok", amount: 23482, currency: "INR", status: "paid", notes: { userId: "user_a", tenantId: "tenant_a", planSlug: "growth", billingCycle: "MONTHLY", outletCount: "1" } };
  mockRazorpayPaymentsList = { items: [{ id: "pay_cs_ok", order_id: "order_cs_ok", amount: 23482, currency: "INR", status: "captured" }] };
  res = await checkStatusGET(new NextRequest("http://localhost/api/checkout/check-status?orderId=order_cs_ok&planSlug=starter&amount=100"));
  assert.equal(res.status, 200, "Valid check-status activation must succeed");
  assert.equal(store.subscriptions.length, 1);
  assert.equal(store.subscriptionPayments.length, 1);

  // Subsequent poll returns idempotent PAID without creating a second SubscriptionPayment
  res = await checkStatusGET(new NextRequest("http://localhost/api/checkout/check-status?orderId=order_cs_ok"));
  assert.equal(res.status, 200);
  assert.equal(store.subscriptionPayments.length, 1, "Repeat check-status poll must not duplicate SubscriptionPayment");
  resetState();
  signInAs("user_a");

  // 5e. /api/checkout/verify: rejects wrong amount (100 vs 23482), rejects wrong userId, succeeds valid, rejects duplicate -> 409
  const subOrderId = "order_sub_1";
  const subPaymentId = "pay_sub_1";
  const validSubSig = signRazorpayCheckout(subOrderId, subPaymentId);

  // Wrong amount (100 paise ₹1 exploit) -> 400
  mockRazorpayOrderResp = { id: subOrderId, amount: 100, currency: "INR", status: "paid", notes: { userId: "user_a", tenantId: "tenant_a", planSlug: "growth", billingCycle: "MONTHLY" } };
  mockRazorpayPaymentResp = { id: subPaymentId, order_id: subOrderId, amount: 100, currency: "INR", status: "captured" };
  res = await checkoutVerifyPOST(new NextRequest("http://localhost/api/checkout/verify", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: subOrderId, razorpay_payment_id: subPaymentId, razorpay_signature: validSubSig, planSlug: "growth", billingCycle: "MONTHLY", coupon: "PAY1" }),
  }));
  assert.equal(res.status, 400, "₹1 paid order must be rejected against DB growth price 23482");
  assert.equal(store.subscriptions.length, 0);

  // Wrong userId in notes (even with spoofed userId/tenantId in body) -> 403
  mockRazorpayOrderResp = { id: subOrderId, amount: 23482, currency: "INR", status: "paid", notes: { userId: "user_b", tenantId: "tenant_b", planSlug: "growth", billingCycle: "MONTHLY" } };
  mockRazorpayPaymentResp = { id: subPaymentId, order_id: subOrderId, amount: 23482, currency: "INR", status: "captured" };
  res = await checkoutVerifyPOST(new NextRequest("http://localhost/api/checkout/verify", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: subOrderId, razorpay_payment_id: subPaymentId, razorpay_signature: validSubSig, planSlug: "growth", billingCycle: "MONTHLY", userId: "user_a", tenantId: "tenant_a" }),
  }));
  assert.equal(res.status, 403, "Order belonging to another user/tenant must return 403");

  // Valid subscription verify -> 200, then duplicate -> 409
  mockRazorpayOrderResp = { id: subOrderId, amount: 23482, currency: "INR", status: "paid", notes: { userId: "user_a", tenantId: "tenant_a", planSlug: "growth", billingCycle: "MONTHLY" } };
  res = await checkoutVerifyPOST(new NextRequest("http://localhost/api/checkout/verify", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: subOrderId, razorpay_payment_id: subPaymentId, razorpay_signature: validSubSig, planSlug: "growth", billingCycle: "MONTHLY" }),
  }));
  assert.equal(res.status, 200, "Valid subscription activation must succeed");
  assert.equal(store.subscriptions.length, 1);

  res = await checkoutVerifyPOST(new NextRequest("http://localhost/api/checkout/verify", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: subOrderId, razorpay_payment_id: subPaymentId, razorpay_signature: validSubSig, planSlug: "growth", billingCycle: "MONTHLY" }),
  }));
  assert.equal(res.status, 409, "Duplicate subscription activation must be rejected with 409");

  // --- TEST 6: QR Endpoint Security (/api/qr/[token]) ---
  resetState();
  const qrOrder = () =>
    qrPOST(
      new NextRequest("http://localhost/api/qr/tok_table_a1_secret", {
        method: "POST",
        body: JSON.stringify({ items: [{ menuItemId: "item_dosa", quantity: 1 }] }),
      }),
      { params: Promise.resolve({ token: "tok_table_a1_secret" }) }
    );
  // 6.0 A restaurant without a running plan takes no guest orders
  assert.equal((await qrOrder()).status, 403);
  store.subscriptions.push({
    id: "sub_qr",
    tenantId: "tenant_a",
    planId: "plan_growth",
    status: "ACTIVE",
    currentPeriodStart: new Date(Date.now() - 86_400_000),
    currentPeriodEnd: new Date(Date.now() + 86_400_000),
    createdAt: new Date(),
  });
  // 6a. POST with payOnline: true must create UNPAID order (isPaid: false)
  res = await qrPOST(
    new NextRequest("http://localhost/api/qr/tok_table_a1_secret", {
      method: "POST",
      body: JSON.stringify({
        items: [{ menuItemId: "item_dosa", quantity: 2 }],
        customerName: "Diner PII",
        customerPhone: "9876543210",
        payOnline: true,
        paymentRef: "FORGED_UPI_REF",
      }),
    }),
    { params: Promise.resolve({ token: "tok_table_a1_secret" }) }
  );
  assert.equal(res.status, 200);
  const qrCreated = await res.json();
  assert.equal(qrCreated.isPaid, false, "QR POST must ignore payOnline: true and create unpaid order");
  assert.equal(store.orders.get(qrCreated.orderId).isPaid, false);

  // 6b. GET /api/qr/[token] strips guest PII (customerName, customerPhone)
  const tableA1 = store.tables.get("table_a1")!;
  tableA1.currentOrderId = qrCreated.orderId;
  res = await qrGET(new NextRequest("http://localhost/api/qr/tok_table_a1_secret"), {
    params: Promise.resolve({ token: "tok_table_a1_secret" }),
  });
  assert.equal(res.status, 200);
  const qrGetJson = await res.json();
  assert.equal(qrGetJson.activeOrder.customerName, undefined, "Public QR GET must not return customerName");
  assert.equal(qrGetJson.activeOrder.customerPhone, undefined, "Public QR GET must not return customerPhone");

  // 6c. PATCH /api/qr/[token] without gateway proof must fail -> 401
  res = await qrPATCH(
    new NextRequest("http://localhost/api/qr/tok_table_a1_secret", {
      method: "PATCH",
      body: JSON.stringify({ orderId: qrCreated.orderId, paymentRef: "FORGED_REF" }),
    }),
    { params: Promise.resolve({ token: "tok_table_a1_secret" }) }
  );
  assert.equal(res.status, 401, "QR PATCH without verified gateway proof must return 401");
  assert.equal(store.orders.get(qrCreated.orderId).isPaid, false);

  // --- TEST 7: Atomic Settlement, Concurrent Race Deduplication & Rollback ---
  // 7a. Concurrent checkout/verify race must settle at most once
  resetState();
  signInAs("user_a");
  mockRazorpayOrderResp = { id: "order_race_1", amount: 23482, currency: "INR", status: "paid", notes: { userId: "user_a", tenantId: "tenant_a", planSlug: "growth", billingCycle: "MONTHLY" } };
  mockRazorpayPaymentResp = { id: "pay_race_1", order_id: "order_race_1", amount: 23482, currency: "INR", status: "captured" };
  const raceSig = signRazorpayCheckout("order_race_1", "pay_race_1");
  const [raceR1, raceR2] = await Promise.all([
    checkoutVerifyPOST(new NextRequest("http://localhost/api/checkout/verify", { method: "POST", body: JSON.stringify({ razorpay_order_id: "order_race_1", razorpay_payment_id: "pay_race_1", razorpay_signature: raceSig, planSlug: "growth", billingCycle: "MONTHLY" }) })),
    checkoutVerifyPOST(new NextRequest("http://localhost/api/checkout/verify", { method: "POST", body: JSON.stringify({ razorpay_order_id: "order_race_1", razorpay_payment_id: "pay_race_1", razorpay_signature: raceSig, planSlug: "growth", billingCycle: "MONTHLY" }) })),
  ]);
  const raceStatuses = [raceR1.status, raceR2.status].sort();
  assert.deepEqual(raceStatuses, [200, 409], "Concurrent checkout verification must yield one 200 and one 409");
  assert.equal(store.subscriptionPayments.length, 1, "Concurrent verification must create exactly one SubscriptionPayment");

  // 7b. Mid-transaction DB failure rolls back cleanly without orphan tenant, membership, or subscription
  resetState();
  signInAs("user_c", "");
  const tenantCountBeforeRollback = store.tenants.size;
  const memCountBeforeRollback = store.memberships.length;
  mockRazorpayOrderResp = { id: "order_rollback", amount: 23482, currency: "INR", status: "paid", notes: { userId: "user_c", planSlug: "growth", billingCycle: "MONTHLY" } };
  mockRazorpayPaymentResp = { id: "pay_rollback", order_id: "order_rollback", amount: 23482, currency: "INR", status: "captured" };
  failNextSubscriptionPaymentCreate = true;
  res = await checkoutVerifyPOST(new NextRequest("http://localhost/api/checkout/verify", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: "order_rollback", razorpay_payment_id: "pay_rollback", razorpay_signature: signRazorpayCheckout("order_rollback", "pay_rollback"), planSlug: "growth", billingCycle: "MONTHLY" }),
  }));
  assert.equal(res.status, 500, "Failed activation transaction must return 500");
  assert.equal(store.tenants.size, tenantCountBeforeRollback, "Rollback must not leave orphan tenant");
  assert.equal(store.memberships.length, memCountBeforeRollback, "Rollback must not leave orphan membership");
  assert.equal(store.subscriptions.length, 0, "Rollback must not leave active subscription");
  assert.equal(store.subscriptionPayments.length, 0, "Rollback must not leave subscriptionPayment");

  // 7c. Concurrent PhonePe webhook callbacks create exactly one Payment record
  resetState();
  store.gatewayConfigs.set("tenant_a", {
    tenantId: "tenant_a",
    provider: "PHONEPE",
    isEnabled: true,
    keyId: process.env.PHONEPE_MERCHANT_ID!,
    keySecretEncrypted: encryptSecret(process.env.PHONEPE_SALT_KEY!),
    webhookSecretEncrypted: encryptSecret(process.env.PHONEPE_SALT_INDEX || "1"),
    merchantName: "Tenant A",
    autoCapture: true,
    cashEnabled: true,
    cardTerminalEnabled: true,
    upiManualEnabled: true,
  });
  seedOrder({ id: "ord_pp_race", tenantId: "tenant_a", outletId: "outlet_a", totalPaise: 42000 });
  store.paymentAttempts.push({ id: "att_pp_race", orderId: "ord_pp_race", tenantId: "tenant_a", outletId: "outlet_a", razorpayOrderId: "MT_PP_RACE", amountPaise: 42000, gatewayType: "PHONEPE" });
  const ppRaceB64 = Buffer.from(JSON.stringify({ success: true, code: "PAYMENT_SUCCESS", data: { merchantId: "PGTESTPAYUAT99", merchantTransactionId: "MT_PP_RACE", transactionId: "T_PP_RACE", amount: 42000, state: "COMPLETED" } })).toString("base64");
  const ppRaceSig = signPhonePeCallback(ppRaceB64);
  const [ppC1, ppC2] = await Promise.all([
    phonepeWebhookPOST(new NextRequest("http://localhost/api/webhooks/phonepe", { method: "POST", headers: { "x-verify": ppRaceSig }, body: JSON.stringify({ response: ppRaceB64 }) })),
    phonepeWebhookPOST(new NextRequest("http://localhost/api/webhooks/phonepe", { method: "POST", headers: { "x-verify": ppRaceSig }, body: JSON.stringify({ response: ppRaceB64 }) })),
  ]);
  assert.equal(ppC1.status, 200);
  assert.equal(ppC2.status, 200);
  assert.equal(store.payments.length, 1, "Concurrent PhonePe callbacks must create exactly one Payment record");

  // 7d. Razorpay webhook with wrong amount returns 400 and leaves order unpaid
  resetState();
  seedOrder({ id: "ord_wh_bad", tenantId: "tenant_a", outletId: "outlet_a", totalPaise: 75000 });
  const whBadAmtPayload = JSON.stringify({
    event: "payment.captured",
    payload: { payment: { entity: { id: "pay_wh_bad", order_id: "order_wh_bad", amount: 100, currency: "INR", notes: { orderId: "ord_wh_bad", tenantId: "tenant_a" } } } },
  });
  res = await razorpayWebhookPOST(new NextRequest("http://localhost/api/webhooks/razorpay", {
    method: "POST",
    headers: { "x-razorpay-signature": signRazorpayWebhook(whBadAmtPayload) },
    body: whBadAmtPayload,
  }));
  assert.equal(res.status, 400, "Razorpay webhook with wrong amount must return 400");
  assert.equal(store.orders.get("ord_wh_bad").isPaid, false);

  // --- TEST 8: Standard Checkout Demo Compatibility (/checkout/standard -> /api/create-order + /api/verify-payment) ---
  resetState();
  mockedRazorpayOrders.clear();
  signInAs("user_a");
  res = await createOrderPOST(new NextRequest("http://localhost/api/create-order", {
    method: "POST",
    body: JSON.stringify({ planSlug: "starter", billingCycle: "MONTHLY", outletCount: 1, receipt: "rcpt_demo_1" }),
  }));
  assert.equal(res.status, 200, "Standard checkout demo plan request must succeed with server calculation");
  const demoOrder = await res.json();
  assert.equal(demoOrder.amount, 11682, "Starter Monthly server total (9900 + 18% GST = 11682) must match");

  const demoSig = signRazorpayCheckout(demoOrder.order_id, "pay_demo_1");
  mockRazorpayOrderResp = { id: demoOrder.order_id, amount: 11682, currency: "INR", status: "paid", notes: { userId: "user_a" } };
  mockRazorpayPaymentResp = { id: "pay_demo_1", order_id: demoOrder.order_id, amount: 11682, currency: "INR", status: "captured" };

  signInAs("user_b");
  res = await verifyPaymentDemoPOST(new NextRequest("http://localhost/api/verify-payment", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: demoOrder.order_id, razorpay_payment_id: "pay_demo_1", razorpay_signature: demoSig }),
  }));
  assert.equal(res.status, 403, "Standard checkout demo verify must reject foreign account with 403");

  signInAs("user_a");
  res = await verifyPaymentDemoPOST(new NextRequest("http://localhost/api/verify-payment", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: demoOrder.order_id, razorpay_payment_id: "pay_demo_1", razorpay_signature: demoSig }),
  }));
  assert.equal(res.status, 200, "Standard checkout demo HMAC verify must pass");
  assert.equal((await res.json()).success, true);

  res = await verifyPaymentDemoPOST(new NextRequest("http://localhost/api/verify-payment", {
    method: "POST",
    body: JSON.stringify({ razorpay_order_id: demoOrder.order_id, razorpay_payment_id: "pay_demo_1", razorpay_signature: "f".repeat(64) }),
  }));
  assert.equal(res.status, 400, "Invalid HMAC signature on /api/verify-payment must return 400");

  // Also sanity-check verifyOrderPaymentViaRazorpayApi direct call
  mockRazorpayOrderResp = { id: "order_sub_1", amount: 23482, currency: "INR", status: "paid", notes: {} };
  mockRazorpayPaymentResp = { id: "pay_sub_1", order_id: "order_sub_1", amount: 23482, currency: "INR", status: "captured" };
  const directCheck = await verifyOrderPaymentViaRazorpayApi({
    keyId: process.env.RAZORPAY_KEY_ID!,
    keySecret: process.env.RAZORPAY_KEY_SECRET!,
    razorpayOrderId: "order_sub_1",
    razorpayPaymentId: "pay_sub_1",
    expectedAmountPaise: 23482,
    expectedCurrency: "INR",
  });
  assert.equal(directCheck.ok, true);
  assert.equal(verifyPaymentSignature({ razorpay_order_id: "order_sub_1", razorpay_payment_id: "pay_sub_1", razorpay_signature: signRazorpayCheckout("order_sub_1", "pay_sub_1") }), true);

  // Keep calcCheckoutTotals sanity verification referenced cleanly
  const sanityTotals = calcCheckoutTotals({ planSlug: "starter", billingCycle: "MONTHLY", outletCount: 1 });
  assert.ok(sanityTotals.totalPaise > 0);

  // Allow any fire-and-forget async workflows spawned by routes to settle before exit
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(
    unexpectedErrors.length,
    0,
    `Suite produced unexpected async/Prisma errors:\n${unexpectedErrors.join("\n")}`
  );

  console.log("PAYMENT_SECURITY_TEST_SUITE_PASSED", {
    totalAssertions: "ALL_PHASE_1_1_CLOSEOUT_SCENARIOS_PASSED",
    storedOrdersInMock: store.orders.size,
    unexpectedErrors: unexpectedErrors.length,
  });
}

main().catch((err) => {
  console.error("PAYMENT_SECURITY_TEST_FAILED:", err);
  process.exit(1);
});
