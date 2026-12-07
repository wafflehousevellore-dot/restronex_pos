import { NextResponse } from "next/server";
import { loadAndroidReleaseManifest } from "@/lib/android-release";

export const dynamic = "force-dynamic";

export async function GET() {
  const manifest = loadAndroidReleaseManifest();
  return NextResponse.json(manifest, {
    headers: {
      "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
    },
  });
}
