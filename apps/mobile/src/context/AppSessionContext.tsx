import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import NetInfo from "@react-native-community/netinfo";
import { AppState } from "react-native";
import { useAuth, useSession } from "@clerk/clerk-expo";
import { useQueryClient } from "@tanstack/react-query";
import { logger } from "@/lib/logger";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import type { MobileContextResponse, OutletSummary } from "@restronex/shared-types";
import { ApiError, RestroNexApiClient, resolveApiBaseUrl } from "@/lib/api-client";
import { getOfflineQueue, syncOfflineQueue } from "@/lib/offline-queue";
import {
  CrossPlatformSyncEngine,
  connectLiveSignalWebSocket,
  connectRealtimeSseStream,
  queryKeysForLiveKinds,
  type SyncReason,
  type SyncSnapshot,
  type SyncTransportMode,
} from "@/lib/realtime-sync";
import {
  getStoredOutletId,
  getStoredTenantId,
  setStoredOutletId,
  setStoredTenantId,
} from "@/lib/storage";
import { clearUserScopedStorage, setSessionScopeUser } from "@/lib/session-scope";
import { prefetchMenu } from "@/lib/menu-query";
import { ToastBanner, NetworkBanner } from "@/components/ui";
import { useTheme } from "@/theme/ThemeProvider";

interface AppSessionValue {
  api: RestroNexApiClient;
  context: MobileContextResponse | null;
  activeTenantId: string | null;
  activeOutletId: string | null;
  activeOutlet: OutletSummary | null;
  loadingContext: boolean;
  contextError: string | null;
  contextErrorCode: string | null;
  sessionExpired: boolean;
  isOnline: boolean;
  pendingSyncCount: number;
  refreshContext: () => Promise<void>;
  selectTenant: (tenantId: string) => Promise<void>;
  selectOutlet: (outletId: string) => Promise<void>;
  syncNow: () => Promise<void>;
  triggerLiveSync: (reason?: SyncReason, keys?: readonly string[]) => Promise<void>;
  showToast: (message: string, tone?: "success" | "error") => void;
}

const LIVE_POLL_KEYS = [
  "orders",
  "kds",
  "dashboard",
  "tables",
  "tokens",
  "menu",
  "menu-manage",
  "outlets-list",
  "tax-config",
  "restaurant-settings",
] as const;
const SSE_SYNC_KEYS = [
  "orders",
  "kds",
  "dashboard",
  "tables",
  "tokens",
  "reports",
  "menu",
  "menu-manage",
  "inventory",
  "suppliers",
  "printers",
  "outlets-list",
  "tax-config",
  "restaurant-settings",
  "staff",
] as const;

const AppSessionContext = createContext<AppSessionValue | null>(null);

/**
 * Live-sync telemetry changes on every sync tick. It lives in its own context so a tick never
 * re-renders every screen that only needs `api`/`context`/`activeOutletId` (the POS screen is
 * 600+ lines: re-rendering it on each background sync was a measurable source of jank).
 */
export interface SyncStatusValue {
  lastSyncedAt: string | null;
  isSyncing: boolean;
  syncTransportMode: SyncTransportMode;
  lastSyncLatencyMs: number | null;
}
const SyncStatusContext = createContext<SyncStatusValue | null>(null);

