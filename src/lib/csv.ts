/**
 * One spreadsheet cell. Text that starts like a formula (=, +, -, @) gets a leading apostrophe, so a name
 * a guest typed can never run when the file is opened in Excel. Plain numbers and phone numbers are safe.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '""';
  let text = String(value);
  if (/^\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|^[\t\r\n]/.test(text) && !/^[+-]?\d[\d ]*(\.\d+)?%?$/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Heading line and rows; values are passed as they are, without quotes of their own. */
export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");
}

/** Undoes the protection above when one of our own files is imported again. */
export function fromCsvCell(text: string): string {
  return text.replace(/^'(?=\s*[=+\-@])/, "");
}
