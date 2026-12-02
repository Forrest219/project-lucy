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

export type AdminListPageNextStep = {
  action: "paginate_by_page";
  pageSize: number;
  /** page 迭代范围：1..ceil(total/pageSize)。 */
  pageRange: string;
  /** 终止判定：累计行数达到 data.page.total。 */
  stopWhen: string;
  /** 首次升级的旧调用方迁移说明。 */
  legacyMigration: string;
};

export type ParsedAdminListPage =
  | { ok: true; page: number; pageSize: number }
  | {
      ok: false;
      code: "BAD_REQUEST";
      message: string;
      /** REQ-0145 Q-F：面向旧调用方的迁移指引（用户可见文案，遵守术语标准）。 */
      detail?: string;
      nextStep?: AdminListPageNextStep;
    };

export function parseAdminListPageQuery(query: AdminListPageQuery): ParsedAdminListPage {
  const pageSizeRaw = query.pageSize;
  if (pageSizeRaw !== undefined && pageSizeRaw !== "" && Number(pageSizeRaw) !== ADMIN_LIST_PAGE_SIZE) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: "pageSize 固定为 50。",
      detail:
        "pageSize 固定为 50：翻页方式为 page=1..ceil(total/50) 迭代、每页 50 行；累计行数达到 data.page.total 即终止。首次升级的旧调用方应改为不传 pageSize（默认返回第 1 页），并读取 data.page.total 决定是否继续翻页。",
      nextStep: {
        action: "paginate_by_page",
        pageSize: ADMIN_LIST_PAGE_SIZE,
        pageRange: "page=1..ceil(total/50)",
        stopWhen: "累计行数达到 data.page.total",
        legacyMigration: "不传 pageSize（默认返回第 1 页），读取 data.page.total 决定是否继续翻页"
      }
    };
  }
  const page = Number(query.page ?? "1");
  if (!Number.isInteger(page) || page < 1) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: "page 须为不小于 1 的整数。",
      detail: "page 参数须为不小于 1 的整数；翻页从 page=1 开始，每页 50 行，累计行数达到 data.page.total 即终止。"
    };
  }
  return { ok: true, page, pageSize: ADMIN_LIST_PAGE_SIZE };
}

/** 五个 admin 名单路由共用的 BAD_REQUEST 响应体装配（含迁移指引字段）。 */
export function adminListPageErrorBody(parsed: Extract<ParsedAdminListPage, { ok: false }>) {
  return {
    ok: false as const,
    error: {
      code: parsed.code,
      message: parsed.message,
      ...(parsed.detail === undefined ? {} : { detail: parsed.detail }),
      ...(parsed.nextStep === undefined ? {} : { nextStep: parsed.nextStep })
    }
  };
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