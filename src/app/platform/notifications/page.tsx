export const dynamic = "force-dynamic";
import { platformQuery } from "@/lib/platform-query";
import NotificationsAdminClient from "./NotificationsAdminClient";

export default async function PlatformNotificationsPage() {
  const [notifications, totalCount] = await platformQuery("platform.subscriptions.view", (tx) =>
    Promise.all([
      tx.subscriptionNotification.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
        include: {
          tenant: {
            select: { id: true, name: true, email: true },
          },
          subscription: {
            include: { plan: { select: { name: true, slug: true } } },
          },
        },
      }),
      tx.subscriptionNotification.count(),
    ])
  );

  return <NotificationsAdminClient initialNotifications={notifications} totalCount={totalCount} />;
}
