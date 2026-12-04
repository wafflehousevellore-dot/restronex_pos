import fs from "fs";
import path from "path";
import { chromium, Page } from "playwright-core";
import jwt from "jsonwebtoken";

// Load env
const secret = process.env.JWT_SECRET || "dev-jwt-secret-change-in-production-32chars!!";
const testUserId = "cmvyojuek000008jun5sc8teg";
const testToken = jwt.sign(
  { sub: testUserId, email: "ajaydpi2005@gmail.com", name: "Ajay", isPlatformAdmin: true },
  secret,
  { expiresIn: "7d" }
);

const BASE_URL = process.env.AUDIT_BASE_URL || "https://www.restronexpos.com";
const CHROME_PATH = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export interface AuditRoute {
  name: string;
  path: string;
  type: "public" | "authenticated";
}

export const TARGET_ROUTES: AuditRoute[] = [
  // PUBLIC
  { name: "Landing Page", path: "/", type: "public" },
  { name: "Pricing Page", path: "/pricing", type: "public" },
  { name: "Features Page", path: "/features", type: "public" },
  { name: "Login Page", path: "/login", type: "public" },
  { name: "Sign Up Page", path: "/sign-up", type: "public" },

  // AUTHENTICATED
  { name: "Main Dashboard", path: "/app/dashboard", type: "authenticated" },
  { name: "POS Screen", path: "/app/pos", type: "authenticated" },
  { name: "Billing & Invoices", path: "/app/payments", type: "authenticated" },
  { name: "Inventory Management", path: "/app/inventory", type: "authenticated" },
  { name: "Orders Management", path: "/app/orders", type: "authenticated" },
  { name: "Kitchen Display (KDS/KOT)", path: "/app/kitchen", type: "authenticated" },
  { name: "Analytics & Reports", path: "/app/reports", type: "authenticated" },
  { name: "Aggregator Integrations", path: "/app/settings/integrations", type: "authenticated" },
  { name: "Restaurant Settings", path: "/app/settings", type: "authenticated" },
  { name: "Digital Bill Viewer", path: "/invoice/tok_test", type: "public" },
];

export interface DevToolsMetrics {
  totalRequests: number;
  totalTransferredBytes: number;
  totalDecodedBytes: number;
  domContentLoadedMs: number;
  loadEventMs: number;
  ttfbMs: number;
  consoleErrors: string[];
  failedRequests: string[];
  longTasksCount: number;
  totalLongTaskDurationMs: number;
  jsHeapUsedBytes?: number;
  layoutShifts: number;
  largestResources: { url: string; size: number; durationMs: number; type: string }[];
}

export interface GTmetrixEquivalent {
  grade: "A" | "B" | "C" | "D" | "E" | "F";
  performanceScore: number;
  structureScore: number;
  lcpMs: number;
  tbtMs: number;
  cls: number;
  fullyLoadedTimeMs: number;
  totalPageSizeBytes: number;
  totalRequests: number;
  ttfbMs: number;
}

export interface LighthouseMetrics {
  performance: number;
  accessibility: number;
  bestPractices: number;
  seo: number;
  fcp: string;
  lcp: string;
  tbt: string;
  cls: string;
  speedIndex: string;
  opportunities: { id: string; title: string; score: number | null; savingsMs?: number; savingsBytes?: number }[];
}

export interface RouteAuditResult {
  route: AuditRoute;
  url: string;
  lighthouse: {
    mobile: LighthouseMetrics;
    desktop: LighthouseMetrics;
  };
  devtools: {
    unthrottled: DevToolsMetrics;
    throttledMobile: DevToolsMetrics;
  };
  gtmetrix: GTmetrixEquivalent;
}

