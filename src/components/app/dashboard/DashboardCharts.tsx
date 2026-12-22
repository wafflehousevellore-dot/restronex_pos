"use client";

import * as React from "react";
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
import { formatINR } from "@/lib/money";

export interface TrendPoint {
  label: string;
  revenuePaise: number;
  orders: number;
  aovPaise: number;
}

function formatCompactINR(paise: number): string {
  const rupees = paise / 100;
  if (rupees >= 100000) return `₹${(rupees / 100000).toFixed(1)}L`;
  if (rupees >= 1000) return `₹${(rupees / 1000).toFixed(1)}k`;
  return `₹${Math.round(rupees)}`;
}

export function RevenueTrendChart({ data }: { data: TrendPoint[] }) {
  const chartData = React.useMemo(() => {
    return data.map((d) => ({
      ...d,
      revenueInr: Number((d.revenuePaise / 100).toFixed(2)),
      aovInr: Number((d.aovPaise / 100).toFixed(2)),
    }));
  }, [data]);

  if (chartData.length === 0) {
    return (
      <div className="h-72 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-2xl bg-surface-secondary">
        No revenue data recorded for this selected time window.
      </div>
    );
  }

  return (
    <div className="h-52 md:h-72 w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
          <defs>
            <linearGradient id="revenueGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--primary)" stopOpacity={0.45} />
              <stop offset="95%" stopColor="var(--primary)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            minTickGap={24}
          />
          <YAxis
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={false}
            width={58}
            tickFormatter={(v) => formatCompactINR(Number(v || 0) * 100)}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border)",
              borderRadius: "16px",
              boxShadow: "0 10px 15px -3px rgba(0, 0, 0, 0.05)",
              fontSize: "12px",
              color: "var(--foreground)",
              padding: "10px 14px",
            }}
            formatter={(val: any, name: any) => {
              const num = Number(val || 0);
              if (name === "Orders") return [`${num} orders`, "Order Count"];
              return [formatINR(Math.round(num * 100)), "Revenue"];
            }}
          />
          <Area
            type="monotone"
            dataKey="revenueInr"
            name="Revenue"
            stroke="var(--primary)"
            strokeWidth={2.5}
            fill="url(#revenueGrad)"
            activeDot={{ r: 5, fill: "var(--primary)", stroke: "var(--surface)", strokeWidth: 2 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function OrderVolumeChart({ data }: { data: TrendPoint[] }) {
  if (data.length === 0) {
    return (
      <div className="h-72 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-2xl bg-surface-secondary">
        No order data recorded for this selected time window.
      </div>
    );
  }

  return (
    <div className="h-52 md:h-72 w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            minTickGap={24}
          />
          <YAxis
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={false}
            width={40}
            allowDecimals={false}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border)",
              borderRadius: "16px",
              boxShadow: "0 10px 15px -3px rgba(0, 0, 0, 0.05)",
              fontSize: "12px",
              color: "var(--foreground)",
              padding: "10px 14px",
            }}
            formatter={(val: any) => [`${val} orders`, "Total Orders"]}
          />
          <Bar
            dataKey="orders"
            name="Orders"
            fill="var(--primary)"
            radius={[6, 6, 0, 0]}
            maxBarSize={40}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function AovTrendChart({ data }: { data: TrendPoint[] }) {
  const chartData = React.useMemo(() => {
    return data.map((d) => ({
      ...d,
      aovInr: Number((d.aovPaise / 100).toFixed(2)),
    }));
  }, [data]);

  if (chartData.length === 0) {
    return (
      <div className="h-72 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-2xl bg-surface-secondary">
        No AOV data recorded for this selected time window.
      </div>
    );
  }

  return (
    <div className="h-52 md:h-72 w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
          <defs>
            <linearGradient id="aovGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--info-text)" stopOpacity={0.25} />
              <stop offset="95%" stopColor="var(--info-text)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            minTickGap={24}
          />
          <YAxis
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={false}
            width={58}
            tickFormatter={(v) => formatCompactINR(Number(v || 0) * 100)}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border)",
              borderRadius: "16px",
              boxShadow: "0 10px 15px -3px rgba(0, 0, 0, 0.05)",
              fontSize: "12px",
              color: "var(--foreground)",
              padding: "10px 14px",
            }}
            formatter={(val: any) => [formatINR(Math.round(Number(val) * 100)), "Average Order Value"]}
          />
          <Area
            type="monotone"
            dataKey="aovInr"
            name="AOV"
            stroke="var(--info-text)"
            strokeWidth={2.5}
            fill="url(#aovGrad)"
            activeDot={{ r: 5, fill: "var(--info-text)", stroke: "var(--surface)", strokeWidth: 2 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function OutletComparisonBarChart({
  data,
}: {
  data: { name: string; revenuePaise: number; orders: number }[];
}) {
  const chartData = React.useMemo(() => {
    return data.map((d) => ({
      name: d.name,
      revenueInr: Number((d.revenuePaise / 100).toFixed(2)),
      orders: d.orders,
    }));
  }, [data]);

  return (
    <div className="h-64 w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={chartData}
          layout="vertical"
          margin={{ top: 5, right: 20, left: 20, bottom: 5 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
          <XAxis
            type="number"
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            tickFormatter={(v) => formatCompactINR(Number(v || 0) * 100)}
          />
          <YAxis
            type="category"
            dataKey="name"
            tick={{ fontSize: 12, fill: "var(--foreground)", fontWeight: 600 }}
            tickLine={false}
            axisLine={false}
            width={100}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border)",
              borderRadius: "16px",
              boxShadow: "0 10px 15px -3px rgba(0, 0, 0, 0.05)",
              fontSize: "12px",
              color: "var(--foreground)",
              padding: "10px 14px",
            }}
            formatter={(val: any, name: any) => {
              if (name === "Orders") return [`${val} orders`, "Orders"];
              return [formatINR(Math.round(Number(val) * 100)), "Revenue"];
            }}
          />
          <Bar
            dataKey="revenueInr"
            name="Revenue"
            fill="var(--primary)"
            radius={[0, 6, 6, 0]}
            maxBarSize={28}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
