export const dynamic = "force-dynamic";
import { platformQuery } from "@/lib/platform-query";
import TenantsAdminClient from "./TenantsAdminClient";

export default async function TenantsAdmin() {
  const tenants = await platformQuery("platform.organizations.view", (tx) =>
    tx.tenant.findMany({
      include: {
        outlets: { orderBy: { createdAt: "asc" } },
        subscriptions: { include: { plan: true }, orderBy: { createdAt: "desc" } },
        _count: { select: { memberships: true, orders: true } },
      },
      orderBy: { createdAt: "desc" },
    })
  );

  return <TenantsAdminClient initialTenants={JSON.parse(JSON.stringify(tenants))} />;
}
