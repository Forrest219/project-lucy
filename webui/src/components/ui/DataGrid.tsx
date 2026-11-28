import {
  useCallback,
  useMemo,
  useState,
  type HTMLAttributes,
  type ReactNode,
  type ThHTMLAttributes
} from "react";

export type DataGridSortDirection = "asc" | "desc";

export type DataGridSortState = {
  columnId: string;
  direction: DataGridSortDirection;
} | null;

export type DataGridAlign = "left" | "right";

export type DataGridColumn<T> = {
  id: string;
  header: ReactNode;
  align?: DataGridAlign;
  numeric?: boolean;
  sortable?: boolean;
  /** Cell renderer; falls back to `String(row[id])` when omitted. */
  render?: (row: T, index: number) => ReactNode;
  /** Sort value extractor; defaults to reading `row[id]`. */
  sortValue?: (row: T) => unknown;
  className?: string;
  headerClassName?: string;
};

export type DataGridProps<T> = {
  columns: DataGridColumn<T>[];
  rows: readonly T[];
  stickyHeader?: boolean;
  sortState?: DataGridSortState;
  defaultSortState?: DataGridSortState;
  onSortChange?: (next: DataGridSortState) => void;
  emptyState?: ReactNode;
  pagination?: ReactNode;
  getRowKey?: (row: T, index: number) => string | number;
  framed?: boolean;
  className?: string;
  tableClassName?: string;
  scrollClassName?: string;
  "aria-label"?: string;
  "data-testid"?: string;
};

export type DataGridShellProps = {
  stickyHeader?: boolean;
  framed?: boolean;
  className?: string;
  scrollClassName?: string;
  children: ReactNode;
  "aria-label"?: string;
  "data-testid"?: string;
  scrollTestId?: string;
} & Omit<HTMLAttributes<HTMLElement>, "children">;

export type SortableThProps = {
  columnId: string;
  sortState: DataGridSortState;
  onSortChange: (next: DataGridSortState) => void;
  children: ReactNode;
  align?: DataGridAlign;
  numeric?: boolean;
  className?: string;
} & Omit<ThHTMLAttributes<HTMLTableCellElement>, "children" | "aria-sort" | "onClick">;

/** Cycle none → asc → desc → none for a column header click. */
export function toggleDataGridSort(
  current: DataGridSortState,
  columnId: string
): DataGridSortState {
  if (!current || current.columnId !== columnId) {
    return { columnId, direction: "asc" };
  }
  if (current.direction === "asc") {
    return { columnId, direction: "desc" };
  }
  return null;
}

export function compareDataGridValues(a: unknown, b: unknown): number {
  const aMissing = a == null || a === "";
  const bMissing = b == null || b === "";
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;

  if (typeof a === "number" && typeof b === "number") {
    return a - b;
  }

  const aTime = typeof a === "string" || a instanceof Date ? Date.parse(String(a)) : Number.NaN;
  const bTime = typeof b === "string" || b instanceof Date ? Date.parse(String(b)) : Number.NaN;
  if (!Number.isNaN(aTime) && !Number.isNaN(bTime) && looksLikeTimestamp(a) && looksLikeTimestamp(b)) {
    return aTime - bTime;
  }

  return String(a).localeCompare(String(b), "zh-CN", { numeric: true, sensitivity: "base" });
}

function looksLikeTimestamp(value: unknown): boolean {
  if (value instanceof Date) return true;
  if (typeof value !== "string") return false;
  return /^\d{4}-\d{2}-\d{2}/.test(value) || Number.isFinite(Date.parse(value));
}

export function sortByDataGridState<T>(
  rows: readonly T[],
  sortState: DataGridSortState,
  getValue: (row: T, columnId: string) => unknown
): T[] {
  if (!sortState) return [...rows];
  const direction = sortState.direction === "asc" ? 1 : -1;
  return [...rows].sort((left, right) => {
    const cmp = compareDataGridValues(
      getValue(left, sortState.columnId),
      getValue(right, sortState.columnId)
    );
    return cmp * direction;
  });
}

export function useDataGridSortState(
  controlled?: DataGridSortState,
  onSortChange?: (next: DataGridSortState) => void,
  defaultSortState: DataGridSortState = null
): [DataGridSortState, (next: DataGridSortState) => void] {
  const [uncontrolled, setUncontrolled] = useState<DataGridSortState>(defaultSortState);
  const isControlled = controlled !== undefined;
  const sortState = isControlled ? controlled : uncontrolled;
  const setSortState = useCallback(
    (next: DataGridSortState) => {
      if (!isControlled) setUncontrolled(next);
      onSortChange?.(next);
    },
    [isControlled, onSortChange]
  );
  return [sortState, setSortState];
}

function ariaSortFor(
  sortState: DataGridSortState,
  columnId: string
): "ascending" | "descending" | "none" {
  if (!sortState || sortState.columnId !== columnId) return "none";
  return sortState.direction === "asc" ? "ascending" : "descending";
}

function thAlignClass(align?: DataGridAlign, numeric?: boolean): string {
  if (numeric || align === "right") return "pl-data-grid-th--numeric";
  return "";
}

function tdAlignClass(align?: DataGridAlign, numeric?: boolean): string {
  if (numeric || align === "right") return "pl-data-grid-td--numeric";
  return "";
}

