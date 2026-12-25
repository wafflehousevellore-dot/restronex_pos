// All currency in minor units (paise) — integer arithmetic only
export const PAISA_PER_RUPEE = 100;

export function toPaise(rupees: number): number {
  return Math.round(rupees * PAISA_PER_RUPEE);
}
export function toRupees(paise: number): number {
  return paise / PAISA_PER_RUPEE;
}
export function formatINR(paise: number, opts?: { compact?: boolean }): string {
  const rupees = paise / 100;
  if (opts?.compact && rupees >= 100000) return `₹${(rupees/100000).toFixed(1)}L`;
  if (opts?.compact && rupees >= 1000) return `₹${(rupees/1000).toFixed(1)}k`;
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(rupees);
}
export function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-IN").format(n);
}

// Tax calculation: rate in basis points (e.g. 500 = 5%)
export function calcTaxPaise(amountPaise: number, rateBps: number): number {
  return Math.round((amountPaise * rateBps) / 10000);
}
export function calcOrderTotals(params: {
  lineTotalsPaise: number[];
  discountPaise: number;
  taxRateBps: number;
  serviceChargeBps: number;
}) {
  const subtotal = params.lineTotalsPaise.reduce((a,b)=>a+b,0);
  const afterDiscount = Math.max(0, subtotal - params.discountPaise);
  const tax = calcTaxPaise(afterDiscount, params.taxRateBps);
  const service = calcTaxPaise(afterDiscount, params.serviceChargeBps);
  const total = afterDiscount + tax + service;
  return { subtotal, afterDiscount, tax, service, total };
}

export interface TaxConfigLike {
  name?: string | null;
  rateBps: number;
  isActive?: boolean;
}

export interface ResolvedTaxRates {
  cgstBps: number;
  sgstBps: number;
  otherTaxBps: number;
  totalBps: number;
}

export interface TaxBreakdown extends ResolvedTaxRates {
  totalTaxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  otherTaxPaise: number;
}

export const GST_RATE_ERROR = "Enter a GST rate between 0 and 40%";

/** Turns a typed GST percentage into CGST and SGST halves, or null when it is empty or out of range. */
export function splitGstPct(value: unknown): { cgstBps: number; sgstBps: number; totalBps: number } | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const totalBps = Math.round(Number(value) * 100);
  if (!Number.isFinite(totalBps) || totalBps < 0 || totalBps > 4000) return null;
  const cgstBps = Math.floor(totalBps / 2);
  return { cgstBps, sgstBps: totalBps - cgstBps, totalBps };
}

export function resolveTenantTaxRates(
  taxConfigs: TaxConfigLike[] | null | undefined,
  defaultTotalBps = 1800
): ResolvedTaxRates {
  if (!taxConfigs || taxConfigs.length === 0) {
    const half = Math.floor(defaultTotalBps / 2);
    return {
      cgstBps: half,
      sgstBps: defaultTotalBps - half,
      otherTaxBps: 0,
      totalBps: defaultTotalBps,
    };
  }

  let cgstBps = 0;
  let sgstBps = 0;
  let otherTaxBps = 0;
  for (const t of taxConfigs) {
    if (t.isActive === false) continue;
    const bps = Math.max(0, Math.round(Number(t.rateBps) || 0));
    const upper = (t.name || "").trim().toUpperCase();
    if (upper.startsWith("CGST")) cgstBps += bps;
    else if (upper.startsWith("SGST")) sgstBps += bps;
    else otherTaxBps += bps;
  }

  return {
    cgstBps,
    sgstBps,
    otherTaxBps,
    totalBps: cgstBps + sgstBps + otherTaxBps,
  };
}

export function formatTaxRateLabel(rateBps: number): string {
  const pct = (Math.max(0, rateBps) / 100);
  return Number.isInteger(pct) ? `${pct}%` : `${Number(pct.toFixed(2))}%`;
}

