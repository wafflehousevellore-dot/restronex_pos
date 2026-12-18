import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { resolveTenantId } from "@/lib/auth";
import {
  getAuthenticatedUser,
  requireOrganizationAccess,
  authErrorResponse,
} from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
    }
    const userId = user.id;

    const requestedTenantId = req.nextUrl.searchParams.get("tenantId");
    const isAdminBypass = Boolean(user.isPlatformAdmin && requestedTenantId);

    const tenantId = isAdminBypass
      ? requestedTenantId!
      : await resolveTenantId(userId, requestedTenantId, {
          allowPlatformAdmin: true,
          verifiedPlatformAdmin: user.isPlatformAdmin,
        });
    if (!tenantId) {
      return NextResponse.json({ error: "No active restaurant organization context" }, { status: 400 });
    }

    const rlsCtx = isAdminBypass
      ? {
          userId,
          clerkUserId: user.clerkUserId ?? null,
          userEmail: user.email,
          tenantId,
          accessMode: "platform_admin" as const,
        }
      : {
          userId,
          clerkUserId: user.clerkUserId ?? null,
          userEmail: user.email,
          tenantId,
          accessMode: "tenant_member" as const,
        };

    const mem = isAdminBypass
      ? await withRlsTransaction(rlsCtx, (tx) =>
          tx.membership.findFirst({ where: { userId, tenantId, status: "ACTIVE" } })
        )
      : await requireOrganizationAccess(userId, tenantId);

    const isOwnerOrManager = Boolean(
      user.isPlatformAdmin ||
      ["OWNER", "MANAGER", "HEAD_OFFICE", "ORG_ADMIN", "OUTLET_MANAGER"].includes(mem?.role || "")
    );

    const { activeSub, allServices, activations } = await withRlsTransaction(
      { ...rlsCtx, outletId: mem?.outletId ?? null },
      async (tx) => {
        const activeSub = await tx.subscription.findFirst({
          where: {
            tenantId,
            status: "ACTIVE",
            currentPeriodEnd: { gte: new Date() },
          },
          include: {
            plan: true,
          },
          orderBy: { createdAt: "desc" },
        });
        const allServices = await tx.marketplaceService.findMany({
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        });
        const activations = await tx.organizationServiceActivation.findMany({
          where: { tenantId },
        });
        return { activeSub, allServices, activations };
      }
    );

    const planSlug = activeSub?.plan?.slug?.toUpperCase() || "STARTER";
    const planTier = planSlug.includes("SCALE")
      ? "SCALE"
      : planSlug.includes("GROWTH")
      ? "GROWTH"
      : "STARTER";

    const activationMap = new Map(activations.map((a) => [a.serviceId, a]));

    // 4. Calculate dynamic lifecycle state for every service
    const enrichedServices = allServices.map((svc) => {
      const act = activationMap.get(svc.id);

      // Check tier restriction:
      // If service requires GROWTH but tenant is on STARTER (and not grandfathered active)
      const isTierRestricted =
        svc.requiredPlanTier === "SCALE"
          ? planTier !== "SCALE"
          : svc.requiredPlanTier === "GROWTH"
          ? planTier === "STARTER"
          : false;

      let lifecycleStatus: string = "AVAILABLE";

      if (svc.implementationStatus === "PLANNED") {
        lifecycleStatus = "PLANNED";
      } else if (act) {
        lifecycleStatus = act.status; // "ACTIVE", "CONFIGURATION_REQUIRED", "DEACTIVATED", "SUSPENDED"
      } else if (isTierRestricted) {
        lifecycleStatus = "RESTRICTED";
      } else {
        lifecycleStatus = "AVAILABLE";
      }

      return {
        id: svc.id,
        name: svc.name,
        category: svc.category,
        description: svc.description,
        iconName: svc.iconName,
        badge: svc.badge,
        implementationStatus: svc.implementationStatus,
        requiredPlanTier: svc.requiredPlanTier,
        targetRoute: svc.targetRoute,
        configRoute: svc.configRoute,
        isCoreDefault: svc.isCoreDefault,
        lifecycleStatus,
        isRestricted: isTierRestricted && (!act || act.status === "DEACTIVATED"),
        activatedAt: act?.activatedAt || null,
        applicableOutletId: act?.applicableOutletId || null,
      };
    });

    // Count non-core active add-ons
    const activeAddonsCount = enrichedServices.filter(
      (s) => (s.lifecycleStatus === "ACTIVE" || s.lifecycleStatus === "CONFIGURATION_REQUIRED") && !s.isCoreDefault
    ).length;

    const allowedAddonsLimit = planTier === "SCALE" ? 999 : planTier === "GROWTH" ? 5 : 0;

    return NextResponse.json({
      services: enrichedServices,
      totalCount: enrichedServices.length,
      planTier,
      planName: activeSub?.plan?.name || "Starter Plan",
      activeAddonsCount,
      allowedAddonsLimit,
      isOwnerOrManager,
      tenantId,
    });
  } catch (error: any) {
    if (typeof error?.status === "number") {
      return authErrorResponse(error);
    }
    console.error("[Marketplace GET] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to load marketplace catalog" },
      { status: 500 }
    );
  }
}
