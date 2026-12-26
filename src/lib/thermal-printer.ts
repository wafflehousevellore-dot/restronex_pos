import { billTitle } from "./receipt-display";
import { normalizeTimeZone } from "@/lib/timezone";
import net from "net";
import QRCode from "qrcode";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { withOptionalRlsTransaction, type RlsContextParams } from "./rls-context";
import { buildSignedInvoicePdfUrl } from "./invoice-storage";
import { buildUpiDeepLink, normalizeValidUpiVpa } from "./upi";
import { formatTaxRateLabel, resolveInvoiceTaxBreakdown } from "./money";

export type PrinterProtocol =
  | "USB_THERMAL"
  | "NETWORK_LAN"
  | "BLUETOOTH_THERMAL"
  | "LOCAL_BRIDGE"
  | "OS_PRINT_SERVICE";

export type PrintStatus =
  | "NOT_CONFIGURED"
  | "QUEUED"
  | "PRINTING"
  | "PRINT_REQUESTED"
  | "PRINTED"
  | "OFFLINE"
  | "FAILED";

export type PrinterCompatibilityInfo = {
  protocol: PrinterProtocol;
  label: string;
  supportsSilentPrint: boolean;
  hardwareFeedback: "HARDWARE_ACK" | "BRIDGE_ACK" | "OS_QUEUE_ONLY";
  limitationNote: string;
};

export function getPrinterCompatibility(protocol: string): PrinterCompatibilityInfo {
  switch (protocol) {
    case "NETWORK_LAN":
      return {
        protocol: "NETWORK_LAN",
        label: "Network / Ethernet LAN (Port 9100)",
        supportsSilentPrint: true,
        hardwareFeedback: "HARDWARE_ACK",
        limitationNote:
          "Silent ESC/POS printing when same LAN / reachable TCP host:9100 or local bridge is active. Private LAN IPs require RestroNex Print Bridge when hosted in cloud.",
      };
    case "LOCAL_BRIDGE":
      return {
        protocol: "LOCAL_BRIDGE",
        label: "Local Print Bridge / Spooler Agent",
        supportsSilentPrint: true,
        hardwareFeedback: "BRIDGE_ACK",
        limitationNote:
          "Silent printing to any USB, Serial, or OS thermal printer connected to the restaurant counter PC via local agent (e.g. http://127.0.0.1:9111).",
      };
    case "USB_THERMAL":
      return {
        protocol: "USB_THERMAL",
        label: "USB Direct Thermal (WebUSB)",
        supportsSilentPrint: true,
        hardwareFeedback: "HARDWARE_ACK",
        limitationNote:
          "Silent in Chrome/Edge after one-time USB device permission grant. Windows/macOS drivers may claim the USB interface unless using Local Print Bridge.",
      };
    case "BLUETOOTH_THERMAL":
      return {
        protocol: "BLUETOOTH_THERMAL",
        label: "Supported Bluetooth Thermal (BLE GATT)",
        supportsSilentPrint: true,
        hardwareFeedback: "HARDWARE_ACK",
        limitationNote:
          "Supports BLE GATT thermal printers on Chrome (Android/macOS). iOS Safari & Classic SPP Bluetooth printers require Android native app or Local Print Bridge.",
      };
    default:
      return {
        protocol: "OS_PRINT_SERVICE",
        label: "OS Print Service / Browser Kiosk",
        supportsSilentPrint: false,
        hardwareFeedback: "OS_QUEUE_ONLY",
        limitationNote:
          "Dispatches to browser/OS print spooler. Silent without dialogs only when browser runs in kiosk mode (--kiosk-printing). Reports PRINT_REQUESTED because OS dialogs do not return paper-out confirmation.",
      };
  }
}

export interface ThermalReceiptItem {
  name: string;
  quantity: number;
  unitPricePaise: number;
  totalPaise: number;
  modifiers?: Array<{ name: string; pricePaise?: number }>;
  notes?: string | null;
}

export interface ReceiptPaymentEntry {
  method: string;
  amountPaise: number;
  status: string;
  reference?: string | null;
}

export interface ThermalReceiptInput {
  restaurantName: string;
  logoUrl?: string | null;
  outletName: string;
  outletAddress?: string | null;
  outletCity?: string | null;
  outletPhone?: string | null;
  gstin?: string | null;
  fssai?: string | null;
  invoiceNumber: string;
  orderNumber: string;
  dateStr: string;
  timeStr: string;
  orderType: string;
  tableName?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  items: ThermalReceiptItem[];
  subtotalPaise: number;
  discountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  otherTaxesPaise: number;
  cgstRateBps?: number;
  sgstRateBps?: number;
  otherTaxRateBps?: number;
  totalPaise: number;
  paymentMethod: string;
  paymentStatus: "PAID" | "UNPAID" | "REFUNDED" | "PARTIALLY_PAID" | string;
  transactionId?: string | null;
  payments?: ReceiptPaymentEntry[];
  paidPaise?: number;
  balanceDuePaise?: number;
  qrData?: string | null;
  footerText?: string | null;
}

function formatReceiptMoney(paise: number): string {
  return `Rs.${(paise / 100).toFixed(2)}`;
}

function centerLine(text: string, width: number): string {
  const trimmed = text.trim().slice(0, width);
  const pad = Math.max(0, Math.floor((width - trimmed.length) / 2));
  return " ".repeat(pad) + trimmed;
}

function twoColLine(left: string, right: string, width: number): string {
  const r = right.trim();
  const maxLeft = Math.max(4, width - r.length - 1);
  const l = left.trim().slice(0, maxLeft);
  const gap = Math.max(1, width - l.length - r.length);
  return `${l}${" ".repeat(gap)}${r}`;
}

