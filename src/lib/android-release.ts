import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export interface LegacyAndroidReleaseInfo {
  packageId: string;
  version: string;
  versionCode: number;
  releaseDate: string;
  fileSizeBytes: number;
  fileSha256: string;
  certSha256: string;
  note: string;
}

export interface AndroidReleaseManifest {
  packageId: string;
  releaseTrack: "legacy" | "mobile";
  version: string;
  versionCode: number;
  releaseDate: string;
  downloadUrl: string;
  fileName: string;
  fileSizeBytes: number;
  sha256: string | null;
  certSha256?: string | null;
  minimumAndroidVersion: string;
  status: "PUBLISHED" | "AWAITING_SIGNED_APK";
  releaseNotes: string[];
  legacyRelease?: LegacyAndroidReleaseInfo;
}

export const DEFAULT_ANDROID_RELEASE: AndroidReleaseManifest = {
  packageId: "com.restronex.mobile",
  releaseTrack: "mobile",
  version: "1.1.0",
  versionCode: 2,
  releaseDate: "2026-12-07",
  downloadUrl: "/downloads/restronex-mobile-latest.apk",
  fileName: "restronex-mobile-1.1.0.apk",
  fileSizeBytes: 0,
  sha256: null,
  certSha256: null,
  minimumAndroidVersion: "Android 8.0 (API 26)",
  status: "AWAITING_SIGNED_APK",
  releaseNotes: [
    "Full POS counter billing with add-ons, discounts, GST minor-unit math, and offline draft queue",
    "Live Kitchen Display System (KDS) & SSE cross-platform realtime synchronization",
    "Inventory barcode scanning, stock transfers, suppliers & wholesale bulk sales",
    "ESC/POS Bluetooth & LAN thermal printing, KOT, receipt print, and order reprints",
    "Global Light, Dark, and System appearance synced across web and mobile",
  ],
  legacyRelease: {
    packageId: "com.restronex.pos",
    version: "1.0.0",
    versionCode: 1,
    releaseDate: "2026-12-06",
    fileSizeBytes: 110446688,
    fileSha256: "d7b893e9af88b65b18e7c340677a0a718c9a900d13bba191680666af2d699753",
    certSha256: "06587dcbe3d7187c5252d0cd5c5aee82a721cfd35e0143e666774bd25a3cbc48",
    note: "Legacy v1.0.0 package preserved intact. Installing com.restronex.mobile creates a clean side-by-side install; sign in with your existing account to sync all cloud data automatically.",
  },
};

export function getPublicApkPath(track: "mobile" | "legacy" = "mobile"): string {
  const fileName =
    track === "legacy" ? "restronex-android-latest.apk" : "restronex-mobile-latest.apk";
  return path.join(process.cwd(), "public", "downloads", fileName);
}

export function getManifestFilePath(track: "mobile" | "legacy" = "mobile"): string {
  const fileName =
    track === "legacy" ? "android-release-legacy.json" : "android-release.json";
  return path.join(process.cwd(), "public", "downloads", fileName);
}

const TRUSTED_GITHUB_RELEASE_PREFIX = "/wafflehousevellore-dot/restronex_pos/releases/download/";

/**
 * Validates that an external APK download URL uses HTTPS, has no embedded credentials,
 * has no query/fragment injection, and points strictly to a release asset under
 * https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/<tag>/<asset>.apk.
 */
export function validateHostedApkUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.port !== "") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;
  if (parsed.hostname.toLowerCase() !== "github.com") return null;

  const pathname = parsed.pathname;
  if (!pathname.startsWith(TRUSTED_GITHUB_RELEASE_PREFIX) || !pathname.endsWith(".apk")) {
    return null;
  }
  const rest = pathname.slice(TRUSTED_GITHUB_RELEASE_PREFIX.length);
  const segments = rest.split("/").filter(Boolean);
  if (segments.length !== 2 || segments.some((s) => s === "." || s === ".." || s.includes(".."))) {
    return null;
  }

  return parsed.toString();
}

/**
 * Resolves the verified HTTPS GitHub Releases APK asset URL for the requested track.
 * Uses ANDROID_MOBILE_APK_URL (or ANDROID_LEGACY_APK_URL) with no Cloudflare R2 fallback.
 */
export function resolveAndroidApkUrl(track: "mobile" | "legacy" = "mobile"): string | null {
  const raw =
    track === "legacy"
      ? process.env.ANDROID_LEGACY_APK_URL
      : process.env.ANDROID_MOBILE_APK_URL;
  return validateHostedApkUrl(raw);
}

export function loadAndroidReleaseManifest(
  track: "mobile" | "legacy" = "mobile"
): AndroidReleaseManifest {
  let base: AndroidReleaseManifest = { ...DEFAULT_ANDROID_RELEASE };
  const manifestPath = getManifestFilePath(track);
  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      base = { ...base, ...parsed };
    } catch {
      // Fall back to default manifest
    }
  }

  const apkPath = getPublicApkPath(track);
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
  } else if (resolveAndroidApkUrl(track) && base.fileSizeBytes > 0 && base.sha256) {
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
