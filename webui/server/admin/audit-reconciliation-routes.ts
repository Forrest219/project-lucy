/**
 * Lucy v0.25 — P0-4 审计只读对账展示：只读 API（E10 / E11）。
 *
 * Authority:
 *   - docs/specs/lucy-20261024-v0p25-audit-reconciliation-view-spec.md §4.3 / §5
 *
 * 端点：
 *   - GET /api/admin/audit/reconciliation/inquiries/:turnId
 *   - GET /api/admin/audit/reconciliation/usage
 *   - GET /api/admin/audit/reconciliation/export
 *
 * 约束：
 *   - **只读**：不写审计事实源、不改 ACL / 预算 / 数据面；
 *   - 要求管理员审计权限（`requireWebuiAuthHook` 已挂载，本路由再校验 actor 可解析）
 *     与 meta-audit（EA-11：读取敏感审计详情必须留痕；meta-audit 失败时**拒绝**该次读取，
 *     不静默放行）；
 *   - 游标分页并**声明是否完整**，不把当前页完整冒充全部匹配完整；
 *   - 投影未追平时正式模式**失败**（409），或显式标为诊断性不完整（`mode=diagnostic`），
 *     **不静默换用较新数据**。
 *
 * ⚠️ 接线说明：本文件导出 `registerAuditReconciliationRoutes(app)`，
 * 由父会话在 `webui/server/index.ts` 中调用（`server/index.ts` 归父会话所有，
 * 本轮不修改）。
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { getAuditDb } from "./audit.js";
import { resolveTurnCorrelationKey } from "./audit-inquiry-serial.js";
import { parseToolModeQuery } from "./audit-tool-filter-sql.js";
import { getReconciliationSecurityStore } from "../security/instance.js";
import { sha256Hex, stableJson } from "../config-digest.js";
import { trustedActorFromRequest } from "../security/request-actor.js";
import { findAdminByUid, loadAdminsConfig } from "../auth/admins-store.js";
import { readSessionCookiePair, SESSION_IDLE_MS } from "../auth/session.js";
import { hashSessionJti } from "../security/store.js";
// F-02：精确 as-of S 的证明由 P0-1 提供（P0-4 不自建第二套口径）。
import {
  AS_OF_PROOF_VERSION,
  buildDiagnosticIncomplete,
  type AsOfSProof
} from "../proxy/audit-as-of-proof.js";
import {
  RECONCILIATION_ATTRIBUTION_RULE_VERSION,
  RECONCILIATION_BUDGET_RULE_VERSION,
  RECONCILIATION_CLASSIFICATION_VERSION,
  RECONCILIATION_DERIVATION_VERSION,
  RECONCILIATION_PROJECTION_DEADLINE_MS,
  buildReconciliationTimeRange,
  captureLedgerWatermarkSeq,
  computeReconciliationSnapshotId,
  createReconciliationContext,
  normalizeReconciliationFilter,
  resolveReconciliationWindowHours,
  waitUntilProjectionCovers,
  withFrozenAuditSnapshot,
  type AuditCoverage,
  type Completeness,
  type MetricUnit,
  type ReconciliationContext,
  type ReconciliationFilterInput
} from "./reconciliation-context.js";
import {
  getReconciliationPorts,
  probeColumns,
  type ConfiguredTokenIdentity,
  type ConfiguredTokenSnapshot
} from "./reconciliation.js";
import {
  buildCompletenessExplanation,
  type CompletenessExplanationInput
} from "./reconciliation-completeness.js";
import type { ReconciliationWorkerJobResult } from "./reconciliation-execution-core.js";
import {
  ReconciliationControlError,
  ReconciliationExecutionTimeoutError,
  ReconciliationResourceLimitError,
  ReconciliationWorkerReadError,
  runReconciliationPageJob,
  type ReconciliationPagePrepareControl
} from "./reconciliation-read-worker-client.js";
import {
  InvalidReconciliationCursor,
  actorBindingDigest,
  assertCursorBinding,
  assertCursorRules,
  captureAccessLogRowBound,
  computeScopeDigest,
  dbGenerationOf,
  sealCursor,
  sliceByPosition,
  unsealCursor,
  type CursorEndpoint,
  type CursorPayload,
  type CursorRuleVersions,
  type ReconciliationActorBinding
} from "./reconciliation-cursor.js";
import {
  CLOSURE_DIMENSIONS,
  buildClosureManifest,
  type ClosurePageInfo
} from "./reconciliation-closure-pack.js";

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 500;

type ReconciliationMode = "complete" | "diagnostic";

function boundedLimit(raw: string | undefined): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_PAGE_SIZE;
  return Math.min(parsed, MAX_PAGE_SIZE);
}

function readMode(raw: string | undefined): ReconciliationMode {
  return raw === "diagnostic" ? "diagnostic" : "complete";
}

function readExportPack(raw: string | undefined): "closure_v1" | null | "invalid" {
  if (raw === undefined || raw.trim() === "") return null;
  return raw.trim() === "closure_v1" ? "closure_v1" : "invalid";
}

type ReconciliationErrorWithCompleteness = Error & {
  code?: string;
  completenessInput?: Partial<CompletenessExplanationInput>;
};

function attachCompleteness(
  error: ReconciliationErrorWithCompleteness,
  input: Partial<CompletenessExplanationInput>
): ReconciliationErrorWithCompleteness {
  error.completenessInput = input;
  return error;
}

function reconciliationErrorDetail(
  error: unknown,
  mode: ReconciliationMode
): { completenessExplanation: ReturnType<typeof buildCompletenessExplanation> } | undefined {
  const completenessInput = (error as ReconciliationErrorWithCompleteness | null)?.completenessInput;
  if (!completenessInput) return undefined;
  return {
    completenessExplanation: buildCompletenessExplanation({ ...completenessInput, mode })
  };
}

function logReconciliationCompleteness(
  request: FastifyRequest,
  endpoint: string,
  explanation: ReturnType<typeof buildCompletenessExplanation>
): void {
  // REQ-0289 D4 — sanitized enums/counts only, on the existing request log.
  request.log.info(
    {
      endpoint,
      completenessStatus: explanation.status,
      reasonCodes: explanation.missing.map((item) => item.code),
      watermarkSeq: explanation.covers.watermarkSeq
    },
    "audit-reconciliation completeness"
  );
}

function asOfSUnprovableError(
  context: ReconciliationContext,
  coverage: ReconciliationContextBundle["coverage"],
  asOfProof: unknown
): ReconciliationErrorWithCompleteness {
  const error = new Error("as_of_s_unprovable") as ReconciliationErrorWithCompleteness;
  error.code = "RECONCILIATION_AS_OF_S_UNPROVABLE";
  return attachCompleteness(error, {
    context,
    projectionCoverage: coverage,
    asOfProof: asOfProof as CompletenessExplanationInput["asOfProof"]
  });
}


function hasSessionCookie(request: FastifyRequest): boolean {
  const pair = readSessionCookiePair(request);
  return pair.canonical !== undefined || pair.legacy !== undefined;
}

type AuditReadAuthority =
  | { ok: true }
  | { ok: false; status: 401 | 503; code: string; message: string };

/**
 * REQ-0289 R4 — 路由受理前的实时权威身份校验。
 *
 * - 只读、不续期、不写撤销；
 * - 同一新快照核对会话（撤销/绝对到期/空闲到期/epoch）与账户（存在/启用）；
 * - required 模式禁止按显示名回退；缺少已验 UID 或身份失效一律 401；
 * - open 模式携带失效凭据不得降级为 local-admin；
 * - 权限/配置/存储不可用 503 对应专码。
 *
 * 仅在全局认证钩子挂载 `request.lucyAdmin` 时执行；没有该上下文的直连
 * 适配器（单测）沿用既有 actor 解析。
 */
