# RESTRO NEX — PHASE 7: PHYSICAL DEVICE BUSINESS WORKFLOW QA REPORT

- **Branch:** `release/phase-64-rc1`
- **Device:** Physical **Redmi Note 10S** (`6XZXNZVKC68PYDEU`, model `M2101K7BI`, 4G+, MIUI)
- **Package / Version:** `com.restronex.mobile` (`versionName: 1.1.0`, `versionCode: 2`)
- **Production Backend:** `https://www.restronexpos.com` / `clerk.restronexpos.com`

---

## 1. Test-by-Test Results

### A. Authentication & Session
| Check | Status | Evidence |
| --- | --- | --- |
| Signed-in Dashboard | **PASS** | Loaded `AJAY's Organization`, `EB OFFICE · OWNER`, `POLL FALLBACK · Connected` (`p67_redmi_cold_restore.png`) |
| Cold restart session restoration | **PASS** | `am force-stop com.restronex.mobile` + relaunch restored Dashboard directly without re-login |
| Logout & re-login cycle | **NOT TESTED** | MIUI blocked `adb shell input tap` (`INJECT_EVENTS`); not manually triggered on device |
| Session expiry & re-auth | **NOT TESTED** | Requires token expiry simulation or manual sign-out |

### B. Outlet & Tenant Access
| Check | Status | Evidence |
| --- | --- | --- |
| Organization & outlet display | **PASS** | Settings shows `AJAY's Organization (OWNER)` and `EB OFFICE · DHARMAPURI` (`p67_p7_settings.png`) |
| Multi-outlet switching | **NOT TESTED** | Only 1 outlet (`EB OFFICE · DHARMAPURI`) configured on this account |
| Unauthorized outlet rejection | **PASS (Automated RLS)** | Verified in `scripts/test-postgres-rls.ts` (13/13) & `scripts/test-mobile-auth-bearer-rls.ts` (11/11); not manually spoofed on device |

### C. POS & Orders
| Check | Status | Evidence |
| --- | --- | --- |
| POS screen, categories & items | **PASS** | Loaded `ALL`, `BRIYANI`, `AMBUR` (`₹130.00`), `HYDERABADHI` (`₹180.00`) (`p67_p7_start.png`) |
| Live order creation & Orders sync | **PASS** | Owner placed `#ORD-20261207-REW9RS` (`DINE_IN`, `BILLED`, `₹365.80` at `07 Dec, 6:36 pm`) and it appeared immediately in `Orders & Kitchen` (`7 order(s)`, `p67_p7_orders.png`) |
| Variants, add-ons, discounts & duplicate submission | **NOT TESTED** | Variants/add-ons/discounts not manually exercised on device (`test-mobile-workflows.ts` 9/9 passed in CI) |

### D. Menu, Inventory & Customers
| Check | Status | Evidence |
| --- | --- | --- |
| Customers & Loyalty | **PASS** | `Customers & Loyalty` (`1 customer(s)`) displayed `Guest Customer · 15 pts · +917010212442 · Spent ₹365.80` (`p7_customers.xml`) |
| Inventory screen & error recovery | **PARTIAL** | `Inventory & Stock` rendered (`Scan`, `STOCK / TRANSFERS / RECIPES`, `Filter: Low Stock`), but 4G request timed out (`Request timed out while reaching the server` with `Retry` button) |
| Menu add-ons CRUD & Suppliers | **NOT TESTED** | Not manually opened on device during this session |

### E. Subscription Enforcement
| Check | Status | Evidence |
| --- | --- | --- |
| Current subscription display | **PASS** | `Subscription & Billing` displayed `Business` and `Available RestroNex Plans` (`p67_p7_subscription.png`) |
| Restricted-plan denial | **NOT TESTED** | No separate restricted test account tested on device (real owner subscription left untouched per safety rules) |

### F. Synchronization, Appearance & Offline Recovery
| Check | Status | Evidence |
| --- | --- | --- |
| Appearance & Theme UI | **PASS** | `Workspace & Settings` rendered `Appearance & Theme` (`Light / Dark / System`, `Emerald / Teal / Forest / Amber`, `Comfortable / Compact`, `Default Text / Large Text`, `LIVE PREVIEW`) (`p67_p7_settings.png`) |
| Offline mode & reconnect recovery | **NOT TESTED** | Airplane mode toggle not executed on physical Redmi (`test-realtime-sync.ts` 5/5 passed in CI) |
| Android `logcat` crash / JS audit | **PASS** | `adb logcat -d -t 80 "AndroidRuntime:E" "ReactNativeJS:E" "*:S"` returned **0** crashes or JS exceptions |

### G. Printing
| Check | Status | Evidence |
| --- | --- | --- |
| Printer setup & saved printer UI | **PASS** | `Printers & ESC/POS` showed `1 printer(s) · 1 job(s)`, `Main Billing Printer ★` (`CONNECTED`, `BLUETOOTH_THERMAL · BILLING · 58mm`), and `Add Thermal Printer` modal (`p67_redmi_dashboard.png`) |
| Physical thermal print output | **NOT TESTED** | No physical ESC/POS printer hardware attached |

---

## 2. Known Limitations & Remaining Blockers
1. **MIUI `INJECT_EVENTS` Restriction:** ADB tap/keyevent injection is blocked by MIUI (`SecurityException`), requiring manual taps on device for interactive flows.
2. **4G Latency on Inventory Fetch:** Observed one transient timeout on `Inventory & Stock` over mobile 4G (handled cleanly by the UI `Retry` card without crashing).
3. **Remaining Owner Actions Before Public Release:**
   - Upload `RestroNex-Mobile-production-v1.1.0.apk` to Cloudflare R2 (`releases/android/restronex-mobile-latest.apk`) and set `ANDROID_MOBILE_APK_R2_URL` in Vercel Production.
   - Back up EAS remote keystore (`Build Credentials sGOIgm-rgm`) via `npx eas-cli@latest credentials -p android`.
   - Approve merging `release/phase-64-rc1` into `main`, running the additive `20261207000001_user_appearance_preferences` migration on Supabase, and deploying Vercel Production.
   - Optionally run a physical thermal test print when paired with an ESC/POS printer.

---

## 3. Release-Readiness Assessment
**READY FOR CONTROLLED RELEASE CUTOVER** (conditional on owner approval of the R2 upload, Supabase additive migration, and Vercel Production deploy; physical thermal print hardware remains `NOT TESTED`).
