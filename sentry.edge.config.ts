import * as Sentry from "@sentry/nextjs";
import { resolveSentryRuntimeConfig } from "./src/lib/sentry-config";

const sentryRuntime = resolveSentryRuntimeConfig();

Sentry.init({
  dsn: sentryRuntime.dsn,
  enabled: sentryRuntime.enabled,
  environment: sentryRuntime.environment,
  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,
  debug: false,
});
