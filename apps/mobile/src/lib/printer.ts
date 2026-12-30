import { Share } from "react-native";
import { formatMoney } from "@/theme/tokens";

export interface PrintableReceiptData {
  restaurantName: string;
  outletName?: string | null;
  gstin?: string | null;
  fssai?: string | null;
  footerText?: string | null;
  invoiceNumber: string;
  date: string;
  items: Array<{ name: string; quantity: number; unitPricePaise: number; totalPaise: number }>;
  subtotalPaise: number;
  taxPaise: number;
  discountPaise: number;
  totalPaise: number;
  paymentMethod: string;
  paymentStatus: string;
}

export function buildThermalTextReceipt(data: PrintableReceiptData): string {
  const lines = [
    data.restaurantName.toUpperCase(),
    ...(data.outletName ? [data.outletName] : []),
    ...(data.gstin ? [`GSTIN: ${data.gstin}`] : []),
    ...(data.fssai ? [`FSSAI: ${data.fssai}`] : []),
    `Invoice: ${data.invoiceNumber}`,
    `Date: ${data.date}`,
    "--------------------------------",
    ...data.items.map(
      (it) =>
        `${it.name} x${it.quantity}  ${formatMoney(it.totalPaise)}`
    ),
    "--------------------------------",
    `Subtotal: ${formatMoney(data.subtotalPaise)}`,
    ...(data.discountPaise > 0 ? [`Discount: -${formatMoney(data.discountPaise)}`] : []),
    `Tax: ${formatMoney(data.taxPaise)}`,
    `TOTAL: ${formatMoney(data.totalPaise)}`,
    `Payment: ${data.paymentMethod} (${data.paymentStatus})`,
    data.footerText?.trim() || "Thank you for your business!",
  ];
  return lines.join("\n");
}

export async function shareReceiptText(data: PrintableReceiptData): Promise<void> {
  const message = buildThermalTextReceipt(data);
  await Share.share({ message, title: `Invoice ${data.invoiceNumber}` });
}