async function revalidateAuditReadAuthority(request: FastifyRequest): Promise<AuditReadAuthority> {
  const ctx = request.lucyAdmin;
  if (!ctx) return { ok: true };
  if (ctx.stateUnavailable) {
    return {
      ok: false,
      status: 503,
      code: "AUTH_STATE_UNAVAILABLE",
      message: "认证状态暂不可用，请稍后重试或联系部署人员"
    };
  }
  const mode = ctx.authMode ?? (ctx.admin ? "required" : "open");
  if (ctx.admin && ctx.session) {
    const uid = ctx.admin.account_uid ?? "";
    let admin;
    try {
      admin = findAdminByUid(await loadAdminsConfig({ fresh: true }), uid);
    } catch {
      return {
        ok: false,
        status: 503,
        code: "AUTH_CONFIG_UNAVAILABLE",
        message: "管理员配置不可用，请联系部署人员修复后重试"
      };
    }
    if (
      !uid ||
      !admin ||
      !admin.enabled ||
      admin.account_uid !== ctx.admin.account_uid ||
      admin.role !== ctx.admin.role
    ) {
      return { ok: false, status: 401, code: "AUTH_REQUIRED", message: "需要登录" };
    }
    const security = await getReconciliationSecurityStore();
    if (!security.ok) {
      return {
        ok: false,
        status: 503,
        code: "AUTH_STATE_UNAVAILABLE",
        message: "认证状态暂不可用，请稍后重试或联系部署人员"
      };
    }
    const snapshot = security.value.validateSessionForAuditRead(
      hashSessionJti(ctx.session.jti),
      { now: Date.now(), idleMs: SESSION_IDLE_MS }
    );
    if (!snapshot.ok) {
      return {
        ok: false,
        status: 503,
        code: "AUTH_STATE_UNAVAILABLE",
        message: "认证状态暂不可用，请稍后重试或联系部署人员"
      };
    }
    if (!snapshot.value.valid) {
      return { ok: false, status: 401, code: "AUTH_REQUIRED", message: "需要登录" };
    }
    const session = snapshot.value.session;
    if (session.accountUid !== ctx.session.uid || session.issuedEpoch !== ctx.session.ep) {
      return { ok: false, status: 401, code: "AUTH_REQUIRED", message: "需要登录" };
    }
    return { ok: true };
  }
  if (mode === "open") {
    // 携带失效凭据不得降级为本地身份；清除凭据后可重新发起。
    if (ctx.session === null && hasSessionCookie(request)) {
      return { ok: false, status: 401, code: "AUTH_REQUIRED", message: "需要登录" };
    }
    return { ok: true };
  }
  return { ok: false, status: 401, code: "AUTH_REQUIRED", message: "需要登录" };
}

/**
 * 权限 + meta-audit 前置检查（REQ-0289 R4 顺序：先实时身份/账户，再持久审计）。
 *
 * - 身份/会话/账户失效 → 401；认证状态或配置不可用 → 503 专码；
 * - actor 不可解析 → 401（不猜身份）；
 * - 安全账本不可用 → 503（无法记录 meta-audit，拒绝敏感读取，EA-11 闭环）；
 * - meta-audit 写入失败 → 503（**不静默放行**）。
 */
