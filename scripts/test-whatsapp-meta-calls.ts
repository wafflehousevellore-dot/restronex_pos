import assert from "assert";
import { embeddedSignupExtras, readEmbeddedSignupMessage } from "../src/lib/meta-graph";
import { defaultMetaGraphTransport as meta, registrationPin } from "../src/lib/meta-whatsapp-onboarding";
import { defaultMetaWhatsAppTransport } from "../src/lib/whatsapp-invoice";
import { sampleBillPdf } from "../src/lib/sample-bill-pdf";

// Checks the exact requests we send to Meta, using a stand-in for Meta. Nothing leaves this computer.
type Call = { method: string; path: string; query: URLSearchParams; auth: string; headers: Headers; body: any };
let calls: Call[] = [];
let answer: (call: Call) => { status?: number; json: any } = () => ({ json: {} });

globalThis.fetch = (async (input: any, init?: RequestInit) => {
  const url = new URL(String(input));
  assert.strictEqual(url.origin, "https://graph.facebook.com");
  const headers = new Headers(init?.headers);
  const call: Call = {
    method: init?.method || "GET",
    path: url.pathname,
    query: url.searchParams,
    auth: headers.get("authorization") || "",
    headers,
    body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
  };
  calls.push(call);
  const { status = 200, json } = answer(call);
  return new Response(JSON.stringify(json), { status });
}) as typeof fetch;

async function main() {
  delete process.env.META_GRAPH_API_VERSION;

  // The sign-up window
  assert.deepStrictEqual(embeddedSignupExtras(true), { version: "v5" });
  assert.deepStrictEqual(embeddedSignupExtras(false), {
    version: "v5",
    features: [{ name: "whatsapp_business_app_onboarding", enabled: false }],
  });
  const v5 = {
    type: "WA_EMBEDDED_SIGNUP",
    event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
    data: { phone_number_id: "11", messaging_account_ids: ["22"], business_id: "33", is_on_biz_app: true },
  };
  const want = { event: v5.event, phoneNumberId: "11", wabaId: "22", businessId: "33", errorMessage: undefined };
  assert.deepStrictEqual(readEmbeddedSignupMessage("https://www.facebook.com", JSON.stringify(v5)), want);
  assert.deepStrictEqual(readEmbeddedSignupMessage("https://business.facebook.com", v5), want);
  const v4 = { ...v5, data: { phone_number_id: "11", waba_id: "22", business_id: "33" } };
  assert.deepStrictEqual(readEmbeddedSignupMessage("https://www.facebook.com", v4), want);
  for (const origin of ["https://evilfacebook.com", "http://www.facebook.com", "https://facebook.com.evil.in", "https://www.restronexpos.com"])
    assert.strictEqual(readEmbeddedSignupMessage(origin, v5), null, origin);
  assert.strictEqual(readEmbeddedSignupMessage("https://www.facebook.com", "not json"), null);
  console.log("✓ sign-up window: version 5, both number choices, only Facebook is believed");

  // New bill message: the sample is uploaded first and its handle is used
  const args = { wabaId: "22", accessToken: "biz-token", templateName: "order_invoice_utility", clientId: "app1", clientSecret: "s1" };
  answer = (c) => {
    if (c.method === "GET") return { json: { data: [{ name: "order_invoice_utility_old", status: "APPROVED", language: "en" }] } };
    if (c.path.endsWith("/uploads")) return { json: { id: "upload:abc" } };
    if (c.path.endsWith("/upload:abc")) return { json: { h: "4::handle" } };
    return { json: { id: "t1", status: "PENDING" } };
  };
  calls = [];
  assert.deepStrictEqual(await meta.ensureUtilityTemplate(args), {
    ok: true, templateName: "order_invoice_utility", status: "PENDING", error: undefined,
  });
  assert.deepStrictEqual(calls.map((c) => `${c.method} ${c.path}`), [
    "GET /v27.0/22/message_templates",
    "POST /v27.0/app1/uploads",
    "POST /v27.0/upload:abc",
    "POST /v27.0/22/message_templates",
  ]);
  const pdf = sampleBillPdf();
  assert.strictEqual(calls[1].query.get("file_length"), String(pdf.length));
  assert.strictEqual(calls[2].auth, "OAuth biz-token");
  assert.strictEqual(calls[2].headers.get("file_offset"), "0");
  assert.strictEqual(calls[2].body.length, pdf.length);
  const [header, body] = calls[3].body.components;
  assert.deepStrictEqual(header, { type: "HEADER", format: "DOCUMENT", example: { header_handle: ["4::handle"] } });
  const places = body.text.match(/\{\{\d\}\}/g).length;
  assert.strictEqual(places, body.example.body_text[0].length);
  console.log("✓ bill message: sample bill uploaded, then the message is sent to Meta for approval");

  answer = () => ({ json: { data: [{ name: "order_invoice_utility", status: "APPROVED", language: "en" }] } });
  calls = [];
  assert.strictEqual((await meta.ensureUtilityTemplate(args)).status, "APPROVED");
  assert.strictEqual(calls.length, 1, "An existing message is not created twice");
  answer = () => ({ status: 400, json: { error: { message: "No permission" } } });
  const failed = await meta.ensureUtilityTemplate(args);
  assert(!failed.ok && failed.error === "No permission");
  console.log("✓ bill message: existing one is reused, and a refusal is reported");

  // Registering and phone app sync
  answer = () => ({ json: { success: true } });
  calls = [];
  const pin = registrationPin("11");
  assert.match(pin, /^\d{6}$/);
  assert.strictEqual(pin, registrationPin("11"));
  assert.notStrictEqual(pin, registrationPin("12"));
  await meta.registerPhone({ phoneNumberId: "11", accessToken: "biz-token", pin });
  assert.deepStrictEqual(calls[0].body, { messaging_product: "whatsapp", pin });
  calls = [];
  assert((await meta.startAppDataSync({ phoneNumberId: "11", accessToken: "biz-token" })).ok);
  assert.deepStrictEqual(calls.map((c) => [c.path, c.body.sync_type]), [
    ["/v27.0/11/smb_app_data", "smb_app_state_sync"],
    ["/v27.0/11/smb_app_data", "history"],
  ]);
  calls = [];
  await meta.listPhoneNumbers({ wabaId: "22", accessToken: "biz-token" });
  assert(calls[0].query.get("fields")!.split(",").includes("is_on_biz_app"));
  console.log("✓ number: registered with its own PIN, phone app sync started, shared numbers recognised");

  // The bill fills the same message, in the same order, from the restaurant's own number
  calls = [];
  answer = () => ({ json: { messages: [{ id: "wamid.1" }] } });
  const bodyParams = ["Asha", "briyani shop", "INV-1", "398.00", "PAID (UPI)"];
  const sent = await defaultMetaWhatsAppTransport({
    phoneNumberId: "11", accessToken: "biz-token", to: "919800000001", templateName: "order_invoice_utility",
    pdfUrl: "https://example.com/bill.pdf", invoiceNumber: "INV-1", messageText: "", bodyParams,
  });
  assert(sent.ok);
  assert.strictEqual(calls[0].path, "/v27.0/11/messages");
  assert.strictEqual(calls[0].auth, "Bearer biz-token");
  assert.strictEqual(calls[0].body.template.components[1].parameters.length, places);
  console.log("✓ bill: sent from the restaurant's own number and key");
  console.log("\nAll Meta call checks passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
