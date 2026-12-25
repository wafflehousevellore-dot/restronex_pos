import { NextRequest, NextResponse } from "next/server";
import { getTenantSubscriptionEntitlements } from "@/lib/subscription";
import { withRlsTransaction } from "@/lib/rls-context";
import { shownWhatsAppStatus } from "@/lib/whatsapp-gateway";
import { authErrorResponse, getAuthenticatedUser, getOrganizationMembership } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
    }

    const membership = await getOrganizationMembership(user.id, null, user.clerkUserId ?? null);
    if (!membership) {
      const anyMem = await withRlsTransaction(
        { userId: user.id, clerkUserId: user.clerkUserId ?? null, accessMode: "tenant_discovery" },
        (tx) => tx.membership.findFirst({ where: { userId: user.id, status: "ACTIVE" } })
      );
      if (anyMem) {
        return NextResponse.json({ error: "Forbidden: unauthorized organization access" }, { status: 403 });
      }
      return NextResponse.json({
        hasTenant: false,
        tenant: null,
        subscription: null,
        user,
      });
    }

    if (!["OWNER", "MANAGER", "HEAD_OFFICE"].includes(membership.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const tenantId = membership.tenantId;
    const rlsCtx = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const { tenant, outlets, setting, taxConfigs, categories, menuItems, tables, staff, printers, subscription } =
      await withRlsTransaction(rlsCtx, async (tx) => {
        const t = await tx.tenant.findUnique({ where: { id: tenantId } });
        const o = await tx.outlet.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
        const s = await tx.restaurantSetting.findUnique({ where: { tenantId } });
        const tc = await tx.taxConfig.findMany({ where: { tenantId } });
        const cats = await tx.menuCategory.findMany({
          where: { tenantId },
          include: { items: true },
          orderBy: { sortOrder: "asc" },
        });
        const items = await tx.menuItem.findMany({
          where: { tenantId },
          include: { category: true },
          take: 50,
        });
        const tbls = await tx.table.findMany({ where: { tenantId }, orderBy: { number: "asc" } });
        const stf = await tx.membership.findMany({ where: { tenantId }, include: { user: true } });
        const prt = await tx.printerDevice.findMany({ where: { tenantId }, orderBy: { isDefaultBilling: "desc" } });
        const sub = await getTenantSubscriptionEntitlements(tenantId, { tx, rlsContext: rlsCtx });
        return {
          tenant: t,
          outlets: o,
          setting: s,
          taxConfigs: tc,
          categories: cats,
          menuItems: items,
          tables: tbls,
          staff: stf,
          printers: prt,
          subscription: sub,
        };
      });

  // Never serialize internal Meta IDs, template identifiers, or access tokens to the frontend
  const whatsappStatus = setting
    ? shownWhatsAppStatus(setting.whatsappConnectionStatus || "NOT_CONFIGURED", {
        phoneNumberId: setting.whatsappPhoneNumberId,
        connectionMode: setting.whatsappConnectionMode,
      })
    : "NOT_CONFIGURED";
  const safeSetting = setting
    ? {
        ...setting,
        whatsappAccessToken: undefined,
        whatsappPhoneNumberId: undefined,
        whatsappWabaId: undefined,
        whatsappTemplateName: undefined,
        whatsappConnectionStatus: whatsappStatus,
        hasWhatsappConnection:
          whatsappStatus === "CONNECTED" &&
          Boolean(setting.whatsappPhoneNumberId && setting.whatsappAccessToken),
      }
    : null;

  return NextResponse.json({
    hasTenant: true,
    tenant,
    outlets,
    setting: safeSetting,
    taxConfigs,
    categories,
    menuItems,
    tables,
    staff,
    printers,
    subscription,
    user,
  });
  } catch (err) {
    return authErrorResponse(err);
  }
}
