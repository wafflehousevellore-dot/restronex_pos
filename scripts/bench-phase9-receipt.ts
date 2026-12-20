/**
 * Phase 9 print-pipeline benchmark (server side + modelled Bluetooth transfer).
 *   npx tsx scripts/bench-phase9-receipt.ts [label]
 * Same receipts every run so before/after numbers are comparable. No printer or network.
 * The Bluetooth model uses the app's write loop (chunk size, per-chunk pause) and two
 * assumed SPP throughputs; real EC58B timings must come from the physical test.
 */
import { formatThermalReceiptForPrinter } from "../src/lib/thermal-printer";

const items = (tamil: boolean) =>
  Array.from({ length: 10 }, (_, i) => ({
    name: tamil && i % 2 === 0 ? `மசாலா தோசை ${i + 1}` : `Paneer Butter Masala ${i + 1}`,
    quantity: 1 + (i % 3),
    unitPricePaise: 12000 + i * 500,
    totalPaise: (12000 + i * 500) * (1 + (i % 3)),
  }));

const base = (tamil: boolean) =>
  ({
    restaurantName: tamil ? "ஸ்ரீ அன்னபூர்ணா உணவகம்" : "Annapoorna Restaurant",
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
    items: items(tamil),
    subtotalPaise: 300000,
    discountPaise: 0,
    cgstPaise: 7500,
    sgstPaise: 7500,
    otherTaxesPaise: 0,
    totalPaise: 315000,
    paymentMethod: "UPI",
    paymentStatus: "PAID",
    transactionId: null,
    qrData: "upi://pay?pa=qa@upi&pn=QA&am=3150.00",
    footerText: tamil ? "நன்றி! மீண்டும் வருக - Thank you!" : "Thank you! Visit again.",
  }) as any;

/** Mirrors RestronexBtPrinterModule.write: CHUNK-byte writes, PAUSE ms after each. */
function modelBt(bytes: number, chunk: number, pauseMs: number) {
  const chunks = Math.ceil(bytes / chunk);
  const at = (kbps: number) => Math.round(chunks * pauseMs + (bytes / (kbps * 1024)) * 1000);
  return { chunks, pauseMsTotal: chunks * pauseMs, at10KBps: at(10), at20KBps: at(20) };
}

async function measure(name: string, input: any) {
  const runs: number[] = [];
  let last: any;
  for (let i = 0; i < 4; i++) {
    const t = performance.now();
    last = await formatThermalReceiptForPrinter(input, "58mm");
    runs.push(Math.round(performance.now() - t));
  }
  const bytes = Buffer.from(last.escPosBase64, "base64");
  let rasterRows = 0;
  for (let i = 0; i + 7 < bytes.length; i++) {
    if (bytes[i] === 0x1d && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x30) {
      const h = bytes[i + 6] | (bytes[i + 7] << 8);
      const w = bytes[i + 4] | (bytes[i + 5] << 8);
      rasterRows += h;
      i += 7 + w * h;
    }
  }
  const chunk = Number(process.env.BT_CHUNK || 512);
  const pause = Number(process.env.BT_PAUSE_MS || 20);
  const row = {
    receipt: name,
    rendering: last.rendering,
    textLines: last.textLines.length,
    bytes: bytes.length,
    rasterRows,
    paperMm: Math.round((rasterRows / 8) * 10) / 10,
    renderColdMs: runs[0],
    renderWarmMs: Math.round((runs[1] + runs[2] + runs[3]) / 3),
    bt: { chunk, pauseMs: pause, ...modelBt(bytes.length, chunk, pause) },
  };
  console.log(`BENCH ${JSON.stringify(row)}`);
  return row;
}

async function main() {
  console.log(`label=${process.argv[2] || "run"}`);
  await measure("english_10_items_qr", base(false));
  await measure("tamil_mixed_10_items_qr", base(true));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
