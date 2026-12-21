import * as Dialog from "@radix-ui/react-dialog";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiGet, apiPost } from "../lib/apiClient";
import {
  batchItemForTable,
  chunkTableGrants,
  fetchRowPolicyTemplateBatch,
  isCompleteTableIdentity,
  mergeBatchResponses,
  tableIdentityFromGrant,
  type RowPolicyTemplateBatchItem,
} from "../lib/rowPolicyTemplateBatch";
import type { SourceDetail } from "../lib/types";
import type { RowPolicyPredicateDraft, TableGrant } from "../lib/rolePermissionDraft";
import {
  canSwitchV2ToSimpleForm,
  formatRowPolicyV2ToSqlClient,
  groupTableGrants,
  permissionTableKey
} from "../lib/rolePermissionDraft";
import {
  useRowPolicyPreview,
  type RowPolicyDisabledSkippedAgent,
  type RowPolicyPreviewConfirmation,
  type RowPolicyPreviewEntry,
  type RowPolicyPreviewOperation,
  type RowPolicyPreviewResponse,
} from "../lib/rowPolicyPreview";
import {
  RowPolicyDnfPreview,
  type RowPolicyDnfGrant,
} from "./admin/RowPolicyDnfPreview";
import {
  RowPolicyAuthoringModeBadge,
  RowPolicyTemplatePicker,
  type RowPolicyTemplateOption,
} from "./admin/RowPolicyTemplatePicker";
import type { RowPolicyTemplateListResponse } from "./admin/RowPolicyTemplatePanel";
import { VirtualWindow } from "./ui/VirtualWindow";

export interface RoleRowPolicyPanelProps {
  tables: TableGrant[];
  onChange: (tables: TableGrant[]) => void;
  disabled?: boolean;
  catalogBound?: boolean;
  roleId?: string;
  previewRole?: unknown;
  /**
   * REQ-0172 (B-1) — the write operation the page's save flow will take.
   * Passed verbatim into the preview query so the panel and the save entry
   * point stay on ONE shared preview request (and one proof).
   */
  previewOperation?: RowPolicyPreviewOperation;
  /** Required exactly for `previewOperation: "role.copy"`: the source Role id. */
  copySourceRoleId?: string;
  onConfirmation?: (confirmation: RowPolicyPreviewConfirmation | null) => void;
}

export type { RowPolicyPreviewConfirmation };

type TableIdentity = { connectionId: string; schema: string; sourceName: string };

function tableIdentityOf(table: TableGrant): TableIdentity {
  return tableIdentityFromGrant(table);
}

function tableHasRowPolicy(table: TableGrant): boolean {
  return (
    Boolean(table.rowPolicyTemplate) ||
    (table.predicates?.length ?? 0) > 0 ||
    Boolean(table.sqlCondition?.trim()) ||
    (table.rowPolicyV2?.any_of?.length ?? 0) > 0
  );
}

function templateOptionsFor(
  response: RowPolicyTemplateListResponse | undefined,
  identity: TableIdentity | null
): RowPolicyTemplateOption[] {
  const templates = response?.templates ?? [];
  const judged = Boolean(identity && isCompleteTableIdentity(identity));
  return templates.map((template) => {
    const entry = judged && identity
      ? template.usabilityByTable.find(
          (item) =>
            item.connectionId === identity.connectionId &&
            item.schema === identity.schema &&
            item.sourceName === identity.sourceName
        )
      : undefined;
    const usability = entry?.usability
      ? (entry.usability as RowPolicyTemplateOption["usability"])
      : {
          status: "catalog_unknown" as const,
          reason: judged
            ? "服务端未返回该表的可用性结论"
            : "该表缺少连接标识，无法判定可绑定性",
        };
    return {
      name: template.name,
      description: template.description,
      usability,
    };
  });
}

type PreviewEntry = RowPolicyPreviewEntry;

function previewUnavailableReason(entry: PreviewEntry | undefined, queryFailed: boolean): string | null {
  if (queryFailed) {
    return "最终行约束预览失败：无法读取字段目录状态，请联系运维核查。";
  }
  if (!entry) return null;
  if (entry.catalog?.status === "manifest_unavailable") {
    return `清单不可用（需运维处理）：${entry.catalog.stage ?? "unknown"}`;
  }
  if (entry.catalog?.status === "catalog_capability_unknown") {
    return "目录能力未知（需运维处理）：当前适配器无法证明字段目录可用。";
  }
  if (entry.error) {
    return `最终行约束预览失败：${entry.error.message}`;
  }
  return null;
}

