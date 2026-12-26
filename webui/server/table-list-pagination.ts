/**
 * REQ-0314 PR3 / T10 — shared keyset pagination helpers for table-name discovery.
 *
 * Pure validation and escaping helpers, no I/O. Large warehouses can browse a
 * Schema page by page (`afterTable` cursor + optional name `prefix`) instead of
 * hitting the unpaged `TABLE_LIST_MAX_ROWS` / `SCHEMA_STRUCTURE_MAX_ROWS`
 * fail-closed ceiling (Spec 190 §8.1 stays unchanged for default unpaged reads).
 */

/** Default page size for a paginated table-name read. */
export const TABLE_LIST_PAGE_DEFAULT_LIMIT = 500;

/** Hard ceiling for one paginated table-name read. */
export const TABLE_LIST_PAGE_MAX_LIMIT = 2000;

const TOKEN_MAX_LENGTH = 256;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export type TableListPaginationInput = {
  afterTable?: string | null;
  limit?: number | null;
  prefix?: string | null;
};

export type NormalizedTableListPagination = {
  afterTable?: string;
  limit: number;
  prefix?: string;
};

export type TableListPagination = {
  limit: number;
  cursor: string | null;
  nextCursor: string | null;
  hasMore: boolean;
  prefix: string | null;
};

export class TableListPaginationError extends Error {
  code = "BAD_REQUEST";
  statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = "TableListPaginationError";
  }
}

export type TableListPaginationQuery = {
  cursor?: unknown;
  afterTable?: unknown;
  limit?: unknown;
  prefix?: unknown;
};

function validateToken(raw: unknown, label: string): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") {
    throw new TableListPaginationError(`${label} 必须是字符串`);
  }
  if (raw.length === 0) return undefined;
  if (raw.length > TOKEN_MAX_LENGTH) {
    throw new TableListPaginationError(`${label} 过长（最多 ${TOKEN_MAX_LENGTH} 个字符）`);
  }
  if (CONTROL_CHARS.test(raw)) {
    throw new TableListPaginationError(`${label} 含非法控制字符`);
  }
  return raw;
}

function normalizeLimit(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") return TABLE_LIST_PAGE_DEFAULT_LIMIT;
  let value: number;
  if (typeof raw === "number") value = raw;
  else if (typeof raw === "string" && /^\d+$/.test(raw.trim())) value = Number(raw.trim());
  else value = Number.NaN;
  if (!Number.isInteger(value) || value < 1 || value > TABLE_LIST_PAGE_MAX_LIMIT) {
    throw new TableListPaginationError(
      `limit 必须是 1 到 ${TABLE_LIST_PAGE_MAX_LIMIT} 之间的整数`
    );
  }
  return value;
}

export function normalizeTableListPagination(
  input: TableListPaginationInput | undefined
): NormalizedTableListPagination {
  const afterTable = validateToken(input?.afterTable, "cursor");
  const prefix = validateToken(input?.prefix, "prefix");
  const limit = normalizeLimit(input?.limit);
  return {
    limit,
    ...(afterTable !== undefined ? { afterTable } : {}),
    ...(prefix !== undefined ? { prefix } : {})
  };
}

/** True when the caller supplied any pagination query parameter. */
export function hasTableListPaginationQuery(query: TableListPaginationQuery | undefined | null): boolean {
  if (!query || typeof query !== "object") return false;
  return (["cursor", "afterTable", "limit", "prefix"] as const).some((key) => {
    const value = query[key];
    return value !== undefined && value !== null && value !== "";
  });
}

export function parseTableListPaginationQuery(
  query: TableListPaginationQuery
):
  | { ok: true; pagination: NormalizedTableListPagination }
  | { ok: false; message: string } {
  try {
    const cursor = validateToken(query.cursor, "cursor");
    const afterTable = validateToken(query.afterTable, "afterTable");
    if (cursor !== undefined && afterTable !== undefined && cursor !== afterTable) {
      return { ok: false, message: "cursor 与 afterTable 不一致" };
    }
    const limit = normalizeLimit(query.limit);
    const prefix = validateToken(query.prefix, "prefix");
    const cursorValue = cursor ?? afterTable;
    return {
      ok: true,
      pagination: {
        limit,
        ...(cursorValue !== undefined ? { afterTable: cursorValue } : {}),
        ...(prefix !== undefined ? { prefix } : {})
      }
    };
  } catch (error) {
    if (error instanceof TableListPaginationError) {
      return { ok: false, message: error.message };
    }
    throw error;
  }
}

/** Escape a literal substring so it can be embedded in a `LIKE ... ESCAPE '\'` pattern. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** Code-unit order, matching SQLite's default BINARY ordering. */
export function compareTableNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Deterministic in-memory keyset page for sources that return a full name list
 * (SQLite, external catalogs, or a custom provider).
 */
export function pageTableEntriesInMemory<T extends { table: string }>(
  entries: readonly T[],
  pagination: NormalizedTableListPagination
): { tables: T[]; hasMore: boolean; nextCursor: string | null } {
  const ordered = [...entries].sort((a, b) => compareTableNames(a.table, b.table));
  const filtered = ordered.filter((entry) => {
    if (pagination.prefix !== undefined && !entry.table.startsWith(pagination.prefix)) return false;
    if (
      pagination.afterTable !== undefined
      && compareTableNames(entry.table, pagination.afterTable) <= 0
    ) {
      return false;
    }
    return true;
  });
  const hasMore = filtered.length > pagination.limit;
  const tables = hasMore ? filtered.slice(0, pagination.limit) : filtered;
  const nextCursor = hasMore ? tables[tables.length - 1]?.table ?? null : null;
  return { tables, hasMore, nextCursor };
}

export function buildTableListPagination(
  pagination: NormalizedTableListPagination,
  result: { hasMore: boolean; nextCursor: string | null }
): TableListPagination {
  return {
    limit: pagination.limit,
    cursor: pagination.afterTable ?? null,
    nextCursor: result.nextCursor,
    hasMore: result.hasMore,
    prefix: pagination.prefix ?? null
  };
}
