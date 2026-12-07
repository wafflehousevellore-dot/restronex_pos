# RESTRO NEX — PHASE 19: APK DISTRIBUTION ALTERNATIVE PLAN

> **Decision:** Cloudflare R2 is retired from the cutover plan.  
> **Recommended Provider:** **GitHub Releases** on `wafflehousevellore-dot/restronex_pos` (`PUBLIC`).  
> **Restrictions:** Zero deployments, GitHub Release publications, APK uploads, env changes, or Git merges/pushes were executed.

---

## 1. Investigation of "Postrangel"

- **Repository Search:** `grep -rni "postrangel"` across `phase11-reconcile-wt` returned **0 matches** (`NO_MATCHES_IN_REPO`).
- **Web & Ecosystem Verification:** Web search for `"Postrangel"` object storage / CDN / APK hosting returned **no recognized cloud storage, CDN, or APK distribution provider**, SDK, or API documentation (likely a misspelling or unverified name).
- **Conclusion:** "Postrangel" is **UNIDENTIFIED** and cannot be used. No endpoints, SDKs, or env vars were invented.

---

## 2. Evaluation of GitHub Releases (`wafflehousevellore-dot/restronex_pos`)

| Criterion | Verified Finding |
|---|---|
| **Repository Visibility** | **`PUBLIC`** (`isPrivate: false`, `visibility: "PUBLIC"` via `gh repo view` & `api.github.com/repos/wafflehousevellore-dot/restronex_pos`). |
| **Release Permissions** | `gh auth status` shows `wafflehousevellore-dot` already authenticated with `repo` scope (`gh auth switch --user wafflehousevellore-dot` ready; `0` existing releases). |
| **Asset Size Limit** | `RestroNex-Mobile-production-v1.1.0.apk` is **`126,727,132` bytes (~120.9 MiB)** — well within GitHub Releases' **2 GiB** per-asset limit. |
| **Unauthenticated Download** | Because the repository is `PUBLIC`, `https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk` downloads **without GitHub authentication** (GitHub redirects to Fastly/Azure CDN `objects.githubusercontent.com`). |
| **Costs & Rate Limits** | **$0** storage/egress cost for public release assets. Direct browser/curl downloads of `releases/download/...` do not consume the 60 req/hr unauthenticated REST API quota (subject only to standard GitHub CDN abuse/rate throttling on extreme spikes). |
| **Suitability** | **SUITABLE** for production APK distribution (with the note that final `302` CDN URLs resolve to `objects.githubusercontent.com` rather than a custom domain). |

---

## 3. Distribution Architecture & Integrity Preservation

- **Stable Endpoint:** `https://www.restronexpos.com/downloads/restronex-mobile-latest.apk` ([route.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/app/downloads/restronex-mobile-latest.apk/route.ts)) + `https://www.restronexpos.com/api/releases/android`.
- **Redirect Configuration:** Set `ANDROID_MOBILE_APK_URL` (primary provider-neutral; legacy `ANDROID_MOBILE_APK_R2_URL` also accepted) in Vercel Production (`restronex`) to:
  ```text
  https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk
  ```
  `resolveR2ApkUrl("mobile")` in [android-release.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/lib/android-release.ts#L77-L84) accepts any `https://` URL, returning `302` with `Cache-Control: public, max-age=300` when set and failing closed (`503 APK_NOT_PUBLISHED`) when unset.
- **Preserved Artifact Identity & Signing (Never Replaced):**
  - **Package:** `com.restronex.mobile`
  - **Version / Code:** `1.1.0` / `versionCode: 2`
  - **APK SHA-256:** `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1`
  - **Signing Cert SHA-256:** `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80` (EAS `sGOIgm-rgm`)

---

## 4. Checksum Verification, Rollback & Owner Approvals

- **Pre/Post Verification:**
  ```bash
  # Local checksum before release upload:
  shasum -a 256 "/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk"

  # Post-deploy end-to-end download verification:
  curl -sfL -o /tmp/prod-mobile.apk https://www.restronexpos.com/downloads/restronex-mobile-latest.apk
  shasum -a 256 /tmp/prod-mobile.apk
  # Must equal: 9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1
  ```
- **Rollback:** Remove `ANDROID_MOBILE_APK_URL` (primary provider-neutral; legacy `ANDROID_MOBILE_APK_R2_URL` also accepted) from Vercel Production (fails closed `503` after up to 300s redirect cache TTL) or mark the GitHub Release as draft/deleted.
- **Owner Approvals Required:**
  - [ ] Approve GitHub Releases (`wafflehousevellore-dot/restronex_pos`, tag `mobile-v1.1.0`) as the replacement for Cloudflare R2
  - [ ] Approve publishing `RestroNex-Mobile-production-v1.1.0.apk` to GitHub Release `mobile-v1.1.0`
  - [ ] Approve setting `ANDROID_MOBILE_APK_URL` (primary provider-neutral; legacy `ANDROID_MOBILE_APK_R2_URL` also accepted) in Vercel Production (`restronex`)
