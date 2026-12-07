import assert from "node:assert/strict";
import { executeClerkSsoFlow } from "../src/lib/clerk-oauth";

async function run() {
  // 1. Google successful sign-in
  let activatedSession = "";
  const googleOk = await executeClerkSsoFlow(
    async ({ strategy, redirectUrl }) => {
      assert.equal(strategy, "oauth_google");
      assert.equal(redirectUrl, "restronex://sso-callback");
      return {
        createdSessionId: "sess_google_123",
        authSessionResult: { type: "success", url: "restronex://sso-callback?rotating_token_nonce=abc" },
        setActive: async ({ session }) => {
          activatedSession = session;
        },
      };
    },
    "oauth_google",
    "restronex://sso-callback"
  );
  assert.deepEqual(googleOk, { status: "complete", sessionId: "sess_google_123" });
  assert.equal(activatedSession, "sess_google_123");
  console.log("PASS 1: Google OAuth session activation verified");

  // 2. Apple successful sign-in
  let appleSession = "";
  const appleOk = await executeClerkSsoFlow(
    async ({ strategy, redirectUrl }) => {
      assert.equal(strategy, "oauth_apple");
      assert.equal(redirectUrl, "restronex://sso-callback");
      return {
        createdSessionId: "sess_apple_456",
        authSessionResult: { type: "success", url: "restronex://sso-callback?rotating_token_nonce=xyz" },
        setActive: async ({ session }) => {
          appleSession = session;
        },
      };
    },
    "oauth_apple",
    "restronex://sso-callback"
  );
  assert.deepEqual(appleOk, { status: "complete", sessionId: "sess_apple_456" });
  assert.equal(appleSession, "sess_apple_456");
  console.log("PASS 2: Apple OAuth session activation verified");

  // 3. User cancellation
  const cancelled = await executeClerkSsoFlow(
    async () => ({
      createdSessionId: null,
      authSessionResult: { type: "cancel" },
    }),
    "oauth_google",
    "restronex://sso-callback"
  );
  assert.deepEqual(cancelled, { status: "cancelled" });
  console.log("PASS 3: OAuth user cancellation handled cleanly");

  // 4. Invalid / incomplete callback (no session, missing requirements)
  const incomplete = await executeClerkSsoFlow(
    async () => ({
      createdSessionId: null,
      authSessionResult: { type: "success", url: "restronex://sso-callback" },
      signUp: { status: "missing_requirements" },
    }),
    "oauth_apple",
    "restronex://sso-callback"
  );
  assert.equal(incomplete.status, "incomplete");
  console.log("PASS 4: Incomplete OAuth callback blocked without granting session");

  // 5. Provider error normalized
  const errored = await executeClerkSsoFlow(
    async () => {
      throw new Error("Network request failed");
    },
    "oauth_google",
    "restronex://sso-callback"
  );
  assert.equal(errored.status, "error");
  assert.equal(errored.code, "network_error");
  console.log("PASS 5: OAuth network error normalized");

  console.log("ALL 5/5 MOBILE OAUTH FLOW TESTS PASSED");
}

void run();