function normalizePredicates(predicates: RowPolicyPredicateDraft[]): RowPolicyPredicateDraft[] {
  return predicates.map((predicate) => {
    if (predicate.op === "in") {
      const values = (Array.isArray(predicate.value) ? predicate.value : String(predicate.value).split(","))
        .map((value) => String(value).trim())
        .filter(Boolean);
      return { field: predicate.field.trim(), op: "in" as const, value: [...new Set(values)] };
    }
    return {
      field: predicate.field.trim(),
      op: "eq" as const,
      value: (Array.isArray(predicate.value) ? String(predicate.value[0] ?? "") : String(predicate.value)).trim(),
    };
  });
}

/**
 * REQ-0172 CR-02 — 谓词精确比较（标量类型、字符串空白与 in 顺序全部参与）。
 *
 * Drawer 里从未触碰输入框的谓词与草稿中的原谓词精确相等；应用时回写原对象，
 * 服务端读回的 number/boolean/带空白字符串/有序 in 零损耗保留。
 */
function predicateExactEqual(left: RowPolicyPredicateDraft, right: RowPolicyPredicateDraft): boolean {
  if (left.field !== right.field || left.op !== right.op) return false;
  const leftValue = left.value;
  const rightValue = right.value;
  if (Array.isArray(leftValue) || Array.isArray(rightValue)) {
    if (!Array.isArray(leftValue) || !Array.isArray(rightValue)) return false;
    if (leftValue.length !== rightValue.length) return false;
    return leftValue.every((member, index) => Object.is(member, rightValue[index]));
  }
  return Object.is(leftValue, rightValue);
}

function templateListFromBatchItem(item: RowPolicyTemplateBatchItem | undefined): RowPolicyTemplateListResponse | undefined {
  if (!item || item.status === "error") return undefined;
  return item.summary;
}

