import { NextRequest, NextResponse } from "next/server";

/**
 * Legacy password registration is disabled (FRD-SEC-01).
 *
 * It created OWNER users with a password and no email verification. A person could register
 * someone else's email here, and when the real owner later signed up with Clerk (verified email)
 * the accounts were linked, so the first person's password signed in as the real owner.
 * All registration goes through Clerk (/owner/signup), which verifies the email address.
 */
export async function POST(req: NextRequest) {
  const ct = req.headers.get("content-type") || "";
  if (ct.includes("form-urlencoded") || req.headers.get("accept")?.includes("text/html")) {
    return NextResponse.redirect(new URL("/owner/signup", req.url), 303);
  }
  return NextResponse.json(
    { error: "Password registration is no longer available. Create your account at /owner/signup.", code: "LEGACY_SIGNUP_DISABLED" },
    { status: 410 }
  );
}
