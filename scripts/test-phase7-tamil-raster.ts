/**
 * Phase 7: Tamil + English thermal receipt rendering (ESC/POS raster).
 *   npx tsx scripts/test-phase7-tamil-raster.ts [previewDir]
 * Writes a decoded PNG preview of the rendered receipts when previewDir is given.
 * Software-only: proves the byte stream, not a physical print.
 */
import assert from "assert";
import path from "path";
import { formatThermalReceipt, formatThermalReceiptForPrinter } from "../src/lib/thermal-printer";
import { classifyLine, needsRasterReceipt, RASTER_WIDTH_DOTS } from "../src/lib/receipt-raster";

let passed = 0;
const ok = (m: string) => {
  passed += 1;
  console.log(`  ✓ ${m}`);
};

type Cmd =
  | { kind: "init" }
  | { kind: "raster"; bytesPerRow: number; height: number; body: Buffer }
  | { kind: "lf" }
  | { kind: "cut" }
  | { kind: "align"; n: number }
  | { kind: "bold"; on: boolean }
  | { kind: "text"; text: string };

/**
 * Strict ESC/POS parser for the printer stream. Phase 9 mixed encoding sends printable-ASCII
 * lines as native text and Tamil lines as raster; anything else — including any raw UTF-8
 * byte (>= 0x80) outside a raster body — fails the test.
 */
function parseRasterStream(buf: Buffer): Cmd[] {
  const out: Cmd[] = [];
  let i = 0;
  while (i < buf.length) {
    if (buf[i] === 0x1b && buf[i + 1] === 0x40) {
      out.push({ kind: "init" });
      i += 2;
    } else if (buf[i] === 0x1b && buf[i + 1] === 0x61 && buf[i + 2] <= 2) {
      out.push({ kind: "align", n: buf[i + 2] });
      i += 3;
    } else if (buf[i] === 0x1b && buf[i + 1] === 0x45 && buf[i + 2] <= 1) {
      out.push({ kind: "bold", on: buf[i + 2] === 1 });
      i += 3;
    } else if (buf[i] >= 0x20 && buf[i] <= 0x7e) {
      let j = i;
      while (j < buf.length && buf[j] >= 0x20 && buf[j] <= 0x7e) j++;
      out.push({ kind: "text", text: buf.subarray(i, j).toString("ascii") });
      i = j;
    } else if (buf[i] === 0x1d && buf[i + 1] === 0x76 && buf[i + 2] === 0x30) {
      const xL = buf[i + 4], xH = buf[i + 5], yL = buf[i + 6], yH = buf[i + 7];
      const bytesPerRow = xL + (xH << 8);
      const height = yL + (yH << 8);
      const len = bytesPerRow * height;
      out.push({ kind: "raster", bytesPerRow, height, body: buf.subarray(i + 8, i + 8 + len) });
      i += 8 + len;
    } else if (buf[i] === 0x0a) {
      out.push({ kind: "lf" });
      i += 1;
    } else if (buf[i] === 0x1d && buf[i + 1] === 0x56) {
      out.push({ kind: "cut" });
      i += 4;
    } else {
      throw new Error(`Unexpected byte 0x${buf[i].toString(16)} at ${i}`);
    }
  }
  return out;
}

const base = {
  restaurantName: "ஸ்ரீ அன்னபூர்ணா உணவகம்",
  outletName: "Main Counter",
  outletAddress: "12 Gandhi Road",
  outletCity: "Vellore",
  outletPhone: "+91 9000000000",
  gstin: "33ABCDE1234F1Z5",
  invoiceNumber: "INV-QA-0001",
  orderNumber: "ORD-QA-0001",
  dateStr: "19/12/2026",
  timeStr: "08:30 pm",
  orderType: "DINE_IN",
  tableName: "T4",
  items: [
    { name: "மசாலா தோசை", quantity: 2, unitPricePaise: 6000, totalPaise: 12000 },
    { name: "Filter Coffee", quantity: 2, unitPricePaise: 2500, totalPaise: 5000 },
    { name: "சாம்பார் வடை (2 pcs) extra crispy with coconut chutney", quantity: 1, unitPricePaise: 4500, totalPaise: 4500 },
  ],
  subtotalPaise: 21500,
  discountPaise: 500,
  cgstPaise: 525,
  sgstPaise: 525,
  otherTaxesPaise: 0,
  totalPaise: 22050,
  paymentMethod: "CASH",
  paymentStatus: "PAID",
  transactionId: null,
  qrData: null,
  footerText: "நன்றி! மீண்டும் வருக - Thank you!",
} as any;