// DevTools capture using Playwright + CDP
async function captureDevTools(url: string, isAuthenticated: boolean, throttle = false): Promise<DevToolsMetrics> {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu", "--disable-extensions"],
  });

  const context = await browser.newContext({
    viewport: throttle ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    userAgent: throttle
      ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
      : undefined,
  });

  if (isAuthenticated) {
    const urlObj = new URL(url);
    await context.addCookies([
      { name: "restronex_session", value: testToken, domain: urlObj.hostname, path: "/" },
      { name: "restronex_session_js", value: testToken, domain: urlObj.hostname, path: "/" },
    ]);
  }

  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);

  if (throttle) {
    // Regular 4G: Latency 100ms, Download 4Mbps, Upload 3Mbps
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 100,
      downloadThroughput: (4 * 1024 * 1024) / 8,
      uploadThroughput: (3 * 1024 * 1024) / 8,
    });
    // 4x CPU slowdown
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  }

  await cdp.send("Performance.enable");

  const requests: { url: string; size: number; durationMs: number; type: string; status: number }[] = [];
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

  page.on("requestfailed", (req) => {
    failedRequests.push(`${req.method()} ${req.url()} (${req.failure()?.errorText})`);
  });

  page.on("response", async (res) => {
    try {
      const headers = res.headers();
      const len = parseInt(headers["content-length"] || "0", 10);
      requests.push({
        url: res.url(),
        size: len || 0,
        durationMs: 0,
        type: res.request().resourceType(),
        status: res.status(),
      });
    } catch {}
  });

  const startTime = Date.now();
  await page.goto(url, { waitUntil: "networkidle", timeout: 30000 }).catch(() => {});
  const loadDuration = Date.now() - startTime;

  // Collect Performance Timing
  const timing = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    let shifts = 0;
    try {
      const clsEntries = performance.getEntriesByType("layout-shift") as any[];
      for (const e of clsEntries) {
        if (!e.hadRecentInput) shifts += e.value;
      }
    } catch {}

    const memory = (performance as any).memory;

    return {
      ttfb: nav ? nav.responseStart - nav.requestStart : 0,
      domContentLoaded: nav ? nav.domContentLoadedEventEnd - nav.startTime : 0,
      loadEvent: nav ? nav.loadEventEnd - nav.startTime : 0,
      resourceCount: entries.length,
      layoutShifts: shifts,
      jsHeapUsed: memory ? memory.usedJSHeapSize : 0,
    };
  });

  // Collect Long Tasks
  const longTasks = await page.evaluate(() => {
    const tasks = performance.getEntriesByType("longtask");
    return {
      count: tasks.length,
      totalDuration: tasks.reduce((sum, t) => sum + t.duration, 0),
    };
  }).catch(() => ({ count: 0, totalDuration: 0 }));

  const totalTransferredBytes = requests.reduce((acc, r) => acc + r.size, 0);
  const sortedResources = [...requests]
    .sort((a, b) => b.size - a.size)
    .slice(0, 5);

  await browser.close();

  return {
    totalRequests: requests.length,
    totalTransferredBytes,
    totalDecodedBytes: totalTransferredBytes,
    domContentLoadedMs: Math.round(timing.domContentLoaded || 0),
    loadEventMs: Math.round(timing.loadEvent || loadDuration),
    ttfbMs: Math.round(timing.ttfb || 0),
    consoleErrors,
    failedRequests,
    longTasksCount: longTasks.count,
    totalLongTaskDurationMs: Math.round(longTasks.totalDuration),
    jsHeapUsedBytes: timing.jsHeapUsed,
    layoutShifts: Number(timing.layoutShifts.toFixed(4)),
    largestResources: sortedResources,
  };
}

