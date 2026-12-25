import { expect, test } from "@playwright/test";

test("without a RestroNex GST number, public pages add no GST to plan prices", async ({ page }) => {
  test.skip(Boolean(process.env.NEXT_PUBLIC_PLATFORM_GSTIN), "this build charges GST");
  for (const path of ["/", "/pricing", "/terms"]) {
    await page.goto(path);
    await expect(page.locator("body")).toContainText("Starter");
    await expect(page.locator("body")).not.toContainText(/\+\s*18% GST|GST 18%|33AAACR1234F1Z5/);
  }
});
