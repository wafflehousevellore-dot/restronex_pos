import { NextRequest, NextResponse } from "next/server";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  STAFF_ROLES,
  PermissionKey,
  PERMISSION_GROUPS,
} from "@/lib/permissions";

export interface CustomRoleItem {
  id: string;
  name: string;
  label: string;
  description: string;
  color: string;
  isSystemRole: boolean;
  permissions: PermissionKey[];
  createdAt?: string;
  updatedAt?: string;
}

const ROLES_PROVIDER = "staff_roles_config";

const SYSTEM_ROLES_METADATA: Record<string, { label: string; desc: string; color: string }> = {
  OWNER: {
    label: "Owner / Head Office",
    desc: "Complete administrative control over all outlets, financial accounts, subscriptions, and security policies.",
    color: "bg-success/10 text-success border-success/30",
  },
  MANAGER: {
    label: "Outlet Manager",
    desc: "Operations oversight, floor management, staff shift scheduling, and order overrides.",
    color: "bg-info/10 text-info border-info/30",
  },
  CASHIER: {
    label: "Cashier Terminal",
    desc: "POS register billing, customer payment collection, bill settlement, and thermal receipts.",
    color: "bg-warning/10 text-warning border-warning/30",
  },
  WAITER: {
    label: "Floor Waiter",
    desc: "Tableside order taking, table assignment, sending KOT to kitchen, and guest assistance.",
    color: "bg-success/10 text-success border-success/30",
  },
  KITCHEN_STAFF: {
    label: "Kitchen Chef (KDS)",
    desc: "KDS screen access, prep status updates, station routing, and ticket bump workflows.",
    color: "bg-destructive/10 text-destructive border-destructive/30",
  },
  INVENTORY_MANAGER: {
    label: "Inventory & Stores",
    desc: "Stock tracking, raw ingredients receipt, supplier purchase orders, and wastage adjustments.",
    color: "bg-violet/10 text-violet border-violet/30",
  },
  ACCOUNTANT: {
    label: "Finance & Accounts",
    desc: "Sales reports, tax invoices, profit & loss analytics, and shift reconciliation.",
    color: "bg-info/10 text-info border-info/30",
  },
};

/**
 * GET /api/staff/roles
 * Returns all system roles with default permissions, plus custom roles and permission groups metadata.
 */
export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "staff.view",
    });
    const tenantId = membership.tenantId;

    const config = await withRlsTransaction(
      { userId: user.id, clerkUserId: user.clerkUserId ?? null, tenantId, accessMode: "tenant_member" },
      (tx) =>
        tx.integrationConfig.findUnique({
          where: { tenantId_provider: { tenantId, provider: ROLES_PROVIDER } },
        })
    );

  let customRoles: CustomRoleItem[] = [];
  if (config?.configJson) {
    try {
      customRoles = JSON.parse(config.configJson);
    } catch {
      customRoles = [];
    }
  }

  // Build system roles list
  const systemRoles: CustomRoleItem[] = STAFF_ROLES.map((roleKey) => ({
    id: `sys_${roleKey.toLowerCase()}`,
    name: roleKey,
    label: SYSTEM_ROLES_METADATA[roleKey]?.label || roleKey,
    description: SYSTEM_ROLES_METADATA[roleKey]?.desc || "",
    color: SYSTEM_ROLES_METADATA[roleKey]?.color || "bg-surface-secondary text-foreground border-border",
    isSystemRole: true,
    permissions: DEFAULT_ROLE_PERMISSIONS[roleKey] || [],
  }));

  return NextResponse.json({
    ok: true,
    systemRoles,
    customRoles,
    allPermissions: ALL_PERMISSIONS,
    permissionGroups: PERMISSION_GROUPS,
  });
  } catch (err) {
    return authErrorResponse(err);
  }
}

/**
 * POST /api/staff/roles
 * Create or update a custom role.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership: currentMembership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = currentMembership.tenantId;
    const userId = user.id;

  const { id, name, label, description, color, permissions } = body;
  if (!name || !label) {
    return NextResponse.json({ error: "Role name and label are required" }, { status: 400 });
  }

  const normalizedName = name.trim().toUpperCase().replace(/\s+/g, "_");

  // Prevent overriding system roles via POST
  if (STAFF_ROLES.includes(normalizedName as any) && !id) {
    return NextResponse.json({ error: "Cannot create a role with a reserved system role name" }, { status: 400 });
  }

  const validPermissions = Array.isArray(permissions)
    ? permissions.filter((p: string) => ALL_PERMISSIONS.includes(p as PermissionKey))
    : [];

  const roleItem = await withRlsTransaction(
    { userId, clerkUserId: user.clerkUserId ?? null, tenantId, accessMode: "tenant_member" },
    async (tx) => {
      const existingConfig = await tx.integrationConfig.findUnique({
        where: { tenantId_provider: { tenantId, provider: ROLES_PROVIDER } },
      });

      let customRoles: CustomRoleItem[] = [];
      if (existingConfig?.configJson) {
        try {
          customRoles = JSON.parse(existingConfig.configJson);
        } catch {
          customRoles = [];
        }
      }

      const roleId = id || `role_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const item: CustomRoleItem = {
        id: roleId,
        name: normalizedName,
        label: label.trim(),
        description: description?.trim() || "",
        color: color || "bg-violet/10 text-violet border-violet/30",
        isSystemRole: false,
        permissions: validPermissions,
        updatedAt: new Date().toISOString(),
      };

      const existingIdx = customRoles.findIndex((r) => r.id === roleId);
      if (existingIdx >= 0) {
        customRoles[existingIdx] = item;
      } else {
        item.createdAt = new Date().toISOString();
        customRoles.push(item);
      }

      await tx.integrationConfig.upsert({
        where: { tenantId_provider: { tenantId, provider: ROLES_PROVIDER } },
        create: {
          tenantId,
          provider: ROLES_PROVIDER,
          status: "ACTIVE",
          configJson: JSON.stringify(customRoles),
          lastSyncAt: new Date(),
        },
        update: {
          configJson: JSON.stringify(customRoles),
          lastSyncAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: existingIdx >= 0 ? "ROLE_UPDATED" : "ROLE_CREATED",
          entity: "RoleDefinition",
          entityId: roleId,
          metadataJson: JSON.stringify({ name: normalizedName, label, permissionsCount: validPermissions.length }),
        },
      });

      return item;
    }
  );

  return NextResponse.json({ ok: true, role: roleItem });
  } catch (err) {
    return authErrorResponse(err);
  }
}
