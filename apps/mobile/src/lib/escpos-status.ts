/**
 * Interprets the ESC/POS real-time status reply to DLE EOT 4 (paper roll sensor).
 * Valid replies have bit0=0, bit1=1, bit4=1, bit7=0, i.e. (b & 0x93) === 0x12.
 * Bits 5-6 (0x60) = paper end, bits 2-3 (0x0C) = paper near end.
 *
 * Bluetooth SPP has no delivery receipt, so PRINTED is reported ONLY when the printer
 * answers with a valid status after accepting the data and reports paper present.
 */
export type MobilePrintStatus = "PRINTED" | "PRINT_REQUESTED" | "OFFLINE" | "FAILED";

export function interpretPaperStatus(statusByte: number | null | undefined): {
  status: MobilePrintStatus;
  message: string;
  paperNearEnd: boolean;
} {
  if (statusByte === null || statusByte === undefined) {
    return {
      status: "PRINT_REQUESTED",
      message: "Sent to printer, but it did not confirm. Check the printed receipt.",
      paperNearEnd: false,
    };
  }
  if ((statusByte & 0x93) !== 0x12) {
    return {
      status: "PRINT_REQUESTED",
      message: "Sent to printer; its status reply was not recognised. Check the printed receipt.",
      paperNearEnd: false,
    };
  }
  if (statusByte & 0x60) {
    return { status: "FAILED", message: "Printer reports it is out of paper.", paperNearEnd: true };
  }
  const near = Boolean(statusByte & 0x0c);
  return {
    status: "PRINTED",
    message: near ? "Printed. Paper is running low." : "Printed.",
    paperNearEnd: near,
  };
}
