# RestroNex — ₹0 Backup and Restore Runbook (Supabase Free plan)

**Why this exists:** the Supabase organisation is on the **Free** plan. Free projects get no automated daily backups and no self-service restore. Until the project moves to Pro (daily backups, 7-day retention) or adds PITR (both paid), backups are manual. This procedure costs nothing and was used and restore-tested for the 19 Dec 2026 release (Phase 6M).

**Rules:** read-only against Production; never restore over the live database; never commit or share dump files (they contain customer data); keep at least the last 4 weekly backups plus the pre-release backup.

## 1. When
- Weekly (e.g. every Monday morning before service).
- Immediately before every release or database migration.
- Before onboarding a large batch of restaurants.

## 2. Prerequisites (one time)
- A Mac/PC with the Supabase CLI (`brew install supabase/tap/supabase`) and Docker Desktop or PostgreSQL 17.
- `supabase login` (owner's account) (the CLI asks for the database password; it is never stored in the backup folder). Note: `supabase db dump` targets the LOCAL database unless `--remote` is given.
- An encrypted storage location (macOS: encrypted APFS disk image or FileVault-protected external drive).

## 3. Take the backup (≈5 minutes)
```bash
mkdir -p ~/restronex-backups/$(date +%Y%m%d) && cd ~/restronex-backups/$(date +%Y%m%d)
supabase db dump --remote=lyazkknncizzhqzamqmd --role-only -f 01_roles.sql
supabase db dump --remote=lyazkknncizzhqzamqmd -f 02_schema.sql
supabase db dump --remote=lyazkknncizzhqzamqmd --data-only --use-copy -f 03_data.sql
supabase db dump --remote=lyazkknncizzhqzamqmd --schema supabase_migrations -f 02b_migrations_schema.sql
supabase db dump --remote=lyazkknncizzhqzamqmd --schema supabase_migrations --data-only --use-copy -f 03b_migrations_data.sql
shasum -a 256 *.sql > SHA256SUMS
chmod 600 *.sql SHA256SUMS
```
Check: `03_data.sql` ends with `PostgreSQL database dump complete`; file sizes are similar to the previous backup.

## 4. Prove it restores (restore drill, ≈5 minutes, never on Production)
```bash
docker run -d --name rnx-restore -e POSTGRES_PASSWORD=drill -p 127.0.0.1:55499:5432 public.ecr.aws/supabase/postgres:17.12.0.006
# wait ~20 s, then:
export PGPASSWORD=drill
psql -h 127.0.0.1 -p 55499 -U postgres -v ON_ERROR_STOP=1 -f 01_roles.sql
psql -h 127.0.0.1 -p 55499 -U postgres -v ON_ERROR_STOP=1 -f 02_schema.sql
psql -h 127.0.0.1 -p 55499 -U postgres -v ON_ERROR_STOP=1 -f 02b_migrations_schema.sql
psql -h 127.0.0.1 -p 55499 -U postgres -v ON_ERROR_STOP=1 -c "set session_replication_role=replica" -f 03_data.sql
psql -h 127.0.0.1 -p 55499 -U postgres -v ON_ERROR_STOP=1 -f 03b_migrations_data.sql
psql -h 127.0.0.1 -p 55499 -U postgres -c 'select (select count(*) from "Tenant") tenants, (select count(*) from "Order") orders, (select count(*) from "Payment") payments;'
docker rm -f rnx-restore
```
Compare the counts with Production (read-only): Supabase Dashboard → SQL editor → same `select`. Record date, file hashes and counts in a log.

## 5. Real restore (disaster only — decision by the owner)
1. Do **not** overwrite the live project. Create a new Supabase project (Free is fine for recovery) in the same region.
2. Run step 4's `psql` commands against the new project's connection string.
3. Re-apply database roles/grants if the dump's role file differs; run `scripts/test-postgres-rls.ts`-style checks (RLS 79/79, FORCE RLS 79/79).
4. Point Vercel Production `DATABASE_URL` / `DIRECT_URL` to the new project, redeploy the same commit, verify `/api/health`.
5. Data written between the backup and the incident is lost (RPO = time since last backup).

## 6. Recommended upgrade
Supabase Pro adds automated daily backups (7 days) and one-click restore; PITR (add-on) gives minute-level recovery. Not enabled — owner decision with cost.
