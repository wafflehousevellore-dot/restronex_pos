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

export type SyncTransportMode = "sse_live" | "polling_fallback" | "offline";

export interface SyncSnapshot {
  lastSyncedAt: string | null;
  isSyncing: boolean;
  syncCount: number;
  lastReason: SyncReason | null;
  transportMode: SyncTransportMode;
  lastLatencyMs: number | null;
}

export interface ParsedSseEvent {
  event: string;
  data: any;
  id?: string;
}

const MAX_SEEN_EVENTS = 250;

export function parseSseChunk(rawChunk: string): { events: ParsedSseEvent[]; remainder: string } {
  const normalized = rawChunk.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const remainder = blocks.pop() ?? "";
  const events: ParsedSseEvent[] = [];

  for (const block of blocks) {
    if (!block.trim() || block.startsWith(":")) continue;
    let eventName = "message";
    let eventId: string | undefined;
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("id:")) eventId = line.slice(3).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length === 0) continue;
    const rawData = dataLines.join("\n");
    let parsed: any = rawData;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      // keep raw string
    }
    events.push({ event: eventName, data: parsed, id: eventId });
  }

  return { events, remainder };
}

/**
 * Coordinates cross-platform cache invalidation, SSE stream events,
 * duplicate event protection, and fallback reconciliation.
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
    transportMode: "polling_fallback",
    lastLatencyMs: null,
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

  setTransportMode(mode: SyncTransportMode) {
    if (this.state.transportMode !== mode) {
      this.state = { ...this.state, transportMode: mode };
      this.emit();
    }
  }

  recordLatency(eventTimestampIso?: string | null): number | null {
    if (!eventTimestampIso) return null;
    const parsed = Date.parse(eventTimestampIso);
    if (Number.isNaN(parsed)) return null;
    const latency = Math.max(0, Date.now() - parsed);
    this.state = { ...this.state, lastLatencyMs: latency };
    this.emit();
    return latency;
  }

  private emit() {
    const snap = this.getSnapshot();
    for (const l of this.listeners) l(snap);
  }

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
    opts?: { force?: boolean; keys?: readonly string[]; eventId?: string; eventTimestamp?: string | null }
  ): Promise<boolean> {
    if (opts?.eventId && !this.markEventIfNew(opts.eventId)) {
      return false;
    }
    if (opts?.eventTimestamp) {
      this.recordLatency(opts.eventTimestamp);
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
        ...this.state,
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

/**
 * Opens an authenticated, tenant/outlet-scoped SSE stream to /api/kds/stream
 * using XMLHttpRequest progressive reads (compatible with React Native Hermes).
 */
export function connectRealtimeSseStream(params: {
  baseUrl: string;
  getToken: () => Promise<string | null>;
  tenantId: string | null;
  outletId: string | null;
  onEvent: (evt: ParsedSseEvent) => void;
  onConnected: () => void;
  onDisconnected: () => void;
}): () => void {
  let closed = false;
  let xhr: XMLHttpRequest | null = null;
  let lastOffset = 0;
  let buffer = "";

  const start = async () => {
    if (closed || typeof XMLHttpRequest === "undefined") {
      params.onDisconnected();
      return;
    }
    const token = await params.getToken().catch(() => null);
    if (!token || closed) {
      params.onDisconnected();
      return;
    }

    const url = `${params.baseUrl.replace(/\/+$/, "")}/api/kds/stream?outletId=${encodeURIComponent(
      params.outletId || ""
    )}`;
    xhr = new XMLHttpRequest();
    xhr.open("GET", url, true);
    xhr.setRequestHeader("Accept", "text/event-stream");
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    if (params.tenantId) {
      xhr.setRequestHeader("x-tenant-id", params.tenantId);
    }

    xhr.onreadystatechange = () => {
      if (!xhr || closed) return;
      if (xhr.readyState === 2 && xhr.status >= 200 && xhr.status < 300) {
        params.onConnected();
      }
      if (xhr.readyState === 4) {
        params.onDisconnected();
      }
    };

    xhr.onprogress = () => {
      if (!xhr || closed) return;
      const text = xhr.responseText || "";
      if (text.length <= lastOffset) return;
      const delta = text.slice(lastOffset);
      lastOffset = text.length;
      buffer += delta;
      const { events, remainder } = parseSseChunk(buffer);
      buffer = remainder;
      for (const evt of events) {
        params.onEvent(evt);
      }
    };

    xhr.onerror = () => {
      if (!closed) params.onDisconnected();
    };

    xhr.send();
  };

  void start();

  return () => {
    closed = true;
    if (xhr) {
      try {
        xhr.abort();
      } catch {
        // ignore
      }
      xhr = null;
    }
  };
}
