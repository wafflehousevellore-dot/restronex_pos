import { getSession } from "@/lib/auth";
import { listActiveOrganizationsForUser } from "@/lib/organization-discovery";
import OrganizationClient from "./OrganizationClient";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function OrganizationPage(){
  const { userId, clerkUserId, user } = await getSession();
  if (!userId) redirect("/sign-in?next=/app/organization");
  const memberships = await listActiveOrganizationsForUser({
    userId,
    clerkUserId: clerkUserId ?? null,
    userEmail: user?.email?.toLowerCase() ?? null,
  });
  // Pass to client — allow create/select
  return <OrganizationClient initialOrgs={memberships as any} />;
}
