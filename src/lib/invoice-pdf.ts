import { billTitle } from "./receipt-display";
import fs from "fs";
import path from "path";
import PDFDocument from "pdfkit";
import { formatINR, formatTaxRateLabel } from "./money";

export interface BundledInvoiceFonts {
  fontsDir: string;
  sansRegularPath: string;
  sansBoldPath: string;
  tamilRegularPath: string | null;
  tamilBoldPath: string | null;
}

const FONT_FILE_NAMES = {
  sansRegular: "NotoSans-Regular.ttf",
  sansBold: "NotoSans-Bold.ttf",
  tamilRegular: "NotoSansTamil-Regular.ttf",
  tamilBold: "NotoSansTamil-Bold.ttf",
} as const;

let cachedBundledFonts: BundledInvoiceFonts | null = null;

function resolveExistingFontFile(candidateDirs: string[], filename: string): string | null {
  for (const dir of candidateDirs) {
    const fullPath = path.join(dir, filename);
    try {
      if (fs.existsSync(fullPath)) {
        return fullPath;
      }
    } catch {}
  }
  return null;
}

/**
 * Resolves project-bundled SIL Open Font License 1.1 fonts without relying
 * on undocumented OS system font directories.
 */
export function resolveBundledInvoiceFonts(): BundledInvoiceFonts {
  if (cachedBundledFonts) {
    return cachedBundledFonts;
  }

  const candidateDirs = [
    path.join(process.cwd(), "assets", "fonts"),
    path.resolve(__dirname, "../../assets/fonts"),
    path.resolve(__dirname, "../../../assets/fonts"),
  ];

  const sansRegularPath = resolveExistingFontFile(candidateDirs, FONT_FILE_NAMES.sansRegular);
  const sansBoldPath =
    resolveExistingFontFile(candidateDirs, FONT_FILE_NAMES.sansBold) || sansRegularPath;
  if (!sansRegularPath || !sansBoldPath) {
    throw new Error(
      `PDF_BUNDLED_FONT_MISSING: Expected ${FONT_FILE_NAMES.sansRegular} under assets/fonts (checked: ${candidateDirs.join(", ")})`
    );
  }

  const tamilRegularPath = resolveExistingFontFile(candidateDirs, FONT_FILE_NAMES.tamilRegular);
  const tamilBoldPath =
    resolveExistingFontFile(candidateDirs, FONT_FILE_NAMES.tamilBold) || tamilRegularPath;

  cachedBundledFonts = {
    fontsDir: path.dirname(sansRegularPath),
    sansRegularPath,
    sansBoldPath,
    tamilRegularPath,
    tamilBoldPath,
  };
  return cachedBundledFonts;
}

export function resetBundledInvoiceFontsCache(): void {
  cachedBundledFonts = null;
}

const TAMIL_RUN_REGEX = /([\u0B80-\u0BFF]+(?:[ \t]+[\u0B80-\u0BFF]+)*)/g;

interface TextScriptRun {
  text: string;
  isTamil: boolean;
}

export function splitUnicodeScriptRuns(text: string, hasTamilFont: boolean): TextScriptRun[] {
  if (!text) return [{ text: "", isTamil: false }];
  if (!hasTamilFont || !/[\u0B80-\u0BFF]/.test(text)) {
    return [{ text, isTamil: false }];
  }

  const runs: TextScriptRun[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(TAMIL_RUN_REGEX)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      runs.push({ text: text.slice(lastIndex, idx), isTamil: false });
    }
    runs.push({ text: match[0], isTamil: true });
    lastIndex = idx + match[0].length;
  }
  if (lastIndex < text.length) {
    runs.push({ text: text.slice(lastIndex), isTamil: false });
  }
  return runs.length > 0 ? runs : [{ text, isTamil: false }];
}

function getRunFontName(isTamil: boolean, bold: boolean, hasTamilFont: boolean): string {
  if (isTamil && hasTamilFont) {
    return bold ? "RestroTamilBold" : "RestroTamil";
  }
  return bold ? "RestroSansBold" : "RestroSans";
}

