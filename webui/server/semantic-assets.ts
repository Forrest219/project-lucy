import { managedExecution } from "./semantic-execution-root.js";
import { sourceEditIssue, INCOMPLETE_SCAN } from "./semantic-source-graph.js";
import { assessMultiYaml } from "./context-capacity.js";
import type { MultiYamlCapacityAssessment } from "../shared/context-capacity.js";
// M19 — Semantic Asset Self-Service Publish And Export
//
// Responsibilities (split between this file and `semantic-asset-export.ts`):
//   1. Classify multi-file YAML uploads (schemaManifest / semanticSource).
//   2. Compute target paths strictly server-side; never trust client paths.
//   3. Build a staging project, run `ktx sl validate` as a hard gate, then
//      atomically promote to the formal PVC and kick off async reindex.
//   4. Persist release records to `.ktx-ui/semantic-asset-releases.json` and
//      keep validation snapshots in `.ktx-ui/semantic-asset-snapshots/` so the
//      publish endpoint is stateless and re-runnable.
//
// Hard rules baked into this module (see spec §3.2 / §3.3 / §3.4 / §5):
//   - Staging must never contain `.ktx/secrets/**`.
//   - `ktx sl validate` is the gate; we never touch formal files before it
//     passes for every changed source.
//   - Promote writes to a temp file in the same directory then renames.
//   - Reindex runs after promote but the publish HTTP response must return
//     `accepted: true` + `reindexing` immediately.
//   - Staging directories are removed in `finally`; opportunistic GC removes
//     any directory older than 1 hour.
//   - Dry-Run unified diff uses pure JS (the `diff` library), never `diff`.
//   - Snapshots do NOT retain raw YAML content in the release sidecar; the
//     snapshot sidecar is separate and only used to hand off to publish.

import { beginSharedIndexSwitch } from "./runtime/mcp-process-work.js";
import { createHash, randomUUID } from "node:crypto";
import { gunzipSync, inflateRawSync } from "node:zlib";
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import path from "node:path";
import { parseDocument } from "yaml";
import { createTwoFilesPatch } from "diff";

type YamlDocument = ReturnType<typeof parseDocument>;
import { readProject } from "./project";
import { assertSafeTarget } from "./catalog-assets";
import { findManifestOverlayField, manifestOverlayMessage } from "./semantic-manifest-guard.js";
import {
  PUBLISH_COORDINATOR_LOCK_REL,
  acquirePublishCoordinatorLock,
  formatPublishWindowBusy,
  publishLockOwnedBy,
  readPublishCoordinatorLock,
  releasePublishCoordinatorLock,
  updatePublishCoordinatorLockPayload,
  type PublishLockHolder,
  type PublishWindowPhase
} from "./publish-coordinator.js";
import {
  completeRecoveryJournal,
  createRecoveryJournal,
  isRecoveryRequired,
  markRecoveryEntryApplied,
  markRecoveryJournalActivationPending,
  markRecoveryJournalBlocked,
  markRecoveryJournalFilesSaved,
  restoreRecoveryJournal,
  syncRuntimeMirror,
  syncRuntimeMirrorTargets,
  readRecoveryJournal
} from "./semantic-recovery-journal.js";
import {
  computeSemanticIdempotencyKey,
  type SemanticIdempotencyRecord,
  listLiveIdempotencyReleaseIds,
  readSemanticIdempotencyKey,
  registerSemanticIdempotencyKey,
  SemanticIdempotencyCapacityError,
  SemanticIdempotencyConflictError
} from "./semantic-idempotency.js";
import {
  assetKindForTarget,
  writeSemanticReleaseSnapshot,
  SemanticReleaseSnapshotError
} from "./semantic-release-snapshots.js";
import {
  recomputeSemanticPlanDigest,
  readTargetDigest,
  readSemanticScope,
  resolveSemanticInstanceId
} from "./semantic-scopes.js";
import type { BatchAuthority, BatchConsumptionReceipt, ConsumerIdentity } from "./semantic-batch-handoff.js";
import { computeBatchPlanDigestInput } from "./semantic-batch-service.js";
import { SEMANTIC_BATCH_LIMITS } from "./semantic-limits.js";
import { buildSemanticModelIndex, semanticIdentityKey } from "./semantic-identity.js";
import {
  advancePublishBaseline,
  capturePublishConsumption,
  collectRetainedBlobDigests,
  detectPublishConsumptionDrift,
  listPublishAttempts,
  prunePublishBlobs,
  PublishBaselineConflictError,
  readPublishBaseline,
  writePublishAttempt,
  type PublishAttempt,
  type PublishConsumptionSnapshot
} from "./publish-workbench-state.js";
import {
  collectQueryBindRisks,
  isQueryBindReason,
  queryBindRiskDigest,
  rollupQueryBindRisks,
  type QueryBindRisk
} from "./semantic-query-bind.js";
import {
  runSourceWriteGates,
  SqlServerTableIdentityError,
  type TableIdentityWarning
} from "./semantic-table-name";
import { StarRocksIdentifierQuoteError } from "./starrocks-identifier-scan";
import { runSemanticTableCheck } from "./semantic-checks.js";
import { batchImpactDigest, readBatchImpact } from "./semantic-batch-impact.js";
import type { PublishPendingSnapshot } from "./publish-workbench-state.js";
import { assertReadable, ForbiddenPathError } from "./fs-safe";
import { reindexProject, validateSource, type Issue, type ValidationResult } from "./ktx";
import { reloadCatalog } from "./catalog-reload";
import { isExposureLedgerRelPath } from "./content-mirror.js";
import { migrateLegacyExposureLedgers } from "./exposure-migration.js";
import {
  CALIBER_BINDINGS_DIR_NAME,
  EXPOSURE_DIR_NAME,
  caliberBindingsPath,
  exposurePath,
  isExposurePath,
  resolveContentPaths
} from "./paths";
import { recordConfigChange } from "./admin/audit.js";
import { mapImpactToEvalDomains } from "./eval/domain-mapping.js";
import { enqueuePublishSmoke } from "./eval/publish-smoke.js";
import { isSemanticLayerJunkName } from "./semantic-layer-junk";
import { sanitizeSemanticSourceYaml } from "./semantic-overlay-sanitize";
import {
  computeSemanticExecutionSetsAsync,
  type SemanticExecutionSourceSets,
  type SemanticExecutionFileText
} from "./semantic-execution-defs.js";
import { settleSemanticExecution } from "./semantic-execution-settle.js";
import {
  checkColumnTypeContract,
  evaluatePublishGate,
  validatePublishExemption,
  type PublishExemptionAudit,
  type PublishGateViolation
} from "./publish-gate";
import {
  checkExposureReferenceContract,
  type CandidateState
} from "./proxy/field-exposure-publish.js";
import {
  activateExecutionGenerationStratB,
  alignServingGenerationAfterSharedIndexSuccess,
  armSharedIndexMutationBarrier,
  ledgerRelPath,
  loadServingGeneration,
  markUpstreamIndexAdvanced,
  parseLedgerYaml,
  settleSharedIndexMutationBarrier,
  sourceKey,
  type ActivatedSnapshot
} from "./proxy/field-exposure.js";

// ─── Public types (mirror of `webui/src/lib/types.ts`) ─────────────────────

export type SemanticAssetKind =
  | "schemaManifest"
  | "semanticSource"
  | "wiki"
  | "eval"
  | "caliberBinding"
  /** REQ-030-012 — Source 级字段暴露台账；不参与 KTX 上传。 */
  | "fieldExposure";

export type SemanticAssetWarningCode =
  | "TARGET_EXISTS"
  | "EMPTY_MANIFEST"
  | "TABLE_SCHEMA_MISMATCH"
  | "UNKNOWN_MANIFEST_SHAPE"
  | "PUBLISH_LOCKED"
  | "STRIPPED_MANIFEST_COLUMN_KEYS"
  /** REQ-0246 D1 — 两段名首段命中 knownSchemas 的非阻断 warning。 */
  | "SQLSERVER_AMBIGUOUS_TWO_PART"
  /** P1-91 D2（OQ-5）— semanticSource 的 sourceName 命中既有 Schema Manifest 表键。 */
  | "MANIFEST_SHADOW"
  | "QUERY_BIND_REF_UNKNOWN"
  | "QUERY_BIND_MANIFEST_EXPR"
  | "QUERY_BIND_DIALECT_HINT"
  | "QUERY_BIND_IMPORT_DROPPED"
  | "QUERY_BIND_TABLE_MISSING"
  | "QUERY_BIND_COLUMN_MISSING";

export type SemanticAssetErrorCode =
  | "UNKNOWN_CONNECTION"
  | "SCHEMA_NOT_CONFIGURED"
  | "DUPLICATE_FILENAME"
  | "INVALID_FILENAME"
  | "FILE_TOO_LARGE"
  | "PACKAGE_PARSE_FAILED"
  | "YAML_PARSE_FAILED"
  | "INVALID_MANIFEST"
  | "UNSAFE_SOURCE_NAME"
  | "OVERLAY_MISSING_TABLE"
  | "UNKNOWN_SHAPE"
  | "OVERLAY_FIELD_IN_MANIFEST"
  | "PATH_NOT_ALLOWED"
  | "VALIDATION_SNAPSHOT_NOT_FOUND"
  | "VALIDATION_GATE_FAILED"
  | "SEMANTIC_RELEASE_ID_CONFLICT"
  /**
   * P1-91 D2 — semanticSource 的 sourceName 与 Schema Manifest 表同名：
   * 落盘将整体替换 manifest 定义（standalone shadow），未带 allowManifestShadow 确认时阻断。
   */
  | "OVERLAY_MANIFEST_CONFLICT"
  /** REQ-0126 D4 — query-bind 风险未确认。 */
  | "QUERY_BIND_ACK_REQUIRED"
  /**
   * P1-91 D3 — snapshot 存在但来自普通校验（非维护包），无批量计划可预览。
   */
  | "PLAN_PREVIEW_NOT_AVAILABLE"
  /** Spec 162 §8 / SC-24 — a failing TS/Python contract check. */
  | "CONTRACT_VIOLATION"
  | "admission_stop_failed"
  | "PUBLISH_IN_PROGRESS"
  | "REINDEX_IN_PROGRESS"
  /**
   * Spec `lucy-20261030-publish-workbench-three-column-spec.md` §6 — the
   * confirmation was bound to a content version and the content has moved on.
   * The batch keeps its pending range; the operator must re-check.
   */
  | "PUBLISH_CONTENT_VERSION_CHANGED"
  /**
   * P0-1（O1 §4.1③／§4.1⑦）—— 口径绑定候选校验失败或注册表提交失败。绑定是
   * 整批同步的适用消费者之一：它失败 → 整批不得宣称成功，绑定基线不得推进。
   */
  | "caliber_binding_candidate_failed"
  | "caliber_binding_commit_failed"
  /** Lucy v0.25 / L25-11 §7.1–§7.2 (D3) — an unresolved semantic recovery journal closes publishing and manual reindex. */
  | "semantic_recovery_required"
  /**
   * Lucy v0.25 / L25-11 §7.2 (D14) — the plan digest the confirmation was
   * bound to no longer matches the plan rebuilt from the current disk state.
   */
  | "SEMANTIC_PLAN_DIGEST_MISMATCH"
  /**
   * Lucy v0.25 / L25-11 §7.2 (D15) — the same idempotency key was replayed with
   * a DIFFERENT plan.
   */
  | "SEMANTIC_IDEMPOTENCY_CONFLICT"
  /**
   * Lucy v0.25 / L25-11 §7.2 (D15) — the idempotency key is required for a
   * batch import.
   */
  | "SEMANTIC_IDEMPOTENCY_KEY_REQUIRED"
  /**
   * Lucy v0.25 / L25-11 §7.2 (D15) — the store still holds 500 keys that have
   * not reached 24 hours. The new intent is refused instead of evicting them.
   */
  | "SEMANTIC_IDEMPOTENCY_CAPACITY"
  /** L25-15 — the pre-release snapshot could not be persisted. No formal file was written. */
  | "semantic_snapshot_unavailable"
  /** L25-15 — another content batch is still promoting, reindexing, or waiting on its terminal audit. */
  | "semantic_publish_busy"
  /** REQ-0246 D1 — SQL Server 两段名首段 ∉ knownSchemas（缺 schema 段）。 */
  | "SQLSERVER_SCHEMA_SEGMENT_MISSING"
  /** REQ-0246 D1 — 两段名无法确认首段是否为 schema（fail-closed）。 */
  | "SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE"
  /** REQ-0246 D1 — SQL Server 连接缺少显式 `table:` 物理名。 */
  | "SQLSERVER_PHYSICAL_TABLE_REQUIRED"
  /** REQ-0246 D1 — 单段/四段/临时表/方括号/空段等不支持对象名。 */
  | "SQLSERVER_OBJECT_NAME_INVALID"
  /** REQ-0246 D4 — StarRocks 表达式未闭合反引号。 */
  | "STARROCKS_IDENTIFIER_QUOTE_UNCLOSED";

export type SemanticAssetWarning = {
  code: SemanticAssetWarningCode;
  message: string;
  filePath?: string;
};

export type SemanticAssetError = {
  code: SemanticAssetErrorCode;
  message: string;
  filePath?: string;
  line?: number;
  column?: number;
  /** REQ-0246 — 门禁拒绝时的定向修正建议。 */
  nextSteps?: string[];
};

export type SemanticAssetFilePreview = {
  originalFilename: string;
  kind: SemanticAssetKind;
  targetPath: string;
  exists: boolean;
  sizeBytes: number;
  sha256: string;
  connectionId?: string;
  schema?: string;
  sourceName?: string;
  physicalTable?: string;
  warnings: SemanticAssetWarning[];
};

export type SemanticAssetChangedSource = {
  connectionId: string;
  sourceName: string;
};

export type SemanticAssetValidateRequest = {
  files: Array<{ filename: string; content: string }>;
  packages?: Array<{ filename: string; contentBase64: string }>;
  defaultConnectionId?: string;
  defaultSchema?: string;
};

export type SemanticAssetValidateResponse = {
  valid: boolean;
  validationId: string;
  files: SemanticAssetFilePreview[];
  changedSources: SemanticAssetChangedSource[];
  diff: string;
  warnings: SemanticAssetWarning[];
  errors: SemanticAssetError[];
  /** REQ-0126 — 机器可读 query-bind 风险摘要。 */
  queryBindRisks?: QueryBindRisk[];
  riskDigest?: string;
  /** REQ-0374 — 候选文件容量建议（非阻断）。 */
  capacity?: MultiYamlCapacityAssessment;
};

export type SemanticAssetReleaseStatus =
  | "blocked"
  | "promoting"
  | "promote_failed"
  | "reindexing"
  | "published"
  | "reindex_failed";

export type SemanticAssetReleaseFile = {
  targetPath: string;
  kind: SemanticAssetKind;
  sha256: string;
  overwritten: boolean;
};

export type SemanticAssetValidationRow = {
  connectionId: string;
  sourceName: string;
  ok: boolean;
  exitCode: number;
  stdout?: string;
  stderr?: string;
  issues: Array<{ message: string; filePath?: string; line?: number; column?: number }>;
};

export type SemanticAssetReindexRecord = {
  ok: boolean;
  exitCode: number;
  stdout?: string;
  stderr?: string;
};

export type SemanticAssetReleaseTrigger = "webui_publish" | "webui_manual_reindex" | "webui_restore" | "mcp_publish";

export type SemanticAssetReleaseRecord = {
  id: string;
  createdAt: string;
  actor: string;
  status: SemanticAssetReleaseStatus;
  trigger?: SemanticAssetReleaseTrigger;
  consumption?: BatchConsumptionReceipt;
  /** Failed attempts remain attached to this release after explicit index retry. */
  failedIndexAttempts?: Array<{ attemptId: string; exitCode: number }>;
  connectionIds: string[];
  files: SemanticAssetReleaseFile[];
  changedSources: SemanticAssetChangedSource[];
  diff?: string;
  validation: {
    ok: boolean;
    results: SemanticAssetValidationRow[];
  };
  reindex?: SemanticAssetReindexRecord;
  /**
   * Spec 162 §8 / SC-24 — the TS/Python contract gate decision, including any
   * exemption that was considered and why it did or did not apply.
   */
  contractGate?: {
    violations: PublishGateViolation[];
    /** The exemption that applied, or null when none did. */
    waived: PublishExemptionAudit | null;
    blocking: PublishGateViolation[];
    rejectedReason?: string;
  };
  /**
   * Lucy v0.25 / L25-11 §7.1 (D19) — a recovery obligation is open for this
   * release. `undefined` means "legacy record, unknown", NOT "false".
   */
  recoveryRequired?: boolean;
  /**
   * Lucy v0.25 / L25-11 §7.1 (D19) — whether the activation is CONFIRMED.
   * A legacy `published` record is never upgraded to `confirmed`.
   */
  activationStatus?: "unconfirmed" | "confirmed" | "unknown";
  /** The index attempt that produced the current status (L25-11 §7.2, D20). */
  attemptId?: string;
  /** The plan digest the confirmation was bound to (L25-11 §7.2, D14). */
  planDigest?: string;
  /**
   * P1-91 D2 — 放行落盘后随响应返回的 shadow 警示（同名覆盖已确认时非空），
   * 含删除端点清理指引。
   */
  shadowWarnings?: SemanticAssetWarning[];
  /** REQ-0246 D1 — 发布窗口内复跑门禁产生的非阻断 warning（幂等回放可复现）。 */
  warnings?: SemanticAssetWarning[];
  /** REQ-0126 — 发布时是否已确认 query-bind 风险。 */
  queryBindAcknowledged?: boolean;
  queryBindRiskDigest?: string;
  /** The batch this release came from (L25-11 §5). */
  batchId?: string;
  /** The scope snapshot this release came from (L25-11 §4.2). */
  scopeId?: string;
  /** The client idempotency key that produced this release (L25-11 §7.2, D15). */
  idempotencyKey?: string;
  /** L25-15 — this batch's own pre-write snapshot. Missing means unknown, not "has a snapshot". */
  snapshotId?: string;
  /** L25-15 — set only on a restore batch. The source release is left unchanged. */
  restoreOfReleaseId?: string;
  restoreSourceSnapshotId?: string;
  restorePlanDigest?: string;
  /**
   * L25-15 — the terminal audit has not been re-read yet.
   * Public projections must say 生效待确认 while this is true.
   */
  terminalAuditPending?: boolean;
  /**
   * REQ-0148 — 问数面装载状态，与 activationStatus 并列（不写进 confirmed）。
   * 缺字段的旧记录读作 unknown（对外显示问数面未核验）。
   */
  semanticExecutionStatus?: "unconfirmed" | "confirmed" | "failed" | "unknown";
  /** REQ-0148 — 问数面装载结算的窗口与确认集事实。缺省表示旧记录。 */
  semanticExecution?: {
    revision?: string;
    results?: Record<string,{status:"confirmed"|"retired"|"pending"|"failed";reason?:string}>;

    changedSources: string[];
    describedSources: string[];
    describedTotal: number;
    readbackTruncated?: boolean;
    reloadRequestId?: string;
    windowStartedAt?: string;
    windowFinishedAt?: string;
    lastAttemptAt?: string;
    detail?: string;
  };
  /** L25-15 — force rebuild when the batch's semantic deletion set is non-empty. */
  reindexMode?: "incremental" | "force";
  recoveryJournalId?: string;
  /**
   * L25-15 — the index scope confirmation object of a restore batch.
   *
   * An index retry is independent of the content restore: it confirms the
   * index scope (the files ktx scans, the mirror sync write set and the
   * index mode) without recomputing a content restore plan. The retry is
   * only allowed while this object still matches the current scope.
   */
  restoreIndexScope?: {
    scope: string[];
    /** The restore write set — excluded from the drift list, like the preview. */
    restoreWriteSet: string[];
    mirrorSyncWriteSet: Array<{
      contentRelPath: string;
      contentDigest: string | null;
      siblingDigest: string | null;
    }>;
    reindexMode: "incremental" | "force";
    scopeDigest: string;
  };
  /** REQ-0286 D1 — explicit zero-change generation reconfirmation metadata. */
  reconfirmationMode?: "generation_reconfirmed_no_content_change" | "content_updated";
  summaryMessage?: string;
  previousGeneration?: number;
  newGeneration?: number;
  updatedCount?: number;
  deletedCount?: number;
};

export type SemanticAssetReleasesResponse = {
  records: SemanticAssetReleaseRecord[];
  /** Total matching records before limit/offset (Spec 113). */
  total: number;
};

export type SemanticAssetReleaseListQuery = {
  since?: string;
  until?: string;
  trigger?: SemanticAssetReleaseTrigger;
  reindexStatus?: "success" | "failed" | "running" | "not_run";
  actor?: string;
  limit?: number;
  offset?: number;
  /**
   * Spec `lucy-20261030-publish-workbench-three-column-spec.md` §6 — keep only
   * the batches that carried a BUSINESS change. A plain index maintenance run
   * (no files, no sources, no connections) is not a business batch and must
   * not occupy a slot in the workbench's "最近发布" summary.
   *
   * The filter runs on the SERVER, before the sort and the limit, so a
   * maintenance run never pushes a real batch out of the newest five.
   */
  businessChangesOnly?: boolean;
};

export type SemanticAssetReleaseStatusResponse = {
  release: SemanticAssetReleaseRecord;
};

export type SemanticAssetPublishRequest = {
  validationId: string;
  /**
   * @deprecated Lucy v0.25 / L25-11 §7.2 — the global overwrite boolean is
   * REPLACED by `planDigest`. It is still accepted for a snapshot that has no
   * batch state (a single-file legacy import), but a batch import MUST be
   * confirmed with the plan digest it was previewed with.
   */
  confirmOverwrite?: boolean;
  /**
   * P1-91 D2（OQ-5 已裁）— 显式确认「sourceName 与 Schema Manifest 表同名」的
   * standalone shadow 覆盖。未确认时 publish 返回 409 OVERLAY_MANIFEST_CONFLICT。
   */
  allowManifestShadow?: boolean;
  /** REQ-0126 D4 — 显式确认 validate 阶段报告的 query-bind 风险。 */
  acknowledgeQueryBindRisk?: boolean;
  /**
   * Lucy v0.25 / L25-11 §7.2 (D14) — the digest of the COMPLETE plan the
   * operator confirmed. It covers the candidates, the exact target set, every
   * target's expected digest (or its `absent` marker) and the overwrite set.
   */
  planDigest?: string;
  /**
   * The EXACT overwrite set the confirmation covers (L25-11 §7.2). A changed
   * set invalidates the confirmation.
   */
  overwriteTargets?: string[];
  /**
   * Lucy v0.25 / L25-11 §7.2 (D15) — the client-side idempotency key. The
   * server persists the intent (bound to the plan digest and the release id)
   * BEFORE any formal effect, so a retry after a disconnect returns the same
   * release and never writes twice.
   */
  idempotencyKey?: string;
  /**
   * Spec 162 §8 / SC-24 — time-boxed, audited waiver for a failing TS/Python
   * contract check. It is never a way to switch the gate off: operator,
   * reason and expiry are mandatory and an expiry that has passed waives
   * nothing.
   */
  exemption?: {
    operator: string;
    reason: string;
    expiresAt: string;
    checkIds: string[];
    connectionId?: string;
  };
};

export type SemanticAssetPublishResponse = {
  accepted: boolean;
  release: SemanticAssetReleaseRecord;
  /** REQ-0246 D1 — 本次发布窗口内复跑门禁产生的非阻断 warning。 */
  warnings?: SemanticAssetWarning[];
  /** REQ-0374 — 本次发布候选文件容量建议（非阻断）。 */
  capacity?: MultiYamlCapacityAssessment;
};

// ─── Internal helpers ──────────────────────────────────────────────────────

/**
 * ★ Lucy v0.25 / L25-11 §5 (D6): the import limits are the SHARED definition.
 * The old 50-YAML / 3 MiB pair was a second, divergent vocabulary — the export
 * allowed 200 files / 16 MiB while the import allowed 50 / 3 MiB, so a package
 * Lucy itself produced could not be re-imported.
 */
const MAX_FILE_BYTES = SEMANTIC_BATCH_LIMITS.maxSingleYamlBytes;
const MAX_PACKAGE_BYTES = SEMANTIC_BATCH_LIMITS.maxUnpackedBytes;
const MAX_YAML_ENTRIES = SEMANTIC_BATCH_LIMITS.maxYamlEntries;
const MAX_PACKAGE_DEPTH = 6;
const MAX_RELEASE_RECORDS = 100;
const MAX_SNAPSHOTS = 50;const SIDECAR_RELEASES_REL = ".ktx-ui/semantic-asset-releases.json";
const SNAPSHOTS_DIR_REL = ".ktx-ui/semantic-asset-snapshots";
const STAGING_DIR_REL = ".ktx-ui/staging/semantic-publish";
const PUBLISH_LOCK_REL = PUBLISH_COORDINATOR_LOCK_REL;
const DEFAULT_STAGING_TTL_MS = 60 * 60 * 1000;
/** Holder of the publish window currently owned by this process. */
let publishLockHolder: PublishLockHolder | null = null;
/** Set only when deleting our lock file threw. A live holder must not be released by the next caller. */
let publishLockReleaseFailed = false;
const REDACT_PATTERNS: RegExp[] = [
  /password\s*[:=]\s*\S+/gi,
  /token\s*[:=]\s*\S+/gi,
  /secret\s*[:=]\s*\S+/gi,
  /api[_-]?key\s*[:=]\s*\S+/gi
];

const SAFE_SEGMENT_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const QUALIFIED_TABLE_RE = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;

export class SemanticAssetValidationError extends Error {
  code: SemanticAssetErrorCode;
  statusCode: 400 | 403 | 404 | 409 | 422;
  errors: SemanticAssetError[];
  release?: SemanticAssetReleaseRecord;
  /** P1-91 D2/D8 — 机器可读待确认项与下一步（如 pendingConfirmations／nextSteps）。 */
  data?: Record<string, unknown>;

  constructor(
    code: SemanticAssetErrorCode,
    message: string,
    errors: SemanticAssetError[] = [],
    statusCode: 400 | 403 | 404 | 409 | 422 = 400,
    release?: SemanticAssetReleaseRecord,
    data?: Record<string, unknown>
  ) {
    super(message);
    this.name = "SemanticAssetValidationError";
    this.code = code;
    this.statusCode = statusCode;
    this.errors = errors;
    this.release = release;
    this.data = data;
  }
}

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function pad2(value: number): string {
  return value.toString().padStart(2, "0");
}
function pad3(value: number): string {
  return value.toString().padStart(3, "0");
}

function formatTimestamp(date: Date): string {
  return (
    `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}_` +
    `${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}_${pad3(date.getMilliseconds())}`
  );
}

function newValidationId(): string {
  return `val_${formatTimestamp(new Date())}_${randomUUID().slice(0, 8)}`;
}

