import { workerData } from "node:worker_threads";
import { runWrite, closeWriter } from "../persistence/writer.js";
import { guardRecoveryJob } from "../recovery/guard-job.js";
import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { AdmitTicket } from "../runtime/process-drain.js";
import { runCallMonitor } from "../ops/call-monitor-client.js";
import { resolveProjectRoot } from "../project-root.js";
import { redactStorageDetail } from "../security/redaction.js";
import { AUDIT_WAL_AUTOCHECKPOINT_PAGES, prepareTraceDatabase } from "../trace/evidence.js";
import {
  buildStoredInquiryQuestion,
  containsExternalTextPlaceholder,
  INQUIRY_QUESTION_STORAGE_MAX_CODEPOINTS,
  sanitizeAuditDiagnosticText,
  type SanitizedDiagnosticResult,
  sanitizeAttemptReasons,
  scrubArgsSummaryJson,
  storeQuestionPreviewEnabled
} from "./audit-privacy.js";
import {
  classifyAuditEvent,
  CLASSIFICATION_VERSION_V2P5,
  DIGEST_VERSION_V2P5,
  type DigestKind,
  type ExecutionEvidence
} from "./audit-classification.js";
import { DERIVATION_VERSION } from "./audit-derivation.js";
import {
  REASON_CODES,
  SPAN_DERIVATION_VERSION,
  SPAN_STATUSES,
  TRACE_STAGES,
  type TraceSpanRow
} from "./audit-trace-span.js";
import { resolveLedgerSeq } from "./audit-reconcile.js";
import { AuditTestFaultError, auditTestFaultsEnabled, consumeAuditTxAbortFailure, enterAuditTestProjectionWrite } from "./audit-test-faults.js";
import { encodeCostCaptureJson, draftFromAuditObservation, type CostObservedCapture } from "./question-cost-capture.js";
import { ensureModelUsageFactsSchema } from "./model-usage-facts.js";
import type { CostCaptureDraft } from "./question-cost-contract.js";
import { ensureIngressReconcileSchema } from "./ingress-reconcile.js";
import {
  MCP_HANDSHAKE_METHODS,
  MCP_PROBE_METHODS,
  MCP_SERVER_METHODS,
  classifyAccessClass,
  classifyUsage,
  defaultUsageConditionSql,
  isMcpProtocolMethod,
  protocolMethodSqlList
} from "./usage-classification.js";
import { resolveClientIdentity } from "./request-client-meta.js";
import {
  bumpMembershipGeneration,
  ensureInquirySerialSchema,
  ensureMembershipGeneration,
  withAllocatedInquiryNo
} from "../admin/audit-inquiry-serial.js";
import { pauseAfterStretch } from "../admin/yield-slices.js";
import { ensureAuditTraceIndexes } from "../admin/audit-index-maintenance.js";
import { SESSION_VISIT_SUMMARY_PREFIX, sessionVisitSummary } from "../audit-session-visit-summary.js";
import {
  nextRebuildPageSize,
  nextSliceSize,
  REBUILD_ALLOCATE_CHUNK,
  REBUILD_PAGE_INITIAL,
  REBUILD_WRITE_SLICE_INITIAL,
  REBUILD_WRITE_SLICE_MAX,
  REBUILD_WRITE_SLICE_MIN,
  REBUILD_WRITE_SLICE_SLOW_MS
} from "../admin/page-budget.js";
import {
  rebuildStep,
  runDeleteWindowOffThread,
  runWriteSliceOffThread,
  type RebuildTurnWrite
} from "./audit-rebuild-write.js";
import {
  parseCallMonitorRange,
  type CallMonitorRange
} from "../../src/lib/callMonitorWindow.js";
import {
  defaultUsageExcluded,
  isEmptyResult,
  isSlowCall,
  SLOW_CALL_MIN_DURATION_MS,
  SLOW_DEFINITION_EFFECTIVE_AT,
  SLOW_TURN_WALL_CLOCK_MS,
  usageGroup,
  usageSlowMark,
  type UsageGroup
} from "./question-experience.js";

/** SC-26 — a denial with no matched role is its own row, never spread over role_ids. */
const UNMATCHED_ROLE_ID = "__unmatched_role__";

export interface AccessLogEntry {
  ts: string;
  userId: string;
  tokenLabel?: string;
  tokenHashPrefix?: string;
  lucySessionId?: string;
  lucyTurnId?: string;
  turnAttributionMode?: "explicit" | "session_bound" | "identity_inferred" | "unassigned";
  turnAttributionConfidence?: "high" | "low" | "none";
  turnAttributionReason?: "turn_attribution_rejected" | "attribution_evidence_conflict" | "session_missing";
  /**
   * Spec 173 v0.3 / 2026-10-19 audit-trust:正交于 turn_attribution_mode 的关联质量判定。
   * 由准入路径冻结；不允许在 prepared / delivered 阶段改写。
   * 历史 `session_bound + high` 行降为 `legacy_unverified`（T03 backfill 接管）。
   */
  associationStatus?: "confirmed" | "candidate" | "unassigned" | "conflict" | "legacy_unverified";
  /** 原始关联：准入时刻捕获，事后不改。历史行 NULL。 */
  originalTurnId?: string;
  originalAttributionMode?: "explicit" | "session_bound" | "identity_inferred" | "unassigned";
  originalAssociationStatus?: "confirmed" | "candidate" | "unassigned" | "conflict" | "legacy_unverified";
  originalAttributionConfidence?: "high" | "low" | "none";
  originalReason?: string;
  /** 有效关联：读路径按事件链 + 修订链 idempotent 计算。准入时与 original 一致。 */
  effectiveTurnId?: string;
  effectiveAttributionMode?: "explicit" | "session_bound" | "identity_inferred" | "unassigned";
  effectiveAssociationStatus?: "confirmed" | "candidate" | "unassigned" | "conflict" | "legacy_unverified";
  effectiveAttributionConfidence?: "high" | "low" | "none";
  effectiveReason?: string;
  /** Spec 173 v0.3 / 2026-10-19 audit-trust:重试链。T07 完整实施，T01 仅占位。 */
  attemptId?: string;
  parentAttemptId?: string;
  /** Spec 173 v0.3 / 2026-10-19 audit-trust:启动代次。新事件写入；历史行 NULL。 */
  instanceId?: string;
  instanceStartGeneration?: number;
  /** T04 由分类函数写入；历史行 NULL。 */
  eventType?: "tool_call" | "protocol" | "client_observation" | "audit_management";
  /** Spec 173 v0.3 / 2026-10-19 audit-trust:归因规则版本。 */
  attributionRuleVersion?: string;
  /** T04 由分类函数写入。 */
  classificationVersion?: string;
  /** T02 / T06 增量；T01 占位。 */
  credentialPrincipalId?: string;
  lucyPlatform?: string;
  client?: string;
  clientVersion?: string;
  /** Raw MCP `clientInfo`, kept when `client` was replaced by a known User-Agent product. */
  reportedClient?: string;
  reportedClientVersion?: string;
  clientIp?: string;
  /** Spec 162 §8 / SC-22 — display-only forwarded chain; never used for ACL. */
  clientForwardedFor?: string;
  userAgent?: string;
  deviceName?: string;
  tool: string;
  tables?: string[];
  argsSummary?: Record<string, unknown>;
  /**
   * REQ-0219 D6/D7 — 规范化后的执行参数（已掩码、规范 JSON、超限包装）。
   * 由写入方编码为字符串，避免审计层二次改写输入。
   */
  argsExec?: string;
  /** REQ-0219 D6 — 每次传输边界尝试；按操作 ID 与入口行一起幂等写入。 */
  attempts?: AuditAttemptRecord[];
  queryHash?: string;
  queryLength?: number;
  queryOperation?: string;
  queryPreview?: string;
  queryArtifactRef?: string;
  generatedSql?: string;
  outcome: "ok" | "error" | "denied" | "budget_stop";
  errorDetail?: string;
  compilerReason?: string;
  failureDimension?: string;
  appliedVersion?: string;
  appliedBusinessDate?: string;
  appliedValueKind?: string;
  actorId?: string;
  actorKind?: "person" | "automation";
  /** Spec 162 §7.7 / SC-12 — injected wiki articles: key + wiki version. */
  wikiInjectedKeys?: string[];
  wikiVersions?: string[];
  /** Spec 162 §7.6 — Token's explicit `eval_mark`, mirrored onto the call row. */
  evalMark?: boolean;
  /** REQ-0218 D15 — identity workload class used for call-level access class. */
  workloadClass?: "interactive" | "integration";
  /**
   * REQ-0218 D15 — resolved source names used only to compute the call-level
   * access class. They are not persisted and never enter the audit row.
   */
  accessSourceNames?: string[];
  /**
   * REQ-0218 D15 — probe-shaped features from canonical execution args.
   * Used only for call-level classification; never persisted.
   */
  accessClassificationArgs?: Record<string, unknown>;
  /** Spec 162 §8 / SC-20 — slow mark under the new definition. */
  isSlowCall?: boolean;
  slowBasis?: "call_duration" | "turn_wall_clock";
  /** SC-20 — successful call that returned zero rows. */
  resultEmpty?: boolean;
  /** SC-20 — elapsed wall clock of the question this call belongs to. */
  turnWallClockMs?: number;
  durationMs: number;
  requestId: string | number;
  traceId?: string;
  /** P1-36：本次调用的 span（与行同一事务写入；有 span 的行派生版本为 v2p5-2）。 */
  spans?: TraceSpanRow[];
  /** P1-36 D8：`client_ip` 的取值来源（socket / xff / real_ip）。 */
  ipSource?: string;
  /** P1-36 D8：`classifyTrustedSource()` 的结果。 */
  trustedSource?: string;
  /** P1-37 U2：被拒请求的 HMAC 指纹（`rf1:` 前缀），只用于 M3 同版本内比较。 */
  rejectionFingerprint?: string;
  responseBytes?: number;
  responseRowCount?: number;
  responseColumnCount?: number;
  responseTruncated?: boolean;
  roleIds?: string[];
  permissionSnapshotHash?: string;
  effectiveTablesCount?: number;
  decisionReason?: string;
  skillUri?: string;
  skillVersion?: string;
  skillFileVersion?: string;
  skillAction?: "discover" | "read";
  skillRolesAllowed?: string[];
  matchedRoleId?: string;
  /** Spec 98 §10.3 — EffectivePolicy version at decision time. */
  policyVersion?: string;
  /** Spec 98 §10.3 — capability digest (also stored on permission_snapshots). */
  capabilityDigest?: string;
  permissionSnapshot?: {
    hash: string;
    rolesJson: unknown;
    resolvedJson: unknown;
    capabilityDigest?: string;
    toolClassificationVersion?: string;
  };
  // ─── Lucy v0.25 / L25-09 增量字段（全部 additive；历史行 NULL）────────────
  /**
   * 写路径提供的**可核验执行凭据**。缺省即该事实不成立 → 主状态落 `unknown`。
   * 旧 `outcome=ok` **不**构成执行成功凭据（Spec §4.3(a) 第 9 行）。
   */
  executionEvidence?: ExecutionEvidence;
  /** 入口事件 ID（= 已提交 received 事件的 event_id）。 */
  ingressEventId?: string;
  /** Lucy 内部操作 ID（入口账本 `operation_id`）；调用流水投影按此幂等。 */
  operationId?: string;
  /** 入口类别：tools/call、协议、通知、流、准入拒绝；SSE 帧不单独成行。 */
  ingressKind?: IngressKind;
  /** D1 直接写出观察点：在提交门之前已直接写响应（准入拒绝等）。 */
  directWrite?: boolean;
  /** 逻辑入口标识（mcp-http / admin-http / agent-audit-ingest）。 */
  endpointId?: string;
  /** 兼容旧调用方。写入时忽略入队值，取实际事务内的账本上界。 */
  ledgerSeq?: number;
  /** S03 标识字典。 */
  clientCallId?: string;
  clientEventId?: string;
  upstreamOperationId?: string;
  rpcRequestId?: string;
  /** 业务重试指向原入口事件 ID。 */
  retryOf?: string;
  /** S01(e) 三族分离。 */
  reportedRole?: string;
  observedProtocol?: string;
  observedRoleIds?: string[];
  inferredClient?: string;
  inferenceMethod?: string;
  inferenceConfidence?: "high" | "low" | "none";
  inferenceRuleVersion?: string;
  /** U11 摘要类型与预览版本。 */
  digestKind?: DigestKind;
  digestVersion?: string;
  previewVersion?: string;
  /** 原始输入 UTF-8 字节长度（预览截断披露）。 */
  previewOriginalBytes?: number;
  /** 预览是否被截断。 */
  previewTruncated?: boolean;
  /** REQ-0219 v1.2/v1.3：有界超时与上游证据诊断 JSON（历史行 NULL）。 */
  timeoutDiagnosticsJson?: string | null;
  /** REQ-0257：有界采集草稿；编码失败时 cost_capture_json 保持 null。 */
  costCaptureDraft?: CostCaptureDraft | null;
  costObserved?: CostObservedCapture | null;
  rpcMethod?: string | null;
  reconstructedFromLedger?: boolean;
  // ─── REQ-0219 D8 §2.2 — SQL 三字段（不进 CSV）────────────────────────────
  /** `sql_text`：KTX 编译观测点 SQL 文本（UTF-8 原文，超限截断）；null 表示不可得。*/
  sqlText?: string | null;
  /** `sql_text` 缺失原因。 */
  sqlMissingReason?: string;
  /** D7：SQL 原始 UTF-8 字节数（截断与否都记；`sqlText` 缺失时为空）。 */
  sqlOriginalBytes?: number | null;
  /** D7：SQL 原文 SHA-256（hex）。 */
  sqlSha256?: string | null;
  /** `sql_sent`：SQL 是否已到达数据库（§2.2 观测点，不由请求已发出推断）。 */
  sqlSent?: string;
  /** REQ-0137 §3.5.5 — RLS 分析型查询形态标签（机器字段：shape_mode；历史行 NULL）。 */
  shapeMode?: string;
  /** `sql_exec`：SQL 执行结果。 */
  sqlExec?: string;
  // ─── REQ-0219 §2.1 — 输出摘要白名单 ──────────────────────────────────────
  /** error_detail 是否经过外部文本替换（`[external_text bytes=N sha256=H]`）。 */
  errorDetailReplaced?: boolean;
  // ─── REQ-0219 §2.1 — answer_verifiability 逐字段重建（不进 CSV）────────────
  /** AV 来源标识 JSON 数组（connectionId、sourceName、table；无自由文本）。*/
  avSourcesJson?: string;
  /** AV 口径绑定引用 JSON（none 或 activated_snapshot 结构）。 */
  avCaliberRefJson?: string;
  /** AV 截止状态枚举（"not_checked"）。 */
  avCutoffStatus?: string;
  // ─── REQ-0219 D10 — 输出摘要：列名类型与 Lucy 自生成 next_step 类型（不进 CSV）──
  /** 返回列名与类型 JSON（`[{name,type}]`；超 500 列为 `columns_truncated` 包装）。 */
  responseColumnsJson?: string;
  /** 仅 Lucy 自己生成的 `next_step.kind`；上游自带的不记原文。 */
  nextStepKind?: string;
}

/** REQ-0219 D6 — 一次传输边界尝试的持久形状。 */
export type AuditAttemptRecord = {
  target: "KTX" | "Hive" | "none";
  via: "direct" | "internal_route" | "local";
  sent_at?: string;
  args?: unknown;
  result: "sent" | "unknown" | "not_sent" | "failed_before_send" | "upstream_not_called";
  reason?: string;
  upstream_not_called?: boolean;
};

export type AuthFailureReason =
  | "missing_bearer"
  | "token_unrecognized"
  | "token_revoked"
  | "token_expired";

/**
 * REQ-0219 D1 — one row per HTTP ingress. SSE frames are sub-operations of the
 * owning GET, never standalone rows.
 */
export type IngressKind =
  | "tools_call"
  | "protocol"
  | "notification"
  | "stream"
  | "admission_reject";

/**
 * REQ-0219 D4 — process-memory in-flight ingress set. It is deliberately not
 * persisted: after a restart the ledger recovery scan closes old operations and
 * nothing is considered in-flight anymore.
 */
const LIVE_INGRESS_KEY = Symbol.for("lucy.ingress.live.v2");

/**
 * REQ-0220 DTO-2a — bounded shared live history.
 *
 * Active operations carry the shared event sequence at which they started;
 * finishing an operation moves it into a bounded tombstone ring. A read token
 * captures `liveReadSeq` in the same owner process and replays the live set of
 * that instant (`startSeq <= liveReadSeq < endSeq`). Active long SSE streams
 * stay until their own lifecycle ends; only closed tombstones are bounded
 * (32,768 entries / 120 s by the monotonic clock). Evicting a tombstone raises
 * `historyFloorSeq`; any token below the floor is explicitly invalidated
 * instead of silently reading an empty live set.
 */
export type LiveActiveRecord = { receivedAt: number; startSeq: number };
export type LiveTombstone = {
  operationId: string;
  receivedAt: number;
  startSeq: number;
  endSeq: number;
  closedMono: number;
};
type LiveRegistryState = {
  active: Map<string, LiveActiveRecord>;
  tombstones: LiveTombstone[];
  seq: number;
  floorSeq: number;
  bootId: string;
  adapterReady: boolean;
};

function monoNow(): number {
  return Math.floor(performance.now());
}

function liveState(): LiveRegistryState {
  const host = globalThis as typeof globalThis & { [LIVE_INGRESS_KEY]?: LiveRegistryState };
  host[LIVE_INGRESS_KEY] ??= {
    active: new Map<string, LiveActiveRecord>(),
    tombstones: [],
    seq: 0,
    floorSeq: 0,
    bootId: `boot-${randomUUID()}`,
    adapterReady: false
  };
  return host[LIVE_INGRESS_KEY];
}

function pruneLiveTombstones(state: LiveRegistryState, nowMono: number = monoNow()): void {
  let changed = false;
  while (state.tombstones.length > 0) {
    const oldest = state.tombstones[0]!;
    const expired = nowMono - oldest.closedMono > INGRESS_LIVE_HISTORY_TTL_MS;
    const overCapacity = state.tombstones.length > INGRESS_LIVE_HISTORY_LIMIT;
    if (!expired && !overCapacity) break;
    state.tombstones.shift();
    if (oldest.endSeq > state.floorSeq) state.floorSeq = oldest.endSeq;
    changed = true;
  }
  if (!changed && state.tombstones.length > INGRESS_LIVE_HISTORY_LIMIT) {
    const excess = state.tombstones.length - INGRESS_LIVE_HISTORY_LIMIT;
    for (const evicted of state.tombstones.splice(0, excess)) {
      if (evicted.endSeq > state.floorSeq) state.floorSeq = evicted.endSeq;
    }
  }
}

const INGRESS_LIVE_HISTORY_LIMIT = 32_768;
const INGRESS_LIVE_HISTORY_TTL_MS = 120_000;

export function markIngressLive(operationId: string, receivedAt: number = Date.now()): void {
  const state = liveState();
  pruneLiveTombstones(state);
  const existing = state.active.get(operationId);
  if (existing) {
    existing.receivedAt = receivedAt;
    return;
  }
  state.seq += 1;
  state.active.set(operationId, { receivedAt, startSeq: state.seq });
}

/** Idempotent: a second settle of an already-closed operation changes nothing. */
export function markIngressSettled(operationId: string): void {
  const state = liveState();
  const active = state.active.get(operationId);
  if (!active) {
    pruneLiveTombstones(state);
    return;
  }
  state.active.delete(operationId);
  state.seq += 1;
  const endSeq = state.seq;
  state.tombstones.push({
    operationId,
    receivedAt: active.receivedAt,
    startSeq: active.startSeq,
    endSeq,
    closedMono: monoNow()
  });
  pruneLiveTombstones(state);
}

export function isIngressLive(operationId: string): boolean {
  return liveState().active.has(operationId);
}

export function listLiveIngress(): Array<{ operationId: string; receivedAt: number }> {
  return [...liveState().active.entries()]
    .map(([operationId, record]) => ({ operationId, receivedAt: record.receivedAt }))
    .sort((a, b) => a.receivedAt - b.receivedAt);
}

/** Test hook: the live set is process memory and must not leak across suites. */
export function resetLiveIngressForTests(): void {
  const state = liveState();
  state.active.clear();
  state.tombstones = [];
  state.seq = 0;
  state.floorSeq = 0;
  state.bootId = `boot-${randomUUID()}`;
  state.adapterReady = false;
}

// ─── DTO-2a: same-owner read adapter surface ─────────────────────────────────

export type IngressLiveSnapshot = {
  bootId: string;
  liveReadSeq: number;
  historyFloorSeq: number;
};

/** Synchronous, await-free capture used inside the first-list issue segment. */
export function captureIngressLiveSnapshot(): IngressLiveSnapshot {
  const state = liveState();
  pruneLiveTombstones(state);
  return {
    bootId: state.bootId,
    liveReadSeq: state.seq,
    historyFloorSeq: state.floorSeq
  };
}

export type LiveOperationSetAtResult =
  | { ok: true; operationIds: ReadonlySet<string> }
  | { ok: false; reason: "history_floor" };

/**
 * Replay the in-flight set of a captured live sequence. Reads strictly from
 * shared history; it never re-derives from the current active set.
 */
export function readLiveOperationIdsAt(liveReadSeq: number): LiveOperationSetAtResult {
  const state = liveState();
  pruneLiveTombstones(state);
  if (liveReadSeq < state.floorSeq) return { ok: false, reason: "history_floor" };
  const operationIds = new Set<string>();
  for (const [operationId, record] of state.active) {
    if (record.startSeq <= liveReadSeq) operationIds.add(operationId);
  }
  for (const tombstone of state.tombstones) {
    if (tombstone.startSeq <= liveReadSeq && liveReadSeq < tombstone.endSeq) {
      operationIds.add(tombstone.operationId);
    }
  }
  return { ok: true, operationIds };
}

/**
 * Mark the default composition process (same owner as the live registry) as
 * having attached the trace-read adapter. Split deployments never call this
 * and therefore answer enhanced reads with 503 instead of assuming empty live.
 */
export function attachTraceReadOwnerAdapter(): void {
  liveState().adapterReady = true;
}

export function isTraceReadOwnerAdapterReady(): boolean {
  return liveState().adapterReady;
}

/**
 * Lucy v0.25 / L25-09 B22（D2）—— **身份建立之前**就被入口拒绝的请求。
 *
 * 路径未知 / 方法不允许 / Origin 不放行这三种拒绝拿不到 Token，因此不进
 * canonical ledger，改写同一张 `auth_failure_log`（`reason` 列是 TEXT，
 * 无 CHECK 约束），作为独立的入口证据参与覆盖分母。
 */
export type IngressRefusalReason =
  | "route_not_found"
  | "method_not_allowed"
  | "origin_not_allowed";

/** `auth_failure_log.reason` 的完整取值域：认证失败 + 入口拒绝。 */
export type AuthFailureLogReason = AuthFailureReason | IngressRefusalReason;

export interface AuthFailureLogEntry {
  ts: string;
  reason: AuthFailureLogReason;
  clientIp?: string;
  userAgent?: string;
  tokenHashPrefix?: string;
  userId?: string;
  tokenLabel?: string;
  requestId?: string | number;
}

export interface AccessLogSourceRecord {
  connectionId?: string;
  schemaName?: string;
  sourceName?: string;
  physicalTable: string;
  extractionMethod: string;
  confidence: "high" | "medium" | "low";
}

let db: Database.Database | null = null;
let spanInsertStmt: Database.Statement | null = null;
let inquiryAccessClassStmt: Database.Statement | null = null;
// Capture the owner's file identity once per open, not once per request.
// A worker may open its own handle much later (or after a restart).
const auditFiles = new WeakMap<Database.Database, Promise<string | null>>();

async function auditFileIdentity(file: string): Promise<string | null> {
  try {
    const { dev, ino } = await stat(file, { bigint: true });
    return `${dev}:${ino}`;
  } catch {
    return null;
  }
}

async function auditWriteTarget(database: Database.Database): Promise<string> {
  const identity = await auditFiles.get(database);
  if (!identity || database !== db || !database.open) {
    throw new Error("audit database closed or identity unavailable");
  }
  return identity;
}

/**
 * audit-trust-2026-10-19-r1 / T03a: audit.sqlite schema version (independent
 * of SQLite's internal `PRAGMA schema_version`, which we never read).
 * Bump together with new audit_meta entries.
 */
export const AUDIT_DB_SCHEMA_VERSION = 4;
/**
 * Lucy v0.25 / L25-09 B26 — the **single** access_log column contract.
 *
 * E-10 之前 `ACCESS_LOG_COLUMNS` 有两份重复常量（`proxy/audit.ts` 与
 * `admin/audit.ts`），新增列须两处同步，否则导出元数据与写入漂移。
 * 现在只有这一份；`admin/audit.ts` 直接 import，不再自带副本。
 *
 * 全部为 additive 列（`ensureColumn` 迁移），历史行保持 NULL；
 * 历史行**不重解释**（Spec §4.6）。
 */