export function AppSessionProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const { syncFromServer } = useTheme();
  const { isLoaded, isSignedIn, sessionId, getToken, userId } = useAuth();
  const { session } = useSession();
  const [syncEngine] = useState(() => new CrossPlatformSyncEngine(2000));
  const [syncSnap, setSyncSnap] = useState<SyncSnapshot>(() => syncEngine.getSnapshot());
  const [activeTenantId, setActiveTenantId] = useState<string | null>(null);
  const [activeOutletId, setActiveOutletId] = useState<string | null>(null);
  const [context, setContext] = useState<MobileContextResponse | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [contextError, setContextError] = useState<string | null>(null);
  const [contextErrorCode, setContextErrorCode] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [toast, setToast] = useState<{ message: string; tone: "success" | "error" } | null>(null);

  const [authReady, setAuthReady] = useState(false);

  const blocked401SessionRef = useRef<string | null>(null);
  const inFlightContextRef = useRef(false);
  const isOnlineRef = useRef(true);
  const activeTenantIdRef = useRef<string | null>(null);
  const lastSessionIdRef = useRef<string | null>(null);
  const isSignedInRef = useRef(Boolean(isSignedIn));
  const getTokenRef = useRef(getToken);
  const sessionRef = useRef(session);

  useEffect(() => {
    activeTenantIdRef.current = activeTenantId;
  }, [activeTenantId]);

  const [api] = useState(
    () =>
      new RestroNexApiClient({
        baseUrl: resolveApiBaseUrl(),
        getAuthToken: async () => null,
        getTenantId: () => null,
      })
  );

  useEffect(() => {
    isSignedInRef.current = Boolean(isSignedIn);
    getTokenRef.current = getToken;
    sessionRef.current = session;
    api.setAuthProvider(
      async () => {
        if (!isSignedInRef.current) return null;
        const delays = [0, 200, 400, 600, 800, 1000];
        for (const delay of delays) {
          if (delay > 0) {
            await new Promise((r) => setTimeout(r, delay));
          }
          const tok =
            (await sessionRef.current?.getToken().catch(() => null)) ||
            (await getTokenRef.current().catch(() => null)) ||
            null;
          if (tok) {
            logger.info("clerk_token_acquired", { hasSession: Boolean(sessionRef.current), delay });
            return tok;
          }
        }
        logger.warn("clerk_token_missing_after_retries", {
          isSignedIn: Boolean(isSignedInRef.current),
          hasSession: Boolean(sessionRef.current),
        });
        throw new ApiError(
          "Session token could not be minted. Check network or sign in again.",
          401,
          "AUTH_CLIENT_TOKEN_NULL"
        );
      },
      () => activeTenantIdRef.current
    );
    setAuthReady(true);
  }, [api, isSignedIn, getToken, session]);

  useEffect(() => {
    isOnlineRef.current = isOnline;
  }, [isOnline]);

  // Device-level isolation between people sharing a phone: when the signed-in user changes
  // (sign-out, revoked/expired session, or a different account signing in), drop every cached
  // query and per-user device cache before anything is rendered for the new user.
  const lastScopeUserRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!isLoaded) return;
    const uid = isSignedIn ? userId ?? null : null;
    const previous = lastScopeUserRef.current;
    setSessionScopeUser(uid);
    if (previous !== undefined && previous !== uid) {
      qc.clear();
      void clearUserScopedStorage();
      logger.info("session_scope_changed", { signedIn: Boolean(uid), switchedUser: Boolean(previous && uid) });
    }
    lastScopeUserRef.current = uid;
  }, [isLoaded, isSignedIn, userId, qc]);

  // Clear stale error/expired state immediately whenever sign-in or sessionId changes
  useEffect(() => {
    if (!isSignedIn) {
      blocked401SessionRef.current = null;
      lastSessionIdRef.current = null;
      setSessionExpired(false);
      setContext(null);
      setContextError(null);
      setContextErrorCode(null);
      setActiveTenantId(null);
      setActiveOutletId(null);
      void setStoredTenantId(null);
      void setStoredOutletId(null);
    } else if (sessionId && lastSessionIdRef.current !== sessionId) {
      lastSessionIdRef.current = sessionId;
      blocked401SessionRef.current = null;
      setSessionExpired(false);
      setContextError(null);
      setContextErrorCode(null);
    }
  }, [isSignedIn, sessionId]);

  const showToast = useCallback((message: string, tone: "success" | "error" = "success") => {
    setToast({ message, tone });
    setTimeout(() => setToast(null), 3200);
  }, []);

  const refreshQueueCount = useCallback(async () => {
    const q = await getOfflineQueue();
    setPendingSyncCount(q.length);
  }, []);

  const syncNow = useCallback(async () => {
    if (blocked401SessionRef.current) return;
    const res = await syncOfflineQueue(api);
    setPendingSyncCount(res.remaining.length);
    if (res.synced > 0) {
      showToast(`Synced ${res.synced} offline action(s)`);
    } else if (res.failed > 0) {
      showToast(`${res.failed} offline action(s) failed to sync`, "error");
    }
  }, [api, showToast]);

  useEffect(() => {
    void refreshQueueCount();
    const unsub = NetInfo.addEventListener((state) => {
      const online = Boolean(state.isConnected && state.isInternetReachable !== false);
      setIsOnline(online);
      if (online && isSignedIn && !blocked401SessionRef.current) {
        void syncNow();
      }
    });
    return () => unsub();
  }, [isSignedIn, refreshQueueCount, syncNow]);

  const refreshContext = useCallback(async () => {
    if (!isLoaded || !authReady) return;
    if (!isSignedIn) {
      blocked401SessionRef.current = null;
      setSessionExpired(false);
      setContext(null);
      setContextError(null);
      setContextErrorCode(null);
      setActiveTenantId(null);
      setActiveOutletId(null);
      return;
    }
    if (!sessionRef.current) return;

    // Prevent infinite 401 retry loop for the same Clerk session
    if (sessionId && blocked401SessionRef.current === sessionId) {
      return;
    }
    if (inFlightContextRef.current) {
      return;
    }

    // Check live connectivity & read saved tenant ID concurrently for faster startup
    const [net, savedTenant] = await Promise.all([
      NetInfo.fetch().catch(() => null),
      getStoredTenantId(),
    ]);
    const reachable = net ? Boolean(net.isConnected && net.isInternetReachable !== false) : isOnlineRef.current;
    if (!reachable) {
      setIsOnline(false);
      setContextErrorCode("OFFLINE");
      setContextError("Device appears offline. Connect to Wi-Fi or mobile data and tap Retry.");
      return;
    }

    inFlightContextRef.current = true;
    setLoadingContext(true);
    setContextError(null);
    setContextErrorCode(null);
    setSessionExpired(false);
    try {
      let data: MobileContextResponse;
      try {
        data = await api.get<MobileContextResponse>(
          API_ENDPOINTS.mobileContext,
          savedTenant ? { "x-tenant-id": savedTenant } : undefined
        );
      } catch (firstErr: any) {
        // If a cached JWT expired/failed after backgrounding, force a fresh Clerk token once
        if (
          firstErr instanceof ApiError &&
          firstErr.status === 401 &&
          (firstErr.code === "AUTH_JWT_EXPIRED" || firstErr.code === "AUTH_JWT_INVALID")
        ) {
          const freshTok =
            (await sessionRef.current?.getToken({ skipCache: true }).catch(() => null)) ||
            (await getTokenRef.current({ skipCache: true }).catch(() => null)) ||
            null;
          if (freshTok) {
            logger.info("clerk_token_force_refreshed", { hasSession: Boolean(sessionRef.current) });
            data = await api.get<MobileContextResponse>(API_ENDPOINTS.mobileContext, {
              Authorization: `Bearer ${freshTok}`,
              ...(savedTenant ? { "x-tenant-id": savedTenant } : {}),
            });
          } else {
            throw firstErr;
          }
        } else {
          throw firstErr;
        }
      }
      blocked401SessionRef.current = null;
      setContext(data);

      const resolvedTenantId =
        data.activeTenantId ||
        data.memberships[0]?.tenantId ||
        null;
      setActiveTenantId(resolvedTenantId);
      await setStoredTenantId(resolvedTenantId);

      const savedOutlet = await getStoredOutletId();
      const validOutlet =
        data.outlets.find((o) => o.id === savedOutlet)?.id ||
        data.outlets[0]?.id ||
        null;
      setActiveOutletId(validOutlet);
      await setStoredOutletId(validOutlet);
      void syncFromServer(api);
    } catch (err: any) {
      if (
        err instanceof ApiError &&
        err.status === 401 &&
        err.code !== "AUTH_CLERK_USER_LOOKUP_FAILED" &&
        err.code !== "AUTH_IDENTITY_MISMATCH"
      ) {
        if (sessionId) blocked401SessionRef.current = sessionId;
        setSessionExpired(true);
        setContextErrorCode(err.code || "AUTH_401");
        setContextError("Your session expired or could not be verified. Please sign in again.");
      } else {
        setContextErrorCode(err?.code || null);
        setContextError(err?.message || "Failed to load organization context");
      }
    } finally {
      inFlightContextRef.current = false;
      setLoadingContext(false);
    }
  }, [api, authReady, isLoaded, isSignedIn, sessionId]);

  useEffect(() => {
    void refreshContext();
  }, [refreshContext]);

  useEffect(() => syncEngine.subscribe(setSyncSnap), [syncEngine]);

  // Warm the POS menu as soon as the restaurant is known (before the cashier taps POS).
  useEffect(() => {
    if (!isSignedIn || !context || !activeTenantId || sessionExpired || !isOnline) return;
    void prefetchMenu(qc, api, userId ?? null, activeTenantId).catch(() => {});
  }, [isSignedIn, context, activeTenantId, sessionExpired, isOnline, qc, api, userId]);

  const triggerLiveSync = useCallback(
    async (reason: SyncReason = "manual", keys?: readonly string[]) => {
      if (!isSignedIn || !isOnlineRef.current || blocked401SessionRef.current) return;
      await syncEngine.triggerSync(qc, reason, {
        force: reason === "manual" || reason === "network_reconnect" || reason === "post_mutation",
        keys,
      });
    },
    [isSignedIn, qc, syncEngine]
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active" && isLoaded && isSignedIn && !sessionExpired) {
        if (!context || contextError) {
          void refreshContext();
        } else {
          void syncNow();
          void triggerLiveSync("foreground_resume");
        }
      }
    });
    return () => sub.remove();
  }, [isLoaded, isSignedIn, sessionExpired, context, contextError, refreshContext, syncNow, triggerLiveSync]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || !context || sessionExpired || !isOnline) {
      syncEngine.setTransportMode(isOnline ? "polling_fallback" : "offline");
      return;
    }

    let disposed = false;
    let disconnectSse: (() => void) | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectDelayMs = 3000;

    const connectSse = () => {
      if (disposed) return;
      disconnectSse?.();
      disconnectSse = connectRealtimeSseStream({
        baseUrl: resolveApiBaseUrl(),
        getToken: () =>
          sessionRef.current?.getToken().catch(() => null) ||
          getTokenRef.current().catch(() => null),
        tenantId: activeTenantId,
        outletId: activeOutletId,
        onConnected: () => {
          reconnectDelayMs = 3000;
          syncEngine.setTransportMode("sse_live");
        },
        onDisconnected: () => {
          syncEngine.setTransportMode("polling_fallback");
          if (disposed || reconnectTimer) return;
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            reconnectDelayMs = Math.min(reconnectDelayMs * 2, 15_000);
            connectSse();
          }, reconnectDelayMs);
        },
        onEvent: (evt) => {
          const ts = typeof evt.data?.timestamp === "string" ? evt.data.timestamp : null;
          void syncEngine.triggerSync(qc, "sse_event", {
            force: true,
            keys: SSE_SYNC_KEYS,
            eventId: evt.id || (ts ? `${evt.event}:${ts}` : undefined),
            eventTimestamp: ts,
          });
        },
      });
    };

    connectSse();

    const disconnectWs = connectLiveSignalWebSocket({
      baseUrl: resolveApiBaseUrl(),
      getToken: () =>
        sessionRef.current?.getToken().catch(() => null) ||
        getTokenRef.current().catch(() => null),
      tenantId: activeTenantId,
      onSignal: (kinds) => {
        const keys = queryKeysForLiveKinds(kinds);
        void syncEngine.triggerSync(qc, "sse_event", {
          force: true,
          keys,
        });
        if (kinds.includes("settings") || kinds.includes("staff")) {
          void refreshContext();
        }
      },
    });

    // Fallback polling runs ONLY when SSE is not connected
    const interval = setInterval(() => {
      if (
        AppState.currentState === "active" &&
        syncEngine.getSnapshot().transportMode !== "sse_live"
      ) {
        void triggerLiveSync("interval", LIVE_POLL_KEYS);
      }
    }, 10_000);

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      disconnectSse?.();
      disconnectWs();
      clearInterval(interval);
    };
  }, [isLoaded, isSignedIn, context, sessionExpired, isOnline, activeTenantId, activeOutletId, qc, syncEngine, triggerLiveSync, refreshContext]);

  const selectTenant = useCallback(
    async (tenantId: string) => {
      // Server validates membership; never trust client ID alone
      await api.post(API_ENDPOINTS.selectTenant, { tenantId });
      activeTenantIdRef.current = tenantId;
      setActiveTenantId(tenantId);
      await setStoredTenantId(tenantId);
      await setStoredOutletId(null);
      qc.clear();
      await refreshContext();
    },
    [api, qc, refreshContext]
  );

  const selectOutlet = useCallback(
    async (outletId: string) => {
      if (!context?.outlets.some((o) => o.id === outletId)) {
        showToast("Unauthorized outlet selection", "error");
        return;
      }
      setActiveOutletId(outletId);
      await setStoredOutletId(outletId);
    },
    [context, showToast]
  );

  const activeOutlet = useMemo(
    () => context?.outlets.find((o) => o.id === activeOutletId) || null,
    [context, activeOutletId]
  );

  const sessionValue = useMemo<AppSessionValue>(
    () => ({
      api,
      context,
      activeTenantId,
      activeOutletId,
      activeOutlet,
      loadingContext,
      contextError,
      contextErrorCode,
      sessionExpired,
      isOnline,
      pendingSyncCount,
      refreshContext,
      selectTenant,
      selectOutlet,
      syncNow,
      triggerLiveSync,
      showToast,
    }),
    [
      api,
      context,
      activeTenantId,
      activeOutletId,
      activeOutlet,
      loadingContext,
      contextError,
      contextErrorCode,
      sessionExpired,
      isOnline,
      pendingSyncCount,
      refreshContext,
      selectTenant,
      selectOutlet,
      syncNow,
      triggerLiveSync,
      showToast,
    ]
  );
  const syncStatusValue = useMemo<SyncStatusValue>(
    () => ({
      lastSyncedAt: syncSnap.lastSyncedAt,
      isSyncing: syncSnap.isSyncing,
      syncTransportMode: syncSnap.transportMode,
      lastSyncLatencyMs: syncSnap.lastLatencyMs,
    }),
    [syncSnap]
  );

  return (
    <AppSessionContext.Provider value={sessionValue}>
      <SyncStatusContext.Provider value={syncStatusValue}>
        <NetworkBanner isOnline={isOnline} pendingCount={pendingSyncCount} />
        {children}
        <ToastBanner
          message={toast?.message ?? null}
          tone={toast?.tone}
          onDismiss={() => setToast(null)}
        />
      </SyncStatusContext.Provider>
    </AppSessionContext.Provider>
  );
}

export function useSyncStatus() {
  const ctx = useContext(SyncStatusContext);
  if (!ctx) throw new Error("useSyncStatus must be used inside AppSessionProvider");
  return ctx;
}

export function useAppSession() {
  const ctx = useContext(AppSessionContext);
  if (!ctx) throw new Error("useAppSession must be used inside AppSessionProvider");
  return ctx;
}
