import { Prisma } from "@/generated/prisma/client";

export interface DashboardCounters {
  /** Non-cancelled orders in the comparison period. */
  priorRevenuePaise: number;
  priorOrders: number;
  openOrders: number;
  preparingOrders: number;
  readyOrders: number;
  cancelledOrders: number;
  activeKdsTickets: number;
  urgentKdsTickets: number;
  occupiedTables: number;
  totalTables: number;
}

/**
 * All dashboard totals that need no rows, in one statement.
 *
 * Inside a transaction every query is its own round trip to the database, so seven separate counts
 * cost seven times the network latency. Must run in the caller's tenant transaction: RLS applies to
 * this statement exactly as it does to the model queries, and the tenant filter is explicit as well.
 */
export async function getDashboardCounters(
  tx: Prisma.TransactionClient,
  args: {
    tenantId: string;
    outletId: string | null;
    periodStart: Date;
    periodEnd: Date;
    priorStart: Date;
    priorEnd: Date;
    urgentCutoff: Date;
  }
): Promise<DashboardCounters> {
  // The columns are `timestamp` holding UTC; convert explicitly so the session time zone is irrelevant.
  const utc = (d: Date) => Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  const scope = args.outletId
    ? Prisma.sql`"tenantId" = ${args.tenantId} AND "outletId" = ${args.outletId}`
    : Prisma.sql`"tenantId" = ${args.tenantId}`;

  const [row] = await tx.$queryRaw<DashboardCounters[]>`
    SELECT * FROM
      (SELECT COALESCE(SUM("totalPaise"), 0)::float8 AS "priorRevenuePaise", COUNT(*)::int AS "priorOrders"
         FROM "Order"
        WHERE ${scope} AND "status" <> 'CANCELLED'
          AND "createdAt" >= ${utc(args.priorStart)} AND "createdAt" <= ${utc(args.priorEnd)}) prior,
      (SELECT COUNT(*) FILTER (WHERE "status" IN ('OPEN', 'PENDING'))::int AS "openOrders",
              COUNT(*) FILTER (WHERE "status" = 'PREPARING')::int AS "preparingOrders",
              COUNT(*) FILTER (WHERE "status" = 'READY')::int AS "readyOrders"
         FROM "Order"
        WHERE ${scope} AND "status" IN ('OPEN', 'PENDING', 'PREPARING', 'READY')) live,
      (SELECT COUNT(*)::int AS "cancelledOrders"
         FROM "Order"
        WHERE ${scope} AND "status" = 'CANCELLED'
          AND "createdAt" >= ${utc(args.periodStart)} AND "createdAt" <= ${utc(args.periodEnd)}) cancelled,
      (SELECT COUNT(*)::int AS "activeKdsTickets",
              COUNT(*) FILTER (WHERE "createdAt" <= ${utc(args.urgentCutoff)})::int AS "urgentKdsTickets"
         FROM "KitchenTicket"
        WHERE ${scope} AND "status" IN ('NEW', 'PREPARING', 'RECEIVED')) kds,
      (SELECT COUNT(*) FILTER (WHERE "status" IN ('OCCUPIED', 'BILLING', 'BILLED'))::int AS "occupiedTables",
              COUNT(*)::int AS "totalTables"
         FROM "Table"
        WHERE ${scope}) floor
  `;
  return row;
}
