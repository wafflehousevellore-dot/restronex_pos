# Phase 9 — Client Acceptance Checklist (physical devices)

Run after the Phase 9 web deploy and with the new Android build (1.2.2 / versionCode 5) installed. Record pass or fail, date and time, phone model and Android version. Emulator results do not count here.

Before starting: **uninstall APK 1.2.1** (Settings → Apps → RestroNex Mobile → Uninstall), then install the new APK. Installing over 1.2.1 keeps the old sign-in.

## A. Sign-in and account isolation
| # | Step | Expected | Result |
|---|---|---|---|
| A1 | Open the app for the first time | RestroNex **Login** screen; no restaurant shown | |
| A2 | Wrong password | "Incorrect email or password."; stays on Login | |
| A3 | Owner signs in (own email + password) | "Device Verification Required" → code from the owner's email → native Dashboard for **their** restaurant | |
| A4 | Close the app completely and reopen | Same owner, same restaurant, no new login | |
| A5 | Put 2 items in the POS cart, do not bill | Cart shows 2 items | |
| A6 | Settings → Sign Out & Switch Account | Login screen | |
| A7 | Close and reopen | Login screen | |
| A8 | Cashier signs in on the same phone | Cashier's outlet only; **cart empty** (A5's items gone); no owner-only menus | |
| A9 | Phone with the website already signed in (Chrome), app freshly installed | App shows Login (it does not take over the browser sign-in) | |
| A10 | Uninstall the app while signed in, reinstall | Login screen | |

## B. EC58B printing speed and quality
Use a stopwatch. Time from tapping **Print** to the cutter or last line.

| # | Step | APK 1.2.1 (before) | New APK (after) |
|---|---|---|---|
| B1 | Printers → connect EC58B → Print test receipt | | |
| B2 | Bill: 10 English items + UPI QR, then Print | ___ s | ___ s |
| B3 | Bill: 5 Tamil + 5 English items + UPI QR, then Print | ___ s | ___ s |
| B4 | Tamil names readable; prices aligned at the right edge; QR scans | | |
| B5 | Print 5 bills in a row | 5 receipts, none cut off or garbled, no duplicates | |
| B6 | Double-tap Print | Exactly one receipt | |
| B7 | Printer off, then Print | Error within ~10 s; app usable | |
| B8 | Printer on, then Print | Prints once | |
| B9 | **Only if B5 showed garbling:** Printers → Compatibility mode ON, repeat B3 and B5 | | |

## C. Speed and smoothness
| # | Step | Expected | Result |
|---|---|---|---|
| C1 | Website: open Dashboard, POS, Tables, Orders on the counter PC | Each opens in about 1 s or less; no error banners | |
| C2 | App: tap 20 items quickly in POS | Every tap counted; no freezing | |
| C3 | App: scroll the menu up and down | Smooth | |
| C4 | App: open Orders, Kitchen, Inventory, Settings | No blank screens or endless spinners | |
| C5 | Print while browsing the app | App stays responsive during printing | |

## D. Regression spot checks (website)
| # | Step | Result |
|---|---|---|
| D1 | Cash bill → invoice link opens | |
| D2 | Kitchen screen shows the ticket; mark Ready → Completed | |
| D3 | Table QR → guest order → appears in POS and Kitchen | |
| D4 | Stock IN on one ingredient; the inventory number changes | |
| D5 | Reports show today's bills | |

Signed (RestroNex): __________ Owner: __________ Date: __________
