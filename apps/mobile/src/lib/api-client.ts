import { logger } from "./logger";

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export interface ApiClientConfig {
  baseUrl: string;
  getAuthToken: () => Promise<string | null>;
  getTenantId: () => string | null;
  timeoutMs?: number;
}

export class RestroNexApiClient {
  private baseUrl: string;
  private getAuthToken: () => Promise<string | null>;
  private getTenantId: () => string | null;
  private timeoutMs: number;

  constructor(config: ApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.getAuthToken = config.getAuthToken;
    this.getTenantId = config.getTenantId;
    this.timeoutMs = config.timeoutMs ?? 15000;
  }

  setAuthProvider(
    getAuthToken: () => Promise<string | null>,
    getTenantId: () => string | null
  ) {
    this.getAuthToken = getAuthToken;
    this.getTenantId = getTenantId;
  }

  async request<T>(
    path: string,
    options: {
      method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
      body?: unknown;
      headers?: Record<string, string>;
      idempotencyKey?: string;
    } = {}
  ): Promise<T> {
    const method = options.method ?? "GET";
    const token = await this.getAuthToken();
    const tenantId = this.getTenantId();

    const headers: Record<string, string> = {
      Accept: "application/json",
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(tenantId ? { "x-tenant-id": tenantId } : {}),
      ...(options.idempotencyKey ? { "x-idempotency-key": options.idempotencyKey } : {}),
      ...(options.headers ?? {}),
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const url = `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
      const res = await fetch(url, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });

      const text = await res.text();
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = { raw: text };
      }

      if (!res.ok) {
        const msg = data?.error || data?.message || `Request failed (${res.status})`;
        logger.warn("api_error", { path, method, status: res.status, msg });
        throw new ApiError(msg, res.status, data?.code);
      }

      return data as T;
    } catch (err: any) {
      if (err instanceof ApiError) throw err;
      if (err?.name === "AbortError") {
        throw new ApiError("Request timed out. Check your connection.", 408, "TIMEOUT");
      }
      throw new ApiError(err?.message || "Network request failed", 0, "NETWORK_ERROR");
    } finally {
      clearTimeout(timer);
    }
  }

  get<T>(path: string, headers?: Record<string, string>) {
    return this.request<T>(path, { method: "GET", headers });
  }

  post<T>(path: string, body?: unknown, idempotencyKey?: string) {
    return this.request<T>(path, { method: "POST", body, idempotencyKey });
  }

  patch<T>(path: string, body?: unknown, idempotencyKey?: string) {
    return this.request<T>(path, { method: "PATCH", body, idempotencyKey });
  }
}

const PRODUCTION_API_BASE_URL = "https://www.restronexpos.com";

function isPrivateOrLocalUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?(\/|$)/i.test(
    url
  );
}

export function resolveApiBaseUrl(): string {
  const appEnv = process.env.EXPO_PUBLIC_APP_ENV || "development";
  const isProdEnv = appEnv === "production";
  const configured =
    process.env.EXPO_PUBLIC_API_BASE_URL ||
    (isProdEnv ? PRODUCTION_API_BASE_URL : "http://127.0.0.1:3005");

  if (isProdEnv) {
    if (!configured.startsWith("https://") || isPrivateOrLocalUrl(configured)) {
      throw new Error(
        `Invalid production EXPO_PUBLIC_API_BASE_URL: must be an HTTPS public domain (got "${configured}")`
      );
    }
    return configured.replace(/\/+$/, "");
  }

  // On physical Android/iOS devices running via Metro LAN, 127.0.0.1 points to the phone itself.
  // If Metro hostUri is a LAN IP (not localhost/127.0.0.1), rewrite 127.0.0.1 -> Metro host IP.
  try {
    if (typeof navigator !== "undefined" && navigator.product === "ReactNative") {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const Constants = require("expo-constants").default;
      const hostUri = Constants?.expoConfig?.hostUri as string | undefined;
      const metroHost = hostUri ? hostUri.split(":")[0] : null;
      if (
        metroHost &&
        metroHost !== "localhost" &&
        metroHost !== "127.0.0.1" &&
        (configured.includes("127.0.0.1") || configured.includes("localhost"))
      ) {
        return configured.replace(/127\.0\.0\.1|localhost/, metroHost);
      }
    }
  } catch {
    // ignore in non-Expo test runners
  }
  return configured;
}
