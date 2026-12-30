import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getAuthenticatedUser, getOrganizationMembership } from "@/lib/server-auth";
import { withRlsTransaction } from "@/lib/rls-context";
import { getEntitlements } from "@/lib/entitlements";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    const user = session.userId ? await getAuthenticatedUser() : null;
    if (!user) {
      const code = session.authErrorCode || (session.userId ? "AUTH_CLERK_USER_LOOKUP_FAILED" : "AUTH_MISSING_HEADER");
      console.warn("[Mobile Context 401]:", {
        code,
        hasAuthHeader: Boolean(req.headers.get("authorization")),
        sessionUserId: Boolean(session.userId),
      });
      return NextResponse.json({ error: "Unauthorized", code }, { status: 401 });
    }

    const requestedTenantId = req.headers.get("x-tenant-id")?.trim() || null;

    const memberships = await withRlsTransaction(
      { userId: user.id, clerkUserId: user.clerkUserId ?? null, accessMode: "tenant_discovery" },
      (tx) =>
        tx.membership.findMany({
          where: { userId: user.id, status: "ACTIVE", tenant: { status: "ACTIVE" } },
          include: {
            tenant: {
              select: {
                id: true,
                name: true,
                slug: true,
                businessType: true,
                email: true,
                phone: true,
                address: true,
                city: true,
                state: true,
                pincode: true,
                currency: true,
                timeZone: true,
                status: true,
              },
            },
            outletMembers: {
              where: { status: "ACTIVE" },
              select: { outletId: true },
            },
          },
        })
    );

    const activeMembership = await getOrganizationMembership(user.id, requestedTenantId, user.clerkUserId);
    let outlets: Array<{ id: string; name: string; city: string; status: string }> = [];
    let entitlements: Awaited<ReturnType<typeof getEntitlements>> | null = null;
    let activeSettings: {
      receiptHeader: string | null;
      receiptFooter: string | null;
      gstNumber: string | null;
      fssaiNumber: string | null;
      serviceChargePct: number;
    } | null = null;

    if (activeMembership) {
      const hasAllOutlets = ["OWNER", "HEAD_OFFICE"].includes(activeMembership.role);
      const scopedOutletIds = activeMembership.authorizedOutlets.map((o) => o.id);
      const tenantData = await withRlsTransaction(
        {
          userId: user.id,
          clerkUserId: user.clerkUserId ?? null,
          tenantId: activeMembership.tenantId,
          accessMode: "tenant_member",
        },
        async (tx) => {
          const [outletRows, ent, settingsRow] = await Promise.all([
            tx.outlet.findMany({
              where: {
                tenantId: activeMembership.tenantId,
                status: "ACTIVE",
                ...(hasAllOutlets ? {} : { id: { in: scopedOutletIds } }),
              },
              select: { id: true, name: true, city: true, status: true },
              orderBy: { createdAt: "asc" },
            }),
            getEntitlements(activeMembership.tenantId, {
              tx,
              userId: user.id,
              clerkUserId: user.clerkUserId,
            }),
            tx.restaurantSetting.findUnique({
              where: { tenantId: activeMembership.tenantId },
              select: {
                receiptHeader: true,
                receiptFooter: true,
                gstNumber: true,
                fssaiNumber: true,
                serviceChargePct: true,
              },
            }),
          ]);
          return { outletRows, ent, settingsRow };
        }
      );
      outlets = tenantData.outletRows;
      entitlements = tenantData.ent;
      activeSettings = tenantData.settingsRow;
    }

    return NextResponse.json(
      {
        user,
        memberships: memberships.map((m) => ({
          id: m.id,
          tenantId: m.tenantId,
          role: m.role,
          outletId: m.outletId,
          assignedOutletIds: m.outletMembers.map((om) => om.outletId),
          tenant: {
            ...m.tenant,
            ...(m.tenantId === activeMembership?.tenantId ? { settings: activeSettings } : {}),
          },
        })),
        activeTenantId: activeMembership?.tenantId ?? null,
        activeRole: activeMembership?.role ?? null,
        outlets,
        entitlements,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err: any) {
    console.error("[Mobile Context Error]:", err);
    return NextResponse.json({ error: err?.message || "Failed to load mobile context" }, { status: 500 });
  }
}
