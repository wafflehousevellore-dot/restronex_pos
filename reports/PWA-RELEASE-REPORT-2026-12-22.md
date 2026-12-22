# Installable web app: release report, 22 Dec 2026

> Updated later the same day: the branch now also contains the billing, POS and report fixes. For the commit to release and the latest test results, see [the final handover report](FINAL-HANDOVER-REPORT-2026-12-22.md).

**Software: PASS in local tests. Release: BLOCKED.** The app has not been used on a real phone or on Staging. Nothing is pushed, merged or deployed, and Production is untouched.

| | |
|---|---|
| Branch | `feature/pwa-mobile-app` (local only) |
| Reviewed commit | `40b9b788ef73983eb99716f98791a6a0fbdb996d` |
| Its parent | `eda90ba51a440883431e7b83bea5e0a5007d348d` |
| Built on | `release/next-candidate`, `9ba684f` |
| This review adds | The fixes in section 2, tests, one icon and three reports, committed together with this file |

This is a **third, separate release**: security hotfix first, then the full candidate, then this. It contains the whole candidate, so it must not be deployed before the candidate is accepted.

## Status

| # | Check | Status | Evidence |
|---|---|---|---|
| 1 | Held orders kept apart by restaurant and outlet | PASS | 10 script checks; two restaurants on one browser |
| 2 | Dine-in, takeaway and delivery held orders | PASS after fixes | Fails on `40b9b78`, passes now (section 2) |
| 3 | Old held orders: none deleted, all still stored | PASS on test data | `PWA-LEGACY-HELD-ORDERS.md` |
| 4 | Number of real old orders that will stay hidden | **BLOCKED** | They exist only on the restaurants' devices |
| 5 | Sign-in pages refuse outside addresses | PASS locally | All five pages (section 3) |
| 6 | The same, on Production's own Clerk settings | **BLOCKED** | Needs a deployment to test |
| 7 | Type check | PASS | 0 errors |
| 8 | Lint | PASS | 0 errors, 441 warnings |
| 9 | Production build | PASS | Exit 0 |
| 10 | Database, security and unit suites | 56 of 57 PASS, 1 **BLOCKED** | Section 4 |
| 11 | Browser regression: desktop, phone and tablet Chrome | PASS after one test correction: 87 of 88, then the last one | Section 4 |
| 12 | Manifest and icons meet Chrome's install rules | PASS | Chrome's own check, plus file checks |
| 13 | Install App button | PASS, **simulated prompt** | Test browsers never show the real one |
| 14 | Updates wait for the user, then replace the old version | PASS | Two versions served in turn |
| 15 | Offline: no false sale, cart kept, no signed-in data stored | PASS | Section 5 |
| 16 | Opening the installed app with no connection | **FAIL (known limit)** | Shows the browser's own error page |
| 17 | Android phone | **BLOCKED** | `PWA-DEVICE-ACCEPTANCE-CHECKLIST.md` |
| 18 | iPhone | **BLOCKED** | Same checklist |
| 19 | Firefox and Safari | NOT RUN | |
| 20 | Theme matches the brand | PASS | Section 6; the green Pay Cash label is still slightly faint |
| 21 | Staging check while signed in | **BLOCKED** | Uploads fail on this network |

## 1. What `40b9b78` contains
Its 15 files were compared with the parent. It contains **only the two requested fixes and their tests**: held orders kept apart, and sign-in addresses checked. It changes no database schema, package, configuration, server API, security library or region.

Two side effects, both reasonable:
- The Orders page now looks up the restaurant on the server, so that it counts the right held orders.
- An owner who is already signed in can be sent to any page of our own site, not only `/app` pages.

## 2. Held orders

**The separation in `40b9b78` is correct.** The restaurant and outlet IDs come from the server, IDs cannot be combined to reach another list, and staff see only the outlets they may use. The server also refuses an order whose table belongs to another outlet or restaurant.

**The audit found five weaknesses around it. All are fixed here.** The first two are also in the live code.

| Problem | Now |
|---|---|
| Resuming a held order replaced the bill on screen without warning. That bill was lost. | Refused, with a message to hold or finish the current bill first |
| Resuming an order with no customer or table kept the previous customer's phone number or table | They are cleared |
| A takeaway kept a table chosen before it was changed to takeaway | The table is dropped when the order is held |
| If a restaurant's saved list was damaged, the next hold overwrote it | The damaged data is kept aside |
| The same held order could be resumed in two tabs, or resumed and still stay in the list if saving failed | It can be taken only once |

Three of the ten script checks fail on `40b9b78`, and so does the browser test for the three order types.

**Still open, not changed:**
- Changing an unheld dine-in bill to takeaway still sends its table to the server.
- Held orders, including customers' names and phone numbers, stay on the device after signing out. Someone with technical knowledge and the unlocked device could read them.
- On an iPhone, the installed app and Safari do not share held orders.

## 3. Sign-in addresses

| | What is certain | What is not |
|---|---|---|
| **Our own check** (`sanitizeNextPath` on `next`) | It is our code and works the same in every environment. All five pages were tested: owner login, owner sign-up, staff login, `/sign-in` and `/sign-up`. Outside, `//`, backslash, encoded and `javascript:` addresses are refused. | |
| **Clerk's settings in the address** (such as `sign_in_force_redirect_url`) | Clerk reads these itself, ahead of ours. Our check never sees them. In **Clerk's development service** it refused every outside address on the three login pages, including after a real sign-in. | Not tested on Production |