async function requireAdminAuditRead(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<{ ok: true; actor: ReturnType<typeof trustedActorFromRequest> } | { ok: false }> {
  const authority = await revalidateAuditReadAuthority(request);
  if (!authority.ok) {
    reply.code(authority.status);
    await reply.send({
      ok: false,
      error: { code: authority.code, message: authority.message }
    });
    return { ok: false };
  }

  let actor: ReturnType<typeof trustedActorFromRequest>;
  try {
    actor = trustedActorFromRequest(request);
  } catch {
    reply.code(401);
    await reply.send({
      ok: false,
      error: { code: "AUTH_REQUIRED", message: "需要登录" }
    });
    return { ok: false };
  }

  const security = await getReconciliationSecurityStore();
  if (!security.ok) {
    reply.code(503);
    await reply.send({
      ok: false,
      error: {
        code: "RECONCILIATION_READ_REFUSED",
        message: "无法确认管理员身份或无法记录 meta-audit，拒绝本次对账读取"
      }
    });
    return { ok: false };
  }

  // ★ D-25：meta-audit 的 event_id 必须**跨进程重启唯一**。
  // （原注释保留：request.id 是每进程计数器，重启后会撞唯一约束。）
  const readToken = randomUUID();
  const requestRef = String(request.id ?? "");

  const meta = await security.value.appendEvent({
    eventId: `reconciliation-read-${readToken}`,
    operationId: `audit-reconciliation-read-${readToken}`,
    phase: "result",
    actor: actor.actorId,
    actorType: actor.actorType,
    traceId: requestRef,
    auditEventKind: "audit_management",
    objectHash: sha256Hex(
      stableJson({ url: request.url, actor: actor.actorId, at: requestRef || null })
    ),
    resultSummary: "audit-reconciliation read"
  });
  if (!meta.ok) {
    reply.code(503);
    await reply.send({
      ok: false,
      error: {
        code: "RECONCILIATION_READ_REFUSED",
        message: "无法确认管理员身份或无法记录 meta-audit，拒绝本次对账读取"
      }
    });
    return { ok: false };
  }
  return { ok: true, actor };
}

/**
 * 四子域 completeness 的占位。
 *
 * Spec §3.1 要求「保留旧 complete 与四子域」；四子域的**权威生产者是 P0-1 的 S05
 * summarize**（本页面不重算）。在 S05 接线之前，本页**不宣称完整**：
 * `complete=false` + 明确原因，而不是给出一个看起来已核验的 `true`。
 *
 * ⚠️ 父会话接线点：接入 P0-1 的 S05 summarize 后，用其结果替换本函数。
 */
function emptyCompleteness(reasons: string[]): Completeness {
  const allReasons = [...reasons, "sub_domains_not_evaluated_by_this_view"];
  return {
    complete: false,
    combined_complete: false,
    dataScope: { ok: false, reason: allReasons[0] ?? "not_evaluated" },
    associationQuality: {
      confirmed: 0,
      candidate: 0,
      unassigned: 0,
      conflict: 0,
      legacy_unverified: 0
    },
    clientCoverage: { observed: false, gapWindows: [], unknownReason: "not_evaluated" },
    integrityVerification: { fileHashOk: false, relationCheckOk: false },
    reasons: allReasons
  };
}

function emptyAuditCoverage(): AuditCoverage {
  return {
    version: "not_connected",
    seqUpperBound: 0,
    checks: [],
    allConclusive: false,
    combined: "unknown"
  };
}

export type ReconciliationContextBundle = {
  context: ReconciliationContext;
  coverage: { covered: boolean; reason: string; cursor: number; lag: number };
  /** 整列不可用（不是单行缺值）：诊断模式也要在解释里显式列出。 */
  ledgerSeqUnavailable: boolean;
  dbGeneration: string;
  windowHours: number;
  rules: CursorRuleVersions;
  actorBinding: string | null;
  cursor: {
    /** 仅当本请求携带并通过验签的游标时非空。 */
    payload: CursorPayload | null;
    position: string | null;
  };
};

/**
 * 构造统一对账上下文（E2 + E3 + REQ-0289 R1）。
 *
 * 首屏：捕获 S → 追平投影 → 捕获稳定行上界 B/库代次 → 冻结快照与上下文。
 * 续页：只恢复原游标绑定的 S/B/时间窗/快照/摘要，不新捕获水位或时间；
 * 任何错配/换代/进程重启一律 400 RECONCILIATION_CURSOR_INVALID。
 */
export async function openReconciliationContext(input: {
  filter: ReconciliationFilterInput;
  metricUnit: MetricUnit;
  mode: ReconciliationMode;
  instanceId?: string;
  entry?: CursorEndpoint;
  actor?: ReconciliationActorBinding;
  cursor?: unknown;
  /** R2：可选把投影追平包进许可/预算控制；缺省直接调用 waitUntilProjectionCovers。 */
  catchUp?: (args: {
    store: import("../security/store.js").SecurityStore;
    target: import("better-sqlite3").Database;
    watermarkSeq: number;
    deadlineMs: number;
    signal?: AbortSignal;
  }) => Promise<import("./reconciliation-context.js").ProjectionCoverageResult>;
}): Promise<ReconciliationContextBundle> {
  const entry = input.entry ?? "usage";
  const windowHoursResult = resolveReconciliationWindowHours(input.filter);
  if (!windowHoursResult.ok) {
    const error = new Error(windowHoursResult.code) as Error & { code?: string };
    error.code = windowHoursResult.code;
    throw error;
  }
  const parsedTool = parseToolModeQuery(input.filter.tool, input.filter.toolMode);
  if (!parsedTool.ok) {
    const error = new Error(parsedTool.reason) as Error & { code?: string };
    error.code = "RECONCILIATION_TOOL_MODE_INVALID";
    throw error;
  }
  const windowHours = windowHoursResult.windowHours;
  const filter = normalizeReconciliationFilter(input.filter);
  const instanceId = input.instanceId ?? resolveInstanceId();
  const rules: CursorRuleVersions = {
    classificationVersion: RECONCILIATION_CLASSIFICATION_VERSION,
    derivationVersion: RECONCILIATION_DERIVATION_VERSION,
    attributionRuleVersion: RECONCILIATION_ATTRIBUTION_RULE_VERSION,
    budgetRuleVersion: RECONCILIATION_BUDGET_RULE_VERSION,
    proofVersion: AS_OF_PROOF_VERSION
  };
  const actorBinding = input.actor ? actorBindingDigest(input.actor) : null;

  let payload: CursorPayload | null = null;
  if (input.cursor !== undefined && input.cursor !== null) {
    if (!input.actor || actorBinding === null) throw new InvalidReconciliationCursor();
    payload = unsealCursor(input.cursor);
    if (entry === "closure_v1") {
      // closure_v1 首屏可由 usage 的 closureCursor 启动；后续页只续本端。
      assertCursorBinding(
        payload,
        {
          target: "closure_v1",
          mode: input.mode,
          actor: actorBinding,
          instanceId,
          filter,
          metricUnit: input.metricUnit,
          windowHours
        },
        {
          allowedPurpose: payload.purpose,
          expectedIssuedBy: payload.purpose === "closure_start" ? "usage" : "closure_v1",
          windowHours
        }
      );
    } else {
      if (payload.purpose !== "page") throw new InvalidReconciliationCursor();
      assertCursorBinding(
        payload,
        {
          target: entry,
          mode: input.mode,
          actor: actorBinding,
          instanceId,
          filter,
          metricUnit: input.metricUnit,
          windowHours
        },
        { allowedPurpose: "page", expectedIssuedBy: entry, windowHours }
      );
    }
    assertCursorRules(payload, rules);
  }

  // 续页沿用原时间窗；首屏才以当前时间为右端。
  const timeRange = payload
    ? { ...payload.timeRange }
    : buildReconciliationTimeRange(filter, Date.now(), windowHours);

  const security = await getReconciliationSecurityStore();
  if (!security.ok) {
    const error = new Error("security_store_unavailable") as Error & { code?: string };
    error.code = "RECONCILIATION_SECURITY_STORE_UNAVAILABLE";
    throw error;
  }
  const watermark = captureLedgerWatermarkSeq(security.value);
  if (!watermark.ok) {
    const error = new Error(watermark.reason) as Error & { code?: string };
    error.code = "RECONCILIATION_SECURITY_STORE_UNAVAILABLE";
    throw error;
  }
  if (payload && watermark.watermarkSeq < payload.watermarkSeq) {
    // 账本上界回退（恢复/重置）无法还原原上下文。
    throw new InvalidReconciliationCursor();
  }
  const watermarkSeq = payload ? payload.watermarkSeq : watermark.watermarkSeq;

  const database = await getAuditDb();
  const dbGeneration = await dbGenerationOf(database);
  if (payload && payload.dbGeneration !== dbGeneration) throw new InvalidReconciliationCursor();

  const coverageArgs = {
    store: security.value,
    target: database,
    watermarkSeq,
    deadlineMs: RECONCILIATION_PROJECTION_DEADLINE_MS
  };
  const coverage = input.catchUp
    ? await input.catchUp(coverageArgs)
    : await waitUntilProjectionCovers(coverageArgs);

  const reasons: string[] = [];
  if (!coverage.covered) reasons.push(`projection_not_covered:${coverage.reason}`);
  if (input.mode === "complete" && !coverage.covered) {
    const error = new Error("projection_not_covered") as ReconciliationErrorWithCompleteness;
    error.code = "RECONCILIATION_PROJECTION_NOT_COVERED";
    throw attachCompleteness(error, {
      watermarkSeq,
      metricUnit: input.metricUnit,
      timeRange,
      filter,
      projectionCoverage: { covered: coverage.covered, reason: coverage.reason }
    });
  }

  // R1.1 ①：稳定行上界 B 必须能证明单调（AUTOINCREMENT + sqlite_sequence）。
  const currentBound = captureAccessLogRowBound(database);
  if (!currentBound.ok) {
    // 续页遇到序号重置/回灌/单调性不再可证：旧链禁止继续（400），不发新链（500）。
    if (payload) throw new InvalidReconciliationCursor();
    const error = new Error(currentBound.reason) as Error & { code?: string };
    error.code = "RECONCILIATION_READ_FAILED";
    throw error;
  }
  if (payload && currentBound.rowBound < payload.rowBoundAccessLogId) {
    // 序号被重置/回灌：无法继续原链。
    throw new InvalidReconciliationCursor();
  }
  const rowBound = payload ? payload.rowBoundAccessLogId : currentBound.rowBound;

  const snapshot = withFrozenAuditSnapshot(database, () => {
    const info = probeColumns(database, "access_log");
    if (!info.has("id")) return { rowBound, matchedRowCount: 0, hasLedgerSeq: false };
    const hasLedgerSeq = info.has("ledger_seq");
    // R2：许可外不预跑 COUNT/大查询。快照标识由实例、筛选、S 与冻结行上界 B
    // 决定，不依赖全表计数（集合成员变化由续页稳定摘要判定）。
    return { rowBound, matchedRowCount: 0, hasLedgerSeq };
  });

  if (!snapshot.hasLedgerSeq) reasons.push("ledger_seq_column_unavailable");
  if (input.mode === "complete" && !snapshot.hasLedgerSeq) {
    const error = new Error("ledger_seq_column_unavailable") as ReconciliationErrorWithCompleteness;
    error.code = "RECONCILIATION_LEDGER_SEQ_UNAVAILABLE";
    throw attachCompleteness(error, {
      watermarkSeq,
      metricUnit: input.metricUnit,
      timeRange,
      filter,
      projectionCoverage: { covered: coverage.covered, reason: coverage.reason },
      ledgerSeqUnavailable: true
    });
  }

  const completeness = emptyCompleteness(reasons);
  completeness.dataScope = {
    ok: coverage.covered && snapshot.hasLedgerSeq,
    reason: coverage.covered && snapshot.hasLedgerSeq
      ? null
      : !snapshot.hasLedgerSeq
        ? "ledger_seq_column_unavailable"
        : `projection_not_covered:${coverage.reason}`
  };
  const computedSnapshotId = computeReconciliationSnapshotId({
    watermarkSeq,
    filter,
    rowBoundAccessLogId: snapshot.rowBound,
    matchedRowCount: snapshot.matchedRowCount
  });
  const contextInput = {
    instanceId,
    filter,
    timeRange,
    watermarkSeq,
    // 续页保留首屏快照标识；成员变化由稳定摘要判定。
    snapshotId: payload ? payload.snapshotId : computedSnapshotId,
    rowBoundAccessLogId: snapshot.rowBound,
    metricUnit: input.metricUnit,
    completeness
  };
  const preliminary = createReconciliationContext({
    ...contextInput,
    auditCoverage: emptyAuditCoverage()
  });
  // D-26: use the configured P0-1 S05 port even before an inquiry scopes the
  // units. Only projection catch-up has context-level independent evidence;
  // the other checks are deliberately reported as unknown by the adapter.
  const auditCoverage = getReconciliationPorts().auditCoverage.summarizeCoverage(preliminary, {
    units: []
  });
  const context = createReconciliationContext({ ...contextInput, auditCoverage });

  return {
    context,
    coverage: {
      covered: coverage.covered,
      reason: coverage.reason,
      cursor: coverage.cursor,
      lag: coverage.lag
    },
    ledgerSeqUnavailable: !snapshot.hasLedgerSeq,
    dbGeneration,
    windowHours,
    rules,
    actorBinding,
    cursor: {
      payload,
      position: payload?.position ?? null
    }
  };
}

/** 续页重建后摘要不一致：无法归因时保守记基础事实缺失（R1.1 ⑤）。 */
function scopeDigestMismatchProof(proof: AsOfSProof): AsOfSProof {
  const missingSets: Record<string, string[]> = {};
  for (const key of Object.keys(proof.missingSets)) {
    missingSets[key] = [...(proof.missingSets[key] ?? [])];
  }
  missingSets.baseFacts = [...(missingSets.baseFacts ?? []), "scope_digest_changed"];
  for (const key of Object.keys(missingSets)) {
    if (key !== "baseFacts") missingSets[key] = missingSets[key] ?? [];
  }
  const dimensions = proof.dimensions.map((dimension) => {
    if (dimension.id !== "baseFacts") return dimension;
    return {
      ...dimension,
      ok: false,
      reason: dimension.reason ?? "scope_digest_changed",
      missingCount: dimension.missingCount + 1
    };
  });
  return {
    ...proof,
    ok: false,
    dimensions,
    missingSets,
    missingTotal: proof.missingTotal + 1
  };
}

function sealForBundle(
  bundle: ReconciliationContextBundle,
  input: {
    issuedBy: CursorEndpoint;
    target: CursorEndpoint;
    purpose: "page" | "closure_start";
    mode: ReconciliationMode;
    position: string | null;
    scopeDigest: string;
  }
): string {
  if (!bundle.actorBinding) throw new InvalidReconciliationCursor();
  return sealCursor({
    instanceId: bundle.context.instanceId,
    issuedBy: input.issuedBy,
    target: input.target,
    purpose: input.purpose,
    mode: input.mode,
    actor: bundle.actorBinding,
    filter: bundle.context.filter,
    timeRange: bundle.context.timeRange,
    metricUnit: bundle.context.metricUnit,
    windowHours: bundle.windowHours,
    watermarkSeq: bundle.context.watermarkSeq,
    rowBoundAccessLogId: bundle.context.rowBoundAccessLogId,
    dbGeneration: bundle.dbGeneration,
    snapshotId: bundle.context.snapshotId,
    rules: bundle.rules,
    scopeDigest: input.scopeDigest,
    position: input.position,
    issuedAt: Date.now()
  });
}

function resolveInstanceId(): string {
  return process.env.LUCY_AGENT_AUDIT_INSTANCE_ID ?? "lucy-default";
}

/**
 * 把配置里的 Token 哈希规范成与运行时**完全一致**的形态（身份归一，不做明文比较）。
 */
export function canonicalConfiguredHash(raw: unknown): string | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    return trimmed.toLowerCase().startsWith("sha256:") ? trimmed : `sha256:${trimmed}`;
  }
  if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (key.toLowerCase() !== "sha256") continue;
      if (typeof value === "string" || typeof value === "number") {
        return `sha256:${String(value).trim()}`;
      }
    }
  }
  return null;
}