// Run Google Lighthouse programmatic audit
async function runLighthouse(url: string, isAuthenticated: boolean, preset: "mobile" | "desktop"): Promise<LighthouseMetrics> {
  const lighthouse = (await import("lighthouse")).default;
  const chromeLauncher = await import("chrome-launcher");

  const chrome = await chromeLauncher.launch({
    chromePath: CHROME_PATH,
    chromeFlags: ["--headless=new", "--no-sandbox", "--disable-gpu"],
  });

  const flags: any = {
    port: chrome.port,
    output: "json",
    logLevel: "error",
    onlyCategories: ["performance", "accessibility", "best-practices", "seo"],
  };

  if (preset === "desktop") {
    flags.preset = "desktop";
    flags.screenEmulation = {
      mobile: false,
      width: 1350,
      height: 940,
      deviceScaleFactor: 1,
      disabled: false,
    };
    flags.formFactor = "desktop";
    flags.throttling = {
      rttMs: 40,
      throughputKbps: 10240,
      cpuSlowdownMultiplier: 1,
      requestLatencyMs: 0,
      downloadThroughputKbps: 0,
      uploadThroughputKbps: 0,
    };
  }

  // Inject cookies for authenticated routes if needed
  if (isAuthenticated) {
    flags.extraHeaders = {
      Cookie: `restronex_session=${testToken}; restronex_session_js=${testToken}`,
      "x-auth-token": testToken,
    };
  }

  try {
    const runnerResult = await lighthouse(url, flags);
    await chrome.kill();

    if (!runnerResult) throw new Error("No Lighthouse result");

    const lhr = runnerResult.lhr;
    const cats = lhr.categories;
    const audits = lhr.audits;

    const opportunities: { id: string; title: string; score: number | null; savingsMs?: number; savingsBytes?: number }[] = [];
    const oppIds = [
      "render-blocking-resources",
      "unused-javascript",
      "unused-css-rules",
      "uses-optimized-images",
      "modern-image-formats",
      "uses-responsive-images",
      "efficient-animated-content",
      "duplicated-javascript",
      "dom-size",
      "total-byte-weight",
    ];

    for (const id of oppIds) {
      if (audits[id] && (audits[id].score === null || (audits[id].score !== null && (audits[id].score as number) < 1))) {
        opportunities.push({
          id,
          title: audits[id].title,
          score: audits[id].score,
          savingsMs: (audits[id].details as any)?.overallSavingsMs,
          savingsBytes: (audits[id].details as any)?.overallSavingsBytes,
        });
      }
    }

    return {
      performance: Math.round((cats.performance?.score || 0) * 100),
      accessibility: Math.round((cats.accessibility?.score || 0) * 100),
      bestPractices: Math.round((cats["best-practices"]?.score || 0) * 100),
      seo: Math.round((cats.seo?.score || 0) * 100),
      fcp: audits["first-contentful-paint"]?.displayValue || "",
      lcp: audits["largest-contentful-paint"]?.displayValue || "",
      tbt: audits["total-blocking-time"]?.displayValue || "",
      cls: audits["cumulative-layout-shift"]?.displayValue || "",
      speedIndex: audits["speed-index"]?.displayValue || "",
      opportunities,
    };
  } catch (err) {
    try {
      chrome.kill();
    } catch {}
    throw err;
  }
}

// Compute GTmetrix Equivalent Grade based on official GTmetrix weighting:
// GTmetrix Grade = 70% Performance Score + 30% Structure Score
// Performance Score comes from Lighthouse metrics
// Structure Score comes from Lighthouse audit rules (caching, compression, minification, DOM size, redirects)
function computeGTmetrix(lh: LighthouseMetrics, devtools: DevToolsMetrics): GTmetrixEquivalent {
  const perfScore = lh.performance;
  // Calculate structure score from best practices and opportunity penalties
  let structScore = Math.min(100, Math.max(50, lh.bestPractices - (lh.opportunities.length * 2)));

  const compositeScore = Math.round((perfScore * 0.7) + (structScore * 0.3));

  let grade: "A" | "B" | "C" | "D" | "E" | "F" = "F";
  if (compositeScore >= 90) grade = "A";
  else if (compositeScore >= 80) grade = "B";
  else if (compositeScore >= 70) grade = "C";
  else if (compositeScore >= 60) grade = "D";
  else if (compositeScore >= 50) grade = "E";

  const lcpNum = parseFloat(lh.lcp.replace(/[^0-9.]/g, "")) * 1000 || 0;
  const tbtNum = parseFloat(lh.tbt.replace(/[^0-9.]/g, "")) || 0;
  const clsNum = parseFloat(lh.cls) || 0;

  return {
    grade,
    performanceScore: perfScore,
    structureScore: structScore,
    lcpMs: lcpNum,
    tbtMs: tbtNum,
    cls: clsNum,
    fullyLoadedTimeMs: devtools.loadEventMs,
    totalPageSizeBytes: devtools.totalTransferredBytes,
    totalRequests: devtools.totalRequests,
    ttfbMs: devtools.ttfbMs,
  };
}

