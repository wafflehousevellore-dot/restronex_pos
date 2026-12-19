import { PermissionsAndroid, Platform } from "react-native";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { BtPrinterNative, type BtDevice } from "../../modules/restronex-bt-printer";
import { getCachedJson, setCachedJson } from "./storage";
import { interpretPaperStatus, type MobilePrintStatus } from "./escpos-status";

const REMEMBERED_KEY = "restronex_bt_printer";
const STATUS_TIMEOUT_MS = 1500;

export interface RememberedPrinter {
  name: string;
  address: string;
}

export function isBluetoothPrintingAvailable(): boolean {
  return Boolean(BtPrinterNative?.isSupported());
}

/** Requests exactly the runtime permissions Classic discovery + connect need on this Android version. */
export async function requestBluetoothPermissions(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  const sdk = typeof Platform.Version === "number" ? Platform.Version : parseInt(String(Platform.Version), 10);
  const wanted =
    sdk >= 31
      ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const res = await PermissionsAndroid.requestMultiple(wanted);
  return wanted.every((p) => res[p] === PermissionsAndroid.RESULTS.GRANTED);
}

/** True when the runtime permissions are already granted (no prompt). */
export async function hasBluetoothPermissions(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  const sdk = typeof Platform.Version === "number" ? Platform.Version : parseInt(String(Platform.Version), 10);
  const wanted =
    sdk >= 31
      ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const checks = await Promise.all(wanted.map((p) => PermissionsAndroid.check(p)));
  return checks.every(Boolean);
}

export async function getRememberedPrinter(): Promise<RememberedPrinter | null> {
  return getCachedJson<RememberedPrinter>(REMEMBERED_KEY);
}

export async function rememberPrinter(p: RememberedPrinter | null): Promise<void> {
  await setCachedJson(REMEMBERED_KEY, p);
}

export function listBondedPrinters(): BtDevice[] {
  if (!BtPrinterNative) return [];
  return BtPrinterNative.getBondedDevices();
}

/** Connects to the remembered printer if not already connected. Returns false when none/unreachable. */
export async function ensureConnected(): Promise<{ ok: boolean; error?: string }> {
  if (!BtPrinterNative) return { ok: false, error: "Bluetooth printing needs the RestroNex Android app." };
  const remembered = await getRememberedPrinter();
  if (!remembered) return { ok: false, error: "No Bluetooth printer selected. Open Printers to connect one." };
  if (BtPrinterNative.isConnected() && BtPrinterNative.connectedAddress() === remembered.address) return { ok: true };
  try {
    await BtPrinterNative.connect(remembered.address);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.message || "Could not connect to the printer." };
  }
}

export interface MobilePrintResult {
  status: MobilePrintStatus;
  message: string;
  jobId?: string | null;
}

interface ApiLike {
  post<T>(path: string, body?: unknown, idempotencyKey?: string): Promise<T>;
}

/**
 * Prints a server print job over Bluetooth Classic and ACKs the honest result to the server.
 * The server builds the ESC/POS bytes (58/80 mm) and de-duplicates retries for the same order,
 * so pressing Print again never creates a second order, invoice or print job.
 */
export async function printServerJobViaBluetooth(
  api: ApiLike,
  request: { orderId: string; paperWidth?: "58mm" | "80mm" } | { printerId: string; paperWidth?: "58mm" | "80mm" }
): Promise<MobilePrintResult> {
  // paperWidth is only sent when the caller knows it; otherwise the server uses the printer's own width.
  const width = request.paperWidth ? { paperWidth: request.paperWidth } : {};
  const body =
    "orderId" in request
      ? { orderId: request.orderId, jobType: "BILL", ...width }
      : { printerId: request.printerId, jobType: "TEST", ...width };
  const job = await api.post<any>(API_ENDPOINTS.printJobs, body);
  const jobId: string | null = job?.jobId ?? null;

  const ack = async (status: MobilePrintStatus, error?: string) => {
    if (!jobId) return;
    try {
      await api.post(`${API_ENDPOINTS.printJobs}/${encodeURIComponent(jobId)}/ack`, {
        status,
        lastError: error ?? null,
      });
    } catch {
      // the server keeps the job QUEUED; retry later
    }
  };

  // Only jobs for a Bluetooth printer that the server hands back for client dispatch are ours.
  // Network/bridge printers are printed by the server; sending here too would double-print.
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
    const res = await BtPrinterNative!.write(job.escPosBase64, STATUS_TIMEOUT_MS);
    const verdict = interpretPaperStatus(res.statusByte);
    await ack(verdict.status, verdict.status === "PRINTED" ? undefined : verdict.message);
    return { status: verdict.status, message: verdict.message, jobId };
  } catch (e: any) {
    const msg = e?.message || "Printing failed.";
    await ack("OFFLINE", msg);
    return { status: "OFFLINE", message: msg, jobId };
  }
}
