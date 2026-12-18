import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { resolveTenantId } from "@/lib/auth";
import {
  getAuthenticatedUser,
  requireOrganizationAccess,
  requireOutletAccess,
} from "@/lib/server-auth";
import { generateInvoicePDF } from "@/lib/invoice-pdf";
import {
  loadInvoicePdfPayload,
  verifyInvoiceAccessToken,
} from "@/lib/invoice-storage";
import { createSupabaseAdminClient } from "@/lib/supabase";
import { STORAGE_BUCKETS } from "@/lib/supabase-storage";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ invoiceNumber: string }> }
) {
  try {
    const { invoiceNumber } = await params;
    if (!invoiceNumber) {
      return NextResponse.json({ error: "Invoice number required" }, { status: 400 });
    }

    const sp = req.nextUrl.searchParams;
    const tid = sp.get("tid");
    const exp = sp.get("exp");
    const sig = sp.get("sig");
    const publicToken = sp.get("token")?.trim();

    let authorizedTenantId: string | undefined;
    let rlsContext: RlsContextParams;

    if (publicToken) {
      // 1a. Public invoice token
      rlsContext = {
        accessMode: "public_invoice",
        publicToken,
      };
    } else if (tid && exp && sig) {
      // 1b. Time-bound HMAC signed access token (used for Meta Cloud API attachment & customer link)
      const valid = verifyInvoiceAccessToken(tid, invoiceNumber, exp, sig);
      if (!valid) {
        return NextResponse.json({ error: "Invalid or expired invoice download link" }, { status: 403 });
      }
      const invTokenRow = await withRlsTransaction(
        { tenantId: tid, accessMode: "cron_system" },
        (tx) =>
          tx.invoiceRecord.findFirst({
            where: {
              tenantId: tid,
              OR: [{ invoiceNumber }, { order: { orderNumber: invoiceNumber } }],
            },
            select: { publicToken: true },
          })
      );
      if (!invTokenRow) {
        return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
      }
      authorizedTenantId = tid;
      rlsContext = invTokenRow.publicToken
        ? {
            accessMode: "public_invoice",
            publicToken: invTokenRow.publicToken,
          }
        : {
            tenantId: tid,
            accessMode: "cron_system",
          };
    } else {
      // 2. Otherwise require authenticated session belonging to the invoice's tenant
      let user;
      try {
        user = await getAuthenticatedUser();
      } catch {
        user = null;
      }
      if (!user) {
        return NextResponse.json({ error: "Authentication required to access private invoice PDF" }, { status: 401 });
      }
      const userId = user.id;

      const isPlatformOwner = Boolean(
        user.isPlatformAdmin && user.role === "PLATFORM_OWNER"
      );

      if (isPlatformOwner) {
        rlsContext = {
          userId,
          clerkUserId: user.clerkUserId ?? null,
          userEmail: user.email,
          accessMode: "platform_admin",
        };
      } else {
        const tenantId = await resolveTenantId(userId, sp.get("tenantId") || undefined);
        if (!tenantId) {
          return NextResponse.json({ error: "Forbidden: Cross-tenant invoice access denied" }, { status: 403 });
        }
        let membership;
        try {
          membership = await requireOrganizationAccess(userId, tenantId);
        } catch {
          return NextResponse.json({ error: "Forbidden: Cross-tenant invoice access denied" }, { status: 403 });
        }

        const invMeta = await withRlsTransaction(
          {
            userId,
            clerkUserId: user.clerkUserId ?? null,
            userEmail: user.email,
            tenantId,
            outletId: membership.outletId ?? null,
            accessMode: "tenant_member",
          },
          (tx) =>
            tx.invoiceRecord.findFirst({
              where: {
                tenantId,
                OR: [{ invoiceNumber }, { order: { orderNumber: invoiceNumber } }],
              },
              select: { tenantId: true, outletId: true },
            })
        );
        if (!invMeta) {
          return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
        }
        try {
          await requireOutletAccess(membership, invMeta.outletId);
        } catch {
          return NextResponse.json({ error: "Forbidden: Outlet access denied" }, { status: 403 });
        }

        authorizedTenantId = invMeta.tenantId;
        rlsContext = {
          userId,
          clerkUserId: user.clerkUserId ?? null,
          userEmail: user.email,
          tenantId: invMeta.tenantId,
          outletId: membership.outletId ?? invMeta.outletId,
          accessMode: "tenant_member",
        };
      }
    }

    const payload = await loadInvoicePdfPayload(invoiceNumber, authorizedTenantId, {
      rlsContext,
    });
    if (!payload) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    let pdfBuffer: Buffer | null = null;
    let pdfSource: "storage" | "generated" = "generated";

    // Attempt read from private Supabase Storage bucket first if path recorded
    if (
      payload.invoice.pdfStoragePath &&
      process.env.SUPABASE_SERVICE_ROLE_KEY &&
      process.env.NEXT_PUBLIC_SUPABASE_URL
    ) {
      try {
        const admin = createSupabaseAdminClient();
        const { data: blob, error } = await admin.storage
          .from(STORAGE_BUCKETS.PRIVATE_DOCS)
          .download(payload.invoice.pdfStoragePath);
        if (!error && blob) {
          pdfBuffer = Buffer.from(await blob.arrayBuffer());
          pdfSource = "storage";
        } else if (error) {
          console.warn("[InvoicePDF] Storage download fallback to on-demand render:", {
            invoiceNumber: payload.invoice.invoiceNumber,
            error: error.message,
          });
        }
      } catch (storageReadErr: any) {
        console.warn("[InvoicePDF] Storage read exception fallback:", {
          invoiceNumber: payload.invoice.invoiceNumber,
          error: storageReadErr?.message || String(storageReadErr),
        });
      }
    }

    if (!pdfBuffer) {
      pdfBuffer = await generateInvoicePDF(payload.pdfData);
      pdfSource = "generated";
    }

    const filename = `Invoice-${payload.invoice.invoiceNumber || invoiceNumber}.pdf`;
    return new NextResponse(new Uint8Array(pdfBuffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Content-Length": String(pdfBuffer.length),
        "Cache-Control": "private, no-store",
        "X-Invoice-Source": pdfSource,
      },
    });
  } catch (err: any) {
    console.error("Failed to generate invoice PDF:", err);
    return NextResponse.json({ error: "Failed to serve invoice PDF" }, { status: 500 });
  }
}
