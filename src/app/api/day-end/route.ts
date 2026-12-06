import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { closeOutletDayEnd } from "@/lib/day-end-service";
import { authErrorResponse, getTenantOutletScope, requireStaffContext } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "reports.view",
    });
    const allowedOutlets = await getTenantOutletScope(membership, req.nextUrl.searchParams.get("outletId"));

    const list = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId: membership.tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      (tx) =>
        tx.dayEndSummary.findMany({
          where: {
            tenantId: membership.tenantId,
            outletId: { in: allowedOutlets },
          },
          include: { outlet: { select: { id: true, name: true } } },
          orderBy: { date: "desc" },
          take: 30,
        })
    );

    return NextResponse.json(list);
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  let body: {
    tenantId?: string;
    outletId?: string;
    date?: string;
    openingFloatPaise?: string | number;
    countedCashPaise?: string | number;
    cashAdditionsPaise?: string | number;
    cashAdditionsReason?: string;
    cashWithdrawalsPaise?: string | number;
    cashWithdrawalsReason?: string;
    managerNotes?: string;
    forceCloseWithOpenOrders?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.outletId) {
    return NextResponse.json({ error: "outletId required" }, { status: 400 });
  }

  try {
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      outletId: body.outletId,
      permission: "shifts.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

  const openingFloatPaise =
    body.openingFloatPaise !== undefined && body.openingFloatPaise !== ""
      ? parseInt(String(body.openingFloatPaise), 10)
      : 0;
  const countedCashPaise =
    body.countedCashPaise !== undefined && body.countedCashPaise !== ""
      ? parseInt(String(body.countedCashPaise), 10)
      : null;
  const cashAdditionsPaise =
    body.cashAdditionsPaise !== undefined && body.cashAdditionsPaise !== ""
      ? parseInt(String(body.cashAdditionsPaise), 10)
      : 0;
  const cashWithdrawalsPaise =
    body.cashWithdrawalsPaise !== undefined && body.cashWithdrawalsPaise !== ""
      ? parseInt(String(body.cashWithdrawalsPaise), 10)
      : 0;

  const result = await closeOutletDayEnd({
    tenantId,
    outletId: body.outletId,
    userId,
    date: body.date,
    openingFloatPaise: Number.isFinite(openingFloatPaise) ? openingFloatPaise : 0,
    countedCashPaise:
      countedCashPaise !== null && Number.isFinite(countedCashPaise)
        ? countedCashPaise
        : null,
    cashAdditionsPaise: Number.isFinite(cashAdditionsPaise) ? cashAdditionsPaise : 0,
    cashAdditionsReason: body.cashAdditionsReason || null,
    cashWithdrawalsPaise: Number.isFinite(cashWithdrawalsPaise) ? cashWithdrawalsPaise : 0,
    cashWithdrawalsReason: body.cashWithdrawalsReason || null,
    managerNotes: body.managerNotes || null,
    forceCloseWithOpenOrders: !!body.forceCloseWithOpenOrders,
    rlsContext: {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? body.outletId,
      accessMode: "tenant_member",
    },
  });

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ summary: result.summary, zReport: result.zReport });
  } catch (err) {
    return authErrorResponse(err);
  }
}
