"use client";

import { addHeldOrder, claimLegacyHeldOrders, readHeldOrders, removeHeldOrder, takeHeldOrder } from "@/lib/held-orders";
import { useState, useMemo, useEffect, useRef } from "react";
import {
  calcTaxBreakdown,
  formatINR,
  formatTaxRateLabel,
  resolveInvoiceTaxBreakdown,
  resolveTenantTaxRates,
  type ResolvedTaxRates,
} from "@/lib/money";
import { apiFetch } from "@/lib/api";
import type { Coupon } from "@/lib/crm-service";
import { offerDiscountPaise } from "@/lib/offers";
import {
  dispatchClientPrintJob,
  discoverBluetoothPrinter,
  getOrRestoreBleDevice,
} from "@/lib/client-print";
import {
  Tag,
  Check,
  X,
  CreditCard,
  Banknote,
  QrCode,
  Printer,
  Share2,
  Sparkles,
  ShieldAlert,
  Bluetooth,
  Clock,
  Keyboard,
  Layers,
  MoreVertical,
  Search,
  ShoppingCart,
  FileText,
  Trash2,
  Minus,
  Plus,
  AlertCircle,
  HelpCircle,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  MessageSquare,
  Send,
  Mic,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import Link from "next/link";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  RECEIPT_POWERED_BY_FOOTER,
  resolvePrintableReceiptHeader,
} from "@/lib/receipt-display";
import { PhoneHeader, PhoneSelect, phoneIconButton } from "@/components/app/phone/PhoneUI";
import { POSCategoryNav } from "./pos/POSCategoryNav";
import { POSProductGrid } from "./pos/POSProductGrid";
import { POSOfferBox } from "./pos/POSOfferBox";
import { POSUpiPaymentModal } from "./pos/POSUpiPaymentModal";
import { useRestaurantTimeZone, useRestaurantToday } from "./RestaurantTimeZone";
import { POSCustomiseModal } from "./pos/POSCustomiseModal";
import { POSHoldOrdersModal, HeldOrder } from "./pos/POSHoldOrdersModal";
import { POSSplitPaymentModal, SplitPaymentResult } from "./pos/POSSplitPaymentModal";
import { POSRecentOrdersDrawer, RecentPOSOrder } from "./pos/POSRecentOrdersDrawer";
import { POSShortcutsHelpModal } from "./pos/POSShortcutsHelpModal";
import { cn } from "@/lib/utils";
import { useLiveRefresh } from "@/lib/live-client";
import { buildWhatsAppBillLink } from "@/lib/whatsapp-share";
import { messageStatusLabel, wasMessageSent } from "@/lib/messaging/message-status";
import { describeCartChange } from "@/lib/voice/phrases";
import { VoicePanel } from "@/components/app/pos/VoicePanel";
import { usePosVoice } from "@/components/app/pos/usePosVoice";

/** Each size of an item is a card of its own, so it is always charged at its own price. */
const VARIANT_SEPARATOR = "::";

function createCheckoutIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `pos_${crypto.randomUUID()}`;
  }
  return `pos_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export type AddonOption = {
  id: string;
  name: string;
  pricePaise: number;
  isDefault?: boolean;
  isActive?: boolean;
};

export type AddonGroup = {
  id: string;
  name: string;
  description?: string | null;
  selectionType: "SINGLE" | "MULTIPLE" | string;
  minSelections: number;
  maxSelections?: number | null;
  isRequired: boolean;
  options: AddonOption[];
};

export type MenuItem = {
  /** The menu item, or `menuItemId::variantId` for one size of it (see VARIANT_SEPARATOR). */
  id: string;
  /** The size this card sells, e.g. "Half" */
  variantName?: string;
  /** The item name without its size */
  baseName?: string;
  name: string;
  pricePaise: number;
  categoryId: string;
  isVeg: boolean;
  imageUrl?: string | null;
  description?: string | null;
  isSoldOut?: boolean;
  category?: { name: string };
  addonLinks?: Array<{
    id: string;
    addonGroupId: string;
    addonGroup: AddonGroup;
  }>;
};

export type POSCartAddon = {
  groupId: string;
  groupName: string;
  optionId: string;
  name: string;
  pricePaise: number;
};

export type POSCartItem = {
  cartItemId: string;
  menuItemId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  selectedAddons: POSCartAddon[];
  effectiveUnitPricePaise: number;
  totalPaise: number;
  notes?: string;
  isVeg?: boolean;
};

export type Table = {
  id: string;
  number: string;
  status: string;
  area: string;
  currentOrderId?: string | null;
  orderTotalPaise?: number | null;
  outletId?: string | null;
};

export type Outlet = { id: string; name: string };

export type POSBrandSettings = {
  restaurantName?: string | null;
  gstin?: string | null;
  fssai?: string | null;
};

export type POSPaymentSettings = {
  upiId?: string | null;
  merchantName?: string | null;
};

export type ReceiptData = {
  orderNumber: string;
  invoiceNumber: string;
  restaurantName?: string | null;
  outletName: string;
  gstin?: string | null;
  fssai?: string | null;
  date: string;
  orderType: string;
  tableName?: string;
  customerName?: string;
  customerPhone?: string;
  paymentMethod: string;
  paymentStatus?: string;
  payments?: Array<{ method: string; amountPaise: number; status: string; reference?: string | null }>;
  paidPaise?: number;
  balanceDuePaise?: number;
  items: {
    name: string;
    quantity: number;
    unitPricePaise: number;
    modifiers?: { name: string; pricePaise: number }[];
  }[];
  subtotalPaise: number;
  discountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  otherTaxPaise?: number;
  cgstBps?: number;
  sgstBps?: number;
  otherTaxBps?: number;
  totalPaise: number;
  orderId?: string;
  invoicePdfUrl?: string | null;
  publicToken?: string | null;
  digitalInvoiceUrl?: string | null;
  whatsappStatus?: string;
  smsStatus?: string;
  printJobId?: string | null;
  printStatus?: string;
  paperWidth?: "58mm" | "80mm";
  printerName?: string | null;
};

/** What a bill charges for, to tell whether a saved order is the bill on screen. */
const billContents = (lines: Array<{ menuItemId?: string | null; unitPricePaise: number; quantity: number }>) =>
  lines
    .map((l) => `${l.menuItemId?.split(VARIANT_SEPARATOR)[0]}@${l.unitPricePaise}×${l.quantity}`)
    .sort()
    .join("|");

/** A held bill may be older than the menu, so it is charged at the prices this page has now. */
const withCurrentPrices = (cart: POSCartItem[], items: MenuItem[]): POSCartItem[] =>
  cart.map((line) => {
    const item = items.find((i) => i.id === line.menuItemId);
    if (!item) return line;
    const selectedAddons = line.selectedAddons.map((a) => {
      const option = item.addonLinks
        ?.find((l) => l.addonGroupId === a.groupId)
        ?.addonGroup?.options?.find((o) => o.id === a.optionId);
      return option ? { ...a, pricePaise: option.pricePaise } : a;
    });
    const effectiveUnitPricePaise = item.pricePaise + selectedAddons.reduce((sum, a) => sum + a.pricePaise, 0);
    return {
      ...line,
      unitPricePaise: item.pricePaise,
      selectedAddons,
      effectiveUnitPricePaise,
      totalPaise: effectiveUnitPricePaise * line.quantity,
    };
  });

const cartLines = (cart: POSCartItem[]) => cart.map((c) => `${c.cartItemId}×${c.quantity}`).join("|");

export default function POSClient({
  tenantId,
  soleOutletId,
  initialItems,
  initialTables,
  initialOutlets,
  initialBrandSettings,
  initialPaymentSettings,
  initialTaxRates,
  initialSelectedOutletId,
}: {
  /** Restaurant this page was rendered for. Give the component key={tenantId}, so nothing carries over. */
  tenantId: string;
  /** The outlet's ID when the restaurant has exactly one */
  soleOutletId?: string | null;
  initialItems: MenuItem[];
  initialTables: Table[];
  initialOutlets: Outlet[];
  initialBrandSettings?: POSBrandSettings;
  initialPaymentSettings?: POSPaymentSettings;
  initialTaxRates?: ResolvedTaxRates;
  initialSelectedOutletId?: string;
}) {
  const [taxRates, setTaxRates] = useState<ResolvedTaxRates>(
    () => initialTaxRates ?? resolveTenantTaxRates([])
  );
  const [brandSettings, setBrandSettings] = useState<POSBrandSettings>(
    () => initialBrandSettings ?? {}
  );
  const [paymentSettings, setPaymentSettings] = useState<POSPaymentSettings>(
    () => initialPaymentSettings ?? {}
  );
  const [outlets, setOutlets] = useState<Outlet[]>(initialOutlets);
  const taxSummaryLabel = useMemo(() => {
    if (taxRates.totalBps === 0) return "Taxes (0%)";
    const parts: string[] = [];
    if (taxRates.cgstBps > 0) parts.push(`CGST ${formatTaxRateLabel(taxRates.cgstBps)}`);
    if (taxRates.sgstBps > 0) parts.push(`SGST ${formatTaxRateLabel(taxRates.sgstBps)}`);
    if (taxRates.otherTaxBps > 0) {
      parts.push(
        parts.length > 0
          ? `Other ${formatTaxRateLabel(taxRates.otherTaxBps)}`
          : `GST ${formatTaxRateLabel(taxRates.otherTaxBps)}`
      );
    }
    return `Taxes (${parts.join(" + ")})`;
  }, [taxRates]);
  const [items, setItems] = useState<MenuItem[]>(initialItems);
  const [tables, setTables] = useState<Table[]>(initialTables);
  // Prices, sold-out marks, tables, and restaurant billing settings changed on another device
  useLiveRefresh(["menu", "tables", "settings"], async () => {
    try {
      const res = await apiFetch("/api/pos/catalog");
      if (!res.ok) return;
      const now = await res.json();
      const liveOutlets: Outlet[] = Array.isArray(now.outlets) ? now.outlets : outlets;
      const own = new Set(liveOutlets.map((o) => o.id));
      if (Array.isArray(now.outlets)) setOutlets(now.outlets);
      if (now.taxRates) setTaxRates(now.taxRates);
      if (now.brandSettings) setBrandSettings(now.brandSettings);
      if (now.paymentSettings) setPaymentSettings(now.paymentSettings);
      setItems(now.items);
      setTables(now.tables.filter((t: Table) => !t.outletId || own.has(t.outletId)));
    } catch {
      // Offline: the dishes already on screen stay usable
    }
  });
  // Phone layout: search and the printer/held/recent tools open from the header buttons
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false);
  const [phoneToolsOpen, setPhoneToolsOpen] = useState(false);
  const [selectedOutlet, setSelectedOutlet] = useState<string>(
    initialSelectedOutletId && initialOutlets.some((o) => o.id === initialSelectedOutletId)
      ? initialSelectedOutletId
      : initialOutlets[0]?.id || ""
  );
  const [selectedTable, setSelectedTable] = useState<string>("");
  const [orderType, setOrderType] = useState<"DINE_IN" | "TAKEAWAY" | "DELIVERY">("DINE_IN");
  const [cart, setCart] = useState<POSCartItem[]>([]);
  // The table's unpaid order, when the bill on screen is that order. Paying settles it: placing a new
  // order instead would cook the food twice and count the sale twice.
  const [tableOrder, setTableOrder] = useState<{
    id: string;
    orderNumber: string;
    tableId: string;
    totalPaise: number;
    taxPaise: number;
    discountPaise: number;
    lines: string;
  } | null>(null);
  const cartQuantities = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const line of cart) counts[line.menuItemId] = (counts[line.menuItemId] ?? 0) + line.quantity;
    return counts;
  }, [cart]);
  const cartRef = useRef<POSCartItem[]>([]);
  // Set by the buttons and by voice, so only those changes are spoken, not a loaded or cleared bill
  const cartEdited = useRef(false);
  const speakRef = useRef<(before: POSCartItem[], after: POSCartItem[]) => void>(() => {});
  useEffect(() => {
    if (cartEdited.current) speakRef.current(cartRef.current, cart);
    cartEdited.current = false;
    cartRef.current = cart;
  }, [cart]);

  // Navigation & Category filters
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [productSearchQuery, setProductSearchQuery] = useState<string>("");
  const [dietFilter, setDietFilter] = useState<"ALL" | "VEG" | "NON_VEG">("ALL");
  const [inStockOnly, setInStockOnly] = useState<boolean>(true);

  // Modals & Panels state
  const [customiseItem, setCustomiseItem] = useState<{
    product: MenuItem;
    editingCartItemId: string | null;
    initialQuantity: number;
    initialSelections: Record<string, string[]>;
    initialNotes?: string;
  } | null>(null);

  const [heldOrders, setHeldOrders] = useState<HeldOrder[]>([]);
  const [unclaimedHeldCount, setUnclaimedHeldCount] = useState(0);
  const [showHoldOrdersModal, setShowHoldOrdersModal] = useState<boolean>(false);
  const [showSplitModal, setShowSplitModal] = useState<boolean>(false);
  const [showRecentOrdersDrawer, setShowRecentOrdersDrawer] = useState<boolean>(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState<boolean>(false);
  const [showClearConfirm, setShowClearConfirm] = useState<boolean>(false);

  // Customer & Loyalty State
  const [customerName, setCustomerName] = useState("");
  const [countryCode, setCountryCode] = useState("+91");
  const [customerPhone, setCustomerPhone] = useState("");
  const [whatsappConsent, setWhatsappConsent] = useState(false);
  const [customerLoyalty, setCustomerLoyalty] = useState<{
    id: string;
    name: string;
    points: number;
    visitCount: number;
  } | null>(null);
  const [redeemPoints, setRedeemPoints] = useState(false);

  // Payment State
  const [splitResult, setSplitResult] = useState<SplitPaymentResult | null>(null);
  const [cashTendered, setCashTendered] = useState<number>(0);
  const [showUpiModal, setShowUpiModal] = useState(false);

  // Offer State. The terms come from the server, which works the discount out again at checkout.
  const [offerCode, setOfferCode] = useState("");
  const [appliedOffer, setAppliedOffer] = useState<Coupon | null>(null);
  const [offerError, setOfferError] = useState<string | null>(null);
  const [checkingOffer, setCheckingOffer] = useState(false);
  const offerInputRef = useRef<HTMLInputElement>(null);

  // Order Completion State
  const [posting, setPosting] = useState(false);
  const [checkoutKey, setCheckoutKey] = useState<string>("");
  // The server answers a repeated key with the first order, so a key must never pass to the next bill
  useEffect(() => {
    if (cart.length === 0) setCheckoutKey("");
  }, [cart]);
  const [tableCheck, setTableCheck] = useState<{ tableId: string; state: "loading" | "failed" } | null>(null);
  const [tableCheckRetry, setTableCheckRetry] = useState(0);
  const [lastOrder, setLastOrder] = useState<{ orderNumber: string; total: number } | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<ReceiptData | null>(null);
  const [showReceipt, setShowReceipt] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [retryingMessage, setRetryingMessage] = useState<"WHATSAPP" | "SMS" | null>(null);
  const [recentOrders, setRecentOrders] = useState<RecentPOSOrder[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(false);
  const [recentError, setRecentError] = useState<string | null>(null);
  const restaurantToday = useRestaurantToday();
  const restaurantTimeZone = useRestaurantTimeZone();
  const [msg, setMsg] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);
  const [showMobileCartDrawer, setShowMobileCartDrawer] = useState(false);

  // Bluetooth printing
  const [bleConnected, setBleConnected] = useState(false);
  const [connectingBle, setConnectingBle] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);

  const totalCartCount = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );

  // Categories list with counts
  const categories = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();
    items.forEach((item) => {
      const catId = item.categoryId || "uncategorized";
      const catName = item.category?.name || "Uncategorized";
      if (!map.has(catId)) {
        map.set(catId, { id: catId, name: catName, count: 0 });
      }
      map.get(catId)!.count++;
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);

  // Filtered products list
  const filteredProducts = useMemo(() => {
    let list = items;

    if (selectedCategory !== "All") {
      list = list.filter((i) => i.categoryId === selectedCategory);
    }

    if (dietFilter === "VEG") {
      list = list.filter((i) => i.isVeg);
    } else if (dietFilter === "NON_VEG") {
      list = list.filter((i) => !i.isVeg);
    }

    if (inStockOnly) {
      list = list.filter((i) => !i.isSoldOut);
    }

    if (productSearchQuery.trim()) {
      const q = productSearchQuery.toLowerCase().trim();
      list = list.filter(
        (i) => i.name.toLowerCase().includes(q) || (i.category?.name && i.category.name.toLowerCase().includes(q))
      );
    }

    return list;
  }, [items, selectedCategory, dietFilter, inStockOnly, productSearchQuery]);

  // Held bills belong to this restaurant and the selected outlet
  const heldScope = useMemo(() => ({ tenantId, outletId: selectedOutlet }), [tenantId, selectedOutlet]);
  useEffect(() => {
    setUnclaimedHeldCount(
      claimLegacyHeldOrders({ tenantId, soleOutletId, menuItemIds: items.map((i) => i.id.split(VARIANT_SEPARATOR)[0]), tables })
    );
    setHeldOrders(readHeldOrders(heldScope));
  }, [heldScope, tenantId, soleOutletId, items, tables]);

  const holdOrderRef = useRef<() => void>(() => {});
  const payKeyRef = useRef<(key: "F9" | "F10") => void>(() => {});

  // Keyboard Shortcuts Handler (attached once on mount)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";

      if (e.key === "Escape") {
        setCustomiseItem(null);
        setShowHoldOrdersModal(false);
        setShowSplitModal(false);
        setShowRecentOrdersDrawer(false);
        setShowShortcutsModal(false);
        setShowClearConfirm(false);
        setShowUpiModal(false);
        return;
      }

      if (e.key === "F1" || (e.key === "/" && !isInput)) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      // Not typing keys, so they also work while the cursor is in a box such as the phone number
      if (e.key === "F9" || e.key === "F10") {
        e.preventDefault();
        if (!e.repeat) payKeyRef.current(e.key);
        return;
      }

      if (!isInput) {
        if (e.key === "F2") {
          e.preventDefault();
          setOrderType((prev) =>
            prev === "DINE_IN" ? "TAKEAWAY" : prev === "TAKEAWAY" ? "DELIVERY" : "DINE_IN"
          );
        } else if (e.key === "F4") {
          e.preventDefault();
          holdOrderRef.current();
        } else if (e.key === "F8") {
          e.preventDefault();
          offerInputRef.current?.focus();
        } else if (e.key === "?") {
          e.preventDefault();
          setShowShortcutsModal(true);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // A tick belongs to one customer, so another number always starts without it
  const changeCustomerPhone = (phone: string, agreed = false) => {
    setCustomerPhone(phone);
    setWhatsappConsent(agreed);
  };

  // Digits only: the customer is looked up that way, so spaces would save a second customer
  const getSubmitPhone = () => {
    const digits = customerPhone.replace(/\D/g, "");
    if (!digits) return undefined;
    if (customerPhone.trim().startsWith("+")) return `+${digits}`;
    const local = digits.replace(/^0+/, "");
    const code = countryCode.replace(/\D/g, "");
    return local.length === code.length + 10 && local.startsWith(code) ? `+${local}` : `${countryCode}${local}`;
  };

  const outletTables = useMemo(
    () => tables.filter((t) => !t.outletId || t.outletId === selectedOutlet),
    [tables, selectedOutlet]
  );

  const changeOutlet = (outletId: string) => {
    if (outletId === selectedOutlet) return;
    setSelectedOutlet(outletId);
    // A table, and the order loaded from it, belong to one outlet
    setSelectedTable("");
    if (tableOrder) {
      setCart([]);
      setTableOrder(null);
    }
  };

  // The Tables page opens the POS for one table
  const openedTable = useRef(false);
  useEffect(() => {
    if (openedTable.current) return;
    openedTable.current = true;
    const table = tables.find((t) => t.id === new URLSearchParams(window.location.search).get("tableId"));
    if (!table) return;
    if (table.outletId && outlets.some((o) => o.id === table.outletId)) setSelectedOutlet(table.outletId);
    setOrderType("DINE_IN");
    setSelectedTable(table.id);
  }, [tables, outlets]);

  const offerCheckRef = useRef(0);
  const clearOffer = () => {
    offerCheckRef.current++;
    setOfferCode("");
    setAppliedOffer(null);
    setOfferError(null);
    setCheckingOffer(false);
  };

  // An offer may only be for one outlet, or for some customers, so it must not follow the bill to another
  useEffect(() => {
    clearOffer();
  }, [selectedOutlet]);

  useEffect(() => {
    offerCheckRef.current++;
    setCheckingOffer(false);
    if (!appliedOffer || appliedOffer.applicableSegments.includes("ALL")) return;
    setAppliedOffer(null);
    setOfferCode(appliedOffer.code);
    setOfferError("The customer has changed. Apply the offer again.");
  }, [customerPhone, countryCode]);

  // Phone Lookup for Customer CRM & Loyalty Points
  useEffect(() => {
    const raw = customerPhone.replace(/\D/g, "");
    if (raw.length < 10) {
      setCustomerLoyalty(null);
      setRedeemPoints(false);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const fullPhone = `${countryCode}${raw.slice(-10)}`;
        const res = await apiFetch(`/api/customers?phone=${encodeURIComponent(fullPhone)}`);
        if (res.ok) {
          const data = await res.json();
          if (data && data.customer) {
            setCustomerName(data.customer.name || "");
            setCustomerLoyalty({
              id: data.customer.id,
              name: data.customer.name,
              points: data.customer.loyaltyPoints || 0,
              visitCount: data.customer.visitCount || 1,
            });
          }
        }
      } catch {}
    }, 400);

    return () => clearTimeout(timer);
  }, [customerPhone, countryCode]);

  // Load Table Order if selected table has active order
  useEffect(() => {
    setTableCheck(null);
    if (!selectedTable || orderType !== "DINE_IN") return;
    const tableObj = tables.find((t) => t.id === selectedTable);
    if (!tableObj || !tableObj.currentOrderId) return;

    let stale = false;
    setTableCheck({ tableId: tableObj.id, state: "loading" });
    (async () => {
      try {
        const res = await apiFetch(`/api/orders?orderId=${tableObj.currentOrderId}`);
        if (!res.ok) throw new Error(`Status ${res.status}`);
        {
          const data = await res.json();
          if (stale) return;
          setTableCheck(null);
          const order = Array.isArray(data) ? data[0] : data;
          if (!order || order.isPaid || ["CANCELLED", "REJECTED"].includes(order.status)) return;
          if (order.items && order.items.length > 0) {
            if (cartRef.current.length > 0) {
              setMsg({
                type: "info",
                text: `Table ${tableObj.number} also has unpaid order ${order.orderNumber}. This bill will be separate. Take payment for ${order.orderNumber} from the Orders page.`,
              });
              return;
            }
            const loadedCart: POSCartItem[] = order.items.map((i: any) => {
              const sizes = items.filter((m) => m.id.split(VARIANT_SEPARATOR)[0] === i.menuItemId);
              const card = sizes.find((m) => (m.variantName ?? "") === (i.variantName ?? ""));
              return {
                cartItemId: `loaded_${i.id}`,
                menuItemId: card?.id ?? i.menuItemId,
                name: i.variantName ? `${i.name} (${i.variantName})` : i.name,
                quantity: i.quantity,
                unitPricePaise: i.unitPricePaise,
                selectedAddons: (i.addons || []).map((a: any) => ({
                  groupId: a.addonGroupId || "",
                  groupName: a.groupNameSnapshot || "Addon",
                  optionId: a.addonOptionId,
                  name: a.optionNameSnapshot || "Modifier",
                  pricePaise: a.pricePaiseSnapshot,
                })),
                effectiveUnitPricePaise: i.totalPaise / i.quantity,
                totalPaise: i.totalPaise,
                notes: i.notes || undefined,
                isVeg: sizes[0]?.isVeg,
              };
            });
            setCart(loadedCart);
            clearOffer();
            setTableOrder({
              id: order.id,
              orderNumber: order.orderNumber,
              tableId: tableObj.id,
              totalPaise: order.totalPaise,
              taxPaise: order.taxPaise ?? 0,
              discountPaise: order.discountPaise ?? 0,
              lines: cartLines(loadedCart),
            });
            setMsg({
              type: "info",
              text: `Loaded existing order ${order.orderNumber} for Table ${tableObj.number}.`,
            });
          }
        }
      } catch {
        if (stale) return;
        setTableCheck({ tableId: tableObj.id, state: "failed" });
        setMsg({
          type: "error",
          text: `Could not check whether Table ${tableObj.number} has an unpaid order. Press pay to check again.`,
        });
      }
    })();
    return () => {
      stale = true;
    };
    // Not when the tables are only read again: the check belongs to choosing a table
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTable, orderType, tableCheckRetry]);

  // Cart Management Handlers
  const handleSelectItem = (item: MenuItem, quantity = 1) => {
    if (item.addonLinks && item.addonLinks.length > 0) {
      // Open Customisation Modal
      const initialSel: Record<string, string[]> = {};
      item.addonLinks.forEach((link) => {
        const defaultOpts = link.addonGroup?.options?.filter((o) => o.isDefault).map((o) => o.id) || [];
        if (defaultOpts.length > 0) {
          initialSel[link.addonGroupId] = defaultOpts;
        }
      });

      setCustomiseItem({
        product: item,
        editingCartItemId: null,
        initialQuantity: quantity,
        initialSelections: initialSel,
      });
    } else {
      // Instant Quick Add
      handleQuickAdd(item, quantity);
    }
  };

  const handleQuickAdd = (item: MenuItem, quantity = 1) => {
    cartEdited.current = true;
    setCart((prev) => {
      const existing = prev.find((c) => c.menuItemId === item.id && c.selectedAddons.length === 0);
      if (existing) {
        return prev.map((c) =>
          c.cartItemId === existing.cartItemId
            ? {
                ...c,
                quantity: c.quantity + quantity,
                totalPaise: c.effectiveUnitPricePaise * (c.quantity + quantity),
              }
            : c
        );
      }

      const newCartItem: POSCartItem = {
        cartItemId: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        menuItemId: item.id,
        name: item.name,
        quantity,
        unitPricePaise: item.pricePaise,
        selectedAddons: [],
        effectiveUnitPricePaise: item.pricePaise,
        totalPaise: item.pricePaise * quantity,
        isVeg: item.isVeg,
      };

      return [...prev, newCartItem];
    });
  };

  const handleConfirmCustomise = (payload: {
    quantity: number;
    selectedAddons: POSCartAddon[];
    notes?: string;
  }) => {
    if (!customiseItem) return;
    cartEdited.current = true;

    setCart((prev) => {
      if (customiseItem.editingCartItemId) {
        // Update existing item
        return prev.map((c) => {
          if (c.cartItemId === customiseItem.editingCartItemId) {
            const addonsUnitPrice = payload.selectedAddons.reduce((sum, a) => sum + a.pricePaise, 0);
            const effectiveUnitPrice = c.unitPricePaise + addonsUnitPrice;
            return {
              ...c,
              quantity: payload.quantity,
              selectedAddons: payload.selectedAddons,
              effectiveUnitPricePaise: effectiveUnitPrice,
              totalPaise: effectiveUnitPrice * payload.quantity,
              notes: payload.notes,
            };
          }
          return c;
        });
      }

      // Add new configured item
      const addonsUnitPrice = payload.selectedAddons.reduce((sum, a) => sum + a.pricePaise, 0);
      const effectiveUnitPrice = customiseItem.product.pricePaise + addonsUnitPrice;

      const newCartItem: POSCartItem = {
        cartItemId: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        menuItemId: customiseItem.product.id,
        name: customiseItem.product.name,
        quantity: payload.quantity,
        unitPricePaise: customiseItem.product.pricePaise,
        selectedAddons: payload.selectedAddons,
        effectiveUnitPricePaise: effectiveUnitPrice,
        totalPaise: effectiveUnitPrice * payload.quantity,
        notes: payload.notes,
        isVeg: customiseItem.product.isVeg,
      };

      return [...prev, newCartItem];
    });

    setCustomiseItem(null);
  };

  const handleEditCartLine = (cartItem: POSCartItem) => {
    const product = items.find((i) => i.id === cartItem.menuItemId);
    if (!product) return;

    const currentSelections: Record<string, string[]> = {};
    cartItem.selectedAddons.forEach((a) => {
      if (!currentSelections[a.groupId]) currentSelections[a.groupId] = [];
      currentSelections[a.groupId].push(a.optionId);
    });

    setCustomiseItem({
      product,
      editingCartItemId: cartItem.cartItemId,
      initialQuantity: cartItem.quantity,
      initialSelections: currentSelections,
      initialNotes: cartItem.notes,
    });
  };

  const updateQuantity = (cartItemId: string, delta: number) => {
    cartEdited.current = true;
    setCart((prev) =>
      prev
        .map((c) => {
          if (c.cartItemId === cartItemId) {
            const nextQty = c.quantity + delta;
            if (nextQty <= 0) return null;
            return {
              ...c,
              quantity: nextQty,
              totalPaise: c.effectiveUnitPricePaise * nextQty,
            };
          }
          return c;
        })
        .filter(Boolean) as POSCartItem[]
    );
  };

  const removeCartItem = (cartItemId: string) => {
    cartEdited.current = true;
    setCart((prev) => prev.filter((c) => c.cartItemId !== cartItemId));
  };

  // Voice chooses dishes and says what changed. It has no way to place an order or take a payment.
  const [voiceOpen, setVoiceOpen] = useState(false);
  const voice = usePosVoice<MenuItem>({
    items,
    blocked: posting || showUpiModal || showSplitModal || showClearConfirm || showHoldOrdersModal || customiseItem !== null,
    onPick: (item, quantity) => {
      handleSelectItem(item, quantity);
      return item.addonLinks && item.addonLinks.length > 0 ? "options" : "added";
    },
    onRemove: (item) => {
      const line = cartRef.current.findLast((c) => c.menuItemId === item.id);
      if (line) removeCartItem(line.cartItemId);
      return Boolean(line);
    },
  });
  useEffect(() => {
    speakRef.current = (before, after) => {
      const text = describeCartChange(before, after, voice.settings.language);
      if (text) voice.speak(text);
    };
  });

  const handleHoldCurrentOrder = () => {
    if (cart.length === 0) {
      setMsg({ type: "error", text: "Cart is empty. Add items before holding bill." });
      return;
    }
    if (tableOrder && cart.some((c) => c.cartItemId.startsWith("loaded_"))) {
      setMsg({
        type: "error",
        text: `${tableOrder.orderNumber} is already saved on its table, so it does not need holding. Clear the bill to start another.`,
      });
      return;
    }

    const tableObj = tables.find((t) => t.id === selectedTable);
    const holdLabel =
      orderType === "DINE_IN" && tableObj
        ? `Table ${tableObj.number}`
        : customerName
        ? customerName
        : `Bill #${heldOrders.length + 1}`;

    const newHeld: HeldOrder = {
      id: `held_${Date.now()}`,
      label: holdLabel,
      cart: [...cart],
      orderType,
      tableId: (orderType === "DINE_IN" && selectedTable) || undefined,
      tableName: orderType === "DINE_IN" ? tableObj?.number : undefined,
      customerName: customerName || undefined,
      customerPhone: customerPhone || undefined,
      whatsappConsent: !!(customerPhone && whatsappConsent),
      heldAt: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
      totalPaise: grandTotalPaise,
    };

    if (!addHeldOrder(heldScope, newHeld)) {
      setMsg({ type: "error", text: "This device could not save the held bill. Your cart is unchanged." });
      return;
    }
    setHeldOrders(readHeldOrders(heldScope));
    setCart([]);
    setTableOrder(null);
    setSelectedTable("");
    setCustomerName("");
    changeCustomerPhone("");
    clearOffer();
    setMsg({ type: "success", text: appliedOffer
        ? `Order parked: "${holdLabel}". Apply offer ${appliedOffer.code} again when you resume it.`
        : `Order parked: "${holdLabel}".`,
    });
  };

  useEffect(() => {
    holdOrderRef.current = handleHoldCurrentOrder;
  });

  const handleResumeOrder = (listed: HeldOrder) => {
    if (cart.length > 0) {
      setMsg({ type: "error", text: "Hold or finish the current bill first, then resume this one." });
      return;
    }
    const held = takeHeldOrder(heldScope, listed.id);
    setHeldOrders(readHeldOrders(heldScope));
    if (!held) {
      setMsg({ type: "error", text: "This held bill could not be resumed. It may be open in another tab." });
      return;
    }
    setCart(withCurrentPrices(held.cart, items));
    setTableOrder(null);
    clearOffer();
    setOrderType(held.orderType);
    // Set even when empty: the last customer or table must not end up on this bill
    setSelectedTable((held.orderType === "DINE_IN" && held.tableId) || "");
    setCustomerName(held.customerName ?? "");
    changeCustomerPhone(held.customerPhone ?? "", held.whatsappConsent === true);
    setMsg({ type: "info", text: `Resumed order "${held.label}".` });
  };

  const handleDeleteHeldOrder = (heldId: string) => {
    removeHeldOrder(heldScope, heldId);
    setHeldOrders(readHeldOrders(heldScope));
  };

  // Not for a table's running order: that bill keeps the choice made when it was placed
  const whatsappConsentBox = customerPhone.trim() && !tableOrder && (
    <label className="flex items-center gap-2 min-h-9 px-1 text-xs font-medium text-foreground cursor-pointer">
      <input
        type="checkbox"
        checked={whatsappConsent}
        onChange={(e) => setWhatsappConsent(e.target.checked)}
        className="h-4 w-4 shrink-0 rounded accent-primary"
      />
      <span>Customer agreed to get this bill on WhatsApp</span>
    </label>
  );

  // Bill & Tax Calculations
  const subtotalPaise = useMemo(() => {
    return cart.reduce((sum, item) => sum + item.totalPaise, 0);
  }, [cart]);

  const offerProblem = !appliedOffer
    ? null
    : subtotalPaise < appliedOffer.minOrderValuePaise
    ? `Not taken off: this offer needs a subtotal of ${formatINR(appliedOffer.minOrderValuePaise)}.`
    : redeemPoints && !appliedOffer.allowStackingWithLoyalty
    ? "Not taken off: this offer cannot be used together with loyalty points."
    : null;
  const offerPaise = appliedOffer && !offerProblem ? offerDiscountPaise(appliedOffer, subtotalPaise) : 0;

  const maxPointsCanRedeem = customerLoyalty
    ? Math.min(customerLoyalty.points, Math.floor((subtotalPaise - offerPaise) / 100))
    : 0;
  const loyaltyDiscountPaise = redeemPoints ? maxPointsCanRedeem * 100 : 0;
  const totalDiscountPaise = offerPaise + loyaltyDiscountPaise;

  const taxablePaise = Math.max(0, subtotalPaise - totalDiscountPaise);
  const taxBreakdown = useMemo(
    () => calcTaxBreakdown(taxablePaise, taxRates),
    [taxablePaise, taxRates]
  );
  const cgstPaise = taxBreakdown.cgstPaise;
  const sgstPaise = taxBreakdown.sgstPaise;
  const otherTaxPaise = taxBreakdown.otherTaxPaise;

  // A table's saved order is paid as it was ordered, so show its own amounts. Working them out again
  // after a GST change would make the cashier collect a different amount from the one recorded.
  const savedOrder =
    tableOrder && totalDiscountPaise === 0 && cart.length > 0 && cartLines(cart) === tableOrder.lines
      ? tableOrder
      : null;
  const taxPaise = savedOrder ? savedOrder.taxPaise : taxBreakdown.totalTaxPaise;
  const shownDiscountPaise = savedOrder ? savedOrder.discountPaise : totalDiscountPaise;
  const grandTotalPaise = savedOrder ? savedOrder.totalPaise : taxablePaise + taxBreakdown.totalTaxPaise;

  const handleApplyOffer = async () => {
    if (!offerCode.trim() || cart.length === 0 || checkingOffer) return;
    const checkId = ++offerCheckRef.current;
    setCheckingOffer(true);
    setOfferError(null);
    try {
      const res = await apiFetch("/api/customers/offers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "VALIDATE_COUPON",
          code: offerCode.trim(),
          orderSubtotalPaise: subtotalPaise,
          customerPhone: getSubmitPhone(),
          outletId: selectedOutlet,
          usesLoyaltyPoints: redeemPoints,
        }),
      });
      const data = await res.json();
      // The bill was cleared, held or given to another customer while this was being checked
      if (checkId !== offerCheckRef.current) return;
      if (!res.ok || !data.valid || !data.coupon) {
        setOfferError(data.error || "This offer could not be checked. Try again.");
        return;
      }
      setAppliedOffer(data.coupon);
      setOfferCode("");
    } catch {
      if (checkId === offerCheckRef.current) setOfferError("This offer could not be checked. Try again.");
    } finally {
      if (checkId === offerCheckRef.current) setCheckingOffer(false);
    }
  };

  // A table's order that is already with the kitchen is paid as it was ordered, so it takes no offer
  const offerBox = (inputRef?: typeof offerInputRef) =>
    tableOrder ? null : (
      <POSOfferBox
        code={offerCode}
        onCodeChange={(code) => {
          setOfferCode(code);
          setOfferError(null);
        }}
        onApply={handleApplyOffer}
        onRemove={clearOffer}
        checking={checkingOffer}
        disabled={cart.length === 0}
        error={offerError}
        applied={
          appliedOffer ? { code: appliedOffer.code, discountPaise: offerPaise, problem: offerProblem } : null
        }
        inputRef={inputRef}
      />
    );

  // Bluetooth Printer Connection
  const handleConnectBluetoothPrinter = async () => {
    setConnectingBle(true);
    try {
      const dev = await discoverBluetoothPrinter();
      if (dev) {
        setBleConnected(true);
        setMsg({ type: "success", text: `Bluetooth printer connected: ${dev.name || "Thermal Printer"}` });
      }
    } catch (err: any) {
      setMsg({ type: "error", text: err.message || "Failed to connect Bluetooth printer." });
    } finally {
      setConnectingBle(false);
    }
  };

  const isTableOrder = Boolean(tableOrder && cart.some((c) => c.cartItemId.startsWith("loaded_")));

  /** Why this bill cannot be paid yet, checked before the customer is asked for money. */
  const getBillProblem = (): string | null => {
    if (cart.length === 0) return "Cart is empty. Add products to bill.";
    if (orderType === "DINE_IN" && !selectedTable) return "Please select a dining table for Dine-in orders.";
    // Its food could be billed twice if an unpaid order there went unnoticed
    if (orderType === "DINE_IN" && tableCheck?.tableId === selectedTable) {
      if (tableCheck.state === "failed") setTableCheckRetry((n) => n + 1);
      return "Checking this table for an unpaid order. Press pay again in a moment.";
    }
    if (
      tableOrder &&
      isTableOrder &&
      (cartLines(cart) !== tableOrder.lines ||
        totalDiscountPaise > 0 ||
        orderType !== "DINE_IN" ||
        selectedTable !== tableOrder.tableId)
    ) {
      return `${tableOrder.orderNumber} is already with the kitchen and must be paid as it was ordered. Clear the bill, choose the table again and take the payment, then bill any extra items separately.`;
    }
    return null;
  };

  const handleUpi = () => {
    if (postingRef.current) return;
    const problem = getBillProblem();
    if (problem) setMsg({ type: "error", text: problem });
    else setShowUpiModal(true);
  };

  // Checkout Execution
  const postingRef = useRef(false);
  const handleCheckout = async (
    finalMethod: "CASH" | "UPI" | "CARD" | "SPLIT",
    splitOverride?: SplitPaymentResult
  ) => {
    const activeSplit = finalMethod === "SPLIT" ? (splitOverride ?? splitResult) : null;

    if (postingRef.current) return;
    const problem = getBillProblem();
    if (problem) {
      setMsg({ type: "error", text: problem });
      return;
    }

    const splitPaymentsPayload = activeSplit
      ? ([
          activeSplit.cashPaise > 0
            ? { method: "CASH" as const, amountPaise: activeSplit.cashPaise }
            : null,
          activeSplit.upiPaise > 0
            ? { method: "UPI" as const, amountPaise: activeSplit.upiPaise }
            : null,
          activeSplit.cardPaise > 0
            ? { method: "CARD" as const, amountPaise: activeSplit.cardPaise }
            : null,
        ].filter(Boolean) as Array<{ method: "CASH" | "UPI" | "CARD"; amountPaise: number }>)
      : undefined;

    if (
      finalMethod === "SPLIT" &&
      (!splitPaymentsPayload || splitPaymentsPayload.length === 0)
    ) {
      setShowSplitModal(true);
      return;
    }

    postingRef.current = true;
    setPosting(true);
    setMsg({ type: "info", text: isTableOrder ? "Recording payment..." : "Processing bill & firing KOT..." });

    const idempotencyKey = checkoutKey || createCheckoutIdempotencyKey();
    setCheckoutKey(idempotencyKey);

    const normalizedSubmitPhone = getSubmitPhone();

    try {
      const res = isTableOrder && tableOrder
        ? await apiFetch("/api/payments/record-offline", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              orderId: tableOrder.id,
              payments: splitPaymentsPayload ?? [{ method: finalMethod, amountPaise: tableOrder.totalPaise }],
            }),
          })
        : await apiFetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outletId: selectedOutlet,
          idempotencyKey,
          type: orderType,
          tableId: (orderType === "DINE_IN" && selectedTable) || undefined,
          customerName: customerName.trim() || undefined,
          customerPhone: normalizedSubmitPhone,
          whatsappConsent: !!(normalizedSubmitPhone && whatsappConsent),
          items: cart.map((c) => ({
            menuItemId: c.menuItemId.split(VARIANT_SEPARATOR)[0],
            variantName: items.find((i) => i.id === c.menuItemId)?.variantName,
            name: c.name,
            quantity: c.quantity,
            unitPricePaise: c.unitPricePaise,
            selectedAddons: c.selectedAddons.map((a) => ({
              optionId: a.optionId,
              groupId: a.groupId,
              name: a.name,
              pricePaise: a.pricePaise,
            })),
            notes: c.notes,
          })),
          discountPaise: totalDiscountPaise,
          expectedTotalPaise: grandTotalPaise,
          couponCode: appliedOffer && offerPaise > 0 ? appliedOffer.code : undefined,
          loyaltyPointsRedeemed: redeemPoints ? maxPointsCanRedeem : undefined,
          paymentMethod: finalMethod,
          splitPayments: splitPaymentsPayload,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setMsg({ type: "error", text: data.error || `Checkout failed (${res.status})` });
        return;
      }

      // The first try was saved although its reply was lost, and the bill was changed since then
      if (data.replayed) {
        const savedPayments: Array<{ method: string; amountPaise: number }> = data.payments ?? [];
        const savedTotal: number = data.totals?.total ?? 0;
        const paidWith = (parts: Array<{ method: string; amountPaise: number }>) =>
          parts.map((p) => `${p.method}:${p.amountPaise}`).sort().join("|");
        const same =
          savedTotal === grandTotalPaise &&
          billContents(data.items ?? []) === billContents(cart) &&
          paidWith(savedPayments) ===
            paidWith(splitPaymentsPayload ?? [{ method: finalMethod, amountPaise: grandTotalPaise }]);
        if (!same) {
          setMsg({
            type: "error",
            text: `${data.orderNumber} was already saved for ${formatINR(savedTotal)} (${savedPayments.map((p) => p.method).join(" + ")}). Your later changes were not saved. Clear this bill, then bill only what is extra.`,
          });
          return;
        }
      }

      const orderNumber = data.orderNumber || "ORD-OK";
      const invoiceNumber = data.invoiceNumber || `INV-${orderNumber.replace("ORD-", "")}`;
      const outletObj = outlets.find((o) => o.id === selectedOutlet);
      const tableObj = orderType === "DINE_IN" ? tables.find((t) => t.id === selectedTable) : undefined;

      const serverSubtotalPaise =
        typeof data.totals?.subtotal === "number" ? data.totals.subtotal : subtotalPaise;
      const serverDiscountPaise =
        typeof data.discountPaise === "number"
          ? data.discountPaise
          : typeof data.totals?.subtotal === "number" && typeof data.totals?.afterDiscount === "number"
          ? Math.max(0, data.totals.subtotal - data.totals.afterDiscount)
          : totalDiscountPaise;
      const serverTotalPaise =
        typeof data.totals?.total === "number" ? data.totals.total : grandTotalPaise;
      const serverCgstPaise =
        typeof data.taxBreakdown?.cgstPaise === "number"
          ? data.taxBreakdown.cgstPaise
          : cgstPaise;
      const serverSgstPaise =
        typeof data.taxBreakdown?.sgstPaise === "number"
          ? data.taxBreakdown.sgstPaise
          : sgstPaise;
      const serverOtherTaxPaise =
        typeof data.taxBreakdown?.otherTaxPaise === "number"
          ? data.taxBreakdown.otherTaxPaise
          : otherTaxPaise;

      const receiptPayments =
        finalMethod === "SPLIT" && activeSplit
          ? ([
              activeSplit.cashPaise > 0
                ? { method: "CASH", amountPaise: activeSplit.cashPaise, status: "COMPLETED" }
                : null,
              activeSplit.upiPaise > 0
                ? { method: "UPI", amountPaise: activeSplit.upiPaise, status: "COMPLETED" }
                : null,
              activeSplit.cardPaise > 0
                ? { method: "CARD", amountPaise: activeSplit.cardPaise, status: "COMPLETED" }
                : null,
            ].filter(Boolean) as Array<{
              method: string;
              amountPaise: number;
              status: string;
              reference?: string | null;
            }>)
          : [
              {
                method: finalMethod,
                amountPaise: serverTotalPaise,
                status: "COMPLETED",
                reference: finalMethod === "CASH" ? "Cash at Counter" : undefined,
              },
            ];

      const receipt: ReceiptData = {
        orderNumber,
        invoiceNumber,
        restaurantName:
          data.receiptMeta?.restaurantName ?? brandSettings?.restaurantName ?? null,
        outletName: data.receiptMeta?.outletName || outletObj?.name || "",
        gstin:
          data.receiptMeta?.gstin !== undefined
            ? data.receiptMeta.gstin
            : (brandSettings?.gstin ?? null),
        fssai:
          data.receiptMeta?.fssai !== undefined
            ? data.receiptMeta.fssai
            : (brandSettings?.fssai ?? null),
        date: new Date().toLocaleString("en-IN"),
        orderType,
        tableName: tableObj?.number,
        customerName: customerName.trim() || undefined,
        customerPhone: normalizedSubmitPhone,
        paymentMethod: finalMethod,
        paymentStatus: "PAID",
        payments: receiptPayments,
        paidPaise: serverTotalPaise,
        balanceDuePaise: 0,
        items: cart.map((c) => ({
          name: c.name,
          quantity: c.quantity,
          unitPricePaise: c.unitPricePaise,
          modifiers: c.selectedAddons.map((a) => ({ name: a.name, pricePaise: a.pricePaise })),
        })),
        subtotalPaise: serverSubtotalPaise,
        discountPaise: serverDiscountPaise,
        cgstPaise: serverCgstPaise,
        sgstPaise: serverSgstPaise,
        otherTaxPaise: serverOtherTaxPaise,
        cgstBps: data.taxBreakdown?.cgstBps ?? taxRates.cgstBps,
        sgstBps: data.taxBreakdown?.sgstBps ?? taxRates.sgstBps,
        otherTaxBps: data.taxBreakdown?.otherTaxBps ?? taxRates.otherTaxBps,
        totalPaise: serverTotalPaise,
        orderId: data.orderId,
        invoicePdfUrl: data.invoicePdfUrl,
        publicToken: data.publicToken,
        digitalInvoiceUrl: data.digitalInvoiceUrl,
        whatsappStatus: data.whatsapp?.status,
        smsStatus: data.sms?.status,
        paperWidth: (data.printJob?.paperWidth as "58mm" | "80mm") || "58mm",
        printJobId: data.printJob?.jobId,
        printStatus: data.printJob?.status,
        printerName: data.printJob?.printerName,
      };

      setActiveReceipt(receipt);
      setLastOrder({ orderNumber, total: serverTotalPaise });
      setShowReceipt(true);

      // Auto-dispatch thermal print job
      if (data.printJob && data.printJob.requiresClientDispatch) {
        dispatchClientPrintJob({
          jobId: data.printJob.jobId,
          printerType: data.printJob.printerType,
          connectionString: data.printJob.connectionString,
          bridgeUrl: data.printJob.bridgeUrl,
          paperWidth: data.printJob.paperWidth || "58mm",
          escPosBase64: data.printJob.escPosBase64,
          textLines: data.printJob.textLines,
          qrData: data.printJob.qrData || data.invoicePdfUrl,
        }).catch((err) => {
          console.warn("[POS Auto-Print] Silent hardware dispatch notice:", err);
        });
      }

      // Reset cart
      setCart([]);
      setTableOrder(null);
      setShowMobileCartDrawer(false);
      setSelectedTable("");
      setCustomerName("");
      changeCustomerPhone("");
      clearOffer();
      setRedeemPoints(false);
      setSplitResult(null);
      setCheckoutKey("");
      setMsg({ type: "success", text: isTableOrder ? `Payment recorded for ${orderNumber}.` : `Bill ${orderNumber} completed & KOT dispatched.` });
    } catch (err) {
      console.warn("[POS] Checkout reply lost:", err);
      setMsg({
        type: "error",
        text: "The connection dropped, so this bill may already be saved. Press pay again without changing it, or check Recent Orders before you clear it.",
      });
    } finally {
      postingRef.current = false;
      setPosting(false);
    }
  };

  useEffect(() => {
    payKeyRef.current = (key) => {
      const windowOpen =
        customiseItem ||
        showHoldOrdersModal ||
        showSplitModal ||
        showRecentOrdersDrawer ||
        showShortcutsModal ||
        showClearConfirm ||
        showReceipt ||
        showUpiModal;
      if (windowOpen) return;
      if (key === "F9") handleCheckout("CASH");
      else handleUpi();
    };
  });

  // Manual Print & Reprint Handlers
  const handleManualPrintBill = async () => {
    if (!activeReceipt) return;
    setIsPrinting(true);

    let printedDirectly = false;
    try {
      if (activeReceipt.orderId) {
        const res = await fetch("/api/print-jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId: activeReceipt.orderId,
            jobType: "BILL",
            paperWidth: activeReceipt.paperWidth || "58mm",
          }),
        });
        const data = await res.json();
        if (data.requiresClientDispatch) {
          const clientRes = await dispatchClientPrintJob({
            jobId: data.jobId,
            printerType: data.printerType,
            connectionString: data.connectionString,
            bridgeUrl: data.bridgeUrl,
            paperWidth: data.paperWidth || activeReceipt.paperWidth || "58mm",
            escPosBase64: data.escPosBase64,
            textLines: data.textLines,
            qrData: data.qrData || activeReceipt.invoicePdfUrl,
          });
          if (clientRes.status === "PRINTED") {
            printedDirectly = true;
          }
          const printerLabel = data.printerName || "Thermal Printer";
          if (clientRes.status === "PRINTED") {
            setMsg({ type: "success", text: `Bill printed on ${printerLabel}` });
          } else {
            setMsg({
              type: "error",
              text: clientRes.error || `Print to ${printerLabel} requested but not confirmed (${clientRes.status}).`,
            });
          }
        }
      }
    } catch (e) {
      console.warn("[POS Manual Print] Hardware dispatch warning:", e);
    } finally {
      setIsPrinting(false);
    }

    // If not printed directly via raw hardware (USB/BLE/Bridge), invoke browser print dialog for thermal printer
    if (!printedDirectly) {
      setTimeout(() => {
        window.print();
      }, 100);
    }
  };

  const handleCopyInvoiceLink = () => {
    const url =
      activeReceipt?.digitalInvoiceUrl ||
      (activeReceipt?.publicToken
        ? `${window.location.origin}/invoice/${activeReceipt.publicToken}`
        : "");
    if (!url) {
      setMsg({ type: "error", text: "Digital invoice link is not yet ready." });
      return;
    }
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleRetryMessage = async (channel: "WHATSAPP" | "SMS") => {
    if (!activeReceipt?.orderId) return;
    setRetryingMessage(channel);
    try {
      const res = await apiFetch("/api/messages/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: activeReceipt.orderId, channel }),
      });
      const data = await res.json();
      if (res.ok) {
        setActiveReceipt((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            whatsappStatus:
              channel === "WHATSAPP"
                ? data.whatsapp?.status
                : prev.whatsappStatus,
            smsStatus:
              channel === "SMS"
                ? data.sms?.status
                : prev.smsStatus,
          };
        });
        const sent = channel === "WHATSAPP" ? data.whatsapp : data.sms;
        setMsg(
          wasMessageSent(sent?.status, sent?.provider)
            ? { type: "success", text: `${channel} bill sent again.` }
            : { type: "error", text: sent?.error || `The ${channel} bill was not sent.` }
        );
      } else {
        setMsg({ type: "error", text: data.error || `Failed to retry ${channel}` });
      }
    } catch (err: any) {
      setMsg({ type: "error", text: err.message || `Failed to retry ${channel}` });
    } finally {
      setRetryingMessage(null);
    }
  };

  const handleShareInvoice = async () => {
    const url =
      activeReceipt?.digitalInvoiceUrl ||
      (activeReceipt?.publicToken
        ? `${window.location.origin}/invoice/${activeReceipt.publicToken}`
        : "");
    if (!url) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Bill ${activeReceipt?.invoiceNumber} - ${activeReceipt?.outletName}`,
          text: `Thank you for visiting ${activeReceipt?.outletName}! View your invoice:`,
          url,
        });
      } catch {}
    } else {
      handleCopyInvoiceLink();
    }
  };

  const loadRecentOrders = async () => {
    setLoadingRecent(true);
    setRecentError(null);
    try {
      const res = await apiFetch(
        `/api/orders?outletId=${encodeURIComponent(selectedOutlet)}&startDate=${restaurantToday()}&limit=30`
      );
      if (!res.ok) throw new Error();
      const list: any[] = await res.json();
      setRecentOrders(
        list.map((o) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          invoiceNumber: o.invoice?.invoiceNumber,
          createdAt: new Date(o.createdAt).toLocaleTimeString("en-IN", {
            hour: "2-digit",
            minute: "2-digit",
            timeZone: restaurantTimeZone || undefined,
          }),
          orderType: o.type,
          tableName: o.table?.number,
          customerName: o.customerName || undefined,
          customerPhone: o.customerPhone || undefined,
          totalPaise: o.totalPaise,
          isPaid: o.isPaid,
          status: o.status,
          items: (o.items || []).map((i: any) => ({ name: i.name, quantity: i.quantity })),
        }))
      );
    } catch {
      setRecentError("Today's orders could not be loaded. Try again.");
    } finally {
      setLoadingRecent(false);
    }
  };

  const openRecentOrders = () => {
    setShowRecentOrdersDrawer(true);
    loadRecentOrders();
  };

  const handleReprintBill = async (o: RecentPOSOrder) => {
    try {
      const res = await fetch("/api/print-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: o.id,
          jobType: "BILL",
        }),
      });
      const data = await res.json();
      if (data.requiresClientDispatch) {
        await dispatchClientPrintJob({
          jobId: data.jobId,
          printerType: data.printerType,
          connectionString: data.connectionString,
          bridgeUrl: data.bridgeUrl,
          paperWidth: data.paperWidth || "58mm",
          escPosBase64: data.escPosBase64,
          textLines: data.textLines,
          qrData: data.qrData,
        });
        setMsg({ type: "success", text: `Bill reprint sent to ${data.printerName || "Thermal Printer"}` });
        return;
      }
    } catch (err) {
      console.warn("[POS Reprint] Direct dispatch fallback:", err);
    }

    // No printer took it: print the saved bill from this browser
    let saved: any;
    try {
      const res = await apiFetch(`/api/orders?orderId=${encodeURIComponent(o.id)}`);
      if (!res.ok) throw new Error();
      saved = await res.json();
      if (!saved?.id) throw new Error();
    } catch {
      setMsg({ type: "error", text: `Bill ${o.orderNumber} could not be loaded for printing. Try again.` });
      return;
    }
    const payments: ReceiptData["payments"] = saved.isPaid
      ? saved.payments
          .filter((p: any) => ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(p.status))
          .map((p: any) => ({ method: p.method, amountPaise: p.amountPaise, status: p.status, reference: p.reference }))
      : [];
    const tax = resolveInvoiceTaxBreakdown({
      taxConfigs: null,
      taxablePaise: Math.max(0, saved.subtotalPaise - saved.discountPaise),
      recordedTaxPaise: saved.taxPaise,
    });
    setActiveReceipt({
      orderNumber: saved.orderNumber,
      invoiceNumber: saved.invoice?.invoiceNumber || `INV-${saved.orderNumber.replace("ORD-", "")}`,
      restaurantName: brandSettings?.restaurantName ?? null,
      outletName: saved.outlet?.name || "",
      gstin: brandSettings?.gstin ?? null,
      fssai: brandSettings?.fssai ?? null,
      date: new Date(saved.createdAt).toLocaleString("en-IN", { timeZone: restaurantTimeZone || undefined }),
      orderType: saved.type,
      tableName: saved.table?.number,
      customerName: saved.customerName || undefined,
      customerPhone: saved.customerPhone || undefined,
      paymentMethod: !saved.isPaid ? "UNPAID" : payments!.length > 1 ? "SPLIT" : payments![0]?.method || "PAID",
      paymentStatus: saved.isPaid ? "PAID" : "UNPAID",
      payments,
      paidPaise: saved.isPaid ? saved.totalPaise : 0,
      balanceDuePaise: saved.isPaid ? 0 : saved.totalPaise,
      items: saved.items.map((it: any) => ({
        name: it.name,
        quantity: it.quantity,
        unitPricePaise: it.unitPricePaise,
        modifiers: (it.addons || []).map((a: any) => ({ name: a.optionNameSnapshot, pricePaise: a.pricePaiseSnapshot })),
      })),
      subtotalPaise: saved.subtotalPaise,
      discountPaise: saved.discountPaise,
      cgstPaise: tax.cgstPaise,
      sgstPaise: tax.sgstPaise,
      otherTaxPaise: tax.otherTaxPaise,
      cgstBps: tax.cgstBps,
      sgstBps: tax.sgstBps,
      otherTaxBps: tax.otherTaxBps,
      totalPaise: saved.totalPaise,
      orderId: saved.id,
      publicToken: saved.invoice?.publicToken,
      digitalInvoiceUrl: saved.invoice?.publicToken
        ? `${window.location.origin}/invoice/${saved.invoice.publicToken}`
        : undefined,
      paperWidth: "58mm",
    });
    setShowReceipt(true);
    setTimeout(() => {
      window.print();
    }, 100);
  };

  const handleReprintKOT = async (o: RecentPOSOrder) => {
    try {
      const res = await fetch("/api/print-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: o.id,
          jobType: "KOT",
        }),
      });
      const data = await res.json();
      if (data.requiresClientDispatch) {
        await dispatchClientPrintJob({
          jobId: data.jobId,
          printerType: data.printerType,
          connectionString: data.connectionString,
          bridgeUrl: data.bridgeUrl,
          paperWidth: data.paperWidth || "58mm",
          escPosBase64: data.escPosBase64,
          textLines: data.textLines,
        });
        setMsg({ type: "success", text: `KOT printed for #${o.orderNumber}` });
        return;
      }
    } catch (err) {
      console.warn("[POS KOT Reprint] Error:", err);
    }
    setMsg({ type: "info", text: `KOT re-queued for ${o.orderNumber}.` });
  };

  return (
    <div
      className={cn(
        "space-y-4 text-foreground min-w-0 max-w-full overflow-x-clip",
        // Room for the cart bar, so the last row of items can still be tapped
        cart.length > 0 && "max-md:pb-16"
      )}
    >
      <PhoneHeader
        title="POS"
        picker={<PhoneSelect label="Outlet" value={selectedOutlet} options={outlets} onChange={changeOutlet} />}
      >
        <button
          type="button"
          aria-label="Search menu"
          aria-expanded={phoneSearchOpen}
          className={cn(phoneIconButton, phoneSearchOpen && "border-primary text-primary-text")}
          onClick={() => {
            if (phoneSearchOpen) setProductSearchQuery("");
            else requestAnimationFrame(() => searchInputRef.current?.focus());
            setPhoneSearchOpen(!phoneSearchOpen);
          }}
        >
          <Search className="h-4.5 w-4.5" />
        </button>
        <button
          type="button"
          aria-label="Voice"
          aria-expanded={voiceOpen}
          className={cn(phoneIconButton, (voiceOpen || voice.listening) && "border-primary text-primary-text")}
          onClick={() => setVoiceOpen(!voiceOpen)}
        >
          <Mic className="h-4.5 w-4.5" />
        </button>
        <button
          type="button"
          aria-label="More actions"
          aria-expanded={phoneToolsOpen}
          className={cn(phoneIconButton, phoneToolsOpen && "border-primary text-primary-text")}
          onClick={() => setPhoneToolsOpen(!phoneToolsOpen)}
        >
          <MoreVertical className="h-4.5 w-4.5" />
          {heldOrders.length > 0 && (
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-primary" />
          )}
        </button>
      </PhoneHeader>

      {/* Top POS Action & Status Bar */}
      <div
        className={cn(
          "rounded-2xl border border-border bg-surface p-3.5 shadow-2xs flex flex-wrap items-center justify-between gap-3 min-w-0",
          !phoneToolsOpen && "max-md:hidden"
        )}
      >
        {/* Left: Outlet & Table Context */}
        <div className="flex items-center gap-2.5 flex-wrap min-w-0 max-w-full">
          <div className="max-md:hidden flex items-center gap-1.5 font-bold text-sm text-foreground min-w-0 max-w-full">
            <span className="shrink-0">Terminal</span>
            <span className="text-xs text-muted-foreground shrink-0">•</span>
            <select
              value={selectedOutlet}
              onChange={(e) => changeOutlet(e.target.value)}
              className="bg-surface-secondary border border-border rounded-xl px-2.5 py-1 text-xs font-bold text-foreground focus:outline-none focus:border-primary min-w-0 max-w-full flex-1 sm:flex-initial sm:max-w-[320px] truncate"
            >
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  📍 {o.name}
                </option>
              ))}
            </select>
          </div>

          {/* Quick Bluetooth Printer */}
          <button
            type="button"
            onClick={handleConnectBluetoothPrinter}
            disabled={connectingBle}
            className={cn(
              "rounded-xl px-3 py-1 text-xs font-bold flex items-center gap-1.5 border transition cursor-pointer",
              bleConnected
                ? "bg-primary/12 border-primary/30 text-primary"
                : "bg-surface border-border text-muted-foreground hover:text-foreground"
            )}
          >
            <Bluetooth className={cn("h-3.5 w-3.5", connectingBle && "animate-spin")} />
            <span>{bleConnected ? "BT Thermal Ready" : "Connect BT"}</span>
          </button>
        </div>

        {/* Right: Parked Orders, Recent Orders, Shortcuts */}
        <div className="flex items-center gap-2">
          {/* Held Orders Queue Button */}
          <button
            type="button"
            onClick={() => setShowHoldOrdersModal(true)}
            className="rounded-xl border border-border bg-surface-elevated hover:bg-surface-hover text-foreground px-3 py-1.5 text-xs font-bold shadow-2xs transition flex items-center gap-1.5 relative"
          >
            <Clock className="h-3.5 w-3.5 text-warning" />
            <span>Held Orders</span>
            {heldOrders.length > 0 && (
              <span className="rounded-full bg-warning text-warning-foreground text-[11px] font-bold px-1.5 py-0.2">
                {heldOrders.length}
              </span>
            )}
          </button>

          {/* Recent Orders Drawer Trigger */}
          <button
            type="button"
            onClick={openRecentOrders}
            className="rounded-xl border border-border bg-surface-elevated hover:bg-surface-hover text-foreground px-3 py-1.5 text-xs font-bold shadow-2xs transition flex items-center gap-1.5"
          >
            <FileText className="h-3.5 w-3.5 text-primary" />
            <span>Recent Orders</span>
          </button>

          {/* Voice */}
          <button
            type="button"
            aria-label={voice.listening ? "Listening" : "Voice"}
            title="Choose dishes by voice"
            aria-expanded={voiceOpen}
            onClick={() => setVoiceOpen(!voiceOpen)}
            className={cn(
              "max-md:hidden rounded-xl border p-1.5 xl:px-3 text-xs font-bold shadow-2xs transition flex items-center gap-1.5",
              voice.listening
                ? "bg-primary/12 border-primary/30 text-primary"
                : "border-border bg-surface-elevated hover:bg-surface-hover text-foreground"
            )}
          >
            <Mic className="h-4 w-4 xl:h-3.5 xl:w-3.5 text-primary" />
            <span className="max-xl:hidden">{voice.listening ? "Listening" : "Voice"}</span>
          </button>

          {/* Shortcuts Help */}
          <button
            type="button"
            onClick={() => setShowShortcutsModal(true)}
            className="max-md:hidden p-1.5 rounded-xl border border-border text-muted-foreground hover:text-foreground hover:bg-surface-hover transition"
            title="Keyboard shortcuts (?)"
          >
            <Keyboard className="h-4 w-4" />
          </button>
        </div>
      </div>

      {(voiceOpen || voice.choices) && <VoicePanel voice={voice} onClose={() => { voice.stop(); voice.dismissChoices(); setVoiceOpen(false); }} />}

      {/* Alert / Notice Message */}
      {msg && (
        <div
          className={cn(
            "p-3 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-2 animate-in fade-in",
            msg.type === "success" && "bg-success/10 border-success/30 text-success",
            msg.type === "error" && "bg-destructive/10 border-destructive/30 text-destructive",
            msg.type === "info" && "bg-info/12 border-info/30 text-info"
          )}
        >
          <div className="flex items-center gap-2">
            {msg.type === "success" && <Check className="h-4 w-4 text-success" />}
            {msg.type === "error" && <AlertCircle className="h-4 w-4 text-destructive" />}
            {msg.type === "info" && <Sparkles className="h-4 w-4 text-info" />}
            <span>{msg.text}</span>
          </div>
          <button type="button" onClick={() => setMsg(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Three-Panel Desktop POS Layout */}
      <div className="grid grid-cols-1 md:grid-cols-[188px_minmax(0,1fr)] lg:grid-cols-[188px_minmax(0,1fr)_280px] xl:grid-cols-[188px_minmax(0,1fr)_330px] 2xl:grid-cols-[200px_minmax(0,1fr)_380px] gap-3 h-[calc(100vh-190px)] min-h-[560px] md:max-lg:h-[calc(100vh-345px)] max-md:h-auto max-md:min-h-0">
        {/* PANEL 1: Category Navigation & Diet Filters */}
        <div className="h-full hidden md:block">
          <POSCategoryNav
            categories={categories}
            selectedCategory={selectedCategory}
            onSelectCategory={setSelectedCategory}
            dietFilter={dietFilter}
            onDietFilterChange={setDietFilter}
            inStockOnly={inStockOnly}
            onInStockOnlyChange={setInStockOnly}
            totalProductsCount={items.length}
          />
        </div>

        {/* PANEL 2: Product Cards Grid & Mobile Categories */}
        <div className="h-full flex flex-col gap-2 min-h-0">
          {/* Mobile Categories Horizontal Scroller (<md) */}
          <div className="-mx-3 px-3 flex md:hidden items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none] shrink-0">
            <button
              type="button"
              onClick={() => setSelectedCategory("All")}
              className={cn(
                "min-h-12 px-5 rounded-xl text-sm font-semibold whitespace-nowrap transition shrink-0 select-none",
                selectedCategory === "All"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "bg-surface border border-border text-muted-foreground hover:text-foreground"
              )}
            >
              All
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedCategory(c.id)}
                className={cn(
                  "min-h-12 px-5 rounded-xl text-sm font-semibold whitespace-nowrap transition shrink-0 select-none",
                  selectedCategory === c.id
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "bg-surface border border-border text-muted-foreground hover:text-foreground"
                )}
              >
                {c.name}
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0">
            <POSProductGrid
              items={filteredProducts}
              onSelectItem={(item) => handleSelectItem(item)}
              searchQuery={productSearchQuery}
              onSearchChange={setProductSearchQuery}
              searchInputRef={searchInputRef}
              phoneSearchOpen={phoneSearchOpen}
              quantities={cartQuantities}
            />
          </div>
        </div>

        {/* PANEL 3: Current Order (Cart & Checkout) */}
        <div className="h-full flex max-lg:hidden flex-col bg-surface border border-border rounded-2xl p-4 shadow-2xs overflow-hidden">
          {/* Order Header: Type & Table */}
          <div className="pb-3 border-b border-border space-y-2.5 shrink-0">
            {/* Order Type Tabs */}
            <div className="grid grid-cols-3 gap-1 bg-surface-secondary p-1 rounded-2xl border border-border">
              {(["DINE_IN", "TAKEAWAY", "DELIVERY"] as const).map((ot) => (
                <button
                  key={ot}
                  type="button"
                  onClick={() => setOrderType(ot)}
                  className={cn(
                    "py-1.5 text-xs font-bold rounded-xl transition text-center select-none",
                    orderType === ot
                      ? "bg-primary text-primary-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {ot.replace("_", " ")}
                </button>
              ))}
            </div>

            {/* Context Inputs: Table (for Dine-In) & Customer Phone */}
            <div className="grid grid-cols-2 gap-2">
              {orderType === "DINE_IN" ? (
                <div>
                  <select
                    value={selectedTable}
                    onChange={(e) => setSelectedTable(e.target.value)}
                    className="w-full h-8 rounded-xl border border-border bg-surface-secondary px-2.5 text-xs font-bold text-foreground focus:outline-none focus:border-primary"
                  >
                    <option value="">Select Table...</option>
                    {outletTables.map((t) => (
                      <option key={t.id} value={t.id}>
                        Table {t.number} ({t.area}) {t.status === "OCCUPIED" ? "🔴 Occupied" : "🟢 Free"}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="text-xs font-bold text-muted-foreground flex items-center px-1">
                  {orderType === "TAKEAWAY" ? "Counter Pickup" : "Direct Delivery"}
                </div>
              )}

              {/* Customer Mobile */}
              <div>
                <input
                  type="tel"
                  value={customerPhone}
                  onChange={(e) => changeCustomerPhone(e.target.value)}
                  placeholder="Customer Phone..."
                  className="w-full h-8 rounded-xl border border-border bg-surface-secondary px-2.5 text-xs text-foreground placeholder-muted-foreground focus:outline-none focus:border-primary"
                />
              </div>
            </div>

            {whatsappConsentBox}

            {/* Customer Loyalty Points Card */}
            {customerLoyalty && (
              <div className="p-2 rounded-xl bg-primary/12 border border-primary/30 flex items-center justify-between text-xs">
                <div>
                  <span className="font-bold text-primary">{customerLoyalty.name || "Member"}</span>
                  <span className="text-[11px] text-muted-foreground"> • {customerLoyalty.points} pts</span>
                </div>
                <label className="flex items-center gap-1 text-[11px] font-bold text-primary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={redeemPoints}
                    onChange={(e) => setRedeemPoints(e.target.checked)}
                    className="rounded border-primary text-primary h-3.5 w-3.5"
                  />
                  <span>Redeem (₹{maxPointsCanRedeem})</span>
                </label>
              </div>
            )}
          </div>

          {/* Cart Items Scrollable List */}
          <div className="flex-1 overflow-y-auto py-3 space-y-2.5 scrollbar-thin">
            {cart.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
                <div className="h-12 w-12 rounded-2xl bg-surface-secondary flex items-center justify-center text-muted-foreground mb-2 shrink-0">
                  <Tag className="h-6 w-6" />
                </div>
                <div className="text-sm font-bold text-foreground">Current cart is empty</div>
                <div className="text-xs mt-0.5">Click any menu item to start billing.</div>
              </div>
            ) : (
              cart.map((item) => (
                <div
                  key={item.cartItemId}
                  className="rounded-2xl border border-border bg-surface-secondary p-2.5 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-xs text-foreground flex items-center gap-1.5">
                        <span
                          className={cn(
                            "h-2 w-2 rounded-full shrink-0",
                            item.isVeg === undefined ? "bg-muted-foreground" : item.isVeg ? "bg-success" : "bg-destructive"
                          )}
                        />
                        <span className="min-w-0 break-words">{item.name}</span>
                      </div>

                      {/* Selected Modifiers Pills */}
                      {item.selectedAddons && item.selectedAddons.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {item.selectedAddons.map((addon, aIdx) => (
                            <span
                              key={aIdx}
                              className="text-[11px] font-semibold bg-surface border border-border px-1.5 py-0.2 rounded-md text-muted-foreground"
                            >
                              +{addon.name} ({formatINR(addon.pricePaise)})
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Line Notes */}
                      {item.notes && (
                        <div className="text-[11px] text-warning font-medium italic pt-0.5">
                          Note: {item.notes}
                        </div>
                      )}
                    </div>

                    {/* Line Total */}
                    <span className="font-bold text-xs text-foreground shrink-0">
                      {formatINR(item.totalPaise)}
                    </span>
                  </div>

                  {/* Quantity & Action Controls */}
                  <div className="flex items-center justify-between pt-1">
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <button
                        type="button"
                        onClick={() => handleEditCartLine(item)}
                        className="font-bold text-primary hover:underline"
                      >
                        Edit
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <div className="flex items-center bg-surface border border-border rounded-lg p-0.5 shadow-2xs">
                        <button
                          type="button"
                          onClick={() => updateQuantity(item.cartItemId, -1)}
                          className="h-7 w-7 rounded-md flex items-center justify-center text-foreground hover:bg-surface-hover shrink-0"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="font-bold text-xs w-6 text-center">{item.quantity}</span>
                        <button
                          type="button"
                          onClick={() => updateQuantity(item.cartItemId, 1)}
                          className="h-7 w-7 rounded-md flex items-center justify-center text-foreground hover:bg-surface-hover shrink-0"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => removeCartItem(item.cartItemId)}
                        className="p-1 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/18 transition"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Bill Breakdown & Net Payable */}
          <div className="pt-3 border-t border-border space-y-2 shrink-0 bg-surface">
            {offerBox(offerInputRef)}
            <div className="space-y-1 text-xs text-muted-foreground">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-bold text-foreground">{formatINR(subtotalPaise)}</span>
              </div>

              {shownDiscountPaise > 0 && (
                <div className="flex justify-between text-success font-semibold">
                  <span>Discount</span>
                  <span>-{formatINR(shownDiscountPaise)}</span>
                </div>
              )}

              <div className="flex justify-between text-[11px]">
                <span>{savedOrder ? "Taxes (as ordered)" : taxSummaryLabel}</span>
                <span>{formatINR(taxPaise)}</span>
              </div>
            </div>

            {/* Grand Total */}
            <div className="pt-2 border-t border-border flex items-center justify-between">
              <div>
                <span className="text-xs font-semibold text-muted-foreground block">
                  Net Payable
                </span>
                <span className="block text-[28px] leading-8 font-black tabular-nums text-foreground">
                  {formatINR(grandTotalPaise)}
                </span>
              </div>

              {/* Cart Quick Utility: Hold / Clear */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleHoldCurrentOrder}
                  className="rounded-xl border border-border bg-surface-elevated hover:bg-surface-hover text-muted-foreground hover:text-foreground px-2.5 py-1 text-xs font-bold transition shadow-2xs"
                  title="Hold Order (F4)"
                >
                  Hold
                </button>
                <button
                  type="button"
                  onClick={() => setShowClearConfirm(true)}
                  disabled={cart.length === 0}
                  className="rounded-xl border border-border bg-surface-elevated hover:bg-destructive/18 text-muted-foreground hover:text-destructive px-2 py-1 text-xs font-bold transition disabled:opacity-40"
                  title="Clear Cart"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Payment & Checkout Buttons */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={posting || cart.length === 0}
                onClick={() => handleCheckout("CASH")}
                className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground font-bold min-h-12 text-sm transition flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <Banknote className="h-4 w-4" />
                <span>Cash (F9)</span>
              </button>

              <button
                type="button"
                disabled={posting || cart.length === 0}
                onClick={handleUpi}
                className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground font-bold min-h-12 text-sm transition flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <QrCode className="h-4 w-4" />
                <span>UPI QR (F10)</span>
              </button>
            </div>

            {/* Split & Card Trigger */}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={posting || cart.length === 0}
                onClick={() => setShowSplitModal(true)}
                className="flex-1 rounded-xl border border-border bg-surface-elevated hover:bg-surface-hover text-foreground font-bold min-h-10 text-xs transition"
              >
                Split Bill
              </button>
              <button
                type="button"
                disabled={posting || cart.length === 0}
                onClick={() => handleCheckout("CARD")}
                className="flex-1 rounded-xl border border-border bg-surface-elevated hover:bg-surface-hover text-foreground font-bold min-h-10 text-xs transition flex items-center justify-center gap-1"
              >
                <CreditCard className="h-3.5 w-3.5" />
                <span>Card</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Floating Cart Summary Pill (Phones & Tablets) */}
      {cart.length > 0 && !showMobileCartDrawer && (
        <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-3 right-3 z-40 lg:hidden">
          <button
            type="button"
            onClick={() => setShowMobileCartDrawer(true)}
            aria-label={`View Cart: ${totalCartCount} ${totalCartCount === 1 ? "item" : "items"}, ${formatINR(grandTotalPaise)}`}
            className="w-full min-h-13 bg-primary hover:bg-primary-hover text-primary-foreground rounded-2xl px-4 shadow-xl flex items-center gap-3 font-bold text-sm active:scale-[0.99] transition cursor-pointer"
          >
            <ShoppingCart className="h-5 w-5" />
            <span>
              {totalCartCount} {totalCartCount === 1 ? "item" : "items"}
            </span>
            <span className="ml-auto text-base font-extrabold tabular-nums">{formatINR(grandTotalPaise)}</span>
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      )}

      {/* Mobile Slide-Up Cart Checkout Drawer */}
      {showMobileCartDrawer && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/70 backdrop-blur-xs lg:hidden animate-in fade-in duration-200">
          <div className="bg-surface rounded-t-2xl max-h-[92vh] flex flex-col shadow-2xl border-t border-border animate-in slide-in-from-bottom duration-200 overflow-hidden">
            {/* Drawer Header */}
            <div className="p-4 border-b border-border flex items-center justify-between shrink-0 bg-surface-secondary">
              <div className="flex items-center gap-2">
                <h3 className="font-black text-sm text-foreground">Current Order</h3>
                <span className="rounded-full bg-primary/12 text-primary text-xs font-bold px-2 py-0.5">
                  {totalCartCount} {totalCartCount === 1 ? "item" : "items"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileCartDrawer(false)}
                className="p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-surface-hover transition"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Scrollable Order Details & Checkout */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Order Type Tabs */}
              <div className="grid grid-cols-3 gap-1 bg-surface-secondary p-1 rounded-2xl border border-border">
                {(["DINE_IN", "TAKEAWAY", "DELIVERY"] as const).map((ot) => (
                  <button
                    key={ot}
                    type="button"
                    onClick={() => setOrderType(ot)}
                    className={cn(
                      "py-1.5 text-xs font-bold rounded-xl transition text-center select-none",
                      orderType === ot
                        ? "bg-primary text-primary-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {ot.replace("_", " ")}
                  </button>
                ))}
              </div>

              {/* Table / Customer Phone */}
              <div className="grid grid-cols-2 gap-2">
                {orderType === "DINE_IN" ? (
                  <div>
                    <select
                      value={selectedTable}
                      onChange={(e) => setSelectedTable(e.target.value)}
                      className="w-full h-9 rounded-xl border border-border bg-surface-secondary px-2.5 text-xs font-bold text-foreground focus:outline-none focus:border-primary"
                    >
                      <option value="">Select Table...</option>
                      {outletTables.map((t) => (
                        <option key={t.id} value={t.id}>
                          Table {t.number} ({t.area})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="text-xs font-bold text-muted-foreground flex items-center px-1">
                    {orderType === "TAKEAWAY" ? "Counter Pickup" : "Direct Delivery"}
                  </div>
                )}

                <div>
                  <input
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => changeCustomerPhone(e.target.value)}
                    placeholder="Customer Mobile..."
                    className="w-full h-9 rounded-xl border border-border bg-surface-secondary px-2.5 text-xs text-foreground placeholder-muted-foreground focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              {whatsappConsentBox}

              {/* Cart Items List */}
              <div className="space-y-2.5">
                {cart.length === 0 ? (
                  <div className="text-center py-6 text-xs text-muted-foreground">
                    No items in cart
                  </div>
                ) : (
                  cart.map((item) => (
                    <div
                      key={item.cartItemId}
                      className="rounded-2xl border border-border bg-surface-secondary p-3 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-xs text-foreground flex items-center gap-1.5">
                            <span
                              className={cn(
                                "h-2 w-2 rounded-full shrink-0",
                                item.isVeg === undefined ? "bg-muted-foreground" : item.isVeg ? "bg-success" : "bg-destructive"
                              )}
                            />
                            <span className="min-w-0 break-words">{item.name}</span>
                          </div>
                          {item.selectedAddons && item.selectedAddons.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-1">
                              {item.selectedAddons.map((addon, aIdx) => (
                                <span
                                  key={aIdx}
                                  className="text-[11px] font-semibold bg-surface border border-border px-1.5 py-0.2 rounded-md text-muted-foreground"
                                >
                                  +{addon.name} ({formatINR(addon.pricePaise)})
                                </span>
                              ))}
                            </div>
                          )}
                          {item.notes && (
                            <div className="text-[11px] text-warning font-medium italic pt-0.5">
                              Note: {item.notes}
                            </div>
                          )}
                        </div>
                        <span className="font-bold text-xs text-foreground shrink-0">
                          {formatINR(item.totalPaise)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setShowMobileCartDrawer(false);
                            handleEditCartLine(item);
                          }}
                          className="font-bold text-xs text-primary hover:underline"
                        >
                          Edit
                        </button>

                        <div className="flex items-center gap-1.5">
                          <div className="flex items-center bg-surface border border-border rounded-lg p-0.5 shadow-2xs">
                            <button
                              type="button"
                              onClick={() => updateQuantity(item.cartItemId, -1)}
                              className="h-6 w-6 rounded flex items-center justify-center text-muted-foreground shrink-0"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="font-bold text-xs w-6 text-center">{item.quantity}</span>
                            <button
                              type="button"
                              onClick={() => updateQuantity(item.cartItemId, 1)}
                              className="h-6 w-6 rounded flex items-center justify-center text-muted-foreground shrink-0"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeCartItem(item.cartItemId)}
                            className="p-1 rounded-lg text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {offerBox()}

              {/* Bill Summary */}
              <div className="rounded-2xl bg-surface-secondary border border-border p-3 space-y-1.5 text-xs text-muted-foreground">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-bold text-foreground">{formatINR(subtotalPaise)}</span>
                </div>
                {shownDiscountPaise > 0 && (
                  <div className="flex justify-between text-success font-semibold">
                    <span>Discount</span>
                    <span>-{formatINR(shownDiscountPaise)}</span>
                  </div>
                )}
                <div className="flex justify-between text-[11px]">
                  <span>{savedOrder ? "Taxes (as ordered)" : taxSummaryLabel}</span>
                  <span>{formatINR(taxPaise)}</span>
                </div>
                <div className="pt-2 border-t border-border flex items-center justify-between">
                  <span className="font-bold text-foreground text-sm">Net Payable</span>
                  <span className="text-2xl font-black tabular-nums text-foreground">{formatINR(grandTotalPaise)}</span>
                </div>
              </div>
            </div>

            {/* Quick Action Checkout Buttons at Drawer Bottom */}
            <div className="p-4 border-t border-border bg-surface space-y-2 shrink-0">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={posting || cart.length === 0}
                  onClick={() => handleCheckout("CASH")}
                  className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground font-bold py-3 text-xs shadow-xs transition flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Banknote className="h-4 w-4" />
                  <span>Pay Cash</span>
                </button>
                <button
                  type="button"
                  disabled={posting || cart.length === 0}
                  onClick={handleUpi}
                  className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground font-bold py-3 text-xs shadow-xs transition flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <QrCode className="h-4 w-4" />
                  <span>Pay UPI QR</span>
                </button>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={posting || cart.length === 0}
                  onClick={() => {
                    setShowMobileCartDrawer(false);
                    setShowSplitModal(true);
                  }}
                  className="flex-1 rounded-xl border border-border bg-surface-secondary hover:bg-surface-elevated text-foreground font-bold py-2 text-xs transition cursor-pointer"
                >
                  Split Bill
                </button>
                <button
                  type="button"
                  disabled={posting || cart.length === 0}
                  onClick={() => handleCheckout("CARD")}
                  className="flex-1 rounded-xl border border-border bg-surface-secondary hover:bg-surface-elevated text-foreground font-bold py-2 text-xs transition flex items-center justify-center gap-1 cursor-pointer"
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  <span>Card</span>
                </button>
                <button
                  type="button"
                  onClick={handleHoldCurrentOrder}
                  className="rounded-xl border border-border bg-surface-elevated hover:bg-surface-hover text-muted-foreground hover:text-foreground px-3 py-2 text-xs font-bold transition cursor-pointer"
                >
                  Hold
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Product Customisation Modal */}
      <POSCustomiseModal
        open={Boolean(customiseItem)}
        onClose={() => setCustomiseItem(null)}
        product={customiseItem?.product || null}
        editingCartItemId={customiseItem?.editingCartItemId}
        initialQuantity={customiseItem?.initialQuantity}
        initialSelections={customiseItem?.initialSelections}
        initialNotes={customiseItem?.initialNotes}
        onConfirm={handleConfirmCustomise}
      />

      {/* Hold Orders Modal */}
      <POSHoldOrdersModal
        open={showHoldOrdersModal}
        onClose={() => setShowHoldOrdersModal(false)}
        heldOrders={heldOrders}
        unclaimedCount={unclaimedHeldCount}
        onResumeOrder={handleResumeOrder}
        onDeleteOrder={handleDeleteHeldOrder}
      />

      {/* Split Payment Modal */}
      <POSSplitPaymentModal
        open={showSplitModal}
        onClose={() => setShowSplitModal(false)}
        totalPaise={grandTotalPaise}
        onConfirmSplit={(res) => {
          setSplitResult(res);
          handleCheckout("SPLIT", res);
        }}
      />

      <POSUpiPaymentModal
        open={showUpiModal}
        upiId={paymentSettings?.upiId ?? null}
        merchantName={paymentSettings?.merchantName ?? brandSettings?.restaurantName ?? null}
        amountPaise={grandTotalPaise}
        onClose={() => setShowUpiModal(false)}
        onReceived={() => {
          setShowUpiModal(false);
          handleCheckout("UPI");
        }}
      />

      {/* Recent Orders Drawer */}
      <POSRecentOrdersDrawer
        open={showRecentOrdersDrawer}
        onClose={() => setShowRecentOrdersDrawer(false)}
        orders={recentOrders}
        loading={loadingRecent}
        error={recentError}
        onRefresh={loadRecentOrders}
        onReprintBill={handleReprintBill}
        onReprintKOT={handleReprintKOT}
      />

      {/* Shortcuts Help Modal */}
      <POSShortcutsHelpModal
        open={showShortcutsModal}
        onClose={() => setShowShortcutsModal(false)}
      />

      {/* Clear Cart Confirmation Dialog */}
      <ConfirmationDialog
        open={showClearConfirm}
        onClose={() => setShowClearConfirm(false)}
        title="Clear Current Bill?"
        description="Are you sure you want to remove all items from this cart? This action cannot be undone."
        confirmLabel="Clear Cart"
        variant="destructive"
        onConfirm={() => {
          setCart([]);
          setTableOrder(null);
          clearOffer();
          setShowClearConfirm(false);
        }}
      />

      {/* Printable Receipt Modal */}
      {showReceipt && activeReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-in fade-in">
          <div className="bg-surface rounded-2xl p-6 max-w-sm w-full space-y-4 border border-border shadow-2xl">
            <div className="text-center pb-2 border-b border-border">
              <div className="h-10 w-10 rounded-2xl bg-success/12 text-success flex items-center justify-center mx-auto mb-2 shrink-0">
                <Check className="h-5 w-5" />
              </div>
              <h3 className="font-bold text-base text-foreground">{activeReceipt.orderNumber}</h3>
              <p className="text-xs text-muted-foreground">{activeReceipt.outletName}</p>
            </div>

            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-muted-foreground">
                <span>Total Amount:</span>
                <span className="font-black text-foreground text-xl tabular-nums">
                  {formatINR(activeReceipt.totalPaise)}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Payment Method:</span>
                <span className="font-bold text-foreground">
                  {activeReceipt.payments && activeReceipt.payments.length > 1
                    ? activeReceipt.payments
                        .map((p) => `${p.method.toUpperCase()} ${formatINR(p.amountPaise)}`)
                        .join(" + ")
                    : activeReceipt.paymentMethod.toUpperCase()}
                </span>
              </div>
            </div>

            {/* Customer Message Delivery Channel Status */}
            <div className="bg-surface-secondary p-3 rounded-2xl border border-border space-y-2 text-xs">
              <div className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                Automatic messages
              </div>

              {/* WhatsApp Status */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-medium text-foreground">
                  <MessageSquare className="h-3.5 w-3.5 text-primary" />
                  <span>WhatsApp:</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      activeReceipt.whatsappStatus === "SENT" || activeReceipt.whatsappStatus === "DELIVERED"
                        ? "bg-success/12 text-success"
                        : activeReceipt.whatsappStatus === "FAILED"
                        ? "bg-destructive/10 text-destructive"
                        : "bg-surface-secondary text-muted-foreground"
                    }`}
                  >
                    {messageStatusLabel(activeReceipt.whatsappStatus)}
                  </span>
                  {activeReceipt.whatsappStatus === "FAILED" && (
                    <button
                      type="button"
                      onClick={() => handleRetryMessage("WHATSAPP")}
                      disabled={retryingMessage === "WHATSAPP"}
                      className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                    >
                      {retryingMessage === "WHATSAPP" ? "Retrying..." : "Retry"}
                    </button>
                  )}
                </div>
              </div>

              {/* SMS Status */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-medium text-foreground">
                  <Send className="h-3.5 w-3.5 text-info" />
                  <span>SMS:</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      activeReceipt.smsStatus === "SENT" || activeReceipt.smsStatus === "DELIVERED"
                        ? "bg-info/10 text-info"
                        : activeReceipt.smsStatus === "FAILED"
                        ? "bg-destructive/10 text-destructive"
                        : "bg-surface-secondary text-muted-foreground"
                    }`}
                  >
                    {messageStatusLabel(activeReceipt.smsStatus)}
                  </span>
                  {activeReceipt.smsStatus === "FAILED" && (
                    <button
                      type="button"
                      onClick={() => handleRetryMessage("SMS")}
                      disabled={retryingMessage === "SMS"}
                      className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                    >
                      {retryingMessage === "SMS" ? "Retrying..." : "Retry"}
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              {activeReceipt.publicToken && (
                <a
                  href={buildWhatsAppBillLink({
                    phone: activeReceipt.customerPhone,
                    customerName: activeReceipt.customerName,
                    restaurantName: activeReceipt.restaurantName || activeReceipt.outletName,
                    invoiceNumber: activeReceipt.invoiceNumber,
                    totalPaise: activeReceipt.totalPaise,
                    payment: `Paid (${(activeReceipt.payments?.length
                      ? activeReceipt.payments.map((p) => p.method.toUpperCase())
                      : [activeReceipt.paymentMethod.toUpperCase()]
                    ).join(" + ")})`,
                    publicToken: activeReceipt.publicToken,
                    origin: window.location.origin,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-11 rounded-xl border border-success/40 bg-success/12 hover:bg-success/20 text-success py-2.5 text-xs font-bold transition flex items-center justify-center gap-1.5"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>Send on WhatsApp</span>
                </a>
              )}
              <button
                type="button"
                onClick={handleManualPrintBill}
                disabled={isPrinting}
                className="w-full rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground py-2.5 text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-60 cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>{isPrinting ? "Sending to Printer..." : "Print Bill (Thermal / Browser)"}</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                {activeReceipt.publicToken && (
                  <Link
                    href={`/invoice/${activeReceipt.publicToken}`}
                    target="_blank"
                    className="rounded-xl border border-border bg-surface hover:bg-surface-elevated text-foreground py-2 text-xs font-bold transition flex items-center justify-center gap-1.5 text-center"
                  >
                    <ExternalLink className="h-3 w-3 text-muted-foreground" />
                    <span>View Digital</span>
                  </Link>
                )}
                <button
                  type="button"
                  onClick={handleCopyInvoiceLink}
                  className="rounded-xl border border-border bg-surface hover:bg-surface-elevated text-foreground py-2 text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Copy className="h-3 w-3 text-muted-foreground" />
                  <span>{copiedLink ? "Copied!" : "Copy Link"}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleShareInvoice}
                className="w-full rounded-xl border border-border bg-surface hover:bg-surface-elevated text-foreground py-2 text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Share2 className="h-3 w-3 text-muted-foreground" />
                <span>Share Digital Invoice</span>
              </button>

              <button
                type="button"
                onClick={() => setShowReceipt(false)}
                className="w-full rounded-xl border border-border bg-surface-secondary hover:bg-surface-elevated text-foreground py-2 text-xs font-bold transition cursor-pointer"
              >
                Start New Order
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden Thermal Receipt for Native Browser/OS & ESC/POS Printing */}
      {activeReceipt && (() => {
        const printableHeader = resolvePrintableReceiptHeader({
          restaurantName: activeReceipt.restaurantName,
          outletName: activeReceipt.outletName,
          gstin: activeReceipt.gstin,
          fssai: activeReceipt.fssai,
        });
        return (
        <div
          id="thermal-receipt-printable"
          data-paper={activeReceipt.paperWidth || "58mm"}
          className="hidden print:block text-black bg-surface"
        >
          {/* Outlet Header */}
          <div className="text-center pb-2 border-b border-dashed border-black">
            <div className="font-bold text-sm tracking-wide uppercase">
              {printableHeader.heading}
            </div>
            {printableHeader.outletSubline && (
              <div className="text-[10px] mt-0.5 font-medium">{printableHeader.outletSubline}</div>
            )}
            <div className="text-[10px] mt-0.5">{activeReceipt.gstin?.trim() ? "TAX INVOICE / CASH BILL" : "CASH BILL"}</div>
            {printableHeader.registrationSummary && (
              <div className="text-[10px] mt-0.5">{printableHeader.registrationSummary}</div>
            )}
          </div>

          {/* Metadata */}
          <div className="py-1.5 border-b border-dashed border-black text-[11px] space-y-0.5">
            <div className="flex justify-between">
              <span>Order: <strong>{activeReceipt.orderNumber}</strong></span>
              <span>Inv: {activeReceipt.invoiceNumber}</span>
            </div>
            <div className="flex justify-between text-[11px]">
              <span>Date: {activeReceipt.date}</span>
              <span>Type: {activeReceipt.orderType}</span>
            </div>
            {activeReceipt.tableName && (
              <div className="font-bold">Table: {activeReceipt.tableName}</div>
            )}
            {activeReceipt.customerName && (
              <div className="text-[10px]">
                Customer: {activeReceipt.customerName} {activeReceipt.customerPhone ? `(${activeReceipt.customerPhone})` : ""}
              </div>
            )}
          </div>

          {/* Items Table */}
          <div className="py-2 border-b border-dashed border-black text-[11px]">
            <div className="flex justify-between font-bold border-b border-dashed border-black pb-1 mb-1 text-[11px]">
              <span className="w-1/2">ITEM</span>
              <span className="w-1/6 text-center">QTY</span>
              <span className="w-1/3 text-right">AMOUNT</span>
            </div>
            {activeReceipt.items.map((it, idx) => (
              <div key={idx} className="mb-1">
                <div className="flex justify-between items-start">
                  <span className="w-1/2 font-medium break-words leading-tight">{it.name}</span>
                  <span className="w-1/6 text-center">{it.quantity}</span>
                  <span className="w-1/3 text-right font-medium">
                    {formatINR(it.quantity * it.unitPricePaise)}
                  </span>
                </div>
                {it.modifiers && it.modifiers.length > 0 && (
                  <div className="text-[11px] text-foreground pl-2">
                    {it.modifiers.map((m, mIdx) => (
                      <div key={mIdx} className="flex justify-between gap-1 items-start">
                        <span className="min-w-0 break-words">+ {m.name}</span>
                        {m.pricePaise > 0 && <span className="shrink-0">{formatINR(m.pricePaise)}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Totals */}
          <div className="py-1.5 border-b border-dashed border-black text-[11px] space-y-1">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>{formatINR(activeReceipt.subtotalPaise)}</span>
            </div>
            {activeReceipt.discountPaise > 0 && (
              <div className="flex justify-between text-black">
                <span>Discount</span>
                <span>-{formatINR(activeReceipt.discountPaise)}</span>
              </div>
            )}
            {activeReceipt.cgstPaise > 0 && (
              <div className="flex justify-between text-[11px]">
                <span>CGST ({formatTaxRateLabel(activeReceipt.cgstBps ?? taxRates.cgstBps)})</span>
                <span>{formatINR(activeReceipt.cgstPaise)}</span>
              </div>
            )}
            {activeReceipt.sgstPaise > 0 && (
              <div className="flex justify-between text-[11px]">
                <span>SGST ({formatTaxRateLabel(activeReceipt.sgstBps ?? taxRates.sgstBps)})</span>
                <span>{formatINR(activeReceipt.sgstPaise)}</span>
              </div>
            )}
            {(activeReceipt.otherTaxPaise ?? 0) > 0 && (
              <div className="flex justify-between text-[11px]">
                <span>Other Tax ({formatTaxRateLabel(activeReceipt.otherTaxBps ?? taxRates.otherTaxBps)})</span>
                <span>{formatINR(activeReceipt.otherTaxPaise ?? 0)}</span>
              </div>
            )}
            <div className="flex justify-between font-bold text-xs pt-1 border-t border-dashed border-black">
              <span>NET PAYABLE</span>
              <span>{formatINR(activeReceipt.totalPaise)}</span>
            </div>
          </div>

          {/* Payment Aware Section */}
          <div className="pt-2 text-center text-[11px] space-y-0.5">
            {activeReceipt.payments && activeReceipt.payments.length > 1 ? (
              <>
                <div className="font-semibold">
                  PAYMENT: {activeReceipt.payments.map((p) => `${p.method.toUpperCase()} ${formatINR(p.amountPaise)}`).join(" + ")}
                </div>
                <div className="font-bold">STATUS: PAID</div>
              </>
            ) : activeReceipt.paidPaise === 0 || activeReceipt.paymentStatus === "UNPAID" ? (
              <>
                <div className="font-semibold">PAYMENT: UNPAID</div>
                <div className="font-bold">BALANCE DUE: {formatINR(activeReceipt.balanceDuePaise ?? activeReceipt.totalPaise)}</div>
              </>
            ) : activeReceipt.balanceDuePaise && activeReceipt.balanceDuePaise > 0 ? (
              <>
                <div className="font-semibold">PAID: {formatINR(activeReceipt.paidPaise ?? 0)}</div>
                <div className="font-bold">BALANCE DUE: {formatINR(activeReceipt.balanceDuePaise)}</div>
              </>
            ) : (
              <>
                <div className="font-semibold">PAYMENT: {activeReceipt.paymentMethod.toUpperCase()}</div>
                <div className="font-bold">STATUS: PAID</div>
              </>
            )}

            {activeReceipt.digitalInvoiceUrl && (
              <div className="my-1 flex justify-center">
                <QRCodeSVG value={activeReceipt.digitalInvoiceUrl} size={72} />
              </div>
            )}
            <div className="font-medium text-[11px] mt-1">Thank you for dining with us!</div>
            <div className="text-[11px] text-muted-foreground">{RECEIPT_POWERED_BY_FOOTER}</div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}
