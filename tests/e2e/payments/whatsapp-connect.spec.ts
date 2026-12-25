import { test, expect } from "../../fixtures/restronex.fixture";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle } from "../../helpers/network-idle";

// Meta's own window cannot open in a test, so a stand-in answers the way Meta's documents say it does.
const FAKE_META = `
  window.FB = {
    init: function () {},
    login: function (done, options) {
      if (Object.prototype.toString.call(done) !== "[object Function]") throw new Error("Expression is of type asyncfunction, not function");
      window.__signup = options;
      var next = window.__metaAnswers.shift();
      window.dispatchEvent(new MessageEvent("message", { origin: "https://www.facebook.com", data: JSON.stringify(next.message) }));
      done(next.code ? { authResponse: { code: next.code } } : {});
    }
  };
  window.fbAsyncInit && window.fbAsyncInit();`;

test("the owner connects the restaurant's own WhatsApp number", async ({ browser }) => {
  const sandbox = await provisionSandboxTenant(browser, { prefix: "wa-own" });
  try {
    const p = sandbox.ownerPage;
    let ready = false;
    let connected = false;
    let sentToServer: any = null;
    await p.route("https://connect.facebook.net/**", (r) => r.fulfill({ contentType: "text/javascript", body: FAKE_META }));
    await p.route("**/api/whatsapp/config*", async (r) => {
      if (r.request().method() === "POST")
        return r.fulfill({ json: { ok: true, status: "CONNECTED", displayPhone: "+91 98000 00001", billMessage: "APPROVED" } });
      const real = await r.fetch();
      const json = await real.json();
      if (ready) Object.assign(json, { metaPartnerConfigured: true, metaAppId: "app1", embeddedSignupConfigId: "cfg1" });
      if (connected) Object.assign(json, { status: "CONNECTED", displayPhone: "+91 98000 00001", isCoexistence: true });
      await r.fulfill({ response: real, json });
    });
    await p.route("**/api/whatsapp/embedded-signup", (r) => {
      sentToServer = r.request().postDataJSON();
      connected = true;
      return r.fulfill({ json: { ok: true, message: "WhatsApp number +91 98000 00001 is connected.", billMessage: "PENDING" } });
    });
    const done = {
      type: "WA_EMBEDDED_SIGNUP",
      event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
      data: { phone_number_id: "11", messaging_account_ids: ["22"], business_id: "33", is_on_biz_app: true },
    };
    await p.addInitScript((answers) => ((window as any).__metaAnswers = answers), [
      { message: { type: "WA_EMBEDDED_SIGNUP", event: "CANCEL", data: { current_step: "PHONE_NUMBER_SETUP" } } },
      { message: done, code: "meta-code" },
    ]);

    // Before RestroNex has Meta's approval: plain words, no server key names
    await gotoAppIdle(p, "/app/settings/whatsapp");
    await expect(p.getByText("Connecting your own number is not switched on yet")).toBeVisible();
    await expect(p.locator("body")).not.toContainText(/META_|Tech Provider|Environment/);

    ready = true;
    await gotoAppIdle(p, "/app/settings/whatsapp");
    await expect(p.getByText("Connecting your own number is not switched on yet")).toHaveCount(0);
    const connect = p.getByRole("button", { name: "Connect WhatsApp", exact: true });

    await p.getByRole("button", { name: /Use a separate number/ }).click();
    await connect.click();
    await expect(p.getByText("You closed Meta's window before finishing. Nothing was changed.")).toBeVisible();
    expect(sentToServer).toBeNull();
    expect(await p.evaluate(() => (window as any).__signup.extras)).toEqual({
      version: "v5",
      features: [{ name: "whatsapp_business_app_onboarding", enabled: false }],
    });

    await p.getByRole("button", { name: /Use my WhatsApp Business app number/ }).click();
    if (process.env.WA_SHOT) await p.screenshot({ path: `${process.env.WA_SHOT}/connect-before.png` });
    await connect.click();
    await expect(p.getByText("WhatsApp number +91 98000 00001 is connected.")).toBeVisible();
    await expect(p.getByText(/Meta is still checking your bill message/)).toBeVisible();
    await expect(p.getByText("Shared with your WhatsApp Business app")).toBeVisible();
    expect(await p.evaluate(() => (window as any).__signup.extras)).toEqual({ version: "v5" });
    expect(sentToServer).toMatchObject({
      code: "meta-code", phoneNumberId: "11", wabaId: "22", coexistenceRequested: true, eventType: done.event,
    });
    if (process.env.WA_SHOT) await p.screenshot({ path: `${process.env.WA_SHOT}/connect-after.png` });

    await p.getByRole("button", { name: "Verify Status" }).click();
    await expect(p.getByText(/Meta has approved your bill message/)).toBeVisible();
  } finally {
    await sandbox.cleanup();
  }
});
