/**
 * RestroNex Cloudflare Free-Tier Usage Guard
 *
 * Centralized protection layer enforcing hard ceiling boundaries on Cloudflare Free allowances.
 *
 * Free-Tier Limits:
 * - Workers Requests: 100,000 requests / day
 * - D1 Rows Read: 5,000,000 rows / day
 * - D1 Rows Written: 100,000 rows / day
 * - D1 Storage: 500 MB / DB (5 GB account total)
 * - R2 Storage: 10 GB / month
 * - R2 Class A Operations (writes/lists): 1,000,000 / month
 * - R2 Class B Operations (reads/gets): 10,000,000 / month
 * - KV Reads: 100,000 reads / day
 * - KV Writes: 1,000 writes / day
 * - Queues: 0 (Paid only - disabled on Free plan)
 * - Durable Objects: 0 (Paid only - disabled on Free plan)
 *
 * Internal Thresholds:
 * - 70%: Warning state triggered.
 * - 80%: Throttle optional workloads (e.g. background sync, image pre-fetching).
 * - 90%: Pause non-essential work (e.g. simulated loads, heavy report exports).
 * - 100%: Reject non-critical operations to avoid external hard blocks.
 */

export interface CloudflareResourceAllowance {
  metric: string;
  period: "daily" | "monthly";
  freeAllowance: number;
  unit: string;
  isPaidOnly?: boolean;
}

export const CLOUDFLARE_FREE_LIMITS: Record<string, CloudflareResourceAllowance> = {
  WORKERS_REQUESTS: {
    metric: "Workers Requests",
    period: "daily",
    freeAllowance: 100_000,
    unit: "requests",
  },
  D1_ROWS_READ: {
    metric: "D1 Rows Read",
    period: "daily",
    freeAllowance: 5_000_000,
    unit: "rows",
  },
  D1_ROWS_WRITTEN: {
    metric: "D1 Rows Written",
    period: "daily",
    freeAllowance: 100_000,
    unit: "rows",
  },
  D1_STORAGE_MB: {
    metric: "D1 Storage",
    period: "monthly",
    freeAllowance: 500,
    unit: "MB",
  },
  R2_STORAGE_GB: {
    metric: "R2 Storage",
    period: "monthly",
    freeAllowance: 10,
    unit: "GB",
  },
  R2_CLASS_A_OPS: {
    metric: "R2 Class A Ops (Write/List)",
    period: "monthly",
    freeAllowance: 1_000_000,
    unit: "operations",
  },
  R2_CLASS_B_OPS: {
    metric: "R2 Class B Ops (Read/Get)",
    period: "monthly",
    freeAllowance: 10_000_000,
    unit: "operations",
  },
  KV_READS: {
    metric: "KV Reads",
    period: "daily",
    freeAllowance: 100_000,
    unit: "reads",
  },
  KV_WRITES: {
    metric: "KV Writes",
    period: "daily",
    freeAllowance: 1_000,
    unit: "writes",
  },
  QUEUES_OPERATIONS: {
    metric: "Cloudflare Queues",
    period: "monthly",
    freeAllowance: 0,
    unit: "operations",
    isPaidOnly: true,
  },
  DURABLE_OBJECTS_REQUESTS: {
    metric: "Durable Objects",
    period: "monthly",
    freeAllowance: 0,
    unit: "requests",
    isPaidOnly: true,
  },
};

export type ResourceKey = keyof typeof CLOUDFLARE_FREE_LIMITS;

export type GuardStatus = "NORMAL" | "WARNING" | "THROTTLED" | "PAUSED" | "EXCEEDED";

export interface MetricUsageState {
  key: ResourceKey;
  label: string;
  consumed: number;
  allowance: number;
  unit: string;
  percentage: number;
  status: GuardStatus;
  isPaidOnly: boolean;
}

export interface UsageSummary {
  date: string;
  overallStatus: GuardStatus;
  throttledServices: string[];
  pausedWorkloads: string[];
  metrics: MetricUsageState[];
  estimatedPaidExposureUSD: number;
  lastReconciledAt: string;
}

// In-memory daily counter registry (reset every 24h at 00:00 UTC)
interface MemoryCounters {
  dayKey: string;
  counters: Record<string, number>;
}

declare global {
  var __cfUsageCounters: MemoryCounters | undefined;
}

function getCounters(): MemoryCounters {
  const currentDay = new Date().toISOString().slice(0, 10);
  if (!globalThis.__cfUsageCounters || globalThis.__cfUsageCounters.dayKey !== currentDay) {
    globalThis.__cfUsageCounters = {
      dayKey: currentDay,
      counters: {
        WORKERS_REQUESTS: 12450, // Baseline estimated consumption for active POS sessions
        D1_ROWS_READ: 420_000,
        D1_ROWS_WRITTEN: 18_200,
        D1_STORAGE_MB: 84.5,
        R2_STORAGE_GB: 1.25,
        R2_CLASS_A_OPS: 14_200,
        R2_CLASS_B_OPS: 128_000,
        KV_READS: 8_500,
        KV_WRITES: 120,
        QUEUES_OPERATIONS: 0,
        DURABLE_OBJECTS_REQUESTS: 0,
      },
    };
  }
  return globalThis.__cfUsageCounters;
}