function newReleaseId(): string {
  // REQ-0198 §2.8 (B3): isolated test-only candidate releaseId hook (never exposed to user request input).
  if (
    (process.env.NODE_ENV === "test" || process.env.LUCY_WEBUI_TEST_PROFILE === "1") &&
    process.env.LUCY_TEST_FIXED_RELEASE_ID?.trim()
  ) {
    return process.env.LUCY_TEST_FIXED_RELEASE_ID.trim();
  }
  return `rel_${formatTimestamp(new Date())}_${randomUUID().slice(0, 8)}`;
}

function computeReleaseFilesContentDigest(
  files: ReadonlyArray<{ readonly targetPath: string; readonly kind: string; readonly sha256: string }>
): string {
  const canonical = [...files]
    .map((f) => ({ targetPath: f.targetPath, kind: f.kind, sha256: f.sha256 }))
    .sort((a, b) => a.targetPath.localeCompare(b.targetPath));
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

function newManualReindexId(): string {
  return `idx_${formatTimestamp(new Date())}_${randomUUID().slice(0, 8)}`;
}

function sanitizeFilename(raw: string): string {
  return path.basename(raw);
}

function hasYamlExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".yaml") || lower.endsWith(".yml");
}

function hasZipExtension(name: string): boolean {
  return name.toLowerCase().endsWith(".zip");
}

function hasTarGzExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".tar.gz") || lower.endsWith(".tgz");
}

function isSafeSegment(value: string): boolean {
  return SAFE_SEGMENT_RE.test(value);
}

function isValidFilename(name: string): boolean {
  if (!name || name.includes("/") || name.includes("\\")) return false;
  if (name === "." || name === "..") return false;
  // Spec 115: reject AppleDouble / Finder junk masquerading as YAML.
  if (name.startsWith("._") || name === ".DS_Store") return false;
  if (!hasYamlExtension(name)) return false;
  return /^[A-Za-z0-9._-]+$/.test(name);
}

function normalizePackageEntryPath(raw: string): string | null {
  const normalized = raw.replace(/\\/g, "/").replace(/^\.\/+/, "");
  if (!normalized || normalized.startsWith("/") || normalized.includes("\0")) return null;
  const parts = normalized.split("/");
  if (parts.length > MAX_PACKAGE_DEPTH) return null;
  if (parts.some((part) => !part || part === "." || part === "..")) return null;
  return normalized;
}

function packageEntryBasename(raw: string): string | null {
  const normalized = normalizePackageEntryPath(raw);
  if (!normalized) return null;
  return path.posix.basename(normalized);
}

function packageEntryFilename(raw: string): string | null {
  const filename = packageEntryBasename(raw);
  if (!filename) return null;
  return isValidFilename(filename) ? filename : null;
}

/** Spec 115: skip AppleDouble / .DS_Store inside zip/tar instead of failing the package. */
function shouldSkipPackageJunkEntry(raw: string): boolean {
  const filename = packageEntryBasename(raw);
  return filename !== null && isSemanticLayerJunkName(filename);
}

function connectionIdFromFilename(filename: string, fallback?: string): string | null {
  const base = sanitizeFilename(filename).replace(/\.(ya?ml)$/i, "");
  if (isSafeSegment(base)) return base;
  return fallback ?? null;
}

function parseTableRef(table: string): { schema: string; table: string } | null {
  if (typeof table !== "string") return null;
  if (!QUALIFIED_TABLE_RE.test(table)) return null;
  const [schema, tableName] = table.split(".");
  return { schema, table: tableName };
}

/**
 * P1-91 D1（OQ-4 已裁方案 A）— overlay 专用物理表名解析：允许两段（`schema.table`）
 * 或三段（`db.schema.table`，SQL Server／Doris external catalog 形态），段字符集与
 * 既有 QUALIFIED_TABLE_RE 一致；返回值原样保留整串（查询物理表名即该值）。
 * 共享 `parseTableRef` 的两段语义不变（manifest 通道仍走它）。
 */
const OVERLAY_TABLE_SEGMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function parseOverlayTableRef(table: string): { schema: string; physicalTable: string } | null {
  if (typeof table !== "string") return null;
  const segments = table.split(".");
  if (segments.length !== 2 && segments.length !== 3) return null;
  if (!segments.every((segment) => OVERLAY_TABLE_SEGMENT_RE.test(segment))) return null;
  return { schema: segments[0], physicalTable: table };
}

type Classification =
  | {
      ok: true;
      kind: "schemaManifest";
      schema: string;
      tableCount: number;
      sourceNames: string[];
      warnings: SemanticAssetWarning[];
    }
  | {
      ok: true;
      kind: "semanticSource";
      sourceName: string;
      physicalTable: string;
      warnings: SemanticAssetWarning[];
    }
  | {
      ok: true;
      kind: "fieldExposure";
      sourceName: string;
      warnings: SemanticAssetWarning[];
    }
  | {
      ok: false;
      code: SemanticAssetErrorCode;
      message: string;
      line?: number;
      column?: number;
    };

type YamlAstError = { code: string; message: string; line?: number; column?: number };

function parseYamlAst(text: string): { doc: YamlDocument | null; errors: YamlAstError[] } {
  try {
    const doc = parseDocument(text, { prettyErrors: true, keepSourceTokens: false });
    if (doc.errors.length === 0) {
      return { doc, errors: [] };
    }
    const first = doc.errors[0];
    // `prettyErrors: true` exposes `linePos` with absolute 1-based positions.
    const linePos = (first as unknown as { linePos?: Array<{ line: number; col: number }> })?.linePos?.[0];
    return {
      doc: null,
      errors: [
        {
          code: "YAML_PARSE_FAILED",
          message: first?.message ?? "YAML 解析失败",
          line: linePos?.line,
          column: linePos?.col
        }
      ]
    };
  } catch (error) {
    return {
      doc: null,
      errors: [
        {
          code: "YAML_PARSE_FAILED",
          message: error instanceof Error ? error.message : "YAML 解析失败"
        }
      ]
    };
  }
}

function classifyYaml(
  text: string
): Classification {
  const { doc, errors } = parseYamlAst(text);
  if (!doc) {
    const first = errors[0];
    return {
      ok: false,
      code: "YAML_PARSE_FAILED",
      message: first?.message ?? "YAML 解析失败",
      line: first?.line,
      column: first?.column
    };
  }
  const root = doc.toJSON();
  if (!root || typeof root !== "object" || Array.isArray(root)) {
    return { ok: false, code: "INVALID_MANIFEST", message: "YAML 顶层必须是 mapping" };
  }
  const record = root as Record<string, unknown>;

  // Schema manifest: top-level `tables: { ... }`.
  if (record.tables && typeof record.tables === "object" && !Array.isArray(record.tables)) {
    const overlayViolation = findManifestOverlayField(record);
    if (overlayViolation) {
      return {
        ok: false,
        code: "OVERLAY_FIELD_IN_MANIFEST",
        message: manifestOverlayMessage(overlayViolation)
      };
    }
    const tablesRecord = record.tables as Record<string, unknown>;
    const tableNames = Object.keys(tablesRecord);
    if (tableNames.length === 0) {
      return {
        ok: true,
        kind: "schemaManifest",
        schema: "",
        tableCount: 0,
        sourceNames: [],
        warnings: [
          {
            code: "EMPTY_MANIFEST",
            message: "manifest 解析成功但未声明任何表"
          }
        ]
      };
    }
    const unsafe = tableNames.find((name) => !isSafeSegment(name));
    if (unsafe) {
      return {
        ok: false,
        code: "INVALID_MANIFEST",
        message: `manifest source '${unsafe}' 不是安全 source id`
      };
    }
    return {
      ok: true,
      kind: "schemaManifest",
      schema: "",
      tableCount: tableNames.length,
      sourceNames: tableNames,
      warnings: []
    };
  }

  // REQ-030-012 — field exposure ledger: version + source + excluded_columns.
  // Must be recognized before UNKNOWN_SHAPE；该种类不参与 KTX 上传。
  if (
    record.version === 1 &&
    record.source &&
    typeof record.source === "object" &&
    !Array.isArray(record.source) &&
    Array.isArray(record.excluded_columns)
  ) {
    const src = record.source as Record<string, unknown>;
    const sourceName = typeof src.sourceName === "string" ? src.sourceName.trim() : "";
    if (sourceName && isSafeSegment(sourceName)) {
      return {
        ok: true,
        kind: "fieldExposure",
        sourceName,
        warnings: []
      };
    }
  }

  // Semantic source overlay: top-level `name` (and optional `table`).
  if (typeof record.name === "string") {
    const sourceName = record.name.trim();
    if (!isSafeSegment(sourceName)) {
      return {
        ok: false,
        code: "UNSAFE_SOURCE_NAME",
        message: `source name '${sourceName}' 不是安全路径段`
      };
    }
    if (typeof record.table !== "string") {
      return {
        ok: false,
        code: "OVERLAY_MISSING_TABLE",
        message: "overlay 缺少必需的 `table` 字段"
      };
    }
    const ref = parseOverlayTableRef(record.table.trim());
    if (!ref) {
      return {
        ok: false,
        code: "OVERLAY_MISSING_TABLE",
        message: `overlay 缺少合法的 <schema>.<table> 或 <db>.<schema>.<table> 引用（两段或三段）：${record.table}`
      };
    }
    return {
      ok: true,
      kind: "semanticSource",
      sourceName,
      physicalTable: ref.physicalTable,
      warnings: []
    };
  }

  return { ok: false, code: "UNKNOWN_SHAPE", message: "YAML 既不是 schema manifest 也不是 semantic overlay" };
}

function manifestSchemaFromTables(
  text: string,
  defaultSchema?: string
): { schema: string | null; reason?: string } {
  const { doc } = parseYamlAst(text);
  if (!doc) return { schema: null, reason: "YAML 解析失败" };
  const root = doc.toJSON() as Record<string, unknown> | null;
  if (!root) return { schema: null };
  const tables = root.tables;
  if (!tables || typeof tables !== "object" || Array.isArray(tables)) {
    return { schema: null };
  }
  // Pick a representative schema: prefer the one with the most table refs that
  // parse as `<schema>.<table>`.
  const schemas = new Map<string, number>();
  for (const value of Object.values(tables as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const table = (value as Record<string, unknown>).table;
    if (typeof table !== "string") continue;
    const ref = parseTableRef(table.trim());
    if (!ref) continue;
    schemas.set(ref.schema, (schemas.get(ref.schema) ?? 0) + 1);
  }
  if (defaultSchema) {
    // Forced schema: report whichever it is, regardless of content, so the
    // caller can decide whether the connection declares it.
    return { schema: defaultSchema };
  }
  if (schemas.size === 0) {
    return { schema: null, reason: "manifest 中找不到可识别的 <schema>.<table>" };
  }
  const sorted = [...schemas.entries()].sort((a, b) => b[1] - a[1]);
  return { schema: sorted[0]?.[0] ?? null };
}

function buildManifestTargetPath(connectionId: string, schema: string): string {
  return path.posix.join("semantic-layer", connectionId, "_schema", `${schema}.yaml`);
}

function buildOverlayTargetPath(connectionId: string, sourceName: string): string {
  return path.posix.join("semantic-layer", connectionId, `${sourceName}.yaml`);
}

async function readExistingTextOrEmpty(projectRoot: string, relPath: string): Promise<string> {
  // A sibling ledger is never authoritative, even before the first publish.
  const root = isExposurePath(relPath) ? (await resolveContentPaths(projectRoot)).configDir : projectRoot;
  return readFile(path.resolve(root, relPath), "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return "";
    throw err;
  });
}

function buildUnifiedDiff(
  filePath: string,
  oldText: string,
  newText: string
): string {
  if (oldText === newText) return "";
  return createTwoFilesPatch(filePath, filePath, oldText, newText, "current", "proposed", {
    context: 3
  });
}

function redactText(input: string | undefined, maxLen = 4000): string | undefined {
  if (typeof input !== "string") return undefined;
  let out = input;
  for (const re of REDACT_PATTERNS) {
    out = out.replace(re, (match) => {
      const key = match.split(/[:=]/)[0]?.trim() ?? "secret";
      return `${key}: <REDACTED>`;
    });
  }
  if (out.length > maxLen) {
    out = `${out.slice(0, maxLen)}\n...<truncated ${out.length - maxLen} bytes>...`;
  }
  return out;
}

function collectValidationIssues(rows: SemanticAssetValidationRow[]): Array<{
  message: string;
  filePath?: string;
  line?: number;
  column?: number;
}> {
  const issues: Array<{ message: string; filePath?: string; line?: number; column?: number }> = [];
  for (const row of rows) {
    for (const issue of row.issues) {
      issues.push(issue);
    }
  }
  return issues;
}

function addChangedSource(
  list: SemanticAssetChangedSource[],
  seen: Set<string>,
  source: SemanticAssetChangedSource
): void {
  const key = `${source.connectionId}/${source.sourceName}`;
  if (seen.has(key)) return;
  seen.add(key);
  list.push(source);
}

function extractZipYamlFiles(
  filename: string,
  buffer: Buffer
): Array<{ filename: string; content: string }> {
  const files: Array<{ filename: string; content: string }> = [];
  const eocdSig = 0x06054b50;
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65_558); i -= 1) {
    if (buffer.readUInt32LE(i) === eocdSig) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error(`${filename} 不是合法 zip：缺少 central directory`);
  }
  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  let cursor = buffer.readUInt32LE(eocdOffset + 16);

  for (let entryIndex = 0; entryIndex < entryCount; entryIndex += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`${filename} 不是合法 zip：central directory 损坏`);
    }
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const externalAttrs = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const rawName = buffer.slice(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    const unixMode = externalAttrs >>> 16;
    if ((unixMode & 0o170000) === 0o120000) {
      throw new Error(`${filename} 包内包含 symlink：${rawName}`);
    }
    if (rawName.endsWith("/")) continue;
    if (shouldSkipPackageJunkEntry(rawName)) continue;
    const entryName = packageEntryFilename(rawName);
    if (!entryName) {
      throw new Error(`${filename} 包内路径不安全或不是 YAML：${rawName}`);
    }
    if (uncompressedSize > MAX_FILE_BYTES) {
      throw new Error(`${filename} 包内文件超过 ${MAX_FILE_BYTES / 1024} KB：${rawName}`);
    }
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`${filename} 不是合法 zip：local header 损坏`);
    }
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new Error(`${filename} 不是合法 zip：文件数据越界`);
    }
    const compressed = buffer.slice(dataStart, dataEnd);
    let data: Buffer | null;
    try {
      data =
        method === 0
          ? compressed
          : method === 8
            ? inflateRawSync(compressed, { maxOutputLength: MAX_FILE_BYTES + 1 })
            : null;
    } catch (error) {
      throw new Error(
        `${filename} 包内文件解压失败或超过 ${MAX_FILE_BYTES / 1024} KB：${rawName}`,
        { cause: error }
      );
    }
    if (!data) {
      throw new Error(`${filename} 包内文件使用了不支持的压缩方法：${rawName}`);
    }
    if (data.length > MAX_FILE_BYTES) {
      throw new Error(`${filename} 包内文件解压后超过 ${MAX_FILE_BYTES / 1024} KB：${rawName}`);
    }
    const expandedBytes = files.reduce((sum, file) => sum + Buffer.byteLength(file.content, "utf8"), 0) + data.length;
    if (expandedBytes > MAX_PACKAGE_BYTES) {
      throw new Error(`${filename} 解压后超过 ${MAX_PACKAGE_BYTES / 1024 / 1024} MB 上限`);
    }
    files.push({ filename: entryName, content: data.toString("utf8") });
  }
  return files;
}

function extractTarGzYamlFiles(
  filename: string,
  buffer: Buffer
): Array<{ filename: string; content: string }> {
  let tar: Buffer;
  try {
    tar = gunzipSync(buffer, { maxOutputLength: MAX_PACKAGE_BYTES + 1 });
  } catch (error) {
    throw new Error(
      `${filename} 解压失败或超过 ${MAX_PACKAGE_BYTES / 1024 / 1024} MB 上限`,
      { cause: error }
    );
  }
  if (tar.length > MAX_PACKAGE_BYTES) {
    throw new Error(`${filename} 解压后超过 ${MAX_PACKAGE_BYTES / 1024 / 1024} MB 上限`);
  }
  const files: Array<{ filename: string; content: string }> = [];
  for (let cursor = 0; cursor + 512 <= tar.length;) {
    const header = tar.slice(cursor, cursor + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = header.slice(0, 100).toString("utf8").replace(/\0.*$/, "");
    const prefix = header.slice(345, 500).toString("utf8").replace(/\0.*$/, "");
    const rawPath = prefix ? `${prefix}/${name}` : name;
    const sizeText = header.slice(124, 136).toString("utf8").replace(/\0.*$/, "").trim();
    const size = Number.parseInt(sizeText || "0", 8);
    const typeflag = header[156];
    cursor += 512;
    if (!Number.isFinite(size) || size < 0) {
      throw new Error(`${filename} 不是合法 tar.gz：文件大小无效`);
    }
    const padded = Math.ceil(size / 512) * 512;
    if (cursor + padded > tar.length) {
      throw new Error(`${filename} 不是合法 tar.gz：文件数据越界`);
    }
    if (typeflag === 50) {
      throw new Error(`${filename} 包内包含 symlink：${rawPath}`);
    }
    if (typeflag === 0 || typeflag === 48) {
      if (shouldSkipPackageJunkEntry(rawPath)) {
        cursor += padded;
        continue;
      }
      const entryName = packageEntryFilename(rawPath);
      if (!entryName) {
        throw new Error(`${filename} 包内路径不安全或不是 YAML：${rawPath}`);
      }
      if (size > MAX_FILE_BYTES) {
        throw new Error(`${filename} 包内文件超过 ${MAX_FILE_BYTES / 1024} KB：${rawPath}`);
      }
      files.push({
        filename: entryName,
        content: tar.slice(cursor, cursor + size).toString("utf8")
      });
    }
    cursor += padded;
  }
  return files;
}

function expandValidateInput(
  request: SemanticAssetValidateRequest,
  errors: SemanticAssetError[]
): Array<{ filename: string; content: string }> {
  const expanded = [...(Array.isArray(request.files) ? request.files : [])];
  for (const pkg of Array.isArray(request.packages) ? request.packages : []) {
    const filename = typeof pkg.filename === "string" ? sanitizeFilename(pkg.filename) : "";
    if (!filename || (!hasZipExtension(filename) && !hasTarGzExtension(filename))) {
      errors.push({
        code: "PACKAGE_PARSE_FAILED",
        message: `语义包文件名 ${filename || "(empty)"} 非法，仅支持 .zip、.tar.gz、.tgz`,
        filePath: filename
      });
      continue;
    }
    let buffer: Buffer;
    try {
      buffer = Buffer.from(pkg.contentBase64, "base64");
    } catch {
      errors.push({
        code: "PACKAGE_PARSE_FAILED",
        message: `${filename} 不是合法 base64 包内容`,
        filePath: filename
      });
      continue;
    }
    if (buffer.length > MAX_PACKAGE_BYTES) {
      errors.push({
        code: "FILE_TOO_LARGE",
        message: `${filename} 超过 ${MAX_PACKAGE_BYTES / 1024 / 1024} MB 包大小上限`,
        filePath: filename
      });
      continue;
    }
    try {
      const files = hasZipExtension(filename)
        ? extractZipYamlFiles(filename, buffer)
        : extractTarGzYamlFiles(filename, buffer);
      expanded.push(...files);
    } catch (error) {
      errors.push({
        code: "PACKAGE_PARSE_FAILED",
        message: error instanceof Error ? error.message : `${filename} 解析失败`,
        filePath: filename
      });
    }
  }
  return expanded;
}

// ─── Connection / schema lookups ───────────────────────────────────────────

type ConnectionSchemas = {
  id: string;
  schemas: Set<string>;
};

async function readConnectionsWithSchemas(projectRoot: string): Promise<ConnectionSchemas[]> {
  const project = await readProject(projectRoot);
  return project.connections.map((c) => ({ id: c.id, schemas: new Set(c.schemas) }));
}

function findConnection(
  list: ConnectionSchemas[],
  hint: string | undefined,
  filename: string
): ConnectionSchemas | null {
  if (hint && isSafeSegment(hint)) {
    const match = list.find((c) => c.id === hint);
    if (match) return match;
  }
  // Fall back to filename-as-connection only when the filename is a valid
  // connection id. Never use raw client strings.
  const fromFilename = connectionIdFromFilename(filename);
  if (fromFilename) {
    const match = list.find((c) => c.id === fromFilename);
    if (match) return match;
  }
  // If the project has exactly one connection, the analyst almost certainly
  // meant it. This keeps the common case friction-free without exposing any
  // path-arbitration attack surface (the connection is server-chosen, not
  // client-supplied).
  if (list.length === 1) {
    return list[0] ?? null;
  }
  return null;
}

function connectionForSchema(
  list: ConnectionSchemas[],
  schema: string
): ConnectionSchemas | null {
  const matches = list.filter((c) => c.schemas.has(schema));
  if (matches.length === 1) return matches[0] ?? null;
  return null;
}

function connectionForOverlayTable(
  list: ConnectionSchemas[],
  physicalTable: string
): ConnectionSchemas | null {
  const [schema] = physicalTable.split(".");
  if (!schema) return null;
  // P1-91 已知边界（review SUGGEST）：三段名连接推断只取首段；若某部署把 schema
  // 名配在中段（db.schema.table 且连接仅配中段），会落到 UNKNOWN_CONNECTION。
  // validate 的 schema 归属（首段或中段）比此处宽；客户主场景（首段即 schema）不受影响。
  return connectionForSchema(list, schema);
}

/**
 * P1-91 D2 — 扫描某连接全部 Schema Manifest 的 `tables` 顶层键。
 * 只读、轻量（逐文件一次 YAML 解析），供 validate warnings 与 publish 窗口内
 * 双门禁复验共用；解析失败的文件按空集处理（不阻断）。
 */
async function manifestTableNamesForConnection(
  projectRoot: string,
  connectionId: string
): Promise<Set<string>> {
  const names = new Set<string>();
  const paths = await resolveContentPaths(projectRoot);
  const schemaDir = path.join(paths.semanticLayer, connectionId, "_schema");
  let entries;
  try {
    entries = await readdir(schemaDir, { withFileTypes: true });
  } catch (error) {
    // 连接没有 Manifest 目录（ENOENT）＝无同名冲突，属正常；
    // 其他 IO 错误留痕——publish 窗口内 shadow 门禁不得在静默中 fail-open。
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn(`[lucy-semantic] manifest shadow scan failed for ${connectionId}: ${(error as Error).message}`);
    }
    return names;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".yaml")) continue;
    try {
      const text = await readFile(path.join(schemaDir, entry.name), "utf8");
      const root = parseDocument(text).toJSON() as Record<string, unknown> | null;
      const tables = root?.tables;
      if (tables && typeof tables === "object" && !Array.isArray(tables)) {
        for (const key of Object.keys(tables as Record<string, unknown>)) names.add(key);
      }
    } catch {
      // 单个 Manifest 读取/解析失败不阻断冲突检查。
    }
  }
  return names;
}

// ─── Snapshot sidecar (per-validation, used only by publish) ──────────────

/**
 * The batch staging state of a snapshot (Lucy v0.25 / L25-11 §5 / §7.2).
 *
 * It is present only for a maintenance-package import. It carries the facts
 * the publish contract needs to rebuild the COMPLETE plan and to compare it
 * against the confirmation:
 *
 *   - `planDigest` — the digest the overwrite confirmation is bound to. It
 *     covers the candidates, the exact target set and every target's expected
 *     digest. A global boolean cannot express "the target set changed".
 *   - `targetDigests` — the digest each target had when the plan was built
 *     (`null` = the target must still not exist). This is what makes
 *     "absent → created by somebody else" a conflict.
 *   - `overwriteSet` — the EXACT set of targets the confirmation covers.
 */
type SemanticBatchSnapshotState = {
  batchId: string;
  scopeId: string;
  exportId: string;
  instanceId: string;
  actor: string;
  creatorUid?: string;
  candidateDigest: string;
  planDigest: string;
  /** The selected identities — part of the plan digest. */
  refs: Array<{ connectionId: string; schema: string; table: string }>;
  /** The read-only dependency identities — part of the plan digest. */
  dependencies: Array<{ connectionId: string; schema: string; table: string }>;
  targetDigests: Array<{ path: string; digest: string | null }>;
  overwriteSet: string[];
};

type ValidationSnapshot = {
  validationId: string;
  createdAt: string;
  files: Array<{
    originalFilename: string;
    content: string;
    kind: SemanticAssetKind;
    connectionId: string;
    schema?: string;
    sourceName?: string;
    physicalTable?: string;
    targetPath: string;
    sha256: string;
  }>;
  changedSources: SemanticAssetChangedSource[];
  diff: string;
  /** Present only for a maintenance-package import (L25-11 §5). */
  batch?: SemanticBatchSnapshotState;
  /** REQ-0126 — frozen at validate time for publish TOCTOU. */
  queryBindRisks?: QueryBindRisk[];
  riskDigest?: string;
};

function snapshotPath(projectRoot: string, validationId: string): string {
  return path.resolve(projectRoot, SNAPSHOTS_DIR_REL, `${validationId}.json`);
}

async function writeSnapshot(
  projectRoot: string,
  snapshot: ValidationSnapshot
): Promise<void> {
  const dir = path.resolve(projectRoot, SNAPSHOTS_DIR_REL);
  await mkdir(dir, { recursive: true });
  await writeFile(snapshotPath(projectRoot, snapshot.validationId), JSON.stringify(snapshot, null, 2), "utf8");
  // Opportunistically prune the snapshot sidecar to avoid unbounded growth.
  const entries = await readdir(dir).catch(() => [] as string[]);
  const sorted = entries.filter((e) => e.endsWith(".json")).sort();
  const toRemove = sorted.slice(0, Math.max(0, sorted.length - MAX_SNAPSHOTS));
  for (const old of toRemove) {
    await rm(path.join(dir, old), { recursive: true, force: true });
  }
}

