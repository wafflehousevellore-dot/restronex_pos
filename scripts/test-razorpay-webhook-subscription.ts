/**
 * Isolated PostgreSQL 17 RLS + Razorpay Webhook Subscription Hardening Tests (Phase 58)
 * Verifies:
 * 1. Signature verification (missing / invalid -> 401)
 * 2. Multi-subscription tenant: payment.failed on Growth order does NOT mark paid Business sub PAST_DUE
 * 3. Unknown/unmatched order_id does NOT modify any subscription
 * 4. Duplicate webhook (same x-razorpay-event-id) is idempotent
 * 5. Out-of-order payment.failed for an already-COMPLETED payment does NOT downgrade ACTIVE sub
 */
// These amounts are for a RestroNex registered for GST (18% added); test-no-gst-number.ts covers the other case
process.env.NEXT_PUBLIC_PLATFORM_GSTIN = "27AAPFU0939F1ZV";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { NextRequest } from "next/server";

const ROOT_DIR = path.resolve(__dirname, "..");
const RLS_MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);
const PORT = 55462;
const WEBHOOK_SECRET = "rzp_whsec_phase58_isolated_test_secret";

function findPgBin(tool: string): string {
  const p = path.join("/opt/homebrew/bin", tool);
  if (fs.existsSync(p)) return p;
  return tool;
}

function signWebhook(body: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(body).digest("hex");
}

