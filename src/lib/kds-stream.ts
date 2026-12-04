import { NextRequest } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  requireStaffContext,
  getTenantOutletScope,
  hasPermission,
  authErrorResponse,
  type OrganizationMembership,
} from "@/lib/server-auth";
import { subscribeKdsEvents, type KdsEventPayload } from "@/lib/kds-events";

export const DEFAULT_KDS_REVALIDATION_INTERVAL_MS = 45_000;
export const DEFAULT_KDS_HEARTBEAT_INTERVAL_MS = 15_000;

export interface KdsRevalidationResult {
  authorized: boolean;
  outletIds: string[];
  reason?: string;
}

export interface KdsStreamOptions {
  revalidationIntervalMs?: number;
  heartbeatIntervalMs?: number;
}

/**
 * Strips customer PII and arbitrary nested payloads from KDS SSE events.
 */
export function sanitizeKdsEventPayload(event: KdsEventPayload) {
  return {
    type: event.type,
    tenantId: event.tenantId,
    outletId: event.outletId,
    ticketId: event.ticketId ?? null,
    orderId: event.orderId ?? null,
    orderNumber: event.orderNumber ?? null,
    source: event.source ?? null,
    status: event.status ?? null,
    cancelReason: event.cancelReason ?? null,
    itemsSummary: event.itemsSummary ?? null,
    timestamp: event.timestamp,
  };
}

/**
 * Performs a short-lived, transaction-scoped RLS check under `tenant_member`
 * to verify active membership, active tenant, `kitchen.view` permission, and
 * currently authorized outlets. Never holds a connection open beyond this call.
 */
export async function revalidateKdsAuthorization(params: {
  userId: string;
  clerkUserId?: string | null;
  tenantId: string;
  requestedOutletId?: string | null;
}): Promise<KdsRevalidationResult> {
  const { userId, clerkUserId, tenantId, requestedOutletId } = params;
  if (!userId || !tenantId) {
    return { authorized: false, outletIds: [], reason: "missing_context" };
  }

  return withRlsTransaction(
    {
      userId,
      clerkUserId: clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    },
    async (tx) => {
      const membership = await tx.membership.findUnique({
        where: { userId_tenantId: { userId, tenantId } },
        include: {
          tenant: { select: { id: true, status: true } },
          outletMembers: {
            where: { status: "ACTIVE" },
            include: {
              outlet: {
                select: { id: true, tenantId: true, status: true },
              },
            },
          },
        },
      });

      if (
        !membership ||
        membership.status !== "ACTIVE" ||
        !membership.tenant ||
        membership.tenant.status !== "ACTIVE"
      ) {
        return { authorized: false, outletIds: [], reason: "membership_inactive" };
      }

      let permissions: string[] = [];
      if (membership.permissionsJson) {
        try {
          permissions = JSON.parse(membership.permissionsJson);
        } catch {
          permissions = [];
        }
      }

      const permissionCheck = hasPermission(
        {
          role: membership.role,
          permissions,
        } as OrganizationMembership,
        "kitchen.view"
      );
      if (!permissionCheck) {
        return { authorized: false, outletIds: [], reason: "permission_revoked" };
      }

      const outletIds = new Set<string>();
      if (
        membership.role === "OWNER" ||
        (["MANAGER", "HEAD_OFFICE"].includes(membership.role) &&
          !membership.outletId &&
          membership.outletMembers.length === 0)
      ) {
        const allOutlets = await tx.outlet.findMany({
          where: { tenantId, status: "ACTIVE" },
          select: { id: true },
        });
        for (const outlet of allOutlets) {
          outletIds.add(outlet.id);
        }
      } else {
        if (membership.outletId) {
          const primaryOutlet = await tx.outlet.findUnique({
            where: { id: membership.outletId },
            select: { id: true, tenantId: true, status: true },
          });
          if (
            primaryOutlet &&
            primaryOutlet.status === "ACTIVE" &&
            primaryOutlet.tenantId === tenantId
          ) {
            outletIds.add(primaryOutlet.id);
          }
        }
        for (const om of membership.outletMembers) {
          if (
            om.outlet &&
            om.outlet.status === "ACTIVE" &&
            om.outlet.tenantId === tenantId
          ) {
            outletIds.add(om.outlet.id);
          }
        }
      }

      const cleanedOutletId = requestedOutletId?.trim();
      if (cleanedOutletId && cleanedOutletId !== "ALL") {
        if (!outletIds.has(cleanedOutletId)) {
          return { authorized: false, outletIds: [], reason: "outlet_revoked" };
        }
        return { authorized: true, outletIds: [cleanedOutletId] };
      }

      if (outletIds.size === 0) {
        return { authorized: false, outletIds: [], reason: "no_authorized_outlets" };
      }

      return { authorized: true, outletIds: Array.from(outletIds) };
    }
  );
}