/**
 * 读取当前配置快照（access.yaml）。
 *
 * 配置读不到时**不补造**：返回空快照并把差异集合标为不可观测。
 */
async function readConfiguredTokenSnapshot(): Promise<ConfiguredTokenSnapshot> {
  const capturedAt = new Date().toISOString();
  try {
    const { readAccessYaml } = await import("./access-config.js");
    const { resolveProjectRoot } = await import("../project.js");
    const root = await resolveProjectRoot();
    const file = await readAccessYaml(root);
    const tokens: ConfiguredTokenIdentity[] = [];
    for (const user of file.config.users ?? []) {
      const enabled = user.enabled !== false;
      for (const token of user.tokens ?? []) {
        const canonical = canonicalConfiguredHash(token.hash);
        if (!canonical) continue;
        tokens.push({
          identity: canonical.slice(0, 19),
          identityKind: "hash_prefix",
          userId: user.id,
          label: token.label ?? null,
          enabled,
          expired: isExpired(token.expires_at ?? null),
          createdAt: token.created ?? null
        });
      }
    }
    const prefixes = new Map<string, number>();
    for (const token of tokens) {
      prefixes.set(token.identity, (prefixes.get(token.identity) ?? 0) + 1);
    }
    const identityAmbiguity = [...prefixes.values()].some((count) => count > 1);
    return {
      capturedAt,
      configVersion: file.version,
      tokens,
      identityAmbiguity,
      available: true
    };
  } catch (error) {
    // 配置读不到 ≠ 配置了 0 个 Token。
    // 返回**空**快照并标记不可观测；消费方必须据此把计数显示为「不可观测」，
    // 而不是 0（Spec §2.4／§2.6：空值、0 与未知不得混用）。
    return {
      capturedAt,
      configVersion: null,
      tokens: [],
      identityAmbiguity: false,
      available: false,
      unavailableReason:
        error instanceof Error ? `${error.name}: ${error.message}` : "configuration_unreadable"
    };
  }
}

