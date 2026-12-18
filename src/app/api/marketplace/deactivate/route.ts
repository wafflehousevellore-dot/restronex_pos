import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { resolveTenantId } from "@/lib/auth";
import {
  getAuthenticatedUser,
  requireOrganizationAccess,
  authErrorResponse,
} from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
    }
    const userId = user.id;

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const { serviceId } = body;
    if (!serviceId) {
      return NextResponse.json({ error: "Missing serviceId parameter" }, { status: 400 });
    }

    const requestedTenantId = body.tenantId || req.nextUrl.searchParams.get("tenantId") || null;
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

    const rlsCtx = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      accessMode: isAdminBypass ? ("platform_admin" as const) : ("tenant_member" as const),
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

    if (!isOwnerOrManager) {
      return NextResponse.json(
        { error: "Insufficient permissions. Only Restaurant Owners and Managers can modify marketplace services." },
        { status: 403 }
      );
    }

    const txOutcome = await withRlsTransaction(
      { ...rlsCtx, outletId: mem?.outletId ?? null },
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
