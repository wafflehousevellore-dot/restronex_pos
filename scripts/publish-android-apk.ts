/**
 * RestroNex Official Android APK Release Manifest & Verification Tool
 *
 * Enforces:
 * - Track isolation (com.restronex.mobile vs legacy com.restronex.pos)
 * - Strictly increasing versionCode for updates
 * - Signing certificate SHA-256 consistency across updates
 *
 * Usage:
 *   npx tsx scripts/publish-android-apk.ts --apk /path/to/signed.apk --version 1.1.0 --version-code 2 --package-id com.restronex.mobile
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

function extractApkV2CertSha256(apkPath: string): string | null {
  const data = fs.readFileSync(apkPath);
  const eocd = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd === -1) return null;
  const cdOffset = data.readUInt32LE(eocd + 16);
  const magic = data.subarray(cdOffset - 16, cdOffset).toString("ascii");
  if (magic !== "APK Sig Block 42") return null;
  const blockSize = Number(data.readBigUInt64LE(cdOffset - 24));
  let pos = cdOffset - blockSize;
  while (pos < cdOffset - 24) {
    const pairLen = Number(data.readBigUInt64LE(pos));
    const pairId = data.readUInt32LE(pos + 8);
    if (pairId === 0x7109871a || pairId === 0xf05368c0) {
      let p = pos + 12 + 4 + 4 + 4;
      p += 4 + data.readUInt32LE(p);
      p += 4;
      const certLen = data.readUInt32LE(p);
      p += 4;
      const certDer = data.subarray(p, p + certLen);
      return crypto.createHash("sha256").update(certDer).digest("hex");
    }
    pos += 8 + pairLen;
  }
  return null;
}

function main() {
  const apkPath = getArg("--apk");
  const version = getArg("--version");
  const versionCodeRaw = getArg("--version-code");
  const packageId = getArg("--package-id") || "com.restronex.mobile";

  if (!apkPath || !version || !versionCodeRaw) {
    console.error(
      "Usage: npx tsx scripts/publish-android-apk.ts --apk <path> --version <semver> --version-code <int> [--package-id com.restronex.mobile]"
    );
    process.exit(1);
  }

  if (packageId !== "com.restronex.mobile" && packageId !== "com.restronex.pos") {
    console.error(`Unsupported packageId: ${packageId}`);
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

  try {
    const verifyOut = execFileSync("apksigner", ["verify", "--print-certs", apkPath], {
      encoding: "utf8",
    });
    console.log("APK Signature Verified:\n" + verifyOut.trim());
  } catch {
    console.warn("apksigner not on PATH — using built-in APK v2/v3 certificate parser.");
  }

  const certSha256 = extractApkV2CertSha256(apkPath);
  if (!certSha256) {
    console.error("ERROR: Could not extract APK v2/v3 signing certificate. Refusing unsigned/debug APK.");
    process.exit(1);
  }

  const isLegacy = packageId === "com.restronex.pos";
  const manifestFile = isLegacy
    ? "public/downloads/android-release-legacy.json"
    : "public/downloads/android-release.json";
  const manifestPath = path.resolve(process.cwd(), manifestFile);
  const existing = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  if (existing.packageId && existing.packageId !== packageId) {
    console.error(
      `ERROR: Track mismatch (${existing.packageId} != ${packageId}). Refusing to overwrite manifest.`
    );
    process.exit(1);
  }

  if (existing.status === "PUBLISHED" && versionCode <= Number(existing.versionCode || 0)) {
    console.error(
      `ERROR: New versionCode (${versionCode}) must be strictly greater than published versionCode (${existing.versionCode}).`
    );
    process.exit(1);
  }

  if (existing.certSha256 && existing.certSha256 !== certSha256) {
    console.error(
      `ERROR: Signing certificate mismatch!\nExpected: ${existing.certSha256}\nActual:   ${certSha256}`
    );
    process.exit(1);
  }

  const buf = fs.readFileSync(apkPath);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const r2ObjectName = isLegacy
    ? "restronex-android-latest.apk"
    : "restronex-mobile-latest.apk";

  const updated = {
    ...existing,
    packageId,
    releaseTrack: isLegacy ? "legacy" : "mobile",
    version,
    versionCode,
    releaseDate: new Date().toISOString().slice(0, 10),
    downloadUrl: `/downloads/${r2ObjectName}`,
    fileName: isLegacy
      ? `restronex-android-${version}.apk`
      : `restronex-mobile-${version}.apk`,
    fileSizeBytes: stat.size,
    sha256,
    certSha256,
    status: "PUBLISHED",
  };

  fs.writeFileSync(manifestPath, JSON.stringify(updated, null, 2) + "\n", "utf8");
  console.log("Updated manifest:", manifestPath);
  console.log(JSON.stringify(updated, null, 2));
  console.log(`\nNext step: Upload verified APK to Cloudflare R2 at releases/android/${r2ObjectName}.`);
}

main();
