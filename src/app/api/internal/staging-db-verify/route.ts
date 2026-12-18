import { NextRequest, NextResponse } from "next/server";
import { requirePlatformOwnerApi } from "@/lib/platform-auth";
import {
  type DiagnosticAuthMethod,
  isStagingDbDiagnosticAllowed,
  matchesBearerSecret,
  runStagingDbDiagnostic,
} from "@/lib/staging-db-diagnostic";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
} as const;

/**
 * TEMPORARY STAGING-ONLY RUNTIME DATABASE AUTHENTICATION DIAGNOSTIC (PHASE 6E)
 *
 * Verifies both pooled (`DATABASE_URL` :6543 via `withRlsTransaction` / `PrismaPg`)
 * and direct/session (`DIRECT_URL` :5432 via single-use `pg.Client`) connections
 * using read-only SQL without exposing connection strings, credentials, or tenant data.
 *
 * Returns 404 outside explicit Staging, 401/403 when unauthenticated.
 * Remove before Production release.
 */
export async function GET(req: NextRequest) {
  if (!isStagingDbDiagnosticAllowed(req)) {
    return NextResponse.json(
      { error: "Not found" },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const authHeader = req.headers.get("authorization");
  let authMethod: DiagnosticAuthMethod | null = null;

  if (authHeader) {
    if (matchesBearerSecret(authHeader, process.env.STAGING_DB_DIAGNOSTIC_TOKEN)) {
      authMethod = "bearer_diagnostic_token";
    } else if (matchesBearerSecret(authHeader, process.env.CRON_SECRET)) {
      authMethod = "bearer_cron_secret";
    } else {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }
  } else {
    const guard = await requirePlatformOwnerApi();
    if (!guard.ok) {
      const errBody = await guard.response.json().catch(() => ({ error: "Unauthorized" }));
      return NextResponse.json(errBody, {
        status: guard.response.status,
        headers: NO_STORE_HEADERS,
      });
    }
    authMethod = "platform_owner";
  }

  const report = await runStagingDbDiagnostic({ authMethod });
  const hasForbiddenProdRef =
    report.pooler.metadata.prodRefDetected || report.direct.metadata.prodRefDetected;

  return NextResponse.json(report, {
    status: hasForbiddenProdRef ? 500 : report.ok ? 200 : 503,
    headers: NO_STORE_HEADERS,
  });
}
