/**
 * Generates src/app/app-dark.css.
 *
 * Most signed-in screens were written with fixed light colours (`bg-white`, `text-[#172B25]`,
 * `bg-emerald-50`...). Rather than rewriting ~150 files, this maps every such class found in the app
 * screens to a theme token, only while the app is in its dark theme. The website is never affected.
 *
 *   npx tsx scripts/generate-app-dark-css.ts          rewrite the file
 *   npx tsx scripts/generate-app-dark-css.ts --check  fail if it is out of date or a colour is unmapped
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "src/app/app-dark.css");
const SOURCES = [
  "src/app/app",
  "src/app/dashboard",
  "src/app/staff",
  "src/app/login",
  "src/app/owner",
  "src/components/app",
  "src/components/staff",
  "src/components/ui",
  "src/components/auth",
];

const SCOPE = 'html.dark[data-screen="app"]';
/** Things that must stay white: printed receipts and the quiet zone around QR codes. */
const PAPER = ":not(:is([data-paper], [data-paper] *))";

type Prop = "bg" | "text" | "border" | "divide" | "ring" | "placeholder" | "from" | "to" | "via";

const mix = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, transparent)`;

const HEX = {
  page: ["F8FAF9", "F4F6F5", "F0F4F2", "F0F5F2", "F0F4F1", "FAFCFB", "F2F5F3", "F3F7F5", "191D27", "1F2430"],
  line: ["E5EBE7", "E3EBE6", "D2DFD8", "EEF3F0", "F0F5F2", "E0E8E3", "292E3A", "A0ACA5", "718078", "B2DECA", "172B25"],
  ink: ["172B25", "0F1E19", "F3F4F6"],
  soft: ["718078", "6F8279", "4A5D55", "9CA3AF", "D1D5DB", "A0ACA5", "55655D", "8A9C93"],
  brand: ["16845B", "F97316", "126B49", "2D5A47"],
  brandHover: ["116B49", "126B49", "126B4A", "13734F", "EA580C"],
  brandTint: ["E8F5EE", "D8EDE1", "D8ECE0", "D5EFE2"],
  raised: ["172B25", "0F1E19", "292E3A", "232836", "E5EBE7", "E3EBE6", "233F36"],
};
const NEUTRAL = new Set(["slate", "gray", "zinc", "neutral"]);

/** `null` = deliberately left as it is; `undefined` = not recognised, so the check fails. */
export function mapColor(prop: Prop, variant: string, value: string, alpha?: string): string | null | undefined {
  const interactive = /hover|focus/.test(variant);
  const hex = value.startsWith("[#") ? value.slice(2, -1).toUpperCase() : null;

  if (prop === "bg" || prop === "from" || prop === "to" || prop === "via") {
    if (value === "white") {
      // Faint white overlays on coloured buttons are already right on dark.
      if (alpha && Number(alpha) < 50) return null;
      return interactive ? "var(--surface-elevated)" : "var(--surface)";
    }
    if (value === "black") return variant.includes("hover") && !alpha ? "var(--surface-elevated)" : null;
    if (hex) {
      if (hex === "25D366" || hex === "20BA59") return null; // WhatsApp green
      if (hex === "090A0F") return "var(--background)";
      if (hex === "12141C") return "var(--surface)";
      if (HEX.brandTint.includes(hex)) return mix("var(--primary)", interactive ? 20 : 14);
      if (HEX.brand.includes(hex) && !HEX.brandHover.includes(hex))
        return alpha ? mix("var(--primary)", Number(alpha)) : "var(--primary)";
      if (HEX.brandHover.includes(hex)) return "var(--primary-hover)";
      if (HEX.page.includes(hex)) return interactive ? "var(--surface-elevated)" : "var(--surface-secondary)";
      if (HEX.raised.includes(hex)) return "var(--surface-elevated)";
      return undefined;
    }
    const [family, step] = value.split("-");
    const n = Number(step);
    if (NEUTRAL.has(family)) {
      if (n <= 100) return interactive ? "var(--surface-elevated)" : "var(--surface-secondary)";
      if (n <= 300) return "var(--surface-elevated)";
      return null;
    }
    return n <= 200 ? mix(`var(--color-${family}-500)`, interactive || n === 200 ? 24 : 14) : null;
  }

  if (prop === "text" || prop === "placeholder") {
    if (value === "white") return null;
    if (value === "black") return "var(--foreground)";
    if (hex) {
      if (HEX.ink.includes(hex)) return "var(--foreground)";
      if (HEX.soft.includes(hex)) return "var(--muted-foreground)";
      if (HEX.brand.includes(hex)) return "var(--primary-text)";
      if (hex === "8A4B08") return "var(--warning-text)";
      return undefined;
    }
    const [family, step] = value.split("-");
    const n = Number(step);
    if (NEUTRAL.has(family)) return n >= 700 ? "var(--foreground)" : n >= 400 ? "var(--muted-foreground)" : null;
    return n >= 700 ? `var(--color-${family}-300)` : n >= 500 ? `var(--color-${family}-400)` : null;
  }

  // border, divide, ring
  if (value === "white" || value === "black") return alpha ? null : "var(--border)";
  if (hex) {
    if (HEX.brand.includes(hex)) return alpha ? mix("var(--primary)", Math.max(Number(alpha), 35)) : "var(--primary)";
    return HEX.line.includes(hex) ? "var(--border)" : undefined;
  }
  const [family, step] = value.split("-");
  const n = Number(step);
  if (NEUTRAL.has(family)) return n <= 300 ? "var(--border)" : null;
  return n <= 300 ? mix(`var(--color-${family}-500)`, 32) : null;
}

const CLASS_RE =
  /(?<![\w-])((?:(?:group-)?hover:|focus:|focus-visible:|disabled:)?)(bg|text|border|divide|ring|placeholder|from|to|via)-(\[#[0-9A-Fa-f]{6}\]|white|black|(?:slate|gray|zinc|neutral|emerald|green|amber|yellow|orange|red|rose|blue|sky|indigo|purple|violet|teal|pink|cyan)-\d{2,3})(?:\/(\d+))?(?![\w-])/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx")) out.push(p);
  }
  return out;
}

const cssEscape = (cls: string) => cls.replace(/[^\w-]/g, (c) => `\\${c}`);

export function generate(): { css: string; unmapped: string[] } {
  const rules = new Map<string, Set<string>>();
  const unmapped = new Set<string>();

  for (const file of SOURCES.flatMap((d) => walk(path.join(ROOT, d)))) {
    for (const m of fs.readFileSync(file, "utf8").matchAll(CLASS_RE)) {
      const [cls, variant, prop, value, alpha] = m as unknown as [string, string, Prop, string, string | undefined];
      const color = mapColor(prop, variant, value, alpha);
      if (color === null) continue;
      if (color === undefined) {
        unmapped.add(cls);
        continue;
      }
      const base = `.${cssEscape(cls)}`;
      let sel = `${base}${PAPER}`;
      if (variant === "hover:") sel += ":hover";
      else if (variant === "group-hover:") sel = `.group:hover ${sel}`;
      else if (variant) sel += `:${variant.slice(0, -1)}`;
      // Near-black text on a solid amber/yellow chip is meant to stay dark.
      if (prop === "text" && /-(900|950)$/.test(value)) sel += ':not([class*="bg-amber-4"], [class*="bg-amber-5"])';
      if (prop === "divide") sel += " > :not(:last-child)";
      if (prop === "placeholder") sel += "::placeholder";

      const decl =
        prop === "bg"
          ? `background-color: ${color}`
          : prop === "text" || prop === "placeholder"
          ? `color: ${color}`
          : prop === "ring"
          ? `--tw-ring-color: ${color}`
          : prop === "from" || prop === "to" || prop === "via"
          ? `--tw-gradient-${prop}: ${color}`
          : `border-color: ${color}`;
      // Resting state first, then hover/focus, so interaction colours win at equal specificity.
      const key = `${variant ? 1 : 0}|${decl}`;
      if (!rules.has(key)) rules.set(key, new Set());
      rules.get(key)!.add(sel);
    }
  }

  const body = [...rules.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, sels]) => {
      const list = [...sels].sort().map((s) => `  ${SCOPE} ${s}`).join(",\n");
      return `${list} {\n    ${key.slice(2)};\n  }`;
    })
    .join("\n");

  const css = `/* GENERATED by scripts/generate-app-dark-css.ts. Do not edit: change the script and run it again. */\n@media screen {\n${body}\n}\n`;
  return { css, unmapped: [...unmapped].sort() };
}

if (require.main === module) {
  const { css, unmapped } = generate();
  if (unmapped.length) {
    console.error("Colours with no dark mapping:", unmapped.join(", "));
    process.exit(1);
  }
  if (process.argv.includes("--check")) {
    const same = fs.existsSync(OUT) && fs.readFileSync(OUT, "utf8") === css;
    console.log(same ? "PASS: app-dark.css is up to date" : "FAIL: run npx tsx scripts/generate-app-dark-css.ts");
    process.exit(same ? 0 : 1);
  }
  fs.writeFileSync(OUT, css);
  console.log(`Wrote ${path.relative(ROOT, OUT)} (${(css.length / 1024).toFixed(1)} KB)`);
}