function isExpired(expiresAt: string | null): boolean {
  if (!expiresAt) return false;
  const parsed = Date.parse(expiresAt);
  if (Number.isNaN(parsed)) return false;
  return parsed < Date.now();
}

type ClosureExportRequest = FastifyRequest<{
  Querystring: ReconciliationFilterInput & {
    mode?: string;
    limit?: string;
    cursor?: string;
    pack?: string;
  };
}>;

/**
 * REQ-0289 — closure evidence pack. Builds the four-dimension summary and the
 * current paged detail from the same frozen as-of-S scope rows as usage/export;
 * pagination only limits the detail page, while summaries always cover the
 * full matched set and disclose page progress through completenessExplanation.
 *
 * v0.6 R1: 续页恢复游标绑定的 S/B/时间窗/快照，重建原集合并核对稳定摘要；
 * 摘要变化不拼接（正式 409 / 诊断披露缺口并不续发）。
 */
function buildClosureExportData(input: {
  request: ClosureExportRequest;
  mode: ReconciliationMode;
  bundle: ReconciliationContextBundle;
  result: Extract<ReconciliationWorkerJobResult, { kind: "closure_v1" }>;
}): { ok: true; data: Record<string, unknown> } {
  const { request, mode, bundle, result } = input;
  const limit = boundedLimit(request.query.limit);
  const rawCursor = request.query.cursor ?? null;
  if (result.cursorInvalid) throw new InvalidReconciliationCursor();

  const effectiveProof = result.digestMatches
    ? result.asOfProof
    : scopeDigestMismatchProof(result.asOfProof);
  if (!effectiveProof.ok && mode === "complete") {
    throw asOfSUnprovableError(bundle.context, bundle.coverage, effectiveProof);
  }
  const nextCursor =
    result.digestMatches && result.slice.nextPosition
      ? sealForBundle(bundle, {
          issuedBy: "closure_v1",
          target: "closure_v1",
          purpose: "page",
          mode,
          position: result.slice.nextPosition,
          scopeDigest: result.scopeDigest
        })
      : null;
  const pageInfo: ClosurePageInfo = {
    limit,
    cursor: rawCursor,
    nextCursor,
    returned: result.slice.returned,
    totalMatched: result.slice.totalMatched,
    complete: result.digestMatches ? result.slice.complete : false
  };
  const completenessExplanation = buildCompletenessExplanation({
    mode,
    context: bundle.context,
    projectionCoverage: bundle.coverage,
    ledgerSeqUnavailable: bundle.ledgerSeqUnavailable,
    asOfProof: effectiveProof,
    page: {
      returned: pageInfo.returned,
      totalMatched: pageInfo.totalMatched,
      nextCursor: pageInfo.nextCursor,
      complete: pageInfo.complete
    }
  });
  logReconciliationCompleteness(request, "export_closure_v1", completenessExplanation);
  const files = result.files;
  const manifest = buildClosureManifest({
    context: bundle.context,
    files,
    exclusions: [
      {
        id: "inquiry_level_csv_not_in_closure_pack",
        detail: "closure_v1 仅输出四维证据包；既有五类 CSV 请使用不带 pack 的 export"
      }
    ],
    page: pageInfo,
    completenessExplanation
  });
  const dimensions = Object.fromEntries(
    CLOSURE_DIMENSIONS.map((dimension) => [
      dimension,
      {
        summary: result.summary.filter((row) => row.dimension === dimension),
        detail: result.detail.filter((row) => row.dimension === dimension)
      }
    ])
  );
  return {
    ok: true,
    data: {
      reconciliationContext: bundle.context,
      projectionCoverage: bundle.coverage,
      asOfProof: effectiveProof,
      diagnosticIncomplete: effectiveProof.ok ? null : buildDiagnosticIncomplete(effectiveProof),
      completenessExplanation,
      page: pageInfo,
      closure: {
        pack: "closure_v1",
        completenessExplanation,
        page: pageInfo,
        dimensions
      },
      files: files.map((file) => ({
        name: file.name,
        rowCount: file.rowCount,
        sha256: file.sha256,
        csv: file.csv
      })),
      manifest
    }
  };
}

