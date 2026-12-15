import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  fetchSemanticAssetReleaseStatus,
  publishSemanticAssets,
  validateSemanticAssets
} from "../../lib/semantic-assets";
import { ApiError } from "../../lib/apiClient";
import { connectionsQueryOptions } from "../../lib/connectionQueries";
import { queryKeys } from "../../lib/queryKeys";
import type {
  QueryBindRisk,
  SemanticAssetError,
  SemanticAssetFilePreview,
  SemanticAssetPublishRequest,
  SemanticAssetValidateRequest,
  SemanticAssetReleaseRecord,
  SemanticAssetValidateResponse
} from "../../lib/types";
import {
  findOverlayMissingTableErrors,
  GrainUploadGuidance
} from "./GrainUploadGuidance";
import { SemanticAssetValidationPanel } from "./SemanticAssetValidationPanel";
import { DiffViewer } from "../DiffViewer";
import { QueryBindRiskPanel } from "./QueryBindRiskPanel";
import {
  mergeQueryBindRisks,
  parsePublishGatePayload,
  validationHasQueryBindExposure,
  validationRequiresManifestShadowAck
} from "./query-bind-utils";

export type SemanticAssetPublishDrawerProps = {
  open: boolean;
  onClose: () => void;
  defaultConnectionId?: string;
  defaultSchema?: string;
  onPublished?: (release: SemanticAssetReleaseRecord) => void;
  /**
   * REQ-0271 · notify the host of dry-run results so the workbench upload
   * zone can retain OVERLAY_MISSING_TABLE / query-bind honesty after close.
   * Closing the drawer must not force a null clear on the host.
   */
  onValidationChange?: (validation: SemanticAssetValidateResponse | null) => void;
  /** REQ-0212／GR · block republish writes while publication write gate is closed. */
  writeBlocked?: boolean;
  writeBlockedReason?: string;
};

type Stage =
  | { name: "idle" }
  | { name: "parsed"; validation: SemanticAssetValidateResponse }
  | { name: "publishing" }
  | { name: "reindexing"; release: SemanticAssetReleaseRecord }
  | { name: "published"; release: SemanticAssetReleaseRecord }
  | { name: "blocked"; validation: SemanticAssetValidateResponse; release?: SemanticAssetReleaseRecord };

const MAX_FILES = 50;
const MAX_BYTES = 512 * 1024;
const MAX_PACKAGE_BYTES = 3 * 1024 * 1024;

type SelectedYamlFile = { filename: string; content: string };
type SelectedPackageFile = { filename: string; contentBase64: string };

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function contentFingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function requestSignature(
  files: SelectedYamlFile[],
  packages: SelectedPackageFile[],
  defaultConnectionId?: string,
  defaultSchema?: string
): string {
  const filePart = files
    .map((f) => `${f.filename}:${utf8ByteLength(f.content)}:${contentFingerprint(f.content)}`)
    .join(";");
  const packagePart = packages
    .map((f) => `${f.filename}:${f.contentBase64.length}:${contentFingerprint(f.contentBase64)}`)
    .join(";");
  return `${defaultConnectionId ?? ""}|${defaultSchema ?? ""}|${filePart}|packages:${packagePart}`;
}

/** Maintenance-package staging carries planDigest; legacy single-file validate does not. */
function isMaintenanceBatchValidation(
  validation: SemanticAssetValidateResponse
): validation is SemanticAssetValidateResponse & { planDigest: string } {
  return typeof validation.planDigest === "string" && validation.planDigest.trim() !== "";
}

function newPublishIdempotencyKey(validationId: string): string {
  return `idem_${validationId}_${Math.random().toString(36).slice(2, 10)}`;
}

async function readFileAsText(file: File): Promise<string> {
  if (file.size > MAX_BYTES) {
    throw new Error(`${file.name} 超过 ${MAX_BYTES / 1024} KB 上限`);
  }
  return file.text();
}

function isPackageFile(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".zip") || lower.endsWith(".tar.gz") || lower.endsWith(".tgz");
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function readFileAsPackage(file: File): Promise<string> {
  if (file.size > MAX_PACKAGE_BYTES) {
    throw new Error(`${file.name} 超过 ${MAX_PACKAGE_BYTES / 1024 / 1024} MB 包大小上限`);
  }
  return arrayBufferToBase64(await file.arrayBuffer());
}

