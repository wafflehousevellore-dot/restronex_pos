import { cache } from "react";
import { redirect } from "next/navigation";
import type { Prisma } from "@/generated/prisma/client";
import { getPlatformAdminRlsContext, getPlatformAdminSession } from "@/lib/platform-auth";
import { PLATFORM_ROLE_PERMISSIONS, type PlatformPermission, type PlatformRole } from "@/lib/platform-roles";
import { withRlsTransaction } from "@/lib/rls-context";

const session = cache(getPlatformAdminSession);

/**
 * Reads for a Platform Admin page. The page checks the person itself: its layout is skipped when moving
 * between pages, and without this context the database shows no rows at all.
 */
export async function platformQuery<T>(permission: PlatformPermission, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const auth = await session();
  if (!("user" in auth)) {
    if (auth.reason === "UNAUTHENTICATED") redirect("/sign-in?next=/platform");
    throw new Error("Platform access needs to be verified again. Please reload the page.");
  }
  if (!PLATFORM_ROLE_PERMISSIONS[auth.user.role as PlatformRole]?.includes(permission)) redirect("/platform/permissions");
  return withRlsTransaction(getPlatformAdminRlsContext(auth.user), fn, { maxWait: 10_000, timeout: 20_000 });
}
