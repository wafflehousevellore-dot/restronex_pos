import { NextResponse } from "next/server";
import { readPosMenu, toPosItems, toPosTables } from "@/lib/pos-catalog";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, requireStaffContext } from "@/lib/server-auth";

/** The dishes and tables of an open POS, read again without reloading the page and its bill. */
export async function GET() {
  try {
    const { user, membership } = await requireStaffContext({ permission: "pos.view", requireSubscription: true });
    const { tenantId } = membership;
    const outletIds = membership.authorizedOutlets.map((o) => o.id);
    const { menu, tables } = await withRlsTransaction(
      { userId: user.id, clerkUserId: user.clerkUserId ?? null, tenantId, accessMode: "tenant_member" },
      async (tx) => ({
        menu: await readPosMenu(tx, tenantId),
        tables: await tx.table.findMany({ where: { tenantId, outletId: { in: outletIds } }, orderBy: { number: "asc" } }),
      })
    );
    return NextResponse.json({ items: toPosItems(menu), tables: toPosTables(tables) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return authErrorResponse(err);
  }
}
