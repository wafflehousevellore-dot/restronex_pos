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
 * - One printer link, one user at a time: connecting and writing are queued, so two receipts
 *   never close each other's connection and each write's timeout starts when its turn comes.
 * - The link is opened while the server prepares the receipt, not after it.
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

type Link = { ok: boolean; error?: string };
let linkQueue: Promise<unknown> = Promise.resolve();
let connecting: Promise<Link> | null = null;

function queued<T>(fn: () => Promise<T>): Promise<T> {
  const turn = linkQueue.then(fn);
  linkQueue = turn.catch(() => undefined);
  return turn;
}

export function createPrintOrchestrator(deps: {
  native: NativePrinterLike | null;
  api: ApiLike;
  printJobsPath: string;
  getRememberedAddress: () => Promise<string | null>;
  /** 0 = full speed; COMPATIBILITY_CHUNK_PAUSE_MS when the printer is in compatibility mode. */
  getChunkPauseMs?: () => Promise<number>;
}) {
  const { native, api, printJobsPath } = deps;

  /** Joins an attempt that is already under way, so waiting receipts do not each time out in turn. */
  function ensureConnected(): Promise<Link> {
    connecting ??= queued(openLink)
      .catch((e: any): Link => ({ ok: false, error: e?.message || "Could not connect to the printer." }))
      .finally(() => {
        connecting = null;
      });
    return connecting;
  }

  async function openLink(): Promise<Link> {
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

  async function run(request: PrintRequest, background: (work: Promise<void>) => void): Promise<MobilePrintResult> {
    const width = request.paperWidth ? { paperWidth: request.paperWidth } : {};
    const body =
      "orderId" in request ? { orderId: request.orderId, jobType: "BILL", ...width } : { printerId: request.printerId, jobType: "TEST", ...width };
    const link = ensureConnected();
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

    const conn = await link;
    if (!conn.ok) {
      await ack("OFFLINE", conn.error);
      return { status: "OFFLINE", message: conn.error || "Printer offline.", jobId };
    }

    try {
      const bytes = Math.floor((job.escPosBase64.length * 3) / 4);
      const pauseMs = (await deps.getChunkPauseMs?.().catch(() => 0)) ?? 0;
      const res = await queued(async () => {
        // The link may have dropped, or the printer been changed, while this receipt waited.
        const still = await openLink();
        if (!still.ok) throw new Error(still.error);
        return native!.write(job.escPosBase64, STATUS_TIMEOUT_MS, writeTimeoutMs(bytes), pauseMs);
      });
      const verdict = interpretPaperStatus(res.statusByte);
      // The paper is out, so do not hold the cashier while the server is told.
      if (verdict.status === "PRINTED") background(ack("PRINTED"));
      else await ack(verdict.status, verdict.message);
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
    // Kept until the server has been told as well: a tap before that would be handed the job again.
    let reported: Promise<void> = Promise.resolve();
    const p = run(request, (work) => {
      reported = work;
    }).finally(() => {
      void reported.finally(() => inFlight.delete(key));
    });
    inFlight.set(key, p);
    return p;
  }

  return { print, ensureConnected };
}
