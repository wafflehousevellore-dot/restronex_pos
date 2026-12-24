"use client";

import * as React from "react";
import { Search, Layers, Check, Circle, Filter } from "lucide-react";
import { cn } from "@/lib/utils";

export interface CategoryInfo {
  id: string;
  name: string;
  count: number;
}

export interface POSCategoryNavProps {
  categories: CategoryInfo[];
  selectedCategory: string;
  onSelectCategory: (categoryId: string) => void;
  dietFilter: "ALL" | "VEG" | "NON_VEG";
  onDietFilterChange: (diet: "ALL" | "VEG" | "NON_VEG") => void;
  inStockOnly: boolean;
  onInStockOnlyChange: (inStock: boolean) => void;
  totalProductsCount: number;
  className?: string;
}

export function POSCategoryNav({
  categories,
  selectedCategory,
  onSelectCategory,
  dietFilter,
  onDietFilterChange,
  inStockOnly,
  onInStockOnlyChange,
  totalProductsCount,
  className,
}: POSCategoryNavProps) {
  const [searchQuery, setSearchQuery] = React.useState("");

  const filteredCategories = React.useMemo(() => {
    if (!searchQuery.trim()) return categories;
    const q = searchQuery.toLowerCase().trim();
    return categories.filter((c) => c.name.toLowerCase().includes(q));
  }, [categories, searchQuery]);

  return (
    <div
      className={cn(
        "flex flex-col h-full bg-surface border border-border rounded-2xl p-3 shadow-2xs overflow-hidden",
        className
      )}
    >
      {/* Category Header */}
      <div className="pb-3 border-b border-border space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-1.5 text-xs font-bold text-foreground uppercase tracking-wider">
            <Layers className="h-4 w-4 text-primary" />
            <span>Categories</span>
          </div>
          <span className="text-[11px] font-bold bg-primary/12 text-primary px-2 py-0.5 rounded-full">
            {categories.length}
          </span>
        </div>

        {/* Category Search Input */}
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search category..."
            className="w-full h-8 rounded-xl border border-border bg-surface-secondary pl-8 pr-2.5 text-xs text-foreground placeholder-muted-foreground focus:outline-none focus:border-primary transition"
          />
        </div>

        {/* Diet Quick Filter: All / Veg / Non-Veg */}
        <div className="grid grid-cols-[auto_1fr_auto] gap-1 bg-surface-secondary p-1 rounded-xl border border-border whitespace-nowrap *:px-1.5">
          <button
            type="button"
            onClick={() => onDietFilterChange("ALL")}
            className={cn(
              "min-h-9 text-[11px] font-bold rounded-lg transition text-center",
              dietFilter === "ALL"
                ? "bg-surface text-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => onDietFilterChange("VEG")}
            className={cn(
              "min-h-9 text-[11px] font-bold rounded-lg transition flex items-center justify-center gap-1",
              dietFilter === "VEG"
                ? "bg-surface text-success shadow-2xs border border-success/30"
                : "text-muted-foreground hover:text-success"
            )}
          >
            <span className="h-2 w-2 rounded-full bg-success inline-block" />
            <span>Veg</span>
          </button>
          <button
            type="button"
            onClick={() => onDietFilterChange("NON_VEG")}
            className={cn(
              "min-h-9 text-[11px] font-bold rounded-lg transition flex items-center justify-center gap-1",
              dietFilter === "NON_VEG"
                ? "bg-surface text-destructive shadow-2xs border border-destructive/30"
                : "text-muted-foreground hover:text-destructive"
            )}
          >
            <span className="h-2 w-2 rounded-full bg-destructive inline-block" />
            <span>Non-Veg</span>
          </button>
        </div>
      </div>

      {/* Category List */}
      <div className="flex-1 overflow-y-auto py-2.5 space-y-1 scrollbar-thin">
        {/* All Products Option */}
        <button
          type="button"
          onClick={() => onSelectCategory("All")}
          className={cn(
            "w-full flex items-center justify-between min-h-12 rounded-xl px-3 py-2 text-sm font-semibold transition text-left",
            selectedCategory === "All"
              ? "bg-primary text-primary-foreground shadow-xs font-bold"
              : "text-foreground hover:bg-surface-elevated"
          )}
        >
          <span className="truncate">All Products</span>
          <span
            className={cn(
              "text-[11px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ml-1.5",
              selectedCategory === "All"
                ? "bg-white/30 text-primary-foreground"
                : "bg-surface-secondary text-muted-foreground"
            )}
          >
            {totalProductsCount}
          </span>
        </button>

        {filteredCategories.map((c) => {
          const isSelected = selectedCategory === c.id;

          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onSelectCategory(c.id)}
              className={cn(
                "w-full flex items-center justify-between min-h-12 rounded-xl px-3 py-2 text-sm font-semibold transition text-left",
                isSelected
                  ? "bg-primary text-primary-foreground shadow-xs font-bold"
                  : "text-foreground hover:bg-surface-elevated"
              )}
            >
              <span className="line-clamp-2 leading-tight">{c.name}</span>
              <span
                className={cn(
                  "text-[11px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ml-1.5",
                  isSelected
                    ? "bg-white/30 text-primary-foreground"
                    : "bg-surface-secondary text-muted-foreground"
                )}
              >
                {c.count}
              </span>
            </button>
          );
        })}

        {filteredCategories.length === 0 && (
          <div className="text-center py-6 text-xs text-muted-foreground">
            No categories matching &quot;{searchQuery}&quot;
          </div>
        )}
      </div>

      {/* Footer Toggle: In-Stock Only */}
      <div className="pt-2.5 border-t border-border px-1">
        <label className="flex items-center justify-between cursor-pointer text-xs text-foreground font-semibold select-none">
          <span>In-Stock Only</span>
          <input
            type="checkbox"
            checked={inStockOnly}
            onChange={(e) => onInStockOnlyChange(e.target.checked)}
            className="rounded border-border text-primary focus:ring-primary/30 h-4 w-4 cursor-pointer"
          />
        </label>
      </div>
    </div>
  );
}
