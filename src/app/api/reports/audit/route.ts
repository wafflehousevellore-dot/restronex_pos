import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

/**
 * Strips sensitive keys (passwords, tokens, secrets, card details) from metadata.
 */
function sanitizeMetadata(metadataJson: string | null): any {
  if (!metadataJson) return null;
  try {
    const parsed = JSON.parse(metadataJson);
    if (typeof parsed !== "object" || parsed === null) return parsed;
    const sanitized = { ...parsed };

    const sensitivePatterns = [
      "password",
      "passwd",
      "pwhash",
      "hash",
      "credential",
      "token",
      "secret",
      "authorization",
      "apikey",
      "key",
      "card",
      "cvv",
      "pin",
    ];

    for (const key of Object.keys(sanitized)) {
      if (sensitivePatterns.some((pattern) => key.toLowerCase().includes(pattern))) {
        sanitized[key] = "••••••••";
      }
    }
    return sanitized;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "audit.view",
    });
    const tenantId = membership.tenantId;

  const search = req.nextUrl.searchParams.get("search")?.trim().toLowerCase() || "";
  const actionParam = req.nextUrl.searchParams.get("action")?.trim() || "";
  const entityParam = req.nextUrl.searchParams.get("entity")?.trim() || "";
  const limit = Math.max(1, Math.min(200, parseInt(req.nextUrl.searchParams.get("limit") || "50", 10)));
  const offset = Math.max(0, parseInt(req.nextUrl.searchParams.get("offset") || "0", 10));

  const where: any = {
    tenantId,
    ...(actionParam && actionParam !== "ALL" ? { action: actionParam } : {}),
    ...(entityParam && entityParam !== "ALL" ? { entity: entityParam } : {}),
  };

  const { totalCount, rawLogs } = await withRlsTransaction(
    {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member",
    },
    async (tx) => {
      const totalCount = await tx.auditLog.count({ where });
      const rawLogs = await tx.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
        skip: offset,
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
            },
          },
        },
      });
      return { totalCount, rawLogs };
    }
  );

  let logs = rawLogs.map((log) => ({
    id: log.id,
    action: log.action,
    entity: log.entity,
    entityId: log.entityId,
    metadata: sanitizeMetadata(log.metadataJson),
    createdAt: log.createdAt.toISOString(),
    actor: log.user
      ? {
          id: log.user.id,
          name: log.user.name,
          email: log.user.email,
          role: log.user.role,
        }
      : {
          id: "system",
          name: "System / Gateway",
          email: "automated@restronex.com",
          role: "AUTOMATION",
        },
  }));

  if (search) {
    logs = logs.filter(
      (l) =>
        l.action.toLowerCase().includes(search) ||
        l.entity.toLowerCase().includes(search) ||
        (l.entityId && l.entityId.toLowerCase().includes(search)) ||
        l.actor.name.toLowerCase().includes(search) ||
        l.actor.email.toLowerCase().includes(search)
    );
  }

  return NextResponse.json({
    totalCount,
    limit,
    offset,
    logs,
  });
  } catch (err) {
    return authErrorResponse(err);
  }
}
