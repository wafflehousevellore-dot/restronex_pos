import React, { useCallback, useEffect, useState } from "react";
import { Switch, Text, View } from "react-native";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Badge, Button, Card } from "@/components/ui";
import { BtPrinterNative, type BtDevice } from "../../modules/restronex-bt-printer";
import { CONNECT_TIMEOUT_MS } from "@/lib/print-orchestrator";
import {
  getRememberedPrinter,
  hasBluetoothPermissions,
  isBluetoothPrintingAvailable,
  printServerJobViaBluetooth,
  rememberPrinter,
  requestBluetoothPermissions,
  type RememberedPrinter,
} from "@/lib/bluetooth-printer";

interface Props {
  api: { get<T>(p: string): Promise<T>; post<T>(p: string, b?: unknown): Promise<T> };
  outletId: string | null | undefined;
  serverPrinters: any[];
  canEdit: boolean;
  showToast: (m: string, tone?: "error") => void;
  onPrintersChanged: () => void;
}

/** Phone-attached Bluetooth Classic (SPP) receipt printer: permissions, scan, pair, connect, test. */
export function BluetoothPrinterPanel({ api, outletId, serverPrinters, canEdit, showToast, onPrintersChanged }: Props) {
  const c = useThemeColors();
  const [permitted, setPermitted] = useState(false);
  const [paired, setPaired] = useState<BtDevice[]>([]);
  const [found, setFound] = useState<BtDevice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [remembered, setRemembered] = useState<RememberedPrinter | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastResult, setLastResult] = useState<string | null>(null);
  const [pairing, setPairing] = useState<string | null>(null);

  const available = isBluetoothPrintingAvailable();
  const enabled = Boolean(BtPrinterNative?.isEnabled());

  const refresh = useCallback(() => {
    if (!BtPrinterNative || !permitted) return;
    try {
      setPaired(BtPrinterNative.getBondedDevices());
      setConnected(BtPrinterNative.isConnected());
    } catch (e: any) {
      showToast(e?.message || "Could not read paired devices", "error");
    }
  }, [permitted, showToast]);

  useEffect(() => {
    void getRememberedPrinter().then(setRemembered);
    void hasBluetoothPermissions().then(setPermitted);
  }, []);
  useEffect(refresh, [refresh]);

  useEffect(() => {
    if (!BtPrinterNative) return;
    const subs = [
      BtPrinterNative.addListener("onDeviceFound", (d: BtDevice) =>
        setFound((prev) => (prev.some((p) => p.address === d.address) ? prev : [...prev, d]))
      ),
      BtPrinterNative.addListener("onDiscoveryFinished", () => setScanning(false)),
      BtPrinterNative.addListener("onBondStateChanged", (d: BtDevice) => {
        refresh();
        setPairing((cur) => {
          if (cur !== d.address) return cur;
          if (d.bondState === "BONDED") {
            showToast(`Paired with ${d.name || d.address}. Tap Use to connect.`);
            return null;
          }
          if (d.bondState === "NONE") {
            showToast("Pairing failed or was cancelled. Check the printer's PIN (on its self-test slip) and try again.", "error");
            return null;
          }
          return cur;
        });
      }),
      BtPrinterNative.addListener("onDisconnected", () => {
        setConnected(false);
        showToast("Printer disconnected. It will reconnect on the next print.", "error");
      }),
    ];
    return () => {
      subs.forEach((s) => s.remove());
      try {
        BtPrinterNative?.cancelDiscovery();
      } catch {
        // ignore
      }
    };
  }, [refresh, showToast]);

  if (!available) {
    return (
      <Card style={{ gap: 4 }}>
        <Text style={{ color: c.textPrimary, fontWeight: "800", fontSize: 15 }}>Bluetooth printer (this phone)</Text>
        <Text style={{ color: c.textSecondary, fontSize: 12 }}>
          Not available here. Bluetooth receipt printing needs the RestroNex Android app on a phone with Bluetooth.
        </Text>
      </Card>
    );
  }

  const grant = async () => {
    const ok = await requestBluetoothPermissions();
    setPermitted(ok);
    if (!ok) showToast("Bluetooth permission is required to find and use the printer", "error");
  };

  const scan = () => {
    try {
      setFound([]);
      setScanning(Boolean(BtPrinterNative!.startDiscovery()));
    } catch (e: any) {
      showToast(e?.message || "Scan failed", "error");
    }
  };

  const pair = (d: BtDevice) => {
    try {
      // Android shows its own pairing dialog (enter the printer's PIN there); the outcome arrives as a bond event.
      if (BtPrinterNative!.pair(d.address)) setPairing(d.address);
      else showToast("Android refused to start pairing. Turn the printer off and on, then try again.", "error");
    } catch (e: any) {
      showToast(e?.message || "Pairing failed", "error");
    }
  };

  /** Connect, remember on this phone, and make sure the outlet has a matching Bluetooth printer record. */
  const selectDevice = async (d: BtDevice) => {
    setBusy(d.address);
    try {
      await BtPrinterNative!.connect(d.address, CONNECT_TIMEOUT_MS);
      const p: RememberedPrinter = {
        name: d.name || d.address,
        address: d.address,
        // keep the compatibility choice when re-selecting the same printer
        compatibilityMode: remembered?.address === d.address ? remembered.compatibilityMode : undefined,
      };
      await rememberPrinter(p);
      setRemembered(p);
      setConnected(true);
      const exists = serverPrinters.some(
        (sp) => sp.type === "BLUETOOTH_THERMAL" && String(sp.connectionString || "").toUpperCase() === d.address.toUpperCase()
      );
      if (!exists && canEdit && outletId) {
        await api.post(API_ENDPOINTS.printers, {
          outletId,
          name: d.name || "Bluetooth printer",
          type: "BLUETOOTH_THERMAL",
          paperWidth: "58mm",
          connectionString: d.address,
          station: "BILLING",
        });
        onPrintersChanged();
      }
      showToast(`Connected to ${p.name}`);
    } catch (e: any) {
      setConnected(false);
      showToast(e?.message || "Could not connect", "error");
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    await BtPrinterNative!.disconnect();
    setConnected(false);
  };

  const testPrint = async () => {
    const rec = serverPrinters.find(
      (sp) => sp.type === "BLUETOOTH_THERMAL" && String(sp.connectionString || "").toUpperCase() === (remembered?.address || "").toUpperCase()
    );
    if (!rec) {
      showToast("Save this printer for the outlet first (needs an owner or manager).", "error");
      return;
    }
    setBusy("test");
    try {
      const r = await printServerJobViaBluetooth(api, { printerId: rec.id, paperWidth: rec.paperWidth || "58mm" });
      setLastResult(`${r.status}: ${r.message}`);
      showToast(`${r.status}: ${r.message}`, r.status === "PRINTED" ? undefined : "error");
      onPrintersChanged();
    } catch (e: any) {
      setLastResult(`FAILED: ${e?.message || "Test print failed"}`);
      showToast(e?.message || "Test print failed", "error");
    } finally {
      setBusy(null);
    }
  };

  const deviceRow = (d: BtDevice) => (
    <View
      key={d.address}
      style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: c.border }}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.textPrimary, fontWeight: "700", fontSize: 14 }}>{d.name || "(no name)"}</Text>
        <Text style={{ color: c.textSecondary, fontSize: 11 }}>
          {d.address} · {d.type} · {d.bondState === "BONDED" ? "paired" : d.bondState.toLowerCase()}
        </Text>
      </View>
      {d.bondState === "BONDED" ? (
        <Button title={remembered?.address === d.address && connected ? "In use" : "Use"} variant="secondary" loading={busy === d.address} onPress={() => void selectDevice(d)} />
      ) : (
        <Button title={pairing === d.address ? "Pairing…" : "Pair"} variant="secondary" disabled={pairing === d.address} onPress={() => pair(d)} />
      )}
    </View>
  );

  return (
    <Card style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: c.textPrimary, fontWeight: "800", fontSize: 15 }}>Bluetooth printer (this phone)</Text>
        <Badge label={!enabled ? "BLUETOOTH OFF" : connected ? "CONNECTED" : "NOT CONNECTED"} tone={connected ? "success" : "warning"} />
      </View>
      <Text style={{ color: c.textSecondary, fontSize: 12 }}>
        For 58 mm Bluetooth Classic (SPP) printers such as EC58B. Pair it once in the dialog Android shows, then tap Use.
        {remembered ? ` Selected: ${remembered.name}.` : ""}
      </Text>
      {!enabled ? (
        <Text style={{ color: c.textSecondary, fontSize: 12 }}>Turn Bluetooth on in Android settings, then come back.</Text>
      ) : !permitted ? (
        <Button title="Allow Bluetooth access" onPress={() => void grant()} />
      ) : (
        <>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button title={scanning ? "Scanning…" : "Scan nearby"} variant="secondary" disabled={scanning} onPress={scan} style={{ flex: 1 }} />
            <Button title="Refresh paired" variant="ghost" onPress={refresh} style={{ flex: 1 }} />
          </View>
          {paired.length > 0 ? <Text style={{ color: c.textMuted, fontSize: 11, fontWeight: "700" }}>PAIRED</Text> : null}
          {paired.map(deviceRow)}
          {found.filter((f) => !paired.some((p) => p.address === f.address)).length > 0 ? (
            <Text style={{ color: c.textMuted, fontSize: 11, fontWeight: "700" }}>NEARBY</Text>
          ) : null}
          {found.filter((f) => !paired.some((p) => p.address === f.address)).map(deviceRow)}
          {connected ? (
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button title="Print test receipt" loading={busy === "test"} onPress={() => void testPrint()} style={{ flex: 1 }} />
              <Button title="Disconnect" variant="ghost" onPress={() => void disconnect()} style={{ flex: 1 }} />
            </View>
          ) : null}
          {lastResult ? <Text style={{ color: c.textSecondary, fontSize: 12 }}>Last test: {lastResult}</Text> : null}
          {remembered ? (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.textPrimary, fontSize: 13, fontWeight: "700" }}>Compatibility mode</Text>
                <Text style={{ color: c.textSecondary, fontSize: 11 }}>
                  Slower printing. Turn on only if receipts come out cut off or garbled.
                </Text>
              </View>
              <Switch
                accessibilityLabel="Compatibility mode"
                value={Boolean(remembered.compatibilityMode)}
                onValueChange={(on) => {
                  const next = { ...remembered, compatibilityMode: on };
                  setRemembered(next);
                  void rememberPrinter(next);
                }}
              />
            </View>
          ) : null}
        </>
      )}
    </Card>
  );
}
