/**
 * Tamil-capable thermal receipts.
 *
 * ESC/POS printers print text through a single-byte code page, so Tamil (and any non-ASCII)
 * text in the plain ESC/POS stream comes out as garbage. When a receipt contains such text,
 * every line is rendered with the bundled Noto Sans Tamil font (Pango/HarfBuzz shaping via
 * sharp, which also covers Latin and digits) and sent as ESC/POS GS v 0 raster images.
 *
 * - One small raster command per receipt line: memory stays O(line), long receipts never
 *   build one huge bitmap, and printers with a raster height limit are respected.
 * - Long text wraps inside its column instead of being clipped.
 * - Layout comes from the existing padded text lines (centre / two-column / rules), so
 *   items, quantities, prices, GST, totals and restaurant details are preserved as-is.
 */
import fs from "fs";
import os from "os";
import path from "path";

export type PaperWidth = "58mm" | "80mm";

/** Printable-dot width per paper: 58 mm = 384 dots (48 bytes), 80 mm = 576 dots (72 bytes). */
export const RASTER_WIDTH_DOTS: Record<PaperWidth, number> = { "58mm": 384, "80mm": 576 };

const MAX_LINE_HEIGHT_DOTS = 255; // keep every GS v 0 band small and universally accepted

export function needsRasterReceipt(lines: string[]): boolean {
  return lines.some((l) => /[^\x20-\x7E]/.test(l));
}

export type LineLayout =
  | { kind: "blank" }
  | { kind: "rule"; char: "=" | "-" }
  | { kind: "center"; text: string; bold: boolean }
  | { kind: "two"; left: string; right: string; indent: number; bold: boolean }
  | { kind: "left"; text: string; indent: number; bold: boolean };

/** Recovers the intended layout of a padded fixed-column receipt line. */
export function classifyLine(line: string, cols: number, index: number): LineLayout {
  const trimmed = line.trim();
  if (!trimmed) return { kind: "blank" };
  if (/^=+$/.test(trimmed) && trimmed.length >= cols / 2) return { kind: "rule", char: "=" };
  if (/^-+$/.test(trimmed) && trimmed.length >= cols / 2) return { kind: "rule", char: "-" };
  const bold = index === 0 || /^TOTAL\b/i.test(trimmed);
  const leading = line.length - line.trimStart().length;
  const two = line.match(/^(\s*)(\S.*?)\s{2,}(\S(?:.*\S)?)$/);
  if (two) return { kind: "two", left: two[2], right: two[3], indent: two[1].length, bold };
  const expectedCenterPad = Math.floor((cols - trimmed.length) / 2);
  if (leading >= 2 && Math.abs(leading - expectedCenterPad) <= 1) return { kind: "center", text: trimmed, bold };
  if (leading === 0 && index <= 6 && trimmed.length < cols && cols - trimmed.length <= 1) {
    return { kind: "center", text: trimmed, bold };
  }
  return { kind: "left", text: trimmed, indent: leading, bold };
}

interface Gray {
  width: number;
  height: number;
  data: Uint8Array; // 1 byte per pixel, >127 = ink
}

let fontconfigReady = false;
function resolveFontsDir(): string {
  const candidates = [
    path.join(process.cwd(), "assets", "fonts"),
    path.resolve(__dirname, "../../assets/fonts"),
    path.resolve(__dirname, "../../../assets/fonts"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "NotoSansTamil-Regular.ttf"))) return dir;
  }
  throw new Error(`RECEIPT_FONT_MISSING: NotoSansTamil-Regular.ttf not found (checked: ${candidates.join(", ")})`);
}

/**
 * Points fontconfig at ONLY the bundled fonts. Without this, the first render scans every
 * system font directory (~9 s measured); with it, ~75 ms cold. Must run before the first
 * text render in the process.
 */
function ensureFontconfig(fontsDir: string) {
  if (fontconfigReady) return;
  if (!process.env.FONTCONFIG_FILE) {
    const cacheDir = path.join(os.tmpdir(), "restronex-fc-cache");
    const conf = path.join(os.tmpdir(), "restronex-receipt-fonts.conf");
    fs.writeFileSync(
      conf,
      `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><dir>${fontsDir}</dir><cachedir>${cacheDir}</cachedir></fontconfig>`
    );
    process.env.FONTCONFIG_FILE = conf;
  }
  fontconfigReady = true;
}

function escapeMarkup(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function renderText(text: string, opts: { bold: boolean; maxWidth: number; sizePt: number }): Promise<Gray> {
  const fontsDir = resolveFontsDir();
  ensureFontconfig(fontsDir);
  const sharp = (await import("sharp")).default;
  const fontfile = path.join(fontsDir, opts.bold ? "NotoSansTamil-Bold.ttf" : "NotoSansTamil-Regular.ttf");
  const family = opts.bold ? "Noto Sans Tamil Bold" : "Noto Sans Tamil";
  const { data, info } = await sharp({
    text: {
      text: escapeMarkup(text),
      fontfile,
      font: `${family} ${opts.sizePt}`,
      dpi: 72,
      width: Math.max(16, Math.floor(opts.maxWidth)),
      wrap: "word-char",
    },
  })
    .extractChannel(0)
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data) };
}

function blit(dst: Uint8Array, dstW: number, src: Gray, x: number, y: number) {
  for (let r = 0; r < src.height; r++) {
    const dy = y + r;
    for (let c = 0; c < src.width; c++) {
      const dx = x + c;
      if (dx < 0 || dx >= dstW) continue;
      if (src.data[r * src.width + c] > 127) dst[dy * dstW + dx] = 1;
    }
  }
}