export function DisabledSkippedAgentsBanner({
  count,
  agents,
}: {
  count: number;
  agents: RowPolicyDisabledSkippedAgent[];
}) {
  const [expanded, setExpanded] = useState(false);
  if (count <= 0) return null;
  const visibleAgents = expanded ? agents : agents.slice(0, 3);
  const hasMore = agents.length > 3;
  return (
    <div
      className="rounded-md border border-info-strong/40 bg-info-soft p-3 text-sm text-fg-default"
      role="status"
      data-testid="row-policy-disabled-skipped-banner"
    >
      <p className="font-medium notranslate" translate="no">
        已跳过 {count} 个停用状态的 Agent，本次行级策略预览与保存不受其影响；重新启用这些 Agent 时将自动重新校验行级策略。
      </p>
      {visibleAgents.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-fg-muted">
          <span>已跳过：</span>
          {visibleAgents.map((agent) => (
            <span
              key={agent.agentId}
              className="notranslate rounded bg-bg-surface px-1.5 py-0.5 text-fg-default"
              translate="no"
              title={agent.agentId}
            >
              {agent.agentName}
            </span>
          ))}
          {hasMore ? (
            <button
              type="button"
              className="text-xs text-accent hover:underline"
              onClick={() => setExpanded((prev) => !prev)}
              data-testid="row-policy-disabled-skipped-toggle"
            >
              {expanded ? "收起" : `展开全部 ${agents.length} 个`}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function RoleRowPolicyPanel({
  tables,
  onChange,
  disabled = false,
  catalogBound = false,
  roleId,
  previewRole,
  previewOperation,
  copySourceRoleId,
  onConfirmation,
}: RoleRowPolicyPanelProps) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [panelSearch, setPanelSearch] = useState("");
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(() => new Set());
  const drawerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const activeTable = tables.find((table) => permissionTableKey(table) === activeKey) ?? null;
  const [drawerPredicates, setDrawerPredicates] = useState<RowPolicyPredicateDraft[]>([]);
  const [drawerMode, setDrawerMode] = useState<"simple" | "sql">("simple");
  const [drawerSql, setDrawerSql] = useState("");
  const [error, setError] = useState<string | null>(null);

  const normalizedPanelSearch = panelSearch.trim().toLowerCase();
  const visibleTables = useMemo(() => {
    if (tables.length > 0 && tables.length <= 50) return tables;
    return tables.filter((table) => {
      const key = permissionTableKey(table);
      if (tableHasRowPolicy(table)) return true;
      if (activeKey === key) return true;
      if (revealedKeys.has(key)) return true;
      if (!normalizedPanelSearch) return false;
      const identity = tableIdentityOf(table);
      return (
        table.name.toLowerCase().includes(normalizedPanelSearch)
        || identity.connectionId.toLowerCase().includes(normalizedPanelSearch)
        || identity.schema.toLowerCase().includes(normalizedPanelSearch)
        || key.toLowerCase().includes(normalizedPanelSearch)
      );
    });
  }, [activeKey, normalizedPanelSearch, revealedKeys, tables]);

  const previewTables = useMemo(() => {
    const keys = new Set<string>();
    for (const table of visibleTables) {
      if (tableHasRowPolicy(table)) keys.add(permissionTableKey(table));
    }
    if (activeKey) keys.add(activeKey);
    if (normalizedPanelSearch) {
      for (const table of visibleTables) keys.add(permissionTableKey(table));
    }
    return tables.filter((table) => keys.has(permissionTableKey(table)));
  }, [activeKey, normalizedPanelSearch, tables, visibleTables]);

  const previewQuery = useRowPolicyPreview({
    roleId,
    previewRole,
    tables: previewTables,
    enabled: !catalogBound,
    operation: previewOperation,
    copySourceRoleId,
    // Looking at the tables on screen must not catalog the rest of the grant
    // or sign a confirmation that claims that coverage. Save uses the page
    // query, which stays on the complete impact.
    requestedOnly: true,
  });

  const previewEntries = previewQuery.data?.tables ?? [];
  const previewEntryFor = (table: TableGrant): PreviewEntry | undefined =>
    previewEntries.find(
      (entry) =>
        entry.requested.connection === table.connection
        && entry.requested.schema === table.schema
        && entry.requested.name === table.name
    );

  const previewConfirmation = previewQuery.data?.confirmation ?? null;
  useEffect(() => {
    onConfirmation?.(previewConfirmation);
  }, [previewConfirmation, onConfirmation]);

  const batchableTables = useMemo(
    () => visibleTables.filter((table) => isCompleteTableIdentity(tableIdentityOf(table))),
    [visibleTables]
  );
  const templateChunks = useMemo(() => chunkTableGrants(batchableTables), [batchableTables]);
  const templateBatchQueries = useQueries({
    queries: templateChunks.map((chunk, chunkIndex) => ({
      queryKey: ["admin", "row-policy", "templates", "batch", chunkIndex, chunk.map((table) => permissionTableKey(table))],
      queryFn: () => fetchRowPolicyTemplateBatch(chunk),
      enabled: !catalogBound && chunk.length > 0,
    })),
  });
  const mergedBatch = useMemo(
    () => mergeBatchResponses(templateBatchQueries.flatMap((query) => (query.data ? [query.data] : []))),
    [templateBatchQueries]
  );

  const needsCatalogOnlyList = tables.some((table) => !isCompleteTableIdentity(tableIdentityOf(table)));
  const catalogOnlyQuery = useQuery({
    queryKey: ["admin", "row-policy", "templates"],
    queryFn: () => apiGet<RowPolicyTemplateListResponse>("/api/admin/row-policy/templates"),
    enabled: !catalogBound && needsCatalogOnlyList,
  });

  const templatesBatchLoading = templateBatchQueries.some((query) => query.isPending);
  const templatesBatchHardFailed = templateBatchQueries.some((query) => query.isError);

  function templateBatchItemFor(table: TableGrant): RowPolicyTemplateBatchItem | undefined {
    const identity = tableIdentityOf(table);
    if (!isCompleteTableIdentity(identity)) return undefined;
    return batchItemForTable(mergedBatch.items, table);
  }

  function templateOptionsForTable(table: TableGrant): RowPolicyTemplateOption[] {
    const identity = tableIdentityOf(table);
    const response = isCompleteTableIdentity(identity)
      ? templateListFromBatchItem(templateBatchItemFor(table))
      : catalogOnlyQuery.data;
    return templateOptionsFor(response, identity);
  }

  function templateQueryFailedFor(table: TableGrant): boolean {
    const identity = tableIdentityOf(table);
    if (!isCompleteTableIdentity(identity)) return Boolean(catalogOnlyQuery.isError);
    const item = templateBatchItemFor(table);
    if (item?.status === "error") return true;
    return templatesBatchHardFailed && !item;
  }

  function templateListLoadedFor(table: TableGrant): boolean {
    const identity = tableIdentityOf(table);
    if (!isCompleteTableIdentity(identity)) {
      return !catalogOnlyQuery.isPending && !catalogOnlyQuery.isError;
    }
    const item = templateBatchItemFor(table);
    if (item?.status === "error") return true;
    return Boolean(item?.summary) || (!templatesBatchLoading && Boolean(item));
  }

  function templateListLoadingFor(table: TableGrant): boolean {
    const identity = tableIdentityOf(table);
    if (!isCompleteTableIdentity(identity)) return Boolean(catalogOnlyQuery.isPending);
    const item = templateBatchItemFor(table);
    if (item) return false;
    return templatesBatchLoading;
  }

  function setTableTemplate(table: TableGrant, templateName: string | undefined) {
    onChange(tables.map((candidate) =>
      permissionTableKey(candidate) === permissionTableKey(table)
        ? { ...candidate, rowPolicyTemplate: templateName }
        : candidate
    ));
  }

  useEffect(() => {
    setDrawerPredicates(
      activeTable?.predicates?.map((predicate) => ({
        ...predicate,
        value: Array.isArray(predicate.value) ? [...predicate.value] : predicate.value
      })) ?? []
    );
    const hasSqlOrV2 = Boolean(activeTable?.sqlCondition?.trim()) || (activeTable?.rowPolicyV2?.any_of?.length ?? 0) > 0;
    setDrawerMode(hasSqlOrV2 ? "sql" : "simple");
    setDrawerSql(
      activeTable?.sqlCondition ??
      (activeTable?.rowPolicyV2 ? formatRowPolicyV2ToSqlClient(activeTable.rowPolicyV2) : "")
    );
    setError(null);
  }, [activeKey, activeTable?.predicates, activeTable?.sqlCondition, activeTable?.rowPolicyV2]);

  const sourceUrl = activeTable
    ? `/api/sources/${encodeURIComponent(activeTable.connection)}/${encodeURIComponent(activeTable.schema)}/${encodeURIComponent(activeTable.name)}`
    : "";
  const sourceQuery = useQuery({
    queryKey: ["source", activeTable?.connection, activeTable?.schema, activeTable?.name],
    queryFn: () => apiGet<SourceDetail>(sourceUrl),
    enabled: Boolean(activeTable),
  });
  const columns = useMemo(() => sourceQuery.data?.model.columns.map((column) => column.name) ?? [], [sourceQuery.data]);

  function updatePredicate(index: number, patch: Partial<RowPolicyPredicateDraft>) {
    setDrawerPredicates((current) => current.map((predicate, currentIndex) => currentIndex === index ? { ...predicate, ...patch } : predicate));
    setError(null);
  }

  const simpleSwitchCheck = useMemo(() => {
    if (activeTable?.sqlCondition?.trim()) {
      return { allowed: false as const, reason: "已填写 SQL 条件草稿；请先保存或显式清除后再切回简单表单" };
    }
    return canSwitchV2ToSimpleForm(activeTable?.rowPolicyV2);
  }, [activeTable?.rowPolicyV2, activeTable?.sqlCondition]);

  function clearInlinePolicy() {
    if (!activeTable) return;
    onChange(
      tables.map((table) =>
        permissionTableKey(table) === activeKey
          ? { ...table, predicates: undefined, rowPolicyV2: undefined, sqlCondition: undefined }
          : table
      )
    );
    setActiveKey(null);
  }

  async function apply() {
    if (!activeTable || sourceQuery.isError || !sourceQuery.data) return;
    if (drawerMode === "sql") {
      const trimmed = drawerSql.trim();
      if (!trimmed) {
        // REQ-0273 E11: blank SQL input must fail instead of silently downgrading to all rows.
        setError("SQL 条件不能为空；如需恢复全部行，请点击下方「清除内联条件（恢复全部行）」。");
        return;
      }
      const nextTables = tables.map((table) =>
        permissionTableKey(table) === activeKey
          ? { ...table, predicates: undefined, rowPolicyV2: undefined, sqlCondition: trimmed }
          : table
      );
      const base = previewRole && typeof previewRole === "object" ? previewRole as Record<string, unknown> : {};
      const allow = base.allow && typeof base.allow === "object" ? base.allow as Record<string, unknown> : {};
      try {
        const preview = await apiPost<RowPolicyPreviewResponse>("/api/admin/roles/preview-row-policy", {
          roleId: roleId?.trim() || "__draft__",
          role: { ...base, allow: { ...allow, tableSelectors: groupTableGrants(nextTables) } },
          tables: [{ connection: activeTable.connection, schema: activeTable.schema, name: activeTable.name }],
          requestedOnly: true
        });
        const entry = preview.tables?.find((item) =>
          item.requested.connection === activeTable.connection
          && item.requested.schema === activeTable.schema
          && item.requested.name === activeTable.name
        );
        const reject = entry?.error?.message || preview.failure?.error?.message;
        if (reject) {
          const unresolved = /row_policy_field_(unresolved|unknown)/.test(reject);
          setError(unresolved ? `${reject}；请核对字段` : reject);
          return;
        }
      } catch (previewError) {
        setError(previewError instanceof Error ? previewError.message : "最终行约束预览失败");
        return;
      }
      onChange(nextTables);
      setActiveKey(null);
      return;
    }
    // REQ-0172 CR-02 — 未编辑的谓词成员回写原对象（类型/空白/in 顺序不丢失）；
    // 仅用户真实编辑（字段/运算符/取值任一变化）的成员走文本输入规范化，
    // 输入体验与既有行为完全一致。
    const unmatchedOriginals = (activeTable.predicates ?? []).slice();
    const normalized = drawerPredicates.map((drawerPredicate) => {
      const matchIndex = unmatchedOriginals.findIndex((original) => predicateExactEqual(original, drawerPredicate));
      if (matchIndex >= 0) {
        const [original] = unmatchedOriginals.splice(matchIndex, 1);
        return original!;
      }
      return normalizePredicates([drawerPredicate])[0]!;
    });
    for (let index = 0; index < normalized.length; index += 1) {
      const predicate = normalized[index]!;
      if (!columns.includes(predicate.field)) {
        setError(`条件 ${index + 1} 必须选择当前表的物理字段`);
        return;
      }
      if (predicate.op === "eq" && !String(predicate.value).trim()) {
        setError(`条件 ${index + 1} 缺少取值`);
        return;
      }
      if (predicate.op === "in" && (!Array.isArray(predicate.value) || predicate.value.length === 0)) {
        setError(`条件 ${index + 1} 至少需要一个取值`);
        return;
      }
    }
    onChange(tables.map((table) => permissionTableKey(table) === activeKey
      ? {
          ...table,
          predicates: normalized.length > 0 ? normalized : undefined,
          rowPolicyV2: undefined,
          sqlCondition: undefined
        }
      : table));
    setActiveKey(null);
  }

  if (catalogBound) {
    return (
      <div className="rounded-md border border-border-default bg-bg-subtle p-4" data-testid="row-policy-catalog-bound-disabled">
        <p className="text-sm font-medium">启用目录绑定不支持行级策略</p>
        <p className="mt-1 text-xs text-fg-muted">如需限制行，请先回到“可访问的表”，关闭「跟随此连接的启用表」并明确选择表。</p>
      </div>
    );
  }

  const previewQueryFailed = previewQuery.isError;
  const configuredCount = tables.filter(tableHasRowPolicy).length;

  function renderTableCard(table: TableGrant) {
    const key = permissionTableKey(table);
    const entry = previewEntryFor(table);
    const unavailableReason = previewUnavailableReason(entry, previewQueryFailed);
    const grant = entry?.preview?.effectiveRowGrant as RowPolicyDnfGrant | undefined;
    const inlineCount = table.predicates?.length ?? 0;
    const templateName = table.rowPolicyTemplate;
    const hasTemplate = Boolean(templateName);
    const hasPolicy = tableHasRowPolicy(table);
    const templateOptions = templateOptionsForTable(table);
    const templateQueryFailed = templateQueryFailedFor(table);
    const batchItem = templateBatchItemFor(table);
    const badge = hasTemplate && inlineCount === 0
      ? { text: "已引用行策略模板", state: "done" as const }
      : hasPolicy
        ? {
            text: table.sqlCondition?.trim()
              ? "已填写 SQL 条件"
              : (table.rowPolicyV2?.any_of?.length ?? 0) > 0
                ? "已配置分组条件"
                : `已配置 ${inlineCount} 条条件`,
            state: "done" as const
          }
        : unavailableReason
          ? { text: "受限状态未知", state: "warning" as const }
          : grant?.kind === "all"
            ? { text: "全部行", state: "not_started" as const }
            : grant?.kind === "scoped"
              ? { text: "受其他角色限制", state: "warning" as const }
              : templatesBatchLoading && !batchItem
                ? { text: "读取模板中…", state: "warning" as const }
                : { text: "受限状态未知", state: "warning" as const };

    return (
      <div key={key} className="grid gap-2 pb-3" data-testid={`row-policy-entry-${key}`}>
        <div className="pl-card flex items-center justify-between gap-3">
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
            onClick={(event) => {
              drawerTriggerRef.current = event.currentTarget;
              setActiveKey(key);
              setRevealedKeys((current) => new Set(current).add(key));
            }}
            disabled={disabled}
            aria-label={`编辑 ${table.name} 行级策略`}
          >
            <span className="min-w-0">
              <span className="notranslate block text-sm font-medium" translate="no">{table.name}</span>
              <span className="notranslate block text-xs text-fg-muted" translate="no">{table.connection} / {table.schema}</span>
            </span>
          </button>
          <span className={`pl-status-badge ${badge.state === "done" ? "pl-status-done" : badge.state === "not_started" ? "pl-status-not_started" : "pl-status-partial"}`}>
            {badge.text}
          </span>
        </div>
        {hasPolicy ? (
          <div className="flex items-center gap-2" data-testid={`row-policy-authoring-mode-${key}`}>
            <RowPolicyAuthoringModeBadge templateName={templateName} inlinePredicateCount={inlineCount} />
            <span className="text-xs text-fg-muted">
              {templateName && inlineCount > 0
                ? "模板条件与直接写的条件在同一选择器内取交集。"
                : templateName
                  ? "只使用模板条件；模板只作溯源，不改变展开后的语义。"
                  : "只使用直接写的条件。"}
            </span>
          </div>
        ) : null}
        {templateQueryFailed ? (
          <p className="text-xs text-warning-strong" role="status" data-testid={`row-policy-template-error-${key}`}>
            {batchItem?.error?.message
              ? `行策略模板列表读取失败：${batchItem.error.message}。请稍后重试。`
              : "行策略模板列表读取失败，暂时不能选择模板；直接写的条件不受影响。"}
          </p>
        ) : null}
        {templateName && templateListLoadedFor(table) && !templateOptions.some((option) => option.name === templateName) ? (
          <p className="text-xs text-warning-strong" role="status" data-testid={`row-policy-template-missing-${key}`}>
            当前引用的行策略模板不在模板列表中，保存会被拒绝；请在模板管理页恢复该模板，或改选其它模板。
          </p>
        ) : null}
        <RowPolicyTemplatePicker
          templates={templateOptions}
          value={templateName}
          onChange={(name) => setTableTemplate(table, name)}
          disabled={disabled || templateQueryFailed}
          loading={templateListLoadingFor(table)}
          id={`row-policy-template-${key}`}
        />
        {unavailableReason ? (
          <p className="text-xs text-warning-strong" role="status" data-testid={`row-policy-preview-unavailable-${key}`}>
            {unavailableReason}
          </p>
        ) : null}
        {hasPolicy || previewEntryFor(table) ? (
          <details data-testid={`row-policy-preview-details-${key}`}>
            <summary className="cursor-pointer text-xs text-fg-muted">最终行约束预览</summary>
            <div className="mt-2">
              <RowPolicyDnfPreview
                effectiveRowGrant={grant}
                roleIds={entry?.preview?.roleIds}
                finalRowsByAgent={entry?.preview?.finalRowsByAgent}
                unavailableReason={unavailableReason}
                thisRoleHasRowConditions={hasPolicy}
                thisRoleTemplateName={templateName}
                thisRoleInlinePredicates={table.predicates}
                footer={
                  entry?.preview ? (
                    <p className="text-xs text-fg-muted notranslate" translate="no">
                      candidateDigest={previewQuery.data?.candidateDigest ?? ""}
                    </p>
                  ) : null
                }
              />
            </div>
          </details>
        ) : null}
      </div>
    );
  }

  const disabledSkippedCount = previewQuery.data?.disabledSkippedCount ?? 0;
  const disabledSkippedAgents = previewQuery.data?.disabledSkippedAgents ?? [];

  return (
    <>
      <div className="grid gap-3" data-testid="role-row-policy-panel">
        <DisabledSkippedAgentsBanner
          count={disabledSkippedCount}
          agents={disabledSkippedAgents}
        />
        {tables.length === 0 ? (
          <div className="rounded-md border border-border-default bg-bg-subtle p-4 text-sm text-fg-muted">
            请先在“可访问的表”中选择表，再配置行级策略。
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-fg-muted">
                已选 {tables.length} 张表；默认展示已配置行级策略的 {configuredCount} 张，搜索可展开其它表。
              </p>
              <input
                aria-label="搜索行级策略表"
                className="pl-input notranslate max-w-xs"
                translate="no"
                value={panelSearch}
                onChange={(event) => setPanelSearch(event.target.value)}
                placeholder="搜索表名、连接或 Schema"
                disabled={disabled}
                data-testid="row-policy-panel-search"
              />
            </div>
            {visibleTables.length === 0 ? (
              <div className="rounded-md border border-border-default bg-bg-subtle p-4 text-sm text-fg-muted" data-testid="row-policy-panel-empty-visible">
                当前没有已配置行级策略的表。使用上方搜索定位表并编辑。
              </div>
            ) : visibleTables.length > 40 ? (
              <VirtualWindow
                itemCount={visibleTables.length}
                rowHeight={160}
                data-testid="row-policy-panel-virtual-list"
                renderRow={(index, style) => (
                  <div style={style}>{renderTableCard(visibleTables[index]!)}</div>
                )}
              />
            ) : (
              visibleTables.map((table) => renderTableCard(table))
            )}
          </>
        )}
      </div>

      <Dialog.Root open={Boolean(activeTable)} onOpenChange={(open) => { if (!open) setActiveKey(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="pl-drawer-overlay" />
          <Dialog.Content
            className="pl-drawer-panel"
            data-testid="row-policy-drawer"
            aria-describedby="row-policy-description"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              drawerTriggerRef.current?.focus();
            }}
          >
            <header className="pl-drawer-header">
              <div>
                <Dialog.Title className="pl-panel-title">编辑行级策略</Dialog.Title>
                <Dialog.Description id="row-policy-description" className="mt-1 text-sm text-fg-muted">
                  仅允许使用当前表可证明为行级的物理字段。
                </Dialog.Description>
                {activeTable ? <code className="notranslate mt-1 block text-xs" translate="no">{permissionTableKey(activeTable)}</code> : null}
              </div>
              <Dialog.Close className="pl-btn pl-btn--ghost pl-drawer-close pl-drawer-close--prominent">关闭</Dialog.Close>
            </header>

            <div className="pl-drawer-body min-h-0 flex-1 overflow-auto">
              {sourceQuery.isPending ? <p className="text-sm text-fg-muted">正在读取字段…</p> : null}
              {sourceQuery.isError ? (
                <div className="pl-drawer-error" role="alert">字段元数据加载失败，不能新增或修改行级策略。关闭 Drawer 不会改变现有配置。</div>
              ) : null}
              {sourceQuery.data ? (
                <div className="grid content-start gap-3">
                  {activeTable?.rowPolicyTemplate ? (
                    <p className="text-sm text-fg-muted" data-testid="row-policy-drawer-template">
                      这张表已引用行策略模板{" "}
                      <span className="notranslate" translate="no">{activeTable.rowPolicyTemplate}</span>
                      ，下面直接写的条件与模板条件取交集。
                    </p>
                  ) : null}

                  <div
                    className="pl-segmented-control pl-segmented-control--cols-2"
                    role="group"
                    aria-label="编辑方式"
                    data-testid="row-policy-editor-mode"
                  >
                    <button
                      type="button"
                      className={`pl-segmented-control-item${drawerMode === "simple" ? " pl-segmented-control-item--active" : ""}`}
                      aria-pressed={drawerMode === "simple"}
                      aria-disabled={drawerMode === "sql" && !simpleSwitchCheck.allowed ? "true" : undefined}
                      aria-describedby={drawerMode === "sql" && !simpleSwitchCheck.allowed ? "row-policy-simple-switch-hint" : undefined}
                      data-testid="row-policy-mode-simple"
                      onClick={() => {
                        if (drawerMode === "sql" && !simpleSwitchCheck.allowed) return;
                        if (drawerMode === "sql" && simpleSwitchCheck.allowed && simpleSwitchCheck.predicates.length > 0) {
                          setDrawerPredicates(simpleSwitchCheck.predicates);
                        }
                        setDrawerMode("simple");
                        setError(null);
                      }}
                    >
                      简单表单
                    </button>
                    <button
                      type="button"
                      className={`pl-segmented-control-item${drawerMode === "sql" ? " pl-segmented-control-item--active" : ""}`}
                      aria-pressed={drawerMode === "sql"}
                      data-testid="row-policy-mode-sql"
                      onClick={() => {
                        setDrawerMode("sql");
                        setError(null);
                      }}
                    >
                      SQL 条件
                    </button>
                  </div>

                  {drawerMode === "sql" && !simpleSwitchCheck.allowed ? (
                    <p id="row-policy-simple-switch-hint" className="text-xs text-fg-muted" data-testid="row-policy-simple-switch-hint">
                      {simpleSwitchCheck.reason}
                    </p>
                  ) : null}

                  {drawerMode === "sql" ? (
                    <div className="grid gap-2" data-testid="row-policy-sql-editor">
                      <label className="grid gap-1 text-sm">
                        <span>SQL 条件（仅填写布尔条件，无需写 WHERE）</span>
                        <textarea
                          aria-label={`${activeTable?.name ?? "表"} SQL 条件`}
                          className="pl-input notranslate min-h-[112px] font-mono text-xs"
                          translate="no"
                          value={drawerSql}
                          onChange={(event) => {
                            setDrawerSql(event.target.value);
                            setError(null);
                          }}
                          placeholder="例如：channel_name NOT IN ('GDT', 'OCEAN') OR account_id = 'xxxxx'"
                          data-testid="row-policy-sql-textarea"
                        />
                      </label>
                      <p className="text-xs text-fg-muted">
                        支持当前表行级字段、<span className="notranslate" translate="no">=</span>、<span className="notranslate" translate="no">IN</span>、<span className="notranslate" translate="no">NOT IN</span>、<span className="notranslate" translate="no">AND</span>、<span className="notranslate" translate="no">OR</span> 与括号（仅组间 OR、组内 AND）。新渠道默认可见，NULL 需满足例外分支才可见。
                      </p>
                      {columns.length > 0 ? (
                        <p className="text-xs text-fg-muted">
                          可用物理字段：
                          <span className="notranslate" translate="no">{columns.slice(0, 12).join(", ")}{columns.length > 12 ? "…" : ""}</span>
                        </p>
                      ) : null}
                      <button
                        type="button"
                        className="pl-btn pl-btn--ghost justify-self-start text-xs text-danger"
                        onClick={clearInlinePolicy}
                        data-testid="row-policy-clear-inline"
                      >
                        清除内联条件（恢复全部行）
                      </button>
                    </div>
                  ) : (
                    <>
                      {drawerPredicates.length === 0 ? (
                        <p className="text-sm text-fg-muted">
                          {activeTable?.rowPolicyTemplate
                            ? "当前没有直接写的条件；这张表的行限制来自引用的模板。"
                            : "当前为全部行。添加条件后保存为限定行。"}
                        </p>
                      ) : null}
                      {drawerPredicates.map((predicate, index) => (
                        <div key={index} className="grid gap-2 rounded-md border border-border-default p-3">
                          <label className="grid gap-1 text-sm">
                            <span>字段</span>
                            <select
                              aria-label={`${activeTable?.name ?? "表"} 条件 ${index + 1} 字段`}
                              className="pl-input notranslate"
                              translate="no"
                              value={predicate.field}
                              onChange={(event) => updatePredicate(index, { field: event.target.value })}
                            >
                              <option value="">请选择物理字段</option>
                              {!columns.includes(predicate.field) && predicate.field ? <option value={predicate.field}>{predicate.field}（待修复）</option> : null}
                              {columns.map((column) => <option key={column} value={column}>{column}</option>)}
                            </select>
                          </label>
                          <label className="grid gap-1 text-sm">
                            <span>条件</span>
                            <select
                              aria-label={`${activeTable?.name ?? "表"} 条件 ${index + 1} 运算符`}
                              className="pl-input"
                              value={predicate.op}
                              onChange={(event) => updatePredicate(index, { op: event.target.value as "eq" | "in", value: event.target.value === "in" ? [] : "" })}
                            >
                              <option value="eq">等于</option>
                              <option value="in">属于</option>
                            </select>
                          </label>
                          <label className="grid gap-1 text-sm">
                            <span>{predicate.op === "in" ? "取值（逗号分隔）" : "取值"}</span>
                            <input
                              aria-label={`${activeTable?.name ?? "表"} 条件 ${index + 1} 取值`}
                              className="pl-input"
                              value={Array.isArray(predicate.value) ? predicate.value.join(", ") : String(predicate.value)}
                              onChange={(event) => updatePredicate(index, { value: predicate.op === "in" ? event.target.value.split(",") : event.target.value })}
                            />
                          </label>
                          <button
                            type="button"
                            className="pl-btn pl-btn--ghost justify-self-start text-xs text-danger"
                            aria-label={`删除 ${activeTable?.name ?? "表"} 条件 ${index + 1}`}
                            onClick={() => setDrawerPredicates((current) => current.filter((_, currentIndex) => currentIndex !== index))}
                          >删除条件</button>
                        </div>
                      ))}
                      <button type="button" className="pl-btn pl-btn--secondary justify-self-start text-sm" onClick={() => setDrawerPredicates((current) => [...current, { field: "", op: "eq", value: "" }])}>添加条件</button>
                    </>
                  )}
                  {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
                  {(() => {
                    const entry = activeTable ? previewEntryFor(activeTable) : undefined;
                    const reason = previewUnavailableReason(entry, previewQuery.isError);
                    if (!reason || reason.includes("字段目录")) return null;
                    return <p className="text-sm text-danger" role="alert" data-testid="row-policy-drawer-preview-error">{reason}</p>;
                  })()}
                </div>
              ) : null}
            </div>

            <footer className="pl-drawer-footer pl-drawer-footer-border-t">
              <Dialog.Close className="pl-btn pl-btn--ghost">取消</Dialog.Close>
              <button type="button" className="pl-btn pl-btn--primary" onClick={apply} disabled={!sourceQuery.data || sourceQuery.isError}>应用</button>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
