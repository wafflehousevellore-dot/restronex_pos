import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";

export type BtDeviceType = "CLASSIC" | "LE" | "DUAL" | "UNKNOWN";
export interface BtDevice {
  name: string;
  address: string;
  type: BtDeviceType;
  bondState: "BONDED" | "BONDING" | "NONE";
  majorDeviceClass: number;
  deviceClass: number;
}
export interface BtWriteResult {
  bytesWritten: number;
  /** ESC/POS DLE EOT 4 reply, or null when the printer did not answer in time. */
  statusByte: number | null;
}
interface Subscription {
  remove(): void;
}

interface NativeBtPrinter {
  isSupported(): boolean;
  isEnabled(): boolean;
  getBondedDevices(): BtDevice[];
  startDiscovery(): boolean;
  cancelDiscovery(): boolean;
  pair(address: string): boolean;
  connect(address: string, timeoutMs: number): Promise<BtDevice>;
  isConnected(): boolean;
  connectedAddress(): string | null;
  disconnect(): Promise<boolean>;
  /** chunkPauseMs: 0 = full speed (RFCOMM flow control); >0 = compatibility pacing per 512-byte chunk. */
  write(base64: string, statusTimeoutMs: number, writeTimeoutMs: number, chunkPauseMs: number): Promise<BtWriteResult>;
  addListener(event: "onDeviceFound" | "onBondStateChanged", cb: (d: BtDevice) => void): Subscription;
  addListener(event: "onDiscoveryFinished", cb: () => void): Subscription;
  addListener(event: "onDisconnected", cb: (e: { address: string }) => void): Subscription;
}

/** null on iOS, web and Expo Go: Bluetooth Classic printing needs the Android build. */
export const BtPrinterNative: NativeBtPrinter | null =
  Platform.OS === "android" ? requireOptionalNativeModule<NativeBtPrinter>("RestronexBtPrinter") : null;
