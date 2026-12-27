import { NextRequest, NextResponse } from "next/server";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { appCache } from "@/lib/cache";
import {
  uploadTenantFile,
  deleteTenantFile,
  STORAGE_BUCKETS,
  extractStoragePath,
} from "@/lib/supabase-storage";

export const dynamic = "force-dynamic";

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

/**
 * POST /api/menu/upload
 * Multi-tenant aware image upload to Supabase Storage with MIME & size validation,
 * keeping external storage network operations strictly outside PostgreSQL RLS transactions.
 */
export async function POST(req: NextRequest) {
  try {
    if (!(req.headers.get("content-type") || "").startsWith("multipart/form-data")) {
      return NextResponse.json({ error: "Send the picture as a file upload." }, { status: 400 });
    }
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const menuItemId = formData.get("menuItemId") as string | null;
    const replaceUrl = formData.get("replaceUrl") as string | null;
    const requestedTenantId = formData.get("tenantId") as string | null;

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: requestedTenantId || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    let existingItem: { id: string; imageUrl: string | null } | null = null;
    if (menuItemId) {
      existingItem = await withRlsTransaction(rlsCtx, async (tx) => {
        return await tx.menuItem.findFirst({
          where: { id: String(menuItemId), tenantId },
          select: { id: true, imageUrl: true },
        });
      });
      if (!existingItem) {
        return NextResponse.json({ error: "Menu item does not belong to organization." }, { status: 403 });
      }
    }

    if (!file) {
      return NextResponse.json({ error: "No file provided." }, { status: 400 });
    }

    // 1. MIME type validation
    const fileMime = file.type?.toLowerCase() || "";
    if (!ALLOWED_MIME_TYPES.has(fileMime)) {
      return NextResponse.json(
        {
          error: "Invalid file type. Only JPG, PNG, and WebP images are allowed.",
        },
        { status: 400 }
      );
    }

    // 2. File size validation
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: "File exceeds 5MB maximum allowed size." },
        { status: 400 }
      );
    }

    // 3. Delete previous image if replaceUrl provided (outside DB TX)
    if (replaceUrl) {
      try {
        await deleteTenantFile(tenantId, replaceUrl, STORAGE_BUCKETS.PUBLIC_ASSETS);
      } catch (err: any) {
        console.warn("Notice: Old image replacement cleanup:", err?.message);
      }
    }

    // 4. Generate unique, clean filename
    const originalExt = file.name?.split(".").pop()?.toLowerCase() || "";
    const cleanExt = ["webp", "png", "jpg", "jpeg"].includes(originalExt)
      ? originalExt
      : fileMime === "image/png"
      ? "png"
      : fileMime === "image/webp"
      ? "webp"
      : "jpg";

    const fileName = `item_${Date.now()}_${Math.random().toString(36).substring(2, 9)}.${cleanExt}`;
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // 5. Upload via tenant-isolated Supabase storage (outside DB TX)
    const uploadResult = await uploadTenantFile(tenantId, fileName, buffer, {
      bucket: STORAGE_BUCKETS.PUBLIC_ASSETS,
      folder: "menu",
      contentType: fileMime || "image/webp",
      upsert: true,
    });

    // 6. Link to MenuItem inside short RLS transaction
    if (menuItemId) {
      const oldImageToCleanup = await withRlsTransaction(rlsCtx, async (tx) => {
        const current = await tx.menuItem.findFirst({
          where: { id: String(menuItemId), tenantId },
          select: { id: true, imageUrl: true },
        });
        if (!current) return null;

        await tx.menuItem.updateMany({
          where: { id: current.id, tenantId },
          data: { imageUrl: uploadResult.url },
        });
        return current.imageUrl;
      });

      if (
        oldImageToCleanup &&
        oldImageToCleanup !== uploadResult.url &&
        (!replaceUrl || oldImageToCleanup !== replaceUrl)
      ) {
        try {
          await deleteTenantFile(tenantId, oldImageToCleanup, STORAGE_BUCKETS.PUBLIC_ASSETS);
        } catch (e: any) {
          console.warn("Notice: Replaced menuItem image cleanup:", e?.message);
        }
      }
    }

    // 7. Invalidate caches for POS and QR menus
    appCache.delPrefix(`menu_api_${tenantId}`);
    appCache.delPrefix(`qr_menu_${tenantId}`);

    return NextResponse.json({
      success: true,
      url: uploadResult.url,
      path: uploadResult.path,
    });
  } catch (error: any) {
    if (typeof error?.status === "number") {
      return authErrorResponse(error);
    }
    console.error("Menu image upload error:", error);
    return NextResponse.json(
      { error: error?.message || "Internal server error during upload." },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/menu/upload
 * Multi-tenant safe deletion of menu image and optional database detachment.
 */
export async function DELETE(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const { imageUrl, menuItemId, tenantId: requestedTenantId } = body;

    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    let targetUrl: string | null = imageUrl || null;

    if (menuItemId) {
      const dbResult = await withRlsTransaction(rlsCtx, async (tx) => {
        const existingItem = await tx.menuItem.findFirst({
          where: { id: String(menuItemId), tenantId },
        });
        if (!existingItem) return { found: false as const, imageUrl: null };
        await tx.menuItem.updateMany({
          where: { id: existingItem.id, tenantId },
          data: { imageUrl: null },
        });
        return { found: true as const, imageUrl: existingItem.imageUrl };
      });
      if (!dbResult.found) {
        return NextResponse.json({ error: "Menu item not found" }, { status: 404 });
      }
      targetUrl = targetUrl || dbResult.imageUrl;
    }

    if (targetUrl) {
      const path = extractStoragePath(targetUrl, STORAGE_BUCKETS.PUBLIC_ASSETS);
      if (path && path.startsWith(`${tenantId}/`)) {
        await deleteTenantFile(tenantId, targetUrl, STORAGE_BUCKETS.PUBLIC_ASSETS);
      }
    }

    appCache.delPrefix(`menu_api_${tenantId}`);
    appCache.delPrefix(`qr_menu_${tenantId}`);

    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (typeof error?.status === "number") {
      return authErrorResponse(error);
    }
    console.error("Menu image delete error:", error);
    return NextResponse.json(
      { error: error?.message || "Internal server error during deletion." },
      { status: 500 }
    );
  }
}