function FilePill({ file }: { file: SemanticAssetFilePreview }) {
  return (
    <span
      className="rounded-pill border border-border-default bg-bg-muted px-2 py-0.5 text-xs"
      data-testid="semantic-asset-publish-file-pill"
    >
      <code className="font-mono">{file.targetPath.split("/").slice(-1)[0]}</code>
      <span className="ml-1 text-fg-muted">{file.sizeBytes} B</span>
    </span>
  );
}

function ReleaseSummary({ release }: { release: SemanticAssetReleaseRecord }) {
  return (
    <section
      className="grid gap-2 rounded-md border border-border-default bg-bg-subtle p-3 text-sm"
      data-testid="semantic-asset-release-summary"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>
          发布批次{" "}
          <code className="notranslate font-mono" translate="no">
            {release.id}
          </code>
        </strong>
        <span
          className="rounded-pill border border-border-default bg-bg-elevated px-2 py-0.5 text-xs notranslate"
          translate="no"
          data-testid="semantic-asset-release-status"
          data-status={release.status}
        >
          {release.status}
        </span>
      </div>
      <p className="text-xs text-fg-muted">
        创建于 {release.createdAt} · 包含 {release.files.length} 个文件
      </p>
      {release.changedSources.length > 0 ? (
        <p className="text-xs text-fg-muted">
          变更来源：{" "}
          <span className="notranslate" translate="no">
            {release.changedSources.map((c) => `${c.connectionId}/${c.sourceName}`).join(", ")}
          </span>
        </p>
      ) : null}
      {release.validation.results.length > 0 ? (
        <ul
          className="list-none p-0 text-xs"
          data-testid="semantic-asset-release-validation"
        >
          {release.validation.results.map((row) => (
            <li
              key={`${row.connectionId}-${row.sourceName}`}
              className={row.ok ? "text-success-strong" : "text-danger-strong"}
            >
              <code className="notranslate font-mono" translate="no">
                {row.connectionId}/{row.sourceName}
              </code>
              {row.ok ? " — 通过" : ` — 未通过（退出码 ${row.exitCode}）`}
            </li>
          ))}
        </ul>
      ) : null}
      {release.reindex ? (
        <p className="text-xs text-fg-muted">
          同步索引
          {release.reindex.ok ? "完成" : `失败（退出码 ${release.reindex.exitCode}）`}
        </p>
      ) : null}
    </section>
  );
}

