import clsx from "clsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DiffViewer } from "../../components/DiffViewer";
import { PageHeader } from "../../components/PageHeader";
import {
  DetailPublicationGuidancePanel,
  publicationWriteBlockedCopy,
  resolvePublicationWriteGate,
  useDetailPublicationGuidanceQuery
} from "../../components/semantic-assets/DetailPublicationGuidancePanel";
import { GrainUploadGuidance } from "../../components/semantic-assets/GrainUploadGuidance";
import { PublishBatchPlanPanel } from "../../components/semantic-assets/PublishBatchPlanPanel";
import { PublishRecentReleases } from "../../components/semantic-assets/PublishRecentReleases";
import { PublishSyncConfirmDrawer } from "../../components/semantic-assets/PublishSyncConfirmDrawer";
import { SemanticAssetPublishButton } from "../../components/semantic-assets/SemanticAssetPublishButton";
import { apiGet, apiPost } from "../../lib/apiClient";
import { queryKeys } from "../../lib/queryKeys";
import { buildObjectDetailSearch } from "../../lib/objectDetail";
import { toast } from "sonner";
import type {
  ChangedFilesResponse,
  PublishImpact,
  SemanticAssetManualReindexResponse,
  SemanticAssetReleasesResponse,
  SemanticAssetValidateResponse,
  SourceSummary,
  ValidateChangedResponse,
  ValidationResult
} from "../../lib/types";
import {
  formatValidationFailureToast,
  isNoiseValidationLine,
  listValidationIssueMessages,
  primaryValidationIssue
} from "../semantic/validation-utils";
import { sourcesQueryOptions } from "../../lib/displayQueryOptions";
import { semanticExecutionPollIntervalMs } from "../../lib/publishHistoryLabels";

function tableNameFromPath(filePath: string) {
  return filePath.split("/").pop()?.replace(/\.ya?ml$/, "") ?? filePath;
}

