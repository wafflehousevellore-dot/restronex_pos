import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { getAuthenticatedUser, authErrorResponse } from "@/lib/server-auth";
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

    const rawRequestedTenantId = body.tenantId ?? req.nextUrl.searchParams.get("tenantId") ?? null;
    const requestedTenantId =
      typeof rawRequestedTenantId === "string" && rawRequestedTenantId.trim()
        ? rawRequestedTenantId.trim()
        : null;

    const access = await resolveMarketplaceAccess(requestedTenantId, {
      user: authUser,
      requireManager: true,
      forbiddenMessage:
        "Insufficient permissions. Only Restaurant Owners and Managers can modify marketplace services.",
    });
    if (!access.ok || !access.ctx) {
      return access.response!;
    }

    const { user, tenantId, rlsCtx } = access.ctx;
    const userId = user.id;

    const txOutcome = await withRlsTransaction(
      rlsCtx,
      async (tx) => {
        const service = await tx.marketplaceService.findUnique({
          where: { id: serviceId },
        });
        if (!service) {
          return { error: `Service "${serviceId}" not found in catalog`, status: 404 as const };
        }

        if (service.isCoreDefault) {
          return {
            error: `"${service.name}" is a core POS operating module essential for restaurant billing and cannot be disabled.`,
            status: 400 as const,
          };
        }

        const existingActivation = await tx.organizationServiceActivation.findUnique({
          where: {
            tenantId_serviceId: {
              tenantId,
              serviceId,
            },
          },
        });
        if (!existingActivation || existingActivation.status === "DEACTIVATED") {
          return {
            error: `Service "${service.name}" is not currently active for this restaurant`,
            status: 404 as const,
          };
        }

        const activation = await tx.organizationServiceActivation.update({
          where: {
            tenantId_serviceId: {
              tenantId,
              serviceId,
            },
          },
          data: {
            status: "DEACTIVATED",
            deactivatedAt: new Date(),
          },
        });

        await tx.serviceActivationEvent.create({
          data: {
            tenantId,
            serviceId,
            eventType: "DEACTIVATED",
            actorUserId: userId,
            actorEmail: user?.email || null,
            detailsJson: JSON.stringify({ deactivatedAt: new Date() }),
          },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "MARKETPLACE_SERVICE_DEACTIVATED",
            entity: "MarketplaceService",
            entityId: serviceId,
            metadataJson: JSON.stringify({ details: `Deactivated service "${service.name}"` }),
          },
        });

        return { ok: true as const, service, activation };
      }
    );

    if ("error" in txOutcome) {
      return NextResponse.json({ error: txOutcome.error }, { status: txOutcome.status });
    }

    const { service, activation } = txOutcome;

    return NextResponse.json({
      ok: true,
      serviceId,
      name: service.name,
      status: activation.status,
      message: `"${service.name}" has been deactivated.`,
    });
  } catch (error: any) {
    if (typeof error?.status === "number") {
      return authErrorResponse(error);
    }
    console.error("[Marketplace Deactivate] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to deactivate service" },
      { status: 500 }
    );
  }
}
