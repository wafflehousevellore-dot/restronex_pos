import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  getPlatformAdminRlsContext,
  logPlatformAdminAction,
  requirePlatformOwnerApi,
} from "@/lib/platform-auth";
import { verifyStoredPlatformMfaChallenge } from "@/lib/platform-mfa-service";
import { clearPlatformMfaCookie } from "@/lib/platform-totp";

export async function POST(req: NextRequest) {
  const guard = await requirePlatformOwnerApi();
  if (!guard.ok) return guard.response;

  try {
    const body = await req.json();
    const rawCode = String(body?.code || "").trim();
    if (!rawCode) {
      return NextResponse.json(
        { error: "Enter a current 6-digit Authenticator code (or backup code) to disable 2FA." },
        { status: 400 }
      );
    }

    const rlsContext = getPlatformAdminRlsContext(guard.auth.user);
    const res = await withRlsTransaction(rlsContext, async (tx) => {
      const challengeRes = await verifyStoredPlatformMfaChallenge(
        guard.auth.user.id,
        rawCode,
        "DISABLE",
        { tx, rlsContext }
      );
      if ("error" in challengeRes) {
        return challengeRes;
      }

      await tx.platformMfaCredential.update({
        where: { userId: guard.auth.user.id },
        data: {
          enabled: false,
          secretEnc: null,
          pendingSecretEnc: null,
          pendingCreatedAt: null,
          backupCodesHashJson: null,
          enrolledAt: null,
          failedAttempts: 0,
          lockedUntil: null,
        },
      });

      await logPlatformAdminAction({
        userId: guard.auth.user.id,
        action: "PLATFORM_MFA_DISABLED",
        entity: "PlatformMfaCredential",
        entityId: guard.auth.user.id,
        metadata: { methodUsed: challengeRes.method },
        tx,
      });

      return challengeRes;
    });

    if ("error" in res) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }

    await clearPlatformMfaCookie();

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to disable 2FA" }, { status: 500 });
  }
}
