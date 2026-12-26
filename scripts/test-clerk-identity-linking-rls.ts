/**
 * Clerk identity linking regression suite (FRD-SEC-01 follow-up).
 *
 * Runs the REAL route handlers against a throwaway PostgreSQL 17 cluster as the NOBYPASSRLS app role:
 *   - POST /api/staff/invitations/accept
 *   - GET  /staff/auth-callback
 *   - POST /api/webhooks/clerk
 *
 * Clerk is mocked. A Clerk account can list several email addresses, and an address that is not
 * verified proves nothing, so none of these routes may use one to pick, bind or rename a user row,
 * or to hand out an invitation.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import Module, { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { NextRequest } from "next/server";
import { PrismaClient } from "../src/generated/prisma/client";

const PORT = 55473;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATIONS = [
  "20261202000001_comprehensive_rls_and_app_role.sql",
  "20261218000001_outlet_insert_returning_rls_fix.sql",
].map((f) => path.join(ROOT_DIR, "supabase/migrations", f));

type Address = { email: string; verified: boolean };
type ClerkFixture = { primary: number; emails: Address[] };

const verified = (email: string): Address => ({ email, verified: true });
const unverified = (email: string): Address => ({ email, verified: false });

const clerkFixtures: Record<string, ClerkFixture> = {
  // Same address as Owner A, whose row is bound to clk_owner_a.
  clk_same_email: { primary: 0, emails: [verified("ownera@alpha.test")] },
  // Same address as the cashier, whose row is bound to clk_cashier.
  clk_same_as_staff: { primary: 0, emails: [verified("cashier@alpha.test")] },
  // Unverified claim on a row that has no Clerk ID yet.
  clk_unverified_primary: { primary: 0, emails: [unverified("legacy@alpha.test")] },
  // Verified primary address, with someone else's address listed first and not verified.
  clk_mixed: { primary: 1, emails: [unverified("legacy@alpha.test"), verified("mixed@evil.test")] },
  clk_invite_thief: { primary: 0, emails: [unverified("invitee@alpha.test")] },
  clk_newcomer: { primary: 0, emails: [unverified("future@owner.test")] },
  clk_invitee: { primary: 0, emails: [verified("invitee2@alpha.test")] },
  clk_legacy_owner: { primary: 0, emails: [verified("legacy@alpha.test")] },
  clk_platform: { primary: 0, emails: [verified("wafflehousevellore@gmail.com")] },
  clk_platform_unverified: { primary: 0, emails: [unverified("wafflehousevellore@gmail.com")] },
};

const state = {
  clerkUserId: null as string | null,
  headers: {} as Record<string, string>,
  cookies: {} as Record<string, string>,
  clerkCalls: 0,
};

function clerkUser(id: string) {
  state.clerkCalls++;
  const f = clerkFixtures[id];
  if (!f) throw new Error(`no Clerk fixture for ${id}`);
  return {
    id,
    primaryEmailAddressId: `em_${f.primary}`,
    emailAddresses: f.emails.map((e, i) => ({
      id: `em_${i}`,
      emailAddress: e.email,
      verification: { status: e.verified ? "verified" : "unverified" },
    })),
    fullName: "Clerk Person",
  };
}

const bearerSub = (h: string | null | undefined) => h?.match(/^Bearer tok:(.+)$/)?.[1] ?? null;

(globalThis as any).__mockClerkServer = {
  auth: async () => ({ userId: state.clerkUserId, orgId: null }),
  currentUser: async () => (state.clerkUserId ? clerkUser(state.clerkUserId) : null),
  verifyToken: async (token: string) => {
    if (!token.startsWith("tok:")) throw new Error("Token invalid");
    return { sub: token.slice(4) };
  },
  clerkClient: async () => ({
    users: { getUser: async (id: string) => clerkUser(id) },
    organizations: { createOrganizationMembership: async () => ({}) },
    authenticateRequest: async (req: NextRequest) => {
      const sub = state.clerkUserId ?? bearerSub(req.headers.get("authorization"));
      return { isSignedIn: Boolean(sub), toAuth: () => ({ userId: sub }) };
    },
  }),
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@clerk/nextjs/server") return { url: "mock://clerk-server", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url !== "mock://clerk-server") return nextLoad(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: ["auth", "currentUser", "verifyToken", "clerkClient"]
        .map((n) => `export const ${n} = (...a) => globalThis.__mockClerkServer.${n}(...a);`)
        .join("\n"),
    };
  },
});

const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === "next/headers") {
    return {
      headers: async () => new Headers(state.headers),
      cookies: async () => ({
        get: (k: string) => (k in state.cookies ? { name: k, value: state.cookies[k] } : undefined),
        set: (k: string, v: string) => void (state.cookies[k] = v),
        delete: (k: string) => void delete state.cookies[k],
      }),
    };
  }
  if (request === "@clerk/nextjs/server") return (globalThis as any).__mockClerkServer;
  if (request === "@clerk/nextjs/webhooks") {
    return { verifyWebhook: async (req: NextRequest) => JSON.parse(await req.text()) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const sessionSubject = (token: string | undefined) =>
  token ? String((jwt.verify(token, process.env.JWT_SECRET!) as jwt.JwtPayload).sub) : null;

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rnx-id-"));
  const dataDir = path.join(tmpDir, "pgdata");
  const bin = (tool: string, args: string[]) =>
    execFileSync(path.join(PG_BIN, tool), args, { stdio: "pipe", encoding: "utf8" });
  let admin: pg.Pool | null = null;
  let appPool: pg.Pool | null = null;
  const failures: string[] = [];
  let passed = 0;

  try {
    bin("initdb", ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"]);
    bin("pg_ctl", ["-D", dataDir, "-l", path.join(tmpDir, "pg.log"), "-o", `-p ${PORT} -k ${tmpDir} -h 127.0.0.1`, "-w", "start"]);

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
    const appUrl = `postgresql://app_login:testpass@127.0.0.1:${PORT}/postgres`;
    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;
    process.env.JWT_SECRET = "isolated_identity_linking_jwt_secret_0123456789";
    process.env.CLERK_SECRET_KEY = "sk_test_dummy_for_isolated_unit_mock";

    admin = new pg.Pool({ connectionString: adminUrl, max: 2 });
    const db = admin;
    await db.query(
      execFileSync(
        path.join(ROOT_DIR, "node_modules/.bin/prisma"),
        ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
        { cwd: ROOT_DIR, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }
      )
    );
    await db.query(`CREATE ROLE app_login LOGIN PASSWORD 'testpass' NOBYPASSRLS;`);
    for (const file of MIGRATIONS) await db.query(fs.readFileSync(file, "utf8"));
    await db.query(`GRANT restronex_app TO app_login;`);

    const reset = async () => {
      state.clerkUserId = null;
      state.headers = {};
      state.cookies = {};
      await db.query(`TRUNCATE "User", "Tenant", "WebhookEvent", "AuditLog" CASCADE`);
      await db.query(`
        INSERT INTO "User" (id, "clerkId", email, name, role, "isPlatformAdmin", "passwordHash", "updatedAt") VALUES
          ('u_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, NULL, NOW() - interval '1 day'),
          ('u_legacy', NULL, 'legacy@alpha.test', 'Legacy Owner', 'OWNER', false, 'old-password-hash', NOW() - interval '1 day'),
          ('u_mixed', 'clk_mixed_known', 'known@evil.test', 'Known', 'OWNER', false, NULL, NOW() - interval '1 day'),
          ('u_cashier', 'clk_cashier', 'cashier@alpha.test', 'Cashier', 'STAFF', false, NULL, NOW() - interval '1 day');
        INSERT INTO "Tenant" (id, "clerkOrgId", name, slug, "businessType", email, phone, status, "onboardingComplete", "updatedAt") VALUES
          ('ten_a', 'org_a', 'Alpha', 'alpha', 'Restaurant', 'ownera@alpha.test', '9999999991', 'ACTIVE', true, NOW()),
          ('ten_l', 'org_l', 'Legacy', 'legacy', 'Restaurant', 'legacy@alpha.test', '9999999992', 'ACTIVE', true, NOW());
        INSERT INTO "Membership" (id, "userId", "tenantId", role, status, "updatedAt") VALUES
          ('mem_a', 'u_owner_a', 'ten_a', 'OWNER', 'ACTIVE', NOW() - interval '1 day'),
          ('mem_l', 'u_legacy', 'ten_l', 'OWNER', 'ACTIVE', NOW() - interval '1 day'),
          ('mem_c', 'u_cashier', 'ten_a', 'CASHIER', 'ACTIVE', NOW() - interval '1 day');
        INSERT INTO "StaffInvitation" (id, "tenantId", email, role, "tokenHash", "rawToken", "expiresAt") VALUES
          ('inv_1', 'ten_a', 'invitee@alpha.test', 'MANAGER', 'hash-one', 'raw-one', NOW() + interval '7 days'),
          ('inv_2', 'ten_a', 'invitee2@alpha.test', 'CASHIER', 'hash-two', 'raw-two', NOW() + interval '7 days');
        INSERT INTO "StaffInvitation" (id, "tenantId", email, role, "tokenHash", "expiresAt", "acceptedAt") VALUES
          ('inv_3', 'ten_a', 'cashier@alpha.test', 'CASHIER', 'hash-three', NOW() + interval '6 days', NOW() - interval '1 day');
      `);
    };

    appPool = new pg.Pool({ connectionString: appUrl, max: 1 });
    (globalThis as any).prisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
    const { POST: acceptPOST } = await import("../src/app/api/staff/invitations/accept/route");
    const { GET: callbackGET } = await import("../src/app/staff/auth-callback/route");
    const { POST: webhookPOST } = await import("../src/app/api/webhooks/clerk/route");

    const { getSession } = await import("../src/lib/auth");
    const { signLegacySession } = await import("../src/lib/security/jwt");

    const accept = (sub: string, body: Record<string, unknown> = {}) => {
      state.headers = { authorization: `Bearer tok:${sub}` };
      return acceptPOST(
        new NextRequest("http://localhost/api/staff/invitations/accept", {
          method: "POST",
          headers: state.headers,
          body: JSON.stringify(body),
        })
      );
    };
    const callback = (sub: string) => {
      state.clerkUserId = sub;
      return callbackGET(new NextRequest("http://localhost/staff/auth-callback"));
    };
    let seq = 0;
    const webhook = async (type: string, data: Record<string, unknown>) => {
      const res = await webhookPOST(
        new NextRequest("http://localhost/api/webhooks/clerk", {
          method: "POST",
          headers: { "svix-id": `evt_${++seq}` },
          body: JSON.stringify({ type, data: { updated_at: Date.now(), ...data } }),
        })
      );
      assert.equal(res.status, 200, `webhook ${type} status`);
    };
    const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
    const user = (id: string) => one(`SELECT * FROM "User" WHERE id = $1`, [id]);

    const check = async (label: string, fn: () => Promise<void>) => {
      await reset();
      try {
        await fn();
        passed += 1;
        console.log(`  PASS ${label}`);
      } catch (err) {
        failures.push(label);
        console.log(`  FAIL ${label}\n       ${(err as Error).message.split("\n")[0]}`);
      }
    };

    console.log("Invitation acceptance");
    await check("another Clerk account with the owner's email gets no session for the owner", async () => {
      const res = await accept("clk_same_email");
      assert.equal(sessionSubject(state.cookies.restronex_session), null, "a session was issued for the owner");
      assert.equal(res.status, 401);
      assert.equal((await user("u_owner_a")).clerkId, "clk_owner_a");
    });
    await check("another Clerk account with a staff member's email gets no session for them", async () => {
      const res = await accept("clk_same_as_staff");
      assert.equal(sessionSubject(state.cookies.restronex_session), null, "a session was issued for the staff member");
      assert.equal(res.status, 401);
    });
    await check("an unverified email does not bind an unlinked account", async () => {
      const res = await accept("clk_unverified_primary");
      assert.equal((await user("u_legacy")).clerkId, null, "the account was bound to the attacker");
      assert.equal(sessionSubject(state.cookies.restronex_session), null);
      assert.equal(res.status, 401);
    });
    await check("an unverified email cannot claim an invitation without its token", async () => {
      const res = await accept("clk_invite_thief");
      assert.notEqual(res.status, 200);
      assert.equal((await one(`SELECT "acceptedAt" FROM "StaffInvitation" WHERE id = 'inv_1'`)).acceptedAt, null);
      assert.equal((await one(`SELECT COUNT(*)::int AS n FROM "Membership"`)).n, 3);
    });
    // The row stores an invited address, but Clerk does not report that address as verified.
    const linkThiefToInvitedAddress = () =>
      db.query(
        `INSERT INTO "User" (id, "clerkId", email, name, role, "updatedAt") VALUES ('u_thief', 'clk_invite_thief', 'invitee@alpha.test', 'Thief', 'STAFF', NOW())`
      );
    await check("a linked account whose stored email is unverified cannot claim an invitation without its token", async () => {
      await linkThiefToInvitedAddress();
      const res = await accept("clk_invite_thief");
      assert.notEqual(res.status, 200);
      assert.equal((await one(`SELECT "acceptedAt" FROM "StaffInvitation" WHERE id = 'inv_1'`)).acceptedAt, null);
    });
    await check("a verified email still accepts its invitation without a token", async () => {
      const res = await accept("clk_invitee");
      assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
      const mem = await one(
        `SELECT m.role FROM "Membership" m JOIN "User" u ON u.id = m."userId" WHERE u."clerkId" = 'clk_invitee'`
      );
      assert.equal(mem.role, "CASHIER");
    });

    console.log("Staff callback");
    await check("an unverified secondary email does not bind an unlinked account", async () => {
      await callback("clk_mixed");
      const row = await user("u_legacy");
      assert.equal(row.clerkId, null, "the account was bound to the attacker");
      assert.equal(row.passwordHash, "old-password-hash");
    });
    await check("an unverified email is not redirected with an invitation token", async () => {
      const res = await callback("clk_invite_thief");
      assert.ok(!(res.headers.get("location") || "").includes("raw-one"), "the invitation token was disclosed");
    });
    await check("a linked account whose stored email is unverified is not sent the invitation token", async () => {
      await linkThiefToInvitedAddress();
      const res = await callback("clk_invite_thief");
      assert.match(res.headers.get("location") || "", /error=no_membership$/);
    });
    await check("a password session never carries platform-admin rights", async () => {
      await db.query(
        `INSERT INTO "User" (id, email, name, role, "isPlatformAdmin", "updatedAt") VALUES ('u_padmin', 'padmin@alpha.test', 'P Admin', 'OWNER', true, NOW())`
      );
      const token = signLegacySession({ sub: "u_padmin", email: "padmin@alpha.test", isPlatformAdmin: true });
      state.cookies = { restronex_session: token };
      const session = await getSession();
      assert.equal(session.userId, "u_padmin");
      assert.equal(session.user?.isPlatformAdmin, false);
      const res = await callbackGET(
        new NextRequest("http://localhost/staff/auth-callback", { headers: { cookie: `restronex_session=${token}` } })
      );
      assert.match(res.headers.get("location") || "", /error=no_membership$/, "treated as a platform admin");
    });
    await check("the platform owner's email is asked from Clerk once, not on every request", async () => {
      await db.query(
        `INSERT INTO "User" (id, "clerkId", email, name, role, "isPlatformAdmin", "updatedAt") VALUES ('u_plat', 'clk_platform', 'wafflehousevellore@gmail.com', 'Owner', 'PLATFORM_OWNER', true, NOW())`
      );
      const realNow = Date.now;
      try {
        state.clerkUserId = "clk_platform";
        state.clerkCalls = 0;
        for (let i = 0; i < 3; i++) assert.equal((await getSession()).user?.isPlatformAdmin, true);
        assert.equal(state.clerkCalls, 1);

        // The phone app signs in with a bearer token and shares the same answer.
        state.clerkUserId = null;
        state.headers = { authorization: "Bearer tok:clk_platform" };
        assert.equal((await getSession()).user?.isPlatformAdmin, true);
        assert.equal(state.clerkCalls, 1);
        state.headers = {};
        state.clerkUserId = "clk_platform";

        // Losing the role in the database counts at once, whatever was remembered.
        await db.query(`UPDATE "User" SET "isPlatformAdmin" = false WHERE id = 'u_plat'`);
        assert.equal((await getSession()).user?.isPlatformAdmin, false);
        await db.query(`UPDATE "User" SET "isPlatformAdmin" = true WHERE id = 'u_plat'`);

        // Clerk is asked again after five minutes, and an email that is no longer verified loses the rights.
        clerkFixtures.clk_platform = clerkFixtures.clk_platform_unverified;
        Date.now = () => realNow() + 5 * 60 * 1000 + 1000;
        for (let i = 0; i < 2; i++) assert.equal((await getSession()).user?.isPlatformAdmin, false);
        assert.equal(state.clerkCalls, 3, "an unverified answer must not be remembered");
      } finally {
        Date.now = realNow;
      }
    });
    await check("a verified email is still sent to its invitation", async () => {
      const res = await callback("clk_invitee");
      assert.match(res.headers.get("location") || "", /accept-invitation\?token=raw-two$/);
    });
    await check("the verified owner still links and signs in, and the old password is dropped", async () => {
      const res = await callback("clk_legacy_owner");
      const row = await user("u_legacy");
      assert.equal(row.clerkId, "clk_legacy_owner");
      assert.equal(row.passwordHash, null);
      assert.equal(sessionSubject(res.cookies.get("restronex_session")?.value), "u_legacy");
    });

    await check("a password session taken before the owner links is dead afterwards and is never renewed", async () => {
      process.env.RESTRONEX_BUILD_EPOCH = String(Math.floor(Date.now() / 1000) - 3600);
      try {
        const squatter = signLegacySession({ sub: "u_legacy", email: "legacy@alpha.test" });
        const present = () => {
          state.clerkUserId = null;
          state.cookies = { restronex_session: squatter };
          return callbackGET(
            new NextRequest("http://localhost/staff/auth-callback", { headers: { cookie: `restronex_session=${squatter}` } })
          );
        };
        const before = await present();
        assert.match(before.headers.get("location") || "", /\/staff\/dashboard$/);
        assert.equal(before.cookies.get("restronex_session"), undefined, "a password session was renewed");

        const owner = await callback("clk_legacy_owner");
        const ownerToken = owner.cookies.get("restronex_session")!.value;

        const after = await present();
        assert.match(after.headers.get("location") || "", /\/staff\/login/);
        assert.equal((await getSession()).userId, null);
        state.cookies = { restronex_session: ownerToken };
        assert.equal((await getSession()).userId, "u_legacy", "the owner's own session keeps working");
      } finally {
        delete process.env.RESTRONEX_BUILD_EPOCH;
      }
    });
    await check("an invitation replaces the plain STAFF row the webhook may have created first", async () => {
      await accept("clk_invitee", { token: "not-a-token" }); // creates the user row only
      const u = await one(`SELECT id FROM "User" WHERE "clerkId" = 'clk_invitee'`);
      await db.query(`INSERT INTO "Membership" (id, "userId", "tenantId", role, status) VALUES ('mem_i', $1, 'ten_a', 'STAFF', 'ACTIVE')`, [u.id]);
      const res = await accept("clk_invitee");
      assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
      assert.equal((await one(`SELECT role FROM "Membership" WHERE id = 'mem_i'`)).role, "CASHIER");
    });

    console.log("Session");
    await check("a first visit with an unverified address does not reserve it", async () => {
      state.clerkUserId = "clk_newcomer";
      const { userId } = await getSession();
      assert.equal((await user(userId!)).email, "clk_newcomer@clerk.local");
    });

    console.log("Clerk webhook");
    await check("an unverified address is not reserved by a new account", async () => {
      await webhook("user.created", {
        id: "clk_new",
        primary_email_address_id: "em_0",
        email_addresses: [{ id: "em_0", email_address: "future@owner.test", verification: { status: "unverified" } }],
      });
      assert.equal((await one(`SELECT email FROM "User" WHERE "clerkId" = 'clk_new'`)).email, "clk_new@clerk.local");
    });
    await check("an unverified address does not replace the stored email", async () => {
      await webhook("user.updated", {
        id: "clk_mixed_known",
        primary_email_address_id: "em_1",
        email_addresses: [
          { id: "em_0", email_address: "invitee@alpha.test", verification: { status: "unverified" } },
          { id: "em_1", email_address: "known@evil.test", verification: { status: "verified" } },
        ],
      });
      assert.equal((await user("u_mixed")).email, "known@evil.test");
    });
    await check("an unverified primary address does not replace the stored email", async () => {
      await webhook("user.updated", {
        id: "clk_mixed_known",
        primary_email_address_id: "em_0",
        email_addresses: [{ id: "em_0", email_address: "invitee@alpha.test", verification: { status: "unverified" } }],
      });
      assert.equal((await user("u_mixed")).email, "known@evil.test");
    });
    await check("a verified change of primary address is still synced", async () => {
      await webhook("user.updated", {
        id: "clk_mixed_known",
        primary_email_address_id: "em_1",
        email_addresses: [
          { id: "em_0", email_address: "known@evil.test", verification: { status: "verified" } },
          { id: "em_1", email_address: "new@evil.test", verification: { status: "verified" } },
        ],
      });
      assert.equal((await user("u_mixed")).email, "new@evil.test");
    });
    const membershipEvent = (type: string, clerkId: string, role: string) =>
      webhook(`organizationMembership.${type}`, {
        id: "orgmem_1",
        organization: { id: "org_a" },
        public_user_data: { user_id: clerkId },
        role,
      });
    await check("joining the Clerk organization does not overwrite the role given in the app", async () => {
      await membershipEvent("created", "clk_cashier", "org:member");
      assert.equal((await one(`SELECT role FROM "Membership" WHERE id = 'mem_c'`)).role, "CASHIER");
      await membershipEvent("created", "clk_owner_a", "org:member");
      assert.equal((await one(`SELECT role FROM "Membership" WHERE id = 'mem_a'`)).role, "OWNER");
    });
    await check("a Clerk role change still promotes and demotes an owner", async () => {
      await membershipEvent("updated", "clk_cashier", "org:member");
      assert.equal((await one(`SELECT role FROM "Membership" WHERE id = 'mem_c'`)).role, "CASHIER");
      await membershipEvent("updated", "clk_cashier", "org:admin");
      assert.equal((await one(`SELECT role FROM "Membership" WHERE id = 'mem_c'`)).role, "OWNER");
      await membershipEvent("updated", "clk_cashier", "org:member");
      assert.equal((await one(`SELECT role FROM "Membership" WHERE id = 'mem_c'`)).role, "STAFF");
    });
  } finally {
    await (globalThis as any).prisma?.$disconnect?.().catch(() => {});
    await appPool?.end().catch(() => {});
    await admin?.end().catch(() => {});
    try {
      bin("pg_ctl", ["-D", dataDir, "stop", "-m", "immediate"]);
    } catch {
      // the cluster never started
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
