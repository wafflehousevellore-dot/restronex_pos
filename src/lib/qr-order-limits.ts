import { z } from "zod";

/** Anyone holding a table's QR link can post an order, so what one order may contain is bounded. */
export const QR_MAX_PER_DISH = 50;
export const QR_MAX_DISHES = 200;
export const QR_MAX_BODY_BYTES = 64 * 1024;

const text = (max: number, what: string) =>
  z.string({ error: `${what} must be text` }).trim().max(max, `${what} is too long (at most ${max} characters)`).nullish();

export const qrOrderSchema = z.object({
  items: z
    .array(
      z.looseObject({
        menuItemId: z.string({ error: "Choose a dish from the menu" }).min(1).max(100),
        quantity: z
          .number({ error: "Quantity must be a number" })
          .int("Quantity must be a whole number")
          .min(1, "Quantity must be at least 1")
          .max(QR_MAX_PER_DISH, `At most ${QR_MAX_PER_DISH} of one dish can be ordered here. Please ask the staff for more.`),
        variantName: text(100, "Variant"),
        notes: text(200, "The note for a dish"),
        selectedAddons: z.array(z.any()).max(50, "Too many add-ons").nullish(),
        modifiers: z.array(z.any()).max(50, "Too many add-ons").nullish(),
      }),
      { error: "Cart is empty" }
    )
    .min(1, "Cart is empty")
    .refine((items) => items.reduce((sum, it) => sum + it.quantity, 0) <= QR_MAX_DISHES, {
      message: `At most ${QR_MAX_DISHES} dishes can be ordered at once here. Please ask the staff for more.`,
    }),
  customerName: text(80, "Name"),
  customerPhone: text(20, "Phone number"),
  notes: text(500, "The note"),
  whatsappConsent: z.boolean().nullish(),
  idempotencyKey: text(100, "Order key"),
});
