import crypto from "node:crypto";
import { test, expect } from "../../fixtures/restronex.fixture";
import { createSyntheticClerkUser, signInWithClerkTicket } from "../../helpers/clerk";

/**
 * FRD-SEC-01 (P0): pre-registration account takeover through the legacy password routes.
 *
 * Attack: someone registers the victim's email through /api/auth/sign-up (no email
 * verification) with their own password. Later the real owner signs up with Clerk; the
 * verified Clerk email links to that same User row. The attacker then signs in through
 * /api/auth/sign-in with their password and gets a session for the victim's user.
 *
 * Safe behaviour asserted here: the attacker never obtains a session for the victim's user.
 */
test.describe("A2. Legacy password auth cannot take over a Clerk account", () => {
  test("pre-registered legacy password cannot sign in as the Clerk-verified owner", async ({ browser, playwright }) => {
    const baseURL = test.info().project.use.baseURL as string;
    const origin = new URL(baseURL).origin;
    const tag = crypto.randomBytes(4).toString("hex");
    const email = `frd.takeover.${tag}+clerk_test@example.com`;
    const attackerPassword = `Atk-${crypto.randomBytes(9).toString("hex")}`;

    // 1. Attacker pre-registers the victim's email (legacy route).
    const attacker = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { Origin: origin } });
    const signUp = await attacker.post("/api/auth/sign-up", {
      data: { name: "Squatter", email, password: attackerPassword },
    });
    const legacyRegistrationOpen = signUp.status() < 400;
    await attacker.dispose();

    // 2. Real owner signs up with Clerk (verified email) and uses the app.
    const victim = await createSyntheticClerkUser(email, "Real", "Owner");
    const ctx = await browser.newContext({ baseURL });
    const page = await ctx.newPage();
    await signInWithClerkTicket(page, victim.id, "/app/organization");
    const victimMe = await page.evaluate(async () => {
      const r = await fetch("/api/user/preferences");
      return { status: r.status, json: await r.json().catch(() => null) };
    });
    expect(victimMe.status).toBe(200);
    const victimUserId = victimMe.json.userId as string;
    expect(victimUserId).toBeTruthy();
    await ctx.close();

    // 3. Attacker tries the legacy sign-in with their own password.
    const attacker2 = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { Origin: origin } });
    const signIn = await attacker2.post("/api/auth/sign-in", { data: { email, password: attackerPassword } });
    let attackerUserId: string | null = null;
    if (signIn.status() < 400) {
      const me = await attacker2.get("/api/user/preferences");
      if (me.status() === 200) attackerUserId = (await me.json()).userId ?? null;
    }
    await attacker2.dispose();

    test.info().annotations.push({
      type: "evidence",
      description: JSON.stringify({
        legacySignUpStatus: signUp.status(),
        legacyRegistrationOpen,
        legacySignInStatus: signIn.status(),
        attackerGotVictimSession: attackerUserId !== null && attackerUserId === victimUserId,
      }),
    });

    // The attacker must never act as the victim's user.
    expect(attackerUserId === null || attackerUserId !== victimUserId).toBe(true);
    // Unverified password registration must not exist alongside Clerk.
    expect(legacyRegistrationOpen).toBe(false);
  });
});
