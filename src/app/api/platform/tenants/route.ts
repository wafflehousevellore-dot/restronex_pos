import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  getPlatformAdminRlsContext,
  logPlatformAdminAction,
  requirePlatformPermissionApi,
} from "@/lib/platform-auth";

export async function GET(req: NextRequest) {
  const guard = await requirePlatformPermissionApi("platform.organizations.view");
  if (!guard.ok) return guard.response;

  const url = new URL(req.url);
  const search = url.searchParams.get("search")?.toLowerCase() || "";
  const status = url.searchParams.get("status");
  const planSlug = url.searchParams.get("planSlug");

  const tenants = await withRlsTransaction(
    getPlatformAdminRlsContext(guard.auth.user),
    (tx) =>
      tx.tenant.findMany({
        where: {
          ...(status && status !== "ALL" ? { status } : {}),
          ...(search
            ? {
                OR: [
                  { name: { contains: search, mode: "insensitive" } },
                  { email: { contains: search, mode: "insensitive" } },
                  { slug: { contains: search, mode: "insensitive" } },
                  { phone: { contains: search, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        orderBy: { createdAt: "desc" },
        include: {
          outlets: {
            orderBy: { createdAt: "asc" },
          },
          subscriptions: {
            include: { plan: true },
            orderBy: { createdAt: "desc" },
          },
          memberships: {
            include: {
              user: {
                select: { id: true, name: true, email: true },
              },
            },
          },
          _count: {
            select: {
              memberships: true,
              orders: true,
              outlets: true,
            },
          },
        },
      })
  );

  const filtered = planSlug && planSlug !== "ALL"
    ? tenants.filter((t) => t.subscriptions[0]?.plan?.slug === planSlug)
    : tenants;

  return NextResponse.json({ tenants: filtered });
}

export async function PATCH(req: NextRequest) {
  const guard = await requirePlatformPermissionApi("platform.organizations.manage");
  if (!guard.ok) return guard.response;

  try {
    const body = await req.json();
    const { action, tenantId, outletId, status, onboardingComplete, reason } = body as {
      action: "UPDATE_TENANT" | "UPDATE_OUTLET" | "SUSPEND_TENANT" | "REACTIVATE_TENANT";
      tenantId?: string;
      outletId?: string;
      status?: string;
      onboardingComplete?: boolean;
      reason?: string;
    };

    const rlsContext = getPlatformAdminRlsContext(guard.auth.user);

    if (action === "UPDATE_OUTLET") {
      if (!outletId) return NextResponse.json({ error: "outletId required" }, { status: 400 });

      const allowedOutletStatuses = ["ACTIVE", "INACTIVE"];
      if (status && !allowedOutletStatuses.includes(status)) {
        return NextResponse.json({ error: "Invalid outlet status" }, { status: 400 });
      }

      const result = await withRlsTransaction(rlsContext, async (tx) => {
        const outlet = await tx.outlet.findUnique({ where: { id: outletId } });
        if (!outlet) return { error: "Outlet not found", status: 404 as const };

        const updatedOutlet = await tx.outlet.update({
          where: { id: outletId },
          data: {
            ...(status ? { status } : {}),
          },
        });

        await logPlatformAdminAction({
          userId: guard.auth.user.id,
          tenantId: outlet.tenantId,
          action: "PLATFORM_OUTLET_UPDATED",
          entity: "Outlet",
          entityId: outlet.id,
          metadata: {
            outletName: outlet.name,
            previousStatus: outlet.status,
            newStatus: updatedOutlet.status,
            reason: reason || "Administrative update",
          },
          tx,
        });

        return { ok: true as const, outlet: updatedOutlet };
      });

      if ("error" in result) {
        return NextResponse.json({ error: result.error }, { status: result.status });
      }
      return NextResponse.json({ ok: true, outlet: result.outlet });
    }

    if (!tenantId) return NextResponse.json({ error: "tenantId required" }, { status: 400 });

    const targetStatus =
      action === "SUSPEND_TENANT"
        ? "SUSPENDED"
        : action === "REACTIVATE_TENANT"
        ? "ACTIVE"
        : status;

    const allowedTenantStatuses = ["ACTIVE", "SUSPENDED"];
    if (targetStatus && !allowedTenantStatuses.includes(targetStatus)) {
      return NextResponse.json({ error: "Invalid organization status" }, { status: 400 });
    }

    const result = await withRlsTransaction(rlsContext, async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
      if (!tenant) return { error: "Organization not found", status: 404 as const };

      const updatedTenant = await tx.tenant.update({
        where: { id: tenantId },
        data: {
          ...(targetStatus ? { status: targetStatus } : {}),
          ...(typeof onboardingComplete === "boolean" ? { onboardingComplete } : {}),
        },
      });

      await logPlatformAdminAction({
        userId: guard.auth.user.id,
        tenantId: tenant.id,
        action:
          action === "SUSPEND_TENANT"
            ? "PLATFORM_ORGANIZATION_SUSPENDED"
            : action === "REACTIVATE_TENANT"
            ? "PLATFORM_ORGANIZATION_REACTIVATED"
            : "PLATFORM_TENANT_UPDATED",
        entity: "Tenant",
        entityId: tenant.id,
        metadata: {
          tenantName: tenant.name,
          previousStatus: tenant.status,
          newStatus: updatedTenant.status,
          reason: reason || "Administrative update",
          onboardingComplete: updatedTenant.onboardingComplete,
        },
        tx,
      });

      return { ok: true as const, tenant: updatedTenant };
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ ok: true, tenant: result.tenant });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Update failed" }, { status: 500 });
  }
}