function wrapPlainLines(prefix: string, text: string, width: number, continuationPrefix = "    "): string[] {
  const full = `${prefix}${text.trim()}`;
  if (full.length <= width) return [full];
  const lines: string[] = [];
  let first = true;
  let remaining = text.trim();
  while (remaining.length > 0) {
    const activePrefix = first ? prefix : continuationPrefix;
    const avail = Math.max(4, width - activePrefix.length);
    if (remaining.length <= avail) {
      lines.push(`${activePrefix}${remaining}`);
      break;
    }
    const slice = remaining.slice(0, avail);
    const br = slice.lastIndexOf(" ");
    const splitAt = br > 3 ? br : avail;
    lines.push(`${activePrefix}${remaining.slice(0, splitAt).trimEnd()}`);
    remaining = remaining.slice(splitAt).trimStart();
    first = false;
  }
  return lines;
}

function wrapTwoColLines(left: string, right: string, width: number): string[] {
  const cleanLeft = left.trim();
  const r = right.trim();
  const maxFirst = Math.max(4, width - r.length - 1);
  if (cleanLeft.length <= maxFirst) {
    return [twoColLine(cleanLeft, r, width)];
  }
  const firstSlice = cleanLeft.slice(0, maxFirst);
  const breakIdx = firstSlice.lastIndexOf(" ");
  const splitAt = breakIdx > 4 ? breakIdx : maxFirst;
  const lines = [twoColLine(cleanLeft.slice(0, splitAt), r, width)];
  let rest = cleanLeft.slice(splitAt).trim();
  while (rest.length > 0) {
    const chunkMax = Math.max(4, width - 2);
    if (rest.length <= chunkMax) {
      lines.push(`  ${rest}`);
      break;
    }
    const subSlice = rest.slice(0, chunkMax);
    const subBreak = subSlice.lastIndexOf(" ");
    const subSplit = subBreak > 4 ? subBreak : chunkMax;
    lines.push(`  ${rest.slice(0, subSplit).trim()}`);
    rest = rest.slice(subSplit).trim();
  }
  return lines;
}

/** Characters printers lack but plain text can stand in for, so the line needs no slow picture. */
const PRINTER_TEXT: [RegExp, string][] = [
  [/[\u2022\u00B7\u25CF]/g, "*"],
  [/[\u2010-\u2015\u2212]/g, "-"],
  [/[\u2018\u2019]/g, "'"],
  [/[\u201C\u201D]/g, '"'],
  [/\u2026/g, "..."],
  [/\u00D7/g, "x"],
  [/\u20B9\s*/g, "Rs."],
  [/[\t\u00A0\u2000-\u200A\u202F]/g, " "],
  [/[\u200B\uFEFF]/g, ""],
];

function toPrinterText<T extends string | null | undefined>(text: T): T {
  if (!text) return text;
  return PRINTER_TEXT.reduce((t, [from, to]) => t.replace(from, to), text as string) as T;
}

/** The owner's own line breaks, as separate receipt lines. A raw newline inside a line would print as a picture. */
function splitTypedLines(text: string): string[] {
  return toPrinterText(text).split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
}

/** Receipt text with every field on one line, except the header and footer, which keep their line breaks. */
function toPrinterInput(input: ThermalReceiptInput): ThermalReceiptInput {
  const one = <T extends string | null | undefined>(t: T): T =>
    (t ? toPrinterText(t).replace(/\s*[\r\n]+\s*/g, " ") : t) as T;
  return {
    ...input,
    outletName: one(input.outletName),
    outletAddress: one(input.outletAddress),
    outletCity: one(input.outletCity),
    outletPhone: one(input.outletPhone),
    tableName: one(input.tableName),
    customerName: one(input.customerName),
    items: input.items.map((it) => ({
      ...it,
      name: one(it.name),
      notes: one(it.notes),
      modifiers: it.modifiers?.map((m) => ({ ...m, name: one(m.name) })),
    })),
  };
}

export function buildEscPosQrRasterCentered(text: string, is58mm = true): Buffer {
  try {
    const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
    const size = qr.modules.size;
    const data = qr.modules.data;
    const margin = 1; // 1-module margin for compact thermal slip
    const scale = is58mm ? 4 : 5;
    const qrPixels = (size + margin * 2) * scale;
    const qrByteWidth = Math.ceil(qrPixels / 8);
    const pixelHeight = qrPixels;

    // Only the code itself is sent and the printer centers it. Blank paper on both sides used to
    // be sent too, about half of all the data, which is slow over Bluetooth.
    const totalLineBytes = qrByteWidth;
    const raster = Buffer.alloc(totalLineBytes * pixelHeight, 0);

    for (let y = 0; y < pixelHeight; y++) {
      const modY = Math.floor(y / scale) - margin;
      for (let x = 0; x < qrPixels; x++) {
        const modX = Math.floor(x / scale) - margin;
        if (modY >= 0 && modY < size && modX >= 0 && modX < size) {
          if (data[modY * size + modX]) {
            raster[y * totalLineBytes + Math.floor(x / 8)] |= 1 << (7 - (x % 8));
          }
        }
      }
    }

    const xL = totalLineBytes & 0xff;
    const xH = (totalLineBytes >> 8) & 0xff;
    const yL = pixelHeight & 0xff;
    const yH = (pixelHeight >> 8) & 0xff;

    // Universal ESC/POS GS v 0 raster bit image command
    return Buffer.concat([
      Buffer.from([0x1b, 0x61, 0x01]), // ESC a 1: center
      Buffer.from([0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH]),
      raster,
      Buffer.from([0x0a]),
    ]);
  } catch (err) {
    console.error("[ESC/POS] Failed to build QR raster:", err);
    return Buffer.alloc(0);
  }
}

