/** REQ-0145 — fixed first-page size for governance admin lists. */
export const ADMIN_LIST_PAGE_SIZE = 50;

export type AdminListPageMeta = {
  page: number;
  pageSize: number;
  total: number;
};

export type AdminListPageQuery = {
  page?: string;
  pageSize?: string;
};

export type ParsedAdminListPage =
  | { ok: true; page: number; pageSize: number }
  | { ok: false; code: "BAD_REQUEST"; message: string };

export function parseAdminListPageQuery(query: AdminListPageQuery): ParsedAdminListPage {
  const pageSizeRaw = query.pageSize;
  if (pageSizeRaw !== undefined && pageSizeRaw !== "" && Number(pageSizeRaw) !== ADMIN_LIST_PAGE_SIZE) {
    return { ok: false, code: "BAD_REQUEST", message: "pageSize 固定为 50。" };
  }
  const page = Number(query.page ?? "1");
  if (!Number.isInteger(page) || page < 1) {
    return { ok: false, code: "BAD_REQUEST", message: "page 须为不小于 1 的整数。" };
  }
  return { ok: true, page, pageSize: ADMIN_LIST_PAGE_SIZE };
}

export function sliceAdminListPage<T>(
  items: readonly T[],
  page: number,
  pageSize: number
): { items: T[]; page: AdminListPageMeta } {
  const total = items.length;
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    page: { page, pageSize, total }
  };
}