export const ACCESS_LOG_COLUMNS = [
  // Present in CREATE TABLE baselines; keep additive for fixtures that omit them
  // (e.g. N26 / audit-trust minimal access_log) before covering indexes reference the columns.
  ["outcome", "TEXT"],
  ["tables", "TEXT"],
  ["args_summary", "TEXT"],
  // REQ-0219 D6/D7：Lucy 规范化后的执行参数与传输边界各次尝试（合法 JSON）。
  ["args_exec", "TEXT"],
  ["attempts", "TEXT"],
  ["role_ids", "TEXT"],
  ["permission_snapshot_hash", "TEXT"],
  ["effective_tables_count", "INTEGER"],
  ["decision_reason", "TEXT"],
  ["token_label", "TEXT"],
  ["token_hash_prefix", "TEXT"],
  ["lucy_session_id", "TEXT"],
  ["lucy_turn_id", "TEXT"],
  ["turn_attribution_mode", "TEXT"],
  ["turn_attribution_confidence", "TEXT"],
  ["turn_attribution_reason", "TEXT"],
  ["lucy_platform", "TEXT"],
  ["query_hash", "TEXT"],
  ["query_length", "INTEGER"],
  ["query_operation", "TEXT"],
  ["query_preview", "TEXT"],
  ["query_artifact_ref", "TEXT"],
  ["generated_sql", "TEXT"],
  ["response_bytes", "INTEGER"],
  ["response_row_count", "INTEGER"],
  ["response_column_count", "INTEGER"],
  ["response_truncated", "INTEGER"],
  ["trace_id", "TEXT"],
  ["client_ip", "TEXT"],
  ["client_forwarded_for", "TEXT"],
  ["user_agent", "TEXT"],
  ["client_version", "TEXT"],
  ["device_name", "TEXT"],
  ["policy_version", "TEXT"],
  ["capability_digest", "TEXT"],
  ["skill_uri", "TEXT"],
  ["skill_version", "TEXT"],
  ["skill_file_version", "TEXT"],
  ["skill_action", "TEXT"],
  ["skill_roles_allowed", "TEXT"],
  ["matched_role_id", "TEXT"],
  ["compiler_reason", "TEXT"],
  ["failure_dimension", "TEXT"],
  ["applied_version", "TEXT"],
  ["applied_business_date", "TEXT"],
  ["applied_value_kind", "TEXT"],
  ["actor_id", "TEXT"],
  ["actor_kind", "TEXT"],
  ["wiki_injected_keys", "TEXT"],
  ["wiki_versions", "TEXT"],
  ["eval_mark", "INTEGER"],
  ["is_slow_call", "INTEGER"],
  ["slow_basis", "TEXT"],
  ["result_empty", "INTEGER"],
  ["turn_wall_clock_ms", "INTEGER"],
  ["reported_client", "TEXT"],
  ["reported_client_version", "TEXT"],
  // Spec 173 v0.3 / 2026-10-19 audit-trust: association_status + 双视图 + 重试链 + 启动代次。
  // ensureColumn 形式做 additive 迁移；历史行 NULL。T03 接管 association_revisions 表。
  ["association_status", "TEXT"],
  ["original_turn_id", "TEXT"],
  ["original_attribution_mode", "TEXT"],
  ["original_association_status", "TEXT"],
  ["original_attribution_confidence", "TEXT"],
  ["original_reason", "TEXT"],
  ["effective_turn_id", "TEXT"],
  ["effective_attribution_mode", "TEXT"],
  ["effective_association_status", "TEXT"],
  ["effective_attribution_confidence", "TEXT"],
  ["effective_reason", "TEXT"],
  ["attempt_id", "TEXT"],
  ["parent_attempt_id", "TEXT"],
  ["instance_id", "TEXT"],
  ["instance_start_generation", "INTEGER"],
  ["event_type", "TEXT"],
  ["attribution_rule_version", "TEXT"],
  ["classification_version", "TEXT"],
  ["credential_principal_id", "TEXT"],
  // T03a: tracks whether the legacy explicit-turn validation passed (1=confirmed, 0=conflict).
  // Pre-existing rows stay NULL; backfillAssociationStatus() handles the missing-column fallback.
  ["explicit_turn_validated", "INTEGER"],
  // ─── Lucy v0.25 / L25-09 (audit increment) additive columns ────────────────
  // 四轴分类结果（写路径与读路径共用同一分类函数；历史行 NULL）。
  ["transport_sub_type", "TEXT"],
  ["transport_status", "TEXT"],
  ["authorization_status", "TEXT"],
  ["execution_status", "TEXT"],
  ["usability_status", "TEXT"],
  // 汇总主状态八桶（派生视图；derivationVersion=v2p5-1）。
  ["primary_status", "TEXT"],
  ["derivation_version", "TEXT"],
  // 送达状态（prepared / sent / acknowledged / unknown）。
  ["delivery_status", "TEXT"],
  // 空值原因（六值枚举）。
  ["null_reason", "TEXT"],
  // 旧 outcome 原样保留为 legacy_outcome；不作为新执行状态的证据。
  ["legacy_outcome", "TEXT"],
  // 摘要类型与版本（search_text / sql / result；v2p5-1）。
  ["digest_kind", "TEXT"],
  ["digest_version", "TEXT"],
  ["preview_version", "TEXT"],
  // 入口事件 ID（= 已提交 received 事件的 event_id）。
  ["ingress_event_id", "TEXT"],
  // REQ-0219 D1：入口操作 ID（调用流水投影的幂等键）与入口类别。
  ["operation_id", "TEXT"],
  ["ingress_kind", "TEXT"],
  // REQ-0219 D1：提交门之前已直接写响应的观察点。
  ["direct_write", "INTEGER"],
  ["endpoint_id", "TEXT"],
  // 账本提交序号（as-of S 视图用）。
  ["ledger_seq", "INTEGER"],
  // S03 标识字典补充列。
  ["client_call_id", "TEXT"],
  ["client_event_id", "TEXT"],
  ["upstream_operation_id", "TEXT"],
  ["rpc_request_id", "TEXT"],
  ["retry_of", "TEXT"],
  // S01(e) reported / observed / inferred 三族分离。
  ["reported_role", "TEXT"],
  ["observed_role_ids", "TEXT"],
  ["observed_protocol", "TEXT"],
  ["inferred_client", "TEXT"],
  ["inference_method", "TEXT"],
  ["inference_confidence", "TEXT"],
  ["inference_rule_version", "TEXT"],
  // S07 七分类（与 162 四维并行披露）。
  ["error_category", "TEXT"],
  // P1-36 D8：client_ip 取值来源与可信度落账（历史行 NULL）。
  ["ip_source", "TEXT"],
  ["rejection_fingerprint", "TEXT"],
  ["trusted_source", "TEXT"],
  // REQ-0218 D15：调用级接入类别（interactive / integration / probe；历史行 NULL＝未分类）。
  ["call_access_class", "TEXT"],
  // REQ-0219 D4：人工补记行标记（只含账本已知字段；不计完整）。
  ["reconstructed_from_ledger", "INTEGER"],
  // REQ-0137 §3.5.5 — RLS 形态标签（机器字段；additive，历史行 NULL）。
  ["shape_mode", "TEXT"],
  // REQ-0219 D8 §2.2 — SQL 三字段（不进 CSV；步骤 6 由别人做）。
  ["sql_text", "TEXT"],
  ["sql_missing_reason", "TEXT"],
  ["sql_sent", "TEXT"],
  ["sql_exec", "TEXT"],
  // REQ-0219 §2.1 — 输出摘要白名单：error_detail 是否经过外部文本替换。
  ["error_detail_replaced", "INTEGER"],
  // REQ-0219 §2.1 — answer_verifiability 逐字段重建（不进 CSV）。
  ["av_sources_json", "TEXT"],
  ["av_caliber_ref_json", "TEXT"],
  ["av_cutoff_status", "TEXT"],
  // REQ-0219 D7 — SQL 截断元数据（不进 CSV）。
  ["sql_original_bytes", "INTEGER"],
  ["sql_sha256", "TEXT"],
  // REQ-0219 D10 — 输出摘要：列名类型、Lucy 自生成 next_step 类型（不进 CSV）。
  ["response_columns_json", "TEXT"],
  ["next_step_kind", "TEXT"],
  // REQ-0219 v1.2/v1.3：有界超时与上游证据诊断投影列（历史行 NULL）。
  ["timeout_diagnostics_json", "TEXT"],
  // REQ-0257：nullable additive 采集 JSON；历史行不回填。
  ["cost_capture_json", "TEXT"]
] as const;
export type AccessLogColumnName = (typeof ACCESS_LOG_COLUMNS)[number][0];

/**
 * REQ-0218 D1/D8/D9/D12/D13/D15 — conversation_turns 的问询采集列。
 *
 * 全部 additive：历史行保持 NULL（改造前记录）。新列只在已上报问询的写入路径填充。
 */
export const CONVERSATION_TURN_CAPTURE_COLUMNS = [
  ["capture_path", "TEXT"],
  ["question_text", "TEXT"],
  ["question_truncated", "INTEGER"],
  ["question_original_length", "INTEGER"],
  ["question_scrub_hits", "INTEGER"],
  ["question_text_suppressed", "INTEGER"],
  ["compare_key", "TEXT"],
  ["prev_inquiry_id", "TEXT"],
  ["prev_inquiry_no", "INTEGER"],
  ["relation", "TEXT"],
  ["follow_up_of", "TEXT"],
  ["inquiry_access_class", "TEXT"],
  // REQ-0218 D15 / v1.4 — immutable creation-time class snapshot
  // (`interactive` / `integration`); legacy rows stay NULL, never backfilled.
  ["inquiry_base_access_class", "TEXT"]
] as const;

/**
 * REQ-0218 D8 — 登记请求记录（每次登记含归并都写一条；有效 30 分钟）。
 *
 * 同会话同 JSON-RPC 请求 ID 由主键去重；同键不同签名视为请求 ID 复用，由写入路径覆盖。
 *
 * 活动时间热路径按 `result_inquiry_id` 读最近登记时间，故需要
 * `(result_inquiry_id, created_at)` 索引；`created_at` 单列索引保留给过期清理。
 */
export const INQUIRY_REGISTRATION_REQUESTS_DDL = `
  CREATE TABLE IF NOT EXISTS inquiry_registration_requests (
    session_key        TEXT NOT NULL,
    request_id         TEXT NOT NULL,
    request_signature  TEXT NOT NULL,
    result_inquiry_id  TEXT NOT NULL,
    created_at         TEXT NOT NULL,
    PRIMARY KEY(session_key, request_id)
  );
  CREATE INDEX IF NOT EXISTS idx_irr_created_at ON inquiry_registration_requests(created_at);
  CREATE INDEX IF NOT EXISTS idx_irr_result_inquiry
    ON inquiry_registration_requests(result_inquiry_id, created_at);
`;

/**
 * REQ-0218 迁移入口：只加列与新建登记请求记录表，可重复执行。
 * 两个审计库启动路径（proxy / admin）共用，避免结构漂移。
 */
export function ensureInquiryCaptureSchema(database: Database.Database): void {
  database.exec(INQUIRY_REGISTRATION_REQUESTS_DDL);
  for (const [column, definition] of CONVERSATION_TURN_CAPTURE_COLUMNS) {
    ensureColumn(database, "conversation_turns", column, definition);
  }
}

const PERMISSION_SNAPSHOT_COLUMNS = [
  ["capability_digest", "TEXT"],
  ["tool_classification_version", "TEXT"]
] as const;

