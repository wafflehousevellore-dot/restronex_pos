import { withRlsTransaction, type RlsContextParams } from "./rls-context";
import { dispatchWhatsAppQueueItem, type WhatsAppTransport } from "./whatsapp-invoice";
import { dispatchPrintJob, type PrintTransportOverride } from "./thermal-printer";

export async function processDueBackgroundJobs(opts?: {
  tenantId?: string;
  limit?: number;
  rlsContext?: RlsContextParams;
  whatsappTransport?: WhatsAppTransport;
  printTransport?: PrintTransportOverride;
}) {
  const now = new Date();
  const limit = Math.min(Math.max(1, opts?.limit || 25), 100);
  const tenantFilter = opts?.tenantId ? { tenantId: opts.tenantId } : {};

  // Stage A: Discover eligible job IDs and tenant IDs under cron_scheduler (or caller's tenant_member context)
  const discoveryCtx: RlsContextParams = opts?.rlsContext ?? (
    opts?.tenantId
      ? { tenantId: opts.tenantId, accessMode: "cron_system" }
      : { accessMode: "cron_scheduler" }
  );

  const { dueWhatsApp, duePrints } = await withRlsTransaction(
    discoveryCtx,
    async (tx) => {
      const waJobs = await tx.whatsAppMessageQueue.findMany({
        where: {
          ...tenantFilter,
          OR: [
            { status: "QUEUED" },
            {
              status: "FAILED",
              nextRetryAt: { lte: now },
            },
          ],
        },
        select: {
          id: true,
          tenantId: true,
          retryCount: true,
          maxRetries: true,
        },
        orderBy: { createdAt: "asc" },
        take: limit,
      });

      const printJobs = await tx.printJob.findMany({
        where: {
          ...tenantFilter,
          status: { in: ["OFFLINE", "FAILED"] },
          nextRetryAt: { lte: now },
        },
        select: {
          id: true,
          tenantId: true,
          attempts: true,
          maxRetries: true,
        },
        orderBy: { createdAt: "asc" },
        take: limit,
      });

      return { dueWhatsApp: waJobs, duePrints: printJobs };
    }
  );

  // Stage B: Process each job in its own tenant-pinned cron_system (or caller) RLS transaction
  const waResults: { id: string; status: string; error?: string }[] = [];
  for (const job of dueWhatsApp) {
    if (job.retryCount >= job.maxRetries) continue;
    const jobCtx: RlsContextParams = opts?.rlsContext ?? {
      tenantId: job.tenantId,
      accessMode: "cron_system",
    };
    const res = await dispatchWhatsAppQueueItem(job.id, opts?.whatsappTransport, {
      rlsContext: jobCtx,
    });
    waResults.push({ id: job.id, status: res.status, error: res.error });
  }

  const printResults: { id: string; status: string; error?: string }[] = [];
  for (const pj of duePrints) {
    if (pj.attempts >= pj.maxRetries) continue;
    const jobCtx: RlsContextParams = opts?.rlsContext ?? {
      tenantId: pj.tenantId,
      accessMode: "cron_system",
    };
    const res = await dispatchPrintJob(pj.id, opts?.printTransport, {
      rlsContext: jobCtx,
    });
    printResults.push({ id: pj.id, status: res.status, error: res.error });
  }

  return {
    processedAt: now.toISOString(),
    whatsappProcessed: waResults.length,
    whatsappResults: waResults,
    printProcessed: printResults.length,
    printResults,
  };
}
