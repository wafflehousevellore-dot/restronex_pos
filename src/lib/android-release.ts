import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export interface AndroidReleaseManifest {
  packageId: string;
  version: string;
  versionCode: number;
  releaseDate: string;
  downloadUrl: string;
  fileName: string;
  fileSizeBytes: number;
  sha256: string | null;
  minimumAndroidVersion: string;
  status: "PUBLISHED" | "AWAITING_SIGNED_APK";
  releaseNotes: string[];
}

export const DEFAULT_ANDROID_RELEASE: AndroidReleaseManifest = {
  packageId: "com.restronex.pos",
  version: "1.0.0",
  versionCode: 1,
  releaseDate: "2026-12-07",
  downloadUrl: "/downloads/restronex-android-latest.apk",
  fileName: "restronex-android-1.0.0.apk",
  fileSizeBytes: 0,
  sha256: null,
  minimumAndroidVersion: "Android 8.0 (API 26)",
  status: "AWAITING_SIGNED_APK",
  releaseNotes: [
    "Full POS counter billing with add-ons, discounts, GST minor-unit math, and offline draft queue",
    "Live Kitchen Display System (KDS) & SSE cross-platform realtime synchronization",
    "Inventory barcode scanning, stock transfers, suppliers & wholesale bulk sales",
    "ESC/POS Bluetooth & LAN thermal printing, KOT, receipt print, and order reprints",
    "Global Light, Dark, and System appearance synced across web and mobile",
  ],
};

export function getPublicApkPath(): string {
  return path.join(process.cwd(), "public", "downloads", "restronex-android-latest.apk");
}

export function getManifestFilePath(): string {
  return path.join(process.cwd(), "public", "downloads", "android-release.json");
}

export function resolveR2ApkUrl(): string | null {
  const explicit = process.env.ANDROID_APK_R2_URL?.trim();
  if (explicit && explicit.startsWith("https://")) {
    return explicit;
  }
  const r2Domain = process.env.CLOUDFLARE_R2_PUBLIC_DOMAIN?.trim();
  if (r2Domain) {
    const clean = r2Domain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    return `https://${clean}/releases/android/restronex-android-latest.apk`;
  }
  return null;
}

export function loadAndroidReleaseManifest(): AndroidReleaseManifest {
  let base: AndroidReleaseManifest = { ...DEFAULT_ANDROID_RELEASE };
  const manifestPath = getManifestFilePath();
  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      base = { ...base, ...parsed };
    } catch {
      // Fall back to default manifest
    }
  }

  const apkPath = getPublicApkPath();
  if (fs.existsSync(apkPath)) {
    const stat = fs.statSync(apkPath);
    if (stat.isFile() && stat.size > 0) {
      base.fileSizeBytes = stat.size;
      if (!base.sha256) {
        const hash = crypto.createHash("sha256");
        hash.update(fs.readFileSync(apkPath));
        base.sha256 = hash.digest("hex");
      }
      base.status = "PUBLISHED";
    }
  } else if (resolveR2ApkUrl() && base.fileSizeBytes > 0 && base.sha256) {
    base.status = "PUBLISHED";
  }

  return base;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "Pending signed APK";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}
