import { withOptionalRlsTransaction, withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { AggregatorProvider } from "../core/integration-types";
import { SwiggyIntegrationProvider } from "../providers/swiggy/adapter";
import { ZomatoIntegrationProvider } from "../providers/zomato/adapter";
import { AggregatorConnectionService } from "./connection-service";

export class AggregatorStatusSyncService {
  /**
   * Sync KDS order status transition to the aggregator with durable queueing & retries
   */
  public static async syncOrderStatus(params: {
    orderId: string;
    tenantId?: string;
    targetStatus: "ACCEPTED" | "PREPARING" | "READY_FOR_PICKUP" | "DISPATCHED" | "CANCELLED";
    prepTimeMinutes?: number;
    cancelReason?: string;
    rlsContext?: RlsContextParams;
  }) {
    const { orderId, targetStatus, prepTimeMinutes, cancelReason } = params;
    const lookupCtx: RlsContextParams = params.rlsContext ?? {
      tenantId: params.tenantId ?? null,
      accessMode: params.tenantId ? "tenant_member" : "cron_scheduler",
    };

    const prep = await withOptionalRlsTransaction(lookupCtx, async (tx) => {
      const ref = await tx.aggregatorOrderReference.findUnique({
        where: { orderId },
      });
      if (!ref) return null;

      await tx.aggregatorOrderReference.update({
        where: { id: ref.id },
        data: {
          orderStatus: targetStatus,
          cancelReason: cancelReason || ref.cancelReason,
        },
      });

      const syncJob = await tx.aggregatorSyncJob.create({
        data: {
          tenantId: ref.tenantId,
          outletId: ref.outletId,
          provider: ref.provider,
          jobType: "STATUS_SYNC",
          status: "IN_PROGRESS",
          payloadJson: JSON.stringify({
            orderId,
            providerOrderId: ref.providerOrderId,
            providerStoreId: ref.providerStoreId,
            targetStatus,
            prepTimeMinutes: prepTimeMinutes || ref.prepTimeMinutes,
            cancelReason,
          }),
        },
      });

      const conn = await tx.aggregatorConnection.findUnique({
        where: {
          tenantId_provider: {
            tenantId: ref.tenantId,
            provider: ref.provider as AggregatorProvider,
          },
        },
      });
      const creds = AggregatorConnectionService.decryptCredentials(conn?.credentialsEncrypted);

      return { ref, syncJob, creds };
    });

    if (!prep) {
      return { synced: false, isAggregatorOrder: false };
    }

    const { ref, syncJob, creds } = prep;
    const { tenantId, provider, providerStoreId, providerOrderId } = ref;
    const jobRlsCtx: RlsContextParams = params.rlsContext ?? {
      tenantId,
      outletId: ref.outletId,
      accessMode: "tenant_member",
    };

    try {
      const adapter = provider === "SWIGGY" ? new SwiggyIntegrationProvider() : new ZomatoIntegrationProvider();
      const result = await adapter.updateOrderStatus(
        creds,
        providerStoreId,
        providerOrderId,
        targetStatus,
        prepTimeMinutes || ref.prepTimeMinutes,
        cancelReason
      );

      if (result.success) {
        await withOptionalRlsTransaction(jobRlsCtx, (tx) =>
          tx.aggregatorSyncJob.update({
            where: { id: syncJob.id },
            data: {
              status: "SUCCESS",
              responseJson: JSON.stringify(result),
            },
          })
        );

        return {
          synced: true,
          isAggregatorOrder: true,
          provider,
          providerOrderId,
          status: targetStatus,
          jobId: syncJob.id,
        };
      } else {
        throw new Error((result as any).message || (result as any).error || "Provider status update returned unsuccessful response");
      }
    } catch (err: any) {
      console.error(`[AggregatorStatusSync] Status sync failed for order ${orderId}:`, err);

      const retryCount = 1;
      const nextRetryAt = new Date(Date.now() + 30000);

      await withOptionalRlsTransaction(jobRlsCtx, (tx) =>
        tx.aggregatorSyncJob.update({
          where: { id: syncJob.id },
          data: {
            status: "PENDING",
            retryCount,
            nextRetryAt,
            errorLog: err.message || String(err),
          },
        })
      );

      return {
        synced: false,
        queuedForRetry: true,
        isAggregatorOrder: true,
        provider,
        providerOrderId,
        status: targetStatus,
        jobId: syncJob.id,
        error: err.message,
      };
    }
  }

  /**
   * Process pending or retryable sync jobs with tenant-scoped RLS and atomic conditional claims
   */
  public static async processPendingSyncJobs(
    tenantId?: string,
    options?: { rlsContext?: RlsContextParams }
  ) {
    const tenantIds: string[] = tenantId
      ? [tenantId]
      : await withRlsTransaction({ accessMode: "cron_scheduler" }, async (tx) => {
          const rows = await tx.aggregatorSyncJob.findMany({
            where: {
              status: "PENDING",
              OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: new Date() } }],
            },
            select: { tenantId: true },
            distinct: ["tenantId"],
            take: 20,
          });
          return rows.map((r) => r.tenantId);
        });

    const results = [];

    for (const activeTenantId of tenantIds) {
      const tenantCtx: RlsContextParams = options?.rlsContext ?? {
        tenantId: activeTenantId,
        accessMode: tenantId ? "tenant_member" : "cron_system",
      };

      const pendingJobs = await withOptionalRlsTransaction(tenantCtx, (tx) =>
        tx.aggregatorSyncJob.findMany({
          where: {
            tenantId: activeTenantId,
            status: "PENDING",
            OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: new Date() } }],
          },
          take: 20,
        })
      );

      for (const job of pendingJobs) {
        const claimed = await withOptionalRlsTransaction(tenantCtx, async (tx) => {
          const upd = await tx.aggregatorSyncJob.updateMany({
            where: { id: job.id, tenantId: activeTenantId, status: "PENDING" },
            data: { status: "IN_PROGRESS" },
          });
          if (upd.count === 0) return null;
          const conn = await tx.aggregatorConnection.findUnique({
            where: {
              tenantId_provider: {
                tenantId: activeTenantId,
                provider: job.provider as AggregatorProvider,
              },
            },
          });
          return AggregatorConnectionService.decryptCredentials(conn?.credentialsEncrypted);
        });

        if (claimed === null) continue;

        try {
          const payload = JSON.parse(job.payloadJson || "{}");
          const { providerStoreId, providerOrderId, targetStatus, prepTimeMinutes, cancelReason } = payload;

          const adapter = job.provider === "SWIGGY" ? new SwiggyIntegrationProvider() : new ZomatoIntegrationProvider();
          const res = await adapter.updateOrderStatus(
            claimed,
            providerStoreId,
            providerOrderId,
            targetStatus,
            prepTimeMinutes,
            cancelReason
          );

          if (res.success) {
            await withOptionalRlsTransaction(tenantCtx, (tx) =>
              tx.aggregatorSyncJob.update({
                where: { id: job.id },
                data: {
                  status: "SUCCESS",
                  responseJson: JSON.stringify(res),
                },
              })
            );
            results.push({ jobId: job.id, status: "SUCCESS" });
          } else {
            throw new Error((res as any).message || (res as any).error || "Provider returned error status");
          }
        } catch (err: any) {
          const newRetryCount = job.retryCount + 1;
          if (newRetryCount >= 3) {
            await withOptionalRlsTransaction(tenantCtx, async (tx) => {
              await tx.aggregatorSyncJob.update({
                where: { id: job.id },
                data: {
                  status: "FAILED",
                  retryCount: newRetryCount,
                  errorLog: err.message,
                },
              });

              await tx.aggregatorExceptionQueue.create({
                data: {
                  tenantId: activeTenantId,
                  outletId: job.outletId,
                  provider: job.provider,
                  errorType: "STATUS_SYNC_FAILED",
                  reason: `Status sync failed after 3 attempts: ${err.message}`,
                  payloadJson: job.payloadJson || "{}",
                },
              }).catch(() => null);
            });

            results.push({ jobId: job.id, status: "DEAD_LETTERED", error: err.message });
          } else {
            const backoffMs = Math.pow(2, newRetryCount) * 30000;
            await withOptionalRlsTransaction(tenantCtx, (tx) =>
              tx.aggregatorSyncJob.update({
                where: { id: job.id },
                data: {
                  status: "PENDING",
                  retryCount: newRetryCount,
                  nextRetryAt: new Date(Date.now() + backoffMs),
                  errorLog: err.message,
                },
              })
            );
            results.push({ jobId: job.id, status: "RETRY_SCHEDULED", nextRetryInMs: backoffMs });
          }
        }
      }
    }

    return { processed: results.length, details: results };
  }

  /**
   * Manually retry a specific sync job
   */
  public static async retryJob(
    jobId: string,
    tenantId?: string,
    options?: { rlsContext?: RlsContextParams }
  ) {
    const rlsCtx: RlsContextParams = options?.rlsContext ?? {
      tenantId: tenantId ?? null,
      accessMode: "tenant_member",
    };

    const { job, creds } = await withOptionalRlsTransaction(rlsCtx, async (tx) => {
      const job = await tx.aggregatorSyncJob.findFirst({
        where: {
          id: jobId,
          ...(tenantId ? { tenantId } : {}),
        },
      });
      if (!job) throw new Error("Sync job not found");

      const conn = await tx.aggregatorConnection.findUnique({
        where: {
          tenantId_provider: {
            tenantId: job.tenantId,
            provider: job.provider as AggregatorProvider,
          },
        },
      });
      const creds = AggregatorConnectionService.decryptCredentials(conn?.credentialsEncrypted);
      return { job, creds };
    });

    const payload = JSON.parse(job.payloadJson || "{}");
    const { providerStoreId, providerOrderId, targetStatus, prepTimeMinutes, cancelReason } = payload;

    const adapter = job.provider === "SWIGGY" ? new SwiggyIntegrationProvider() : new ZomatoIntegrationProvider();
    const res = await adapter.updateOrderStatus(
      creds,
      providerStoreId,
      providerOrderId,
      targetStatus,
      prepTimeMinutes,
      cancelReason
    );

    if (res.success) {
      await withOptionalRlsTransaction(rlsCtx, (tx) =>
        tx.aggregatorSyncJob.update({
          where: { id: job.id },
          data: {
            status: "SUCCESS",
            responseJson: JSON.stringify(res),
            errorLog: null,
          },
        })
      );
      return { success: true, status: "SUCCESS" };
    } else {
      await withOptionalRlsTransaction(rlsCtx, (tx) =>
        tx.aggregatorSyncJob.update({
          where: { id: job.id },
          data: {
            retryCount: job.retryCount + 1,
            errorLog: (res as any).message || (res as any).error || "Manual retry failed",
          },
        })
      );
      return { success: false, error: (res as any).message || (res as any).error || "Manual retry failed" };
    }
  }
}
