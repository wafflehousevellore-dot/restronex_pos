/**
 * Subscription lifecycle against a throwaway PostgreSQL 17, connected as the NOBYPASSRLS app role:
 * expiry and lock, reminders and their emails, missed payments, renewal after expiry, new customers who
 * close the browser, refunds, retention and the deletion review. Razorpay and the email provider are faked
 * at the network border only; everything between is the real code.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import Module from "node:module";
import pg from "pg";
import { NextRequest } from "next/server";
import { accessEndsAt, daysUntilEnd, dueCheckpoint, endOfFinalDay, isFreeForLife, lifecycleState, retentionEndsAt } from "../src/lib/subscription-rules";
import { buildReminder } from "../src/lib/subscription-emails";

const ROOT = path.resolve(__dirname, "..");
const PORT = 55486;
const SECRET = "lifecycle_webhook_secret";
const DAY = 24 * 60 * 60 * 1000;
const bin = (t: string) => ["/opt/homebrew/opt/postgresql@17/bin", "/opt/homebrew/bin"].map((d) => path.join(d, t)).find((p) => fs.existsSync(p)) || t;

/** The person the sign-in service would report, with a second factor; null is a visitor. */
let signedIn: Record<string, unknown> | null = null;
const person = (id: string, email: string) => ({
  id,
  twoFactorEnabled: true,
  primaryEmailAddressId: "e1",
  emailAddresses: [{ id: "e1", emailAddress: email, verification: { status: "verified" } }],
});
const load = (Module as any)._load;
(Module as any)._load = function (request: string, ...rest: unknown[]) {
  if (request === "next/headers") {
    return { cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() };
  }
  if (request === "next/navigation") return { ...load.call(this, request, ...rest), useRouter: () => ({ refresh() {} }) };
  if (request === "@clerk/nextjs/server") {
    return {
      auth: async () => ({ userId: signedIn?.id ?? null, sessionId: signedIn && "sess_test", orgId: null, factorVerificationAge: [0, 0] }),
      currentUser: async () => signedIn,
    };
  }
  return load.call(this, request, ...rest);
};

let passed = 0;
let failed = 0;
async function check(name: string, fn: () => unknown) {
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.log(`  [FAIL] ${name}: ${(err as Error).stack?.split("\n").slice(0, 14).join(" | ")}`);
  }
}

function rules() {
  const ist = "Asia/Kolkata";
  const end = new Date("2026-01-31T09:00:00Z"); // 31 January, 14:30 in India
  const at = (iso: string) => ({ timeZone: ist, now: new Date(iso) });
  const sub = { status: "ACTIVE", currentPeriodEnd: end };
  return [
    check("free for life: only an active plan ending 2090 or later, with no reminder due", () => {
      const life = { status: "ACTIVE", currentPeriodEnd: "2099-12-31T12:00:00Z" };
      assert.equal(isFreeForLife(life), true);
      assert.equal(isFreeForLife({ ...life, status: "PENDING" }), false);
      assert.equal(isFreeForLife(sub), false);
      assert.equal(isFreeForLife({ status: "ACTIVE", currentPeriodEnd: new Date(Date.now() + 366 * 10 * DAY) }), false);
      assert.equal(isFreeForLife(null), false);
      assert.equal(lifecycleState(life, { timeZone: ist }), "ACTIVE");
      assert.equal(dueCheckpoint(daysUntilEnd(life.currentPeriodEnd, ist)), null);
    }),
    check("bought until 31 January: open that evening, locked on 1 February, India time", () => {
      assert.equal(endOfFinalDay(end, ist).toISOString(), "2026-01-31T18:29:59.999Z");
      assert.equal(lifecycleState(sub, at("2026-01-31T18:00:00Z")), "PAST_DUE");
      assert.equal(lifecycleState(sub, at("2026-01-31T18:31:00Z")), "EXPIRED");
      assert.ok(accessEndsAt({ currentPeriodEnd: end }, "America/New_York") > accessEndsAt({ currentPeriodEnd: end }, ist));
    }),
    check("states before the end", () => {
      assert.equal(lifecycleState(sub, at("2026-01-20T09:00:00Z")), "ACTIVE");
      assert.equal(lifecycleState(sub, at("2026-01-24T09:00:00Z")), "EXPIRING_SOON");
      assert.equal(lifecycleState({ ...sub, status: "PENDING" }, at("2026-01-20T09:00:00Z")), "PENDING_PAYMENT");
      assert.equal(lifecycleState(sub, { ...at("2026-01-20T09:00:00Z"), tenantStatus: "SUSPENDED" }), "SUSPENDED");
      assert.equal(lifecycleState({ ...sub, status: "EXPIRED" }, { ...at("2026-06-20T09:00:00Z"), deletionReviewOpen: true }), "DELETION_PENDING");
    }),
    check("data is kept for 90 days after access ends", () => {
      assert.equal(Math.round((retentionEndsAt({ currentPeriodEnd: end }, ist).getTime() - endOfFinalDay(end, ist).getTime()) / DAY), 90);
    }),
    check("reminders fall on 7, 5, 3, 1, 0 days before and 1, 3, 7, 15, 30, 60, 85 after, one at a time", () => {
      const hits: number[] = [];
      let last: number | null = null;
      for (let d = 12; d >= -95; d--) {
        const due = dueCheckpoint(d);
        if (due !== null && due !== last) hits.push(d);
        last = due;
      }
      assert.deepEqual(hits, [7, 5, 3, 1, 0, -1, -3, -7, -15, -30, -60, -85]);
      assert.equal(daysUntilEnd(end, ist, new Date("2026-01-30T19:00:00Z")), 0, "00:30 on the 31st in India");
    }),
    check("every reminder has the facts, a link, a contact and safe HTML", () => {
      for (const daysLeft of [7, 5, 3, 1, 0, -1, -3, -7, -15, -30, -60, -85]) {
        const m = buildReminder({ restaurantName: `Tom & "Jo" <b>`, planName: "Growth", periodEnd: end, timeZone: ist, daysLeft, amountDuePaise: 23482, renewUrl: "https://x.test/app/subscription" });
        for (const part of ["Growth", "31 January 2026", "https://x.test/app/subscription", "restronexpos@gmail.com", "234.82"]) {
          assert.ok(m.text.includes(part), `${daysLeft}: ${part}`);
        }
        assert.ok(!m.html.includes("<b>\"") && m.html.includes("Tom &amp; &quot;Jo&quot; &lt;b&gt;"));
        assert.ok(!/undefined|NaN|null/.test(m.text + m.html + m.subject), String(daysLeft));
      }
      const subject = (daysLeft: number) => buildReminder({ restaurantName: "A", planName: "G", periodEnd: end, daysLeft, amountDuePaise: null, renewUrl: "x" }).subject;
      assert.equal(subject(7), "Your RestroNex subscription expires in 7 days.");
      assert.equal(subject(3), "Reminder: Renew your restaurant POS subscription.");
      assert.equal(subject(-1), "Your RestroNex POS subscription has expired.");
      assert.equal(subject(-7), "Your restaurant data is safely retained.");
      assert.equal(subject(-85), "Final reminder: Your restaurant data retention period is ending.");
    }),
  ];
}

