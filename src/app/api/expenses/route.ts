import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { appCache } from "@/lib/cache";
import { authErrorResponse, getTenantOutletScope, requireStaffContext } from "@/lib/server-auth";
import { buildPaginationHeaders, parsePaginationParams } from "@/lib/pagination";

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "reports.view",
    });
    const allowedOutlets = await getTenantOutletScope(membership, req.nextUrl.searchParams.get("outletId"));
    const { page, limit, skip } = parsePaginationParams(req.nextUrl.searchParams, {
      defaultLimit: 50,
      maxLimit: 100,
    });
    const { list, total, sumPaise } = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId: membership.tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      async (tx) => {
        const where = { tenantId: membership.tenantId, outletId: { in: allowedOutlets } };
        const [rows, totals] = await Promise.all([
          tx.expense.findMany({
            where,
            include: { outlet: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip,
            take: limit,
          }),
          tx.expense.aggregate({ where, _count: { id: true }, _sum: { amountPaise: true } }),
        ]);
        return { list: rows, total: totals._count.id, sumPaise: totals._sum.amountPaise || 0 };
      }
    );
    return NextResponse.json(list, {
      headers: { ...buildPaginationHeaders({ page, limit, total }), "X-Total-Amount-Paise": String(sumPaise) },
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body?.outletId) return NextResponse.json({ error: "outlet required" }, { status: 400 });
    const amountPaise = Number(body.amountPaise ?? 0);
    if (!Number.isFinite(amountPaise) || amountPaise < 0) {
      return NextResponse.json({ error: "Invalid expense amount" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      outletId: String(body.outletId),
      roles: ["OWNER", "MANAGER", "ACCOUNTANT", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const outletId = String(body.outletId);

    const e = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId,
        outletId: membership.outletId ?? outletId,
        accessMode: "tenant_member",
      },
      async (tx) => {
        const created = await tx.expense.create({
          data: {
            tenantId,
            outletId,
            category: body.category || "Other",
            amountPaise: Math.round(amountPaise),
            note: body.note || null,
          },
        });
        await tx.auditLog.create({
          data: {
            tenantId,
            userId: user.id,
            action: "EXPENSE_CREATED",
            entity: "Expense",
            entityId: created.id,
            metadataJson: JSON.stringify({
              outletId,
              category: created.category,
              amountPaise: created.amountPaise,
            }),
          },
        });
        return created;
      }
    );
    appCache.delPrefix(`report_${tenantId}`);
    return NextResponse.json(e);
  } catch (err) {
    return authErrorResponse(err);
  }
}
