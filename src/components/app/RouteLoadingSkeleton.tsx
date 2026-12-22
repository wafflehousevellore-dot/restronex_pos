/**
 * Lightweight server-rendered route skeleton shown by loading.tsx boundaries
 * while a force-dynamic /app/* segment streams in. No client JS, no data
 * fetching — purely presentational so navigation feels instant.
 */
export default function RouteLoadingSkeleton({ label = "Loading page" }: { label?: string }) {
  return (
    <div className="space-y-6 py-2" role="status" aria-busy="true" aria-label={label}>
      <span className="sr-only">{label}…</span>
      {/* Header */}
      <div className="rounded-2xl border border-border bg-surface p-5">
        <div className="h-5 w-48 animate-pulse rounded-lg bg-surface-elevated" />
        <div className="mt-3 h-3 w-72 max-w-full animate-pulse rounded-lg bg-surface-elevated" />
      </div>
      {/* Metric cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="rounded-2xl border border-border bg-surface p-4">
            <div className="h-3 w-20 animate-pulse rounded-lg bg-surface-elevated" />
            <div className="mt-3 h-6 w-24 animate-pulse rounded-lg bg-surface-elevated" />
          </div>
        ))}
      </div>
      {/* Body panel */}
      <div className="rounded-2xl border border-border bg-surface p-4">
        <div className="space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3">
              <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-surface-elevated" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-1/3 animate-pulse rounded-lg bg-surface-elevated" />
                <div className="h-3 w-2/3 animate-pulse rounded-lg bg-surface-elevated" />
              </div>
              <div className="h-6 w-16 animate-pulse rounded-full bg-surface-elevated" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
