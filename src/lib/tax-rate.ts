/** The GST percentage actually charged, from the recorded figures (restaurants set their own rates). */
export function effectiveTaxRate(t: { taxPaise: number; taxablePaise: number }): string {
  return t.taxablePaise > 0 ? ((t.taxPaise / t.taxablePaise) * 100).toFixed(1) : "0.0";
}