function measureMixedTextHeight(
  doc: PDFKit.PDFDocument,
  text: string,
  fontSize: number,
  bold: boolean,
  width: number,
  hasTamilFont: boolean
): number {
  const runs = splitUnicodeScriptRuns(text, hasTamilFont);
  if (runs.length === 1) {
    doc.font(getRunFontName(runs[0].isTamil, bold, hasTamilFont)).fontSize(fontSize);
    return doc.heightOfString(runs[0].text, { width });
  }

  // Compute combined width across Tamil & Latin runs so wrapped line counts remain accurate
  let totalWidth = 0;
  let maxSingleRunHeight = 0;
  for (const run of runs) {
    doc.font(getRunFontName(run.isTamil, bold, hasTamilFont)).fontSize(fontSize);
    totalWidth += doc.widthOfString(run.text);
    maxSingleRunHeight = Math.max(maxSingleRunHeight, doc.currentLineHeight());
  }
  const estimatedLines = Math.max(1, Math.ceil(totalWidth / Math.max(width - 4, 1)));
  return estimatedLines * maxSingleRunHeight;
}

function drawMixedText(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  y: number,
  options: {
    width?: number;
    align?: "left" | "center" | "right" | "justify";
    ellipsis?: boolean;
    bold?: boolean;
    fontSize?: number;
    hasTamilFont: boolean;
  }
): void {
  const bold = options.bold ?? false;
  const fontSize = options.fontSize;
  if (fontSize) doc.fontSize(fontSize);

  const runs = splitUnicodeScriptRuns(text, options.hasTamilFont);
  const textOpts: PDFKit.Mixins.TextOptions = {};
  if (options.width !== undefined) textOpts.width = options.width;
  if (options.align) textOpts.align = options.align;
  if (options.ellipsis) textOpts.ellipsis = true;

  if (runs.length === 1) {
    doc.font(getRunFontName(runs[0].isTamil, bold, options.hasTamilFont));
    doc.text(runs[0].text, x, y, textOpts);
    return;
  }

  runs.forEach((run, index) => {
    const isFirst = index === 0;
    const isLast = index === runs.length - 1;
    doc.font(getRunFontName(run.isTamil, bold, options.hasTamilFont));
    const runOpts: PDFKit.Mixins.TextOptions = {
      ...textOpts,
      continued: !isLast,
    };
    if (isLast && options.ellipsis) {
      runOpts.ellipsis = true;
    } else {
      delete runOpts.ellipsis;
    }
    if (isFirst) {
      doc.text(run.text, x, y, runOpts);
    } else {
      doc.text(run.text, runOpts);
    }
  });
}

export interface InvoicePDFItem {
  name: string;
  quantity: number;
  unitPricePaise: number;
  totalPaise: number;
  modifiers?: Array<{ name: string; pricePaise?: number }>;
  notes?: string | null;
}

export interface InvoicePDFData {
  restaurantName: string;
  outletName: string;
  outletAddress?: string | null;
  outletCity?: string | null;
  outletPhone?: string | null;
  gstin?: string | null;
  fssai?: string | null;
  invoiceNumber: string;
  orderNumber: string;
  date: string; // e.g. "06 Nov 2026"
  time: string; // e.g. "06:15 PM"
  orderType: string; // "DINE_IN", "TAKEAWAY", "DELIVERY", "QR"
  tableName?: string | null;
  staffName?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  items: InvoicePDFItem[];
  subtotalPaise: number;
  discountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  otherTaxesPaise?: number;
  cgstRateBps?: number;
  sgstRateBps?: number;
  otherTaxRateBps?: number;
  totalPaise: number;
  paymentMethod: string;
  paymentStatus: "PAID" | "UNPAID" | "REFUNDED";
  transactionId?: string | null;
}

