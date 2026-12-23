"use client";

import React from "react";
import { Users, Award, Coins, TrendingUp, MessageSquare, CheckCircle2 } from "lucide-react";

interface CrmMetricsCardsProps {
  metrics?: {
    totalCustomers: number;
    activeLoyaltyMembers: number;
    totalPointsInCirculation: number;
    totalRevenuePaise: number;
    averageOrderValuePaise: number;
    repeatCustomerRate: number;
    marketingOptInRate: number;
    repeatCustomersCount: number;
    marketingOptInCount: number;
  };
  feedbackMetrics?: {
    avgRating: string;
    npsScore: number;
    csatPercent: number;
    total: number;
    unresolvedCount: number;
  };
}

export function CrmMetricsCards({ metrics, feedbackMetrics }: CrmMetricsCardsProps) {
  const m = metrics || {
    totalCustomers: 0,
    activeLoyaltyMembers: 0,
    totalPointsInCirculation: 0,
    totalRevenuePaise: 0,
    averageOrderValuePaise: 0,
    repeatCustomerRate: 0,
    marketingOptInRate: 0,
    repeatCustomersCount: 0,
    marketingOptInCount: 0,
  };

  const fb = feedbackMetrics || {
    total: 0,
    avgRating: "0.0",
    npsScore: 0,
    csatPercent: 0,
    unresolvedCount: 0,
  };

  const cards = [
    {
      title: "Total Customer Base",
      value: m.totalCustomers.toLocaleString(),
      subtext: `${m.repeatCustomersCount} repeat diners (${m.repeatCustomerRate}%)`,
      icon: Users,
      color: "text-primary",
      bg: "bg-primary/12",
    },
    {
      title: "Active Loyalty Members",
      value: m.activeLoyaltyMembers.toLocaleString(),
      subtext: `${m.totalCustomers > 0 ? Math.round((m.activeLoyaltyMembers / m.totalCustomers) * 100) : 0}% enrolled with active balance`,
      icon: Award,
      color: "text-warning",
      bg: "bg-warning/10",
    },
    {
      title: "Points in Circulation",
      value: m.totalPointsInCirculation.toLocaleString(),
      subtext: `Worth ₹${m.totalPointsInCirculation.toLocaleString()} in diner credit`,
      icon: Coins,
      color: "text-success",
      bg: "bg-success/10",
    },
    {
      title: "Average Order Value",
      value: `₹${Math.round(m.averageOrderValuePaise / 100).toLocaleString()}`,
      subtext: `From ₹${Math.round(m.totalRevenuePaise / 100).toLocaleString()} customer spend`,
      icon: TrendingUp,
      color: "text-info",
      bg: "bg-info/10",
    },
    {
      title: "Guest CSAT & NPS",
      value: fb.total ? `${fb.csatPercent}% CSAT` : "–",
      subtext: fb.total ? `${fb.npsScore > 0 ? "+" : ""}${fb.npsScore} NPS • ★ ${fb.avgRating} / 5.0` : "No reviews yet",
      icon: MessageSquare,
      color: "text-violet",
      bg: "bg-violet/10",
    },
    {
      title: "Marketing Consent Rate",
      value: `${m.marketingOptInRate}%`,
      subtext: `${m.marketingOptInCount} diners opted in for WhatsApp promos`,
      icon: CheckCircle2,
      color: "text-success",
      bg: "bg-success/10",
    },
  ];

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
      {cards.map((card, idx) => {
        const Icon = card.icon;
        return (
          <div
            key={idx}
            className="rounded-2xl border border-border bg-surface p-4 shadow-xs transition hover:shadow-sm"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                {card.title}
              </span>
              <div className={`flex h-7 w-7 items-center justify-center rounded-lg ${card.bg}`}>
                <Icon className={`h-4 w-4 ${card.color}`} />
              </div>
            </div>
            <div className="mt-2 text-xl font-black text-foreground">{card.value}</div>
            <p className="mt-1 text-[11px] font-medium text-muted-foreground truncate">{card.subtext}</p>
          </div>
        );
      })}
    </div>
  );
}
