# RESTRO NEX — PHASE 15: VERCEL PRODUCTION ACCESS VERIFICATION

> **Worktree / Branch:** `phase11-reconcile-wt` / `reconcile/phase-11-rc1` (`5e660ea`)  
> **Verification Method:** Authenticated **Vercel CLI `68.0.0`** (`wafflehousevellore-4547`) — read-only API/CLI inspection. No project, env var, domain, `.vercel` file, Git branch, or deployment was modified. *(Vercel MCP remains under `ajaydpi2005-6088` and was not needed.)*

---

## Summary of Gate Results

| Check | Status | Evidence |
|---|---|---|
| **1. CLI Identity & Teams** | **PASS** | `vercel whoami` / `vercel teams ls`: `wafflehousevellore-4547` (`team_hcCHY6xFMdLfQ912jxd5Pd6z`, `hobby`). |
| **2. Accessible Projects** | **PASS** | `vercel projects ls`: `restronex` (`https://www.restronexpos.com`, `26.x`), `kinesis` (`https://kinesis-ten-weld.vercel.app`, `26.x`). |
| **3. Production Project & Domains** | **PASS** | `prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk` (`restronex`) serves `www.restronexpos.com` (`verified=true`), `restronexpos.com` (`verified=true`, redirects to `www.restronexpos.com`), and `restronex.vercel.app` (`verified=true`, redirects to `www.restronexpos.com`). |
| **4. Git Repository Association** | **PASS** | `github` → `wafflehousevellore-dot/restronex_pos` (`repoId: 1463215000`, `productionBranch: "main"`), matching `origin` in `phase11-reconcile-wt`. |
| **5. Linked `.vercel` Configuration** | **PASS** | Original repo `/Users/ajayg/Documents/RESTRO NEX /restronex/.vercel/project.json` matches `projectId: prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk`, `orgId: team_hcCHY6xFMdLfQ912jxd5Pd6z`, `projectName: "restronex"`. `phase11-reconcile-wt` has no `.vercel/` directory (left untouched). |
| **6. Node.js Runtime** | **PASS** | `nodeVersion: "26.x"` — matches `.node-version` / `.nvmrc` (`26.3.0`) and `package.json` (`>=26.0.0 <27.0.0`). |
| **7. Production Env Vars (Names Only)** | **PARTIAL / MISSING KEYS** | **14** unique keys are `PRESENT` in Production; **11** keys from the Phase 14 cutover checklist are `MISSING` (notably `ANDROID_MOBILE_APK_R2_URL`). |

---

## Production Environment Variable Audit (Names & Targets Only — No Secrets)

Source: `vercel api /v9/projects/restronex/env` (24 total entries across `production` and `preview`, 14 unique keys in `production`).

### PRESENT in Production (14 Keys)
| Category | Variable Name | Target Scopes |
|---|---|---|
| **App** | `NEXT_PUBLIC_APP_URL` | `["production"]` |
| **Security** | `JWT_SECRET` | `["production"]`, `["preview"]` |
| **Supabase** | `DATABASE_URL` | `["production"]`, `["preview"]` |
| **Supabase** | `NEXT_PUBLIC_SUPABASE_URL` | `["production"]`, `["preview"]` |
| **Supabase** | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `["production"]`, `["preview"]` |
| **Supabase** | `SUPABASE_SERVICE_ROLE_KEY` | `["production"]` |
| **Clerk** | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `["production"]`, `["preview"]` |
| **Clerk** | `CLERK_PUBLISHABLE_KEY` | `["production"]`, `["preview"]` |
| **Clerk** | `CLERK_SECRET_KEY` | `["production"]`, `["preview"]` |
| **Razorpay** | `NEXT_PUBLIC_RAZORPAY_KEY_ID` | `["production"]`, `["preview"]` |
| **Razorpay** | `RAZORPAY_KEY_ID` | `["production"]`, `["preview"]` |
| **Razorpay** | `RAZORPAY_KEY_SECRET` | `["production"]`, `["preview"]` |
| **Razorpay** | `RAZORPAY_WEBHOOK_SECRET` | `["production"]` |
| **Sentry** | `SENTRY_AUTH_TOKEN` | `["production","preview"]` |

*(Note: `NEXT_PUBLIC_SENTRY_DSN` is not set as an env override; `sentry.{client,edge,server}.config.ts` include a hardcoded fallback DSN.)*

### MISSING from Production (11 Keys vs Phase 14 Cutover Checklist)
- **Android APK R2 Distribution (`CRITICAL` for `/downloads/restronex-mobile-latest.apk`):**
  - `ANDROID_MOBILE_APK_R2_URL` — **MISSING** (`ANDROID_APK_R2_URL` and `CLOUDFLARE_R2_PUBLIC_DOMAIN` are also absent; route currently fails closed `503 APK_NOT_PUBLISHED`).
- **Security / Webhooks / Cron (4):**
  - `CLERK_WEBHOOK_SIGNING_SECRET` — **MISSING**
  - `CRON_SECRET` — **MISSING**
  - `INVOICE_SIGNING_SECRET` — **MISSING**
  - `PAYMENT_ENCRYPTION_KEY` — **MISSING**
- **Meta / WhatsApp (6):**
  - `NEXT_PUBLIC_META_APP_ID`, `NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `META_INVOICE_UTILITY_TEMPLATE`, `META_GRAPH_API_VERSION` — **MISSING**

---

## Comparison with Phase 14 Cutover Plan

1. **Resolved in Phase 15:** The Phase 14 Vercel team/project blocker is resolved via authenticated Vercel CLI (`wafflehousevellore-4547`). Project ID (`prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk`), Team ID (`team_hcCHY6xFMdLfQ912jxd5Pd6z`), domain routing (`www.restronexpos.com`), Git repo (`wafflehousevellore-dot/restronex_pos` → `main`), and Node.js `26.x` are all confirmed aligned.
2. **Remaining Pre-Cutover Owner Actions:**
   - Add `ANDROID_MOBILE_APK_R2_URL` to Production in `restronex` after uploading `RestroNex-Mobile-production-v1.1.0.apk` to R2.
   - Confirm/add `CLERK_WEBHOOK_SIGNING_SECRET`, `CRON_SECRET`, `INVOICE_SIGNING_SECRET`, `PAYMENT_ENCRYPTION_KEY` (and Meta/WhatsApp vars if WhatsApp integration is active in production).
   - Execute Phase 14 cutover sequence (backups → Git merge/push → DB migration `User.appearancePreferencesJson` → R2 upload → `vercel --prod` → smoke tests).