/**
 * Establishes a hardened KDS SSE Response with:
 * - upfront staff, membership, permission, and outlet verification,
 * - periodic short-lived RLS revalidation (non-overlapping),
 * - immediate stream termination on suspension/revocation,
 * - strict outlet & tenant event filtering + PII stripping,
 * - idempotent cleanup on disconnect, cancel, or error.
 */
export async function createKdsSseResponse(
  req: NextRequest,
  options?: KdsStreamOptions
): Promise<Response> {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const rawOutletId = req.nextUrl.searchParams.get("outletId")?.trim() || null;
    const scopedOutletParam = rawOutletId && rawOutletId !== "ALL" ? rawOutletId : undefined;

    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      outletId: scopedOutletParam,
      permission: "kitchen.view",
    });

    const tenantId = membership.tenantId;
    const allowedOutletIds = await getTenantOutletScope(membership, rawOutletId);
    if (allowedOutletIds.length === 0) {
      const err: any = new Error("Forbidden: no authorized outlets for KDS stream");
      err.status = 403;
      throw err;
    }

    let allowedSet = new Set(allowedOutletIds);
    const revalidationIntervalMs =
      options?.revalidationIntervalMs ?? DEFAULT_KDS_REVALIDATION_INTERVAL_MS;
    const heartbeatIntervalMs =
      options?.heartbeatIntervalMs ?? DEFAULT_KDS_HEARTBEAT_INTERVAL_MS;

    const encoder = new TextEncoder();
    let closed = false;
    let isRevalidating = false;
    let pingInterval: ReturnType<typeof setInterval> | null = null;
    let revalidationInterval: ReturnType<typeof setInterval> | null = null;
    let unsubscribe: (() => void) | null = null;
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;

    const cleanup = () => {
      if (closed) return;
      closed = true;

      if (pingInterval) {
        clearInterval(pingInterval);
        pingInterval = null;
      }
      if (revalidationInterval) {
        clearInterval(revalidationInterval);
        revalidationInterval = null;
      }
      if (unsubscribe) {
        try {
          unsubscribe();
        } catch {
          // ignore unsubscribe errors
        }
        unsubscribe = null;
      }
      req.signal.removeEventListener("abort", cleanup);

      if (streamController) {
        try {
          streamController.close();
        } catch {
          // stream already closed
        }
        streamController = null;
      }
    };

    const enqueueChunk = (chunk: string) => {
      if (closed || !streamController) return;
      try {
        streamController.enqueue(encoder.encode(chunk));
      } catch {
        cleanup();
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;

        if (req.signal.aborted) {
          cleanup();
          return;
        }

        enqueueChunk(
          `event: connected\ndata: ${JSON.stringify({
            tenantId,
            outletIds: Array.from(allowedSet),
            time: new Date().toISOString(),
          })}\n\n`
        );

        unsubscribe = subscribeKdsEvents(
          tenantId,
          scopedOutletParam ?? null,
          (event) => {
            if (
              closed ||
              event.tenantId !== tenantId ||
              !event.outletId ||
              !allowedSet.has(event.outletId)
            ) {
              return;
            }
            const safePayload = sanitizeKdsEventPayload(event);
            enqueueChunk(
              `event: kds_event\ndata: ${JSON.stringify(safePayload)}\n\n`
            );
          }
        );

        pingInterval = setInterval(() => {
          enqueueChunk(`: ping ${Date.now()}\n\n`);
        }, heartbeatIntervalMs);

        revalidationInterval = setInterval(async () => {
          if (closed || isRevalidating) {
            return;
          }
          isRevalidating = true;
          try {
            const result = await revalidateKdsAuthorization({
              userId: user.id,
              clerkUserId: user.clerkUserId,
              tenantId,
              requestedOutletId: rawOutletId,
            });
            if (closed) return;

            if (!result.authorized || result.outletIds.length === 0) {
              enqueueChunk(
                `event: unauthorized\ndata: ${JSON.stringify({
                  reason: result.reason || "access_revoked",
                })}\n\n`
              );
              cleanup();
              return;
            }

            allowedSet = new Set(result.outletIds);
          } catch (err) {
            console.error("[KDS SSE] Authorization revalidation failed:", err);
            cleanup();
          } finally {
            isRevalidating = false;
          }
        }, revalidationIntervalMs);

        req.signal.addEventListener("abort", cleanup, { once: true });
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
