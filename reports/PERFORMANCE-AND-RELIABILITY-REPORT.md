# Performance and Reliability Report (20 Dec 2026)

## What was measured, and what was not
The run was a **controlled local load test**, not a Production capacity test:
- one `next start` process (production build of `f63654a`, code identical to the Production deployment `c01971d`);
- local PostgreSQL 17 with the full migrations and RLS;
- run on the audit MacBook, 2026-12-20 04:27–04:29 UTC;
- harness `tests/e2e/perf/load.perf.spec.ts` (opt-in with `RUN_LOAD_TEST=1`), against a disposable sandbox tenant that is deleted afterwards.

**Not measured:** Vercel serverless scaling, Supabase connection pool limits (Free plan), network latency from India to eu-west-1, cold starts, or many restaurants at once. Production was not load-tested, by rule.

**There is no evidence for "5,000 simultaneous active users" and this audit makes no such claim.** Such a claim needs a load test against a Staging stack sized like Production (Supabase pooler and plan, Vercel region) and a written cost estimate first.

## Results (`LOADRESULT` lines, final run)
| Scenario | Requests | Throughput | p50 | p95 | p99 | max | Status codes | 5xx / network errors |
|---|---|---|---|---|---|---|---|---|
| Guest QR menu GET, 100 concurrent, 30 s | 44,451 | 1,482 req/s | 60 ms | 106 ms | 152 ms | 318 ms | 200 × 44,451 | **0** |
| Staff reads (orders, tables, KDS, menu) from one signed-in browser, 24 in flight, 30 s | 292 | 9.7 req/s | 2,642 ms | 3,287 ms | 3,393 ms | 3,428 ms | 200 × 292 | **0** |
| POS cash checkout, 40 simultaneous distinct orders from one browser | 40 | 8.6 orders/s | 2,652 ms | 4,405 ms | 4,631 ms | 4,631 ms | 200 × 40 | **0** |
| POS duplicate storm, 25 simultaneous submissions with the same idempotency key | 25 | — | — | — | — | — | 200 × 25 | **1 order created** ✅ |
| Guest QR order burst, 50 simultaneous orders (one table, one IP) | 50 | 98 req/s | 343 ms | 372 ms | 378 ms | 378 ms | 200 × 30, **429 × 20** | **0** |
| Guest duplicate storm, 10 × same key (after the burst) | 10 | — | — | — | — | — | 429 × 10 | 0 orders (rate-limited) |
| Consistency: orders stored vs. successful submissions | — | — | — | — | — | — | stored 71 = expected 71 | ✅ |

### Reading the numbers
- **Guest menu reads are fast and stable.** 1,482 req/s with p99 152 ms from a single process, with no errors. The QR page is the most likely traffic spike (many tables scanning at once).
- **Authenticated latency is browser queuing, not server time.** Chrome opens at most 6 HTTP/1.1 connections per host, so 24 requests in flight from one browser wait in line. Each server request is roughly 2,642 ms ÷ (24/6) ≈ 0.5–0.7 s, and every request runs a full RLS transaction with membership and permission checks. A real POS terminal sends one request at a time, so it does not see this queuing. Single-request latency was not separately measured.
- **Duplicate protection holds under concurrency.** 25 identical simultaneous POS submissions created **one** order; all 25 callers got 200 (replay of the same order), so no double charge or double stock movement. Guest idempotency is covered in E2E. In this run the guest duplicate storm was entirely rate-limited, so it shows no duplication but does not re-prove idempotency.
- **Rate limiting works under load.** Guest order POSTs are capped at **30/min per client IP** and 60/min per table token (`src/app/api/qr/[token]/route.ts:216,222`). The burst got 30 × 200, then 429 with `retryAfter`, and no 5xx.
  - **Operational note (P3):** guests on the same restaurant Wi-Fi share one public IP, so the whole restaurant can place at most 30 QR orders per minute. That is ample for one restaurant (the menu GET is not limited), but raise it if a large venue reports "please wait" messages.
- **No data inconsistency.** Every successful submission is stored exactly once (71 = 40 POS + 1 deduplicated + 30 guest).

## Reliability evidence from the full regression
| Gate | Result |
|---|---|
| Full E2E on `f63654a` (41 tests, chromium, retries 0) | **41/41 passed**, 16.7 min, 2026-12-20 04:02–04:20 UTC |
| Database suites on the disposable PG 17 (audit branch) | see `MODULE-BY-MODULE-TEST-RESULTS.md` §DB |
| Concurrency suites | `test-phase7-ledger-concurrency` (stock under parallel sales), POS and guest idempotency E2E, Razorpay webhook dedup |
| Offline / reconnect | Android app keeps a local print queue with dedupe keys; physical reconnect is BLOCKED (EC58B checklist §3.7–3.9) |
| Production error rate | Health 200; 24 h runtime errors: only the known WhatsApp-token decrypt message (1) and the pg DeprecationWarning (22, no failure) |

## Risks and recommendations
1. **Supabase Free plan:** connection limits, no automated backups, project pauses after inactivity. Before more restaurants are onboarded, decide on a paid plan; it is a recurring cost, so check current Supabase pricing. Until then, take manual backups (owner action).
2. **pg DeprecationWarning:** overlapping queries on one transaction client (P3-5). Fix before upgrading `pg` to 9.
3. **Region:** the database is in eu-west-1, the restaurants are in India. Every database call crosses that distance unless the functions run near the database. The latency effect was not measured in this audit; compare Staging (ap-south-1) against Production before moving anything. No change recommended without measurement.
4. **Capacity test before scale:** repeat this harness against Staging with Production-like plans: about 50 concurrent POS terminals, 500 guest phones, KDS streams. Record p95 and errors before any marketing claim about users.

## Reproduce
```bash
cd "/Users/ajayg/Documents/RESTRO NEX /final-handover-audit"
```
Start a production build on port 3001 with the Staging env file. Then:
```bash
PLAYWRIGHT_ENV_FILE="/Users/ajayg/Documents/RESTRO NEX /restronex/.env.staging.local" RUN_LOAD_TEST=1 PLAYWRIGHT_RETRIES=0 npx playwright test tests/e2e/perf --project=chromium --reporter=line
```
