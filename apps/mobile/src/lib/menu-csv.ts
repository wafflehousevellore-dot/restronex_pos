import type { MenuCategoryDTO, MenuItemDTO } from "@restronex/shared-types";

export interface ParsedCsvMenuItem {
  name: string;
  categoryId: string;
  pricePaise: number;
  isVeg: boolean;
  sku?: string;
}

/**
 * Formats menu items into the exact CSV schema used by website MenuCsvModal.
 */
export function serializeMenuToCsv(
  items: MenuItemDTO[],
  categories: MenuCategoryDTO[]
): string {
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const escape = (val: string) => `"${String(val || "").replace(/"/g, '""')}"`;
  const header = [
    "Product Name",
    "Category",
    "Price (INR)",
    "Food Classification",
    "SKU",
    "Availability",
    "Description",
  ].join(",");
  const rows = items.map((item) =>
    [
      escape(item.name),
      escape(catMap.get(item.categoryId) || "General"),
      (Number(item.pricePaise || 0) / 100).toFixed(2),
      item.isVeg ? "VEG" : "NON_VEG",
      escape(item.sku || ""),
      item.isAvailable ? "IN_STOCK" : "OUT_OF_STOCK",
      escape(item.description || ""),
    ].join(",")
  );
  return [header, ...rows].join("\n");
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

/**
 * Parses CSV menu rows matching website MenuCsvModal header conventions.
 */
export function parseMenuCsv(
  csvText: string,
  categories: MenuCategoryDTO[]
): { items: ParsedCsvMenuItem[]; errors: string[] } {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return { items: [], errors: ["CSV must contain a header row and at least one data row."] };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const nameIdx = headers.findIndex((h) => h.includes("name") || h.includes("product"));
  const priceIdx = headers.findIndex((h) => h.includes("price"));
  const catIdx = headers.findIndex((h) => h.includes("cat"));
  const vegIdx = headers.findIndex((h) => h.includes("veg") || h.includes("type") || h.includes("class"));
  const skuIdx = headers.findIndex((h) => h.includes("sku"));

  if (nameIdx === -1 || priceIdx === -1) {
    return { items: [], errors: ["CSV header must include Name/Product and Price columns."] };
  }

  const defaultCatId = categories[0]?.id || "";
  const items: ParsedCsvMenuItem[] = [];
  const errors: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const name = cols[nameIdx]?.trim();
    const rawPrice = Number(cols[priceIdx]);
    if (!name) {
      errors.push(`Row ${i + 1}: missing product name`);
      continue;
    }
    if (!Number.isFinite(rawPrice) || rawPrice < 0) {
      errors.push(`Row ${i + 1}: invalid price '${cols[priceIdx]}'`);
      continue;
    }
    const catName = catIdx !== -1 ? cols[catIdx]?.trim().toLowerCase() : "";
    const matchedCat = categories.find((c) => c.name.toLowerCase() === catName);
    const vegRaw = vegIdx !== -1 ? cols[vegIdx]?.toUpperCase() : "VEG";
    const isVeg = !vegRaw.includes("NON");
    const sku = skuIdx !== -1 ? cols[skuIdx]?.trim() || undefined : undefined;

    items.push({
      name,
      categoryId: matchedCat?.id || defaultCatId,
      pricePaise: Math.round(rawPrice * 100),
      isVeg,
      sku,
    });
  }

  return { items, errors };
}