function ensureColumn(database: Database.Database, table: string, column: string, definition: string): void {
  const rows = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (rows.some((row) => row.name === column)) return;
  database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

const sqlList = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(", ");

/** P1-36 §5.1：span 表。列约束落 DB CHECK；与 `access_log` 外键级联。 */
const TRACE_SPAN_DDL = `
  CREATE TABLE IF NOT EXISTS access_trace_span (
    span_id            TEXT PRIMARY KEY,
    trace_id           TEXT NOT NULL,
    access_log_id      INTEGER NOT NULL REFERENCES access_log(id) ON DELETE CASCADE,
    parent_span_id     TEXT,
    seq                INTEGER NOT NULL CHECK (seq >= 1),
    stage              TEXT NOT NULL CHECK (stage IN (${sqlList(TRACE_STAGES)})),
    started_at_ms      INTEGER NOT NULL,
    duration_ms        INTEGER NOT NULL CHECK (duration_ms >= 0),
    status             TEXT NOT NULL CHECK (status IN (${sqlList(SPAN_STATUSES)})),
    reason_code        TEXT CHECK (reason_code IS NULL OR reason_code IN (${sqlList(REASON_CODES)})),
    reason_param       TEXT,
    error_category     TEXT,
    attrs_json         TEXT CHECK (attrs_json IS NULL OR (json_valid(attrs_json) AND length(CAST(attrs_json AS BLOB)) <= 1024)),
    derivation_version TEXT NOT NULL CHECK (derivation_version = '${SPAN_DERIVATION_VERSION}'),
    UNIQUE(trace_id, seq)
  );
  CREATE INDEX IF NOT EXISTS idx_ats_access_log ON access_trace_span(access_log_id);
  CREATE INDEX IF NOT EXISTS idx_ats_stage_ts ON access_trace_span(stage, started_at_ms);
`;

const SPAN_INSERT_SQL = `
  INSERT INTO access_trace_span
    (span_id, trace_id, access_log_id, parent_span_id, seq, stage, started_at_ms, duration_ms,
     status, reason_code, reason_param, error_category, attrs_json, derivation_version)
  VALUES
    (@spanId, @traceId, @accessLogId, @parentSpanId, @seq, @stage, @startedAtMs, @durationMs,
     @status, @reasonCode, @reasonParam, @errorCategory, @attrsJson, @derivationVersion)
`;

export type AuditSqliteStatus = {
  /** 服务单例连接上 `PRAGMA foreign_keys` 的实际值。 */
  foreignKeys: boolean;
  /** 服务单例连接上 `PRAGMA journal_mode` 的实际值。 */
  journalMode: string | null;
  /** 服务单例连接上 `PRAGMA synchronous` 的实际值（FULL＝2）。 */
  synchronous: number | null;
  /** 指向 `access_log` 的子表盘点（开启外键前的盘点结果）。 */
  foreignKeyChildren: Array<{ table: string; onDelete: string }>;
  /** 开启时 `PRAGMA foreign_key_check` 的存量违规数（null＝尚未检查）。 */
  foreignKeyViolations: number | null;
};

let auditSqliteStatus: AuditSqliteStatus = {
  foreignKeys: false,
  journalMode: null,
  synchronous: null,
  foreignKeyChildren: [],
  foreignKeyViolations: null
};

/** 只读：admin 审计状态接口据此报告服务写连接的 PRAGMA（不另开连接自查）。 */
export async function getAuditSqliteStatus(): Promise<AuditSqliteStatus> {
  if (!inAuditWriter) return runWrite("audit", "audit.sqliteStatus", []);
  const database = await getDb();
  const live = database.pragma("foreign_keys", { simple: true });
  const journalMode = String(database.pragma("journal_mode", { simple: true }) || "").toLowerCase() || null;
  const synchronousRaw = database.pragma("synchronous", { simple: true });
  const synchronous = typeof synchronousRaw === "number" && Number.isFinite(synchronousRaw) ? synchronousRaw : null;
  return { ...auditSqliteStatus, foreignKeys: Number(live) === 1, journalMode, synchronous };
}

/**
 * P1-36 §5.1：开启外键前先盘点指向 `access_log` 的子表并做存量孤儿扫描。
 * 存量违规不阻断启动（外键只约束新写入与父行删除），但数量如实上报。
 */
let foreignKeyCheckMs = 0;

/** P1-39: 启动预热日志用；最近一次打开审计库时 `PRAGMA foreign_key_check` 的耗时。 */
export function lastForeignKeyCheckMs(): number {
  return foreignKeyCheckMs;
}

function enableForeignKeysWithInventory(database: Database.Database): void {
  const tables = database
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all() as Array<{ name: string }>;
  const children: AuditSqliteStatus["foreignKeyChildren"] = [];
  for (const { name } of tables) {
    const fks = database.prepare(`PRAGMA foreign_key_list("${name.replace(/"/g, '""')}")`).all() as Array<{
      table: string;
      on_delete: string;
    }>;
    for (const fk of fks) {
      if (fk.table === "access_log") children.push({ table: name, onDelete: fk.on_delete });
    }
  }
  let violations: number | null = null;
  const checkStartedAt = performance.now();
  try {
    violations = (database.prepare(`PRAGMA foreign_key_check`).all() as unknown[]).length;
  } catch {
    violations = null;
  }
  foreignKeyCheckMs = performance.now() - checkStartedAt;
  database.pragma("foreign_keys = ON");
  auditSqliteStatus = {
    foreignKeys: Number(database.pragma("foreign_keys", { simple: true })) === 1,
    journalMode: String(database.pragma("journal_mode", { simple: true }) || "").toLowerCase() || null,
    synchronous: (() => {
      const value = database.pragma("synchronous", { simple: true });
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    })(),
    foreignKeyChildren: children,
    foreignKeyViolations: violations
  };
  if (violations) {
    console.warn(`[lucy-proxy] audit db has ${violations} pre-existing foreign key violation(s); new writes are enforced`);
  }
}

const inAuditWriter = workerData?.lucyPersistence === "audit";
let readWriterSequence: () => number | null = () => null;
let writerDeadline = 0;

function writerRemainingMs(): number {
  return Math.max(0, Math.floor(writerDeadline - performance.now()));
}

export function configureAuditWriter(readSequence: () => number | null, remainingMs: number): void {
  if (!inAuditWriter) throw new Error("audit_writer_required");
  readWriterSequence = readSequence;
  writerDeadline = performance.now() + remainingMs;
  db?.pragma(`busy_timeout = ${writerRemainingMs()}`);
}

export async function closeAuditDb(): Promise<void> {
  if (db) {
    try {
      db.close();
    } catch {}
    db = null;
    insertStmt = null;
    operationIdStmt = null;
    spanInsertStmt = null;
    inquiryAccessClassStmt = null;
    auditSqliteStatus = { foreignKeys: false, journalMode: null, synchronous: null, foreignKeyChildren: [], foreignKeyViolations: null };
    sourceInsertStmt = null;
    snapshotStmt = null;
    conversationTurnInsertStmt = null;
  }
  // F-02：重开数据库后基线需重新核对（换一个库文件时基线不在旧库里）。
  asofBaselineResolved = false;
  budgetTableReady = false;
  if (!inAuditWriter) await closeWriter("audit");
}

// ─── F-02：as-of S 证明的存储侧支撑 ─────────────────────────────────────────
//
// 1) 归属就地改写日志（`access_log_attribution_mutations`）：登记每次归属列
//    就地改写的前像 / 后像与账本序号。没有它，as-of S 视图无法判定「归属有效值」
//    是否可按 S 精确重建（Spec §18.10 F-02）。
// 2) 基线（`access_log_asof_meta`）：归属改写日志生效时的账本序号。`S < 基线`
//    时无法排除「基线之前存在未登记的就地改写」→ 归属维度不可证明。
// 3) 来源行账本序号（`access_log_sources.ledger_seq`）：没有它，晚于 S 写入的
//    来源行会被当前视图读到，成为混入的 >S 事实。

const ASOF_BASELINE_KEY = "attribution_journal_baseline_seq";
let asofBaselineResolved = false;

/**
 * 登记归属改写日志基线（账本序号）。
 *
 * 基线取「归属改写日志开始生效时」的账本已提交上界。账本不可得时**不登记**：
 * 证明会因此判为「归属维度不可证明」→ 正式导出与正式对账读取失败关闭。
 * 宁可失败关闭，也不猜一个基线。
 */
async function ensureAsOfBaseline(database: Database.Database): Promise<void> {
  if (asofBaselineResolved) return;
  try {
    const existing = database
      .prepare(`SELECT value FROM access_log_asof_meta WHERE key = ?`)
      .get(ASOF_BASELINE_KEY) as { value?: string } | undefined;
    if (existing) {
      asofBaselineResolved = true;
      return;
    }
    // Only the writer records the baseline. Take its first available
    // committed watermark while holding the same reservation as the insert.
    if (!inAuditWriter) return;
    asofBaselineResolved = database.transaction(() => {
      const seq = readWriterSequence();
      if (seq === null) return false;
      database.prepare("INSERT OR IGNORE INTO access_log_asof_meta (key, value) VALUES (?, ?)")
        .run(ASOF_BASELINE_KEY, String(seq));
      return true;
    }).immediate();
  } catch {
    // 基线不可得：as-of 证明保持「不可证明」（失败关闭），不静默放行。
  }
}

type AttributionMutationSnapshot = {
  turnId: string | null;
  mode: string | null;
  confidence: string | null;
  associationStatus: string | null;
};

/**
 * 登记一次归属就地改写。
 *
 * **必须**与改写本身处在同一事务内：登记失败则改写一并回滚，避免出现「改写
 * 了却没有历史」的不可证明状态。日志表不存在（历史库 / 精简测试 schema）时
 * **跳过登记**，改写照常进行 —— 此时 `proveExactAsOfS` 会以「归属改写日志缺失」
 * 判为不可证明（失败关闭），不会静默放行。
 */
function recordAttributionMutation(
  database: Database.Database,
  input: {
    accessLogId: number;
    kind: "handshake_attachment" | "association_status_backfill";
    ledgerSeq: number | null;
    before: AttributionMutationSnapshot;
    after: AttributionMutationSnapshot;
  }
): void {
  database
    .prepare(
      `INSERT INTO access_log_attribution_mutations
         (access_log_id, ledger_seq, kind,
          before_turn_id, after_turn_id,
          before_mode, after_mode,
          before_confidence, after_confidence,
          before_association_status, after_association_status,
          ts)
       VALUES
         (@accessLogId, @ledgerSeq, @kind,
          @beforeTurnId, @afterTurnId,
          @beforeMode, @afterMode,
          @beforeConfidence, @afterConfidence,
          @beforeAssociationStatus, @afterAssociationStatus,
          @ts)`
    )
    .run({
      accessLogId: input.accessLogId,
      ledgerSeq: input.ledgerSeq,
      kind: input.kind,
      beforeTurnId: input.before.turnId,
      afterTurnId: input.after.turnId,
      beforeMode: input.before.mode,
      afterMode: input.after.mode,
      beforeConfidence: input.before.confidence,
      afterConfidence: input.after.confidence,
      beforeAssociationStatus: input.before.associationStatus,
      afterAssociationStatus: input.after.associationStatus,
      ts: new Date().toISOString()
    });
}

/** 归属改写日志表是否可用（历史库 / 精简测试 schema 可能没有）。 */
function hasAttributionMutationTable(database: Database.Database): boolean {
  try {
    const row = database
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'access_log_attribution_mutations'`)
      .get();
    return row !== undefined;
  } catch {
    return false;
  }
}

/**
 * P1-39: 监听前预热。打开连接、建表迁移和外键盘点在 app.listen 之前做完，
 * 不再落在首个请求或 onReady 钩子里（冷盘上整段同步执行会卡死 livez / 触发钩子超时）。
 */
export async function openProxyAuditDb(): Promise<void> {
  if (!inAuditWriter) {
    foreignKeyCheckMs = await runWrite<number>("audit", "audit.open", []);
    return;
  }
  await getDb();
}

/**
 * P0-01 / F-02: 若审计库在账本解析器装配前已打开（例如启动预热早于代理装配），
 * 在解析器就绪后补登 `attribution_journal_baseline_seq`，避免对账路由持续 409。
 */
export async function ensureAttributionJournalBaseline(): Promise<void> {
  if (!inAuditWriter) return runWrite("audit", "audit.baseline", []);
  const database = await getDb();
  await ensureAsOfBaseline(database);
}

/**
 * REQ-0219 D13: manual retention maintenance reads the same proxy audit
 * connection (schema and migrations already applied by `getDb`).
 */
export async function getAuditDatabase(): Promise<Database.Database> {
  return getDb();
}

/** REQ-0219 D13: manual retention entry (tests / reconciliation; no HTTP route). */
export const runAuditRetention: typeof import("./audit-retention.js").runAuditRetention = async options => {
  const retention = await import("./audit-retention.js");
  return retention.runAuditRetention(options);
};

/**
 * REQ-0171 T03 — the PURE audit-db file resolution shared by every carrier.
 *
 * `LUCY_AUDIT_DB` (when non-blank) wins; otherwise the audit database lives at
 * `<projectRoot>/.ktx-ui/audit.sqlite`. This helper performs no I/O at all: no
 * mkdir, no open, no schema touch — so a read-only caller (the data-plane
 * `AccessStore` cold proof) can agree on the authority location WITHOUT the
 * mutable `getDb()` startup and without being able to create anything.
 */
export function resolveAuditDbFilePath(
  projectRoot: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  const envDbPath = env.LUCY_AUDIT_DB;
  if (envDbPath && envDbPath.trim().length > 0) {
    return path.resolve(envDbPath);
  }
  return path.join(projectRoot, ".ktx-ui", "audit.sqlite");
}

async function getDb(): Promise<Database.Database> {
  if (db) {
    if (!asofBaselineResolved) {
      await ensureAsOfBaseline(db);
    }
    return db;
  }
  const envDbPath = process.env.LUCY_AUDIT_DB;
  let dbPath: string;
  if (envDbPath && envDbPath.trim().length > 0) {
    dbPath = path.resolve(envDbPath);
    mkdirSync(path.dirname(dbPath), { recursive: true });
  } else {
    const projectRoot = await resolveProjectRoot();
    const dir = path.join(projectRoot, ".ktx-ui");
    mkdirSync(dir, { recursive: true });
    dbPath = path.join(dir, "audit.sqlite");
  }
  db = new Database(dbPath, inAuditWriter ? { timeout: writerRemainingMs() } : {});
  auditFiles.set(db, auditFileIdentity(dbPath));
  try {
    initializeAuditSchema(db, dbPath);
    await ensureAsOfBaseline(db);
    return db;
  } catch (error) {
    // A failed migration must not leave cached statements or a partially
    // initialized handle available to the next command.
    await closeAuditDb();
    throw error;
  }
}

function initializeAuditSchema(db: Database.Database, dbPath: string): void {
  prepareTraceDatabase(db, inAuditWriter ? writerRemainingMs() : undefined);
  if (inAuditWriter) {
    db.pragma(`busy_timeout = ${writerRemainingMs()}`);
    db.pragma("synchronous = FULL");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS access_log (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      ts           TEXT    NOT NULL,
      user_id      TEXT    NOT NULL,
      token_label  TEXT,
      token_hash_prefix TEXT,
      lucy_session_id TEXT,
      lucy_turn_id TEXT,
      lucy_platform TEXT,
      client       TEXT,
      tool         TEXT    NOT NULL,
      tables       TEXT,
      args_summary TEXT,
      query_hash   TEXT,
      query_length INTEGER,
      query_operation TEXT,
      query_preview TEXT,
      outcome      TEXT    NOT NULL,
      error_detail TEXT,
      duration_ms  INTEGER NOT NULL,
      response_bytes INTEGER,
      response_row_count INTEGER,
      response_column_count INTEGER,
      response_truncated INTEGER,
      request_id   TEXT    NOT NULL,
      trace_id     TEXT,
      role_ids     TEXT,
      permission_snapshot_hash TEXT,
      effective_tables_count INTEGER,
      decision_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_al_user_ts ON access_log(user_id, ts);
    CREATE INDEX IF NOT EXISTS idx_al_tool_ts ON access_log(tool, ts);
    CREATE TABLE IF NOT EXISTS revoked_tokens (
      token_hash TEXT PRIMARY KEY,
      revoked_at TEXT NOT NULL,
      reason     TEXT
    );
    CREATE TABLE IF NOT EXISTS permission_snapshots (
      hash          TEXT PRIMARY KEY,
      created_at    TEXT NOT NULL,
      roles_json    TEXT NOT NULL,
      resolved_json TEXT NOT NULL,
      capability_digest TEXT,
      tool_classification_version TEXT
    );
    CREATE TABLE IF NOT EXISTS access_log_sources (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      access_log_id     INTEGER NOT NULL,
      ts                TEXT NOT NULL,
      user_id           TEXT NOT NULL,
      tool              TEXT NOT NULL,
      connection_id     TEXT,
      schema_name       TEXT,
      source_name       TEXT,
      physical_table    TEXT NOT NULL,
      extraction_method TEXT NOT NULL,
      confidence        TEXT NOT NULL,
      created_at        TEXT NOT NULL,
      FOREIGN KEY(access_log_id) REFERENCES access_log(id)
    );
    CREATE INDEX IF NOT EXISTS idx_als_log ON access_log_sources(access_log_id);
    CREATE INDEX IF NOT EXISTS idx_als_user_ts ON access_log_sources(user_id, ts);
    CREATE INDEX IF NOT EXISTS idx_als_source ON access_log_sources(connection_id, schema_name, source_name);
    CREATE INDEX IF NOT EXISTS idx_als_table ON access_log_sources(physical_table);
    CREATE INDEX IF NOT EXISTS idx_als_ts ON access_log_sources(ts);
    -- F-02：归属就地改写日志（append-only）。
    --
    -- access_log 的归属列（lucy_turn_id / turn_attribution_mode /
    -- turn_attribution_confidence / association_status）在两处**就地**改写：
    -- 握手 attachment 与一次性历史归一化。就地改写会让「行内容 = 写入时刻的
    -- 事实」这一前提失效，as-of S 视图因此无法只用 ledger_seq <= S 过滤
    -- 还原。本表登记每次就地改写的**前像 / 后像与账本序号**，使归属维度
    -- 可被 proveExactAsOfS 判定为可证明或不可证明。
    CREATE TABLE IF NOT EXISTS access_log_attribution_mutations (
      id                        INTEGER PRIMARY KEY AUTOINCREMENT,
      access_log_id             INTEGER NOT NULL,
      ledger_seq                INTEGER,
      kind                      TEXT NOT NULL,
      before_turn_id            TEXT,
      after_turn_id             TEXT,
      before_mode               TEXT,
      after_mode                TEXT,
      before_confidence         TEXT,
      after_confidence          TEXT,
      before_association_status TEXT,
      after_association_status  TEXT,
      ts                        TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_almut_row ON access_log_attribution_mutations(access_log_id);
    CREATE INDEX IF NOT EXISTS idx_almut_seq ON access_log_attribution_mutations(ledger_seq);
    -- F-02：as-of 证明的元数据（当前只存归属改写日志基线）。
    CREATE TABLE IF NOT EXISTS access_log_asof_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS conversation_turns (
      turn_id               TEXT PRIMARY KEY,
      session_id            TEXT,
      user_id               TEXT NOT NULL,
      token_hash_prefix     TEXT,
      platform              TEXT,
      client                TEXT,
      question_hash         TEXT,
      question_preview      TEXT,
      question_summary      TEXT,
      question_source       TEXT NOT NULL,
      redaction_version     TEXT,
      created_at            TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ct_user_created ON conversation_turns(user_id, created_at);
    CREATE TABLE IF NOT EXISTS inferred_turns (
      inferred_turn_id     TEXT PRIMARY KEY,
      user_id              TEXT NOT NULL,
      started_at           TEXT NOT NULL,
      ended_at             TEXT NOT NULL,
      call_count           INTEGER NOT NULL,
      business_call_count  INTEGER NOT NULL,
      tool_summary         TEXT NOT NULL,
      source_summary       TEXT NOT NULL,
      question_summary     TEXT,
      confidence           TEXT NOT NULL,
      evidence_json        TEXT NOT NULL,
      created_at           TEXT NOT NULL,
      updated_at           TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS inferred_turn_access_logs (
      inferred_turn_id TEXT NOT NULL,
      access_log_id    INTEGER NOT NULL,
      PRIMARY KEY(inferred_turn_id, access_log_id)
    );
    CREATE INDEX IF NOT EXISTS idx_it_user_time ON inferred_turns(user_id, started_at, ended_at);
    -- P1-45: 重建中断后恢复 — 持久化重建进行中／完整完成标记与访问上界水位。
    CREATE TABLE IF NOT EXISTS inferred_rebuild_state (
      user_id    TEXT PRIMARY KEY,
      status     TEXT NOT NULL,
      watermark  TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_failure_log (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      ts                 TEXT    NOT NULL,
      reason             TEXT    NOT NULL,
      client_ip          TEXT,
      user_agent         TEXT,
      token_hash_prefix  TEXT,
      user_id            TEXT,
      token_label        TEXT,
      request_id         TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_afl_ts ON auth_failure_log(ts);
    CREATE INDEX IF NOT EXISTS idx_afl_reason_ts ON auth_failure_log(reason, ts);
    CREATE TABLE IF NOT EXISTS audit_maintenance_log (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      ts                 TEXT    NOT NULL,
      event_type         TEXT    NOT NULL,
      actor              TEXT    NOT NULL,
      reason             TEXT    NOT NULL,
      request_id         TEXT,
      algorithm_version  TEXT    NOT NULL,
      scanned            INTEGER NOT NULL,
      matched            INTEGER NOT NULL,
      updated            INTEGER NOT NULL,
      before_digest      TEXT    NOT NULL,
      after_digest       TEXT    NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_aml_ts ON audit_maintenance_log(ts);
    -- audit-trust-2026-10-19-r1 / T03a: 管理审计版本表 + 关联修订事件表。
    -- audit_meta 只放 schema/classification/digest 版本 + 受认证运行信息 + 受影响行数；
    -- 维护日志本身进入 security_events canonical ledger，不进 audit_meta。
    CREATE TABLE IF NOT EXISTS audit_meta (
      audit_db_schema_version INTEGER PRIMARY KEY,
      classification_version  TEXT,
      digest_version          TEXT,
      last_migration_text     TEXT,
      running_at_iso          TEXT,
      running_actor           TEXT,
      input_sha256            TEXT,
      output_affected_rows    INTEGER
    );
    -- association_revisions: append-only 修订记录表（contract §3.1 / §2.6）。
    -- 由 T03b 的 POST /api/admin/audit/association-revisions 受认证端点写入；
    -- 不在 backfill 内自动写。UNIQUE(original_turn_id, attribution_rule_version)
    -- 保证同一规则版本对同一 turn 只能写一次。
    CREATE TABLE IF NOT EXISTS association_revisions (
      id                              INTEGER PRIMARY KEY AUTOINCREMENT,
      original_turn_id                TEXT NOT NULL,
      effective_turn_id               TEXT,
      original_association_status     TEXT,
      effective_association_status    TEXT NOT NULL,
      reason                          TEXT NOT NULL,
      reference_doc                   TEXT,
      attribution_rule_version         TEXT NOT NULL,
      actor_kind                      TEXT NOT NULL,
      actor_id                        TEXT,
      instance_id                     TEXT,
      instance_start_generation       INTEGER,
      ts                              TEXT NOT NULL,
      classification_version          TEXT NOT NULL,
      expected_revision               TEXT,
      -- B25：as-of S 视图用 —— 该修订在 canonical ledger 的提交序号。
      ledger_seq                      INTEGER,
      UNIQUE(original_turn_id, attribution_rule_version)
    );
    CREATE INDEX IF NOT EXISTS idx_ar_original_turn ON association_revisions(original_turn_id);
    CREATE INDEX IF NOT EXISTS idx_ar_ts ON association_revisions(ts);
  `);
  ensureColumn(db, "association_revisions", "ledger_seq", "INTEGER");
  for (const [column, definition] of ACCESS_LOG_COLUMNS) {
    ensureColumn(db, "access_log", column, definition);
  }
  for (const [column, definition] of PERMISSION_SNAPSHOT_COLUMNS) {
    ensureColumn(db, "permission_snapshots", column, definition);
  }
  db.exec(TRACE_SPAN_DDL);
  // F-02：来源行也要有账本序号，否则「关联事实 as-of S」不可证明 ——
  // 晚于 S 写入的来源行会被当前视图读到，成为混入的 >S 事实。
  ensureColumn(db, "access_log_sources", "ledger_seq", "INTEGER");
  ensureColumn(db, "conversation_turns", "session_id", "TEXT");
  ensureColumn(db, "conversation_turns", "association_status", "TEXT");
  ensureInquiryCaptureSchema(db);
  ensureColumn(db, "inferred_turns", "client", "TEXT");
  ensureColumn(db, "inferred_turns", "session_id", "TEXT");
  ensureInquirySerialSchema(db);
  ensureMembershipGeneration(db);
  ensureModelUsageFactsSchema(db);
  conversationTurnInsertStmt = null;
  db.exec(`
    -- 存量库可能没有 session_id 列 —— 索引必须在 ensureColumn 之后建。
    CREATE INDEX IF NOT EXISTS idx_ct_session ON conversation_turns(session_id);
    CREATE INDEX IF NOT EXISTS idx_al_user_token_ts ON access_log(user_id, token_hash_prefix, ts);
    CREATE INDEX IF NOT EXISTS idx_al_session_ts ON access_log(lucy_session_id, ts);
    CREATE INDEX IF NOT EXISTS idx_al_client_ip_ts ON access_log(client_ip, ts);
    CREATE INDEX IF NOT EXISTS idx_al_ts ON access_log(ts);
    CREATE INDEX IF NOT EXISTS idx_al_association_status ON access_log(association_status);
    CREATE INDEX IF NOT EXISTS idx_al_attempt_id ON access_log(attempt_id);
    CREATE INDEX IF NOT EXISTS idx_al_event_type ON access_log(event_type);
    CREATE INDEX IF NOT EXISTS idx_al_instance_id ON access_log(instance_id);
    -- P1-32/P1-33: lookups that scale with audit volume (inquiry detail, export link join) must not scan.
    CREATE INDEX IF NOT EXISTS idx_al_lucy_turn_id ON access_log(lucy_turn_id);
    CREATE INDEX IF NOT EXISTS idx_al_effective_turn_id ON access_log(effective_turn_id);
    CREATE INDEX IF NOT EXISTS idx_al_original_turn_id ON access_log(original_turn_id);
    CREATE INDEX IF NOT EXISTS idx_ital_access_log ON inferred_turn_access_logs(access_log_id);
    -- REQ-0153：默认问询列表无 user 前缀可用，窗口扫描/排序需要独立时间列索引；
    -- p95 取位按 duration_ms 排序，无索引时每次请求对全窗排序。
    CREATE INDEX IF NOT EXISTS idx_it_started ON inferred_turns(started_at);
    CREATE INDEX IF NOT EXISTS idx_ct_created ON conversation_turns(created_at);
    CREATE INDEX IF NOT EXISTS idx_al_duration ON access_log(duration_ms);
    -- P1-36：仅约束新版本（v2p5-2）行；旧行 trace_id 可空或重复，不受约束。
    CREATE UNIQUE INDEX IF NOT EXISTS uq_al_trace_v2p5_2 ON access_log(trace_id) WHERE derivation_version = '${SPAN_DERIVATION_VERSION}';
    -- REQ-0219 D1：每个入口恰好一条调用流水投影，以 operation_id 幂等（历史行 NULL 不受约束）。
    CREATE UNIQUE INDEX IF NOT EXISTS uq_al_operation_id ON access_log(operation_id);
  `);
  // REQ-0314 PR2 ASPG-08/11: access-map / reconciliation / eval-field indexes.
  // Small/new DBs build them synchronously; large existing DBs (> 50k rows)
  // leave them to `ensureAuditTraceIndexes`, which schedules the unref'd
  // background index worker so startup stays non-blocking.
  // Additive-column guarded: old DBs may lack `ledger_seq` / `role_ids` etc.
  try {
    const accessLogColumns = new Set(
      (db.prepare("PRAGMA table_info(access_log)").all() as Array<{ name?: string }>).map(
        (column) => column.name ?? ""
      )
    );
    const quickIndexDefinitions: Array<{
      name: string;
      columns: readonly string[];
      sql: string;
    }> = [
      {
        name: "idx_al_assoc_ts",
        columns: ["association_status", "ts", "id"],
        sql: "CREATE INDEX IF NOT EXISTS idx_al_assoc_ts ON access_log(association_status, ts, id)"
      },
      {
        name: "idx_al_ledger_seq",
        columns: ["ledger_seq"],
        sql: "CREATE INDEX IF NOT EXISTS idx_al_ledger_seq ON access_log(ledger_seq)"
      },
      {
        name: "idx_al_monitor_field",
        columns: ["ts", "role_ids", "user_agent", "outcome", "tool", "eval_mark"],
        sql: "CREATE INDEX IF NOT EXISTS idx_al_monitor_field ON access_log(ts, role_ids, user_agent, outcome, tool, eval_mark) WHERE role_ids IS NOT NULL AND role_ids <> ''"
      }
    ];
    for (const definition of quickIndexDefinitions) {
      if (!definition.columns.every((column) => accessLogColumns.has(column))) continue;
      const exists =
        db
          .prepare(
            "SELECT 1 AS found FROM sqlite_master WHERE type = 'index' AND name = ? LIMIT 1"
          )
          .get(definition.name) !== undefined;
      if (exists) continue;
      const sample = db
        .prepare("SELECT COUNT(*) AS cnt FROM (SELECT 1 FROM access_log LIMIT 50001)")
        .get() as { cnt?: number } | undefined;
      if (Number(sample?.cnt ?? 0) <= 50_000) {
        db.exec(definition.sql);
        try {
          db.exec(`ANALYZE ${definition.name}`);
        } catch {
          /* ANALYZE optional */
        }
      }
    }
  } catch {
    /* index maintenance below retries the definition */
  }
  // REQ-0314 T3 (OQ-2 option A): small DBs build synchronously; large DBs
  // schedule an unref'd worker so startup/readyz stay non-blocking.
  ensureAuditTraceIndexes(db, dbPath);
  ensureIngressReconcileSchema(db);
  enableForeignKeysWithInventory(db);
}

// ─── Spec 149 §8：运维问数连接的两张只读视图 ─────────────────────────────────
//
// 视图建在**审计热库**上，只读暴露调用流水。三条硬约束：
// 1. SELECT 列表**不得**含 Token 哈希、client_ip、user_agent、device_name、
//    权限快照、args_summary、eval_mark、问询原文（SC-06）；WHERE 可以引用后两列。
// 2. 默认用量口径复用 `defaultUsageConditionSql(alias).sql`（Spec 189 唯一事实源），
//    不维护第二份协议名单。
// 3. **按事件排除**自身追问：一次调用只要有一行来源属于自身追问，整次事件从
//    两张视图**同时**消失，不留下另一张表的残余行（R09）。
//
// 每次确保都 DROP VIEW 后重建；**不得** DROP 基表。

/**
 * 自身追问的物理表名回退集合。
 *
 * 只在**连接归属缺失**（`connection_id` 为空）时生效：其他连接上真实存在的
 * 同名业务表不会被误删（R09 / SC-22）。
 */
const OPS_EVIDENCE_SELF_PHYSICAL_TABLES = [
  "main.ops_calls",
  "main.ops_call_tables",
  "ops_calls",
  "ops_call_tables",
  "ops_agents",
  "ops_tokens",
  "ops_agent_activity",
  "ops_question_kpi_agents",
  "ops_grant_paths",
  "ops_access_paths",
  "ops_edge_signals",
  "ops_map_nodes",
  "ops_map_meta",
  "ops_table_adoption",
  "main.ops_agents",
  "main.ops_tokens",
  "main.ops_agent_activity",
  "main.ops_question_kpi_agents",
  "main.ops_grant_paths",
  "main.ops_access_paths",
  "main.ops_edge_signals",
  "main.ops_map_nodes",
  "main.ops_map_meta",
  "main.ops_table_adoption"
] as const;

/** 视图 SELECT 列表里**不允许**出现的列（SC-06）。 */
export const OPS_EVIDENCE_FORBIDDEN_SELECT_COLUMNS = [
  "token_hash",
  "token_hash_prefix",
  "client_ip",
  "user_agent",
  "device_name",
  "permission_snapshot_hash",
  "args_summary",
  "eval_mark",
  "query_preview",
  "question_preview"
] as const;

/** 自身追问谓词（两张视图共用同一段 SQL）。 */
function opsEvidenceSelfExclusionSql(alias: string): string {
  const physicalList = OPS_EVIDENCE_SELF_PHYSICAL_TABLES.map((name) => `'${name}'`).join(", ");
  return `NOT EXISTS (
    SELECT 1 FROM access_log_sources AS self
    WHERE self.access_log_id = ${alias}.id
      AND (
        self.connection_id IN ('lucy-ops', 'platform-telemetry')
        OR (
          COALESCE(self.connection_id, '') = ''
          AND self.physical_table IN (${physicalList})
        )
      )
  )`;
}

/**
 * 重建 W0 两张只读视图，并确保 W1 治理物化表 schema 存在。
 * 幂等：先 DROP VIEW 再 CREATE；W1 表用 CREATE TABLE IF NOT EXISTS（不 DROP 数据）。
 *
 * 调用方负责打开**审计热库**（本进程的单例连接与 KTX 读的是同一个文件）。
 * 基表 `access_log` / `access_log_sources` 不会被触碰。
 */
export async function recreateOpsEvidenceViews(): Promise<void> {
  const database = await getDb();
  const defaultUsage = defaultUsageConditionSql("access_log").sql;
  const selfExclusion = opsEvidenceSelfExclusionSql("access_log");

  database.exec("DROP VIEW IF EXISTS ops_call_tables; DROP VIEW IF EXISTS ops_calls;");

  database.exec(`
CREATE VIEW ops_calls AS
SELECT
  id AS event_id,
  ts,
  user_id AS agent_id,
  token_label,
  tool,
  outcome,
  duration_ms,
  decision_reason,
  error_detail,
  generated_sql,
  tables AS tables_json,
  request_id
FROM access_log
WHERE ${defaultUsage}
  AND ${selfExclusion};
`);

  database.exec(`
CREATE VIEW ops_call_tables AS
SELECT
  access_log.id AS event_id,
  access_log.ts,
  access_log.user_id AS agent_id,
  access_log.token_label,
  access_log.tool,
  access_log.outcome,
  access_log.duration_ms,
  access_log.decision_reason,
  access_log.error_detail,
  access_log.generated_sql,
  access_log.request_id,
  s.connection_id,
  s.schema_name,
  s.source_name,
  s.physical_table
FROM access_log
JOIN access_log_sources AS s ON s.access_log_id = access_log.id
WHERE ${defaultUsage}
  AND ${selfExclusion};
`);

  // W1 治理物化表（含 snapshot_id）；行由 governance-snapshot 写入。
  const { ensureGovernanceSnapshotTables } = await import("../ops-evidence/governance-snapshot.js");
  ensureGovernanceSnapshotTables(database);
}

/**
 * 断言运维问数源的 SELECT／表列不含禁止列，且基表仍在（SC-06 / SC-16 / §8）。
 *
 * 视图是 SQLite 对象，`PRAGMA table_info(view)` 给出的就是 SELECT 列表。
 */
export function assertOpsEvidenceViewsSafe(database: Database.Database): void {
  const sources = [
    "ops_calls",
    "ops_call_tables",
    "ops_agents",
    "ops_tokens",
    "ops_agent_activity",
    "ops_question_kpi_agents",
    "ops_grant_paths",
    "ops_access_paths",
    "ops_edge_signals",
    "ops_map_nodes",
    "ops_map_meta",
    "ops_table_adoption"
  ];
  for (const viewName of sources) {
    const columns = database
      .prepare(`PRAGMA table_info(${viewName})`)
      .all() as Array<{ name: string }>;
    if (columns.length === 0) {
      throw new Error(`ops evidence view ${viewName} does not exist`);
    }
    const present = new Set(columns.map((column) => column.name.toLowerCase()));
    for (const forbidden of OPS_EVIDENCE_FORBIDDEN_SELECT_COLUMNS) {
      if (present.has(forbidden.toLowerCase())) {
        throw new Error(
          `ops evidence view ${viewName} exposes a forbidden column: ${forbidden}`
        );
      }
    }
  }
  for (const baseTable of ["access_log", "access_log_sources"]) {
    const row = database
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
      .get(baseTable);
    if (row === undefined) {
      throw new Error(`ops evidence base table ${baseTable} is missing`);
    }
  }
}

let insertStmt: Database.Statement | null = null;
let operationIdStmt: Database.Statement | null = null;
let snapshotStmt: Database.Statement | null = null;

// ─── B25：账本提交序号（as-of S 视图）───────────────────────────────────────
//
// `access_log.ledger_seq` / `association_revisions.ledger_seq` 记录该行写入时
// canonical ledger 的**已提交上界**（`MAX(seq)`）。
//
// 口径说明（写入报告的「需要回写 Spec 的偏差清单」）：
//   - 该口径是**保守上界**：行只在其 ledger_seq 之后才可能被后续账本事件改变，
//     因此 as-of S 视图纳入 `ledger_seq <= S` 的行是安全的。
//   - 它**不是**「该行所依赖的全部账本事件序号」：access_log 行在
//     `response_prepared` 提交**之前**写入，因此行的 `delivery_status` 反映
//     写入时刻的观测。精确的 as-of 视图仍需账本历史（Spec N18）。



export function isTokenRevoked(tokenHash: string): Promise<boolean> {
  return getDb().then((database) => {
    const row = database.prepare("SELECT 1 FROM revoked_tokens WHERE token_hash = ?").get(tokenHash);
    return row !== undefined;
  });
}

function truncateErrorDetail(value: string): string {
  if (value.length <= 500) return value;
  const digest = createHash("sha256").update(value).digest("hex").slice(0, 16);
  const marker = ` <truncated sha256:${digest}>`;
  return `${value.slice(0, 500 - marker.length)}${marker}`;
}

function encodeAuditCostCapture(entry: AccessLogEntry): string | null {
  try {
    const draft = entry.costCaptureDraft ?? draftFromAuditObservation({
      ts: entry.ts,
      userId: entry.userId,
      tool: entry.tool,
      evalMark: entry.evalMark,
      ingressKind: entry.ingressKind,
      rpcMethod: entry.rpcMethod,
      instanceId: entry.instanceId,
      lucyTurnId: entry.lucyTurnId,
      associationStatus: entry.associationStatus,
      classificationVersion: entry.classificationVersion,
      actorId: entry.actorId,
      actorKind: entry.actorKind,
      client: entry.client,
      clientVersion: entry.clientVersion,
      reportedClient: entry.reportedClient,
      reportedClientVersion: entry.reportedClientVersion,
      reconstructed: entry.reconstructedFromLedger === true,
      attempts: entry.attempts,
      attemptId: entry.attemptId,
      parentAttemptId: entry.parentAttemptId,
      retryOf: entry.retryOf,
      usageArgs: entry.accessClassificationArgs ?? null,
      observed: entry.costObserved,
      skillUri: entry.skillUri,
      skillVersion: entry.skillVersion,
      skillFileVersion: entry.skillFileVersion,
      skillAction: entry.skillAction,
      wikiInjectedKeys: entry.wikiInjectedKeys,
      wikiVersions: entry.wikiVersions
    });
    return encodeCostCaptureJson(draft);
  } catch {
    return null;
  }
}

export async function writeLog(
  entry: AccessLogEntry, sources: AccessLogSourceRecord[] = []
): Promise<number> {
  // REQ-0219 Wf — test-only projection fault gate; inert unless the fault switch is on.
  const settleTestFault = await enterAuditTestProjectionWrite(entry.operationId);
  try {
    return await guardRecoveryJob("audit-log", () => enqueueLog(entry, sources));
  } finally {
    settleTestFault();
  }
}

async function enqueueLog(entry: AccessLogEntry, sources: AccessLogSourceRecord[]): Promise<number> {
  // Wall clock includes live turns and belongs to the main process.
  const slow = usageSlowMark({
    tool: entry.tool,
    durationMs: entry.durationMs,
    lucyTurnId: entry.lucyTurnId
  });
  entry = {
    ...entry,
    turnWallClockMs: slow.turnWallClockMs ?? undefined,
    isSlowCall: slow.isSlowCall,
    slowBasis: slow.slowBasis ?? undefined
  };
  const abort = auditTestFaultsEnabled() && consumeAuditTxAbortFailure(entry.operationId);
  try {
    return await runWrite("audit", "audit.log", [entry, sources, abort], { key: entry.operationId });
  } catch (error) {
    // Reconcile after the old writer has replied or exited. A successful proof
    // never resumes the rejected caller or replays downstream business work.
    const code = (error as { code?: string }).code;
    const unconfirmed = (error as { writeUnconfirmed?: boolean })?.writeUnconfirmed === true;
    if (entry.operationId && (unconfirmed || code === "writer_timeout")) {
      void recoverDeliveredLog(entry, sources);
    }
    throw error;
  }
}

async function recoverDeliveredLog(
  entry: AccessLogEntry, sources: AccessLogSourceRecord[]
): Promise<void> {
  if (!entry.operationId) return;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const confirmed = await runWrite<number>("audit", "audit.confirmLog", [entry, sources], {
        key: entry.operationId, recovery: true
      });
      if (confirmed) return;
      await runWrite<number>("audit", "audit.log", [entry, sources, false], {
        key: entry.operationId, recovery: true
      });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  console.warn("[lucy-audit] access log recovery unavailable");
}

function sourceIdentity(source: AccessLogSourceRecord): string {
  return JSON.stringify([source.connectionId ?? null, source.schemaName ?? null, source.sourceName ?? null,
    source.physicalTable, source.extractionMethod, source.confidence]);
}

function assertSameSources(database: Database.Database, id: number, expected: AccessLogSourceRecord[]): void {
  const rows = database.prepare(`
    SELECT connection_id AS connectionId, schema_name AS schemaName, source_name AS sourceName,
      physical_table AS physicalTable, extraction_method AS extractionMethod, confidence
    FROM access_log_sources WHERE access_log_id = ?
  `).all(id) as AccessLogSourceRecord[];
  const actual = rows.map(sourceIdentity).sort();
  const wanted = expected.map(sourceIdentity).sort();
  if (actual.length !== wanted.length || actual.some((value, i) => value !== wanted[i])) {
    throw Object.assign(new Error("audit_source_mismatch"), { code: "audit_source_mismatch" });
  }
}

async function assertAuditWriteTarget(database: Database.Database, operationId?: string): Promise<void> {
  const expected = await auditWriteTarget(database);
  const current = await auditFileIdentity(database.name);
  if (current !== expected || db !== database || !database.open) {
    const existing = operationId
      ? database.prepare("SELECT id FROM access_log WHERE operation_id = ?").get(operationId)
      : undefined;
    const message = existing ? "audit database replaced before replay" : "audit database replaced before write";
    throw Object.assign(new Error(message), {
      code: existing ? "audit_replaced_before_replay" : "audit_replaced_before_write"
    });
  }
}

export async function persistLog(
  entry: AccessLogEntry, sources: AccessLogSourceRecord[], abort: boolean, confirmOnly = false
): Promise<number> {
  if (!inAuditWriter) throw new Error("audit_writer_required");
  const database = await getDb();
  await assertAuditWriteTarget(database, entry.operationId);
  return persistLogRow(database, entry, sources, abort, confirmOnly);
}

/** One commit for a burst of disconnected subscribers. Each existing row
 * transaction becomes a savepoint, including sources, spans and snapshots. */
export async function persistStreamLogs(rows: [AccessLogEntry, AccessLogSourceRecord[], boolean][]) {
  if (!inAuditWriter || rows.length < 2 || rows.length > 16) throw new Error("audit_batch_invalid");
  const database = await getDb();
  await assertAuditWriteTarget(database);
  if (database.inTransaction || !writerRemainingMs()) throw new Error("audit_batch_unavailable");
  let committing = false;
  try {
    return database.transaction(() => {
      const results = rows.map(([entry, sources, abort]) => {
        if (!writerRemainingMs()) return { ok: false, code: "writer_deadline" };
        try {
          return { ok: true, value: persistLogRow(database, entry, sources, abort, false) };
        } catch (error) {
          // SQLite may have rolled back the *entire* transaction on I/O
          // failure. Never continue in autocommit or return earlier IDs.
          if (!database.inTransaction) throw error;
          const code = (error as { code?: string })?.code;
          return { ok: false, code: typeof code === "string" && /^[A-Za-z0-9_]{1,64}$/.test(code)
            ? code : "writer_command_failed" };
        }
      });
      committing = true;
      return results;
    }).immediate();
  } catch (error) {
    if (committing) {
      throw Object.assign(new Error("audit commit uncertain"), { code: "audit_commit_uncertain", writeUnconfirmed: true });
    }
    throw error;
  }
}

function persistLogRow(
  database: Database.Database, entry: AccessLogEntry, sources: AccessLogSourceRecord[], abort: boolean, confirmOnly: boolean
): number {
  if (!insertStmt) {
    // B8: 补写此前「声明了但没写」的列 —— attempt_id / parent_attempt_id /
    // event_type / instance_id / credential_principal_id / classification_version /
    // attribution_rule_version。生产真实行此前这些列全为 NULL。
    // B18: 四轴分类结果与主状态由**同一个**分类函数产出（写路径与读路径共用）。
    insertStmt = database.prepare(`
      INSERT INTO access_log
        (ts, user_id, token_label, token_hash_prefix, lucy_session_id, lucy_turn_id, turn_attribution_mode, turn_attribution_confidence, turn_attribution_reason, association_status, original_turn_id, original_attribution_mode, original_association_status, original_attribution_confidence, original_reason, effective_turn_id, effective_attribution_mode, effective_association_status, effective_attribution_confidence, effective_reason, lucy_platform, client, client_version, client_ip, client_forwarded_for, user_agent, device_name, tool, tables, args_summary, args_exec, attempts, query_hash, query_length, query_operation, query_preview, query_artifact_ref, generated_sql, outcome, error_detail, duration_ms, response_bytes, response_row_count, response_column_count, response_truncated, request_id, trace_id, role_ids, permission_snapshot_hash, effective_tables_count, decision_reason, policy_version, capability_digest, skill_uri, skill_version, skill_file_version, skill_action, skill_roles_allowed, matched_role_id, compiler_reason, failure_dimension, applied_version, applied_business_date, applied_value_kind, actor_id, actor_kind, wiki_injected_keys, wiki_versions, eval_mark, is_slow_call, slow_basis, result_empty, turn_wall_clock_ms, reported_client, reported_client_version, attempt_id, parent_attempt_id, event_type, instance_id, credential_principal_id, classification_version, attribution_rule_version, transport_sub_type, transport_status, authorization_status, execution_status, usability_status, primary_status, derivation_version, delivery_status, null_reason, legacy_outcome, digest_kind, digest_version, preview_version, ingress_event_id, operation_id, ingress_kind, direct_write, endpoint_id, ledger_seq, client_call_id, client_event_id, upstream_operation_id, rpc_request_id, retry_of, reported_role, observed_role_ids, observed_protocol, inferred_client, inference_method, inference_confidence, inference_rule_version, error_category, ip_source, trusted_source, rejection_fingerprint, call_access_class, shape_mode, sql_text, sql_missing_reason, sql_sent, sql_exec, error_detail_replaced, av_sources_json, av_caliber_ref_json, av_cutoff_status, sql_original_bytes, sql_sha256, response_columns_json, next_step_kind, timeout_diagnostics_json, cost_capture_json)
      VALUES
        (@ts, @userId, @tokenLabel, @tokenHashPrefix, @lucySessionId, @lucyTurnId, @turnAttributionMode, @turnAttributionConfidence, @turnAttributionReason, @associationStatus, @originalTurnId, @originalAttributionMode, @originalAssociationStatus, @originalAttributionConfidence, @originalReason, @effectiveTurnId, @effectiveAttributionMode, @effectiveAssociationStatus, @effectiveAttributionConfidence, @effectiveReason, @lucyPlatform, @client, @clientVersion, @clientIp, @clientForwardedFor, @userAgent, @deviceName, @tool, @tables, @argsSummary, @argsExec, @attempts, @queryHash, @queryLength, @queryOperation, @queryPreview, @queryArtifactRef, @generatedSql, @outcome, @errorDetail, @durationMs, @responseBytes, @responseRowCount, @responseColumnCount, @responseTruncated, @requestId, @traceId, @roleIds, @permissionSnapshotHash, @effectiveTablesCount, @decisionReason, @policyVersion, @capabilityDigest, @skillUri, @skillVersion, @skillFileVersion, @skillAction, @skillRolesAllowed, @matchedRoleId, @compilerReason, @failureDimension, @appliedVersion, @appliedBusinessDate, @appliedValueKind, @actorId, @actorKind, @wikiInjectedKeys, @wikiVersions, @evalMark, @isSlowCall, @slowBasis, @resultEmpty, @turnWallClockMs, @reportedClient, @reportedClientVersion, @attemptId, @parentAttemptId, @eventType, @instanceId, @credentialPrincipalId, @classificationVersion, @attributionRuleVersion, @transportSubType, @transportStatus, @authorizationStatus, @executionStatus, @usabilityStatus, @primaryStatus, @derivationVersion, @deliveryStatus, @nullReason, @legacyOutcome, @digestKind, @digestVersion, @previewVersion, @ingressEventId, @operationId, @ingressKind, @directWrite, @endpointId, @ledgerSeq, @clientCallId, @clientEventId, @upstreamOperationId, @rpcRequestId, @retryOf, @reportedRole, @observedRoleIds, @observedProtocol, @inferredClient, @inferenceMethod, @inferenceConfidence, @inferenceRuleVersion, @errorCategory, @ipSource, @trustedSource, @rejectionFingerprint, @callAccessClass, @shapeMode, @sqlText, @sqlMissingReason, @sqlSent, @sqlExec, @errorDetailReplaced, @avSourcesJson, @avCaliberRefJson, @avCutoffStatus, @sqlOriginalBytes, @sqlSha256, @responseColumnsJson, @nextStepKind, @timeoutDiagnosticsJson, @costCaptureJson)
      ON CONFLICT(operation_id) DO NOTHING
    `);
  }
  // B18: 生产写路径接入 v2p5-1 分类（读路径共用同一函数）。
  const classified = classifyAuditEvent({
    tool: entry.tool,
    outcome: entry.outcome,
    decisionReason: entry.decisionReason,
    failureDimension: entry.failureDimension,
    responseRowCount: entry.responseRowCount,
    responseBytes: entry.responseBytes,
    errorDetail: entry.errorDetail,
    eventTypeHint: entry.eventType,
    authorizationStatusHint: entry.associationStatus === "conflict" ? "unknown" : undefined,
    evidence: entry.executionEvidence
  });
  // REQ-0218 D15 — the single call-level access-class write point.
  const callAccessClass = classifyAccessClass({
    evalMark: entry.evalMark === true,
    workloadClass: entry.workloadClass,
    args: entry.accessClassificationArgs,
    sourceNames: entry.accessSourceNames
  });
  // REQ-0219 §2.1 兜底 — 最后一道关：对诊断文本列统一过滤。
  // 只放行「Lucy 固定码」形态；其余替换为受控占位并置 error_detail_replaced=1。
  // 拒绝路径里 error_detail 与 decision_reason 是同一条 Lucy 内部原因（含策略编译全文、角色标识）；
  // 仅当两列逐字相同才豁免。上游文本从不写入 decision_reason，故不会借此绕过。
  const errorDetailIsLucyDecision = typeof entry.errorDetail === "string"
    && entry.errorDetail !== ""
    && entry.errorDetail === entry.decisionReason;
  const sanitizedErrorDetail: SanitizedDiagnosticResult = errorDetailIsLucyDecision
    ? { text: entry.errorDetail, replaced: false }
    : sanitizeAuditDiagnosticText(entry.errorDetail);
  // decision_reason／compiler_reason 由 Lucy 内部路径生成（含策略编译全文，Spec 178 契约），不是外部文本，不走外部文本闸门。
  const sanitizedDecisionReason: SanitizedDiagnosticResult = { text: entry.decisionReason, replaced: false };
  const sanitizedCompilerReason: SanitizedDiagnosticResult = { text: entry.compilerReason, replaced: false };
  const sanitizedSqlMissingReason = sanitizeAuditDiagnosticText(entry.sqlMissingReason);
  const rawAttempts = entry.attempts ?? [];
  const sanitizedAttempts = rawAttempts.length > 0
    ? sanitizeAttemptReasons(rawAttempts as Array<Record<string, unknown>>)
    : { attempts: rawAttempts, replaced: false };
  // Also flag if the source already called formatExternalAuditText/formatAuditErrorWithExternal.
  const sourceAlreadyReplaced =
    containsExternalTextPlaceholder(entry.errorDetail) ||
    containsExternalTextPlaceholder(entry.decisionReason);
  const anyReplaced = entry.errorDetailReplaced === true
    || sanitizedErrorDetail.replaced
    || sanitizedDecisionReason.replaced
    || sanitizedCompilerReason.replaced
    || sanitizedSqlMissingReason.replaced
    || sanitizedAttempts.replaced
    || sourceAlreadyReplaced;
  const rowParams = {
    ts: entry.ts,
    userId: entry.userId,
    tokenLabel: entry.tokenLabel ?? null,
    tokenHashPrefix: entry.tokenHashPrefix ?? null,
    lucySessionId: entry.lucySessionId ?? null,
    lucyTurnId: entry.lucyTurnId ?? null,
    turnAttributionMode: entry.turnAttributionMode ?? null,
    turnAttributionConfidence: entry.turnAttributionConfidence ?? null,
    turnAttributionReason: entry.turnAttributionReason ?? null,
    associationStatus: entry.associationStatus ?? null,
    originalTurnId: entry.originalTurnId ?? null,
    originalAttributionMode: entry.originalAttributionMode ?? null,
    originalAssociationStatus: entry.originalAssociationStatus ?? null,
    originalAttributionConfidence: entry.originalAttributionConfidence ?? null,
    originalReason: entry.originalReason ?? null,
    effectiveTurnId: entry.effectiveTurnId ?? null,
    effectiveAttributionMode: entry.effectiveAttributionMode ?? null,
    effectiveAssociationStatus: entry.effectiveAssociationStatus ?? null,
    effectiveAttributionConfidence: entry.effectiveAttributionConfidence ?? null,
    effectiveReason: entry.effectiveReason ?? null,
    lucyPlatform: entry.lucyPlatform ?? null,
    client: entry.client ?? null,
    clientVersion: entry.clientVersion ?? null,
    reportedClient: entry.reportedClient ?? null,
    reportedClientVersion: entry.reportedClientVersion ?? null,
    clientIp: entry.clientIp ?? null,
    clientForwardedFor: entry.clientForwardedFor ?? null,
    userAgent: entry.userAgent ?? null,
    deviceName: entry.deviceName ?? null,
    tool: entry.tool,
    tables: entry.tables ? JSON.stringify(entry.tables) : null,
    argsSummary: entry.argsSummary ? JSON.stringify(entry.argsSummary) : null,
    argsExec: entry.argsExec ?? null,
    attempts: sanitizedAttempts.attempts.length > 0 ? JSON.stringify(sanitizedAttempts.attempts) : null,
    queryHash: entry.queryHash ?? null,
    queryLength: entry.queryLength ?? null,
    queryOperation: entry.queryOperation ?? null,
    queryPreview: entry.queryPreview ?? null,
    queryArtifactRef: entry.queryArtifactRef ?? null,
    generatedSql: entry.generatedSql ?? null,
    outcome: entry.outcome,
    errorDetail: sanitizedErrorDetail.text ? truncateErrorDetail(redactStorageDetail(sanitizedErrorDetail.text)) : null,
    durationMs: entry.durationMs,
    responseBytes: entry.responseBytes ?? null,
    responseRowCount: entry.responseRowCount ?? null,
    responseColumnCount: entry.responseColumnCount ?? null,
    responseTruncated: entry.responseTruncated === undefined ? null : (entry.responseTruncated ? 1 : 0),
    requestId: String(entry.requestId),
    traceId: entry.traceId ?? null,
    roleIds: entry.roleIds ? JSON.stringify(entry.roleIds) : null,
    permissionSnapshotHash: entry.permissionSnapshotHash ?? entry.permissionSnapshot?.hash ?? null,
    effectiveTablesCount: entry.effectiveTablesCount ?? null,
    decisionReason: sanitizedDecisionReason.text ?? null,
    policyVersion: entry.policyVersion ?? null,
    capabilityDigest: entry.capabilityDigest
      ?? entry.permissionSnapshot?.capabilityDigest
      ?? null,
    skillUri: entry.skillUri ?? null,
    skillVersion: entry.skillVersion ?? null,
    skillFileVersion: entry.skillFileVersion ?? null,
    skillAction: entry.skillAction ?? null,
    skillRolesAllowed: entry.skillRolesAllowed ? JSON.stringify(entry.skillRolesAllowed) : null,
    matchedRoleId: entry.matchedRoleId ?? null,
    compilerReason: sanitizedCompilerReason.text ?? null,
    failureDimension: entry.failureDimension ?? null,
    appliedVersion: entry.appliedVersion ?? null,
    appliedBusinessDate: entry.appliedBusinessDate ?? null,
    appliedValueKind: entry.appliedValueKind ?? null,
    actorId: entry.actorId ?? null,
    actorKind: entry.actorKind ?? null,
    wikiInjectedKeys: entry.wikiInjectedKeys ? JSON.stringify(entry.wikiInjectedKeys) : null,
    wikiVersions: entry.wikiVersions ? JSON.stringify(entry.wikiVersions) : null,
    evalMark: entry.evalMark === true ? 1 : 0,
    isSlowCall: entry.isSlowCall === true ? 1 : 0,
    slowBasis: entry.slowBasis ?? null,
    resultEmpty: entry.resultEmpty === true ? 1 : 0,
    turnWallClockMs: entry.turnWallClockMs ?? null,
    // ─── B8：此前声明但未写的列 ───────────────────────────────────────────
    attemptId: entry.attemptId ?? null,
    parentAttemptId: entry.parentAttemptId ?? null,
    eventType: entry.eventType ?? classified.eventType,
    instanceId: entry.instanceId ?? null,
    credentialPrincipalId: entry.credentialPrincipalId ?? null,
    classificationVersion: entry.classificationVersion ?? CLASSIFICATION_VERSION_V2P5,
    attributionRuleVersion: entry.attributionRuleVersion ?? null,
    // ─── B18：分类与派生结果（写 / 读路径同源）────────────────────────────
    transportSubType: classified.transportSubType,
    transportStatus: classified.transportStatus,
    authorizationStatus: classified.authorizationStatus,
    executionStatus: classified.executionStatus,
    usabilityStatus: classified.usabilityStatus,
    primaryStatus: classified.primaryStatus,
    derivationVersion: entry.spans && entry.spans.length > 0 ? SPAN_DERIVATION_VERSION : classified.derivationVersion,
    deliveryStatus: classified.deliveryStatus,
    nullReason: classified.nullReason,
    legacyOutcome: entry.outcome,
    errorCategory: classified.errorCategory ?? null,
    ipSource: entry.ipSource ?? null,
    trustedSource: entry.trustedSource ?? null,
    rejectionFingerprint: entry.rejectionFingerprint ?? null,
    callAccessClass,
    // ─── U11：摘要 / 预览版本 ────────────────────────────────────────────
    digestKind: entry.digestKind ?? null,
    digestVersion: entry.digestVersion ?? (entry.digestKind ? DIGEST_VERSION_V2P5 : null),
    previewVersion: entry.previewVersion ?? null,
    // ─── S02 / S03：入口与标识 ───────────────────────────────────────────
    ingressEventId: entry.ingressEventId ?? null,
    operationId: entry.operationId ?? null,
    ingressKind: entry.ingressKind ?? null,
    directWrite: entry.directWrite === true ? 1 : null,
    endpointId: entry.endpointId ?? null,
    ledgerSeq: null as number | null,
    clientCallId: entry.clientCallId ?? null,
    clientEventId: entry.clientEventId ?? null,
    upstreamOperationId: entry.upstreamOperationId ?? null,
    rpcRequestId: entry.rpcRequestId ?? null,
    retryOf: entry.retryOf ?? null,
    // ─── S01(e)：三族分离 ────────────────────────────────────────────────
    reportedRole: entry.reportedRole ?? null,
    observedRoleIds: entry.observedRoleIds ? JSON.stringify(entry.observedRoleIds) : null,
    observedProtocol: entry.observedProtocol ?? null,
    inferredClient: entry.inferredClient ?? null,
    inferenceMethod: entry.inferenceMethod ?? null,
    inferenceConfidence: entry.inferenceConfidence ?? null,
    inferenceRuleVersion: entry.inferenceRuleVersion ?? null,
    // REQ-0137 §3.5.5 — RLS 分析型形态标签（机器字段）。
    shapeMode: entry.shapeMode ?? null,
    // ─── REQ-0219 D8 §2.2 — SQL 三字段（不进 CSV）────────────────────────
    sqlText: entry.sqlText ?? null,
    sqlMissingReason: sanitizedSqlMissingReason.text ?? null,
    sqlSent: entry.sqlSent ?? null,
    sqlExec: entry.sqlExec ?? null,
    // ─── REQ-0219 §2.1 — 输出摘要白名单（兜底保证一致）─────────────────
    errorDetailReplaced: anyReplaced ? 1 : null,
    // ─── REQ-0219 §2.1 — answer_verifiability 逐字段重建（不进 CSV）─────
    avSourcesJson: entry.avSourcesJson ?? null,
    avCaliberRefJson: entry.avCaliberRefJson ?? null,
    avCutoffStatus: entry.avCutoffStatus ?? null,
    sqlOriginalBytes: entry.sqlText != null ? entry.sqlOriginalBytes ?? null : null,
    sqlSha256: entry.sqlText != null ? entry.sqlSha256 ?? null : null,
    responseColumnsJson: entry.responseColumnsJson ?? null,
    nextStepKind: entry.nextStepKind ?? null,
    timeoutDiagnosticsJson: entry.timeoutDiagnosticsJson ?? null,
    costCaptureJson: encodeAuditCostCapture(entry)
  };
  const inquiryTurnId = typeof entry.lucyTurnId === "string" && entry.lucyTurnId.trim()
    ? entry.lucyTurnId.trim()
    : null;
  const spans = entry.spans ?? [];
  // P1-36 D4：行与全部 span 同一事务提交；任一失败整笔回滚（无孤儿行 / 孤儿 span）。
  // REQ-0218 D15：问询级接入类别与调用行在同一事务更新（probe 只升不降）。
  // REQ-0257 QCF-08：隔离故障点 auditTxAbortFailures 在 INSERT 后事务提交前触发异常，验证同事务原子回滚。
  const stmt = insertStmt;
  const spanStmt = spans.length > 0 ? (spanInsertStmt ??= database.prepare(SPAN_INSERT_SQL)) : null;
  const inquiryStmt = inquiryTurnId
    ? (inquiryAccessClassStmt ??= database.prepare(`
        UPDATE conversation_turns
        SET inquiry_access_class = CASE
          WHEN @accessClass = 'probe' THEN 'probe'
          WHEN inquiry_access_class IS NULL THEN COALESCE(inquiry_base_access_class, @accessClass)
          ELSE inquiry_access_class
        END
        WHERE turn_id = @turnId
      `))
    : null;
  const writeAll = database.transaction((): number => {
    if (entry.operationId) {
      // Compare normalized immutable inputs in SQL (NULL-safe). The timestamp,
      // delivery route and current attribution can change on a replay.
      if (!operationIdStmt) {
        // The keys come exclusively from the literal rowParams above. Keep all
        // persisted fields in the comparison by default, including new columns.
        const mutable = new Set([
          "ts", "directWrite", "ledgerSeq", "turnWallClockMs", "isSlowCall", "slowBasis",
          "lucyTurnId", "turnAttributionMode", "turnAttributionConfidence", "turnAttributionReason", "associationStatus",
          "effectiveTurnId", "effectiveAttributionMode", "effectiveAssociationStatus", "effectiveAttributionConfidence", "effectiveReason"
        ]);
        const equality = Object.keys(rowParams).filter(key => !mutable.has(key))
          .map(key => key === "costCaptureJson"
            ? "json_remove(cost_capture_json, '$.observedAt', '$.bootId') IS json_remove(@costCaptureJson, '$.observedAt', '$.bootId')"
            : `${key.replace(/[A-Z]/g, c => "_" + c.toLowerCase())} IS @${key}`)
          .join(" AND ");
        operationIdStmt = database.prepare(
          `SELECT id, (${equality}) AS matches FROM access_log WHERE operation_id = @operationId`
        );
      }
      const existing = operationIdStmt.get(rowParams) as { id: number; matches: number } | undefined;
      if (existing) {
        if (!existing.matches) throw Object.assign(new Error("audit_log_mismatch"), { code: "audit_log_mismatch" });
        assertSameSources(database, existing.id, sources);
        return existing.id;
      }
    }
    // Zero is never a valid access-log row id. Do not create an absent row
    // or append any sources while resolving an uncertain commit.
    if (confirmOnly) return 0;
    if (entry.permissionSnapshot) {
      if (!snapshotStmt) {
        snapshotStmt = database.prepare(`
          INSERT OR IGNORE INTO permission_snapshots
            (hash, created_at, roles_json, resolved_json, capability_digest, tool_classification_version)
          VALUES
            (@hash, @createdAt, @rolesJson, @resolvedJson, @capabilityDigest, @toolClassificationVersion)
        `);
      }
      snapshotStmt.run({
        hash: entry.permissionSnapshot.hash,
        createdAt: entry.ts,
        rolesJson: JSON.stringify(entry.permissionSnapshot.rolesJson),
        resolvedJson: JSON.stringify(entry.permissionSnapshot.resolvedJson),
        capabilityDigest: entry.permissionSnapshot.capabilityDigest
          ?? entry.capabilityDigest
          ?? null,
        toolClassificationVersion: entry.permissionSnapshot.toolClassificationVersion ?? null
      });
    }
    rowParams.ledgerSeq = readWriterSequence();
    const inserted = stmt.run(rowParams);
    if (inserted.changes !== 1) throw new Error("audit_insert_failed");
    const accessLogId = Number(inserted.lastInsertRowid);
    insertSourceRows(database, accessLogId, entry.ts, entry.userId, entry.tool, sources, rowParams.ledgerSeq);
    for (const span of spans) spanStmt!.run({ ...span, accessLogId });
    if (inquiryStmt && inquiryTurnId) {
      inquiryStmt.run({ accessClass: callAccessClass, turnId: inquiryTurnId });
    }
    if (abort) {
      throw Object.assign(new AuditTestFaultError("audit_tx_abort_failure"), { code: "audit_tx_abort_failure" });
    }
    return accessLogId;
  });
  return confirmOnly ? writeAll.deferred() : writeAll.immediate();
}

/** Ensures the idempotent access-log migration completed before returning Skill bodies. */
export async function ensureSkillAuditReady(): Promise<void> {
  if (!inAuditWriter) return runWrite("audit", "audit.ensureSkillAuditReady", []);
  await getDb();
}

// ─── B16 / B24：预算四维的持久化存储 ────────────────────────────────────────
//
// 预算计数器此前**纯内存**，进程重启即清零（E-8）→ 重启即可绕过预算。
// 现在落库；`question-experience.ts` 的 `BudgetPersistence` 接口消费它。
//
// 四维：业务调用数 / 尝试次数 / 墙钟起点 / 并发占用峰值 + 当前值。
// 重连与省略 `begin_question` **不重置**任何一档（作用域键由调用方决定）。

const BUDGET_STATE_TABLE = `
CREATE TABLE IF NOT EXISTS question_budget_state (
  scope_key         TEXT PRIMARY KEY,
  started_at        INTEGER NOT NULL,
  origin_started_at INTEGER NOT NULL,
  calls             INTEGER NOT NULL DEFAULT 0,
  continuations     INTEGER NOT NULL DEFAULT 0,
  attempts          INTEGER NOT NULL DEFAULT 0,
  peak_concurrency  INTEGER NOT NULL DEFAULT 0,
  current_concurrency INTEGER NOT NULL DEFAULT 0,
  updated_at        INTEGER NOT NULL
);
`;

const BUDGET_STATE_COLUMNS = [
  ["busy_ms", "INTEGER NOT NULL DEFAULT 0"],
  ["round", "INTEGER NOT NULL DEFAULT 0"],
  ["turn_id", "TEXT"],
  ["window_id", "INTEGER NOT NULL DEFAULT 0"],
  ["pending_token", "TEXT"],
  ["presented_token", "TEXT"],
  ["archived_busy_json", "TEXT"],
  // P1-74 / SC-E9b：续查档数快照、代次与 new_question 声明随状态行同事务恢复。
  ["continuation_policy", "TEXT"],
  ["generation", "INTEGER NOT NULL DEFAULT 0"],
  ["pending_reopen_json", "TEXT"],
  // REQ-0122 D1：轻工具本窗计数；旧行缺省 0。
  ["meta_calls", "INTEGER NOT NULL DEFAULT 0"]
] as const;

const BUDGET_IDEMPOTENCY_TABLE = `
CREATE TABLE IF NOT EXISTS question_budget_idempotency (
  scope_key TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  PRIMARY KEY (scope_key, idempotency_key)
);
`;

export type PersistedBudgetState = {
  startedAt: number;
  originStartedAt: number;
  calls: number;
  continuations: number;
  attempts: number;
  peakConcurrency: number;
  currentConcurrency: number;
  busyMs?: number;
  round?: number;
  turnId?: string | null;
  windowId?: number;
  pendingToken?: string | null;
  presentedToken?: string | null;
  archivedBusyMsByWindow?: Record<string, number>;
  scopeKey?: string | null;
  /** P1-74：续查档数快照（active=1 / inactive=默认 5）；旧行缺省由调用方按 turnId 推导一次。 */
  continuationPolicy?: "active" | "inactive";
  /** P1-74：代次；幂等键含代次，旧凭证不得跨代兑现。 */
  generation?: number;
  /** P1-74：mode=new_question 声明（与 pendingToken 互斥）。 */
  pendingReopen?: { token: string; round: number; windowId: number; generation: number } | null;
  /** REQ-0122 D1：轻工具本窗计数。 */
  metaCalls?: number;
};

let budgetTableReady = false;

async function ensureBudgetStateTable(database: Database.Database): Promise<void> {
  if (budgetTableReady) return;
  database.exec(BUDGET_STATE_TABLE);
  database.exec(BUDGET_IDEMPOTENCY_TABLE);
  for (const [column, definition] of BUDGET_STATE_COLUMNS) {
    ensureColumn(database, "question_budget_state", column, definition);
  }
  budgetTableReady = true;
}

/** 读取某个作用域的预算状态；不存在返回 null。 */
export async function loadBudgetState(
  scopeKey: string, deadlineMs?: number, recovery = false
): Promise<{ row: PersistedBudgetState; appliedKeys: string[] } | null> {
  if (!inAuditWriter) return runWrite("audit", "audit.loadBudgetState", [scopeKey], { key: scopeKey, deadlineMs, recovery });
  const database = await getDb();
  await ensureBudgetStateTable(database);
  return readBudgetState(database, scopeKey);
}

function readBudgetState(database: Database.Database, scopeKey: string): {
  row: PersistedBudgetState; appliedKeys: string[]
} | null {
  const row = database
    .prepare(
      `SELECT started_at, origin_started_at, calls, continuations, attempts,
              peak_concurrency, current_concurrency, busy_ms, round, turn_id,
              window_id, pending_token, presented_token, archived_busy_json,
              continuation_policy, generation, pending_reopen_json, meta_calls
         FROM question_budget_state WHERE scope_key = ?`
    )
    .get(scopeKey) as
    | {
        started_at: number;
        origin_started_at: number;
        calls: number;
        continuations: number;
        attempts: number;
        peak_concurrency: number;
        current_concurrency: number;
        busy_ms: number | null;
        round: number | null;
        turn_id: string | null;
        window_id: number | null;
        pending_token: string | null;
        presented_token: string | null;
        archived_busy_json: string | null;
        continuation_policy: string | null;
        generation: number | null;
        pending_reopen_json: string | null;
        meta_calls: number | null;
      }
    | undefined;
  if (!row) return null;
  let archived: Record<string, number> = {};
  if (row.archived_busy_json) {
    try {
      const parsed = JSON.parse(row.archived_busy_json) as Record<string, number>;
      if (parsed && typeof parsed === "object") archived = parsed;
    } catch {
      archived = {};
    }
  }
  let pendingReopen: { token: string; round: number; windowId: number; generation: number } | null = null;
  if (row.pending_reopen_json) {
    try {
      const parsed = JSON.parse(row.pending_reopen_json) as {
        token?: unknown; round?: unknown; windowId?: unknown; generation?: unknown;
      };
      if (
        parsed && typeof parsed === "object"
        && typeof parsed.token === "string"
        && typeof parsed.round === "number"
        && typeof parsed.windowId === "number"
        && typeof parsed.generation === "number"
      ) {
        pendingReopen = { token: parsed.token, round: parsed.round, windowId: parsed.windowId, generation: parsed.generation };
      }
    } catch {
      pendingReopen = null;
    }
  }
  const keys = database
    .prepare(`SELECT idempotency_key FROM question_budget_idempotency WHERE scope_key = ?`)
    .all(scopeKey) as Array<{ idempotency_key: string }>;
  return {
    row: {
      startedAt: row.started_at,
      originStartedAt: row.origin_started_at,
      calls: row.calls,
      continuations: row.continuations,
      attempts: row.attempts,
      peakConcurrency: row.peak_concurrency,
      currentConcurrency: row.current_concurrency,
      busyMs: row.busy_ms ?? 0,
      round: row.round ?? 0,
      turnId: row.turn_id,
      windowId: row.window_id ?? 0,
      pendingToken: row.pending_token,
      presentedToken: row.presented_token,
      archivedBusyMsByWindow: archived,
      continuationPolicy: row.continuation_policy === "active" || row.continuation_policy === "inactive"
        ? row.continuation_policy
        : undefined,
      generation: row.generation ?? 0,
      pendingReopen,
      metaCalls: row.meta_calls ?? 0,
      scopeKey
    },
    appliedKeys: keys.map((entry) => entry.idempotency_key)
  };
}

// Compare only durable fields; live concurrency is owned by QuestionBudget.
function budgetVersion(row: PersistedBudgetState | null): string {
  return JSON.stringify(row && [
    row.scopeKey, row.startedAt, row.originStartedAt, row.calls, row.attempts, row.continuations,
    row.busyMs ?? 0, row.round ?? 0, row.turnId, row.windowId ?? 0, row.pendingToken, row.presentedToken,
    row.archivedBusyMsByWindow ?? {}, row.continuationPolicy, row.generation ?? 0, row.pendingReopen, row.metaCalls ?? 0
  ]);
}

/** 持久化预算状态。重复幂等键返回已提交行，不覆盖磁盘。 */
export async function saveBudgetState(
  scopeKey: string,
  state: PersistedBudgetState,
  idempotencyKey?: string,
  expected?: PersistedBudgetState | null, deadlineMs?: number, recovery = false
): Promise<{ row: PersistedBudgetState; appliedKeys: string[]; duplicate?: boolean }> {
  if (!inAuditWriter) return runWrite("audit", "audit.saveBudgetState", [scopeKey, state, idempotencyKey, expected], { key: scopeKey, deadlineMs, recovery });
  const database = await getDb();
  await ensureBudgetStateTable(database);
  let duplicate = false;
  const write = database.transaction(() => {
    if (idempotencyKey) {
      const existing = database
        .prepare(
          `SELECT 1 AS hit FROM question_budget_idempotency WHERE scope_key = ? AND idempotency_key = ?`
        )
        .get(scopeKey, idempotencyKey) as { hit: number } | undefined;
      if (existing) {
        duplicate = true;
        return;
      }
    }
    if (expected !== undefined && budgetVersion(readBudgetState(database, scopeKey)?.row ?? null) !== budgetVersion(expected)) {
      throw Object.assign(new Error("question_budget_stale"), { code: "question_budget_stale" });
    }
    database
      .prepare(
        `INSERT INTO question_budget_state
           (scope_key, started_at, origin_started_at, calls, continuations, attempts,
            peak_concurrency, current_concurrency, updated_at, busy_ms, round, turn_id,
            window_id, pending_token, presented_token, archived_busy_json,
            continuation_policy, generation, pending_reopen_json, meta_calls)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(scope_key) DO UPDATE SET
           started_at = excluded.started_at,
           origin_started_at = excluded.origin_started_at,
           calls = excluded.calls,
           continuations = excluded.continuations,
           attempts = excluded.attempts,
           peak_concurrency = excluded.peak_concurrency,
           current_concurrency = excluded.current_concurrency,
           updated_at = excluded.updated_at,
           busy_ms = excluded.busy_ms,
           round = excluded.round,
           turn_id = excluded.turn_id,
           window_id = excluded.window_id,
           pending_token = excluded.pending_token,
           presented_token = excluded.presented_token,
           archived_busy_json = excluded.archived_busy_json,
           continuation_policy = excluded.continuation_policy,
           generation = excluded.generation,
           pending_reopen_json = excluded.pending_reopen_json,
           meta_calls = excluded.meta_calls`
      )
      .run(
        scopeKey,
        state.startedAt,
        state.originStartedAt,
        state.calls,
        state.continuations,
        state.attempts,
        state.peakConcurrency,
        state.currentConcurrency,
        Date.now(),
        state.busyMs ?? 0,
        state.round ?? 0,
        state.turnId ?? null,
        state.windowId ?? 0,
        state.pendingToken ?? null,
        state.presentedToken ?? null,
        JSON.stringify(state.archivedBusyMsByWindow ?? {}),
        state.continuationPolicy ?? null,
        state.generation ?? 0,
        state.pendingReopen ? JSON.stringify(state.pendingReopen) : null,
        state.metaCalls ?? 0
      );
    if (idempotencyKey) {
      database
        .prepare(
          `INSERT INTO question_budget_idempotency (scope_key, idempotency_key) VALUES (?, ?)`
        )
        .run(scopeKey, idempotencyKey);
    }
  });
  // Acquire the writer reservation before reading the idempotency key. A
  // deferred WAL transaction cannot wait when upgrading its read snapshot
  // while another audit writer holds the lock (SQLITE_BUSY).
  write.immediate();
  const loaded = await loadBudgetState(scopeKey);
  if (!loaded || !("row" in loaded)) {
    throw new Error("question_budget_state_missing_after_save");
  }
  return duplicate ? { ...loaded, duplicate } : loaded;
}

/** 列出所有已知预算作用域键（恢复 / 重建用）。 */
export async function listBudgetScopes(): Promise<string[]> {
  if (!inAuditWriter) return runWrite("audit", "audit.listBudgetScopes", []);
  const database = await getDb();
  await ensureBudgetStateTable(database);
  const rows = database
    .prepare(`SELECT scope_key FROM question_budget_state ORDER BY scope_key ASC`)
    .all() as Array<{ scope_key: string }>;
  return rows.map((row) => row.scope_key);
}

export async function writeAuthFailureLog(entry: AuthFailureLogEntry): Promise<number> {
  if (!inAuditWriter) return runWrite("audit", "audit.writeAuthFailureLog", [entry]);
  const database = await getDb();
  const result = database
    .prepare(
      `INSERT INTO auth_failure_log
        (ts, reason, client_ip, user_agent, token_hash_prefix, user_id, token_label, request_id)
       VALUES
        (@ts, @reason, @clientIp, @userAgent, @tokenHashPrefix, @userId, @tokenLabel, @requestId)`
    )
    .run({
      ts: entry.ts,
      reason: entry.reason,
      clientIp: entry.clientIp ?? null,
      userAgent: entry.userAgent ?? null,
      tokenHashPrefix: entry.tokenHashPrefix ?? null,
      userId: entry.userId ?? null,
      tokenLabel: entry.tokenLabel ?? null,
      requestId: entry.requestId === undefined ? null : String(entry.requestId)
    });
  return Number(result.lastInsertRowid);
}

let sourceInsertStmt: Database.Statement | null = null;

export async function writeAccessLogSources(
  accessLogId: number,
  ts: string,
  userId: string,
  tool: string,
  sources: AccessLogSourceRecord[]
): Promise<void> {
  if (!inAuditWriter) return runWrite("audit", "audit.writeAccessLogSources", [accessLogId, ts, userId, tool, sources]);
  if (sources.length === 0) return;
  const database = await getDb();
  database.transaction(() => {
    insertSourceRows(database, accessLogId, ts, userId, tool, sources, readWriterSequence());
  }).immediate();
}

function insertSourceRows(
  database: Database.Database, accessLogId: number, ts: string, userId: string, tool: string,
  sources: AccessLogSourceRecord[], ledgerSeq: number | null
): void {
  if (sources.length === 0) return;
  if (!sourceInsertStmt) {
    sourceInsertStmt = database.prepare(`
      INSERT INTO access_log_sources
        (access_log_id, ts, user_id, tool, connection_id, schema_name, source_name, physical_table, extraction_method, confidence, created_at, ledger_seq)
      VALUES
        (@accessLogId, @ts, @userId, @tool, @connectionId, @schemaName, @sourceName, @physicalTable, @extractionMethod, @confidence, @createdAt, @ledgerSeq)
    `);
  }
  const createdAt = new Date().toISOString();
  for (const source of sources) {
    sourceInsertStmt.run({
      accessLogId,
      ts,
      userId,
      tool,
      connectionId: source.connectionId ?? null,
      schemaName: source.schemaName ?? null,
      sourceName: source.sourceName ?? null,
      physicalTable: source.physicalTable,
      extractionMethod: source.extractionMethod,
      confidence: source.confidence,
      createdAt,
      ledgerSeq
    });
  }
}

export async function backfillAccessLogSourcesFromTables(
  options: { sinceDays?: number; dryRun?: boolean } = {}
): Promise<{ scanned: number; inserted: number }> {
  // Backfill is an offline operation. Keep the ACL compiler out of writer bootstrap.
  const { resolveSourceRefsForTables } = await import("./acl.js");
  const sinceDays = options.sinceDays ?? 7;
  const dryRun = options.dryRun ?? false;
  const database = await getDb();
  const cutoff = new Date(Date.now() - sinceDays * 24 * 60 * 60 * 1000).toISOString();
  const rows = database.prepare(`
    SELECT al.id, al.ts, al.user_id, al.tool, al.tables
    FROM access_log al
    WHERE al.ts >= ?
      AND al.tables IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM access_log_sources als WHERE als.access_log_id = al.id)
  `).all(cutoff) as Array<{ id: number; ts: string; user_id: string; tool: string; tables: string }>;

  let inserted = 0;
  for (const row of rows) {
    let tables: string[];
    try {
      tables = JSON.parse(row.tables) as string[];
    } catch {
      continue;
    }
    if (!Array.isArray(tables) || tables.length === 0) continue;
    const refs = await resolveSourceRefsForTables(tables, {
      extractionMethod: "source_map_reverse",
      confidence: "medium"
    });
    if (refs.length === 0) continue;
    if (!dryRun) {
      await writeAccessLogSources(row.id, row.ts, row.user_id, row.tool, refs.map((ref) => ({
        connectionId: ref.connectionId,
        schemaName: ref.schema,
        sourceName: ref.sourceName,
        physicalTable: ref.physicalTable,
        extractionMethod: ref.extractionMethod,
        confidence: ref.confidence
      })));
    }
    inserted += refs.length;
  }

  return { scanned: rows.length, inserted };
}

export interface R1AuditObservability {
  window: {
    since: string;
    hours: number;
    slowMs: number;
  };
  traffic: {
    totalRequests: number;
    businessCalls: number;
    okCalls: number;
    errorCalls: number;
    deniedCalls: number;
    successRate: number;
    errorRate: number;
    deniedRate: number;
  };
  latency: {
    p50Ms: number | null;
    p95Ms: number | null;
    slowCalls: number;
    slowDefinition: {
      effectiveAt: string;
      callDurationMs: number;
      turnWallClockMs: number;
    };
    slowQueries: Array<{
      ts: string;
      userId: string;
      tool: string;
      durationMs: number;
      queryOperation?: string;
      queryPreview?: string;
      decisionReason?: string;
      requestId: string;
      slowBasis?: "call_duration" | "turn_wall_clock";
    }>;
    /** SC-20 — successful calls that returned zero rows. */
    emptyResults: number;
  };
  denials: Array<{ reason: string; count: number }>;
  sourceErrors: Array<{
    source: string;
    connectionId?: string;
    schemaName?: string;
    sourceName?: string;
    physicalTable: string;
    outcome: "error" | "denied";
    count: number;
  }>;
  usage: {
    tools: Array<{ tool: string; calls: number; denied: number; errors: number }>;
    roles: Array<{ roleId: string; calls: number; denied: number }>;
    tokens: Array<{ tokenLabel: string; tokenHashPrefix?: string; calls: number; denied: number }>;
    actors: Array<{ group: UsageGroup; calls: number }>;
    /** SC-16 — calls split out of the default view (eval-marked probes). */
    defaultViewExcluded: number;
  };
}

function rate(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index];
}