async function readSnapshot(
  projectRoot: string,
  validationId: string
): Promise<ValidationSnapshot | null> {
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(validationId)) return null;
  try {
    const text = await readFile(snapshotPath(projectRoot, validationId), "utf8");
    const snapshot = JSON.parse(text) as ValidationSnapshot;
    return snapshot.validationId === validationId ? snapshot : null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function deleteSnapshot(projectRoot: string, validationId: string): Promise<void> {
  await rm(snapshotPath(projectRoot, validationId), { force: true });
}

/**
 * Persist a STAGED batch import so the publish flow can consume it.
 *
 * Lucy v0.25 / L25-11 §5 / §7.2 (D12): the staged candidates live in the
 * controlled staging area until the publish workbench confirms them. Nothing
 * is written to the formal files at this point.
 */
export async function persistSemanticBatchSnapshot(
  projectRoot: string,
  input: {
    validationId: string;
    batchId: string;
    scopeId: string;
    exportId: string;
    instanceId: string;
    actor: string;
    creatorUid?: string;
    candidateDigest: string;
    planDigest: string;
    refs: ReadonlyArray<{ connectionId: string; schema: string; table: string }>;
    dependencies: ReadonlyArray<{ connectionId: string; schema: string; table: string }>;
    targetDigests: ReadonlyArray<{ path: string; digest: string | null }>;
    overwriteSet: readonly string[];
    candidates: ReadonlyArray<{
      targetPath: string;
      content: string;
      identity: { connectionId: string; schema: string; table: string };
    }>;
    changedSources: ReadonlyArray<{ connectionId: string; sourceName: string }>;
    diff: string;
    now?: () => Date;
  }
): Promise<{ queryBindRisks: QueryBindRisk[]; riskDigest: string }> {
  const createdAt = (input.now ?? (() => new Date()))().toISOString();
  const index = await buildSemanticModelIndex(projectRoot);
  const aggregatedRisks: QueryBindRisk[] = [];
  for (const candidate of input.candidates) {
    const check = await runSemanticTableCheck({
      projectRoot,
      index,
      identity: candidate.identity,
      candidateOverlay: candidate.content,
      skipQueryBindL2: true
    });
    aggregatedRisks.push(...collectQueryBindRisks(check.reasons, candidate.identity));
  }
  const rolled = rollupQueryBindRisks(aggregatedRisks);
  const snapshot: ValidationSnapshot = {
    validationId: input.validationId,
    createdAt,
    ...(rolled.queryBindRisks.length > 0
      ? { queryBindRisks: rolled.queryBindRisks, riskDigest: rolled.riskDigest }
      : {}),
    files: input.candidates.map((candidate) => ({
      originalFilename: `${candidate.identity.connectionId}/${candidate.identity.table}.yaml`,
      content: candidate.content,
      kind: "semanticSource" as SemanticAssetKind,
      connectionId: candidate.identity.connectionId,
      schema: candidate.identity.schema,
      sourceName: candidate.identity.table,
      physicalTable: `${candidate.identity.schema}.${candidate.identity.table}`,
      targetPath: candidate.targetPath,
      sha256: sha256(candidate.content)
    })),
    changedSources: [...input.changedSources],
    diff: input.diff,
    batch: {
      batchId: input.batchId,
      scopeId: input.scopeId,
      exportId: input.exportId,
      instanceId: input.instanceId,
      actor: input.actor,
      creatorUid: input.creatorUid,
      candidateDigest: input.candidateDigest,
      planDigest: input.planDigest,
      refs: input.refs.map((ref) => ({ ...ref })),
      dependencies: input.dependencies.map((dependency) => ({ ...dependency })),
      targetDigests: input.targetDigests.map((target) => ({ ...target })),
      overwriteSet: [...input.overwriteSet]
    }
  };
  await writeSnapshot(projectRoot, snapshot);
  return rolled;
}

// ─── Release sidecar (no YAML content) ───────────────────────────────────

type SidecarFile = {
  version: 1;
  records: SemanticAssetReleaseRecord[];
};

function emptySidecar(): SidecarFile {
  return { version: 1, records: [] };
}

function normalizeSidecar(raw: unknown): SidecarFile {
  if (!raw || typeof raw !== "object") return emptySidecar();
  const obj = raw as { version?: unknown; records?: unknown };
  if (!Array.isArray(obj.records)) return emptySidecar();
  const records: SemanticAssetReleaseRecord[] = [];
  for (const item of obj.records) {
    if (item && typeof item === "object") {
      // Backfill the `trigger` field for pre-M32 records so the publish
      // history page can render the trigger column consistently. Missing
      // trigger implies the record came from a publish action; explicit
      // `webui_manual_reindex` is left untouched.
      const obj = item as SemanticAssetReleaseRecord;
      if (obj.trigger === undefined) {
        obj.trigger = "webui_publish";
      }
      records.push(obj);
    }
  }
  return { version: 1, records };
}

async function readSidecar(projectRoot: string): Promise<SidecarFile> {
  try {
    const text = await readFile(path.resolve(projectRoot, SIDECAR_RELEASES_REL), "utf8");
    return normalizeSidecar(JSON.parse(text) as unknown);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return emptySidecar();
    throw err;
  }
}

/**
 * Write the release sidecar ATOMICALLY.
 *
 * The sidecar is read on the idempotent-replay path (readSemanticAssetRelease)
 * while the asynchronous reindex updates it (updateReleaseRecord is a
 * read-modify-write). A plain `writeFile` truncates the file before the new
 * content lands, so a reader that arrives in that window parses a half-written
 * file — `JSON.parse` throws a SyntaxError, which is not a
 * SemanticAssetValidationError and therefore escapes the publish route as an
 * HTTP 500 instead of the replayed release.
 *
 * Writing to a temp file and renaming it makes the swap atomic: a reader sees
 * either the previous file or the new one, never a partial one. This mirrors
 * what the idempotency file already does (semantic-idempotency.ts).
 */
async function writeSidecar(projectRoot: string, sidecar: SidecarFile): Promise<void> {
  const abs = path.resolve(projectRoot, SIDECAR_RELEASES_REL);
  await mkdir(path.dirname(abs), { recursive: true });
  const temp = path.join(path.dirname(abs), `.semantic-asset-releases.tmp-${randomUUID()}`);
  try {
    await writeFile(temp, `${JSON.stringify(sidecar, null, 2)}\n`, "utf8");
    await rename(temp, abs);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function appendReleaseRecord(
  projectRoot: string,
  record: SemanticAssetReleaseRecord
): Promise<void> {
  const current = await readSidecar(projectRoot);
  const combined = [...current.records.filter((item) => item.id !== record.id), record];
  let protectedIds = new Set<string>();
  try {
    protectedIds = await listLiveIdempotencyReleaseIds(projectRoot);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `[lucy-semantic] idempotency retention could not be read; release truncation is skipped. ${message}`
    );
    await writeSidecar(projectRoot, { version: 1, records: combined });
    return;
  }
  // REQ-0225 P1 — the publish authority fails closed with `release_missing` when
  // the release the baseline points to is gone, and Manifest uploads append
  // records without advancing the baseline. Keep that one release regardless
  // of age. An unreadable baseline skips truncation rather than risk evicting it.
  try {
    const baselineReleaseId = (await readPublishBaseline(projectRoot))?.releaseId;
    if (baselineReleaseId) protectedIds = new Set([...protectedIds, baselineReleaseId]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `[lucy-semantic] publish baseline could not be read; release truncation is skipped. ${message}`
    );
    await writeSidecar(projectRoot, { version: 1, records: combined });
    return;
  }
  const visible = combined.slice(-MAX_RELEASE_RECORDS);
  const visibleIds = new Set(visible.map((item) => item.id));
  const protectedExtras = combined.filter(
    (item) => !visibleIds.has(item.id) && protectedIds.has(item.id)
  );
  await writeSidecar(projectRoot, { version: 1, records: [...protectedExtras, ...visible] });
}

export async function updateReleaseRecord(
  projectRoot: string,
  releaseId: string,
  patch: Partial<SemanticAssetReleaseRecord>
): Promise<SemanticAssetReleaseRecord | null> {
  const current = await readSidecar(projectRoot);
  let updated: SemanticAssetReleaseRecord | null = null;
  const records = current.records.map((record) => {
    if (record.id !== releaseId) return record;
    updated = { ...record, ...patch };
    return updated;
  });
  if (!updated) return null;
  await writeSidecar(projectRoot, { version: 1, records });
  return updated;
}

export async function assertNoUnsettledContentRelease(
  projectRoot: string,
  exceptReleaseId?: string
): Promise<void> {
  const sidecar = await readSidecar(projectRoot);
  const blocking = sidecar.records.find((record) => {
    if (exceptReleaseId && record.id === exceptReleaseId) return false;
    if (record.terminalAuditPending === true) return true;
    return record.status === "promoting" || record.status === "reindexing";
  });
  if (!blocking) return;
  throw new SemanticAssetValidationError(
    "semantic_publish_busy",
    "已有批次处于写入中、重建索引或生效待确认，完成前不能开始下一次内容写入。",
    [],
    409
  );
}

export async function openPromotingContentRelease(input: {
  projectRoot: string;
  actor: string;
  trigger?: SemanticAssetReleaseTrigger;
  targets: Array<{
    targetPath: string;
    expectedNewDigest: string | null;
    identity?: { connectionId: string; schema: string; table: string };
    assetKind?: "overlay" | "manifest";
  }>;
  restoreOfReleaseId?: string;
  restoreSourceSnapshotId?: string;
  restorePlanDigest?: string;
  idempotencyKey?: string;
}): Promise<{ releaseId: string; snapshotId: string; attemptId: string }> {
  const releaseId = newReleaseId();
  const attemptId = `att_${randomUUID()}`;
  const connectionIds = Array.from(
    new Set(
      input.targets
        .map((target) => target.identity?.connectionId)
        .filter((value): value is string => Boolean(value))
    )
  );
  const record: SemanticAssetReleaseRecord = {
    id: releaseId,
    createdAt: new Date().toISOString(),
    actor: input.actor,
    status: "promoting",
    trigger: input.trigger ?? "webui_publish",
    connectionIds,
    files: input.targets.map((target) => ({
      targetPath: target.targetPath,
      kind: (target.assetKind ?? assetKindForTarget(target.targetPath)) === "manifest"
        ? "schemaManifest"
        : "semanticSource",
      sha256: target.expectedNewDigest ?? "",
      overwritten: false
    })),
    changedSources: [],
    validation: { ok: true, results: [] },
    recoveryRequired: false,
    activationStatus: "unconfirmed",
    attemptId,
    ...(input.restoreOfReleaseId ? { restoreOfReleaseId: input.restoreOfReleaseId } : {}),
    ...(input.restoreSourceSnapshotId ? { restoreSourceSnapshotId: input.restoreSourceSnapshotId } : {}),
    ...(input.restorePlanDigest ? { restorePlanDigest: input.restorePlanDigest } : {}),
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {})
  };
  await appendReleaseRecord(input.projectRoot, record);
  try {
    const written = await writeSemanticReleaseSnapshot({
      projectRoot: input.projectRoot,
      releaseId,
      actor: input.actor,
      entries: input.targets.map((target, order) => ({
        order,
        targetPath: target.targetPath,
        assetKind: target.assetKind ?? assetKindForTarget(target.targetPath),
        ...(target.identity ? { identity: target.identity } : {}),
        expectedNewDigest: target.expectedNewDigest
      }))
    });
    const linked = await updateReleaseRecord(input.projectRoot, releaseId, {
      snapshotId: written.snapshotId
    });
    if (!linked?.snapshotId) {
      throw new SemanticReleaseSnapshotError(
        "semantic_snapshot_unavailable",
        "snapshotId 未能写入发布记录。"
      );
    }
    return { releaseId, snapshotId: written.snapshotId, attemptId };
  } catch (error) {
    await updateReleaseRecord(input.projectRoot, releaseId, {
      status: "promote_failed",
      activationStatus: "unconfirmed",
      recoveryRequired: false
    }).catch(() => undefined);
    throw error;
  }
}

/**
 * L25-15 — close a content batch that has no index step.
 *
 * The single-table save, the single-table YAML import, the manifest upload
 * and the semantic file deletions write the content root and then sync the
 * ktx sibling view. The daemon reads the semantic layer per request, so
 * there is no index command for these paths — the activation is the mirror
 * sync.
 *
 * The release still has to reach a terminal state. A record left at
 * `promoting` blocks every later content write, and the startup settlement
 * would only see it as a batch that needs manual repair.
 *
 * The order is the one of Spec §8.1: terminal audit, then the release
 * terminal state together with the pending flag, then the audit check that
 * clears it, then the recovery journal.
 */
export async function finalizeContentRelease(
  projectRoot: string,
  input: {
    releaseId: string;
    actor: string;
    attemptId: string;
    journalId?: string;
    changeType: string;
    source: string;
    targetId?: string;
    operation: string;
    newSummary?: Record<string, unknown>;
    diff?: string;
    /**
     * REQ-0264 — 调用方自有单一审计归口（如 MCP 控制面 `ops-audit.ts`）时跳过本终态
     * `config_change_log` 行，杜绝双写/重复来源。缺省 false（保持既有 REST 行为）。
     */
    skipAudit?: boolean;
  }
): Promise<SemanticAssetReleaseRecord | null> {
  if (input.skipAudit !== true) {
    await recordConfigChange({
      filePath: "semantic-layer/",
      changeType: input.changeType,
      assetKind: "publish",
      actor: input.actor,
      actorType: "ui_admin",
      source: input.source,
      targetId: input.targetId,
      operation: input.operation,
      idempotencyKey: semanticTerminalAuditKey(input.releaseId, input.attemptId),
      oldSummary: { releaseId: input.releaseId, attemptId: input.attemptId },
      newSummary: {
        releaseId: input.releaseId,
        attemptId: input.attemptId,
        activationStatus: "confirmed",
        ...(input.newSummary ?? {})
      },
      ...(input.diff ? { diff: input.diff } : {})
    });
  }
  const terminal = await updateReleaseRecord(projectRoot, input.releaseId, {
    status: "published",
    activationStatus: "confirmed",
    recoveryRequired: false,
    terminalAuditPending: true,
    attemptId: input.attemptId
  });
  await updateReleaseRecord(projectRoot, input.releaseId, { terminalAuditPending: false });
  if (input.journalId) {
    await completeRecoveryJournal(projectRoot, input.journalId);
  }
  return terminal;
}

/**
 * L25-15 — the successful end of a content batch that has no index step.
 *
 * The mirror sync is part of the activation here: the ktx daemon reads the
 * sibling view, so a content write is only in effect once the sibling view
 * agrees with the content root.
 */
export async function closeContentBatch(
  projectRoot: string,
  input: {
    releaseId: string;
    attemptId: string;
    actor: string;
    journalId: string;
    changeType: string;
    source: string;
    targetId?: string;
    operation: string;
    newSummary?: Record<string, unknown>;
    diff?: string;
    skipAudit?: boolean;
  }
): Promise<void> {
  // Activate this batch's targets only. A full-tree upsert would fail closed on
  // unrelated sibling permission drift (e.g. host-uid scale wiki fixtures).
  const journal = await readRecoveryJournal(projectRoot, input.journalId);
  const relPaths = (journal?.entries ?? [])
    .filter((entry) => (entry.surface ?? "content_root") === "content_root")
    .map((entry) => entry.targetPath)
    .filter((targetPath): targetPath is string => typeof targetPath === "string" && targetPath.length > 0);
  if (
    input.targetId
    && !relPaths.includes(input.targetId)
    && /^(semantic-layer|wiki|evals|skills)\//.test(input.targetId)
  ) {
    relPaths.push(input.targetId);
  }
  await syncRuntimeMirrorTargets(projectRoot, relPaths);
  await finalizeContentRelease(projectRoot, input);
}

/**
 * L25-15 — the failed end of a content batch.
 *
 * The journal is rolled back by the actual bytes and the release is settled
 * as `promote_failed`. `recoveryRequired` stays true when the rollback could
 * not be proven, so publishing stays closed until a human checks it.
 */
export async function failContentBatch(
  projectRoot: string,
  input: { releaseId: string; journalId: string; keepLandedWrites?: boolean }
): Promise<void> {
  let rollbackProven = true;
  try {
    const restored = await restoreRecoveryJournal(projectRoot, input.journalId, {
      keepLandedWrites: input.keepLandedWrites === true
    });
    if (!restored || restored.recoveryRequired) rollbackProven = false;
  } catch {
    rollbackProven = false;
  }
  await updateReleaseRecord(projectRoot, input.releaseId, {
    status: "promote_failed",
    activationStatus: "unconfirmed",
    recoveryRequired: !rollbackProven
  }).catch(() => undefined);
}

function matchesReleaseQuery(
  record: SemanticAssetReleaseRecord,
  query: SemanticAssetReleaseListQuery | undefined
): boolean {
  if (!query) return true;
  if (query.businessChangesOnly && !hasBusinessChanges(record)) return false;
  if (query.since && record.createdAt < query.since) return false;
  if (query.until && record.createdAt > query.until) return false;
  if (query.trigger) {
    const trigger =
      record.trigger === "webui_manual_reindex" ||
      record.trigger === "webui_publish" ||
      record.trigger === "mcp_publish" ||
      record.trigger === "webui_restore"
        ? record.trigger
        : "webui_publish";
    if (trigger !== query.trigger) return false;
  }
  if (query.reindexStatus) {
    let status: SemanticAssetReleaseListQuery["reindexStatus"];
    if (record.status === "reindexing") status = "running";
    else if (record.reindex) status = record.reindex.ok ? "success" : "failed";
    else status = "not_run";
    if (status !== query.reindexStatus) return false;
  }
  if (query.actor) {
    const needle = query.actor.trim().toLowerCase();
    if (!needle) return true;
    const hay = (record.actor || "").toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  return true;
}

/**
 * Does this release carry a business change?
 *
 * A plain index maintenance run has no files, no changed sources and no
 * connections. It is a real operation, but it is not a business batch.
 */
export function hasBusinessChanges(record: SemanticAssetReleaseRecord): boolean {
  return (
    (record.files?.length ?? 0) > 0 ||
    (record.changedSources?.length ?? 0) > 0 ||
    (record.connectionIds?.length ?? 0) > 0
  );
}

export async function readSemanticAssetReleases(
  projectRoot: string,
  query?: SemanticAssetReleaseListQuery
): Promise<SemanticAssetReleasesResponse> {
  const sidecar = await readSidecar(projectRoot);
  if (query?.businessChangesOnly) {
    // The business filter runs BEFORE the sort and the limit. Filtering after
    // the limit would let a maintenance run push a real batch out of the
    // newest five — the summary would then show the wrong batches.
    const filtered = sidecar.records.filter((record) => matchesReleaseQuery(record, query));
    const sorted = [...filtered].sort(sortRecordsByCreatedAtDesc).slice(0, MAX_RELEASE_RECORDS);
    const total = sorted.length;
    const offset = query.offset != null && Number.isFinite(query.offset) ? Math.max(0, query.offset) : 0;
    const hasLimit = query.limit != null && Number.isFinite(query.limit);
    const limit = hasLimit ? Math.max(0, query.limit!) : undefined;
    const page = limit === undefined ? sorted : sorted.slice(offset, offset + limit);
    return { records: page, total };
  }
  // Original pipeline, unchanged: cap the sidecar, then filter, then paginate.
  const records = [...sidecar.records].sort(sortRecordsByCreatedAtDesc).slice(0, MAX_RELEASE_RECORDS);
  const filtered = records.filter((record) => matchesReleaseQuery(record, query));
  const total = filtered.length;
  const offset = query?.offset != null && Number.isFinite(query.offset) ? Math.max(0, query.offset) : 0;
  const hasLimit = query?.limit != null && Number.isFinite(query.limit);
  const limit = hasLimit ? Math.max(0, query!.limit!) : undefined;
  const page = limit === undefined ? filtered : filtered.slice(offset, offset + limit);
  return { records: page, total };
}

/**
 * Sort comparator for release history: newest `createdAt` first, falling back
 * to lexicographic `id` ordering when timestamps tie. The id tiebreaker
 * keeps the order deterministic so the audit page never re-shuffles rows
 * for releases written in the same millisecond (e.g. by parallel test
 * workers). The order is part of the public contract — the spec example
 * in §7.2 shows the latest record at the top of the table.
 */
export function sortRecordsByCreatedAtDesc(
  a: SemanticAssetReleaseRecord,
  b: SemanticAssetReleaseRecord
): number {
  if (a.createdAt < b.createdAt) return 1;
  if (a.createdAt > b.createdAt) return -1;
  if (a.id < b.id) return 1;
  if (a.id > b.id) return -1;
  return 0;
}

export async function readAllSemanticAssetReleaseRecords(
  projectRoot: string
): Promise<SemanticAssetReleaseRecord[]> {
  const sidecar = await readSidecar(projectRoot);
  return sidecar.records;
}

/**
 * L25-15 — the terminal audit identity of one attempt.
 *
 * Spec v0.11 §8.1 makes `releaseId + attemptId + "terminal"` the unique key of
 * a terminal audit. The audit store refuses a duplicate `idempotency_key`, so
 * a startup replay that re-appends the same terminal audit is a no-op rather
 * than a second success record.
 */
export function semanticTerminalAuditKey(releaseId: string, attemptId: string): string {
  return `${releaseId}:${attemptId}:terminal`;
}

export async function readSemanticAssetRelease(
  projectRoot: string,
  releaseId: string
): Promise<SemanticAssetReleaseRecord | null> {
  const sidecar = await readSidecar(projectRoot);
  return sidecar.records.find((r) => r.id === releaseId) ?? null;
}

export type ManualReindexInput = {
  actor?: string;
  force: boolean;
  reindex: SemanticAssetReindexRecord;
  startedAt?: string;
  files?: SemanticAssetReleaseFile[];
  changedSources?: SemanticAssetChangedSource[];
  connectionIds?: string[];
};

const PENDING_REVIEW_PREFIXES = ["semantic-layer/", "wiki/", "evals/", "skills/", "caliber-bindings/", `${EXPOSURE_DIR_NAME}/`] as const;

function isPendingReviewPath(filePath: string): boolean {
  if (!filePath || filePath.includes("\0")) return false;
  if (isExposureLedgerRelPath(filePath)) return isExposurePath(filePath);
  const parts = filePath.split("/");
  if (parts.includes("..") || parts.includes("")) return false;
  return PENDING_REVIEW_PREFIXES.some((prefix) => filePath.startsWith(prefix));
}

function kindForPendingPath(filePath: string): SemanticAssetKind {
  if (filePath.startsWith("wiki/")) return "wiki";
  if (filePath.startsWith("evals/")) return "eval";
  // P0-1 —— 口径绑定是独立的一等发布种类，发布记录里必须有自己的 kind。
  if (filePath.startsWith(`${CALIBER_BINDINGS_DIR_NAME}/`)) return "caliberBinding";
  // P1-26（REQ-030-047 D1／D3）—— 字段暴露台账权威目录为 exposure/<conn>/<source>.yaml。
  if (isExposurePath(filePath)) return "fieldExposure";
  if (filePath.includes("/_schema/")) return "schemaManifest";
  return "semanticSource";
}

function absoluteContentFile(
  paths: Awaited<ReturnType<typeof resolveContentPaths>>,
  rel: string
): string | null {
  const roots: Array<[string, string]> = [
    ["semantic-layer/", paths.semanticLayer],
    ["wiki/", paths.wiki],
    ["evals/", paths.evals],
    ["skills/", paths.skills],
    [`${CALIBER_BINDINGS_DIR_NAME}/`, caliberBindingsPath(paths)],
    [`${EXPOSURE_DIR_NAME}/`, exposurePath(paths)]
  ];
  for (const [prefix, root] of roots) {
    if (!rel.startsWith(prefix)) continue;
    return path.join(root, rel.slice(prefix.length));
  }
  return null;
}

/**
 * Snapshot the workbench's pending semantic files into a release record.
 * Index sync does not promote a new upload. `changedSources` names overlays
 * that still exist in the content root. Paths whose files are already gone
 * stay on `files` with an empty digest so history can show them as deleted.
 */
export async function describePendingReleaseAssets(
  projectRoot: string,
  pending: {
    filePaths: string[];
    sources: Array<{ conn: string; schema: string; table: string }>;
  }
): Promise<{
  files: SemanticAssetReleaseFile[];
  changedSources: SemanticAssetChangedSource[];
  connectionIds: string[];
}> {
  const paths = await resolveContentPaths(projectRoot);
  const seen = new Set<string>();
  const files: SemanticAssetReleaseFile[] = [];
  for (const raw of pending.filePaths) {
    const filePath = raw.split("\\").join("/");
    if (!isPendingReviewPath(filePath) || seen.has(filePath)) continue;
    seen.add(filePath);
    const abs = absoluteContentFile(paths, filePath);
    let digest = "";
    let overwritten = false;
    if (abs) {
      try {
        digest = sha256(await readFile(abs, "utf8"));
        overwritten = true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      }
    }
    files.push({
      targetPath: filePath,
      kind: kindForPendingPath(filePath),
      sha256: digest,
      overwritten
    });
  }

  const changedSources: SemanticAssetChangedSource[] = [];
  const sourceKeys = new Set<string>();
  function addSource(connectionId: string, sourceName: string) {
    if (!connectionId || !sourceName) return;
    const key = `${connectionId}/${sourceName}`;
    if (sourceKeys.has(key)) return;
    sourceKeys.add(key);
    changedSources.push({ connectionId, sourceName });
  }
  // Only overlays that were readable in the content root count as written
  // sources. A pending path with an empty digest is a deletion (the file is
  // already gone) and must not be listed beside the upload.
  for (const file of files) {
    if (file.kind !== "semanticSource" || !file.sha256) continue;
    const match = /^semantic-layer\/([^/]+)\/([^/]+)\.yaml$/.exec(file.targetPath);
    if (!match || file.targetPath.includes("/_schema/")) continue;
    addSource(match[1], match[2]);
  }

  const connectionIds = Array.from(
    new Set([
      ...changedSources.map((source) => source.connectionId),
      ...files.flatMap((file) => {
        const match = /^(?:semantic-layer|exposure)\/([^/]+)\//.exec(file.targetPath);
        return match ? [match[1]] : [];
      })
    ])
  );
  return { files, changedSources, connectionIds };
}

export async function recordManualReindex(
  projectRoot: string,
  input: ManualReindexInput
): Promise<SemanticAssetReleaseRecord> {
  // Lucy v0.25 / L25-11 §7.1–§7.2 (D3): while a semantic recovery journal is
  // unresolved, a manual reindex must fail closed — reindexing would re-derive
  // an index state from targets whose write outcome is still unknown.
  if (await isRecoveryRequired(projectRoot)) {
    throw new SemanticAssetValidationError(
      "semantic_recovery_required",
      "A previous semantic write left an unresolved recovery journal; manual reindex is closed until it is resolved.",
      [],
      409
    );
  }
  const createdAt = input.startedAt ?? new Date().toISOString();
  const ok = input.reindex.ok;
  const changedSources = input.changedSources ?? [];
  const record: SemanticAssetReleaseRecord = {
    id: newManualReindexId(),
    createdAt,
    actor: input.actor ?? "local-admin",
    status: ok ? "published" : "reindex_failed",
    trigger: "webui_manual_reindex",
    connectionIds:
      input.connectionIds ?? Array.from(new Set(changedSources.map((source) => source.connectionId))),
    files: input.files ?? [],
    changedSources,
    validation: { ok: true, results: [] },
    reindex: {
      ok: input.reindex.ok,
      exitCode: input.reindex.exitCode,
      stdout: redactText(input.reindex.stdout),
      stderr: redactText(input.reindex.stderr)
    }
  };
  // Reuse the same sidecar that backs the publish history so the
  // `发布记录` page renders manual reindex entries alongside publish batches
  // without introducing a second sidecar.
  await appendReleaseRecord(projectRoot, record);
  void input.force; // `force` is preserved in stdout/exit code, not as a sidecar field.
  return record;
}

// ─── Publish workbench consumption evidence ────────────────────────────────
//
// Spec `lucy-20261030-publish-workbench-three-column-spec.md` §5.3.
//
// The workbench's pending list is the difference between the current author
// content and the last content version with PROVEN sync evidence. To advance
// that baseline honestly, the publish path must know two things:
//
//   1. which content version was handed to the index, and
//   2. that the index did not silently consume a different one.
//
// (1) is answered by capturing the content BEFORE the index reads it. (2) is
// answered by comparing the capture with the content afterwards: any drift
// means the index may have consumed a version nobody confirmed.
//
// Both halves run INSIDE the publish window that already exists. No new lock
// is introduced and the coordinator's lock lifecycle is untouched.
//
// Neither function throws. A failure to record evidence must never fail a
// publish that already succeeded — it only means the baseline does not move,
// so the content stays pending and the operator sees it again.

export interface PublishConsumptionEvidenceResult {
  advanced: boolean;
  drift: Array<{ logicalPath: string; reason: string }>;
  reason?: string;
}

/**
 * Capture the content version that is about to be consumed and persist the
 * attempt BEFORE the index runs.
 *
 * A crash after this point leaves a `prepared` attempt that the startup
 * reconciliation can finish.
 */
export async function beginPublishConsumptionEvidence(
  projectRoot: string,
  attemptId: string,
  releaseId: string
): Promise<PublishConsumptionSnapshot | null> {
  try {
    const capture = await capturePublishConsumption(projectRoot);
    const attempt: PublishAttempt = {
      version: 1,
      attemptId,
      startedAt: capture.capturedAt,
      status: "prepared",
      expectedBaselineGeneration: capture.baselineGeneration,
      consumedDigest: capture.digest,
      consumedFiles: capture.files,
      releaseId
    };
    await writePublishAttempt(projectRoot, attempt);
    return capture;
  } catch (error) {
    // The evidence could not be captured. The publish still runs; the baseline
    // simply does not move, so the content stays pending.
    console.error(
      `[lucy-semantic] 发布消费快照采集失败，本次不推进生效基线：${error instanceof Error ? error.message : String(error)}`
    );
    return null;
  }
}

/**
 * Commit the consumption evidence: detect drift, then advance the baseline.
 *
 * The baseline moves only when the index succeeded, the terminal evidence is
 * durable, and the consumed content still matches the confirmation.
 */
export async function commitPublishConsumptionEvidence(
  projectRoot: string,
  attemptId: string,
  releaseId: string,
  capture: PublishConsumptionSnapshot | null
): Promise<PublishConsumptionEvidenceResult> {
  if (!capture) {
    return { advanced: false, drift: [], reason: "未采集到消费快照，本次不推进生效基线。" };
  }
  const base: PublishAttempt = {
    version: 1,
    attemptId,
    startedAt: capture.capturedAt,
    status: "prepared",
    expectedBaselineGeneration: capture.baselineGeneration,
    consumedDigest: capture.digest,
    consumedFiles: capture.files,
    releaseId
  };
  try {
    const drift = await detectPublishConsumptionDrift(projectRoot, capture);
    if (drift.length > 0) {
      await writePublishAttempt(projectRoot, {
        ...base,
        status: "uncertain",
        finishedAt: new Date().toISOString(),
        drift,
        failureReason: "索引期间内容发生变化，本次同步未推进生效基线，待重新核对。"
      });
      return { advanced: false, drift };
    }

    if (managedExecution()) {
      const {stageExecutionChange}=await import("./semantic-execution-proof.js");
      await stageExecutionChange(projectRoot,releaseId,capture);
    }
    await advancePublishBaseline(projectRoot, {
      expectedGeneration: capture.baselineGeneration,
      files: capture.files,
      releaseId,
      attemptId
    });
    await writePublishAttempt(projectRoot, {
      ...base,
      status: "committed",
      finishedAt: new Date().toISOString()
    });
    await prunePublishBlobs(projectRoot, await collectRetainedBlobDigests(projectRoot)).catch(
      () => undefined
    );
    return { advanced: true, drift: [] };
  } catch (error) {
    const reason =
      error instanceof PublishBaselineConflictError
        ? "生效基线代次已被其它发布推进，本次未覆盖新证据。"
        : error instanceof Error
          ? error.message
          : String(error);
    await writePublishAttempt(projectRoot, {
      ...base,
      status: "uncertain",
      finishedAt: new Date().toISOString(),
      failureReason: reason
    }).catch(() => undefined);
    return { advanced: false, drift: [], reason };
  }
}

/**
 * Startup reconciliation for attempts that were prepared but never finished.
 *
 * An attempt is completed only when the terminal evidence proves the index
 * succeeded AND the consumed content still matches what is on disk. Missing
 * evidence keeps the old baseline and marks the attempt as uncertain — the
 * reconciliation never rebuilds the index, never rolls content back, and never
 * writes a success that was not proven.
 */
export async function reconcilePublishWorkbenchAttempts(
  projectRoot: string
): Promise<{ committed: string[]; uncertain: string[] }> {
  const committed: string[] = [];
  const uncertain: string[] = [];
  const attempts = await listPublishAttempts(projectRoot);

  for (const attempt of attempts) {
    if (attempt.status !== "prepared") continue;
    const finish = async (status: "committed" | "uncertain", reason?: string): Promise<void> => {
      await writePublishAttempt(projectRoot, {
        ...attempt,
        status,
        finishedAt: new Date().toISOString(),
        ...(reason ? { failureReason: reason } : {})
      }).catch(() => undefined);
    };

    if (!attempt.releaseId) {
      await finish("uncertain", "缺少发布终态记录，无法证明内容已生效。");
      uncertain.push(attempt.attemptId);
      continue;
    }
    const release = await readSemanticAssetRelease(projectRoot, attempt.releaseId);
    const indexProven = release?.status === "published" && release.reindex?.ok === true;
    if (!indexProven) {
      await finish("uncertain", "发布终态未证明索引成功，未补写生效基线。");
      uncertain.push(attempt.attemptId);
      continue;
    }

    const baseline = await readPublishBaseline(projectRoot);
    const currentGeneration = baseline?.generation ?? 0;
    if (currentGeneration !== attempt.expectedBaselineGeneration) {
      await finish("uncertain", "生效基线代次已变化，未覆盖更新的证据。");
      uncertain.push(attempt.attemptId);
      continue;
    }

    // The consumed content must still be the content on disk. If it moved,
    // the index may have consumed a version nobody confirmed.
    const capture: PublishConsumptionSnapshot = {
      capturedAt: attempt.startedAt,
      files: attempt.consumedFiles ?? {},
      digest: attempt.consumedDigest,
      baselineGeneration: attempt.expectedBaselineGeneration,
      pendingDigest: ""
    };
    const drift = await detectPublishConsumptionDrift(projectRoot, capture);
    if (drift.length > 0) {
      await finish("uncertain", "消费快照与当前内容不一致，未补写生效基线。");
      uncertain.push(attempt.attemptId);
      continue;
    }

    try {
      await advancePublishBaseline(projectRoot, {
        expectedGeneration: attempt.expectedBaselineGeneration,
        files: attempt.consumedFiles ?? {},
        releaseId: attempt.releaseId,
        attemptId: attempt.attemptId
      });
      await finish("committed");
      committed.push(attempt.attemptId);
    } catch (error) {
      await finish(
        "uncertain",
        error instanceof Error ? error.message : "生效基线补齐失败，未补写成功。"
      );
      uncertain.push(attempt.attemptId);
    }
  }

  return { committed, uncertain };
}

// ─── Publish lock (single-process MVP) ────────────────────────────────────
//
// Lucy v0.25 (L25-11 D4) — the publish lock is now the shared publish coordinator's
// lock, so the batch import, the single-table save, the manifest upload, the manual
// reindex and the access.yaml writers all exclude each other. The coordinator also
// reclaims a lock left behind by a crashed process; the previous local lock had no
// stale recovery and blocked every later publish forever.

type LockHandle = {
  validationId: string;
  releaseId: string;
};

async function tryAcquirePublishLock(
  projectRoot: string,
  payload: LockHandle
): Promise<boolean> {
  // Batch publish keeps kind `batch_import`. Restore batches use `semantic_restore`.
  // The phase field distinguishes this publish from a table save or a manual reindex.
  const { acquired, holder } = await acquirePublishCoordinatorLock(projectRoot, "batch_import", {
    validationId: payload.validationId,
    releaseId: payload.releaseId
  });
  if (acquired) publishLockHolder = holder;
  return acquired;
}

async function acquirePublishLock(
  projectRoot: string,
  payload: LockHandle
): Promise<boolean> {
  if (await tryAcquirePublishLock(projectRoot, payload)) return true;
  // A previous release failed while this process was still alive. The file is
  // not stale (the pid is ours), so reclaim will not take it. Retry the delete
  // once, then take the window again.
  if (!(await retryOwnPublishLockRelease(projectRoot))) return false;
  return tryAcquirePublishLock(projectRoot, payload);
}

async function retryOwnPublishLockRelease(projectRoot: string): Promise<boolean> {
  if (!publishLockReleaseFailed || !publishLockHolder) return false;
  const current = await readPublishCoordinatorLock(projectRoot);
  if (!current || !publishLockOwnedBy(current, publishLockHolder)) return false;
  try {
    await releasePublishCoordinatorLock(projectRoot, publishLockHolder);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `[lucy-semantic] publish window release retry failed; the holder is kept. ${message}`
    );
    return false;
  }
  publishLockHolder = null;
  publishLockReleaseFailed = false;
  return true;
}

async function releasePublishLock(projectRoot: string): Promise<void> {
  if (!publishLockHolder) return;
  const holder = publishLockHolder;
  try {
    await releasePublishCoordinatorLock(projectRoot, holder);
  } catch (error) {
    publishLockReleaseFailed = true;
    throw error;
  }
  // Clear the in-memory holder only after the file operation succeeded, or
  // after we confirmed the file now belongs to someone else. A thrown delete
  // keeps the holder so the same operationId can be released later.
  publishLockReleaseFailed = false;
  if (publishLockHolder === holder) publishLockHolder = null;
}

async function notePublishPhase(projectRoot: string, phase: PublishWindowPhase): Promise<void> {
  if (!publishLockHolder) return;
  await updatePublishCoordinatorLockPayload(projectRoot, publishLockHolder, { phase });
}

async function readPublishLock(projectRoot: string): Promise<LockHandle | null> {
  const holder = await readPublishCoordinatorLock(projectRoot);
  if (!holder) return null;
  return {
    validationId: holder.validationId ?? "in-progress",
    releaseId: holder.releaseId ?? "pending"
  };
}

// ─── Staging helpers ─────────────────────────────────────────────────────

function stagingDir(projectRoot: string, validationId: string): string {
  return path.resolve(projectRoot, STAGING_DIR_REL, validationId);
}

export async function cleanupSemanticPublishStaging(
  projectRoot: string,
  validationId: string
): Promise<void> {
  await rm(stagingDir(projectRoot, validationId), { recursive: true, force: true });
}

export async function cleanupExpiredSemanticPublishStaging(
  projectRoot: string,
  maxAgeMs: number = DEFAULT_STAGING_TTL_MS
): Promise<{ removed: number; warnings: string[] }> {
  const warnings: string[] = [];
  const base = path.resolve(projectRoot, STAGING_DIR_REL);
  let entries: string[] = [];
  try {
    entries = await readdir(base);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { removed: 0, warnings };
    throw err;
  }
  let removed = 0;
  const now = Date.now();
  for (const entry of entries) {
    const full = path.join(base, entry);
    let info;
    try {
      info = await lstat(full);
    } catch (err) {
      warnings.push(`无法 stat ${entry}: ${(err as Error).message}`);
      continue;
    }
    if (!info.isDirectory()) {
      // Stale lockfile or junk — drop anything that isn't a directory.
      await rm(full, { recursive: true, force: true }).catch((err: NodeJS.ErrnoException) => {
        warnings.push(`无法删除非目录 staging ${entry}: ${err.message}`);
      });
      continue;
    }
    if (now - info.mtimeMs > maxAgeMs) {
      await rm(full, { recursive: true, force: true }).catch((err: NodeJS.ErrnoException) => {
        warnings.push(`无法清理过期 staging ${entry}: ${err.message}`);
      });
      removed += 1;
    }
  }
  return { removed, warnings };
}

// ─── Build staging project (ktx.yaml + proposed files; no secrets) ──────

async function buildStagingProject(
  projectRoot: string,
  validationId: string,
  snapshot: ValidationSnapshot
): Promise<{ stagingRoot: string }> {
  const dir = stagingDir(projectRoot, validationId);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });

  // Mirror ktx.yaml. We never copy `.ktx/secrets/**`; the KTX CLI in staging
  // mode can still reference `password: file:<path>` and read the real secret
  // file from the formal project root if the ktx binary supports it. For our
  // MVP we copy ktx.yaml verbatim and explicitly skip the secrets directory.
  const sourceKtxYaml = await readFile(path.resolve(projectRoot, "ktx.yaml"), "utf8").catch(
    (err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return "";
      throw err;
    }
  );
  if (sourceKtxYaml) {
    await writeFile(path.join(dir, "ktx.yaml"), sourceKtxYaml, "utf8");
  }

  // Copy wiki/, evals/ as the existing source of truth (read-only reference).
  // We never overwrite them; the staging project is a snapshot.
  for (const sub of ["wiki", "evals"]) {
    const src = path.resolve(projectRoot, sub);
    const dest = path.join(dir, sub);
    try {
      const info = await stat(src);
      if (info.isDirectory()) {
        await copyDirectory(src, dest, 4);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        // Non-fatal; staging can still proceed without wiki/evals.
      }
    }
  }

  // A maintenance overlay may deliberately omit table and columns. Give KTX
  // the same read-only Manifest and dependency context as the shared check.
  // Never add these files to the staged candidates or promotion journal.
  if (snapshot.batch) {
    const paths = await resolveContentPaths(projectRoot);
    const refs = new Set<string>();
    const writes = new Set(snapshot.files.map(file => file.targetPath));
    for (const ref of [...snapshot.batch.refs, ...snapshot.batch.dependencies]) {
      if ([ref.connectionId, ref.schema, ref.table].some(part =>
        !part || part === "." || part === ".." || /[\\/\0]/.test(part))) {
        throw new SemanticAssetValidationError("PATH_NOT_ALLOWED", "无法核对依赖路径。", [], 403);
      }
      refs.add(buildManifestTargetPath(ref.connectionId, ref.schema));
      refs.add(buildOverlayTargetPath(ref.connectionId, ref.table));
    }
    for (const rel of refs) {
      if (writes.has(rel)) continue;
      const dest = path.join(dir, rel);
      try {
        const src = await assertReadable(paths, projectRoot, rel);
        await mkdir(path.dirname(dest), { recursive: true });
        await copyFile(src, dest);
      } catch (error) {
        // A Manifest-backed table need not have its own overlay.
        if (!rel.includes("/_schema/") && (error as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw new SemanticAssetValidationError("SEMANTIC_PLAN_DIGEST_MISMATCH",
          "无法核对维护包依赖，请检查表结构和只读依赖后重新导入。", [], 409);
      }
    }
  }

  // Write the proposed semantic files into staging (P1-26 D2: fieldExposure
  // ledgers never enter KTX staging or `ktx sl validate`).
  for (const file of snapshot.files) {
    if (file.kind === "fieldExposure") continue;
    const targetAbs = path.resolve(dir, file.targetPath);
    if (!targetAbs.startsWith(path.resolve(dir) + path.sep) && targetAbs !== path.resolve(dir)) {
      throw new Error(`Refusing to write outside staging root: ${file.targetPath}`);
    }
    await mkdir(path.dirname(targetAbs), { recursive: true });
    await writeFile(targetAbs, file.content, "utf8");
  }

  return { stagingRoot: dir };
}

async function copyDirectory(src: string, dest: string, maxDepth: number): Promise<void> {
  if (maxDepth < 0) return;
  await mkdir(dest, { recursive: true });
  const entries = await readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === ".ktx" || entry.name === "secrets") continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isSymbolicLink()) continue; // never follow symlinks in staging
    if (entry.isDirectory()) {
      await copyDirectory(s, d, maxDepth - 1);
    } else if (entry.isFile()) {
      await copyFile(s, d);
    }
  }
}