function WorkbenchValidationRow({
  conn,
  schema,
  table,
  validation
}: {
  conn: string;
  schema: string;
  table: string;
  validation: ValidationResult;
}) {
  const issueMessages = listValidationIssueMessages(validation).filter(
    (message) => !isNoiseValidationLine(message)
  );
  return (
    <div
      className={clsx(
        "pl-validation-row",
        validation.ok ? "pl-validation-row--ok" : "pl-validation-row--failed"
      )}
      data-testid={`workbench-validation-row-${table}`}
    >
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="notranslate" translate="no">
            {conn}/{schema}/{table}
          </strong>
          <span>{validation.ok ? "通过" : "未通过"}</span>
        </div>
        {!validation.ok && issueMessages.length > 0 ? (
          <div data-testid="workbench-validation-issues">
            <p className="text-xs font-medium mb-1">校验问题</p>
            <ul className="pl-validation-issues list-none p-0 m-0 grid gap-1">
              {issueMessages.map((message) => (
                <li key={message} className="text-xs notranslate" translate="no">
                  {message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {!validation.ok ? (
          <details className="text-xs" data-testid="workbench-validation-tech-details">
            <summary>技术详情</summary>
            <p className="mt-1">退出码 {validation.exitCode}</p>
            {(validation.stderr || validation.stdout) && (
              <pre className="pl-yaml-preview mt-1 notranslate" translate="no">
                {`${validation.stderr}\n${validation.stdout}`.trim()}
              </pre>
            )}
          </details>
        ) : null}
      </div>
    </div>
  );
}

export type ClassifiedSemanticChange =
  | { kind: "schema-manifest"; conn: string; schema: string; filePath: string }
  | { kind: "table-overlay"; conn: string; table: string; filePath: string }
  | { kind: "other"; filePath: string };

const SCHEMA_MANIFEST_PATH =
  /^semantic-layer\/([^/]+)\/_schema\/([^/]+)\.ya?ml$/i;
const TABLE_OVERLAY_PATH = /^semantic-layer\/([^/]+)\/([^/]+)\.ya?ml$/i;

export function classifyChangedSemanticFile(filePath: string): ClassifiedSemanticChange {
  const schemaMatch = filePath.match(SCHEMA_MANIFEST_PATH);
  if (schemaMatch) {
    return {
      kind: "schema-manifest",
      conn: schemaMatch[1],
      schema: schemaMatch[2],
      filePath
    };
  }
  const tableMatch = filePath.match(TABLE_OVERLAY_PATH);
  if (tableMatch && tableMatch[2] !== "_schema") {
    return {
      kind: "table-overlay",
      conn: tableMatch[1],
      table: tableMatch[2],
      filePath
    };
  }
  return { kind: "other", filePath };
}

export function classifyChangedSemanticFiles(filePaths: string[]): ClassifiedSemanticChange[] {
  return filePaths.map(classifyChangedSemanticFile);
}

export type ImpactedSemanticTable = { conn: string; table: string };

/**
 * Table-level overlays keyed by connection. Schema Manifest paths are excluded.
 */
export function impactedSemanticTables(filePaths: string[]): ImpactedSemanticTable[] {
  const seen = new Set<string>();
  const tables: ImpactedSemanticTable[] = [];
  for (const classified of classifyChangedSemanticFiles(filePaths)) {
    if (classified.kind !== "table-overlay") continue;
    const id = `${classified.conn}/${classified.table}`;
    if (seen.has(id)) continue;
    seen.add(id);
    tables.push({ conn: classified.conn, table: classified.table });
  }
  return tables.sort((left, right) =>
    left.conn === right.conn
      ? left.table.localeCompare(right.table)
      : left.conn.localeCompare(right.conn)
  );
}

/**
 * Table-level overlays only. Schema Manifest paths must not appear as table names.
 */
export function impactedTableNames(filePaths: string[]): string[] {
  return [...new Set(impactedSemanticTables(filePaths).map((item) => item.table))].sort();
}

export function fileChangeStatusLabel(status: string): string {
  const normalized = status.trim().toLowerCase();
  if (normalized === "w" || normalized === "m" || normalized === "modified") return "已修改";
  if (normalized === "a" || normalized === "added") return "新增";
  if (normalized === "d" || normalized === "deleted") return "已删除";
  if (normalized === "r" || normalized === "renamed") return "已重命名";
  return "已变更";
}

function findSourceForTable(
  sources: SourceSummary[],
  conn: string,
  tableName: string
): SourceSummary | null {
  return sources.find((source) => source.conn === conn && source.table === tableName) ?? null;
}

const boundaryChecklistRules: Array<{ pattern: RegExp; prompt: string }> = [
  {
    pattern: /^webui\/src\/pages\/connections\//,
    prompt: "检查数据接入是否只处理 Connection / Schema / Manifest / Catalog / 启用表范围 / 连通测试。"
  },
  {
    pattern: /^webui\/src\/components\/catalog\//,
    prompt: "检查上传文案是否明确 Schema Manifest，且目标路径由系统计算。"
  },
  {
    pattern: /^webui\/src\/pages\/TableEditor\.tsx$/,
    prompt: "检查语义建模是否只处理业务语义和 overlay。"
  },
  {
    pattern: /^webui\/server\/catalog-assets\.ts$/,
    prompt: "检查 asset kind、路径约束、结构校验和 sidecar raw content 禁止。"
  },
  {
    pattern: /^webui\/server\/semantic-assets\.ts$/,
    prompt: "检查资产包分类、secret hard block 和 Validate Gate。"
  },
  {
    pattern: /^webui\/src\/components\/semantic-assets\//,
    prompt: "检查资产包分类、secret hard block 和 Validate Gate。"
  }
];

export function boundaryChecklistForChangedFiles(files: string[]): string[] {
  const prompts = new Set<string>();
  for (const file of files) {
    for (const rule of boundaryChecklistRules) {
      if (rule.pattern.test(file)) {
        prompts.add(rule.prompt);
      }
    }
  }
  return [...prompts];
}

type PublishGate =
  | { state: "empty" }
  | { state: "pending" }
  | { state: "stale" }
  | { state: "ready" };

function derivePublishGate(
  pendingFiles: number,
  validate: ValidateChangedResponse | null | undefined,
  stale: boolean
): PublishGate {
  if (pendingFiles === 0) return { state: "empty" };
  if (stale) return { state: "stale" };
  if (!validate) return { state: "pending" };
  if (validate.results.length === 0) return { state: "pending" };
  if (validate.results.some((row) => !row.validation.ok)) return { state: "pending" };
  return { state: "ready" };
}

function gateNextStepCopy(
  gate: PublishGate,
  failedCount: number,
  hasValidate: boolean,
  publicationWriteAllowed: boolean
): string {
  if (gate.state === "empty") {
    return publicationWriteAllowed
      ? "暂无待同步变更。确认生效状态后可同步索引，或在「更多」中全量重建。"
      : "暂无待同步变更。请先查看生效进度；等待或状态不明时请勿再次同步。";
  }
  if (gate.state === "stale") {
    return "待发布内容已变化，旧校验结果已失效，请重新校验。";
  }
  if (!hasValidate) {
    return "下一步：校验变更。";
  }
  if (failedCount > 0) {
    return `${failedCount} 张表校验未通过，同步已被阻断。`;
  }
  if (gate.state === "pending") {
    return "当前变更无可校验对象或校验未通过，同步已阻断。";
  }
  return "表语义校验已通过，可在本栏「同步索引并生效」。";
}

export function countDiffLines(diff?: string): { added: number; deleted: number } {
  if (!diff) return { added: 0, deleted: 0 };
  let added = 0;
  let deleted = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) {
      added++;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      deleted++;
    }
  }
  return { added, deleted };
}

/** The three groups of the pending column (Spec §4.1). */
type PendingGroupId = "semantic" | "manifest" | "wiki" | "other";

const PENDING_GROUP_ORDER: Array<{ id: PendingGroupId; title: string }> = [
  { id: "semantic", title: "语义资产" },
  { id: "manifest", title: "Schema Manifest" },
  { id: "wiki", title: "业务 Wiki" },
  { id: "other", title: "其它内容" }
];

function pendingGroupOf(filePath: string): PendingGroupId {
  if (filePath.startsWith("wiki/")) return "wiki";
  const classified = classifyChangedSemanticFile(filePath);
  if (classified.kind === "schema-manifest") return "manifest";
  if (classified.kind === "table-overlay") return "semantic";
  return "other";
}

export function PublishWorkbench() {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  // ★ Lucy v0.25 / L25-11 §3.2 (D13): the workbench receives a BATCH ID.
  // It never receives a client-provided disk path — the targets come from the
  // server-side plan.
  const batchValidationId = searchParams.get("validationId") ?? "";
  const [selected, setSelected] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [showValidationDetails, setShowValidationDetails] = useState(false);
  /** REQ-0271 · retain drawer dry-run across close / PG refresh (GR-E4). */
  const [uploadValidation, setUploadValidation] = useState<SemanticAssetValidateResponse | null>(
    null
  );
  const autoValidatedVersion = useRef<string | null>(null);

  const diffQuery = useQuery({
    queryKey: queryKeys.diff,
    queryFn: () => apiGet<ChangedFilesResponse>("/api/diff")
  });
  /** REQ-0148／SPX-04：索引重建／settle 握窗轮询，直到问数面离开 unconfirmed。 */
  const [semanticSettleWatchUntil, setSemanticSettleWatchUntil] = useState(0);
  const recentReleasesQuery = useQuery({
    queryKey: queryKeys.semanticAssetRecentReleases(true),
    queryFn: () =>
      apiGet<SemanticAssetReleasesResponse>(
        "/api/semantic-assets/releases?businessChangesOnly=true&limit=5"
      ),
    refetchInterval: (query) => {
      const records = query.state.data?.records;
      const pendingOrWatch = semanticExecutionPollIntervalMs(records, {
        force: Date.now() < semanticSettleWatchUntil
      });
      if (pendingOrWatch) return pendingOrWatch;
      // 旁路 API／其他会话发布不会触发 onMutate；常驻发现新 release，才能截到窗内「问数面待确认」。
      const newest = records?.[0]?.createdAt ? Date.parse(records[0].createdAt) : 0;
      if (Number.isFinite(newest) && Date.now() - newest < 120_000) return 1000;
      return 3000;
    }
  });
  const validateMutation = useMutation({
    mutationFn: () => apiPost<ValidateChangedResponse>("/api/validate-changed", {}),
    onSuccess: (data) => {
      const failed = data.results.filter((item) => !item.validation.ok).length;
      if (failed === 0) {
        if (data.results.length === 0) {
          toast.message("校验完成：本次无可校验的表变更", { id: "workbench-validation" });
        } else {
          toast.success(`表语义校验通过：${data.results.length}/${data.results.length}`, { id: "workbench-validation" });
        }
      } else {
        const firstFailed = data.results.find((item) => !item.validation.ok);
        const primary = firstFailed ? primaryValidationIssue(firstFailed.validation) : null;
        if (primary) {
          const detail = formatValidationFailureToast(firstFailed!.validation).replace(
            /^校验未通过：?/,
            ""
          );
          toast.error(`表语义校验失败（${failed}/${data.results.length}）：${detail}`, { id: "workbench-validation" });
        } else {
          toast.error(`表语义校验失败：${failed} / ${data.results.length} 张表未通过`, { id: "workbench-validation" });
        }
      }
    },
    onError: (error) => {
      toast.error(`校验失败：${error instanceof Error ? error.message : "未知错误"}`, { id: "workbench-validation" });
    }
  });
  const reindexMutation = useMutation({
    mutationFn: (opts?: { force?: boolean; pendingDigest?: string }) =>
      apiPost<SemanticAssetManualReindexResponse>("/api/semantic-assets/reindex", {
        force: opts?.force === true,
        ...(opts?.pendingDigest ? { pendingDigest: opts.pendingDigest } : {})
      }),
    onMutate: () => {
      setSemanticSettleWatchUntil(Date.now() + 60_000);
    },
    onSuccess: (data) => {
      if (data.reindex.ok) {
        setSemanticSettleWatchUntil(Date.now() + 60_000);
        toast.success("KTX 索引重建完成", { id: "workbench-reindex" });
        void queryClient.invalidateQueries({ queryKey: queryKeys.diff });
        void queryClient.invalidateQueries({ queryKey: queryKeys.semanticAssetReleases });
      } else {
        toast.error(`KTX 索引重建失败：exit ${data.reindex.exitCode}`, { id: "workbench-reindex" });
      }
    },
    onError: (error) => {
      toast.error(`KTX 索引重建失败：${error instanceof Error ? error.message : "未知错误"}`, { id: "workbench-reindex" });
    }
  });
  const sourcesQuery = useQuery({
    ...sourcesQueryOptions()
  });
  /** REQ-0212 · shared with DetailPublicationGuidancePanel (same queryKey). */
  const guidanceQuery = useDetailPublicationGuidanceQuery();

  const [validateElapsedSeconds, setValidateElapsedSeconds] = useState(0);
  useEffect(() => {
    if (!validateMutation.isPending) {
      setValidateElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setValidateElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [validateMutation.isPending]);

  const files = diffQuery.data?.files ?? [];
  const mirrorOnlySemanticFiles = diffQuery.data?.mirrorOnlySemanticFiles ?? [];
  const mirrorDriftTruncated = diffQuery.data?.mirrorDriftTruncated === true;
  const pendingDigest = diffQuery.data?.pendingDigest ?? null;
  const baselineState = diffQuery.data?.baselineState ?? "ready";
  const impact = diffQuery.data?.impact ?? null;
  const fileSignature = files.map((file) => file.filePath).join("\n");
  const hasPendingFiles = files.length > 0;
  const boundaryChecklist = boundaryChecklistForChangedFiles(files.map((file) => file.filePath));
  const active = selected ? files.find((file) => file.filePath === selected) ?? null : null;
  const failedCount = validateMutation.data?.results.filter((item) => !item.validation.ok).length ?? 0;
  const totalValidated = validateMutation.data?.results.length ?? 0;
  const passedCount = totalValidated - failedCount;

  /**
   * The validation result belongs to the content version it was computed on.
   * A late response for an older version must not overwrite the newer state.
   */
  const validationVersion = validateMutation.data?.pendingDigest ?? null;
  const validationIsStale =
    pendingDigest !== null && validationVersion !== null && validationVersion !== pendingDigest;

  const publishGate = derivePublishGate(files.length, validateMutation.data, validationIsStale);
  const publishCtaDisabled = publishGate.state !== "ready";
  const classified = useMemo(
    () => classifyChangedSemanticFiles(files.map((file) => file.filePath)),
    [files]
  );
  const schemaManifests = classified.filter(
    (item): item is Extract<ClassifiedSemanticChange, { kind: "schema-manifest" }> =>
      item.kind === "schema-manifest"
  );
  const impactedTables = useMemo(
    () => impactedSemanticTables(files.map((file) => file.filePath)),
    [files]
  );
  const otherChanges = classified.filter((item) => item.kind === "other");
  const impactedTableRefs = useMemo(() => {
    const sources = sourcesQuery.data?.tables ?? [];
    return impactedTables.map((item) => ({
      conn: item.conn,
      tableName: item.table,
      source: findSourceForTable(sources, item.conn, item.table)
    }));
  }, [impactedTables, sourcesQuery.data]);
  const postPublishEvalDomains =
    impactedTables.length > 0 ? [...new Set(impactedTables.map((item) => item.table))] : ["all"];
  const reindexSucceeded = reindexMutation.data?.reindex.ok === true;
  const reindexFinished = reindexSucceeded && publishGate.state !== "ready";
  const reindexFailed = reindexMutation.data ? !reindexMutation.data.reindex.ok : false;
  const showPostPublishPrompt = reindexSucceeded && files.length > 0 && !publishCtaDisabled;

  /**
   * The pending list, grouped for reading. The business name comes from the
   * SERVER-computed impact where it is known; the file path stays as the
   * secondary identity.
   */
  const pendingGroups = useMemo(() => {
    const identityByPath = new Map<string, string>();
    for (const table of impact?.tables ?? []) {
      for (const reason of table.reasons) {
        const identity = `${table.identity.connectionId}/${table.identity.schema}/${table.identity.table}`;
        identityByPath.set(reason.filePath, identity);
      }
    }
    const wikiTitleByPath = new Map<string, string>();
    for (const wiki of impact?.wikiChanges ?? []) {
      if (wiki.title) wikiTitleByPath.set(wiki.filePath, wiki.title);
    }
    return PENDING_GROUP_ORDER.map((group) => ({
      ...group,
      items: files
        .filter((file) => pendingGroupOf(file.filePath) === group.id)
        .map((file) => ({
          file,
          businessName:
            identityByPath.get(file.filePath) ??
            wikiTitleByPath.get(file.filePath) ??
            undefined
        }))
    })).filter((group) => group.items.length > 0);
  }, [files, impact]);

  const runValidate = validateMutation.mutate;
  const validatePending = validateMutation.isPending;

  useEffect(() => {
    if (!hasPendingFiles) {
      autoValidatedVersion.current = null;
      return;
    }
    if (diffQuery.isLoading || diffQuery.error || validatePending) return;
    // The validation is bound to the CONTENT VERSION, not to a list of paths:
    // the same path with different content is a different version.
    const version = pendingDigest ?? fileSignature;
    if (autoValidatedVersion.current === version) return;
    autoValidatedVersion.current = version;
    runValidate();
  }, [
    hasPendingFiles,
    fileSignature,
    pendingDigest,
    diffQuery.isLoading,
    diffQuery.error,
    validatePending,
    runValidate
  ]);

  useEffect(() => {
    if (!detailOpen && !confirmOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (confirmOpen) setConfirmOpen(false);
      else if (detailOpen) setDetailOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [detailOpen, confirmOpen]);

  function validationForFile(filePath: string) {
    const tableName = tableNameFromPath(filePath);
    return validateMutation.data?.results.find((item) => item.table === tableName)?.validation;
  }

  const publicationWriteGate = resolvePublicationWriteGate({
    data: guidanceQuery.data,
    isPending: guidanceQuery.isPending,
    isFetching: guidanceQuery.isFetching,
    isError: Boolean(guidanceQuery.error),
    localWritePending: reindexMutation.isPending
  });
  const publicationWriteAllowed = publicationWriteGate.allowed;
  const publicationWriteBlockReason = publicationWriteAllowed
    ? undefined
    : publicationWriteBlockedCopy(publicationWriteGate.reason);

  const publishCtaLabel = reindexMutation.isPending || validateMutation.isPending
    ? "处理中…"
    : hasPendingFiles
      ? "同步索引并生效"
      : "同步索引";

  const nextStepCopy = gateNextStepCopy(
    publishGate,
    failedCount,
    Boolean(validateMutation.data),
    publicationWriteAllowed
  );

  const stepReviewDone = hasPendingFiles;
  const stepValidateDone = publishGate.state === "ready";
  const stepValidateActive = hasPendingFiles && publishGate.state === "pending";
  const stepPublishActive = publishGate.state === "ready";

  const refreshAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.diff });
    void queryClient.invalidateQueries({ queryKey: queryKeys.semanticAssetReleases });
    // PG progress refresh must not clear GR retained uploadValidation.
    void queryClient.invalidateQueries({ queryKey: queryKeys.detailPublicationGuidance });
  }, [queryClient]);

  function submitConfirmPublish() {
    // Re-check after the drawer opened: guidance may have flipped to waiting/conflict.
    const liveGate = resolvePublicationWriteGate({
      data: guidanceQuery.data,
      isPending: guidanceQuery.isPending,
      isFetching: guidanceQuery.isFetching,
      isError: Boolean(guidanceQuery.error),
      localWritePending: reindexMutation.isPending
    });
    if (!liveGate.allowed) return;
    reindexMutation.mutate(
      { force: false, ...(pendingDigest ? { pendingDigest } : {}) },
      {
        onSuccess: (data) => {
          if (data.reindex.ok) setConfirmOpen(false);
          void queryClient.invalidateQueries({ queryKey: queryKeys.detailPublicationGuidance });
        }
      }
    );
  }

  const pendingRequestFailed = Boolean(diffQuery.error);
  const confirmSubmitDisabled =
    publishCtaDisabled ||
    !publicationWriteAllowed ||
    pendingRequestFailed ||
    baselineState === "needs_verification" ||
    (impact !== null && impact.complete === false);

  const confirmDisabledReason =
    !publicationWriteAllowed && publicationWriteBlockReason
      ? publicationWriteBlockReason
      : pendingRequestFailed
        ? "待发布变更加载失败，无法提交。"
        : baselineState === "needs_verification"
          ? "生效基线需要核对，暂不能提交。"
          : impact !== null && impact.complete === false
            ? "影响范围未完整解析，暂不能提交。"
            : publishGate.state === "stale"
              ? "待发布内容已变化，请重新校验。"
              : undefined;

  function renderMoreMenu() {
    return (
      <details className="relative" data-testid="workbench-more-menu">
        <summary className="pl-btn pl-btn--ghost cursor-pointer list-none">更多</summary>
        <div className="absolute right-0 z-20 mt-1 min-w-[12rem] rounded-md border border-border-default bg-bg-surface p-2 shadow-lg">
          <button
            type="button"
            className="pl-btn pl-btn--secondary w-full justify-start text-sm"
            onClick={() => {
              if (!publicationWriteAllowed) return;
              reindexMutation.mutate(
                { force: true },
                {
                  onSuccess: () => {
                    void queryClient.invalidateQueries({
                      queryKey: queryKeys.detailPublicationGuidance
                    });
                  }
                }
              );
            }}
            disabled={!publicationWriteAllowed || reindexMutation.isPending}
            data-testid="workbench-reindex"
            title={
              publicationWriteAllowed
                ? "清空后全量重建，较慢"
                : (publicationWriteBlockReason ?? "当前不能全量重建")
            }
            aria-disabled={!publicationWriteAllowed || reindexMutation.isPending}
          >
            {reindexMutation.isPending ? "重建中…" : "全量重建索引"}
          </button>
          <p className="mt-2 px-1 text-xs text-fg-muted">
            {publicationWriteAllowed
              ? "清空后重建，较慢；日常请用「同步索引」。"
              : (publicationWriteBlockReason ?? "当前不能全量重建。")}
          </p>
        </div>
      </details>
    );
  }

  return (
    <div className="pl-page-stack">
      <PageHeader
        title="发布工作台"
        description={
          <>
            审阅并校验语义与 <span className="notranslate" translate="no">Wiki</span> 变更，同步索引后使其对{" "}
            <span className="notranslate" translate="no">Agent</span> 生效。
          </>
        }
        actions={
          <>
            <button
              type="button"
              className="pl-btn pl-btn--secondary"
              onClick={refreshAll}
              disabled={diffQuery.isFetching}
              data-testid="workbench-refresh"
            >
              {diffQuery.isFetching ? "刷新中…" : "刷新"}
            </button>
            {renderMoreMenu()}
          </>
        }
      />

      <div className="pl-publish-workbench-layout" data-testid="publish-workbench-layout">
        {batchValidationId ? (
          <PublishBatchPlanPanel
            validationId={batchValidationId}
            onPublished={() => {
              void queryClient.invalidateQueries({ queryKey: queryKeys.diff });
              void queryClient.invalidateQueries({ queryKey: queryKeys.semanticAssetReleases });
            }}
          />
        ) : null}

        {/* ── 左栏：待发布变更 ─────────────────────────────────────────── */}
        <aside
          className="pl-publish-workbench-column pl-publish-workbench-column--pending"
          data-testid="workbench-pending-panel"
          aria-label="待发布变更"
        >
          <div>
            <p className="pl-panel-title mb-1">待发布变更</p>
            <p className="text-xs text-fg-muted" data-testid="workbench-pending-count">
              {hasPendingFiles ? `${files.length} 个待同步文件` : "无待同步文件"}
            </p>
          </div>

          {mirrorOnlySemanticFiles.length > 0 ? (
            <p className="pl-notice text-xs" data-testid="workbench-mirror-only-semantic">
              镜像中仍有内容根已删除的语义文件，本次索引可能继续收录。{" "}
              <span className="notranslate" translate="no">
                {mirrorOnlySemanticFiles.slice(0, 3).join("、")}
              </span>
              {mirrorOnlySemanticFiles.length > 3
                ? ` +${mirrorOnlySemanticFiles.length - 3}`
                : null}
              {mirrorDriftTruncated ? " 还有更多未列出。" : null}
            </p>
          ) : null}

          {diffQuery.isLoading ? <p className="pl-notice">正在加载变更…</p> : null}

          {diffQuery.error ? (
            <p className="pl-error" data-testid="workbench-pending-error">
              变更加载失败：
              {diffQuery.error instanceof Error ? diffQuery.error.message : "未知错误"}
            </p>
          ) : null}

          {baselineState === "needs_verification" ? (
            <p className="pl-notice text-xs" data-testid="workbench-baseline-needs-verification">
              生效状态待核验：{diffQuery.data?.impact?.unresolved?.[0]?.reason ?? "发布基线需要核对。"}
            </p>
          ) : null}

          {/* REQ-0271 GR · upload validation zone lives in the pending panel, not PageHeader (≤2 secondary). */}
          <div className="grid gap-2" data-testid="workbench-grain-upload-zone">
            <div className="flex flex-wrap items-center gap-2">
              <SemanticAssetPublishButton
                label="上传语义资产"
                variant="secondary"
                testId="workbench-upload-semantic-assets"
                writeBlocked={!publicationWriteAllowed}
                writeBlockedReason={publicationWriteBlockReason}
                onValidationChange={setUploadValidation}
                onPublished={() => {
                  void queryClient.invalidateQueries({ queryKey: queryKeys.diff });
                  void queryClient.invalidateQueries({
                    queryKey: queryKeys.detailPublicationGuidance
                  });
                }}
              />
            </div>
            <GrainUploadGuidance
              showScopeNote
              compact
              validation={uploadValidation}
            />
          </div>

          {files.length === 0 && !diffQuery.isLoading && !pendingRequestFailed ? (
            <div className="pl-notice grid gap-2" data-testid="workbench-empty-state">
              <p className="font-medium">暂无待同步变更</p>
              <p className="mt-1">
                {publicationWriteAllowed
                  ? "确认生效状态后可使用「同步索引」；CLI / Git 大改后可用「更多」中的全量重建。"
                  : (publicationWriteBlockReason ??
                    "请先查看生效进度；等待或状态不明时请勿再次同步。")}{" "}
                需要导入语义文件时使用上方「上传语义资产」；单表{" "}
                <code className="notranslate" translate="no">
                  grain
                </code>{" "}
                声明请走表目录语义维护包，不要用普通合并预览代替。
              </p>
            </div>
          ) : null}

          {pendingGroups.length > 0 ? (
            <p className="pl-notice text-xs" data-testid="workbench-batch-sync-hint">
              本批一并同步 {files.length} 项（不可分文件勾选）。
            </p>
          ) : null}

          {pendingGroups.length > 0 ? (
            <div className="pl-publish-workbench-pending-list" data-testid="workbench-pending-groups">
              {pendingGroups.map((group) => (
                <section
                  key={group.id}
                  className="pl-publish-workbench-group"
                  data-testid={`workbench-pending-group-${group.id}`}
                >
                  <p className="pl-publish-workbench-group-title">
                    {group.id === "manifest" ? (
                      <span className="notranslate" translate="no">
                        {group.title}
                      </span>
                    ) : group.id === "wiki" ? (
                      <span className="notranslate" translate="no">
                        {group.title}
                      </span>
                    ) : (
                      group.title
                    )}
                    {" · "}
                    {group.items.length}
                  </p>
                  <ul className="pl-file-list list-none p-0 m-0">
                    {group.items.map(({ file, businessName }) => {
                      const diffStats = countDiffLines(file.diff);
                      return (
                        <li key={file.filePath}>
                          <button
                            className={clsx(
                              "pl-file-button",
                              detailOpen && active?.filePath === file.filePath && "pl-file-button--active"
                            )}
                            type="button"
                            onClick={() => {
                              setSelected(file.filePath);
                              setDetailOpen(true);
                            }}
                          >
                            <span>{fileChangeStatusLabel(file.status)}</span>
                            <span className="truncate notranslate font-mono text-xs" translate="no">
                              {file.filePath}
                            </span>
                            <span className="flex items-center gap-1 text-xs shrink-0">
                              {diffStats.added > 0 ? (
                                <span className="pl-diff-stat pl-diff-stat--add">+{diffStats.added}</span>
                              ) : null}
                              {diffStats.deleted > 0 ? (
                                <span className="pl-diff-stat pl-diff-stat--del">-{diffStats.deleted}</span>
                              ) : null}
                            </span>
                            {validationForFile(file.filePath)?.ok === false ? (
                              <small>校验失败</small>
                            ) : null}
                            {businessName ? (
                              <small className="col-span-3 text-xs text-fg-muted notranslate" translate="no">
                                {businessName}
                              </small>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          ) : null}
        </aside>

        {/* ── 中栏：生效准备 ───────────────────────────────────────────── */}
        <section
          className="pl-publish-workbench-column"
          data-testid="publish-gate-panel"
          aria-label="生效准备"
        >
          <section
            className="grid gap-3"
            data-testid="publish-change-impact"
            data-impact-state={
              files.length === 0
                ? "empty"
                : validationIsStale
                  ? "stale"
                  : validateMutation.data && failedCount > 0
                    ? "validation-failed"
                    : validateMutation.data
                      ? "validated"
                      : "pending"
            }
          >
            <p className="pl-panel-title">生效准备</p>

            {/* REQ-0212 PG · effective-progress zone (E1–E9); coexists with GR upload zone. */}
            <DetailPublicationGuidancePanel />

            <ol
              className="pl-pipeline-stepper"
              data-testid="publish-flow-steps"
              aria-label="生效步骤"
            >
              {/* Step 1: 审阅变更 */}
              <li
                className={clsx(
                  "pl-pipeline-step",
                  stepReviewDone ? "pl-pipeline-step--success" : "pl-pipeline-step--pending"
                )}
              >
                <div className="pl-pipeline-step__icon">
                  {stepReviewDone ? "✓" : "1"}
                </div>
                <div className="pl-pipeline-step__text">
                  <span
                    className={clsx(
                      "pl-pipeline-step__title",
                      stepReviewDone && "text-fg-default font-medium"
                    )}
                  >
                    审阅变更
                  </span>
                  <span className="pl-pipeline-step__sub">
                    {files.length > 0 ? `${files.length} 项待同步` : "当前无变更"}
                  </span>
                </div>
              </li>

              <li className="pl-pipeline-step__divider" aria-hidden="true">
                →
              </li>

              {/* Step 2: 校验 */}
              <li
                className={clsx(
                  "pl-pipeline-step",
                  validateMutation.isPending
                    ? "pl-pipeline-step--running"
                    : validationIsStale
                      ? "pl-pipeline-step--ready"
                      : validateMutation.data
                        ? failedCount > 0
                          ? "pl-pipeline-step--failed"
                          : "pl-pipeline-step--success"
                        : stepValidateActive
                          ? "pl-pipeline-step--ready"
                          : "pl-pipeline-step--pending"
                )}
              >
                <div className="pl-pipeline-step__icon">
                  {validateMutation.isPending ? "⋯" : validateMutation.data && !validationIsStale ? (failedCount > 0 ? "✕" : "✓") : "2"}
                </div>
                <div className="pl-pipeline-step__text">
                  <span
                    className={clsx(
                      "pl-pipeline-step__title",
                      (stepValidateActive || stepValidateDone) && "text-fg-default font-medium"
                    )}
                  >
                    校验
                  </span>
                  <span className="pl-pipeline-step__sub">
                    {validateMutation.isPending
                      ? "正在校验表语义…"
                      : validationIsStale
                        ? "内容已变化，需重新校验"
                        : validateMutation.data
                          ? failedCount > 0
                            ? `表语义校验失败 ${failedCount} 张`
                            : validateMutation.data.results.length === 0
                              ? "无可校验表"
                              : `表语义校验通过 ${passedCount}/${totalValidated}`
                          : "待校验"}
                  </span>
                </div>
              </li>

              <li className="pl-pipeline-step__divider" aria-hidden="true">
                →
              </li>

              {/* Step 3: 同步索引 */}
              <li
                className={clsx(
                  "pl-pipeline-step",
                  reindexMutation.isPending
                    ? "pl-pipeline-step--running"
                    : reindexMutation.data?.reindex.ok
                      ? "pl-pipeline-step--success"
                      : reindexFailed
                        ? "pl-pipeline-step--failed"
                        : stepPublishActive
                          ? "pl-pipeline-step--ready"
                          : "pl-pipeline-step--pending"
                )}
              >
                <div className="pl-pipeline-step__icon">
                  {reindexMutation.isPending ? "⋯" : reindexMutation.data?.reindex.ok ? "✓" : "3"}
                </div>
                <div className="pl-pipeline-step__text">
                  <span
                    className={clsx(
                      "pl-pipeline-step__title",
                      stepPublishActive && "text-fg-default font-medium"
                    )}
                  >
                    同步索引
                  </span>
                  <span className="pl-pipeline-step__sub">
                    {reindexMutation.isPending
                      ? "同步中…"
                      : reindexMutation.data?.reindex.ok
                        ? "索引已生效"
                        : reindexFailed
                          ? "同步失败"
                          : stepPublishActive
                            ? "可生效"
                            : "待就绪"}
                  </span>
                </div>
              </li>
            </ol>

            <p className="text-sm" data-testid="publish-gate-next-step">
              {nextStepCopy}
            </p>

            {files.length === 0 ? null : (
              <div className="grid gap-2">
                {impact && impact.counts.tables > 0 ? (
                  <div className="grid gap-1.5">
                    <div className="text-xs text-fg-muted">
                      涉及的表 · 共 {impact.counts.tables} 张
                    </div>
                    <ul className="grid gap-1.5 text-sm" data-testid="publish-change-impact-list">
                      {impact.tables.map((table) => {
                        const tableName = table.identity.table;
                        const key = `${table.identity.connectionId}/${table.identity.schema}/${tableName}`;
                        const source = findSourceForTable(
                          sourcesQuery.data?.tables ?? [],
                          table.identity.connectionId,
                          table.identity.table
                        );
                        return (
                          <li key={key} className="flex items-center justify-between gap-2">
                            {source ? (
                              <Link
                                to={buildObjectDetailSearch({
                                  kind: "table",
                                  conn: source.conn,
                                  schema: source.schema,
                                  table: source.table
                                })}
                                className="pl-inline-link notranslate"
                                translate="no"
                                data-testid={`publish-impact-table-${tableName}`}
                              >
                                {key}
                              </Link>
                            ) : (
                              <span
                                className="text-fg-default notranslate"
                                translate="no"
                                data-testid={`publish-impact-table-${tableName}`}
                              >
                                {key}
                              </span>
                            )}
                            <span className="text-xs text-fg-muted">{table.reasons[0]?.summary}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}

                {schemaManifests.length > 0 ? (
                  <div className="grid gap-1.5">
                    <div className="text-xs text-fg-muted">
                      <span className="notranslate" translate="no">
                        Schema Manifest
                      </span>{" "}
                      变更 · {schemaManifests.length}
                    </div>
                    <ul className="grid gap-1 text-sm" data-testid="publish-impact-schema-list">
                      {schemaManifests.map((item) => (
                        <li key={item.filePath} className="flex items-center justify-between gap-2">
                          <span className="notranslate" translate="no">
                            {item.conn}/{item.schema}
                          </span>
                          <span className="text-xs text-fg-muted notranslate" translate="no">
                            Schema Manifest
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {impactedTables.length > 0 && (!impact || impact.counts.tables === 0) ? (
                  <div className="grid gap-1.5">
                    <div className="text-xs text-fg-muted">
                      表语义变更 · 共影响 {impactedTables.length} 张表
                    </div>
                    <ul className="grid gap-1.5 text-sm" data-testid="publish-change-impact-list">
                      {impactedTableRefs.map(({ conn, tableName, source }) => (
                        <li key={`${conn}/${tableName}`} className="flex items-center justify-between gap-2">
                          {source ? (
                            <Link
                              to={buildObjectDetailSearch({
                                kind: "table",
                                conn: source.conn,
                                schema: source.schema,
                                table: source.table
                              })}
                              className="pl-inline-link notranslate"
                              translate="no"
                              data-testid={`publish-impact-table-${conn}-${tableName}`}
                            >
                              {tableName}
                            </Link>
                          ) : (
                            <span
                              className="text-fg-default notranslate"
                              translate="no"
                              data-testid={`publish-impact-table-${conn}-${tableName}`}
                            >
                              {tableName}
                            </span>
                          )}
                          <span className="text-xs text-fg-muted">
                            {source ? (
                              <span className="notranslate" translate="no">
                                {source.conn}/{source.schema}
                              </span>
                            ) : (
                              <>
                                <span className="notranslate" translate="no">
                                  {conn}
                                </span>
                                {" · 未在 Catalog 中"}
                              </>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {otherChanges.length > 0 ? (
                  <p className="text-xs text-fg-muted" data-testid="publish-impact-other-count">
                    其它变更 {otherChanges.length} 项（不计入表影响）
                  </p>
                ) : null}

                {failedCount > 0 ? (
                  <p className="pl-error text-xs" data-testid="publish-change-impact-blocked">
                    {failedCount} 张表校验未通过，同步已被阻断。
                  </p>
                ) : null}
              </div>
            )}
          </section>

          {/* The ONE publish action of the page (Spec §4.2). */}
          <div className="flex flex-wrap items-center gap-2" data-testid="publish-primary-actions">
            {hasPendingFiles ? (
              <>
                <button
                  type="button"
                  className="pl-btn pl-btn--secondary"
                  onClick={() => validateMutation.mutate()}
                  disabled={validateMutation.isPending}
                  data-testid="workbench-validate"
                >
                  {validateMutation.isPending ? "正在校验表语义…" : "校验变更"}
                </button>
                <button
                  type="button"
                  className={clsx(
                    "pl-btn",
                    publishGate.state === "ready" && publicationWriteAllowed
                      ? "pl-btn--primary"
                      : "pl-btn--secondary",
                    publishGate.state === "ready" && publicationWriteAllowed && "pl-btn--cta"
                  )}
                  onClick={() => {
                    if (!publicationWriteAllowed || publishCtaDisabled) return;
                    setDetailOpen(false);
                    setConfirmOpen(true);
                  }}
                  disabled={publishCtaDisabled || !publicationWriteAllowed}
                  data-testid="workbench-publish-and-reindex"
                  data-gate={publishGate.state}
                  data-publication-write={publicationWriteAllowed ? "allowed" : "blocked"}
                  title={
                    !publicationWriteAllowed
                      ? publicationWriteBlockReason
                      : undefined
                  }
                  aria-disabled={publishCtaDisabled || !publicationWriteAllowed}
                >
                  {publishCtaLabel}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="pl-btn pl-btn--secondary"
                onClick={() => {
                  if (!publicationWriteAllowed) return;
                  reindexMutation.mutate(
                    { force: false },
                    {
                      onSuccess: () => {
                        void queryClient.invalidateQueries({
                          queryKey: queryKeys.detailPublicationGuidance
                        });
                      }
                    }
                  );
                }}
                disabled={!publicationWriteAllowed || reindexMutation.isPending}
                data-testid="workbench-sync-index"
                data-publication-write={publicationWriteAllowed ? "allowed" : "blocked"}
                title={
                  !publicationWriteAllowed
                    ? publicationWriteBlockReason
                    : undefined
                }
                aria-disabled={!publicationWriteAllowed || reindexMutation.isPending}
              >
                {reindexMutation.isPending ? "同步中…" : "同步索引"}
              </button>
            )}
          </div>
          {!publicationWriteAllowed && publicationWriteBlockReason ? (
            <p
              className="text-xs text-fg-muted"
              data-testid="workbench-publication-write-blocked"
            >
              {publicationWriteBlockReason}
            </p>
          ) : null}

          <section className="grid gap-3">
            <div className="flex items-center justify-between">
              <p className="pl-panel-title mb-0">校验摘要</p>
              {validateMutation.data && validateMutation.data.results.length > 2 && failedCount === 0 ? (
                <button
                  type="button"
                  className="pl-btn pl-btn--ghost text-xs px-2 py-0.5"
                  onClick={() => setShowValidationDetails((prev) => !prev)}
                >
                  {showValidationDetails ? "收起明细 ▲" : "展开明细 ▼"}
                </button>
              ) : null}
            </div>
            {validateMutation.isPending && !validateMutation.data ? (
              <p className="pl-notice" data-testid="workbench-validation-pending">
                正在校验表语义…（已等待 {validateElapsedSeconds} 秒）
              </p>
            ) : validationIsStale ? (
              <p className="pl-notice" data-testid="workbench-validation-stale">
                待发布内容已变化，上一次校验结果已失效，请重新校验。
              </p>
            ) : validateMutation.data ? (
              <div className="grid gap-2">
                <div
                  className={
                    failedCount > 0
                      ? "pl-validation-banner pl-validation-banner--danger"
                      : validateMutation.data.results.length === 0
                        ? "pl-validation-banner"
                        : "pl-validation-banner pl-validation-banner--success flex items-center justify-between"
                  }
                  data-testid="workbench-validation-banner"
                >
                  <div className="flex items-center gap-2">
                    {failedCount === 0 && validateMutation.data.results.length > 0 ? (
                      <span className="text-success-strong font-bold">✓</span>
                    ) : null}
                    <span>
                      {failedCount > 0
                        ? `表语义校验失败 ${failedCount} 张`
                        : validateMutation.data.results.length === 0
                          ? "无可校验表"
                          : `表语义校验通过 ${passedCount}/${totalValidated}`}
                    </span>
                  </div>
                </div>
                {failedCount === 0 && totalValidated > 0 && files.length > totalValidated ? (
                  <p className="pl-notice text-xs" data-testid="workbench-validation-rest-files">
                    其余 {files.length - totalValidated} 个文件随本批同步，不逐份做表语义校验。
                  </p>
                ) : null}
                {(failedCount > 0 || showValidationDetails || validateMutation.data.results.length <= 4) &&
                  validateMutation.data.results.map((item) => (
                    <WorkbenchValidationRow
                      key={`${item.conn}/${item.schema}/${item.table}`}
                      conn={item.conn}
                      schema={item.schema}
                      table={item.table}
                      validation={item.validation}
                    />
                  ))}
              </div>
            ) : (
              <p className="pl-notice">校验结果将显示在这里。</p>
            )}
          </section>

          <details className="grid gap-2" data-testid="publish-boundary-and-index">
            <summary className="pl-panel-title cursor-pointer">索引与边界</summary>
            <div className="grid gap-3 pt-1">
              {boundaryChecklist.length > 0 ? (
                <section
                  className="grid gap-2 notranslate"
                  translate="no"
                  data-testid="review-boundary-checklist"
                >
                  <p className="text-xs text-fg-muted">边界检查</p>
                  <ul className="pl-boundary-checklist">
                    {boundaryChecklist.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <section className="grid gap-2">
                <p className="text-xs text-fg-muted">
                  <span className="notranslate" translate="no">
                    KTX
                  </span>{" "}
                  索引结果
                </p>
                {reindexMutation.data ? (
                  <div
                    className={
                      reindexMutation.data.reindex.ok
                        ? "pl-validation-banner pl-validation-banner--success"
                        : "pl-validation-banner pl-validation-banner--danger"
                    }
                    data-testid="workbench-reindex-result"
                  >
                    {reindexMutation.data.reindex.ok
                      ? `reindex 完成，退出码 ${reindexMutation.data.reindex.exitCode}`
                      : `reindex 失败，退出码 ${reindexMutation.data.reindex.exitCode}`}
                  </div>
                ) : reindexMutation.error ? (
                  <div
                    className="pl-validation-banner pl-validation-banner--danger"
                    data-testid="workbench-reindex-error"
                  >
                    {reindexMutation.error instanceof Error
                      ? reindexMutation.error.message
                      : "reindex 失败"}
                  </div>
                ) : (
                  <p className="pl-notice text-xs">
                    同步索引并生效后结果将显示在这里；全量重建请用顶部「更多」。
                  </p>
                )}
              </section>
            </div>
          </details>

          {showPostPublishPrompt ? (
            <section className="grid gap-3" data-testid="publish-post-eval-prompt">
              <p className="pl-panel-title">
                下一步 · 触发相关 Domain 的评测{" "}
                <span className="notranslate" translate="no">
                  Run
                </span>
              </p>
              <p className="text-xs text-fg-muted">
                同步已完成{" "}
                <span className="notranslate" translate="no">
                  KTX
                </span>{" "}
                索引。建议立即触发相关 domain 的{" "}
                <span className="notranslate" translate="no">
                  eval run
                </span>
                ，确认语义变更没有引入回归。
              </p>
              <div className="flex flex-wrap gap-2">
                {postPublishEvalDomains.map((domain) => (
                  <Link
                    key={domain}
                    to={`/eval/runs?domain=${encodeURIComponent(domain)}`}
                    className="pl-btn pl-btn--secondary text-sm notranslate"
                    translate="no"
                    data-testid={`publish-post-eval-${domain}`}
                  >
                    触发 {domain} Run →
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          {reindexFailed ? (
            <section className="grid gap-3" data-testid="publish-post-eval-blocked">
              <p className="pl-panel-title">下一步</p>
              <p className="text-xs text-fg-muted">
                <span className="notranslate" translate="no">
                  KTX
                </span>{" "}
                索引重建失败，请先解决索引问题后再触发 eval。
              </p>
            </section>
          ) : null}

          {(reindexFinished || reindexFailed) && !showPostPublishPrompt && !reindexFailed ? (
            <section className="grid gap-3">
              <p className="pl-panel-title">下一步</p>
              <p className="text-xs text-fg-muted">
                没有待同步变更。
              </p>
            </section>
          ) : null}
        </section>

        {/* ── 右栏：最近发布 ───────────────────────────────────────────── */}
        <aside
          className="pl-publish-workbench-column"
          data-testid="workbench-recent-panel"
          aria-label="最近发布"
        >
          <PublishRecentReleases
            records={recentReleasesQuery.data?.records ?? []}
            isLoading={recentReleasesQuery.isLoading}
            error={recentReleasesQuery.error}
            onRetry={() => void recentReleasesQuery.refetch()}
          />
        </aside>
      </div>

      {detailOpen && active ? (
        <div
          className="pl-drawer-backdrop notranslate"
          data-testid="workbench-change-detail-drawer"
          role="presentation"
          onClick={() => setDetailOpen(false)}
        >
          <div
            className="pl-drawer-panel pl-drawer-panel--change-detail"
            role="dialog"
            aria-modal="true"
            aria-label="变更详情"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="pl-drawer-header">
              <div className="min-w-0 grid gap-1">
                <p className="pl-panel-title mb-0">变更详情</p>
                <p className="pl-notice notranslate truncate text-sm" translate="no">
                  {active.filePath}
                </p>
                <p className="pl-notice text-xs" data-testid="workbench-file-status">
                  {fileChangeStatusLabel(active.status)}
                </p>
              </div>
              <button
                type="button"
                className="pl-btn pl-btn--ghost pl-drawer-close pl-drawer-close--prominent"
                onClick={() => setDetailOpen(false)}
                aria-label="关闭变更详情"
              >
                关闭
              </button>
            </header>
            <div className="pl-drawer-body min-h-0 flex-1 overflow-auto">
              <DiffViewer diff={active.diff || "该文件暂无可展示的补丁内容。"} />
            </div>
          </div>
        </div>
      ) : null}

      <PublishSyncConfirmDrawer
        open={confirmOpen}
        impact={impact}
        pendingDigest={pendingDigest}
        baselineState={baselineState}
        submitDisabled={confirmSubmitDisabled}
        {...(confirmDisabledReason ? { submitDisabledReason: confirmDisabledReason } : {})}
        isSubmitting={reindexMutation.isPending}
        error={reindexMutation.error instanceof Error ? reindexMutation.error.message : null}
        onCancel={() => setConfirmOpen(false)}
        onSubmit={submitConfirmPublish}
      />
    </div>
  );
}
