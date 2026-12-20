/**
 * Escapes text for insertion into HTML built from strings (e.g. same-origin print windows
 * written with document.write). FRD-SEC-02: names, areas, waiter names and item names are
 * editable by staff; written raw, they ran as script in whoever opened the print window.
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