export function formatReceiptPaymentSection(
  input: ThermalReceiptInput,
  cols: number
): string[] {
  const lines: string[] = [];
  const fmt = (paise: number) => `Rs.${(paise / 100).toFixed(2)}`;

  // 1. Calculate actual recorded completed payments
  const recordedPayments = input.payments || [];
  const completedPayments = recordedPayments.filter(
    (p) => p.status === "COMPLETED" || p.status === "PAID" || p.status === "CAPTURED"
  );

  let paidPaise = 0;
  if (completedPayments.length > 0) {
    paidPaise = completedPayments.reduce((sum, p) => sum + p.amountPaise, 0);
  } else if (input.paidPaise !== undefined) {
    paidPaise = input.paidPaise;
  } else if (input.paymentStatus === "PAID") {
    paidPaise = input.totalPaise;
  }

  const balanceDuePaise =
    input.balanceDuePaise !== undefined
      ? input.balanceDuePaise
      : Math.max(0, input.totalPaise - paidPaise);

  // Collect genuine transaction references only when actually available
  const txnRefs: string[] = [];
  if (input.transactionId && input.transactionId.trim()) {
    txnRefs.push(input.transactionId.trim());
  }
  for (const p of completedPayments) {
    if (p.reference && p.reference.trim() && !txnRefs.includes(p.reference.trim())) {
      const lower = p.reference.toLowerCase();
      if (!lower.includes("counter") && !lower.includes("recorded") && !lower.includes("staff")) {
        txnRefs.push(p.reference.trim());
      }
    }
  }

  // 2. Apply payment display rules:
  // Case A: Unpaid
  if (paidPaise === 0 || (input.paymentStatus === "UNPAID" && paidPaise === 0)) {
    lines.push(twoColLine("PAYMENT:", "UNPAID", cols));
    lines.push(twoColLine("BALANCE DUE:", fmt(input.totalPaise), cols));
  }
  // Case B: Partially Paid
  else if (balanceDuePaise > 0) {
    lines.push(twoColLine("PAID:", fmt(paidPaise), cols));
    lines.push(twoColLine("BALANCE DUE:", fmt(balanceDuePaise), cols));
  }
  // Case C: Fully Paid
  else {
    // Check if Split Payment (multiple completed payments)
    if (completedPayments.length > 1) {
      const splitText = completedPayments
        .map((p) => `${p.method.toUpperCase()} ${fmt(p.amountPaise)}`)
        .join(" + ");

      if (`PAYMENT: ${splitText}`.length <= cols) {
        lines.push(`PAYMENT: ${splitText}`);
      } else {
        lines.push(twoColLine("PAYMENT:", "SPLIT", cols));
        for (const p of completedPayments) {
          lines.push(twoColLine(`  ${p.method.toUpperCase()}`, fmt(p.amountPaise), cols));
        }
      }
      lines.push(twoColLine("STATUS:", "PAID", cols));
    } else {
      // Single payment method (UPI, CASH, CARD, etc.)
      const singleMethod =
        completedPayments.length === 1
          ? completedPayments[0].method.toUpperCase()
          : (input.paymentMethod || "CASH").toUpperCase();

      lines.push(twoColLine("PAYMENT:", singleMethod, cols));
      lines.push(twoColLine("STATUS:", "PAID", cols));
    }
  }

  // Display transaction reference only when actually available
  for (const ref of txnRefs) {
    lines.push(twoColLine("Txn Ref:", ref, cols));
  }

  return lines;
}