function parseRoleIds(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function parseJsonArray(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parseJsonObject(value: string | null): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export async function readR1AuditObservability(options: { hours?: number; slowMs?: number } = {}): Promise<R1AuditObservability> {
  const hours = Math.min(Math.max(Math.floor(options.hours ?? 24), 1), 24 * 90);
  const slowMs = Math.max(Math.floor(options.slowMs ?? Number(process.env.LUCY_R1_SLOW_QUERY_MS ?? 30_000)), 1);
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const database = await getDb();

  const rows = database.prepare(`
    SELECT ts, user_id, token_label, token_hash_prefix, tool, outcome, duration_ms, request_id,
           role_ids, matched_role_id, decision_reason, query_operation, query_preview, tables,
           actor_id, actor_kind, client, args_summary, eval_mark, turn_wall_clock_ms, response_row_count,
           ingress_kind, error_detail
    FROM access_log
    WHERE ts >= ?
    ORDER BY ts DESC, id DESC
  `).all(since) as Array<{
    ts: string;
    user_id: string;
    token_label: string | null;
    token_hash_prefix: string | null;
    tool: string;
    outcome: "ok" | "error" | "denied";
    duration_ms: number;
    request_id: string;
    role_ids: string | null;
    matched_role_id: string | null;
    decision_reason: string | null;
    query_operation: string | null;
    query_preview: string | null;
    tables: string | null;
    actor_id: string | null;
    actor_kind: string | null;
    client: string | null;
    args_summary: string | null;
    eval_mark: number | null;
    turn_wall_clock_ms: number | null;
    response_row_count: number | null;
    ingress_kind: string | null;
    error_detail: string | null;
  }>;

  const businessRows = rows.filter((row) => classifyUsage({
    tool: row.tool,
    outcome: row.outcome,
    ingressKind: row.ingress_kind,
    errorDetail: row.error_detail,
    evalMark: row.eval_mark === 1,
    args: parseJsonObject(row.args_summary)
  }) !== "protocol");
  // Spec 162 §7.6 / SC-16 — the default view drops protocol traffic and probe
  // calls that are BOTH name-matched and explicitly eval-marked. Raw rows stay
  // in access_log; only this default view is split.
  //
  // Spec 189 §4 — classify first, then split. The previous expression
  // (`defaultUsageExcluded(...) && !protocolTools.has(row.tool)`) re-derived
  // the probe set by subtracting a 3-method protocol list from an 8-method
  // one, so every protocol event outside that 3-method list was counted as
  // an eval probe.
  const usageClass = (row: {
    tool: string;
    eval_mark: number | null;
    args_summary: string | null;
    outcome?: string | null;
    ingress_kind?: string | null;
    error_detail?: string | null;
  }) =>
    classifyUsage({
      tool: row.tool,
      outcome: row.outcome,
      ingressKind: row.ingress_kind,
      errorDetail: row.error_detail,
      evalMark: row.eval_mark === 1,
      args: parseJsonObject(row.args_summary)
    });
  const defaultRows = businessRows.filter((row) => usageClass(row) === "default_usage");
  const evalProbeRows = businessRows.filter((row) => usageClass(row) === "eval_probe");
  const okCalls = defaultRows.filter((row) => row.outcome === "ok").length;
  const errorCalls = defaultRows.filter((row) => row.outcome === "error").length;
  const deniedCalls = defaultRows.filter((row) => row.outcome === "denied").length;
  const durations = defaultRows.map((row) => row.duration_ms).filter((value) => Number.isFinite(value));

  const denials = new Map<string, number>();
  const tools = new Map<string, { tool: string; calls: number; denied: number; errors: number }>();
  const roles = new Map<string, { roleId: string; calls: number; denied: number }>();
  const tokens = new Map<string, { tokenLabel: string; tokenHashPrefix?: string; calls: number; denied: number }>();
  const actors = new Map<UsageGroup, number>();

  for (const row of defaultRows) {
    if (row.outcome === "denied") {
      const reason = row.decision_reason ?? "unknown";
      denials.set(reason, (denials.get(reason) ?? 0) + 1);
    }

    const tool = tools.get(row.tool) ?? { tool: row.tool, calls: 0, denied: 0, errors: 0 };
    tool.calls += 1;
    if (row.outcome === "denied") tool.denied += 1;
    if (row.outcome === "error") tool.errors += 1;
    tools.set(row.tool, tool);

    // Spec 162 / SC-26 — calls still aggregate per role in `role_ids`, but a
    // denial is counted ONCE against `matched_role_id`. Counting it on every
    // role in `role_ids` inflates the dual-track comparison.
    const roleIds = parseRoleIds(row.role_ids);
    for (const roleId of roleIds) {
      const role = roles.get(roleId) ?? { roleId, calls: 0, denied: 0 };
      role.calls += 1;
      roles.set(roleId, role);
    }
    if (row.outcome === "denied") {
      const matchedRoleId = (row.matched_role_id ?? "").trim();
      const denialRoleId = matchedRoleId || UNMATCHED_ROLE_ID;
      const denialRole = roles.get(denialRoleId) ?? { roleId: denialRoleId, calls: 0, denied: 0 };
      denialRole.denied += 1;
      roles.set(denialRoleId, denialRole);
    }

    const tokenLabel = row.token_label ?? "unknown";
    const tokenKey = `${tokenLabel}:${row.token_hash_prefix ?? ""}`;
    const token = tokens.get(tokenKey) ?? { tokenLabel, tokenHashPrefix: row.token_hash_prefix ?? undefined, calls: 0, denied: 0 };
    token.calls += 1;
    if (row.outcome === "denied") token.denied += 1;
    tokens.set(tokenKey, token);

    const actorGroup = usageGroup({
      actorId: row.actor_id,
      actorKind: row.actor_kind,
      userId: row.user_id,
      client: row.client,
    });
    actors.set(actorGroup, (actors.get(actorGroup) ?? 0) + 1);
  }

  const slowQueries = defaultRows
    // Spec 162 §8 / SC-20 — usage slow mark: lucy_query at or above 5 seconds,
    // or any tool once the question wall clock reaches 120 seconds.
    // Spec 143's call monitor keeps its own threshold.
    .filter((row) => isSlowCall({
      tool: row.tool,
      durationMs: row.duration_ms,
      turnWallClockMs: row.turn_wall_clock_ms ?? null
    }).slow)
    .slice(0, 20)
    .map((row) => ({
      ts: row.ts,
      userId: row.user_id,
      tool: row.tool,
      durationMs: row.duration_ms,
      slowBasis: isSlowCall({
        tool: row.tool,
        durationMs: row.duration_ms,
        turnWallClockMs: row.turn_wall_clock_ms ?? null
      }).basis ?? undefined,
      queryOperation: row.query_operation ?? undefined,
      queryPreview: row.query_preview ?? undefined,
      decisionReason: row.decision_reason ?? undefined,
      requestId: row.request_id
    }));

  const sourceErrorRows = database.prepare(`
    SELECT
      COALESCE(als.connection_id, '') AS connection_id,
      COALESCE(als.schema_name, '') AS schema_name,
      COALESCE(als.source_name, '') AS source_name,
      als.physical_table,
      al.outcome,
      COUNT(*) AS count
    FROM access_log al
    JOIN access_log_sources als ON als.access_log_id = al.id
    WHERE al.ts >= ? AND al.outcome IN ('error', 'denied')
    GROUP BY als.connection_id, als.schema_name, als.source_name, als.physical_table, al.outcome
    ORDER BY count DESC
    LIMIT 20
  `).all(since) as Array<{
    connection_id: string;
    schema_name: string;
    source_name: string;
    physical_table: string;
    outcome: "error" | "denied";
    count: number;
  }>;

  return {
    window: { since, hours, slowMs },
    traffic: {
      totalRequests: rows.length,
      businessCalls: businessRows.length,
      okCalls,
      errorCalls,
      deniedCalls,
      successRate: rate(okCalls, defaultRows.length),
      errorRate: rate(errorCalls, defaultRows.length),
      deniedRate: rate(deniedCalls, defaultRows.length)
    },
    latency: {
      p50Ms: percentile(durations, 0.5),
      p95Ms: percentile(durations, 0.95),
      slowCalls: slowQueries.length,
      slowQueries,
      slowDefinition: {
        effectiveAt: SLOW_DEFINITION_EFFECTIVE_AT,
        callDurationMs: SLOW_CALL_MIN_DURATION_MS,
        turnWallClockMs: SLOW_TURN_WALL_CLOCK_MS
      },
      emptyResults: defaultRows.filter((row) => isEmptyResult({
        outcome: row.outcome,
        responseRowCount: row.response_row_count
      })).length
    },
    denials: [...denials.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20),
    sourceErrors: sourceErrorRows.map((row) => ({
      source: [row.connection_id, row.schema_name, row.source_name].filter(Boolean).join(".") || row.physical_table,
      connectionId: row.connection_id || undefined,
      schemaName: row.schema_name || undefined,
      sourceName: row.source_name || undefined,
      physicalTable: row.physical_table,
      outcome: row.outcome,
      count: row.count
    })),
    usage: {
      tools: [...tools.values()].sort((a, b) => b.calls - a.calls).slice(0, 30),
      roles: [...roles.values()].sort((a, b) => b.calls - a.calls).slice(0, 30),
      tokens: [...tokens.values()].sort((a, b) => b.calls - a.calls).slice(0, 30),
      actors: [...actors.entries()].map(([group, calls]) => ({ group, calls })).sort((a, b) => b.calls - a.calls),
      // SC-16 — split out of the default view, raw rows untouched.
      defaultViewExcluded: evalProbeRows.length
    }
  };
}

export type { CallMonitorRange } from "../../src/lib/callMonitorWindow.js";

export type CallMonitorSeriesPoint = {
  start: string;
  businessCalls: number;
  okCalls: number;
  errorCalls: number;
  deniedCalls: number;
  successRate: number | null;
  errorRate: number | null;
  deniedRate: number | null;
  p95Ms: number | null;
  slowCalls: number;
};

export type CallMonitorSnapshot = {
  generatedAt: string;
  window: {
    range: CallMonitorRange;
    timeZone: "Asia/Shanghai";
    bucket: "5m" | "hour" | "day";
    bucketCount: number;
    since: string;
    until: string;
    slowMs: number;
  };
  series: CallMonitorSeriesPoint[];
  traffic: {
    businessCalls: number;
    okCalls: number;
    errorCalls: number;
    deniedCalls: number;
    successRate: number;
    errorRate: number;
    deniedRate: number;
  };
  latency: {
    p50Ms: number | null;
    p95Ms: number | null;
    slowCalls: number;
  };
  slo: {
    thresholds: {
      p95LatencyMs: number;
      maxErrorRate: number;
      maxDeniedRate: number;
    };
    status: "ok" | "warn" | "no_data";
    violations: Array<"latency_p95" | "error_rate" | "denied_rate">;
  };
  topTools: Array<{ tool: string; calls: number; errors: number; denied: number }>;
  recentFailures: Array<{
    id: number;
    ts: string;
    tool: string;
    outcome: "error" | "denied";
    durationMs: number;
    userId: string;
    decisionReason?: string;
    requestId: string;
    traceId?: string;
  }>;
};

/** Spec 143 + Spec 165: MCP-only call monitor aggregate (no Eval / Hermes fields). */
export async function readCallMonitorSnapshot(options: {
  range?: CallMonitorRange;
  slowMs?: number;
  now?: Date;
  signal?: AbortSignal;
  ticket?: AdmitTicket;
} = {}): Promise<CallMonitorSnapshot> {
  const range = parseCallMonitorRange(options.range);
  const slowMs = Math.max(
    Math.floor(options.slowMs ?? Number(process.env.LUCY_OBSERVABILITY_SLOW_MS ?? 30_000)),
    1
  );
  const now = options.now ?? new Date();
  return runCallMonitor(async () => ({
    dbPath: db?.name ?? resolveAuditDbFilePath(
      process.env.LUCY_AUDIT_DB?.trim() ? "" : await resolveProjectRoot()
    ),
    range,
    now,
    thresholds: {
      p95LatencyMs: slowMs,
      maxErrorRate: Number(process.env.LUCY_OBSERVABILITY_MAX_ERROR_RATE ?? 0.02),
      maxDeniedRate: Number(process.env.LUCY_OBSERVABILITY_MAX_DENIED_RATE ?? 0.1)
    }
  }), options.signal, options.ticket);
}

export async function searchAccessLogs(options: {
  hours?: number;
  trace?: string;
  source?: string;
  role?: string;
  outcome?: string;
  limit?: number;
} = {}): Promise<Array<{
  ts: string;
  userId: string;
  tool: string;
  outcome: string;
  durationMs: number;
  requestId: string;
  lucyTurnId?: string;
  lucySessionId?: string;
  roleIds?: string[];
  tables?: string[];
  queryOperation?: string;
  queryPreview?: string;
  decisionReason?: string;
}>> {
  const hours = Math.min(Math.max(Math.floor(options.hours ?? 24), 1), 24 * 90);
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 50), 1), 200);
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const database = await getDb();
  const clauses = ["al.ts >= ?"];
  const params: unknown[] = [since];

  if (options.trace) {
    clauses.push("(al.lucy_turn_id = ? OR al.request_id = ? OR al.lucy_session_id = ?)");
    params.push(options.trace, options.trace, options.trace);
  }
  if (options.outcome) {
    clauses.push("al.outcome = ?");
    params.push(options.outcome);
  }
  if (options.role) {
    clauses.push("al.role_ids LIKE ?");
    params.push(`%${options.role}%`);
  }
  if (options.source) {
    clauses.push(`(
      al.tables LIKE ?
      OR EXISTS (
        SELECT 1 FROM access_log_sources als
        WHERE als.access_log_id = al.id
          AND (als.source_name LIKE ? OR als.physical_table LIKE ?)
      )
    )`);
    params.push(`%${options.source}%`, `%${options.source}%`, `%${options.source}%`);
  }
  params.push(limit);

  const rows = database.prepare(`
    SELECT al.ts, al.user_id, al.tool, al.outcome, al.duration_ms, al.request_id,
           al.lucy_turn_id, al.lucy_session_id, al.role_ids, al.tables,
           al.query_operation, al.query_preview, al.decision_reason
    FROM access_log al
    WHERE ${clauses.join(" AND ")}
    ORDER BY al.ts DESC, al.id DESC
    LIMIT ?
  `).all(...params) as Array<{
    ts: string;
    user_id: string;
    tool: string;
    outcome: string;
    duration_ms: number;
    request_id: string;
    lucy_turn_id: string | null;
    lucy_session_id: string | null;
    role_ids: string | null;
    tables: string | null;
    query_operation: string | null;
    query_preview: string | null;
    decision_reason: string | null;
  }>;

  return rows.map((row) => ({
    ts: row.ts,
    userId: row.user_id,
    tool: row.tool,
    outcome: row.outcome,
    durationMs: row.duration_ms,
    requestId: row.request_id,
    lucyTurnId: row.lucy_turn_id ?? undefined,
    lucySessionId: row.lucy_session_id ?? undefined,
    roleIds: parseRoleIds(row.role_ids),
    tables: parseJsonArray(row.tables),
    queryOperation: row.query_operation ?? undefined,
    queryPreview: row.query_preview ?? undefined,
    decisionReason: row.decision_reason ?? undefined
  }));
}

