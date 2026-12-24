import { prisma } from "@/lib/db";
import { signalCommitted, watchWrites, type LiveKind } from "@/lib/live-signal";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";

export function isPostgreSqlBackend(): boolean {
  const url = process.env.DATABASE_URL || "";
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

/**
 * Supported transaction-scoped PostgreSQL RLS execution modes.
 * Never assign this from unverified client headers or query parameters.
 */
export type RlsAccessMode =
  | "tenant_member"
  | "tenant_discovery"
  | "platform_admin"
  | "webhook_lookup"
  | "webhook_system"
  | "cron_scheduler"
  | "cron_system"
  | "public_qr"
  | "public_invoice"
  | "public_demo"
  | "signup_flow"
  | "invitation_flow";

export interface RlsContextParams {
  userId?: string | null;
  clerkUserId?: string | null;
  userEmail?: string | null;
  tenantId?: string | null;
  outletId?: string | null;
  accessMode: RlsAccessMode;
  qrToken?: string | null;
  qrSessionToken?: string | null;
  publicToken?: string | null;
  inviteTokenHash?: string | null;
  registrationId?: string | null;
}

export interface RlsTransactionOptions {
  maxWait?: number;
  timeout?: number;
  client?: PrismaClient;
}

/**
 * Sets transaction-local PostgreSQL GUCs using `set_config(..., true)`.
 * Must ONLY be executed inside an active Prisma interactive transaction so
 * Supavisor/PgBouncer transaction pooling automatically discards all state on
 * COMMIT or ROLLBACK, preventing cross-request connection leakage.
 */
export async function applyTransactionRlsContext(
  tx: Prisma.TransactionClient,
  ctx: RlsContextParams
): Promise<void> {
  if (!isPostgreSqlBackend()) {
    return;
  }

  await tx.$executeRaw`
    SELECT
      pg_catalog.set_config('app.current_user_id',        ${ctx.userId ?? ""}, true),
      pg_catalog.set_config('app.current_clerk_user_id',  ${ctx.clerkUserId ?? ""}, true),
      pg_catalog.set_config('app.current_user_email',     ${ctx.userEmail ?? ""}, true),
      pg_catalog.set_config('app.current_tenant_id',      ${ctx.tenantId ?? ""}, true),
      pg_catalog.set_config('app.current_outlet_id',      ${ctx.outletId ?? ""}, true),
      pg_catalog.set_config('app.access_mode',            ${ctx.accessMode}, true),
      pg_catalog.set_config('app.current_qr_token',       ${ctx.qrToken ?? ""}, true),
      pg_catalog.set_config('app.current_qr_session_token', ${ctx.qrSessionToken ?? ""}, true),
      pg_catalog.set_config('app.current_public_token',   ${ctx.publicToken ?? ""}, true),
      pg_catalog.set_config('app.current_invite_token_hash', ${ctx.inviteTokenHash ?? ""}, true),
      pg_catalog.set_config('app.current_registration_id', ${ctx.registrationId ?? ""}, true)
  `;
}

/**
 * Runs a callback inside an interactive Prisma transaction with transaction-local
 * PostgreSQL RLS GUCs bound before any model query executes.
 */
export async function withRlsTransaction<T>(
  ctx: RlsContextParams,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: RlsTransactionOptions
): Promise<T> {
  const db = options?.client ?? prisma;
  const txOpts = {
    maxWait: options?.maxWait ?? 10_000,
    timeout: options?.timeout ?? 20_000,
  };

  let changed = new Set<LiveKind>();
  const result = await db.$transaction(async (tx) => {
    await applyTransactionRlsContext(tx, ctx);
    const watched = watchWrites(tx);
    changed = watched.kinds;
    return fn(watched.tx);
  }, txOpts);
  await signalCommitted(ctx.tenantId, changed);
  return result;
}

/**
 * Reuses an active transaction client if provided (never opening a nested
 * transaction on PG_POOL_MAX=1) or opens a new transaction-scoped RLS block.
 */
export async function withOptionalRlsTransaction<T>(
  ctx: RlsContextParams,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: RlsTransactionOptions & { tx?: Prisma.TransactionClient }
): Promise<T> {
  if (options?.tx) {
    return fn(options.tx);
  }
  return withRlsTransaction(ctx, fn, options);
}
