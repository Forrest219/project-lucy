import { adminListPageRange, type AdminListPageMeta } from "../lib/adminListPagination";

type AdminListPaginationProps = {
  page: AdminListPageMeta | undefined;
  onPageChange: (page: number) => void;
  testId?: string;
  busy?: boolean;
};

/** Secondary pagination — ghost buttons only (REQ-0145 / design-system). */
export function AdminListPagination({ page, onPageChange, testId = "admin-list-pagination", busy }: AdminListPaginationProps) {
  const { start, end, total } = adminListPageRange(page);
  const current = page?.page ?? 1;
  const pageSize = page?.pageSize ?? 50;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  if (total <= pageSize) {
    return (
      <footer className="pl-skill-pagination" data-testid={testId} aria-live="polite">
        <span data-testid={`${testId}-summary`}>
          {total === 0 ? "共 0 条" : `显示 ${start}–${end} / ${total}`}
        </span>
      </footer>
    );
  }

  return (
    <footer className="pl-skill-pagination" data-testid={testId} aria-live="polite">
      <span data-testid={`${testId}-summary`}>显示 {start}–{end} / {total}</span>
      <div className="flex gap-2">
        <button
          type="button"
          className="pl-btn pl-btn--ghost text-xs"
          disabled={busy || current <= 1}
          onClick={() => onPageChange(current - 1)}
          data-testid={`${testId}-prev`}
        >
          上一页
        </button>
        <button
          type="button"
          className="pl-btn pl-btn--ghost text-xs"
          disabled={busy || current >= pageCount}
          onClick={() => onPageChange(current + 1)}
          data-testid={`${testId}-next`}
        >
          下一页
        </button>
      </div>
    </footer>
  );
}