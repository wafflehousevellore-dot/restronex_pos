import { getCachedJson, setCachedJson } from "./storage";
import type { RestroNexApiClient } from "./api-client";

export type OfflineMutationKind = "INVENTORY_ADJUST" | "BULK_SALE_DRAFT" | "ORDER_STATUS";

export interface OfflineQueueItem {
  id: string;
  idempotencyKey: string;
  kind: OfflineMutationKind;
  endpoint: string;
  method: "POST" | "PATCH";
  tenantId?: string | null;
  payload: Record<string, unknown>;
  status: "pending" | "syncing" | "failed";
  errorMessage?: string;
  createdAt: string;
  attempts: number;
}

const QUEUE_KEY = "restronex_offline_queue_v1";

export function generateIdempotencyKey(prefix = "mob"): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

let queueLock: Promise<void> = Promise.resolve();

function withQueueLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = queueLock.then(fn, fn);
  queueLock = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function getOfflineQueue(): Promise<OfflineQueueItem[]> {
  return (await getCachedJson<OfflineQueueItem[]>(QUEUE_KEY)) ?? [];
}

export function enqueueOfflineMutation(
  item: Omit<OfflineQueueItem, "id" | "status" | "createdAt" | "attempts">
): Promise<OfflineQueueItem[]> {
  return withQueueLock(async () => {
    const queue = await getOfflineQueue();
    const existing = queue.find((q) => q.idempotencyKey === item.idempotencyKey);
    if (existing) return queue;

    const next: OfflineQueueItem[] = [
      ...queue,
      {
        ...item,
        id: generateIdempotencyKey("q"),
        status: "pending",
        createdAt: new Date().toISOString(),
        attempts: 0,
      },
    ];
    await setCachedJson(QUEUE_KEY, next);
    return next;
  });
}

export function removeOfflineMutation(id: string): Promise<OfflineQueueItem[]> {
  return withQueueLock(async () => {
    const queue = await getOfflineQueue();
    const next = queue.filter((q) => q.id !== id);
    await setCachedJson(QUEUE_KEY, next);
    return next;
  });
}

export function syncOfflineQueue(
  client: RestroNexApiClient
): Promise<{ synced: number; failed: number; remaining: OfflineQueueItem[] }> {
  return withQueueLock(async () => {
    const queue = await getOfflineQueue();
    if (queue.length === 0) return { synced: 0, failed: 0, remaining: [] };

    let synced = 0;
    let failed = 0;
    const remaining: OfflineQueueItem[] = [];

    for (const item of queue) {
      try {
        await client.request(item.endpoint, {
          method: item.method,
          body: { ...item.payload, idempotencyKey: item.idempotencyKey },
          idempotencyKey: item.idempotencyKey,
          headers: item.tenantId ? { "x-tenant-id": item.tenantId } : undefined,
        });
        synced++;
      } catch (err: any) {
        const status = typeof err?.status === "number" ? err.status : 0;
        const isPermanentClientError = status >= 400 && status < 500 && status !== 408 && status !== 429;
        failed++;
        if (!isPermanentClientError && item.attempts < 5) {
          remaining.push({
            ...item,
            status: "failed",
            attempts: item.attempts + 1,
            errorMessage: err?.message || "Sync failed",
          });
        }
      }
    }

    await setCachedJson(QUEUE_KEY, remaining);
    return { synced, failed, remaining };
  });
}
