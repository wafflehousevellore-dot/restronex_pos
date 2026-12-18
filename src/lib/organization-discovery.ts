import { withRlsTransaction } from "@/lib/rls-context";

/**
 * Resolves only the authenticated user's ACTIVE memberships on ACTIVE tenants
 * strictly within a PostgreSQL RLS `tenant_discovery` transaction.
 */
export async function listActiveOrganizationsForUser(params: {
  userId: string;
  clerkUserId?: string | null;
  userEmail?: string | null;
  includeOutlet?: boolean;
}) {
  return withRlsTransaction(
    {
      userId: params.userId,
      clerkUserId: params.clerkUserId ?? null,
      userEmail: params.userEmail ?? null,
      accessMode: "tenant_discovery",
    },
    (tx) =>
      tx.membership.findMany({
        where: {
          userId: params.userId,
          status: "ACTIVE",
          tenant: { status: "ACTIVE" },
        },
        include: {
          tenant: true,
          ...(params.includeOutlet ? { outlet: true } : {}),
        },
        orderBy: { createdAt: "asc" },
      })
  );
}
