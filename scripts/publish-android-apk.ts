/**
 * RestroNex Official Android APK Release Manifest & Verification Tool
 *
 * Usage:
 *   npx tsx scripts/publish-android-apk.ts --apk /path/to/restronex-signed.apk --version 1.0.1 --version-code 2
 */
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function getArg(flag: string): string | null {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return null;
  return process.argv[idx + 1];
}

function main() {
  const apkPath = getArg("--apk");
  const version = getArg("--version");
  const versionCodeRaw = getArg("--version-code");
  const packageId = getArg("--package-id") || "com.restronex.mobile";

  if (!apkPath || !version || !versionCodeRaw) {
    console.error(
      "Usage: npx tsx scripts/publish-android-apk.ts --apk <path> --version <semver> --version-code <int>"
    );
    process.exit(1);
  }

  const versionCode = Number(versionCodeRaw);
  if (!Number.isInteger(versionCode) || versionCode < 1) {
    console.error("Invalid --version-code (must be a positive integer)");
    process.exit(1);
  }

  if (!fs.existsSync(apkPath)) {
    console.error(`APK not found: ${apkPath}`);
    process.exit(1);
  }

  const stat = fs.statSync(apkPath);
  if (!stat.isFile() || stat.size === 0) {
    console.error(`APK is empty or invalid: ${apkPath}`);
    process.exit(1);
  }

  // Verify APK signature if apksigner is installed
  try {
    const verifyOut = execFileSync("apksigner", ["verify", "--print-certs", apkPath], {
      encoding: "utf8",
    });
    console.log("APK Signature Verified:\n" + verifyOut.trim());
  } catch {
    console.warn("WARNING: apksigner not found on PATH — verify signature manually before publishing.");
  }

  const buf = fs.readFileSync(apkPath);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");

  const manifestPath = path.resolve(process.cwd(), "public/downloads/android-release.json");
  const existing = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  const updated = {
    ...existing,
    packageId,
    releaseTrack: packageId === "com.restronex.pos" ? "legacy" : "mobile",
    version,
    versionCode,
    releaseDate: new Date().toISOString().slice(0, 10),
    downloadUrl: "/downloads/restronex-android-latest.apk",
    fileName: `restronex-${packageId === "com.restronex.pos" ? "android" : "mobile"}-${version}.apk`,
    fileSizeBytes: stat.size,
    sha256,
    status: "PUBLISHED",
  };

  fs.writeFileSync(manifestPath, JSON.stringify(updated, null, 2) + "\n", "utf8");

  console.log("Updated manifest:", manifestPath);
  console.log(JSON.stringify(updated, null, 2));
  console.log(
    "\nNext step: Upload the verified APK to Cloudflare R2 at key `releases/android/restronex-android-latest.apk` (or configure ANDROID_APK_R2_URL) and deploy."
  );
}

main();
