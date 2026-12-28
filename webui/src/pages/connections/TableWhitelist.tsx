import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { apiPost, apiPut } from "../../lib/apiClient";
import { copyTextWithToast } from "../../lib/clipboard";
import { queryKeys } from "../../lib/queryKeys";
import type {
  CompletionStatus,
  ConnectionInfo,
  ConnectionTablesResponse,
  SourceSummary
} from "../../lib/types";
import { DiffViewer } from "../../components/DiffViewer";
import { PageHeader } from "../../components/PageHeader";
import { Button, SideDrawer } from "../../components/ui";
import { QuickTablePreview } from "../semantic/FieldPruning";
import { physicalTableScope } from "../semantic/useFieldPruning";
import { DisplayDegradedNotice, displayRefreshing } from "../../components/DisplayDegradedNotice";
import { DISPLAY_REGION_PATHS, sourcesQueryOptions } from "../../lib/displayQueryOptions";
import { connectionTablesQueryOptions, connectionsQueryOptions } from "../../lib/connectionQueries";
import { useDisplayInfo } from "../../lib/displayState";
import {
  applyVisibleRowsBatch,
  canonicalEnabledTables,
  enabledNameMatchesRow,
  projectScannedTableEnabled,
  type TableIdentityEntry,
  type VisibleBatchMode,
  type VisibleTableRowRef
} from "../../lib/enabled-table-identity";

function missingManifestSummaryCopy(items: Array<{ schema: string }>): string {
  if (items.length === 1) {
    return `${items[0].schema} 缺少 Manifest，暂不可配置表范围。`;
  }
  return `${items.length} 个 Schema 缺少 Manifest，暂不可配置表范围。`;
}

/** Shared column widths for main + invalid-enabled tables (P0 fixed layout). */
function WhitelistColgroup() {
  return (
    <colgroup>
      <col className="pl-whitelist-col-select" />
      <col className="pl-whitelist-col-table" />
      <col className="pl-whitelist-col-columns" />
      <col className="pl-whitelist-col-status" />
      <col className="pl-whitelist-col-action" />
    </colgroup>
  );
}

type WhitelistTableRow = {
  connectionId: string;
  schema: string;
  table: string;
  /** Manifest 逻辑名。无效启用行没有逻辑名时等于原始启用值。 */
  logicalName: string;
  /** 保存时写入 `enabled_tables` 的权威物理名。 */
  qualifiedName: string;
  enabledPersisted: boolean;
  enabledDraft: boolean;
  /** Spec 116: in enabled_tables (or draft) but absent from local Manifest scan. */
  invalidEnabled: boolean;
  columnCount?: number;
  hasTableDesc?: boolean;
  completion?: CompletionStatus;
};

type WhitelistStatus =
  | "enabled_complete"
  | "enabled_semantic_pending"
  | "disabled"
  | "draft_enable"
  | "draft_disable"
  | "invalid_enabled"
  | "orphan_pending_remove";

type EnabledTableWarning = {
  code: "ENABLED_TABLE_NOT_SCANNED";
  table: string;
  message: string;
};

type EnabledTablesPreview = {
  diff: string;
  proposedYaml: string;
  oldEnabledTables: string[];
  newEnabledTables: string[];
  warnings?: EnabledTableWarning[];
};

type EnabledTablesPreviewByConnection = {
  connId: string;
  preview: EnabledTablesPreview;
};

type EnabledTablesWrite = {
  written: true;
  auditId?: number;
  oldEnabledTables: string[];
  newEnabledTables: string[];
  warnings?: EnabledTableWarning[];
  /** Spec 14 §0.3 / P1-64 D11 — success UI only when runtimeAck === true. */
  runtimeAck?: boolean;
  policyRuntimeAck?: boolean;
  policyRuntimeIssues?: Array<{ agentId?: string; reason?: string }>;
  /** REQ-0162：配置已写入但执行层尚未加载。 */
  executionRuntimePending?: boolean;
};

function summarizePolicyRuntimeIssues(
  issues: Array<{ reason?: string }> | undefined
): string {
  const sourceMapReasons = (issues ?? [])
    .map((issue) => issue.reason ?? "")
    .filter((reason) => reason.startsWith("source_map_compile_failed:"));
  if (sourceMapReasons.length > 0) {
    return `Source Map 编译失败：${sourceMapReasons.slice(0, 3).join("；")}`;
  }
  return "策略运行态未确认（runtimeAck≠true）";
}

const STATUS_LABELS: Record<WhitelistStatus, string> = {
  enabled_complete: "已启用，语义完成",
  enabled_semantic_pending: "已启用，待补语义",
  disabled: "未启用",
  draft_enable: "待启用",
  draft_disable: "待禁用",
  invalid_enabled: "无效启用",
  orphan_pending_remove: "待移出"
};

const STATUS_CLASS: Record<WhitelistStatus, string> = {
  enabled_complete: "pl-status-badge pl-status-badge--included",
  enabled_semantic_pending: "pl-status-badge pl-status-badge--semantic-pending",
  disabled: "pl-status-badge pl-status-badge--disabled",
  draft_enable: "pl-status-badge pl-status-badge--pending",
  draft_disable: "pl-status-badge pl-status-badge--pending",
  invalid_enabled: "pl-status-badge pl-status-badge--semantic-pending",
  orphan_pending_remove: "pl-status-badge pl-status-badge--pending"
};

function parseQualifiedName(name: string): { schema: string; table: string } {
  const idx = name.indexOf(".");
  if (idx === -1) return { schema: "", table: name };
  return { schema: name.slice(0, idx), table: name.slice(idx + 1) };
}

function whitelistStatus(row: WhitelistTableRow): WhitelistStatus {
  if (row.invalidEnabled) {
    if (row.enabledDraft !== row.enabledPersisted) {
      return row.enabledDraft ? "draft_enable" : "orphan_pending_remove";
    }
    return row.enabledDraft ? "invalid_enabled" : "disabled";
  }
  if (row.enabledDraft !== row.enabledPersisted) {
    return row.enabledDraft ? "draft_enable" : "draft_disable";
  }
  if (!row.enabledDraft) return "disabled";
  if (row.completion === "done") return "enabled_complete";
  return "enabled_semantic_pending";
}

/** Toolbar status filter dimension（术语标准：状态筛选）. */
export type WhitelistStatusFilter = "all" | "disabled" | "enabled_semantic_pending" | "enabled_complete";

function matchesStatusFilter(row: WhitelistTableRow, filter: WhitelistStatusFilter): boolean {
  // 未启用 = 当前未勾选（含本次待禁用），服务于「找表启用」的主场景。
  if (filter === "disabled") return !row.enabledDraft;
  return whitelistStatus(row) === filter;
}

function setDifference<T>(a: Iterable<T>, b: Iterable<T>): T[] {
  const bs = new Set(b);
  const out: T[] = [];
  for (const x of a) if (!bs.has(x)) out.push(x);
  return out;
}

function isEqualSet<T>(a: Iterable<T>, b: Iterable<T>): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== sb.size) return false;
  for (const x of sa) if (!sb.has(x)) return false;
  return true;
}

