export const dynamic = "force-dynamic";
import { platformQuery } from "@/lib/platform-query";
import { PRIMARY_PLATFORM_OWNER_EMAIL } from "@/lib/platform-auth";
import UsersAdminClient from "./UsersAdminClient";

export default async function PlatformUsersPage() {
  const users = await platformQuery("platform.admins.manage", (tx) =>
    tx.user.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isPlatformAdmin: true,
        clerkId: true,
        createdAt: true,
        memberships: {
          include: {
            tenant: { select: { id: true, name: true, slug: true } },
          },
        },
      },
    })
  );

  return (
    <UsersAdminClient
      initialUsers={JSON.parse(JSON.stringify(users))}
      primaryOwnerEmail={PRIMARY_PLATFORM_OWNER_EMAIL}
    />
  );
}