export function formatThermalReceipt(
  rawInput: ThermalReceiptInput,
  paperWidth: "58mm" | "80mm" = "80mm"
): {
  paperWidth: "58mm" | "80mm";
  columns: number;
  textLines: string[];
  escPosBase64: string;
  sections: { preQrLines: string[]; qrLines: string[]; postQrLines: string[] };
} {
  const is58mm = paperWidth === "58mm";
  const cols = is58mm ? 32 : 48;
  const eq = "=".repeat(cols);
  const dash = "-".repeat(cols);

  const input = toPrinterInput(rawInput);
  // The receipt header may hold several lines: the name, then an address or phone the owner typed.
  const [typedName = "", ...headerLines] = splitTypedLines(input.restaurantName);
  const nameLine = typedName.toUpperCase();
  const digits = (t: string) => t.replace(/\D/g, "").slice(-10);
  const phoneInHeader = (phone: string) =>
    digits(phone).length === 10 && headerLines.some((l) => digits(l) === digits(phone));

  const lines: string[] = [];
  lines.push(centerLine(input.logoUrl ? `[LOGO] ${nameLine}` : nameLine, cols));
  for (const h of headerLines) lines.push(...wrapPlainLines("", h, cols, "").map((l) => centerLine(l, cols)));
  lines.push(centerLine(input.outletName, cols));
  if (input.outletAddress || input.outletCity) {
    lines.push(
      centerLine([input.outletAddress, input.outletCity].filter(Boolean).join(", "), cols)
    );
  }
  if (input.outletPhone && !phoneInHeader(input.outletPhone)) lines.push(centerLine(`Tel: ${input.outletPhone}`, cols));
  if (input.gstin) lines.push(centerLine(`GSTIN: ${input.gstin}`, cols));
  if (input.fssai) lines.push(centerLine(`FSSAI: ${input.fssai}`, cols));

  lines.push(eq);
  lines.push(centerLine(billTitle(input.gstin).toUpperCase(), cols));
  lines.push(dash);
  lines.push(twoColLine(`Inv: ${input.invoiceNumber}`, input.dateStr, cols));
  lines.push(twoColLine(`Ord: ${input.orderNumber}`, input.timeStr, cols));
  lines.push(
    twoColLine(
      `Type: ${(input.orderType || "DINE_IN").replace("_", " ")}`,
      input.tableName ? `Tbl: ${input.tableName}` : "Counter",
      cols
    )
  );
  if (input.customerName || input.customerPhone) {
    lines.push(
      twoColLine(
        `Guest: ${input.customerName || "Walk-in"}`,
        input.customerPhone || "",
        cols
      )
    );
  }

  lines.push(dash);
  lines.push(twoColLine("ITEM (QTY)", "AMOUNT", cols));
  lines.push(dash);

  for (const it of input.items) {
    const label = `${it.quantity}x ${it.name}`;
    lines.push(...wrapTwoColLines(label, formatReceiptMoney(it.totalPaise), cols));
    if (it.modifiers && it.modifiers.length > 0) {
      for (const m of it.modifiers) {
        if (m.pricePaise) {
          lines.push(...wrapTwoColLines(`  + ${m.name}`, `+${formatReceiptMoney(m.pricePaise)}`, cols));
        } else {
          lines.push(...wrapPlainLines("  + ", m.name, cols));
        }
      }
    }
    if (it.notes) {
      lines.push(...wrapPlainLines("  Note: ", it.notes, cols));
    }
  }

  lines.push(dash);
  lines.push(twoColLine("Subtotal", formatReceiptMoney(input.subtotalPaise), cols));
  if (input.discountPaise > 0) {
    lines.push(twoColLine("Discount", `-${formatReceiptMoney(input.discountPaise)}`, cols));
  }
  if (input.cgstPaise > 0) {
    lines.push(
      twoColLine(
        `CGST (${formatTaxRateLabel(input.cgstRateBps ?? 900)})`,
        formatReceiptMoney(input.cgstPaise),
        cols
      )
    );
  }
  if (input.sgstPaise > 0) {
    lines.push(
      twoColLine(
        `SGST (${formatTaxRateLabel(input.sgstRateBps ?? 900)})`,
        formatReceiptMoney(input.sgstPaise),
        cols
      )
    );
  }
  if (input.otherTaxesPaise > 0) {
    const otherLabel = input.otherTaxRateBps
      ? `Other Tax (${formatTaxRateLabel(input.otherTaxRateBps)})`
      : "Other Taxes";
    lines.push(twoColLine(otherLabel, formatReceiptMoney(input.otherTaxesPaise), cols));
  }
  if (input.cgstPaise === 0 && input.sgstPaise === 0 && input.otherTaxesPaise === 0) {
    lines.push(twoColLine("Taxes (0%)", formatReceiptMoney(0), cols));
  }
  lines.push(eq);
  lines.push(twoColLine("TOTAL AMOUNT", formatReceiptMoney(input.totalPaise), cols));
  lines.push(eq);

  // Payment section based on recorded payments
  lines.push(...formatReceiptPaymentSection(input, cols));

  // Pre-QR text lines
  const preQrLines = [...lines];

  // QR banner lines
  const qrLines: string[] = [];
  let extractedUpiVpa = "";
  if (input.qrData) {
    qrLines.push(dash);
    if (input.qrData.startsWith("upi://")) {
      qrLines.push(centerLine("SCAN TO PAY WITH ANY UPI APP", cols));
      qrLines.push(centerLine("GPay | PhonePe | Paytm | BHIM", cols));
      const upiMatch = input.qrData.match(/pa=([^&]+)/);
      if (upiMatch) extractedUpiVpa = decodeURIComponent(upiMatch[1]);
    } else {
      qrLines.push(centerLine("Scan QR for Digital Invoice PDF", cols));
    }
    qrLines.push(dash);
  }

  // Post-QR lines
  const postQrLines: string[] = [];
  if (extractedUpiVpa) {
    postQrLines.push(centerLine(`UPI ID: ${extractedUpiVpa}`, cols));
    postQrLines.push(dash);
  }
  for (const f of splitTypedLines(input.footerText || "Thank you for dining with us!")) {
    postQrLines.push(...wrapPlainLines("", f, cols, ""));
  }
  postQrLines.push(
    centerLine(
      cols >= 36 ? "Powered by RestroNex - Restaurant OS" : "Powered by RestroNex POS",
      cols
    )
  );

  // Full human-readable textLines array
  const fullTextLines = [...preQrLines, ...qrLines, ...postQrLines];

  // Build authentic ESC/POS binary command stream
  const chunks: Buffer[] = [
    Buffer.from([0x1b, 0x40]), // ESC @ Initialize printer
    Buffer.from([0x1b, 0x61, 0x01]), // Center align
    Buffer.from([0x1b, 0x45, 0x01]), // Bold ON
    Buffer.from(`${nameLine}\n`, "utf8"),
    Buffer.from([0x1b, 0x45, 0x00]), // Bold OFF
    Buffer.from([0x1b, 0x61, 0x00]), // Left align
    Buffer.from(preQrLines.slice(1).join("\n") + "\n", "utf8"),
  ];

  if (input.qrData) {
    // 1. Text header above QR
    chunks.push(
      Buffer.from([0x1b, 0x61, 0x01]), // Center
      Buffer.from(qrLines.join("\n") + "\n", "utf8")
    );

    // 2. Universal Raster Bitmap QR (GS v 0) - supported by 100% of 58mm & 80mm printers
    const rasterBuffer = buildEscPosQrRasterCentered(input.qrData, is58mm);
    if (rasterBuffer.length > 0) {
      chunks.push(rasterBuffer);
    }
  }

  // Footer & Cut
  chunks.push(
    Buffer.from([0x1b, 0x61, 0x01]), // Center
    Buffer.from(postQrLines.join("\n") + "\n\n\n", "utf8"),
    Buffer.from([0x1d, 0x56, 0x42, 0x00]) // GS V 66 0 Partial Cut
  );

  return {
    paperWidth: is58mm ? "58mm" : "80mm",
    columns: cols,
    textLines: fullTextLines,
    escPosBase64: Buffer.concat(chunks).toString("base64"),
    sections: { preQrLines, qrLines, postQrLines },
  };
}

