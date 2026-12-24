import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/restronex.fixture";
import { gotoAppIdle } from "../../helpers/network-idle";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

/** Stands in for the browser's own speech service, which a test machine does not have. */
async function fakeSpeech(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.__spoken = [];
    w.__mic = null;
    class Recognition {
      onresult: any; onerror: any; onend: any; lang = "";
      start() { if (w.__mic === this) throw new Error("already started"); w.__mic = this; w.__starts = (w.__starts ?? 0) + 1; }
      abort() { if (w.__mic === this) { w.__mic = null; setTimeout(() => this.onend?.(), 0); } }
    }
    w.SpeechRecognition = w.webkitSpeechRecognition = Recognition;
    w.__say = (text: string) => {
      const mic = w.__mic;
      if (!mic) return false;
      mic.onresult({ results: [[{ transcript: text }]] });
      if (w.__mic === mic) { w.__mic = null; setTimeout(() => mic.onend?.(), 0); }
      return true;
    };
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: class { text: string; constructor(t: string) { this.text = t; } } });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        speaking: false,
        getVoices: () => [{ lang: "en-IN", localService: true, name: "Test" }],
        cancel() {},
        speak(u: any) { w.__spoken.push(u.text); setTimeout(() => u.onend?.(), 20); },
      },
    });
  });
}
const spoken = (page: Page) => page.evaluate(() => (window as any).__spoken as string[]);
async function say(page: Page, text: string) {
  await expect.poll(() => page.evaluate((t) => (window as any).__say(t), text), { message: "microphone is on" }).toBe(true);
}

test("voice chooses dishes, says what changed, and never places an order", async ({ browser }) => {
  test.setTimeout(180_000);
  const a = await provisionSandboxTenant(browser, { prefix: "voice" });
  const page = a.ownerPage;
  const pizza = a.data.menu.coffeeName; // one card; the pizza has two sizes
  const orders: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/api\/(orders|payments|create-order)/.test(r.url())) orders.push(r.url());
  });
  try {
    await fakeSpeech(page);
    await gotoAppIdle(page, "/app/pos");
    const cart = page.getByText(/Current cart is empty/).first();
    await expect(cart).toBeVisible();

    // By hand: spoken without any microphone
    await page.locator(`text="${pizza}"`).first().click();
    await expect.poll(() => spoken(page)).toEqual([`${pizza} selected.`]);

    // The microphone starts only after the notice was accepted
    await page.getByRole("button", { name: "Voice", exact: true }).locator("visible=true").click();
    const panel = page.getByRole("region", { name: "Voice" });
    await expect(panel).toContainText("RestroNex does not receive or keep any recording");
    expect(await page.evaluate(() => (window as any).__starts ?? 0)).toBe(0);
    await panel.getByRole("button", { name: "Agree and start listening" }).click();
    await expect(panel.getByRole("button", { name: "Stop listening" })).toBeVisible();

    await say(page, `add two ${pizza}`);
    await expect.poll(() => spoken(page)).toContain(`${pizza}, quantity three.`);
    await say(page, "place the order and pay by cash");
    await expect(panel).toContainText("Voice only chooses dishes");
    // Two sizes: it asks instead of guessing, and the next word answers
    await say(page, a.data.menu.margheritaName);
    await expect(panel).toContainText("Which one?");
    await say(page, "large");
    await expect.poll(() => spoken(page)).toContain(`${a.data.menu.margheritaName} (Large) selected.`);
    await say(page, `remove ${a.data.menu.margheritaName} large`);
    await expect.poll(() => spoken(page)).toContain(`${a.data.menu.margheritaName} (Large) removed.`);
    await say(page, "rocket fuel");
    await expect(panel).toContainText("did not find that");
    await say(page, `remove ${pizza}`);
    await expect.poll(() => spoken(page)).toContain(`${pizza} removed.`);
    await expect(cart).toBeVisible();

    // Muted: the bill still changes, silently
    await panel.getByRole("button", { name: "Spoken confirmation on" }).click();
    const before = (await spoken(page)).length;
    await say(page, pizza);
    await expect(cart).toBeHidden();
    await page.waitForTimeout(400);
    expect((await spoken(page)).length).toBe(before);

    // Stopped: nothing is heard any more
    await panel.getByRole("button", { name: "Stop listening" }).click();
    await page.waitForTimeout(400);
    expect(await page.evaluate((t) => (window as any).__say(t), pizza)).toBe(false);
    expect(orders).toEqual([]);
  } finally {
    await a.cleanup?.();
  }
});

test("the POS works as before in a browser without speech, and when the microphone is refused", async ({ browser }) => {
  test.setTimeout(180_000);
  const a = await provisionSandboxTenant(browser, { prefix: "novoice" });
  const page = a.ownerPage;
  const pizza = a.data.menu.coffeeName; // one card; the pizza has two sizes
  try {
    await page.addInitScript(() => {
      const w = window as any;
      if (location.hash === "#refused") {
        w.webkitSpeechRecognition = w.SpeechRecognition = class { onerror: any; start() { setTimeout(() => this.onerror?.({ error: "not-allowed" }), 10); } abort() {} };
      } else {
        w.SpeechRecognition = w.webkitSpeechRecognition = undefined;
      }
      Object.defineProperty(window, "speechSynthesis", { value: undefined });
    });
    for (const hash of ["", "?v=2#refused"]) {
      await gotoAppIdle(page, `/app/pos${hash}`);
      await page.getByRole("button", { name: "Voice", exact: true }).locator("visible=true").click();
      const panel = page.getByRole("region", { name: "Voice" });
      if (hash) {
        await panel.getByRole("button", { name: "Agree and start listening" }).click();
        await expect(panel).toContainText("The microphone is blocked");
      } else await expect(panel).toContainText("This browser cannot listen");
      await page.locator(`text="${pizza}"`).first().click();
      await expect(page.getByText(/Current cart is empty/).first()).toBeHidden();
    }
  } finally {
    await a.cleanup?.();
  }
});
