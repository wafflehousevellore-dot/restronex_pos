import { runAfterResponse } from "./after-response";
import { generateAndPersistInvoicePdf } from "./invoice-storage";
import { ensureInvoiceRecord } from "./order-settlement";
import { withRlsTransaction } from "./rls-context";
import { queueAndDispatchBillPrintJob } from "./thermal-printer";
import { queueAndSendWhatsAppInvoice } from "./whatsapp-invoice";

/**
 * Prints, stores and sends the bill of an order that was just paid online. The payer may be a guest or
 * a payment provider, so this runs as the system for that restaurant, once the reply has been sent.
 */
export async function sendBillAfterOnlinePayment(
  order: { id: string; tenantId: string; outletId: string },
  baseUrl: string
): Promise<void> {
  const rlsContext = { tenantId: order.tenantId, outletId: order.outletId, accessMode: "cron_system" as const };
  await runAfterResponse("bill after online payment", async () => {
    // A QR order has no invoice until it is paid, and everything below needs one
    const paid = await withRlsTransaction(rlsContext, async (tx) => {
      const row = await tx.order.findUniqueOrThrow({ where: { id: order.id } });
      await ensureInvoiceRecord(tx, row);
      return row;
    });
    const steps: [string, () => Promise<unknown>][] = [
      ["print", () => queueAndDispatchBillPrintJob(order.id, { baseUrl, rlsContext })],
      ["PDF", () => generateAndPersistInvoicePdf(order.id, baseUrl, { rlsContext })],
    ];
    if (paid.customerPhone) {
      steps.push(["WhatsApp", () => queueAndSendWhatsAppInvoice(order.id, { baseUrl, rlsContext })]);
    }
    for (const [name, run] of steps) {
      await run().catch((err) => console.error(`[Bill after online payment] ${name} failed:`, err));
    }
  });
}
