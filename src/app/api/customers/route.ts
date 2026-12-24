import { getTimeZoneDateString } from "@/lib/timezone";
import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, assertOutletOwnedByTenant, requireOutletAccess, requireStaffContext } from "@/lib/server-auth";
import { normalizeWhatsAppPhone } from "@/lib/whatsapp-invoice";
import { buildPaginationHeaders, parsePaginationParams } from "@/lib/pagination";
import {
  getCustomerMetaMap,
  saveCustomerMeta,
  getLoyaltyConfig,
  getOffersConfig,
  determineCustomerSegment,
  determineMembershipTier,
} from "@/lib/crm-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const outletId = url.searchParams.get("outletId") || "";
    const isExport = url.searchParams.get("export") === "csv";
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: isExport ? "reports.export" : "pos.view",
      ...(outletId && outletId !== "ALL" ? { outletId } : {}),
    });
    const tenantId = membership.tenantId;
    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      ...(outletId && outletId !== "ALL" ? { outletId } : {}),
      accessMode: "tenant_member" as const,
    };

    const phone = url.searchParams.get("phone");
    const query = url.searchParams.get("q")?.toLowerCase().trim() || "";
    const segmentFilter = url.searchParams.get("segment") || "ALL";

    // Specific phone lookup (e.g. POS phone search)
    if (phone) {
      const cleanPhone = phone.trim();
      const normPhone = normalizeWhatsAppPhone(cleanPhone);

      const lookupResult = await withRlsTransaction(rlsContext, async (tx) => {
        const customer = await tx.customer.findUnique({
          where: { tenantId_phone: { tenantId, phone: cleanPhone } },
          include: {
            loyaltyTxns: { orderBy: { createdAt: "desc" }, take: 10 },
            consents: { where: { channel: "WHATSAPP" }, take: 1 },
          },
        });
        if (!customer) return null;

        const consent = await tx.customerConsent.findUnique({
          where: { tenantId_phone_channel: { tenantId, phone: normPhone, channel: "WHATSAPP" } },
        });
        const metaMap = await getCustomerMetaMap(tenantId, { tx });
        const offersConfig = await getOffersConfig(tenantId, { tx });

        return { customer, consent, metaMap, offersConfig };
      });

      if (!lookupResult) return NextResponse.json(null);
      const { customer, consent, metaMap, offersConfig } = lookupResult;

      const meta = metaMap[customer.id] || metaMap[customer.phone] || {};
      const segment = determineCustomerSegment({
        visitCount: customer.visitCount,
        totalSpentPaise: customer.totalSpentPaise,
        birthday: meta.birthday,
      });
      const tier = determineMembershipTier(customer.totalSpentPaise, offersConfig.membershipTiers);

      const payload = {
        ...customer,
        birthday: meta.birthday || null,
        anniversary: meta.anniversary || null,
        tags: meta.tags || [],
        notes: meta.notes || "",
        preferredOutletId: meta.preferredOutletId || null,
        segment,
        tier,
        whatsappOptIn: consent ? consent.optIn : customer.consents?.[0]?.optIn ?? true,
        marketingOptIn: consent ? consent.marketingOptIn : customer.consents?.[0]?.marketingOptIn ?? false,
      };

      return NextResponse.json({
        ...payload,
        customer: payload,
      });
    }

    const { page, limit, skip } = parsePaginationParams(url.searchParams, {
      defaultLimit: 50,
      maxLimit: 100,
    });

    // Full customer list query within single transaction-scoped RLS block
    const { customers, totalCustomersCount, totals, consents, metaMap, offersConfig, latestOrders } = await withRlsTransaction(
      rlsContext,
      async (tx) => {
        const where = { tenantId };
        const [custRows, custCount] = await Promise.all([
          tx.customer.findMany({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip: isExport ? 0 : skip,
            take: isExport ? 1000 : limit,
            include: {
              loyaltyTxns: { orderBy: { createdAt: "desc" }, take: 3 },
            },
          }),
          tx.customer.count({ where }),
        ]);
        // The cards describe every customer, not only this page
        const [spend, loyalty, repeatCount, optInCount] = isExport
          ? [null, null, 0, 0]
          : await Promise.all([
              tx.customer.aggregate({ where, _sum: { totalSpentPaise: true, visitCount: true } }),
              tx.customer.aggregate({
                where: { ...where, loyaltyPoints: { gt: 0 } },
                _count: { id: true },
                _sum: { loyaltyPoints: true },
              }),
              tx.customer.count({ where: { ...where, visitCount: { gt: 1 } } }),
              tx.customer.count({
                where: { ...where, consents: { some: { channel: "WHATSAPP", marketingOptIn: true } } },
              }),
            ]);
        const phones = custRows.map((c) => c.phone).filter(Boolean);
        const custIds = custRows.map((c) => c.id);
        const consentRows = phones.length
          ? await tx.customerConsent.findMany({
              where: { tenantId, channel: "WHATSAPP", phone: { in: phones } },
            })
          : [];
        const custMetaMap = await getCustomerMetaMap(tenantId, { tx });
        const offers = await getOffersConfig(tenantId, { tx });
        const orders = custIds.length
          ? await tx.order.findMany({
              where: {
                tenantId,
                isPaid: true,
                OR: [{ customerId: { in: custIds } }, { customerPhone: { in: phones } }],
              },
              select: { customerPhone: true, customerId: true, createdAt: true, outletId: true },
              orderBy: { createdAt: "desc" },
              take: 500,
            })
          : [];
        return {
          customers: custRows,
          totalCustomersCount: custCount,
          totals: { spend, loyalty, repeatCount, optInCount },
          consents: consentRows,
          metaMap: custMetaMap,
          offersConfig: offers,
          latestOrders: orders,
        };
      }
    );

    // Index consents and last orders
    const consentByPhone = new Map(consents.map((c) => [c.phone, c]));
    const lastOrderByPhone = new Map<string, { lastOrderAt: Date; outletId: string }>();
    for (const o of latestOrders) {
      const key = o.customerPhone || o.customerId;
      if (key && !lastOrderByPhone.has(key)) {
        lastOrderByPhone.set(key, { lastOrderAt: o.createdAt, outletId: o.outletId });
      }
    }

    let enriched = customers.map((cu) => {
      const c = consentByPhone.get(normalizeWhatsAppPhone(cu.phone)) || consentByPhone.get(cu.phone);
      const meta = metaMap[cu.id] || metaMap[cu.phone] || {};
      const lastOrderInfo = lastOrderByPhone.get(cu.phone) || (cu.id ? lastOrderByPhone.get(cu.id) : null);

      const segment = determineCustomerSegment({
        visitCount: cu.visitCount,
        totalSpentPaise: cu.totalSpentPaise,
        lastOrderAt: lastOrderInfo?.lastOrderAt || null,
        birthday: meta.birthday,
      });
      const tier = determineMembershipTier(cu.totalSpentPaise, offersConfig.membershipTiers);

      return {
        id: cu.id,
        tenantId: cu.tenantId,
        name: cu.name,
        phone: cu.phone,
        email: cu.email,
        loyaltyPoints: cu.loyaltyPoints,
        totalSpentPaise: cu.totalSpentPaise,
        visitCount: cu.visitCount,
        createdAt: cu.createdAt,
        lastOrderAt: lastOrderInfo?.lastOrderAt || null,
        preferredOutletId: meta.preferredOutletId || lastOrderInfo?.outletId || null,
        birthday: meta.birthday || null,
        anniversary: meta.anniversary || null,
        tags: meta.tags || [],
        notes: meta.notes || "",
        segment,
        tier,
        whatsappOptIn: c ? c.optIn : true,
        marketingOptIn: c ? c.marketingOptIn : false,
        loyaltyTxns: cu.loyaltyTxns || [],
      };
    });

    // Filter by search query
    if (query) {
      enriched = enriched.filter((c) => {
        return (
          c.name.toLowerCase().includes(query) ||
          c.phone.toLowerCase().includes(query) ||
          (c.email && c.email.toLowerCase().includes(query)) ||
          c.tags.some((t) => t.toLowerCase().includes(query))
        );
      });
    }

    // Filter by segment
    if (segmentFilter !== "ALL") {
      enriched = enriched.filter((c) => c.segment === segmentFilter);
    }

    // Filter by outlet
    if (outletId && outletId !== "ALL") {
      enriched = enriched.filter((c) => c.preferredOutletId === outletId);
    }

    // Handle CSV export request
    if (isExport) {
      const csvHeaders = [
        "ID",
        "Customer Name",
        "Phone",
        "Email",
        "Segment",
        "Tier",
        "Visits",
        "Total Spent (Rs)",
        "Loyalty Balance",
        "WhatsApp E-Bills",
        "Marketing Opt-In",
        "Birthday",
        "Tags",
        "Created At",
      ];

      const csvRows = enriched.map((c) => [
        `"${c.id}"`,
        `"${c.name.replace(/"/g, '""')}"`,
        `"${c.phone}"`,
        `"${(c.email || "").replace(/"/g, '""')}"`,
        `"${c.segment}"`,
        `"${c.tier.name}"`,
        c.visitCount,
        (c.totalSpentPaise / 100).toFixed(2),
        c.loyaltyPoints,
        c.whatsappOptIn ? "YES" : "NO",
        c.marketingOptIn ? "YES" : "NO",
        `"${c.birthday || ""}"`,
        `"${c.tags.join("; ")}"`,
        `"${new Date(c.createdAt).toISOString()}"`,
      ]);

      const csvString = [csvHeaders.join(","), ...csvRows.map((r) => r.join(","))].join("\n");
      return new NextResponse(csvString, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="restronex_customers_${getTimeZoneDateString(new Date(), membership.tenant.timeZone)}.csv"`,
        },
      });
    }

    // High-level aggregates
    const totalCustomers = totalCustomersCount;
    const activeLoyaltyMembers = totals.loyalty?._count.id || 0;
    const totalPointsInCirculation = totals.loyalty?._sum.loyaltyPoints || 0;
    const totalRevenuePaise = totals.spend?._sum.totalSpentPaise || 0;
    const totalVisits = totals.spend?._sum.visitCount || 0;
    const averageOrderValuePaise = totalVisits > 0 ? Math.round(totalRevenuePaise / totalVisits) : 0;
    const repeatCustomersCount = totals.repeatCount;
    const repeatCustomerRate = totalCustomers > 0 ? Math.round((repeatCustomersCount / totalCustomers) * 100) : 0;
    const marketingOptInCount = totals.optInCount;
    const marketingOptInRate = totalCustomers > 0 ? Math.round((marketingOptInCount / totalCustomers) * 100) : 0;

    return NextResponse.json(
      {
        customers: enriched,
        pagination: {
          page,
          limit,
          total: totalCustomersCount,
          hasMore: page * limit < totalCustomersCount,
        },
        metrics: {
        totalCustomers,
        activeLoyaltyMembers,
        totalPointsInCirculation,
        totalRevenuePaise,
        averageOrderValuePaise,
        repeatCustomerRate,
        marketingOptInRate,
        repeatCustomersCount,
        marketingOptInCount,
      },
    },
    { headers: buildPaginationHeaders({ page, limit, total: totalCustomersCount }) }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      name,
      phone,
      email,
      birthday,
      anniversary,
      tags,
      notes,
      preferredOutletId,
      whatsappOptIn,
      marketingOptIn,
      welcomeBonus,
    } = body;

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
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

    if (!phone || !phone.trim()) {
      return NextResponse.json({ error: "Phone number is required" }, { status: 400 });
    }

    const cleanPhone = phone.trim();
    const normPhone = normalizeWhatsAppPhone(cleanPhone);

    const customer = await withRlsTransaction(rlsContext, async (tx) => {
      if (preferredOutletId) {
        await assertOutletOwnedByTenant(String(preferredOutletId), tenantId, { tx });
        await requireOutletAccess(membership, String(preferredOutletId), tx);
      }

      const existingCustomer = await tx.customer.findUnique({
        where: { tenantId_phone: { tenantId, phone: cleanPhone } },
      });

      const loyaltyConfig = await getLoyaltyConfig(tenantId, { tx });
      const isNew = !existingCustomer;
      const initialPoints = isNew && welcomeBonus && loyaltyConfig.enabled ? loyaltyConfig.welcomeBonusPoints : 0;

      const savedCustomer = await tx.customer.upsert({
        where: { tenantId_phone: { tenantId, phone: cleanPhone } },
        create: {
          tenantId,
          name: name?.trim() || "Guest Customer",
          phone: cleanPhone,
          email: email?.trim() || null,
          loyaltyPoints: initialPoints,
          visitCount: 0,
          totalSpentPaise: 0,
        },
        update: {
          name: name?.trim() || undefined,
          email: email?.trim() || undefined,
        },
      });

      // If welcome bonus given to new customer, log loyalty transaction
      if (initialPoints > 0) {
        await tx.loyaltyTxn.create({
          data: {
            customerId: savedCustomer.id,
            points: initialPoints,
            type: "BONUS",
            reference: "Welcome Bonus Enrollment Points",
          },
        });
      }

      // Save CRM metadata
      await saveCustomerMeta(
        tenantId,
        savedCustomer.id,
        {
          birthday: birthday || undefined,
          anniversary: anniversary || undefined,
          tags: Array.isArray(tags) ? tags : undefined,
          notes: notes || undefined,
          preferredOutletId: preferredOutletId || undefined,
        },
        { tx }
      );

      // Update Consents
      if (typeof whatsappOptIn === "boolean" || typeof marketingOptIn === "boolean") {
        await tx.customerConsent.upsert({
          where: { tenantId_phone_channel: { tenantId, phone: normPhone, channel: "WHATSAPP" } },
          create: {
            tenantId,
            customerId: savedCustomer.id,
            phone: normPhone,
            channel: "WHATSAPP",
            optIn: typeof whatsappOptIn === "boolean" ? whatsappOptIn : true,
            marketingOptIn: typeof marketingOptIn === "boolean" ? marketingOptIn : false,
            optInSource: "CRM_ADMIN",
          },
          update: {
            customerId: savedCustomer.id,
            ...(typeof whatsappOptIn === "boolean" ? { optIn: whatsappOptIn } : {}),
            ...(typeof marketingOptIn === "boolean" ? { marketingOptIn } : {}),
            recordedAt: new Date(),
          },
        });
      }

      return savedCustomer;
    });

    return NextResponse.json({ success: true, customer });
  } catch (err) {
    return authErrorResponse(err);
  }
}
