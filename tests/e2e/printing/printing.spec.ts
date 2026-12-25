import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle } from "../../helpers/network-idle";

test.describe("I. Thermal Printing (58mm/80mm) & GST Invoice PDF", () => {
  test("POS thermal receipt renders outlet GST/FSSAI, @media print 58mm/80mm rules & long item wrap without sample data", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, {
      prefix: "print-pos",
      taxRateBpsPerComponent: 900, // 9% CGST + 9% SGST = 18% GST
    });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, pizzaCategoryId, data } = sandbox;

      // Update restaurant legal GSTIN & FSSAI so dynamic registration summary renders
      const legalRes = await ownerPage.evaluate(async (restaurantName) => {
        const r = await fetch("/api/onboarding/step", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            step: 4,
            gstNumber: "29ABCDE1234F1ZW",
            fssaiNumber: "11223344556677",
            cgstRate: 900,
            sgstRate: 900,
            receiptHeader: restaurantName,
          }),
        });
        return r.status;
      }, data.restaurantName);
      expect([200, 201]).toContain(legalRes);

      // Add a long-named menu item to test 58mm line wrapping
      const longItemName = "Extra Long Artisan Farmhouse Wood Fired Sourdough Pizza Large";
      const longRes = await ownerPage.evaluate(
        async ({ categoryId, name }) => {
          const r = await fetch("/api/menu", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              type: "item",
              name,
              categoryId,
              pricePaise: 45000,
              isVeg: true,
            }),
          });
          return r.status;
        },
        { categoryId: pizzaCategoryId, name: longItemName }
      );
      expect([200, 201]).toContain(longRes);

      // Register a 58mm printer so default paperWidth resolves to 58mm cleanly
      const prnRes = await ownerPage.evaluate(async (outletId) => {
        const r = await fetch("/api/printers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Counter 58mm Bluetooth",
            type: "BILLING",
            paperWidth: "58mm",
            connectionType: "BLUETOOTH",
            outletId,
            isDefault: true,
          }),
        });
        return r.status;
      }, outlet1Id);
      expect([200, 201]).toContain(prnRes);

      await gotoAppIdle(ownerPage, "/app/pos");
      await ownerPage.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
      await ownerPage.locator(`text="${longItemName}"`).first().click();

      const orderProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/orders") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Cash \(F9\)/i }).first().click();
      const orderRes = await orderProm;
      expect([200, 201]).toContain(orderRes.status());

      const printable = ownerPage.locator("#thermal-receipt-printable");
      await expect(printable).toContainText(data.restaurantName);
      await expect(printable).toContainText("29ABCDE1234F1ZW");
      await expect(printable).toContainText("TAX INVOICE / CASH BILL");
      await expect(printable).toContainText("11223344556677");
      await expect(printable).toContainText(longItemName);
      await expect(printable).not.toContainText("33AAACW1234F1Z5");
      await expect(printable).toContainText("Powered by RestroNex");

      // Emulate @media print and inspect computed thermal receipt dimensions & visibility
      await ownerPage.emulateMedia({ media: "print" });
      const printMetrics = await printable.evaluate((el) => {
        const cs = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return {
          display: cs.display,
          visibility: cs.visibility,
          paper: el.getAttribute("data-paper"),
          widthPx: rect.width,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        };
      });
      expect(printMetrics.visibility).toBe("visible");
      expect(["58mm", "80mm"]).toContain(printMetrics.paper);
      expect(printMetrics.widthPx).toBeGreaterThan(150);
      expect(printMetrics.widthPx).toBeLessThan(350);
      expect(printMetrics.scrollWidth).toBeLessThanOrEqual(printMetrics.clientWidth + 4);
      await ownerPage.emulateMedia({ media: "screen" });

      // Assert GST label matches configured 9% CGST + 9% SGST (detects hardcoded 2.5% label bug)
      await expect(printable).toContainText("CGST (9%)");
      await expect(printable).toContainText("SGST (9%)");

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("Orders drawer Invoice PDF link, repeat bill reprint & public /invoice/[token] PDF download work reliably", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "print-inv" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, data } = sandbox;

      // Register billing printer so print-jobs can enqueue jobs
      const prnCreate = await ownerPage.evaluate(async (outletId) => {
        const r = await fetch("/api/printers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Main 80mm LAN",
            type: "BILLING",
            paperWidth: "80mm",
            connectionType: "NETWORK",
            connectionString: "192.168.1.200:9100",
            outletId,
            isDefault: true,
          }),
        });
        return { status: r.status, json: await r.json() };
      }, outlet1Id);
      expect([200, 201]).toContain(prnCreate.status);

      // Seed settled order via POS UI to trigger invoice + publicToken creation
      await gotoAppIdle(ownerPage, "/app/pos");
      await ownerPage.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
      await ownerPage.locator(`text="${data.menu.margheritaName}"`).first().click();

      const orderProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/orders") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Cash \(F9\)/i }).first().click();
      const orderRes = await orderProm;
      expect([200, 201]).toContain(orderRes.status());
      const orderJson = await orderRes.json();
      const publicToken = orderJson.publicToken || orderJson.invoice?.publicToken;
      expect(publicToken).toBeTruthy();

      // 1. Open public digital invoice /invoice/[token] and check PDF download link
      const publicCtx = await browser.newContext();
      const publicPage = await publicCtx.newPage();
      try {
        await gotoAppIdle(publicPage, `/invoice/${publicToken}`);
        // This restaurant has no GST number, so its bill must not call itself a tax invoice
        await expect(publicPage.locator("body")).toContainText("Verified Bill");
        await expect(publicPage.locator("body")).not.toContainText(/tax invoice/i);
        await expect(publicPage.locator("body")).toContainText(data.restaurantName);

        const pdfHref = await publicPage.locator('a:has-text("PDF")').getAttribute("href");
        expect(pdfHref).toBeTruthy();
        const pdfRes = await publicPage.request.get(pdfHref!);
        expect(pdfRes.status(), `Public invoice PDF GET ${pdfHref}`).toBe(200);
        expect(pdfRes.headers()["content-type"] || "").toContain("application/pdf");
      } finally {
        await publicCtx.close();
      }

      // 2. Navigate to /app/orders, open the order drawer, test Invoice PDF & repeat Reprint Bill
      await gotoAppIdle(ownerPage, "/app/orders");
      await ownerPage.locator("table tbody tr", { hasText: orderJson.orderNumber }).first().click();
      await expect(ownerPage.getByRole("button", { name: "Reprint Bill" })).toBeVisible();

      const drawerPdfHref = await ownerPage
        .locator('a:has-text("Invoice PDF")')
        .getAttribute("href");
      expect(drawerPdfHref).toBeTruthy();
      const drawerPdfRes = await ownerPage.request.get(drawerPdfHref!);
      expect(drawerPdfRes.status(), `Orders drawer Invoice PDF GET ${drawerPdfHref}`).toBe(200);
      expect(drawerPdfRes.headers()["content-type"] || "").toContain("application/pdf");

      // Repeat bill print twice: second manual reprint must also enqueue cleanly without bill_print_ lock
      const job1Prom = ownerPage.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          (() => {
            try {
              return new URL(r.url()).pathname === "/api/print-jobs";
            } catch {
              return false;
            }
          })()
      );
      await ownerPage.getByRole("button", { name: "Reprint Bill" }).click();
      const job1Res = await job1Prom;
      expect([200, 201]).toContain(job1Res.status());
      const job1Json = await job1Res.json();

      const job2Prom = ownerPage.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          (() => {
            try {
              return new URL(r.url()).pathname === "/api/print-jobs";
            } catch {
              return false;
            }
          })()
      );
      await ownerPage.getByRole("button", { name: "Reprint Bill" }).click();
      const job2Res = await job2Prom;
      expect([200, 201]).toContain(job2Res.status());
      const job2Json = await job2Res.json();
      expect(job2Json.deduplicated, "Repeat manual Reprint Bill should not be deduplicated").not.toBe(
        true
      );
      expect(job2Json.jobId).toBeTruthy();
      expect(job2Json.jobId).not.toBe(job1Json.jobId);

      // Verify /api/invoices/ORD-... fallback also resolves when authenticated
      const ordPdfRes = await ownerPage.request.get(
        `/api/invoices/${encodeURIComponent(orderJson.orderNumber)}/pdf`
      );
      expect(ordPdfRes.status()).toBe(200);
      expect(ordPdfRes.headers()["content-type"] || "").toContain("application/pdf");

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("Thermal receipts (58mm/80mm) & multi-page A4 PDF support Unicode/Tamil item names and multi-item pagination", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, {
      prefix: "print-uni",
      taxRateBpsPerComponent: 600, // 6% CGST + 6% SGST = 12% GST
    });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, pizzaCategoryId } = sandbox;

      const createdItemIds: Array<{ id: string; name: string }> = [];
      const unicodeItemName = "மசாலா தோசை Café Special Ghee Roast";
      for (let i = 0; i < 30; i++) {
        const name =
          i === 0
            ? unicodeItemName
            : `Tasting Course Item ${String(i).padStart(2, "0")} — Signature Platter`;
        const itemRes = await ownerPage.evaluate(
          async ({ categoryId, name }) => {
            const r = await fetch("/api/menu", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                type: "item",
                name,
                categoryId,
                pricePaise: 12500,
                isVeg: true,
              }),
            });
            return { status: r.status, json: await r.json() };
          },
          { categoryId: pizzaCategoryId, name }
        );
        expect([200, 201]).toContain(itemRes.status);
        createdItemIds.push({ id: itemRes.json.id, name });
      }

      // Register printer to verify both 58mm & 80mm thermal text + ESC/POS payload
      const prnCreate = await ownerPage.evaluate(async (outletId) => {
        const r = await fetch("/api/printers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Unicode Bluetooth Printer",
            type: "BILLING",
            paperWidth: "80mm",
            connectionType: "BLUETOOTH",
            outletId,
            isDefault: true,
          }),
        });
        return r.status;
      }, outlet1Id);
      expect([200, 201]).toContain(prnCreate);

      const multiOrder = await ownerPage.evaluate(
        async ({ outletId, items }) => {
          const r = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              outletId,
              type: "TAKEAWAY",
              paymentMethod: "CASH",
              items: items.map((it: any) => ({
                menuItemId: it.id,
                name: it.name,
                quantity: 1,
                unitPricePaise: 12500,
              })),
            }),
          });
          return { status: r.status, json: await r.json() };
        },
        { outletId: outlet1Id, items: createdItemIds }
      );
      expect([200, 201]).toContain(multiOrder.status);
      expect(multiOrder.json.taxBreakdown?.cgstBps).toBe(600);
      expect(multiOrder.json.taxBreakdown?.sgstBps).toBe(600);

      // Verify 80mm & 58mm thermal textLines + UTF-8 ESC/POS stream
      const job80 = await ownerPage.evaluate(async (orderId) => {
        const r = await fetch("/api/print-jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId, jobType: "BILL", paperWidth: "80mm" }),
        });
        return r.json();
      }, multiOrder.json.orderId);
      expect(job80.paperWidth).toBe("80mm");
      expect(job80.textLines.join("\n")).toContain("மசாலா தோசை");
      expect(job80.textLines.join("\n")).toContain("CGST (6%)");
      expect(job80.textLines.join("\n")).toContain("SGST (6%)");
      // Phase 7: receipts with Tamil text are sent as ESC/POS raster images (printer code pages
      // cannot print Tamil), so the stream must NOT carry raw UTF-8 Tamil bytes.
      const bytes80 = Buffer.from(job80.escPosBase64, "base64");
      expect(bytes80.subarray(0, 2).equals(Buffer.from([0x1b, 0x40]))).toBe(true); // ESC @
      expect(bytes80.includes(Buffer.from([0x1d, 0x76, 0x30, 0x00, 72, 0]))).toBe(true); // GS v 0, 72 bytes/row (80 mm)
      expect(bytes80.includes(Buffer.from("மசாலா தோசை", "utf8"))).toBe(false);

      const job58 = await ownerPage.evaluate(async (orderId) => {
        const r = await fetch("/api/print-jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId, jobType: "BILL", paperWidth: "58mm" }),
        });
        return r.json();
      }, multiOrder.json.orderId);
      expect(job58.paperWidth).toBe("58mm");
      for (const line of job58.textLines as string[]) {
        expect(line.length).toBeLessThanOrEqual(32);
      }

      // Verify generated A4 PDF has >= 2 pages, valid EOF & bundled NotoSans font
      const pdfRes = await ownerPage.request.get(
        `/api/invoices/${encodeURIComponent(multiOrder.json.invoiceNumber)}/pdf`
      );
      expect(pdfRes.status()).toBe(200);
      expect(pdfRes.headers()["content-type"] || "").toContain("application/pdf");
      expect(["storage", "generated"]).toContain(pdfRes.headers()["x-invoice-source"]);
      const pdfBuf = await pdfRes.body();
      const pdfLatin = pdfBuf.toString("latin1");
      expect(pdfLatin).toContain("%PDF-");
      expect(pdfLatin).toContain("%%EOF");
      expect(pdfLatin).toContain("NotoSans");
      const pageCount = (pdfLatin.match(/\/Type\s*\/Page\b/g) || []).length;
      expect(pageCount).toBeGreaterThanOrEqual(2);

      // Verify public /invoice/[token] renders 6% CGST + 6% SGST & Tamil item name cleanly
      const pubCtx = await browser.newContext();
      const pubPage = await pubCtx.newPage();
      try {
        await gotoAppIdle(pubPage, `/invoice/${multiOrder.json.publicToken}`);
        await expect(pubPage.locator("body")).toContainText("மசாலா தோசை");
        await expect(pubPage.locator("body")).toContainText("CGST (6%)");
        await expect(pubPage.locator("body")).toContainText("SGST (6%)");
      } finally {
        await pubCtx.close();
      }

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });
});
