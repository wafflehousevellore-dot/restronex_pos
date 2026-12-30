"use client";

import React, { useState, useEffect } from "react";
import { CategoryData } from "./MenuCategorySidebar";
import { X, FolderTree, AlertTriangle, Trash2, Check } from "lucide-react";

interface CategoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  category: CategoryData | null; // null for create, object for edit
  allCategories: CategoryData[];
  initialDeleteConfirm?: boolean;
  onSaveCategory: (data: {
    id?: string;
    name: string;
    slug?: string;
    sortOrder?: number;
    isActive?: boolean;
    imageUrl?: string | null;
  }) => Promise<void>;
  onDeleteCategoryWithReassign?: (categoryId: string, reassignToId?: string) => Promise<void>;
}

export function CategoryModal({
  isOpen,
  onClose,
  category,
  allCategories,
  initialDeleteConfirm = false,
  onSaveCategory,
  onDeleteCategoryWithReassign,
}: CategoryModalProps) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [sortOrder, setSortOrder] = useState("0");
  const [isActive, setIsActive] = useState(true);
  const [imageUrl, setImageUrl] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Deletion flow with safe reassignment
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [reassignCategoryId, setReassignCategoryId] = useState("");

  const assignedProductsCount = category?.items?.length || 0;
  const otherCategories = allCategories.filter((c) => c.id !== category?.id);

  useEffect(() => {
    if (category) {
      setName(category.name);
      setSlug(category.slug || "");
      setSortOrder(String(category.sortOrder ?? 0));
      setIsActive(category.isActive ?? true);
      setImageUrl(category.imageUrl || "");
    } else {
      setName("");
      setSlug("");
      setSortOrder("0");
      setIsActive(true);
      setImageUrl("");
    }
    setErrorMsg(null);
    setShowDeleteConfirm(Boolean(category && initialDeleteConfirm));
    setReassignCategoryId("");
  }, [category, isOpen, initialDeleteConfirm]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      await onSaveCategory({
        id: category?.id,
        name: name.trim(),
        slug: slug.trim() || undefined,
        sortOrder: Number(sortOrder) || 0,
        isActive,
        imageUrl: imageUrl.trim() || null,
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to save category.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!category || !onDeleteCategoryWithReassign) return;
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      await onDeleteCategoryWithReassign(
        category.id,
        reassignCategoryId ? reassignCategoryId : undefined
      );
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to delete category.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-2xs flex items-center justify-center p-4">
      <div
        className="w-full max-w-md bg-surface rounded-2xl shadow-xl border border-border overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderTree className="w-5 h-5 text-primary" />
            <span className="font-bold text-sm text-foreground">
              {category ? `Edit Category: ${category.name}` : "Create New Category"}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-muted-foreground hover:text-muted-foreground"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="mx-4 mt-3 p-2.5 rounded-lg bg-destructive/10 border border-destructive/30 text-xs font-semibold text-destructive">
            {errorMsg}
          </div>
        )}

        {/* Delete Confirmation View */}
        {showDeleteConfirm ? (
          <div className="p-4 space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/30 text-destructive space-y-1">
              <span className="font-bold flex items-center gap-1.5 text-destructive">
                <AlertTriangle className="w-4 h-4" />
                Category Deletion Protection
              </span>
              <p>
                Are you sure you want to delete category <strong>{category?.name}</strong>?
              </p>
            </div>

            {assignedProductsCount > 0 ? (
              <div className="space-y-2">
                <p className="font-semibold text-foreground">
                  This category contains <strong>{assignedProductsCount} products</strong> (including
                  any archived products with past orders). Choose a category to reassign them to
                  before deletion:
                </p>
                {otherCategories.length === 0 ? (
                  <p className="text-destructive font-semibold">
                    Create another category first so these items can be moved before deleting this
                    category.
                  </p>
                ) : (
                  <select
                    value={reassignCategoryId}
                    onChange={(e) => setReassignCategoryId(e.target.value)}
                    className="w-full p-2 border border-border rounded-lg text-xs font-medium focus:ring-1 focus:ring-primary"
                  >
                    <option value="">Select target category to reassign...</option>
                    {otherCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground">
                No products are currently assigned to this category. It can be deleted safely.
              </p>
            )}

            <div className="pt-2 flex justify-between items-center border-t border-border">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                className="px-3 py-1.5 rounded-lg border border-border text-foreground font-semibold"
              >
                Back
              </button>
              <button
                type="button"
                disabled={isSubmitting || (assignedProductsCount > 0 && !reassignCategoryId)}
                onClick={handleConfirmDelete}
                className="px-4 py-1.5 rounded-lg bg-destructive hover:bg-destructive/85 text-destructive-foreground font-bold transition disabled:opacity-50"
              >
                {isSubmitting ? "Deleting..." : "Confirm & Delete"}
              </button>
            </div>
          </div>
        ) : (
          /* Normal Form */
          <form onSubmit={handleSubmit} className="p-4 space-y-3.5 text-xs">
            <div>
              <label className="font-bold text-foreground block mb-1">
                Category Name <span className="text-destructive">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Starters, Main Course, Beverages..."
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full p-2 border border-border rounded-lg text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-bold text-foreground block mb-1">Display Sort Order</label>
                <input
                  type="number"
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
                  className="w-full p-2 border border-border rounded-lg text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>

              <div>
                <label className="font-bold text-foreground block mb-1">Status</label>
                <div className="flex items-center gap-2 pt-1.5">
                  <label className="flex items-center gap-1.5 cursor-pointer font-medium text-foreground">
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                      className="accent-primary w-4 h-4 rounded"
                    />
                    <span>Active Category</span>
                  </label>
                </div>
              </div>
            </div>

            <div>
              <label className="font-bold text-foreground block mb-1">Image URL (Optional)</label>
              <input
                type="url"
                placeholder="https://..."
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                className="w-full p-2 border border-border rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>

            <div className="pt-2 flex justify-between items-center border-t border-border">
              {category ? (
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirm(true)}
                  className="px-2.5 py-1.5 rounded-lg border border-destructive/30 text-destructive hover:bg-destructive/18 font-bold flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              ) : (
                <span />
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-lg border border-border text-muted-foreground font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground font-bold transition shadow-xs"
                >
                  {isSubmitting ? "Saving..." : category ? "Update Category" : "Create Category"}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
