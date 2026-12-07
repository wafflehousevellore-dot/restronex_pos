import fs from "node:fs";
import { NextResponse } from "next/server";
import {
  getPublicApkPath,
  loadAndroidReleaseManifest,
  resolveAndroidApkUrl,
} from "@/lib/android-release";

export const dynamic = "force-dynamic";

export async function GET() {
  const manifest = loadAndroidReleaseManifest("mobile");
  const hostedApkUrl = resolveAndroidApkUrl("mobile");

  if (hostedApkUrl && manifest.status === "PUBLISHED") {
    return NextResponse.redirect(hostedApkUrl, {
      status: 302,
      headers: {
        "Cache-Control": "public, max-age=300",
        "X-RestroNex-Package": manifest.packageId,
        "X-RestroNex-Version": manifest.version,
      },
    });
  }

  const apkPath = getPublicApkPath("mobile");
  if (fs.existsSync(apkPath)) {
    const stat = fs.statSync(apkPath);
    if (stat.isFile() && stat.size > 0) {
      const fileBuffer = fs.readFileSync(apkPath);
      return new NextResponse(fileBuffer, {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.android.package-archive",
          "Content-Disposition": `attachment; filename="${manifest.fileName || "restronex-mobile-latest.apk"}"`,
          "Content-Length": String(stat.size),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "public, max-age=300",
          ...(manifest.sha256 ? { "X-Checksum-SHA256": manifest.sha256 } : {}),
        },
      });
    }
  }

  return NextResponse.json(
    {
      error: "APK_NOT_PUBLISHED",
      message:
        "The signed production Android APK (com.restronex.mobile) has not been uploaded yet. Please check back shortly or contact RestroNex support.",
      packageId: manifest.packageId,
      version: manifest.version,
    },
    { status: 503 }
  );
}
