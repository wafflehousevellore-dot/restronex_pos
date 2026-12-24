/**
 * Removes the operational data of ONE restaurant whose deletion the platform owner approved.
 * Run by a person at a terminal; nothing in the app can start it. Without --execute it only counts.
 *
 *   DIRECT_URL=... tsx scripts/ops/purge-tenant.ts --review <id>
 *   DIRECT_URL=... tsx scripts/ops/purge-tenant.ts --review <id> --execute --confirm "<restaurant name>"
 *
 * Kept: the restaurant's row without contact details (status DELETED), its plans and payments to
 * RestroNex, and the audit log. All database changes happen in one transaction: they all succeed or
 * nothing changes, so it can be started again after a failure. Files are listed for removal from storage
 * afterwards, by their folder, which carries the restaurant's id.
 */
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client";
import { deletionBlockers } from "../../src/lib/deletion-review";

const KEEP = new Set(["Subscription", "SubscriptionPayment", "AuditLog", "TenantDeletionReview", "WebhookEvent"]);
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

export async function purgeTenant(opts: { connectionString: string; reviewId: string; execute: boolean; confirm?: string; now?: Date }) {
  const now = opts.now ?? new Date();
  const pool = new pg.Pool({ connectionString: opts.connectionString, max: 2 });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  const db = await pool.connect();
  try {
    const review = await prisma.tenantDeletionReview.findUnique({ where: { id: opts.reviewId } });
    if (!review) throw new Error("No such review");
    const tenantId = review.tenantId;
    if (review.status === "PURGED") return { tenantId, done: true, counts: {} as Record<string, number>, alreadyDone: true };

    const problems = await prisma.$transaction((tx) => deletionBlockers(tx, tenantId, now));
    if (review.status !== "APPROVED") problems.unshift("The platform owner has not approved it");
    else if (!review.purgeAfter || review.purgeAfter > now) problems.unshift("The cooling-off time is not over");
    if (!review.backupReference) problems.unshift("No backup is named");
    if (problems.length) throw new Error(`Refused: ${problems.join(". ")}`);

    // Every table that carries the restaurant's id, then rows that hang on those through a foreign key
    const own = (
      await db.query(
        `SELECT c.table_name AS t FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name)
         WHERE c.table_schema='public' AND c.column_name='tenantId' AND b.table_type='BASE TABLE' ORDER BY 1`
      )
    ).rows.map((r) => r.t as string);
    const links = (
      await db.query(
        `SELECT con.conrelid::regclass::text AS child, a.attname AS col, p.relname AS parent, pa.attname AS key, c.relname AS name
         FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_class p ON p.oid=con.confrelid
         JOIN pg_namespace n ON n.oid=c.relnamespace
         JOIN pg_attribute a ON a.attrelid=con.conrelid AND a.attnum=con.conkey[1]
         JOIN pg_attribute pa ON pa.attrelid=con.confrelid AND pa.attnum=con.confkey[1]
         WHERE con.contype='f' AND n.nspname='public' AND array_length(con.conkey,1)=1`
      )
    ).rows as { col: string; parent: string; key: string; name: string }[];
    const where = new Map<string, string>(own.map((t) => [t, `"tenantId" = $1`]));
    for (let grew = true; grew; ) {
      grew = false;
      for (const l of links) {
        if (where.has(l.name) || !where.has(l.parent) || KEEP.has(l.parent) || ["Tenant", "User"].includes(l.name)) continue;
        where.set(l.name, `${ident(l.col)} IN (SELECT ${ident(l.key)} FROM ${ident(l.parent)} WHERE ${where.get(l.parent)})`);
        grew = true;
      }
    }
    const targets = [...where].filter(([t]) => !KEEP.has(t));
    const counts: Record<string, number> = {};
    for (const [t, w] of targets) {
      const n = Number((await db.query(`SELECT count(*) FROM ${ident(t)} WHERE ${w}`, [tenantId])).rows[0].count);
      if (n) counts[t] = n;
    }
    if (!opts.execute) return { tenantId, done: false, counts };
    if (opts.confirm !== review.tenantName) throw new Error("Refused: --confirm must be the restaurant's exact name");

    await db.query("BEGIN");
    try {
      // A renewal cannot slip in between: it has to wait for these rows, or this has to wait for it
      await db.query(`SELECT 1 FROM "Tenant" WHERE id=$1 FOR UPDATE`, [tenantId]);
      const claimed = await db.query(
        `UPDATE "TenantDeletionReview" SET status='PURGED', "purgedAt"=$2, "updatedAt"=$2 WHERE id=$1 AND status='APPROVED'`,
        [review.id, now.toISOString()]
      );
      if (!claimed.rowCount) throw new Error("Refused: the approval was withdrawn");
      const running = await db.query(
        `SELECT 1 FROM "Subscription" WHERE "tenantId"=$1 AND status IN ('ACTIVE','PAST_DUE') AND coalesce("gracePeriodEndsAt","currentPeriodEnd") >= $2 FOR UPDATE`,
        [tenantId, now.toISOString()]
      );
      if (running.rowCount) throw new Error("Refused: a plan is running");

      let left = targets.filter(([t]) => counts[t]);
      while (left.length) {
        const blocked: typeof left = [];
        // Rows found through a parent go first, while the parent is still there
        for (const [t, w] of [...left].sort((a, b) => b[1].length - a[1].length)) {
          await db.query("SAVEPOINT one");
          try {
            await db.query(`DELETE FROM ${ident(t)} WHERE ${w}`, [tenantId]);
            await db.query("RELEASE SAVEPOINT one");
          } catch (err) {
            if ((err as { code?: string }).code !== "23503") throw err;
            await db.query("ROLLBACK TO SAVEPOINT one");
            blocked.push([t, w]);
          }
        }
        if (blocked.length === left.length) throw new Error(`Cannot remove: ${blocked.map(([t]) => t).join(", ")}`);
        left = blocked;
      }
      await db.query(
        `UPDATE "Tenant" SET status='DELETED', name='Deleted restaurant', email='deleted@invalid', phone='', address=NULL, "clerkOrgId"=NULL, "updatedAt"=$2 WHERE id=$1`,
        [tenantId, now.toISOString()]
      );
      await db.query(
        `INSERT INTO "AuditLog" (id,"tenantId",action,entity,"entityId","metadataJson") VALUES (gen_random_uuid()::text,$1,'TENANT_PURGED','Tenant',$1,$2)`,
        [tenantId, JSON.stringify({ reviewId: review.id, backupReference: review.backupReference, counts })]
      );
      await db.query("COMMIT");
    } catch (err) {
      await db.query("ROLLBACK");
      throw err;
    }
    return { tenantId, done: true, counts };
  } finally {
    db.release();
    await prisma.$disconnect();
    await pool.end().catch(() => {});
  }
}

if (process.argv[1]?.endsWith("purge-tenant.ts")) {
  const reviewId = arg("review");
  const connectionString = process.env.DIRECT_URL;
  if (!reviewId || !connectionString) {
    console.error("Needs DIRECT_URL and --review <id>");
    process.exit(2);
  }
  purgeTenant({ connectionString, reviewId, execute: process.argv.includes("--execute"), confirm: arg("confirm") })
    .then((r) => {
      console.table(r.counts);
      console.log(r.done ? "Removed. " : "Nothing was changed: this was only a count. ");
      console.log(`Files to remove from storage: everything under "${r.tenantId}/" in restaurant-assets and restaurant-documents.`);
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
