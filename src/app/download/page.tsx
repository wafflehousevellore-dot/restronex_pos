import React from "react";
import type { Metadata } from "next";
import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import AndroidDownloadClient from "@/components/marketing/AndroidDownloadClient";
import { loadAndroidReleaseManifest } from "@/lib/android-release";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Download RestroNex Android App (.apk) — Official POS Release",
  description:
    "Download the official RestroNex POS Android APK (com.restronex.pos) with SHA-256 verification, release notes, and installation instructions.",
  alternates: {
    canonical: "https://www.restronexpos.com/download",
  },
};

export default function DownloadPage() {
  const manifest = loadAndroidReleaseManifest();

  return (
    <div className="min-h-screen flex flex-col bg-[var(--background)] text-[var(--foreground)]">
      <Navbar />
      <main className="flex-1">
        <AndroidDownloadClient manifest={manifest} />
      </main>
      <Footer />
    </div>
  );
}