/** Packs a 0/1 bitmap into ESC/POS GS v 0 raster command(s), splitting tall images into bands. */
export function packRaster(bits: Uint8Array, widthDots: number, heightDots: number): Buffer {
  const bytesPerRow = Math.ceil(widthDots / 8);
  const out: Buffer[] = [];
  for (let top = 0; top < heightDots; top += MAX_LINE_HEIGHT_DOTS) {
    const h = Math.min(MAX_LINE_HEIGHT_DOTS, heightDots - top);
    const body = Buffer.alloc(bytesPerRow * h, 0);
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < widthDots; c++) {
        if (bits[(top + r) * widthDots + c]) body[r * bytesPerRow + (c >> 3)] |= 0x80 >> (c & 7);
      }
    }
    out.push(Buffer.from([0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, bytesPerRow >> 8, h & 0xff, h >> 8]), body);
  }
  return Buffer.concat(out);
}

/** Renders one receipt line into a full-width 0/1 bitmap. */
export async function renderLineBitmap(
  layout: LineLayout,
  paperWidth: PaperWidth
): Promise<{ bits: Uint8Array; width: number; height: number } | null> {
  const W = RASTER_WIDTH_DOTS[paperWidth];
  const charDots = Math.floor(W / (paperWidth === "58mm" ? 32 : 48)); // 12 dots per column
  const sizePt = paperWidth === "58mm" ? 20 : 22;
  const pad = 2;

  if (layout.kind === "blank") {
    const height = 12;
    return { bits: new Uint8Array(W * height), width: W, height };
  }
  if (layout.kind === "rule") {
    const height = 10;
    const bits = new Uint8Array(W * height);
    const rows = layout.char === "=" ? [3, 6] : [5];
    for (const r of rows) for (let c = 0; c < W; c++) bits[r * W + c] = 1;
    return { bits, width: W, height };
  }

  const pieces: Array<{ img: Gray; x: number }> = [];
  if (layout.kind === "center") {
    const img = await renderText(layout.text, { bold: layout.bold, maxWidth: W, sizePt: layout.bold ? sizePt + 4 : sizePt });
    pieces.push({ img, x: Math.max(0, Math.floor((W - img.width) / 2)) });
  } else if (layout.kind === "two") {
    const indentPx = Math.min(layout.indent * charDots, Math.floor(W / 3));
    const right = await renderText(layout.right, { bold: layout.bold, maxWidth: Math.floor(W * 0.55), sizePt });
    const leftMax = W - indentPx - right.width - charDots;
    const left = await renderText(layout.left, { bold: layout.bold, maxWidth: Math.max(charDots * 4, leftMax), sizePt });
    pieces.push({ img: left, x: indentPx }, { img: right, x: W - right.width });
  } else {
    const indentPx = Math.min(layout.indent * charDots, Math.floor(W / 3));
    const img = await renderText(layout.text, { bold: layout.bold, maxWidth: W - indentPx, sizePt });
    pieces.push({ img, x: indentPx });
  }

  const height = Math.max(...pieces.map((p) => p.img.height)) + pad * 2;
  const bits = new Uint8Array(W * height);
  for (const p of pieces) blit(bits, W, p.img, p.x, pad);
  return { bits, width: W, height };
}

/** Renders padded receipt lines into a sequence of raster bands. */
export async function rasterizeLines(lines: string[], cols: number, paperWidth: PaperWidth, indexOffset = 0): Promise<Buffer> {
  const parts: Buffer[] = [];
  for (let i = 0; i < lines.length; i++) {
    const r = await renderLineBitmap(classifyLine(lines[i], cols, i + indexOffset), paperWidth);
    if (r) parts.push(packRaster(r.bits, r.width, r.height));
  }
  return Buffer.concat(parts);
}

/** True when the printer's built-in font can print the line exactly (printable ASCII only). */
export function isNativeTextLine(line: string): boolean {
  return !/[^\x20-\x7E]/.test(line);
}

/**
 * Mixed encoding for receipts that contain some Tamil (non-ASCII) text: lines the printer
 * font can show are sent as native ESC/POS text (a few bytes each, printed at full speed),
 * and only lines with Tamil are rendered as raster images. Lines are already padded to
 * `cols` columns, and font A at `cols` columns spans the full printable width (12 dots per
 * column), so alignment matches the all-raster layout. Bold follows classifyLine.
 */
export async function encodeMixedLines(lines: string[], cols: number, paperWidth: PaperWidth, indexOffset = 0): Promise<Buffer> {
  const parts: Buffer[] = [Buffer.from([0x1b, 0x61, 0x00])]; // ESC a 0: left (lines carry their own padding)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const layout = classifyLine(line, cols, i + indexOffset);
    if (isNativeTextLine(line)) {
      const bold = layout.kind !== "blank" && layout.kind !== "rule" && layout.bold;
      if (bold) parts.push(Buffer.from([0x1b, 0x45, 0x01]));
      parts.push(Buffer.from(`${line.replace(/\s+$/, "")}\n`, "ascii"));
      if (bold) parts.push(Buffer.from([0x1b, 0x45, 0x00]));
      continue;
    }
    const r = await renderLineBitmap(layout, paperWidth);
    if (r) parts.push(packRaster(r.bits, r.width, r.height));
  }
  return Buffer.concat(parts);
}
