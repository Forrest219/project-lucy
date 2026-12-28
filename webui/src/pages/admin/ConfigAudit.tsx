import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { DiffViewer } from "../../components/DiffViewer";
import { PageHeader } from "../../components/PageHeader";
import { AsyncRegion, asyncStatus } from "../../components/ui";
import { apiGet, ApiError } from "../../lib/apiClient";
import {
  CHANGE_TYPE_OPTIONS,
  actorLabel,
  assetKindLabel,
  changeTypeLabel,
  formatConfigAuditTs,
  sourceLabel,
  type ConfigAuditAssetKind
} from "../../lib/configAuditLabels";
import { buildObjectDetailSearch } from "../../lib/objectDetail";
import { useUrlMirroredField } from "../../lib/useUrlMirroredField";
import { useDebouncedStringTuple } from "../../lib/useDebouncedSearchValue";
import type { ConfigAuditEntry, ConfigAuditResponse, ConfigAuditWriteStatus } from "../../lib/types";
import { ApiDownloadLink } from "../../components/ApiDownloadLink";

const PAGE_SIZE = 20;
const DEFAULT_TIME_WINDOW = "24h";

type AssetKind = ConfigAuditAssetKind;

function buildQuery(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") q.set(key, String(value));
  }
  return q.toString() ? `?${q.toString()}` : "";
}

