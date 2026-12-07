"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  HelpCircle,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import type { AndroidReleaseManifest } from "@/lib/android-release";

function formatMb(bytes: number): string {
  if (!bytes || bytes <= 0) return "Pending signed APK";
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

export default function AndroidDownloadClient({
  manifest,
}: {
  manifest: AndroidReleaseManifest;
}) {
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedSha, setCopiedSha] = useState(false);

  const isPublished = manifest.status === "PUBLISHED" && manifest.fileSizeBytes > 0;

  async function handleDownload() {
    setErrorMsg(null);
    setDownloading(true);
    setProgress(null);
    setDownloadedBytes(0);

    try {
      const res = await fetch(manifest.downloadUrl, { method: "GET" });
      if (!res.ok) {
        let message = `Download failed (HTTP ${res.status}).`;
        try {
          const data = await res.json();
          if (data?.message) message = data.message;
        } catch {
          // ignore non-JSON body
        }
        throw new Error(message);
      }

      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const data = await res.json();
        throw new Error(data?.message || "Signed APK is not available yet.");
      }

      const totalHeader = Number(res.headers.get("content-length") || manifest.fileSizeBytes || 0);
      if (!res.body) {
        const blob = await res.blob();
        triggerBlobSave(blob, manifest.fileName);
        setProgress(100);
        return;
      }

      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          setDownloadedBytes(received);
          if (totalHeader > 0) {
            setProgress(Math.min(100, Math.round((received / totalHeader) * 100)));
          }
        }
      }

      const blob = new Blob(chunks, { type: "application/vnd.android.package-archive" });
      triggerBlobSave(blob, manifest.fileName || "restronex-android-latest.apk");
      setProgress(100);
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          "Could not download the RestroNex Android APK. Check your connection and try again."
      );
    } finally {
      setDownloading(false);
    }
  }

  function triggerBlobSave(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function copySha256() {
    if (!manifest.sha256) return;
    try {
      await navigator.clipboard.writeText(manifest.sha256);
      setCopiedSha(true);
      setTimeout(() => setCopiedSha(false), 2000);
    } catch {
      // Clipboard blocked
    }
  }

  return (
    <div className="mx-auto max-w-[1100px] px-4 sm:px-6 lg:px-8 py-12 space-y-10">
      {/* Hero Card */}
      <section className="rounded-3xl border border-[var(--border)] bg-[var(--card)] p-6 sm:p-10 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-8">
          <div className="space-y-4 max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#16845B]/30 bg-[#16845B]/10 px-3.5 py-1 text-xs font-bold text-[#16845B]">
              <Smartphone className="h-3.5 w-3.5" />
              <span>OFFICIAL ANDROID APK · {manifest.packageId}</span>
            </div>

            <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-[var(--foreground)]">
              Download RestroNex POS for Android
            </h1>
            <p className="text-sm sm:text-base text-[var(--muted-foreground)] leading-relaxed">
              Run fast counter billing, Kitchen Display (KDS), barcode inventory, ESC/POS thermal
              receipt printing, and real-time multi-outlet sync directly on Android phones and POS
              tablets.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleDownload}
                disabled={downloading}
                className="inline-flex items-center gap-2.5 rounded-full bg-[#16845B] px-7 py-3.5 text-sm font-bold text-white hover:bg-[#116B49] disabled:opacity-60 transition shadow-sm cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>
                  {downloading
                    ? progress !== null
                      ? `Downloading (${progress}%)...`
                      : "Downloading APK..."
                    : "Download Android App (.apk)"}
                </span>
              </button>

              <a
                href={manifest.downloadUrl}
                download={manifest.fileName}
                className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--background)] px-5 py-3.5 text-xs font-semibold text-[var(--foreground)] hover:border-[#16845B] transition"
              >
                Direct APK Link
              </a>
            </div>

            {downloading && (
              <div className="space-y-1.5 pt-2 max-w-md">
                <div className="h-2 w-full rounded-full bg-[var(--muted)] overflow-hidden">
                  <div
                    className="h-full bg-[#16845B] transition-all duration-200"
                    style={{ width: `${progress ?? 35}%` }}
                  />
                </div>
                <div className="text-xs text-[var(--muted-foreground)]">
                  {progress !== null
                    ? `${progress}% downloaded (${formatMb(downloadedBytes)})`
                    : `Downloaded ${formatMb(downloadedBytes)}...`}
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs sm:text-sm text-[var(--foreground)]">
                <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">APK Download Status</div>
                  <div className="mt-0.5 text-[var(--muted-foreground)]">{errorMsg}</div>
                </div>
              </div>
            )}

            {!isPublished && !errorMsg && (
              <div className="mt-2 inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--muted)]/50 px-3.5 py-2 text-xs text-[var(--muted-foreground)]">
                <ShieldCheck className="h-4 w-4 text-[#16845B]" />
                <span>
                  Release manifest is staged for <strong className="text-[var(--foreground)]">v{manifest.version}</strong>. Signed binary upload pending owner release sign-off.
                </span>
              </div>
            )}
          </div>

          {/* Metadata Summary Card */}
          <div className="w-full lg:w-[360px] rounded-2xl border border-[var(--border)] bg-[var(--background)] p-5 space-y-3 text-xs">
            <div className="text-xs font-bold uppercase tracking-wider text-[#16845B]">
              Release Details
            </div>
            <div className="grid grid-cols-2 gap-y-2.5 gap-x-3">
              <span className="text-[var(--muted-foreground)]">Version</span>
              <span className="font-bold text-[var(--foreground)] text-right">
                v{manifest.version} (code {manifest.versionCode})
              </span>

              <span className="text-[var(--muted-foreground)]">File Size</span>
              <span className="font-bold text-[var(--foreground)] text-right">
                {formatMb(manifest.fileSizeBytes)}
              </span>

              <span className="text-[var(--muted-foreground)]">Release Date</span>
              <span className="font-bold text-[var(--foreground)] text-right">
                {manifest.releaseDate}
              </span>

              <span className="text-[var(--muted-foreground)]">Min Android</span>
              <span className="font-bold text-[var(--foreground)] text-right">
                {manifest.minimumAndroidVersion}
              </span>

              <span className="text-[var(--muted-foreground)]">Package ID</span>
              <span className="font-mono font-semibold text-[var(--foreground)] text-right">
                {manifest.packageId}
              </span>
            </div>

            <div className="pt-2 border-t border-[var(--border)] space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[var(--muted-foreground)] font-semibold">SHA-256 Checksum</span>
                {manifest.sha256 && (
                  <button
                    type="button"
                    onClick={copySha256}
                    className="inline-flex items-center gap-1 text-[#16845B] font-semibold hover:underline cursor-pointer"
                  >
                    {copiedSha ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedSha ? "Copied" : "Copy"}</span>
                  </button>
                )}
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-2 font-mono text-[11px] break-all text-[var(--foreground)]">
                {manifest.sha256 || "Pending signed release APK"}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Changelog & Security */}
      <div className="grid md:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 space-y-4">
          <h2 className="text-lg font-extrabold text-[var(--foreground)] flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-[#16845B]" />
            <span>What&apos;s New in v{manifest.version}</span>
          </h2>
          <ul className="space-y-2.5 text-sm text-[var(--muted-foreground)]">
            {manifest.releaseNotes.map((note, idx) => (
              <li key={idx} className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#16845B] shrink-0" />
                <span>{note}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 space-y-4">
          <h2 className="text-lg font-extrabold text-[var(--foreground)] flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#16845B]" />
            <span>Verified Official Distribution</span>
          </h2>
          <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
            This APK is served strictly over HTTPS from{" "}
            <span className="font-semibold text-[var(--foreground)]">restronexpos.com</span> and
            signed with the official RestroNex release key for{" "}
            <span className="font-mono text-xs text-[var(--foreground)]">{manifest.packageId}</span>.
          </p>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-3.5 text-xs space-y-1">
            <div className="font-bold text-[var(--foreground)]">Verify Checksum Locally</div>
            <code className="block font-mono text-[11px] text-[var(--muted-foreground)] break-all">
              shasum -a 256 {manifest.fileName}
            </code>
          </div>
        </section>
      </div>

      {/* Installation, Update & Troubleshooting */}
      <div className="grid md:grid-cols-3 gap-6">
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 space-y-3 md:col-span-2">
          <h2 className="text-lg font-extrabold text-[var(--foreground)]">
            Android Installation Instructions
          </h2>
          <ol className="space-y-2.5 text-sm text-[var(--muted-foreground)] list-decimal list-inside">
            <li>Open this official RESTRO NEX download page on your Android device.</li>
            <li>Tap <strong className="text-[var(--foreground)]">Download Android App (.apk)</strong>.</li>
            <li>Open the downloaded <code className="text-xs font-mono">{manifest.fileName}</code> file from your browser downloads or Files app.</li>
            <li>
              If Android prompts for permission, allow installation only for the browser or file
              manager you used (do not disable Android security protections globally).
            </li>
            <li>Tap <strong className="text-[var(--foreground)]">Install</strong>.</li>
            <li>Open <strong className="text-[var(--foreground)]">RESTRO NEX</strong> and sign in with your owner or staff account.</li>
          </ol>
          <p className="text-xs text-[var(--muted-foreground)] pt-1">
            Note: Android may display a standard notice because the APK is downloaded directly from
            restronexpos.com rather than through Google Play.
          </p>
        </section>

        <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 space-y-4">
          <div className="space-y-2">
            <h3 className="text-base font-extrabold text-[var(--foreground)] flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-[#16845B]" />
              <span>Updating Existing App</span>
            </h3>
            <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
              Download the latest APK and tap <strong>Update</strong>. Do not uninstall first —
              preserving the existing installation keeps your saved outlet selection and local
              preferences intact.
            </p>
          </div>

          <div className="space-y-2 pt-3 border-t border-[var(--border)]">
            <h3 className="text-base font-extrabold text-[var(--foreground)] flex items-center gap-2">
              <HelpCircle className="h-4 w-4 text-[#16845B]" />
              <span>Troubleshooting</span>
            </h3>
            <ul className="space-y-1.5 text-xs text-[var(--muted-foreground)]">
              <li>• <strong>App not installed:</strong> Ensure at least 200 MB free storage and remove any older <em>staging</em> build if switching to production.</li>
              <li>• <strong>Install blocked:</strong> Enable &ldquo;Install unknown apps&rdquo; solely for Chrome/Files during install.</li>
              <li>• <strong>Checksum mismatch:</strong> Re-download over stable Wi-Fi/4G.</li>
            </ul>
          </div>

          {manifest.legacyRelease && (
            <div className="space-y-1.5 pt-3 border-t border-[var(--border)]">
              <div className="text-xs font-extrabold text-[var(--foreground)]">
                Upgrading from Legacy {manifest.legacyRelease.packageId} (v{manifest.legacyRelease.version})?
              </div>
              <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
                {manifest.legacyRelease.note} Sync any pending offline POS drafts before removing
                the legacy app.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
