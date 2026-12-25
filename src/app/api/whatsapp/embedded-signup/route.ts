import { NextRequest, NextResponse } from "next/server";
import {
  requireStaffContext,
  assertOutletOwnedByTenant,
  authErrorResponse,
} from "@/lib/server-auth";
import { completeMetaEmbeddedSignup } from "@/lib/meta-whatsapp-onboarding";

export const dynamic = "force-dynamic";
// Connecting makes several calls to Meta, one after another
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const { user, membership } = await requireStaffContext({
      tenantId: body?.tenantId || undefined,
      roles: ["OWNER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    if (body?.outletId) {
      await assertOutletOwnedByTenant(String(body.outletId), tenantId);
    }

  const res = await completeMetaEmbeddedSignup({
    tenantId,
    userId,
    outletId: body?.outletId || null,
    code: String(body?.code || ""),
    wabaId: body?.wabaId || null,
    phoneNumberId: body?.phoneNumberId || null,
    businessId: body?.businessId || null,
    coexistenceRequested: Boolean(body?.coexistenceRequested),
    eventType: body?.eventType || null,
    pin: body?.pin ? String(body.pin) : null,
    deliverySettings: body?.deliverySettings || undefined,
  });

  if (!res.ok && "code" in res) {
    return NextResponse.json(
      {
        ok: false,
        code: res.code,
        error: res.error,
        supportedAlternative: res.supportedAlternative,
        missingPrerequisites: res.missingPrerequisites,
      },
      { status: res.status }
    );
  }

  if (!("displayPhone" in res)) {
    return NextResponse.json({ ok: false, error: "Verification failed" }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    status: res.status,
    displayPhone: res.displayPhone,
    connectionMode: res.connectionMode,
    isCoexistence: res.isCoexistence,
    billMessage: res.billMessage,
    connectedAt: res.connectedAt,
    lastVerifiedAt: res.lastVerifiedAt,
    message: `WhatsApp number ${res.displayPhone} is connected.`,
  });
  } catch (err) {
    return authErrorResponse(err);
  }
}