export function SemanticAssetPublishDrawer(props: SemanticAssetPublishDrawerProps) {
  const {
    open,
    onClose,
    defaultConnectionId,
    defaultSchema,
    onPublished,
    onValidationChange,
    writeBlocked = false,
    writeBlockedReason
  } = props;
  const queryClient = useQueryClient();
  const connectionsQuery = useQuery(connectionsQueryOptions());
  const [files, setFiles] = useState<SelectedYamlFile[]>([]);
  const [packages, setPackages] = useState<SelectedPackageFile[]>([]);
  const [stage, setStage] = useState<Stage>({ name: "idle" });
  const [validation, setValidation] = useState<SemanticAssetValidateResponse | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [acknowledgeQueryBindRisk, setAcknowledgeQueryBindRisk] = useState(false);
  const [allowManifestShadow, setAllowManifestShadow] = useState(false);
  const [extraQueryBindRisks, setExtraQueryBindRisks] = useState<QueryBindRisk[]>([]);
  const [publishGateMessage, setPublishGateMessage] = useState<string | null>(null);
  const [publishNextSteps, setPublishNextSteps] = useState<string[]>([]);
  const [pendingConfirmations, setPendingConfirmations] = useState<string[]>([]);
  const [selectedConnectionId, setSelectedConnectionId] = useState(defaultConnectionId ?? "");
  const [selectedSchema, setSelectedSchema] = useState(defaultSchema ?? "");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const signatureRef = useRef("");
  const validationRef = useRef<SemanticAssetValidateResponse | null>(null);
  /**
   * Stable client idempotency key bound to the current validationId.
   * Same validate → same submit/retry reuses the key; a new validate rotates it.
   * Required for maintenance-package batch publish (SEMANTIC_IDEMPOTENCY_KEY_REQUIRED).
   */
  const idempotencyByValidationRef = useRef<{ validationId: string; key: string } | null>(null);
  const [pollingReleaseId, setPollingReleaseId] = useState<string | null>(null);
  validationRef.current = validation;

  function resolveIdempotencyKey(validationId: string): string {
    const current = idempotencyByValidationRef.current;
    if (current && current.validationId === validationId) return current.key;
    const key = newPublishIdempotencyKey(validationId);
    idempotencyByValidationRef.current = { validationId, key };
    return key;
  }

  const connectionOptions = connectionsQuery.data?.connections ?? [];
  const schemaOptionsForConnection = useMemo(() => {
    const match = connectionOptions.find((row) => row.id === selectedConnectionId);
    return match?.schemas ?? [];
  }, [connectionOptions, selectedConnectionId]);

  useEffect(() => {
    if (defaultConnectionId) setSelectedConnectionId(defaultConnectionId);
  }, [defaultConnectionId]);
  useEffect(() => {
    if (defaultSchema) setSelectedSchema(defaultSchema);
  }, [defaultSchema]);
  useEffect(() => {
    if (!selectedSchema) return;
    if (schemaOptionsForConnection.length === 0) return;
    if (!schemaOptionsForConnection.includes(selectedSchema)) {
      setSelectedSchema("");
    }
  }, [schemaOptionsForConnection, selectedSchema]);

  useEffect(() => {
    if (open) return;
    // GR-E4: keep original files when merge-style validation failed; tip alone
    // without selected YAML／package is not enough.
    const currentValidation = validationRef.current;
    const retainFilesForError =
      currentValidation != null &&
      (!currentValidation.valid ||
        findOverlayMissingTableErrors(currentValidation.errors).length > 0);
    if (!retainFilesForError) {
      setFiles([]);
      setPackages([]);
      signatureRef.current = "";
      idempotencyByValidationRef.current = null;
      setValidation(null);
      setValidationError(null);
      setStage({ name: "idle" });
    } else if (currentValidation) {
      setStage({ name: "parsed", validation: currentValidation });
    }
    setConfirmOverwrite(false);
    setAcknowledgeQueryBindRisk(false);
    setAllowManifestShadow(false);
    setExtraQueryBindRisks([]);
    setPublishGateMessage(null);
    setPublishNextSteps([]);
    setPendingConfirmations([]);
    setPollingReleaseId(null);
    // Intentionally do not call onValidationChange(null): host retains last
    // dry-run so OVERLAY_MISSING_TABLE / bind-risk honesty survive close.
  }, [open]);

  useEffect(() => {
    if (!open || !validation) return;
    onValidationChange?.(validation);
  }, [open, validation, onValidationChange]);

  const effectiveConnectionId = selectedConnectionId.trim() || undefined;
  const effectiveSchema = selectedSchema.trim() || undefined;

  const signature = useMemo(
    () => requestSignature(files, packages, effectiveConnectionId, effectiveSchema),
    [files, packages, effectiveConnectionId, effectiveSchema]
  );

  const validateMutation = useMutation({
    mutationFn: (payload: Pick<SemanticAssetValidateRequest, "files" | "packages">) =>
      validateSemanticAssets({
        files: payload.files,
        packages: payload.packages,
        defaultConnectionId: effectiveConnectionId,
        defaultSchema: effectiveSchema
      })
  });

  const publishMutation = useMutation({
    mutationFn: (input: SemanticAssetPublishRequest) => publishSemanticAssets(input),
    onSuccess: (data) => {
      setPublishGateMessage(null);
      setStage({ name: "reindexing", release: data.release });
      setPollingReleaseId(data.release.id);
      void queryClient.invalidateQueries({ queryKey: queryKeys.semanticAssetReleases });
    },
    onError: (err) => {
      const apiError = err instanceof ApiError ? err : null;
      if (apiError) {
        const gate = parsePublishGatePayload(apiError.data);
        if (gate.queryBindRisks?.length) {
          setExtraQueryBindRisks((prev) =>
            mergeQueryBindRisks(validation, [...prev, ...gate.queryBindRisks!])
          );
        }
        if (gate.pendingConfirmations?.length) setPendingConfirmations(gate.pendingConfirmations);
        if (gate.nextSteps?.length) setPublishNextSteps(gate.nextSteps);
      }
      const gateCodes = new Set([
        "VALIDATION_GATE_FAILED",
        "QUERY_BIND_ACK_REQUIRED",
        "OVERLAY_MANIFEST_CONFLICT"
      ]);
      if (apiError && gateCodes.has(apiError.code)) {
        const gate = parsePublishGatePayload(apiError.data);
        const gateErrors: SemanticAssetError[] =
          gate.errors?.map((row) => ({
            code: (row.code ?? apiError.code) as SemanticAssetError["code"],
            message: row.message
          })) ?? [
            {
              code: apiError.code as SemanticAssetError["code"],
              message: apiError.message
            }
          ];
        const validationFromResponse: SemanticAssetValidateResponse | null = validation
          ? {
              ...validation,
              errors: gateErrors.length > 0 ? gateErrors : validation.errors,
              queryBindRisks: mergeQueryBindRisks(validation, gate.queryBindRisks)
            }
          : null;
        const hardBlocked =
          apiError.httpStatus === 422 ||
          (apiError.code === "VALIDATION_GATE_FAILED" &&
            !(gate.pendingConfirmations && gate.pendingConfirmations.length > 0));
        if (validationFromResponse) {
          setValidation(validationFromResponse);
          setStage(
            hardBlocked
              ? { name: "blocked", validation: validationFromResponse }
              : { name: "parsed", validation: validationFromResponse }
          );
        } else if (validation) {
          setStage(hardBlocked ? { name: "blocked", validation } : { name: "parsed", validation });
        }
        setPublishGateMessage(apiError.message);
        toast.error(`发布被阻断：${apiError.message}`);
        return;
      }
      if (apiError?.code === "PUBLISH_IN_PROGRESS") {
        toast.error("已有发布批次正在进行，请等待当前批次完成。");
      } else if (apiError?.code === "SEMANTIC_PLAN_DIGEST_MISMATCH") {
        toast.error("预览后计划已变化，请重新校验并确认后再发布。");
      } else if (apiError?.code === "SEMANTIC_IDEMPOTENCY_CONFLICT") {
        toast.error("该幂等键已绑定另一个计划，发布已被拒绝。");
      } else if (apiError?.code === "SEMANTIC_IDEMPOTENCY_KEY_REQUIRED") {
        toast.error("批量导入发布必须携带幂等键，请重新校验后再发布。");
      } else {
        toast.error(`发布失败：${err instanceof Error ? err.message : "未知错误"}`);
      }
      if (validation) {
        setStage({ name: "parsed", validation });
      }
    }
  });

  const releaseStatusQuery = useQuery({
    queryKey: pollingReleaseId
      ? queryKeys.semanticAssetRelease(pollingReleaseId)
      : ["semantic-assets", "releases", "_none"],
    queryFn: () => fetchSemanticAssetReleaseStatus(pollingReleaseId as string),
    enabled: stage.name === "reindexing" && Boolean(pollingReleaseId),
    refetchInterval: (query) => {
      const release = query.state.data?.release;
      if (!release) return 1500;
      if (release.status === "reindexing") return 1500;
      return false;
    }
  });

  useEffect(() => {
    const release = releaseStatusQuery.data?.release;
    if (release) {
      if (release.status === "published" || release.status === "reindex_failed") {
        setStage({ name: "published", release });
        onPublished?.(release);
        void queryClient.invalidateQueries({ queryKey: queryKeys.semanticAssetReleases });
      }
    }
  }, [releaseStatusQuery.data, onPublished, queryClient]);

  // Re-validate when the file set signature changes.
  useEffect(() => {
    if (!open) return;
    if (files.length === 0 && packages.length === 0) {
      setValidation(null);
      setValidationError(null);
      signatureRef.current = "";
      setStage({ name: "idle" });
      return;
    }
    if (signature === signatureRef.current) return;
    signatureRef.current = signature;
    setValidation(null);
    setValidationError(null);
    setStage({ name: "idle" });
    const handle = window.setTimeout(() => {
      validateMutation.mutate(
        { files, packages },
        {
          onSuccess: (data) => {
            setValidation(data);
            setConfirmOverwrite(false);
            setExtraQueryBindRisks([]);
            setAcknowledgeQueryBindRisk(false);
            setAllowManifestShadow(false);
            setPublishGateMessage(null);
            setPublishNextSteps([]);
            setPendingConfirmations([]);
            setStage({ name: "parsed", validation: data });
          },
          onError: (err) => {
            setValidationError(err instanceof Error ? err.message : "校验失败");
          }
        }
      );
    }, 250);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, open, files.length, packages.length]);

  async function handleDropOrPick(picked: FileList | null) {
    if (!picked) return;
    const next: SelectedYamlFile[] = [];
    const nextPackages: SelectedPackageFile[] = [];
    for (const f of Array.from(picked)) {
      if (next.length + nextPackages.length >= MAX_FILES) {
        toast.error(`一次最多 ${MAX_FILES} 个 YAML 文件`);
        break;
      }
      try {
        if (isPackageFile(f.name)) {
          nextPackages.push({ filename: f.name, contentBase64: await readFileAsPackage(f) });
        } else {
          const text = await readFileAsText(f);
          next.push({ filename: f.name, content: text });
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "读取文件失败");
      }
    }
    setFiles(next);
    setPackages(nextPackages);
  }

  function handlePasteYaml(filename: string, content: string) {
    setFiles((prev) => [...prev, { filename, content }]);
  }

  function handleSubmit() {
    if (writeBlocked) return;
    if (!validation || !validation.valid) return;
    if (stage.name === "publishing" || stage.name === "reindexing") return;
    // Never auto-retry: only one mutate per explicit click. Retries reuse the
    // same idempotency key for this validationId when the operator clicks again.
    setStage({ name: "publishing" });
    const payload: SemanticAssetPublishRequest = {
      validationId: validation.validationId,
      confirmOverwrite,
      ...(acknowledgeQueryBindRisk ? { acknowledgeQueryBindRisk: true } : {}),
      ...(allowManifestShadow ? { allowManifestShadow: true } : {})
    };
    if (isMaintenanceBatchValidation(validation)) {
      payload.planDigest = validation.planDigest;
      payload.overwriteTargets = validation.overwriteSet ?? [];
      payload.idempotencyKey = resolveIdempotencyKey(validation.validationId);
    }
    publishMutation.mutate(payload);
  }

  const queryBindRisks = useMemo(
    () => mergeQueryBindRisks(validation, extraQueryBindRisks),
    [validation, extraQueryBindRisks]
  );
  const hasQueryBindExposure = useMemo(
    () =>
      pendingConfirmations.includes("acknowledgeQueryBindRisk") ||
      validationHasQueryBindExposure(validation, queryBindRisks),
    [pendingConfirmations, validation, queryBindRisks]
  );
  const needsShadowAck =
    validationRequiresManifestShadowAck(validation) ||
    pendingConfirmations.includes("allowManifestShadow");

  const canPublish = useMemo(() => {
    if (writeBlocked) return false;
    if (!validation || !validation.valid) return false;
    if (stage.name === "publishing" || stage.name === "reindexing" || stage.name === "blocked")
      return false;
    if (validation.files.some((f) => f.exists) && !confirmOverwrite) return false;
    if (hasQueryBindExposure && !acknowledgeQueryBindRisk) return false;
    if (needsShadowAck && !allowManifestShadow) return false;
    return true;
  }, [
    writeBlocked,
    validation,
    stage,
    confirmOverwrite,
    hasQueryBindExposure,
    acknowledgeQueryBindRisk,
    needsShadowAck,
    allowManifestShadow
  ]);

  if (!open) return null;

  const blockedView = stage.name === "blocked" ? stage : null;
  const publishingView = stage.name === "publishing" ? stage : null;
  const reindexingView = stage.name === "reindexing" ? stage : null;
  const publishedView = stage.name === "published" ? stage : null;
  const showSuccess = publishedView || reindexingView;

  return (
    <div
      className="pl-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="发布语义资产"
      data-testid="semantic-asset-publish-drawer"
    >
      <div className="pl-drawer-panel" data-testid="semantic-asset-publish-panel">
        <header className="pl-drawer-header">
          <div>
            <p className="pl-eyebrow">语义资产</p>
            <h2 className="pl-panel-title notranslate" translate="no">发布语义资产</h2>
            <p className="pl-notice">
              先选择目标连接并上传语义文件；校验通过后确认发布，成功后会同步索引供问数使用。
            </p>
          </div>
          <button
            className="pl-btn pl-btn--ghost"
            onClick={onClose}
            data-testid="semantic-asset-publish-close"
          >
            关闭
          </button>
        </header>

        {!showSuccess ? (
          <section className="pl-drawer-body" aria-label="发布表单">
            <div className="grid gap-2 sm:grid-cols-2" data-testid="semantic-asset-publish-target">
              <label className="grid gap-1 text-sm">
                <span>目标连接</span>
                <select
                  className="pl-input"
                  value={selectedConnectionId}
                  onChange={(event) => setSelectedConnectionId(event.target.value)}
                  data-testid="semantic-asset-publish-connection"
                  disabled={connectionsQuery.isFetching && connectionOptions.length === 0}
                >
                  <option value="">请选择连接</option>
                  {connectionOptions.map((row) => (
                    <option
                      key={row.id}
                      value={row.id}
                      className="notranslate"
                      translate="no"
                    >
                      {row.id}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                <span>
                  <span className="notranslate" translate="no">
                    Schema
                  </span>
                  <span className="ml-1 text-xs text-fg-muted">可选</span>
                </span>
                <select
                  className="pl-input"
                  value={selectedSchema}
                  onChange={(event) => setSelectedSchema(event.target.value)}
                  data-testid="semantic-asset-publish-schema"
                  disabled={!selectedConnectionId}
                >
                  <option value="">未指定</option>
                  {schemaOptionsForConnection.map((schema) => (
                    <option
                      key={schema}
                      value={schema}
                      className="notranslate"
                      translate="no"
                    >
                      {schema}
                    </option>
                  ))}
                </select>
              </label>
              {connectionsQuery.isError ? (
                <p className="text-xs text-danger-strong sm:col-span-2" role="status">
                  连接列表读取失败，仍可粘贴或选择文件后重试校验；请稍后刷新页面。
                </p>
              ) : null}
            </div>

            <div
              className="pl-upload-dropzone"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void handleDropOrPick(e.dataTransfer.files);
              }}
              data-testid="semantic-asset-publish-dropzone"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".yaml,.yml,.zip,.tar.gz,.tgz"
                multiple
                hidden
                onChange={(e) => {
                  void handleDropOrPick(e.target.files);
                }}
                data-testid="semantic-asset-publish-file"
              />
              <p className="text-sm">
                选择 <code className="notranslate" translate="no">.yaml</code> / <code className="notranslate" translate="no">.zip</code> / <code className="notranslate" translate="no">.tar.gz</code> 文件或拖入此处。
              </p>
              <div className="pl-upload-file-summary">
                <button
                  type="button"
                  className="pl-btn pl-btn--ghost pl-btn--sm"
                  onClick={() => fileInputRef.current?.click()}
                  data-testid="semantic-asset-publish-pick-file"
                >
                  选择文件
                </button>
                <span className="text-xs text-fg-muted">
                  {files.length + packages.length} / {MAX_FILES} 个文件
                </span>
              </div>
            </div>

            <label className="grid gap-1.5 text-sm">
              <span>或粘贴单个 YAML 源码</span>
              <textarea
                className="pl-textarea pl-upload-source-textarea"
                rows={6}
                placeholder="name: international_country_metrics\ntable: chatbi.ai_metric_international_country_daily\n"
                onPaste={(e) => {
                  const text = e.clipboardData.getData("text");
                  if (!text) return;
                  handlePasteYaml("pasted.yaml", text);
                }}
                data-testid="semantic-asset-publish-paste"
              />
            </label>

            {files.length > 0 || packages.length > 0 ? (
              <div className="flex flex-wrap gap-2" data-testid="semantic-asset-publish-files">
                {files.map((f) => (
                  <span
                    key={f.filename}
                    className="rounded-pill border border-border-default bg-bg-muted px-2 py-0.5 text-xs"
                  >
                    <code className="font-mono">{f.filename}</code>
                  </span>
                ))}
                {packages.map((f) => (
                  <span
                    key={f.filename}
                    className="rounded-pill border border-border-default bg-bg-muted px-2 py-0.5 text-xs"
                  >
                    <code className="font-mono">{f.filename}</code>
                    <span className="ml-1 text-fg-muted">package</span>
                  </span>
                ))}
              </div>
            ) : null}

            <SemanticAssetValidationPanel
              validation={validation}
              isValidating={validateMutation.isPending}
              errorMessage={validationError}
            />

            {/* REQ-0271 GR · bind live drawer validation (E4/E7/E9) */}
            <GrainUploadGuidance
              showScopeNote={false}
              validation={validation}
              compact
            />

            {validation?.files.some((f) => f.exists) ? (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={confirmOverwrite}
                  onChange={(e) => setConfirmOverwrite(e.target.checked)}
                  data-testid="semantic-asset-publish-confirm-overwrite"
                />
                确认覆盖现有 YAML 文件
              </label>
            ) : null}

            <QueryBindRiskPanel
              risks={queryBindRisks}
              showAcknowledgement={hasQueryBindExposure}
              acknowledgeQueryBindRisk={acknowledgeQueryBindRisk}
              onAcknowledgeChange={setAcknowledgeQueryBindRisk}
            />

            {needsShadowAck ? (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={allowManifestShadow}
                  onChange={(e) => setAllowManifestShadow(e.target.checked)}
                  data-testid="semantic-asset-publish-ack-manifest-shadow"
                />
                确认以 standalone shadow 覆盖与 Schema Manifest 同名的 source 定义。
              </label>
            ) : null}

            {validation?.changedSources && validation.changedSources.length > 0 ? (
              <div className="grid gap-1 text-xs text-fg-muted">
                <strong>变更来源</strong>
                <ul className="list-none p-0" data-testid="semantic-asset-changed-sources">
                  {validation.changedSources.map((c) => (
                    <li key={`${c.connectionId}/${c.sourceName}`}>
                      <code className="notranslate" translate="no">
                        {c.connectionId}/{c.sourceName}
                      </code>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {validation?.diff ? (
              <details className="text-xs">
                <summary className="cursor-pointer text-fg-default">查看变更对比</summary>
                <DiffViewer diff={validation.diff} />
              </details>
            ) : null}

            {blockedView || publishGateMessage ? (
              <div
                className="pl-drawer-error"
                role="alert"
                data-testid="semantic-asset-publish-blocked"
              >
                <strong>发布被阻断</strong>
                <p className="text-xs">
                  {publishGateMessage ??
                    blockedView?.validation.errors[0]?.message ??
                    "请检查上面的错误"}
                </p>
                {publishNextSteps.length > 0 ? (
                  <ul
                    className="list-disc pl-4 text-xs text-fg-muted mt-1"
                    data-testid="semantic-asset-publish-next-steps"
                  >
                    {publishNextSteps.map((step) => (
                      <li key={step} className="notranslate" translate="no">
                        {step}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {pendingConfirmations.length > 0 ? (
                  <p className="text-xs mt-1" data-testid="semantic-asset-publish-pending-confirmations">
                    待确认：{pendingConfirmations.join("、")}
                  </p>
                ) : null}
              </div>
            ) : null}

            {publishingView ? (
              <p className="pl-notice" data-testid="semantic-asset-publish-progress">
                正在通过 staging 门禁并落盘…
              </p>
            ) : null}

            {writeBlocked && writeBlockedReason ? (
              <p
                className="text-xs text-fg-muted"
                data-testid="semantic-asset-publish-write-blocked"
              >
                {writeBlockedReason}
              </p>
            ) : null}

            <div className="pl-drawer-footer">
              <button className="pl-btn pl-btn--ghost" onClick={onClose}>
                取消
              </button>
              <button
                className="pl-btn pl-btn--primary"
                disabled={!canPublish}
                onClick={handleSubmit}
                data-testid="semantic-asset-publish-submit"
                title={writeBlocked ? writeBlockedReason : undefined}
                aria-disabled={!canPublish}
              >
                {publishMutation.isPending ? "发布中…" : "发布并重建索引"}
              </button>
            </div>
          </section>
        ) : (
          <section
            className="pl-drawer-body"
            aria-label="发布结果"
            data-testid="semantic-asset-publish-result"
          >
            {publishedView && publishedView.release.status === "published" ? (
              <div
                className="rounded-md border border-success-strong bg-success-soft p-3 text-sm text-success-strong"
                data-testid="semantic-asset-publish-success"
              >
                ✓ 已发布 {publishedView.release.files.length} 个文件，同步索引完成。
              </div>
            ) : null}
            {reindexingView ? (
              <div
                className="rounded-md border border-warning bg-warning-soft p-3 text-sm text-warning-strong"
                data-testid="semantic-asset-publish-reindexing"
              >
                文件已写入，正在同步索引…请稍候，状态会自动刷新。
              </div>
            ) : null}
            <ReleaseSummary release={(publishedView ?? reindexingView)!.release} />
            <div className="pl-drawer-footer">
              <button
                className="pl-btn pl-btn--ghost"
                onClick={onClose}
                data-testid="semantic-asset-publish-result-close"
              >
                完成并关闭
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
