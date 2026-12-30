export type OrderStatus =
  | "NEW"
  | "ACCEPTED"
  | "PREPARING"
  | "READY"
  | "SERVED"
  | "COMPLETED"
  | "CANCELLED";

export type ServiceMode = "DINE_IN" | "TAKEAWAY" | "DELIVERY";

export type PaymentMethod = "CASH" | "UPI" | "CARD" | "RAZORPAY" | "PHONEPE";

export type BulkSalePaymentStatus = "PAID" | "PARTIAL" | "PENDING";

export type StockMovementType =
  | "OPENING_STOCK"
  | "PURCHASE"
  | "SUPPLIER_DELIVERY"
  | "CUSTOMER_RETURN"
  | "SALE_CONSUMPTION"
  | "RECIPE_CONSUMPTION"
  | "BULK_SALE"
  | "WASTE"
  | "DAMAGE"
  | "EXPIRY"
  | "AUDIT_ADJUSTMENT"
  | "TRANSFER_OUT"
  | "TRANSFER_IN"
  | "BULK_SALE_REFUND";

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  businessType: string;
  email?: string;
  phone?: string;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  currency: string;
  timeZone: string;
  status: string;
  settings?: {
    receiptHeader?: string | null;
    receiptFooter?: string | null;
    gstNumber?: string | null;
    fssaiNumber?: string | null;
    serviceChargePct?: number;
  } | null;
}

export interface OutletSummary {
  id: string;
  name: string;
  city: string;
  status: string;
}

export interface MembershipSummary {
  id: string;
  tenantId: string;
  role: string;
  outletId: string | null;
  assignedOutletIds: string[];
  tenant: TenantSummary;
}

export interface MobileContextResponse {
  user: {
    id: string;
    email: string;
    name: string;
    avatarUrl?: string | null;
    isPlatformAdmin: boolean;
  };
  memberships: MembershipSummary[];
  activeTenantId: string | null;
  activeRole: string | null;
  outlets: OutletSummary[];
  entitlements: {
    hasActiveSubscription: boolean;
    planName?: string;
    maxOutlets?: number;
  } | null;
}

export interface MenuVariant {
  id: string;
  name: string;
  pricePaise: number;
}

export interface MenuAddon {
  id: string;
  name: string;
  pricePaise: number;
}

export interface MenuItemDTO {
  id: string;
  categoryId: string;
  name: string;
  sku?: string | null;
  description?: string | null;
  pricePaise: number;
  isVeg: boolean;
  isActive?: boolean;
  isAvailable: boolean;
  isSoldOut?: boolean;
  imageUrl?: string | null;
  variants?: MenuVariant[];
  addons?: MenuAddon[];
}

export interface MenuCategoryDTO {
  id: string;
  name: string;
  slug: string;
}

export interface InventoryItemDTO {
  id: string;
  outletId: string | null;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  category?: string | null;
  unit: string;
  sellingUnit?: string | null;
  currentStock: number;
  lowStockThreshold: number;
  costPerUnitPaise: number;
  sellingPricePaise?: number | null;
  taxRateBps?: number | null;
}

export interface OrderDTO {
  id: string;
  orderNumber: string;
  outletId: string;
  status: OrderStatus;
  serviceMode: ServiceMode;
  subtotalPaise?: number;
  taxPaise?: number;
  discountPaise?: number;
  totalPaise: number;
  paymentMethod?: string | null;
  paymentStatus?: string;
  customerName?: string | null;
  tableNumber?: string | null;
  createdAt: string;
  items?: Array<{
    id: string;
    name: string;
    quantity: number;
    unitPricePaise: number;
    totalPaise: number;
  }>;
}

export interface BulkSaleDTO {
  id: string;
  invoiceNumber: string;
  outletId: string;
  customerName?: string | null;
  customerPhone?: string | null;
  paymentMethod: string;
  paymentStatus: BulkSalePaymentStatus;
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
  createdAt: string;
}

export type AppearanceMode = "LIGHT" | "DARK" | "SYSTEM";
export type AccentPreset = "EMERALD" | "TEAL" | "FOREST" | "AMBER";
export type DensityMode = "COMFORTABLE" | "COMPACT";
export type TextScaleMode = "DEFAULT" | "LARGE";

export interface UserAppearancePreferences {
  mode: AppearanceMode;
  accent: AccentPreset;
  density: DensityMode;
  textScale: TextScaleMode;
  updatedAt: string;
}