function actorPermitIdentity(actor: {
  accountUid: string | null;
  actorId: string;
  authMode: string;
}): string {
  return actor.accountUid
    ? `account:${actor.accountUid}`
    : `actor:${actor.authMode}:${actor.actorId}`;
}

function makeRequestAbortSignal(reply: FastifyReply): {
  signal: AbortSignal;
  dispose: () => void;
} {
  const controller = new AbortController();
  const onClose = () => {
    if (!reply.raw.writableFinished) controller.abort();
  };
  if (reply.raw.destroyed || (reply.raw.closed && !reply.raw.writableFinished)) {
    controller.abort();
  } else {
    reply.raw.on("close", onClose);
  }
  return {
    signal: controller.signal,
    dispose: () => reply.raw.off("close", onClose)
  };
}

/**
 * R2/F13 — 在单次 `audit_export` 许可内打开上下文并追平投影。
 *
 * 使用同一单调硬截止与取消信号，受控追平由主进程原写路径分批完成。
 */
function projectionCatchUpFor(
  control: ReconciliationPagePrepareControl
): NonNullable<Parameters<typeof openReconciliationContext>[0]["catchUp"]> {
  return async (args) => {
    const coverage = await waitUntilProjectionCovers({
      ...args,
      deadlineMs: Math.min(args.deadlineMs, control.remainingWorkMs()),
      signal: control.signal
    });
    if (control.signal.aborted) {
      throw new ReconciliationControlError(499, "HEAVY_WORK_ABORTED", "请求已取消，请重试。");
    }
    if (control.remainingMs() <= 0) {
      throw new ReconciliationExecutionTimeoutError();
    }
    return coverage;
  };
}

function turnNotFoundError(): Error & { code: string } {
  return Object.assign(new Error("turn not found"), { code: "TURN_NOT_FOUND" });
}

function sendReconciliationFailure(
  request: FastifyRequest,
  reply: FastifyReply,
  error: unknown,
  mode: ReconciliationMode,
  verb: "读取" | "导出",
  fallbackCode: "RECONCILIATION_READ_FAILED" | "RECONCILIATION_EXPORT_FAILED"
): unknown {
  if (error instanceof ReconciliationControlError) {
    if (error.statusCode === 499) {
      // 禁止对外输出 HTTP 499 JSON。客户端断连直接结束不写响应体；
      // 内部取消按首次终因锁定的对外终态输出（客户端层已映射为对应状态码）。
      if (
        reply.raw.destroyed ||
        reply.raw.closed ||
        reply.raw.writableEnded ||
        reply.sent
      ) {
        return undefined;
      }
      const locked = error.lockedTerminal;
      if (!locked) return undefined;
      reply.code(locked.statusCode);
      if (locked.retryAfterSeconds) reply.header("Retry-After", String(locked.retryAfterSeconds));
      return {
        ok: false,
        error: {
          code: locked.code,
          message: locked.message,
          ...(locked.detail ? { detail: locked.detail } : {})
        }
      };
    }
    reply.code(error.statusCode);
    if (error.retryAfterSeconds) reply.header("Retry-After", String(error.retryAfterSeconds));
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.detail ? { detail: error.detail } : {})
      }
    };
  }
  if (
    error instanceof ReconciliationExecutionTimeoutError ||
    error instanceof ReconciliationResourceLimitError ||
    error instanceof ReconciliationWorkerReadError
  ) {
    reply.code(error.statusCode);
    return { ok: false, error: { code: error.code, message: error.message } };
  }
  const code = (error as { code?: string } | null)?.code;
  if (error instanceof InvalidReconciliationCursor || code === "RECONCILIATION_CURSOR_INVALID") {
    reply.code(400);
    return {
      ok: false,
      error: {
        code: "RECONCILIATION_CURSOR_INVALID",
        message: "对账游标无效、已失效或与请求不匹配，请从第一页重新读取"
      }
    };
  }
  const completenessDetail = reconciliationErrorDetail(error, mode);
  if (completenessDetail) {
    logReconciliationCompleteness(request, "error", completenessDetail.completenessExplanation);
  }
  if (code === "RECONCILIATION_PROJECTION_NOT_COVERED") {
    reply.code(409);
    return {
      ok: false,
      error: {
        code,
        message: `投影未追平账本上界 S，正式对账${verb}失败（不静默换用较新数据）`,
        ...(completenessDetail ? { detail: completenessDetail } : {})
      }
    };
  }
  if (code === "RECONCILIATION_LEDGER_SEQ_UNAVAILABLE") {
    reply.code(409);
    return {
      ok: false,
      error: {
        code,
        message: "审计行缺少账本序号，无法证明对账范围完整",
        ...(completenessDetail ? { detail: completenessDetail } : {})
      }
    };
  }
  if (code === "RECONCILIATION_AS_OF_S_UNPROVABLE") {
    reply.code(409);
    return {
      ok: false,
      error: {
        code,
        message: "无法证明基础事实、归属修订、关联与聚合可按账本上界 S 精确重建，正式对账读取失败",
        ...(completenessDetail ? { detail: completenessDetail } : {})
      }
    };
  }
  if (code === "RECONCILIATION_WINDOW_HOURS_INVALID") {
    reply.code(400);
    return {
      ok: false,
      error: { code, message: "时间窗口只接受 24、168 或 720 小时" }
    };
  }
  if (code === "RECONCILIATION_TOOL_MODE_INVALID") {
    reply.code(400);
    return {
      ok: false,
      error: { code, message: "工具筛选模式无效或与缺少 tool 冲突" }
    };
  }
  if (code === "TURN_NOT_FOUND") {
    reply.code(404);
    return { ok: false, error: { code: "TURN_NOT_FOUND" } };
  }
  if (code === "RECONCILIATION_SECURITY_STORE_UNAVAILABLE") {
    reply.code(503);
    return { ok: false, error: { code, message: "安全账本不可用，无法确定账本上界" } };
  }
  reply.code(500);
  return { ok: false, error: { code: fallbackCode } };
}