/**
 * Shared frame + scroll shell with optional sticky thead (REQ-0123 Batch C).
 */
export function DataGridShell({
  stickyHeader = true,
  framed = true,
  className,
  scrollClassName,
  children,
  "aria-label": ariaLabel,
  "data-testid": testId,
  scrollTestId,
  ...rest
}: DataGridShellProps) {
  const scroll = (
    <div
      className={[
        "pl-data-grid-scroll",
        stickyHeader ? "pl-data-grid-scroll--sticky" : "",
        scrollClassName
      ]
        .filter(Boolean)
        .join(" ")}
      data-testid={scrollTestId}
      role={ariaLabel ? "region" : undefined}
      aria-label={ariaLabel}
      tabIndex={ariaLabel ? 0 : undefined}
    >
      {children}
    </div>
  );

  if (!framed) {
    return (
      <div className={className} data-testid={testId} {...rest}>
        {scroll}
      </div>
    );
  }

  return (
    <section
      className={["pl-data-grid-frame", className].filter(Boolean).join(" ")}
      data-testid={testId}
      {...rest}
    >
      {scroll}
    </section>
  );
}

/**
 * Sortable column header with `aria-sort` (REQ-0123 Batch C).
 * Use inside existing table markup when a full DataGrid rewrite is too risky.
 */
export function SortableTh({
  columnId,
  sortState,
  onSortChange,
  children,
  align,
  numeric,
  className,
  ...rest
}: SortableThProps) {
  const ariaSort = ariaSortFor(sortState, columnId);

  return (
    <th
      {...rest}
      scope="col"
      className={[thAlignClass(align, numeric), className].filter(Boolean).join(" ")}
      aria-sort={ariaSort}
      data-sortable="true"
      data-column-id={columnId}
    >
      <button
        type="button"
        className="pl-data-grid-sort-btn"
        onClick={() => onSortChange(toggleDataGridSort(sortState, columnId))}
        data-testid={`data-grid-sort-${columnId}`}
      >
        <span className="pl-data-grid-sort-label">{children}</span>
      </button>
    </th>
  );
}

function defaultCellValue<T>(row: T, columnId: string): ReactNode {
  if (row != null && typeof row === "object" && columnId in (row as object)) {
    const value = (row as Record<string, unknown>)[columnId];
    if (value == null) return "—";
    return String(value);
  }
  return "—";
}

function defaultSortValue<T>(row: T, columnId: string): unknown {
  if (row != null && typeof row === "object" && columnId in (row as object)) {
    return (row as Record<string, unknown>)[columnId];
  }
  return null;
}

/**
 * Declarative data grid on top of `.pl-data-grid` (REQ-0123 Batch C).
 * Prefer DataGridShell + SortableTh when preserving custom row markup.
 */
export function DataGrid<T>({
  columns,
  rows,
  stickyHeader = true,
  sortState: controlledSort,
  defaultSortState = null,
  onSortChange,
  emptyState,
  pagination,
  getRowKey,
  framed = true,
  className,
  tableClassName,
  scrollClassName,
  "aria-label": ariaLabel,
  "data-testid": testId
}: DataGridProps<T>) {
  const [sortState, setSortState] = useDataGridSortState(
    controlledSort,
    onSortChange,
    defaultSortState
  );

  const sortedRows = useMemo(() => {
    return sortByDataGridState(rows, sortState, (row, columnId) => {
      const column = columns.find((candidate) => candidate.id === columnId);
      if (column?.sortValue) return column.sortValue(row);
      return defaultSortValue(row, columnId);
    });
  }, [columns, rows, sortState]);

  const table = (
    <table
      className={["pl-data-grid", "pl-data-table", tableClassName].filter(Boolean).join(" ")}
      data-testid={testId ? `${testId}-table` : "data-grid-table"}
    >
      <thead>
        <tr>
          {columns.map((column) =>
            column.sortable ? (
              <SortableTh
                key={column.id}
                columnId={column.id}
                sortState={sortState}
                onSortChange={setSortState}
                align={column.align}
                numeric={column.numeric}
                className={column.headerClassName}
              >
                {column.header}
              </SortableTh>
            ) : (
              <th
                key={column.id}
                scope="col"
                className={[thAlignClass(column.align, column.numeric), column.headerClassName]
                  .filter(Boolean)
                  .join(" ")}
              >
                {column.header}
              </th>
            )
          )}
        </tr>
      </thead>
      <tbody>
        {sortedRows.map((row, index) => (
          <tr key={getRowKey?.(row, index) ?? index} data-testid="data-grid-row">
            {columns.map((column) => (
              <td
                key={column.id}
                className={[tdAlignClass(column.align, column.numeric), column.className]
                  .filter(Boolean)
                  .join(" ")}
              >
                {column.render
                  ? column.render(row, index)
                  : defaultCellValue(row, column.id)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <div className={className} data-testid={testId}>
      {rows.length === 0 && emptyState ? (
        emptyState
      ) : (
        <DataGridShell
          stickyHeader={stickyHeader}
          framed={framed}
          scrollClassName={scrollClassName}
          aria-label={ariaLabel}
          scrollTestId={testId ? `${testId}-scroll` : undefined}
        >
          {table}
        </DataGridShell>
      )}
      {pagination ? <div className="pl-data-grid-pagination">{pagination}</div> : null}
    </div>
  );
}