// ─── Phase 3: conversation_turns (optional reported questions) ──────────────

export interface ConversationTurnRecord {
  turnId: string;
  sessionId?: string;
  userId: string;
  tokenHashPrefix?: string;
  platform?: string;
  client?: string;
  questionHash?: string;
  questionPreview?: string;
  questionSummary?: string;
  questionSource: string;
  redactionVersion?: string;
  /** REQ-0218 D1 — 采集路径；`active` begin 的行由同一插入写入。 */
  capturePath?: "begin" | "param";
  /** REQ-0218 D9 — 宿主显式追问标记；`undefined` 表示未声明。 */
  followUp?: boolean;
  /** REQ-0218 D12 — 清洗截断后的原文；隐私开关关闭时为 null。 */
  questionText?: string | null;
  /** REQ-0218 D12 — 凭据清洗命中次数；隐私开关关闭时为 null。 */
  questionScrubHits?: number | null;
  /** REQ-0218 D13 — 隐私开关关闭标记（1）；打开时为 null。 */
  questionTextSuppressed?: number | null;
  /** REQ-0218 D8 — 比较键；隐私开关关闭时不落库。 */
  compareKey?: string | null;
  /** REQ-0218 D12 — 原文码点长度（原文存储由 Plan 步骤 5 落地）。 */
  questionOriginalLength?: number;
  questionTruncated?: boolean;
  /** REQ-0218 D15 / v1.4 — 创建问询时的已解析身份类别；写一次，不随 probe／身份变化覆写。 */
  workloadClass?: "interactive" | "integration";
}