/**
 * Printer-ready receipt. ASCII receipts keep the compact native-text ESC/POS stream.
 * Receipts with Tamil (or any non-ASCII) text use mixed encoding: ASCII lines stay native
 * text, and only lines containing Tamil are rendered as ESC/POS raster lines with the bundled
 * Noto Sans Tamil font, because printer code pages cannot show them. (Before Phase 9 every
 * line was rasterized, ~7x more data and paper-feed time.) If rendering fails, the text
 * stream is kept so a receipt still prints, and `rendering` says so.
 */
export async function formatThermalReceiptForPrinter(
  input: ThermalReceiptInput,
  paperWidth: "58mm" | "80mm" = "80mm"
): Promise<ReturnType<typeof formatThermalReceipt> & { rendering: "TEXT" | "RASTER" | "TEXT_FALLBACK" }> {
  const formatted = formatThermalReceipt(input, paperWidth);
  const { needsRasterReceipt, encodeMixedLines } = await import("./receipt-raster");
  if (!needsRasterReceipt(formatted.textLines)) return { ...formatted, rendering: "TEXT" };
  try {
    const { preQrLines, qrLines, postQrLines } = formatted.sections;
    const cols = formatted.columns;
    const chunks: Buffer[] = [Buffer.from([0x1b, 0x40])]; // ESC @
    chunks.push(await encodeMixedLines(preQrLines, cols, formatted.paperWidth));
    if (input.qrData) {
      chunks.push(await encodeMixedLines(qrLines, cols, formatted.paperWidth, preQrLines.length));
      const qr = buildEscPosQrRasterCentered(input.qrData, formatted.paperWidth === "58mm");
      if (qr.length > 0) chunks.push(qr);
    }
    chunks.push(await encodeMixedLines(postQrLines, cols, formatted.paperWidth, preQrLines.length + qrLines.length));
    chunks.push(Buffer.from([0x0a, 0x0a, 0x0a]), Buffer.from([0x1d, 0x56, 0x42, 0x00])); // feed + partial cut
    return { ...formatted, escPosBase64: Buffer.concat(chunks).toString("base64"), rendering: "RASTER" };
  } catch (err) {
    console.error("[ESC/POS] Raster receipt rendering failed; falling back to text:", err);
    return { ...formatted, rendering: "TEXT_FALLBACK" };
  }
}