async function main() {
  const preview = process.argv[2];
  console.log("=== Phase 7 Tamil / English ESC/POS raster tests ===");

  // ---- detection & layout ----
  assert.strictEqual(needsRasterReceipt(["TOTAL  Rs.10.00", "Thank you"]), false);
  assert.strictEqual(needsRasterReceipt(["மசாலா தோசை"]), true);
  assert.strictEqual(needsRasterReceipt(["Price ₹10"]), true);
  ok("raster is used only when a line has non-ASCII text (Tamil, ₹, …)");

  assert.deepStrictEqual(classifyLine("================================", 32, 5), { kind: "rule", char: "=" });
  assert.strictEqual(classifyLine("2x மசாலா தோசை          Rs.120.00", 32, 9).kind, "two");
  const two = classifyLine("2x மசாலா தோசை          Rs.120.00", 32, 9) as any;
  assert.strictEqual(two.right, "Rs.120.00");
  assert.strictEqual(classifyLine("          TAX INVOICE", 32, 8).kind, "center");
  assert.strictEqual(classifyLine("  extra crispy", 32, 12).kind, "left");
  ok("layout recovered from padded lines: rules, two-column (item | price), centred, indented");

  // ---- ASCII receipts unchanged ----
  const ascii = { ...base, restaurantName: "Annapoorna", items: [{ name: "Idli", quantity: 2, unitPricePaise: 3000, totalPaise: 6000 }], footerText: "Thank you!" };
  const plain = formatThermalReceipt(ascii, "58mm");
  const viaPrinter = await formatThermalReceiptForPrinter(ascii, "58mm");
  assert.strictEqual(viaPrinter.rendering, "TEXT");
  assert.strictEqual(viaPrinter.escPosBase64, plain.escPosBase64);
  ok("English-only receipt keeps the original native-text ESC/POS stream byte-for-byte");

  // ---- Tamil 58 mm ----
  const t0 = Date.now();
  const tam = await formatThermalReceiptForPrinter(base, "58mm");
  const ms58 = Date.now() - t0;
  assert.strictEqual(tam.rendering, "RASTER");
  const cmds = parseRasterStream(Buffer.from(tam.escPosBase64, "base64"));
  assert.strictEqual(cmds[0].kind, "init");
  assert.strictEqual(cmds[cmds.length - 1].kind, "cut");
  const rasters = cmds.filter((c): c is Extract<Cmd, { kind: "raster" }> => c.kind === "raster");
  const tamilLines = tam.textLines.filter((l) => /[^\x20-\x7E]/.test(l));
  const asciiLines = tam.textLines.filter((l) => l.trim() && !/[^\x20-\x7E]/.test(l));
  assert.ok(rasters.length >= tamilLines.length, "every Tamil line is rendered as raster");
  assert.ok(rasters.every((r) => r.bytesPerRow === RASTER_WIDTH_DOTS["58mm"] / 8), "58 mm = 48 bytes/row (384 dots)");
  assert.ok(rasters.every((r) => r.height > 0 && r.height <= 255), "band heights within 1..255");
  const texts = cmds.filter((c): c is Extract<Cmd, { kind: "text" }> => c.kind === "text").map((c) => c.text);
  for (const line of asciiLines) assert.ok(texts.includes(line.replace(/\s+$/, "")), `ASCII line sent as native text: "${line.trim()}"`);
  assert.ok(texts.every((t) => t.length <= tam.columns), "native text lines fit the 32-column width");
  assert.ok(texts.some((t) => /Filter Coffee/.test(t)) && texts.some((t) => /^TOTAL\b/.test(t.trim())));
  ok(`Tamil 58 mm receipt -> mixed stream: ${tamilLines.length} Tamil lines as ${rasters.length} GS v 0 bands (384 dots), ${asciiLines.length} ASCII lines as native text; no raw UTF-8 bytes; ${ms58} ms`);

  // Every Tamil line has ink; price column reaches the right edge on item rows.
  const inkRows = rasters.filter((r) => r.body.some((b) => b !== 0)).length;
  assert.ok(inkRows >= tamilLines.filter((l) => l.trim()).length, "every non-blank Tamil line produced ink");
  const itemBand = rasters.find((r) => {
    // a two-column row: ink in the left third and in the last 8 bytes of a row
    const bpr = r.bytesPerRow;
    let left = false, right = false;
    for (let row = 0; row < r.height; row++) {
      for (let b = 0; b < bpr; b++) if (r.body[row * bpr + b]) { if (b < bpr / 3) left = true; if (b >= bpr - 8) right = true; }
    }
    return left && right;
  });
  assert.ok(itemBand, "a two-column (item | price) row reaches the right edge (no clipping)");
  ok("each non-blank line has ink and item rows span to the right edge (prices not clipped)");

  // ---- 80 mm ----
  const tam80 = await formatThermalReceiptForPrinter(base, "80mm");
  const r80 = parseRasterStream(Buffer.from(tam80.escPosBase64, "base64")).filter((c) => c.kind === "raster") as any[];
  assert.ok(r80.every((r) => r.bytesPerRow === 72));
  ok("80 mm receipt -> 72 bytes/row (576 dots)");

  // ---- QR still included ----
  const withQr = await formatThermalReceiptForPrinter({ ...base, qrData: "upi://pay?pa=qa@upi&pn=QA&am=220.50" }, "58mm");
  const qrBands = parseRasterStream(Buffer.from(withQr.escPosBase64, "base64")).filter((c) => c.kind === "raster");
  assert.ok(qrBands.length > rasters.length, "QR raster added");
  ok("UPI QR is still printed (raster) inside a Tamil receipt; stream parses cleanly");

  // ---- long receipt: no clipping, bounded memory ----
  const longItems = Array.from({ length: 80 }, (_, i) => ({
    name: `${i + 1}. சிறப்பு மதிய உணவு தாலி with extra rasam, poriyal and payasam`,
    quantity: 1 + (i % 3),
    unitPricePaise: 15000,
    totalPaise: 15000 * (1 + (i % 3)),
  }));
  if (global.gc) global.gc();
  const heap0 = process.memoryUsage().heapUsed;
  const t1 = Date.now();
  const long = await formatThermalReceiptForPrinter({ ...base, items: longItems }, "58mm");
  const msLong = Date.now() - t1;
  const heapDeltaMb = (process.memoryUsage().heapUsed - heap0) / 1024 / 1024;
  const longCmds = parseRasterStream(Buffer.from(long.escPosBase64, "base64"));
  const longBands = longCmds.filter((c) => c.kind === "raster") as any[];
  const totalHeight = longBands.reduce((s: number, r: any) => s + r.height, 0);
  assert.ok(longBands.every((r: any) => r.height <= 255));
  assert.ok(totalHeight > 80 * 20, "every item rendered (wrapped names add height)");
  ok(`80-item Tamil receipt: ${longBands.length} bands, ${totalHeight} dot rows (~${(totalHeight / 8).toFixed(0)} mm), ${(Buffer.from(long.escPosBase64, "base64").length / 1024).toFixed(0)} KB, ${msLong} ms, heap +${heapDeltaMb.toFixed(1)} MB`);

  // ---- optional visual preview ----
  if (preview) {
    const sharp = (await import("sharp")).default;
    for (const [name, res] of [["tamil-58mm", tam], ["tamil-80mm", tam80]] as const) {
      const bands = parseRasterStream(Buffer.from(res.escPosBase64, "base64")).filter((c) => c.kind === "raster") as any[];
      const W = bands[0].bytesPerRow * 8;
      const H = bands.reduce((s: number, b: any) => s + b.height, 0);
      const px = Buffer.alloc(W * H, 255);
      let y0 = 0;
      for (const b of bands) {
        for (let r = 0; r < b.height; r++) for (let c = 0; c < W; c++) if (b.body[r * b.bytesPerRow + (c >> 3)] & (0x80 >> (c & 7))) px[(y0 + r) * W + c] = 0;
        y0 += b.height;
      }
      await sharp(px, { raw: { width: W, height: H, channels: 1 } }).png().toFile(path.join(preview, `${name}.png`));
    }
    console.log(`  preview written to ${preview}`);
  }

  console.log(`\n${passed} checks passed.`);
}

main().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