/** REQ-0218 D15 / v1.4 — creation-time base snapshot; missing identity resolves to interactive. */
export function resolveInquiryBaseAccessClass(
  workloadClass?: "interactive" | "integration" | null
): "interactive" | "integration" {
  return workloadClass === "integration" ? "integration" : "interactive";
}

let conversationTurnInsertStmt: Database.Statement | null = null;

const REPORTED_QUESTION_SOURCES_SQL = "('reported', 'reported_tool')";
const INQUIRY_ACTIVE_WINDOW_MS = 30 * 60 * 1000;
const INQUIRY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const INQUIRY_QUESTION_MAX_CODEPOINTS =
  INQUIRY_QUESTION_STORAGE_MAX_CODEPOINTS;

export interface ConversationTurnLookup {
  turnId: string;
  userId: string;
  tokenHashPrefix: string;
  sessionId: string | null;
  questionSource: string;
  capturePath: string | null;
  compareKey: string | null;
  inquiryNo: number | null;
  createdAt: string;
  lastActivityAt: string;
}

type ConversationTurnLookupDbRow = {
  turn_id: string;
  user_id: string;
  token_hash_prefix: string | null;
  session_id: string | null;
  question_source: string;
  capture_path: string | null;
  compare_key: string | null;
  inquiry_no: number | null;
  created_at: string;
  last_call_ts: string | null;
  last_registration_ts: string | null;
};

const CONVERSATION_TURN_LOOKUP_SELECT = `
  SELECT t.turn_id, t.user_id, IFNULL(t.token_hash_prefix, '') AS token_hash_prefix,
         t.session_id, t.question_source, t.capture_path, t.compare_key, t.inquiry_no, t.created_at,
         (SELECT MAX(a.ts) FROM access_log a WHERE a.lucy_turn_id = t.turn_id) AS last_call_ts,
         (SELECT MAX(r.created_at) FROM inquiry_registration_requests r
          WHERE r.result_inquiry_id = t.turn_id) AS last_registration_ts
  FROM conversation_turns t
`;

function newerIso(left: string | null, right: string | null): string {
  if (!left) return right ?? "";
  if (!right) return left;
  return left >= right ? left : right;
}

function toConversationTurnLookup(row: ConversationTurnLookupDbRow): ConversationTurnLookup {
  return {
    turnId: row.turn_id,
    userId: row.user_id,
    tokenHashPrefix: row.token_hash_prefix ?? "",
    sessionId: row.session_id,
    questionSource: row.question_source,
    capturePath: row.capture_path,
    compareKey: row.compare_key,
    inquiryNo: row.inquiry_no,
    createdAt: row.created_at,
    lastActivityAt: newerIso(
      newerIso(row.created_at, row.last_call_ts),
      row.last_registration_ts
    )
  };
}

/** REQ-0218 D7 — 当前问询：30 分钟活动窗口 + 24 小时创建上界。 */
export function isConversationTurnCurrent(row: ConversationTurnLookup, now = Date.now()): boolean {
  const created = Date.parse(row.createdAt);
  const activity = Date.parse(row.lastActivityAt);
  if (!Number.isFinite(created) || !Number.isFinite(activity)) return false;
  return now - created <= INQUIRY_MAX_AGE_MS && now - activity <= INQUIRY_ACTIVE_WINDOW_MS;
}

function latestReportedTurnRow(
  database: Database.Database,
  input: { userId: string; tokenHashPrefix: string; sessionId?: string | null }
): ConversationTurnLookup | null {
  if (!input.sessionId) return null;
  const row = database.prepare(`
    ${CONVERSATION_TURN_LOOKUP_SELECT}
    WHERE t.user_id = ?
      AND IFNULL(t.token_hash_prefix, '') = ?
      AND t.session_id = ?
      AND t.question_source IN ${REPORTED_QUESTION_SOURCES_SQL}
    ORDER BY t.created_at DESC, t.rowid DESC
    LIMIT 1
  `).get(input.userId, input.tokenHashPrefix, input.sessionId) as ConversationTurnLookupDbRow | undefined;
  return row ? toConversationTurnLookup(row) : null;
}

/** REQ-0218 D6/D7 — 同身份同留痕会话的最近一条已上报问询（含过期判定）。 */
export async function findCurrentConversationTurn(input: {
  userId: string;
  tokenHashPrefix: string;
  sessionId?: string | null;
  now?: number;
}): Promise<ConversationTurnLookup | null> {
  const database = await getDb();
  const row = latestReportedTurnRow(database, input);
  return row && isConversationTurnCurrent(row, input.now ?? Date.now()) ? row : null;
}

/** REQ-0218 D6 — 按关联键读取留痕问询行（调用方负责身份／会话／窗口校验）。 */
export async function findConversationTurnByKey(turnId: string): Promise<ConversationTurnLookup | null> {
  const database = await getDb();
  const row = database.prepare(`
    ${CONVERSATION_TURN_LOOKUP_SELECT}
    WHERE t.turn_id = ?
  `).get(turnId) as ConversationTurnLookupDbRow | undefined;
  return row ? toConversationTurnLookup(row) : null;
}

export type InquiryRelation = "new" | "follow_up" | "unspecified";

export function deriveInquiryRelation(
  prev: Pick<ConversationTurnLookup, "turnId" | "inquiryNo"> | null,
  followUp: boolean | undefined
): {
  relation: InquiryRelation;
  prevInquiryId: string | null;
  prevInquiryNo: number | null;
  followUpOf: string | null;
} {
  if (!prev) {
    return { relation: "new", prevInquiryId: null, prevInquiryNo: null, followUpOf: null };
  }
  // 显式 `followUp=false` 仍是新问询，但前序快照照常写入（Spec D9）。
  if (followUp === false) {
    return {
      relation: "new",
      prevInquiryId: prev.turnId,
      prevInquiryNo: prev.inquiryNo,
      followUpOf: null
    };
  }
  const relation: InquiryRelation = followUp === true ? "follow_up" : "unspecified";
  return {
    relation,
    prevInquiryId: prev.turnId,
    prevInquiryNo: prev.inquiryNo,
    followUpOf: relation === "follow_up" ? prev.turnId : null
  };
}

export async function writeConversationTurn(record: ConversationTurnRecord): Promise<void> {
  if (!inAuditWriter) return runWrite("audit", "audit.writeConversationTurn", [record]);
  const database = await getDb();
  if (!conversationTurnInsertStmt) {
    conversationTurnInsertStmt = database.prepare(`
      INSERT INTO conversation_turns
        (turn_id, session_id, user_id, token_hash_prefix, platform, client, question_hash, question_preview, question_summary, question_source, redaction_version, created_at, inquiry_no,
         capture_path, prev_inquiry_id, prev_inquiry_no, relation, follow_up_of, question_original_length, question_truncated,
         question_text, question_scrub_hits, question_text_suppressed, compare_key, inquiry_base_access_class)
      VALUES
        (@turnId, @sessionId, @userId, @tokenHashPrefix, @platform, @client, @questionHash, @questionPreview, @questionSummary, @questionSource, @redactionVersion, @createdAt, @inquiryNo,
         @capturePath, @prevInquiryId, @prevInquiryNo, @relation, @followUpOf, @questionOriginalLength, @questionTruncated,
         @questionText, @questionScrubHits, @questionTextSuppressed, @compareKey, @inquiryBaseAccessClass)
    `);
  }
  const persist = database.transaction(() => {
    const prev = latestReportedTurnRow(database, {
      userId: record.userId,
      tokenHashPrefix: record.tokenHashPrefix ?? "",
      sessionId: record.sessionId
    });
    const relation = deriveInquiryRelation(prev, record.followUp);
    const row = withAllocatedInquiryNo(database, record.turnId, {
      turnId: record.turnId,
      sessionId: record.sessionId ?? null,
      userId: record.userId,
      tokenHashPrefix: record.tokenHashPrefix ?? null,
      platform: record.platform ?? null,
      client: record.client ?? null,
      questionHash: record.questionHash ?? null,
      questionPreview: record.questionPreview ?? null,
      questionSummary: record.questionSummary ?? null,
      questionSource: record.questionSource,
      redactionVersion: record.redactionVersion ?? null,
      createdAt: new Date().toISOString(),
      capturePath: record.capturePath ?? null,
      prevInquiryId: relation.prevInquiryId,
      prevInquiryNo: relation.prevInquiryNo,
      relation: relation.relation,
      followUpOf: relation.followUpOf,
      questionOriginalLength: record.questionOriginalLength ?? null,
      questionTruncated: record.questionTruncated == null ? null : (record.questionTruncated ? 1 : 0),
      questionText: record.questionText ?? null,
      questionScrubHits: record.questionScrubHits ?? null,
      questionTextSuppressed: record.questionTextSuppressed ?? null,
      compareKey: record.compareKey ?? null,
      inquiryBaseAccessClass: resolveInquiryBaseAccessClass(record.workloadClass)
    });
    conversationTurnInsertStmt!.run(row);
  });
  persist();
}

export interface RegisteredInquiryTurnRecord {
  turnId: string;
  sessionId?: string;
  userId: string;
  tokenHashPrefix?: string;
  platform?: string;
  client?: string;
  intentSummary?: string;
  capturePath: "begin" | "param";
  /** REQ-0218 D9 — 未声明为 `undefined`；显式 true/false 总是新开一条。 */
  followUp?: boolean;
  /** REQ-0218 D8 — 原文只用于比较键与请求签名，本步不落库（原文存储见 Plan 步骤 5）。 */
  captureText?: string;
  /** REQ-0218 D8 — JSON-RPC 请求 ID，用于登记请求记录的宿主重试幂等。 */
  rpcRequestId?: string | number | null;
  /** REQ-0218 D8 — 请求签名中的工具名。 */
  tool?: string;
  questionOriginalLength?: number;
  questionTruncated?: boolean;
  /** REQ-0218 D15 / v1.4 — 已解析身份的 workloadClass。 */
  workloadClass?: "interactive" | "integration";
}

/** REQ-0218 D8 — 登记请求记录的有效期。 */
export const INQUIRY_REGISTRATION_WINDOW_MS = 30 * 60 * 1000;

/**
 * REQ-0218 D8 — 比较键：NFC → 去首尾空白 → 连续空白合并为单空格 → 哈希。
 * 只用于比较，不用于存储原文。
 */
export function inquiryCompareKey(text: string): string {
  const normalized = text.normalize("NFC").trim().replace(/\s+/g, " ");
  return createHash("sha256").update(normalized).digest("hex");
}

/** REQ-0218 D7 — 会话键含身份键；携带他人的会话 ID 只能命中本身份的问询。 */
export function inquirySessionKey(input: {
  userId: string;
  tokenHashPrefix?: string | null;
  sessionId?: string | null;
}): string {
  return JSON.stringify([input.userId, input.tokenHashPrefix ?? "", input.sessionId ?? ""]);
}

function normalizeInquiryRequestId(value: string | number | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const text = String(value);
  return text.length > 0 ? text : null;
}

/**
 * REQ-0218 D8/D13 — 请求签名：
 * - 隐私开关打开：工具、采集路径、比较键与 `followUp` 的哈希；
 * - 关闭：工具、采集路径、`followUp` 与原文码点长度的哈希（接受同长度原文视为重试）；
 * - 无原文时（如仅登记 begin）签名纳入 `intentSummary`，避免宿主复用请求 ID 时被误判为重试。
 */