function makeWebhookReq(bodyObj: unknown, opts: { signature?: string; eventId?: string } = {}): NextRequest {
  const body = JSON.stringify(bodyObj);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.signature !== undefined) headers["x-razorpay-signature"] = opts.signature;
  if (opts.eventId) headers["x-razorpay-event-id"] = opts.eventId;
  return new NextRequest("http://localhost:3000/api/webhooks/razorpay", {
    method: "POST",
    headers,
    body,
  });
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "restronex-rzp-wh-pg17-"));
  const dataDir = path.join(tmpDir, "pgdata");
  const logFile = path.join(tmpDir, "pg.log");
  let adminPool: pg.Pool | null = null;
  let appPool: pg.Pool | null = null;

  const runBin = (bin: string, args: string[]) =>
    execFileSync(findPgBin(bin), args, { encoding: "utf8", stdio: "pipe" });

  try {
    runBin("initdb", ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"]);
    runBin("pg_ctl", ["-D", dataDir, "-l", logFile, "-o", `-p ${PORT} -k ${tmpDir}`, "start"]);
    runBin("createdb", ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "testdb"]);

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/testdb`;
    const schemaSql = execFileSync(
      "./node_modules/.bin/prisma",
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, encoding: "utf8", maxBuffer: 20 * 1024 * 1024, env: { ...process.env, DATABASE_URL: adminUrl } }
    );

    adminPool = new pg.Pool({ connectionString: adminUrl });
    await adminPool.query(schemaSql);
    await adminPool.query(`CREATE ROLE restronex_app_login LOGIN PASSWORD 'testpass' NOBYPASSRLS;`);
    await adminPool.query(fs.readFileSync(RLS_MIGRATION_PATH, "utf8"));
    await adminPool.query(`GRANT restronex_app TO restronex_app_login;`);

    const futureEnd = new Date(Date.now() + 12 * 24 * 60 * 60 * 1000).toISOString();
    const pastStart = new Date(Date.now() - 18 * 24 * 60 * 60 * 1000).toISOString();

    await adminPool.query(`
      INSERT INTO "SubscriptionPlan" (id, name, slug, "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson") VALUES
        ('plan_growth', 'Growth', 'growth', 19900, 199000, 5, 25, '[]'),
        ('plan_business', 'Business', 'business', 29900, 299000, 50, 200, '[]');
      INSERT INTO "Tenant" (id, name, slug, "businessType", email, phone, status, "onboardingComplete", "updatedAt") VALUES
        ('ten_ajay', 'AJAY Organization', 'ajay-org', 'Food Court', 'ajay@test.local', '9999999991', 'ACTIVE', true, NOW());
      INSERT INTO "Subscription" (id, "tenantId", "planId", status, "billingCycle", "currentPeriodStart", "currentPeriodEnd", "updatedAt") VALUES
        ('sub_business_paid', 'ten_ajay', 'plan_business', 'ACTIVE', 'MONTHLY', '${pastStart}', '${futureEnd}', NOW()),
        ('sub_growth_pending', 'ten_ajay', 'plan_growth', 'PENDING', 'MONTHLY', '${pastStart}', '${futureEnd}', NOW());
      INSERT INTO "SubscriptionPayment" (id, "subscriptionId", "tenantId", "amountPaise", status, provider, "providerPaymentId", "razorpayOrderId", "razorpayPaymentId") VALUES
        ('sp_biz_paid', 'sub_business_paid', 'ten_ajay', 100, 'COMPLETED', 'RAZORPAY', 'pay_biz_1', 'order_biz_1', 'pay_biz_1'),
        ('sp_growth_pending', 'sub_growth_pending', 'ten_ajay', 1062, 'PENDING', 'RAZORPAY', 'order_growth_fail', 'order_growth_fail', NULL);
    `);

    process.env.DATABASE_URL = `postgresql://restronex_app_login:testpass@127.0.0.1:${PORT}/testdb`;
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;

    const { POST } = await import("../src/app/api/webhooks/razorpay/route");

    // 1. Missing signature -> 401
    const r1 = await POST(makeWebhookReq({ event: "payment.failed" }));
    assert.equal(r1.status, 401);
    console.log("PASS 1: Missing webhook signature rejected (401)");

    // 2. Invalid signature -> 401
    const r2 = await POST(makeWebhookReq({ event: "payment.failed" }, { signature: "bad_sig" }));
    assert.equal(r2.status, 401);
    console.log("PASS 2: Invalid webhook signature rejected (401)");

    // 3. Multi-subscription tenant: failed Growth order must NOT affect paid Business subscription
    const growthFailBody = {
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_growth_fail",
            order_id: "order_growth_fail",
            amount: 1062,
            currency: "INR",
            status: "failed",
            error_reason: "insufficient_funds",
            error_description: "Insufficient funds",
            notes: { tenantId: "ten_ajay", planSlug: "growth" },
          },
        },
      },
    };
    const r3 = await POST(
      makeWebhookReq(growthFailBody, {
        signature: signWebhook(JSON.stringify(growthFailBody), WEBHOOK_SECRET),
        eventId: "evt_growth_fail_1",
      })
    );
    assert.equal(r3.status, 200);
    const subsAfter3 = await adminPool.query(
      `SELECT id, status FROM "Subscription" WHERE "tenantId" = 'ten_ajay' ORDER BY id`
    );
    const bizAfter3 = subsAfter3.rows.find((r: any) => r.id === "sub_business_paid");
    const growthAfter3 = subsAfter3.rows.find((r: any) => r.id === "sub_growth_pending");
    assert.equal(bizAfter3.status, "ACTIVE", "Paid Business subscription must remain ACTIVE");
    assert.equal(growthAfter3.status, "PENDING", "A plan that was never paid stays unpaid");
    const spGrowthAfter3 = await adminPool.query(
      `SELECT status FROM "SubscriptionPayment" WHERE id = 'sp_growth_pending'`
    );
    assert.equal(spGrowthAfter3.rows[0].status, "FAILED");
    console.log("PASS 3: Failed Growth order did NOT corrupt paid Business subscription");

    // 4. Duplicate webhook (same eventId) is idempotent
    const r4 = await POST(
      makeWebhookReq(growthFailBody, {
        signature: signWebhook(JSON.stringify(growthFailBody), WEBHOOK_SECRET),
        eventId: "evt_growth_fail_1",
      })
    );
    assert.equal(r4.status, 200);
    assert.equal((await r4.json()).deduped, true);
    console.log("PASS 4: Duplicate webhook eventId deduplicated cleanly");

    // 5. Unknown/unmatched order_id must NOT modify any subscription
    await adminPool.query(`UPDATE "Subscription" SET status = 'ACTIVE' WHERE id = 'sub_business_paid'`);
    const unknownOrderBody = {
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_unknown_1",
            order_id: "order_unknown_xyz",
            amount: 1062,
            currency: "INR",
            status: "failed",
            notes: { tenantId: "ten_ajay", planSlug: "growth" },
          },
        },
      },
    };
    const r5 = await POST(
      makeWebhookReq(unknownOrderBody, {
        signature: signWebhook(JSON.stringify(unknownOrderBody), WEBHOOK_SECRET),
        eventId: "evt_unknown_order_1",
      })
    );
    assert.equal(r5.status, 200);
    const bizAfter5 = await adminPool.query(`SELECT status FROM "Subscription" WHERE id = 'sub_business_paid'`);
    assert.equal(bizAfter5.rows[0].status, "ACTIVE");
    console.log("PASS 5: Unknown order_id left paid Business subscription untouched");

    // 6. Out-of-order payment.failed for an already-COMPLETED payment must NOT downgrade ACTIVE subscription
    const outOfOrderBody = {
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_biz_1",
            order_id: "order_biz_1",
            amount: 100,
            currency: "INR",
            status: "failed",
            notes: { tenantId: "ten_ajay", planSlug: "business" },
          },
        },
      },
    };
    const r6 = await POST(
      makeWebhookReq(outOfOrderBody, {
        signature: signWebhook(JSON.stringify(outOfOrderBody), WEBHOOK_SECRET),
        eventId: "evt_out_of_order_biz_1",
      })
    );
    assert.equal(r6.status, 200);
    const bizAfter6 = await adminPool.query(`SELECT status FROM "Subscription" WHERE id = 'sub_business_paid'`);
    const spBizAfter6 = await adminPool.query(`SELECT status FROM "SubscriptionPayment" WHERE id = 'sp_biz_paid'`);
    assert.equal(bizAfter6.rows[0].status, "ACTIVE");
    assert.equal(spBizAfter6.rows[0].status, "COMPLETED");
    console.log("PASS 6: Out-of-order payment.failed did NOT downgrade COMPLETED Business subscription");

    // 7. Phase 6K Regression: Companion order.paid arriving after payment.captured consumed perTenantLimit=1 coupon
    await adminPool.query(`
      INSERT INTO "PlatformCoupon" (
        id, code, description, "discountType", "discountValue", "minSubtotalPaise", "perTenantLimit", "isActive", "updatedAt"
      ) VALUES (
        'coup_pay2', 'PAY2', 'Flat ₹190 promo', 'FLAT_PAISE', 19000, 0, 1, true, NOW()
      );
      INSERT INTO "SubscriptionPayment" (
        id, "subscriptionId", "tenantId", "amountPaise", status, provider, "providerPaymentId", "razorpayOrderId"
      ) VALUES (
        'sp_coupon_order', 'sub_growth_pending', 'ten_ajay', 1062, 'PENDING', 'RAZORPAY', 'order_coupon_1', 'order_coupon_1'
      );
    `);

    const capturedCouponBody = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_coupon_settled_1",
            order_id: "order_coupon_1",
            amount: 1062,
            currency: "INR",
            status: "captured",
            notes: {
              tenantId: "ten_ajay",
              planSlug: "growth",
              billingCycle: "MONTHLY",
              outletCount: "1",
              coupon: "PAY2",
            },
          },
        },
        order: {
          entity: {
            id: "order_coupon_1",
            amount: 1062,
            amount_paid: 1062,
            currency: "INR",
            notes: {
              tenantId: "ten_ajay",
              planSlug: "growth",
              billingCycle: "MONTHLY",
              outletCount: "1",
              coupon: "PAY2",
            },
          },
        },
      },
    };
    const r7a = await POST(
      makeWebhookReq(capturedCouponBody, {
        signature: signWebhook(JSON.stringify(capturedCouponBody), WEBHOOK_SECRET),
        eventId: "evt_cap_coupon_1",
      })
    );
    assert.equal(r7a.status, 200);
    assert.equal((await r7a.json()).ok, true);

    const companionOrderPaidBody = {
      ...capturedCouponBody,
      event: "order.paid",
    };
    const r7b = await POST(
      makeWebhookReq(companionOrderPaidBody, {
        signature: signWebhook(JSON.stringify(companionOrderPaidBody), WEBHOOK_SECRET),
        eventId: "evt_order_paid_coupon_2",
      })
    );
    assert.equal(r7b.status, 200, "Companion order.paid after single-use coupon settlement must return 200 DEDUPED");
    const j7b = await r7b.json();
    assert.equal(j7b.deduped, true);

    const wh7b = await adminPool.query(
      `SELECT status, processed FROM "WebhookEvent" WHERE "eventId" = 'evt_order_paid_coupon_2'`
    );
    assert.equal(wh7b.rows[0].status, "DEDUPED");
    assert.equal(wh7b.rows[0].processed, true);
    const redemp7 = await adminPool.query(
      `SELECT COUNT(*)::int AS cnt FROM "PlatformCouponRedemption" WHERE "tenantId" = 'ten_ajay' AND "couponId" = 'coup_pay2'`
    );
    assert.equal(redemp7.rows[0].cnt, 1, "Coupon redemption must remain exactly 1");
    console.log("PASS 7: Companion order.paid with exhausted perTenantLimit=1 coupon deduplicated cleanly (200 DEDUPED)");

    // 8. Negative check: unsettled payment with mismatched amount MUST still return 400 and never settle
    const tamperedUnsettledBody = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_tampered_unsettled_1",
            order_id: "order_tampered_1",
            amount: 100,
            currency: "INR",
            status: "captured",
            notes: {
              tenantId: "ten_ajay",
              planSlug: "growth",
              billingCycle: "MONTHLY",
              outletCount: "1",
              coupon: "PAY2",
            },
          },
        },
      },
    };
    const r8 = await POST(
      makeWebhookReq(tamperedUnsettledBody, {
        signature: signWebhook(JSON.stringify(tamperedUnsettledBody), WEBHOOK_SECRET),
        eventId: "evt_tampered_unsettled_1",
      })
    );
    assert.equal(r8.status, 400, "Unsettled tampered-amount payment must still reject with 400");
    const lockCheck8 = await adminPool.query(
      `SELECT id FROM "WebhookEvent" WHERE "eventId" = 'sub_settle:pay_tampered_unsettled_1'`
    );
    assert.equal(lockCheck8.rows.length, 0);
    console.log("PASS 8: Unsettled amount mismatch still rejected cleanly (400) with zero lock creation");

    console.log("ALL RAZORPAY WEBHOOK SUBSCRIPTION HARDENING TESTS PASSED (8/8)");
  } finally {
    if (appPool) await appPool.end().catch(() => {});
    if (adminPool) await adminPool.end().catch(() => {});
    try {
      runBin("pg_ctl", ["-D", dataDir, "stop", "-m", "immediate"]);
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("RAZORPAY_WEBHOOK_SUB_TEST_FAILED:", err);
  process.exit(1);
});
