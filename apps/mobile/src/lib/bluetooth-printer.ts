import { PermissionsAndroid, Platform } from "react-native";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { BtPrinterNative, type BtDevice } from "../../modules/restronex-bt-printer";
import { getCachedJson, setCachedJson } from "./storage";
import {
  COMPATIBILITY_CHUNK_PAUSE_MS,
  createPrintOrchestrator,
  type ApiLike,
  type MobilePrintResult,
  type PrintRequest,
} from "./print-orchestrator";

export type { MobilePrintResult } from "./print-orchestrator";

const REMEMBERED_KEY = "restronex_bt_printer";

export interface RememberedPrinter {
  name: string;
  address: string;
  /** Slower, paced Bluetooth writes for printers that garble or drop data at full speed. */
  compatibilityMode?: boolean;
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

function orchestrator(api: ApiLike) {
  return createPrintOrchestrator({
    native: BtPrinterNative,
    api,
    printJobsPath: API_ENDPOINTS.printJobs,
    getRememberedAddress: async () => (await getRememberedPrinter())?.address ?? null,
    getChunkPauseMs: async () => ((await getRememberedPrinter())?.compatibilityMode ? COMPATIBILITY_CHUNK_PAUSE_MS : 0),
  });
}

/** Opens the link to the remembered printer ahead of a likely print. Failures surface when printing. */
export function connectRememberedPrinter(): void {
  if (!BtPrinterNative) return;
  void getRememberedPrinter()
    .then((p) => (p ? orchestrator({ post: () => Promise.reject(new Error("connect only")) }).ensureConnected() : null))
    .catch(() => undefined);
}

/**
 * Prints a server print job over Bluetooth Classic and ACKs the honest result to the server.
 * The server builds the ESC/POS bytes (58/80 mm; raster for Tamil) and de-duplicates per order;
 * concurrent taps for the same order share one print. See print-orchestrator.ts for the rules.
 */
export function printServerJobViaBluetooth(api: ApiLike, request: PrintRequest): Promise<MobilePrintResult> {
  return orchestrator(api).print(request);
}