function inquiryRequestSignature(input: {
  tool: string;
  capturePath: "begin" | "param";
  text?: string;
  intentSummary?: string;
  followUp?: boolean;
  previewEnabled: boolean;
}): string {
  const followKey = input.followUp === undefined ? null : input.followUp;
  const intentKey = input.text === undefined
    ? (typeof input.intentSummary === "string" ? input.intentSummary.trim() : null)
    : null;
  const textKey = input.text === undefined
    ? { kind: "none", value: null }
    : input.previewEnabled
      ? { kind: "compare", value: inquiryCompareKey(input.text) }
      : { kind: "length", value: Array.from(input.text).length };
  const canonical = {
    format: "inq-sig-v1",
    tool: input.tool,
    capturePath: input.capturePath,
    text: textKey,
    followUp: followKey,
    intentSummary: intentKey
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function saveInquiryRequestRecord(
  database: Database.Database,
  input: {
    sessionKey: string;
    requestId: string;
    signature: string;
    resultInquiryId: string;
    createdAt: string;
  }
): void {
  database.prepare(`
    INSERT INTO inquiry_registration_requests
      (session_key, request_id, request_signature, result_inquiry_id, created_at)
    VALUES
      (@sessionKey, @requestId, @signature, @resultInquiryId, @createdAt)
    ON CONFLICT(session_key, request_id) DO UPDATE SET
      request_signature = excluded.request_signature,
      result_inquiry_id  = excluded.result_inquiry_id,
      created_at         = excluded.created_at
  `).run(input);
}

function findRegisteredTurnRow(
  database: Database.Database,
  turnId: string
): ConversationTurnLookup | null {
  const row = database.prepare(`
    ${CONVERSATION_TURN_LOOKUP_SELECT}
    WHERE t.turn_id = ?
  `).get(turnId) as ConversationTurnLookupDbRow | undefined;
  return row ? toConversationTurnLookup(row) : null;
}

export interface RegisterInquiryInput {
  userId: string;
  tokenHashPrefix?: string | null;
  sessionId?: string | null;
  platform?: string;
  client?: string;
  intentSummary?: string;
  capturePath: "begin" | "param";
  tool: string;
  text?: string;
  followUp?: boolean;
  rpcRequestId?: string | number | null;
  correlationKey?: string;
  now?: number;
  questionOriginalLength?: number;
  questionTruncated?: boolean;
  /** REQ-0218 D15 / v1.4 — 已解析身份 workloadClass；创建事务写一次 base。 */
  workloadClass?: "interactive" | "integration";
}

export interface RegisterInquiryResult {
  inquiry: ConversationTurnLookup;
  /** 本次登记归并到了当前问询。 */
  merged: boolean;
  /** 无留痕会话值：单次登记。 */
  sessionMissing: boolean;
  /** 同会话同请求 ID 同签名重试，直接返回原结果。 */
  replayed: boolean;
}

/**
 * REQ-0218 D8 — 登记一条问询（参数路径与「仅登记」begin 共用）。
 *
 * 「读请求记录与当前问询 → 判定 → 写入」在同一个 `BEGIN IMMEDIATE` 写事务内完成：
 * 1. 同会话同 JSON-RPC 请求 ID 同签名 → 返回原结果（宿主重试幂等）；
 * 2. 未声明 `followUp` 且比较键与当前问询相同 → 归并到当前问询（显式声明总是新开）；
 * 3. 否则新开一条，追问关系按 D9 在同一事务内读前序后写入。
 *
 * 每次登记（含归并）都写一条有效 30 分钟的请求记录。隐私开关关闭时没有
 * 比较键、不按文本归并，请求签名改用原文码点长度。
 */
export async function registerInquiry(input: RegisterInquiryInput): Promise<RegisterInquiryResult> {
  if (!inAuditWriter) return runWrite("audit", "audit.registerInquiry", [input]);
  const database = await getDb();
  const now = input.now ?? Date.now();
  const sessionId = typeof input.sessionId === "string" && input.sessionId.trim()
    ? input.sessionId.trim()
    : null;
  const tokenHashPrefix = input.tokenHashPrefix ?? "";
  const previewEnabled = storeQuestionPreviewEnabled();
  const compareKey = previewEnabled && input.text !== undefined
    ? inquiryCompareKey(input.text)
    : null;
  const storedQuestion = previewEnabled && input.text !== undefined
    ? buildStoredInquiryQuestion(input.text)
    : null;
  const requestId = normalizeInquiryRequestId(input.rpcRequestId);
  const signature = inquiryRequestSignature({
    tool: input.tool,
    capturePath: input.capturePath,
    text: input.text,
    intentSummary: input.intentSummary,
    followUp: input.followUp,
    previewEnabled
  });
  const createdIso = new Date(now).toISOString();
  const codePointLength = input.text === undefined ? null : Array.from(input.text).length;
  const questionOriginalLength =
    storedQuestion?.originalLength ?? codePointLength ?? input.questionOriginalLength ?? null;
  const questionTruncated = storedQuestion
    ? (storedQuestion.truncated ? 1 : 0)
    : codePointLength === null
      ? (input.questionTruncated == null ? null : (input.questionTruncated ? 1 : 0))
      : (codePointLength > INQUIRY_QUESTION_MAX_CODEPOINTS ? 1 : 0);
  const questionText = storedQuestion?.text ?? null;
  const questionScrubHits = storedQuestion?.scrubHits ?? null;
  const questionTextSuppressed = !previewEnabled && input.text !== undefined ? 1 : null;

  const insert = (): ConversationTurnLookup => {
    const prev = latestReportedTurnRow(database, {
      userId: input.userId,
      tokenHashPrefix,
      sessionId
    });
    const relation = deriveInquiryRelation(prev, input.followUp);
    const turnId = input.correlationKey ?? `lucy_rec_${randomUUID()}`;
    const row = withAllocatedInquiryNo(database, turnId, {
      turnId,
      sessionId,
      userId: input.userId,
      tokenHashPrefix: tokenHashPrefix || null,
      platform: input.platform ?? null,
      client: input.client ?? null,
      intentSummary: input.intentSummary ?? null,
      capturePath: input.capturePath,
      compareKey,
      questionText,
      questionScrubHits,
      questionTextSuppressed,
      questionOriginalLength,
      questionTruncated,
      createdAt: createdIso,
      prevInquiryId: relation.prevInquiryId,
      prevInquiryNo: relation.prevInquiryNo,
      relation: relation.relation,
      followUpOf: relation.followUpOf,
      inquiryBaseAccessClass: resolveInquiryBaseAccessClass(input.workloadClass)
    });
    database.prepare(`
      INSERT INTO conversation_turns
        (turn_id, session_id, user_id, token_hash_prefix, platform, client,
         question_summary, question_source, capture_path, compare_key,
         question_text, question_scrub_hits, question_text_suppressed,
         question_original_length, question_truncated, created_at, inquiry_no,
         prev_inquiry_id, prev_inquiry_no, relation, follow_up_of,
         inquiry_base_access_class)
      VALUES
        (@turnId, @sessionId, @userId, @tokenHashPrefix, @platform, @client,
         @intentSummary, 'reported', @capturePath, @compareKey,
         @questionText, @questionScrubHits, @questionTextSuppressed,
         @questionOriginalLength, @questionTruncated, @createdAt, @inquiryNo,
         @prevInquiryId, @prevInquiryNo, @relation, @followUpOf,
         @inquiryBaseAccessClass)
    `).run(row);
    return {
      turnId,
      userId: input.userId,
      tokenHashPrefix,
      sessionId,
      questionSource: "reported",
      capturePath: input.capturePath,
      compareKey,
      inquiryNo: row.inquiryNo,
      createdAt: createdIso,
      lastActivityAt: createdIso
    };
  };

  if (!sessionId) {
    // 无会话没有归并判定，但序号分配与插入仍须同一写事务提交。
    const single = database.transaction((): RegisterInquiryResult => ({
      inquiry: insert(),
      merged: false,
      sessionMissing: true,
      replayed: false
    }));
    return single.immediate();
  }

  const sessionKey = inquirySessionKey({ userId: input.userId, tokenHashPrefix, sessionId });
  const saveRegistration = (resultInquiryId: string): void => {
    // 无 JSON-RPC 请求 ID 时仍要写活动记录；用固定合成键避免污染宿主请求 ID 空间。
    saveInquiryRequestRecord(database, {
      sessionKey,
      requestId: requestId ?? `~activity~:${resultInquiryId}`,
      signature,
      resultInquiryId,
      createdAt: createdIso
    });
  };
  const decide = database.transaction((): RegisterInquiryResult => {
    if (requestId) {
      const record = database.prepare(`
        SELECT request_signature, result_inquiry_id, created_at
        FROM inquiry_registration_requests
        WHERE session_key = ? AND request_id = ?
      `).get(sessionKey, requestId) as {
        request_signature: string;
        result_inquiry_id: string;
        created_at: string;
      } | undefined;
      if (record && now - Date.parse(record.created_at) <= INQUIRY_REGISTRATION_WINDOW_MS) {
        if (record.request_signature === signature) {
          const original = findRegisteredTurnRow(database, record.result_inquiry_id);
          if (original) {
            return { inquiry: original, merged: false, sessionMissing: false, replayed: true };
          }
        }
        // 同请求 ID 不同签名＝请求 ID 复用，按新请求处理（下面覆盖请求记录）。
      }
    }

    const latest = latestReportedTurnRow(database, {
      userId: input.userId,
      tokenHashPrefix,
      sessionId
    });
    const current = latest && isConversationTurnCurrent(latest, now) ? latest : null;
    if (
      input.followUp === undefined
      && current
      && compareKey !== null
      && current.compareKey === compareKey
    ) {
      let inquiry = current;
      saveRegistration(current.turnId);
      // 请求记录也是活动时间；返回值与库内 MAX(created_at) 现值保持一致。
      inquiry = { ...current, lastActivityAt: newerIso(current.lastActivityAt, createdIso) };
      return { inquiry, merged: true, sessionMissing: false, replayed: false };
    }

    const inquiry = insert();
    saveRegistration(inquiry.turnId);
    return { inquiry, merged: false, sessionMissing: false, replayed: false };
  });
  return decide.immediate();
}

/**
 * REQ-0218 D1 — 「仅登记」问询行。
 *
 * 与 `active` begin 的现有插入分离：不写执行注册表、不写口径绑定、不写选表旅程。
 * 本函数是 `registerInquiry` 的兼容包装，保留 T03 的返回形状。
 *
 * 写入使用**显式 INSERT**（T01 审查 P2），不复用 `conversationTurnInsertStmt`。
 */
export async function writeRegisteredInquiryTurn(
  record: RegisteredInquiryTurnRecord
): Promise<{ inquiryNo: number }> {
  const { inquiry } = await registerInquiry({
    userId: record.userId,
    tokenHashPrefix: record.tokenHashPrefix,
    sessionId: record.sessionId,
    platform: record.platform,
    client: record.client,
    intentSummary: record.intentSummary,
    capturePath: record.capturePath,
    tool: record.tool ?? "lucy_begin_question",
    text: record.captureText,
    followUp: record.followUp,
    rpcRequestId: record.rpcRequestId,
    correlationKey: record.turnId,
    questionOriginalLength: record.questionOriginalLength,
    questionTruncated: record.questionTruncated,
    workloadClass: record.workloadClass
  });
  return { inquiryNo: inquiry.inquiryNo ?? 0 };
}

export type InquiryCaptureAttribution =
  | { kind: "registered"; inquiry: ConversationTurnLookup; sessionMissing: boolean }
  | { kind: "linked"; inquiry: ConversationTurnLookup; mode: "explicit" | "session_bound" }
  | { kind: "conflict" }
  | { kind: "session_missing" }
  | { kind: "none" };

/**
 * REQ-0218 D6 — 本次调用的问询归属。
 *
 * 1. 本次原话优先：登记新行（无会话时单次登记并标记 `session_missing`）。
 * 2. 请求头关联键：`lucy_` / `lucy_rec_` 同一严格校验（身份键 + `mcp-session-id`）。
 * 3. 否则归到同会话当前问询（`session_bound`）。
 *
 * D8 的比较键归并、宿主重试幂等与登记请求记录由 `registerInquiry` 在
 * `BEGIN IMMEDIATE` 事务内完成。
 */
export async function attributeInquiryCall(input: {
  userId: string;
  tokenHashPrefix: string;
  sessionId?: string | null;
  platform?: string;
  client?: string;
  capture?: { text?: string; followUp?: boolean };
  headerKey?: string;
  correlationKey?: string;
  /** JSON-RPC 请求 ID，用于登记请求记录幂等。 */
  rpcRequestId?: string | number | null;
  /** 承载工具名，用于请求签名。 */
  tool?: string;
  /** REQ-0218 D15 / v1.4 — 已解析身份 workloadClass，用于创建时 base 快照。 */
  workloadClass?: "interactive" | "integration";
  now?: number;
}, deadlineMs?: number): Promise<InquiryCaptureAttribution> {
  if (!inAuditWriter) return runWrite("audit", "audit.attributeInquiryCall", [input], { deadlineMs });
  const now = input.now ?? Date.now();
  const sessionId = typeof input.sessionId === "string" && input.sessionId.trim()
    ? input.sessionId.trim()
    : null;
  const captureText = input.capture?.text && input.capture.text.length > 0
    ? input.capture.text
    : undefined;
  if (captureText) {
    const registered = await registerInquiry({
      userId: input.userId,
      tokenHashPrefix: input.tokenHashPrefix,
      sessionId,
      platform: input.platform,
      client: input.client,
      capturePath: "param",
      tool: input.tool ?? "lucy_query",
      text: captureText,
      followUp: input.capture?.followUp,
      rpcRequestId: input.rpcRequestId,
      correlationKey: input.correlationKey,
      workloadClass: input.workloadClass,
      now
    });
    return {
      kind: "registered",
      sessionMissing: registered.sessionMissing,
      inquiry: registered.inquiry
    };
  }

  const headerKey = input.headerKey?.trim();
  if (headerKey) {
    if (!sessionId) return { kind: "session_missing" };
    const row = await findConversationTurnByKey(headerKey);
    if (
      row
      && row.userId === input.userId
      && row.tokenHashPrefix === input.tokenHashPrefix
      && row.sessionId === sessionId
      && isConversationTurnCurrent(row, now)
    ) {
      return { kind: "linked", inquiry: row, mode: "explicit" };
    }
    return { kind: "conflict" };
  }

  if (!sessionId) return { kind: "none" };
  const current = await findCurrentConversationTurn({
    userId: input.userId,
    tokenHashPrefix: input.tokenHashPrefix,
    sessionId,
    now
  });
  return current ? { kind: "linked", inquiry: current, mode: "session_bound" } : { kind: "none" };
}

export async function purgeExpiredConversationTurns(
  options: { retentionDays?: number; dryRun?: boolean } = {}
): Promise<{ scanned: number; purged: number }> {
  if (!inAuditWriter) return runWrite("audit", "audit.purgeExpiredConversationTurns", [options]);
  const retentionDays = options.retentionDays ?? Number(process.env.LUCY_QUESTION_PREVIEW_RETENTION_DAYS ?? 30);
  const dryRun = options.dryRun ?? false;
  const database = await getDb();
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const rows = database.prepare(`
    SELECT turn_id FROM conversation_turns
    WHERE created_at < ? AND (question_preview IS NOT NULL OR question_summary IS NOT NULL OR question_hash IS NOT NULL)
  `).all(cutoff) as Array<{ turn_id: string }>;

  if (!dryRun && rows.length > 0) {
    const purgeStmt = database.prepare(`
      UPDATE conversation_turns SET question_preview = NULL, question_summary = NULL, question_hash = NULL
      WHERE turn_id = ?
    `);
    const purgeAll = database.transaction((turnIds: string[]) => {
      for (const turnId of turnIds) purgeStmt.run(turnId);
    });
    purgeAll(rows.map((row) => row.turn_id));
  }

  return { scanned: rows.length, purged: dryRun ? 0 : rows.length };
}

/** Spec 137: remove raw `question` from historical access_log.args_summary. */
export async function scrubAccessLogArgsSummaries(
  options: { dryRun?: boolean; actor?: string; reason?: string; requestId?: string } = {}
): Promise<{
  scanned: number;
  matched: number;
  updated: number;
  algorithmVersion: string;
  beforeDigest: string;
  afterDigest: string;
  maintenanceEventId?: number;
}> {
  const dryRun = options.dryRun !== false;
  const algorithmVersion = "audit-args-summary-scrub/v2";
  const database = await getDb();
  const rows = database
    .prepare(`SELECT id, args_summary FROM access_log WHERE args_summary IS NOT NULL ORDER BY id`)
    .all() as Array<{ id: number; args_summary: string }>;

  const updates: Array<{ id: number; before: string; next: string }> = [];
  for (const row of rows) {
    const result = scrubArgsSummaryJson(row.args_summary);
    if (!result.changed || result.nextJson == null) continue;
    updates.push({ id: row.id, before: row.args_summary, next: result.nextJson });
  }
  const digest = (values: Array<{ id: number; value: string }>) => createHash("sha256")
    .update(JSON.stringify(values))
    .digest("hex");
  const beforeDigest = digest(updates.map((item) => ({ id: item.id, value: item.before })));
  const afterDigest = digest(updates.map((item) => ({ id: item.id, value: item.next })));

  let maintenanceEventId: number | undefined;
  if (!dryRun && updates.length > 0) {
    const stmt = database.prepare(`UPDATE access_log SET args_summary = ? WHERE id = ?`);
    const maintenance = database.prepare(`
      INSERT INTO audit_maintenance_log
        (ts, event_type, actor, reason, request_id, algorithm_version, scanned, matched, updated, before_digest, after_digest)
      VALUES
        (@ts, @eventType, @actor, @reason, @requestId, @algorithmVersion, @scanned, @matched, @updated, @beforeDigest, @afterDigest)
    `);
    const apply = database.transaction((items: Array<{ id: number; before: string; next: string }>) => {
      for (const item of items) stmt.run(item.next, item.id);
      return maintenance.run({
        ts: new Date().toISOString(),
        eventType: "access_log_args_summary_scrub",
        actor: options.actor?.trim() || "system",
        reason: options.reason?.trim() || "privacy_hardening",
        requestId: options.requestId?.trim() || null,
        algorithmVersion,
        scanned: rows.length,
        matched: items.length,
        updated: items.length,
        beforeDigest,
        afterDigest
      });
    });
    const result = apply(updates);
    maintenanceEventId = Number(result.lastInsertRowid);
  }

  return {
    scanned: rows.length,
    matched: updates.length,
    updated: dryRun ? 0 : updates.length,
    algorithmVersion,
    beforeDigest,
    afterDigest,
    ...(maintenanceEventId === undefined ? {} : { maintenanceEventId })
  };
}

// ─── Phase 2: inferred_turns (lazy-rebuilt call clustering) ──────────────────

interface SourceSummaryEntry {
  connectionId?: string;
  schema?: string;
  sourceName?: string;
  physicalTable: string;
}

/** Spec 173 v0.2: an inferred inquiry has no reported question. Tables stay on the source rows. */
export const UNREPORTED_QUESTION_SUMMARY = "未上报问询原文";

/** Spec 172: page windows filter display only. Rebuild always covers the longest audit preset. */
export const INFERRED_TURN_REBUILD_LOOKBACK_HOURS = 24 * 30;
/**
 * Count bounds for one synchronous stretch of an inferred-turn rebuild.
 * The log page size is also a time budget (P1-39, `admin/page-budget.ts`): it starts small and
 * adapts to the measured page time, with this constant as the upper bound. One cluster or the
 * in-memory grouping can still run longer than a 3s probe. Yields only let already queued
 * macrotasks run before the next stretch.
 */
export const INFERRED_REBUILD_LOG_PAGE = 400;
export const INFERRED_REBUILD_CLUSTER_SLICE = 25;
/** Stay under SQLite's variable limit when one cluster references many access_log rows. */
export const INFERRED_REBUILD_SOURCE_CHUNK = 500;

/** Gate for rebuild phase timing (`LUCY_REBUILD_TRACE=1`). Used by FDE R07 / P1-47 B-line. */
export function isRebuildTraceEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.LUCY_REBUILD_TRACE ?? "").trim() === "1";
}

function rebuildTrace(phase: string, detail: Record<string, number | string | boolean>): void {
  if (!isRebuildTraceEnabled()) return;
  const parts = Object.entries(detail)
    .map(([key, value]) => `${key}=${typeof value === "number" ? (Number.isInteger(value) ? value : value.toFixed(1)) : value}`)
    .join(" ");
  console.info(`[lucy-rebuild-trace] ${phase} ${parts}`);
}

/**
 * Spec 173 v0.3 / 2026-10-19 audit-trust: 120 秒近邻回绑已作废。
 * 此常量保留仅为兼容历史 import；`bindPriorSessionCalls` 不再按此窗口回填 `lucy_turn_id`。
 * 新代码不得读取本常量；新建会话归因见 `TurnCorrelationRegistry` 与 admission-time freeze。
 * 历史值 120_000 仅作废声明，不在伪代码中出现。
 *
 * @deprecated since Spec 173 v0.3. 撤销依据见 inbox/audit-trust/.../T00-r2/RESPONSE.md §G0-02。
 */
export const PRIOR_CALL_BIND_MS = 120_000;
export { SESSION_VISIT_SUMMARY_PREFIX, sessionVisitSummary };

/**
 * Spec 173 / WO-202610-24 + Spec 189: these calls stay in the call log and do
 * not form an inquiry by themselves. The lists are **derived** from the shared
 * usage classification module — a local copy would be a second, drift-prone
 * protocol list.
 *
 * The inquiry-probe set is the transport probe set plus the named service
 * protocol methods, so `server/discover` keeps its Spec 172/173 meaning and
 * `prompts/list` joins it (listing prompts must not form an inquiry).
 */
const PROBE_TOOLS = new Set<string>([...MCP_PROBE_METHODS, ...MCP_SERVER_METHODS]);
const HANDSHAKE_TOOLS = MCP_HANDSHAKE_METHODS;
const SERVER_METHODS = new Set<string>(MCP_SERVER_METHODS);

export function inferredTurnId(userId: string, firstAccessLogId: number): string {
  return `inf_${userId}_${firstAccessLogId}`;
}

type ClusterLogRow = {
  id: number;
  ts: string;
  tool: string;
  tables: string | null;
  args_summary: string | null;
  policy_version: string | null;
  permission_snapshot_hash: string | null;
  lucy_session_id: string | null;
  lucy_turn_id: string | null;
  client: string | null;
  client_version: string | null;
  user_agent: string | null;
};

function sessionKeyOf(row: { lucy_session_id: string | null }): string {
  return row.lucy_session_id?.trim() || "";
}

function clusterBusinessRows(rows: ClusterLogRow[], gapMs: number): ClusterLogRow[][] {
  const clusters: ClusterLogRow[][] = [];
  let current: ClusterLogRow[] = [];
  let lastTs = 0;
  let lastPolicyVersion: string | null | undefined;
  let lastPermissionSnapshot: string | null | undefined;
  for (const row of rows) {
    const t = new Date(row.ts).getTime();
    const policyChanged =
      current.length > 0
      && (
        (row.policy_version ?? null) !== (lastPolicyVersion ?? null)
        || (row.permission_snapshot_hash ?? null) !== (lastPermissionSnapshot ?? null)
      );
    if (current.length > 0 && (t - lastTs > gapMs || policyChanged)) {
      clusters.push(current);
      current = [];
    }
    current.push(row);
    lastTs = t;
    lastPolicyVersion = row.policy_version;
    lastPermissionSnapshot = row.permission_snapshot_hash;
  }
  if (current.length > 0) clusters.push(current);
  return clusters;
}

function firstHandshakeBySession(rows: ClusterLogRow[]): Map<string, ClusterLogRow[]> {
  const picked = new Map<string, Map<string, ClusterLogRow>>();
  for (const row of rows) {
    const sessionId = sessionKeyOf(row);
    if (!sessionId) continue;
    if (row.lucy_turn_id?.trim()) continue;
    if (!HANDSHAKE_TOOLS.includes(row.tool as (typeof HANDSHAKE_TOOLS)[number])) continue;
    let tools = picked.get(sessionId);
    if (!tools) {
      tools = new Map();
      picked.set(sessionId, tools);
    }
    if (!tools.has(row.tool)) tools.set(row.tool, row);
  }
  const result = new Map<string, ClusterLogRow[]>();
  for (const [sessionId, tools] of picked) {
    result.set(sessionId, [...tools.values()].sort((a, b) => a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id - b.id));
  }
  return result;
}

function displayedClientName(row: ClusterLogRow): string | null {
  return resolveClientIdentity({
    client: row.client,
    clientVersion: row.client_version,
    userAgent: row.user_agent
  }).client ?? null;
}

function clientFromRows(rows: ClusterLogRow[]): string | null {
  const initialize = rows.find((row) => row.tool === "initialize");
  const fromInitialize = initialize ? displayedClientName(initialize) : null;
  if (fromInitialize) return fromInitialize;
  for (const row of rows) {
    const name = displayedClientName(row);
    if (name) return name;
  }
  return null;
}

const inferredRebuildInflight = new Map<string, Promise<{ turns: number }>>();

/** Same-user rebuilds run one after another. A read-path retry waits instead of deleting under the background pass. */
export function rebuildInferredTurns(
  userId: string,
  options: { lookbackHours?: number; gapMs?: number; includeCatalogOnly?: boolean } = {}
): Promise<{ turns: number }> {
  const previous = inferredRebuildInflight.get(userId) ?? Promise.resolve({ turns: 0 });
  const run = previous.catch(() => ({ turns: 0 })).then(() => rebuildInferredTurnsUnlocked(userId, options));
  const tracked = run.finally(() => {
    if (inferredRebuildInflight.get(userId) === tracked) inferredRebuildInflight.delete(userId);
  });
  inferredRebuildInflight.set(userId, tracked);
  return tracked;
}

