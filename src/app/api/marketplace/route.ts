import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse } from "@/lib/server-auth";
import { resolveMarketplaceAccess } from "@/lib/marketplace-access";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId")?.trim() || null;
    const access = await resolveMarketplaceAccess(requestedTenantId);
    if (!access.ok || !access.ctx) {
      return access.response!;
    }

    const { tenantId, isOwnerOrManager, rlsCtx } = access.ctx;

    const { activeSub, allServices, activations } = await withRlsTransaction(
      rlsCtx,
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
