export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { resolveUserCustomerJourney } from "@/lib/customer-journey";

/**
 * Where the installed app opens (manifest start_url). Signed-out visitors never get here: the proxy
 * sends them to sign-in first. Everyone else follows the normal sign-in routing (staff to their own
 * workspace, unfinished set-up to onboarding, and so on), except that owners land on Home, not POS.
 */
export default async function LaunchPage() {
  const { userId } = await getSession();
  if (!userId) redirect("/owner/login?next=/app/launch");

  const { redirectTo } = await resolveUserCustomerJourney(userId, {
    planSlug: null,
    billingCycle: null,
  });
  redirect(redirectTo === "/app/pos" ? "/app/dashboard" : redirectTo);
}
