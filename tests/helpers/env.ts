import fs from "node:fs";
import path from "node:path";

const FORBIDDEN_PROD_HOSTS = new Set(["restronexpos.com", "www.restronexpos.com"]);
const FORBIDDEN_SUPABASE_REF = "lyazkknncizzhqzamqmd";

function parseEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const out: Record<string, string> = {};
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      try {
        val = val.startsWith('"') ? JSON.parse(val) : val.slice(1, -1);
      } catch {
        val = val.slice(1, -1);
      }
    }
    out[key] = val;
  }
  return out;
}

export interface PlaywrightTestEnv {
  baseUrl: string;
  clerkSecretKey: string;
  clerkPublishableKey: string;
  razorpayKeySecret: string;
  razorpayKeyId: string;
  envSource: string;
}

let cachedEnv: PlaywrightTestEnv | null = null;

export function resolvePlaywrightEnv(): PlaywrightTestEnv {
  if (cachedEnv) return cachedEnv;

  const rootDir = process.cwd();
  const candidates = [
    process.env.PLAYWRIGHT_ENV_FILE?.trim(),
    path.join(rootDir, ".env.test.local"),
    path.join(rootDir, ".env.staging.local"),
    path.resolve(rootDir, "..", "restronex", ".env.staging.local"),
  ].filter((p): p is string => Boolean(p));

  const mergedFileEnv: Record<string, string> = {};
  const usedSources: string[] = [];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      const parsed = parseEnvFile(filePath);
      for (const [k, v] of Object.entries(parsed)) {
        if (!(k in mergedFileEnv) && v) {
          mergedFileEnv[k] = v;
        }
      }
      usedSources.push(path.basename(filePath));
    }
  }

  const getVar = (name: string): string =>
    (process.env[name]?.trim() || mergedFileEnv[name] || "").trim();

  const baseUrl = (
    process.env.PLAYWRIGHT_BASE_URL?.trim() ||
    process.env.TEST_APP_URL?.trim() ||
    "http://localhost:3001"
  ).replace(/\/$/, "");

  const parsedUrl = new URL(baseUrl);
  const host = parsedUrl.hostname.toLowerCase();
  if (FORBIDDEN_PROD_HOSTS.has(host) || host.endsWith(".restronexpos.com")) {
    throw new Error(`SAFETY ABORT: Production host (${host}) is forbidden for Playwright E2E.`);
  }

  const dbCheck = `${getVar("DATABASE_URL")} ${getVar("DIRECT_URL")}`.toLowerCase();
  if (baseUrl.toLowerCase().includes(FORBIDDEN_SUPABASE_REF) || dbCheck.includes(FORBIDDEN_SUPABASE_REF)) {
    throw new Error(
      `SAFETY ABORT: Production Supabase project (${FORBIDDEN_SUPABASE_REF}) is forbidden for Playwright E2E.`
    );
  }

  const clerkSecretKey = getVar("CLERK_SECRET_KEY");
  const clerkPublishableKey = getVar("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY") || getVar("CLERK_PUBLISHABLE_KEY");
  const razorpayKeySecret = getVar("RAZORPAY_KEY_SECRET");
  const razorpayKeyId = getVar("RAZORPAY_KEY_ID") || getVar("NEXT_PUBLIC_RAZORPAY_KEY_ID");

  if (clerkSecretKey && !clerkSecretKey.startsWith("sk_test_")) {
    throw new Error("SAFETY ABORT: CLERK_SECRET_KEY must be a Clerk test key (sk_test_*).");
  }
  if (clerkPublishableKey && !clerkPublishableKey.startsWith("pk_test_")) {
    throw new Error("SAFETY ABORT: CLERK_PUBLISHABLE_KEY must be a Clerk test key (pk_test_*).");
  }
  if (razorpayKeyId.startsWith("rzp_live_")) {
    throw new Error("SAFETY ABORT: Live Razorpay key (rzp_live_*) is forbidden for Playwright E2E.");
  }

  cachedEnv = {
    baseUrl,
    clerkSecretKey,
    clerkPublishableKey,
    razorpayKeySecret,
    razorpayKeyId,
    envSource: usedSources.join(",") || "process.env",
  };
  return cachedEnv;
}