/** Above this many filtered rows, mount one Schema group at a time. */
const WHITELIST_ROW_BUDGET = 50;

type GroupExpansion = { mode: "default" } | { mode: "open"; key: string } | { mode: "closed" };

function whitelistGroupKey(connectionId: string, schema: string): string {
  return `${connectionId}\0${schema}`;
}

function sliceGroupsByRowPage<T, G extends { rows: T[] }>(
  groups: G[],
  pageIndex: number,
  pageSize: number
): Array<G & { totalCount: number }> {
  const decorated = groups.map((group) => ({ ...group, totalCount: group.rows.length }));
  const total = decorated.reduce((sum, group) => sum + group.totalCount, 0);
  if (total <= pageSize) return decorated;
  const start = Math.min(pageIndex, Math.ceil(total / pageSize) - 1) * pageSize;
  const end = start + pageSize;
  let seen = 0;
  const paged: Array<G & { totalCount: number }> = [];
  for (const group of decorated) {
    const groupStart = seen;
    const groupEnd = seen + group.rows.length;
    seen = groupEnd;
    if (groupEnd <= start || groupStart >= end) continue;
    const from = Math.max(0, start - groupStart);
    const to = Math.min(group.rows.length, end - groupStart);
    paged.push({ ...group, rows: group.rows.slice(from, to) });
  }
  return paged;
}

function WhitelistPagination({
  pageIndex,
  pageSize,
  total,
  onPage,
  testId,
  label
}: {
  pageIndex: number;
  pageSize: number;
  total: number;
  onPage: (pageIndex: number) => void;
  testId: string;
  label: string;
}) {
  if (total <= pageSize) return null;
  const pageCount = Math.ceil(total / pageSize);
  const safePage = Math.min(pageIndex, pageCount - 1);
  const start = safePage * pageSize + 1;
  const end = Math.min(total, (safePage + 1) * pageSize);
  return (
    <nav className="pl-whitelist-pagination" aria-label={label} data-testid={testId}>
      <span>
        显示 {start}–{end} / {total}
      </span>
      <div>
        <button
          type="button"
          className="pl-btn pl-btn--ghost text-xs"
          disabled={safePage <= 0}
          onClick={() => onPage(safePage - 1)}
        >
          上一页
        </button>
        <button
          type="button"
          className="pl-btn pl-btn--ghost text-xs"
          disabled={safePage >= pageCount - 1}
          onClick={() => onPage(safePage + 1)}
        >
          下一页
        </button>
      </div>
    </nav>
  );
}

