# Phase 9 — EC58B Thermal Printing Speed

Branch `fix/phase-9-android-auth-print-perf`, commit `13ac050`, built on release `f63654a`. **Not deployed.**
Physical EC58B results: **NOT TESTED.** No printer or phone was connected to this environment. Every number below is software-measured or modelled.

## 1. Pipeline traced
| Stage | Where | Finding |
|---|---|---|
| Receipt text layout | `src/lib/thermal-printer.ts` `formatThermalReceipt` | Lines padded to 32 columns (58 mm) or 48 (80 mm). Fast (< 1 ms). |
| Tamil decision | `formatThermalReceiptForPrinter` | **If any line had non-ASCII text, every line was rasterized** (English lines, blanks, divider rules). |
| Text → image | `src/lib/receipt-raster.ts` (sharp/Pango, Noto Sans Tamil) | One render call per text piece. Fonts are loaded once per process (fontconfig limited to bundled fonts; first call ~130–300 ms, then ~5–20 ms). |
| ESC/POS | `packRaster` (GS v 0, ≤ 255-row bands); text = ESC @, ESC a, ESC E, LF, GS V | Protocol-correct; 58 mm = 384 dots (48 bytes/row). |
| Transport to phone | `POST /api/print-jobs` returns base64 ESC/POS | One request per print. |
| Connection | `apps/mobile/src/lib/print-orchestrator.ts` `ensureConnected` | Reuses an open socket; reconnects only if closed (2 attempts, 8 s timeout). No per-print reconnect. |
| Bluetooth write | `RestronexBtPrinterModule.kt` `write` | 512-byte chunks, flush each, **fixed 20 ms sleep after every chunk**. |
| Completion | DLE EOT 4 status poll (`STATUS_TIMEOUT_MS = 1500`) | Returns as soon as the printer answers; waits the full 1.5 s only if it never answers. Unchanged. |
| Duplicate protection | in-flight map per order + server job de-dup | Unchanged. |

## 2. Root causes of slow printing
1. **Full-receipt rasterization for any Tamil text.** It sent about 7× more data than needed and drew English lines dot by dot. Thermal heads print raster bands more slowly than native font text.
2. **Fixed 20 ms pause per 512 bytes** in the Android write loop. This adds about 2 s to a 50 KB Tamil receipt on top of transfer time.

## 3. Fixes
| Fix | Files |
|---|---|
| Mixed encoding: printable-ASCII lines are sent as native ESC/POS text (same 32/48-column padding, bold for the header and TOTAL lines); only lines with Tamil are raster. A UTF-8 byte never reaches the printer. | `src/lib/receipt-raster.ts` (`encodeMixedLines`, `isNativeTextLine`), `src/lib/thermal-printer.ts` |
| Write pacing is a parameter. Default 0 ms: Bluetooth RFCOMM is credit-based, so `write()` blocks while the printer cannot accept data. Per-printer **Compatibility mode** switch (Printers screen) restores the old 20 ms pacing for firmware that drops data. Chunk size is unchanged (512 B); it was not blindly increased. | `RestronexBtPrinterModule.kt`, `modules/restronex-bt-printer/index.ts`, `print-orchestrator.ts`, `bluetooth-printer.ts`, `BluetoothPrinterPanel.tsx` |

## 4. Before / after (same receipts, `scripts/bench-phase9-receipt.ts`, 58 mm, 10 items + UPI QR)
| Receipt | Version | Mode | Bytes | Raster rows (paper) | Server render warm / cold | Pause total | Modelled transfer at 10 / 20 KB/s |
|---|---|---|---|---|---|---|---|
| English | before | TEXT | 7,376 | 124 (QR, 15.5 mm) | 0 / 12 ms | 300 ms | 1.02 / 0.66 s |
| English | after | TEXT | 7,376 | 124 | 0 / 6 ms | **0 ms** | **0.72 / 0.36 s** |
| Tamil + English | before | all raster | 50,218 | 1,038 (129.8 mm) | 19 / 306 ms | 1,980 ms | 6.88 / 4.43 s |
| Tamil + English | after | mixed | **15,569 (−69 %)** | **299 (37.4 mm)** | 5 / 131 ms | **0 ms** | **1.52 / 0.76 s** |

"Modelled transfer" is pauses plus bytes ÷ assumed Serial Port Profile (SPP) throughput; cheap SPP printers typically sustain 10–20 KB/s. It does not include the paper feed time of the print head, which also falls because raster paper drops from 130 mm to 37 mm.

## 5. Tests
- `scripts/test-phase7-tamil-raster.ts` **8/8.** The parser now accepts native text segments. Checks retained or tightened: no raw UTF-8 byte; every Tamil line is raster at 384 dots (58 mm) or 576 dots (80 mm); band heights 1–255; Tamil item rows reach the right edge; UPI QR present; English-only receipts are byte-identical to before. New checks: every ASCII line is native text and fits within 32 columns.
- `apps/mobile/scripts/test-print-orchestrator.ts` **15/15** (new: default pacing 0, compatibility mode 20 ms; existing de-dup, timeout and status rules unchanged).
- Browser E2E printing spec: see `PHASE-9-REGRESSION-RESULTS.md`.

## 6. Remaining limitations / risks
- A mixed receipt shows English in the printer's built-in font and Tamil in Noto Sans. Alignment is the same; the look is slightly mixed. **Confirm readability on paper.**
- Full-speed writes rely on the EC58B honouring RFCOMM flow control. If receipts come out cut off or garbled, turn on **Printers → Compatibility mode**. That restores the old pacing and needs no update.
- The 1.5 s status wait still applies if the EC58B does not answer DLE EOT 4. The app then reports "sent, not confirmed" (unchanged behaviour).

## 7. Physical acceptance still required (record on paper)
| Check | Result |
|---|---|
| Connect success; time from tapping Print to the first line feeding (stopwatch) | |
| Full receipt time: English 10 items, Tamil 10 items (before: APK 1.2.1; after: new APK) | |
| Tamil readability and column alignment (photo) | |
| Five receipts in a row: no garbling, none missing, none duplicated | |
| Printer off → error within ~10 s; on → prints once | |
| If any garbling: Compatibility mode on, repeat | |

## 8. Deployment requirements
- **Server (Vercel):** the mixed encoding is server-side. It takes effect for all Bluetooth jobs after a Production web deploy of this branch, including for APK 1.2.1.
- **Android:** the pacing change is native code and needs a new APK build (EAS `production-mobile`, versionCode 5). APK 1.2.1 keeps 20 ms pacing until replaced.
- Do not publish the new APK on the website until the physical checks above pass.
