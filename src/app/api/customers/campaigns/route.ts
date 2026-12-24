import { getTimeZoneDateString } from "@/lib/timezone";
import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, requireStaffContext } from "@/lib/server-auth";
import { buildPaginationHeaders, parsePaginationParams } from "@/lib/pagination";
import { resolveWhatsAppConfig, normalizeWhatsAppPhone } from "@/lib/whatsapp-invoice";
import {
  getCampaigns,
  saveCampaign,
  getCustomerMetaMap,
  determineCustomerSegment,
  MarketingCampaign,
} from "@/lib/crm-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member" as const,
    };

    const { page, limit, skip } = parsePaginationParams(req.nextUrl.searchParams, {
      defaultLimit: 50,
      maxLimit: 100,
    });

    const { waConfig, campaigns, customers, consents, metaMap } = await withRlsTransaction(
      rlsContext,
      async (tx) => {
        const wa = await resolveWhatsAppConfig(tenantId, undefined, { tx });
        const campRows = await getCampaigns(tenantId, { tx });
        const custRows = await tx.customer.findMany({
          where: { tenantId },
          select: { id: true, phone: true, visitCount: true, totalSpentPaise: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 2000,
        });
        const consentRows = await tx.customerConsent.findMany({
          where: { tenantId, channel: "WHATSAPP", marketingOptIn: true },
          select: { phone: true },
          take: 2000,
        });
        const meta = await getCustomerMetaMap(tenantId, { tx });
        return {
          waConfig: wa,
          campaigns: campRows,
          customers: custRows,
          consents: consentRows,
          metaMap: meta,
        };
      }
    );

    const isWhatsAppConnected = Boolean(
      waConfig.enabled && waConfig.status === "CONNECTED" && waConfig.phoneNumberId
    );

    const optedInPhones = new Set(consents.map((c) => c.phone));
    const currentMonth = Number(getTimeZoneDateString(new Date(), membership.tenant.timeZone).slice(5, 7));

    const segmentCounts: Record<string, { total: number; optedIn: number }> = {
      ALL: { total: 0, optedIn: 0 },
      VIP: { total: 0, optedIn: 0 },
      REGULAR: { total: 0, optedIn: 0 },
      NEW: { total: 0, optedIn: 0 },
      AT_RISK: { total: 0, optedIn: 0 },
      CHURNED: { total: 0, optedIn: 0 },
      BIRTHDAY_MONTH: { total: 0, optedIn: 0 },
    };

    for (const c of customers) {
      const meta = metaMap[c.id] || metaMap[c.phone] || {};
      const seg = determineCustomerSegment({
        visitCount: c.visitCount,
        totalSpentPaise: c.totalSpentPaise,
        birthday: meta.birthday,
      });

      const isOptedIn = optedInPhones.has(normalizeWhatsAppPhone(c.phone)) || optedInPhones.has(c.phone);

      segmentCounts.ALL.total++;
      if (isOptedIn) segmentCounts.ALL.optedIn++;

      if (segmentCounts[seg]) {
        segmentCounts[seg].total++;
        if (isOptedIn) segmentCounts[seg].optedIn++;
      }

      if (meta.birthday) {
        const bMonth = parseInt(meta.birthday.split("-")[1], 10);
        if (bMonth === currentMonth) {
          segmentCounts.BIRTHDAY_MONTH.total++;
          if (isOptedIn) segmentCounts.BIRTHDAY_MONTH.optedIn++;
        }
      }
    }

    const totalCampaigns = campaigns.length;
    const pagedCampaigns = campaigns.slice(skip, skip + limit);

    return NextResponse.json(
      {
        isWhatsAppConnected,
        whatsAppStatus: waConfig.status,
        displayPhoneNumber: waConfig.displayPhone || null,
        campaigns: pagedCampaigns,
        segmentCounts,
        pagination: {
          page,
          limit,
          total: totalCampaigns,
          hasMore: page * limit < totalCampaigns,
        },
      },
      { headers: buildPaginationHeaders({ page, limit, total: totalCampaigns }) }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action } = body;
    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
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

    // 1. Create or schedule campaign
    if (action === "CREATE_CAMPAIGN") {
      const { title, type, segment, messageTemplate, couponCode, audienceSize } = body;

      if (!title || !messageTemplate) {
        return NextResponse.json({ error: "Title and message template are required." }, { status: 400 });
      }

      const newCampaign: MarketingCampaign = {
        id: `camp-${Date.now()}`,
        title: title.trim(),
        type: type || "ANNOUNCEMENT",
        segment: segment || "ALL",
        channel: "WHATSAPP",
        status: "DRAFT",
        targetAudienceCount: Number(audienceSize || 0),
        deliveredCount: 0,
        readCount: 0,
        failedCount: 0,
        messageTemplate: messageTemplate.trim(),
        couponCode: couponCode ? couponCode.trim() : undefined,
        createdAt: new Date().toISOString(),
      };

      const saved = await withRlsTransaction(rlsContext, async (tx) => {
        return await saveCampaign(tenantId, newCampaign, { tx });
      });
      return NextResponse.json({ success: true, campaign: saved });
    }

    // 2. Sending is not built yet: it needs message templates approved by Meta. Never report a send.
    if (action === "DISPATCH_CAMPAIGN") {
      return NextResponse.json(
        { error: "Sending campaigns is not available yet. No message was sent." },
        { status: 501 }
      );
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (err) {
    return authErrorResponse(err);
  }
}
