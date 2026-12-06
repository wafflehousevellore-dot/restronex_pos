import { NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  getPlatformAdminRlsContext,
  logPlatformAdminAction,
  requirePlatformOwnerApi,
} from "@/lib/platform-auth";
import {
  buildOtpAuthUri,
  encryptTotpSecret,
  formatBase32Secret,
  generateBase32Secret,
  PLATFORM_TOTP_ISSUER,
} from "@/lib/platform-totp";

export async function POST() {
  const guard = await requirePlatformOwnerApi();
  if (!guard.ok) return guard.response;

  const user = guard.auth.user;
  const plainSecret = generateBase32Secret(20);
  const pendingSecretEnc = encryptTotpSecret(plainSecret);
  const rlsContext = getPlatformAdminRlsContext(user);

  await withRlsTransaction(rlsContext, async (tx) => {
    await tx.platformMfaCredential.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        enabled: false,
        pendingSecretEnc,
        pendingCreatedAt: new Date(),
      },
      update: {
        pendingSecretEnc,
        pendingCreatedAt: new Date(),
      },
    });

    await logPlatformAdminAction({
      userId: user.id,
      action: "PLATFORM_MFA_SETUP_INITIATED",
      entity: "PlatformMfaCredential",
      entityId: user.id,
      tx,
    });
  });

  return NextResponse.json({
    otpauthUrl: buildOtpAuthUri(user.email, plainSecret, PLATFORM_TOTP_ISSUER),
    manualKey: formatBase32Secret(plainSecret),
    issuer: PLATFORM_TOTP_ISSUER,
    accountEmail: user.email,
  });
}

