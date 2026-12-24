export const dynamic = "force-dynamic";
import { calculatePlatformFinancialMetrics } from "@/lib/platform-revenue";
import { platformQuery } from "@/lib/platform-query";
import RevenueAdminClient from "./RevenueAdminClient";

export default async function PlatformRevenuePage() {
  const metrics = await platformQuery("platform.analytics.view", (tx) => calculatePlatformFinancialMetrics({ tx }));
  return <RevenueAdminClient initialMetrics={metrics} />;
}
