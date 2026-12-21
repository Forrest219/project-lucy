import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "../../lib/apiClient";
import { queryKeys } from "../../lib/queryKeys";
import type {
  DiscoveryStatusResponse,
  LiveTablesResponse,
  TableDiffResponse
} from "../../lib/types";

/**
 * Spec 190 §7.9 — minimal Schema-row presentation of the live table list and
 * of the continuous discovery state.
 *
 * The library count, Manifest count, and enabled count retain independent
 * sources (Spec 190 §5.3). The library count also opens the list.
 */

/** Human wording for the closed failure-reason vocabulary (Spec 190 §7.1). */
export const DISCOVERY_REASON_LABELS: Record<string, string> = {
  PROTOCOL_UNSUPPORTED: "连接协议无法识别",
  TABLE_LIST_UNSUPPORTED: "当前数据库类型暂不提供库内表清单",
  CONNECTION_FAILED: "无法连接数据库",
  AUTH_FAILED: "凭据无效或被拒绝",
  SCHEMA_NOT_FOUND: "数据库报告该 Schema 不存在",
  SCHEMA_NOT_VISIBLE: "无法确认该 Schema 是否可见，可能是权限不足",
  TABLE_LIST_TOO_LARGE: "表数量超过单次可读取上限",
  QUERY_FAILED: "查询失败",
  PROBE_QUEUE_FULL: "探测队列已满",
  PROBE_QUEUE_TIMEOUT: "探测排队超时",
  GENERATION_INVALIDATED: "连接配置变更，本次结果作废",
  PROVIDER_UNAVAILABLE: "读取能力不可用",
  SNAPSHOT_WRITE_FAILED: "快照落盘失败"
};

export function discoveryReasonLabel(reason: string | null | undefined): string {
  if (!reason) return "";
  return DISCOVERY_REASON_LABELS[reason] ?? reason;
}

export type LiveCatalogCountCell = {
  text: string;
  title?: string;
  state: "loading" | "ok" | "missing" | "error";
};

