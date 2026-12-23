export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { getSession, resolveTenantId } from "@/lib/auth";
import { canSeePayments } from "@/lib/permissions";
import { getOrganizationMembership } from "@/lib/server-auth";
import PaymentsClient from "./PaymentsClient";

export default async function PaymentsPage() {
  const { userId, clerkUserId } = await getSession();
  const tenantId = userId ? await resolveTenantId(userId) : null;
  if (userId && tenantId) {
    const membership = await getOrganizationMembership(userId, tenantId, clerkUserId ?? null);
    if (!membership || !canSeePayments(membership.role, membership.permissions)) {
      redirect("/staff/dashboard");
    }
  }
  return <PaymentsClient />;
}
