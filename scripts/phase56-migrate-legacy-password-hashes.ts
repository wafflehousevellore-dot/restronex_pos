/**
 * Phase 56 (C2) — migrate legacy password hashes out of AuditLog/clerkId.
 *
 * Dry-run by default. Run with `--apply` only after taking a database backup and
 * with an authorised (non-app) connection. The app also lazily migrates an
 * account on its first successful sign-in, so this script is a bulk cleanup, not
 * a prerequisite for login.
 *
 * Usage:
 *   tsx scripts/phase56-migrate-legacy-password-hashes.ts
 *   tsx scripts/phase56-migrate-legacy-password-hashes.ts --apply
 *
 * Never prints hashes or secrets.
 */
import "dotenv/config";
import pg from "pg";

const APPLY = process.argv.includes("--apply");
const connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL || "";

if (!connectionString) {
  console.error("DATABASE_URL/DIRECT_URL is not configured.");
  process.exit(1);
}

const BCRYPT_MARKER = /^\$2[aby]\$/;

async function main() {
  const pool = new pg.Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  try {
    const { rows } = await client.query<{
      id: string;
      email: string;
      clerkId: string | null;
      metadataJson: string;
    }>(`
      SELECT u."id", u."email", u."clerkId", a."metadataJson"
      FROM public."User" u
      JOIN LATERAL (
        SELECT al."metadataJson"
        FROM public."AuditLog" al
        WHERE al."entity" = 'User'
          AND al."entityId" = u."id"
          AND al."action" = 'USER_SIGNUP'
          AND al."metadataJson" IS NOT NULL
          AND al."metadataJson" ~ '^\\s*\\{'
        ORDER BY al."createdAt" DESC
        LIMIT 1
      ) a ON true
      WHERE u."passwordHash" IS NULL
        AND (a."metadataJson"::jsonb ? 'pwHash')
    `);

    let migrated = 0;
    let scrubbed = 0;
    let skipped = 0;

    for (const row of rows) {
      let legacyHash = "";
      try {
        const metadata = JSON.parse(row.metadataJson);
        if (typeof metadata?.pwHash === "string" && metadata.pwHash) legacyHash = metadata.pwHash;
      } catch {
        legacyHash = "";
      }
      if (!legacyHash) {
        skipped += 1;
        continue;
      }

      if (APPLY) {
        await client.query("BEGIN");
        try {
          await client.query(
            `UPDATE public."User"
             SET "passwordHash" = $2,
                 "clerkId" = CASE WHEN "clerkId" ~ '^\\$2[aby]\\$' THEN NULL ELSE "clerkId" END
             WHERE "id" = $1 AND "passwordHash" IS NULL`,
            [row.id, legacyHash]
          );
          await client.query(
            `UPDATE public."AuditLog"
             SET "metadataJson" = (("metadataJson"::jsonb - 'pwHash')::text)
             WHERE "entity" = 'User'
               AND "entityId" = $1
               AND "action" = 'USER_SIGNUP'
               AND "metadataJson" IS NOT NULL
               AND "metadataJson" ~ '^\\s*\\{'
               AND ("metadataJson"::jsonb ? 'pwHash')`,
            [row.id]
          );
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK").catch(() => {});
          skipped += 1;
          console.warn(`Skipped user ${row.id}: ${(err as Error).message}`);
          continue;
        }
        migrated += 1;
        scrubbed += 1;
      } else {
        migrated += 1;
      }
    }

    console.log(
      JSON.stringify(
        {
          mode: APPLY ? "APPLY" : "DRY_RUN",
          candidates: rows.length,
          migrated,
          scrubbed,
          skipped,
          note: APPLY
            ? "Legacy hashes moved to User.passwordHash; pwHash removed from audit metadata."
            : "No changes written. Re-run with --apply after taking a backup.",
        },
        null,
        2
      )
    );
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Legacy password migration failed:", err?.message || err);
  process.exit(1);
});