**About Production:** the live site loads the same major version of Clerk's script (`clerk-js@6`). Clerk's code allows our own site and any `restronexpos.com` subdomain by default, and refuses others. That is from reading the code, not a test. Clerk updates this script by itself, so it could change. Setting `allowedRedirectOrigins` in our own code would remove that dependence. It was left out because a wrong value could stop people signing in, and it needs a Staging check.

After deployment, open `/owner/login?sign_in_force_redirect_url=https://example.com` on the site, sign in, and confirm you stay on RestroNex.

## 4. Test results
Results were read from each suite's own summary, not from its exit code.

### Suites: 56 passed, 0 failed, 1 blocked
- **Blocked: `test-whatsapp-invoice`.** It looks for one particular Production restaurant, stops at once in a test database, and **still reports success**. None of its checks ran.
- `test-mobile-ux-perf` first stopped because this folder does not have the Android app's packages. With the candidate's packages it passes, 8 of 8.

**Correction to `RELEASE-READINESS-REPORT-2026-12-22.md`:** its results of 45 of 45 (hotfix) and 55 of 55 (candidate) counted `test-whatsapp-invoice` as a pass. The right figures are **44 of 45** and **54 of 55, with one blocked** in each. No failure was hidden; WhatsApp bills were simply not covered by that suite. That report has not been edited.

### Two older scripts outside the release gate
| Script | App branch | Candidate |
|---|---|---|
| `test-staff-portal-suite` | PASS, 15 of 15 | PASS, 15 of 15 |
| `test-rebuild-suite` | Does not finish: 3 pass, 2 fail, then it stops | The same |

`test-rebuild-suite` expects particular Production restaurants and prices. The app did not cause this.

### Browser tests
Automatic retries were off. All expected tests ran in every run, and none was skipped.

| Run | Result | Failures |
|---|---|---|
| Full set, 88 tests | 87 passed, 1 failed | The new held-order test did not close the receipt window after payment. A mistake in the test, not the app. Corrected. |
| Held-order and app tests, 12 | 10 passed, 2 failed | Both: requests to **Clerk's development server timed out** on this network, so sign-in did not finish. Shown in the browser's network record. |
| Those two tests again, 3 runs | 3 passed | None |

So every one of the 88 tests has passed on this code, **but not all in a single run**. The new held-order test ran four times after its correction: three passes and one Clerk timeout. A slow connection to Clerk can stop someone signing in, but no held order was lost or mixed up.

The full set ran before the iPhone icon was replaced. The icon was then checked by script, and the app tests were run again with it.

## 5. Install, offline and updates
- **Manifest and icons:** Chrome's own check reports no fault. The Android icons fill their shape, with the logo inside the safe area. The iPhone icon had see-through corners, which iOS paints in itself. It is now solid.
- **Already installed copies** keep the same identity, so an update does not create a second app.
- **Offline:** public pages show a RestroNex offline message. In POS a banner appears, payment does not go through, no sale is recorded, the cart stays, and the bill can still be held.
- **Privacy:** signed-in pages and API replies are never stored on the device.
- **Known limit:** opening the installed app with no connection shows the browser's own error page, because signed-in addresses are never handled offline. This is safe, but not polished.
- **Updates:** a new version waits for "Update & Reload". Tapping it reloads the page, so **an unheld cart is lost**. Staff should hold the bill first.

## 6. Theme review (not functional failures)
The phone screenshots of POS and the cart were measured against the website at the same build.

| Element | Measured | Verdict |
|---|---|---|
| Background | `#0F1014`, near-black | Match |
| Cards | `#1A1D22` and `#22262C`, charcoal | Match |
| Main text | `#F6F7F9`, contrast 15.8 to 1 on cards | Match |
| Secondary text | `#A6ABB4` grey, 7.3 to 1 on cards | Match |
| Main buttons | `#D93627`, the website's red | Match (changed 22 Dec at your choice) |
| Logo | Same fork-and-leaf mark on the sign-in screen and icon | Match |

**You chose the website's red.** The app's main buttons changed from `#F4562F` to `#D93627`. White labels on them now have a contrast of 4.66 to 1, or 5.52 when pressed (it was 3.38; the guideline is 4.5). Red text and icons on dark keep the brighter coral `#FF7A57`, which reads at 5.2 to 7.4 to 1.

Tested after the change: type check and production build passed, 13 of 13 app checks passed, and 56 of 56 browser tests passed (POS, sign-in and screen sizes on desktop, phone and tablet Chrome). One of the app checks now fails if the colour or its contrast changes.

**Still slightly faint:** white on the green Pay Cash button is 3.65 to 1. It was not changed.

The green Pay Cash button is deliberate: it separates cash from UPI. The preview picture on the website's home page still shows the old light POS.

## 7. Before release

### Blockers
1. The hotfix and then the candidate must be live and stable.
2. Uploads must work.
3. A signed-in check on Staging.
4. Both phone checklists completed, with no case of another restaurant's data and no lost or duplicated order.
5. Restaurants finish or re-enter their held orders.
6. A fresh Production backup with a restore test, as for the other releases.

### Deployment and rollback
Use the steps in section 8 of `RELEASE-READINESS-REPORT-2026-12-22.md` with this branch's final commit. There is no migration and no new environment variable. The region is `dub1`, inherited from the candidate.

**To roll back,** promote the candidate's deployment. No database change is needed. Installed apps receive the older version as an update. Orders held under the new version stay stored but cannot be seen until it returns, so finish them first.

### Owner approvals
| Approval | When |
|---|---|
| App branch to Staging | After the candidate is stable and uploads work |
| Production build, not live | After Staging and both phone checklists |
| Go live | After that build is checked |
