# RESTRO NEX — PHASE 26: PRODUCTION BACKUP & CONTROLLED MIGRATION REPORT

> **Final Status:** **`PASS`**  
> **Worktree / Branch:** `phase11-reconcile-wt` / `reconcile/phase-11-rc1` (Base `5e660ea`)  
> **Strict Prohibitions Observed:** Zero Vercel deploys, zero Vercel env changes, zero Git commits/merges/pushes, zero GitHub Releases, zero credential exposure, and zero unrelated schema/data modifications.

---

## 1. Production Database Identity Verification

- **Source Config:** `/Users/ajayg/Documents/RESTRO NEX /restronex/.env.local` (confirmed `lyazkknncizzhqzamqmd`; no credentials printed).
- **PostgreSQL Version:** `PostgreSQL 17.11 on x86_64-pc-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit`
- **Database / Role:** `postgres` / `postgres`
- **Pre-Migration `public."User"` Count:** `12` rows

---

## 2. Independent Production Backup (`pg_dump`)

- **Backup Path:** `/Users/ajayg/.restronex-vault/backups/restronex-prod-lyazkknncizzhqzamqmd-20261207T190550Z.dump` (outside all Git repositories)
- **Timestamp (UTC):** `2026-12-07T19:05:50Z` (`Dec 8 00:37 IST`)
- **Permissions:** Vault dir `drwx------` (`700`), dump file `-rw-------` (`600`), macOS FileVault On
- **File Size:** `701,289` bytes
- **SHA-256 Checksum:** `0f7fa38b70c11453af948ee1683200e4b62e8970739c5de105977ae358945de3`

---

## 3. Archive Integrity & Isolated Restore Test

- **`pg_restore --list`:** Succeeded (`1,042` archive entries).
- **Isolated Temporary PostgreSQL 17.10 Restore Test (`/tmp/pg17-restore-verify`):**
  - Restored `restronex-prod-lyazkknncizzhqzamqmd-20261207T190550Z.dump` into an ephemeral local PostgreSQL 17.10 instance (never touching production), then destroyed the temporary cluster cleanly.
  - **Result:** `restored_table_count = 79`, `restored_user_count = 12` (exact match to production). Only 1 benign warning (`ERROR: schema "public" already exists` on the fresh cluster's default `public` schema); **0 table, constraint, RLS, or data errors**.

---

## 4. Pre-Migration Schema Result

- `information_schema.columns` for `public."User".appearancePreferencesJson`: **`0 rows`** (column absent before migration).
- `_prisma_migrations` relation does not exist on production Supabase (confirming why `prisma migrate deploy` was **not** used).

---

## 5. Exact Migration Executed

Executed **only** [prisma/migrations/20261207000001_user_appearance_preferences/migration.sql](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/prisma/migrations/20261207000001_user_appearance_preferences/migration.sql) via `psql -v ON_ERROR_STOP=1`:
```sql
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;
```
- **Output:** `ALTER TABLE` (`exit 0`).

---

## 6. Post-Migration Schema Result

- `information_schema.columns` query result (**1 row**):
  - `table_schema`: `public`
  - `column_name`: `appearancePreferencesJson`
  - `data_type`: `text`
  - `is_nullable`: `YES`
- **`public."User"` Row Count:** `12` (all existing user records intact).

---

## 7. Errors, Warnings & Unresolved Risks

- **Errors / Warnings:** Initial `psql` attempt hit `invalid URI query parameter: "pgbouncer"` (stripped `pgbouncer` in-memory and used port `5432` for `psql`/`pg_dump`). No errors during backup or migration.
- **Note on Backup Scope:** Backup was taken with `--schema=public` (application schema & data), as Supabase Free managed `auth`/`storage` internal schemas are managed by Supabase.
- **Remaining Cutover Steps (Not Yet Executed):** Git commit/merge/push, GitHub Release `mobile-v1.1.0` publication, Vercel Production env additions (`ANDROID_MOBILE_APK_URL`, `CLERK_WEBHOOK_SIGNING_SECRET`, `CRON_SECRET`), and `vercel --prod`.
