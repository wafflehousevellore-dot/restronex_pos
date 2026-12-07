# RESTRO NEX — PHASE 24: SIGNING CREDENTIAL BACKUP & DATABASE RECOVERY READINESS

> **Worktree / Branch:** `phase11-reconcile-wt` / `reconcile/phase-11-rc1` (Base `5e660ea`)  
> **Decision:** **`CONDITIONAL GO`** — Both backups require interactive owner action before cutover; neither backup is claimed complete until actually exported/verified.

---

## A. Android Signing Credential Backup (`sGOIgm-rgm`)

- **Verified Identity:**
  - **EAS Account:** `wafflehousevellore` (`Owner`)
  - **Project ID:** `34f558d4-5e31-4fcf-96ed-810040467e9b`
  - **Credential ID:** `sGOIgm-rgm` (V2 Cert SHA-256 `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80`)
- **Backup Status:** **`VERIFIED COMPLETE`**
  - **Protected Vault Path:** `/Users/ajayg/.restronex-vault/android/sGOIgm-rgm/@wafflehousevellore__restronex-pos.jks` (`chmod 600`, vault dirs `chmod 700`, `2,194` bytes, outside all Git repositories; original file removed from `apps/mobile/`).
  - **Keystore Validation:** `Java KeyStore` (`JKS`), Alias `256d2c4ab57aa508a3b125d18072e1ab` (`PrivateKeyEntry`).
  - **Backup File SHA-256:** `80c81c2f805a8c73cdb5c3c8ee2961099c57966e808f630a1b5132344aa29a27`
  - **Certificate SHA-256 (Verified Match):** `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80` (no passwords or private keys printed).
- **Safe Password-Rotation Procedure (Prepared — Not Executed Without Owner Approval):**
  Because the keystore passwords were exposed in a screenshot, rotate **only the passwords** while preserving the exact keypair and certificate:
  1. Copy `/Users/ajayg/.restronex-vault/android/sGOIgm-rgm/@wafflehousevellore__restronex-pos.jks` to a temporary working file (keep the verified backup until rotation is confirmed).
  2. Rotate the store password (`keytool -storepasswd -keystore <temp.jks>`) and alias key password (`keytool -keypasswd -alias 256d2c4ab57aa508a3b125d18072e1ab -keystore <temp.jks>`).
  3. Verify `keytool -list -v -keystore <temp.jks>` still shows alias `256d2c4ab57aa508a3b125d18072e1ab` and cert SHA-256 `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80`.
  4. Upload the password-rotated `.jks` to EAS (`npx eas-cli@latest credentials -p android` → `production-mobile` → `Keystore` → `Upload existing keystore` — **never** generate a new keystore).
  5. Move `<temp.jks>` (`chmod 600`) to `/Users/ajayg/.restronex-vault/android/sGOIgm-rgm/`, record its new file SHA-256, and securely delete the prior copy.
- **Restoration Procedure:** If EAS remote credentials ever need recovery, run `npx eas-cli@latest credentials -p android` → `production-mobile` → `Keystore` → `Set up a new keystore` → `Upload existing keystore` using the vaulted `.jks` and alias/passwords, then verify the built APK's V2 cert SHA-256 equals `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80`.

---

## B. Supabase Recovery Readiness (`lyazkknncizzhqzamqmd`)

- **Backup / PITR Status:** **`BLOCKED / UNVERIFIED`**
  - `supabase` CLI is not installed locally and `supabase_mcp` is not signed in, so live PITR coverage, retention window, and snapshot timestamps on `lyazkknncizzhqzamqmd` could not be inspected autonomously.
  - **No backup completion is claimed.**
- **Owner Dashboard Verification & Backup Steps:**
  1. Open **Supabase Dashboard** → Project **`lyazkknncizzhqzamqmd`** → **Database → Backups**.
  2. Check **Point-in-Time Recovery (PITR)** status and latest recoverable timestamp / retention window (or **Scheduled Backups** if on Pro without PITR).
  3. Trigger a **Manual Backup** (or record the latest PITR timestamp) immediately before running the Phase 24/cutover migration.
- **Restoration Procedure:** In **Supabase Dashboard → `lyazkknncizzhqzamqmd` → Database → Backups**, select the pre-cutover PITR timestamp or snapshot and restore to a recovery branch/project or in-place per Supabase recovery workflow.

---

## C. Migration Readiness (`20261207000001_user_appearance_preferences`)

- **Only Migration Missing vs `main` (`b58b7e9`):** [migration.sql](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/prisma/migrations/20261207000001_user_appearance_preferences/migration.sql):
  ```sql
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;
  ```
- **Live Column Check:** **`UNVERIFIED`** (requires owner DB/Dashboard access).
- **Application Compatibility:** Required by `src/app/api/user/preferences/route.ts` **before** `vercel --prod` goes live; nullable `TEXT`, idempotent, zero table rewrite/lock.
- **Safe Pre/Execute/Post Script (Run Only After Backup Verified):**
  ```sql
  -- 1. Pre-check (expect 0 rows)
  SELECT column_name, data_type, is_nullable
  FROM information_schema.columns
  WHERE table_name = 'User' AND column_name = 'appearancePreferencesJson';

  -- 2. Apply
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;

  -- 3. Post-check (expect 1 row: text, YES)
  SELECT column_name, data_type, is_nullable
  FROM information_schema.columns
  WHERE table_name = 'User' AND column_name = 'appearancePreferencesJson';
  ```
- **Rollback Limitation:** Do **not** `DROP COLUMN` if rolling back the web app — any saved user appearance preferences in `appearancePreferencesJson` would be lost on `DROP`, whereas Phase 58 ignores the nullable column safely.

---

## D. Owner Actions Required Next

1. **EAS Keystore Backup (`sGOIgm-rgm`):** **COMPLETE & VERIFIED.** Optionally approve & run the password-rotation procedure above to replace the screenshot-exposed passwords while keeping the keypair intact.
2. **Supabase Backup:** Sign into **Supabase Dashboard** (or connect the **Supabase MCP** plugin) for `lyazkknncizzhqzamqmd` to verify/create a recoverable backup before applying the migration.
