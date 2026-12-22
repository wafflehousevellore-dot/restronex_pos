"use client";

import * as React from "react";
import { Search, Sparkles, Plus, AlertCircle, UtensilsCrossed } from "lucide-react";
import { formatINR } from "@/lib/money";
import { MenuItem } from "../POSClient";
import { cn } from "@/lib/utils";

export interface POSProductGridProps {
  items: MenuItem[];
  onSelectItem: (item: MenuItem) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  /** On phones the search box is closed until the header's search button is tapped. */
  phoneSearchOpen?: boolean;
  className?: string;
}

interface ProductCardProps {
  item: MenuItem;
  onSelectItem: (item: MenuItem) => void;
}

const ProductCard = React.memo(function ProductCard({ item, onSelectItem }: ProductCardProps) {
  const hasAddons = Boolean(item.addonLinks && item.addonLinks.length > 0);
  const isSoldOut = Boolean(item.isSoldOut);

  return (
    <button
      type="button"
      disabled={isSoldOut}
      onClick={() => onSelectItem(item)}
      className={cn(
        "group relative flex flex-col rounded-2xl border p-2.5 text-left transition-all active:scale-[0.98] select-none",
        isSoldOut
          ? "bg-background border-border opacity-60 cursor-not-allowed"
          : "bg-surface border-border hover:border-primary hover:shadow-md cursor-pointer"
      )}
    >
      {/* Item Image / Fallback Tile */}
      <div className="relative aspect-[4/3] w-full bg-background rounded-xl overflow-hidden border border-border mb-2">
        {item.imageUrl ? (
          <img
            src={item.imageUrl}
            alt={item.name}
            loading="lazy"
            className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="h-full w-full flex items-center justify-center bg-gradient-to-br from-background to-surface-secondary text-primary font-black text-lg">
            {item.name.slice(0, 2).toUpperCase()}
          </div>
        )}

        {/* Veg / Non-Veg Dot Indicator */}
        <span
          title={item.isVeg ? "Veg" : "Non-veg"}
          className={cn(
            "absolute top-1.5 right-1.5 rounded-[4px] border-[1.5px] bg-white p-[3px] shadow-2xs",
            item.isVeg ? "border-emerald-600" : "border-red-600"
          )}
          data-paper
        >
          <span className={cn("block h-1.5 w-1.5 rounded-full", item.isVeg ? "bg-emerald-600" : "bg-red-600")} />
        </span>

        {/* Modifiers Badge */}
        {hasAddons && !isSoldOut && (
          <span className="absolute bottom-1.5 left-1.5 rounded-md bg-primary text-primary-foreground text-[9px] font-bold px-1.5 py-0.5 shadow-2xs">
            Customise
          </span>
        )}

        {/* Sold Out Overlay */}
        {isSoldOut && (
          <div className="absolute inset-0 bg-black/50 backdrop-blur-2xs flex items-center justify-center">
            <span className="rounded-md bg-red-600 text-white text-[10px] font-bold px-2 py-0.5">
              Sold Out
            </span>
          </div>
        )}
      </div>

      {/* Item Metadata */}
      <div className="flex-1 flex flex-col justify-between space-y-1">
        <div className="font-bold text-sm md:text-xs text-foreground line-clamp-2 leading-tight group-hover:text-primary transition-colors">
          {item.name}
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="font-black text-sm text-foreground tabular-nums">
            {formatINR(item.pricePaise)}
          </span>

          {!isSoldOut && (
            <div className="h-8 w-8 md:h-7 md:w-7 rounded-full bg-primary group-hover:bg-primary-hover text-primary-foreground flex items-center justify-center transition-colors shadow-2xs">
              <Plus className="h-4 w-4" />
            </div>
          )}
        </div>
      </div>
    </button>
  );
});

export function POSProductGrid({
  items,
  onSelectItem,
  searchQuery,
  onSearchChange,
  searchInputRef,
  phoneSearchOpen = false,
  className,
}: POSProductGridProps) {
  const [visibleCount, setVisibleCount] = React.useState(36);

  React.useEffect(() => {
    setVisibleCount(36);
  }, [items.length, searchQuery]);

  const displayedItems = React.useMemo(() => {
    return items.slice(0, visibleCount);
  }, [items, visibleCount]);

  return (
    <div
      className={cn(
        "flex flex-col h-full bg-surface border border-border rounded-3xl p-4 shadow-2xs overflow-hidden",
        "max-md:bg-transparent max-md:border-0 max-md:rounded-none max-md:p-0 max-md:shadow-none max-md:overflow-visible",
        className
      )}
    >
      {/* Top Search Toolbar */}
      <div
        className={cn(
          "pb-3 border-b border-border flex items-center justify-between gap-3 max-md:border-0",
          !phoneSearchOpen && !searchQuery && "max-md:hidden"
        )}
      >
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search items by name or code... (Press F1 or /)"
            className="w-full h-10 rounded-2xl border border-border bg-background pl-9 pr-14 text-base md:text-sm text-foreground placeholder-[#A0ACA5] focus:outline-none focus:border-primary focus:bg-surface focus:ring-2 focus:ring-primary/15 transition"
          />
          <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 hidden sm:inline-flex items-center px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground bg-surface border border-border rounded-md pointer-events-none">
            F1
          </kbd>
        </div>

        <div className="text-xs font-semibold text-muted-foreground shrink-0">
          <span className="font-bold text-foreground">{items.length}</span> items
        </div>
      </div>

      {/* Product Tiles Scrollable Grid */}
      <div className="flex-1 overflow-y-auto pt-3 scrollbar-thin max-md:overflow-visible max-md:pt-0">
        {items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
            <div className="h-12 w-12 rounded-2xl bg-surface flex items-center justify-center text-muted-foreground mb-3">
              <UtensilsCrossed className="h-6 w-6" />
            </div>
            <div className="text-sm font-bold text-foreground">No menu items found</div>
            <div className="text-xs mt-1 max-w-xs">
              No products match your current search and category filters.
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
              {displayedItems.map((item) => (
                <ProductCard
                  key={item.id}
                  item={item}
                  onSelectItem={onSelectItem}
                />
              ))}
            </div>

            {items.length > visibleCount && (
              <div className="text-center pt-2 pb-3">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + 36)}
                  className="px-4 py-2 rounded-xl bg-surface hover:bg-primary/15 text-primary font-bold text-xs transition shadow-2xs"
                >
                  Load More Products ({items.length - visibleCount} remaining)
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
