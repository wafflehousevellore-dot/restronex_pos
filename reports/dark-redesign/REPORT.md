# RestroNex dark redesign

Branch `design/dark-redesign`, started from `2d45fff`. Local only: not pushed, merged or deployed.
Changed files: `git diff --stat 2d45fff..design/dark-redesign`

## Why the old design did not appear
- Staging runs `083f6c5`, which has no dark app theme. It uses a saved light choice or the device setting.
- About 9,000 fixed colour classes ignored the theme.
- The later dark version (`2d45fff`) was never deployed. It covered only the app, staff portal and login, used other colours, and let old saved light choices win.

## What was redesigned
- **Design system:** colours, inputs, buttons, cards, badges and dialogs all come from shared theme tokens in `src/app/globals.css`. Dark is the default. Light mode still works when someone picks it.
- **Accounts:** /login, /owner/login, /owner/signup, /sign-in, /sign-up, /staff/login, /staff/accept-invitation, /staff/choose-organization, plus Clerk's code, forgot and reset password steps, loading and error states.
- **Restaurant app:** every page under /app, /organization and the older /dashboard addresses.
- **Staff portal:** every page under /staff.
- **Super Admin:** every page under /platform, with a new side menu and a phone menu strip.
- **Customers:** QR ordering, feedback, invoice pages, invoice PDFs and checkout.
- **Website:** home, pricing, features, solutions, legal pages, contact, demo, FAQ and download, with new product pictures.
- **Components:** app and staff shells, POS (grid, cart, split payment), kitchen tickets, tables, metric cards, dialogs and menus.

## Test results
| Check | Result |
|---|---|
| 93 pages at 320, 375, 390, 430 and 1440 px | 465 checks: no light areas, green buttons, low contrast or sideways scrolling |
| 35 more pages at 320, 390 and 1440 px | 105 checks: one page too wide on phones, fixed and rechecked |
| Dialogs and flows, 1440 and 390 px | 29 of 30 at each width; the other had no data to open |
| Light mode, 12 screens | No low contrast after a small colour fix |
| TypeScript / lint / production build | Clean / 0 errors, 436 warnings (434 before) / passes |
| Browser tests (Playwright) | 91 passed, 0 failed, 1 skipped (opt-in speed test), counted per screen-size run |
| Regression scripts | 74 of 88 pass. The other 14 give the same result on the original code |
| Password reset | Passed from start to finish |
| New sign-up by email | BLOCKED: Clerk's bot check needs a person |

One browser test expected the previous background colour `#0F1014`; it now expects `#111318`.

### The 14 scripts that do not pass
- Need particular restaurants or catalogue data missing from the test database: aggregator-overview-audit, stage2-four-slot-routing, step16-complete-system-audit, rebuild-suite, whatsapp-invoice, marketplace-e2e.
- Need valid Razorpay test keys, storage or a signed-in session: razorpay-standard, razorpay-standard-integration, production-handover-audit, menu-images, all-pipelines, full-e2e.
- integrations-suite: 9 of 10; cause not investigated.
- payments-checkout-qr-rls-integration: **corrected 23 December, it passes 46 of 46.** The three failures reported here came from running it with the Staging test settings loaded, which its stand-in payment data does not expect. The app was not at fault.

rebuild-suite, whatsapp-invoice and razorpay-standard exit without an error although they do not pass.

## Remaining mismatches
- The native phone app (`apps/mobile`) is not restyled.
- The logo has a green leaf.
- Interface density and text size settings have no effect (same before).
- React error 418 appears now and then on both old and new builds, and always on /platform/permissions. Cause unknown.
- /blog does not exist (404, same before).
- Super Admin overview showed 0 businesses with the test data on both builds.

## Before and after
### Login
![login desktop](login-desktop.jpg)
![login phone](login-phone.jpg)

### Signup
![signup desktop](signup-desktop.jpg)
![signup phone](signup-phone.jpg)

### Staff login
![staff-login desktop](staff-login-desktop.jpg)
![staff-login phone](staff-login-phone.jpg)

### Dashboard
![dashboard desktop](dashboard-desktop.jpg)
![dashboard phone](dashboard-phone.jpg)

### Pos
![pos desktop](pos-desktop.jpg)
![pos phone](pos-phone.jpg)

### Orders
![orders desktop](orders-desktop.jpg)
![orders phone](orders-phone.jpg)

### Inventory
![inventory desktop](inventory-desktop.jpg)
![inventory phone](inventory-phone.jpg)

### Kitchen
![kitchen desktop](kitchen-desktop.jpg)
![kitchen phone](kitchen-phone.jpg)

### Settings
![settings desktop](settings-desktop.jpg)
![settings phone](settings-phone.jpg)

### Super admin
![super-admin desktop](super-admin-desktop.jpg)
![super-admin phone](super-admin-phone.jpg)

### Menu
![menu desktop](menu-desktop.jpg)
![menu phone](menu-phone.jpg)

### Tables
![tables desktop](tables-desktop.jpg)
![tables phone](tables-phone.jpg)

### Reports
![reports desktop](reports-desktop.jpg)
![reports phone](reports-phone.jpg)

### Customers
![customers desktop](customers-desktop.jpg)
![customers phone](customers-phone.jpg)

### Staff
![staff desktop](staff-desktop.jpg)
![staff phone](staff-phone.jpg)

### Subscription
![subscription desktop](subscription-desktop.jpg)
![subscription phone](subscription-phone.jpg)

### Checkout
![checkout desktop](checkout-desktop.jpg)
![checkout phone](checkout-phone.jpg)

### Website
![website desktop](website-desktop.jpg)
![website phone](website-phone.jpg)
