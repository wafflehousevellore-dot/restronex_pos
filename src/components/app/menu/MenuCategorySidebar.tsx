"use client";

import React, { useState } from "react";
import {
  FolderTree,
  Plus,
  Search,
  Edit2,
  Trash2,
  ChevronRight,
  X,
  Layers,
} from "lucide-react";

export interface CategoryData {
  id: string;
  name: string;
  slug?: string;
  sortOrder?: number;
  isActive?: boolean;
  imageUrl?: string | null;
  items?: Array<{ id: string; name: string; isActive?: boolean }>;
}

interface MenuCategorySidebarProps {
  categories: CategoryData[];
  selectedCategoryId: string;
  onSelectCategory: (categoryId: string) => void;
  onOpenCreateCategory: () => void;
  onOpenEditCategory: (category: CategoryData) => void;
  onDeleteCategory: (category: CategoryData) => void;
  totalProductsCount: number;
}

export function MenuCategorySidebar({
  categories,
  selectedCategoryId,
  onSelectCategory,
  onOpenCreateCategory,
  onOpenEditCategory,
  onDeleteCategory,
  totalProductsCount,
}: MenuCategorySidebarProps) {
  const [search, setSearch] = useState("");

  const filteredCategories = categories.filter((c) =>
    c.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="w-full lg:w-64 bg-surface rounded-xl border border-border shadow-2xs p-3 flex flex-col shrink-0">
      {/* Header & Add Category Button */}
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-border">
        <div className="flex items-center gap-1.5">
          <FolderTree className="w-4 h-4 text-primary" />
          <span className="text-xs font-black text-foreground uppercase tracking-wider">
            Categories ({categories.length})
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenCreateCategory}
          className="p-1 rounded-lg bg-primary/12 hover:bg-primary hover:text-foreground text-primary text-xs font-bold transition flex items-center gap-1 shadow-2xs"
          title="Create New Category"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="text-[11px] pr-1">New</span>
        </button>
      </div>

      {/* Category Search Input */}
      <div className="relative my-2.5">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
        <input
          type="text"
          placeholder="Filter categories..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full pl-8 pr-6 py-1.5 text-xs bg-surface-secondary border border-border rounded-lg text-foreground placeholder:text-muted-foreground focus:bg-surface-elevated focus:outline-none focus:ring-1 focus:ring-primary transition"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-muted-foreground"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Categories Scrollable List */}
      <div className="space-y-1 overflow-y-auto max-h-[460px] pr-0.5">
        {/* All Products Option */}
        <button
          type="button"
          onClick={() => onSelectCategory("ALL")}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold transition text-left cursor-pointer ${
            selectedCategoryId === "ALL"
              ? "bg-primary text-primary-foreground shadow-xs"
              : "text-foreground hover:bg-surface-elevated"
          }`}
        >
          <div className="flex items-center gap-2 truncate">
            <Layers className="w-3.5 h-3.5 shrink-0 opacity-80" />
            <span className="truncate">All Categories</span>
          </div>
          <span
            className={`text-[11px] font-bold px-1.5 py-0.2 rounded-full ${
              selectedCategoryId === "ALL"
                ? "bg-white/30 text-primary-foreground"
                : "bg-surface-secondary text-muted-foreground"
            }`}
          >
            {totalProductsCount}
          </span>
        </button>

        {/* Individual Categories */}
        {filteredCategories.length === 0 ? (
          <p className="text-[11px] text-muted-foreground py-4 text-center">No categories found</p>
        ) : (
          filteredCategories.map((cat) => {
            const isSelected = selectedCategoryId === cat.id;
            const count = cat.items?.filter((it) => it.isActive !== false).length || 0;

            return (
              <div
                key={cat.id}
                className={`group flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-semibold transition text-left ${
                  isSelected
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-foreground hover:bg-surface-elevated"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectCategory(cat.id)}
                  className="flex-1 flex items-center justify-between gap-1.5 truncate text-left cursor-pointer mr-1"
                >
                  <span className="truncate font-medium">{cat.name}</span>
                  <span
                    className={`text-[11px] font-bold px-1.5 py-0.2 rounded-full shrink-0 ${
                      isSelected
                        ? "bg-white/30 text-primary-foreground"
                        : "bg-surface-secondary text-muted-foreground"
                    }`}
                  >
                    {count}
                  </span>
                </button>

                {/* Edit & Delete Action Icons (hover-revealed) */}
                <div
                  className={`flex items-center gap-0.5 shrink-0 ${
                    isSelected ? "text-foreground" : "opacity-0 group-hover:opacity-100 transition"
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenEditCategory(cat);
                    }}
                    className={`p-1 rounded hover:bg-black/10 transition ${
                      isSelected ? "text-foreground" : "text-muted-foreground hover:text-foreground"
                    }`}
                    title="Edit category"
                  >
                    <Edit2 className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteCategory(cat);
                    }}
                    className={`p-1 rounded hover:bg-black/10 transition ${
                      isSelected ? "text-foreground" : "text-muted-foreground hover:text-destructive"
                    }`}
                    title="Delete category"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