export function registerAuditReconciliationRoutes(app: FastifyInstance): void {
  // ── ① 问询详情 ────────────────────────────────────────────────────────────
  app.get<{
    Params: { turnId: string };
    Querystring: { mode?: string; cursor?: string };
  }>("/api/admin/audit/reconciliation/inquiries/:turnId", async (request, reply) => {
    const guard = await requireAdminAuditRead(request, reply);
    if (!guard.ok) return;

    const mode = readMode(request.query.mode);
    try {
      const requestedTurnId = request.params.turnId?.trim();
      if (!requestedTurnId) {
        reply.code(400);
        return { ok: false, error: { code: "TURN_ID_REQUIRED" } };
      }
      if ((request.query as { cursor?: unknown }).cursor !== undefined) {
        // 问询详情没有分页游标合同；混传游标按 R1.4 拒绝。
        throw new InvalidReconciliationCursor();
      }
      let bundle: ReconciliationContextBundle | undefined;
      const abort = makeRequestAbortSignal(reply);
      let result: ReconciliationWorkerJobResult;
      try {
        result = await runReconciliationPageJob({
          identity: actorPermitIdentity(guard.actor),
          signal: abort.signal,
          revalidate: () => revalidateAuditReadAuthority(request),
          prepare: async (control) => {
            const database = await getAuditDb();
            let turnId = requestedTurnId;
            // 数值问询序号解析移入许可内，避免许可外异步/写库操作。
            if (/^\d+$/.test(requestedTurnId)) {
              const resolved = resolveTurnCorrelationKey(database, requestedTurnId);
              if (!resolved) throw turnNotFoundError();
              turnId = resolved;
            }
            bundle = await openReconciliationContext({
              filter: { turnId },
              metricUnit: "tool_call",
              mode,
              entry: "inquiries",
              actor: guard.actor,
              catchUp: projectionCatchUpFor(control)
            });
            return {
              job: { kind: "inquiries", context: bundle.context, turnId },
              database,
              expectedDbGeneration: bundle.dbGeneration
            };
          }
        });
      } finally {
        abort.dispose();
      }
      if (result.kind !== "inquiries") {
        throw new ReconciliationWorkerReadError("对账 Worker 返回任务类型不匹配");
      }
      if (!bundle) throw new ReconciliationWorkerReadError("对账上下文缺失");
      const detail = result.inquiry;
      // F-02：精确 as-of S 证明（范围 = 该问询读到的同一批行）。
      const asOfProof = result.asOfProof;
      if (!asOfProof.ok && mode === "complete") {
        throw asOfSUnprovableError(bundle.context, bundle.coverage, asOfProof);
      }
      const completenessExplanation = buildCompletenessExplanation({
        mode,
        context: bundle.context,
        projectionCoverage: bundle.coverage,
        ledgerSeqUnavailable: bundle.ledgerSeqUnavailable,
        asOfProof
      });
      logReconciliationCompleteness(request, "inquiries", completenessExplanation);
      return {
        ok: true,
        data: {
          reconciliationContext: bundle.context,
          projectionCoverage: bundle.coverage,
          asOfProof,
          diagnosticIncomplete: asOfProof.ok ? null : buildDiagnosticIncomplete(asOfProof),
          completenessExplanation,
          inquiry: detail
        }
      };
    } catch (error) {
      return sendReconciliationFailure(request, reply, error, mode, "读取", "RECONCILIATION_READ_FAILED");
    }
  });

  // ── ② 使用概况（Token 对账 + 完整表排行 + 差异集合） ─────────────────────
  app.get<{
    Querystring: ReconciliationFilterInput & { mode?: string; limit?: string; cursor?: string };
  }>("/api/admin/audit/reconciliation/usage", async (request, reply) => {
    const guard = await requireAdminAuditRead(request, reply);
    if (!guard.ok) return;

    const mode = readMode(request.query.mode);
    try {
      let bundle: ReconciliationContextBundle | undefined;
      const abort = makeRequestAbortSignal(reply);
      let result: ReconciliationWorkerJobResult;
      try {
        result = await runReconciliationPageJob({
          identity: actorPermitIdentity(guard.actor),
          signal: abort.signal,
          revalidate: () => revalidateAuditReadAuthority(request),
          prepare: async (control) => {
            const database = await getAuditDb();
            bundle = await openReconciliationContext({
              filter: request.query,
              metricUnit: "tool_call",
              mode,
              entry: "usage",
              actor: guard.actor,
              cursor: (request.query as { cursor?: unknown }).cursor,
              catchUp: projectionCatchUpFor(control)
            });
            const configured = await readConfiguredTokenSnapshot();
            return {
              job: {
                kind: "usage",
                context: bundle.context,
                configured,
                limit: boundedLimit(request.query.limit),
                position: bundle.cursor.position,
                expectedScopeDigest: bundle.cursor.payload?.scopeDigest ?? null
              },
              database,
              expectedDbGeneration: bundle.dbGeneration
            };
          }
        });
      } finally {
        abort.dispose();
      }
      if (result.kind !== "usage") {
        throw new ReconciliationWorkerReadError("对账 Worker 返回任务类型不匹配");
      }
      if (!bundle) throw new ReconciliationWorkerReadError("对账上下文缺失");
      if (result.cursorInvalid) throw new InvalidReconciliationCursor();

      // R1.2：续页重建原集合后核对稳定摘要；不符不得拼接（正式 409，诊断披露缺口）。
      const effectiveProof = result.digestMatches
        ? result.asOfProof
        : scopeDigestMismatchProof(result.asOfProof);
      if (!effectiveProof.ok && mode === "complete") {
        throw asOfSUnprovableError(bundle.context, bundle.coverage, effectiveProof);
      }
      const nextCursor =
        result.digestMatches && result.slice.nextPosition
          ? sealForBundle(bundle, {
              issuedBy: "usage",
              target: "usage",
              purpose: "page",
              mode,
              position: result.slice.nextPosition,
              scopeDigest: result.scopeDigest
            })
          : null;
      // R1.3：usage 首屏另给 closureCursor，仅启动同范围同模式的 closure_v1 第 1 页。
      const closureCursor =
        bundle.cursor.payload === null && result.digestMatches
          ? sealForBundle(bundle, {
              issuedBy: "usage",
              target: "closure_v1",
              purpose: "closure_start",
              mode,
              position: null,
              scopeDigest: result.scopeDigest
            })
          : null;
      const pageInfo = {
        nextCursor,
        complete: result.digestMatches ? result.slice.complete : false,
        totalMatched: result.slice.totalMatched,
        returned: result.slice.returned
      };
      const completenessExplanation = buildCompletenessExplanation({
        mode,
        context: bundle.context,
        projectionCoverage: bundle.coverage,
        ledgerSeqUnavailable: bundle.ledgerSeqUnavailable,
        asOfProof: effectiveProof,
        page: pageInfo
      });
      logReconciliationCompleteness(request, "usage", completenessExplanation);

      return {
        ok: true,
        data: {
          reconciliationContext: bundle.context,
          projectionCoverage: bundle.coverage,
          // F-02：as-of S 证明结果（正式模式不可证明时不会走到这里）。
          asOfProof: effectiveProof,
          diagnosticIncomplete: effectiveProof.ok ? null : buildDiagnosticIncomplete(effectiveProof),
          completenessExplanation,
          tokenReconciliation: result.tokenReconciliation,
          // 完整表排行：连接 / Schema / 表三元组，同名不同连接或 Schema 不合并。
          tables: {
            complete: result.tables.complete,
            incomplete: result.tables.incomplete,
            unknownBucket: result.tables.unknownBucket
          },
          calls: {
            items: result.slice.items,
            nextCursor: pageInfo.nextCursor,
            complete: pageInfo.complete,
            totalMatched: pageInfo.totalMatched,
            returned: pageInfo.returned,
            ...(bundle.cursor.payload === null && result.digestMatches ? { closureCursor } : {})
          }
        }
      };
    } catch (error) {
      return sendReconciliationFailure(request, reply, error, mode, "读取", "RECONCILIATION_READ_FAILED");
    }
  });

  // ── ③ CSV / Manifest 导出 ────────────────────────────────────────────────
  app.get<{
    Querystring: ReconciliationFilterInput & { mode?: string; limit?: string; cursor?: string; pack?: string };
  }>("/api/admin/audit/reconciliation/export", async (request, reply) => {
    const guard = await requireAdminAuditRead(request, reply);
    if (!guard.ok) return;

    const mode = readMode(request.query.mode);
    const pack = readExportPack(request.query.pack);
    if (pack === "invalid") {
      reply.code(400);
      return {
        ok: false,
        error: {
          code: "RECONCILIATION_PACK_UNSUPPORTED",
          message: "导出 pack 参数仅支持 closure_v1"
        }
      };
    }
    try {
      let bundle: ReconciliationContextBundle | undefined;
      const abort = makeRequestAbortSignal(reply);
      let result: ReconciliationWorkerJobResult;
      try {
        result = await runReconciliationPageJob({
          identity: actorPermitIdentity(guard.actor),
          signal: abort.signal,
          revalidate: () => revalidateAuditReadAuthority(request),
          prepare: async (control) => {
            const database = await getAuditDb();
            bundle = await openReconciliationContext({
              filter: request.query,
              metricUnit: "tool_call",
              mode,
              entry: pack === "closure_v1" ? "closure_v1" : "export",
              actor: guard.actor,
              cursor: (request.query as { cursor?: unknown }).cursor,
              catchUp: projectionCatchUpFor(control)
            });
            if (pack === "closure_v1") {
              return {
                job: {
                  kind: "closure_v1",
                  context: bundle.context,
                  limit: boundedLimit(request.query.limit),
                  position: bundle.cursor.position,
                  expectedScopeDigest: bundle.cursor.payload?.scopeDigest ?? null
                },
                database,
                expectedDbGeneration: bundle.dbGeneration
              };
            }
            const configured = await readConfiguredTokenSnapshot();
            return {
              job: { kind: "export", context: bundle.context, configured },
              database,
              expectedDbGeneration: bundle.dbGeneration
            };
          }
        });
      } finally {
        abort.dispose();
      }
      if (!bundle) throw new ReconciliationWorkerReadError("对账上下文缺失");
      if (pack === "closure_v1") {
        if (result.kind !== "closure_v1") {
          throw new ReconciliationWorkerReadError("对账 Worker 返回任务类型不匹配");
        }
        const closureData = buildClosureExportData({
          request,
          mode,
          bundle,
          result
        });
        reply.header("Cache-Control", "private, no-store");
        return closureData;
      }
      if (result.kind !== "export") {
        throw new ReconciliationWorkerReadError("对账 Worker 返回任务类型不匹配");
      }
      const built = {
        bundleFiles: result.bundleFiles,
        tokenReconciliation: result.tokenReconciliation,
        asOfProof: result.asOfProof
      };

      // F-02：正式完整导出必须失败关闭；诊断模式显式披露不完整与缺失集合。
      if (!built.asOfProof.ok && mode === "complete") {
        throw asOfSUnprovableError(bundle.context, bundle.coverage, built.asOfProof);
      }
      const completenessExplanation = buildCompletenessExplanation({
        mode,
        context: bundle.context,
        projectionCoverage: bundle.coverage,
        ledgerSeqUnavailable: bundle.ledgerSeqUnavailable,
        asOfProof: built.asOfProof
      });
      logReconciliationCompleteness(request, "export", completenessExplanation);

      reply.header("Cache-Control", "private, no-store");
      return {
        ok: true,
        data: {
          reconciliationContext: bundle.context,
          projectionCoverage: bundle.coverage,
          asOfProof: built.asOfProof,
          diagnosticIncomplete: built.asOfProof.ok ? null : buildDiagnosticIncomplete(built.asOfProof),
          completenessExplanation,
          tokenReconciliation: built.tokenReconciliation,
          files: built.bundleFiles.files.map((file) => ({
            name: file.name,
            rowCount: file.rowCount,
            sha256: file.sha256,
            csv: file.csv
          })),
          manifest: {
            ...built.bundleFiles.manifest,
            completenessExplanation
          }
        }
      };
    } catch (error) {
      return sendReconciliationFailure(request, reply, error, mode, "导出", "RECONCILIATION_EXPORT_FAILED");
    }
  });
}
