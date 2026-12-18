import * as Sentry from "@sentry/nextjs";
import { resolveSentryRuntimeConfig } from "./src/lib/sentry-config";

const sentryRuntime = resolveSentryRuntimeConfig({
  clientSide: true,
  runtimeHost: typeof window !== "undefined" ? window.location.hostname : null,
});

Sentry.init({
  dsn: sentryRuntime.dsn,
  enabled: sentryRuntime.enabled,
  environment: sentryRuntime.environment,
  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,
  integrations: [
    Sentry.replayIntegration({
      maskAllText: true,
      blockAllMedia: true,
    }),
  ],
  debug: false,
});
