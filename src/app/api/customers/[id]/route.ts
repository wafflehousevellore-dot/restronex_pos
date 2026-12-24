import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, assertOutletOwnedByTenant, requireOutletAccess, requireStaffContext } from "@/lib/server-auth";
import { normalizeWhatsAppPhone } from "@/lib/whatsapp-invoice";
import {
  getCustomerMetaMap,
  saveCustomerMeta,
  getOffersConfig,
  determineCustomerSegment,
  determineMembershipTier,
} from "@/lib/crm-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "pos.view",
    });
    const tenantId = membership.tenantId;
    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member" as const,
    };
    const { id } = await params;

    const detail = await withRlsTransaction(rlsContext, async (tx) => {
      const customer = await tx.customer.findFirst({
        where: { id, tenantId },
        include: {
          loyaltyTxns: { orderBy: { createdAt: "desc" }, take: 50 },
          consents: { where: { channel: "WHATSAPP" }, take: 1 },
        },
      });
      if (!customer) return null;

      const metaMap = await getCustomerMetaMap(tenantId, { tx });
      const offersConfig = await getOffersConfig(tenantId, { tx });
      const orders = await tx.order.findMany({
        where: {
          tenantId,
          OR: [{ customerId: customer.id }, { customerPhone: customer.phone }],
        },
        orderBy: { createdAt: "desc" },
        take: 40,
        select: {
          id: true,
          orderNumber: true,
          type: true,
          status: true,
          totalPaise: true,
          subtotalPaise: true,
          discountPaise: true,
          taxPaise: true,
          isPaid: true,
          paidAt: true,
          createdAt: true,
          channel: true,
          outlet: { select: { id: true, name: true } },
        },
      });

      return { customer, metaMap, offersConfig, orders };
    });

    if (!detail) {
      return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    }

    const { customer, metaMap, offersConfig, orders } = detail;

    const meta = metaMap[customer.id] || metaMap[customer.phone] || {};
    const segment = determineCustomerSegment({
      visitCount: customer.visitCount,
      totalSpentPaise: customer.totalSpentPaise,
      lastOrderAt: orders[0]?.createdAt || null,
      birthday: meta.birthday,
    });
    const tier = determineMembershipTier(customer.totalSpentPaise, offersConfig.membershipTiers);

    return NextResponse.json({
      customer: {
        ...customer,
        birthday: meta.birthday || null,
        anniversary: meta.anniversary || null,
        tags: meta.tags || [],
        notes: meta.notes || "",
        preferredOutletId: meta.preferredOutletId || orders[0]?.outlet?.id || null,
        segment,
        tier,
        whatsappOptIn: customer.consents?.[0]?.optIn ?? true,
        marketingOptIn: customer.consents?.[0]?.marketingOptIn ?? false,
      },
      orders,
      loyaltyTxns: customer.loyaltyTxns,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await req.json();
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

    const {
      name,
      email,
      birthday,
      anniversary,
      tags,
      notes,
      preferredOutletId,
      whatsappOptIn,
      marketingOptIn,
    } = body;

    const updatedCustomer = await withRlsTransaction(rlsContext, async (tx) => {
      const customer = await tx.customer.findFirst({
        where: { id, tenantId },
      });

      if (!customer) {
        return null;
      }

      if (preferredOutletId) {
        await assertOutletOwnedByTenant(String(preferredOutletId), tenantId, { tx });
        await requireOutletAccess(membership, String(preferredOutletId), tx);
      }

      const saved = await tx.customer.update({
        where: { id: customer.id },
        data: {
          name: name?.trim() || customer.name,
          email: email !== undefined ? (email ? email.trim() : null) : customer.email,
        },
      });

      // Save CRM metadata
      await saveCustomerMeta(
        tenantId,
        customer.id,
        {
          birthday: birthday !== undefined ? birthday : undefined,
          anniversary: anniversary !== undefined ? anniversary : undefined,
          tags: Array.isArray(tags) ? tags : undefined,
          notes: notes !== undefined ? notes : undefined,
          preferredOutletId: preferredOutletId !== undefined ? preferredOutletId : undefined,
        },
        { tx }
      );

      // Update Consents if provided
      if (typeof whatsappOptIn === "boolean" || typeof marketingOptIn === "boolean") {
        const normPhone = normalizeWhatsAppPhone(customer.phone);
        await tx.customerConsent.upsert({
          where: { tenantId_phone_channel: { tenantId, phone: normPhone, channel: "WHATSAPP" } },
          create: {
            tenantId,
            customerId: customer.id,
            phone: normPhone,
            channel: "WHATSAPP",
            optIn: typeof whatsappOptIn === "boolean" ? whatsappOptIn : true,
            marketingOptIn: typeof marketingOptIn === "boolean" ? marketingOptIn : false,
            optInSource: "CRM_ADMIN",
          },
          update: {
            customerId: customer.id,
            ...(typeof whatsappOptIn === "boolean" ? { optIn: whatsappOptIn } : {}),
            ...(typeof marketingOptIn === "boolean" ? { marketingOptIn } : {}),
            recordedAt: new Date(),
          },
        });
      }

      return saved;
    });

    if (!updatedCustomer) {
      return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, customer: updatedCustomer });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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
    const { id } = await params;

    const deleted = await withRlsTransaction(rlsContext, async (tx) => {
      return await tx.customer.deleteMany({
        where: { id, tenantId },
      });
    });

    if (deleted.count === 0) {
      return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