/**
 * Spec 162 §8 / SC-24 — read `columns` out of a semantic-source overlay so the
 * TS/Python SourceColumn contract can be checked before anything is written.
 * Returns null on anything unparseable; the caller then skips the check rather
 * than inventing a result.
 */
function readSemanticSourceColumns(content: string): { columns?: unknown } {
  try {
    const doc = parseDocument(content, { prettyErrors: true });
    if (doc.errors.length > 0) return {};
    const root = doc.toJSON();
    if (!root || typeof root !== "object" || Array.isArray(root)) return {};
    const record = root as Record<string, unknown>;
    if (record.tables && typeof record.tables === "object" && !Array.isArray(record.tables)) {
      const first = Object.values(record.tables as Record<string, unknown>)[0];
      if (first && typeof first === "object" && !Array.isArray(first)) {
        return { columns: (first as Record<string, unknown>).columns };
      }
    }
    return { columns: record.columns };
  } catch {
    return {};
  }
}

/**
 * REQ-030-012 — after publish activation confirmed, pin new ExecutionGeneration (Strat-B).
 * Merges pending fieldExposure ledgers into serving；expectedSetRequired=true once any ledger activates.
 * No fieldExposure files: still align／advance generation then OPEN（禁止成功路径静默卡在 DRAINING）。
 */
async function activateFieldExposureServingFromSnapshot(
  projectRoot: string,
  snapshot: ValidationSnapshot,
  releaseId: string
): Promise<void> {
  const exposureFiles = snapshot.files.filter((f) => f.kind === "fieldExposure" && f.sourceName);
  const generationId = `gen-${releaseId}`;
  if (exposureFiles.length === 0) {
    await alignServingGenerationAfterSharedIndexSuccess({ projectRoot, generationId });
    return;
  }
  const previous = await loadServingGeneration({ projectRoot, forceReload: true });
  const ledgers = new Map(previous.exposureLedgersBySource);
  const expected = new Set(previous.expectedSetLoad.set);
  for (const file of exposureFiles) {
    let schema = file.schema ?? "";
    try {
      const root = parseDocument(file.content).toJSON() as Record<string, unknown> | null;
      const src = root?.source;
      if (src && typeof src === "object" && !Array.isArray(src)) {
        const rec = src as Record<string, unknown>;
        if (typeof rec.schema === "string") schema = rec.schema;
      }
    } catch {
      /* ignore */
    }
    const key = sourceKey(file.connectionId, schema, file.sourceName!);
    ledgers.set(key, file.content);
    expected.add(key);
  }
  const digests = new Map<string, string>();
  for (const [key, text] of ledgers) {
    digests.set(key, `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`);
  }
  const next: ActivatedSnapshot = {
    generationId,
    exposureLedgersBySource: ledgers,
    exposureDigestPerSource: digests,
    expectedSetLoad: {
      state: "ready",
      set: expected,
      digest: `sha256:expected-${generationId}`,
      generationId,
      expectedSetRequired: true
    },
    semanticDefinitionView: {
      generationId,
      digest: previous.semanticDefinitionView.digest
    },
    indexConsumptionVersion: {
      boundGenerationId: generationId,
      digest: previous.indexConsumptionVersion.digest
    },
    upstreamExecutionGenerationId: generationId,
    activatedAt: new Date().toISOString(),
    admissionMode: "OPEN"
  };
  await activateExecutionGenerationStratB(next, { projectRoot });
}

/**
 * REQ-030-012 — assemble CandidateState for B1 (snapshot pending + on-disk overlays／ledgers).
 * Minimal: pending fieldExposure + co-located overlay for the same source; plus snapshot overlays.
 */
async function collectExposureReferenceViolations(
  projectRoot: string,
  snapshot: ValidationSnapshot
): Promise<PublishGateViolation[]> {
  const contentPaths = await resolveContentPaths(projectRoot);
  const ledgers: CandidateState["ledgers"] = [];
  const semanticSources: CandidateState["semanticSources"] = [];
  const seenOverlay = new Set<string>();

  const pushOverlay = (
    targetPath: string,
    connectionId: string,
    schema: string,
    sourceName: string,
    content: string
  ) => {
    const key = `${connectionId}\0${sourceName}`;
    if (seenOverlay.has(key)) return;
    seenOverlay.add(key);
    let parsed: Record<string, unknown> = {};
    try {
      const root = parseDocument(content).toJSON();
      if (root && typeof root === "object" && !Array.isArray(root)) {
        parsed = root as Record<string, unknown>;
      }
    } catch {
      parsed = {};
    }
    semanticSources.push({
      targetPath,
      connectionId,
      schema,
      sourceName,
      content: {
        grain: parsed.grain,
        measures: parsed.measures,
        segments: parsed.segments,
        joins: parsed.joins,
        columns: parsed.columns
      }
    });
  };

  for (const file of snapshot.files) {
    if (file.kind === "fieldExposure" && file.sourceName) {
      let schema = file.schema ?? "";
      try {
        const root = parseDocument(file.content).toJSON() as Record<string, unknown> | null;
        const src = root?.source;
        if (src && typeof src === "object" && !Array.isArray(src)) {
          const rec = src as Record<string, unknown>;
          if (typeof rec.schema === "string") schema = rec.schema;
        }
      } catch {
        /* ignore */
      }
      ledgers.push({
        connectionId: file.connectionId,
        schema,
        sourceName: file.sourceName,
        text: file.content,
        expected: true
      });
      // Load sibling overlay from content root if not in snapshot (SC-16 只改台账).
      const overlayRel = `semantic-layer/${file.connectionId}/${file.sourceName}.yaml`;
      const overlayAbs = path.join(contentPaths.semanticLayer, file.connectionId, `${file.sourceName}.yaml`);
      const fromSnapshot = snapshot.files.find(
        (f) => f.kind === "semanticSource" && f.connectionId === file.connectionId && f.sourceName === file.sourceName
      );
      if (fromSnapshot) {
        pushOverlay(
          fromSnapshot.targetPath,
          fromSnapshot.connectionId,
          fromSnapshot.schema ?? schema,
          fromSnapshot.sourceName ?? file.sourceName,
          fromSnapshot.content
        );
      } else {
        try {
          const text = await readFile(overlayAbs, "utf8");
          pushOverlay(overlayRel, file.connectionId, schema, file.sourceName, text);
        } catch {
          /* no overlay on disk */
        }
      }
    }
    if (file.kind === "semanticSource" && file.sourceName) {
      pushOverlay(
        file.targetPath,
        file.connectionId,
        file.schema ?? "",
        file.sourceName,
        file.content
      );
      // Existing ledger on disk for this source (P1-26 D1: <contentRoot>/exposure/<conn>/<source>.yaml).
      const ledgerAbs = path.join(
        exposurePath(contentPaths),
        file.connectionId,
        `${file.sourceName}.yaml`
      );
      const pendingLedger = snapshot.files.find(
        (f) =>
          f.kind === "fieldExposure" &&
          f.connectionId === file.connectionId &&
          f.sourceName === file.sourceName
      );
      if (!pendingLedger) {
        try {
          const text = await readFile(ledgerAbs, "utf8");
          let schema = file.schema ?? "";
          try {
            const root = parseDocument(text).toJSON() as Record<string, unknown> | null;
            const src = root?.source;
            if (src && typeof src === "object" && !Array.isArray(src)) {
              const rec = src as Record<string, unknown>;
              if (typeof rec.schema === "string") schema = rec.schema;
            }
          } catch {
            /* ignore */
          }
          ledgers.push({
            connectionId: file.connectionId,
            schema,
            sourceName: file.sourceName,
            text,
            expected: true
          });
        } catch {
          /* unconfigured */
        }
      }
    }
  }

  // B1 affectedClosure：只改台账时，仍须扫引用该 trimmed 目标的外部 overlay。
  const trimmedTargets = ledgers.flatMap((ledger) => {
    if (!ledger.text) return [];
    const set = parseLedgerYaml(ledger.text, {
      connectionId: ledger.connectionId,
      schema: ledger.schema,
      sourceName: ledger.sourceName
    });
    if (set.mode !== "trimmed" && set.state !== "unavailable") return [];
    return [{ connectionId: ledger.connectionId, sourceName: ledger.sourceName }];
  });
  if (trimmedTargets.length > 0) {
    await appendAffectedClosureOverlaysFromDisk(
      contentPaths.semanticLayer,
      trimmedTargets,
      pushOverlay,
      seenOverlay
    );
  }

  if (ledgers.length === 0) return [];
  return checkExposureReferenceContract({ semanticSources, ledgers });
}

/**
 * Spec §3.4 affectedClosure — 加载可能引用 trimmed／unavailable 目标的外部 overlay。
 * 跳过 `_exposure`／`_schema`／已装载 Source；按 `<targetSource>.` 资格名启发式命中。
 */
