import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  getAuthenticatedUser,
  authErrorResponse,
  requireOutletAccess,
} from "@/lib/server-auth";
import { resolveMarketplaceAccess } from "@/lib/marketplace-access";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const rawServiceId = body.serviceId;
    const serviceId = typeof rawServiceId === "string" ? rawServiceId.trim() : "";
    if (!serviceId) {
      return NextResponse.json({ error: "Missing serviceId parameter" }, { status: 400 });
    }

    const rawOutletId = body.outletId;
    if (rawOutletId !== undefined && rawOutletId !== null && typeof rawOutletId !== "string") {
      return NextResponse.json({ error: "Invalid outletId parameter" }, { status: 400 });
    }
    const cleanOutletId = typeof rawOutletId === "string" && rawOutletId.trim() ? rawOutletId.trim() : null;
    const config = body.config;

    const rawRequestedTenantId = body.tenantId ?? req.nextUrl.searchParams.get("tenantId") ?? null;
    const requestedTenantId =
      typeof rawRequestedTenantId === "string" && rawRequestedTenantId.trim()
        ? rawRequestedTenantId.trim()
        : null;

    const access = await resolveMarketplaceAccess(requestedTenantId, {
      user: authUser,
      requireManager: true,
      forbiddenMessage:
        "Insufficient permissions. Only Restaurant Owners and Managers can activate marketplace modules.",
    });
    if (!access.ok || !access.ctx) {
      return access.response!;
    }

    const { user, tenantId, membership, rlsCtx } = access.ctx;
    const userId = user.id;

    if (cleanOutletId && membership) {
      await requireOutletAccess(membership, cleanOutletId);
    }

    const txOutcome = await withRlsTransaction(
      { ...rlsCtx, outletId: cleanOutletId ?? rlsCtx.outletId },
      async (tx) => {
        if (cleanOutletId) {
          const validOutlet = await tx.outlet.findFirst({
            where: { id: cleanOutletId, tenantId, status: "ACTIVE" },
            select: { id: true },
          });
          if (!validOutlet) {
            return {
              error: "Outlet not found or does not belong to this restaurant",
              status: 403 as const,
            };
          }
        }

        const service = await tx.marketplaceService.findUnique({
          where: { id: serviceId },
        });
        if (!service) {
          return {
            error: `Service "${serviceId}" not found in marketplace catalog`,
            status: 404 as const,
          };
        }

        if (service.implementationStatus === "PLANNED") {
          return {
            error: `"${service.name}" is an enterprise roadmap module currently under development. You can register for early beta access from support.`,
            status: 400 as const,
          };
        }

        const activeSub = await tx.subscription.findFirst({
          where: {
            tenantId,
            status: "ACTIVE",
            currentPeriodEnd: { gte: new Date() },
          },
          include: { plan: true },
          orderBy: { createdAt: "desc" },
        });

        const planSlug = activeSub?.plan?.slug?.toUpperCase() || "STARTER";
        const planTier = planSlug.includes("SCALE")
          ? "SCALE"
          : planSlug.includes("GROWTH")
          ? "GROWTH"
          : "STARTER";

        if (service.requiredPlanTier === "SCALE" && planTier !== "SCALE") {
          return {
            error: `"${service.name}" requires the RestroNex Scale subscription plan. Your current plan is ${activeSub?.plan?.name || "Starter"}.`,
            requiresUpgrade: true,
            upgradeRoute: "/app/subscription",
            status: 403 as const,
          };
        }

        if (service.requiredPlanTier === "GROWTH" && planTier === "STARTER") {
          return {
            error: `"${service.name}" requires a Growth or Scale subscription plan. Please upgrade to activate this add-on.`,
            requiresUpgrade: true,
            upgradeRoute: "/app/subscription",
            status: 403 as const,
          };
        }

        if (planTier === "GROWTH" && !service.isCoreDefault) {
          const activeNonCoreCount = await tx.organizationServiceActivation.count({
            where: {
              tenantId,
              status: { in: ["ACTIVE", "CONFIGURATION_REQUIRED"] },
              service: { isCoreDefault: false },
              NOT: { serviceId },
            },
          });

          if (activeNonCoreCount >= 5) {
            return {
              error: "Growth Plan quota reached (5 non-core add-ons). Please deactivate an existing add-on or upgrade to Scale for unlimited modules.",
              quotaExceeded: true,
              upgradeRoute: "/app/subscription",
              status: 403 as const,
            };
          }
        }

        const targetStatus =
          service.implementationStatus === "CONFIG_REQUIRED" && !config
            ? "CONFIGURATION_REQUIRED"
            : "ACTIVE";

        const activation = await tx.organizationServiceActivation.upsert({
          where: {
            tenantId_serviceId: {
              tenantId,
              serviceId,
            },
          },
          create: {
            tenantId,
            serviceId,
            status: targetStatus,
            applicableOutletId: cleanOutletId || null,
            configJson: config ? JSON.stringify(config) : null,
            activatedAt: new Date(),
            activatedByUserId: userId,
            deactivatedAt: null,
          },
          update: {
            status: targetStatus,
            applicableOutletId: cleanOutletId || undefined,
            configJson: config ? JSON.stringify(config) : undefined,
            deactivatedAt: null,
          },
        });

        await tx.serviceActivationEvent.create({
          data: {
            tenantId,
            serviceId,
            eventType: "ACTIVATED",
            actorUserId: userId,
            actorEmail: user?.email || null,
            detailsJson: JSON.stringify({
              planTier,
              status: targetStatus,
              outletId: cleanOutletId || "ALL_OUTLETS",
            }),
          },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "MARKETPLACE_SERVICE_ACTIVATED",
            entity: "MarketplaceService",
            entityId: serviceId,
            metadataJson: JSON.stringify({ details: `Activated service "${service.name}" with status ${targetStatus}` }),
          },
        });

        return { ok: true as const, service, activation };
      }
    );

    if ("error" in txOutcome) {
      const { status: errStatus, ...rest } = txOutcome;
      return NextResponse.json(rest, { status: errStatus });
    }

    const { service, activation } = txOutcome;

    return NextResponse.json({
      ok: true,
      serviceId,
      name: service.name,
      status: activation.status,
      targetRoute: service.targetRoute,
      configRoute: service.configRoute,
      message:
        activation.status === "CONFIGURATION_REQUIRED"
          ? `"${service.name}" added successfully. Initial configuration is required before use.`
          : `"${service.name}" is now active and ready for your restaurant.`,
    });
  } catch (error: any) {
    if (typeof error?.status === "number") {
      return authErrorResponse(error);
    }
    console.error("[Marketplace Activate] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to activate service" },
      { status: 500 }
    );
  }
}
