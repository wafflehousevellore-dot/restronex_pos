import Link from "next/link";
import { Compass, Home, LogIn } from "lucide-react";
import { AuthMessage } from "@/components/auth/AuthScreen";
import { authPrimaryButton, authSecondaryButton } from "@/components/auth/auth-styles";

export default function NotFound() {
  return (
    <AuthMessage
      icon={<Compass />}
      title="This page could not be found"
      actions={
        <>
          <Link href="/" className={authPrimaryButton}>
            <Home className="h-4 w-4" />
            Go to the home page
          </Link>
          <Link href="/login" className={authSecondaryButton}>
            <LogIn className="h-4 w-4" />
            Sign in
          </Link>
        </>
      }
    >
      The link may be old, or the address may have a typing mistake.
    </AuthMessage>
  );
}
