# RestroNex Phase 8 — Baseline audit (connected services), 2026-12-20

Read-only. No secrets, tokens or payment personal data recorded.

## Code and deployments
- Release branch `release/phase-7-mobile-pos` at `7a797ad` (Phase 7 commits on top of `e95f680d`); original branches and worktrees untouched.
- Production: `dpl_5VnuP7wmC4hmewEWyNcuwn1BuTpk` (www.restronexpos.com, source `3137232`), READY, health 200. Rollback: `dpl_ELtaicSBAvhhUJixGBhBuXjPtE71`.
- Staging: `dpl_76xa9228CzeMP5eV6P9g52Fbx95w` (restronex-staging.vercel.app), READY.
- Vercel plan keeps 1 h of runtime logs (Hobby), so older incidents are diagnosed from error clusters + data.

## Clerk
- "RESTRO NEX 2.0": development + production instances; Production uses the `pk_live` key for clerk.restronexpos.com.
- "RESTRO NEX Staging": development instance only (used by Staging).

## Supabase (PostgreSQL 17)
- Production `lyazkknncizzhqzamqmd` (17.11, eu-west-1) and Staging `qzfqkhceqzebbzigsxbw` (17.12, ap-south-1): ACTIVE_HEALTHY.
- Security advisors: **0 findings** on both.
- Production migration history includes `20261219000001` (F-1); RLS + FORCE RLS verified in Phase 6M/7.

## Razorpay
- Connector is bound to the **live** account and is read-only (fetch orders/payments/refunds). Recent items are the owner's own small live UPI subscription payments (captured) and one failed (insufficient funds).
- Consequence: a Razorpay **test-mode** lifecycle cannot be driven through this connector; it needs test keys in a non-Production environment.

## Production runtime errors (last 24 h, Vercel)
1. **P1 — "Decryption failed across all configured candidate keys"** (5×, `/api/orders`, `/api/whatsapp/config`, 19 Dec 09:32–09:44 UTC). Cause: the only two encrypted secrets in Production are `OutletWhatsAppConfig.accessTokenEnc` for "AJAY's Organization / EB OFFICE" (QA tenant) and "WAFFLE PLUM HOUSE / Main Counter". Both are ~22-character placeholders (not real Meta tokens) encrypted under a key not in today's key ring, yet both rows say `status = CONNECTED`. Effect: UI claims WhatsApp is connected while sending cannot work; error logged per request.
2. P2 — `pg` deprecation: concurrent `client.query()` on one client (routes incl. `/api/orders`, `/api/kds/stream`, `/api/reports`). Warning today; breaks on pg@9.
3. Resolved — marketplace null-id error was on an older deployment (fixed in `cf6db20`).

## Hardware
- EC58B "THERMAL PRINTER": not visible to this Mac (not paired, no serial node). Physical test requires the owner's Android phone.

## iOS
- Xcode 27.3 installed; iOS 27.3 Simulator runtime still not installed (owner started it in Xcode). iOS simulator app `054750bd` built and verified.

## Open P0/P1 list at baseline
| # | Item | Severity | Plan |
|---|---|---|---|
| 1 | WhatsApp config shows CONNECTED with an undecryptable placeholder token | P1 | Code: report RECONNECT_REQUIRED, log once; owner re-connects via Meta |
| 2 | Authenticated E2E (onboarding → POS → KDS → inventory → reports) never run in a browser | P1 | Clerk test session on a local app bound to Staging |
| 3 | Physical EC58B print | P1 (hardware) | Owner phone test of 1.2.1 |
| 4 | WhatsApp live delivery | blocked | Meta app, business verification, template, env vars |
| 5 | Razorpay test-mode lifecycle end to end | P1 | Needs test keys on Staging/local |
| 6 | pg concurrent-query deprecation | P2 | Track |
