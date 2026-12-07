import React, { useState } from "react";
import { Alert, Share, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { useAppSession } from "@/context/AppSessionContext";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Header,
  Input,
  Screen,
  Skeleton,
} from "@/components/ui";
import { colors, formatDateTime, spacing } from "@/theme/tokens";

const PROTOCOLS = [
  "NETWORK_LAN",
  "BLUETOOTH_THERMAL",
  "LOCAL_BRIDGE",
  "OS_PRINT_SERVICE",
] as const;

export default function PrintersAndHardwareScreen() {
  const qc = useQueryClient();
  const { api, context, activeOutletId, showToast } = useAppSession();
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState("");
  const [protocol, setProtocol] = useState<(typeof PROTOCOLS)[number]>("NETWORK_LAN");
  const [paperWidth, setPaperWidth] = useState<"80mm" | "58mm">("80mm");
  const [connectionString, setConnectionString] = useState("");
  const [station, setStation] = useState<"BILLING" | "KITCHEN">("BILLING");
  const [lastPreview, setLastPreview] = useState<string[] | null>(null);
  const [editingPrinter, setEditingPrinter] = useState<any | null>(null);
  const [editName, setEditName] = useState("");
  const [editConnection, setEditConnection] = useState("");
  const [editBridgeUrl, setEditBridgeUrl] = useState("");
  const [editPaperWidth, setEditPaperWidth] = useState<"80mm" | "58mm">("80mm");
  const [editAutoPrint, setEditAutoPrint] = useState(false);
  const [editQrEnabled, setEditQrEnabled] = useState(true);
  const [editDefaultBilling, setEditDefaultBilling] = useState(false);

  const canEdit = ["OWNER", "MANAGER", "HEAD_OFFICE"].includes(
    (context?.activeRole || "").toUpperCase()
  );

  const printersQuery = useQuery({
    queryKey: ["printers", activeOutletId],
    queryFn: () =>
      api.get<{ printers?: any[] } | any[]>(
        `${API_ENDPOINTS.printers}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId),
  });

  const jobsQuery = useQuery({
    queryKey: ["print-jobs", activeOutletId],
    queryFn: () =>
      api.get<{ jobs?: any[] } | any[]>(
        `${API_ENDPOINTS.printJobs}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId),
  });

  const addPrinterMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.printers, {
        outletId: activeOutletId,
        name: name.trim(),
        type: protocol,
        paperWidth,
        connectionString: connectionString.trim() || null,
        station,
      }),
    onSuccess: () => {
      showToast("Thermal printer saved");
      setAddOpen(false);
      setName("");
      setConnectionString("");
      void qc.invalidateQueries({ queryKey: ["printers"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to add printer", "error"),
  });

  const testPrintMutation = useMutation({
    mutationFn: (p: any) =>
      api.post<any>(API_ENDPOINTS.printJobs, {
        printerId: p.id,
        jobType: "TEST",
        paperWidth: p.paperWidth || "80mm",
      }),
    onSuccess: (res: any) => {
      showToast(res?.message || `Print job ${res?.status || "QUEUED"}`);
      if (Array.isArray(res?.textLines)) {
        setLastPreview(res.textLines);
      }
      void qc.invalidateQueries({ queryKey: ["print-jobs"] });
    },
    onError: (err: any) => showToast(err?.message || "Test print failed", "error"),
  });

  const retryJobsMutation = useMutation({
    mutationFn: () => api.post(API_ENDPOINTS.printJobsRetry, { outletId: activeOutletId }),
    onSuccess: () => {
      showToast("Queued failed print jobs for retry");
      void qc.invalidateQueries({ queryKey: ["print-jobs"] });
    },
    onError: (err: any) => showToast(err?.message || "Retry failed", "error"),
  });

  const updatePrinterMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api.patch(API_ENDPOINTS.printers, payload),
    onSuccess: () => {
      showToast("Printer configuration updated");
      setEditingPrinter(null);
      void qc.invalidateQueries({ queryKey: ["printers"] });
    },
    onError: (err: any) => showToast(err?.message || "Update failed", "error"),
  });

  const deletePrinterMutation = useMutation({
    mutationFn: (printerId: string) =>
      api.delete(`${API_ENDPOINTS.printers}?printerId=${encodeURIComponent(printerId)}`),
    onSuccess: () => {
      showToast("Printer deleted");
      setEditingPrinter(null);
      void qc.invalidateQueries({ queryKey: ["printers"] });
    },
    onError: (err: any) => showToast(err?.message || "Delete failed", "error"),
  });

  const openEdit = (p: any) => {
    setEditingPrinter(p);
    setEditName(p.name || "");
    setEditConnection(p.connectionString || "");
    setEditBridgeUrl(p.bridgeUrl || "");
    setEditPaperWidth(p.paperWidth === "58mm" ? "58mm" : "80mm");
    setEditAutoPrint(Boolean(p.autoPrintEnabled));
    setEditQrEnabled(p.qrEnabled !== false);
    setEditDefaultBilling(Boolean(p.isDefaultBilling));
  };

  const printers = Array.isArray(printersQuery.data)
    ? printersQuery.data
    : printersQuery.data?.printers ?? [];
  const jobs = Array.isArray(jobsQuery.data) ? jobsQuery.data : jobsQuery.data?.jobs ?? [];

  return (
    <Screen>
      <Header
        title="Printers & ESC/POS"
        subtitle={`${printers.length} printer(s) · ${jobs.length} job(s)`}
        right={canEdit ? <Button title="+ Printer" onPress={() => setAddOpen(true)} /> : undefined}
      />

      <Card style={{ gap: 4 }}>
        <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 13 }}>
          Mobile Hardware Capability
        </Text>
        <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
          Supports server-dispatched LAN TCP (9100), Local Bridge HTTP, and ESC/POS queued jobs for Bluetooth/OS Share. Direct browser WebUSB is desktop-only.
        </Text>
      </Card>

      {printersQuery.isLoading ? (
        <Skeleton height={90} />
      ) : printersQuery.isError ? (
        <ErrorState
          message={(printersQuery.error as any)?.message || "Failed to load printers"}
          onRetry={() => void printersQuery.refetch()}
        />
      ) : printers.length === 0 ? (
        <EmptyState title="No thermal printers" description="Add a LAN, Bluetooth, or Bridge printer for bills & KOTs." />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {printers.map((p: any) => (
            <Card key={p.id} style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
                    {p.name} {p.isDefaultBilling ? "★" : ""}
                  </Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                    {p.type} · {p.station || "BILLING"} · {p.paperWidth || "80mm"}
                    {p.connectionString ? ` · ${p.connectionString}` : ""}
                  </Text>
                  <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                    Auto-print: {p.autoPrintEnabled ? "ON" : "OFF"} · QR: {p.qrEnabled !== false ? "ON" : "OFF"}
                    {p.isDefaultBilling ? " · Default Billing" : ""}
                  </Text>
                </View>
                <Badge
                  label={p.status || "CONNECTED"}
                  tone={p.status === "OFFLINE" || p.status === "ERROR" ? "danger" : "success"}
                />
              </View>
              <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                <Button
                  title="Test Print"
                  variant="secondary"
                  onPress={() => testPrintMutation.mutate(p)}
                  loading={testPrintMutation.isPending}
                  style={{ flex: 1 }}
                />
                {canEdit && !p.isDefaultBilling ? (
                  <Button
                    title="Set Default"
                    variant="secondary"
                    onPress={() =>
                      updatePrinterMutation.mutate({ printerId: p.id, isDefaultBilling: true })
                    }
                    style={{ flex: 1 }}
                  />
                ) : null}
                {canEdit ? (
                  <Button
                    title="Edit"
                    variant="secondary"
                    onPress={() => openEdit(p)}
                  />
                ) : null}
              </View>
            </Card>
          ))}
        </View>
      )}

      {lastPreview ? (
        <Card style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 13 }}>
              Last ESC/POS Receipt Preview
            </Text>
            <Button
              title="Share"
              variant="secondary"
              onPress={() => void Share.share({ message: lastPreview.join("\n"), title: "ESC/POS Receipt" })}
            />
          </View>
          {lastPreview.slice(0, 12).map((line, i) => (
            <Text key={i} style={{ color: colors.textSecondary, fontFamily: "monospace", fontSize: 11 }}>
              {line}
            </Text>
          ))}
        </Card>
      ) : null}

      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ color: colors.textPrimary, fontWeight: "800", fontSize: 15 }}>
            Print Job Queue
          </Text>
          <Button title="Retry Failed" variant="secondary" onPress={() => retryJobsMutation.mutate()} />
        </View>
        {jobs.length === 0 ? (
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>No recent print jobs.</Text>
        ) : (
          jobs.slice(0, 8).map((j: any) => (
            <View
              key={j.id}
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                borderTopWidth: 1,
                borderTopColor: colors.border,
                paddingTop: 6,
              }}
            >
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                {j.jobType || j.type || "BILL"} · {j.createdAt ? formatDateTime(j.createdAt) : ""}
              </Text>
              <Badge
                label={j.status || "QUEUED"}
                tone={j.status === "PRINTED" ? "success" : j.status === "FAILED" ? "danger" : "warning"}
              />
            </View>
          ))
        )}
      </Card>

      <BottomSheet visible={addOpen} title="Add Thermal Printer" onClose={() => setAddOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Printer Name" value={name} onChangeText={setName} placeholder="Kitchen KOT 1" />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {PROTOCOLS.map((pr) => (
              <Button
                key={pr}
                title={pr.replace("_", " ")}
                variant={protocol === pr ? "primary" : "secondary"}
                onPress={() => setProtocol(pr)}
              />
            ))}
          </View>
          <Input
            label="Connection (IP:9100 / BT MAC)"
            value={connectionString}
            onChangeText={setConnectionString}
            placeholder="192.168.1.200:9100"
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              title="80mm"
              variant={paperWidth === "80mm" ? "primary" : "secondary"}
              onPress={() => setPaperWidth("80mm")}
              style={{ flex: 1 }}
            />
            <Button
              title="58mm"
              variant={paperWidth === "58mm" ? "primary" : "secondary"}
              onPress={() => setPaperWidth("58mm")}
              style={{ flex: 1 }}
            />
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              title="BILLING"
              variant={station === "BILLING" ? "primary" : "secondary"}
              onPress={() => setStation("BILLING")}
              style={{ flex: 1 }}
            />
            <Button
              title="KITCHEN"
              variant={station === "KITCHEN" ? "primary" : "secondary"}
              onPress={() => setStation("KITCHEN")}
              style={{ flex: 1 }}
            />
          </View>
          <Button
            title="Save Printer"
            onPress={() => addPrinterMutation.mutate()}
            loading={addPrinterMutation.isPending}
          />
        </View>
      </BottomSheet>

      <BottomSheet
        visible={Boolean(editingPrinter)}
        title={`Edit ${editingPrinter?.name || "Printer"}`}
        onClose={() => setEditingPrinter(null)}
      >
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Printer Name" value={editName} onChangeText={setEditName} />
          <Input
            label="Connection (IP:9100 / BT MAC)"
            value={editConnection}
            onChangeText={setEditConnection}
            placeholder="192.168.1.200:9100"
          />
          <Input
            label="Bridge URL (optional)"
            value={editBridgeUrl}
            onChangeText={setEditBridgeUrl}
            placeholder="http://192.168.1.50:9191/print"
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              title="80mm"
              variant={editPaperWidth === "80mm" ? "primary" : "secondary"}
              onPress={() => setEditPaperWidth("80mm")}
              style={{ flex: 1 }}
            />
            <Button
              title="58mm"
              variant={editPaperWidth === "58mm" ? "primary" : "secondary"}
              onPress={() => setEditPaperWidth("58mm")}
              style={{ flex: 1 }}
            />
          </View>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Button
              title={`Default: ${editDefaultBilling ? "YES" : "NO"}`}
              variant={editDefaultBilling ? "primary" : "secondary"}
              onPress={() => setEditDefaultBilling((v) => !v)}
              style={{ flex: 1 }}
            />
            <Button
              title={`Auto-Print: ${editAutoPrint ? "ON" : "OFF"}`}
              variant={editAutoPrint ? "primary" : "secondary"}
              onPress={() => setEditAutoPrint((v) => !v)}
              style={{ flex: 1 }}
            />
            <Button
              title={`QR: ${editQrEnabled ? "ON" : "OFF"}`}
              variant={editQrEnabled ? "primary" : "secondary"}
              onPress={() => setEditQrEnabled((v) => !v)}
              style={{ flex: 1 }}
            />
          </View>
          <Button
            title="Save Changes"
            onPress={() =>
              editingPrinter &&
              updatePrinterMutation.mutate({
                printerId: editingPrinter.id,
                name: editName.trim(),
                connectionString: editConnection.trim() || null,
                bridgeUrl: editBridgeUrl.trim() || null,
                paperWidth: editPaperWidth,
                isDefaultBilling: editDefaultBilling,
                autoPrintEnabled: editAutoPrint,
                qrEnabled: editQrEnabled,
              })
            }
            loading={updatePrinterMutation.isPending}
          />
          <Button
            title="Delete Printer"
            variant="danger"
            onPress={() => {
              if (!editingPrinter) return;
              Alert.alert("Delete Printer", `Remove "${editingPrinter.name}"?`, [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Delete",
                  style: "destructive",
                  onPress: () => deletePrinterMutation.mutate(editingPrinter.id),
                },
              ]);
            }}
            loading={deletePrinterMutation.isPending}
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}
