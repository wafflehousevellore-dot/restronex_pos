# Physical Device Acceptance Checklist

Nothing in this checklist has been accepted yet. Emulator, mock and browser results are **not** physical acceptance.
Record the result, the date and time, the device model and Android version, the printer type shown in the app, and a photo of the slip for every printed row.

Status before the visit (20 Dec 2026): **BLOCKED.** No Android phone, EC58B printer or iPhone was connected to the audit environment.

## 0. Prerequisites
- [ ] Android phone, Android 8 or later. Model: ______ Android version: ______
- [ ] EC58B printer charged, 58 mm paper loaded, self-test slip printed (hold FEED at power-on). Note the pairing PIN from the slip.
- [ ] APK **1.2.1** from the EAS link, **not** the website (the website serves 1.1.0): `https://expo.dev/artifacts/eas/c9NOfVHzPEb5lBm2sm-WAK32C4qc5vdmHYA5npUw59g.apk`
- [ ] Check the APK's SHA-256 starts with `c059f396` and ends with `6ce1`.

## 1. Android app
| # | Step | Expected | Result |
|---|---|---|---|
| 1.1 | Install APK 1.2.1 (allow unknown sources for the browser only) | Installs; icon "RestroNex" | |
| 1.2 | Open the app; sign in as the owner | Lands on POS; outlet name correct | |
| 1.3 | Airplane mode on, then off | Offline banner shows, then clears; no crash | |
| 1.4 | Sign out and sign in as the cashier | Sees only the assigned outlet; no settings or staff menus | |

## 2. Bluetooth permissions (Android 12 and later)
| # | Step | Expected | Result |
|---|---|---|---|
| 2.1 | Printers → Scan | Asks for **Nearby devices** permission (no location prompt on Android 12+) | |
| 2.2 | Deny, then tap Scan again | Clear message with a way to open Settings; no crash | |
| 2.3 | Allow | Scan lists the EC58B (name may be "BlueTooth Printer" or similar) | |

## 3. EC58B printing
| # | Step | Expected | Result |
|---|---|---|---|
| 3.1 | Note the printer type shown: CLASSIC / LE / DUAL | Must be CLASSIC or DUAL for the app to print (BLE-only is not supported) | Type: ____ |
| 3.2 | Pair (PIN from the self-test slip) → Use this printer | Status "Connected" | |
| 3.3 | Print test receipt | One slip; readable; no garbage characters | |
| 3.4 | Real cash bill with an **English** item name | One receipt; 58 mm wide; totals and GST correct | |
| 3.5 | Bill with a **Tamil** item name | Tamil printed as a clear image, not boxes or "?" | |
| 3.6 | Double-tap Print | Still exactly one receipt (duplicate protection) | |
| 3.7 | Switch the printer off, then print | Clear error within about 10 s; app stays usable; no duplicate when the printer comes back | |
| 3.8 | Printer back on, print again | Reconnects and prints once | |
| 3.9 | Paper out (open cover) | Error shown (if the printer reports it); no silent loss | |

If 3.1–3.4 fail, the fallback is **Share invoice link / PDF** and browser printing. Record the exact status message.

## 4. Browser on phones and tablet
| # | Device | Check | Result |
|---|---|---|---|
| 4.1 | Android Chrome | Owner login, POS bill, invoice link opens | |
| 4.2 | iPhone Safari | Owner login, POS bill, invoice link opens; Add to Home Screen | |
| 4.3 | iPhone Safari | Scan a table QR with the camera → menu → place order | |
| 4.4 | Android Chrome | Scan a table QR → order appears on the kitchen screen | |
| 4.5 | Tablet (if used for the kitchen screen) | Kitchen screen readable; status buttons usable by touch | |

## 5. Payments (owner-controlled)
| # | Step | Expected | Result |
|---|---|---|---|
| 5.1 | Direct UPI: show the QR at the counter, customer pays a small real amount | Cashier confirms receipt in the UPI app, **then** marks paid | |
| 5.2 | Subscription payment by the owner (real Razorpay, owner's decision) | Plan becomes Active | |

There is no native iOS app. iPhone users use the website.

Sign-off (RestroNex): __________ Owner: __________ Date: __________