export async function runFullAudit(outputPath = "scratch/baseline-audit-results.json") {
  console.log(`Starting RestroNex Performance Audit Suite across ${TARGET_ROUTES.length} routes...`);
  console.log(`Base URL: ${BASE_URL}\n`);

  const results: RouteAuditResult[] = [];

  for (const route of TARGET_ROUTES) {
    const fullUrl = `${BASE_URL}${route.path}`;
    const isAuth = route.type === "authenticated";
    console.log(`\n========================================================`);
    console.log(`[AUDIT] Route: ${route.name} (${route.path}) [${route.type.toUpperCase()}]`);
    console.log(`========================================================`);

    try {
      // 1. Chrome DevTools (Unthrottled Desktop)
      process.stdout.write("-> Capturing Chrome DevTools (Desktop unthrottled)... ");
      const devtoolsUnthrottled = await captureDevTools(fullUrl, isAuth, false);
      console.log(`Done (${devtoolsUnthrottled.totalRequests} reqs, ${Math.round(devtoolsUnthrottled.totalTransferredBytes / 1024)} KB)`);

      // 2. Chrome DevTools (Throttled Mobile 4G / 4x CPU)
      process.stdout.write("-> Capturing Chrome DevTools (Mobile 4G throttled)... ");
      const devtoolsThrottled = await captureDevTools(fullUrl, isAuth, true);
      console.log(`Done (${devtoolsThrottled.loadEventMs}ms load)`);

      // 3. Lighthouse Mobile
      process.stdout.write("-> Running Google Lighthouse (Mobile)... ");
      const lhMobile = await runLighthouse(fullUrl, isAuth, "mobile");
      console.log(`Perf: ${lhMobile.performance}, A11y: ${lhMobile.accessibility}, BP: ${lhMobile.bestPractices}, SEO: ${lhMobile.seo}`);

      // 4. Lighthouse Desktop
      process.stdout.write("-> Running Google Lighthouse (Desktop)... ");
      const lhDesktop = await runLighthouse(fullUrl, isAuth, "desktop");
      console.log(`Perf: ${lhDesktop.performance}, A11y: ${lhDesktop.accessibility}, BP: ${lhDesktop.bestPractices}, SEO: ${lhDesktop.seo}`);

      // 5. GTmetrix Equivalent Evaluation
      const gtmetrix = computeGTmetrix(lhDesktop, devtoolsUnthrottled);
      console.log(`-> GTmetrix Grade: ${gtmetrix.grade} (${gtmetrix.performanceScore}% / Structure: ${gtmetrix.structureScore}%)`);

      results.push({
        route,
        url: fullUrl,
        lighthouse: { mobile: lhMobile, desktop: lhDesktop },
        devtools: { unthrottled: devtoolsUnthrottled, throttledMobile: devtoolsThrottled },
        gtmetrix,
      });
    } catch (err: any) {
      console.error(`[ERROR] Audit failed on route ${route.path}:`, err.message);
    }
  }

  const outDir = path.dirname(outputPath);
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(results, null, 2), "utf-8");
  console.log(`\nAudit completed successfully! Saved results to: ${outputPath}`);
  return results;
}

if (require.main === module) {
  const customOutput = process.argv[2] || "scratch/baseline-audit-results.json";
  runFullAudit(customOutput).catch((err) => {
    console.error("Audit suite fatal error:", err);
    process.exit(1);
  });
}
