# RestroNex — ₹0 Backup and Restore Runbook (Supabase Free plan)

**Why this exists:** the Supabase organisation is on the **Free** plan. Free projects get no automated daily backups and no self-service restore. Until the project moves to Pro (daily backups, 7-day retention) or adds PITR (both paid), backups are manual. This procedure costs nothing and was used and restore-tested for the 19 Dec 2026 release (Phase 6M).

**Rules:** read-only against Production; never restore over the live database; never commit or share dump files (they contain customer data); keep at least the last 4 weekly backups plus the pre-release backup.

## 1. When
- Weekly (e.g. every Monday morning before service).
- Immediately before every release or database migration.
- Before onboarding a large batch of restaurants.

## 2. Prerequisites (one time)
- A Mac/PC with the Supabase CLI (`brew install supabase/tap/supabase`) and Docker Desktop or PostgreSQL 17.
- `supabase login` (owner's account). With that sign-in the tool creates its own temporary database login, so it may not ask for the database password. Note: `supabase db dump` targets the LOCAL database unless `--remote` is given.
- An encrypted storage location (macOS: encrypted APFS disk image or FileVault-protected external drive).

## 3. Take the backup (about 5 minutes)
```bash
mkdir -p ~/restronex-backups/$(date +%Y%m%d) && cd ~/restronex-backups/$(date +%Y%m%d) && umask 077
supabase db dump --remote=lyazkknncizzhqzamqmd --role-only -f 01_roles.sql
supabase db dump --remote=lyazkknncizzhqzamqmd -f 02_schema.sql
supabase db dump --remote=lyazkknncizzhqzamqmd --data-only --use-copy -f 03_data.sql
supabase db dump --remote=lyazkknncizzhqzamqmd --schema supabase_migrations -f 02b_migrations_schema.sql
supabase db dump --remote=lyazkknncizzhqzamqmd --schema supabase_migrations --data-only --use-copy -f 03b_migrations_data.sql
shasum -a 256 *.sql > SHA256SUMS
grep -c 'PostgreSQL database dump complete' 03_data.sql 03b_migrations_data.sql
```
**Check:** the last command must print `1` for both files. If either prints `0`, the file was cut short: take it again. The phrase is near the end, not on the last line. The roles and schema files never contain it.

### The database backup does not include
- **Uploaded files.** On 22 Dec 2026 there were 137: 134 private documents and 3 public images. Copy them separately. *This command is from the tool's help text and has not been run:*
```bash
supabase storage cp -r ss:///restaurant-documents ./files --remote=lyazkknncizzhqzamqmd --experimental
```
```bash
supabase storage cp -r ss:///restaurant-assets ./files --remote=lyazkknncizzhqzamqmd --experimental
```
- **File access rules.** Production has three rules on file storage. Check them after a real restore.
- **The app's database password.** Passwords are never written to the backup. Section 5 sets a new one.
- **Sign-in accounts** (Clerk) and **Vercel settings**. These are kept by those services.

## 4. Prove it restores (about 5 minutes, never on Production)
Start an empty local database:
```bash
docker run -d --name rnx-restore -e POSTGRES_PASSWORD=drill -p 127.0.0.1:55499:5432 public.ecr.aws/supabase/postgres:17.12.0.006
```
Wait about 20 seconds, then create this file in the backup folder. **Do not skip it.** Without it, Supabase's defaults give its public roles access to all 79 tables and 40 functions on the restored copy:
```bash
cat > 00_defaults.sql <<'SQL'
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
SQL
```
```bash
export PGPASSWORD=drill PGHOST=127.0.0.1 PGPORT=55499 PGUSER=postgres PGDATABASE=postgres
psql -v ON_ERROR_STOP=1 -f 00_defaults.sql
psql -v ON_ERROR_STOP=1 -f 01_roles.sql
psql -v ON_ERROR_STOP=1 -f 02_schema.sql
psql -v ON_ERROR_STOP=1 -f 02b_migrations_schema.sql
psql -v ON_ERROR_STOP=1 -1 -c "set session_replication_role=replica" -f 03_data.sql
psql -v ON_ERROR_STOP=1 -f 03b_migrations_data.sql
```
Stop at the first error. Then run this here and, at the same time, in Production's SQL editor. It only reads:
```sql
select (select count(*) from "Tenant") restaurants, (select count(*) from "User") users,
  (select count(*) from "Membership") memberships, (select count(*) from "Order") orders,
  (select count(*) from "Payment") payments,
  (select count(*) from pg_class where relnamespace='public'::regnamespace and relkind='r' and relrowsecurity and relforcerowsecurity) protected_tables,
  (select count(*) from pg_policies where schemaname='public') policies;
```
The counts must match, with 79 protected tables and 315 policies. Write down the date, checksums and counts, then remove the copy:
```bash
docker rm -f rnx-restore
```

### Drill record, 22 Dec 2026: PASS on made-up data
**This proves the procedure. It is not a backup of Production, and none exists yet.**

| Check | Result |
|---|---|
| Test database | Same shape as Production: 79 protected tables, 315 policies; made-up rows in every table, including Tamil text and 2,000 orders |
| Old version of these steps | Restored the data, but left all 79 tables and 40 functions open to Supabase's public roles. Row rules still hid the orders. **Corrected above** |
| Steps above | 0 differences in 1,115 comparisons: rows, rules, indexes, constraints, functions and permissions |
| App's own database user | Sees none of the orders without signing in, all 400 of its own restaurant's, none of another's |
| Cut-off backup file | Caught by the check in section 3, and the restore stops with an error |

The project's migration files alone cannot rebuild the database: the first tables come from the Prisma schema. That makes a tested backup essential.

## 5. Real restore (disaster only — decision by the owner)
1. Do **not** overwrite the live project. Create a new Supabase project (Free is fine for recovery) in the same region.
2. Run step 4's `psql` commands against the new project's connection string.
   - Start with `00_defaults.sql`, as in section 4.
   - Set a new password for `restronex_app_login`, the app's own user. Never put the `postgres` administrator in the app's settings: it ignores the rules that separate restaurants.
   - Copy the uploaded files back and check the storage rules.
3. Re-apply database roles/grants if the dump's role file differs; run `scripts/test-postgres-rls.ts`-style checks (RLS 79/79, FORCE RLS 79/79).
4. Point Vercel Production `DATABASE_URL` / `DIRECT_URL` to the new project, redeploy the same commit, verify `/api/health`.
5. Data written between the backup and the incident is lost (RPO = time since last backup).

## 6. Recommended upgrade
Supabase Pro adds automated daily backups (7 days) and one-click restore; PITR (add-on) gives minute-level recovery. Not enabled — owner decision with cost.