async function rebuildInferredTurnsUnlocked(
  userId: string,
  options: { lookbackHours?: number; gapMs?: number; includeCatalogOnly?: boolean } = {}
): Promise<{ turns: number }> {
  const lookbackHours = options.lookbackHours ?? Number(process.env.LUCY_TURN_INFER_LOOKBACK_HOURS ?? INFERRED_TURN_REBUILD_LOOKBACK_HOURS);
  const gapMs = options.gapMs ?? Number(process.env.LUCY_TURN_INFER_GAP_MS ?? 120_000);
  const includeCatalogOnly = options.includeCatalogOnly ?? (process.env.LUCY_TURN_INFER_INCLUDE_CATALOG_ONLY === "true");
  const database = await getDb();
  // P1-39: 每个较长的同步段之后空出相当的时间（上限 250 毫秒），让多跳请求（readyz）在空窗里答完。
  let stretchStartedAt = performance.now();
  const rest = async (): Promise<void> => {
    await pauseAfterStretch(performance.now() - stretchStartedAt);
    stretchStartedAt = performance.now();
  };
  const rebuildStartedAt = performance.now();
  const auditDbPath = database.name;
  rebuildTrace("begin", {
    userId,
    write_connection: "audit_writer",
    wal_autocheckpoint: Number(database.pragma("wal_autocheckpoint", { simple: true })),
    target_wal_autocheckpoint: AUDIT_WAL_AUTOCHECKPOINT_PAGES
  });
  // P1-47 B-line: enforce the tuned checkpoint even if an older connection skipped prepareTraceDatabase.
  if (Number(database.pragma("wal_autocheckpoint", { simple: true })) !== AUDIT_WAL_AUTOCHECKPOINT_PAGES) {
    database.pragma(`wal_autocheckpoint = ${AUDIT_WAL_AUTOCHECKPOINT_PAGES}`);
  }
  // AUDIT-01 (P1-38 §8): Expand cutoff via interval closure so clusters that straddle the
  // rolling window boundary are not split into two inquiries. Each iteration checks whether
  // any existing inferred_turn started before the current cutoff but ended inside the window;
  // if so, extend cutoff to that turn's start. Repeat until no crossing turn remains.
  let cutoff = new Date(Date.now() - lookbackHours * 60 * 60 * 1000).toISOString();
  const crossingWindow = database.prepare(`
    SELECT MIN(started_at) AS started_at FROM inferred_turns
    WHERE user_id = ? AND started_at < ? AND ended_at >= ?
  `);
  for (;;) {
    const crossing = crossingWindow.get(userId, cutoff, cutoff) as { started_at: string | null };
    if (!crossing.started_at) break;
    cutoff = crossing.started_at;
    await rest();
  }
  const ceiling = database.prepare(
    `SELECT COALESCE(MAX(id), 0) AS id FROM access_log WHERE user_id = ? AND ts >= ?`
  ).get(userId, cutoff) as { id: number };
  const ceilingId = ceiling.id;

  const loadPage = database.prepare(`
    SELECT id, ts, tool, tables, args_summary, policy_version, permission_snapshot_hash, lucy_session_id, lucy_turn_id, client, client_version, user_agent
    FROM access_log
    WHERE user_id = ? AND ts >= ? AND id <= ? AND (ts > ? OR (ts = ? AND id > ?))
    ORDER BY ts ASC, id ASC
    LIMIT ?
  `);
  const loaded: ClusterLogRow[] = [];
  let cursorTs = "";
  let cursorId = 0;
  // P1-39: 页大小按上一页实测耗时收敛，慢盘冷缓存下单页同步读取不再随固定 400 行失控。
  let pageSize = REBUILD_PAGE_INITIAL;
  let readPagesMs = 0;
  let readPageCount = 0;
  for (let pageIndex = 0; ; pageIndex += 1) {
    if (pageIndex > 0) await rest();
    const startedAt = performance.now();
    // Seek the (user_id, ts) index to the last page rather than rescanning
    // from the 30-day cutoff. The id predicate still handles tied timestamps.
    const page = loadPage.all(userId, cursorTs || cutoff, ceilingId, cursorTs, cursorTs, cursorId, pageSize) as ClusterLogRow[];
    const elapsedMs = performance.now() - startedAt;
    readPagesMs += elapsedMs;
    readPageCount += 1;
    rebuildTrace("read_pages", { page: pageIndex, rows: page.length, pageSize, ms: elapsedMs });
    if (page.length === 0) break;
    loaded.push(...page);
    const tail = page[page.length - 1]!;
    cursorTs = tail.ts;
    cursorId = tail.id;
    if (page.length < pageSize) break;
    pageSize = nextRebuildPageSize(pageSize, elapsedMs);
  }
  rebuildTrace("read_pages_total", { pages: readPageCount, rows: loaded.length, ms: readPagesMs });
  await rest();

  const business = loaded.filter((row) =>
    !isMcpProtocolMethod(row.tool)
    && !row.lucy_turn_id?.trim()
  );
  const handshake = firstHandshakeBySession(loaded);
  const bySession = new Map<string, ClusterLogRow[]>();
  for (const row of business) {
    const key = sessionKeyOf(row);
    const group = bySession.get(key);
    if (group) group.push(row);
    else bySession.set(key, [row]);
  }

  type BuiltCluster = {
    business: ClusterLogRow[];
    handshake: ClusterLogRow[];
    sessionId: string | null;
    summaryOverride?: string;
  };
  const built: BuiltCluster[] = [];
  const sessionsWithBusiness = new Set<string>();
  for (const [sessionId, group] of bySession) {
    for (const cluster of clusterBusinessRows(group, gapMs)) {
      const noSessionCatalog = sessionId === "" && cluster.every((row) => row.tool === "kx_catalog");
      if (noSessionCatalog && !includeCatalogOnly) continue;
      if (cluster.every((row) => PROBE_TOOLS.has(row.tool))) continue;
      if (sessionId) sessionsWithBusiness.add(sessionId);
      built.push({
        business: cluster,
        handshake: [],
        sessionId: sessionId || null
      });
    }
  }
  const earliestBySession = new Map<string, BuiltCluster>();
  for (const cluster of built) {
    if (!cluster.sessionId || earliestBySession.has(cluster.sessionId)) continue;
    earliestBySession.set(cluster.sessionId, cluster);
  }
  for (const [sessionId, cluster] of earliestBySession) {
    cluster.handshake = handshake.get(sessionId) ?? [];
  }
  for (const [sessionId, rows] of handshake) {
    if (sessionsWithBusiness.has(sessionId)) continue;
    built.push({
      business: [],
      handshake: rows,
      sessionId,
      summaryOverride: sessionVisitSummary(clientFromRows(rows))
    });
  }
  await rest();

  const sourceQueryCache = new Map<string, Array<{ connection_id: string | null; schema_name: string | null; source_name: string | null; physical_table: string }>>();
  const assignedInquiry = new Map<string, number>();

  function sourcesFor(accessLogIds: number[]): Array<{ connection_id: string | null; schema_name: string | null; source_name: string | null; physical_table: string }> {
    if (accessLogIds.length === 0) return [];
    const key = accessLogIds.join(",");
    const cached = sourceQueryCache.get(key);
    if (cached) return cached;
    const merged = new Map<string, { connection_id: string | null; schema_name: string | null; source_name: string | null; physical_table: string }>();
    for (let offset = 0; offset < accessLogIds.length; offset += INFERRED_REBUILD_SOURCE_CHUNK) {
      const chunk = accessLogIds.slice(offset, offset + INFERRED_REBUILD_SOURCE_CHUNK);
      const result = database.prepare(`
        SELECT DISTINCT connection_id, schema_name, source_name, physical_table
        FROM access_log_sources
        WHERE access_log_id IN (${chunk.map(() => "?").join(",")})
      `).all(...chunk) as Array<{ connection_id: string | null; schema_name: string | null; source_name: string | null; physical_table: string }>;
      for (const row of result) {
        const dedupe = `${row.connection_id ?? ""}\0${row.schema_name ?? ""}\0${row.source_name ?? ""}\0${row.physical_table}`;
        if (!merged.has(dedupe)) merged.set(dedupe, row);
      }
    }
    const rows = [...merged.values()];
    sourceQueryCache.set(key, rows);
    return rows;
  }

  /** Build a serializable turn write for the rebuild worker (prefetch sources on this thread). */
  const buildTurnWrite = (cluster: BuiltCluster): RebuildTurnWrite | null => {
    const members = [...cluster.handshake, ...cluster.business].sort((a, b) => a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id - b.id);
    if (members.length === 0) return null;
    const anchor = cluster.business[0] ?? members[0];
    const accessLogIds = members.map((row) => row.id);
    const businessRows = cluster.business.filter((row) => row.tables !== null);
    const dataBearing = businessRows.length > 0;
    const toolSummary = [...new Set(members.map((row) => row.tool))];
    const sourceRows = sourcesFor(cluster.business.map((row) => row.id));
    const sourceSummary: SourceSummaryEntry[] = sourceRows.map((row) => ({
      connectionId: row.connection_id ?? undefined,
      schema: row.schema_name ?? undefined,
      sourceName: row.source_name ?? undefined,
      physicalTable: row.physical_table
    }));
    const confidence: "medium" | "low" = dataBearing ? "medium" : "low";
    const questionSummary = cluster.summaryOverride ?? UNREPORTED_QUESTION_SUMMARY;
    const now = new Date().toISOString();
    const inferredId = inferredTurnId(userId, anchor.id);
    const inquiryNo = assignedInquiry.get(inferredId);
    if (inquiryNo == null) throw new Error(`missing inquiry number for ${inferredId}`);
    return {
      id: inferredId,
      inquiryNo,
      userId,
      startedAt: members[0].ts,
      endedAt: members[members.length - 1].ts,
      callCount: members.length,
      businessCallCount: businessRows.length,
      toolSummary: JSON.stringify(toolSummary),
      sourceSummary: JSON.stringify(sourceSummary),
      questionSummary,
      confidence,
      evidenceJson: JSON.stringify({
        accessLogIds,
        toolSummary,
        sourceSummary,
        callCount: members.length,
        businessCallCount: businessRows.length,
        sessionId: cluster.sessionId
      }),
      client: clientFromRows(members),
      sessionId: cluster.sessionId,
      createdAt: now,
      updatedAt: now,
      accessLogIds
    };
  };

  const plans: Array<{ cluster: BuiltCluster; id: string }> = [];
  for (const cluster of built) {
    const members = [...cluster.handshake, ...cluster.business].sort((a, b) => a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id - b.id);
    if (members.length === 0) continue;
    const anchor = cluster.business[0] ?? members[0];
    plans.push({ cluster, id: inferredTurnId(userId, anchor.id) });
  }

  // P1-45／P1-50: 水位必须与读页冻结的 ceilingId 同一上界（十进制 id 字符串）。
  // 不得改用 MAX(ts)：重建期间插入且 id>ceiling 但 ts≤MAX(ts) 的行不会进快照，
  // 却会被 ts 水位判为已覆盖（FDE R01）。空窗口时 ceilingId=0。
  const watermark = String(ceilingId);
  const scope = { userId, watermark };

  // P1-45 SC-01: 在 DELETE 之前持久化 in_progress，使任意中断后 covered() 返回 false。
  await rebuildStep(auditDbPath, { type: "progress", status: "in_progress", userId, watermark }, scope);

  // P1-47 SC-01: Split the previously unbounded delete+allocate block so the event loop
  // can yield between chunks. Window-scoped deletes are also chunked by turn id (UAT-RPB
  // showed a single DELETE of thousands of turns still blocked livez for ~8s on throttled
  // disk). The per-plan delete+allocate loop stays REBUILD_ALLOCATE_CHUNK-sized.
  // OQ-1: within each short txn plans are processed in cluster order; between chunks we
  // yield; existing correlation_key numbers are reused via lookupInquiryNo.
  // Spike-shave: window DELETE chunks run off-thread (same worker as write_slice).
  const backfillStartedAt = performance.now();
  await rebuildStep(auditDbPath, { type: "backfill" }, scope);
  rebuildTrace("backfill_serial", { ms: performance.now() - backfillStartedAt });
  await rest();

  const windowTurnIds = (
    database.prepare(
      `SELECT inferred_turn_id AS id FROM inferred_turns WHERE user_id = ? AND started_at >= ?`
    ).all(userId, cutoff) as Array<{ id: string }>
  ).map((row) => row.id);
  let deleteWindowMs = 0;
  for (let chunkStart = 0; chunkStart < windowTurnIds.length; chunkStart += REBUILD_ALLOCATE_CHUNK) {
    if (chunkStart > 0) await rest();
    const chunk = windowTurnIds.slice(chunkStart, chunkStart + REBUILD_ALLOCATE_CHUNK);
    const offDelete = await runDeleteWindowOffThread(auditDbPath, chunk, scope);
    deleteWindowMs += offDelete.writeMs;
    rebuildTrace("delete_window", {
      offset: chunkStart,
      size: chunk.length,
      ms: offDelete.writeMs,
      off_thread: 1
    });
  }
  rebuildTrace("delete_window_total", { turns: windowTurnIds.length, ms: deleteWindowMs });
  await rest();

  let allocateMs = 0;
  for (let chunkStart = 0; chunkStart < plans.length; chunkStart += REBUILD_ALLOCATE_CHUNK) {
    if (chunkStart > 0) await rest();
    const chunk = plans.slice(chunkStart, chunkStart + REBUILD_ALLOCATE_CHUNK);
    const chunkStartedAt = performance.now();
    const assignments = await rebuildStep<Array<[string, number]>>(auditDbPath, {
      type: "allocate", turnIds: chunk.map(plan => plan.id)
    }, scope);
    for (const [id, inquiryNo] of assignments) assignedInquiry.set(id, inquiryNo);
    const chunkMs = performance.now() - chunkStartedAt;
    allocateMs += chunkMs;
    rebuildTrace("allocate", { offset: chunkStart, size: chunk.length, ms: chunkMs });
  }
  rebuildTrace("allocate_total", { plans: plans.length, ms: allocateMs });
  await rest();

  let turns = 0;
  let sliceSize = REBUILD_WRITE_SLICE_INITIAL;
  let writeSlicesMs = 0;
  let prefetchMs = 0;
  let walCheckpointMs = 0;
  // P1-47 spike-shave: always PASSIVE after each write_slice (no F2++ skip); write+ckpt off-thread.
  for (let start = 0; start < plans.length;) {
    const slice = plans.slice(start, start + sliceSize);
    // Prefetch on the request thread (read-only); build serializable payloads before the worker txn.
    const prefetchStartedAt = performance.now();
    const turnWrites: RebuildTurnWrite[] = [];
    for (const plan of slice) {
      sourcesFor(plan.cluster.business.map((row) => row.id));
      const builtTurn = buildTurnWrite(plan.cluster);
      if (builtTurn) turnWrites.push(builtTurn);
    }
    const prefetchElapsed = performance.now() - prefetchStartedAt;
    prefetchMs += prefetchElapsed;
    rebuildTrace("prefetch_sources", { offset: start, size: slice.length, ms: prefetchElapsed });
    if (prefetchElapsed >= 20) await rest();

    const off = await runWriteSliceOffThread(auditDbPath, turnWrites, scope);
    turns += off.written;
    writeSlicesMs += off.writeMs;
    walCheckpointMs += off.checkpointMs;
    rebuildTrace("write_slice", {
      offset: start,
      size: turnWrites.length,
      ms: off.writeMs,
      sliceSize,
      off_thread: 1
    });
    rebuildTrace("wal_checkpoint", {
      offset: start,
      ms: off.checkpointMs,
      busy: off.busy,
      log: off.log,
      checkpointed: off.checkpointed,
      off_thread: 1
    });
    await rest();

    if (off.busy === 1) {
      const retry = await runWriteSliceOffThread(auditDbPath, [], scope);
      walCheckpointMs += retry.checkpointMs;
      rebuildTrace("wal_checkpoint_retry", {
        offset: start,
        ms: retry.checkpointMs,
        busy: retry.busy,
        log: retry.log,
        checkpointed: retry.checkpointed,
        off_thread: 1
      });
      await rest();
    }

    start += slice.length;
    const sliceMs = off.writeMs + off.checkpointMs;
    // W0b: slow slices shrink immediately; otherwise adapt toward the time budget.
    if (sliceMs >= REBUILD_WRITE_SLICE_SLOW_MS) {
      sliceSize = Math.max(REBUILD_WRITE_SLICE_MIN, Math.min(sliceSize, Math.floor(sliceSize / 2) || REBUILD_WRITE_SLICE_MIN));
    } else {
      sliceSize = nextSliceSize(sliceSize, Math.max(off.writeMs, 1), REBUILD_WRITE_SLICE_MIN, REBUILD_WRITE_SLICE_MAX);
    }
  }

  // P1-45 SC-01: 全部写片成功后标记 complete；covered() 仅当 newest id ≤ ceilingId 时为 true。
  await rebuildStep(auditDbPath, { type: "progress", status: "complete", userId, watermark }, scope);

  rebuildTrace("complete", {
    turns,
    plans: plans.length,
    read_ms: readPagesMs,
    delete_ms: deleteWindowMs,
    allocate_ms: allocateMs,
    prefetch_ms: prefetchMs,
    write_ms: writeSlicesMs,
    wal_checkpoint_ms: walCheckpointMs,
    total_ms: performance.now() - rebuildStartedAt,
    watermark
  });

  return { turns };
}

/**
 * Spec 173 v0.3 / 2026-10-19 audit-trust: 120 秒近邻回绑已撤销。
 * 本函数仅做会话握手 attachment（`initialize` / `notifications/initialized` / `tools/list`），
 * 不再按任何时间窗回填非协议调用。握手 attachment 不进入 `confirmed` 分母；
 * 标记为 `association_status = candidate` + `turn_attribution_confidence = low`。
 *
 * 返回值 = 受影响行数（仅握手）。`prior` 路径在 v0.3 删除；旧的 `Number(prior.changes)` 已改为常量 0。
 *
 * 撤销依据：inbox/audit-trust/audit-trust-2026-10-19-r1/T00-r2/RESPONSE.md §G0-02 / §G0-04。
 * 验收：EA-02 / EA-03 / EA-04 / EA-07。
 */
export async function bindPriorSessionCalls(input: {
  turnId: string;
  userId: string;
  tokenHashPrefix?: string;
  sessionId?: string;
  at: string;
}): Promise<number> {
  if (!inAuditWriter) return runWrite("audit", "audit.bindPriorSessionCalls", [input]);
  if (!input.sessionId) return 0;
  const database = await getDb();
  const tokenHash = input.tokenHashPrefix ?? "";
  const protocolList = protocolMethodSqlList();
  // REQ-0218 D7：握手行回填加 24 小时下界，与当前问询的 24 小时上界一致；
  // 匹配键（身份 + 隐私留痕前的现有审计会话值 + token + 协议握手工具）不变。
  const atMs = Date.parse(input.at);
  const lowerBound = Number.isFinite(atMs)
    ? new Date(atMs - INQUIRY_MAX_AGE_MS).toISOString()
    : new Date(Date.now() - INQUIRY_MAX_AGE_MS).toISOString();

  // F-02：归属就地改写必须留下**前像**与账本序号，否则「归属有效值是否可按
  // S 精确重建」不可证明（Spec §18.10 F-02）。改写与登记在同一事务内：
  // 登记失败则改写一并回滚，不留「改写了却没有历史」的状态。
  const journaled = hasAttributionMutationTable(database);

  // Spec 162 §6.5 / SC-33：握手回填在**事务内**重新检查「仍未归属」，
  // 只为**实际被更新**的行记录前像。SELECT 与 UPDATE 带同一谓词且同事务，
  // 因此不会出现「查到的行已被别的轮次绑定，还要再绑一次」。
  const apply = database.transaction(() => {
    const ledgerSeq = readWriterSequence();
    // v0.3: 不再按 PRIOR_CALL_BIND_MS 窗口回填非协议调用；保留 handshake attachment 但 candidate/low。
    const handshakeRows = database.prepare(`
      SELECT id, tool FROM access_log
      WHERE user_id = ?
        AND lucy_session_id = ?
        AND IFNULL(token_hash_prefix, '') = ?
        AND tool IN (${protocolList})
        AND ts >= ?
        AND (lucy_turn_id IS NULL OR lucy_turn_id = '')
      ORDER BY ts ASC, id ASC
    `).all(input.userId, input.sessionId, tokenHash, lowerBound) as Array<{ id: number; tool: string }>;
    const seen = new Set<string>();
    const handshakeIds: number[] = [];
    for (const row of handshakeRows) {
      if (seen.has(row.tool)) continue;
      seen.add(row.tool);
      handshakeIds.push(row.id);
    }
    if (handshakeIds.length === 0) return 0;
    const placeholders = handshakeIds.map(() => "?").join(",");
    const beforeRows = (
      database
        .prepare(
          `SELECT id, lucy_turn_id, turn_attribution_mode, turn_attribution_confidence, association_status
             FROM access_log WHERE id IN (${placeholders})
               AND (lucy_turn_id IS NULL OR lucy_turn_id = '')`
        )
        .all(...handshakeIds) as Array<{
        id: number;
        lucy_turn_id: string | null;
        turn_attribution_mode: string | null;
        turn_attribution_confidence: string | null;
        association_status: string | null;
      }>
    );
    database
      .prepare(`
        UPDATE access_log
        SET lucy_turn_id = ?,
            turn_attribution_mode = 'session_bound',
            turn_attribution_confidence = 'low'
        WHERE id IN (${placeholders})
          AND (lucy_turn_id IS NULL OR lucy_turn_id = '')
      `)
      .run(input.turnId, ...handshakeIds);
    if (journaled) {
      for (const row of beforeRows) {
        recordAttributionMutation(database, {
          accessLogId: row.id,
          kind: "handshake_attachment",
          ledgerSeq,
          before: {
            turnId: row.lucy_turn_id,
            mode: row.turn_attribution_mode,
            confidence: row.turn_attribution_confidence,
            associationStatus: row.association_status
          },
          after: {
            turnId: input.turnId,
            mode: "session_bound",
            confidence: "low",
            associationStatus: row.association_status
          }
        });
      }
    }
    if (beforeRows.length > 0) {
      // REQ-0220 DTO-3: old call attribution changed in this transaction.
      bumpMembershipGeneration(database);
    }
    return beforeRows.length;
  });
  return apply.immediate();
}

// ─── T03a: association_status backfill (audit-trust-2026-10-19-r1) ─────────
//
// Contract `inbox/audit-trust/audit-trust-2026-10-19-r1/T00-r2/implementation-contract.md`
// §3.1 迁移执行顺序 step 2 / §2.1 撤销规则 5:历史行不造当前身份.
//
// Mapping (per-row, deterministic, idempotent):
//   - turn_attribution_mode = 'session_bound' AND association_status IS NULL
//       → 'legacy_unverified'      (旧 auto 归因;不允许静默升级 confirmed)
//   - turn_attribution_mode = 'explicit'     AND explicit_turn_validated = 1
//       → 'confirmed'              (历史已校验的显式 turn)
//   - turn_attribution_mode = 'unassigned'  (无论 association_status)
//       → 'unassigned'             (无显式 turn;保持 unassigned;NULL 也合法)
//   - turn_attribution_mode = 'explicit'     AND explicit_turn_validated = 0
//       → 'conflict'               (显式 turn 校验失败)
//
// Note: the column `reference_doc` (NOT `references`) — `references` is a SQLite
// reserved word used in FOREIGN KEY syntax.
//
// Hard constraints (per §3.1 step 2):
//   - 不写 instance_id / instance_start_generation (历史行保持 NULL)
//   - 不默认 event_type='tool_call' / authorization_status='not_evaluated'
//   - 不重写原始 ledger 行;只 UPDATE association_status 列
//   - 输出 affected / failed / skipped 计数 + SHA-256;调用方负责持久化到 audit_meta.
//
// The function is pure: caller opens db (live or temp copy), runs, then either
// commits and writes audit_meta + security_events canonical ledger entry, or
// rolls back by closing the temp DB without persisting.

export type BackfillAssociationStatusResult = {
  schemaVersion: number;
  scanned: number;
  updated: number;
  unchanged: number;
  byMode: Record<string, number>;
  byResult: Record<string, number>;
  affectedRows: number;
};

export async function backfillAssociationStatus(
  database: Database.Database
): Promise<BackfillAssociationStatusResult> {
  const scanned = (database
    .prepare("SELECT COUNT(*) AS n FROM access_log")
    .get() as { n: number }).n;

  const byMode: Record<string, number> = Object.create(null);
  const byResult: Record<string, number> = Object.create(null);
  let updated = 0;
  let unchanged = 0;

  // F-02：归属就地改写必须留下前像与账本序号（与改写同事务）。
  const ledgerSeq = await resolveLedgerSeq();
  const journaled = hasAttributionMutationTable(database);

  const txn = database.transaction(() => {
    // 历史库 / 精简测试 schema 可能缺归属列：按实际可用列取，缺列取 NULL。
    const availableColumns = new Set(
      (
        database.prepare(`PRAGMA table_info(access_log)`).all() as Array<{ name: string }>
      ).map((column) => column.name)
    );
    const pick = (name: string): string => (availableColumns.has(name) ? name : `NULL AS ${name}`);
    const rows = database
      .prepare(
        `SELECT id, ${pick("lucy_turn_id")}, ${pick("turn_attribution_mode")},
                ${pick("turn_attribution_confidence")}, ${pick("association_status")}
           FROM access_log`
      )
      .all() as Array<{
      id: number;
      lucy_turn_id: string | null;
      turn_attribution_mode: string | null;
      turn_attribution_confidence: string | null;
      association_status: string | null;
    }>;

    for (const row of rows) {
      const mode = row.turn_attribution_mode ?? "<null>";
      byMode[mode] = (byMode[mode] ?? 0) + 1;

      let target: string | null;
      // 历史 explicit 已校验: schema 在 access_log 上有 explicit_turn_validated 列;
      // 若不存在则视为 legacy_unverified,避免静默升级 confirmed.
      if (mode === "session_bound") {
        target = "legacy_unverified";
      } else if (mode === "unassigned") {
        target = row.association_status ?? "unassigned";
      } else if (mode === "explicit") {
        const validated = (database
          .prepare(
            `SELECT 1 FROM pragma_table_info('access_log') WHERE name = 'explicit_turn_validated'`
          )
          .get() as { 1: number } | undefined);
        if (!validated) {
          target = "legacy_unverified";
        } else {
          const flag = (database
            .prepare(
              `SELECT explicit_turn_validated AS v FROM access_log WHERE id = ?`
            )
            .get(row.id) as { v: number | null } | undefined);
          // NULL = no validation recorded → legacy_unverified (no silent upgrade).
          // 1 = validated → confirmed. 0 = invalidated → conflict.
          target = flag?.v === 1 ? "confirmed" : flag?.v === 0 ? "conflict" : "legacy_unverified";
        }
      } else {
        // 'identity_inferred' 或 其他;按 contract 视为非显式候选 → unassigned.
        target = "unassigned";
      }

      byResult[target] = (byResult[target] ?? 0) + 1;
      if (row.association_status === target) {
        unchanged += 1;
        continue;
      }
      database
        .prepare(
          `UPDATE access_log SET association_status = ? WHERE id = ?`
        )
        .run(target, row.id);
      if (journaled) {
        recordAttributionMutation(database, {
          accessLogId: row.id,
          kind: "association_status_backfill",
          ledgerSeq,
          // 本次归一化只改 association_status；其余归属列原样登记（前像 = 后像）。
          before: {
            turnId: row.lucy_turn_id ?? null,
            mode: row.turn_attribution_mode ?? null,
            confidence: row.turn_attribution_confidence ?? null,
            associationStatus: row.association_status ?? null
          },
          after: {
            turnId: row.lucy_turn_id ?? null,
            mode: row.turn_attribution_mode ?? null,
            confidence: row.turn_attribution_confidence ?? null,
            associationStatus: target
          }
        });
      }
      updated += 1;
    }

    // conversation_turns: 同样规则基于其 turn_id 上的显式登记 (question_source='reported').
    const ctRows = database
      .prepare(
        `SELECT turn_id, question_source, association_status FROM conversation_turns`
      )
      .all() as Array<{
      turn_id: string;
      question_source: string;
      association_status: string | null;
    }>;
    for (const row of ctRows) {
      const target = row.question_source === "reported" ? "confirmed" : "unassigned";
      if (row.association_status === target) continue;
      database
        .prepare(`UPDATE conversation_turns SET association_status = ? WHERE turn_id = ?`)
        .run(target, row.turn_id);
      updated += 1; // T03a G3: count conversation_turns updates in total affectedRows.
    }
    if (updated > 0) {
      // REQ-0220 DTO-3: attribution backfill changed old rows in this transaction.
      bumpMembershipGeneration(database);
    }
  });
  txn();

  const schemaVersion = AUDIT_DB_SCHEMA_VERSION;

  return {
    schemaVersion,
    scanned,
    updated,
    unchanged,
    byMode,
    byResult,
    affectedRows: updated
  };
}

/**
 * Persist a backfill run into audit_meta + write a security_events canonical
 * ledger entry. Idempotent on `audit_db_schema_version`.
 */
export async function recordBackfillRun(input: {
  database: Database.Database;
  result: BackfillAssociationStatusResult;
  migrationText: string;
  classificationVersion: string;
  digestVersion: string;
  runningActor: string;
  inputSha256: string;
}): Promise<void> {
  input.database.transaction(() => {
    input.database
      .prepare(
        `INSERT OR REPLACE INTO audit_meta
           (audit_db_schema_version, classification_version, digest_version,
            last_migration_text, running_at_iso, running_actor, input_sha256, output_affected_rows)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.result.schemaVersion,
        input.classificationVersion,
        input.digestVersion,
        input.migrationText,
        new Date().toISOString(),
        input.runningActor,
        input.inputSha256,
        input.result.affectedRows
      );
  })();
}