function isPrivateIpAddress(host: string): boolean {
  const h = host.trim().toLowerCase();
  if (h === "localhost" || h === "127.0.0.1" || h === "::1") return true;
  if (h.startsWith("192.168.") || h.startsWith("10.")) return true;
  const match = /^172\.(\d+)\./.exec(h);
  if (match) {
    const second = Number(match[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export async function sendRawEscPosTcp(
  connectionString: string,
  payloadBuf: Buffer,
  timeoutMs = 2000
): Promise<{ ok: boolean; error?: string; code?: string }> {
  const [rawHost, rawPort] = connectionString.trim().split(":");
  const host = rawHost?.trim();
  const port = Number(rawPort) || 9100;

  if (!host) {
    return { ok: false, error: "Printer IP address is missing", code: "INVALID_ADDRESS" };
  }

  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (res: { ok: boolean; error?: string; code?: string }) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {}
      resolve(res);
    };

    socket.setTimeout(timeoutMs);
    socket.on("timeout", () => {
      finish({ ok: false, error: `Printer ${host}:${port} timed out (offline)`, code: "ETIMEDOUT" });
    });
    socket.on("error", (err: any) => {
      finish({
        ok: false,
        error: err?.message || `Printer ${host}:${port} unreachable`,
        code: err?.code || "ECONNREFUSED",
      });
    });
    socket.connect(port, host, () => {
      socket.write(payloadBuf, (writeErr) => {
        if (writeErr) {
          finish({ ok: false, error: writeErr.message, code: "WRITE_ERROR" });
        } else {
          socket.end(() => finish({ ok: true }));
        }
      });
    });
  });
}

export async function sendToLocalBridge(
  bridgeUrl: string,
  payload: { jobId: string; printerName: string; paperWidth: string; escPosBase64: string; textLines: string[] },
  timeoutMs = 2500
): Promise<{ ok: boolean; status: PrintStatus; error?: string }> {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const endpoint = `${bridgeUrl.replace(/\/$/, "")}/print`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: "OFFLINE",
        error: json.error || `Local Print Bridge returned HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      status: json.printed === true ? "PRINTED" : "PRINT_REQUESTED",
    };
  } catch (err: any) {
    return {
      ok: false,
      status: "OFFLINE",
      error: err?.name === "AbortError" ? "Print bridge timed out" : err?.message || "Bridge unreachable",
    };
  } finally {
    clearTimeout(tid);
  }
}

export async function selectOutletBillingPrinter(
  tenantId: string,
  outletId: string,
  options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
) {
  const runQuery = (db: Prisma.TransactionClient | typeof prisma) =>
    db.printerDevice.findMany({
      where: { tenantId, outletId },
      include: { routingRules: true },
      orderBy: [{ isDefaultBilling: "desc" }, { createdAt: "asc" }],
    });

  const candidates =
    options?.tx || options?.rlsContext
      ? await withOptionalRlsTransaction(
          options.rlsContext || { tenantId, outletId, accessMode: "tenant_member" },
          (dbTx) => runQuery(dbTx),
          { tx: options?.tx }
        )
      : await runQuery(prisma);

  if (candidates.length === 0) return null;

  const billingExplicit = candidates.find(
    (p) =>
      p.isDefaultBilling ||
      p.station === "BILLING" ||
      p.routingRules.some((r) => r.printBill)
  );
  return billingExplicit || candidates[0];
}

export type PrintTransportOverride = (job: {
  printer: { id: string; name: string; type: string; paperWidth: string; connectionString: string | null; bridgeUrl: string | null };
  escPosBase64: string;
  textLines: string[];
}) => Promise<{ status: PrintStatus; error?: string }>;

/**
 * Selects the outlet's default billing printer, builds 58mm/80mm ESC/POS + structured payload,
 * records an idempotent PrintJob, and executes independent dispatch cleanly.
 * Never throws or blocks POS bill closing.
 */
export async function queueAndDispatchBillPrintJob(
  orderId: string,
  options?: {
    forcePaperWidth?: "58mm" | "80mm";
    baseUrl?: string;
    transport?: PrintTransportOverride;
    rlsContext?: RlsContextParams;
    isReprint?: boolean;
  }
): Promise<{
  jobId: string | null;
  status: PrintStatus;
  paperWidth: "58mm" | "80mm";
  printerId: string | null;
  printerName: string | null;
  printerType: string | null;
  requiresClientDispatch: boolean;
  deduplicated?: boolean;
  escPosBase64?: string;
  textLines?: string[];
  qrData?: string | null;
  error?: string;
}> {
  const runDb = async <T>(
    fn: (db: Prisma.TransactionClient | typeof prisma, tx?: Prisma.TransactionClient) => Promise<T>
  ): Promise<T> => {
    if (options?.rlsContext) {
      return withOptionalRlsTransaction(options.rlsContext, (dbTx) => fn(dbTx, dbTx));
    }
    return fn(prisma, undefined);
  };

  try {
    const setup = await runDb(async (db, dbTx) => {
      const order = await db.order.findUnique({
        where: { id: orderId },
        include: {
          tenant: { include: { settings: true } },
          outlet: true,
          items: {
            include: {
              addons: true,
            },
          },
          invoice: true,
          table: true,
          payments: { orderBy: { createdAt: "asc" } },
        },
      });

      if (!order) {
        return {
          early: {
            jobId: null,
            status: "FAILED" as PrintStatus,
            paperWidth: "80mm" as const,
            printerId: null,
            printerName: null,
            printerType: null,
            requiresClientDispatch: false,
            error: "Order not found",
          },
        };
      }

      const setting = order.tenant.settings;
      const printer = await selectOutletBillingPrinter(order.tenantId, order.outletId, { tx: dbTx });

      if (setting && setting.autoPrintBill === false) {
        await db.order
          .update({ where: { id: order.id }, data: { printStatus: "NOT_CONFIGURED" } })
          .catch(() => {});
        return {
          early: {
            jobId: null,
            status: "NOT_CONFIGURED" as PrintStatus,
            paperWidth: (printer?.paperWidth === "58mm" ? "58mm" : "80mm") as "58mm" | "80mm",
            printerId: printer?.id || null,
            printerName: printer?.name || null,
            printerType: printer?.type || null,
            requiresClientDispatch: false,
            error: "Automatic receipt printing is disabled in settings",
          },
        };
      }

      const effectivePrinterType = printer?.type || "OS_PRINT_SERVICE";
      const effectivePrinterName = printer?.name || "Counter Thermal Printer (Browser / OS)";
      const paperWidth: "58mm" | "80mm" =
        options?.forcePaperWidth || (printer?.paperWidth === "58mm" ? "58mm" : "80mm");

      const idempotencyKey = options?.isReprint
        ? `bill_reprint_${order.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        : `bill_print_${order.id}`;
      const existingJob = options?.isReprint
        ? null
        : await db.printJob.findUnique({
            where: {
              tenantId_idempotencyKey: {
                tenantId: order.tenantId,
                idempotencyKey,
              },
            },
          });

      const taxConfigs = await db.taxConfig
        .findMany({
          where: { tenantId: order.tenantId },
          select: { name: true, rateBps: true, isActive: true },
        })
        .catch(() => []);
      const taxablePaise = Math.max(0, order.subtotalPaise - order.discountPaise);
      const taxBreakdown = resolveInvoiceTaxBreakdown({
        taxConfigs,
        taxablePaise,
        recordedTaxPaise: order.taxPaise,
      });

      const invoiceNumber =
        order.invoice?.invoiceNumber || `INV-${order.orderNumber.replace("ORD-", "")}`;

      const orderDate = new Date(order.createdAt);
      const payment = order.payments?.[0];
      const isPaid = order.isPaid || payment?.status === "COMPLETED";

      const paymentGateway = await db.tenantPaymentGatewayConfig.findUnique({
        where: { tenantId: order.tenantId },
      });
      const upiVpa =
        paymentGateway?.isEnabled !== false && paymentGateway?.upiManualEnabled !== false
          ? normalizeValidUpiVpa(paymentGateway?.keyId)
          : null;
      const merchantName =
        paymentGateway?.merchantName || splitTypedLines(setting?.receiptHeader || "")[0] || order.tenant.name || "Restaurant";
      const upiQrString = buildUpiDeepLink({
        upiId: upiVpa,
        merchantName,
        amountPaise: order.totalPaise,
        transactionNote: `Bill for ${invoiceNumber}`,
      });

      const qrData =
        (printer ? printer.qrEnabled : true) && setting?.qrFooterEnabled !== false
          ? (!isPaid && upiQrString
              ? upiQrString
              : (order.invoice?.fileUrl ||
                 buildSignedInvoicePdfUrl(order.tenantId, invoiceNumber, options?.baseUrl)))
          : null;

      if (existingJob) {
        const parsed = existingJob.contentJson ? JSON.parse(existingJob.contentJson) : {};
        return {
          early: {
            jobId: existingJob.id,
            status: existingJob.status as PrintStatus,
            paperWidth: (existingJob.paperWidth === "58mm" ? "58mm" : "80mm") as "58mm" | "80mm",
            printerId: existingJob.printerId,
            printerName: printer?.name || effectivePrinterName,
            printerType: printer?.type || effectivePrinterType,
            requiresClientDispatch: existingJob.status === "QUEUED",
            deduplicated: true,
            escPosBase64: parsed.escPosBase64,
            textLines: parsed.textLines,
            qrData: parsed.qrData || qrData,
            error: existingJob.lastError || undefined,
          },
        };
      }

      const receiptInput: ThermalReceiptInput = {
        restaurantName: setting?.receiptHeader || order.tenant.name,
        logoUrl: setting?.logoUrl || order.tenant.logoUrl || null,
        outletName: order.outlet.name,
        outletAddress: order.outlet.address,
        outletCity: order.outlet.city,
        outletPhone: order.outlet.phone,
        gstin: setting?.gstNumber || null,
        fssai: setting?.fssaiNumber || null,
        invoiceNumber,
        orderNumber: order.orderNumber,
        dateStr: orderDate.toLocaleDateString("en-IN", {
          timeZone: normalizeTimeZone(order.tenant.timeZone),
          day: "2-digit",
          month: "short",
          year: "numeric",
        }),
        timeStr: orderDate.toLocaleTimeString("en-IN", {
          timeZone: normalizeTimeZone(order.tenant.timeZone),
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        }),
        orderType: order.type,
        tableName: order.table?.number || null,
        customerName: order.customerName || "Walk-in Guest",
        customerPhone: order.customerPhone || null,
        items: order.items.map((it: any) => {
          let modifiers: any[] = [];
          if (Array.isArray(it.addons) && it.addons.length > 0) {
            modifiers = it.addons.map((a: any) => ({
              name: a.optionNameSnapshot,
              pricePaise: a.pricePaiseSnapshot,
            }));
          } else if (it.modifiersJson) {
            try {
              const parsed = JSON.parse(it.modifiersJson);
              if (Array.isArray(parsed)) modifiers = parsed;
            } catch {}
          }
          return {
            name: it.name,
            quantity: it.quantity,
            unitPricePaise: it.unitPricePaise,
            totalPaise: it.totalPaise,
            modifiers,
            notes: it.notes || null,
          };
        }),
        subtotalPaise: order.subtotalPaise,
        discountPaise: order.discountPaise,
        cgstPaise: taxBreakdown.cgstPaise,
        sgstPaise: taxBreakdown.sgstPaise,
        otherTaxesPaise: (order.serviceChargePaise || 0) + taxBreakdown.otherTaxPaise,
        cgstRateBps: taxBreakdown.cgstBps,
        sgstRateBps: taxBreakdown.sgstBps,
        otherTaxRateBps: taxBreakdown.otherTaxBps,
        totalPaise: order.totalPaise,
        payments: (order.payments || []).map((p: any) => ({
          method: p.method,
          amountPaise: p.amountPaise,
          status: p.status,
          reference: p.reference,
        })),
        paymentMethod: payment?.method || (isPaid ? "UPI" : "UNPAID"),
        paymentStatus: isPaid ? "PAID" : "UNPAID",
        transactionId: payment?.reference || null,
        qrData,
        footerText: setting?.receiptFooter || "Thank you for choosing us!",
      };

      const formatted = await formatThermalReceiptForPrinter(receiptInput, paperWidth);
      const contentPayload = {
        invoiceNumber,
        orderNumber: order.orderNumber,
        paperWidth,
        printerType: effectivePrinterType,
        qrData,
        textLines: formatted.textLines,
        escPosBase64: formatted.escPosBase64,
      };

      const receipt = {
        paperWidth,
        printerName: effectivePrinterName,
        printerType: effectivePrinterType,
        escPosBase64: formatted.escPosBase64,
        textLines: formatted.textLines,
        qrData,
      };

      // Without a printer the browser prints, so the job is handed over here (as dispatchPrintJob would)
      const [job] = await db.printJob.createManyAndReturn({
        data: [
          {
            tenantId: order.tenantId,
            outletId: order.outletId,
            printerId: printer?.id || null,
            orderId: order.id,
            idempotencyKey,
            jobType: "BILL",
            paperWidth,
            contentJson: JSON.stringify(contentPayload),
            ...(printer
              ? { status: "QUEUED" }
              : { status: "PRINT_REQUESTED", attempts: 1, dispatchedAt: new Date() }),
          },
        ],
        skipDuplicates: true,
      });

      if (!job) {
        // Another request queued this bill first
        const raceJob = await db.printJob.findUniqueOrThrow({
          where: { tenantId_idempotencyKey: { tenantId: order.tenantId, idempotencyKey } },
        });
        return {
          early: {
            ...receipt,
            jobId: raceJob.id,
            status: raceJob.status as PrintStatus,
            printerId: raceJob.printerId,
            requiresClientDispatch: raceJob.status === "QUEUED" || !raceJob.printerId,
          },
        };
      }

      if (!printer) {
        await db.order.updateMany({ where: { id: order.id }, data: { printStatus: "PRINT_REQUESTED" } });
        return {
          early: {
            ...receipt,
            jobId: job.id,
            status: "PRINT_REQUESTED" as PrintStatus,
            printerId: null,
            requiresClientDispatch: true,
          },
        };
      }

      return { early: null, job, printer, receipt };
    });

    if (setup.early) return setup.early;
    const { job, printer, receipt } = setup;

    const dispatched = await dispatchPrintJob(job.id, options?.transport, {
      rlsContext: options?.rlsContext,
    });

    return {
      ...receipt,
      jobId: job.id,
      status: dispatched.status,
      printerId: printer.id,
      requiresClientDispatch: dispatched.requiresClientDispatch,
      error: dispatched.error,
    };
  } catch (err: any) {
    console.error("[ThermalPrint] queueAndDispatchBillPrintJob error:", err);
    return {
      jobId: null,
      status: "FAILED",
      paperWidth: "80mm",
      printerId: null,
      printerName: null,
      printerType: null,
      requiresClientDispatch: false,
      error: err.message || "Print queue error",
    };
  }
}

