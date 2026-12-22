# Installed web app: real-device checklists

**Status, 22 Dec 2026: BLOCKED. Nothing here has been done on a real phone.** Browser tests and simulators do not count.

Use a Staging address with a test restaurant, not the live site. For each row write PASS or FAIL, and take a photo or screenshot of every FAIL. Never enter a real customer's details or make a real payment.

The Android APK is a different app. Its checklist is `PHYSICAL-DEVICE-ACCEPTANCE-CHECKLIST.md`.

## Before you start
- [ ] Address tested: ____________________ Commit: ____________
- [ ] Restaurant A (two outlets) and restaurant B (one outlet), each with an owner sign-in, a menu and a table
- [ ] One staff member who can use only one outlet of restaurant A
- [ ] Android: model ____________ Android version ______ Chrome version ______
- [ ] iPhone: model ____________ iOS version ______

## Android, in Chrome

### Install
| # | Do this | Expected | Result |
|---|---|---|---|
| A1 | Open the website and tap **Install App** | Chrome's own install box opens, with the RestroNex name and icon | |
| A2 | Cancel, reload the page | The button is still there | |
| A3 | Tap **Install App** and accept | RestroNex appears with the other apps. The icon is round or square like its neighbours, with no white edge or cut-off logo | |
| A4 | Reload the website in Chrome | The Install App button is gone | |
| A5 | Open the app from its icon, signed out | Full screen with no address bar; dark sign-in screen; no white flash | |
| A6 | Press and hold the icon | Shortcuts for POS, Kitchen, Inventory and Orders open the right screen | |
| A7 | Uninstall, then open the website | The Install App button comes back (Chrome may take a while) | |

### Use
| # | Do this | Expected | Result |
|---|---|---|---|
| A8 | Sign in with email, and separately with Google | Both return to the app, on Home | |
| A9 | Close the app fully and open it again | Still signed in, opens on Home | |
| A10 | Visit Home, POS, Orders, Inventory and More | The bottom bar is clear of Android's own buttons; nothing scrolls sideways | |
| A11 | Bill one test item for cash | One order, right outlet and total | |
| A12 | Tap a customer phone field | The keyboard does not cover the field or the pay button | |
| A13 | Press Android's Back button inside the app | Goes back one screen; an open cart is not lost without warning | |

### Held orders, two restaurants on one phone
| # | Do this | Expected | Result |
|---|---|---|---|
| A14 | Restaurant A: hold one dine-in (with a table), one takeaway and one delivery order | Three held orders | |
| A15 | Switch to A's other outlet | No held orders there | |
| A16 | Sign out, sign in as restaurant B, open held orders and Orders | None of A's orders, names or phone numbers | |
| A17 | Hold one order in B, then sign back in as A | A still has exactly its three | |
| A18 | Resume each of A's orders | Right type, table and phone number on each | |
| A19 | With items in the cart, try to resume a held order | Refused with a message; the cart is unchanged | |
| A20 | Sign in as the one-outlet staff member | Only that outlet's held orders | |
| A21 | Hold an order, restart the phone | The order is still held | |

### Offline and updates
| # | Do this | Expected | Result |
|---|---|---|---|
| A22 | With POS open and items in the cart, turn on airplane mode | Offline message; paying fails clearly; the cart stays | |
| A23 | Hold that order, turn airplane mode off, resume and pay | One order only | |
| A24 | In airplane mode, open the app from its icon | It cannot open. Chrome's own "no internet" page is expected | |
| A25 | After a new version is published, bring the app back to the front | "A new version of RestroNex is ready" appears. It does not reload by itself | |
| A26 | Hold any open bill, then tap **Update & Reload** | Reloads once; still signed in; the held order is still there | |

## iPhone, in Safari

### Install
| # | Do this | Expected | Result |
|---|---|---|---|
| I1 | Open the website in Safari and tap **Install App** | Steps for Add to Home Screen. No App Store link | |
| I2 | Follow the steps | They match what this iOS version shows. If not, write down the real wording | |
| I3 | Look at the Home Screen | RestroNex icon and name, sharp, no black corners | |
| I4 | Open the app from its icon | Full screen; dark; nothing hidden behind the notch or the bottom line | |

### Use
| # | Do this | Expected | Result |
|---|---|---|---|
| I5 | Sign in with email, and separately with Google | Both finish **inside the app**, not in a separate Safari window | |
| I6 | Close the app fully and open it again | Still signed in | |
| I7 | Sign in to Safari only, then open the app | The app may ask for its own sign-in: iPhone keeps the two apart | |
| I8 | Visit Home, POS, Orders, Inventory and More | The bottom bar is clear of the bottom line; nothing scrolls sideways | |
| I9 | Bill one test item for cash | One order, right outlet and total | |
| I10 | Tap a phone number field | The page does not zoom in and stay zoomed | |

### Held orders
Repeat A14 to A21, then:

| # | Do this | Expected | Result |
|---|---|---|---|
| I11 | Hold an order in Safari, then open the app from its icon | The app does **not** show it. Staff must be told to use one or the other, not both | |
| I12 | Leave the app unopened for 8 days, then open it | Held orders are still there. If not, record it as FAIL | |

### Offline and updates
Repeat A22 to A26. Opening the app offline may show Safari's own error page.

## Decision
| | Android | iPhone |
|---|---|---|
| Any other restaurant's data seen? (one case stops the release) | | |
| Any order lost or duplicated? (one case stops the release) | | |
| Accepted | | |

Tested by: ____________ Date and time: ____________ Owner: ____________