async function main() {
  await Promise.all(rules());

  const dir = fs.mkdtempSync("/tmp/restronex_pg17_life_");
  let admin: pg.Pool | null = null;
  try {
    const env = { ...process.env, LC_ALL: "en_US.UTF-8" };
    execFileSync(bin("initdb"), ["-D", dir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"], { stdio: "pipe", env });
    execFileSync(bin("pg_ctl"), ["-D", dir, "-l", `${dir}/log`, "-o", `-p ${PORT} -k ${dir} -h 127.0.0.1`, "-w", "start"], { stdio: "pipe", env });
    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
    const ddl = execFileSync(
      path.join(ROOT, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT, env: { ...process.env, DATABASE_URL: adminUrl, DIRECT_URL: adminUrl }, maxBuffer: 2e7 }
    ).toString();
    admin = new pg.Pool({ connectionString: adminUrl, max: 3 });
    const sql = (f: string) => fs.readFileSync(path.join(ROOT, "supabase/migrations", f), "utf8");
    await admin.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;`);
    await admin.query(ddl);
    await admin.query(sql("20261202000001_comprehensive_rls_and_app_role.sql"));
    await admin.query(sql("20261224120000_subscription_lifecycle.sql"));
    await admin.query(`ALTER ROLE restronex_app WITH LOGIN PASSWORD 'pw'`);
    Object.assign(process.env, {
      DATABASE_URL: `postgresql://restronex_app:pw@127.0.0.1:${PORT}/postgres`,
      DIRECT_URL: adminUrl,
      RAZORPAY_WEBHOOK_SECRET: SECRET,
      RAZORPAY_KEY_ID: "rzp_test_lifecycle",
      RAZORPAY_KEY_SECRET: "lifecycle_key_secret",
      CRON_SECRET: "lifecycle_cron_secret",
      NEXT_PUBLIC_APP_URL: "https://app.example.test",
    });
    for (const k of ["RESEND_API_KEY", "EMAIL_FROM", "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_URL"]) delete process.env[k];

    const orders = new Map<string, any>();
    const captured = new Map<string, any>();
    const mailbox: { key: string; to: string; subject: string }[] = [];
    let mailStatus = 200;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      const pay = url.match(/api\.razorpay\.com\/v1\/orders\/([^/]+)\/payments/);
      if (pay) return json({ items: captured.has(pay[1]) ? [captured.get(pay[1])] : [] });
      const ord = url.match(/api\.razorpay\.com\/v1\/orders\/([^/]+)$/);
      if (ord) return orders.has(ord[1]) ? json(orders.get(ord[1])) : json({}, 404);
      if (url === "https://api.resend.com/emails") {
        if (mailStatus !== 200) return json({ message: "try later" }, mailStatus);
        const b = JSON.parse(init.body);
        mailbox.push({ key: init.headers["Idempotency-Key"], to: b.to[0], subject: b.subject });
        return json({ id: `msg_${mailbox.length}` });
      }
      throw new Error(`Unexpected request to ${url}`);
    }) as typeof fetch;

    const q = async (text: string, args: unknown[] = []) => (await admin!.query(text, args)).rows;
    const iso = (days: number, base = Date.now()) => new Date(base + days * DAY).toISOString();
    const addTenant = async (id: string, endsInDays: number | null, extra: { status?: string; email?: string } = {}) => {
      await q(`INSERT INTO "User" (id,"clerkId",email,name,role,"updatedAt") VALUES ($1,$2,$3,'Owner','OWNER',now())`, [`u_${id}`, `clk_${id}`, `${id}@owner.test`]);
      await q(
        `INSERT INTO "Tenant" (id,"clerkOrgId",name,slug,"businessType",email,phone,status,"timeZone","onboardingComplete","updatedAt")
         VALUES ($1,$2,$3,$1,'Restaurant',$4,'9999900000','ACTIVE','Asia/Kolkata',true,now())`,
        [id, `org_${id}`, `Restaurant ${id}`, extra.email ?? `${id}@test.local`]
      );
      await q(`INSERT INTO "Membership" (id,"userId","tenantId",role,status,"permissionsJson","updatedAt") VALUES ($1,$2,$3,'OWNER','ACTIVE','[]',now())`, [`m_${id}`, `u_${id}`, id]);
      await q(`INSERT INTO "Outlet" (id,"tenantId",name,slug,status,city,address,phone,"updatedAt") VALUES ($1,$2,'Main',$1,'ACTIVE','Vellore','1 St','9999900000',now())`, [`o_${id}`, id]);
      if (endsInDays !== null) {
        await q(
          `INSERT INTO "Subscription" (id,"tenantId","planId",status,"billingCycle","currentPeriodStart","currentPeriodEnd","updatedAt")
           VALUES ($1,$2,'plan_growth',$3,'MONTHLY',$4,$5,now())`,
          [`s_${id}`, id, extra.status ?? "ACTIVE", iso(endsInDays - 30), iso(endsInDays)]
        );
      }
    };
    await q(`INSERT INTO "SubscriptionPlan" (id,name,slug,"priceMonthlyPaise","priceAnnualPaise","maxOutlets","maxUsers","featuresJson","sortOrder","isActive")
             VALUES ('plan_growth','Growth','growth',19900,199000,3,20,'[]',2,true)`);

    const { processSubscriptionRenewalReminders: run } = await import("../src/lib/renewal-reminders");
    const { getEntitlements } = await import("../src/lib/entitlements");
    const { withRlsTransaction } = await import("../src/lib/rls-context");
    const { calcCheckoutTotals } = await import("../src/lib/checkout");
    const { POST: webhookPOST } = await import("../src/app/api/webhooks/razorpay/route");
    const { GET: cronGET } = await import("../src/app/api/cron/subscription-lifecycle/route");
    const { POST: emailPOST } = await import("../src/app/api/webhooks/email/route");
    const price = calcCheckoutTotals({
      planSlug: "growth",
      billingCycle: "MONTHLY",
      outletCount: 1,
      planPricingOverride: (await q(`SELECT * FROM "SubscriptionPlan"`))[0],
    }).totalPaise;

    const sub = async (tenant: string) => (await q(`SELECT * FROM "Subscription" WHERE "tenantId"=$1 ORDER BY "currentPeriodEnd" DESC`, [tenant]))[0];
    const notes = (tenant: string, channel = "EMAIL") =>
      q(`SELECT * FROM "SubscriptionNotification" WHERE "tenantId"=$1 AND channel=$2 ORDER BY "createdAt"`, [tenant, channel]);
    const access = async (tenant: string) =>
      (await getEntitlements(tenant, { userId: `u_${tenant}` })).hasActiveSubscription;
    const openOrder = (id: string, tenant: string, amount = price, user = `u_${tenant}`) => {
      orders.set(id, {
        id, amount, currency: "INR", status: "paid",
        notes: { tenantId: tenant, userId: user, planSlug: "growth", billingCycle: "MONTHLY", outletCount: "1", coupon: "", amountPaise: String(amount) },
      });
      captured.set(id, { id: `pay_${id}`, order_id: id, amount, currency: "INR", status: "captured", notes: [] });
    };
    let evt = 0;
    const webhook = async (event: string, payload: unknown, opts: { secret?: string; id?: string } = {}) => {
      const raw = JSON.stringify({ event, payload });
      return webhookPOST(
        new NextRequest("http://localhost/api/webhooks/razorpay", {
          method: "POST",
          body: raw,
          headers: {
            "x-razorpay-signature": crypto.createHmac("sha256", opts.secret ?? SECRET).update(raw).digest("hex"),
            "x-razorpay-event-id": opts.id ?? `evt_${++evt}`,
          },
        })
      );
    };
    const capturedEvent = (id: string) => ({ payment: { entity: captured.get(id) } });

    // ------------------------------------------------------------------ expiry
    await addTenant("ends7", 7);
    await addTenant("ended1", -1.1);
    await addTenant("ended20", -20);
    await addTenant("other", 200);
    await addTenant("unpaid", 0, { status: "PENDING" });
    await q(`INSERT INTO "Order" (id,"tenantId","outletId","orderNumber",type,"serviceMode",status,"subtotalPaise","taxPaise","totalPaise","isPaid","updatedAt")
             VALUES ('ord_keep','ended1','o_ended1','K-1','DINE_IN','DINE_IN','BILLED',100,0,100,true,now())`);

    await check("the POS is open during the plan and locked the day after it ends", async () => {
      assert.deepEqual([await access("ends7"), await access("ended1"), await access("unpaid")], [true, false, false]);
    });

    const first = await run();
    await check("the job marks ended plans EXPIRED with an audit line and leaves the others alone", async () => {
      assert.deepEqual(first.errors, []);
      assert.deepEqual([(await sub("ends7")).status, (await sub("ended1")).status, (await sub("ended20")).status, (await sub("other")).status, (await sub("unpaid")).status],
        ["ACTIVE", "EXPIRED", "EXPIRED", "ACTIVE", "PENDING"]);
      assert.equal((await q(`SELECT 1 FROM "AuditLog" WHERE action='SUBSCRIPTION_EXPIRED'`)).length, 2);
    });
    await check("each restaurant gets one reminder, the latest that is due; unpaid and distant plans get none", async () => {
      const got = await Promise.all(["ends7", "ended1", "ended20", "other", "unpaid"].map(async (t) => (await notes(t)).map((n) => n.daysBefore)));
      assert.deepEqual(got, [[7], [-1], [-15], [], []]);
    });
    await check("without an email provider nothing is reported as sent; the owner still sees it in the app", async () => {
      const [n] = await notes("ends7");
      assert.deepEqual([n.status, n.providerMessageId, n.lastError], ["PENDING", null, "Email provider is not set up"]);
      assert.equal((await notes("ends7", "IN_APP"))[0].status, "SENT");
      assert.deepEqual([first.emailsSent, mailbox.length], [0, 0]);
    });
    await check("running it again, also twice at the same moment, adds nothing", async () => {
      const [a, b] = await Promise.all([run(), run()]);
      assert.deepEqual([a.remindersSent.length + b.remindersSent.length, a.errors.length + b.errors.length], [0, 0]);
      assert.equal((await q(`SELECT 1 FROM "SubscriptionNotification"`)).length, 6);
    });

    // ------------------------------------------------------------------ email
    process.env.RESEND_API_KEY = "re_fake";
    process.env.EMAIL_FROM = "RestroNex <billing@example.test>";
    await check("a provider outage leaves the reminder waiting and does not stop the job", async () => {
      mailStatus = 503;
      const r = await run();
      assert.deepEqual([r.errors.length, r.emailsSent, r.emailsFailed], [0, 0, 3]);
      const [n] = await notes("ended1");
      assert.equal(n.status, "FAILED");
      assert.equal(n.attempts, 1);
      assert.match(n.lastError, /503/);
      const [w] = await q(`SELECT "nextRetryAt" > (now() at time zone 'UTC') AS waiting FROM "SubscriptionNotification" WHERE id=$1`, [n.id]);
      assert.equal(w.waiting, true);
      assert.equal((await sub("ended1")).status, "EXPIRED");
    });
    await check("the retry sends each one exactly once, even when two runs overlap", async () => {
      mailStatus = 200;
      const later = new Date(Date.now() + 2 * 60 * 60 * 1000);
      await Promise.all([run({ now: later }), run({ now: later })]);
      assert.deepEqual(mailbox.map((m) => m.to).sort(), ["ended1@test.local", "ended20@test.local", "ends7@test.local"]);
      assert.equal(new Set(mailbox.map((m) => m.key)).size, 3);
      const [n] = await notes("ends7");
      assert.equal(n.status, "SENT");
      assert.ok(n.providerMessageId);
      await run({ now: later });
      assert.equal(mailbox.length, 3);
    });
    await check("delivery is only recorded from a signed message", async () => {
      process.env.RESEND_WEBHOOK_SECRET = `whsec_${Buffer.from("delivery-secret").toString("base64")}`;
      const [n] = await notes("ends7");
      const body = JSON.stringify({ type: "email.delivered", data: { email_id: n.providerMessageId, tags: { tenant: "ends7" } } });
      const ts = String(Math.floor(Date.now() / 1000));
      const send = (signature: string, stamp = ts) =>
        emailPOST(new NextRequest("http://localhost/api/webhooks/email", { method: "POST", body, headers: { "svix-id": "m1", "svix-timestamp": stamp, "svix-signature": signature } }));
      const sign = (stamp: string) => `v1,${crypto.createHmac("sha256", "delivery-secret").update(`m1.${stamp}.${body}`).digest("base64")}`;
      const old = String(Number(ts) - 4000);
      assert.deepEqual([(await send("v1,AAAA")).status, (await send(sign(old), old)).status], [401, 401]);
      assert.equal((await notes("ends7"))[0].status, "SENT");
      assert.equal((await send(sign(ts))).status, 200);
      const [after] = await notes("ends7");
      assert.equal(after.status, "DELIVERED");
      assert.ok(after.deliveredAt);
    });
    await check("a restaurant without a valid address is marked failed and not retried", async () => {
      await addTenant("noemail", 1, { email: "not-an-address" });
      await run();
      const [n] = await notes("noemail");
      assert.deepEqual([n.status, n.nextRetryAt], ["FAILED", null]);
    });

    // ---------------------------------------------------------------- renewal
    await check("a forged or changed payment message changes nothing", async () => {
      openOrder("order_forged", "ended1");
      assert.equal((await webhook("payment.captured", capturedEvent("order_forged"), { secret: "wrong" })).status, 401);
      openOrder("order_cheap", "ended1", 100);
      orders.get("order_cheap").notes.amountPaise = String(price);
      const r = await webhook("payment.captured", capturedEvent("order_cheap"));
      assert.equal(r.status, 400);
      assert.equal(await access("ended1"), false);
    });
    await check("paying after expiry reopens the same restaurant with its data; repeats and companions add nothing", async () => {
      openOrder("order_renew", "ended1");
      await q(`INSERT INTO "SubscriptionPayment" (id,"subscriptionId","tenantId","amountPaise",status,provider,"providerPaymentId","razorpayOrderId")
               VALUES ('sp_renew','s_ended1','ended1',$1,'PENDING','RAZORPAY','order_renew','order_renew')`, [price]);
      const both = await Promise.all([webhook("payment.captured", capturedEvent("order_renew")), webhook("payment.captured", capturedEvent("order_renew"))]);
      assert.deepEqual(both.map((r) => r.status), [200, 200]);
      const paid = await webhook("order.paid", { ...capturedEvent("order_renew"), order: { entity: orders.get("order_renew") } });
      assert.equal(paid.status, 200);
      const s = await sub("ended1");
      assert.equal(s.id, "s_ended1");
      assert.equal(s.status, "ACTIVE");
      assert.equal(await access("ended1"), true);
      assert.equal((await q(`SELECT 1 FROM "Order" WHERE id='ord_keep'`)).length, 1);
      const pays = await q(`SELECT * FROM "SubscriptionPayment" WHERE "tenantId"='ended1'`);
      assert.deepEqual(pays.map((p) => [p.id, p.status, p.razorpayPaymentId]), [["sp_renew", "COMPLETED", "pay_order_renew"]]);
      const left = await q(`SELECT round(extract(epoch from "currentPeriodEnd" - (now() at time zone 'UTC'))/86400)::int d FROM "Subscription" WHERE id='s_ended1'`);
      assert.equal(left[0].d, 30, "one period, not three");
    });
    await check("a new period gets its own reminders", async () => {
      const r = await run({ now: new Date(Date.now() + 25 * DAY) });
      assert.deepEqual(r.errors, []);
      const n = await notes("ended1");
      assert.deepEqual(n.map((x) => x.daysBefore), [-1, 5]);
    });
    await check("the price agreed at checkout is honoured after a price change", async () => {
      openOrder("order_old_price", "ended20");
      await q(`UPDATE "SubscriptionPlan" SET "priceMonthlyPaise"=99900`);
      assert.equal((await webhook("payment.captured", capturedEvent("order_old_price"))).status, 200);
      await q(`UPDATE "SubscriptionPlan" SET "priceMonthlyPaise"=19900`);
      assert.equal(await access("ended20"), true);
    });
    await check("a payment nobody reported is found by the job", async () => {
      await addTenant("silent", -2);
      openOrder("order_silent", "silent");
      openOrder("order_unpaid", "silent");
      orders.get("order_unpaid").status = "created";
      captured.delete("order_unpaid");
      for (const o of ["order_silent", "order_unpaid"]) {
        await q(`INSERT INTO "SubscriptionPayment" (id,"subscriptionId","tenantId","amountPaise",status,provider,"providerPaymentId","razorpayOrderId","createdAt")
                 VALUES ($1,'s_silent','silent',$2,'PENDING','RAZORPAY',$3,$3,$4)`, [`sp_${o}`, price, o, iso(-0.1)]);
      }
      const r = await run();
      assert.deepEqual([r.errors.length, r.paymentsRecovered], [0, 1]);
      assert.equal(await access("silent"), true);
      assert.equal((await run()).paymentsRecovered, 0);
      assert.equal((await q(`SELECT status FROM "SubscriptionPayment" WHERE id='sp_order_unpaid'`))[0].status, "PENDING");
    });
    await check("a new customer who pays and closes the browser gets their restaurant once", async () => {
      await q(`INSERT INTO "User" (id,"clerkId",email,name,role,"updatedAt") VALUES ('u_new','clk_new','new@owner.test','Newcomer','OWNER',now())`);
      openOrder("order_new", "", price, "u_new");
      const rs = await Promise.all([webhook("payment.captured", capturedEvent("order_new")), webhook("payment.captured", capturedEvent("order_new"))]);
      assert.deepEqual(rs.map((r) => r.status), [200, 200], JSON.stringify(await Promise.all(rs.map((r) => r.json()))));
      const t = await q(`SELECT t.id FROM "Tenant" t JOIN "Membership" m ON m."tenantId"=t.id WHERE m."userId"='u_new'`);
      assert.equal(t.length, 1);
      assert.equal((await sub(t[0].id)).status, "ACTIVE");
      assert.equal((await q(`SELECT 1 FROM "SubscriptionPayment" WHERE "tenantId"=$1`, [t[0].id])).length, 1);
    });
    await check("a new customer's declined payment is accepted and starts nothing", async () => {
      await q(`INSERT INTO "User" (id,"clerkId",email,name,role,"updatedAt") VALUES ('u_declined','clk_declined','declined@owner.test','Declined','OWNER',now())`);
      openOrder("order_declined", "", price, "u_declined");
      const failed = { payment: { entity: { ...captured.get("order_declined"), status: "failed" } } };
      assert.equal((await webhook("payment.failed", failed)).status, 200);
      assert.equal((await webhook("payment.failed", failed, { secret: "wrong" })).status, 401);
      assert.equal((await q(`SELECT 1 FROM "Membership" WHERE "userId"='u_declined'`)).length, 0);
    });
    await check("a payment that is not ours is accepted; one whose order cannot be read yet is asked for again", async () => {
      const before = (await q(`SELECT count(*)::int n FROM "Tenant"`))[0].n;
      const entity = { id: "pay_elsewhere", amount: 500, currency: "INR", status: "captured", notes: [] };
      assert.equal((await webhook("payment.captured", { payment: { entity } })).status, 200);
      assert.equal((await webhook("payment.captured", { payment: { entity: { ...entity, order_id: "order_unreadable" } } })).status, 503);
      assert.equal((await q(`SELECT count(*)::int n FROM "Tenant"`))[0].n, before);
    });
    await check("a refund of a new customer's first payment is recorded", async () => {
      const first = captured.get("order_new");
      const r = await webhook("refund.processed", {
        refund: { entity: { id: "rfnd_new", payment_id: first.id, amount: price, notes: [] } },
        payment: { entity: { ...first, amount_refunded: price } },
      });
      assert.equal(r.status, 200, await r.text());
      assert.equal((await q(`SELECT status FROM "SubscriptionPayment" WHERE "razorpayPaymentId"=$1`, [first.id]))[0].status, "REFUNDED");
    });
    await check("a refund is recorded without closing the restaurant; another plan's mandate ending changes nothing", async () => {
      const before = captured.get("order_renew");
      const r = await webhook("refund.processed", {
        refund: { entity: { id: "rfnd_1", payment_id: before.id, amount: price, notes: [] } },
        payment: { entity: { ...before, amount_refunded: price } },
      });
      assert.equal(r.status, 200, await r.text());
      assert.equal((await q(`SELECT status FROM "SubscriptionPayment" WHERE id='sp_renew'`))[0].status, "REFUNDED");
      await webhook("subscription.cancelled", { subscription: { entity: { id: "sub_rzp_else", notes: { tenantId: "ended1" } } } });
      assert.equal((await sub("ended1")).status, "ACTIVE");
    });

    // -------------------------------------------------------------- retention
    await check("after 90 days only a review opens, after a warning, and nothing is deleted", async () => {
      await addTenant("gone", -93, { status: "EXPIRED" });
      const r1 = await run();
      assert.equal(r1.deletionReviewsOpened, 0, "first the final warning");
      assert.deepEqual((await notes("gone")).map((n) => n.daysBefore), [-85]);
      await q(`UPDATE "SubscriptionNotification" SET "createdAt" = now() - interval '6 days' WHERE "tenantId"='gone'`);
      await q(`INSERT INTO "SubscriptionPayment" (id,"subscriptionId","tenantId","amountPaise",status,provider,"razorpayOrderId") VALUES ('sp_gone','s_gone','gone',1,'PENDING','RAZORPAY','order_gone')`);
      assert.equal((await run()).deletionReviewsOpened, 0, "a payment is still open");
      await q(`UPDATE "SubscriptionPayment" SET status='FAILED' WHERE id='sp_gone'`);
      assert.equal((await run()).deletionReviewsOpened, 1);
      assert.equal((await run()).deletionReviewsOpened, 0, "one review only");
      assert.equal((await q(`SELECT 1 FROM "Outlet" WHERE "tenantId"='gone'`)).length, 1);
      assert.equal((await q(`SELECT status FROM "TenantDeletionReview" WHERE "tenantId"='gone'`))[0].status, "ELIGIBLE");
    });
    await check("the restaurant cannot approve or remove its own review; another cannot see it", async () => {
      const as = (tenantId: string, fn: (tx: any) => Promise<any>) => withRlsTransaction({ userId: `u_${tenantId}`, tenantId, accessMode: "tenant_member" }, fn);
      await assert.rejects(as("gone", (tx) => tx.tenantDeletionReview.updateMany({ data: { status: "APPROVED" } })));
      await assert.rejects(as("gone", (tx) => tx.tenantDeletionReview.deleteMany({})));
      assert.equal(await as("other", (tx) => tx.tenantDeletionReview.count()), 0);
      assert.equal(await as("other", (tx) => tx.subscriptionNotification.count({ where: { tenantId: "gone" } })), 0);
    });
    await check("renewing takes the restaurant out of the deletion queue and opens the POS", async () => {
      openOrder("order_back", "gone");
      assert.equal((await webhook("payment.captured", capturedEvent("order_back"))).status, 200);
      assert.equal((await q(`SELECT status FROM "TenantDeletionReview" WHERE "tenantId"='gone'`))[0].status, "CANCELLED");
      assert.equal(await access("gone"), true);
    });

    await check("the removal tool refuses without approval, counts first, and removes only that restaurant", async () => {
      const { purgeTenant } = await import("./ops/purge-tenant");
      await addTenant("bye", -120, { status: "EXPIRED" });
      await q(`INSERT INTO "Order" (id,"tenantId","outletId","orderNumber",type,"serviceMode",status,"subtotalPaise","taxPaise","totalPaise","isPaid","updatedAt")
               VALUES ('ord_bye','bye','o_bye','B-1','DINE_IN','DINE_IN','BILLED',100,0,100,true,now())`);
      await q(`INSERT INTO "MenuCategory" (id,"tenantId",name,slug) VALUES ('cat_bye','bye','Drinks','drinks')`);
      await q(`INSERT INTO "MenuItem" (id,"tenantId","categoryId",name,"pricePaise") VALUES ('mi_bye','bye','cat_bye','Tea',100)`);
      await q(`INSERT INTO "OrderItem" (id,"orderId","menuItemId",name,quantity,"unitPricePaise","totalPaise") VALUES ('oi_bye','ord_bye','mi_bye','Tea',1,100,100)`);
      await q(`INSERT INTO "SubscriptionPayment" (id,"subscriptionId","tenantId","amountPaise",status,provider,"createdAt") VALUES ('sp_bye','s_bye','bye',100,'COMPLETED','RAZORPAY',$1)`, [iso(-150)]);
      await run();
      await q(`UPDATE "SubscriptionNotification" SET "createdAt" = now() - interval '6 days' WHERE "tenantId"='bye'`);
      assert.equal((await run()).deletionReviewsOpened, 1);
      const [review] = await q(`SELECT * FROM "TenantDeletionReview" WHERE "tenantId"='bye'`);
      const purge = (extra: object = {}) => purgeTenant({ connectionString: adminUrl, reviewId: review.id, execute: false, ...extra });
      await assert.rejects(purge(), /not approved/);
      await q(`UPDATE "TenantDeletionReview" SET status='APPROVED', "backupReference"='backup-1', "purgeAfter"=$1 WHERE id=$2`, [iso(3), review.id]);
      await assert.rejects(purge(), /cooling-off/);
      await q(`UPDATE "TenantDeletionReview" SET "purgeAfter"=$1 WHERE id=$2`, [iso(-1), review.id]);
      const others = async () => (await q(`SELECT (SELECT count(*) FROM "Order" WHERE "tenantId"<>'bye') o, (SELECT count(*) FROM "Outlet" WHERE "tenantId"<>'bye') l, (SELECT count(*) FROM "Membership" WHERE "tenantId"<>'bye') m, (SELECT count(*) FROM "User") u`))[0];
      const before = await others();
      const count = await purge();
      assert.deepEqual([count.done, count.counts.Order, count.counts.OrderItem, count.counts.Outlet], [false, 1, 1, 1]);
      assert.equal((await q(`SELECT 1 FROM "Order" WHERE id='ord_bye'`)).length, 1);
      await assert.rejects(purge({ execute: true, confirm: "Restaurant other" }), /exact name/);
      assert.equal((await purge({ execute: true, confirm: "Restaurant bye" })).done, true);
      assert.deepEqual(await others(), before);
      assert.deepEqual([(await q(`SELECT 1 FROM "Order" WHERE "tenantId"='bye'`)).length, (await q(`SELECT 1 FROM "OrderItem" WHERE id='oi_bye'`)).length], [0, 0]);
      assert.deepEqual([(await q(`SELECT status FROM "Tenant" WHERE id='bye'`))[0].status, (await q(`SELECT 1 FROM "SubscriptionPayment" WHERE id='sp_bye'`)).length], ["DELETED", 1]);
      assert.ok((await q(`SELECT 1 FROM "AuditLog" WHERE "tenantId"='bye' AND action='TENANT_PURGED'`)).length);
      assert.equal(((await purge({ execute: true, confirm: "Restaurant bye" })) as { alreadyDone?: boolean }).alreadyDone, true);
    });
    await check("the platform pages show data to the platform owner only, and a deletion needs every safeguard", async () => {
      const { renderToStaticMarkup } = await import("react-dom/server");
      const { PRIMARY_PLATFORM_OWNER_EMAIL } = await import("../src/lib/platform-auth");
      const page = async () => renderToStaticMarkup(await (await import("../src/app/platform/lifecycle/page")).default());
      const { POST } = await import("../src/app/api/platform/deletion-reviews/route");
      const decide = async (body: object) => {
        const res = await POST(new NextRequest("http://localhost/api/platform/deletion-reviews", { method: "POST", body: JSON.stringify(body) }));
        return [res.status, ((await res.json()) as { error?: string }).error ?? ""] as const;
      };
      await q(`INSERT INTO "User" (id,"clerkId",email,name,role,"isPlatformAdmin","updatedAt") VALUES
        ('u_platform','ck_platform',$1,'Platform','PLATFORM_OWNER',true,now()), ('u_flag','ck_flag','flag@example.test','Flag','PLATFORM_OWNER',true,now())`, [PRIMARY_PLATFORM_OWNER_EMAIL]);
      await addTenant("late", -100, { status: "EXPIRED" });
      await q(`INSERT INTO "TenantDeletionReview" (id,"tenantId","tenantName","subscriptionId",status,"expiredAt","retentionEndsAt","eligibleAt","updatedAt")
               VALUES ('rev_late','late','Restaurant late','s_late','ELIGIBLE',$1,$2,now(),now())`, [iso(-100), iso(-10)]);
      const approve = { id: "rev_late", action: "APPROVE", confirmName: "Restaurant late", backupReference: "backup-2", legalRetentionChecked: true };

      await assert.rejects(page());
      assert.equal((await decide(approve))[0], 401);
      signedIn = person("ck_flag", "flag@example.test"); // the right flags on the wrong person
      await assert.rejects(page());
      assert.equal((await decide(approve))[0], 403);

      signedIn = person("ck_platform", PRIMARY_PLATFORM_OWNER_EMAIL);
      const html = await page();
      for (const text of ["Restaurant late", "Restaurant other", "Plans and data retention", "Deletion pending", "Approve deletion"]) assert.ok(html.includes(text), text);
      assert.equal((await decide({ ...approve, confirmName: "Restaurant other" }))[0], 400);
      assert.equal((await decide({ ...approve, backupReference: "" }))[0], 400);
      assert.equal((await decide({ ...approve, legalRetentionChecked: false }))[0], 400);
      assert.match((await decide(approve))[1], /final email notice/);
      await q(`INSERT INTO "SubscriptionNotification" (id,"tenantId","subscriptionId","daysBefore","periodEnd",channel,status,title,message) SELECT 'n_late','late','s_late',-85,"currentPeriodEnd",'EMAIL','SENT','t','m' FROM "Subscription" WHERE id='s_late'`);
      await q(`INSERT INTO "SubscriptionPayment" (id,"subscriptionId","tenantId","amountPaise",status,provider,"createdAt") VALUES ('sp_late','s_late','late',100,'PENDING','RAZORPAY',$1)`, [iso(0)]);
      assert.match((await decide(approve))[1], /payment is still open/);
      await q(`UPDATE "SubscriptionPayment" SET status='FAILED' WHERE id='sp_late'`);
      assert.equal((await decide({ ...approve, action: "HOLD" }))[0], 200);
      assert.equal((await decide(approve))[0], 409);
      assert.equal((await decide({ ...approve, action: "RELEASE" }))[0], 200);
      assert.deepEqual(await decide(approve), [200, ""]);
      const [r] = await q(`SELECT status, extract(epoch FROM "purgeAfter" - (now() at time zone 'UTC'))/86400 AS days FROM "TenantDeletionReview" WHERE id='rev_late'`);
      assert.equal(r.status, "APPROVED");
      assert.ok(Number(r.days) > 13.9 && Number(r.days) < 14.1, String(r.days));
      assert.equal((await q(`SELECT 1 FROM "AuditLog" WHERE action LIKE 'TENANT_DELETION_%' AND "entityId"='rev_late'`)).length, 3);
      assert.equal((await q(`SELECT 1 FROM "Tenant" WHERE id='late' AND status='ACTIVE'`)).length, 1);
      signedIn = null;
    });
    await check("orders from a table code or a delivery app follow the same lock", async () => {
      const { canTakeOrders } = await import("../src/lib/current-subscription");
      const can = (tenantId: string, accessMode: "cron_system" | "webhook_system") => withRlsTransaction({ tenantId, accessMode }, (tx) => canTakeOrders(tx, tenantId));
      await addTenant("locked", -3);
      assert.deepEqual([await can("other", "cron_system"), await can("locked", "cron_system"), await can("locked", "webhook_system"), await can("unpaid", "webhook_system")], [true, false, false, false]);
    });

    // ------------------------------------------------------------------- cron
    await check("the scheduled address needs its secret and leaves a record of the run", async () => {
      const call = (h: Record<string, string>) => cronGET(new NextRequest("http://localhost/api/cron/subscription-lifecycle", { headers: h }));
      assert.deepEqual([(await call({})).status, (await call({ authorization: "Bearer wrong" })).status], [401, 401]);
      const ok = await call({ authorization: "Bearer lifecycle_cron_secret" });
      assert.equal(ok.status, 200, await ok.text());
      const runs = await q(`SELECT job, status FROM "BackgroundJobRun" ORDER BY job`);
      assert.deepEqual(runs.map((r) => `${r.job}:${r.status}`), ["message-retries:OK", "subscription-lifecycle:OK"]);
    });
  } finally {
    await admin?.end().catch(() => {});
    try {
      execFileSync(bin("pg_ctl"), ["-D", dir, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(`SUBSCRIPTION_LIFECYCLE ${failed ? "FAILED" : "PASSED"}: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("SUBSCRIPTION_LIFECYCLE FAILED:", err);
  process.exit(1);
});
