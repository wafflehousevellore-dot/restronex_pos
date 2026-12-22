import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/restronex.fixture";
import { createSyntheticClerkUser, signInWithClerkTicket } from "../../helpers/clerk";

const UNSAFE = [
  "https://evil.example/x",
  "//evil.example/x",
  "/\\evil.example/x",
  "/\t/evil.example/x",
  "/app/..//evil.example/x",
  "%2F%2Fevil.example/x",
  "https:%2F%2Fevil.example/x",
];

const withNext = (path: string, next: string) => `${path}?next=${encodeURIComponent(next)}`;

/** Clerk has its own block list and logs what it refuses. Our pages must not rely on it. */
function watch(page: Page) {
  const refusedByClerk: string[] = [];
  const leftSite: string[] = [];
  page.on("console", (m) => {
    if (m.text().includes("allowedRedirectOrigins")) refusedByClerk.push(m.text());
  });
  page.on("request", (r) => {
    if (r.isNavigationRequest() && new URL(r.url()).hostname.endsWith("evil.example")) leftSite.push(r.url());
  });
  return { refusedByClerk, leftSite };
}

test.describe("A3. Sign-in pages only accept addresses inside the site", () => {
  for (const path of ["/owner/login", "/sign-in", "/sign-up"]) {
    test(`${path} never hands an unsafe address to Clerk`, async ({ page }) => {
      test.setTimeout(120_000);
      const seen = watch(page);
      for (const next of UNSAFE) {
        await page.goto(withNext(path, next));
        await expect(page.locator(".cl-formButtonPrimary").first()).toBeVisible({ timeout: 20_000 });
        if (path !== "/owner/login") {
          // These two pass "next" on to each other
          const link = page.locator(".cl-footerActionLink").first();
          await expect(link).toHaveAttribute("href", /next=/);
          // (Clerk also repeats our own address after "#", which neither page reads)
          const target = new URL((await link.getAttribute("href"))!, page.url()).searchParams.get("next");
          expect(target, next).toMatch(/^\/app\/auth-callback/);
        }
      }
      expect(seen.refusedByClerk).toEqual([]);
      expect(seen.leftSite).toEqual([]);
    });
  }

  test("someone already signed in is only sent inside the site, and normal addresses still work", async ({ browser }) => {
    test.setTimeout(180_000);
    const user = await createSyntheticClerkUser(`pw.redirect.${Date.now()}@example.com`, "PW", "Redirect");
    const context = await browser.newContext();
    await context.route((u) => u.hostname.endsWith("evil.example"), (r) => r.fulfill({ body: "left the site" }));
    const page = await context.newPage();
    try {
      await signInWithClerkTicket(page, user.id, "/get-started?plan=growth");
      const seen = watch(page);

      for (const next of ["/app/..//evil.example/x", "https://evil.example/x", "javascript:document.title='ran'"]) {
        await page.goto(withNext("/owner/login", next));
        // No restaurant yet, so the normal landing step continues to checkout
        await page.waitForURL(/\/checkout/, { timeout: 20_000 });
        expect(page.url()).not.toContain("evil.example");
        expect(await page.title()).not.toBe("ran");
      }

      const staffNext = page.waitForRequest((r) => new URL(r.url()).pathname === "/staff/auth-callback");
      await page.goto(withNext("/staff/login", "https://evil.example/x"));
      expect(new URL((await staffNext).url()).searchParams.get("next")).toBe("/staff/dashboard");

      for (const path of ["/owner/login", "/sign-in", "/sign-up"]) {
        for (const next of ["/checkout?plan=growth&cycle=YEARLY", "/get-started?plan=growth"]) {
          await page.goto(withNext(path, next));
          await expect.poll(() => page.url(), { timeout: 20_000, message: `${path} to ${next}` }).toMatch(
            new RegExp(next.replace("?", "\\?") + "$")
          );
        }
      }
      expect(seen.refusedByClerk).toEqual([]);
      expect(seen.leftSite).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