function toDatetimeLocalValue(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDatetimeLocalValue(local: string): string {
  if (!local) return "";
  const date = new Date(local);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString();
}

function floorToHourIso(date: Date): string {
  const d = new Date(date);
  d.setMinutes(0, 0, 0);
  return d.toISOString();
}

function sinceHoursAgoRounded(hours: number): string {
  return floorToHourIso(new Date(Date.now() - hours * 60 * 60 * 1000));
}

function sinceDaysAgo(days: number): string {
  return floorToHourIso(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
}

function sinceForWindowPreset(preset: string): string {
  if (preset === "24h") return sinceHoursAgoRounded(24);
  if (preset === "7d") return sinceDaysAgo(7);
  if (preset === "30d") return sinceDaysAgo(30);
  return "";
}

/**
 * 预设选中时的结束时间：当前时刻。
 * 预设必须同时给出起止两端，否则筛选条会出现「有开始、无结束」的残缺区间
 * （发版前 WebUI 三层检查 Spec D3 / UX-R07）。取精确当前时刻而非整点，
 * 免得吞掉最近不到一小时的审计记录。
 */
function untilNowIso(): string {
  return new Date(Date.now()).toISOString();
}

/**
 * Map a Config Audit entry's `changeType` + `targetId` to a deep-link into
 * the related admin page. Returns null when we cannot infer a target.
 */
function configTargetLink(entry: ConfigAuditEntry): string | null {
  if (entry.assetKind === "wiki" && entry.targetId) {
    return `/wiki/${encodeURIComponent(entry.targetId)}`;
  }
  if (entry.assetKind === "publish") {
    return "/publish/history";
  }
  if (entry.assetKind === "semantic") {
    const parts = (entry.targetId ?? "").split(":");
    if (parts.length >= 3) {
      return `/catalog/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}/${encodeURIComponent(parts[2])}`;
    }
  }
  if (!entry.targetId) return null;
  if (entry.changeType.includes("agent") || entry.filePath.includes("access.yaml")) {
    return buildObjectDetailSearch({ kind: "agent", agentId: entry.targetId });
  }
  if (entry.changeType.includes("role")) {
    return `/admin/roles/${encodeURIComponent(entry.targetId)}`;
  }
  return null;
}

// 写入状态标签与徽章色调
const WRITE_STATUS_LABELS: Record<ConfigAuditEntry["writeStatus"], string> = {
  committed: "已提交",
  failed: "失败",
  pending: "待定",
  rolled_back: "已回滚",
};

const WRITE_STATUS_TONES: Record<ConfigAuditEntry["writeStatus"], string> = {
  committed: "pl-status-done",
  failed: "pl-status-validation_failed",
  pending: "pl-status-partial",
  rolled_back: "pl-status-not_started",
};

// writeStatus 筛选选项（下拉框）
const WRITE_STATUS_OPTIONS: Array<{ value: ConfigAuditWriteStatus; label: string }> = [
  { value: "committed", label: "已提交" },
  { value: "failed", label: "失败" },
  { value: "pending", label: "待定" },
  { value: "rolled_back", label: "已回滚" },
  { value: "all", label: "全部状态" },
];

function WriteStatusBadge({ status }: { status: ConfigAuditEntry["writeStatus"] }) {
  return (
    <span
      className={`pl-status-badge ${WRITE_STATUS_TONES[status] ?? "pl-status-neutral"}`}
      data-testid={`config-audit-write-status-badge-${status}`}
    >
      {WRITE_STATUS_LABELS[status] ?? status}
    </span>
  );
}

function ChangeRow({ entry, index }: { entry: ConfigAuditEntry; index: number }) {
  const [expanded, setExpanded] = useState(false);
  const targetLink = configTargetLink(entry);
  return (
    <>
      <tr className="pl-audit-row" onClick={() => setExpanded(!expanded)}>
        <td className="whitespace-nowrap tabular-nums">{index}</td>
        <td className="whitespace-nowrap">{formatConfigAuditTs(entry.ts)}</td>
        <td>{actorLabel(entry.actor)}</td>
        <td>{sourceLabel(entry.source)}</td>
        <td>{assetKindLabel(entry.assetKind)}</td>
        <td>{changeTypeLabel(entry.changeType)}</td>
        <td className="pl-config-audit-table-target font-mono">
          {targetLink ? (
            <Link
              to={targetLink}
              className="pl-inline-link pl-config-audit-target-link notranslate"
              translate="no"
              data-testid={`config-audit-target-link-${entry.id}`}
            >
              {entry.targetId ?? "—"}
            </Link>
          ) : (
            entry.targetId ?? "—"
          )}
        </td>
        <td className="pl-config-audit-table-path font-mono">{entry.filePath}</td>
        {/* writeStatus 状态列 */}
        <td data-testid={`config-audit-row-write-status-${entry.id}`}>
          <WriteStatusBadge status={entry.writeStatus} />
        </td>
      </tr>
      {expanded && (
        <tr className="pl-audit-detail">
          <td colSpan={9} className="px-3 py-3 text-xs">
            <div className="grid gap-3">
              <div className="pl-audit-detail-grid">
                <div><span className="font-medium">请求 ID：</span><span className="ml-2 text-fg-muted font-mono">{entry.requestId ?? "—"}</span></div>
                <div><span className="font-medium">会话：</span><span className="ml-2 text-fg-muted font-mono">{entry.sessionId ?? "—"}</span></div>
                <div><span className="font-medium">操作者原始值：</span><span className="ml-2 text-fg-muted font-mono">{entry.actor}</span></div>
                <div><span className="font-medium">操作者类型：</span><span className="ml-2 text-fg-muted font-mono">{entry.actorType}</span></div>
                <div><span className="font-medium">来源 code：</span><span className="ml-2 text-fg-muted font-mono">{entry.source ?? "—"}</span></div>
                <div><span className="font-medium">操作：</span><span className="ml-2 text-fg-muted font-mono">{entry.operation ?? "—"}</span></div>
                <div>
                  <span className="font-medium">写入状态：</span>
                  <WriteStatusBadge status={entry.writeStatus} />
                </div>
                {/* errorReason（脱敏，不展示机器代码） */}
                {entry.errorReason ? (
                  <div data-testid={`config-audit-error-reason-${entry.id}`}>
                    <span className="font-medium">失败原因：</span>
                    <span className="ml-2 text-fg-muted">{entry.errorReason}</span>
                  </div>
                ) : null}
                {entry.oldSummary !== undefined && <div><span className="font-medium">旧摘要：</span><code className="ml-2">{JSON.stringify(entry.oldSummary)}</code></div>}
                {entry.newSummary !== undefined && <div><span className="font-medium">新摘要：</span><code className="ml-2">{JSON.stringify(entry.newSummary)}</code></div>}
              </div>
              {entry.diff ? <DiffViewer diff={entry.diff} /> : null}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export function ConfigAudit() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [page, setPage] = useState(0);
  const didInitDefaultWindow = useRef(false);
  const targetId = searchParams.get("targetId") ?? "";
  const filePath = searchParams.get("filePath") ?? "";
  const assetKind = searchParams.get("assetKind") ?? "";
  const changeType = searchParams.get("changeType") ?? "";
  const source = searchParams.get("source") ?? "";
  const [debouncedTargetId, debouncedFilePath, debouncedSource] = useDebouncedStringTuple([
    targetId,
    filePath,
    source
  ] as const);
  const since = searchParams.get("since") ?? "";
  const until = searchParams.get("until") ?? "";
  const windowPreset = searchParams.get("window") ?? "";
  // 写入状态筛选，默认 committed（兼容既有视图）
  const rawWriteStatus = searchParams.get("writeStatus") ?? "";
  const writeStatus: ConfigAuditWriteStatus =
    rawWriteStatus === "failed" || rawWriteStatus === "pending" ||
    rawWriteStatus === "rolled_back" || rawWriteStatus === "all"
      ? rawWriteStatus
      : "committed";

  // ── 局部状态镜像（Spec §5.2／§5.3）──────────────────────────────────────
  // 三个文本筛选框的 `value` 由本地 state 驱动，URL 作为下游事实源跟随。
  // 历史模式保持现状：push。
  const targetIdMirror = useUrlMirroredField({
    read: (sp) => sp.get("targetId") ?? "",
    write: (prev, raw) => {
      const next = new URLSearchParams(prev);
      if (raw) next.set("targetId", raw);
      else next.delete("targetId");
      return next;
    },
    history: "push"
  });
  const filePathMirror = useUrlMirroredField({
    read: (sp) => sp.get("filePath") ?? "",
    write: (prev, raw) => {
      const next = new URLSearchParams(prev);
      if (raw) next.set("filePath", raw);
      else next.delete("filePath");
      return next;
    },
    history: "push"
  });
  const sourceMirror = useUrlMirroredField({
    read: (sp) => sp.get("source") ?? "",
    write: (prev, raw) => {
      const next = new URLSearchParams(prev);
      if (raw) next.set("source", raw);
      else next.delete("source");
      return next;
    },
    history: "push"
  });

  useEffect(() => {
    if (didInitDefaultWindow.current) return;
    didInitDefaultWindow.current = true;
    const next = new URLSearchParams(searchParams);
    // 预设已选但缺结束时间（深链 / 旧 URL）：补齐，避免筛选条残缺。
    if (next.has("window") && !next.has("until")) {
      next.set("until", untilNowIso());
      setSearchParams(next, { replace: true });
      return;
    }
    if (next.has("window") || next.has("since") || next.has("until")) {
      return;
    }
    next.set("window", DEFAULT_TIME_WINDOW);
    next.set("since", sinceForWindowPreset(DEFAULT_TIME_WINDOW));
    next.set("until", untilNowIso());
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  function updateParam(key: string, value: string) {
    // 函数式更新：从 prev 拷贝后再改本字段，禁止闭包快照（Spec §5.2 写入契约）。
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value); else next.delete(key);
      return next;
    });
    setPage(0);
  }

  function applyWindowPreset(preset: string) {
    const next = new URLSearchParams(searchParams);
    if (!preset) {
      next.delete("window");
      next.delete("since");
      next.delete("until");
    } else {
      next.set("window", preset);
      next.set("since", sinceForWindowPreset(preset));
      next.set("until", untilNowIso());
    }
    setSearchParams(next);
    setPage(0);
  }

  function updateSinceLocal(local: string) {
    const next = new URLSearchParams(searchParams);
    const iso = fromDatetimeLocalValue(local);
    if (iso) next.set("since", iso); else next.delete("since");
    next.delete("window");
    setSearchParams(next);
    setPage(0);
  }

  function updateUntilLocal(local: string) {
    const next = new URLSearchParams(searchParams);
    const iso = fromDatetimeLocalValue(local);
    if (iso) next.set("until", iso); else next.delete("until");
    next.delete("window");
    setSearchParams(next);
    setPage(0);
  }

  const changeTypeOptions = useMemo(() => {
    if (!assetKind) return CHANGE_TYPE_OPTIONS;
    return CHANGE_TYPE_OPTIONS.filter((item) => item.assetKinds.includes(assetKind as AssetKind));
  }, [assetKind]);

  const filterParams = {
    targetId: targetId || undefined,
    filePath: filePath || undefined,
    assetKind: assetKind || undefined,
    changeType: changeType || undefined,
    source: source || undefined,
    since: since || undefined,
    until: until || undefined,
    // writeStatus 传递至查询与导出（committed 时仍显式传递以保持一致性）
    writeStatus,
  };

  const queryStr = buildQuery({
    ...filterParams,
    targetId: debouncedTargetId || undefined,
    filePath: debouncedFilePath || undefined,
    source: debouncedSource || undefined,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE
  });
  // CSV 导出传递相同 writeStatus
  const exportUrl = `/api/admin/config-audit/export.csv${buildQuery(filterParams)}`;
  const configAuditQuery = useQuery({
    queryKey: ["admin", "config-audit", queryStr],
    queryFn: () => apiGet<ConfigAuditResponse>(`/api/admin/config-audit${queryStr}`),
    // 400 INVALID_WRITE_STATUS 时不自动重试，保留上一有效结果
    retry: false,
    // 保留上次成功数据直到新数据到来（切换 writeStatus 时保持内容可见）
    placeholderData: (prev) => prev,
  });
  const { data, error } = configAuditQuery;

  // 只显示非 INVALID_WRITE_STATUS 类型的错误；
  // 400 INVALID_WRITE_STATUS 时保留上一有效结果，不渲染错误屏幕
  const queryError =
    error instanceof ApiError && error.code === "INVALID_WRITE_STATUS"
      ? null
      : error;

  const total = data?.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);
  const filtersPending =
    targetId !== debouncedTargetId
    || filePath !== debouncedFilePath
    || source !== debouncedSource;

  // 空态时说明当前 writeStatus 筛选范围
  const writeStatusEmptyLabel =
    writeStatus === "committed" ? "已提交"
    : writeStatus === "failed" ? "失败"
    : writeStatus === "pending" ? "待定"
    : writeStatus === "rolled_back" ? "已回滚"
    : "全部状态";

  return (
    <div className="pl-page-stack">
      <PageHeader
        title="配置审计"
        description="查看各类配置与内容资产的写入记录、变更内容和操作者。"
        actions={
          // 传递 writeStatus；ApiDownloadLink 内部已防重复点击
          <ApiDownloadLink
            href={exportUrl}
            fallbackFilename="config-audit.csv"
            failurePrefix="导出失败"
            className="pl-btn pl-btn--secondary text-sm"
            data-testid="config-audit-export-btn"
          >
            导出 CSV
          </ApiDownloadLink>
        }
      />

      <div className="pl-admin-filterbar" data-testid="config-audit-filterbar">
        {/* 写入状态筛选（默认已提交） */}
        <select
          className="pl-input w-36"
          value={writeStatus}
          onChange={(e) => updateParam("writeStatus", e.target.value)}
          aria-label="写入状态"
          data-testid="config-audit-write-status-filter"
        >
          {WRITE_STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
        <span
          className="text-sm text-fg-muted self-center whitespace-nowrap"
          data-testid="config-audit-time-label"
        >
          时间
        </span>
        <select
          className="pl-input w-32"
          value={windowPreset}
          onChange={(e) => applyWindowPreset(e.target.value)}
          aria-label="时间窗口"
          data-testid="config-audit-window"
        >
          <option value="">全部时间</option>
          <option value="24h">近 24 小时</option>
          <option value="7d">近 7 天</option>
          <option value="30d">近 30 天</option>
        </select>
        <input
          className="pl-input w-44"
          type="datetime-local"
          value={toDatetimeLocalValue(since)}
          onChange={(e) => updateSinceLocal(e.target.value)}
          aria-label="开始时间"
          data-testid="config-audit-since"
        />
        <span className="text-fg-muted self-center">—</span>
        <input
          className="pl-input w-44"
          type="datetime-local"
          value={toDatetimeLocalValue(until)}
          onChange={(e) => updateUntilLocal(e.target.value)}
          aria-label="结束时间"
          data-testid="config-audit-until"
        />
        <select
          className="pl-input w-36"
          value={assetKind}
          onChange={(e) => {
            const next = new URLSearchParams(searchParams);
            if (e.target.value) next.set("assetKind", e.target.value); else next.delete("assetKind");
            next.delete("changeType");
            setSearchParams(next);
            setPage(0);
          }}
          aria-label="资产域"
        >
          <option value="">全部资产域</option>
          <option value="governance">访问治理</option>
          <option value="semantic">语义 YAML</option>
          <option value="wiki">业务 Wiki</option>
          <option value="eval">评测</option>
          <option value="publish">发布</option>
        </select>
        <select
          className="pl-input w-44"
          value={changeType}
          onChange={(e) => updateParam("changeType", e.target.value)}
          aria-label="变更类型"
          data-testid="config-audit-change-type"
        >
          <option value="">全部变更类型</option>
          {changeTypeOptions.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
        <input
          className="pl-input w-40 notranslate"
          translate="no"
          placeholder="目标 ID"
          value={targetIdMirror.value}
          onChange={(e) => targetIdMirror.onChange(e.target.value)}
          aria-label="目标 ID"
        />
        <input
          className="pl-input w-48"
          placeholder="文件路径"
          value={filePathMirror.value}
          onChange={(e) => filePathMirror.onChange(e.target.value)}
          aria-label="文件路径"
        />
        <input
          className="pl-input w-40"
          placeholder="来源"
          value={sourceMirror.value}
          onChange={(e) => sourceMirror.onChange(e.target.value)}
          aria-label="来源"
        />
      </div>

      {/* INVALID_WRITE_STATUS 400 内联提示，不替换整页 */}
      {error instanceof ApiError && error.code === "INVALID_WRITE_STATUS" ? (
        <div
          className="pl-notice pl-notice--error text-sm"
          role="alert"
          data-testid="config-audit-invalid-write-status-error"
        >
          {`写入状态筛选值无效（${rawWriteStatus}），请选择有效选项。`}
        </div>
      ) : null}

      {data && configAuditQuery.isFetching ? (
        <p className="pl-notice" role="status" data-testid="config-audit-refreshing">
          正在更新配置审计，已显示的内容保持不变。
        </p>
      ) : null}

      <AsyncRegion
        status={asyncStatus(configAuditQuery)}
        label="配置审计"
        error={queryError}
        onRetry={() => void configAuditQuery.refetch()}
        minHeight={280}
      >
        <div className="text-sm text-fg-muted" data-testid="config-audit-page-range">
          {total === 0 ? "共 0 条" : `${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, total)} / 共 ${total} 条`}
        </div>
        <section className="pl-data-grid-frame" data-testid="config-audit-grid-frame">
          <div
            className="pl-data-grid-scroll"
            role="region"
            aria-label="配置审计表格，可横向滚动"
            tabIndex={0}
            data-testid="config-audit-grid-scroll"
          >
            <table
              className="pl-data-grid pl-data-table pl-config-audit-table pl-audit-table w-full"
              data-testid="config-audit-table"
            >
              <colgroup>
                <col className="pl-config-audit-col-index" />
                <col className="pl-config-audit-col-time" />
                <col className="pl-config-audit-col-actor" />
                <col className="pl-config-audit-col-source" />
                <col className="pl-config-audit-col-asset" />
                <col className="pl-config-audit-col-change" />
                <col className="pl-config-audit-col-target" />
                <col className="pl-config-audit-col-path" />
                {/* 写入状态列 */}
                <col className="w-24" />
              </colgroup>
              <thead>
                <tr>
                  <th className="w-12 whitespace-nowrap">序号</th>
                  <th>时间</th>
                  <th>操作者</th>
                  <th>来源</th>
                  <th>资产域</th>
                  <th>变更类型</th>
                  <th>目标</th>
                  <th>文件路径</th>
                  <th>写入状态</th>
                </tr>
              </thead>
              <tbody>
                {(data?.entries ?? []).length === 0 ? (
                  /* 空态说明当前 writeStatus 筛选 */
                  <tr>
                    <td colSpan={9} className="px-3 py-6 text-center text-fg-muted" data-testid="config-audit-empty-state">
                      当前「{writeStatusEmptyLabel}」状态下无配置写入记录
                    </td>
                  </tr>
                ) : (
                  data?.entries.map((entry, index) => (
                    <ChangeRow key={entry.id} entry={entry} index={page * PAGE_SIZE + index + 1} />
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
        <div className="flex justify-between items-center">
          <button type="button" className="pl-btn pl-btn--ghost text-sm" disabled={page === 0 || filtersPending} onClick={() => setPage(page - 1)}>‹ 上一页</button>
          <span className="text-sm text-fg-muted" data-testid="config-audit-page-index">{page + 1} / {totalPages || 1}</span>
          <button type="button" className="pl-btn pl-btn--ghost text-sm" disabled={page >= totalPages - 1 || filtersPending} onClick={() => setPage(page + 1)}>下一页 ›</button>
        </div>
      </AsyncRegion>
    </div>
  );
}
