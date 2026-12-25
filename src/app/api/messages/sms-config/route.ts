import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";
import { getSmsProvider } from "@/lib/messaging/sms-providers";
import { encryptSecret } from "@/lib/encryption";

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "settings.view",
    });

    const configRow = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId: membership.tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      (tx) =>
        tx.integrationConfig.findUnique({
          where: {
            tenantId_provider: {
              tenantId: membership.tenantId,
              provider: "SMS",
            },
          },
        })
    );

    let config = {
      provider: "MOCK",
      apiKey: "",
      senderId: "RSTRNX",
      templateId: "",
      accountSid: "",
      authToken: "",
      fromNumber: "",
      status: "NOT_CONNECTED",
    };

    if (configRow?.configJson) {
      try {
        const parsed = JSON.parse(configRow.configJson);
        config = {
          provider: parsed.provider || "FAST2SMS",
          apiKey: parsed.apiKey ? `****${parsed.apiKey.slice(-4)}` : "",
          senderId: parsed.senderId || "RSTRNX",
          templateId: parsed.templateId || "",
          accountSid: parsed.accountSid ? `****${parsed.accountSid.slice(-4)}` : "",
          authToken: parsed.authToken ? "********" : "",
          fromNumber: parsed.fromNumber || "",
          status: parsed.provider === "MOCK" ? "NOT_CONNECTED" : configRow.status || "CONNECTED",
        };
      } catch {}
    }

    return NextResponse.json({ config });
  } catch (err: any) {
    if (typeof err?.status === "number") {
      return authErrorResponse(err);
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      roles: ["OWNER", "ADMIN", "MANAGER", "HEAD_OFFICE"],
    });

    const { provider, apiKey, senderId, templateId, accountSid, authToken, fromNumber, testPhone } = body;

    // Test send if requested (external SMS I/O outside DB transaction)
    if (testPhone) {
      const cleanPhone = testPhone.trim();
      const testProvider = getSmsProvider(provider || "MOCK");
      const testResult = await testProvider.send(
        {
          recipientPhone: cleanPhone,
          messageText: `[RestroNex Test] Official SMS gateway verification test message.`,
          senderId: senderId || "RSTRNX",
          dltTemplateId: templateId,
        },
        {
          provider: provider || "MOCK",
          apiKey,
          senderId,
          templateId,
          accountSid,
          authToken,
          fromNumber,
        }
      );

      if (!testResult.ok) {
        return NextResponse.json(
          { error: `Test SMS delivery failed: ${testResult.error || "Unknown provider error"}` },
          { status: 400 }
        );
      }

      return NextResponse.json({ ok: true, message: "Test SMS sent successfully!" });
    }

    // Persist SMS config
    const configPayload = {
      provider: provider || "FAST2SMS",
      apiKey:
        apiKey && !apiKey.startsWith("****")
          ? encryptSecret(apiKey)
          : undefined,
      senderId: senderId || "RSTRNX",
      templateId,
      accountSid:
        accountSid && !accountSid.startsWith("****")
          ? encryptSecret(accountSid)
          : undefined,
      authToken:
        authToken && authToken !== "********"
          ? encryptSecret(authToken)
          : undefined,
      fromNumber,
    };

    await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId: membership.tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      async (tx) => {
        const existing = await tx.integrationConfig.findUnique({
          where: {
            tenantId_provider: {
              tenantId: membership.tenantId,
              provider: "SMS",
            },
          },
        });

        if (existing?.configJson) {
          try {
            const old = JSON.parse(existing.configJson);
            if (!configPayload.apiKey) configPayload.apiKey = old.apiKey;
            if (!configPayload.accountSid) configPayload.accountSid = old.accountSid;
            if (!configPayload.authToken) configPayload.authToken = old.authToken;
          } catch {}
        }

        await tx.integrationConfig.upsert({
          where: {
            tenantId_provider: {
              tenantId: membership.tenantId,
              provider: "SMS",
            },
          },
          update: {
            status: "CONNECTED",
            configJson: JSON.stringify(configPayload),
            lastSyncAt: new Date(),
          },
          create: {
            tenantId: membership.tenantId,
            provider: "SMS",
            status: "CONNECTED",
            configJson: JSON.stringify(configPayload),
            lastSyncAt: new Date(),
          },
        });
      }
    );

    return NextResponse.json({ ok: true, message: "SMS configuration saved successfully." });
  } catch (err: any) {
    if (typeof err?.status === "number") {
      return authErrorResponse(err);
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
