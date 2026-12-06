import { NextRequest, NextResponse } from "next/server";
import { resolveTenantId, getActiveOrgId } from "@/lib/auth";
import {
  getAuthenticatedUser,
  requireOrganizationAccess,
  requireStaffContext,
  getTenantOutletScope,
  authErrorResponse,
} from "@/lib/server-auth";
import { getEntitlements } from "@/lib/entitlements";
import { appCache } from "@/lib/cache";
import { withRlsTransaction } from "@/lib/rls-context";

export async function GET(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
    const userId = user.id;

    let tenantId = await resolveTenantId(userId, req.nextUrl.searchParams.get("tenantId"));
    if (!tenantId) {
      tenantId = await getActiveOrgId();
    }

    let outlets: any[] = [];
    let ordersAgg: any[] = [];
    let ent: Awaited<ReturnType<typeof getEntitlements>> | null = null;

    if (tenantId) {
      const membership = await requireOrganizationAccess(userId, tenantId);
      const allowedOutlets = await getTenantOutletScope(membership);
      const rlsCtx = {
        userId,
        clerkUserId: user.clerkUserId ?? null,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member" as const,
      };
      const res = await withRlsTransaction(rlsCtx, async (tx) => {
        const oList = await tx.outlet.findMany({
          where: { tenantId: tenantId!, id: { in: allowedOutlets } },
          include: {
            tables: { select: { id: true } },
            memberships: { select: { id: true } },
            outletMembers: { select: { id: true } },
          },
          orderBy: { createdAt: "desc" },
        });
        const agg = await tx.order.groupBy({
          by: ["outletId"],
          where: {
            tenantId: tenantId!,
            outletId: { in: allowedOutlets },
            status: { in: ["COMPLETED", "BILLED", "SERVED", "OPEN"] },
          },
          _count: { id: true },
          _sum: { totalPaise: true },
        });
        const entRes = await getEntitlements(tenantId!, { tx, userId, clerkUserId: user.clerkUserId ?? null });
        return { oList, agg, entRes };
      });
      outlets = res.oList;
      ordersAgg = res.agg;
      ent = res.entRes;
    } else {
      const memberships = await withRlsTransaction(
        { userId, clerkUserId: user.clerkUserId ?? null, accessMode: "tenant_discovery" },
        (tx) =>
          tx.membership.findMany({
            where: { userId, status: "ACTIVE", tenant: { status: "ACTIVE" } },
            include: { outletMembers: { where: { status: "ACTIVE" }, select: { outletId: true } } },
          })
      );
      if (memberships.length === 0) return NextResponse.json([]);

      for (const m of memberships) {
        const assignedIds = Array.from(
          new Set([
            ...(m.outletId ? [m.outletId] : []),
            ...m.outletMembers.map((om) => om.outletId),
          ])
        );
        const allowed = await getTenantOutletScope({
          ...m,
          permissions: [],
          tenant: { id: m.tenantId, name: "", slug: "", status: "ACTIVE", onboardingComplete: true },
          authorizedOutlets: assignedIds.map((id) => ({ id, name: "", status: "ACTIVE" })),
        } as any);
        const rlsCtx = {
          userId,
          clerkUserId: user.clerkUserId ?? null,
          tenantId: m.tenantId,
          outletId: m.outletId ?? null,
          accessMode: "tenant_member" as const,
        };
        const part = await withRlsTransaction(rlsCtx, async (tx) => {
          const oList = await tx.outlet.findMany({
            where: { tenantId: m.tenantId, id: { in: allowed } },
            include: {
              tables: { select: { id: true } },
              memberships: { select: { id: true } },
              outletMembers: { select: { id: true } },
            },
            orderBy: { createdAt: "desc" },
          });
          const agg = await tx.order.groupBy({
            by: ["outletId"],
            where: {
              tenantId: m.tenantId,
              outletId: { in: allowed },
              status: { in: ["COMPLETED", "BILLED", "SERVED", "OPEN"] },
            },
            _count: { id: true },
            _sum: { totalPaise: true },
          });
          const e = !ent ? await getEntitlements(m.tenantId, { tx, userId, clerkUserId: user.clerkUserId ?? null }) : null;
          return { oList, agg, e };
        });
        outlets.push(...part.oList);
        ordersAgg.push(...part.agg);
        if (!ent && part.e) ent = part.e;
      }
    }

  // Map aggregates
  const aggMap = new Map<string, { orderCount: number; revenuePaise: number }>();
  ordersAgg.forEach((ag) => {
    aggMap.set(ag.outletId, {
      orderCount: ag._count.id || 0,
      revenuePaise: ag._sum.totalPaise || 0,
    });
  });

  const enrichedOutlets = outlets.map((o) => {
    const stats = aggMap.get(o.id) || { orderCount: 0, revenuePaise: 0 };
    const staffCount = o.memberships.length + o.outletMembers.length;
    const aovPaise = stats.orderCount > 0 ? Math.round(stats.revenuePaise / stats.orderCount) : 0;

    return {
      id: o.id,
      tenantId: o.tenantId,
      name: o.name,
      slug: o.slug,
      address: o.address,
      city: o.city,
      phone: o.phone,
      status: o.status,
      serviceModes: o.serviceModes,
      openingHours: o.openingHours,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
      tableCount: o.tables.length,
      staffCount,
      orderCount: stats.orderCount,
      revenuePaise: stats.revenuePaise,
      aovPaise,
    };
  });

  // Calculate Head Office Analytics
  const totalRevenuePaise = enrichedOutlets.reduce((acc, o) => acc + o.revenuePaise, 0);
  const totalOrders = enrichedOutlets.reduce((acc, o) => acc + o.orderCount, 0);
  const averageOrderValuePaise = totalOrders > 0 ? Math.round(totalRevenuePaise / totalOrders) : 0;
  const activeOutlets = enrichedOutlets.filter((o) => o.status === "ACTIVE").length;
  const inactiveOutlets = enrichedOutlets.filter((o) => o.status === "INACTIVE").length;

  // Best & lowest performing
  const sortedByRevenue = [...enrichedOutlets].sort((a, b) => b.revenuePaise - a.revenuePaise);
  const bestPerformingOutlet = sortedByRevenue[0] || null;
  const lowestPerformingOutlet = sortedByRevenue[sortedByRevenue.length - 1] || null;

  return NextResponse.json({
    outlets: enrichedOutlets,
    analytics: {
      totalOutlets: enrichedOutlets.length,
      activeOutlets,
      inactiveOutlets,
      totalRevenuePaise,
      totalOrders,
      averageOrderValuePaise,
      bestPerformingOutlet: bestPerformingOutlet ? { name: bestPerformingOutlet.name, revenuePaise: bestPerformingOutlet.revenuePaise } : null,
      lowestPerformingOutlet: lowestPerformingOutlet ? { name: lowestPerformingOutlet.name, revenuePaise: lowestPerformingOutlet.revenuePaise } : null,
      maxOutlets: ent?.maxOutlets || 1,
      planName: ent?.planName || "Starter",
    },
  });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      roles: ["OWNER", "HEAD_OFFICE"],
      requireSubscription: true,
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    const rlsCtx = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const txOutcome = await withRlsTransaction(rlsCtx, async (tx) => {
      const ent = await getEntitlements(tenantId, { tx, userId, clerkUserId: user.clerkUserId ?? null });
      const currentCount = await tx.outlet.count({ where: { tenantId, status: "ACTIVE" } });

      if (currentCount >= ent.maxOutlets) {
        return {
          limitReached: true as const,
          maxOutlets: ent.maxOutlets,
          planName: ent.planName || "Starter",
          currentCount,
          outlet: null,
        };
      }

      const slug =
        body.slug ||
        body.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-") +
          "-" +
          Math.random().toString(36).slice(2, 5);

      const created = await tx.outlet.create({
        data: {
          tenantId,
          name: body.name.trim(),
          slug,
          address: body.address?.trim() || "",
          city: body.city?.trim() || "Bengaluru",
          phone: body.phone?.trim() || "",
          serviceModes: body.serviceModes || "DINE_IN,TAKEAWAY,DELIVERY",
          openingHours: body.openingHours?.trim() || "11:00 AM - 11:00 PM",
          status: "ACTIVE",
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "OUTLET_CREATED",
          entity: "Outlet",
          entityId: created.id,
          metadataJson: JSON.stringify({ name: created.name, city: created.city }),
        },
      });

      return { limitReached: false as const, outlet: created };
    });

    if (txOutcome.limitReached || !txOutcome.outlet) {
      return NextResponse.json(
        {
          error: `OUTLET_LIMIT_REACHED: Your ${txOutcome.planName} plan permits a maximum of ${txOutcome.maxOutlets} active outlet(s). Upgrade your subscription to add more branches.`,
          code: "OUTLET_LIMIT_EXCEEDED",
          maxOutlets: txOutcome.maxOutlets,
          currentCount: txOutcome.currentCount,
          upgradeUrl: "/checkout?change=true&plan=growth",
        },
        { status: 403 }
      );
    }

    appCache.delPrefix(`outlets_${tenantId}`);
    return NextResponse.json({ ok: true, outlet: txOutcome.outlet });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { outletId, name, address, city, phone, serviceModes, openingHours, status } = body;
    if (!outletId) return NextResponse.json({ error: "outletId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      tenantId: typeof body.tenantId === "string" && body.tenantId.trim() ? body.tenantId.trim() : undefined,
      roles: ["OWNER", "HEAD_OFFICE"],
    });
    const userId = user.id;
    const tenantId = membership.tenantId;

    const rlsCtx = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const txOutcome = await withRlsTransaction(rlsCtx, async (tx) => {
      const outlet = await tx.outlet.findUnique({ where: { id: outletId } });
      if (!outlet) return { status: 404 as const, error: "Outlet not found", outlet: null };
      if (outlet.tenantId !== tenantId) {
        return { status: 403 as const, error: "Forbidden: cross-tenant outlet access denied", outlet: null };
      }

      if (status === "ACTIVE" && outlet.status !== "ACTIVE") {
        const ent = await getEntitlements(outlet.tenantId, { tx, userId, clerkUserId: user.clerkUserId ?? null });
        const activeCount = await tx.outlet.count({
          where: { tenantId: outlet.tenantId, status: "ACTIVE" },
        });
        if (activeCount >= ent.maxOutlets) {
          return {
            status: 403 as const,
            error: `Cannot activate branch. Your ${ent.planName} plan limit is ${ent.maxOutlets} active outlets.`,
            outlet: null,
          };
        }
      }

      const updateData: any = {};
      if (name) updateData.name = name.trim();
      if (address !== undefined) updateData.address = address.trim();
      if (city !== undefined) updateData.city = city.trim();
      if (phone !== undefined) updateData.phone = phone.trim();
      if (serviceModes !== undefined) updateData.serviceModes = serviceModes;
      if (openingHours !== undefined) updateData.openingHours = openingHours.trim();
      if (status !== undefined) updateData.status = status;

      const updated = await tx.outlet.update({
        where: { id: outletId },
        data: updateData,
      });

      await tx.auditLog.create({
        data: {
          tenantId: outlet.tenantId,
          userId,
          action: "OUTLET_UPDATED",
          entity: "Outlet",
          entityId: outlet.id,
          metadataJson: JSON.stringify(updateData),
        },
      });

      return { status: 200 as const, error: null, outlet: updated };
    });

    if (txOutcome.error || !txOutcome.outlet) {
      return NextResponse.json({ error: txOutcome.error }, { status: txOutcome.status });
    }

    appCache.delPrefix(`outlets_${txOutcome.outlet.tenantId}`);
    return NextResponse.json({ ok: true, outlet: txOutcome.outlet });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const outletId = req.nextUrl.searchParams.get("outletId");
    if (!outletId) return NextResponse.json({ error: "outletId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      roles: ["OWNER"],
    });
    const userId = user.id;
    const tenantId = membership.tenantId;

    const rlsCtx = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const txOutcome = await withRlsTransaction(rlsCtx, async (tx) => {
      const outlet = await tx.outlet.findUnique({
        where: { id: outletId },
        include: {
          orders: { where: { status: { in: ["OPEN", "PLACED", "PREPARING", "READY"] } } },
        },
      });
      if (!outlet) return { status: 404 as const, error: "Outlet not found", outlet: null };
      if (outlet.tenantId !== tenantId) {
        return { status: 403 as const, error: "Forbidden: cross-tenant outlet access denied", outlet: null };
      }
      if (outlet.orders.length > 0) {
        return {
          status: 400 as const,
          error: "Cannot delete branch with active running orders. Please close or complete open orders first.",
          outlet: null,
        };
      }

      const updated = await tx.outlet.update({
        where: { id: outletId },
        data: { status: "INACTIVE" },
      });

      await tx.auditLog.create({
        data: {
          tenantId: outlet.tenantId,
          userId,
          action: "OUTLET_DEACTIVATED",
          entity: "Outlet",
          entityId: outlet.id,
          metadataJson: JSON.stringify({ name: outlet.name }),
        },
      });

      return { status: 200 as const, error: null, outlet: updated };
    });

    if (txOutcome.error || !txOutcome.outlet) {
      return NextResponse.json({ error: txOutcome.error }, { status: txOutcome.status });
    }

    appCache.delPrefix(`outlets_${txOutcome.outlet.tenantId}`);
    return NextResponse.json({ ok: true, outlet: txOutcome.outlet, deactivated: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
