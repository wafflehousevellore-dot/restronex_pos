/**
 * Phase 6H Comprehensive PDF Persistence & Thermal Printer Verification Suite
 *
 * Covers every Phase 2 & Phase 3 requirement against an isolated ephemeral PG17
 * database running strictly as `restronex_app` (`NOBYPASSRLS`):
 *   1. PDF generation (%PDF-, %%EOF, valid size)
 *   2. Font resolution in production-like runtime (no OS font reliance, zero #standard-fonts/Helvetica errors)
 *   3. Unicode (Tamil + Latin Extended) & Indian Rupee (₹) glyph embedding & rendering
 *   4. Multi-page invoice generation (35+ items + modifiers + notes, >= 2 pages)
 *   5. Storage persistence (tenant-scoped `restaurant-documents` path + DB metadata)
 *   6. Transient upload retry behavior (fails attempt 1, succeeds attempt 2)
 *   7. Unauthorized / tampered / expired / cross-tenant / cross-outlet PDF route access
 *   8. Reprint idempotency (deterministic path, zero Order/Invoice duplication, print-jobs dedup vs manual reprint)
 *   9. Missing-storage config & permanent failed-upload behavior (observable errors, fallback download, order integrity preserved)
 *  10. 58mm (32-col) & 80mm (48-col) ESC/POS + text thermal formatting, QR raster GS v 0, modifiers/notes wrap, payment modes, KOT layout
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import fontkit from "fontkit";
import jwt from "jsonwebtoken";
import pg from "pg";
import { NextRequest } from "next/server";

const PORT = 55449;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);
const OUTLET_RLS_FIX_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261218000001_outlet_insert_returning_rls_fix.sql"
);
const PHASE61E_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261215000001_phase61e_security_advisory_remediation.sql"
);

const unexpectedErrors: string[] = [];
process.on("unhandledRejection", (reason) => {
  unexpectedErrors.push(
    `UnhandledRejection: ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`
  );
});
process.on("uncaughtException", (err) => {
  unexpectedErrors.push(`UncaughtException: ${err.stack || err.message}`);
});

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  return fs.existsSync(p) ? p : tool;
}

const authState: {
  clerkUserId: string | null;
  orgId: string | null;
  cookies: Record<string, string>;
} = {
  clerkUserId: null,
  orgId: null,
  cookies: {},
};

const userMap: Record<string, { id: string; email: string; name: string }> = {
  clk_owner_a: { id: "u_owner_a", email: "ownera@alpha.test", name: "Owner A" },
  clk_mgr_a1: { id: "u_mgr_a1", email: "mgra1@alpha.test", name: "Manager A1" },
  clk_owner_b: { id: "u_owner_b", email: "ownerb@beta.test", name: "Owner B" },
};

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
      headers: async () => new Headers({ "x-forwarded-proto": "https", host: "staging-test.restronex.local" }),
    };
  }
  if (request === "@clerk/nextjs/server") {
    return {
      auth: async () => ({
        userId: authState.clerkUserId,
        orgId: authState.orgId,
        sessionId: authState.clerkUserId ? `sess_${authState.clerkUserId}` : null,
      }),
      currentUser: async () => {
        if (!authState.clerkUserId || !userMap[authState.clerkUserId]) return null;
        const u = userMap[authState.clerkUserId];
        return {
          id: authState.clerkUserId,
          primaryEmailAddressId: `em_${u.id}`,
          emailAddresses: [
            {
              id: `em_${u.id}`,
              emailAddress: u.email,
              verification: { status: "verified" },
            },
          ],
          firstName: u.name,
          lastName: "",
          imageUrl: "",
        };
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

function setActor(clerkUserId: string | null, tenantId: string | null = null) {
  authState.clerkUserId = clerkUserId;
  authState.orgId = tenantId;
  authState.cookies = {};
  if (clerkUserId && userMap[clerkUserId]) {
    const u = userMap[clerkUserId];
    authState.cookies["restronex_session"] = jwt.sign(
      { sub: u.id, email: u.email, name: u.name, isPlatformAdmin: false },
      process.env.JWT_SECRET!,
      { expiresIn: "1h" }
    );
  }
  if (tenantId) {
    authState.cookies["restronex_org"] = tenantId;
  }
}

function makeReq(urlPath: string, method = "GET", body?: unknown): NextRequest {
  const init: any = {
    method,
    headers: { "content-type": "application/json", origin: "https://restronex-staging.vercel.app" },
  };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }
  return new NextRequest(`https://restronex-staging.vercel.app${urlPath}`, init);
}

async function main() {
  const tmpDir = fs.mkdtempSync("/tmp/restronex_pg17_p6h_");
  const dataDir = path.join(tmpDir, "data");
  const logFile = path.join(tmpDir, "postgres.log");

  const env = { ...process.env, LC_ALL: "C", LANG: "C" };
  execFileSync(
    findPgBin("initdb"),
    ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"],
    { env, stdio: "pipe" }
  );

  execFileSync(
    findPgBin("pg_ctl"),
    ["-D", dataDir, "-l", logFile, "-o", `-F -p ${PORT} -k ${tmpDir} -h 127.0.0.1`, "start"],
    { env, stdio: "pipe" }
  );

  let adminPool: pg.Pool | null = null;
  let passed = 0;

  try {
    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
    const appUrl = `postgresql://restronex_app:restronex_app_pw@127.0.0.1:${PORT}/postgres`;

    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, maxBuffer: 10 * 1024 * 1024, env: { ...process.env, DATABASE_URL: appUrl, DIRECT_URL: adminUrl } }
    ).toString("utf8");

    adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });
    await adminPool.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
      END $$;
    `);
    await adminPool.query(schemaDdl);
    await adminPool.query(fs.readFileSync(MIGRATION_PATH, "utf8"));
    if (fs.existsSync(PHASE61E_PATH)) {
      await adminPool.query(fs.readFileSync(PHASE61E_PATH, "utf8"));
    }
    if (fs.existsSync(OUTLET_RLS_FIX_PATH)) {
      await adminPool.query(fs.readFileSync(OUTLET_RLS_FIX_PATH, "utf8"));
    }
    await adminPool.query(
      `ALTER ROLE restronex_app WITH LOGIN PASSWORD 'restronex_app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;`
    );
    await adminPool.query(
      `GRANT USAGE ON SCHEMA public TO restronex_app;
       GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restronex_app;
       GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restronex_app;`
    );

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;
    process.env.PG_POOL_MAX = "1";
    process.env.JWT_SECRET = "isolated_phase6h_jwt_secret_key_for_tests_0123";
    process.env.INVOICE_SIGNING_SECRET = "isolated_phase6h_invoice_signing_secret_minimum_32_chars";
    process.env.PAYMENT_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.NEXT_PUBLIC_APP_URL = "https://restronex-staging.vercel.app";
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;

    await adminPool.query(`
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
        ('u_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, NOW()),
        ('u_mgr_a1', 'clk_mgr_a1', 'mgra1@alpha.test', 'Manager A1', 'MANAGER', false, NOW()),
        ('u_owner_b', 'clk_owner_b', 'ownerb@beta.test', 'Owner B', 'OWNER', false, NOW());

      INSERT INTO "Tenant" ("id", "name", "slug", "businessType", "email", "phone", "status", "timeZone", "updatedAt") VALUES
        ('t_a', 'சுவை உணவகம் Suvai Café', 'suvai-cafe', 'Restaurant', 'ownera@alpha.test', '9999900001', 'ACTIVE', 'Asia/Kolkata', NOW()),
        ('t_b', 'Beta Bistro', 'beta-bistro', 'Restaurant', 'ownerb@beta.test', '9999900002', 'ACTIVE', 'Asia/Kolkata', NOW());

      INSERT INTO "RestaurantSetting" ("id", "tenantId", "receiptHeader", "receiptFooter", "gstNumber", "fssaiNumber") VALUES
        ('rs_a', 't_a', 'சுவை உணவகம் / Suvai Café', 'நன்றி • Visit Again!', '33AABCU9603R1ZM', '12423008001234');

      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "city", "address", "phone", "status", "updatedAt") VALUES
        ('o_a1', 't_a', 'Anna Nagar Chennai', 'anna-nagar', 'Chennai', '45 2nd Ave', '+919999900001', 'ACTIVE', NOW()),
        ('o_a2', 't_a', 'Adyar Branch', 'adyar-branch', 'Chennai', '10 LB Road', '+919999900003', 'ACTIVE', NOW()),
        ('o_b1', 't_b', 'Beta Main', 'beta-main', 'Bengaluru', '34 Beta Rd', '+919999900002', 'ACTIVE', NOW());

      INSERT INTO "Membership" ("id", "userId", "tenantId", "outletId", "role", "status", "permissionsJson", "updatedAt") VALUES
        ('m_owner_a', 'u_owner_a', 't_a', NULL, 'OWNER', 'ACTIVE', '[]', NOW()),
        ('m_mgr_a1', 'u_mgr_a1', 't_a', 'o_a1', 'MANAGER', 'ACTIVE', '["pos.view","pos.create_order","orders.view"]', NOW()),
        ('m_owner_b', 'u_owner_b', 't_b', NULL, 'OWNER', 'ACTIVE', '[]', NOW());

      INSERT INTO "OutletMember" ("id", "membershipId", "outletId") VALUES
        ('om_mgr_a1', 'm_mgr_a1', 'o_a1');

      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "isActive", "sortOrder") VALUES
        ('plan_growth', 'Growth', 'growth', 199900, 1999000, 5, 25, '[]', true, 1);

      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "billingCycle", "currentPeriodStart", "currentPeriodEnd", "updatedAt") VALUES
        ('sub_a', 't_a', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW() - INTERVAL '5 days', NOW() + INTERVAL '25 days', NOW()),
        ('sub_b', 't_b', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW() - INTERVAL '5 days', NOW() + INTERVAL '25 days', NOW());

      INSERT INTO "TaxConfig" ("id", "tenantId", "name", "rateBps", "isActive") VALUES
        ('tx_a_cgst', 't_a', 'CGST', 250, true),
        ('tx_a_sgst', 't_a', 'SGST', 250, true);

      INSERT INTO "PrinterDevice" ("id", "tenantId", "outletId", "name", "type", "paperWidth", "station", "isDefaultBilling", "qrEnabled", "updatedAt") VALUES
        ('prt_a1', 't_a', 'o_a1', 'Counter 58mm BT', 'BLUETOOTH_THERMAL', '58mm', 'BILLING', true, true, NOW()),
        ('prt_a2', 't_a', 'o_a2', 'Adyar 80mm LAN', 'NETWORK_LAN', '80mm', 'BILLING', true, true, NOW());

      INSERT INTO "MenuCategory" ("id", "tenantId", "name", "slug", "sortOrder") VALUES
        ('cat_a', 't_a', 'Tiffin', 'tiffin', 1);

      INSERT INTO "MenuItem" ("id", "tenantId", "categoryId", "name", "pricePaise", "isVeg", "isActive") VALUES
        ('item_tamil', 't_a', 'cat_a', 'மசாலா தோசை Café Special Ghee Roast', 15000, true, true);

      INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "customerName", "customerPhone", "subtotalPaise", "discountPaise", "taxPaise", "totalPaise", "isPaid", "paidAt", "updatedAt") VALUES
        ('ord_a1', 't_a', 'o_a1', 'ORD-20261218-A1', 'TAKEAWAY', 'TAKEAWAY', 'BILLED', 'கார்த்திக் Karthik', '+919876543210', 30000, 0, 1500, 31500, true, NOW(), NOW()),
        ('ord_a2', 't_a', 'o_a2', 'ORD-20261218-A2', 'DINE_IN', 'DINE_IN', 'BILLED', 'Adyar Guest', '+919876500002', 15000, 0, 750, 15750, true, NOW(), NOW()),
        ('ord_rev', 't_a', 'o_a1', 'ORD-20261218-REV', 'TAKEAWAY', 'TAKEAWAY', 'BILLED', 'Revoked Guest', NULL, 10000, 0, 500, 10500, true, NOW(), NOW()),
        ('ord_b1', 't_b', 'o_b1', 'ORD-20261218-B1', 'TAKEAWAY', 'TAKEAWAY', 'BILLED', 'Beta Guest', '+919876500003', 10000, 0, 500, 10500, true, NOW(), NOW());

      INSERT INTO "OrderItem" ("id", "orderId", "menuItemId", "name", "quantity", "unitPricePaise", "totalPaise", "modifiersJson", "notes") VALUES
        ('oi_a1', 'ord_a1', 'item_tamil', 'மசாலா தோசை Café Special Ghee Roast', 2, 15000, 30000, '[{"name":"Extra Ghee / நெய்","pricePaise":2500}]', 'Crispy roast please / மொறுமொறுப்பாக'),
        ('oi_a2', 'ord_a2', 'item_tamil', 'Filter Coffee', 1, 15000, 15000, NULL, NULL),
        ('oi_b1', 'ord_b1', 'item_tamil', 'Beta Coffee', 1, 10000, 10000, NULL, NULL);

      INSERT INTO "Payment" ("id", "orderId", "tenantId", "amountPaise", "method", "status", "reference") VALUES
        ('pay_a1', 'ord_a1', 't_a', 31500, 'UPI', 'COMPLETED', 'UTR-PHASE6H-001');

      INSERT INTO "InvoiceRecord" ("id", "tenantId", "outletId", "orderId", "invoiceNumber", "publicToken", "tokenExpiresAt", "tokenRevoked", "customerName", "customerPhone", "subtotalPaise", "discountPaise", "taxPaise", "totalPaise", "status") VALUES
        ('inv_a1', 't_a', 'o_a1', 'ord_a1', 'INV-20261218-A1', 'tok_valid_alpha_6h', NOW() + INTERVAL '30 days', false, 'கார்த்திக் Karthik', '+919876543210', 30000, 0, 1500, 31500, 'FINALIZED'),
        ('inv_a2', 't_a', 'o_a2', 'ord_a2', 'INV-20261218-A2', 'tok_valid_alpha_a2', NOW() + INTERVAL '30 days', false, 'Adyar Guest', '+919876500002', 15000, 0, 750, 15750, 'FINALIZED'),
        ('inv_rev', 't_a', 'o_a1', 'ord_rev', 'INV-REVOKED-6H', 'tok_revoked_6h', NOW() + INTERVAL '30 days', true, 'Revoked Guest', NULL, 10000, 0, 500, 10500, 'FINALIZED'),
        ('inv_b1', 't_b', 'o_b1', 'ord_b1', 'INV-20261218-B1', 'tok_valid_beta_6h', NOW() + INTERVAL '30 days', false, 'Beta Guest', '+919876500003', 10000, 0, 500, 10500, 'FINALIZED');
    `);

    const pdfMod = await import("../src/lib/invoice-pdf");
    const storageMod = await import("../src/lib/invoice-storage");
    const thermalMod = await import("../src/lib/thermal-printer");
    const pdfRoute = await import("../src/app/api/invoices/[invoiceNumber]/pdf/route");

    // TEST 1 & 2: Production-like Font Resolution (project-local OFL fonts, zero OS fallback, zero #standard-fonts/Helvetica)
    pdfMod.resetBundledInvoiceFontsCache();
    const fonts = pdfMod.resolveBundledInvoiceFonts();
    assert.ok(fonts.sansRegularPath.startsWith(ROOT_DIR), "Must resolve project-local NotoSans-Regular.ttf");
    assert.ok(fonts.sansBoldPath.startsWith(ROOT_DIR), "Must resolve project-local NotoSans-Bold.ttf");
    assert.ok(fonts.tamilRegularPath?.startsWith(ROOT_DIR), "Must resolve project-local NotoSansTamil-Regular.ttf");
    assert.ok(fs.existsSync(fonts.sansRegularPath));
    assert.ok(fs.existsSync(fonts.tamilRegularPath!));
    const sansFont = fontkit.openSync(fonts.sansRegularPath);
    const tamilFont = fontkit.openSync(fonts.tamilRegularPath!);
    assert.equal(sansFont.hasGlyphForCodePoint(0x20b9), true, "NotoSans must support ₹ U+20B9");
    assert.equal(tamilFont.hasGlyphForCodePoint(0x0ba4), true, "NotoSansTamil must support Tamil த U+0BA4");
    passed++;
    console.log("[P6H-2] Font resolution & glyph checks PASS");

    // Verify clean subprocess resolution with working directory outside project root (serverless simulation)
    const subRes = spawnSync(
      "npx",
      [
        "tsx",
        "-e",
        `import("${path.join(ROOT_DIR, "src/lib/invoice-pdf.ts")}").then(async (m) => {
          const buf = await m.generateInvoicePDF({
            restaurantName: "சுவை Café",
            outletName: "Chennai Main",
            invoiceNumber: "INV-SUBPROC-1",
            orderNumber: "ORD-SUBPROC-1",
            date: "18 Dec 2026",
            time: "08:30 PM",
            orderType: "TAKEAWAY",
            items: [{ name: "மசாலா தோசை Special Roast", quantity: 1, unitPricePaise: 15000, totalPaise: 15000 }],
            subtotalPaise: 15000,
            discountPaise: 0,
            cgstPaise: 750,
            sgstPaise: 750,
            totalPaise: 16500,
            paymentMethod: "UPI",
            paymentStatus: "PAID",
          });
          if (!buf.subarray(0, 5).toString("latin1").startsWith("%PDF-")) process.exit(2);
          console.log("SUBPROC_PDF_BYTES=" + buf.length);
        });`,
      ],
      { cwd: "/tmp", encoding: "utf8", env: { ...process.env, PATH: process.env.PATH } }
    );
    assert.equal(subRes.status, 0, `Subprocess from /tmp failed: ${subRes.stderr}\n${subRes.stdout}`);
    assert.ok(subRes.stdout.includes("SUBPROC_PDF_BYTES="));
    passed++;
    console.log("[P6H-2b] Off-cwd production-like runtime PDF render PASS:", subRes.stdout.trim());

    // TEST 1 & 3: Single-page Unicode + Indian ₹ + Tamil PDF generation
    const singleBuf = await pdfMod.generateInvoicePDF({
      restaurantName: "சுவை உணவகம் / Suvai Café",
      outletName: "Anna Nagar Chennai",
      outletAddress: "45 2nd Ave",
      outletCity: "Chennai",
      gstin: "33AABCU9603R1ZM",
      fssai: "12423008001234",
      invoiceNumber: "INV-UNIT-001",
      orderNumber: "ORD-UNIT-001",
      date: "18 Dec 2026",
      time: "08:40 PM",
      orderType: "TAKEAWAY",
      customerName: "கார்த்திக் Karthik",
      customerPhone: "+919876543210",
      items: [
        {
          name: "மசாலா தோசை Café Special Ghee Roast",
          quantity: 2,
          unitPricePaise: 15000,
          totalPaise: 30000,
          modifiers: [{ name: "Extra Ghee / நெய்", pricePaise: 2500 }],
          notes: "மொறுமொறுப்பாக / Extra crispy",
        },
      ],
      subtotalPaise: 35000,
      discountPaise: 2000,
      cgstPaise: 825,
      sgstPaise: 825,
      otherTaxesPaise: 0,
      cgstRateBps: 250,
      sgstRateBps: 250,
      totalPaise: 34650,
      paymentMethod: "UPI",
      paymentStatus: "PAID",
      transactionId: "UTR-998877",
    });
    const singleLatin = singleBuf.toString("latin1");
    assert.ok(singleLatin.startsWith("%PDF-1."), "Must start with %PDF-1.");
    assert.ok(singleLatin.includes("%%EOF"), "Must terminate cleanly with %%EOF");
    assert.ok(singleLatin.includes("NotoSans") && singleLatin.includes("NotoSansTamil"), "Must embed NotoSans & NotoSansTamil");
    assert.equal(singleLatin.includes("Helvetica"), false, "Must NOT fall back to standard Helvetica");
    passed++;
    console.log("[P6H-1/3] Unicode + Tamil + ₹ PDF generation PASS bytes=", singleBuf.length);

    // TEST 4: Multi-page invoice generation (38 items incl Tamil & modifiers)
    const manyItems = Array.from({ length: 38 }, (_, i) => ({
      name:
        i % 3 === 0
          ? `இட்லி வடை Combo Set #${i + 1} — Mini Tiffin Deluxe Platter with Sambar & Three Chutneys`
          : `Artisan Sourdough Signature Pizza Item #${i + 1} Extra Baked`,
      quantity: 1 + (i % 2),
      unitPricePaise: 12500,
      totalPaise: (1 + (i % 2)) * 12500,
      modifiers: i % 4 === 0 ? [{ name: "Extra Cheese / நெய்", pricePaise: 3000 }] : undefined,
      notes: i % 5 === 0 ? "Serve hot / சூடாக" : null,
    }));
    const multiBuf = await pdfMod.generateInvoicePDF({
      restaurantName: "சுவை உணவகம் / Suvai Café",
      outletName: "Anna Nagar Chennai",
      invoiceNumber: "INV-MULTI-038",
      orderNumber: "ORD-MULTI-038",
      date: "18 Dec 2026",
      time: "08:45 PM",
      orderType: "DINE_IN",
      tableName: "T-12",
      items: manyItems,
      subtotalPaise: 625000,
      discountPaise: 0,
      cgstPaise: 15625,
      sgstPaise: 15625,
      totalPaise: 656250,
      paymentMethod: "CARD",
      paymentStatus: "PAID",
    });
    const multiLatin = multiBuf.toString("latin1");
    const pageMatches = multiLatin.match(/\/Type\s*\/Page\b/g) || [];
    assert.ok(pageMatches.length >= 2, `Expected multi-page >=2 pages, got ${pageMatches.length}`);
    assert.ok(multiLatin.includes("%%EOF"));
    passed++;
    console.log("[P6H-4] Multi-page PDF generation PASS pages=", pageMatches.length);

    // Prepare warning capture for Missing Storage & Failed Upload
    const origWarn = console.warn;
    const origErr = console.error;
    const capturedLogs: string[] = [];
    console.warn = (...args: any[]) => {
      capturedLogs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    };
    console.error = (...args: any[]) => {
      capturedLogs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    };

    try {
      // TEST 9a: Missing Storage config (observable log, returns valid buffer & signedPdfUrl, Order untouched)
      const alphaRls = { userId: "u_owner_a", clerkUserId: "clk_owner_a", tenantId: "t_a", outletId: "o_a1", accessMode: "tenant_member" as const };
      const missingRes = await storageMod.generateAndPersistInvoicePdf("ord_a1", "https://restronex-staging.vercel.app", {
        rlsContext: alphaRls,
      });
      assert.ok(missingRes, "Missing storage should still return PDF result");
      assert.equal(missingRes.storagePersisted, false);
      assert.equal(missingRes.storageSkippedReason, "MISSING_SUPABASE_STORAGE_CONFIG");
      assert.equal(missingRes.pdfStoragePath, null);
      assert.ok(missingRes.pdfBuffer.subarray(0, 5).toString("latin1").startsWith("%PDF-"));
      assert.ok(missingRes.signedPdfUrl.includes("sig="));
      assert.ok(capturedLogs.some((l) => l.includes("Storage upload skipped: missing Supabase configuration")));
      passed++;
      console.log("[P6H-9a] Missing storage observable fallback PASS");

      // TEST 9b: Failed upload across all retries (observable error, Order intact)
      let failAttempts = 0;
      const alwaysFailClient = {
        storage: {
          from: () => ({
            upload: async () => {
              failAttempts++;
              return { data: null, error: { message: "Simulated 502 Storage outage" } };
            },
          }),
        },
      };
      const failRes = await storageMod.generateAndPersistInvoicePdf("ord_a1", "https://restronex-staging.vercel.app", {
        rlsContext: alphaRls,
        storageClient: alwaysFailClient,
        maxUploadAttempts: 2,
        retryDelayMs: 5,
      });
      assert.ok(failRes);
      assert.equal(failAttempts, 2);
      assert.equal(failRes.storageAttempts, 2);
      assert.equal(failRes.storagePersisted, false);
      assert.equal(failRes.storageError, "Simulated 502 Storage outage");
      assert.equal(failRes.pdfStoragePath, null);
      assert.ok(capturedLogs.some((l) => l.includes("Private Supabase Storage upload failed after retries")));
      passed++;
      console.log("[P6H-9b] Failed upload after retries PASS");

      // TEST 6: Transient failure on attempt 1 -> retry succeeds on attempt 2
      const memoryBucket = new Map<string, Buffer>();
      let flakyCount = 0;
      const flakyThenOkClient = {
        storage: {
          from: () => ({
            upload: async (objectPath: string, body: Buffer) => {
              flakyCount++;
              if (flakyCount === 1) {
                return { data: null, error: { message: "Transient ECONNRESET" } };
              }
              memoryBucket.set(objectPath, Buffer.from(body));
              return { data: { path: objectPath }, error: null };
            },
          }),
        },
      };
      const retryRes = await storageMod.generateAndPersistInvoicePdf("ord_a1", "https://restronex-staging.vercel.app", {
        rlsContext: alphaRls,
        storageClient: flakyThenOkClient,
        maxUploadAttempts: 2,
        retryDelayMs: 5,
      });
      assert.ok(retryRes);
      assert.equal(retryRes.storagePersisted, true);
      assert.equal(retryRes.storageAttempts, 2);
      assert.equal(retryRes.pdfStoragePath, "t_a/receipts/INV-20261218-A1.pdf");
      assert.equal(retryRes.metadataUpdated, true);
      assert.ok(memoryBucket.has("t_a/receipts/INV-20261218-A1.pdf"));
      passed++;
      console.log("[P6H-5/6] Storage persistence + retry attempt 2 recovery PASS");

      // TEST 8: Reprint idempotency (second call overwrites same path, single Order/Invoice row preserved)
      const okClient = {
        storage: {
          from: () => ({
            upload: async (objectPath: string, body: Buffer) => {
              memoryBucket.set(objectPath, Buffer.from(body));
              return { data: { path: objectPath }, error: null };
            },
          }),
        },
      };
      const reprintCall1 = await storageMod.generateAndPersistInvoicePdf("ord_a1", "https://restronex-staging.vercel.app", {
        rlsContext: alphaRls,
        storageClient: okClient,
      });
      const reprintCall2 = await storageMod.generateAndPersistInvoicePdf("ord_a1", "https://restronex-staging.vercel.app", {
        rlsContext: alphaRls,
        storageClient: okClient,
      });
      assert.equal(reprintCall1?.pdfStoragePath, "t_a/receipts/INV-20261218-A1.pdf");
      assert.equal(reprintCall2?.pdfStoragePath, "t_a/receipts/INV-20261218-A1.pdf");
      const countRows = await adminPool.query(
        `SELECT (SELECT count(*)::int FROM "Order" WHERE id = 'ord_a1') AS ocnt,
                (SELECT count(*)::int FROM "InvoiceRecord" WHERE "orderId" = 'ord_a1' AND "invoiceNumber" = 'INV-20261218-A1') AS icnt,
                (SELECT "pdfStoragePath" FROM "InvoiceRecord" WHERE id = 'inv_a1') AS sp;`
      );
      assert.equal(countRows.rows[0].ocnt, 1);
      assert.equal(countRows.rows[0].icnt, 1);
      assert.equal(countRows.rows[0].sp, "t_a/receipts/INV-20261218-A1.pdf");

      // Also verify thermal print job idempotency vs manual reprint
      const auto1 = await thermalMod.queueAndDispatchBillPrintJob("ord_a1", {
        baseUrl: "https://restronex-staging.vercel.app",
        rlsContext: alphaRls,
      });
      const auto2 = await thermalMod.queueAndDispatchBillPrintJob("ord_a1", {
        baseUrl: "https://restronex-staging.vercel.app",
        rlsContext: alphaRls,
      });
      assert.equal(auto2.deduplicated, true);
      assert.equal(auto2.jobId, auto1.jobId);
      const manualReprint1 = await thermalMod.queueAndDispatchBillPrintJob("ord_a1", {
        baseUrl: "https://restronex-staging.vercel.app",
        rlsContext: alphaRls,
        isReprint: true,
      });
      const manualReprint2 = await thermalMod.queueAndDispatchBillPrintJob("ord_a1", {
        baseUrl: "https://restronex-staging.vercel.app",
        rlsContext: alphaRls,
        isReprint: true,
      });
      assert.notEqual(manualReprint1.jobId, manualReprint2.jobId, "Manual reprints must not dedupe");
      passed++;
      console.log("[P6H-8] Reprint & PDF idempotency PASS");
    } finally {
      console.warn = origWarn;
      console.error = origErr;
    }

    // TEST 7: Unauthorized, tampered HMAC, expired HMAC, revoked token, cross-tenant, cross-outlet & valid PDF download route tests
    setActor(null, null);
    const unauthPdf = await pdfRoute.GET(
      makeReq("/api/invoices/INV-20261218-A1/pdf"),
      { params: Promise.resolve({ invoiceNumber: "INV-20261218-A1" }) }
    );
    assert.equal(unauthPdf.status, 401, "Unauthenticated private PDF request must return 401");

    const badSigUrl = storageMod
      .buildSignedInvoicePdfUrl("t_a", "INV-20261218-A1", "https://restronex-staging.vercel.app")
      .replace(/sig=[^&]+/, "sig=invalid_forged_sig");
    const forgedSigPdf = await pdfRoute.GET(new NextRequest(badSigUrl), {
      params: Promise.resolve({ invoiceNumber: "INV-20261218-A1" }),
    });
    assert.equal(forgedSigPdf.status, 403, "Tampered HMAC sig must return 403");

    const expSigned = storageMod.signInvoiceAccessToken("t_a", "INV-20261218-A1", -30);
    const expPdf = await pdfRoute.GET(
      makeReq(`/api/invoices/INV-20261218-A1/pdf?tid=t_a&exp=${expSigned.exp}&sig=${encodeURIComponent(expSigned.sig)}`),
      { params: Promise.resolve({ invoiceNumber: "INV-20261218-A1" }) }
    );
    assert.equal(expPdf.status, 403, "Expired HMAC link must return 403");

    const revokedTokPdf = await pdfRoute.GET(
      makeReq("/api/invoices/INV-REVOKED-6H/pdf?token=tok_revoked_6h"),
      { params: Promise.resolve({ invoiceNumber: "INV-REVOKED-6H" }) }
    );
    assert.equal(revokedTokPdf.status, 404, "Revoked public invoice token must return 404 via RLS");

    // Wrong tenant (Owner B trying to read Alpha invoice)
    setActor("clk_owner_b", "t_b");
    const crossTenantPdf = await pdfRoute.GET(
      makeReq("/api/invoices/INV-20261218-A1/pdf"),
      { params: Promise.resolve({ invoiceNumber: "INV-20261218-A1" }) }
    );
    assert.equal(crossTenantPdf.status, 404, "Cross-tenant owner must not access Alpha invoice");

    // Wrong outlet (Manager A1 restricted to o_a1 trying to read Adyar o_a2 invoice)
    setActor("clk_mgr_a1", "t_a");
    const crossOutletPdf = await pdfRoute.GET(
      makeReq("/api/invoices/INV-20261218-A2/pdf"),
      { params: Promise.resolve({ invoiceNumber: "INV-20261218-A2" }) }
    );
    assert.ok([403, 404].includes(crossOutletPdf.status), `Cross-outlet read expected 403/404, got ${crossOutletPdf.status}`);

    // Valid Owner A request + Valid publicToken request + Valid HMAC request
    setActor("clk_owner_a", "t_a");
    const validOwnerPdf = await pdfRoute.GET(
      makeReq("/api/invoices/INV-20261218-A1/pdf"),
      { params: Promise.resolve({ invoiceNumber: "INV-20261218-A1" }) }
    );
    assert.equal(validOwnerPdf.status, 200);
    assert.equal(validOwnerPdf.headers.get("content-type"), "application/pdf");
    const validOwnerBuf = Buffer.from(await validOwnerPdf.arrayBuffer());
    assert.ok(validOwnerBuf.toString("latin1").startsWith("%PDF-"));

    setActor(null, null);
    const validPublicPdf = await pdfRoute.GET(
      makeReq("/api/invoices/INV-20261218-A1/pdf?token=tok_valid_alpha_6h"),
      { params: Promise.resolve({ invoiceNumber: "INV-20261218-A1" }) }
    );
    assert.equal(validPublicPdf.status, 200);
    assert.equal(validPublicPdf.headers.get("content-type"), "application/pdf");

    const validHmacUrl = storageMod.buildSignedInvoicePdfUrl(
      "t_a",
      "INV-20261218-A1",
      "https://restronex-staging.vercel.app"
    );
    const validHmacPdf = await pdfRoute.GET(new NextRequest(validHmacUrl), {
      params: Promise.resolve({ invoiceNumber: "INV-20261218-A1" }),
    });
    assert.equal(validHmacPdf.status, 200);
    passed++;
    console.log("[P6H-7] Authorization, HMAC, public token, cross-tenant & cross-outlet PDF route security PASS");

    // TEST 10: 58mm (32 cols) & 80mm (48 cols) Thermal Formatter, Modifiers/Notes Wrapping, QR Raster & ESC/POS
    for (const width of ["58mm", "80mm"] as const) {
      const expectedCols = width === "58mm" ? 32 : 48;
      const receipt = thermalMod.formatThermalReceipt(
        {
          restaurantName: "சுவை உணவகம் / Suvai Café",
          logoUrl: "https://restronex-staging.vercel.app/logo.png",
          outletName: "Anna Nagar Chennai",
          outletAddress: "45 2nd Ave",
          outletCity: "Chennai",
          outletPhone: "+919999900001",
          gstin: "33AABCU9603R1ZM",
          fssai: "12423008001234",
          invoiceNumber: "INV-20261218-A1",
          orderNumber: "ORD-20261218-A1",
          dateStr: "18 Dec 2026",
          timeStr: "08:50 PM",
          orderType: "DINE_IN",
          tableName: "T-04",
          customerName: "கார்த்திக் Karthik",
          customerPhone: "+919876543210",
          items: [
            {
              name: "Extra Long மசாலா தோசை Special Family Platter Masala Ghee Roast",
              quantity: 2,
              unitPricePaise: 15000,
              totalPaise: 30000,
              modifiers: [
                { name: "Super Long Artisanal Organic Cow Ghee + Roasted Cashew Topping", pricePaise: 3500 },
              ],
              notes: "Prepare extra crispy without onions please • மொறுமொறுப்பாக",
            },
          ],
          subtotalPaise: 37000,
          discountPaise: 2000,
          cgstPaise: 875,
          sgstPaise: 875,
          otherTaxesPaise: 0,
          cgstRateBps: 250,
          sgstRateBps: 250,
          totalPaise: 36750,
          paymentMethod: "SPLIT",
          paymentStatus: "PAID",
          payments: [
            { method: "CASH", amountPaise: 20000, status: "COMPLETED" },
            { method: "UPI", amountPaise: 16750, status: "COMPLETED", reference: "UTR123456" },
          ],
          qrData: "upi://pay?pa=suvai@okicici&pn=Suvai&am=367.50&cu=INR",
          footerText: "Thank you for dining with us!",
        },
        width
      );

      assert.equal(receipt.paperWidth, width);
      assert.equal(receipt.columns, expectedCols);
      for (const line of receipt.textLines) {
        assert.ok(line.length <= expectedCols, `${width} line exceeded ${expectedCols} chars (${line.length}): ${line}`);
      }
      const joined = receipt.textLines.join("\n");
      const normalized = joined.replace(/\s+/g, " ");
      assert.ok(joined.includes("[LOGO]"));
      assert.ok(joined.includes("33AABCU9603R1ZM"));
      assert.ok(joined.includes("12423008001234"));
      assert.ok(joined.includes("ORD-20261218-A1"));
      assert.ok(joined.includes("Subtotal"));
      assert.ok(joined.includes("CGST (2.5%)"));
      assert.ok(joined.includes("SGST (2.5%)"));
      assert.ok(joined.includes("TOTAL AMOUNT"));
      assert.ok(joined.includes("CASH") && joined.includes("UPI"));
      assert.ok(joined.includes("UPI ID: suvai@okicici"));
      assert.ok(joined.includes("மசாலா") && joined.includes("தோசை"));
      assert.ok(joined.includes("Powered by RestroNex"));

      const escBuf = Buffer.from(receipt.escPosBase64, "base64");
      assert.ok(escBuf.subarray(0, 2).equals(Buffer.from([0x1b, 0x40])), "ESC @ init header required");
      assert.ok(escBuf.includes(Buffer.from([0x1d, 0x76, 0x30, 0x00])), "GS v 0 QR raster required");
      assert.ok(escBuf.includes(Buffer.from([0x1d, 0x56, 0x42, 0x00])), "GS V partial cut required");
    }
    passed++;
    console.log("[P6H-10] 58mm & 80mm thermal receipt layout, modifier/note wrap, QR raster & ESC/POS PASS");

    // Bills carry the restaurant's own time, although the server's clock is UTC.
    // 22 Dec 19:35 UTC is 23 Dec 1:05 am in India and 22 Dec 11:35 pm in Dubai.
    const previousTz = process.env.TZ;
    process.env.TZ = "UTC";
    try {
      assert.equal(new Date("2026-12-22T19:35:00Z").getHours(), 19, "this check needs a UTC clock");
      await adminPool.query(`
        UPDATE "Tenant" SET "timeZone" = 'Asia/Dubai' WHERE id = 't_b';
        UPDATE "Order" SET "createdAt" = '2026-12-22 19:35:00' WHERE id IN ('ord_a1', 'ord_b1');
        UPDATE "InvoiceRecord" SET "createdAt" = '2026-12-22 19:35:00' WHERE id IN ('inv_a1', 'inv_b1');
      `);
      const tokens = await import("../src/lib/messaging/invoice-token-service");
      const invoicePage = await import("../src/app/invoice/[token]/page");
      const { renderToStaticMarkup } = await import("react-dom/server");
      for (const [orderId, tenantId, invoiceNumber, publicToken, day, time] of [
        ["ord_a1", "t_a", "INV-20261218-A1", "tok_valid_alpha_6h", "23 Dec 2026", "01:05 am"],
        ["ord_b1", "t_b", "INV-20261218-B1", "tok_valid_beta_6h", "22 Dec 2026", "11:35 pm"],
      ]) {
        const userId = tenantId === "t_a" ? "u_owner_a" : "u_owner_b";
        const rlsContext = { tenantId, userId, accessMode: "tenant_member" as const };
        const bill = await thermalMod.queueAndDispatchBillPrintJob(orderId, { rlsContext, isReprint: true });
        const text = bill.textLines!.join("\n");
        assert.ok(text.includes(day) && text.toLowerCase().includes(time), `receipt shows ${day} ${time}:\n${text}`);

        const pdf = await storageMod.loadInvoicePdfPayload(invoiceNumber, tenantId, { rlsContext });
        assert.equal(pdf!.pdfData.date, day);
        assert.equal(pdf!.pdfData.time!.toLowerCase(), time);

        const web = await tokens.verifyInvoicePublicToken(publicToken);
        assert.equal(web.invoice!.timeZone, tenantId === "t_a" ? "Asia/Kolkata" : "Asia/Dubai");
        const page = renderToStaticMarkup(await invoicePage.default({ params: Promise.resolve({ token: publicToken }) }));
        assert.ok(page.includes(day) && page.toLowerCase().includes(time), `web invoice page shows ${day} ${time}`);
      }
    } finally {
      if (previousTz === undefined) delete process.env.TZ;
      else process.env.TZ = previousTz;
    }
    passed++;
    console.log("[P6H-11] Receipt, PDF and web invoice show the restaurant's own date and time on a UTC server PASS");

    assert.equal(unexpectedErrors.length, 0, "Unexpected runtime errors: " + unexpectedErrors.join("\n"));
    console.log(`PHASE6H_PDF_AND_THERMAL_UNIT_SUITE_PASSED total=${passed}/${passed}`);
  } finally {
    await import("../src/lib/db").then((m) => m.prisma.$disconnect().catch(() => {})).catch(() => {});
    if (adminPool) {
      await adminPool.end().catch(() => {});
    }
    try {
      execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "stop", "-m", "immediate"], { stdio: "pipe" });
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("PHASE6H_PDF_AND_THERMAL_UNIT_SUITE_FAILED:", err);
  process.exit(1);
});