export async function generateInvoicePDF(data: InvoicePDFData): Promise<Buffer> {
  const fonts = resolveBundledInvoiceFonts();

  return new Promise((resolve, reject) => {
    try {
      // Pass bundled TTF path as initial font so PDFDocument never triggers #standard-fonts/Helvetica
      const doc = new PDFDocument({
        size: "A4",
        margin: 36,
        font: fonts.sansRegularPath,
        info: {
          Title: `${billTitle(data.gstin)} - ${data.invoiceNumber}`,
          Author: data.restaurantName || "RestroNex Restaurant OS",
          Subject: `Invoice ${data.invoiceNumber} for Order ${data.orderNumber}`,
        },
      });

      const buffers: Buffer[] = [];
      doc.on("data", (chunk: Buffer) => buffers.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(buffers)));
      doc.on("error", (err) => reject(err));

      doc.registerFont("RestroSans", fonts.sansRegularPath);
      doc.registerFont("RestroSansBold", fonts.sansBoldPath);

      const hasTamilFont = Boolean(fonts.tamilRegularPath && fonts.tamilBoldPath);
      if (fonts.tamilRegularPath && fonts.tamilBoldPath) {
        doc.registerFont("RestroTamil", fonts.tamilRegularPath);
        doc.registerFont("RestroTamilBold", fonts.tamilBoldPath);
      }

      const fontName = (bold = false) => (bold ? "RestroSansBold" : "RestroSans");
      const fmtPdfINR = (paise: number) => formatINR(paise);

      const primaryColor = "#C2322B";
      const textColor = "#17181C";
      const mutedColor = "#718078";
      const borderColor = "#E5EBE7";
      const lightBg = "#F8FAF9";

      // 1. Top Brand Header
      doc.rect(36, 36, 523, 72).fill(primaryColor);

      doc.fillColor("#FFFFFF");
      drawMixedText(doc, data.restaurantName || "RESTRONEX RESTAURANT", 50, 48, {
        width: 320,
        ellipsis: true,
        bold: true,
        fontSize: 18,
        hasTamilFont,
      });

      doc.fillColor("#FDECEB");
      const outletLine = [data.outletName, data.outletAddress, data.outletCity].filter(Boolean).join(", ");
      drawMixedText(doc, outletLine || "Modern Dining Experience", 50, 72, {
        width: 340,
        ellipsis: true,
        bold: false,
        fontSize: 9,
        hasTamilFont,
      });

      const taxRegLine = [data.gstin ? `GSTIN: ${data.gstin}` : null, data.fssai ? `FSSAI: ${data.fssai}` : null]
        .filter(Boolean)
        .join(" • ");
      if (taxRegLine) {
        drawMixedText(doc, taxRegLine, 50, 86, {
          width: 340,
          ellipsis: true,
          bold: false,
          fontSize: 9,
          hasTamilFont,
        });
      }

      // TAX INVOICE title on top-right
      doc.fillColor("#FFFFFF").fontSize(15).font(fontName(true));
      doc.text(billTitle(data.gstin).toUpperCase(), 380, 50, { width: 165, align: "right" });

      doc.fillColor("#FDECEB").fontSize(10).font(fontName(true));
      doc.text(data.invoiceNumber, 380, 70, { width: 165, align: "right" });

      doc.fontSize(8).font(fontName(false));
      doc.text(`${data.date} • ${data.time}`, 380, 86, { width: 165, align: "right" });

      // 2. Invoice Details Grid (Two columns)
      let currentY = 120;
      doc.rect(36, currentY, 523, 85).fillAndStroke(lightBg, borderColor);

      // Left Column: Order details
      doc.fillColor(primaryColor).fontSize(8).font(fontName(true));
      doc.text("BILL & TABLE DETAILS", 48, currentY + 10);

      doc.fillColor(mutedColor).fontSize(8).font(fontName(false));
      doc.text("Order ID:", 48, currentY + 26);
      doc.text("Order Type:", 48, currentY + 39);
      doc.text("Table:", 48, currentY + 52);
      doc.text("Served By:", 48, currentY + 65);

      doc.fillColor(textColor).font(fontName(true));
      doc.text(data.orderNumber, 105, currentY + 26, { width: 190, ellipsis: true });
      doc.text((data.orderType || "DINE_IN").replace("_", " "), 105, currentY + 39, {
        width: 190,
        ellipsis: true,
      });
      drawMixedText(doc, data.tableName || "Counter / Takeaway", 105, currentY + 52, {
        width: 190,
        ellipsis: true,
        bold: true,
        fontSize: 8,
        hasTamilFont,
      });
      drawMixedText(doc, data.staffName || "Staff POS", 105, currentY + 65, {
        width: 190,
        ellipsis: true,
        bold: true,
        fontSize: 8,
        hasTamilFont,
      });

      // Right Column: Customer & Payment Details
      doc.fillColor(primaryColor).fontSize(8).font(fontName(true));
      doc.text("CUSTOMER & PAYMENT", 310, currentY + 10);

      doc.fillColor(mutedColor).fontSize(8).font(fontName(false));
      doc.text("Customer:", 310, currentY + 26);
      doc.text("Phone:", 310, currentY + 39);
      doc.text("Payment:", 310, currentY + 52);
      doc.text("Status:", 310, currentY + 65);

      doc.fillColor(textColor);
      drawMixedText(doc, data.customerName || "Walk-in Guest", 370, currentY + 26, {
        width: 180,
        ellipsis: true,
        bold: true,
        fontSize: 8,
        hasTamilFont,
      });
      doc.font(fontName(true)).fontSize(8);
      doc.text(data.customerPhone || "N/A", 370, currentY + 39, { width: 180, ellipsis: true });
      doc.text(data.paymentMethod || "UPI / CASH", 370, currentY + 52, { width: 180, ellipsis: true });

      const isPaid = data.paymentStatus === "PAID";
      doc.fillColor(isPaid ? "#16845B" : "#DC2626").font(fontName(true));
      doc.text(data.paymentStatus, 370, currentY + 65);

      // 3. Itemized Table
      const renderTableHeader = (yPos: number) => {
        doc.rect(36, yPos, 523, 22).fill(primaryColor);
        doc.fillColor("#FFFFFF").fontSize(8).font(fontName(true));
        doc.text("#", 45, yPos + 7);
        doc.text("ITEM DESCRIPTION", 75, yPos + 7);
        doc.text("QTY", 330, yPos + 7, { width: 40, align: "center" });
        doc.text("UNIT PRICE", 380, yPos + 7, { width: 75, align: "right" });
        doc.text("AMOUNT (INR)", 465, yPos + 7, { width: 80, align: "right" });
      };

      currentY = 220;
      renderTableHeader(currentY);

      currentY += 22;

      data.items.forEach((item, index) => {
        const nameHeight = measureMixedTextHeight(doc, item.name, 8.5, true, 245, hasTamilFont);
        const extraLines = (item.modifiers?.length || 0) + (item.notes ? 1 : 0);
        const rowHeight = Math.max(20, Math.ceil(nameHeight) + 10) + extraLines * 11;

        if (currentY + rowHeight > 710) {
          doc.addPage();
          currentY = 42;
          renderTableHeader(currentY);
          currentY += 22;
        }

        const rowBg = index % 2 === 0 ? "#FFFFFF" : "#F8FAF9";
        doc.rect(36, currentY, 523, rowHeight).fillAndStroke(rowBg, borderColor);

        doc.fillColor(mutedColor).fontSize(8).font(fontName(false)).text(String(index + 1), 45, currentY + 6);
        doc.fillColor(textColor);
        drawMixedText(doc, item.name, 75, currentY + 6, {
          width: 245,
          bold: true,
          fontSize: 8.5,
          hasTamilFont,
        });
        doc.font(fontName(false)).fontSize(8.5).text(String(item.quantity), 330, currentY + 6, {
          width: 40,
          align: "center",
        });
        doc.text(fmtPdfINR(item.unitPricePaise), 380, currentY + 6, { width: 75, align: "right" });
        doc.font(fontName(true)).text(fmtPdfINR(item.totalPaise), 465, currentY + 6, {
          width: 80,
          align: "right",
        });

        let subLineY = currentY + Math.max(18, Math.ceil(nameHeight) + 8);
        if (item.modifiers && item.modifiers.length > 0) {
          doc.fillColor(primaryColor);
          item.modifiers.forEach((m) => {
            const modPriceStr = m.pricePaise ? ` (+${fmtPdfINR(m.pricePaise)})` : "";
            drawMixedText(doc, `+ ${m.name}${modPriceStr}`, 85, subLineY, {
              width: 235,
              ellipsis: true,
              bold: false,
              fontSize: 7,
              hasTamilFont,
            });
            subLineY += 11;
          });
        }
        if (item.notes) {
          doc.fillColor(mutedColor);
          drawMixedText(doc, `Note: ${item.notes}`, 85, subLineY, {
            width: 235,
            ellipsis: true,
            bold: false,
            fontSize: 7,
            hasTamilFont,
          });
          subLineY += 11;
        }

        currentY += rowHeight;
      });

      // 4. Totals & Tax Calculation Breakdown
      currentY += 10;
      if (currentY + 135 > 730) {
        doc.addPage();
        currentY = 48;
      }
      const totalsBoxY = currentY;

      // Left side: Payment Acknowledgement / Policy Note
      doc.rect(36, totalsBoxY, 260, 110).fillAndStroke(lightBg, borderColor);
      doc.fillColor(primaryColor).fontSize(8.5).font(fontName(true));
      doc.text("PAYMENT ACKNOWLEDGEMENT", 48, totalsBoxY + 12);

      doc.fillColor(textColor).fontSize(8).font(fontName(false));
      doc.text(`Transaction Reference: ${data.transactionId || data.orderNumber}`, 48, totalsBoxY + 28, {
        width: 236,
        ellipsis: true,
      });
      doc.text(`Payment Method: ${data.paymentMethod}`, 48, totalsBoxY + 42, { width: 236, ellipsis: true });
      doc.text(`Payment State: ${data.paymentStatus}`, 48, totalsBoxY + 56, { width: 236, ellipsis: true });
      doc.fillColor(mutedColor).fontSize(7.5);
      doc.text(
        "Thank you for choosing us! Keep this tax invoice for warranty, expense claims, or dining history.",
        48,
        totalsBoxY + 74,
        { width: 236 }
      );

      // Right side: Minor-Unit Breakdown Table
      doc.rect(306, totalsBoxY, 253, 110).fillAndStroke("#FFFFFF", borderColor);

      const renderTotalRow = (
        label: string,
        value: string,
        yPos: number,
        isBold: boolean = false,
        isAccent: boolean = false
      ) => {
        doc
          .fillColor(isAccent ? primaryColor : isBold ? textColor : mutedColor)
          .font(fontName(isBold))
          .fontSize(isBold ? 9.5 : 8);
        doc.text(label, 318, yPos);
        doc.text(value, 465, yPos, { width: 84, align: "right" });
      };

      renderTotalRow("Subtotal:", fmtPdfINR(data.subtotalPaise), totalsBoxY + 10);
      if (data.discountPaise > 0) {
        renderTotalRow("Discount:", `- ${fmtPdfINR(data.discountPaise)}`, totalsBoxY + 24, false, true);
      } else {
        renderTotalRow("Discount:", fmtPdfINR(0), totalsBoxY + 24);
      }
      renderTotalRow(
        `CGST (${formatTaxRateLabel(data.cgstRateBps ?? 900)}):`,
        fmtPdfINR(data.cgstPaise),
        totalsBoxY + 38
      );
      renderTotalRow(
        `SGST (${formatTaxRateLabel(data.sgstRateBps ?? 900)}):`,
        fmtPdfINR(data.sgstPaise),
        totalsBoxY + 52
      );

      const otherTaxes = data.otherTaxesPaise || 0;
      const otherLabel = data.otherTaxRateBps
        ? `Other Tax (${formatTaxRateLabel(data.otherTaxRateBps)}):`
        : "Other Taxes / Cess:";
      renderTotalRow(otherLabel, fmtPdfINR(otherTaxes), totalsBoxY + 66);

      // Grand Total Highlight
      doc.rect(306, totalsBoxY + 80, 253, 30).fill(primaryColor);
      doc.fillColor("#FFFFFF").font(fontName(true)).fontSize(11);
      doc.text("TOTAL AMOUNT:", 318, totalsBoxY + 89);
      doc.text(fmtPdfINR(data.totalPaise), 440, totalsBoxY + 89, { width: 109, align: "right" });

      // 5. Professional Footer
      const footerY = Math.max(totalsBoxY + 122, 740);
      doc.strokeColor(borderColor).lineWidth(1).moveTo(36, footerY).lineTo(559, footerY).stroke();

      doc.fillColor(primaryColor).fontSize(9).font(fontName(true));
      doc.text("Thank you for choosing us!", 36, footerY + 10, { width: 523, align: "center" });

      doc.fillColor(mutedColor).fontSize(7.5).font(fontName(false));
      doc.text(
        "This is an official computer-generated tax invoice verified by RestroNex Restaurant OS. No physical signature required.",
        36,
        footerY + 24,
        { width: 523, align: "center" }
      );
      doc.text(
        "Powered by RestroNex – Universal Restaurant Operating System • Enterprise Multi-Tenant Billing",
        36,
        footerY + 36,
        { width: 523, align: "center" }
      );

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
