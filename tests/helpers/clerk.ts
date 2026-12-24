import crypto from "node:crypto";
import type { Page } from "@playwright/test";
import { resolvePlaywrightEnv } from "./env";

export interface CreatedClerkUser {
  id: string;
  email: string;
}

const createdUserIds = new Set<string>();

export async function clerkBackendRequest<T = any>(
  apiPath: string,
  method: "GET" | "POST" | "DELETE" | "PATCH" = "GET",
  body?: unknown
): Promise<T> {
  const { clerkSecretKey } = resolvePlaywrightEnv();
  if (!clerkSecretKey) {
    throw new Error("CLERK_SECRET_KEY (sk_test_*) is required for authenticated Playwright setup.");
  }

  const res = await fetch(`https://api.clerk.com/v1${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${clerkSecretKey}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`Clerk API ${method} ${apiPath} -> HTTP ${res.status}: ${JSON.stringify(data)}`);
  }
  return data as T;
}

export async function createSyntheticClerkUser(
  email: string,
  firstName: string,
  lastName: string
): Promise<CreatedClerkUser> {
  const user = await clerkBackendRequest<{ id: string }>("/users", "POST", {
    email_address: [email],
    first_name: firstName,
    last_name: lastName,
    password: `RxPw_${crypto.randomBytes(10).toString("hex")}!9`,
    skip_password_checks: true,
  });
  createdUserIds.add(user.id);
  return { id: user.id, email };
}

export async function deleteClerkUser(clerkUserId: string): Promise<void> {
  if (!clerkUserId) return;
  try {
    await clerkBackendRequest(`/users/${encodeURIComponent(clerkUserId)}`, "DELETE");
  } catch {
    // Ignore already deleted or transient cleanup error
  } finally {
    createdUserIds.delete(clerkUserId);
  }
}

export async function cleanupTrackedClerkUsers(): Promise<void> {
  const ids = Array.from(createdUserIds);
  for (const id of ids) {
    await deleteClerkUser(id);
  }
}

export async function createClerkSignInToken(clerkUserId: string): Promise<string> {
  const res = await clerkBackendRequest<{ token: string }>("/sign_in_tokens", "POST", {
    user_id: clerkUserId,
    expires_in_seconds: 600,
  });
  return res.token;
}

async function openWithClerkTicket(
  page: Page,
  clerkUserId: string,
  targetAfterPath: string
): Promise<void> {
  const token = await createClerkSignInToken(clerkUserId);
  await page.goto(
    `/sign-in?next=${encodeURIComponent(targetAfterPath)}#/?__clerk_ticket=${encodeURIComponent(token)}`,
    {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    }
  );
  await page
    .waitForFunction(
      () => !window.location.pathname.startsWith("/sign-in") && document.cookie.includes("__session"),
      { timeout: 25_000 }
    )
    .catch(() => {});
  await page.waitForTimeout(500);
  if (!page.url().includes(targetAfterPath)) {
    await page.goto(targetAfterPath, {
      waitUntil: "load",
      timeout: 30_000,
    });
  } else {
    await page.waitForLoadState("load", { timeout: 15_000 }).catch(() => {});
  }
}

/**
 * Signs in with a one-time ticket and makes sure it worked. When Clerk's script loads slowly the page
 * can move on before the ticket is used, so a missing session gets one new ticket, then a clear error.
 */
export async function signInWithClerkTicket(
  page: Page,
  clerkUserId: string,
  targetAfterPath: string
): Promise<void> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    await openWithClerkTicket(page, clerkUserId, targetAfterPath);
    const cookies = await page.context().cookies(page.url());
    if (cookies.some((c) => c.name.startsWith("__session") && c.value)) return;
    console.warn(`[clerk] no session after ticket sign-in, attempt ${attempt}`);
  }
  throw new Error("Clerk ticket sign-in gave no session after two attempts");
}

export async function fetchClerkFapiEnvironment(): Promise<{
  fapiHost: string;
  httpStatus: number;
  organizationEnabled: boolean;
  maxAllowedMemberships: number;
}> {
  const { clerkPublishableKey } = resolvePlaywrightEnv();
  const b64 = clerkPublishableKey.replace(/^pk_(test|live)_/, "");
  const fapiHost = Buffer.from(b64, "base64").toString("utf8").replace(/\$/g, "");
  const res = await fetch(`https://${fapiHost}/v1/environment?_clerk_js_version=5`);
  const json = await res.json();
  return {
    fapiHost,
    httpStatus: res.status,
    organizationEnabled: Boolean(json?.organization_settings?.enabled),
    maxAllowedMemberships: Number(json?.organization_settings?.max_allowed_memberships ?? 0),
  };
}
