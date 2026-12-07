import type { QueryClient } from "@tanstack/react-query";

export const REALTIME_SYNC_QUERY_KEYS = [
  "orders",
  "kds",
  "inventory",
  "menu",
  "menu-manage",
  "printers",
  "print-jobs",
  "reports",
  "finance",
  "dashboard",
  "tables",
  "tokens",
  "customers",
  "staff",
  "audit-logs",
] as const;

export type SyncReason =
  | "initial"
  | "foreground_resume"
  | "network_reconnect"
  | "interval"
  | "manual"
  | "sse_event"
  | "post_mutation";

export interface SyncSnapshot {
  lastSyncedAt: string | null;
  isSyncing: boolean;
  syncCount: number;
  lastReason: SyncReason | null;
}

const MAX_SEEN_EVENTS = 250;

/**
 * Coordinates cross-platform cache invalidation, duplicate event protection,
 * and reconciliation between the web and mobile clients sharing one PostgreSQL backend.
 */
export class CrossPlatformSyncEngine {
  private inFlight = false;
  private lastSyncMs = 0;
  private cooldownMs: number;
  private seenEventIds = new Set<string>();
  private state: SyncSnapshot = {
    lastSyncedAt: null,
    isSyncing: false,
    syncCount: 0,
    lastReason: null,
  };
  private listeners = new Set<(snap: SyncSnapshot) => void>();

  constructor(cooldownMs = 2000) {
    this.cooldownMs = cooldownMs;
  }

  getSnapshot(): SyncSnapshot {
    return { ...this.state };
  }

  subscribe(listener: (snap: SyncSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    const snap = this.getSnapshot();
    for (const l of this.listeners) l(snap);
  }

  /**
   * Duplicate event protection: returns true only the first time an eventId is observed.
   */
  markEventIfNew(eventId: string): boolean {
    const id = eventId.trim();
    if (!id) return true;
    if (this.seenEventIds.has(id)) return false;
    if (this.seenEventIds.size >= MAX_SEEN_EVENTS) {
      const oldest = this.seenEventIds.values().next().value;
      if (oldest) this.seenEventIds.delete(oldest);
    }
    this.seenEventIds.add(id);
    return true;
  }

  async triggerSync(
    queryClient: Pick<QueryClient, "invalidateQueries">,
    reason: SyncReason,
    opts?: { force?: boolean; keys?: readonly string[]; eventId?: string }
  ): Promise<boolean> {
    if (opts?.eventId && !this.markEventIfNew(opts.eventId)) {
      return false;
    }

    const now = Date.now();
    if (this.inFlight) return false;
    if (!opts?.force && now - this.lastSyncMs < this.cooldownMs) {
      return false;
    }

    this.inFlight = true;
    this.state = { ...this.state, isSyncing: true, lastReason: reason };
    this.emit();

    try {
      const keysToSync = opts?.keys ?? REALTIME_SYNC_QUERY_KEYS;
      await Promise.all(
        keysToSync.map((k) => queryClient.invalidateQueries({ queryKey: [k] }))
      );
      this.lastSyncMs = Date.now();
      this.state = {
        lastSyncedAt: new Date(this.lastSyncMs).toISOString(),
        isSyncing: false,
        syncCount: this.state.syncCount + 1,
        lastReason: reason,
      };
      this.emit();
      return true;
    } finally {
      this.inFlight = false;
      if (this.state.isSyncing) {
        this.state = { ...this.state, isSyncing: false };
        this.emit();
      }
    }
  }
}
