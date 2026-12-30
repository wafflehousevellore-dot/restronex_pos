"use client";

import React, { useEffect, useState } from "react";
import { formatINR } from "@/lib/money";
import { MenuItemData } from "./ProductFormModal";
import { CategoryData } from "./MenuCategorySidebar";
import {
  Search,
  Plus,
  Filter,
  Download,
  Upload,
  Edit2,
  Copy,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Layers,
  Leaf,
  Beef,
  ArrowUpDown,
  Utensils,
  Image as ImageIcon,
} from "lucide-react";

interface MenuProductTableProps {
  items: MenuItemData[];
  categories: CategoryData[];
  selectedCategoryId: string;
  selectedItemIds: string[];
  onToggleSelectItem: (itemId: string) => void;
  onToggleSelectAll: () => void;
  onOpenCreateProduct: () => void;
  onOpenEditProduct: (product: MenuItemData) => void;
  onDuplicateProduct: (product: MenuItemData) => void;
  onDeleteProduct: (product: MenuItemData) => void;
  onToggleStock: (product: MenuItemData) => void;
  onExportCsv: () => void;
  onImportCsv: () => void;
  showArchived?: boolean;
  archivedCount?: number;
  onToggleShowArchived?: () => void;
  isLoading: boolean;
}

export function MenuProductTable({
  items,
  categories,
  selectedCategoryId,
  selectedItemIds,
  onToggleSelectItem,
  onToggleSelectAll,
  onOpenCreateProduct,
  onOpenEditProduct,
  onDuplicateProduct,
  onDeleteProduct,
  onToggleStock,
  onExportCsv,
  onImportCsv,
  showArchived = false,
  archivedCount = 0,
  onToggleShowArchived,
  isLoading,
}: MenuProductTableProps) {
  const [search, setSearch] = useState("");
  const [foodTypeFilter, setFoodTypeFilter] = useState<"ALL" | "VEG" | "NON_VEG">("ALL");
  const [stockFilter, setStockFilter] = useState<"ALL" | "IN_STOCK" | "OUT_OF_STOCK">("ALL");
  const [sortField, setSortField] = useState<"name" | "pricePaise" | "category">("name");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  // Filter items
  const filteredItems = items.filter((item) => {
    // Category filter
    if (selectedCategoryId !== "ALL" && item.categoryId !== selectedCategoryId) {
      return false;
    }
    // Search query
    if (search.trim()) {
      const q = search.toLowerCase();
      const matchName = item.name.toLowerCase().includes(q);
      const matchSku = item.sku?.toLowerCase().includes(q);
      const matchDesc = item.description?.toLowerCase().includes(q);
      if (!matchName && !matchSku && !matchDesc) return false;
    }
    // Food type filter
    if (foodTypeFilter === "VEG" && !item.isVeg) return false;
    if (foodTypeFilter === "NON_VEG" && item.isVeg) return false;
    // Stock filter
    if (stockFilter === "IN_STOCK" && item.isSoldOut) return false;
    if (stockFilter === "OUT_OF_STOCK" && !item.isSoldOut) return false;

    return true;
  });

  // Sort items
  const sortedItems = [...filteredItems].sort((a, b) => {
    if (sortField === "name") {
      return sortOrder === "asc"
        ? a.name.localeCompare(b.name)
        : b.name.localeCompare(a.name);
    }
    if (sortField === "pricePaise") {
      return sortOrder === "asc" ? a.pricePaise - b.pricePaise : b.pricePaise - a.pricePaise;
    }
    if (sortField === "category") {
      const catA = a.category?.name || "";
      const catB = b.category?.name || "";
      return sortOrder === "asc" ? catA.localeCompare(catB) : catB.localeCompare(catA);
    }
    return 0;
  });

  const handleSort = (field: "name" | "pricePaise" | "category") => {
    if (sortField === field) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortOrder("asc");
    }
  };

  const totalPages = Math.max(1, Math.ceil(sortedItems.length / pageSize));
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const paginatedItems = sortedItems.slice((safeCurrentPage - 1) * pageSize, safeCurrentPage * pageSize);

  const allOnPageSelected =
    paginatedItems.length > 0 && paginatedItems.every((it) => selectedItemIds.includes(it.id));

  return (
    <div className="min-w-0 flex-1 bg-surface rounded-xl border border-border shadow-2xs overflow-hidden flex flex-col">
      {/* Top Filter and Actions Toolbar */}
      <div className="p-3 border-b border-border flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 bg-surface">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          {/* Search Box */}
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
            <input
              type="text"
              placeholder="Search products by name, SKU..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-surface-secondary border border-border rounded-lg text-foreground placeholder:text-muted-foreground focus:bg-surface-elevated focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          {/* Food Type Toggle */}
          <div className="flex items-center rounded-lg border border-border p-0.5 bg-surface-secondary text-xs">
            <button
              type="button"
              onClick={() => setFoodTypeFilter("ALL")}
              className={`px-2 py-1 font-semibold rounded ${
                foodTypeFilter === "ALL"
                  ? "bg-surface text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setFoodTypeFilter("VEG")}
              className={`px-2 py-1 font-semibold rounded flex items-center gap-1 ${
                foodTypeFilter === "VEG"
                  ? "bg-surface text-success shadow-2xs"
                  : "text-muted-foreground hover:text-success"
              }`}
            >
              <Leaf className="w-3 h-3 text-success" />
              Veg
            </button>
            <button
              type="button"
              onClick={() => setFoodTypeFilter("NON_VEG")}
              className={`px-2 py-1 font-semibold rounded flex items-center gap-1 ${
                foodTypeFilter === "NON_VEG"
                  ? "bg-surface text-destructive shadow-2xs"
                  : "text-muted-foreground hover:text-destructive"
              }`}
            >
              <Beef className="w-3 h-3 text-destructive" />
              Non-Veg
            </button>
          </div>

          {/* Stock Filter Dropdown */}
          <select
            value={stockFilter}
            onChange={(e) => setStockFilter(e.target.value as any)}
            className="px-2.5 py-1.5 text-xs bg-surface-secondary border border-border rounded-lg text-foreground font-medium focus:outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="ALL">All Stock States</option>
            <option value="IN_STOCK">In-Stock Only</option>
            <option value="OUT_OF_STOCK">Out-of-Stock Only</option>
          </select>

          {archivedCount > 0 && onToggleShowArchived && (
            <button
              type="button"
              onClick={onToggleShowArchived}
              className={`px-2.5 py-1.5 text-xs rounded-lg border font-semibold transition cursor-pointer ${
                showArchived
                  ? "bg-primary/12 border-primary/40 text-primary"
                  : "bg-surface-secondary border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {showArchived ? `Showing Archived (${archivedCount})` : `Show Archived (${archivedCount})`}
            </button>
          )}
        </div>

        {/* Right Toolbar: CSV Export/Import & Add Product */}
        <div className="flex items-center gap-1.5 self-end sm:self-auto">
          <button
            type="button"
            onClick={onExportCsv}
            className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-surface-hover transition"
            title="Export Menu to CSV"
          >
            <Download className="w-4 h-4 text-muted-foreground" />
          </button>
          <button
            type="button"
            onClick={onImportCsv}
            className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-surface-hover transition"
            title="Import Menu from CSV"
          >
            <Upload className="w-4 h-4 text-muted-foreground" />
          </button>

          <button
            type="button"
            onClick={onOpenCreateProduct}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold shadow-xs transition"
          >
            <Plus className="w-4 h-4" />
            <span>Add Product</span>
          </button>
        </div>
      </div>

      {/* Main Table */}
      <div className="overflow-x-auto flex-1">
        <table className="w-full text-left text-xs">
          <thead className="bg-surface-secondary border-b border-border text-muted-foreground font-semibold uppercase tracking-wider text-[11px]">
            <tr>
              <th className="py-2.5 px-3 w-8">
                <input
                  type="checkbox"
                  checked={allOnPageSelected}
                  onChange={onToggleSelectAll}
                  className="accent-primary w-3.5 h-3.5 rounded cursor-pointer"
                />
              </th>
              <th className="py-2.5 px-2 w-12">Image</th>
              <th
                className="py-2.5 px-3 cursor-pointer hover:text-foreground"
                onClick={() => handleSort("name")}
              >
                <div className="flex items-center gap-1">
                  <span>Product Name</span>
                  <ArrowUpDown className="w-3 h-3 opacity-60" />
                </div>
              </th>
              <th
                className="py-2.5 px-3 cursor-pointer hover:text-foreground"
                onClick={() => handleSort("category")}
              >
                <div className="flex items-center gap-1">
                  <span>Category</span>
                  <ArrowUpDown className="w-3 h-3 opacity-60" />
                </div>
              </th>
              <th
                className="py-2.5 px-3 text-right cursor-pointer hover:text-foreground"
                onClick={() => handleSort("pricePaise")}
              >
                <div className="flex items-center justify-end gap-1">
                  <span>Price</span>
                  <ArrowUpDown className="w-3 h-3 opacity-60" />
                </div>
              </th>
              <th className="py-2.5 px-3 text-center">Add-ons</th>
              <th className="py-2.5 px-3 text-center">Availability</th>
              <th className="py-2.5 px-3 text-center">Status</th>
              <th className="py-2.5 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border text-foreground">
            {isLoading ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr key={idx} className="animate-pulse">
                  <td colSpan={9} className="py-3 px-3">
                    <div className="h-5 bg-surface-secondary rounded w-full" />
                  </td>
                </tr>
              ))
            ) : paginatedItems.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-12 text-center text-muted-foreground">
                  <Utensils className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
                  <p className="text-sm font-semibold text-foreground">No products found</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Adjust your search query or add a new product to your menu.
                  </p>
                </td>
              </tr>
            ) : (
              paginatedItems.map((item) => {
                const isSelected = selectedItemIds.includes(item.id);
                const addonCount = item.addonLinks?.length || 0;
                const variantCount = item.variants?.length || 0;

                return (
                  <tr
                    key={item.id}
                    className={`hover:bg-surface-elevated transition ${
                      isSelected ? "bg-primary/12" : ""
                    }`}
                  >
                    {/* Checkbox */}
                    <td className="py-2.5 px-3">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleSelectItem(item.id)}
                        className="accent-primary w-3.5 h-3.5 rounded cursor-pointer"
                      />
                    </td>

                    {/* Image Thumbnail */}
                    <td className="py-2.5 px-2">
                      <div className="w-9 h-9 rounded-lg bg-surface-secondary border border-border overflow-hidden flex items-center justify-center shrink-0 relative">
                        {item.imageUrl ? (
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            className="w-full h-full object-cover"
                            onError={(e) => {
                              (e.target as HTMLElement).style.display = "none";
                            }}
                          />
                        ) : (
                          <ImageIcon className="w-4 h-4 text-muted-foreground opacity-60" />
                        )}
                        <span
                          className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border border-surface ${
                            item.isVeg ? "bg-success" : "bg-destructive"
                          }`}
                        />
                      </div>
                    </td>

                    {/* Product Name & SKU */}
                    <td className="py-2.5 px-3">
                      <div className="flex flex-col">
                        <span className="font-bold text-foreground hover:text-primary cursor-pointer" onClick={() => onOpenEditProduct(item)}>
                          {item.name}
                        </span>
                        {item.sku && (
                          <span className="text-[11px] text-muted-foreground font-mono">
                            SKU: {item.sku}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Category */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-surface-secondary text-foreground border border-border">
                        {item.category?.name || "General"}
                      </span>
                    </td>

                    {/* Price & Variants */}
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="flex flex-col items-end">
                        <span className="font-black text-foreground">
                          {formatINR(item.pricePaise)}
                        </span>
                        {variantCount > 0 && (
                          <span className="text-[11px] text-primary font-bold">
                            +{variantCount} variants
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Addon / Modifier groups */}
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      {addonCount > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-violet/10 text-violet border border-violet/30">
                          <Layers className="w-2.5 h-2.5" />
                          {addonCount} {addonCount === 1 ? "group" : "groups"}
                        </span>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">—</span>
                      )}
                    </td>

                    {/* In-Stock Toggle */}
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onToggleStock(item)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${
                          !item.isSoldOut
                            ? "bg-success/15 text-success hover:bg-success/33"
                            : "bg-destructive/15 text-destructive hover:bg-destructive/33"
                        }`}
                        title="Click to toggle in-stock / sold out"
                      >
                        {!item.isSoldOut ? (
                          <>
                            <span className="w-1.5 h-1.5 rounded-full bg-success" />
                            In Stock
                          </>
                        ) : (
                          <>
                            <span className="w-1.5 h-1.5 rounded-full bg-destructive" />
                            Sold Out
                          </>
                        )}
                      </button>
                    </td>

                    {/* Active Status */}
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                          item.isActive
                            ? "bg-surface-secondary text-foreground"
                            : "bg-surface-elevated text-muted-foreground line-through"
                        }`}
                      >
                        {item.isActive ? "Active" : "Archived"}
                      </span>
                    </td>

                    {/* Actions */}
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenEditProduct(item)}
                          className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-surface-hover transition"
                          title="Edit product"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateProduct(item)}
                          className="p-1 rounded text-muted-foreground hover:text-info hover:bg-surface-hover transition"
                          title="Duplicate product"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteProduct(item)}
                          className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/18 transition"
                          title="Delete product"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      {!isLoading && sortedItems.length > pageSize && (
        <div className="flex items-center justify-between px-4 py-2.5 border-t border-border bg-surface-secondary text-xs text-muted-foreground">
          <span>
            Showing {(currentPage - 1) * pageSize + 1}–
            {Math.min(currentPage * pageSize, sortedItems.length)} of {sortedItems.length}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded border border-border bg-surface-elevated text-foreground font-semibold disabled:opacity-40 hover:bg-surface-hover transition"
            >
              Previous
            </button>
            <span className="px-2 font-bold text-foreground">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded border border-border bg-surface-elevated text-foreground font-semibold disabled:opacity-40 hover:bg-surface-hover transition"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