export function TableWhitelist() {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const initialConnectionParam = searchParams.get("connection") ?? null;
  const initialSchemaParam = searchParams.get("schema") ?? null;
  const [connectionFilter, setConnectionFilter] = useState<string>(
    initialConnectionParam && initialConnectionParam.length > 0 ? initialConnectionParam : "all"
  );
  const [schemaFilter, setSchemaFilter] = useState<string>(
    initialSchemaParam && initialSchemaParam.length > 0 ? initialSchemaParam : "all"
  );
  const [statusFilter, setStatusFilter] = useState<WhitelistStatusFilter>("all");
  const [userOverrodeConnection, setUserOverrodeConnection] = useState<boolean>(false);
  const [userOverrodeSchema, setUserOverrodeSchema] = useState<boolean>(false);
  const [search, setSearch] = useState("");
  const [draftByConnection, setDraftByConnection] = useState<Record<string, string[]>>({});
  const [quick, setQuick] = useState<{
    scope: ReturnType<typeof physicalTableScope>; opener: HTMLButtonElement;
  } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  // The preview button is disabled while the dry-run request is pending, which
  // drops focus to <body> in real browsers before the drawer mounts. Keep a ref
  // to the trigger so the drawer can return focus to it on close.
  const previewTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusTone, setStatusTone] = useState<"success" | "warning" | "danger" | null>(null);
  const [openDetails, setOpenDetails] = useState<Record<string, boolean>>({});
  const [groupExpansion, setGroupExpansion] = useState<GroupExpansion>({ mode: "default" });
  const [groupPage, setGroupPage] = useState(0);
  const [invalidPage, setInvalidPage] = useState(0);

  const connectionsQuery = useQuery(connectionsQueryOptions());
  const connections = connectionsQuery.data?.connections ?? [];

  const sourcesQuery = useQuery({
    ...sourcesQueryOptions()
  });
  // P1-75 X5: under stale／pending sources the page keeps P1-80's three-state honesty —
  // dangerous actions (移出无效启用) stay unreachable until a fresh read.
  const sourcesDegraded = useDisplayInfo([DISPLAY_REGION_PATHS.sources]);
  const sourcesUnsettled = sourcesDegraded?.state === "stale" || sourcesDegraded?.state === "pending";

  const tablesQueries = useQueries({
    // REQ-0158：仍对全部连接 enabled:true；连接筛选保持纯前端过滤，不缩减请求集合。
    queries: connections.map((c) => ({
      ...connectionTablesQueryOptions(c.id),
      enabled: true
    }))
  });

  // Build semantic lookup keyed by conn.schema.table
  const sourceByKey = useMemo(() => {
    const map = new Map<string, SourceSummary>();
    for (const s of sourcesQuery.data?.tables ?? []) {
      map.set(`${s.conn}.${s.schema}.${s.table}`, s);
    }
    return map;
  }, [sourcesQuery.data]);

  // Build all connection rows (before filters).
  // P1-80: only treat tables as scanned when the connection tables query succeeded;
  // pending／error must not fall back to [] and invent「无效启用／缺少 Manifest」.
  const connectionRows = useMemo(() => {
    return connections.map((conn, idx) => {
      const query = tablesQueries[idx];
      if (!query || query.isError) {
        return { conn, rows: [] as WhitelistTableRow[], tablesLoadState: "error" as const };
      }
      if (query.isPending || query.data === undefined) {
        return { conn, rows: [] as WhitelistTableRow[], tablesLoadState: "loading" as const };
      }
      const tablesData = query.data;
      const persisted = conn.enabledTables;
      const draft = draftByConnection[conn.id] ?? persisted;
      const caseInsensitive = conn.driver === "sqlserver";
      // REQ-0173 SC-04: persisted／draft 各折叠为一次别名键集合，行级启用判定与
      // 无效启用检出只做常数次键探测；重复／互撞别名数量不参与逐行检查。
      const projection = projectScannedTableEnabled({
        logicalNames: tablesData.tables ?? [],
        physicalNames: tablesData.physicalNames,
        persisted,
        draft,
        caseInsensitive
      });
      const rows: WhitelistTableRow[] = projection.rows.map(
        ({ logicalName, physicalName, enabledPersisted, enabledDraft }) => {
          const { schema, table } = parseQualifiedName(logicalName);
          const key = `${conn.id}.${schema}.${table}`;
          const source = sourceByKey.get(key);
          return {
            connectionId: conn.id,
            schema,
            table,
            logicalName,
            qualifiedName: physicalName,
            enabledPersisted,
            enabledDraft,
            invalidEnabled: false,
            columnCount: source?.columnCount,
            hasTableDesc: source?.hasTableDesc,
            completion: source?.completion
          };
        }
      );
      // Spec 116: surface invalid enabled (enabled but not in local Manifest).
      const persistedRaw = new Set(persisted);
      const draftRaw = new Set(draft);
      for (const qualifiedName of projection.invalidCandidates) {
        const { schema, table } = parseQualifiedName(qualifiedName);
        rows.push({
          connectionId: conn.id,
          schema,
          table,
          logicalName: qualifiedName,
          qualifiedName,
          enabledPersisted: persistedRaw.has(qualifiedName),
          enabledDraft: draftRaw.has(qualifiedName),
          invalidEnabled: true
        });
      }
      return { conn, rows, tablesLoadState: "ready" as const };
    });
  }, [connections, tablesQueries, sourceByKey, draftByConnection]);

  const allConnectionIds = useMemo(() => connections.map((conn) => conn.id).sort(), [connections]);

  // M46: connection is a first-class filter because Schema names can repeat
  // across physical connections.
  useEffect(() => {
    if (userOverrodeConnection) return;
    if (!initialConnectionParam) return;
    if (allConnectionIds.includes(initialConnectionParam)) {
      setConnectionFilter(initialConnectionParam);
    } else if (allConnectionIds.length > 0) {
      setConnectionFilter("all");
    }
  }, [allConnectionIds, initialConnectionParam, userOverrodeConnection]);

  const connectionFilteredRows = useMemo(() => {
    if (connectionFilter === "all") return connectionRows;
    return connectionRows.filter(({ conn }) => conn.id === connectionFilter);
  }, [connectionRows, connectionFilter]);

  const allSchemas = useMemo(() => {
    const set = new Set<string>();
    for (const { conn, rows } of connectionFilteredRows) {
      for (const schema of conn.schemas) if (schema) set.add(schema);
      for (const r of rows) if (r.schema) set.add(r.schema);
    }
    return Array.from(set).sort();
  }, [connectionFilteredRows]);

  // M17: re-honor the ?schema= query param when the user lands on the page.
  // Do not override a later manual selection. Falls back to "all" if the
  // schema is unknown.
  useEffect(() => {
    if (userOverrodeSchema) return;
    if (!initialSchemaParam) return;
    if (allSchemas.includes(initialSchemaParam)) {
      setSchemaFilter(initialSchemaParam);
    } else {
      setSchemaFilter("all");
    }
  }, [allSchemas, initialSchemaParam, userOverrodeSchema]);

  useEffect(() => {
    if (schemaFilter === "all") return;
    if (allSchemas.length === 0) return;
    if (!allSchemas.includes(schemaFilter)) setSchemaFilter("all");
  }, [allSchemas, schemaFilter]);

  // Apply search + schema filter for visible groups (scanned tables only)
  const visibleGroups = useMemo(() => {
    const lowerSearch = search.trim().toLowerCase();
    return connectionFilteredRows.flatMap(({ conn, rows }) => {
      const rowsBySchema = new Map<string, WhitelistTableRow[]>();
      for (const row of rows) {
        if (row.invalidEnabled) continue;
        if (schemaFilter !== "all" && row.schema !== schemaFilter) continue;
        if (statusFilter !== "all" && !matchesStatusFilter(row, statusFilter)) continue;
        if (lowerSearch) {
          const matched =
            row.table.toLowerCase().includes(lowerSearch) ||
            row.qualifiedName.toLowerCase().includes(lowerSearch);
          if (!matched) continue;
        }
        const schemaKey = row.schema || "default";
        const existing = rowsBySchema.get(schemaKey) ?? [];
        existing.push(row);
        rowsBySchema.set(schemaKey, existing);
      }
      return Array.from(rowsBySchema.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([schema, groupedRows]) => ({ conn, schema, rows: groupedRows }));
    });
  }, [connectionFilteredRows, search, schemaFilter, statusFilter]);

  // Spec 116: invalid enabled rows shown when filter is all or matches their schema.
  const visibleInvalidGroups = useMemo(() => {
    const lowerSearch = search.trim().toLowerCase();
    return connectionFilteredRows.flatMap(({ conn, rows }) => {
      const invalidRows = rows.filter((row) => {
        if (!row.invalidEnabled) return false;
        if (schemaFilter !== "all" && row.schema !== schemaFilter) return false;
        if (lowerSearch) {
          const matched =
            row.table.toLowerCase().includes(lowerSearch) ||
            row.qualifiedName.toLowerCase().includes(lowerSearch);
          if (!matched) return false;
        }
        return true;
      });
      if (invalidRows.length === 0) return [];
      return [{ conn, rows: invalidRows }];
    });
  }, [connectionFilteredRows, search, schemaFilter]);

  const hiddenInvalidEnabledCount = useMemo(() => {
    if (schemaFilter === "all") return 0;
    let count = 0;
    for (const { rows } of connectionFilteredRows) {
      for (const row of rows) {
        if (row.invalidEnabled && row.enabledDraft && row.schema !== schemaFilter) {
          count += 1;
        }
      }
    }
    return count;
  }, [connectionFilteredRows, schemaFilter]);

  const draftInvalidEnabledCount = useMemo(() => {
    let count = 0;
    for (const { rows } of connectionFilteredRows) {
      for (const row of rows) {
        if (row.invalidEnabled && row.enabledDraft) count += 1;
      }
    }
    return count;
  }, [connectionFilteredRows]);

  const configuredSchemasWithoutTables = useMemo(() => {
    if (search.trim()) return [];
    return connectionFilteredRows.flatMap(({ conn, rows, tablesLoadState }) => {
      // P1-80 C2: only success／ready connections contribute to「缺少 Manifest」.
      if (tablesLoadState !== "ready") return [];
      const scannedSchemas = new Set(
        rows.filter((row) => !row.invalidEnabled).map((row) => row.schema).filter(Boolean)
      );
      return conn.schemas
        .filter((schema) => schema && (schemaFilter === "all" || schemaFilter === schema))
        .filter((schema) => !scannedSchemas.has(schema))
        .map((schema) => ({ conn, schema }));
    });
  }, [connectionFilteredRows, search, schemaFilter]);

  const tablesListNotReady = useMemo(
    () => sourcesUnsettled || connectionFilteredRows.some(({ tablesLoadState }) => tablesLoadState !== "ready"),
    [connectionFilteredRows, sourcesUnsettled]
  );

  const showFocusedMissingManifest =
    schemaFilter !== "all" && configuredSchemasWithoutTables.length === 1;

  const visibleTotal = visibleGroups.reduce((sum, g) => sum + g.rows.length, 0);
  const visibleChecked = visibleGroups.reduce(
    (sum, g) => sum + g.rows.filter((r) => r.enabledDraft).length,
    0
  );
  const largeList = visibleTotal > WHITELIST_ROW_BUDGET;
  const activeGroupKey = useMemo(() => {
    if (!largeList || visibleGroups.length === 0) return null;
    if (groupExpansion.mode === "closed") return null;
    if (groupExpansion.mode === "open") {
      const stillVisible = visibleGroups.some(
        (group) => whitelistGroupKey(group.conn.id, group.schema) === groupExpansion.key
      );
      if (stillVisible) return groupExpansion.key;
    }
    const first = visibleGroups[0];
    return whitelistGroupKey(first.conn.id, first.schema);
  }, [groupExpansion, largeList, visibleGroups]);
  const expandedGroup =
    activeGroupKey === null
      ? null
      : visibleGroups.find(
          (group) => whitelistGroupKey(group.conn.id, group.schema) === activeGroupKey
        ) ?? null;
  const expandedGroupTotal = expandedGroup?.rows.length ?? 0;
  const groupPageCount = Math.max(1, Math.ceil(expandedGroupTotal / WHITELIST_ROW_BUDGET));
  const safeGroupPage = Math.min(groupPage, groupPageCount - 1);
  const invalidTotal = visibleInvalidGroups.reduce((sum, group) => sum + group.rows.length, 0);
  const invalidPageCount = Math.max(1, Math.ceil(invalidTotal / WHITELIST_ROW_BUDGET));
  const safeInvalidPage = Math.min(invalidPage, invalidPageCount - 1);
  const pagedInvalidGroups = sliceGroupsByRowPage(
    visibleInvalidGroups,
    safeInvalidPage,
    WHITELIST_ROW_BUDGET
  );

  useEffect(() => {
    setGroupExpansion({ mode: "default" });
    setGroupPage(0);
    setInvalidPage(0);
  }, [connectionFilter, schemaFilter, statusFilter, search]);

  function identityEntries(connId: string): TableIdentityEntry[] {
    const idx = connections.findIndex((item) => item.id === connId);
    const physicalNames = tablesQueries[idx]?.data?.physicalNames ?? {};
    return Object.entries(physicalNames).map(([logicalName, physicalName]) => ({
      logicalName,
      physicalName
    }));
  }

  function canonicalFor(conn: ConnectionInfo, names: readonly string[]): string[] {
    return canonicalEnabledTables(names, identityEntries(conn.id), conn.driver === "sqlserver");
  }

  function withoutRow(names: readonly string[], row: WhitelistTableRow, caseInsensitive: boolean): string[] {
    if (row.invalidEnabled) return names.filter((name) => name !== row.qualifiedName);
    return names.filter(
      (name) => !enabledNameMatchesRow(name, row.logicalName, row.qualifiedName, caseInsensitive)
    );
  }

  // Dirty check + diff stats. 比较的是即将保存的物理名，和磁盘上的原始启用值。
  const diffStats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const { conn } of connectionRows) {
      const draft = canonicalFor(conn, draftByConnection[conn.id] ?? conn.enabledTables);
      const persisted = conn.enabledTables;
      added += setDifference(draft, persisted).length;
      removed += setDifference(persisted, draft).length;
    }
    return { added, removed, isDirty: added + removed > 0 };
  }, [connectionRows, draftByConnection, connections, tablesQueries]);
  const changedTableCount = diffStats.added + diffStats.removed;

  const changedConnections = useMemo(() => {
    return connectionRows.filter(({ conn }) => {
      const draft = canonicalFor(conn, draftByConnection[conn.id] ?? conn.enabledTables);
      return !isEqualSet(draft, conn.enabledTables);
    });
  }, [connectionRows, draftByConnection, connections, tablesQueries]);

  function setDraftForConnection(connId: string, newDraft: string[]) {
    setDraftByConnection((prev) => ({ ...prev, [connId]: newDraft }));
  }

  function toggleRow(row: WhitelistTableRow) {
    const conn = connections.find((c) => c.id === row.connectionId);
    if (!conn) return;
    const caseInsensitive = conn.driver === "sqlserver";
    const current = draftByConnection[conn.id] ?? conn.enabledTables;
    const kept = withoutRow(current, row, caseInsensitive);
    const next = row.enabledDraft ? kept : [...kept, row.qualifiedName];
    setDraftForConnection(conn.id, next);
    setPreviewOpen(false);
  }

  function selectAllVisible() {
    setPreviewOpen(false);
    setDraftByConnection((prev) => {
      const next = { ...prev };
      applyVisibleBatch(next, "selectAll");
      return next;
    });
  }

  function invertVisible() {
    setPreviewOpen(false);
    setDraftByConnection((prev) => {
      const next = { ...prev };
      applyVisibleBatch(next, "invert");
      return next;
    });
  }

  /**
   * REQ-0173 SC-04: 同一连接的可见行合并成一次批量草稿更新，按既有顺序
   * 逐行处理别名重叠／SQLServer 大小写／三段名，等价于旧的逐行循环。
   */
  function applyVisibleBatch(
    next: Record<string, string[]>,
    mode: VisibleBatchMode
  ) {
    const grouped = new Map<string, { conn: ConnectionInfo; rows: VisibleTableRowRef[] }>();
    // 保持 visibleGroups 的连接／Schema 组序与行序；同连接多组在行序上拼接。
    for (const { conn, rows } of visibleGroups) {
      let entry = grouped.get(conn.id);
      if (!entry) {
        entry = { conn, rows: [] };
        grouped.set(conn.id, entry);
      }
      for (const row of rows) entry.rows.push(row);
    }
    for (const { conn, rows } of grouped.values()) {
      next[conn.id] = applyVisibleRowsBatch(
        next[conn.id] ?? conn.enabledTables,
        rows,
        conn.driver === "sqlserver",
        mode
      );
    }
  }

  function resetDraft() {
    setDraftByConnection({});
    setPreviewOpen(false);
    setStatusMessage(null);
    setStatusTone(null);
  }

  /** Spec 116: drop all invalid-enabled entries from draft for filtered connections. */
  function removeInvalidEnabled() {
    setPreviewOpen(false);
    setDraftByConnection((prev) => {
      const next = { ...prev };
      for (const { conn, rows } of connectionFilteredRows) {
        const current = new Set(next[conn.id] ?? conn.enabledTables);
        for (const row of rows) {
          if (row.invalidEnabled) current.delete(row.qualifiedName);
        }
        next[conn.id] = Array.from(current);
      }
      return next;
    });
  }

  /**
   * Action-column cell renderer. The action column must never mix in-page
   * state toggles with cross-module navigation; enable / disable is owned
   * exclusively by the row checkbox. Draft states always render 待保存.
   */
  function renderActionCell(status: WhitelistStatus, row: WhitelistTableRow) {
    if (status === "draft_enable" || status === "draft_disable" || status === "orphan_pending_remove") {
      return (
        <span
          className="text-xs text-fg-muted notranslate"
          translate="no"
          data-testid="whitelist-action-draft"
        >
          待保存
        </span>
      );
    }
    if (status === "invalid_enabled") {
      return (
        <span
          className="text-xs text-fg-muted notranslate"
          translate="no"
          data-testid="whitelist-action-invalid-enabled"
        >
          本地无 Manifest
        </span>
      );
    }
    const target = `/catalog/${encodeURIComponent(row.connectionId)}/${encodeURIComponent(row.schema)}/${encodeURIComponent(row.table)}`;
    const label =
      status === "enabled_complete"
        ? "查看语义 ↗"
        : status === "enabled_semantic_pending"
          ? "编辑语义 ↗"
          : "查看字段 ↗";
    const testId =
      status === "enabled_complete"
        ? "whitelist-action-view"
        : status === "enabled_semantic_pending"
          ? "whitelist-action-edit"
          : "whitelist-action-fields";
    return (
      <Link
        className="pl-inline-link text-xs notranslate"
        to={target}
        data-testid={testId}
        translate="no"
      >
        {label}
      </Link>
    );
  }

  function toggleDetails(key: string) {
    setOpenDetails((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function copyManifestPath(schemaManifestPath: string) {
    await copyTextWithToast(schemaManifestPath, {
      successMessage: "已复制 Manifest 路径",
      failureMessage: "复制路径失败"
    });
  }

  function updateSaveProgress(_connId: string, _phase: never, _detail?: string) {
    // Removed in M14. Saving the whitelist only writes enabled_tables; catalog
    // reload is an explicit toolbar action.
    void _connId;
    void _phase;
  }

  const previewMutation = useMutation({
    mutationFn: async () => {
      const results: EnabledTablesPreviewByConnection[] = [];
      for (const { conn } of changedConnections) {
        const draft = canonicalFor(conn, draftByConnection[conn.id] ?? conn.enabledTables);
        const preview = await apiPut<EnabledTablesPreview>(
          `/api/connections/${encodeURIComponent(conn.id)}/enabled-tables`,
          { dryRun: true, enabledTables: draft }
        );
        results.push({ connId: conn.id, preview });
      }
      return results;
    },
    onSuccess: () => setPreviewOpen(true),
    onError: (err) =>
      toast.error(`预览失败：${err instanceof Error ? err.message : "未知错误"}`)
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const results: Array<{ connId: string; write: EnabledTablesWrite }> = [];
      for (const { conn } of changedConnections) {
        const draft = canonicalFor(conn, draftByConnection[conn.id] ?? conn.enabledTables);
        const write = await apiPut<EnabledTablesWrite>(
          `/api/connections/${encodeURIComponent(conn.id)}/enabled-tables`,
          { dryRun: false, enabledTables: draft }
        );
        results.push({ connId: conn.id, write });
      }
      return results;
    },
    onSuccess: async (results) => {
      const allWritten = results.every((r) => r.write.written);
      if (!allWritten) {
        toast.error("启用表范围保存未完成，请重试。");
        setStatusMessage("启用表范围保存未完成");
        setStatusTone("danger");
        return;
      }

      // Spec 14 §0.3 / P1-64 D11 — written alone is not success; missing ack fails closed.
      const ackFailed = results.filter((r) => r.write.runtimeAck !== true);
      if (ackFailed.length > 0) {
        const issueSummary = summarizePolicyRuntimeIssues(
          ackFailed.flatMap((r) => r.write.policyRuntimeIssues ?? [])
        );
        toast.error(
          `启用表范围已写入磁盘，但策略运行态未确认。${issueSummary}。请修复 Source Map 冲突后重新保存。`
        );
        setStatusMessage(
          `启用表范围已写入，策略运行态未确认：${issueSummary}`
        );
        setStatusTone("danger");
        setDraftByConnection((prev) => {
          const next = { ...prev };
          for (const r of results) delete next[r.connId];
          return next;
        });
        setPreviewOpen(false);
        void queryClient.invalidateQueries({ queryKey: queryKeys.connections });
        void queryClient.invalidateQueries({ queryKey: queryKeys.sources });
        for (const r of results) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.connectionTables(r.connId) });
        }
        return;
      }

      // Sync drafts to the just-persisted state for the changed connections.
      setDraftByConnection((prev) => {
        const next = { ...prev };
        for (const r of results) delete next[r.connId];
        return next;
      });
      setPreviewOpen(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.connections });
      void queryClient.invalidateQueries({ queryKey: queryKeys.sources });
      for (const r of results) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.connectionTables(r.connId) });
      }

      // M45: auto-reload local catalog after save so the user never sees a
      // stale "保存不会自动刷新本地目录" warning with no follow-up.
      const warningCount = results.reduce(
        (sum, r) => sum + (r.write.warnings?.length ?? 0),
        0
      );
      const executionPending = results.some((r) => r.write.executionRuntimePending === true);
      if (warningCount > 0) {
        toast.success(
          `启用表范围已保存；仍有 ${warningCount} 张无效启用，可在本页移出。`
        );
        setStatusMessage(
          `启用表范围已保存；仍有 ${warningCount} 张无效启用（本地无 Manifest），可使用「移出无效启用」清理。`
        );
        setStatusTone("warning");
      } else if (executionPending) {
        toast.success("启用表范围已保存；执行层仍在同步，请稍后重试问数或刷新本地目录。");
        setStatusMessage("启用表范围已保存；执行层同步中（executionRuntimePending）。");
        setStatusTone("warning");
      } else {
        toast.success("启用表范围已保存");
        setStatusMessage("启用表范围已保存，正在刷新本地目录...");
        setStatusTone("success");
      }
      const reloadErrors: string[] = [];
      for (const { connId } of results) {
        try {
          await apiPost<{ tables: number; enabledTables: number; warnings: unknown[] }>(
            "/api/catalog/reload",
            { connectionId: connId }
          );
        } catch (err) {
          reloadErrors.push(
            `${connId}: ${err instanceof Error ? err.message : "未知错误"}`
          );
        }
      }
      if (reloadErrors.length === 0) {
        if (warningCount === 0) {
          setStatusMessage("启用表范围已保存，本地目录已刷新。");
          setStatusTone("success");
        }
      } else {
        setStatusMessage(
          `启用表范围已保存；本地目录刷新失败，请重试。${reloadErrors.join(" / ")}`
        );
        setStatusTone("danger");
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.sources });
    },
    onError: (err) => {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code: unknown }).code)
          : "";
      if (code === "CONFIG_WRITE_BUSY") {
        toast.error("配置写入较多，请稍后重试。");
        return;
      }
      toast.error(`保存失败：${err instanceof Error ? err.message : "未知错误"}`);
    }
  });

  if (connectionsQuery.isLoading) {
    return <p className="pl-notice">正在加载连接列表...</p>;
  }

  return (
    <div
      className={`pl-page-stack${diffStats.isDirty ? " pl-page-stack--safe-bottom" : ""}`}
    >
      <PageHeader
        title="启用表范围"
        description="配置各连接进入语义层的表范围，并审阅保存前变更。"
      />

      <DisplayDegradedNotice
        paths={[DISPLAY_REGION_PATHS.sources]}
        queryKeys={[queryKeys.sources]}
        onRefresh={() => sourcesQuery.refetch()}
        refreshing={displayRefreshing(sourcesQuery)}
        pendingText="正在读取表清单…"
        testId="whitelist-display-degraded-notice"
      />

      <section className="pl-panel">
        {connections.length === 0 && (
          <p className="text-sm text-fg-muted" data-testid="enabled-tables-empty">
            暂无连接配置。请先在 <Link to="/connections">连接概览</Link> 新建连接。
          </p>
        )}

        {connections.length > 0 && (
          <div className="pl-whitelist-toolbar" role="toolbar" aria-label="启用表范围工具栏">
            <div className="pl-whitelist-filter-area" data-testid="pl-whitelist-filter-area">
              <label className="grid gap-1.5 text-sm pl-whitelist-search">
                <span>搜索</span>
                <input
                  className="pl-input pl-whitelist-search-input"
                  placeholder="搜索表名/描述…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="notranslate" translate="no">连接筛选</span>
                <select
                  className="pl-input notranslate"
                  value={connectionFilter}
                  onChange={(e) => {
                    // flushSync：保证「用户已手动选择」标记与筛选值在同一提交里生效，
                    // 避免高负载下 React 优先级调度把两个 setState 拆散（既有 flake）。
                    flushSync(() => {
                      setUserOverrodeConnection(true);
                      setConnectionFilter(e.target.value);
                    });
                  }}
                  aria-label="连接筛选"
                  translate="no"
                >
                  <option className="notranslate" value="all" translate="no">全部连接</option>
                  {allConnectionIds.map((connId) => (
                    <option className="notranslate" key={connId} value={connId} translate="no">
                      {connId}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="notranslate" translate="no">Schema 筛选</span>
                <select
                  className="pl-input notranslate"
                  value={schemaFilter}
                  onChange={(e) => {
                    // flushSync：保证「用户已手动选择」标记与筛选值在同一提交里生效，
                    // 避免高负载下 React 优先级调度把两个 setState 拆散（既有 flake）。
                    flushSync(() => {
                      setUserOverrodeSchema(true);
                      setSchemaFilter(e.target.value);
                    });
                  }}
                  aria-label="Schema 筛选"
                  translate="no"
                >
                  <option className="notranslate" value="all" translate="no">全部 Schema</option>
                  {allSchemas.map((s) => (
                    <option className="notranslate" key={s} value={s} translate="no">
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm">
                <span>状态筛选</span>
                <select
                  className="pl-input"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as WhitelistStatusFilter)}
                  aria-label="状态筛选"
                >
                  <option value="all">全部</option>
                  <option value="disabled">未启用</option>
                  <option value="enabled_semantic_pending">已启用，待补语义</option>
                  <option value="enabled_complete">已启用，语义完成</option>
                </select>
              </label>
            </div>
            <div className="pl-whitelist-toolbar-actions" data-testid="pl-whitelist-toolbar-actions">
              <span
                className="pl-whitelist-selection-summary"
                aria-live="polite"
                data-testid="pl-whitelist-selection-summary"
              >
                已选 {visibleChecked}/{visibleTotal} 张表
              </span>
              {draftInvalidEnabledCount > 0 ? (
                <button
                  type="button"
                  className="pl-btn pl-btn--secondary"
                  onClick={removeInvalidEnabled}
                  disabled={tablesListNotReady}
                  data-testid="whitelist-remove-invalid-enabled"
                  translate="no"
                  title={
                    tablesListNotReady
                      ? "表清单未就绪，请待读取完成后再移出无效启用"
                      : undefined
                  }
                >
                  移出无效启用
                </button>
              ) : null}
              {visibleTotal > 0 ? (
                <div className="pl-whitelist-batch-actions" data-testid="whitelist-batch-actions">
                  <button
                    type="button"
                    className="pl-btn pl-btn--secondary"
                    onClick={selectAllVisible}
                    data-testid="whitelist-select-all"
                    translate="no"
                  >
                    全选
                  </button>
                  <button
                    type="button"
                    className="pl-btn pl-btn--secondary"
                    onClick={invertVisible}
                    data-testid="whitelist-invert"
                    translate="no"
                  >
                    反选
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        )}

      {connectionFilteredRows
        .filter(({ tablesLoadState }) => tablesLoadState === "loading" || tablesLoadState === "error")
        .map(({ conn, tablesLoadState }) => {
          const connIdx = connections.findIndex((c) => c.id === conn.id);
          const isError = tablesLoadState === "error";
          return (
            <div
              key={`${conn.id}-tables-${tablesLoadState}`}
              className={`pl-validation-banner mt-4 notranslate ${
                isError ? "pl-validation-banner--danger" : ""
              }`}
              translate="no"
              role="status"
              data-testid={
                isError
                  ? `whitelist-tables-error-${conn.id}`
                  : `whitelist-tables-loading-${conn.id}`
              }
            >
              <span className="notranslate" translate="no">
                {isError
                  ? `连接 ${conn.id}：表清单读取失败，请重试。`
                  : `连接 ${conn.id}：正在读取表清单…`}
              </span>
              {isError && connIdx >= 0 ? (
                <button
                  type="button"
                  className="pl-btn pl-btn--ghost pl-btn--sm"
                  onClick={() => {
                    void tablesQueries[connIdx]?.refetch();
                  }}
                  data-testid={`whitelist-tables-retry-${conn.id}`}
                >
                  重试
                </button>
              ) : null}
            </div>
          );
        })}

      {configuredSchemasWithoutTables.length > 0 && !showFocusedMissingManifest ? (
        <div
          className="pl-whitelist-missing-summary pl-validation-banner pl-validation-banner--warning notranslate"
          translate="no"
          role="status"
          data-testid="whitelist-missing-manifest-summary"
        >
          <span className="notranslate" translate="no">
            {missingManifestSummaryCopy(configuredSchemasWithoutTables)}
          </span>
          <Link
            to="/connections"
            className="pl-card-cta notranslate"
            translate="no"
            data-testid="whitelist-missing-manifest-summary-link"
          >
            去连接概览上传 Manifest ↗
          </Link>
        </div>
      ) : null}

      {hiddenInvalidEnabledCount > 0 ? (
        <div
          className="pl-validation-banner pl-validation-banner--warning mt-4"
          role="status"
          data-testid="whitelist-hidden-invalid-enabled-banner"
        >
          <span className="notranslate" translate="no">
            本连接另有 {hiddenInvalidEnabledCount} 张无效启用（本地无 Manifest），当前 Schema 筛选下未显示。
          </span>
          <button
            type="button"
            className="pl-btn pl-btn--ghost pl-btn--sm"
            onClick={() => {
              // flushSync：同上，保证覆盖标记与筛选值原子提交。
              flushSync(() => {
                setUserOverrodeSchema(true);
                setSchemaFilter("all");
              });
            }}
            data-testid="whitelist-show-invalid-enabled"
          >
            查看全部
          </button>
          <button
            type="button"
            className="pl-btn pl-btn--ghost pl-btn--sm"
            onClick={removeInvalidEnabled}
            data-testid="whitelist-remove-invalid-enabled-from-banner"
          >
            移出无效启用
          </button>
        </div>
      ) : null}

      {largeList ? (
        <p
          className="pl-whitelist-large-list-notice notranslate"
          translate="no"
          data-testid="whitelist-large-list-notice"
        >
          {visibleGroups.length > 1
            ? `共 ${visibleTotal} 张表，已按 Schema 折叠，一次展开一组。`
            : `共 ${visibleTotal} 张表，已分页显示。`}
        </p>
      ) : null}

      {visibleGroups.length > 0 && (
        <div className="pl-table-wrapper mt-4">
          <table className="pl-data-grid pl-data-table pl-whitelist-table" data-testid="pl-whitelist-table">
            <WhitelistColgroup />
            <thead>
              <tr>
                <th>选择</th>
                <th className="notranslate" translate="no">表名 (Table)</th>
                <th className="pl-whitelist-table-num-head">字段数</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            {visibleGroups.map(({ conn, schema, rows }) => {
              const key = whitelistGroupKey(conn.id, schema);
              const expanded = !largeList || key === activeGroupKey;
              const mountedRows = !expanded
                ? []
                : rows.length <= WHITELIST_ROW_BUDGET
                  ? rows
                  : rows.slice(
                      safeGroupPage * WHITELIST_ROW_BUDGET,
                      (safeGroupPage + 1) * WHITELIST_ROW_BUDGET
                    );
              return (
              <tbody
                key={`${conn.id}-${schema}`}
                data-testid={`whitelist-group-${conn.id}-${schema}`}
              >
                <tr className="pl-table-group-row">
                  <td colSpan={5}>
                    {largeList ? (
                      <button
                        type="button"
                        className="pl-whitelist-group-toggle"
                        aria-expanded={expanded}
                        data-testid={`whitelist-group-toggle-${conn.id}-${schema}`}
                        onClick={() => {
                          setGroupPage(0);
                          setGroupExpansion(
                            expanded ? { mode: "closed" } : { mode: "open", key }
                          );
                        }}
                      >
                        <span className="notranslate" translate="no">
                          连接：{conn.id} · Schema：{schema}
                        </span>
                        <span className="pl-table-group-row-count notranslate" translate="no">
                          （共 {rows.length} 张表）
                        </span>
                        <span className="pl-whitelist-group-toggle-action">
                          {expanded ? "收起" : "展开"}
                        </span>
                      </button>
                    ) : (
                      <>
                        <span className="notranslate" translate="no">
                          连接：{conn.id} · Schema：{schema}
                        </span>
                        <span className="pl-table-group-row-count notranslate" translate="no">
                          （共 {rows.length} 张表）
                        </span>
                      </>
                    )}
                  </td>
                </tr>
                {mountedRows.map((row) => {
                  const status = whitelistStatus(row);
                  const scope = physicalTableScope(row.connectionId, row.schema, row.table, row.qualifiedName);
                  return (
                    <tr
                      key={`${row.connectionId}-${row.qualifiedName}`}
                      data-testid={`whitelist-row-${row.qualifiedName}`}
                    >
                      <td>
                        <label className="pl-checkbox-hit">
                          <input
                            type="checkbox"
                            checked={row.enabledDraft}
                            onChange={() => toggleRow(row)}
                            aria-label={`选择 ${row.table}`}
                          />
                        </label>
                      </td>
                      <td>
                        <span
                          className="pl-whitelist-table-name font-medium notranslate"
                          translate="no"
                          title={row.table}
                        >
                          {row.table}
                        </span>
                      </td>
                      <td className="pl-whitelist-table-num notranslate" translate="no">
                        {row.columnCount !== undefined ? `${row.columnCount} 个` : "-"}
                      </td>
                      <td>
                        <span className={STATUS_CLASS[status]}>{STATUS_LABELS[status]}</span>
                      </td>
                      <td className="pl-whitelist-table-action">
                        <div className="flex flex-wrap items-center gap-2">
                          {renderActionCell(status, row)}
                          {scope.url && <Button size="sm" variant="ghost" data-testid={"adpp-quick-" + scope.key}
                            disabledReason={quick ? "请先关闭已打开的快速探查。" : undefined}
                            onClick={event => setQuick({ scope, opener: event.currentTarget })}>快速探查</Button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              );
            })}
          </table>
          <WhitelistPagination
            pageIndex={safeGroupPage}
            pageSize={WHITELIST_ROW_BUDGET}
            total={expandedGroupTotal}
            onPage={setGroupPage}
            testId="whitelist-pagination"
            label="当前 Schema 分页"
          />
        </div>
      )}

      {visibleInvalidGroups.length > 0 ? (
        <div className="pl-table-wrapper mt-4" data-testid="whitelist-invalid-enabled-section">
          <table className="pl-data-grid pl-data-table pl-whitelist-table">
            <WhitelistColgroup />
            <thead>
              <tr>
                <th>选择</th>
                <th className="notranslate" translate="no">表名 (Table)</th>
                <th className="pl-whitelist-table-num-head">字段数</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            {pagedInvalidGroups.map(({ conn, rows, totalCount }) => (
              <tbody
                key={`${conn.id}-invalid-enabled`}
                data-testid={`whitelist-invalid-group-${conn.id}`}
              >
                <tr className="pl-table-group-row">
                  <td colSpan={5}>
                    <span className="notranslate" translate="no">
                      连接：{conn.id} · 已启用 · 本地无 Manifest
                    </span>
                    <span className="pl-table-group-row-count notranslate" translate="no">
                      （共 {totalCount} 张表）
                    </span>
                  </td>
                </tr>
                {rows.map((row) => {
                  const status = whitelistStatus(row);
                  return (
                    <tr
                      key={`${row.connectionId}-invalid-${row.qualifiedName}`}
                      data-testid={`whitelist-invalid-row-${row.qualifiedName}`}
                    >
                      <td>
                        <label className="pl-checkbox-hit">
                          <input
                            type="checkbox"
                            checked={row.enabledDraft}
                            onChange={() => toggleRow(row)}
                            aria-label={`选择无效启用 ${row.qualifiedName}`}
                          />
                        </label>
                      </td>
                      <td>
                        <span
                          className="pl-whitelist-table-name font-medium notranslate"
                          translate="no"
                          title={row.qualifiedName}
                        >
                          {row.qualifiedName}
                        </span>
                      </td>
                      <td className="pl-whitelist-table-num notranslate" translate="no">
                        -
                      </td>
                      <td>
                        <span className={STATUS_CLASS[status]}>{STATUS_LABELS[status]}</span>
                      </td>
                      <td className="pl-whitelist-table-action">{renderActionCell(status, row)}</td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
          <WhitelistPagination
            pageIndex={safeInvalidPage}
            pageSize={WHITELIST_ROW_BUDGET}
            total={invalidTotal}
            onPage={setInvalidPage}
            testId="whitelist-invalid-pagination"
            label="无效启用分页"
          />
        </div>
      ) : null}

      {showFocusedMissingManifest && configuredSchemasWithoutTables.map(({ conn, schema }) => {
        const schemaManifestPath = `semantic-layer/${conn.id}/_schema/${schema}.yaml`;
        const detailsKey = `${conn.id}-${schema}`;
        const detailsId = `whitelist-missing-manifest-details-${conn.id}-${schema}`;
        const isDetailsOpen = openDetails[detailsKey] === true;
        return (
          <section
            key={`${conn.id}-${schema}-configured-empty`}
            className="pl-table-group mt-4"
            data-testid={`configured-schema-empty-${conn.id}-${schema}`}
          >
            <div className="pl-table-group-heading notranslate" translate="no">
              连接：{conn.id} · Schema：{schema}
            </div>
            <div
              className="pl-missing-manifest-diagnostic notranslate"
              translate="no"
            >
              <p
                className="pl-missing-manifest-title notranslate"
                translate="no"
                data-testid={`whitelist-missing-manifest-title-${conn.id}-${schema}`}
              >
                {`缺少 Manifest：${schema}`}
              </p>
              <p className="pl-missing-manifest-description notranslate" translate="no">
                {`${schema} 已在连接配置中启用，但本地 schema 文件不存在。`}
              </p>
              <p className="pl-missing-manifest-path-row">
                <span>路径：</span>
                <code
                  className="notranslate"
                  translate="no"
                  dir="ltr"
                  data-testid={`whitelist-missing-manifest-path-${conn.id}-${schema}`}
                >
                  {schemaManifestPath}
                </code>
              </p>
              {isDetailsOpen ? (
                <p
                  id={detailsId}
                  className="pl-missing-manifest-details-content notranslate"
                  translate="no"
                  data-testid={`whitelist-missing-manifest-details-${conn.id}-${schema}`}
                >
                  启用表范围只读取本地 <code className="notranslate" translate="no">YAML</code> 资产。刷新本地目录不会连接数据库，也不会生成新的 Manifest。
                </p>
              ) : null}
              <div className="pl-missing-manifest-actions">
                <button
                  type="button"
                  className="pl-btn pl-btn--ghost pl-btn--sm"
                  aria-expanded={isDetailsOpen}
                  aria-controls={detailsId}
                  onClick={() => toggleDetails(detailsKey)}
                  data-testid={`whitelist-missing-manifest-toggle-${conn.id}-${schema}`}
                >
                  {isDetailsOpen ? "收起详情" : "展开详情"}
                </button>
                <button
                  type="button"
                  className="pl-btn pl-btn--ghost pl-btn--sm"
                  onClick={() => void copyManifestPath(schemaManifestPath)}
                  data-testid={`whitelist-missing-manifest-copy-${conn.id}-${schema}`}
                >
                  复制路径
                </button>
                <Link
                  to="/connections"
                  className="pl-card-cta notranslate"
                  translate="no"
                  data-testid={`whitelist-missing-manifest-overview-${conn.id}-${schema}`}
                >
                  去连接概览上传 Manifest ↗
                </Link>
              </div>
            </div>
          </section>
        );
      })}

      {connections.length > 0 &&
        visibleGroups.length === 0 &&
        visibleInvalidGroups.length === 0 &&
        configuredSchemasWithoutTables.length === 0 &&
        !tablesListNotReady && (
        <div className="pl-empty-state mt-4">
          当前筛选条件下没有可启用的表。
        </div>
      )}
      </section>

      {statusMessage && (
        <div
          className={`pl-validation-banner ${
            statusTone === "danger"
              ? "pl-validation-banner--danger"
              : statusTone === "warning"
                ? "pl-validation-banner--warning"
              : "pl-validation-banner--success"
          }`}
          role="status"
          aria-live="polite"
          data-testid="whitelist-status-banner"
        >
          {statusMessage}
        </div>
      )}

      {diffStats.isDirty && (
        <div
          className="pl-floating-dock"
          role="region"
          aria-label="启用表范围变更操作"
          data-testid="whitelist-floating-bar"
        >
          <div className="pl-floating-dock-text notranslate" translate="no">
            已修改 {changedTableCount} 张表，尚未写入 ktx.yaml
            <span className="block text-xs font-normal text-fg-muted notranslate" translate="no">
              新增 {diffStats.added} 张表 / 移除 {diffStats.removed} 张表，保存成功后会自动刷新本地目录。
            </span>
            {saveMutation.isPending && (
              <span className="block text-xs font-normal text-fg-muted notranslate" translate="no">
                正在写入 ktx.yaml（共 {changedConnections.length} 个连接）
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="pl-btn pl-btn--ghost" onClick={resetDraft}>
              放弃
            </button>
            <button
              ref={previewTriggerRef}
              type="button"
              className="pl-btn pl-btn--secondary"
              onClick={() => previewMutation.mutate()}
              disabled={previewMutation.isPending || changedConnections.length === 0}
            >
              {previewMutation.isPending ? "生成中..." : "预览 YAML"}
            </button>
            <button
              type="button"
              className={quick ? "pl-btn pl-btn--secondary" : "pl-btn pl-btn--primary"}
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending}
              data-testid="whitelist-save-changes"
            >
              {saveMutation.isPending ? "保存中..." : "保存变更"}
            </button>
          </div>
        </div>
      )}

      {quick && <QuickTablePreview {...quick} onClose={() => setQuick(null)}
        hostPending={diffStats.isDirty || saveMutation.isPending} />}
      {previewOpen && previewMutation.data && previewMutation.data.length > 0 && (
        <SideDrawer
          open={previewOpen}
          onClose={() => setPreviewOpen(false)}
          size="lg"
          title="YAML 预览"
          description={
            <span className="notranslate" translate="no">
              写入 ktx.yaml 前的最终检查，共 {previewMutation.data.length} 个连接。
            </span>
          }
          data-testid="yaml-preview-drawer"
          returnFocusTo={previewTriggerRef}
        >
          {previewMutation.data.map(({ connId, preview }) => (
            <section className="pl-preview-section" key={connId}>
              <h3 className="text-sm font-semibold notranslate" translate="no">Connection: {connId}</h3>
              <p className="text-sm notranslate" translate="no">
                启用表范围：{preview.oldEnabledTables.length} -&gt;{" "}
                {preview.newEnabledTables.length}
              </p>
              <div className="flex flex-wrap gap-2">
                {setDifference(
                  preview.newEnabledTables,
                  preview.oldEnabledTables
                ).map((t) => (
                  <span
                    key={`${connId}-add-${t}`}
                    className="pl-status-badge pl-status-badge--included"
                  >
                    新增：{t}
                  </span>
                ))}
                {setDifference(
                  preview.oldEnabledTables,
                  preview.newEnabledTables
                ).map((t) => (
                  <span
                    key={`${connId}-del-${t}`}
                    className="pl-status-badge pl-status-badge--disabled"
                  >
                    移除：{t}
                  </span>
                ))}
              </div>
              <details className="pl-preview-diff" data-testid={`preview-diff-${connId}`}>
                <summary className="text-xs font-medium text-fg-muted cursor-pointer">
                  完整 YAML diff
                </summary>
                <DiffViewer diff={preview.diff} />
              </details>
            </section>
          ))}
        </SideDrawer>
      )}

    </div>
  );
}
