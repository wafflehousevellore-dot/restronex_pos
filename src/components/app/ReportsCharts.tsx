"use client";

import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";

interface DayPoint {
  date: string;
  label: string;
  salesPaise: number;
  orders: number;
  taxPaise: number;
}

interface HourPoint {
  hour: number;
  label: string;
  orders: number;
  salesPaise: number;
}

function formatINRCompact(paise: number): string {
  const rupees = paise / 100;
  if (rupees >= 100000) return `₹${(rupees / 100000).toFixed(1)}L`;
  if (rupees >= 1000) return `₹${(rupees / 1000).toFixed(1)}k`;
  return `₹${Math.round(rupees)}`;
}

export function SalesTrendChart({ data }: { data: DayPoint[] }) {
  const chartData = data.map((d) => ({
    ...d,
    revenueInr: Number((d.salesPaise / 100).toFixed(2)),
    taxInr: Number((d.taxPaise / 100).toFixed(2)),
  }));

  if (chartData.length === 0) {
    return (
      <div className="h-64 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-xl bg-background">
        No daily revenue data yet for this period.
      </div>
    );
  }

  return (
    <div className="h-64 w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="restroRevenueGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--primary)" stopOpacity={0.28} />
              <stop offset="95%" stopColor="var(--primary)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            minTickGap={20}
          />
          <YAxis
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={false}
            width={54}
            tickFormatter={(v) => formatINRCompact(Number(v || 0) * 100)}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "var(--surface)",
              borderColor: "var(--border)",
              borderRadius: "12px",
              fontSize: "12px",
              color: "var(--foreground)",
            }}
            formatter={(value, name) => {
              const num = Number(value || 0);
              if (name === "orders") return [`${num} orders`, "Orders"];
              return [`₹${num.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, name === "taxInr" ? "GST" : "Sales"];
            }}
          />
          <Area
            type="monotone"
            dataKey="revenueInr"
            name="Sales"
            stroke="var(--primary)"
            strokeWidth={2.5}
            fill="url(#restroRevenueGrad)"
            activeDot={{ r: 5, fill: "var(--primary)" }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function HourlyTrafficChart({
  data,
  timeZone,
}: {
  data: HourPoint[];
  timeZone: string;
}) {
  const chartData = data.map((h) => ({
    ...h,
    revenueInr: Number((h.salesPaise / 100).toFixed(2)),
    shortHour: `${String(h.hour).padStart(2, "0")}h`,
  }));

  const hasAnyOrders = chartData.some((h) => h.orders > 0);
  if (!hasAnyOrders) {
    return (
      <div className="h-64 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-xl bg-background">
        No hourly order traffic recorded yet ({timeZone}).
      </div>
    );
  }

  return (
    <div className="h-64 w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="shortHour"
            tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            interval={2}
          />
          <YAxis
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={false}
            width={48}
            allowDecimals={false}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "var(--surface)",
              borderColor: "var(--border)",
              borderRadius: "12px",
              fontSize: "12px",
              color: "var(--foreground)",
            }}
            labelFormatter={(label) => `Hour ${label} (${timeZone})`}
            formatter={(value, name) => {
              const num = Number(value || 0);
              if (name === "orders") return [`${num} orders`, "Orders"];
              return [`₹${num.toLocaleString("en-IN")}`, "Revenue"];
            }}
          />
          <Bar
            dataKey="orders"
            name="orders"
            fill="var(--primary)"
            radius={[4, 4, 0, 0]}
            maxBarSize={18}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