export function calcTaxBreakdown(
  afterDiscountPaise: number,
  rates: ResolvedTaxRates
): TaxBreakdown {
  const totalTaxPaise = calcTaxPaise(afterDiscountPaise, rates.totalBps);
  if (rates.totalBps <= 0 || totalTaxPaise <= 0) {
    return {
      ...rates,
      totalTaxPaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      otherTaxPaise: 0,
    };
  }

  if (rates.otherTaxBps === 0 && rates.cgstBps === rates.sgstBps) {
    const cgstPaise = Math.floor(totalTaxPaise / 2);
    const sgstPaise = totalTaxPaise - cgstPaise;
    return {
      ...rates,
      totalTaxPaise,
      cgstPaise,
      sgstPaise,
      otherTaxPaise: 0,
    };
  }

  const cgstPaise =
    rates.cgstBps > 0 ? Math.round((totalTaxPaise * rates.cgstBps) / rates.totalBps) : 0;
  const sgstPaise =
    rates.sgstBps > 0
      ? Math.min(totalTaxPaise - cgstPaise, Math.round((totalTaxPaise * rates.sgstBps) / rates.totalBps))
      : 0;
  const otherTaxPaise = Math.max(0, totalTaxPaise - cgstPaise - sgstPaise);

  return {
    ...rates,
    totalTaxPaise,
    cgstPaise,
    sgstPaise,
    otherTaxPaise,
  };
}

const COMMON_GST_SLAB_BPS = [500, 1200, 1800, 2800] as const;

export function resolveInvoiceTaxBreakdown(params: {
  taxConfigs?: TaxConfigLike[] | null;
  taxablePaise: number;
  recordedTaxPaise: number;
  defaultTotalBps?: number;
}): TaxBreakdown {
  const { taxConfigs, taxablePaise, recordedTaxPaise, defaultTotalBps = 1800 } = params;
  let rates: ResolvedTaxRates;
  const current = taxConfigs && taxConfigs.length > 0 ? resolveTenantTaxRates(taxConfigs, defaultTotalBps) : null;
  // The restaurant may have changed its rate since this bill was made. The bill keeps the rate it was
  // charged at, so today's rate is used only when it explains the saved tax (within rounding).
  const currentExplainsBill =
    current !== null &&
    (recordedTaxPaise <= 0 ||
      taxablePaise <= 0 ||
      Math.abs(calcTaxPaise(taxablePaise, current.totalBps) - recordedTaxPaise) <= 2);
  if (current && currentExplainsBill) {
    rates = current;
  } else if (recordedTaxPaise <= 0) {
    rates = { cgstBps: 0, sgstBps: 0, otherTaxBps: 0, totalBps: 0 };
  } else if (taxablePaise > 0) {
    const exactBps = Math.max(0, Math.round((recordedTaxPaise * 10000) / taxablePaise));
    const wholePercentBps = Math.round(exactBps / 100) * 100;
    const totalBps =
      [...COMMON_GST_SLAB_BPS, wholePercentBps].find(
        (bps) => calcTaxPaise(taxablePaise, bps) === recordedTaxPaise
      ) ?? exactBps;
    const half = Math.floor(totalBps / 2);
    rates = {
      cgstBps: half,
      sgstBps: totalBps - half,
      otherTaxBps: 0,
      totalBps,
    };
  } else {
    rates = resolveTenantTaxRates(null, defaultTotalBps);
  }

  const computed = calcTaxBreakdown(taxablePaise, rates);
  if (computed.totalTaxPaise === recordedTaxPaise) {
    return computed;
  }
  if (recordedTaxPaise <= 0) {
    return { ...rates, totalTaxPaise: 0, cgstPaise: 0, sgstPaise: 0, otherTaxPaise: 0 };
  }

  const cgstPaise =
    rates.totalBps > 0 && rates.cgstBps > 0
      ? Math.round((recordedTaxPaise * rates.cgstBps) / rates.totalBps)
      : Math.floor(recordedTaxPaise / 2);
  const sgstPaise =
    rates.totalBps > 0 && rates.sgstBps > 0
      ? Math.min(
          recordedTaxPaise - cgstPaise,
          Math.round((recordedTaxPaise * rates.sgstBps) / rates.totalBps)
        )
      : recordedTaxPaise - cgstPaise;

  return {
    ...rates,
    totalTaxPaise: recordedTaxPaise,
    cgstPaise,
    sgstPaise,
    otherTaxPaise: Math.max(0, recordedTaxPaise - cgstPaise - sgstPaise),
  };
}