function formatClock(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    hourCycle: "h23"
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("month")}-${value("day")} ${value("hour")}:${value("minute")}`;
}

function catalogHintCopy(
  liveCount: LiveCatalogCountCell,
  listSupported: boolean
): string | null {
  if (!listSupported) {
    return discoveryReasonLabel("TABLE_LIST_UNSUPPORTED");
  }
  if (liveCount.state === "loading") {
    return "正在加载库内目录";
  }
  if (liveCount.state === "missing" || liveCount.state === "error") {
    const raw = liveCount.title ?? liveCount.text;
    return discoveryReasonLabel(raw) || raw;
  }
  return null;
}

/**
 * 库内表数列 — 同时作为库内表清单的唯一入口（REQ-0167）。
 *
 * 按钮上的数字只来自 live-schemas 库内目录计数，不用清单展开长度或 snapshot
 * discoveredInLibrary。
 */
export function LiveTableListCell({
  connectionId,
  schema,
  catalogCount,
  liveCount,
  listSupported
}: {
  connectionId: string;
  schema: string;
  catalogCount: number | null;
  liveCount: LiveCatalogCountCell;
  listSupported: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const liveTablesQuery = useQuery({
    queryKey: queryKeys.connectionLiveTables(connectionId, schema),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      apiGet<LiveTablesResponse>(
        `/api/connections/${encodeURIComponent(connectionId)}/live-tables?schema=${encodeURIComponent(schema)}&purpose=manual`,
        { signal }
      ),
    enabled: expanded && listSupported,
    staleTime: 60_000,
    retry: false
  });

  const live = liveTablesQuery.data;
  const listError = live?.status === "error" ? discoveryReasonLabel(live.reason) || "读取失败" : "";
  const showReadError = liveTablesQuery.isError || Boolean(listError);

  const buttonCount =
    liveCount.state === "ok" && catalogCount !== null ? catalogCount : null;
  const buttonLabel = buttonCount !== null ? `${buttonCount} 张表` : "查看表清单";
  const catalogHint = catalogHintCopy(liveCount, listSupported);

  return (
    <td className="pl-schema-asset-table-num">
      <button
        type="button"
        className="pl-row-action-link notranslate"
        translate="no"
        aria-expanded={expanded}
        aria-label={
          buttonCount === null ? "查看库内表清单" : `查看库内表清单，${buttonCount} 张表`
        }
        disabled={!listSupported}
        onClick={() => {
          if (!listSupported) return;
          setExpanded((current) => !current);
        }}
        data-testid={`live-table-list-toggle-${connectionId}-${schema}`}
        data-state={liveCount.state}
        title={listSupported ? "展开该 Schema 在库内的表清单" : catalogHint ?? undefined}
      >
        {buttonLabel}
      </button>
      {catalogHint ? (
        <span
          className="pl-schema-live-table-hint notranslate"
          translate="no"
          data-testid={`live-catalog-hint-${connectionId}-${schema}`}
        >
          {catalogHint}
        </span>
      ) : null}
      {expanded && listSupported ? (
        <div
          className="pl-schema-live-table-list"
          data-testid={`live-table-list-${connectionId}-${schema}`}
        >
          {liveTablesQuery.isLoading || (showReadError && liveTablesQuery.isFetching) ? (
            <span className="pl-schema-live-table-hint notranslate" translate="no">
              读取中...
            </span>
          ) : showReadError ? (
            <div className="pl-schema-live-table-hint notranslate" translate="no">
              <span>{liveTablesQuery.isError ? "读取失败" : listError}</span>{" "}
              <button
                type="button"
                className="pl-row-action-link"
                onClick={() => void liveTablesQuery.refetch()}
              >
                重试
              </button>
            </div>
          ) : live?.status === "ok" && live.tables.length === 0 ? (
            <span className="pl-schema-live-table-hint notranslate" translate="no">
              库内表清单为空
            </span>
          ) : (
            <ul className="pl-schema-live-table-items">
              {(live?.tables ?? []).map((entry) => {
                const typeBadge =
                  entry.tableType === "VIEW"
                    ? "视图"
                    : entry.tableType === "MATERIALIZED VIEW"
                      ? "物化视图"
                      : entry.tableType === "UNKNOWN"
                        ? "类型未识别"
                        : null;
                const evidenceSource = entry.objectTypeEvidence?.source ?? (entry.tableType === "UNKNOWN" ? "unknown" : undefined);
                const typeBadgeTitle =
                  entry.tableType === "UNKNOWN"
                    ? `证据来源：${evidenceSource}${entry.objectTypeEvidence?.detail ? `（${entry.objectTypeEvidence.detail}）` : ""}`
                    : undefined;
                return (
                  <li key={entry.table} className="pl-schema-live-table-item">
                    <code className="notranslate" translate="no" dir="ltr">
                      {entry.table}
                    </code>
                    {typeBadge ? (
                      <span
                        className="pl-schema-live-table-type notranslate"
                        translate="no"
                        data-object-type={entry.tableType}
                        data-evidence-source={evidenceSource}
                        title={typeBadgeTitle}
                      >
                        {typeBadge}
                      </span>
                    ) : null}
                    {entry.columnCount > 0 ? (
                      <span className="pl-schema-live-table-columns notranslate" translate="no">
                        {entry.columnCount} 列
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </td>
  );
}

/**
 * 持续感知列 — 只读感知结果（连接级开关在配置条中）。
 */
export function DiscoveryStateCell({
  connectionId,
  schema,
  discovery,
  tableDiff,
  discoveryUnavailable
}: {
  connectionId: string;
  schema: string;
  discovery: DiscoveryStatusResponse | undefined;
  tableDiff: TableDiffResponse | undefined;
  discoveryUnavailable?: boolean;
}) {
  const schemaState = discovery?.schemas?.find((entry) => entry.schema === schema);
  const diffRow = tableDiff?.schemas?.find((entry) => entry.schema === schema);
  const added = diffRow?.listDiff?.added?.length ?? 0;
  const missing = diffRow?.listDiff?.missing?.length ?? 0;
  const unknownCount = diffRow?.listDiff?.unknown?.length ?? 0;
  const columnCountChanged = diffRow?.listDiff?.columnCountChanged?.length ?? 0;
  const hasDiff = added > 0 || missing > 0 || columnCountChanged > 0 || unknownCount > 0;

  const lastCompletedAt = diffRow?.snapshotAt ?? schemaState?.lastCompletedAt ?? null;
  const lastSuccessSuffix = lastCompletedAt ? ` · 上次成功 ${formatClock(lastCompletedAt)}` : "";

  if (discoveryUnavailable) {
    return (
      <td className="pl-schema-asset-table-num">
        <span
          className="pl-schema-discovery-meta notranslate"
          translate="no"
          data-testid={`discovery-state-${connectionId}-${schema}`}
        >
          —
        </span>
        <span className="sr-only">持续感知状态暂不可用</span>
      </td>
    );
  }

  if (!discovery?.enabled) {
    return (
      <td className="pl-schema-asset-table-num">
        <span
          className="pl-schema-discovery-meta notranslate"
          translate="no"
          data-testid={`discovery-state-${connectionId}-${schema}`}
        >
          —
        </span>
        <span className="sr-only">持续感知未开启</span>
      </td>
    );
  }

  let detail: string | null = null;
  let reason: string | null = null;

  if (schemaState?.status === "paused") {
    detail = `持续感知已暂停${lastSuccessSuffix}`;
    reason = schemaState.lastReason;
  } else if (schemaState?.status === "error") {
    detail = `感知失败${lastSuccessSuffix}`;
    reason = schemaState.lastReason;
  } else if (lastCompletedAt) {
    detail = `上次感知 ${formatClock(lastCompletedAt)}`;
  } else {
    detail = "尚未感知";
  }

  return (
    <td className="pl-schema-asset-table-num pl-schema-discovery-cell">
      <span
        className="pl-schema-discovery-meta notranslate"
        translate="no"
        data-testid={`discovery-state-${connectionId}-${schema}`}
      >
        {detail}
      </span>
      {reason ? (
        <span
          className="pl-schema-discovery-reason notranslate"
          data-testid={`discovery-paused-reason-${connectionId}-${schema}`}
          translate="no"
        >
          {discoveryReasonLabel(reason)}
        </span>
      ) : null}
      {hasDiff ? (
        <span
          className="pl-schema-discovery-diff notranslate"
          data-testid={`table-diff-count-${connectionId}-${schema}`}
          translate="no"
        >
          新增 {added} · 已消失 {missing} · 列数变化 {columnCountChanged}
          {unknownCount > 0 ? ` · 状态待确认 ${unknownCount}` : ""}
        </span>
      ) : null}
    </td>
  );
}