export async function appendAffectedClosureOverlaysFromDisk(
  semanticLayerRoot: string,
  trimmedTargets: ReadonlyArray<{ connectionId: string; sourceName: string }>,
  pushOverlay: (
    targetPath: string,
    connectionId: string,
    schema: string,
    sourceName: string,
    content: string
  ) => void,
  seenOverlay: Set<string>
): Promise<void> {
  if (trimmedTargets.length === 0) return;
  const targetNames = [
    ...new Set(trimmedTargets.map((t) => t.sourceName).filter((n) => n.length > 0))
  ];
  if (targetNames.length === 0) return;
  const namePattern = new RegExp(
    `\\b(?:${targetNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\.`,
    "i"
  );

  let connDirs: string[] = [];
  try {
    connDirs = await readdir(semanticLayerRoot);
  } catch {
    return;
  }
  for (const connId of connDirs) {
    if (isSemanticLayerJunkName(connId) || connId.startsWith(".")) continue;
    const connAbs = path.join(semanticLayerRoot, connId);
    let st;
    try {
      st = await lstat(connAbs);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;
    let files: string[] = [];
    try {
      files = await readdir(connAbs);
    } catch {
      continue;
    }
    for (const name of files) {
      if (!name.endsWith(".yaml") && !name.endsWith(".yml")) continue;
      if (isSemanticLayerJunkName(name) || name.startsWith("._")) continue;
      if (name === "_exposure" || name === "_schema") continue;
      const sourceName = name.replace(/\.ya?ml$/i, "");
      const dedupeKey = `${connId}\0${sourceName}`;
      if (seenOverlay.has(dedupeKey)) continue;
      const abs = path.join(connAbs, name);
      let fileSt;
      try {
        fileSt = await lstat(abs);
      } catch {
        continue;
      }
      if (!fileSt.isFile()) continue;
      let text: string;
      try {
        text = await readFile(abs, "utf8");
      } catch {
        continue;
      }
      if (!namePattern.test(text)) continue;
      let schema = "";
      try {
        const root = parseDocument(text).toJSON() as Record<string, unknown> | null;
        const src = root?.source;
        if (src && typeof src === "object" && !Array.isArray(src)) {
          const rec = src as Record<string, unknown>;
          if (typeof rec.schema === "string") schema = rec.schema;
        }
      } catch {
        /* ignore */
      }
      pushOverlay(
        `semantic-layer/${connId}/${name}`,
        connId,
        schema,
        sourceName,
        text
      );
    }
  }
}

// ─── Validate gate (runs `ktx sl validate` for each changed source) ─────

type ValidateGateResult = {
  ok: boolean;
  results: SemanticAssetValidationRow[];
  warnings: string[];
};

async function runValidateGate(
  projectRoot: string,
  validationId: string,
  snapshot: ValidationSnapshot
): Promise<ValidateGateResult> {
  const { stagingRoot } = await buildStagingProject(projectRoot, validationId, snapshot);
  const results: SemanticAssetValidationRow[] = [];
  const warnings: string[] = [];
  if (snapshot.changedSources.length === 0) {
    // REQ-030-012 / SC-17 — 合法纯台账发布：仅 fieldExposure 文件时跳过 ktx sl validate。
    const onlyFieldExposure =
      snapshot.files.length > 0 &&
      snapshot.files.every((file) => file.kind === "fieldExposure");
    if (onlyFieldExposure) {
      return { ok: true, results: [], warnings };
    }
    return {
      ok: false,
      results: [
        {
          connectionId: snapshot.files[0]?.connectionId ?? "",
          sourceName: "",
          ok: false,
          exitCode: 1,
          issues: [
            {
              message: "本次发布没有可执行 ktx sl validate 的 changed source，已阻断写盘。"
            }
          ]
        }
      ],
      warnings
    };
  }
  // ★ Lucy v0.25 / L25-11 §6 (D8): the publish gate reuses the SHARED
  // legality check — the very same implementation the single-table save, the
  // independent batch check and the import pre-check use. It is not a second
  // vocabulary of "what is legal".
  //
  // The KTX validate runs against the STAGING root (the proposed files); the
  // Manifest and the dependency closure are read from the authoritative
  // content root. The column type contract stays with the publish gate's own
  // contract mechanism (Spec §7.1 "既有类型合同门禁"), so it is not counted
  // twice.
  const sharedIndex = await buildSemanticModelIndex(projectRoot).catch(() => null);

  for (const source of snapshot.changedSources) {
    const file = snapshot.files.find(
      (candidate) =>
        candidate.connectionId === source.connectionId && candidate.sourceName === source.sourceName
    );
    const identity = sharedIndex
      ? sharedIndex.entries.find(
          (entry) =>
            entry.identity.connectionId === source.connectionId &&
            entry.identity.table === source.sourceName
        )?.identity
      : undefined;

    if (identity && sharedIndex) {
      const check = await runSemanticTableCheck({
        projectRoot,
        index: sharedIndex,
        identity,
        validationRoot: stagingRoot,
        ...(file ? { candidateOverlay: file.content } : {})
      });
      const reasons = check.reasons.filter((reason) => reason.code !== "COLUMN_TYPE_CONTRACT");
      results.push({
        connectionId: source.connectionId,
        sourceName: source.sourceName,
        ok: check.verdict === "passed",
        exitCode: check.verdict === "passed" ? 0 : 1,
        issues: reasons.map((reason) => ({ message: reason.message }))
      });
      continue;
    }

    // The table is not in the authoritative model yet (a NEW table introduced
    // by a Manifest upload in the same batch). There is no identity to resolve,
    // so the raw KTX gate decides.
    let result: ValidationResult;
    try {
      result = await validateSource(
        stagingRoot,
        source.connectionId,
        /* schema */ "",
        source.sourceName
      );
    } catch (error) {
      results.push({
        connectionId: source.connectionId,
        sourceName: source.sourceName,
        ok: false,
        exitCode: 1,
        stderr: error instanceof Error ? error.message : String(error),
        issues: [
          {
            message:
              error instanceof Error
                ? error.message
                : "validate gate subprocess failed to start"
          }
        ]
      });
      continue;
    }
    results.push({
      connectionId: source.connectionId,
      sourceName: source.sourceName,
      ok: result.ok,
      exitCode: result.exitCode,
      stdout: redactText(result.stdout),
      stderr: redactText(result.stderr),
      issues: (result.issues ?? []).map((issue: Issue) => ({ message: issue.message }))
    });
  }
  return { ok: results.every((r) => r.ok), results, warnings };
}

// ─── Atomic promote ──────────────────────────────────────────────────────

async function promoteFile(
  projectRoot: string,
  targetRel: string,
  content: string
): Promise<{ overwritten: boolean }> {
  const errors: Array<{ code: string; message: string }> = [];
  const safety = await assertSafeTarget(projectRoot, targetRel, errors as never, {
    createParent: true,
    allowExposure: true
  });
  if (!safety) {
    throw new SemanticAssetValidationError(
      "PATH_NOT_ALLOWED",
      errors[0]?.message ?? "目标路径不安全",
      [],
      403
    );
  }
  const tempName = `.${randomUUID()}.semantic-publish.tmp`;
  const tempAbs = path.join(safety.safeParentAbs, tempName);
  await writeFile(tempAbs, content, "utf8");
  // Defensive: the temp file must not be a symlink.
  try {
    const stat = await lstat(tempAbs);
    if (stat.isSymbolicLink()) {
      throw new SemanticAssetValidationError(
        "PATH_NOT_ALLOWED",
        "临时文件被替换为符号链接",
        [],
        403
      );
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  await rename(tempAbs, safety.targetAbs);
  // P1-26 D2: exposure ledgers live only in <contentRoot>/exposure/ and never
  // mirror to the ktx-facing sibling view.
  if (!isExposureLedgerRelPath(targetRel)) {
    // A2: keep the ktx-facing sibling view in sync so MCP query execution sees
    // the promoted overlay immediately (the async reindex below also syncs via
    // prepareSemanticLayerForKtx, but the daemon reads per request).
    await syncRuntimeMirror(projectRoot);
  }
  return { overwritten: safety.exists };
}

// ─── REQ-0246 source write gates ──────────────────────────────────────────

type SemanticSourceGateFile = {
  targetPath: string;
  kind: SemanticAssetKind;
  connectionId?: string;
  sourceName?: string;
  schema?: string;
  content: string;
};

type SemanticSourceGateResult = {
  warnings: SemanticAssetWarning[];
  errors: SemanticAssetError[];
};

function asSemanticRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function mapSourceGateError(error: unknown, filePath: string): SemanticAssetError | null {
  if (error instanceof SqlServerTableIdentityError || error instanceof StarRocksIdentifierQuoteError) {
    return {
      code: error.code as SemanticAssetErrorCode,
      message: error.message,
      filePath,
      nextSteps: Array.isArray(error.data?.nextSteps) ? [...error.data.nextSteps] : undefined
    };
  }
  return null;
}

/**
 * REQ-0246 D1/D4 — 对 semantic-assets 的拟发布内容复用共享发布门禁。
 *
 * - `semanticSource`：扫描 overlay 的物理 `table` 与全部表达式载体；
 * - `schemaManifest`：逐表扫描 Manifest 条目的物理 `table` 与表达式载体；
 * - `fieldExposure`：不携带物理表/表达式，跳过。
 *
 * 维护包 overlay 可仅含业务字段；缺少物理名时按完整模型身份补齐 Manifest。
 * 候选文件优先于盘上上下文。未知异常继续抛出，避免把真实故障吞成「校验失败」。
 */
async function runSemanticAssetSourceGates(
  projectRoot: string,
  files: ReadonlyArray<SemanticSourceGateFile>
): Promise<SemanticSourceGateResult> {
  const warnings: SemanticAssetWarning[] = [];
  const errors: SemanticAssetError[] = [];
  let modelIndex: ReturnType<typeof buildSemanticModelIndex> | undefined;

  const collect = (warning: TableIdentityWarning, filePath: string): void => {
    warnings.push({ code: warning.code, message: warning.message, filePath });
  };

  for (const file of files) {
    if (!file.connectionId) continue;
    let root: Record<string, unknown>;
    try {
      root = asSemanticRecord(parseDocument(file.content).toJSON());
    } catch {
      // YAML 解析失败已由 classifyYaml 拒绝；这里不重复归因。
      continue;
    }

    if (file.kind === "semanticSource") {
      if (!file.sourceName) continue;
      try {
        let manifestTable: Record<string, unknown> | undefined;
        if (typeof root.table !== "string" && file.schema) {
          modelIndex ??= buildSemanticModelIndex(projectRoot);
          const entry = (await modelIndex).byKey.get(semanticIdentityKey({
            connectionId: file.connectionId,
            schema: file.schema,
            table: file.sourceName
          }));
          if (entry) {
            const candidate = files.find((item) => item.targetPath === entry.manifestRelPath);
            const manifestPath = absoluteContentFile(await resolveContentPaths(projectRoot), entry.manifestRelPath);
            const content = candidate?.content ?? (manifestPath ? await readFile(manifestPath, "utf8") : "");
            const manifest = asSemanticRecord(parseDocument(content).toJSON());
            manifestTable = asSemanticRecord(asSemanticRecord(manifest.tables)[file.sourceName]);
          }
        }
        const result = await runSourceWriteGates({
          projectRoot,
          connectionId: file.connectionId,
          sourceName: file.sourceName,
          overlay: root,
          manifestTable
        });
        for (const warning of result.warnings) collect(warning, file.targetPath);
      } catch (error) {
        const mapped = mapSourceGateError(error, file.targetPath);
        if (!mapped) throw error;
        errors.push(mapped);
      }
      continue;
    }

    if (file.kind === "schemaManifest") {
      const tables = asSemanticRecord(root.tables);
      for (const [sourceName, node] of Object.entries(tables)) {
        try {
          const result = await runSourceWriteGates({
            projectRoot,
            connectionId: file.connectionId,
            sourceName,
            manifestTable: asSemanticRecord(node)
          });
          for (const warning of result.warnings) collect(warning, file.targetPath);
        } catch (error) {
          const mapped = mapSourceGateError(error, file.targetPath);
          if (!mapped) throw error;
          errors.push(mapped);
        }
      }
    }
  }

  return { warnings, errors };
}

// ─── validateSemanticAssets (the public validate API) ────────────────────

export async function validateSemanticAssets(
  projectRoot: string,
  request: SemanticAssetValidateRequest
): Promise<SemanticAssetValidateResponse> {
  const errors: SemanticAssetError[] = [];
  const warnings: SemanticAssetWarning[] = [];
  const filePreviews: SemanticAssetFilePreview[] = [];
  const changedSources: SemanticAssetChangedSource[] = [];
  const changedSourceKeys = new Set<string>();
  const stagedContents: string[] = [];
  const diffParts: string[] = [];
  const aggregatedQueryBindRisks: QueryBindRisk[] = [];
  const modelIndex = await buildSemanticModelIndex(projectRoot).catch(() => null);
  const inputFiles = expandValidateInput(request, errors);
  const totalInputBytes = inputFiles.reduce((sum, file) => sum + Buffer.byteLength(file.content, "utf8"), 0);

  if (inputFiles.length === 0) {
    const emptyErrors: SemanticAssetError[] =
      errors.length > 0
        ? errors
        : [
            {
              code: "INVALID_MANIFEST",
              message: "未提供任何文件"
            }
          ];
    return {
      valid: false,
      validationId: newValidationId(),
      files: [],
      changedSources: [],
      diff: "",
      warnings: [],
      errors: emptyErrors
    };
  }
  if (inputFiles.length > MAX_YAML_ENTRIES) {
    errors.push({
      code: "PACKAGE_PARSE_FAILED",
      message: `一次最多提交 ${MAX_YAML_ENTRIES} 个 YAML 文件，当前为 ${inputFiles.length} 个`
    });
  }
  if (totalInputBytes > MAX_PACKAGE_BYTES) {
    errors.push({
      code: "FILE_TOO_LARGE",
      message: `本次提交 YAML 总大小超过 ${MAX_PACKAGE_BYTES / 1024 / 1024} MB 上限`
    });
  }

  // Opportunistic GC: do not block on it, just warn.
  await cleanupExpiredSemanticPublishStaging(projectRoot).catch((err: Error) => {
    warnings.push({ code: "PUBLISH_LOCKED", message: `staging GC 失败：${err.message}` });
  });

  const connections = await readConnectionsWithSchemas(projectRoot);
  if (connections.length === 0) {
    return {
      valid: false,
      validationId: newValidationId(),
      files: [],
      changedSources: [],
      diff: "",
      warnings: [],
      errors: [
        {
          code: "UNKNOWN_CONNECTION",
          message: "项目尚未配置任何 connection，请在 ktx.yaml 中添加"
        }
      ]
    };
  }

  const filenameCounts = new Map<string, number>();
  for (const file of inputFiles) {
    const filename = typeof file.filename === "string" ? sanitizeFilename(file.filename) : "";
    filenameCounts.set(filename, (filenameCounts.get(filename) ?? 0) + 1);
  }

  for (const [filename, count] of filenameCounts) {
    if (filename && count > 1) {
      errors.push({
        code: "DUPLICATE_FILENAME",
        message: `文件名 ${filename} 重复；请重命名后重新上传，避免发布内容错配。`,
        filePath: filename
      });
    }
  }

  for (const [inputIndex, file] of inputFiles.entries()) {
    const filename = typeof file.filename === "string" ? file.filename : "";
    const content = typeof file.content === "string" ? file.content : "";
    if (!isValidFilename(filename)) {
      errors.push({
        code: "INVALID_FILENAME",
        message: `文件名 ${filename} 非法`,
        filePath: filename
      });
      continue;
    }
    const sizeBytes = Buffer.byteLength(content, "utf8");
    if (sizeBytes > MAX_FILE_BYTES) {
      errors.push({
        code: "FILE_TOO_LARGE",
        message: `${filename} 超过 ${MAX_FILE_BYTES / 1024} KB 上限`,
        filePath: filename
      });
      continue;
    }

    const classification = classifyYaml(content);
    if (!classification.ok) {
      errors.push({
        code: classification.code,
        message: classification.message,
        filePath: filename,
        line: classification.line,
        column: classification.column
      });
      continue;
    }

    let effectiveContent = content;
    const overlaySanitizeWarnings: SemanticAssetWarning[] = [];
    if (classification.kind === "semanticSource") {
      const sanitized = sanitizeSemanticSourceYaml(content);
      if (sanitized.stripped) {
        effectiveContent = sanitized.text;
        overlaySanitizeWarnings.push({
          code: "STRIPPED_MANIFEST_COLUMN_KEYS",
          message: `已自动移除 overlay 列上不被查询契约接受的字段：${sanitized.strippedKeys.join(", ")}`,
          filePath: filename
        });
      }
    }
    const sizeBytesEffective = Buffer.byteLength(effectiveContent, "utf8");

    // Resolve the connection. We try in order: client-supplied default →
    // inferred from content → inferred from filename → single-connection
    // fallback (handled in `findConnection`).
    let conn: ConnectionSchemas | null = findConnection(
      connections,
      request.defaultConnectionId,
      filename
    );
    if (!conn && classification.kind === "schemaManifest") {
      const detected = manifestSchemaFromTables(content, request.defaultSchema);
      if (detected.schema) {
        conn = connectionForSchema(connections, detected.schema);
      }
    }
    if (!conn && classification.kind === "semanticSource") {
      conn = connectionForOverlayTable(connections, classification.physicalTable);
    }
    if (!conn && classification.kind === "fieldExposure") {
      // Prefer client default / filename; ledger embeds connectionId in YAML.
      const src = (() => {
        try {
          const root = parseDocument(content).toJSON() as Record<string, unknown> | null;
          const s = root?.source;
          if (s && typeof s === "object" && !Array.isArray(s)) {
            return s as Record<string, unknown>;
          }
        } catch {
          /* ignore */
        }
        return null;
      })();
      if (src && typeof src.connectionId === "string") {
        conn = findConnection(connections, src.connectionId, filename);
      }
    }

    if (!conn) {
      errors.push({
        code: "UNKNOWN_CONNECTION",
        message: request.defaultConnectionId
          ? `connection '${request.defaultConnectionId}' 未在 ktx.yaml 中声明`
          : `无法从 ${filename} 推断 connection id`,
        filePath: filename
      });
      continue;
    }
    // If the analyst explicitly named a connection, respect it strictly: do
    // not silently fall back to an inferred one. The hint is server-checked
    // against the configured connections, so a hint that doesn't match must
    // surface as UNKNOWN_CONNECTION.
    if (request.defaultConnectionId && conn.id !== request.defaultConnectionId) {
      errors.push({
        code: "UNKNOWN_CONNECTION",
        message: `connection '${request.defaultConnectionId}' 未在 ktx.yaml 中声明`,
        filePath: filename
      });
      continue;
    }

    if (classification.kind === "schemaManifest") {
      const detected = manifestSchemaFromTables(content, request.defaultSchema);
      if (!detected.schema) {
        errors.push({
          code: "SCHEMA_NOT_CONFIGURED",
          message: detected.reason ?? "manifest 未声明任何 <schema>.<table>",
          filePath: filename
        });
        continue;
      }
      if (!conn.schemas.has(detected.schema)) {
        errors.push({
          code: "SCHEMA_NOT_CONFIGURED",
          message: `schema '${detected.schema}' 未在 connection '${conn.id}' 的 schemas 中声明`,
          filePath: filename
        });
        continue;
      }
      const targetPath = buildManifestTargetPath(conn.id, detected.schema);
      const oldText = await readExistingTextOrEmpty(projectRoot, targetPath);
      const fileWarnings: SemanticAssetWarning[] = [...classification.warnings];
      // REQ-0246 D1/D4 — 发布前门禁：SQL Server 两段名缺 schema 段 / 缺省
      // `table:`，以及 StarRocks 未闭合反引号，均在落盘前拒绝。
      const gate = await runSemanticAssetSourceGates(projectRoot, [
        { targetPath, kind: "schemaManifest", connectionId: conn.id, content }
      ]);
      fileWarnings.push(...gate.warnings);
      if (gate.errors.length > 0) {
        errors.push(...gate.errors);
        continue;
      }
      if (oldText.length > 0) {
        fileWarnings.push({
          code: "TARGET_EXISTS",
          message: `目标文件已存在：${targetPath}`,
          filePath: targetPath
        });
      }
      const preview: SemanticAssetFilePreview = {
        originalFilename: filename,
        kind: "schemaManifest",
        targetPath,
        exists: oldText.length > 0,
        sizeBytes,
        sha256: sha256(content),
        connectionId: conn.id,
        schema: detected.schema,
        warnings: fileWarnings
      };
      filePreviews.push(preview);
      stagedContents.push(content);
      diffParts.push(buildUnifiedDiff(targetPath, oldText, content));
      for (const sourceName of classification.sourceNames) {
        addChangedSource(changedSources, changedSourceKeys, {
          connectionId: conn.id,
          sourceName
        });
      }
    } else if (classification.kind === "fieldExposure") {
      // P1-26（REQ-030-047 D1／D2）— 台账写入 <contentRoot>/exposure/<conn>/<source>.yaml；
      // 不进 changedSources（不参与 KTX 镜像／validate／上传）。
      let schema = "";
      try {
        const root = parseDocument(content).toJSON() as Record<string, unknown> | null;
        const s = root?.source;
        if (s && typeof s === "object" && !Array.isArray(s)) {
          const rec = s as Record<string, unknown>;
          if (typeof rec.schema === "string") schema = rec.schema.trim();
        }
      } catch {
        /* ignore */
      }
      if (!schema || !conn.schemas.has(schema)) {
        errors.push({
          code: "SCHEMA_NOT_CONFIGURED",
          message: `field exposure 台账的 schema '${schema || "<missing>"}' 不在 connection '${conn.id}' 中`,
          filePath: filename
        });
        continue;
      }
      const targetPath = ledgerRelPath(conn.id, classification.sourceName);
      const oldText = await readExistingTextOrEmpty(projectRoot, targetPath);
      const fileWarnings: SemanticAssetWarning[] = [...classification.warnings];
      if (oldText.length > 0) {
        fileWarnings.push({
          code: "TARGET_EXISTS",
          message: `目标文件已存在：${targetPath}`,
          filePath: targetPath
        });
      }
      const preview: SemanticAssetFilePreview = {
        originalFilename: filename,
        kind: "fieldExposure",
        targetPath,
        exists: oldText.length > 0,
        sizeBytes,
        sha256: sha256(content),
        connectionId: conn.id,
        schema,
        sourceName: classification.sourceName,
        warnings: fileWarnings
      };
      filePreviews.push(preview);
      stagedContents.push(content);
      diffParts.push(buildUnifiedDiff(targetPath, oldText, content));
      // 故意不 addChangedSource：合法纯台账发布（SC-17）不得要求 KTX source validate。
    } else {
      // semanticSource
      // P1-91 D1 — physicalTable 的 schema 归属：两段取首段；三段取首段或中段
      // （兼容 `db.schema.table` 中 schema 名可能落在任一端的连接配置）。
      const segments = classification.physicalTable.split(".");
      const schemaCandidates = segments.length === 3 ? [segments[0], segments[1]] : [segments[0]];
      if (!schemaCandidates.some((candidate) => candidate && conn.schemas.has(candidate))) {
        errors.push({
          code: "SCHEMA_NOT_CONFIGURED",
          message: `overlay 的 table '${classification.physicalTable}' 的 schema 不在 connection '${conn.id}' 中`,
          filePath: filename
        });
        continue;
      }
      const targetPath = buildOverlayTargetPath(conn.id, classification.sourceName);
      const oldText = await readExistingTextOrEmpty(projectRoot, targetPath);
      const fileWarnings: SemanticAssetWarning[] = [
        ...classification.warnings,
        ...overlaySanitizeWarnings
      ];
      // REQ-0246 D1/D4 — 同一共享门禁：overlay 物理表名与表达式载体。
      const gate = await runSemanticAssetSourceGates(projectRoot, [
        {
          targetPath,
          kind: "semanticSource",
          connectionId: conn.id,
          sourceName: classification.sourceName,
          content: effectiveContent
        }
      ]);
      fileWarnings.push(...gate.warnings);
      if (gate.errors.length > 0) {
        errors.push(...gate.errors);
        continue;
      }
      if (oldText.length > 0) {
        fileWarnings.push({
          code: "TARGET_EXISTS",
          message: `目标文件已存在：${targetPath}`,
          filePath: targetPath
        });
      }
      // P1-91 D2（OQ-5）— sourceName 命中该连接任一 Schema Manifest 表键：
      // 以 warnings 报告冲突信号与后果说明，不因该冲突单独置 valid:false。
      const manifestTables = await manifestTableNamesForConnection(projectRoot, conn.id);
      if (manifestTables.has(classification.sourceName)) {
        fileWarnings.push({
          code: "MANIFEST_SHADOW",
          message: `sourceName '${classification.sourceName}' 与 Schema Manifest 表同名：发布落盘后将整体替换 manifest 定义（standalone shadow），catalog 不显示该文件；确需覆盖请在 publish 时携带 allowManifestShadow:true，清理可走 DELETE /api/semantic-assets/overlay/${conn.id}/${classification.sourceName}`,
          filePath: targetPath
        });
      }
      const resolvedSchema =
        schemaCandidates.find((candidate) => candidate && conn.schemas.has(candidate)) ??
        schemaCandidates[0] ??
        "";
      if (modelIndex && resolvedSchema) {
        const identity = {
          connectionId: conn.id,
          schema: resolvedSchema,
          table: classification.sourceName
        };
        if (modelIndex.byKey.has(semanticIdentityKey(identity))) {
          const check = await runSemanticTableCheck({
            projectRoot,
            index: modelIndex,
            identity,
            candidateOverlay: effectiveContent,
            skipQueryBindL2:
              process.env.LUCY_VALIDATION_SKIP_QUERY_BIND_L2 === "1" ||
              (process.env.VITEST === "true" &&
                process.env.LUCY_VALIDATION_ENABLE_QUERY_BIND_L2 !== "1")
          });
          for (const reason of check.reasons) {
            if (!isQueryBindReason(reason.code)) continue;
            fileWarnings.push({
              code: reason.code as SemanticAssetWarningCode,
              message: reason.message,
              filePath: targetPath
            });
          }
          aggregatedQueryBindRisks.push(
            ...collectQueryBindRisks(check.reasons, identity, {
              physicalTable: classification.physicalTable
            })
          );
        }
      }
      const preview: SemanticAssetFilePreview = {
        originalFilename: filename,
        kind: "semanticSource",
        targetPath,
        exists: oldText.length > 0,
        sizeBytes: sizeBytesEffective,
        sha256: sha256(effectiveContent),
        connectionId: conn.id,
        sourceName: classification.sourceName,
        physicalTable: classification.physicalTable,
        warnings: fileWarnings
      };
      filePreviews.push(preview);
      stagedContents.push(effectiveContent);
      diffParts.push(buildUnifiedDiff(targetPath, oldText, effectiveContent));
      addChangedSource(changedSources, changedSourceKeys, {
        connectionId: conn.id,
        sourceName: classification.sourceName
      });
    }
    void inputIndex;
  }

  if (!errors.length) {
    const issue = await sourceEditIssue(projectRoot,filePreviews.map((p,i)=>({targetPath:p.targetPath,text:stagedContents[i]})));
    if (issue) errors.push({code:"INVALID_MANIFEST", message:issue});
  }
  // Top-level warnings roll up.
  for (const preview of filePreviews) {
    for (const w of preview.warnings) warnings.push(w);
  }

  const valid = errors.length === 0;
  const validationId = newValidationId();
  const rolledQueryBind = rollupQueryBindRisks(aggregatedQueryBindRisks);

  // Persist the snapshot only when we have at least one file preview — the
  // publish flow needs content + target paths to re-run the gate.
  if (valid && filePreviews.length > 0) {
    const snapshot: ValidationSnapshot = {
      validationId,
      createdAt: new Date().toISOString(),
      ...(rolledQueryBind.queryBindRisks.length > 0
        ? {
            queryBindRisks: rolledQueryBind.queryBindRisks,
            riskDigest: rolledQueryBind.riskDigest
          }
        : {}),
      files: filePreviews.map((p, index) => ({
        originalFilename: p.originalFilename,
        content: stagedContents[index] ?? "",
        kind: p.kind,
        connectionId: p.connectionId ?? "",
        schema: p.schema,
        sourceName: p.sourceName,
        physicalTable: p.physicalTable,
        targetPath: p.targetPath,
        sha256: p.sha256
      })),
      changedSources,
      diff: diffParts.join("\n")
    };
    await writeSnapshot(projectRoot, snapshot);
  }

  const capacity = await assessMultiYaml(
    filePreviews.map((p, index) => ({
      path: p.targetPath,
      text: stagedContents[index] ?? ""
    }))
  );

  return {
    valid,
    validationId,
    files: filePreviews,
    changedSources,
    diff: diffParts.join("\n"),
    warnings,
    errors,
    capacity,
    ...(rolledQueryBind.queryBindRisks.length > 0
      ? {
          queryBindRisks: rolledQueryBind.queryBindRisks,
          riskDigest: rolledQueryBind.riskDigest
        }
      : {})
  };
}

/**
 * REQ-0126 OQ-2 — block PUT/import formal writes when query-bind risks exist
 * and the operator has not acknowledged them.
 */
export async function assertQueryBindAckForSourceWrite(
  projectRoot: string,
  identity: { connectionId: string; schema: string; table: string },
  candidateOverlay: string,
  acknowledgeQueryBindRisk: boolean,
  importDroppedKeys?: string[]
): Promise<void> {
  const index = await buildSemanticModelIndex(projectRoot);
  if (!index.byKey.has(semanticIdentityKey(identity))) return;
  const check = await runSemanticTableCheck({
    projectRoot,
    index,
    identity,
    candidateOverlay,
    importDroppedKeys
  });
  const risks = collectQueryBindRisks(check.reasons, identity);
  if (risks.length === 0) return;
  if (acknowledgeQueryBindRisk) return;
  const digest = queryBindRiskDigest(risks);
  throw new SemanticAssetValidationError(
    "QUERY_BIND_ACK_REQUIRED",
    "存在 query-bind 风险，正式写盘前须确认 acknowledgeQueryBindRisk。",
    [
      {
        code: "QUERY_BIND_ACK_REQUIRED",
        message: risks.map((risk) => risk.message).slice(0, 5).join("；")
      }
    ],
    409,
    undefined,
    {
      pendingConfirmations: ["acknowledgeQueryBindRisk"],
      queryBindRisks: risks,
      riskDigest: digest,
      nextSteps: [
        "PUT/POST with { ..., acknowledgeQueryBindRisk: true } or POST /api/semantic-assets/validate"
      ]
    }
  );
}

/** The service consumes an independently authorized batch, never a UI actor
 * passed through a request body. Only this module can supply the private key. */
const consumerKey = Symbol("verified batch consumption");
type ConsumptionHooks = {
  claim: (releaseId: string) => void;
  settle: (release: SemanticAssetReleaseRecord) => void;
};
type Handoff = { identity: ConsumerIdentity; receipt: BatchConsumptionReceipt; hooks?: ConsumptionHooks };

export async function readBatchAuthority(projectRoot: string, validationId: string): Promise<BatchAuthority> {
  const { rejectHandoff } = await import("./semantic-batch-handoff.js");
  const snapshot = await readSnapshot(projectRoot, validationId);
  const batch = snapshot?.batch;
  if (!snapshot || !batch || !batch.creatorUid || !snapshot.files.length) return rejectHandoff();
  const instanceId = await resolveSemanticInstanceId(projectRoot);
  const scope = await readSemanticScope(projectRoot, batch.scopeId);
  if (!scope || scope.scopeId !== batch.scopeId || scope.instanceId !== instanceId ||
      !(Date.parse(scope.expiresAt) > Date.now())) return rejectHandoff();
  assertBatchOwner(batch, { actor: scope.actor, instanceId });
  const rebuilt = await rebuildBatchPlan(projectRoot, snapshot, true);
  if (rebuilt.changed.length || rebuilt.planDigest !== batch.planDigest) return rejectHandoff();
  const effectiveTargets = [...new Set([
    ...snapshot.files.map(file => file.targetPath),
    ...rebuilt.pending.changes.map(change => change.logicalPath)
  ])].sort();
  return {
    validationId, instanceId, batchId: batch.batchId, scopeId: batch.scopeId,
    creator: batch.actor, creatorUid: batch.creatorUid, planDigest: batch.planDigest, effectiveTargets,
    indexDigest: indexBinding(rebuilt.impactDigest, snapshot.files, batch.targetDigests),
    refs: batch.refs, candidates: snapshot.files.map(file => file.targetPath).sort(), expiresAt: scope.expiresAt
  };
}

export async function previewBatchConsumption(projectRoot: string, identity: ConsumerIdentity, validationId: string) {
  const { authorizeBatchConsumption, rejectHandoff } = await import("./semantic-batch-handoff.js");
  const plan = await readBatchAuthority(projectRoot, validationId).catch(rejectHandoff);
  return authorizeBatchConsumption(projectRoot, identity, plan);
}

type ConsumptionRequest = {
  validationId: string; planDigest: string; confirmationDigest: string; idempotencyKey: string;
};

/** A lookup hit does not establish ownership. Match the durable intent, the
 * release and its original receipt, then recheck the current consumer. */
async function replayBatchConsumption(
  projectRoot: string, identity: ConsumerIdentity, input: ConsumptionRequest,
  intent: SemanticIdempotencyRecord, release: SemanticAssetReleaseRecord | null
) {
  const { authorizeBatchConsumption, rejectHandoff } = await import("./semantic-batch-handoff.js");
  const { stableJson } = await import("./config-digest.js");
  const instanceId = await resolveSemanticInstanceId(projectRoot);
  const actor = "mcp:" + identity.userId;
  const clientKey = input.idempotencyKey;
  const proof = release?.consumption;
  if (!release || !proof || intent.key !== computeSemanticIdempotencyKey({ instanceId, actor, clientKey }) ||
      intent.actor !== actor || intent.instanceId !== instanceId || intent.clientKey !== clientKey ||
      intent.validationId !== input.validationId || intent.planDigest !== input.planDigest ||
      release.id !== intent.releaseId || release.trigger !== "mcp_publish" || release.actor !== identity.userId ||
      release.idempotencyKey !== clientKey || release.planDigest !== input.planDigest ||
      release.batchId !== proof.batchId || release.scopeId !== proof.scopeId ||
      proof.instanceId !== instanceId || proof.consumer !== identity.userId ||
      proof.validationId !== input.validationId || proof.planDigest !== input.planDigest ||
      proof.confirmationDigest !== input.confirmationDigest ||
      stableJson(await authorizeBatchConsumption(projectRoot, identity, proof)) !== stableJson(proof)) return rejectHandoff();
  return release;
}

/** The initial call and a retry use the same durable release key. Successful
 * retries need the original receipt, never the consumed validation snapshot. */
export async function consumeSemanticBatch(
  projectRoot: string, identity: ConsumerIdentity,
  input: ConsumptionRequest, hooks?: ConsumptionHooks | "replayOnly"
): Promise<SemanticAssetReleaseRecord> {
  const { rejectHandoff } = await import("./semantic-batch-handoff.js");
  if (!input.idempotencyKey?.trim() || !input.confirmationDigest || !input.planDigest) return rejectHandoff();
  const instanceId = await resolveSemanticInstanceId(projectRoot);
  const prior = await readSemanticIdempotencyKey(projectRoot, {
    instanceId, actor: "mcp:" + identity.userId, clientKey: input.idempotencyKey
  });
  if (prior) {
    const release = await readSemanticAssetRelease(projectRoot, prior.releaseId);
    return replayBatchConsumption(projectRoot, identity, input, prior, release);
  }
  if (hooks === "replayOnly") return rejectHandoff();
  const receipt = await previewBatchConsumption(projectRoot, identity, input.validationId);
  if (receipt.confirmationDigest !== input.confirmationDigest || receipt.planDigest !== input.planDigest)
    return rejectHandoff();
  const result = await publishSemanticAssets(projectRoot, {
    validationId: receipt.validationId, planDigest: receipt.planDigest,
    idempotencyKey: input.idempotencyKey, confirmOverwrite: true
  }, { actor: identity.userId, instanceId, [consumerKey]: { identity, receipt, hooks } });
  return result.release;
}

// ─── Public publish entry ───────────────────────────────────────────────

export async function publishSemanticAssets(
  projectRoot: string,
  request: SemanticAssetPublishRequest,
  options: {
    [consumerKey]?: Handoff;
    actor?: string;
    reindexImpl?: typeof reindexProject;
    now?: () => Date;
    instanceId?: string;
    /**
     * Test seam. Runs at the start of the lock-release step, after the
     * terminal release state has been persisted and before the publish window
     * is given up. Production callers leave it unset.
     */
    beforeLockRelease?: () => Promise<void> | void;
    /** Test seam. Production uses {@link restoreRecoveryJournal}. */
    restoreImpl?: typeof restoreRecoveryJournal;
    /**
     * Test seam. Runs after the publish window is held and before the
     * in-window recovery check. Production callers leave it unset.
     */
    afterLockAcquired?: () => Promise<void> | void;
    /**
     * Test seam. Production uses {@link reloadCatalog}. The return value is
     * not used — the seam exists to inject a failure, not to report a run.
     */
    reloadCatalogImpl?: (projectRoot: string) => Promise<unknown>;
    /**
     * Test seam. Runs after the catalog reload and before the terminal audit.
     * Production callers leave it unset.
     */
    beforeTerminalAudit?: () => Promise<void> | void;
    /**
     * Test seam. Production appends the promote_failed release record.
     * A throw must not skip rollback.
     */
    recordPromoteFailureImpl?: (
      projectRoot: string,
      record: SemanticAssetReleaseRecord
    ) => Promise<void>;
  } = {}
): Promise<SemanticAssetPublishResponse> {
  const actor = options.actor ?? "local-admin";
  const handoff = options[consumerKey];
  const consumption = handoff?.receipt;
  const keyActor = consumption ? "mcp:" + actor : actor;
  const trigger = consumption ? "mcp_publish" : "webui_publish";
  const attribution = consumption
    ? { actorType: "mcp_control_plane" as const, source: "semantic_batch_consumer", delegatedFrom: consumption.issuer }
    : { actorType: "ui_admin" as const, source: "publish_workbench_api" };
  const instanceId = options.instanceId ?? (await resolveSemanticInstanceId(projectRoot));
  const checkReplay = async (intent: SemanticIdempotencyRecord, release: SemanticAssetReleaseRecord) => {
    if (handoff) {
      await replayBatchConsumption(projectRoot, handoff.identity, {
        validationId: request.validationId, planDigest: request.planDigest!,
        confirmationDigest: handoff.receipt.confirmationDigest, idempotencyKey: request.idempotencyKey!
      }, intent, release);
    } else if (release.consumption || release.trigger === "mcp_publish" || release.actor !== actor) {
      throw new SemanticAssetValidationError("SEMANTIC_IDEMPOTENCY_CONFLICT",
        "该幂等键与原发布身份不符。", [], 409);
    }
  };
  // Lucy v0.25 / L25-11 §7.1–§7.2 (D3): publishing is closed while a semantic
  // recovery journal is unresolved. The check runs BEFORE the publish lock is
  // taken so a rejected publish does not leave a lock behind.
  if (await isRecoveryRequired(projectRoot)) {
    throw new SemanticAssetValidationError(
      "semantic_recovery_required",
      "上一笔语义写入存在未决恢复日志，恢复核验完成前不允许发布。",
      [],
      409
    );
  }
  // ── Lucy v0.25 / L25-11 §7.2 (D15): idempotent replay ────────────────────
  //
  // The intent is persisted BEFORE any formal effect, so a retry after a
  // disconnect — or after the process restarted and the validation snapshot
  // was already consumed — returns the SAME release id and never writes or
  // indexes twice. The same key with a DIFFERENT plan is a conflict.
  //
  // ★ This check runs BEFORE the snapshot is read: the first publish consumes
  // the snapshot, so a replay after a successful publish would otherwise be
  // refused with "snapshot not found" instead of returning the same release.
  if (request.idempotencyKey) {
    const existing = await readSemanticIdempotencyKey(projectRoot, {
      instanceId,
      actor: keyActor,
      clientKey: request.idempotencyKey
    });
    if (existing) {
      const confirmedDigest = request.planDigest ?? existing.planDigest;
      if (existing.planDigest !== confirmedDigest ||
          (existing.validationId && existing.validationId !== request.validationId) ||
          (!request.planDigest && !existing.planDigest.startsWith("legacy:"))) {
        throw new SemanticAssetValidationError(
          "SEMANTIC_IDEMPOTENCY_CONFLICT",
          "该幂等键已绑定另一个计划；同一幂等键不能用于不同的发布计划。",
          [
            {
              code: "SEMANTIC_IDEMPOTENCY_CONFLICT",
              message: `已绑定的计划摘要 ${existing.planDigest} 与本次 ${confirmedDigest} 不一致。`
            }
          ],
          409
        );
      }
      const release = await readSemanticAssetRelease(projectRoot, existing.releaseId);
      if (release) {
        await checkReplay(existing, release);
        return {
          accepted: true,
          release,
          ...(release.warnings && release.warnings.length > 0
            ? { warnings: release.warnings }
            : {})
        };
      }
    }
  }

  const snapshot = await readSnapshot(projectRoot, request.validationId);
  if (!snapshot) {
    throw new SemanticAssetValidationError(
      "VALIDATION_SNAPSHOT_NOT_FOUND",
      "validationId 已失效或不存在，请重新校验后再发布",
      [],
      404
    );
  }

  if (consumption && (!snapshot.batch || snapshot.batch.batchId !== consumption.batchId ||
      snapshot.batch.creatorUid !== consumption.creatorUid || actor !== consumption.consumer)) {
    const { rejectHandoff } = await import("./semantic-batch-handoff.js");
    return rejectHandoff();
  }
  if (snapshot.batch) assertBatchOwner(snapshot.batch, { actor: consumption?.creator ?? actor, instanceId });

  // Pre-upgrade validation snapshots can still refer to the KTX-visible layout.
  // A stale target must be revalidated, never rewritten under a different plan.
  if (snapshot.files.some((file) => file.kind === "fieldExposure"
    ? !file.sourceName || !isExposurePath(file.targetPath) ||
      file.targetPath !== ledgerRelPath(file.connectionId, file.sourceName)
    : isExposureLedgerRelPath(file.targetPath))) {
    throw new SemanticAssetValidationError(
      "VALIDATION_SNAPSHOT_NOT_FOUND", "字段暴露台账路径已变更，请重新校验后再发布。", [], 409
    );
  }

  if (!request.idempotencyKey && snapshot.batch) {
    // A batch import MUST carry an idempotency key: without it a retry after a
    // disconnect cannot be told apart from a second publish.
    throw new SemanticAssetValidationError(
      "SEMANTIC_IDEMPOTENCY_KEY_REQUIRED",
      "批量导入发布必须携带幂等键。",
      [],
      400
    );
  }

  const acquired = await acquirePublishLock(projectRoot, {
    validationId: request.validationId,
    releaseId: "pending"
  });
  if (!acquired) {
    const current = await readPublishCoordinatorLock(projectRoot);
    throw new SemanticAssetValidationError(
      "PUBLISH_IN_PROGRESS",
      formatPublishWindowBusy(current),
      [],
      409
    );
  }
  // The check before the lock avoids leaving a lock behind on a fast reject.
  // Repeat it inside the window: a writer that does not hold this lock can
  // open a journal between the two checks.
  let sourceGateWarnings: SemanticAssetWarning[] = [];
  try {
    if (options.afterLockAcquired) await options.afterLockAcquired();
    if (await isRecoveryRequired(projectRoot)) {
      throw new SemanticAssetValidationError(
        "semantic_recovery_required",
        "上一笔语义写入存在未决恢复日志，恢复核验完成前不允许发布。",
        [],
        409
      );
    }
    await assertNoUnsettledContentRelease(projectRoot);
    await migrateLegacyExposureLedgers(projectRoot);
    // REQ-0246 D1/D4 — 发布互斥临界区内、`openPromotingContentRelease`／
    // `createRecoveryJournal` 之前复跑同一门禁。任何 `acknowledgeQueryBindRisk`
    // 都不能越过 D1 拒绝；被拒绝的发布不会留下 promoting 记录或 journal。
    const sourceGate = await runSemanticAssetSourceGates(
      projectRoot,
      snapshot.files.map((file) => ({
        targetPath: file.targetPath,
        kind: file.kind,
        connectionId: file.connectionId,
        sourceName: file.sourceName,
        schema: file.schema,
        content: file.content
      }))
    );
    sourceGateWarnings = sourceGate.warnings;
    if (sourceGate.errors.length > 0) {
      const first = sourceGate.errors[0]!;
      throw new SemanticAssetValidationError(
        first.code,
        first.message,
        sourceGate.errors,
        422,
        undefined,
        {
          ...(first.nextSteps ? { nextSteps: first.nextSteps } : {}),
          ...(sourceGate.warnings.length > 0 ? { warnings: sourceGate.warnings } : {})
        }
      );
    }
  } catch (error) {
    try {
      await releasePublishLock(projectRoot);
    } catch (releaseError) {
      const message = releaseError instanceof Error ? releaseError.message : String(releaseError);
      console.error(
        `[lucy-semantic] failed to release the publish window after the in-window recovery check. ${message}`
      );
    }
    throw error;
  }

  const now = options.now ?? (() => new Date());
  const releaseId = newReleaseId();
  await acquirePublishLockReleaseId(projectRoot, releaseId);
  const createdAt = now().toISOString();
  // ★ L25-11 §7.2 (D20): an index retry is a NEW attempt of the SAME release.
  // The failed attempt is kept; the attempt id distinguishes them.
  const attemptId = `att_${randomUUID()}`;

  // ── Lucy v0.25 / L25-11 §7.2 (D14): the CAS plan digest ─────────────────
  //
  // The plan is REBUILT inside the publish window from the current disk state
  // and compared with the digest the operator confirmed. A global boolean
  // cannot express "the target set changed" — the digest can.
  let confirmedPlanDigest = request.planDigest;
  let confirmedImpact: string | undefined;
  if (snapshot.batch) {
    let rebuilt;
    try {
      rebuilt = await rebuildBatchPlan(projectRoot, snapshot, true);
      confirmedImpact = rebuilt.impactDigest;
    } catch (error) {
      await releasePublishLock(projectRoot);
      throw error;
    }
    if (!request.planDigest) {
      await releasePublishLock(projectRoot);
      throw new SemanticAssetValidationError(
        "SEMANTIC_PLAN_DIGEST_MISMATCH",
        "批量发布必须携带预览时的 planDigest。",
        [],
        409
      );
    }
    if (rebuilt.planDigest !== request.planDigest || rebuilt.changed.length > 0) {
      await releasePublishLock(projectRoot);
      throw new SemanticAssetValidationError(
        "SEMANTIC_PLAN_DIGEST_MISMATCH",
        "预览后计划已变化，请重新预览并确认。",
        [
          {
            code: "SEMANTIC_PLAN_DIGEST_MISMATCH",
            message:
              rebuilt.changed.length > 0
                ? `以下目标在预览后已被改动：${rebuilt.changed.join("、")}`
                : "计划内容已变化，请重新预览并确认。"
          }
        ],
        409
      );
    }
    // The confirmation covers an EXACT overwrite set. A changed set invalidates it.
    if (request.overwriteTargets) {
      const confirmed = [...request.overwriteTargets].sort();
      const actual = [...rebuilt.overwriteSet].sort();
      if (confirmed.join("\n") !== actual.join("\n")) {
        await releasePublishLock(projectRoot);
        throw new SemanticAssetValidationError(
          "SEMANTIC_PLAN_DIGEST_MISMATCH",
          "确认的覆盖集合与当前计划不一致，请重新预览并确认。",
          [
            {
              code: "SEMANTIC_PLAN_DIGEST_MISMATCH",
              message: `确认覆盖 ${confirmed.join("、") || "（无）"}，当前计划覆盖 ${actual.join("、") || "（无）"}。`
            }
          ],
          409
        );
      }
    }
    confirmedPlanDigest = rebuilt.planDigest;
  }

  // Overwrite check + manifest shadow gate (defer until we know which files
  // overwrite / conflict).
  //
  // ★ L25-11 §7.2 (D14): for a BATCH import the global boolean is NOT the
  // authorization any more — the confirmation is the plan digest, which
  // already covers the exact overwrite set. The boolean path stays for a
  // single-file legacy import that has no batch state.
  //
  // ★ P1-91 D2（OQ-5 已裁）— 双 409 门禁组合确认：
  // ① 目标文件已存在且未带 confirmOverwrite:true；② semanticSource 的
  // sourceName 命中该连接 Schema Manifest 表键且未带 allowManifestShadow:true。
  // 任一门禁阻断（未写盘）均保留 validation snapshot（不再删除），并以
  // data.pendingConfirmations 一次列齐全部待确认项，调用方可单次带齐重试。
  // 硬阻断仅非 batch 通道；batch（维护包）round-trip 不阻断，validate 已报 warnings。
  const overwriteSet = new Set<string>();
  for (const file of snapshot.files) {
    const oldText = await readExistingTextOrEmpty(projectRoot, file.targetPath);
    if (oldText.length > 0) overwriteSet.add(file.targetPath);
  }
  const shadowFiles: Array<{ connectionId: string; sourceName: string; targetPath: string }> = [];
  if (!snapshot.batch) {
    const shadowByConnection = new Map<string, Set<string>>();
    for (const file of snapshot.files) {
      if (file.kind !== "semanticSource" || !file.sourceName) continue;
      let names = shadowByConnection.get(file.connectionId);
      if (!names) {
        names = await manifestTableNamesForConnection(projectRoot, file.connectionId);
        shadowByConnection.set(file.connectionId, names);
      }
      if (names.has(file.sourceName)) {
        shadowFiles.push({
          connectionId: file.connectionId,
          sourceName: file.sourceName,
          targetPath: file.targetPath
        });
      }
    }
  }
  const pendingConfirmations: string[] = [];
  if (!snapshot.batch && overwriteSet.size > 0 && request.confirmOverwrite !== true) {
    pendingConfirmations.push("confirmOverwrite");
  }
  if (!snapshot.batch && shadowFiles.length > 0 && request.allowManifestShadow !== true) {
    pendingConfirmations.push("allowManifestShadow");
  }
  const snapshotQueryBindRisks = snapshot.queryBindRisks ?? [];
  if (
    !snapshot.batch &&
    snapshotQueryBindRisks.length > 0 &&
    request.acknowledgeQueryBindRisk !== true
  ) {
    pendingConfirmations.push("acknowledgeQueryBindRisk");
  }
  if (pendingConfirmations.length > 0) {
    const record: SemanticAssetReleaseRecord = {
      id: releaseId,
      createdAt,
      actor,
      status: "blocked",
      trigger, ...(consumption ? { consumption } : {}),
      connectionIds: Array.from(new Set(snapshot.files.map((f) => f.connectionId))),
      files: snapshot.files.map((f) => ({
        targetPath: f.targetPath,
        kind: f.kind,
        sha256: f.sha256,
        overwritten: false
      })),
      changedSources: snapshot.changedSources,
      diff: snapshot.diff,
      validation: { ok: false, results: [] }
    };
    await appendReleaseRecord(projectRoot, record);
    await releasePublishLock(projectRoot);
    // P1-91 D2 — 保留 snapshot（原 P1-90 F-b）：由既有 opportunistic prune 清理，
    // 幂等回放与 TOCTOU 复验不受影响。
    const nextSteps: string[] = [];
    if (pendingConfirmations.includes("confirmOverwrite")) {
      nextSteps.push("POST /api/semantic-assets/publish with { validationId, confirmOverwrite: true }");
    }
    if (pendingConfirmations.includes("allowManifestShadow")) {
      nextSteps.push(
        "POST /api/schema-manifests/<conn>/<schema>/tables",
        "POST /api/sources/<conn>/<schema>/<table>/import",
        `或携带 ${pendingConfirmations.join(" + ")}=true 重试 publish`,
        `DELETE /api/semantic-assets/overlay/<conn>/<sourceName>（清理同名 standalone）`
      );
    }
    if (pendingConfirmations.includes("acknowledgeQueryBindRisk")) {
      nextSteps.push(
        "POST /api/semantic-assets/publish with { validationId, acknowledgeQueryBindRisk: true }"
      );
    }
    if (pendingConfirmations.includes("allowManifestShadow")) {
      throw new SemanticAssetValidationError(
        "OVERLAY_MANIFEST_CONFLICT",
        "sourceName 与 Schema Manifest 表同名：落盘后将整体替换 manifest 定义（standalone shadow）。",
        [
          {
            code: "OVERLAY_MANIFEST_CONFLICT",
            message: `同名冲突：${shadowFiles.map((f) => `${f.connectionId}/${f.sourceName}`).join(", ")}`
          }
        ],
        409,
        record,
        {
          pendingConfirmations,
          nextSteps,
          // REQ-0126 — shadow 门禁优先抛错时仍须透出 query-bind 风险，否则 WebUI 确认面无勾选项。
          ...(snapshotQueryBindRisks.length > 0
            ? { queryBindRisks: snapshotQueryBindRisks, riskDigest: snapshot.riskDigest }
            : {})
        }
      );
    }
    if (pendingConfirmations.includes("confirmOverwrite")) {
      throw new SemanticAssetValidationError(
        "VALIDATION_GATE_FAILED",
        "存在已存在的目标文件，需先确认覆盖。",
        [
          {
            code: "VALIDATION_GATE_FAILED",
            message: `需要覆盖：${Array.from(overwriteSet).join(", ")}`
          }
        ],
        409,
        record,
        { pendingConfirmations, nextSteps, queryBindRisks: snapshotQueryBindRisks }
      );
    }
    throw new SemanticAssetValidationError(
      "QUERY_BIND_ACK_REQUIRED",
      "存在 query-bind 风险，发布前须确认 acknowledgeQueryBindRisk。",
      [
        {
          code: "QUERY_BIND_ACK_REQUIRED",
          message: snapshotQueryBindRisks
            .map((risk) => risk.message)
            .slice(0, 5)
            .join("；")
        }
      ],
      409,
      record,
      {
        pendingConfirmations,
        nextSteps,
        queryBindRisks: snapshotQueryBindRisks,
        riskDigest: snapshot.riskDigest
      }
    );
  }

  if (snapshotQueryBindRisks.length > 0 && snapshot.riskDigest) {
    const rebound = queryBindRiskDigest(snapshotQueryBindRisks);
    if (rebound !== snapshot.riskDigest) {
      await releasePublishLock(projectRoot);
      throw new SemanticAssetValidationError(
        "VALIDATION_SNAPSHOT_NOT_FOUND",
        "query-bind 风险摘要已变化，请重新 validate 后再发布。",
        [],
        409
      );
    }
  }

  // Re-run the gate (TOCTOU defense; never trust the client-only validation).
  let gate: ValidateGateResult;
  try {
    const issue = await sourceEditIssue(projectRoot,snapshot.files.map(f=>({targetPath:f.targetPath,text:f.content})));
    if (issue===INCOMPLETE_SCAN) throw new SemanticAssetValidationError("PATH_NOT_ALLOWED",issue,[],403);
    if (issue) throw new SemanticAssetValidationError("INVALID_MANIFEST",issue,[],409);
    gate = await runValidateGate(projectRoot, request.validationId, snapshot);
  } catch (error) {
    await cleanupSemanticPublishStaging(projectRoot, request.validationId).catch(() => undefined);
    await releasePublishLock(projectRoot);
    throw error;
  }
  const issues = collectValidationIssues(gate.results);

  // Spec 162 §8 / SC-24 — the existing TS/Python contract check is the gate.
  // Contract violations block the publish unless a time-boxed, audited
  // exemption covers them. The exemption never disables every check.
  const contractViolations: PublishGateViolation[] = [];
  for (const file of snapshot.files) {
    if (file.kind !== "semanticSource") continue;
    const parsed = readSemanticSourceColumns(file.content);
    contractViolations.push(
      ...checkColumnTypeContract(parsed.columns, file.targetPath).map((violation) => ({
        ...violation,
        connectionId: file.connectionId
      }))
    );
  }
  // REQ-030-012 / B1 — exposure.* on candidate complete state (SC-08／SC-16／SC-17／SC-29).
  contractViolations.push(
    ...(await collectExposureReferenceViolations(projectRoot, snapshot))
  );
  const exemptionValidation = validatePublishExemption(request.exemption ?? {}, now());
  const exemption = exemptionValidation.ok ? exemptionValidation.exemption : null;
  const gateVerdict = evaluatePublishGate(contractViolations, exemption, now());

  if (!gate.ok || !gateVerdict.allowed) {
    const blockingMessages = [
      ...issues.map((i) => i.message),
      ...gateVerdict.blocking.map((v) => v.message)
    ];
    const record: SemanticAssetReleaseRecord = {
      id: releaseId,
      createdAt,
      actor,
      status: "blocked",
      trigger, ...(consumption ? { consumption } : {}),
      connectionIds: Array.from(new Set(snapshot.files.map((f) => f.connectionId))),
      files: snapshot.files.map((f) => ({
        targetPath: f.targetPath,
        kind: f.kind,
        sha256: f.sha256,
        overwritten: false
      })),
      changedSources: snapshot.changedSources,
      diff: snapshot.diff,
      validation: { ok: false, results: gate.results },
      // SC-24 — the exemption that was considered is part of the audit trail,
      // including the reason it was rejected (expired / not applicable).
      contractGate: {
        violations: contractViolations,
        waived: gateVerdict.waived,
        blocking: gateVerdict.blocking,
        rejectedReason: gateVerdict.rejectedReason
          ?? (request.exemption && !exemption ? exemptionValidation.ok ? undefined : exemptionValidation.reason : undefined)
      }
    } as SemanticAssetReleaseRecord;
    await appendReleaseRecord(projectRoot, record);
    await cleanupSemanticPublishStaging(projectRoot, request.validationId);
    await releasePublishLock(projectRoot);
    await deleteSnapshot(projectRoot, request.validationId);
    throw new SemanticAssetValidationError(
      "VALIDATION_GATE_FAILED",
      `validate gate 失败：${blockingMessages.join("; ") || "见 results"}`,
      [
        ...issues.map((i) => ({
          code: "VALIDATION_GATE_FAILED" as const,
          message: i.message,
          filePath: i.filePath,
          line: i.line,
          column: i.column
        })),
        ...gateVerdict.blocking.map((v) => ({
          code: "CONTRACT_VIOLATION" as const,
          message: v.message,
          filePath: v.filePath
        }))
      ],
      422,
      record
    );
  }

  // REQ-0198 §2.8 (B3): Same-releaseId conflict adjudication inside the publish mutex
  // BEFORE any disk write, artifact overwrite, baseline advance, or OPEN generation switch.
  const candidateContentDigest = computeReleaseFilesContentDigest(snapshot.files);
  const existingReleases = await readSemanticAssetReleases(projectRoot);
  const priorSameId = existingReleases.records.find((r) => r.id === releaseId);
  if (priorSameId) {
    const priorContentDigest = computeReleaseFilesContentDigest(priorSameId.files);
    if (priorSameId.status === "published" && priorContentDigest === candidateContentDigest) {
      await cleanupSemanticPublishStaging(projectRoot, request.validationId).catch(() => undefined);
      await releasePublishLock(projectRoot);
      await deleteSnapshot(projectRoot, request.validationId).catch(() => undefined);
      return {
        release: priorSameId,
        replayed: true
      } as unknown as SemanticAssetPublishResponse;
    }
    await cleanupSemanticPublishStaging(projectRoot, request.validationId).catch(() => undefined);
    await releasePublishLock(projectRoot);
    throw new SemanticAssetValidationError(
      "SEMANTIC_RELEASE_ID_CONFLICT",
      `发布标识 ${releaseId} 已绑定不同内容清单，拒绝覆盖既有发布记录与基线。`,
      [
        {
          code: "SEMANTIC_RELEASE_ID_CONFLICT",
          message: `releaseId=${releaseId} content digest conflict (prior=${priorContentDigest.slice(0, 12)}, candidate=${candidateContentDigest.slice(0, 12)})`
        }
      ],
      409
    );
  }

  // Validation invokes KTX and can take time. Re-read both the plan and the
  // authoritative pending set before reserving *any* durable intent.
  if (snapshot.batch) {
    try {
      const latest = await readSnapshot(projectRoot, request.validationId);
      if (!latest?.batch || JSON.stringify(latest) !== JSON.stringify(snapshot) ||
          await resolveSemanticInstanceId(projectRoot) !== instanceId ||
          (await rebuildBatchPlan(projectRoot, latest, true)).planDigest !== confirmedPlanDigest) {
        throw new SemanticAssetValidationError("SEMANTIC_PLAN_DIGEST_MISMATCH",
          "校验期间批次或影响范围已变化，请重新预览。", [], 409);
      }
    } catch (error) {
      await cleanupSemanticPublishStaging(projectRoot, request.validationId).catch(() => undefined);
      await releasePublishLock(projectRoot);
      throw error;
    }
  }

  // The publish coordinator already excludes access.yaml mutations. Keep
  // admins.yaml serialized from the final duty check through all formal writes.
  // Slow validation runs outside this section, as does asynchronous reindex.
  const commit = async (): Promise<SemanticAssetPublishResponse> => {
    // ── Lucy v0.25 / L25-11 §7.2 (D15): reserve the idempotent intent ────────
    //
    // The intent is persisted BEFORE the journal and before the first write, so
    // a crash between the write and the response still leaves a durable record
    // of which release this idempotency key belongs to.
    if (request.idempotencyKey) {
      try {
        const clientKey = request.idempotencyKey;
        const reserve = () => registerSemanticIdempotencyKey(projectRoot, {
          instanceId,
          actor: keyActor,
          clientKey,
          planDigest: confirmedPlanDigest ?? `legacy:${request.validationId}`,
          releaseId,
          validationId: request.validationId
        });
        if (handoff) {
          const proof = await previewBatchConsumption(projectRoot, handoff.identity, request.validationId);
          if (proof.confirmationDigest !== handoff.receipt.confirmationDigest) {
            const { rejectHandoff } = await import("./semantic-batch-handoff.js");
            return rejectHandoff();
          }
        }
        handoff?.hooks?.claim(releaseId);
        const outcome = await reserve();
        if (outcome.kind === "replay") {
          // Another request already reserved this key: return its release.
          const existingRelease = await readSemanticAssetRelease(projectRoot, outcome.record.releaseId);
          if (existingRelease) {
            await checkReplay(outcome.record, existingRelease);
            await releasePublishLock(projectRoot);
            return { accepted: true, release: existingRelease };
          }
          throw new SemanticAssetValidationError(
            "SEMANTIC_IDEMPOTENCY_CONFLICT",
            "该幂等键已绑定另一个发布批次，请重试。",
            [],
            409
          );
        }
      } catch (error) {
        if (
          error instanceof SemanticIdempotencyConflictError
          || error instanceof SemanticIdempotencyCapacityError
        ) {
          await releasePublishLock(projectRoot);
          throw new SemanticAssetValidationError(
            error instanceof SemanticIdempotencyCapacityError
              ? "SEMANTIC_IDEMPOTENCY_CAPACITY"
              : "SEMANTIC_IDEMPOTENCY_CONFLICT",
            error.message,
            [],
            409
          );
        }
        if (handoff) await cleanupSemanticPublishStaging(projectRoot, request.validationId).catch(() => undefined);
        await releasePublishLock(projectRoot);
        throw error;
      }
    }

    // L25-15 — promoting record, then the pre-write snapshot, then the journal.
    // All three sit inside the publish window already held by this process.
    // A snapshot failure leaves the release promote_failed and writes no target.
    const promotingRecord: SemanticAssetReleaseRecord = {
      id: releaseId,
      createdAt,
      actor,
      status: "promoting",
      trigger, ...(consumption ? { consumption } : {}),
      connectionIds: Array.from(new Set(snapshot.files.map((file) => file.connectionId))),
      files: [],
      changedSources: snapshot.changedSources,
      diff: snapshot.diff,
      validation: { ok: true, results: gate.results },
      recoveryRequired: false,
      activationStatus: "unconfirmed",
      attemptId,
      ...(confirmedPlanDigest ? { planDigest: confirmedPlanDigest } : {}),
      ...(snapshot.batch?.batchId ? { batchId: snapshot.batch.batchId } : {}),
      ...(snapshot.batch?.scopeId ? { scopeId: snapshot.batch.scopeId } : {}),
      ...(request.idempotencyKey ? { idempotencyKey: request.idempotencyKey } : {})
    };
    await appendReleaseRecord(projectRoot, promotingRecord);
    try {
      const written = await writeSemanticReleaseSnapshot({
        projectRoot,
        releaseId,
        actor,
        entries: snapshot.files.map((file, order) => ({
          order,
          targetPath: file.targetPath,
          assetKind: file.kind === "schemaManifest" ? "manifest" : "overlay",
          ...(file.connectionId && file.schema && file.sourceName
            ? {
                identity: {
                  connectionId: file.connectionId,
                  schema: file.schema,
                  table: file.sourceName
                }
              }
            : {}),
          expectedNewDigest: file.sha256
        }))
      });
      const linked = await updateReleaseRecord(projectRoot, releaseId, {
        snapshotId: written.snapshotId
      });
      if (!linked?.snapshotId) {
        throw new SemanticReleaseSnapshotError(
          "semantic_snapshot_unavailable",
          "snapshotId 未能写入发布记录。"
        );
      }
    } catch (error) {
      await updateReleaseRecord(projectRoot, releaseId, {
        status: "promote_failed",
        activationStatus: "unconfirmed"
      }).catch(() => undefined);
      await releasePublishLock(projectRoot);
      throw new SemanticAssetValidationError(
        "semantic_snapshot_unavailable",
        error instanceof Error ? error.message : "批次前快照未能落盘，本次没有写入正式文件。",
        [],
        409
      );
    }

    // Promote: write each proposed file atomically. If any step fails we record
    // promote_failed and return. We must NOT trigger reindex.
    //
    // Lucy v0.25 / L25-11 §7.2 (D16/D17): the recovery journal is persisted
    // BEFORE the first target is written. Without it a failure in the middle of
    // the batch would leave the already-written targets in place with no record
    // of what the original content was — a partial publish that nobody can roll
    // back. On failure the journal is restored in reverse order.
    const releaseFiles: SemanticAssetReleaseFile[] = [];
    // REQ-0148 — 写盘前抓取受影响文件的盘面原文，作为「发布前口径」。
    // 确认集按单源度量定义比较（Schema Manifest 条目与独立源文件都参加），
    // 不使用 changedSources 整表名单，也不用整文件哈希。
    const executionBeforeFiles: SemanticExecutionFileText[] = [];
    for (const file of snapshot.files) {
      if (!file.targetPath.startsWith("semantic-layer/")) continue;
      const text = await readExistingTextOrEmpty(projectRoot, file.targetPath);
      executionBeforeFiles.push({ targetPath: file.targetPath, text: text.length > 0 ? text : null });
    }
    const executionSets = await computeSemanticExecutionSetsAsync(
      executionBeforeFiles,
      snapshot.files
        .filter((file) => file.targetPath.startsWith("semantic-layer/"))
        .map((file) => ({ targetPath: file.targetPath, text: file.content }))
    );
    let promoteFailed = false;
    let recoveryJournalId: string | null = null;
    try {
      const journal = await createRecoveryJournal(projectRoot, {
        releaseId,
        operationId: releaseId,
        actor,
        instanceId,
        targets: snapshot.files.map((file) => ({
          targetPath: file.targetPath,
          newContent: file.content
        }))
      });
      recoveryJournalId = journal.journalId;
      await updateReleaseRecord(projectRoot, releaseId, { recoveryJournalId: journal.journalId });
    } catch (error) {
      // A journal that cannot be persisted means the batch cannot be rolled
      // back: refuse to write anything at all. The promoting record must not
      // stay open, or the next content write is blocked forever.
      await updateReleaseRecord(projectRoot, releaseId, {
        status: "promote_failed",
        activationStatus: "unconfirmed"
      }).catch(() => undefined);
      await releasePublishLock(projectRoot);
      throw new SemanticAssetValidationError(
        "semantic_recovery_required",
        "无法创建恢复日志，本批次未写入任何文件。",
        [],
        409
      );
    }
    for (const [order, file] of snapshot.files.entries()) {
      try {
        // ★ L25-11 §7.2: re-check the target's baseline right before the
        // replace. The plan digest was verified earlier in this same window,
        // but the write itself must not land on a target that moved in between.
        if (snapshot.batch) {
          const expected = snapshot.batch.targetDigests.find(
            (target) => target.path === file.targetPath
          );
          const currentDigest = await readTargetDigest(projectRoot, file.targetPath);
          if (expected && expected.digest !== currentDigest) {
            throw new SemanticAssetValidationError(
              "SEMANTIC_PLAN_DIGEST_MISMATCH",
              `目标 ${file.targetPath} 在写入前已被改动，本批次已停止。`,
              [
                {
                  code: "SEMANTIC_PLAN_DIGEST_MISMATCH",
                  message: `目标 ${file.targetPath} 的基线与预览不一致，请重新预览。`
                }
              ],
              409
            );
          }
        }
        const { overwritten } = await promoteFile(projectRoot, file.targetPath, file.content);
        releaseFiles.push({
          targetPath: file.targetPath,
          kind: file.kind,
          sha256: file.sha256,
          overwritten
        });
        if (recoveryJournalId) {
          await markRecoveryEntryApplied(projectRoot, recoveryJournalId, order);
        }
      } catch (error) {
        promoteFailed = true;
        // Rollback first. A failure-record write must not be able to skip it
        // (Spec §7.2). The window stays held until the restore finishes or
        // `recovery_required` is persisted.
        let restoreRequired = false;
        if (recoveryJournalId) {
          try {
            const restore = options.restoreImpl ?? restoreRecoveryJournal;
            const restored = await restore(projectRoot, recoveryJournalId);
            if (!restored || restored.recoveryRequired) {
              restoreRequired = true;
              console.error(
                `[lucy-semantic] recovery restore incomplete for release ${releaseId}; ` +
                  "publishing and manual reindex stay closed until it is resolved"
              );
            }
          } catch (restoreError) {
            restoreRequired = true;
            const message = restoreError instanceof Error ? restoreError.message : String(restoreError);
            console.error(
              `[lucy-semantic] release ${releaseId} restore threw during promote failure. ${message}`
            );
            try {
              await markRecoveryJournalBlocked(projectRoot, recoveryJournalId, message);
            } catch (blockError) {
              const blockMessage = blockError instanceof Error ? blockError.message : String(blockError);
              console.error(
                `[lucy-semantic] release ${releaseId} could not persist recovery_required. ${blockMessage}`
              );
            }
          }
        }
        try {
          const failedRecord: SemanticAssetReleaseRecord = {
            id: releaseId,
            createdAt,
            actor,
            status: "promote_failed",
            trigger, ...(consumption ? { consumption } : {}),
            connectionIds: Array.from(new Set(snapshot.files.map((f) => f.connectionId))),
            files: releaseFiles,
            changedSources: snapshot.changedSources,
            diff: snapshot.diff,
            validation: { ok: true, results: gate.results },
            recoveryRequired: restoreRequired,
            activationStatus: "unconfirmed",
            attemptId: attemptId,
            ...(confirmedPlanDigest ? { planDigest: confirmedPlanDigest } : {}),
            ...(snapshot.batch?.batchId ? { batchId: snapshot.batch.batchId } : {}),
            ...(snapshot.batch?.scopeId ? { scopeId: snapshot.batch.scopeId } : {}),
            ...(request.idempotencyKey ? { idempotencyKey: request.idempotencyKey } : {})
          };
          await updateReleaseRecord(projectRoot, releaseId, {
            status: "promote_failed",
            files: releaseFiles,
            changedSources: snapshot.changedSources,
            diff: snapshot.diff,
            validation: { ok: true, results: gate.results },
            recoveryRequired: restoreRequired,
            activationStatus: "unconfirmed",
            attemptId
          });
          if (options.recordPromoteFailureImpl) {
            await options.recordPromoteFailureImpl(projectRoot, failedRecord);
          }
        } catch (recordError) {
          const message = recordError instanceof Error ? recordError.message : String(recordError);
          console.error(
            `[lucy-semantic] release ${releaseId} could not persist promote_failed; rollback was not skipped. ${message}`
          );
        }
        await cleanupSemanticPublishStaging(projectRoot, request.validationId).catch(() => undefined);
        try {
          await releasePublishLock(projectRoot);
        } catch (releaseError) {
          const message = releaseError instanceof Error ? releaseError.message : String(releaseError);
          console.error(
            `[lucy-semantic] release ${releaseId} failed to release the publish window after promote rollback. ${message}`
          );
        }
        await deleteSnapshot(projectRoot, request.validationId).catch(() => undefined);
        throw error;
      }
    }

    // ★ L25-11 §7.2 (D16): the files are saved, but the journal is NOT closed.
    // It stays open in the "files saved, activation not yet proven" phase until
    // the mirror, the index, the final digest and the terminal evidence are all
    // durable. Closing it here would declare the batch finished while its
    // activation is still unknown.
    if (recoveryJournalId) {
      await markRecoveryJournalFilesSaved(projectRoot, recoveryJournalId);
    }

    // Promote succeeded — record `reindexing` and return immediately.
    const reindexingRecord = await updateReleaseRecord(projectRoot, releaseId, {
      status: "reindexing",
      files: releaseFiles,
      changedSources: snapshot.changedSources,
      diff: snapshot.diff,
      validation: { ok: true, results: gate.results },
      recoveryRequired: false,
      activationStatus: "unconfirmed",
      attemptId,
      // P1-91 D2 — 放行落盘后响应含 shadow 警示与清理指引（同名覆盖已确认）。
      ...(sourceGateWarnings.length > 0 ? { warnings: sourceGateWarnings } : {}),
      ...(shadowFiles.length > 0
        ? {
            shadowWarnings: shadowFiles.map((f) => ({
              code: "MANIFEST_SHADOW" as const,
              message: `已确认覆盖同名 Manifest 表 ${f.connectionId}/${f.sourceName}（standalone shadow）；如需回落 manifest 定义，可走 DELETE /api/semantic-assets/overlay/${f.connectionId}/${f.sourceName}`,
              filePath: f.targetPath
            }))
          }
        : {}),
      ...(snapshotQueryBindRisks.length > 0 && request.acknowledgeQueryBindRisk
        ? {
            queryBindAcknowledged: true,
            queryBindRiskDigest: snapshot.riskDigest
          }
        : {})
    });
    if (!reindexingRecord) {
      await releasePublishLock(projectRoot);
      throw new SemanticAssetValidationError(
        "semantic_snapshot_unavailable",
        "promoting 记录在转入重建索引前消失，本次没有继续写入。",
        [],
        409
      );
    }
    await recordConfigChange({
      filePath: "semantic-layer/",
      changeType: "semantic_publish",
      assetKind: "publish",
      actor: actor,
      ...attribution,
      targetId: releaseId,
      operation: "publish",
      requestId: request.validationId,
      oldSummary: { releaseId, changedSources: snapshot.changedSources.length },
      newSummary: {
        releaseId,
        ...(consumption ? { batchId: consumption.batchId, creator: consumption.creator, delegationId: consumption.delegationId } : {}),
        fileCount: releaseFiles.length,
        connections: reindexingRecord.connectionIds,
        validateOk: gate.ok,
        warningCodes: sourceGateWarnings.map((warning) => warning.code)
      },
      diff: snapshot.diff
    });

    const capacity = await assessMultiYaml(
      snapshot.files.map((file) => ({
        path: file.targetPath,
        text: file.content
      }))
    );

    // Snapshot is consumed; clean it up.
    await deleteSnapshot(projectRoot, request.validationId);
    // Staging must be removed once the formal files are in place.
    await cleanupSemanticPublishStaging(projectRoot, request.validationId).catch(() => undefined);

    schedulePublishIndex({
      projectRoot, releaseId, attemptId, actor, snapshot, releaseFiles, executionSets,
      recoveryJournalId, options, confirmedImpact, confirmedPlanDigest, handoff
    });
    // `promoteFailed` is checked in case the await above threw — unreachable
    // here but keeps the linter quiet.
    void promoteFailed;

    return {
      accepted: true,
      release: reindexingRecord,
      capacity,
      ...(sourceGateWarnings.length > 0 ? { warnings: sourceGateWarnings } : {})
    };
  };
  return handoff ? (await import("./auth/admins-store.js")).withAdminsWrite(commit) : commit();
}

/** A retry may activate exactly the original confirmed postimage. Nothing
 * outside the promoted set, including the workbench baseline, can change. */
function indexBinding(impact: string, files: readonly Pick<SemanticAssetReleaseFile, "targetPath" | "kind" | "sha256">[],
  previous: readonly { path: string; digest: string | null }[]) {
  const original = new Map(previous.map(t => [t.path, t.digest]));
  return sha256(JSON.stringify([impact, files.map(f => [
    f.targetPath, f.kind, original.get(f.targetPath), f.sha256
  ])]));
}

/** W-B only. The single-use failed attempt id acts as CAS, never as a new
 * publish key. Only the explicit retry path can start another index attempt.
 * No staging, file promotion or grant inheritance from the builder. */
export async function retryConsumedBatchIndex(
  projectRoot: string, identity: ConsumerIdentity, input: ConsumptionRequest,
  expected: { release_id: string; failed_attempt_id: string },
  hooks: { verify: (record: SemanticAssetReleaseRecord) => void; settle: ConsumptionHooks["settle"] }
) {
  const { rejectHandoff } = await import("./semantic-batch-handoff.js");
  const { withAdminsWrite } = await import("./auth/admins-store.js");
  const load = () => consumeSemanticBatch(projectRoot, identity, input, "replayOnly");
  const prior = await load();
  if (prior.id !== expected.release_id || prior.status !== "reindex_failed" ||
      prior.attemptId !== expected.failed_attempt_id) return rejectHandoff();
  if (!await acquirePublishLock(projectRoot, { validationId: input.validationId, releaseId: prior.id }))
    throw new SemanticAssetValidationError("PUBLISH_IN_PROGRESS", "发布窗口正忙。", [], 409);
  let scheduled = false;
  try {
    if (await isRecoveryRequired(projectRoot))
      throw new SemanticAssetValidationError("semantic_recovery_required", "请先核验未决恢复任务。", [], 409);
    await assertNoUnsettledContentRelease(projectRoot);
    const proof = prior.consumption!;
    const journal = await readRecoveryJournal(projectRoot, prior.recoveryJournalId ?? "");
    if (!proof.indexDigest || !journal || journal.journalId !== prior.recoveryJournalId ||
        journal.actor !== identity.userId || journal.instanceId !== proof.instanceId ||
        journal.operationId !== prior.id || journal.releaseId !== prior.id ||
        journal.status !== "open" || journal.phase !== "activation_pending" || journal.recoveryRequired ||
        prior.recoveryRequired !== false || prior.activationStatus !== "unconfirmed" || prior.terminalAuditPending ||
        prior.reindex?.ok !== false || prior.files.length !== journal.entries.length ||
        JSON.stringify(prior.files.map(f => f.targetPath).sort()) !== JSON.stringify(proof.candidates))
      return rejectHandoff();
    const impact = await readBatchImpact(projectRoot, true);
    const confirmedImpact = batchImpactDigest(impact, prior.files);
    const all = [...new Set([...proof.candidates, ...impact.changes.map(change => change.logicalPath)])].sort();
    if (JSON.stringify(all) !== JSON.stringify(proof.effectiveTargets) ||
        indexBinding(confirmedImpact, prior.files, journal.entries.map(e => ({
          path: e.targetPath, digest: e.originalDigest
        }))) !== proof.indexDigest || !(await verifyFinalTargetDigests(projectRoot, prior.files)).ok)
      return rejectHandoff();
    const before: SemanticExecutionFileText[] = [];
    const files: ValidationSnapshot["files"] = [];
    const { configDir } = await resolveContentPaths(projectRoot);
    for (const [i, file] of prior.files.entries()) {
      const entry = journal.entries[i];
      const original = entry.originalBase64 === null ? null : Buffer.from(entry.originalBase64, "base64").toString("utf8");
      const content = await readFile(path.join(configDir, file.targetPath), "utf8");
      if (entry.targetPath !== file.targetPath || entry.expectedNewDigest !== file.sha256 ||
          (original === null ? null : sha256(original)) !== entry.originalDigest ||
          sha256(content) !== file.sha256 || file.kind === "fieldExposure") return rejectHandoff();
      before.push({ targetPath: file.targetPath, text: original });
      files.push({ ...file, content, connectionId: file.targetPath.split("/")[1], originalFilename: path.basename(file.targetPath) });
    }
    const snapshot = { files, changedSources: prior.changedSources, diff: prior.diff ?? "",
      validationId: input.validationId, createdAt: prior.createdAt };
    const executionSets = await computeSemanticExecutionSetsAsync(before, files.map(f => ({ targetPath: f.targetPath, text: f.content })));
    return await withAdminsWrite(async () => {
      // Linearize the latest consumer authority, attempt and operation check
      // with the durable transition. The original publish coordinator stays
      // held by the scheduled indexer through terminal audit and activation.
      const current = await load();
      if (JSON.stringify(current) !== JSON.stringify(prior)) return rejectHandoff();
      hooks.verify(current);
      const attemptId = `att_${randomUUID()}`;
      const accepted = await updateReleaseRecord(projectRoot, current.id, {
        status: "reindexing", attemptId, reindex: undefined,
        failedIndexAttempts: [...(current.failedIndexAttempts ?? []),
          { attemptId: expected.failed_attempt_id, exitCode: current.reindex!.exitCode }]
      });
      if (!accepted) return rejectHandoff();
      schedulePublishIndex({ projectRoot, releaseId: current.id, attemptId, actor: identity.userId,
        snapshot, releaseFiles: current.files, executionSets, recoveryJournalId: journal.journalId,
        options: {}, confirmedImpact, confirmedPlanDigest: input.planDigest,
        handoff: { receipt: proof, hooks: { settle: hooks.settle } } });
      scheduled = true;
      return accepted;
    });
  } finally {
    if (!scheduled) await releasePublishLock(projectRoot);
  }
}

// Both initial publication and an explicitly authorized retry use the same
// index, activation, terminal audit, execution settlement and release logic.
function schedulePublishIndex({
  projectRoot, releaseId, attemptId, actor, snapshot, releaseFiles, executionSets,
  recoveryJournalId, options, confirmedImpact, confirmedPlanDigest, handoff
}: {
  projectRoot: string; releaseId: string; attemptId: string; actor: string;
  snapshot: ValidationSnapshot; releaseFiles: SemanticAssetReleaseFile[];
  executionSets: SemanticExecutionSourceSets;
  recoveryJournalId: string | null; options: NonNullable<Parameters<typeof publishSemanticAssets>[2]>;
  confirmedImpact?: string; confirmedPlanDigest?: string;
  handoff?: { receipt: BatchConsumptionReceipt; hooks?: Pick<ConsumptionHooks, "settle"> };
}) {
    const managedAtLock = managedExecution();
    const consumption = handoff?.receipt;
    const attribution = consumption
      ? { actorType: "mcp_control_plane" as const, source: "semantic_batch_consumer", delegatedFrom: consumption.issuer }
      : { actorType: "ui_admin" as const, source: "publish_workbench_api" };
    // Kick off async reindex; do NOT await. The publish lock stays held until
    // the terminal evidence is durable (L25-11 §7.2 / D23). Releasing it when
    // the index command returns would let another writer in before the digest
    // check, the terminal audit, `published` and the journal completion.
    const reindexImpl = options.reindexImpl ?? reindexProject;
    const reloadImpl = options.reloadCatalogImpl ?? reloadCatalog;
    const persistReindexFailure = async (
      reindex: { ok: false; exitCode: number; stdout?: string; stderr?: string }
    ) => {
      if (recoveryJournalId) {
        await markRecoveryJournalActivationPending(projectRoot, recoveryJournalId);
      }
      await updateReleaseRecord(projectRoot, releaseId, {
        status: "reindex_failed",
        reindex,
        recoveryRequired: false,
        activationStatus: "unconfirmed",
        attemptId
      });
      await reloadCatalog(projectRoot).catch(() => undefined);
    };
    const persistTerminalFailure = async (message: string) => {
      console.error(
        `[lucy-semantic] release ${releaseId} failed after the index succeeded; ` +
          `publishing stays closed until the journal is resolved. ${message}`
      );
      if (recoveryJournalId) {
        await markRecoveryJournalBlocked(projectRoot, recoveryJournalId, message);
      }
      await updateReleaseRecord(projectRoot, releaseId, {
        status: "promote_failed",
        recoveryRequired: true,
        activationStatus: "unconfirmed",
        attemptId
      });
      await reloadCatalog(projectRoot).catch(() => undefined);
    };
    const runReindex = async () => {
      let settled = false;
      // Index-command failure leaves the journal activation-pending so the index
      // can be retried. Anything after a successful index (digest I/O, terminal
      // audit, journal completion) closes publishing instead.
      let stage: "index" | "after_index" = "index";
      /** Strat-B: shared index mutate started after STOP／DRAIN; index failure may RESUME. */
      let admissionStoppedForReindex = false;
      let indexSwitch: ReturnType<typeof beginSharedIndexSwitch> | undefined;
      let indexReady = false;
      const needsReload = managedAtLock || executionSets.changed.length > 0 || executionSets.described.length > 0;
      try {
        await notePublishPhase(projectRoot, "reindexing");
        // Spec §5.3 — capture the content version that is about to be consumed
        // BEFORE the index reads the content root. Reading the disk after the
        // index returns and calling that the consumed version would register
        // whatever happens to be on disk at that moment, including a change
        // that landed during the index and was never consumed.
        const indexConsumption = await beginPublishConsumptionEvidence(projectRoot, attemptId, releaseId);
        // D23／SC-26 Strat-B：改写共享索引前必须 STOP →（可观测）DRAIN，禁止 OPEN 下混代。
        // 与手动 reindex 共用 armSharedIndexMutationBarrier。
        indexSwitch = beginSharedIndexSwitch();
        await indexSwitch.drain();
        const armed = await armSharedIndexMutationBarrier({ projectRoot });
        if (!armed) {
          await persistReindexFailure({
            ok: false,
            exitCode: 1,
            stderr: "admission_stop_failed:shared_index_barrier"
          });
          settled = true;
          return;
        }
        admissionStoppedForReindex = true;
        let reindexResult;
        try {
          reindexResult = await reindexImpl(projectRoot, { force: false });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          // The files stay saved; the activation is NOT confirmed. The journal
          // stays open in the activation-pending phase so the index can be retried
          // without rolling back a write that actually landed.
          await persistReindexFailure({ ok: false, exitCode: 1, stderr: message });
          // 索引失败：统一走 settle；仅当 upstream==serving 才 RESUME（SC-26）。
          if (admissionStoppedForReindex) {
            await settleSharedIndexMutationBarrier({
              projectRoot,
              outcome: "index_failed"
            }).catch((resumeErr) => {
              console.error(
                `[lucy-semantic] field-exposure settle(index_failed) after reindex throw failed for ${releaseId}:`,
                resumeErr instanceof Error ? resumeErr.message : resumeErr
              );
            });
          }
          settled = true;
          return;
        }
        const ok = reindexResult.exitCode === 0;
        if (!ok) {
          await persistReindexFailure({
            ok: false,
            exitCode: reindexResult.exitCode,
            stdout: redactText(reindexResult.stdout),
            stderr: redactText(reindexResult.stderr)
          });
          if (admissionStoppedForReindex) {
            await settleSharedIndexMutationBarrier({
              projectRoot,
              outcome: "index_failed"
            }).catch((resumeErr) => {
              console.error(
                `[lucy-semantic] field-exposure settle(index_failed) after reindex fail failed for ${releaseId}:`,
                resumeErr instanceof Error ? resumeErr.message : resumeErr
              );
            });
          }
          settled = true;
          return;
        }

        stage = "after_index";
        // 索引 mutate 已成功：耐久拉开 upstream≠serving，激活确认前禁任何 index_failed→OPEN。
        await markUpstreamIndexAdvanced({ projectRoot }).catch(() => undefined);
        await notePublishPhase(projectRoot, "verify_digest");
        // The index succeeded — now the remaining evidence must be verified before
        // `published` may be written (L25-11 §7.2). The lock is still held.
        const digestCheck = await verifyFinalTargetDigests(projectRoot, snapshot.files);
        if (confirmedImpact && batchImpactDigest(await readBatchImpact(projectRoot, true), snapshot.files) !== confirmedImpact) {
          throw new Error("索引期间待发布内容发生变化，无法确认本次生效范围。");
        }
        if (!digestCheck.ok) {
          // The formal files or the runtime mirror do not match the plan: stop,
          // restore this batch and do NOT claim a success. A restore that throws
          // before it can mark the journal must still leave `recovery_required`,
          // not an activation-pending journal that the next publish would skip.
          const restore = options.restoreImpl ?? restoreRecoveryJournal;
          if (recoveryJournalId) {
            try {
              const restored = await restore(projectRoot, recoveryJournalId);
              if (!restored || restored.recoveryRequired) {
                console.error(
                  `[lucy-semantic] release ${releaseId} failed its final digest check and could not be restored; ` +
                    "publishing and manual reindex stay closed until it is resolved"
                );
              }
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              console.error(
                `[lucy-semantic] release ${releaseId} failed its final digest check and the restore threw; ` +
                  "the journal stays recovery_required"
              );
              await markRecoveryJournalBlocked(projectRoot, recoveryJournalId, message);
            }
          }
          await updateReleaseRecord(projectRoot, releaseId, {
            status: "promote_failed",
            recoveryRequired: true,
            activationStatus: "unconfirmed",
            attemptId
          });
          // 索引已成功消费新定义：STOP + upstream≠serving（SC-26）；禁后续误 OPEN。
          await settleSharedIndexMutationBarrier({
            projectRoot,
            outcome: "index_succeeded_keep_stop"
          }).catch(() => undefined);
          await reloadCatalog(projectRoot).catch(() => undefined);
          settled = true;
          return;
        }

        await notePublishPhase(projectRoot, "terminal");
        // Reload the catalog before claiming published. A failed reload leaves
        // the journal activation-pending so the index can be retried; it must
        // not complete the journal or write `published`.
        try {
          await reloadImpl(projectRoot);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await persistReindexFailure({ ok: false, exitCode: 1, stderr: message });
          // 索引已成功：保持 STOP，禁止失败后 OPEN 混代。
          await settleSharedIndexMutationBarrier({
            projectRoot,
            outcome: "index_succeeded_keep_stop"
          }).catch(() => undefined);
          settled = true;
          return;
        }
        if (options.beforeTerminalAudit) await options.beforeTerminalAudit();

        // Terminal status stays unconfirmed until ServingGeneration activation succeeds
        // (activationStatus 与激活成败同进退；禁止先写 confirmed 再激活失败)。
        await updateReleaseRecord(projectRoot, releaseId, {
          status: "published",
          reindex: {
            ok: true,
            exitCode: reindexResult.exitCode,
            stdout: redactText(reindexResult.stdout),
            stderr: redactText(reindexResult.stderr)
          },
          recoveryRequired: false,
          activationStatus: "unconfirmed",
          terminalAuditPending: true,
          attemptId
        });
        // REQ-030-012 — 激活确认后原子切换 ServingGeneration（Strat-B）；台账仅此时生效。
        // 失败则 STOP_ADMISSION（SC-26）：禁止索引已消费新定义却仍 OPEN 旧 serving。
        let activationConfirmed = false;
        try {
          await activateFieldExposureServingFromSnapshot(projectRoot, snapshot, releaseId);
          activationConfirmed = true;
        } catch (err) {
          console.error(
            `[lucy-semantic] field-exposure serving activation failed for ${releaseId}:`,
            err instanceof Error ? err.message : err
          );
          await settleSharedIndexMutationBarrier({
            projectRoot,
            outcome: "index_succeeded_keep_stop"
          }).catch((stopErr) => {
            console.error(
              `[lucy-semantic] field-exposure settle(index_succeeded_keep_stop) failed for ${releaseId}:`,
              stopErr instanceof Error ? stopErr.message : stopErr
            );
          });
        }

        if (activationConfirmed) {
          // The terminal audit / history / status are persisted INSIDE the same
          // critical section, before the journal is completed.
          await recordConfigChange({
            filePath: "semantic-layer/",
            changeType: "semantic_publish_terminal",
            assetKind: "publish",
            actor: actor,
            ...attribution,
            targetId: releaseId,
            operation: "publish_terminal",
            // L25-15 §8.1 — the terminal audit identity of this attempt. The
            // audit store refuses a duplicate key, so a startup replay cannot
            // append a second success audit.
            idempotencyKey: semanticTerminalAuditKey(releaseId, attemptId),
            requestId: snapshot.validationId,
            oldSummary: { releaseId, attemptId },
            newSummary: {
              releaseId,
              attemptId,
              ...(consumption ? { batchId: consumption.batchId, creator: consumption.creator, delegationId: consumption.delegationId } : {}),
              fileCount: releaseFiles.length,
              activationStatus: "confirmed",
              ...(confirmedPlanDigest ? { planDigest: confirmedPlanDigest } : {})
            },
            diff: snapshot.diff
          });
          await updateReleaseRecord(projectRoot, releaseId, {
            activationStatus: "confirmed",
            terminalAuditPending: false,
            // REQ-0183 — grain-only or no-op overlay publishes carry no measure
            // or description change: no execution settlement is needed, so the
            // release must reach a confirmed execution status for the publish
            // authority to serve queries.
            ...(!needsReload
              ? { semanticExecutionStatus: "confirmed" as const }
              : {})
          });
          // Only now is every applicable evidence durable: close the journal.
          if (recoveryJournalId) {
            await completeRecoveryJournal(projectRoot, recoveryJournalId);
          }
          // Spec §5.3 — the baseline advance belongs to the SAME serial window as
          // the terminal verification, the terminal audit and the `published`
          // record. It is a compare-and-swap: if the generation moved while the
          // index ran, the newer evidence wins and this attempt is marked
          // uncertain instead of overwriting it.
          await commitPublishConsumptionEvidence(projectRoot, attemptId, releaseId, indexConsumption);
          // REQ-030-025 D5/D10/D14/O3 — 正式发布成功后的咨询性 publish smoke；
          // 入队失败或 smoke FAIL 绝不回滚已发布 YAML。
          try {
            const smokeDomains = mapImpactToEvalDomains(releaseFiles.map((file) => file.targetPath));
            if (smokeDomains.length > 0) {
              void enqueuePublishSmoke({
                projectRoot,
                domains: smokeDomains,
                triggerReason: "post-publish advisory smoke",
                triggeredBy: actor
              }).catch((smokeError) => {
                console.error(
                  "[lucy-eval] publish smoke enqueue failed (advisory; publish is not rolled back):",
                  smokeError instanceof Error ? smokeError.message : smokeError
                );
              });
            }
          } catch (smokeError) {
            console.error(
              "[lucy-eval] publish smoke mapping failed (advisory; publish is not rolled back):",
              smokeError instanceof Error ? smokeError.message : smokeError
            );
          }
          // REQ-0148 — 正式发布终态：索引确认之后自动装载一次执行层。
          // 重载窗从停止前握到内部读回结束；失败只留下问数面失败，不把索引
          // 打回未确认，也不回滚已发布 YAML。无定义且无描述变化时不重载。
          if (needsReload) {
            try {
              const result = await settleSemanticExecution({
                managedAtLock,
                projectRoot,
                releaseId,
                actor,
                trigger: "publish",
                changed: executionSets.changed,
                acceptedBySource: executionSets.acceptedBySource,
                described: executionSets.described,
                describedTotal: executionSets.describedTotal,
                readbackTruncated: executionSets.readbackTruncated,
                updateReleaseRecord
              });
              indexReady = result.status === "confirmed";
            } catch (settleError) {
              console.error(
                `[lucy-semantic] release ${releaseId} semantic execution settlement threw:`,
                settleError instanceof Error ? settleError.message : settleError
              );
            }
          } else {
            indexReady = true;
          }
        } else {
          await updateReleaseRecord(projectRoot, releaseId, {
            activationStatus: "unconfirmed",
            terminalAuditPending: false
          });
          // Index already succeeded: keep journal activation-pending for retry; do not
          // claim terminal success or advance baseline while STOP holds the mismatch.
          if (recoveryJournalId) {
            await markRecoveryJournalActivationPending(projectRoot, recoveryJournalId).catch(
              () => undefined
            );
          }
        }
        settled = true;
      } catch (error) {
        if (!settled) {
          const message = error instanceof Error ? error.message : String(error);
          try {
            if (stage === "index") {
              await persistReindexFailure({ ok: false, exitCode: 1, stderr: message });
              if (admissionStoppedForReindex) {
                await settleSharedIndexMutationBarrier({
                  projectRoot,
                  outcome: "index_failed"
                }).catch(() => undefined);
              }
            } else {
              await persistTerminalFailure(message);
              // 索引成功后的任意失败：STOP + upstream≠serving，禁止 OPEN 混代。
              await settleSharedIndexMutationBarrier({
                projectRoot,
                outcome: "index_succeeded_keep_stop"
              }).catch(() => undefined);
            }
          } catch (persistError) {
            const persistMessage = persistError instanceof Error ? persistError.message : String(persistError);
            console.error(
              `[lucy-semantic] release ${releaseId} could not persist its terminal state. ${persistMessage}`
            );
          }
        }
      } finally {
        indexSwitch?.finish(indexReady ? "ready" : "failed");
        try {
          if (handoff?.hooks) {
            try {
              const current = await readSemanticAssetRelease(projectRoot, releaseId);
              if (current) handoff.hooks.settle(current);
            } catch {
              console.error("[lucy-semantic] 发布回执等待同键重放或启动核实");
            }
          }
          if (options.beforeLockRelease) await options.beforeLockRelease();
        } finally {
          try {
            await releasePublishLock(projectRoot);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.error(
              `[lucy-semantic] release ${releaseId} failed to release the publish window; ` +
                `the holder is kept so a later attempt can retry. ${message}`
            );
          }
        }
      }
    };
    const scheduleReindex =
      typeof setImmediate === "function"
        ? setImmediate
        : (fn: () => void) => setTimeout(fn, 0);
    scheduleReindex(() => {
      void runReindex();
    });
}

/**
 * Verify that every written target still carries the content the plan
 * committed, in BOTH the formal content root and the runtime mirror.
 *
 * ★ L25-11 §7.2 (D20): `published` requires the formal files and the runtime
 * mirror to agree with the target digest. An index command that exited 0 says
 * nothing about that.
 */
async function verifyFinalTargetDigests(
  projectRoot: string,
  files: ReadonlyArray<{ targetPath: string; sha256: string }>
): Promise<{ ok: boolean; mismatches: string[] }> {
  const mismatches: string[] = [];
  const contentPaths = await resolveContentPaths(projectRoot);
  const legacyLayout = path.resolve(contentPaths.configDir) === path.resolve(projectRoot);

  for (const file of files) {
    const formalAbs = path.resolve(contentPaths.configDir, file.targetPath);
    const formal = await readFile(formalAbs, "utf8").catch(() => null);
    if (formal === null || sha256(formal) !== file.sha256) {
      mismatches.push(file.targetPath);
      continue;
    }
    if (legacyLayout) continue; // No separate mirror in the legacy sibling layout.
    // REQ-0183 D-G8 — field-exposure ledgers are intentionally not mirrored to
    // the ktx sibling view (ktx 0.16 fails to compile them); the general mirror
    // and the targeted publish sync both skip `_exposure`. The final digest
    // check must apply the same rule or a ledger publish always fails here.
    if (isExposureLedgerRelPath(file.targetPath)) continue;
    const mirrorAbs = path.resolve(projectRoot, file.targetPath);
    const mirrored = await readFile(mirrorAbs, "utf8").catch(() => null);
    if (mirrored === null || sha256(mirrored) !== file.sha256) {
      mismatches.push(`${file.targetPath}（运行镜像）`);
    }
  }
  return { ok: mismatches.length === 0, mismatches };
}

/**
 * Rebuild the batch plan from the CURRENT disk state and compare it with the
 * digest the operator confirmed (L25-11 §7.2, D14).
 *
 * The digest covers the candidates, the exact target set, each target's
 * expected digest (including the "target did not exist" marker) and the
 * overwrite set. A single changed target invalidates the confirmation.
 */
async function rebuildBatchPlan(
  projectRoot: string,
  snapshot: ValidationSnapshot,
  bypassCache: boolean
) {
  const batch = snapshot.batch!;
  const pending = await readBatchImpact(projectRoot, bypassCache).catch(() => {
    throw new SemanticAssetValidationError("SEMANTIC_PLAN_DIGEST_MISMATCH",
      "无法核对完整待发布清单，请先在发布工作台核对基线和未解析的文件。", [], 409);
  });
  const impactDigest = batchImpactDigest(pending, snapshot.files);
  const digestInput = computeBatchPlanDigestInput({
    candidates: snapshot.files.map((file) => ({
      targetPath: file.targetPath,
      content: file.content
    })),
    candidateDigest: batch.candidateDigest,
    scopeId: batch.scopeId,
    binding: { batchId: batch.batchId, validationId: snapshot.validationId,
      actor: batch.actor, instanceId: batch.instanceId, impactDigest },
    refs: batch.refs,
    dependencies: batch.dependencies,
    targetDigests: batch.targetDigests,
    overwriteSet: batch.overwriteSet
  });
  const recomputed = await recomputeSemanticPlanDigest(projectRoot, {
    candidate: digestInput.candidate,
    targets: batch.targetDigests.map((target) => ({ path: target.path })),
    confirmedPlanDigest: batch.planDigest,
    expected: batch.targetDigests,
    extra: digestInput.extra
  });

  // The overwrite set is recomputed from the CURRENT disk state: a target that
  // was created after the preview must show up as an overwrite now.
  const overwriteSet: string[] = [];
  for (const target of batch.targetDigests) {
    if (await readTargetDigest(projectRoot, target.path) !== null) overwriteSet.push(target.path);
  }
  overwriteSet.sort();

  return {
    pending, impactDigest,
    planDigest: recomputed.planDigest,
    overwriteSet,
    changed: recomputed.changed
  };
}

async function acquirePublishLockReleaseId(projectRoot: string, releaseId: string): Promise<void> {
  // Replace the lock payload to include the release id; the existence check
  // already happened via `acquirePublishLock`.
  if (!publishLockHolder) return;
  await updatePublishCoordinatorLockPayload(projectRoot, publishLockHolder, { releaseId });
}

/**
 * The COMPLETE publish plan for a staged batch (Lucy v0.25 / L25-11 §3.2, D13).
 *
 * The plan covers BOTH:
 *   - this batch's staged candidates, and
 *   - the pending disk changes that already exist and would be indexed too.
 *
 * The index is batch-wide, so the confirmation must show everything the batch
 * would actually activate. A Catalog selection may NOT be presented as a
 * partial activation.
 */
export type SemanticBatchPlanResponse = {
  validationId: string;
  batchId: string;
  scopeId: string;
  planDigest: string;
  candidateDigest: string;
  /** The staged candidates of this batch. */
  candidates: Array<{
    targetPath: string;
    identity: { connectionId: string; schema: string; table: string } | null;
    expectedDigest: string | null;
    overwrite: boolean;
  }>;
  /** The pending disk changes that are NOT part of this batch. */
  unrelatedDiskChanges: Array<{ targetPath: string; expectedDigest: string | null }>;
  /** The exact overwrite set the confirmation covers. */
  overwriteSet: string[];
  /** Everything the batch would write. */
  effectiveTargets: string[];
  dependencies: Array<{ connectionId: string; schema: string; table: string }>;
  /** The read-only dependencies that travel with the batch. */
  readonlyDependencies: Array<{ connectionId: string; schema: string; table: string }>;
  /** REQ-0126 SC-19 — batch 计划摘要中的 query-bind 风险（无单独 409）。 */
  queryBindRisks?: QueryBindRisk[];
  riskDigest?: string;
  /** REQ-0374 — 批次可编辑覆盖文件的容量建议（只读依赖不计）。 */
  capacity?: MultiYamlCapacityAssessment;
};

function assertBatchOwner(batch: SemanticBatchSnapshotState, context: { actor: string; instanceId: string }) {
  if (batch.actor !== context.actor) {
    throw new SemanticAssetValidationError(
      "VALIDATION_SNAPSHOT_NOT_FOUND",
      "该批次属于其他操作者，不能直接消费。",
      [],
      403
    );
  }
  if (batch.instanceId !== context.instanceId) {
    throw new SemanticAssetValidationError(
      "VALIDATION_SNAPSHOT_NOT_FOUND",
      "该批次属于其他实例，不能直接消费。",
      [],
      403
    );
  }
}

export async function describeSemanticBatchPlan(
  projectRoot: string,
  validationId: string,
  context: { actor: string; instanceId: string }
): Promise<SemanticBatchPlanResponse> {
  return (await describeSemanticBatchPlanWithPending(projectRoot, validationId, context)).plan;
}

export async function describeSemanticBatchPlanWithPending(
  projectRoot: string,
  validationId: string,
  context: { actor: string; instanceId: string }
): Promise<{ plan: SemanticBatchPlanResponse; pending: PublishPendingSnapshot }> {
  const snapshot = await readSnapshot(projectRoot, validationId);
  if (!snapshot) {
    throw new SemanticAssetValidationError(
      "VALIDATION_SNAPSHOT_NOT_FOUND",
      "validationId 已失效或不存在，请重新导入后再预览。",
      [],
      404
    );
  }
  // P1-91 D3 — snapshot 存在但来自普通校验（非维护包）：与「不存在／已过期」区分，
  // 返回 409 PLAN_PREVIEW_NOT_AVAILABLE 并给出可执行下一步。
  if (!snapshot.batch) {
    throw new SemanticAssetValidationError(
      "PLAN_PREVIEW_NOT_AVAILABLE",
      "该 validationId 来自普通校验（非维护包），无批量计划可预览；可带确认参数重试 publish，或重新 validate。",
      [],
      409,
      undefined,
      {
        nextSteps: [
          "POST /api/semantic-assets/publish with { validationId, confirmOverwrite: true }",
          "POST /api/semantic-assets/validate（重新校验）"
        ]
      }
    );
  }
  const batch = snapshot.batch;
  assertBatchOwner(batch, context);

  const candidatePaths = new Set(snapshot.files.map((file) => file.targetPath));
  const rebuilt = await rebuildBatchPlan(projectRoot, snapshot, false);
  const { pending } = rebuilt;
  const unrelatedDiskChanges = pending.changes.filter(change => !candidatePaths.has(change.logicalPath))
    .map(change => ({ targetPath: change.logicalPath, expectedDigest: change.currentDigest }));
  const candidates = snapshot.files.map((file) => {
    const expected = batch.targetDigests.find((target) => target.path === file.targetPath);
    return {
      targetPath: file.targetPath,
      identity: file.schema && file.sourceName
        ? { connectionId: file.connectionId, schema: file.schema, table: file.sourceName } : null,
      expectedDigest: expected?.digest ?? null,
      overwrite: (expected?.digest ?? null) !== null
    };
  });

  const plan = {
    validationId,
    batchId: batch.batchId,
    scopeId: batch.scopeId,
    planDigest: rebuilt.planDigest,
    candidateDigest: batch.candidateDigest,
    candidates,
    unrelatedDiskChanges,
    overwriteSet: rebuilt.overwriteSet,
    effectiveTargets: Array.from(
      new Set([
        ...candidates.map((candidate) => candidate.targetPath),
        ...unrelatedDiskChanges.map((change) => change.targetPath)
      ])
    ).sort(),
    dependencies: batch.dependencies,
    readonlyDependencies: batch.dependencies,
    capacity: await assessMultiYaml(
      snapshot.files.map((file) => ({
        path: file.targetPath,
        text: file.content
      }))
    ),
    ...(snapshot.queryBindRisks && snapshot.queryBindRisks.length > 0
      ? {
          queryBindRisks: snapshot.queryBindRisks,
          riskDigest: snapshot.riskDigest
        }
      : {})
  };
  return { plan, pending };
}

// ─── Internal test re-exports (intentionally not part of the public API) ──
export const __test = {
  classifyYaml,
  buildUnifiedDiff,
  redactText,
  SAFE_SEGMENT_RE,
  QUALIFIED_TABLE_RE,
  parseTableRef,
  readSnapshot,
  writeSnapshot,
  deleteSnapshot,
  appendReleaseRecord,
  updateReleaseRecord,
  readPublishLock,
  recordManualReindex,
  cleanupExpiredSemanticPublishStaging,
  cleanupSemanticPublishStaging,
  stagingDir,
  SNAPSHOTS_DIR_REL,
  STAGING_DIR_REL,
  PUBLISH_LOCK_REL,
  SIDECAR_RELEASES_REL
};

// Re-export ForbiddenPathError so route handlers can identify it from the
// validate path if we ever wrap a richer error class around it.
export { ForbiddenPathError };
