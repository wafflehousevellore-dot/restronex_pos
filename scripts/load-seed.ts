/**
 * Fills a LOCAL database with made-up restaurants for load-tests/pos-day.js and writes their sessions.
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:…/… JWT_SECRET=… tsx scripts/load-seed.ts <restaurants> <out.json>
 */
import fs from "node:fs";
import pg from "pg";
import { signLegacySession } from "../src/lib/security/jwt";

async function main() {
  const url = process.env.DIRECT_URL ?? "";
  if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Only for a local database");
  const n = Number(process.argv[2] ?? 100);
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  const plan = (await db.query(`SELECT id FROM "SubscriptionPlan" WHERE slug='growth'`)).rows[0].id;
  await db.query("BEGIN");
  await db.query(`INSERT INTO "Tenant" (id,name,slug,"businessType",email,phone,status,"onboardingComplete","updatedAt")
    SELECT 'lt'||i,'Load '||i,'load-'||i,'Cafe','l'||i||'@load.test','9','ACTIVE',true,now() FROM generate_series(1,$1::int) i`, [n]);
  await db.query(`INSERT INTO "User" (id,email,name,role,"updatedAt") SELECT 'lu'||i,'l'||i||'@load.test','Load','OWNER',now() FROM generate_series(1,$1::int) i`, [n]);
  await db.query(`INSERT INTO "Membership" (id,"userId","tenantId",role,status,"permissionsJson") SELECT 'lm'||i,'lu'||i,'lt'||i,'OWNER','ACTIVE','[]' FROM generate_series(1,$1::int) i`, [n]);
  await db.query(`INSERT INTO "Outlet" (id,"tenantId",name,slug,address,city,phone,status,"updatedAt") SELECT 'lo'||i,'lt'||i,'Main','main','x','x','9','ACTIVE',now() FROM generate_series(1,$1::int) i`, [n]);
  await db.query(`INSERT INTO "Subscription" (id,"tenantId","planId",status,"billingCycle","currentPeriodStart","currentPeriodEnd","updatedAt")
    SELECT 'ls'||i,'lt'||i,$2,'ACTIVE','MONTHLY',now(),now()+interval '30 days',now() FROM generate_series(1,$1::int) i`, [n, plan]);
  await db.query(`INSERT INTO "MenuCategory" (id,"tenantId",name,slug) SELECT 'lc'||i,'lt'||i,'Mains','mains' FROM generate_series(1,$1::int) i`, [n]);
  await db.query(`INSERT INTO "MenuItem" (id,"tenantId","categoryId",name,"pricePaise") SELECT 'li'||i||'_'||k,'lt'||i,'lc'||i,'Dish '||k,10000+k*100 FROM generate_series(1,$1::int) i, generate_series(1,80) k`, [n]);
  await db.query("COMMIT");
  await db.end();
  const people = Array.from({ length: n }, (_, k) => ({ i: k + 1, cookie: signLegacySession({ sub: `lu${k + 1}`, email: `l${k + 1}@load.test` }) }));
  fs.writeFileSync(process.argv[3], JSON.stringify(people));
  console.log(`${n} restaurants ready`);
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
