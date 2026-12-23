"use client";

import { UserButton, useClerk } from "@clerk/nextjs";
import { LogOut } from "lucide-react";
import { BrowserOnly } from "@/components/ui/browser-only";
import { clearRestroNexSessionClient } from "@/lib/client-auth";

/** Account menu. Signing out also clears RestroNex's own session, so Clerk's built-in item is hidden. */
export function AccountButton() {
  const { signOut } = useClerk();

  async function handleSignOut() {
    await clearRestroNexSessionClient();
    await signOut({ redirectUrl: "/login" });
  }

  return (
    <BrowserOnly fallback={<span className="block h-8 w-8" />}>
      <UserButton
        appearance={{
          elements: {
            userButtonAvatarBox: "h-8 w-8 rounded-full border border-border",
            userButtonPopoverActionButton__signOut: { display: "none" },
            userButtonPopoverActionButton__signOutAll: { display: "none" },
          },
        }}
      >
        <UserButton.MenuItems>
          <UserButton.Action
            label="Sign out"
            labelIcon={<LogOut className="h-4 w-4" />}
            onClick={() => void handleSignOut()}
          />
        </UserButton.MenuItems>
      </UserButton>
    </BrowserOnly>
  );
}
