import assert from "node:assert/strict";
import { GET as downloadGET } from "../src/app/downloads/restronex-mobile-latest.apk/route";
import { GET as releaseApiGET } from "../src/app/api/releases/android/route";
import { validateHostedApkUrl } from "../src/lib/android-release";

const VALID_GITHUB_ASSET_URL =
  "https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk";

async function main() {
  const prevUrl = process.env.ANDROID_MOBILE_APK_URL;
  const prevR2Url = process.env.ANDROID_MOBILE_APK_R2_URL;
  const prevLegacyR2Url = process.env.ANDROID_APK_R2_URL;
  const prevR2Domain = process.env.CLOUDFLARE_R2_PUBLIC_DOMAIN;

  try {
    // 1. Missing URL -> HTTP 503
    delete process.env.ANDROID_MOBILE_APK_URL;
    delete process.env.ANDROID_MOBILE_APK_R2_URL;
    delete process.env.ANDROID_APK_R2_URL;
    delete process.env.CLOUDFLARE_R2_PUBLIC_DOMAIN;
    const missingRes = await downloadGET();
    assert.equal(missingRes.status, 503, "Missing URL must fail closed with 503");

    // 2. No R2 fallback behavior -> HTTP 503 even if legacy R2 env vars are set
    process.env.ANDROID_MOBILE_APK_R2_URL = VALID_GITHUB_ASSET_URL;
    process.env.ANDROID_APK_R2_URL = VALID_GITHUB_ASSET_URL;
    process.env.CLOUDFLARE_R2_PUBLIC_DOMAIN = "cdn.example.com";
    const noR2Res = await downloadGET();
    assert.equal(noR2Res.status, 503, "Obsolete R2 env vars must not trigger a redirect");

    // 3. Invalid protocol, untrusted host, wrong repo, wrong path, query injection, credentials, malformed -> HTTP 503
    const invalidUrls = [
      "http://github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk",
      "https://evil.example.com/RestroNex-Mobile-production-v1.1.0.apk",
      "https://github.com/other-org/other-repo/releases/download/v1.0.0/app.apk",
      "https://github.com/wafflehousevellore-dot/restronex_pos/raw/main/RestroNex-Mobile-production-v1.1.0.apk",
      "https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk?redirect=https://evil.com",
      "https://user:pass@github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk",
      "not-a-valid-url",
    ];
    for (const bad of invalidUrls) {
      assert.equal(validateHostedApkUrl(bad), null, `Expected reject for ${bad}`);
      process.env.ANDROID_MOBILE_APK_URL = bad;
      const badRes = await downloadGET();
      assert.equal(badRes.status, 503, `Invalid URL ${bad} must return 503`);
    }

    // 4. Valid GitHub release URL -> HTTP 302, exact redirect destination & Cache-Control
    process.env.ANDROID_MOBILE_APK_URL = VALID_GITHUB_ASSET_URL;
    const okRes = await downloadGET();
    assert.equal(okRes.status, 302, "Valid GitHub Releases URL must redirect with 302");
    assert.equal(okRes.headers.get("location"), VALID_GITHUB_ASSET_URL);
    assert.equal(okRes.headers.get("cache-control"), "public, max-age=300");
    assert.equal(okRes.headers.get("x-restronex-package"), "com.restronex.mobile");
    assert.equal(okRes.headers.get("x-restronex-version"), "1.1.0");

    // 5. Android release manifest correctness
    const apiRes = await releaseApiGET();
    assert.equal(apiRes.status, 200);
    assert.equal(apiRes.headers.get("cache-control"), "public, max-age=60, stale-while-revalidate=300");
    const manifest = await apiRes.json();
    assert.equal(manifest.packageId, "com.restronex.mobile");
    assert.equal(manifest.version, "1.1.0");
    assert.equal(manifest.versionCode, 2);
    assert.equal(
      manifest.sha256,
      "9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1"
    );
    assert.equal(
      manifest.certSha256,
      "a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80"
    );

    console.log("PASS: test-android-distribution (11/11 scenarios)");
  } finally {
    if (prevUrl === undefined) delete process.env.ANDROID_MOBILE_APK_URL;
    else process.env.ANDROID_MOBILE_APK_URL = prevUrl;
    if (prevR2Url === undefined) delete process.env.ANDROID_MOBILE_APK_R2_URL;
    else process.env.ANDROID_MOBILE_APK_R2_URL = prevR2Url;
    if (prevLegacyR2Url === undefined) delete process.env.ANDROID_APK_R2_URL;
    else process.env.ANDROID_APK_R2_URL = prevLegacyR2Url;
    if (prevR2Domain === undefined) delete process.env.CLOUDFLARE_R2_PUBLIC_DOMAIN;
    else process.env.CLOUDFLARE_R2_PUBLIC_DOMAIN = prevR2Domain;
  }
}

main().catch((err) => {
  console.error("FAIL: test-android-distribution", err);
  process.exit(1);
});
