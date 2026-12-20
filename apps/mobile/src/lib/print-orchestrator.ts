/**
 * Pure Bluetooth print orchestration (no React Native imports) so it can be unit-tested with
 * fake native + API layers. `bluetooth-printer.ts` wires the real ones.
 *
 * Guarantees:
 * - PRINTED only when the native write succeeded AND the printer answered DLE EOT 4 with
 *   paper present. Write OK without a reply -> PRINT_REQUESTED. Paper end -> FAILED.
 *   Any connect / write error or timeout -> OFFLINE.
 * - A second tap while a print for the same order/printer is in flight joins the first
 *   (one native write, one ACK). Server jobs are de-duplicated per order as well.
 * - Reconnect is attempted once, and only BEFORE any byte is written. A failure after the
 *   write started is never retried automatically (it could print a partial duplicate).
 */
import { interpretPaperStatus, type MobilePrintStatus } from "./escpos-status";

export interface NativePrinterLike {
  isConnected(): boolean;
  connectedAddress(): string | null;
  connect(address: string, timeoutMs: number): Promise<unknown>;
  disconnect(): Promise<unknown>;
  write(
    base64: string,
    statusTimeoutMs: number,
    writeTimeoutMs: number,
    chunkPauseMs: number
  ): Promise<{ bytesWritten: number; statusByte: number | null }>;
}

/** Pacing used by "compatibility mode" (the pre-Phase-9 fixed behaviour). */
export const COMPATIBILITY_CHUNK_PAUSE_MS = 20;

export interface ApiLike {
  post<T>(path: string, body?: unknown, idempotencyKey?: string): Promise<T>;
}

export interface MobilePrintResult {
  status: MobilePrintStatus;
  message: string;
  jobId?: string | null;
}

export type PrintRequest = { orderId: string; paperWidth?: "58mm" | "80mm" } | { printerId: string; paperWidth?: "58mm" | "80mm" };

export const CONNECT_TIMEOUT_MS = 8000;
export const STATUS_TIMEOUT_MS = 1500;
/** Generous write budget: cheap SPP printers sustain roughly 5-20 KB/s; raster receipts are larger. */
export function writeTimeoutMs(byteLength: number): number {
  return 10_000 + Math.ceil(byteLength / 4096) * 1000;
}

const inFlight = new Map<string, Promise<MobilePrintResult>>();

export function createPrintOrchestrator(deps: {
  native: NativePrinterLike | null;
  api: ApiLike;
  printJobsPath: string;
  getRememberedAddress: () => Promise<string | null>;
  /** 0 = full speed; COMPATIBILITY_CHUNK_PAUSE_MS when the printer is in compatibility mode. */
  getChunkPauseMs?: () => Promise<number>;
}) {
  const { native, api, printJobsPath } = deps;

  async function ensureConnected(): Promise<{ ok: boolean; error?: string }> {
    if (!native) return { ok: false, error: "Bluetooth printing needs the RestroNex Android app." };
    const address = await deps.getRememberedAddress();
    if (!address) return { ok: false, error: "No Bluetooth printer selected. Open Printers to connect one." };
    if (native.isConnected() && native.connectedAddress() === address) return { ok: true };
    let lastError = "Could not connect to the printer.";
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (attempt > 0) await native.disconnect().catch(() => undefined);
        await native.connect(address, CONNECT_TIMEOUT_MS);
        return { ok: true };
      } catch (e: any) {
        lastError = e?.message || lastError;
      }
    }
    return { ok: false, error: lastError };
  }

  async function run(request: PrintRequest): Promise<MobilePrintResult> {
    const width = request.paperWidth ? { paperWidth: request.paperWidth } : {};
    const body =
      "orderId" in request ? { orderId: request.orderId, jobType: "BILL", ...width } : { printerId: request.printerId, jobType: "TEST", ...width };
    const job = await api.post<any>(printJobsPath, body);
    const jobId: string | null = job?.jobId ?? null;

    const ack = async (status: MobilePrintStatus, error?: string) => {
      if (!jobId) return;
      try {
        await api.post(`${printJobsPath}/${encodeURIComponent(jobId)}/ack`, { status, lastError: error ?? null });
      } catch {
        // server keeps the job queued; it can be retried later
      }
    };

    // Only Bluetooth jobs handed back for client dispatch are ours; never double-print server printers.
    if (job?.printerType !== "BLUETOOTH_THERMAL" || job?.requiresClientDispatch === false) {
      const s = String(job?.status || "QUEUED");
      const known: MobilePrintStatus[] = ["PRINTED", "PRINT_REQUESTED", "OFFLINE", "FAILED"];
      return {
        status: known.includes(s as MobilePrintStatus) ? (s as MobilePrintStatus) : "PRINT_REQUESTED",
        message: job?.message || `Print job ${s} on ${job?.printerType || "the outlet printer"}.`,
        jobId,
      };
    }
    if (!job?.escPosBase64) {
      return { status: "FAILED", message: job?.error || "The server did not return printable data for this job.", jobId };
    }

    const conn = await ensureConnected();
    if (!conn.ok) {
      await ack("OFFLINE", conn.error);
      return { status: "OFFLINE", message: conn.error || "Printer offline.", jobId };
    }

    try {
      const bytes = Math.floor((job.escPosBase64.length * 3) / 4);
      const pauseMs = (await deps.getChunkPauseMs?.().catch(() => 0)) ?? 0;
      const res = await native!.write(job.escPosBase64, STATUS_TIMEOUT_MS, writeTimeoutMs(bytes), pauseMs);
      const verdict = interpretPaperStatus(res.statusByte);
      await ack(verdict.status, verdict.status === "PRINTED" ? undefined : verdict.message);
      return { status: verdict.status, message: verdict.message, jobId };
    } catch (e: any) {
      const msg = e?.message || "Printing failed.";
      await ack("OFFLINE", msg);
      return { status: "OFFLINE", message: `${msg} Check the paper before printing again.`, jobId };
    }
  }

  /** De-duplicated entry point: concurrent requests for the same order/printer share one print. */
  function print(request: PrintRequest): Promise<MobilePrintResult> {
    const key = "orderId" in request ? `order:${request.orderId}` : `test:${request.printerId}`;
    const existing = inFlight.get(key);
    if (existing) return existing;
    const p = run(request).finally(() => inFlight.delete(key));
    inFlight.set(key, p);
    return p;
  }

  return { print, ensureConnected };
}
