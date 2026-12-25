/**
 * The "Send on WhatsApp" bill link, and the rule that a shop is only shown as connected
 * when this server can really send from the shared number.
 *   npx tsx scripts/test-whatsapp-share.ts
 */
import assert from "assert";
import { buildWhatsAppBillLink } from "../src/lib/whatsapp-share";

async function main() {
  let n = 0;
  const ok = (m: string) => console.log(`  ✓ ${++n} ${m}`);
  const bill = {
    phone: "98765 43210",
    customerName: "Asha & Co",
    restaurantName: "Test Cafe",
    invoiceNumber: "INV/25-1",
    totalPaise: 11550,
    payment: "Paid (CASH)",
    publicToken: "tok_abc",
    origin: "https://example.test/",
  };
  const read = (link: string) => {
    const u = new URL(link);
    return { host: u.host, to: u.pathname.slice(1), text: u.searchParams.get("text") || "" };
  };

  const full = read(buildWhatsAppBillLink(bill));
  assert.deepStrictEqual([full.host, full.to], ["wa.me", "919876543210"]);
  ok("a 10-digit Indian number gets its country code");
  for (const part of ["Hello Asha & Co,", "Test Cafe", "Bill: INV/25-1", "115.50", "Payment: Paid (CASH)"]) {
    assert.ok(full.text.includes(part), `${part} missing from:\n${full.text}`);
  }
  ok("name, restaurant, bill number, amount and payment survive the link, with & and / in them");
  assert.ok(full.text.includes("https://example.test/invoice/tok_abc"));
  assert.ok(full.text.includes("https://example.test/api/invoices/INV%2F25-1/pdf?token=tok_abc"));
  ok("both the bill page and the PDF are linked by the private token");

  assert.strictEqual(read(buildWhatsAppBillLink({ ...bill, phone: "+44 7911 123456" })).to, "447911123456");
  ok("a foreign number keeps its own country code");
  for (const phone of [undefined, null, "", "12345", "XXXX1234"]) {
    assert.strictEqual(read(buildWhatsAppBillLink({ ...bill, phone })).to, "");
  }
  ok("no usable number: WhatsApp asks for the contact instead of opening a wrong chat");
  assert.ok(read(buildWhatsAppBillLink({ ...bill, customerName: " " })).text.startsWith("Hello,"));
  ok("no customer name still reads properly");

  delete process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID;
  delete process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN;
  const { shownWhatsAppStatus } = await import("../src/lib/whatsapp-gateway");
  const shared = { phoneNumberId: "PLATFORM_MANAGED", connectionMode: "PLATFORM_GATEWAY" };
  const own = { phoneNumberId: "1234567890", connectionMode: "EMBEDDED_SIGNUP" };
  assert.strictEqual(shownWhatsAppStatus("CONNECTED", shared), "SETUP_REQUIRED");
  assert.strictEqual(shownWhatsAppStatus("DISCONNECTED", shared), "DISCONNECTED");
  assert.strictEqual(shownWhatsAppStatus("CONNECTED", own), "CONNECTED");
  ok("without server keys the shared number is not shown as connected; a shop's own number is");
  process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID = "test-only";
  assert.strictEqual(shownWhatsAppStatus("CONNECTED", shared), "SETUP_REQUIRED");
  process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN = "test-only";
  assert.strictEqual(shownWhatsAppStatus("CONNECTED", shared), "CONNECTED");
  ok("it counts as connected only when both keys are there");

  const { getSmsProvider } = await import("../src/lib/messaging/sms-providers");
  const { messageStatusLabel, wasMessageSent } = await import("../src/lib/messaging/message-status");
  const env = process.env as Record<string, string | undefined>;
  const before = env.NODE_ENV;
  env.NODE_ENV = "production";
  const sms = await getSmsProvider("MOCK").send({ recipientPhone: "919876543210", messageText: "x" }, { provider: "MOCK" });
  env.NODE_ENV = before;
  assert.deepStrictEqual([sms.ok, sms.status, sms.messageId], [false, "NOT_CONFIGURED", undefined]);
  ok("on a real server, no SMS provider means the text is reported as not sent");
  assert.strictEqual(messageStatusLabel("SENT", "MOCK"), "Not sent");
  assert.strictEqual(wasMessageSent("SENT", "MOCK"), false);
  assert.strictEqual(messageStatusLabel("SENT", "FAST2SMS"), "SENT");
  assert.strictEqual(wasMessageSent("SENT", "FAST2SMS"), true);
  assert.strictEqual(messageStatusLabel("NOT_CONFIGURED"), "Not set up");
  ok("old practice messages show as not sent, real ones still show as sent");
  console.log(`\n${n} checks passed.`);
}

main().catch((err) => {
  console.error("FAIL", err);
  process.exit(1);
});
