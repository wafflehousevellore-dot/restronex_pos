/**
 * Bluetooth receipt size: the bill is sent 20 bytes at a time, so every extra byte is waiting time.
 *   npx tsx scripts/test-receipt-print-size.ts [previewDir]
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import QRCode from "qrcode";
import { buildEscPosQrRasterCentered, formatThermalReceiptForPrinter, type ThermalReceiptInput } from "../src/lib/thermal-printer";

const QR = "https://www.restronexpos.com/api/invoices/INV-20261226-TEST01/pdf?tid=cmw4x4r2400004blqji7nny3u&exp=1798887719&sig=" + "a".repeat(43);
const bill: ThermalReceiptInput = {
  restaurantName: "Test Waffle House\nGandhi Nagar, Vellore - 632006\nPh: +91 9000000001",
  outletName: "Main Counter", outletAddress: "Gandhi Nagar, Main Road", outletCity: "Vellore", outletPhone: "+91 9000000001",
  invoiceNumber: "INV-20261226-TEST01", orderNumber: "ORD-20261226-TEST01", dateStr: "26 Dec 2026", timeStr: "04:31 pm",
  orderType: "DINE_IN", tableName: "T01", items: [{ name: "Paneer Dosa", quantity: 3, unitPricePaise: 10000, totalPaise: 30000 }],
  subtotalPaise: 30000, discountPaise: 0, cgstPaise: 750, sgstPaise: 750, otherTaxesPaise: 0, cgstRateBps: 250, sgstRateBps: 250,
  totalPaise: 31500, paymentMethod: "CASH", paymentStatus: "PAID", qrData: QR,
  footerText: "Thank you for visiting Test Waffle House!\nPlease visit again • Tax Invoice",
};

/** Splits a stream into text and pictures. */
function parse(buf: Buffer) {
  const pics: { w: number; h: number; body: Buffer }[] = [];
  let text = "";
  for (let i = 0; i < buf.length; ) {
    if (buf[i] === 0x1d && buf[i + 1] === 0x76) {
      const w = buf[i + 4] | (buf[i + 5] << 8), h = buf[i + 6] | (buf[i + 7] << 8);
      pics.push({ w, h, body: buf.subarray(i + 8, i + 8 + w * h) });
      i += 8 + w * h;
    } else if (buf[i] === 0x1b) i += buf[i + 1] === 0x40 ? 2 : 3;
    else if (buf[i] === 0x1d) i += 4;
    else text += String.fromCharCode(buf[i++]);
  }
  return { pics, text };
}

/** Reads the modules back out of the picture and compares every one with the QR library's own. */
function assertQrIntact(pic: { w: number; h: number; body: Buffer }, data: string, scale: number, lineBytes: number) {
  const { size, data: want } = QRCode.create(data, { errorCorrectionLevel: "M" }).modules;
  assert.equal(pic.h, (size + 2) * scale);
  assert.ok(pic.w <= lineBytes, "fits the paper");
  assert.equal(pic.body.length, pic.w * pic.h, "picture is complete");
  const dot = (x: number, y: number) => (pic.body[y * pic.w + (x >> 3)] >> (7 - (x % 8))) & 1;
  for (let y = 0; y < pic.h; y++) for (let x = 0; x < (size + 2) * scale; x++) {
    const my = Math.floor(y / scale) - 1, mx = Math.floor(x / scale) - 1;
    const on = my >= 0 && my < size && mx >= 0 && mx < size && want[my * size + mx] ? 1 : 0;
    assert.equal(dot(x, y), on, `dot ${x},${y}`);
  }
}

async function main() {
  const r = await formatThermalReceiptForPrinter(bill, "58mm");
  const buf = Buffer.from(r.escPosBase64, "base64");
  const { pics, text } = parse(buf);
  assert.equal(r.rendering, "TEXT", "typed line breaks and bullets no longer turn lines into pictures");
  assert.equal(pics.length, 1, "the QR code is the only picture");
  assertQrIntact(pics[0], QR, 4, 48);
  const packets = Math.ceil(buf.length / 20);
  assert.ok(buf.length < 7500, `bill is ${buf.length} bytes`);
  for (const t of ["TEST WAFFLE HOUSE\n", "Gandhi Nagar, Vellore - 632006", "Ph: +91 9000000001", "TOTAL AMOUNT           Rs.315.00", "Please visit again * Tax Invoice"])
    assert.ok(text.includes(t), `prints "${t.trim()}"`);
  assert.ok(!text.includes("Tel:"), "a phone already in the header is not printed twice");
  assert.ok(r.textLines.every((l) => l.length <= 32 && !/[\r\n]/.test(l)), "every line fits 32 columns");
  assert.ok(!/[^\x0a\x20-\x7e]/.test(text), "only characters the printer has");
  console.log(`ok  58mm bill: ${buf.length} bytes, ${packets} packets, about ${(packets * 0.0267).toFixed(1)} s at the measured 26.7 ms per packet`);

  const plain = await formatThermalReceiptForPrinter({ ...bill, restaurantName: "Cafe", footerText: null }, "58mm");
  assert.ok(plain.textLines.some((l) => l.includes("Tel: +91 9000000001")), "phone still prints when the header has none");
  const r80 = parse(Buffer.from((await formatThermalReceiptForPrinter(bill, "80mm")).escPosBase64, "base64"));
  assertQrIntact(r80.pics[0], QR, 5, 72);
  console.log("ok  80mm bill and one-line header");

  const tamil = parse(Buffer.from((await formatThermalReceiptForPrinter({ ...bill, items: [{ ...bill.items[0], name: "பன்னீர் தோசை" }] }, "58mm")).escPosBase64, "base64"));
  assert.equal(tamil.pics.length, 2, "one Tamil item line and the QR code");
  assertQrIntact(tamil.pics[1], QR, 4, 48);
  console.log("ok  Tamil items still print as pictures");

  const raw = buildEscPosQrRasterCentered("upi://pay?pa=test@upi&pn=Cafe&am=315.00&cu=INR");
  assert.deepEqual([...raw.subarray(0, 3)], [0x1b, 0x61, 1], "the printer is told to center the code");
  assertQrIntact(parse(raw).pics[0], "upi://pay?pa=test@upi&pn=Cafe&am=315.00&cu=INR", 4, 48);
  console.log("ok  UPI code");

  const dir = process.argv[2];
  if (dir) {
    const sharp = (await import("sharp")).default;
    const p = pics[0], pad = 32, W = p.w * 8 + pad * 2, H = p.h + pad * 2, px = Buffer.alloc(W * H, 255);
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w * 8; x++) if ((p.body[y * p.w + (x >> 3)] >> (7 - (x % 8))) & 1) px[(y + pad) * W + x + pad] = 0;
    await sharp(px, { raw: { width: W, height: H, channels: 1 } }).png().toFile(path.join(dir, "bill-qr.png"));
    fs.writeFileSync(path.join(dir, "bill.txt"), r.textLines.join("\n"));
  }
  console.log("ALL PASSED");
}
main().catch((e) => { console.error("FAILED:", e.message); process.exit(1); });
