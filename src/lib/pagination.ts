/**
 * Shared safe pagination parser and header builder for API routes.
 */
export interface PaginationParams {
  page: number;
  limit: number;
  skip: number;
}

export function parsePaginationParams(
  searchParams: URLSearchParams,
  opts?: { defaultLimit?: number; maxLimit?: number }
): PaginationParams {
  const defaultLimit = Math.max(1, Math.trunc(opts?.defaultLimit ?? 50));
  const maxLimit = Math.max(defaultLimit, Math.trunc(opts?.maxLimit ?? 100));

  const rawPage = Number(searchParams.get("page"));
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.trunc(rawPage) : 1;

  const rawLimit = Number(searchParams.get("limit"));
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(maxLimit, Math.trunc(rawLimit))
      : defaultLimit;

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}

export function buildPaginationHeaders(opts: {
  page: number;
  limit: number;
  total: number;
}): Record<string, string> {
  const hasMore = opts.page * opts.limit < opts.total;
  return {
    "X-Page": String(opts.page),
    "X-Limit": String(opts.limit),
    "X-Total-Count": String(opts.total),
    "X-Has-More": String(hasMore),
  };
}
