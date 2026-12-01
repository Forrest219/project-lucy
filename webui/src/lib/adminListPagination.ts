/** REQ-0145 — fixed governance list page size (matches server). */
export const ADMIN_LIST_PAGE_SIZE = 50;

export type AdminListPageMeta = {
  page: number;
  pageSize: number;
  total: number;
};

export function parseAdminListPageParam(raw: string | null | undefined): number {
  const page = Number(raw ?? "1");
  if (!Number.isInteger(page) || page < 1) return 1;
  return page;
}

export function adminListPageRange(meta: AdminListPageMeta | undefined): { start: number; end: number; total: number } {
  const total = meta?.total ?? 0;
  const page = meta?.page ?? 1;
  const pageSize = meta?.pageSize ?? ADMIN_LIST_PAGE_SIZE;
  if (total <= 0) return { start: 0, end: 0, total: 0 };
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  return { start, end, total };
}

export function appendAdminListPageParams(
  params: URLSearchParams,
  page: number,
  extra?: Record<string, string | undefined>
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set("page", String(page));
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return next;
}