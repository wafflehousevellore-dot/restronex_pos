import { OrdersClient } from "@/components/app/orders/OrdersClient";
import { getSession, resolveTenantId } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  // The layout already sends signed-out visitors away; both lookups are cached for this request.
  const { userId } = await getSession();
  const tenantId = userId ? await resolveTenantId(userId) : null;
  return <OrdersClient key={tenantId} tenantId={tenantId} />;
}
