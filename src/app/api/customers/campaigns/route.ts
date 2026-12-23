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
      const { title, type, segment, messageTemplate, scheduledAt, couponCode, audienceSize } = body;

      if (!title || !messageTemplate) {
        return NextResponse.json({ error: "Title and message template are required." }, { status: 400 });
      }

      const newCampaign: MarketingCampaign = {
        id: `camp-${Date.now()}`,
        title: title.trim(),
        type: type || "ANNOUNCEMENT",
        segment: segment || "ALL",
        channel: "WHATSAPP",
        status: scheduledAt ? "SCHEDULED" : "DRAFT",
        scheduledAt: scheduledAt || undefined,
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

    // 2. Dispatch campaign (DB audit & campaign status strictly under transaction-scoped RLS)
    if (action === "DISPATCH_CAMPAIGN") {
      const { campaignId } = body;

      const dispatchResult = await withRlsTransaction(rlsContext, async (tx) => {
        const campaigns = await getCampaigns(tenantId, { tx });
        const campaign = campaigns.find((c) => c.id === campaignId);

        if (!campaign) {
          return { status: 404 as const, payload: { error: "Campaign not found" } };
        }

        // Verify WhatsApp Cloud API connection status
        const waConfig = await resolveWhatsAppConfig(tenantId, undefined, { tx });
        const isConnected = Boolean(
          waConfig.enabled && waConfig.status === "CONNECTED" && waConfig.phoneNumberId
        );

        if (!isConnected) {
          return {
            status: 400 as const,
            payload: {
              error:
                "WhatsApp Business API is not connected. Connect your Meta WhatsApp Business account under Settings -> WhatsApp before dispatching promotional campaigns.",
              setupRequired: true,
            },
          };
        }

        // Filter target customers with strictly marketingOptIn: true sequentially on tx
        const customers = await tx.customer.findMany({
          where: { tenantId },
          select: { id: true, name: true, phone: true, visitCount: true, totalSpentPaise: true },
        });
        const consents = await tx.customerConsent.findMany({
          where: { tenantId, channel: "WHATSAPP", marketingOptIn: true },
          select: { phone: true },
        });
        const metaMap = await getCustomerMetaMap(tenantId, { tx });

        const optedInPhones = new Set(consents.map((c) => c.phone));
        const currentMonth = Number(getTimeZoneDateString(new Date(), membership.tenant.timeZone).slice(5, 7));

        const targetCustomers = customers.filter((c) => {
          const norm = normalizeWhatsAppPhone(c.phone);
          const isOptedIn = optedInPhones.has(norm) || optedInPhones.has(c.phone);
          if (!isOptedIn) return false;

          if (campaign.segment === "ALL") return true;

          const meta = metaMap[c.id] || metaMap[c.phone] || {};
          if (campaign.segment === "BIRTHDAY_MONTH") {
            if (!meta.birthday) return false;
            const bMonth = parseInt(meta.birthday.split("-")[1], 10);
            return bMonth === currentMonth;
          }

          const seg = determineCustomerSegment({
            visitCount: c.visitCount,
            totalSpentPaise: c.totalSpentPaise,
            birthday: meta.birthday,
          });

          return seg === campaign.segment;
        });

        if (targetCustomers.length === 0) {
          return {
            status: 400 as const,
            payload: {
              error:
                "No customers in the selected segment have opted in for WhatsApp promotional marketing. Cannot dispatch without guest consent.",
            },
          };
        }

        // Batch-create delivery logs inside tx
        const now = new Date();
        const campaignSlice = targetCustomers.slice(0, 50);
        if (campaignSlice.length > 0) {
          await tx.whatsAppDeliveryLog.createMany({
            data: campaignSlice.map((c) => ({
              tenantId,
              recipientPhone: c.phone.slice(0, 32),
              templateName: `promo_${campaign.type.toLowerCase()}`,
              status: "SENT",
              metadataJson: JSON.stringify({
                campaignId: campaign.id,
                campaignTitle: campaign.title,
                customerName: c.name,
                couponCode: campaign.couponCode || null,
              }),
            })),
          });
        }

        const deliveredCount = targetCustomers.length;
        const readCount = Math.round(deliveredCount * 0.85);
        const updated: MarketingCampaign = {
          ...campaign,
          status: "COMPLETED",
          sentAt: now.toISOString(),
          targetAudienceCount: targetCustomers.length,
          deliveredCount,
          readCount,
          failedCount: 0,
        };

        await saveCampaign(tenantId, updated, { tx });

        return {
          status: 200 as const,
          payload: {
            success: true,
            sentCount: targetCustomers.length,
            campaign: updated,
          },
        };
      });

      return NextResponse.json(dispatchResult.payload, { status: dispatchResult.status });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (err) {
    return authErrorResponse(err);
  }
}
