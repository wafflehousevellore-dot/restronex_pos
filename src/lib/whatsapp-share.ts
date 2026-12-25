import { formatINR } from "./money";
import { validateAndNormalizeWhatsAppPhone } from "./whatsapp-phone";

export interface WhatsAppBillShare {
  phone?: string | null;
  customerName?: string | null;
  restaurantName?: string | null;
  invoiceNumber: string;
  totalPaise: number;
  /** What the customer reads after "Payment:", for example "Paid (CASH)". */
  payment: string;
  publicToken: string;
  origin: string;
}

/**
 * A link that opens WhatsApp with the bill written out, for the cashier to send from the
 * shop's own WhatsApp. Without a usable number, WhatsApp asks which contact to send it to.
 */
export function buildWhatsAppBillLink(bill: WhatsAppBillShare): string {
  const token = encodeURIComponent(bill.publicToken);
  const origin = bill.origin.replace(/\/$/, "");
  const name = bill.customerName?.trim();
  const text = [
    name ? `Hello ${name},` : "Hello,",
    bill.restaurantName?.trim() ? `Thank you for visiting ${bill.restaurantName.trim()}!` : "Thank you for your visit!",
    "",
    `Bill: ${bill.invoiceNumber}`,
    `Amount: ${formatINR(bill.totalPaise)}`,
    `Payment: ${bill.payment}`,
    "",
    `See your bill: ${origin}/invoice/${token}`,
    `PDF: ${origin}/api/invoices/${encodeURIComponent(bill.invoiceNumber)}/pdf?token=${token}`,
  ].join("\n");

  const phone = validateAndNormalizeWhatsAppPhone(bill.phone || "");
  return `https://wa.me/${phone.valid ? phone.waDigits : ""}?text=${encodeURIComponent(text)}`;
}