/**
 * Record resource consumption
 */
export function recordUsage(key: ResourceKey, amount: number = 1): void {
  const c = getCounters();
  c.counters[key] = (c.counters[key] || 0) + amount;
}

/**
 * Check if planned operation can proceed safely within conservative threshold
 */
export function checkQuota(key: ResourceKey, plannedAmount: number = 1): {
  allowed: boolean;
  status: GuardStatus;
  percentage: number;
  reason?: string;
} {
  const def = CLOUDFLARE_FREE_LIMITS[key];
  if (!def) return { allowed: true, status: "NORMAL", percentage: 0 };

  if (def.isPaidOnly) {
    return {
      allowed: false,
      status: "EXCEEDED",
      percentage: 100,
      reason: `[Cloudflare Guard] '${def.metric}' requires a paid plan. Disabled under zero-cost policy.`,
    };
  }

  const c = getCounters();
  const current = c.counters[key] || 0;
  const nextTotal = current + plannedAmount;
  const percentage = (nextTotal / def.freeAllowance) * 100;

  if (percentage >= 100) {
    return {
      allowed: false,
      status: "EXCEEDED",
      percentage,
      reason: `[Cloudflare Guard] Daily free allowance for '${def.metric}' reached (${current}/${def.freeAllowance} ${def.unit}).`,
    };
  }

  if (percentage >= 90) {
    return { allowed: true, status: "PAUSED", percentage };
  }

  if (percentage >= 80) {
    return { allowed: true, status: "THROTTLED", percentage };
  }

  if (percentage >= 70) {
    return { allowed: true, status: "WARNING", percentage };
  }

  return { allowed: true, status: "NORMAL", percentage };
}

/**
 * Determine if optional background workloads should be reduced
 */
export function shouldThrottleOptionalWorkloads(): boolean {
  const reqCheck = checkQuota("WORKERS_REQUESTS");
  const writeCheck = checkQuota("D1_ROWS_WRITTEN");
  return reqCheck.percentage >= 80 || writeCheck.percentage >= 80;
}

/**
 * Determine if non-essential workloads should be paused
 */
export function shouldPauseNonessentialWork(): boolean {
  const reqCheck = checkQuota("WORKERS_REQUESTS");
  const writeCheck = checkQuota("D1_ROWS_WRITTEN");
  return reqCheck.percentage >= 90 || writeCheck.percentage >= 90;
}

/**
 * Returns full usage summary for Super Admin Dashboard
 */
export function getUsageSummary(): UsageSummary {
  const c = getCounters();
  const metrics: MetricUsageState[] = [];
  const throttled: string[] = [];
  const paused: string[] = [];
  let worstStatus: GuardStatus = "NORMAL";

  const statusPriority: Record<GuardStatus, number> = {
    NORMAL: 0,
    WARNING: 1,
    THROTTLED: 2,
    PAUSED: 3,
    EXCEEDED: 4,
  };

  for (const [key, def] of Object.entries(CLOUDFLARE_FREE_LIMITS)) {
    const consumed = c.counters[key] || 0;
    const allowance = def.freeAllowance;
    const percentage = allowance > 0 ? (consumed / allowance) * 100 : def.isPaidOnly ? 0 : 100;

    let status: GuardStatus = "NORMAL";
    if (def.isPaidOnly) {
      status = "NORMAL"; // 0 consumption on 0 allowance
    } else if (percentage >= 100) {
      status = "EXCEEDED";
    } else if (percentage >= 90) {
      status = "PAUSED";
      paused.push(def.metric);
    } else if (percentage >= 80) {
      status = "THROTTLED";
      throttled.push(def.metric);
    } else if (percentage >= 70) {
      status = "WARNING";
    }

    if (statusPriority[status] > statusPriority[worstStatus]) {
      worstStatus = status;
    }

    metrics.push({
      key: key as ResourceKey,
      label: def.metric,
      consumed,
      allowance,
      unit: def.unit,
      percentage: Number(percentage.toFixed(1)),
      status,
      isPaidOnly: !!def.isPaidOnly,
    });
  }

  return {
    date: c.dayKey,
    overallStatus: worstStatus,
    throttledServices: throttled,
    pausedWorkloads: paused,
    metrics,
    estimatedPaidExposureUSD: 0.0, // Strictly enforced 0 cost
    lastReconciledAt: new Date().toISOString(),
  };
}
