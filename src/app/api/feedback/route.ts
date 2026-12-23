import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  authErrorResponse,
  getTenantOutletScope,
  requireOutletAccess,
  requireStaffContext,
} from "@/lib/server-auth";
import { buildRateLimitErrorResponse, checkRateLimit, getClientIp } from "@/lib/rate-limit";

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "orders.view",
    });
    const tenantId = membership.tenantId;
    const allowedOutlets = await getTenantOutletScope(
      membership,
      req.nextUrl.searchParams.get("outletId")
    );

    const list = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      (tx) =>
        tx.feedback.findMany({
          where: {
            tenantId,
            OR: [{ outletId: null }, { outletId: { in: allowedOutlets } }],
          },
          orderBy: { createdAt: "desc" },
          take: 60,
        })
    );

    return NextResponse.json(list);
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const ipLimit = await checkRateLimit(`feedback:ip:${ip}`, { limit: 15, windowSeconds: 600 });
    if (!ipLimit.allowed) {
      const err = buildRateLimitErrorResponse(ipLimit, "Too many feedback submissions. Please try again later.");
      return NextResponse.json(err.body, { status: err.status, headers: err.headers });
    }

    const body = await req.json();
    const rating = Number(body?.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return NextResponse.json({ error: "Choose a rating from 1 to 5 stars" }, { status: 400 });
    }
    const comment = String(body?.comment ?? "").trim().slice(0, 1000) || null;
    const qrToken = body?.qrToken ? String(body.qrToken).trim() : null;
    const qrSessionToken = body?.qrSessionToken ? String(body.qrSessionToken).trim() : null;
    const publicToken = body?.publicToken ? String(body.publicToken).trim() : null;

    // 1. Public QR context
    if (qrToken) {
      const created = await withRlsTransaction(
        {
          accessMode: "public_qr",
          qrToken,
          qrSessionToken,
        },
        async (tx) => {
          const table = await tx.table.findFirst({
            where: { qrToken },
            select: { id: true, tenantId: true, outletId: true },
          });
          if (!table) return null;

          if (body?.orderId) {
            const ord = await tx.order.findFirst({
              where: {
                id: String(body.orderId),
                tenantId: table.tenantId,
                outletId: table.outletId,
              },
              select: { id: true },
            });
            if (!ord) return null;
          }

          const feedbackId = crypto.randomUUID();
          const orderIdVal = body?.orderId ? String(body.orderId) : null;
          await tx.$executeRaw`
            INSERT INTO "Feedback" ("id", "tenantId", "outletId", "orderId", "rating", "comment")
            VALUES (${feedbackId}, ${table.tenantId}, ${table.outletId}, ${orderIdVal}, ${rating}, ${comment})
          `;
          return {
            id: feedbackId,
            tenantId: table.tenantId,
            outletId: table.outletId,
            orderId: orderIdVal,
            rating,
            comment,
          };
        }
      );

      if (!created) {
        return NextResponse.json({ error: "Invalid QR token or order context" }, { status: 403 });
      }
      return NextResponse.json(created);
    }

    // 2. The guest holds the link to their own bill
    if (publicToken) {
      const created = await withRlsTransaction(
        {
          accessMode: "public_invoice",
          publicToken,
        },
        async (tx) => {
          const inv = await tx.invoiceRecord.findFirst({
            where: { publicToken, ...(body?.orderId ? { orderId: String(body.orderId) } : {}) },
            select: { tenantId: true, outletId: true, orderId: true, tokenRevoked: true, tokenExpiresAt: true },
          });
          if (!inv || inv.tokenRevoked || (inv.tokenExpiresAt && inv.tokenExpiresAt < new Date())) return null;

          // One rating per bill: the id is made from the bill, because a guest may not read ratings
          const feedbackId = `fb_${inv.orderId}`;
          const added = await tx.$executeRaw`
            INSERT INTO "Feedback" ("id", "tenantId", "outletId", "orderId", "rating", "comment")
            VALUES (${feedbackId}, ${inv.tenantId}, ${inv.outletId}, ${inv.orderId}, ${rating}, ${comment})
            ON CONFLICT DO NOTHING
          `;
          return { alreadyRated: added === 0, rating };
        }
      );

      if (!created) {
        return NextResponse.json({ error: "This feedback link is not valid or has expired" }, { status: 403 });
      }
      if (created.alreadyRated) {
        return NextResponse.json({ error: "This bill has already been rated" }, { status: 409 });
      }
      return NextResponse.json({ ok: true, rating: created.rating });
    }

    // 3. Authenticated tenant staff context (no arbitrary tenant fallback)
    const { user, membership } = await requireStaffContext({
      tenantId: body?.tenantId || undefined,
      outletId: body?.outletId ? String(body.outletId) : undefined,
      permission: "orders.view",
    });
    const tenantId = membership.tenantId;
    let outletId = body?.outletId ? String(body.outletId) : membership.outletId ?? null;

    const rlsCtx = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? outletId,
      accessMode: "tenant_member" as const,
    };

    if (body?.orderId) {
      const order = await withRlsTransaction(rlsCtx, (tx) =>
        tx.order.findFirst({
          where: { id: String(body.orderId), tenantId },
          select: { id: true, tenantId: true, outletId: true },
        })
      );
      if (!order) {
        return NextResponse.json({ error: "Order not found in organization" }, { status: 404 });
      }
      await requireOutletAccess(membership, order.outletId);
      outletId = outletId || order.outletId;
    }

    const f = await withRlsTransaction(
      { ...rlsCtx, outletId: membership.outletId ?? outletId },
      (tx) =>
        tx.feedback.create({
          data: {
            tenantId,
            outletId,
            orderId: body?.orderId ? String(body.orderId) : null,
            rating,
            comment,
          },
        })
    );

    return NextResponse.json(f);
  } catch (err) {
    return authErrorResponse(err);
  }
}