export async function dispatchPrintJob(
  jobId: string,
  transportOverride?: PrintTransportOverride,
  options?: { rlsContext?: RlsContextParams }
): Promise<{
  status: PrintStatus;
  requiresClientDispatch: boolean;
  error?: string;
}> {
  const runDb = async <T>(
    fn: (db: Prisma.TransactionClient | typeof prisma) => Promise<T>
  ): Promise<T> => {
    if (options?.rlsContext) {
      return withOptionalRlsTransaction(options.rlsContext, (dbTx) => fn(dbTx));
    }
    return fn(prisma);
  };

  const preflight = await runDb(async (db) => {
    const job = await db.printJob.findUnique({
      where: { id: jobId },
      include: { printer: true },
    });

    if (!job) return { early: { status: "FAILED" as PrintStatus, requiresClientDispatch: false, error: "Print job not found" } };
    if (job.status === "PRINTED") {
      return { early: { status: "PRINTED" as PrintStatus, requiresClientDispatch: false } };
    }

    const printer = job.printer;
    if (!printer) {
      await db.printJob.update({
        where: { id: job.id },
        data: { status: "PRINT_REQUESTED", attempts: { increment: 1 }, dispatchedAt: new Date() },
      });
      if (job.orderId) {
        await db.order
          .update({ where: { id: job.orderId }, data: { printStatus: "PRINT_REQUESTED" } })
          .catch(() => {});
      }
      return { early: { status: "PRINT_REQUESTED" as PrintStatus, requiresClientDispatch: true } };
    }

    const claimed = await db.printJob.updateMany({
      where: {
        id: job.id,
        tenantId: job.tenantId,
        status: { in: ["PENDING", "QUEUED", "OFFLINE", "FAILED"] },
      },
      data: { status: "PRINTING", attempts: { increment: 1 }, dispatchedAt: new Date() },
    });
    if (claimed.count === 0) {
      return { early: { status: job.status as PrintStatus, requiresClientDispatch: false } };
    }

    return { early: null, job, printer };
  });

  if (preflight.early) return preflight.early;
  const { job, printer } = preflight;

  const parsed = job.contentJson ? JSON.parse(job.contentJson) : {};
  const escPosBase64: string = parsed.escPosBase64 || "";
  const textLines: string[] = Array.isArray(parsed.textLines) ? parsed.textLines : [];

  let finalStatus: PrintStatus = "QUEUED";
  let requiresClientDispatch = false;
  let errorMsg: string | undefined;

  if (transportOverride) {
    const overrideRes = await transportOverride({
      printer,
      escPosBase64,
      textLines,
    });
    finalStatus = overrideRes.status;
    errorMsg = overrideRes.error;
  } else if (printer.type === "NETWORK_LAN") {
    if (printer.bridgeUrl && !isPrivateIpAddress(new URL(printer.bridgeUrl).hostname)) {
      const br = await sendToLocalBridge(printer.bridgeUrl, {
        jobId: job.id,
        printerName: printer.name,
        paperWidth: job.paperWidth,
        escPosBase64,
        textLines,
      });
      finalStatus = br.status;
      errorMsg = br.error;
    } else if (printer.connectionString) {
      const host = printer.connectionString.split(":")[0]?.trim() || "";
      const isCloudVercel = Boolean(process.env.VERCEL);
      if (isCloudVercel && isPrivateIpAddress(host)) {
        finalStatus = "QUEUED";
        requiresClientDispatch = true;
      } else {
        const tcp = await sendRawEscPosTcp(
          printer.connectionString,
          Buffer.from(escPosBase64, "base64"),
          1800
        );
        if (tcp.ok) {
          finalStatus = "PRINTED";
        } else {
          finalStatus = "OFFLINE";
          errorMsg = tcp.error;
        }
      }
    } else {
      finalStatus = "OFFLINE";
      errorMsg = "Printer LAN IP:Port is not configured";
    }
  } else if (printer.type === "LOCAL_BRIDGE") {
    if (printer.bridgeUrl) {
      let host = "";
      try {
        host = new URL(printer.bridgeUrl).hostname;
      } catch {}
      if (Boolean(process.env.VERCEL) && (!host || isPrivateIpAddress(host))) {
        finalStatus = "QUEUED";
        requiresClientDispatch = true;
      } else {
        const br = await sendToLocalBridge(printer.bridgeUrl, {
          jobId: job.id,
          printerName: printer.name,
          paperWidth: job.paperWidth,
          escPosBase64,
          textLines,
        });
        finalStatus = br.status;
        errorMsg = br.error;
      }
    } else {
      finalStatus = "QUEUED";
      requiresClientDispatch = true;
    }
  } else {
    finalStatus = "QUEUED";
    requiresClientDispatch = true;
  }

  const now = new Date();
  const nextAttempts = job.attempts + 1;
  const nextRetryAt =
    (finalStatus === "OFFLINE" || finalStatus === "FAILED") && nextAttempts < job.maxRetries
      ? new Date(Date.now() + 60_000 * Math.pow(2, job.attempts))
      : null;

  await runDb(async (db) => {
    await db.printJob.update({
      where: { id: job.id },
      data: {
        status: finalStatus,
        lastError: errorMsg || null,
        printedAt: finalStatus === "PRINTED" ? now : undefined,
        nextRetryAt,
      },
    });

    if (finalStatus === "PRINTED" || finalStatus === "OFFLINE") {
      await db.printerDevice
        .update({
          where: { id: printer.id },
          data: {
            status: finalStatus === "PRINTED" ? "CONNECTED" : "OFFLINE",
            lastActiveAt: finalStatus === "PRINTED" ? now : undefined,
          },
        })
        .catch(() => {});
    }

    if (job.orderId) {
      await db.order
        .update({
          where: { id: job.orderId },
          data: { printStatus: finalStatus },
        })
        .catch(() => {});
    }
  });

  return {
    status: finalStatus,
    requiresClientDispatch,
    error: errorMsg,
  };
}

