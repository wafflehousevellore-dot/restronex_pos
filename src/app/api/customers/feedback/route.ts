import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, requireStaffContext } from "@/lib/server-auth";
import { getComplaints, saveComplaint, CrmComplaint } from "@/lib/crm-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const outletIdParam = req.nextUrl.searchParams.get("outletId") || "";
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "reports.view",
      ...(outletIdParam && outletIdParam !== "ALL" ? { outletId: outletIdParam } : {}),
    });
    const tenantId = membership.tenantId;
    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      ...(outletIdParam && outletIdParam !== "ALL" ? { outletId: outletIdParam } : {}),
      accessMode: "tenant_member" as const,
    };

    const { feedbacks, complaints, orders } = await withRlsTransaction(rlsContext, async (tx) => {
      const fbRows = await tx.feedback.findMany({
        where: { tenantId },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      const complaintRows = await getComplaints(tenantId, { tx });
      const orderIds = fbRows.map((f) => f.orderId).filter(Boolean) as string[];
      const orderRows =
        orderIds.length > 0
          ? await tx.order.findMany({
              where: { id: { in: orderIds }, tenantId },
              select: { id: true, orderNumber: true, customerName: true, customerPhone: true, totalPaise: true },
            })
          : [];
      return { feedbacks: fbRows, complaints: complaintRows, orders: orderRows };
    });

    const orderMap = new Map(orders.map((o) => [o.id, o]));

    const enrichedFeedbacks = feedbacks.map((f) => {
      const o = f.orderId ? orderMap.get(f.orderId) : null;
      return {
        ...f,
        orderNumber: o?.orderNumber || null,
        customerName: o?.customerName || "Diner",
        customerPhone: o?.customerPhone || null,
        totalPaise: o?.totalPaise || null,
      };
    });

    // Calculate metrics
    const total = feedbacks.length;
    const avgRating = total ? (feedbacks.reduce((s, f) => s + f.rating, 0) / total).toFixed(1) : "5.0";
    const promoters = feedbacks.filter((f) => f.rating >= 4).length;
    const passives = feedbacks.filter((f) => f.rating === 3).length;
    const detractors = feedbacks.filter((f) => f.rating <= 2).length;
    const npsScore = total ? Math.round(((promoters - detractors) / total) * 100) : 100;
    const csatPercent = total ? Math.round((promoters / total) * 100) : 100;

    const starCounts = [5, 4, 3, 2, 1].map((s) => ({
      stars: s,
      count: feedbacks.filter((f) => f.rating === s).length,
      percentage: total ? Math.round((feedbacks.filter((f) => f.rating === s).length / total) * 100) : 0,
    }));

    const unresolvedComplaints = complaints.filter((c) => c.status !== "RESOLVED");

    return NextResponse.json({
      feedbacks: enrichedFeedbacks,
      complaints,
      metrics: {
        total,
        avgRating,
        npsScore,
        csatPercent,
        promoters,
        passives,
        detractors,
        starCounts,
        unresolvedCount: unresolvedComplaints.length,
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
      tenantId: typeof body?.tenantId === "string" ? body.tenantId : undefined,
      permission: "pos.view",
    });
    const tenantId = membership.tenantId;
    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member" as const,
    };
    const { customerName, customerPhone, rating, comment, assignedStaff } = body;

    const newComplaint: CrmComplaint = {
      id: `comp-${Date.now()}`,
      customerName: customerName?.trim() || "Guest Diner",
      customerPhone: customerPhone?.trim() || "",
      rating: Number(rating || 1),
      comment: comment?.trim() || "",
      status: "OPEN",
      assignedStaff: assignedStaff?.trim() || "Floor Manager",
      createdAt: new Date().toISOString(),
    };

    const saved = await withRlsTransaction(rlsContext, async (tx) => {
      return await saveComplaint(tenantId, newComplaint, { tx });
    });
    return NextResponse.json({ success: true, complaint: saved });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership } = await requireStaffContext({
      tenantId: typeof body?.tenantId === "string" ? body.tenantId : undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member" as const,
    };
    const { complaintId, status, assignedStaff, resolutionNotes } = body;

    if (!complaintId) {
      return NextResponse.json({ error: "Complaint ID required" }, { status: 400 });
    }

    const updated = await withRlsTransaction(rlsContext, async (tx) => {
      const complaints = await getComplaints(tenantId, { tx });
      const complaint = complaints.find((c) => c.id === complaintId);

      if (!complaint) {
        return null;
      }

      const nextComplaint: CrmComplaint = {
        ...complaint,
        status: status || complaint.status,
        assignedStaff: assignedStaff !== undefined ? assignedStaff : complaint.assignedStaff,
        resolutionNotes: resolutionNotes !== undefined ? resolutionNotes : complaint.resolutionNotes,
        resolvedAt: status === "RESOLVED" ? new Date().toISOString() : complaint.resolvedAt,
      };

      await saveComplaint(tenantId, nextComplaint, { tx });
      return nextComplaint;
    });

    if (!updated) {
      return NextResponse.json({ error: "Complaint not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, complaint: updated });
  } catch (err) {
    return authErrorResponse(err);
  }
}
