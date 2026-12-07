# RESTRO NEX — PHASE 16: PRODUCTION ENVIRONMENT AUDIT

> **Target Project:** `restronex` (`prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk`, Team `team_hcCHY6xFMdLfQ912jxd5Pd6z`, `www.restronexpos.com`, `main`, Node.js `26.x`)  
> **Restrictions Observed:** Read-only audit. Zero production env vars modified, zero R2 uploads, zero deployments, zero DB migrations, zero Git merges/pushes, zero secret values printed.

---

## 1. Reconciled Production Environment Variable Inventory (Names Only)

Comparing `vercel api /v9/projects/restronex/env` (Phase 15: **14** unique keys in Production) against the Phase 14 checklist (**24** keys) + `SENTRY_AUTH_TOKEN` (**25** reconciled keys) + other `process.env.*` references in `src/`:

### A. Core & Checklist Variables (25 Keys)
| Variable | Vercel Prod | Classification | Read Phase | Missing Impact |
|---|---|---|---|---|
| `NEXT_PUBLIC_APP_URL` | **PRESENT** | `REQUIRED` | Build + Runtime | Breaks canonical URLs / OAuth callbacks |
| `DATABASE_URL` | **PRESENT** | `REQUIRED` | Runtime | App DB queries fail (`500`) |
| `NEXT_PUBLIC_SUPABASE_URL` | **PRESENT** | `REQUIRED` | Build + Runtime | Disables Supabase client/storage |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **PRESENT** | `REQUIRED` | Build + Runtime | Disables Supabase anon client |
| `SUPABASE_SERVICE_ROLE_KEY` | **PRESENT** | `REQUIRED` | Runtime | Breaks admin storage/auth operations |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | **PRESENT** | `REQUIRED` | Build + Runtime | Breaks Clerk browser auth |
| `CLERK_PUBLISHABLE_KEY` | **PRESENT** | `REQUIRED` | Runtime | Breaks Clerk server auth |
| `CLERK_SECRET_KEY` | **PRESENT** | `REQUIRED` | Runtime | Breaks Clerk backend/session APIs |
| `JWT_SECRET` | **PRESENT** | `REQUIRED` | Runtime | Breaks custom/mobile JWT signing |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | **PRESENT** | `REQUIRED` | Build + Runtime | Breaks Razorpay checkout UI |
| `RAZORPAY_KEY_ID` | **PRESENT** | `REQUIRED` | Runtime | Breaks Razorpay server order APIs |
| `RAZORPAY_KEY_SECRET` | **PRESENT** | `REQUIRED` | Runtime | Breaks Razorpay server auth & fallback encryption |
| `RAZORPAY_WEBHOOK_SECRET` | **PRESENT** | `REQUIRED` | Runtime | Breaks Razorpay webhook verification (`401`) |
| `SENTRY_AUTH_TOKEN` | **PRESENT** | `OPTIONAL` | Build | Source-map upload skipped if absent |
| `ANDROID_MOBILE_APK_R2_URL` | **MISSING** | `REQUIRED` *(for APK download)* | Runtime | `/downloads/restronex-mobile-latest.apk` returns **`503 APK_NOT_PUBLISHED`** |
| `CLERK_WEBHOOK_SIGNING_SECRET` | **MISSING** | `REQUIRED` *(for Clerk sync)* | Runtime | `POST /api/webhooks/clerk` fails **`401 Invalid webhook signature`** |
| `CRON_SECRET` | **MISSING** | `REQUIRED` *(for scheduled jobs)* | Runtime | `/api/jobs/process` & `/api/subscription/reminders` reject cron calls |
| `INVOICE_SIGNING_SECRET` | **MISSING** | `OPTIONAL` *(falls back)* | Runtime | Falls back to `CLERK_SECRET_KEY` in [invoice-storage.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/lib/invoice-storage.ts#L9-L16) |
| `PAYMENT_ENCRYPTION_KEY` | **MISSING** | `OPTIONAL` *(falls back — DO NOT ROTATE BLINDLY)* | Runtime | Falls back to `RAZORPAY_KEY_SECRET` in [encryption.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/lib/encryption.ts#L13-L22) |
| `NEXT_PUBLIC_META_APP_ID` | **MISSING** | `FEATURE-SPECIFIC` | Build + Runtime | Disables Meta WhatsApp Embedded Signup |
| `NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID` | **MISSING** | `FEATURE-SPECIFIC` | Build + Runtime | Disables Meta WhatsApp Embedded Signup |
| `META_APP_SECRET` | **MISSING** | `FEATURE-SPECIFIC` | Runtime | Disables Meta token exchange & webhook signature check |
| `WHATSAPP_VERIFY_TOKEN` | **MISSING** | `FEATURE-SPECIFIC` | Runtime | `GET /api/webhooks/whatsapp` returns `500` |
| `META_INVOICE_UTILITY_TEMPLATE` | **MISSING** | `FEATURE-SPECIFIC` | Runtime | Defaults to `"order_invoice_utility"` |
| `META_GRAPH_API_VERSION` | **MISSING** | `FEATURE-SPECIFIC` | Runtime | Defaults to `"v21.0"` |

### B. Additional Code-Referenced Variables (Not in `.env.example`)
- **Feature-Specific (Optional unless feature is enabled):** `ANDROID_APK_R2_URL`, `CLOUDFLARE_R2_BUCKET` (defaults `"restronex-assets"`), `CLOUDFLARE_R2_PUBLIC_DOMAIN`, `CLOUDFLARE_R2_TOKEN_SECRET`, `AGGREGATOR_ENCRYPTION_KEY`, `SWIGGY_WEBHOOK_SECRET`, `ZOMATO_WEBHOOK_SECRET`, `PHONEPE_MERCHANT_ID`, `PHONEPE_SALT_KEY`, `PHONEPE_SALT_INDEX`, `PHONEPE_ALLOW_UAT`, `FAST2SMS_API_KEY`, `FAST2SMS_SENDER_ID`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `PLATFORM_WHATSAPP_ACCESS_TOKEN`, `PLATFORM_WHATSAPP_PHONE_NUMBER_ID`, `PLATFORM_MFA_SECRET`, `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION`, `PG_POOL_MAX`, `ENABLE_KDS_SIMULATION`, `RAZORPAY_TEST_MOCK_MODE`.
- **Legacy / Alias Fallbacks:** `WHATSAPP_APP_SECRET` (fallback for `META_APP_SECRET`), `SUPABASE_URL` / `SUPABASE_ANON_KEY`.

---

## 2. Android APK Distribution Readiness

- **Code & Manifest:** [android-release.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/lib/android-release.ts) checks `ANDROID_MOBILE_APK_R2_URL` → `ANDROID_APK_R2_URL` → `CLOUDFLARE_R2_PUBLIC_DOMAIN`. Because none are set in Production, `/downloads/restronex-mobile-latest.apk` will fail closed (`503`) until `ANDROID_MOBILE_APK_R2_URL` is configured.
- **Public R2 Bucket / Domain Status:** `UNVERIFIED` (`wrangler` is not installed globally in this environment, and no `CLOUDFLARE_R2_PUBLIC_DOMAIN` is set in Vercel Production). Owner must confirm the `restronex-assets` R2 bucket and public custom domain in Cloudflare Dashboard.
- **Verified Artifact:** `RestroNex-Mobile-production-v1.1.0.apk` (`com.restronex.mobile`, `1.1.0`, `versionCode: 2`), SHA-256 `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1`, V2 Cert SHA-256 `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80`.
- **Prepared Upload Command (Do Not Execute Yet):**
  ```bash
  npx wrangler r2 object put restronex-assets/releases/android/restronex-mobile-latest.apk \
    --file="/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk" \
    --content-type="application/vnd.android.package-archive"
  ```

---

## 3. Security Configuration Audit

| Control | Status in Prod | Finding & Safe Guidance |
|---|---|---|
| **Clerk Webhook (`CLERK_WEBHOOK_SIGNING_SECRET`)** | **MISSING** | `verifyWebhook(req)` in [route.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/app/api/webhooks/clerk/route.ts#L20) rejects all webhook deliveries (`401`) without this secret. **Action:** Copy the production signing secret from Clerk Dashboard → Webhooks (`https://www.restronexpos.com/api/webhooks/clerk`). |
| **Cron Authorization (`CRON_SECRET`)** | **MISSING** | `/api/jobs/process` and `/api/subscription/reminders` require `CRON_SECRET`. **Action:** Generate a fresh random 32-byte hex secret and set it in Vercel Production (safe to generate; no stored encrypted data depends on it). |
| **Invoice Signing (`INVOICE_SIGNING_SECRET`)** | **MISSING** | Falls back to `CLERK_SECRET_KEY`. Setting a dedicated random secret is safe (only invalidates short-lived 7-day invoice download links). |
| **Payment Encryption (`PAYMENT_ENCRYPTION_KEY`)** | **MISSING (HIGH RISK IF CHANGED BLINDLY)** | [encryption.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/lib/encryption.ts#L13-L22) falls back to `RAZORPAY_KEY_SECRET`. **NEVER** set a new arbitrary `PAYMENT_ENCRYPTION_KEY` without first migrating/re-encrypting any existing `TenantPaymentGatewayConfig.keySecretEncrypted` rows in production DB. |
| **Razorpay Webhook (`RAZORPAY_WEBHOOK_SECRET`)** | **PRESENT** | Present in Production; credential validity against live Razorpay Dashboard cannot be tested without sending a signed webhook. |
| **Supabase Service Role (`SUPABASE_SERVICE_ROLE_KEY`)** | **PRESENT** | Present in Production (`production` scope only, not `preview`). |

---

## 4. Meta & WhatsApp Integration Readiness

- **Status:** **DISABLED / UNCONFIGURED** in Production (`6/6` Meta variables missing).
- **Required for Embedded Signup & Webhooks:** `NEXT_PUBLIC_META_APP_ID`, `NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_APP_SECRET`, and `WHATSAPP_VERIFY_TOKEN` (requires Meta Developer App + WhatsApp Business Embedded Signup config + approved utility template such as `order_invoice_utility`).
- **Impact:** Core POS, Orders, KDS, Inventory, and Billing work without Meta env vars; only WhatsApp Embedded Signup and Meta webhook delivery remain inactive until provider credentials and template approvals are supplied by the owner.

---

## 5. Production Readiness Checks (Safe Read-Only Live Probes)

| Probe | Result | Interpretation |
|---|---|---|
| `GET https://www.restronexpos.com/api/health` | **HTTP `200`** (`{"status":"ok","database":{"status":"healthy"}}`) | Confirms live `DATABASE_URL` connectivity on `www.restronexpos.com`. |
| `GET https://www.restronexpos.com/` (HTML headers/meta) | **Clerk `pk_live_...` & Sentry active** | Confirms `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (`clerk.restronexpos.com`) and Sentry client instrumentation are live. |
| `GET https://www.restronexpos.com/api/releases/android` | **HTTP `404`** | Expected: live production is still on pre-RC1 Phase 58 build. |
| `GET https://www.restronexpos.com/downloads/restronex-mobile-latest.apk` | **HTTP `404`** | Expected: route exists on `reconcile/phase-11-rc1`, not yet deployed. |

*(Note: Secret presence in Vercel Production does not prove third-party dashboard validity for `RAZORPAY_WEBHOOK_SECRET`, `CLERK_SECRET_KEY`, or `SENTRY_AUTH_TOKEN` without live authenticated API/webhook events.)*

---

## 6. Remaining Release Blockers & Secure Owner Actions

1. **Mandatory Before/During Cutover:**
   - Upload `RestroNex-Mobile-production-v1.1.0.apk` to Cloudflare R2 (`restronex-assets/releases/android/restronex-mobile-latest.apk`) and add `ANDROID_MOBILE_APK_R2_URL` to Vercel Production.
   - Add `CLERK_WEBHOOK_SIGNING_SECRET` from Clerk Production Dashboard (`https://www.restronexpos.com/api/webhooks/clerk`).
   - Add `CRON_SECRET` (fresh 32-byte random hex) and optionally `INVOICE_SIGNING_SECRET`.
   - **Do NOT** set `PAYMENT_ENCRYPTION_KEY` blindly; leave unset (preserving `RAZORPAY_KEY_SECRET` decryption compatibility) unless performing a planned key-rotation migration.
2. **Optional (Only If Enabling WhatsApp Embedded Signup):** Configure the 6 Meta/WhatsApp env vars with approved Meta Developer App credentials.
