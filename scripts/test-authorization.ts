/**
 * Isolated Multi-Tenant Authorization & IDOR Regression Suite (Phase 2A)
 * Exercises real Next.js route handlers and auth guards in-memory with a strict
 * failing-closed Prisma proxy, mocked Clerk + Next headers/cookies, and zero DB/network I/O.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import Module from "node:module";
import jwt from "jsonwebtoken";
import { NextRequest } from "next/server";

process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test_authz_isolated";
process.env.JWT_SECRET = "test-jwt-secret-isolated-32chars!!";
process.env.PAYMENT_ENCRYPTION_KEY = "test-enc-key-isolated-32chars!!";
process.env.RAZORPAY_KEY_ID = "rzp_test_isolated_1234";
process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = "rzp_test_isolated_1234";
process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret_isolated_32chars";
process.env.RAZORPAY_WEBHOOK_SECRET = "rzp_whsec_platform_secret_32chars";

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
  if (/PrismaClient|is not a function|EPERM|ECONNREFUSED|Unexpected Prisma/i.test(joined)) {
    unexpectedErrors.push(`UnexpectedErrorLog: ${joined}`);
  }
  originalConsoleError(...args);
};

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

let emailByClerkId: Record<string, string> = {};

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
      headers: async () => new Headers({ "x-forwarded-proto": "https", host: "test.restronex.local" }),
    };
  }
  if (request === "@clerk/nextjs/server") {
    return {
      auth: async () => ({ userId: authState.clerkUserId, orgId: authState.orgId, sessionId: "sess_test" }),
      currentUser: async () =>
        authState.clerkUserId
          ? {
              id: authState.clerkUserId,
              emailAddresses: [{ emailAddress: emailByClerkId[authState.clerkUserId] || `${authState.clerkUserId}@test.local` }],
              primaryEmailAddress: { emailAddress: emailByClerkId[authState.clerkUserId] || `${authState.clerkUserId}@test.local` },
              fullName: `User ${authState.clerkUserId}`,
              firstName: "Test",
              lastName: authState.clerkUserId,
              imageUrl: null,
            }
          : null,
      clerkClient: async () => ({
        authenticateRequest: async () => ({ isSignedIn: false }),
        invitations: { createInvitation: async () => ({ id: "clerk_inv_mock" }) },
        organizations: {
          createOrganizationMembership: async () => ({ id: "clerk_mem_mock" }),
          getOrganization: async () => ({ name: "Alpha Kitchen", slug: "alpha" }),
        },
      }),
    };
  }
  if (request === "razorpay") {
    return function MockRazorpay() {
      return {
        orders: {
          create: async (opts: any) => ({
            id: "order_rzp_mock_1",
            amount: opts.amount,
            currency: opts.currency || "INR",
          }),
        },
      };
    };
  }
  return originalLoad.apply(this, arguments);
};

async function main() {
  const store = {
    users: new Map<string, any>([
      ["user_owner_a", { id: "user_owner_a", clerkId: "clerk_owner_a", email: "ownera@test.local", name: "Owner A", role: "OWNER", isPlatformAdmin: false }],
      ["user_mgr_a", { id: "user_mgr_a", clerkId: "clerk_mgr_a", email: "mgra@test.local", name: "Manager A", role: "MANAGER", isPlatformAdmin: false }],
      ["user_staff_a1", { id: "user_staff_a1", clerkId: "clerk_staff_a1", email: "staffa1@test.local", name: "Staff A1", role: "CASHIER", isPlatformAdmin: false }],
      ["user_suspended_a", { id: "user_suspended_a", clerkId: "clerk_susp_a", email: "suspa@test.local", name: "Suspended A", role: "CASHIER", isPlatformAdmin: false }],
      ["user_owner_b", { id: "user_owner_b", clerkId: "clerk_owner_b", email: "ownerb@test.local", name: "Owner B", role: "OWNER", isPlatformAdmin: false }],
      ["user_invitee", { id: "user_invitee", clerkId: "clerk_invitee", email: "invitee@a.local", name: "Invitee", role: "STAFF", isPlatformAdmin: false }],
      ["user_wrong_email", { id: "user_wrong_email", clerkId: "clerk_wrong", email: "attacker@b.local", name: "Attacker", role: "STAFF", isPlatformAdmin: false }],
    ]),
    tenants: new Map<string, any>([
      ["tenant_a", { id: "tenant_a", clerkOrgId: "org_a", name: "Alpha Kitchen", slug: "alpha", status: "ACTIVE", currency: "INR", onboardingComplete: true, onboardingStep: 7 }],
      ["tenant_b", { id: "tenant_b", clerkOrgId: "org_b", name: "Beta Bistro", slug: "beta", status: "ACTIVE", currency: "INR", onboardingComplete: true, onboardingStep: 7 }],
      ["tenant_susp", { id: "tenant_susp", clerkOrgId: "org_susp", name: "Suspended Org", slug: "susp", status: "SUSPENDED", currency: "INR", onboardingComplete: true, onboardingStep: 7 }],
    ]),
    outlets: [
      { id: "outlet_a1", tenantId: "tenant_a", name: "Alpha Outlet 1", slug: "a1", status: "ACTIVE", city: "BLR", address: "A1", phone: "111" },
      { id: "outlet_a2", tenantId: "tenant_a", name: "Alpha Outlet 2", slug: "a2", status: "ACTIVE", city: "BLR", address: "A2", phone: "112" },
      { id: "outlet_b1", tenantId: "tenant_b", name: "Beta Outlet 1", slug: "b1", status: "ACTIVE", city: "BLR", address: "B1", phone: "211" },
    ],
    memberships: [
      { id: "mem_owner_a", userId: "user_owner_a", tenantId: "tenant_a", role: "OWNER", status: "ACTIVE", outletId: null, permissionsJson: "[]", outletMembers: [] },
      { id: "mem_mgr_a", userId: "user_mgr_a", tenantId: "tenant_a", role: "MANAGER", status: "ACTIVE", outletId: null, permissionsJson: "[]", outletMembers: [] },
      { id: "mem_staff_a1", userId: "user_staff_a1", tenantId: "tenant_a", role: "CASHIER", status: "ACTIVE", outletId: "outlet_a1", permissionsJson: "[]", outletMembers: [{ outletId: "outlet_a1", outlet: { id: "outlet_a1", name: "Alpha Outlet 1" } }] },
      { id: "mem_susp_a", userId: "user_suspended_a", tenantId: "tenant_a", role: "CASHIER", status: "SUSPENDED", outletId: "outlet_a1", permissionsJson: "[]", outletMembers: [] },
      { id: "mem_susp_a_active_b", userId: "user_suspended_a", tenantId: "tenant_b", role: "CASHIER", status: "ACTIVE", outletId: "outlet_b1", permissionsJson: "[]", outletMembers: [] },
      { id: "mem_owner_b", userId: "user_owner_b", tenantId: "tenant_b", role: "OWNER", status: "ACTIVE", outletId: null, permissionsJson: "[]", outletMembers: [] },
    ],
    tables: new Map<string, any>([
      ["table_a1", { id: "table_a1", tenantId: "tenant_a", outletId: "outlet_a1", number: "T1", area: "Hall", capacity: 4, status: "AVAILABLE", qrToken: "qr_secret_a1", qrOrderingEnabled: true, currentOrderId: null, orderTotalPaise: 0 }],
      ["table_b1", { id: "table_b1", tenantId: "tenant_b", outletId: "outlet_b1", number: "T9", area: "VIP", capacity: 4, status: "AVAILABLE", qrToken: "qr_secret_b1", qrOrderingEnabled: true, currentOrderId: null, orderTotalPaise: 0 }],
    ]),
    orders: new Map<string, any>([
      ["order_a1", { id: "order_a1", orderNumber: "ORD-A1", tenantId: "tenant_a", outletId: "outlet_a1", tableId: "table_a1", customerId: "cust_a1", type: "DINE_IN", totalPaise: 50000, isPaid: false, status: "PLACED", loyaltyPointsEarned: 50, items: [], payments: [], createdAt: new Date() }],
      ["order_a2", { id: "order_a2", orderNumber: "ORD-A2", tenantId: "tenant_a", outletId: "outlet_a2", tableId: null, customerId: null, type: "TAKEAWAY", totalPaise: 30000, isPaid: false, status: "PLACED", loyaltyPointsEarned: 0, items: [], payments: [], createdAt: new Date() }],
    ]),
    customers: new Map<string, any>([
      ["cust_a1", { id: "cust_a1", tenantId: "tenant_a", name: "Guest A", phone: "9900000001", loyaltyPoints: 200, lifetimeVisits: 3, totalSpendPaise: 150000, loyaltyHistory: [] }],
    ]),
    menuItems: new Map<string, any>([
      ["item_a1", { id: "item_a1", tenantId: "tenant_a", categoryId: "cat_a1", name: "Masala Dosa", pricePaise: 15000, isActive: true, isSoldOut: false, addonLinks: [] }],
      ["item_b1", { id: "item_b1", tenantId: "tenant_b", categoryId: "cat_b1", name: "Beta Pizza", pricePaise: 45000, isActive: true, isSoldOut: false, addonLinks: [] }],
    ]),
    taxConfigs: new Map<string, any>([
      ["tax_b1", { id: "tax_b1", tenantId: "tenant_b", name: "Beta GST 5%", rateBps: 500, isActive: true }],
    ]),
    invitations: new Map<string, any>([
      [
        "inv_1",
        {
          id: "inv_1",
          tenantId: "tenant_a",
          email: "invitee@a.local",
          fullName: "Invited Staff",
          role: "CASHIER",
          outletId: "outlet_a1",
          outletIdsJson: null,
          permissionsJson: null,
          rawToken: "raw_invite_secret_xyz",
          tokenHash: crypto.createHash("sha256").update("raw_invite_secret_xyz").digest("hex"),
          expiresAt: new Date(Date.now() + 86_400_000),
          acceptedAt: null,
          revokedAt: null,
          createdAt: new Date(),
        },
      ],
    ]),
    gatewayConfigs: new Map<string, any>([
      [
        "tenant_b",
        {
          tenantId: "tenant_b",
          provider: "RAZORPAY",
          isEnabled: true,
          keyId: "rzp_test_b",
          keySecretEncrypted: "plain_secret_b_key",
          webhookSecretEncrypted: "attacker_b_webhook_secret",
        },
      ],
    ]),
    paymentAttempts: [] as any[],
    payments: [] as any[],
    webhookEvents: new Map<string, any>(),
    auditLogs: [] as any[],
    demoRequests: [{ id: "demo_1", name: "Lead", email: "lead@example.com" }],
    pendingRegistrations: [{ id: "pr_1", email: "owner@new.com", status: "PENDING" }],
  };

  emailByClerkId = {
    clerk_owner_a: "ownera@test.local",
    clerk_mgr_a: "mgra@test.local",
    clerk_staff_a1: "staffa1@test.local",
    clerk_susp_a: "suspa@test.local",
    clerk_owner_b: "ownerb@test.local",
    clerk_invitee: "invitee@a.local",
    clerk_wrong: "attacker@b.local",
  };

  const mockDelegates: Record<string, any> = {
    user: {
      findUnique: async ({ where }: any) => {
        if (where?.clerkId) return [...store.users.values()].find((u) => u.clerkId === where.clerkId) || null;
        if (where?.email) return [...store.users.values()].find((u) => u.email === where.email) || null;
        if (where?.id) return store.users.get(where.id) || null;
        return null;
      },
      findMany: async () => [...store.users.values()],
      update: async ({ where, data }: any) => {
        const u = store.users.get(where.id);
        if (u) Object.assign(u, data);
        return u;
      },
    },
    tenant: {
      findUnique: async ({ where }: any) => {
        if (where?.id) return store.tenants.get(where.id) || null;
        if (where?.clerkOrgId) return [...store.tenants.values()].find((t) => t.clerkOrgId === where.clerkOrgId) || null;
        return null;
      },
      findMany: async () => [...store.tenants.values()],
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
      findUnique: async ({ where }: any) => store.outlets.find((o) => o.id === where.id) || null,
    },
    membership: {
      findFirst: async ({ where }: any) => {
        const found = store.memberships.find(
          (m) =>
            (!where?.id || m.id === where.id) &&
            (!where?.userId || m.userId === where.userId) &&
            (!where?.tenantId || m.tenantId === where.tenantId) &&
            (!where?.status || m.status === where.status) &&
            (!where?.tenant?.status || store.tenants.get(m.tenantId)?.status === where.tenant.status)
        );
        if (!found) return null;
        return {
          ...found,
          tenant: store.tenants.get(found.tenantId),
          outlet: found.outletId ? store.outlets.find((o) => o.id === found.outletId) : null,
          staffProfile: null,
        };
      },
      findUnique: async ({ where }: any) => {
        const found = store.memberships.find((m) => m.id === where.id);
        if (!found) return null;
        return { ...found, user: store.users.get(found.userId), staffProfile: null };
      },
      findMany: async ({ where }: any) =>
        store.memberships
          .filter(
            (m) =>
              (!where?.userId || m.userId === where.userId) &&
              (!where?.tenantId || m.tenantId === where.tenantId) &&
              (!where?.status || m.status === where.status) &&
              (!where?.tenant?.status || store.tenants.get(m.tenantId)?.status === where.tenant.status)
          )
          .map((m) => ({
            ...m,
            user: store.users.get(m.userId),
            outlet: m.outletId ? store.outlets.find((o) => o.id === m.outletId) : null,
            tenant: store.tenants.get(m.tenantId),
            staffProfile: null,
          })),
      create: async ({ data }: any) => {
        const created = { id: `mem_${store.memberships.length + 1}`, permissionsJson: "[]", outletMembers: [], ...data };
        store.memberships.push(created);
        return created;
      },
      upsert: async ({ where, create, update }: any) => {
        const existing = store.memberships.find(
          (m) => m.userId === where.userId_tenantId.userId && m.tenantId === where.userId_tenantId.tenantId
        );
        if (existing) {
          Object.assign(existing, update);
          return existing;
        }
        const created = { id: `mem_${store.memberships.length + 1}`, outletMembers: [], ...create };
        store.memberships.push(created);
        return created;
      },
      update: async ({ where, data }: any) => {
        const m = store.memberships.find((x) => x.id === where.id);
        if (!m) throw new Error("Membership not found");
        Object.assign(m, data);
        return m;
      },
    },
    staffProfile: {
      upsert: async ({ create }: any) => create,
    },
    outletMember: {
      upsert: async ({ create }: any) => create,
    },
    staffInvitation: {
      findUnique: async ({ where }: any) => {
        for (const inv of store.invitations.values()) {
          if (where?.tokenHash && inv.tokenHash === where.tokenHash) return { ...inv, tenant: store.tenants.get(inv.tenantId), outlet: null };
          if (where?.id && inv.id === where.id) return { ...inv, tenant: store.tenants.get(inv.tenantId), outlet: null };
        }
        return null;
      },
      findFirst: async ({ where }: any) => {
        for (const inv of store.invitations.values()) {
          if (where?.rawToken && inv.rawToken === where.rawToken) return { ...inv, tenant: store.tenants.get(inv.tenantId), outlet: null };
          if (where?.tokenHash && inv.tokenHash === where.tokenHash) return { ...inv, tenant: store.tenants.get(inv.tenantId), outlet: null };
          if (where?.id && inv.id === where.id) return { ...inv, tenant: store.tenants.get(inv.tenantId), outlet: null };
        }
        return null;
      },
      findMany: async ({ where, select }: any) =>
        [...store.invitations.values()]
          .filter(
            (inv) =>
              (!where?.tenantId || inv.tenantId === where.tenantId) &&
              (!where?.email || inv.email === where.email)
          )
          .map((inv) => {
            const full = { ...inv, outlet: inv.outletId ? store.outlets.find((o) => o.id === inv.outletId) : null };
            if (!select) return full;
            const proj: Record<string, any> = {};
            for (const [k, v] of Object.entries(select)) {
              if (v) proj[k] = (full as any)[k];
            }
            return proj;
          }),
      create: async ({ data }: any) => {
        const inv = { id: `inv_${store.invitations.size + 1}`, createdAt: new Date(), ...data };
        store.invitations.set(inv.id, inv);
        return inv;
      },
      update: async ({ where, data }: any) => {
        const inv = store.invitations.get(where.id);
        if (inv) Object.assign(inv, data);
        return inv;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const inv of store.invitations.values()) {
          if (where?.id && inv.id !== where.id) continue;
          if (where?.acceptedAt === null && inv.acceptedAt !== null && inv.acceptedAt !== undefined) continue;
          if (where?.revokedAt === null && inv.revokedAt !== null && inv.revokedAt !== undefined) continue;
          if (where?.expiresAt?.gt && !(inv.expiresAt > where.expiresAt.gt)) continue;
          Object.assign(inv, data);
          count += 1;
        }
        return { count };
      },
    },
    order: {
      findMany: async ({ where }: any) =>
        [...store.orders.values()].filter((o) => {
          if (where?.tenantId && o.tenantId !== where.tenantId) return false;
          if (where?.outletId) {
            if (typeof where.outletId === "string" && o.outletId !== where.outletId) return false;
            if (where.outletId?.in && !where.outletId.in.includes(o.outletId)) return false;
          }
          return true;
        }),
      findUnique: async ({ where }: any) => {
        const o = store.orders.get(where.id);
        if (!o) return null;
        return {
          ...o,
          table: o.tableId ? store.tables.get(o.tableId) : null,
          tenant: store.tenants.get(o.tenantId),
          outlet: store.outlets.find((x) => x.id === o.outletId),
        };
      },
      findFirst: async ({ where }: any) =>
        [...store.orders.values()].find(
          (o) =>
            (!where?.id || o.id === where.id) &&
            (!where?.tenantId || o.tenantId === where.tenantId)
        ) || null,
      updateMany: async ({ where, data }: any) => {
        const o = store.orders.get(where.id);
        if (!o) return { count: 0 };
        if (where?.tenantId && o.tenantId !== where.tenantId) return { count: 0 };
        if (where?.isPaid !== undefined && o.isPaid !== where.isPaid) return { count: 0 };
        Object.assign(o, data);
        return { count: 1 };
      },
    },
    customer: {
      findMany: async ({ where }: any) =>
        [...store.customers.values()].filter((c) => !where?.tenantId || c.tenantId === where.tenantId),
      findFirst: async ({ where }: any) =>
        [...store.customers.values()].find(
          (c) => (!where?.id || c.id === where.id) && (!where?.tenantId || c.tenantId === where.tenantId)
        ) || null,
      updateMany: async ({ where, data }: any) => {
        const c = store.customers.get(where.id);
        if (!c || (where?.tenantId && c.tenantId !== where.tenantId)) return { count: 0 };
        Object.assign(c, data);
        return { count: 1 };
      },
    },
    loyaltyTransaction: {
      create: async ({ data }: any) => data,
    },
    table: {
      findUnique: async ({ where }: any) => store.tables.get(where.id) || null,
      findFirst: async ({ where }: any) =>
        [...store.tables.values()].find(
          (t) =>
            (!where?.id || t.id === where.id) &&
            (!where?.tenantId || t.tenantId === where.tenantId) &&
            (!where?.outletId || t.outletId === where.outletId)
        ) || null,
    },
    taxConfig: {
      findFirst: async ({ where }: any) =>
        [...store.taxConfigs.values()].find(
          (tc) => (!where?.id || tc.id === where.id) && (!where?.tenantId || tc.tenantId === where.tenantId)
        ) || null,
      create: async ({ data }: any) => ({ id: `tax_${store.taxConfigs.size + 1}`, ...data }),
    },
    integrationConfig: {
      findUnique: async () => null,
    },
    restaurantSetting: {
      findUnique: async ({ where }: any) => ({
        tenantId: where?.tenantId || "tenant_a",
        receiptHeader: "Mock Kitchen",
        gstNumber: null,
        fssaiNumber: null,
      }),
    },
    menuItem: {
      findUnique: async ({ where }: any) => store.menuItems.get(where.id) || null,
      findFirst: async ({ where }: any) =>
        [...store.menuItems.values()].find(
          (m) => (!where?.id || m.id === where.id) && (!where?.tenantId || m.tenantId === where.tenantId)
        ) || null,
      findMany: async ({ where }: any) =>
        [...store.menuItems.values()].filter(
          (m) => (!where?.tenantId || m.tenantId === where.tenantId) && (!where?.id?.in || where.id.in.includes(m.id))
        ),
    },
    inventoryItem: {
      findMany: async ({ where }: any) =>
        [] as any[],
    },
    subscription: {
      // Paying tenants (FRD-SUB-01 gates new sales on an active subscription); this suite tests
      // authorization, so every tenant is given a current paid period.
      findMany: async ({ where }: any = {}) =>
        where?.tenantId
          ? [{
              id: `sub_${where.tenantId}`,
              tenantId: where.tenantId,
              status: "ACTIVE",
              currentPeriodStart: new Date(),
              createdAt: new Date(),
              currentPeriodEnd: new Date(Date.now() + 30 * 24 * 3600 * 1000),
              gracePeriodEndsAt: null,
              plan: { slug: "growth", name: "Growth", maxOutlets: 5, maxUsers: 50, featuresJson: "[]" },
            }]
          : [],
    },
    subscriptionPlan: {
      findMany: async () => [],
    },
    tenantPaymentGatewayConfig: {
      findUnique: async ({ where }: any) => store.gatewayConfigs.get(where.tenantId) || null,
    },
    paymentAttempt: {
      findFirst: async () => null,
      create: async ({ data }: any) => {
        const a = { id: `att_${store.paymentAttempts.length + 1}`, ...data };
        store.paymentAttempts.push(a);
        return a;
      },
      updateMany: async () => ({ count: 0 }),
    },
    payment: {
      count: async ({ where }: any) =>
        store.payments.filter((p: any) => p.orderId === where.orderId && where.status.in.includes(p.status)).length,
      findFirst: async () => null,
      create: async ({ data }: any) => {
        const p = { id: `pay_${store.payments.length + 1}`, ...data };
        store.payments.push(p);
        return p;
      },
    },
    webhookEvent: {
      findUnique: async ({ where }: any) => store.webhookEvents.get(where.eventId) || null,
      create: async ({ data }: any) => {
        const ev = { id: `wh_${store.webhookEvents.size + 1}`, ...data };
        store.webhookEvents.set(data.eventId, ev);
        return ev;
      },
      update: async ({ where, data }: any) => data,
    },
    demoRequest: {
      findMany: async () => store.demoRequests,
    },
    pendingRegistration: {
      findMany: async () => store.pendingRegistrations,
      findUnique: async ({ where }: any) => store.pendingRegistrations.find((p) => p.id === where.id) || null,
      findFirst: async () => null,
    },
    auditLog: {
      create: async ({ data }: any) => {
        store.auditLogs.push(data);
        return data;
      },
      findMany: async ({ where }: any) => store.auditLogs.filter((l) => l.tenantId === where.tenantId),
    },
  };

  let strictPrisma: any;
  const makeProxy = (inTx: boolean): any =>
    new Proxy(mockDelegates, {
      get(target, prop) {
        if (prop === "then" || typeof prop === "symbol") return undefined;
        if (prop === "$transaction") {
          return async (arg: any) => {
            if (inTx) {
              const errMsg = "NestedPrismaTransactionError: nested $transaction forbidden";
              unexpectedErrors.push(errMsg);
              throw new Error(errMsg);
            }
            const txClient = makeProxy(true);
            return typeof arg === "function" ? arg(txClient) : Promise.all(arg);
          };
        }
        if (inTx && prop === "$executeRaw") {
          return async (strings: TemplateStringsArray) => {
            const sqlText = Array.isArray(strings) ? strings.join("") : String(strings);
            if (!sqlText.includes("pg_catalog.set_config")) {
              const errMsg = `Unexpected raw SQL inside tx: ${sqlText}`;
              unexpectedErrors.push(errMsg);
              throw new Error(errMsg);
            }
            return 1;
          };
        }
        if (prop === "$queryRaw") {
          return async () => [{ allowed: true, current_count: 1, reset_at: new Date(Date.now() + 60000) }];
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
            const mName = String(method);
            if (typeof dTarget[mName] !== "function") {
              const errMsg = `Unexpected Prisma method call: prisma.${key}.${mName}`;
              unexpectedErrors.push(errMsg);
              throw new Error(errMsg);
            }
            return dTarget[mName];
          },
        });
      },
    });
  strictPrisma = makeProxy(false);

  (globalThis as any).prisma = strictPrisma;
  const { encryptSecret } = await import("../src/lib/encryption");
  store.gatewayConfigs.get("tenant_b").keySecretEncrypted = encryptSecret("secret_b_key");
  store.gatewayConfigs.get("tenant_b").webhookSecretEncrypted = encryptSecret("attacker_b_webhook_secret");
  await import("../src/lib/db");

  const { resolveTenantId } = await import("../src/lib/auth");
  const { requireStaffContext } = await import("../src/lib/server-auth");
  const ordersRoute = await import("../src/app/api/orders/route");
  const customersRoute = await import("../src/app/api/customers/route");
  const loyaltyRoute = await import("../src/app/api/customers/loyalty/route");
  const onboardingStepRoute = await import("../src/app/api/onboarding/step/route");
  const staffRoute = await import("../src/app/api/staff/route");
  const staffActivityRoute = await import("../src/app/api/staff/activity/route");
  const invAcceptRoute = await import("../src/app/api/staff/invitations/accept/route");
  const invitationsRoute = await import("../src/app/api/staff/invitations/route");
  const tablesRoute = await import("../src/app/api/tables/route");
  const taxRoute = await import("../src/app/api/tax/route");
  const recipesRoute = await import("../src/app/api/recipes/route");
  const createIntentRoute = await import("../src/app/api/payments/create-intent/route");
  const phonepeStatusRoute = await import("../src/app/api/payments/phonepe/status/route");
  const razorpayWebhookRoute = await import("../src/app/api/webhooks/razorpay/route");
  const demoRequestsRoute = await import("../src/app/api/demo-requests/route");
  const platformTenantsRoute = await import("../src/app/api/platform/tenants/route");
  const pendingRegRoute = await import("../src/app/api/pending-registrations/route");

  const clerkToUser: Record<string, string> = {
    clerk_owner_a: "user_owner_a",
    clerk_mgr_a: "user_mgr_a",
    clerk_staff_a1: "user_staff_a1",
    clerk_susp_a: "user_suspended_a",
    clerk_owner_b: "user_owner_b",
    clerk_invitee: "user_invitee",
    clerk_wrong: "user_wrong_email",
  };

  const setUser = (clerkId: string | null, orgId: string | null = null, cookies: Record<string, string> = {}) => {
    authState.clerkUserId = clerkId;
    authState.orgId = orgId;
    const nextCookies: Record<string, string> = { ...cookies };
    if (clerkId && clerkToUser[clerkId] && !nextCookies["restronex_session"]) {
      const uid = clerkToUser[clerkId];
      nextCookies["restronex_session"] = jwt.sign(
        { sub: uid, email: emailByClerkId[clerkId], name: uid, isPlatformAdmin: false },
        process.env.JWT_SECRET!,
        { expiresIn: "1h" }
      );
    }
    authState.cookies = nextCookies;
  };

  // TEST 1: Tenant resolution fails closed on forged explicit tenantId, forged org cookie, suspended membership/tenant
  await assert.rejects(() => resolveTenantId("user_owner_b", "tenant_a"), { status: 403 });
  setUser("clerk_owner_b", "org_a", { restronex_org: "tenant_a" });
  const resolvedB = await resolveTenantId("user_owner_b", null);
  assert.notEqual(resolvedB, "tenant_a", "Forged org cookie/Clerk orgId must never resolve foreign tenant");

  // Suspended membership on Tenant A must be rejected with 403 even though user has ACTIVE membership on Tenant B
  setUser("clerk_susp_a");
  await assert.rejects(() => requireStaffContext({ tenantId: "tenant_a" }), { status: 403 });

  // TEST 2: Cross-tenant & cross-outlet Order isolation
  setUser("clerk_owner_b", "org_b");
  const crossOrdersGet = await ordersRoute.GET(new NextRequest("http://localhost/api/orders?tenantId=tenant_a"));
  assert.equal(crossOrdersGet.status, 403, "Owner B reading Tenant A orders must fail 403");

  const crossOrderPost = await ordersRoute.POST(
    new NextRequest("http://localhost/api/orders", {
      method: "POST",
      body: JSON.stringify({
        tenantId: "tenant_b",
        outletId: "outlet_b1",
        type: "DINE_IN",
        tableId: "table_a1",
        items: [{ menuItemId: "item_a1", name: "Masala Dosa", quantity: 1, unitPricePaise: 15000 }],
      }),
    })
  );
  assert.equal(crossOrderPost.status, 403, "Foreign tableId on POST /api/orders rejected 403");

  const crossOrderPatch = await ordersRoute.PATCH(
    new NextRequest("http://localhost/api/orders", {
      method: "PATCH",
      body: JSON.stringify({ orderId: "order_a1", status: "CANCELLED" }),
    })
  );
  assert.equal(crossOrderPatch.status, 403, "Owner B cancelling Tenant A order must fail 403");

  // Outlet-restricted Staff A1 (outlet_a1 only)
  setUser("clerk_staff_a1", "org_a");
  const staffA1AllOrders = await ordersRoute.GET(new NextRequest("http://localhost/api/orders?tenantId=tenant_a"));
  assert.equal(staffA1AllOrders.status, 200);
  const staffA1Json = await staffA1AllOrders.json();
  assert.equal(staffA1Json.length, 1);
  assert.equal(staffA1Json[0].outletId, "outlet_a1", "Unscoped GET /api/orders leaks only outlet_a1 orders");

  const staffA1ForeignOutlet = await ordersRoute.GET(new NextRequest("http://localhost/api/orders?tenantId=tenant_a&outletId=outlet_a2"));
  assert.equal(staffA1ForeignOutlet.status, 403, "Staff A1 requesting outlet_a2 must fail 403");

  const staffA1ForeignPatch = await ordersRoute.PATCH(
    new NextRequest("http://localhost/api/orders", {
      method: "PATCH",
      body: JSON.stringify({ orderId: "order_a2", status: "PREPARING" }),
    })
  );
  assert.equal(staffA1ForeignPatch.status, 403, "Staff A1 mutating outlet_a2 order must fail 403");

  // TEST 3: Cross-tenant Customer & Loyalty REVERSE IDOR
  setUser("clerk_owner_b", "org_b");
  const crossCustGet = await customersRoute.GET(new NextRequest("http://localhost/api/customers?tenantId=tenant_a"));
  assert.equal(crossCustGet.status, 403);

  const loyaltyReverseRes = await loyaltyRoute.POST(
    new NextRequest("http://localhost/api/customers/loyalty", {
      method: "POST",
      body: JSON.stringify({ tenantId: "tenant_b", action: "REVERSE", orderId: "order_a1", points: 50 }),
    })
  );
  assert.equal(loyaltyReverseRes.status, 404, "Cross-tenant loyalty REVERSE IDOR must not find Tenant A order");
  assert.equal(store.customers.get("cust_a1").loyaltyPoints, 200, "Tenant A customer loyalty untouched");

  // TEST 4: Role escalation (Onboarding & Staff) + token redaction
  setUser("clerk_staff_a1", "org_a");
  const cashierOnboard = await onboardingStepRoute.POST(
    new NextRequest("http://localhost/api/onboarding/step", {
      method: "POST",
      body: JSON.stringify({ tenantId: "tenant_a", step: 2, name: "Hacked" }),
    })
  );
  assert.equal(cashierOnboard.status, 403, "Non-owner onboarding modification must fail 403");

  setUser("clerk_mgr_a", "org_a");
  const mgrInviteOwner = await staffRoute.POST(
    new NextRequest("http://localhost/api/staff", {
      method: "POST",
      body: JSON.stringify({ tenantId: "tenant_a", email: "evil@test.local", role: "OWNER" }),
    })
  );
  assert.equal(mgrInviteOwner.status, 403, "Manager inviting OWNER role must fail 403");

  const mgrPromoteOwner = await staffRoute.PATCH(
    new NextRequest("http://localhost/api/staff", {
      method: "PATCH",
      body: JSON.stringify({ membershipId: "mem_mgr_a", role: "OWNER" }),
    })
  );
  assert.equal(mgrPromoteOwner.status, 403, "Manager self-promoting to OWNER must fail 403");

  setUser("clerk_owner_a", "org_a");
  const staffListRes = await staffRoute.GET(new NextRequest("http://localhost/api/staff?tenantId=tenant_a"));
  assert.equal(staffListRes.status, 200);
  const staffListJson = await staffListRes.json();
  assert.equal(staffListJson.pendingInvitations[0]?.rawToken, undefined, "GET /api/staff must never leak rawToken");
  assert.equal(staffListJson.pendingInvitations[0]?.tokenHash, undefined, "GET /api/staff must never leak tokenHash");

  // TEST 5: Staff invitation acceptance & enumeration
  setUser(null);
  const unauthEnum = await invitationsRoute.GET(new NextRequest("http://localhost/api/staff/invitations?email=invitee@a.local"));
  assert.equal(unauthEnum.status, 401, "Unauthenticated email invitation lookup blocked");

  const forgedAccept = await invAcceptRoute.POST(
    new NextRequest("http://localhost/api/staff/invitations/accept", {
      method: "POST",
      body: JSON.stringify({ token: "raw_invite_secret_xyz", clerkUserId: "clerk_wrong", email: "invitee@a.local" }),
    })
  );
  assert.equal(forgedAccept.status, 401, "Unauthenticated invitation accept with forged body rejected");

  setUser("clerk_wrong");
  const wrongEmailAccept = await invAcceptRoute.POST(
    new NextRequest("http://localhost/api/staff/invitations/accept", {
      method: "POST",
      body: JSON.stringify({ token: "raw_invite_secret_xyz" }),
    })
  );
  assert.equal(wrongEmailAccept.status, 403, "Wrong Clerk email accepting invitation rejected 403");

  setUser("clerk_invitee");
  const validAccept = await invAcceptRoute.POST(
    new NextRequest("http://localhost/api/staff/invitations/accept", {
      method: "POST",
      body: JSON.stringify({ token: "raw_invite_secret_xyz" }),
    })
  );
  assert.equal(validAccept.status, 200, "Matching verified Clerk email accepts invitation");

  // TEST 6: Cross-tenant Tables / Tax / Recipes / Activity IDORs
  setUser("clerk_owner_a", "org_a");
  const crossTableMove = await tablesRoute.PATCH(
    new NextRequest("http://localhost/api/tables", {
      method: "PATCH",
      body: JSON.stringify({ action: "MOVE_ORDER", tableId: "table_a1", targetTableId: "table_b1" }),
    })
  );
  assert.ok([403, 404].includes(crossTableMove.status), "Cross-tenant table MOVE_ORDER rejected (403/404 fail-closed)");

  const crossTaxUpdate = await taxRoute.POST(
    new NextRequest("http://localhost/api/tax", {
      method: "POST",
      body: JSON.stringify({ tenantId: "tenant_a", id: "tax_b1", name: "Hacked Tax", rateBps: 0 }),
    })
  );
  assert.equal(crossTaxUpdate.status, 404, "Updating foreign tenant taxConfig rejected 404");
  assert.equal(store.taxConfigs.get("tax_b1").name, "Beta GST 5%");

  const crossRecipe = await recipesRoute.POST(
    new NextRequest("http://localhost/api/recipes", {
      method: "POST",
      body: JSON.stringify({ tenantId: "tenant_a", menuItemId: "item_b1", ingredients: [] }),
    })
  );
  assert.equal(crossRecipe.status, 403, "Creating recipe on foreign menuItemId rejected 403");

  setUser("clerk_owner_b", "org_b");
  const crossActivity = await staffActivityRoute.GET(new NextRequest("http://localhost/api/staff/activity?tenantId=tenant_a"));
  assert.equal(crossActivity.status, 403, "Cross-tenant audit activity rejected 403");

  // TEST 7: QR & Payment route boundary
  setUser(null);
  const unauthIntent = await createIntentRoute.POST(
    new NextRequest("http://localhost/api/payments/create-intent", {
      method: "POST",
      body: JSON.stringify({ orderId: "order_a1", qrToken: "wrong_token" }),
    })
  );
  assert.equal(unauthIntent.status, 401, "Invalid QR token rejected 401 when unauthenticated");

  const validQrIntent = await createIntentRoute.POST(
    new NextRequest("http://localhost/api/payments/create-intent", {
      method: "POST",
      body: JSON.stringify({ orderId: "order_a1", qrToken: "qr_secret_a1" }),
    })
  );
  assert.equal(validQrIntent.status, 200, "Valid customer table QR token still works");

  const unauthPhonePeStatus = await phonepeStatusRoute.GET(
    new NextRequest("http://localhost/api/payments/phonepe/status?orderId=order_a1&txnId=TXN_1&token=wrong")
  );
  assert.ok([401, 403].includes(unauthPhonePeStatus.status), "Unauthenticated invalid PhonePe QR status rejected");

  // TEST 8: Cross-tenant Razorpay webhook secret substitution exploit blocked
  const forgedWebhookBody = JSON.stringify({
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: "pay_cross_forged",
          amount: 50000,
          currency: "INR",
          notes: { tenantId: "tenant_b", orderId: "order_a1" },
        },
      },
    },
  });
  const forgedSig = crypto.createHmac("sha256", "attacker_b_webhook_secret").update(forgedWebhookBody).digest("hex");
  const crossWebhookRes = await razorpayWebhookRoute.POST(
    new NextRequest("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: { "x-razorpay-signature": forgedSig },
      body: forgedWebhookBody,
    })
  );
  assert.equal(crossWebhookRes.status, 403, "Cross-tenant webhook signature substitution must fail 403");
  assert.equal(store.orders.get("order_a1").isPaid, false, "Order A1 must remain UNPAID");

  // TEST 9: Platform admin endpoint protection against normal tenant owners
  setUser("clerk_owner_a", "org_a");
  const ownerDemoRes = await demoRequestsRoute.GET();
  assert.equal(ownerDemoRes.status, 403, "Regular owner blocked from platform /api/demo-requests GET");

  const ownerPlatformTenants = await platformTenantsRoute.GET(new NextRequest("http://localhost/api/platform/tenants"));
  assert.equal(ownerPlatformTenants.status, 403, "Regular owner blocked from /api/platform/tenants");

  const ownerPendingReg = await pendingRegRoute.GET(new NextRequest("http://localhost/api/pending-registrations?email=owner@new.com"));
  assert.equal(ownerPendingReg.status, 403, "Regular owner cannot read someone else's pending registration by email");

  // TEST 10: Spoofed platform admin denied, verified platform admin explicit opt-in permitted
  await assert.rejects(
    () =>
      resolveTenantId("user_owner_b", "tenant_a", {
        allowPlatformAdmin: true,
        verifiedPlatformAdmin: false,
      }),
    { status: 403 }
  );
  const verifiedAdminTenant = await resolveTenantId("user_owner_b", "tenant_a", {
    allowPlatformAdmin: true,
    verifiedPlatformAdmin: true,
  });
  assert.equal(verifiedAdminTenant, "tenant_a", "Verified platform admin explicit opt-in resolves requested tenant");

  assert.equal(unexpectedErrors.length, 0, `Unexpected runtime errors: ${unexpectedErrors.join("; ")}`);
  console.log("AUTHORIZATION_TEST_SUITE_PASSED", {
    scenariosPassed: 10,
    totalAssertionsVerified: "ALL_PHASE_2A_ISOLATION_CHECKS_PASSED",
    unexpectedErrors: unexpectedErrors.length,
  });
}

main().catch((err) => {
  console.error("AUTHORIZATION_TEST_FAILED:", err);
  process.exit(1);
});
