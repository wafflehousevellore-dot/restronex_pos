import { z } from "zod";

export const pendingRegistrationInputSchema = z.object({
  businessName: z.string().min(2, "Business name is required"),
  ownerName: z.string().min(2, "Owner name is required"),
  email: z.string().email("Valid email is required"),
  phone: z.string().min(10, "Valid phone number is required"),
  restaurantType: z.string().default("Restaurant"),
  planSlug: z.enum(["starter", "growth", "business"]).default("starter"),
  billingCycle: z.enum(["MONTHLY", "ANNUAL"]).default("MONTHLY"),
});

export const stockAdjustmentInputSchema = z.object({
  itemId: z.string().min(1, "Inventory item is required"),
  action: z.enum([
    "RESTOCK",
    "SUPPLIER_DELIVERY",
    "CUSTOMER_RETURN",
    "WASTE",
    "DAMAGE",
    "EXPIRY",
    "ADJUST",
    "TRANSFER",
  ]),
  quantity: z.number().nonnegative("Quantity cannot be negative"),
  notes: z.string().min(2, "Audit reason / notes are required"),
  targetOutletId: z.string().optional(),
});

export const bulkSaleLineInputSchema = z.object({
  inventoryItemId: z.string().min(1),
  quantity: z.number().positive("Quantity must be greater than 0"),
  sellingUnit: z.string().min(1),
  unitPricePaise: z.number().int().nonnegative(),
  discountPaise: z.number().int().nonnegative().optional().default(0),
  taxRateBps: z.number().int().nonnegative().optional().default(0),
});

export const createBulkSaleInputSchema = z.object({
  outletId: z
    .string()
    .min(1, "Please select an authorized outlet")
    .refine((v) => v !== "ALL", "Please select a specific outlet (not ALL)"),
  idempotencyKey: z.string().min(8),
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  customerGstin: z.string().optional(),
  customerAddress: z.string().optional(),
  paymentMethod: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER", "CREDIT"]).default("CASH"),
  paymentStatus: z.enum(["PAID", "PARTIAL", "PENDING"]).default("PAID"),
  notes: z.string().optional(),
  isDraft: z.boolean().optional().default(false),
  items: z.array(bulkSaleLineInputSchema).min(1, "Add at least one item"),
});

export type PendingRegistrationInput = z.infer<typeof pendingRegistrationInputSchema>;
export type StockAdjustmentInput = z.infer<typeof stockAdjustmentInputSchema>;
export type CreateBulkSaleInput = z.infer<typeof createBulkSaleInputSchema>;
