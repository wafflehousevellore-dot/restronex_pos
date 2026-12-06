import { NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { getOrSetCache } from "@/lib/cache";

export const dynamic = "force-dynamic";

export async function GET() {
  const healthData = await getOrSetCache(
    "health_check_status",
    async () => {
      let isHealthy = false;
      try {
        await withRlsTransaction({ accessMode: "signup_flow" }, (tx) => tx.$queryRaw`SELECT 1`);
        isHealthy = true;
      } catch {
        isHealthy = false;
      }

      return {
        status: isHealthy ? "ok" : "degraded",
        isHealthy,
      };
    },
    10 // Cache health check for 10 seconds under high load
  );

  return NextResponse.json(
    {
      status: healthData.status,
      database: {
        status: healthData.isHealthy ? "healthy" : "unhealthy",
      },
      timestamp: new Date().toISOString(),
    },
    { status: healthData.isHealthy ? 200 : 503 }
  );
}
