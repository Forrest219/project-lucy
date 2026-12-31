/**
 * L25-16 — 通用批量编排（Spec §6.1 / §6.2，R01 / R05 / R08 / R09 / N01 / N03 / F02 / F03 / F05 / F06 / F7-01 / F7-02 / F7-04 / F7-06 / F7-07 / F7-10）。
 *
 * 两段式：preview → commit。**不提供跳过人工复核的直写旁路**（Spec §4.1）。
 *
 * 本模块是 Spec §6.2 伪代码（C0–C7.2）的**唯一实现**；工具差异只体现在
 * {@link OpsToolAdapter} 的三个钩子（算计划 / 执行组 / 撤销组）。
 *
 * ⚠️ 三条不可让步的合同：
 *
 * 1. **认领先于效果（G34）**：本 attempt 的 operation 认领 + operation 审计 + target 认领 +
 *    target 审计在 `audit.sqlite` 的**同一次** `db.transaction()` 里提交；提交前失败返回
 *    `ops_claim_failed`，不留行、不写文件。
 * 2. **结果四分类（Q01）**：判定成败一律读 `result.kind`，**不得**读 `result.ok`。
 *    组回滚**只**由 `kind === "failed"` 触发。
 * 3. **五态聚合唯一（Q02 / F6-01）**：`aggregateOperationState` 只有本模块的
 *    `ops-outcome.ts` 一处实现，重入分派、终结与恢复后聚合三处共用。
 *
 * REQ-0171 T08：逐组权威复核为可选端口（{@link OpsGroupAuthorityRecheck}），
 * 缺省不启用，旧路径不变。两处检查点：C6.1b 写前早拒（编排层不持锁处）＋
 * C6.2 后锁终判（适配器持锁后、首个不可逆效果前，经
 * `OpsGroupContext.recheckAuthorityAfterLock`，hook 被忽略即 fail closed）。
 *
 * REQ-0171 T08 契约守门（C4.9）：显式权威在场时，接受执行的适配器必须声明
 * {@link OPS_AUTHORITY_EXECUTION_CONTRACT}（内部 opt-in 执行契约）；未声明 →
 * 在**任何认领/效果之前**类型化拒绝（{@link OpsAuthorityContractUnsupportedError}，
 * 零认领零效果零回执残留）。已成交同键重放在 C4 早路径返回原回执，pre-admission
 * 语义不变；中断 attempt 的恢复收敛属已受理延续，不被重新守门。
 *
 * REQ-0171 T08 / REQ-0173 T07：数据面运行时 hook（{@link OpsDataPlaneRuntimeHook}）
 * 为可选内部端口，随 plan（buildPlan）／commit（组上下文 OpsGroupContext）透传到
 * 适配器：提供**已验证的当前 AccessConfig**（保留查询守卫证据）与 catalog/semantic
 * 依赖激活回调（经唯一 WAL 写者，由 lead 注入实际激活/完成回调）。hook 显式在场
 * 即禁止 YAML／commitEffectivePolicy 回落；hook 未携依赖激活回调时适配器必须在
 * 首个不可逆写之前 fail closed（{@link opsDataPlaneActivationUnwiredError}，零效果）。
 * pre-effect 接线：hook 另可携 `runGuardedDependencyChange`——适配器在后锁终判
 * 之后、首个外部效果之前，把同一原有「写入＋目录／语义发布流水」作为 effect
 * 移交运行时授权一次（input.files 为最终候选字节的写前精确摘要）；守卫在场即
 * 取代旧 `commitDependency`（绝不回落），拒绝时按 effect 是否已运行分流为
 * 零字节拒绝或转恢复。
 */

import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { ConfigAuditAssetKind } from "../admin/audit.js";
import type { AccessConfig } from "../proxy/identity.js";
import { getOpsToolSpec, type OpsToolSpec } from "./control-plane.js";
import {
  buildDegradedAuthoringResponse,
  candidateDigestOf,
  runDirectAuthoringPreview,
  shouldRunDirectPreviewAuthoring,
  verifyAuthoringPlanBinding,
  type AuthoringAuditRowInput,
  type AuthoringPlanBinding,
  type DirectAuthoringPreviewOutcome,
  type DirectPreviewPlanTarget
} from "./authoring-preview.js";
import { hasAuthorAudit, writeAuthorAudit } from "./authoring-audit.js";
import { assertAuthorManifest } from "./authoring-artifact.js";
import {
  aggregateOperationState,
  Outcome,
  OpsStateCorruptError,
  type OpsOutcome,
  type OpsPersistentState
} from "./ops-outcome.js";
import {
  claimAttemptTransaction,
  OpsClaimConflictError,
  persistTargetProgress,
  setTargetEffectPhase,
  updateAuditById,
  type OpsTargetAuditDescriptor
} from "./ops-audit.js";
import {
  finalizeOperationRow,
  finalizeTargetRow,
  getOpsDatabase,
  loadOperationRow,
  loadPlanRow,
  loadTargetRow,
  newPlanId,
  operationKey,
  opsExecutionId,
  planDigestOf,
  savePlanRow,
  targetKey,
  upsertOperationRow,
  type OpsEffectPhase,
  type OpsOperationRecord,
  type OpsTargetRecord
} from "./ops-idempotency.js";
import { authorizeOpsTargets, type OpsGrant } from "./ops-grants.js";
import { opsDeny, opsOk, OPS_DENIAL_CODES, type OpsEnvelope } from "./ops-envelope.js";
import { recoverPending } from "./ops-recovery.js";

/** 计划有效期（Spec §6.2 preview：30 分钟）。 */
export const OPS_PLAN_TTL_MS = 30 * 60 * 1000;

// ─── 计划模型 ────────────────────────────────────────────────────────────────

export interface OpsPlanTarget {
  /** 目标稳定 id（同一 plan 内唯一）。 */
  id: string;
  /** 所属原子组 id。 */
  groupId: string;
  /** 目标所在连接（连接域授权用）。 */
  connectionId: string;
  /** 工具自定义载荷（各目标的具体变更意图）。 */
  payload: Record<string, unknown>;
  before: unknown;
  after: unknown;
  /** 非空即不可执行；组内任一成员不可执行 → 整组不写。 */
  blockers: string[];
  /** 该目标的写集（共享内容文件）——组身份由**实际写集交集**决定。 */
  writeSet: string[];
  /** target 级审计的落点。 */
  audit: OpsTargetAuditDescriptor;
  /**
   * REQ-0175 — 可选目标级授权元数据（如 Wiki `wikiKey` / ACL `targetRoles`）。
   * 随计划持久化并进入摘要；缺省时既有计划的规范化载荷逐字节不变。
   */
  meta?: Record<string, unknown>;
}

export interface OpsPlanGroup {
  id: string;
  memberIds: string[];
  /** 组内共享的内容文件。 */
  sharedFiles: string[];
}

export interface OpsPlan {
  planId: string;
  toolName: string;
  actor: string;
  delegatedFrom: string | null;
  perTarget: OpsPlanTarget[];
  groups: OpsPlanGroup[];
  blockers: string[];
  createdAt: string;
  expiresAt: string;
  planDigest: string;
  /**
   * REQ-0375 — 可选作者绑定（v2 计划）。缺省时 v1 计划的规范化载荷与摘要逐字节不变。
   */
  authoring?: AuthoringPlanBinding;
}

/**
 * 摘要的**规范化载荷**（N01）。
 *
 * ⚠️ 必须剥掉运行时字段（`state` / `attempt` / `result` / `auditId` / `targetKey`），
 * 否则 commit 阶段加载计划后会算出不同摘要。
 */
export function canonicalPlanPayload(plan: OpsPlan): Record<string, unknown> {
  return {
    toolName: plan.toolName,
    actor: plan.actor,
    delegatedFrom: plan.delegatedFrom,
    blockers: plan.blockers,
    createdAt: plan.createdAt,
    expiresAt: plan.expiresAt,
    groups: plan.groups.map((group) => ({
      id: group.id,
      memberIds: group.memberIds,
      sharedFiles: group.sharedFiles
    })),
    perTarget: plan.perTarget.map((target) => ({
      id: target.id,
      groupId: target.groupId,
      connectionId: target.connectionId,
      payload: target.payload,
      before: target.before,
      after: target.after,
      blockers: target.blockers,
      writeSet: target.writeSet,
      audit: {
        changeType: target.audit.changeType,
        assetKind: target.audit.assetKind,
        targetId: target.audit.targetId,
        filePath: target.audit.filePath
      },
      ...(target.meta === undefined ? {} : { meta: target.meta })
    })),
    // REQ-0375 — v2 绑定仅在存在时纳入摘要；v1 计划（缺省）逐字节不变。
    ...(plan.authoring === undefined ? {} : { authoring: plan.authoring })
  };
}

/** 计划摘要——preview 与 commit **共用**本函数。 */
export function computePlanDigest(plan: OpsPlan): string {
  return planDigestOf(canonicalPlanPayload(plan));
}

// ─── 信封 ────────────────────────────────────────────────────────────────────

export { OPS_DENIAL_CODES, opsDeny, opsOk, type OpsEnvelope } from "./ops-envelope.js";

// ─── 适配器合同 ──────────────────────────────────────────────────────────────

export interface OpsPlanBuildContext {
  grants?: readonly OpsGrant[];
  projectRoot: string;
  actor: string;
  delegatedFrom: string | null;
  request: Record<string, unknown>;
  /**
   * 数据面运行时 hook（可选，见 {@link OpsDataPlaneRuntimeHook}；REQ-0171 T08 / REQ-0173 T07）。
   * 仅当调用方显式注入时存在；计划阶段的保留查询守卫用它替代 YAML `getAccessConfig()`。
   */
  dataPlane?: OpsDataPlaneRuntimeHook;
}

export interface OpsPlanDraft {
  perTarget: OpsPlanTarget[];
  groups: OpsPlanGroup[];
  blockers?: string[];
}

export interface OpsGroupContext {
  projectRoot: string;
  group: OpsPlanGroup;
  members: OpsPlanTarget[];
  actor: string;
  delegatedFrom: string | null;
  /**
   * 本次组执行的身份标识。
   *
   * 适配器用它把组级暂存状态（前像 / 写后摘要）绑定到**具体的一次 attempt**：
   * 同名组的不同 operation、不同 attempt 之间不得互相覆盖；恢复流程也能用同一公式
   * 找回原执行留下的暂存。
   */
  executionId: string;
  /** 记录目标的效果阶段（`none` / `written` / `activated`）——崩溃恢复的依据。 */
  setEffectPhase: (targetId: string, phase: OpsEffectPhase) => void;
  /** 数据面运行时 hook（可选；REQ-0171 T08 / REQ-0173 T07）。仅当调用方显式注入时存在；
   * 拆分运行时按「已验证快照」注入，旧路径缺省且行为逐字节不变。
   * 合同：`currentAccessConfig()` 只读、不取任何锁——可在适配器持锁位置调用；
   * `commitDependency(...)` 由 lead 注入（唯一 WAL 写者＋数据面激活/完成）；显式 hook 在场
   * 即禁止 YAML／`commitEffectivePolicy` 回落，`commitDependency` 缺省时适配器必须在
   * 首个不可逆写之前 fail closed（零效果）；依赖激活只在文件实际改变时发生，捕获必须为
   * 同宿主同持锁窗口的精确字节。
   */
  dataPlane?: OpsDataPlaneRuntimeHook;
  /**
   * REQ-0171 T08 后锁权威复核（仅当本次提交显式携带权威时存在）。
   *
   * 携带权威接受执行的适配器**必须**在自己已取得工作锁／发布窗口之后、
   * 首个不可逆效果之前调用一次：
   * - 放行 → 继续执行；
   * - 拒绝 → 抛出 {@link OpsAuthorityRecheckDeniedError}（此后不得再产生任何效果）；
   * - 一次都不调用 → 编排层按「hook 被忽略」fail closed（组执行视同失败并回滚）。
   *
   * 回调实现只读**当前**权威状态、不取任何 ktx 写锁／publish coordinator——
   * 在适配器已持锁的位置调用无嵌套；回调由编排层绑定本组判定目标，适配器
   * 也不得另传目标。
   */
  recheckAuthorityAfterLock?: () => Promise<OpsAuthorityRecheckDecision>;
}

/**
 * 组执行身份：`operation_key` + attempt + group id。
 *
 * 跨进程可复现（恢复时能算出同一个 id），且不同 operation / 不同 attempt 互不相同。
 */
export { opsExecutionId } from "./ops-idempotency.js";

export interface OpsRollbackResult {
  /** 撤销是否完整完成。false → 该组转 `recovery_required`。 */
  complete: boolean;
  detail?: unknown;
}

export interface OpsGroupVerifyMember {
  id: string;
  state: "succeeded" | "failed" | "unknown";
  detail?: unknown;
}

export interface OpsGroupVerifyResult {
  members: OpsGroupVerifyMember[];
}

export interface OpsToolAdapter {
  toolName: string;
  /** operation 级审计的落点。 */
  operationAudit(): { filePath: string; changeType: string; assetKind: ConfigAuditAssetKind };
  /** 解析请求里的目标列表；非法即抛错（工具层转成拒绝信封）。 */
  parseTargets(request: Record<string, unknown>): unknown[];
  /** 目标稳定 id（幂等键 / 审计 `target_id` / 执行子集）。 */
  targetId(target: unknown): string;
  /** 目标所在连接（逐对象授权判定用）。 */
  connectionId(target: unknown): string;
  /**
   * REQ-0175 — 目标级授权范围（Wiki key / ACL 目标角色）。缺省时既有适配器行为不变。
   */
  targetAuth?(target: unknown): { wikiKey?: string; targetRoles?: readonly string[] };
  /** preview：解析目标、算计划、划分原子组。 */
  buildPlan(ctx: OpsPlanBuildContext): Promise<OpsPlanDraft>;
  /**
   * 组级执行（一次写入 / 一次合并写）。抛错即失败。
   *
   * 可返回一组回执字段（`Record<string, unknown>`）；编排层将其原样记入本次
   * 成功目标的 `result.detail`，供调用方从持久化结果/重放中读取（REQ-0264）。
   */
  executeGroup(ctx: OpsGroupContext): Promise<void | Record<string, unknown>>;
  /** 组级撤销（失败后恢复）。 */
  rollbackGroup(ctx: OpsGroupContext): Promise<OpsRollbackResult>;
  /** 崩溃恢复的核验（可选）。缺省视为不可判定。 */
  verifyGroup?(ctx: OpsGroupContext): Promise<OpsGroupVerifyResult>;
  /** A single-target writer may reconstruct a sanitized terminal receipt after
   * verifying the durable effect, even if the process died before finalization. */
  recoverReceipt?(state: "succeeded" | "failed"): Record<string, unknown>;
  /** release 终态收敛（可选）。W-A 无语义发布，不提供。 */
  resolveActivation?(ctx: { target: OpsPlanTarget; record: unknown }): Promise<"confirmed" | "failed" | "unknown">;
  /**
   * 组终结（可选）——组内全部成员确认成功后调用一次。
   *
   * 用于**延后到组终结才允许执行**的收尾动作（例：版本索引裁剪）。
   * 组失败时**不得**调用——被裁剪的旧版本必须仍可读。
   */
  finalizeGroup?(ctx: OpsGroupContext): Promise<void>;
  /**
   * 组级撤销完成后的清理（可选）——丢弃该组的暂存状态。
   *
   * 撤销完成后**不得**再执行组终结动作（裁剪等），否则被撤销的历史条目对应的
   * 旧版本会被误裁掉。
   */
  discardGroup?(ctx: OpsGroupContext): Promise<void>;
}

// ─── 运行时成员视图 ──────────────────────────────────────────────────────────

export interface MemberRuntime {
  target: OpsPlanTarget;
  targetKey: string;
  state: OpsPersistentState;
  attempt: number | null;
  result: unknown;
  auditId: number | null;
  /** 本次执行看到的效果阶段。非终态收尾必须写它，不能退回认领时的 prior。 */
  effectPhase: OpsEffectPhase;
  prior: OpsTargetRecord | undefined;
}

function runtimeOf(target: OpsPlanTarget, key: string, prior?: OpsTargetRecord): MemberRuntime {
  return {
    target,
    targetKey: key,
    state: prior?.status ?? "pending",
    attempt: prior?.attempt ?? null,
    result: prior?.result ?? null,
    auditId: prior?.auditId ?? null,
    effectPhase: prior?.effectPhase ?? "none",
    prior
  };
}

// ─── preview ─────────────────────────────────────────────────────────────────

export interface OpsPreviewOptions {
  grants?: readonly OpsGrant[];
  adapter: OpsToolAdapter;
  projectRoot: string;
  actor: string;
  delegatedFrom: string | null;
  request: Record<string, unknown>;
  /** 数据面运行时 hook（可选；透传到 buildPlan——守卫的已验证当前配置来源）。 */
  dataPlane?: OpsDataPlaneRuntimeHook;
  now?: () => number;
  /** REQ-0375 — 直接预览作者步骤预算覆盖（仅测试用；缺省 3,000 ms）。 */
  authoringTimeoutMs?: number;
  /** REQ-0375 — 外部取消信号（断连/撤权）；取消后禁止保存新预览计划。 */
  signal?: AbortSignal;
  /** REQ-0375 — 执行审计实例标识（随直接预览审计行落库）。 */
  instance?: string;
  /** REQ-0375 — 当前策略代次（随直接预览审计行落库）。 */
  policyGeneration?: string;
  auditUnavailable?: boolean;
}

function savePreviewPlan(database: Database.Database, plan: OpsPlan): void {
  savePlanRow(database, {
    planId: plan.planId,
    toolName: plan.toolName,
    actor: plan.actor,
    delegatedFrom: plan.delegatedFrom,
    planDigest: plan.planDigest,
    plan: plan as unknown as Record<string, unknown>,
    createdAt: plan.createdAt,
    expiresAt: plan.expiresAt
  });
}

/**
 * REQ-0375 — 新计划行与 `authoring_runs` 同一次 SQLite 事务落盘；任一失败整体回滚
 * （调用方回落 v1 原预览并标不可用）。
 */
function persistPreviewPlanWithAuthorAudits(
  database: Database.Database,
  plan: OpsPlan,
  rows: ReadonlyArray<AuthoringAuditRowInput>
): void {
  const write = database.transaction(() => {
    savePreviewPlan(database, plan);
    for (const row of rows) {
      writeAuthorAudit(database, { ...row, plan_id: plan.planId, plan_schema_version: plan.authoring ? 2 : 1 });
    }
  });
  write();
}

function buildFallbackDegradedAuthoring(
  plan: OpsPlan,
  reason: string,
  perTarget: ReadonlyArray<DirectPreviewPlanTarget>
): Record<string, unknown> {
  return buildDegradedAuthoringResponse(
    {
      request_id: `auth_${randomUUID()}`,
      revision: "unavailable",
      rules_digest: "unavailable",
      plan_id: plan.planId,
      steps: [],
      targets: perTarget.map((target) => ({
        target_id: target.id,
        status: "unavailable",
        candidate_digest: candidateDigestOf(target.payload),
        checks_applied: 0,
        findings_count: 0,
        step_ids: []
      })),
      findings_total: 0,
      findings: []
    },
    reason,
    1
  );
}

function previewCancelled(): OpsEnvelope {
  return opsDeny(
    "ops_request_cancelled",
    { retryable: true },
    "请求已取消，未保存预览计划。"
  );
}

/**
 * preview：算计划 →（四类直接预览）作者复核与 v2 绑定 → 算摘要 → 持久化计划。
 *
 * 返回的 `confirm_digest` 必须由调用方在 commit 时**原样带回**。
 *
 * REQ-0375：作者步骤不可用 / 超时 / 忙或审计写失败时保留原预览（v1 计划）并在
 * `data.authoring` 标明 `unavailable` 与 `degraded:{reason}`，旧客户端无感。
 * 外部取消后直接返回取消信封，禁止保存新计划或审计行。
 */
export async function runOpsPreview(options: OpsPreviewOptions): Promise<OpsEnvelope> {
  if (options.signal?.aborted) return previewCancelled();
  const now = options.now ?? Date.now;
  const draft = await options.adapter.buildPlan({
    projectRoot: options.projectRoot,
    actor: options.actor,
    delegatedFrom: options.delegatedFrom,
    request: options.request,
    ...(options.grants ? { grants: options.grants } : {}),
    ...(options.dataPlane ? { dataPlane: options.dataPlane } : {})
  });
  if (options.signal?.aborted) return previewCancelled();

  const createdAtMs = now();
  const plan: OpsPlan = {
    planId: newPlanId(),
    toolName: options.adapter.toolName,
    actor: options.actor,
    delegatedFrom: options.delegatedFrom,
    perTarget: draft.perTarget,
    groups: draft.groups,
    blockers: draft.blockers ?? [],
    createdAt: new Date(createdAtMs).toISOString(),
    expiresAt: new Date(createdAtMs + OPS_PLAN_TTL_MS).toISOString(),
    planDigest: ""
  };

  const database = await getOpsDatabase();
  if (options.signal?.aborted) return previewCancelled();
  let authoringResponse: Record<string, unknown> | undefined;

  const runAuthoring =
    shouldRunDirectPreviewAuthoring(options.adapter.toolName, options.request) &&
    draft.perTarget.length > 0;

  if (!runAuthoring) {
    plan.planDigest = computePlanDigest(plan);
    savePreviewPlan(database, plan);
  } else {
    let outcome: DirectAuthoringPreviewOutcome | undefined;
    let artifactAvailable = true;
    try {
      await assertAuthorManifest();
    } catch {
      artifactAvailable = false;
    }
    if (options.signal?.aborted) return previewCancelled();

    if (!artifactAvailable || options.auditUnavailable) {
      // 运行期制品故障：直接预览显式降级为 v1，不调用作者执行池。
      plan.planDigest = computePlanDigest(plan);
      savePreviewPlan(database, plan);
      authoringResponse = buildFallbackDegradedAuthoring(
        plan,
        options.auditUnavailable ? "ops_authoring_audit_unavailable" : "ops_authoring_unavailable",
        draft.perTarget
      );
    } else {
      try {
        outcome = await runDirectAuthoringPreview({
          projectRoot: options.projectRoot,
          actor: options.actor,
          delegatedFrom: options.delegatedFrom,
          toolName: options.adapter.toolName,
          planId: plan.planId,
          request: options.request,
          perTarget: draft.perTarget,
          now,
          ...(options.authoringTimeoutMs === undefined
            ? {}
            : { timeoutMs: options.authoringTimeoutMs }),
          ...(options.signal === undefined ? {} : { signal: options.signal }),
          ...(options.instance === undefined ? {} : { instance: options.instance }),
          ...(options.policyGeneration === undefined
            ? {}
            : { policyGeneration: options.policyGeneration })
        });
      } catch {
        outcome = undefined;
      }
      if (options.signal?.aborted) return previewCancelled();

      if (outcome?.ok) {
        const v2Plan: OpsPlan = { ...plan, authoring: outcome.binding };
        v2Plan.planDigest = computePlanDigest(v2Plan);
        try {
          persistPreviewPlanWithAuthorAudits(database, v2Plan, outcome.auditRows);
          plan.authoring = outcome.binding;
          plan.planDigest = v2Plan.planDigest;
          authoringResponse = {
            ...outcome.responseAuthoring,
            plan_id: plan.planId,
            plan_schema_version: 2
          };
        } catch {
          // 审计写失败：回落 v1 原预览，不宣称作者成功。
          plan.planDigest = computePlanDigest(plan);
          savePreviewPlan(database, plan);
          authoringResponse = buildDegradedAuthoringResponse(
            outcome.responseAuthoring,
            "ops_authoring_audit_unavailable",
            1
          );
        }
      } else if (outcome) {
        plan.planDigest = computePlanDigest(plan);
        try {
          persistPreviewPlanWithAuthorAudits(database, plan, outcome.auditRows);
          authoringResponse = {
            ...outcome.responseAuthoring,
            plan_id: plan.planId,
            plan_schema_version: 1,
            status: "unavailable"
          };
        } catch {
          savePreviewPlan(database, plan);
          authoringResponse = buildDegradedAuthoringResponse(
            outcome.responseAuthoring,
            "ops_authoring_audit_unavailable",
            1
          );
        }
      } else {
        // 预期外异常：作者绝不能拖垮原预览。
        plan.planDigest = computePlanDigest(plan);
        savePreviewPlan(database, plan);
        authoringResponse = buildFallbackDegradedAuthoring(
          plan,
          "ops_authoring_unavailable",
          draft.perTarget
        );
      }
    }
  }

  return opsOk({
    mode: "preview",
    plan_id: plan.planId,
    confirm_digest: plan.planDigest,
    expires_at: plan.expiresAt,
    per_target: plan.perTarget.map(publicTarget),
    groups: plan.groups.map((group) => ({
      id: group.id,
      members: group.memberIds,
      shared_files: group.sharedFiles
    })),
    blockers: plan.blockers,
    ...(authoringResponse === undefined ? {} : { authoring: authoringResponse })
  });
}

function planTargetAuthTarget(target: OpsPlanTarget): {
  id: string;
  connectionId: string;
  wikiKey?: string;
  wikiInitialReaders?: string;
  targetRoles?: readonly string[];
} {
  return {
    id: target.id,
    connectionId: target.connectionId,
    ...(typeof target.meta?.wikiInitialReaders === "string" ? { wikiInitialReaders: target.meta.wikiInitialReaders } : {}),
    ...(typeof target.meta?.wikiKey === "string" ? { wikiKey: target.meta.wikiKey } : {}),
    ...(Array.isArray(target.meta?.targetRoles)
      ? { targetRoles: target.meta.targetRoles.filter((role): role is string => typeof role === "string") }
      : {})
  };
}

/**
 * 已有 operation 是否优先走 C4 幂等/恢复，从而豁免 C1.5 的新绑定与制品校验：
 * 已成交重放、已认领未终结恢复、recovery_required 与 pending_activation 状态查询。
 * `failed`（重新认领）与尚未认领的 `pending` 仍需按当前制品核验 v2。
 */
function skipAuthoringVerificationForExistingOperation(
  opRec: OpsOperationRecord | undefined,
  members: readonly MemberRuntime[]
): boolean {
  if (!opRec) return false;
  let opState: OpsPersistentState;
  try {
    opState = aggregateOperationState(
      members.map((member) => ({ state: member.state, attempt: member.attempt }))
    );
  } catch {
    return false;
  }
  if (
    opState === "succeeded" ||
    opState === "recovery_required" ||
    opState === "pending_activation"
  ) {
    return true;
  }
  if (opState === "pending") {
    return members.some((member) => member.state === "pending" && member.attempt !== null);
  }
  return false;
}

function publicTarget(target: OpsPlanTarget): Record<string, unknown> {
  return {
    id: target.id,
    group_id: target.groupId,
    connection_id: target.connectionId,
    before: target.before ?? null,
    after: target.after ?? null,
    blockers: target.blockers,
    write_set: target.writeSet
  };
}

// ─── commit ──────────────────────────────────────────────────────────────────

// ─── 逐组写前权威复核端口（REQ-0171 T08 / REQ-0161 纯 MCP 控制面写前置）─────────

export interface OpsGroupAuthorityRecheckInput {
  /** 本次提交的工具（复核方据此做逐对象完整匹配）。 */
  tool: OpsToolSpec;
  /** 即将执行的组。 */
  group: OpsPlanGroup;
  /** 本组本次 attempt 认领成员的授权判定目标。 */
  targets: ReadonlyArray<{
    id: string;
    connectionId: string;
    wikiKey?: string;
    wikiInitialReaders?: string;
    targetRoles?: readonly string[];
  }>;
}

export type OpsAuthorityRecheckDecision =
  | { ok: true }
  | { ok: false; code: string; retryable: boolean };

/**
 * 逐组权威复核端口（可选；内部类型，不跨 IPC，不含原始 Token）。
 *
 * 合同：
 * - 提供方必须 fail-closed 且**只读当前权威状态**（不得用启动期／陈旧快照代替
 *   当前判定；读不到当前权威 → 按不可用拒绝），不得静默回落到任何既有快照；
 * - 提供方**不得**在复核内取 ktx 写锁／publish coordinator：该端口同时用于
 *   适配器已持锁位置的后锁回调（`OpsGroupContext.recheckAuthorityAfterLock`），
 *   取锁即自等待／锁序倒置；
 * - 复核拒绝按「组未写」收尾：本组成员记 `failed`，不写文件、不触发回滚
 *   （该组尚无效果），幂等回执照常落库，同键重试走新 attempt。
 */
export type OpsGroupAuthorityRecheck = (
  input: OpsGroupAuthorityRecheckInput
) => Promise<OpsAuthorityRecheckDecision>;

/** 复核端口自身异常时的 fail-closed 原因码（与转发层 `unavailable` 同码，客户端按可重试处理）。 */
export const OPS_GROUP_RECHECK_UNAVAILABLE = "ACCESS_CONTROL_WRITER_UNAVAILABLE";

/**
 * 适配器在后锁复核（`recheckAuthorityAfterLock`）返回拒绝时抛出本错误——
 * **只能在任何不可逆效果之前**抛出。编排层据此按「组未写」记 `failed`
 * （`stage = "authority_after_lock"`）并尽力丢弃暂存，**不走回滚**；
 * 若抛出前已有效果被记录（`setEffectPhase` 非 `none`），保守转入恢复分支。
 *
 * `decision` 只允许携带稳定原因码与可重试位（见 {@link OpsAuthorityRecheckDecision}）。
 */
export class OpsAuthorityRecheckDeniedError extends Error {
  readonly decision: Extract<OpsAuthorityRecheckDecision, { ok: false }>;

  constructor(decision: Extract<OpsAuthorityRecheckDecision, { ok: false }>) {
    super(decision.code);
    this.name = "OpsAuthorityRecheckDeniedError";
    this.decision = decision;
  }
}

/**
 * 内部信号：适配器在携带权威的组上从未调用后锁复核（hook 被忽略）。
 * 经既有四分类（`opsOutcome`）走失败/回滚分支——fail closed，不静默放行。
 */
class OpsAuthorityAfterLockIgnoredError extends Error {
  readonly opsOutcome = Outcome.failed("ops_authority_after_lock_unchecked", {
    stage: "authority_after_lock"
  });

  constructor() {
    super("ops_authority_after_lock_unchecked");
    this.name = "OpsAuthorityAfterLockIgnoredError";
  }
}

/**
 * 适配器权威执行契约的**内部 opt-in 标记**（REQ-0171 T08）。
 *
 * 合同：声明本标记的适配器**必须**在自己已取得工作锁／发布窗口之后、首个
 * 不可逆效果之前调用一次 `OpsGroupContext.recheckAuthorityAfterLock()`，并在
 * 复核拒绝时于任何效果之前抛出 {@link OpsAuthorityRecheckDeniedError}。
 * 声明却未兑现回调 → 编排层仍按「hook 被忽略」fail closed（收回效果）。
 *
 * 真实适配器（OpsTables / OpsSource 等）的声明接线归配对任务；本 orchestrator
 * 只认标记、不认类型名——任何第三方适配器以同一标记声明即可。
 */
export const OPS_AUTHORITY_EXECUTION_CONTRACT: unique symbol = Symbol(
  "lucy.ops.authorityExecutionContract.v1"
);

/** 声明了权威执行契约的适配器（见 {@link OPS_AUTHORITY_EXECUTION_CONTRACT}）。 */
export interface OpsAuthorityContractAdapter extends OpsToolAdapter {
  readonly [OPS_AUTHORITY_EXECUTION_CONTRACT]: true;
}

/**
 * 显式权威在场时适配器未声明执行契约 → 收口前的类型化拒绝原因码。
 * 部署/接线级失败，同码不可重试（修好适配器或降回旧路径前重试无益）。
 */
export const OPS_AUTHORITY_CONTRACT_UNSUPPORTED = "ops_authority_contract_unsupported";

/**
 * 类型化失败：显式权威在场而适配器未声明权威执行契约。
 * 只在**任何认领/效果之前**由守门抛出，绝不携带内部路径/摘要/异常细节。
 */
export class OpsAuthorityContractUnsupportedError extends Error {
  readonly code = OPS_AUTHORITY_CONTRACT_UNSUPPORTED;
  readonly toolName: string;

  constructor(toolName: string) {
    super(OPS_AUTHORITY_CONTRACT_UNSUPPORTED);
    this.name = "OpsAuthorityContractUnsupportedError";
    this.toolName = toolName;
  }
}

/**
 * 守门入口（内部）：显式权威在场的 commit 在**任何认领/效果之前**调用一次。
 * 适配器未声明契约 → 抛出 {@link OpsAuthorityContractUnsupportedError}；
 * 已声明 → 收窄为 {@link OpsAuthorityContractAdapter} 返回。
 */
export function requireAuthorityContractAdapter(
  adapter: OpsToolAdapter
): asserts adapter is OpsAuthorityContractAdapter {
  const declared = (adapter as { [OPS_AUTHORITY_EXECUTION_CONTRACT]?: unknown })[
    OPS_AUTHORITY_EXECUTION_CONTRACT
  ];
  if (declared !== true) throw new OpsAuthorityContractUnsupportedError(adapter.toolName);
}

// ─── 数据面运行时 hook（REQ-0171 T08 / REQ-0173 T07；可选内部端口）──────────────────

/**
 * 适配器在持锁窗口内**按实际写入字节**捕获的 catalog/semantic 依赖。
 *
 * - `exact by same host`：`files` 的摘要必须是本进程本次持锁内实际落盘（或写后）
 *   内容的 sha256——同宿主同窗口现算，绝不允许用计划快照／外部重读代替；
 * - `guarded current state`：只在工作锁＋发布窗口持有期间产生并提交（在
 *   `OpsGroupContext` 内调用），提交失败不得回落 YAML／`commitEffectivePolicy`。
 */
export interface OpsCapturedDataPlaneDependency {
  /** 依赖类：`catalog`（KTX 启用表范围换代）／`semantic`（语义层内容换代）。 */
  kind: "catalog" | "semantic";
  /** 本组执行身份（operation_key + attempt + group id）——WAL 侧幂等映射的证据键。 */
  executionId: string;
  /** 本组触碰的连接（原始目标序去重；精确性由 files 承载）。 */
  connections: readonly string[];
  /** 实际改变的文件：规范相对路径＋写后内容 sha256（逐文件）。 */
  files: ReadonlyArray<{ path: string; sha256: string }>;
}

/**
 * narrowing 精确交接（可选）：逐表描述本组被**停用或内容变更**的对象。
 *
 * - KTX catalog 路径：启用范围净缩减（整表替换丢失项＋Schema 移除裁剪项），
 *   `schema`/`table` 按规范化条目的首个 `.` 拆分（与 `removeSchema` 的
 *   `<schema>.` 前缀同口径）；
 * - Source semantic 路径：本组目标变更的表（原样 connectionId/schema/table）。
 */
export interface OpsDataPlaneNarrowingTable {
  connectionId: string;
  schema: string;
  table: string;
}

/**
 * pre-effect 守卫交接输入。
 *
 * 复用 {@link OpsCapturedDataPlaneDependency} 的执行身份、依赖类与连接清单；
 * 差别只在 `files` 的取证时刻——守卫输入的摘要是**已验证的最终候选字节**在锁内、
 * 首个写之前现算（同宿主同持锁窗口；写出的字节即所摘要的字节，提交侧无需重读）。
 */
export interface OpsGuardedDependencyChangeInput extends OpsCapturedDataPlaneDependency {
  /** 被停用／内容变更的精确表清单（可选；无净缩减时省略）。 */
  narrowingTables?: readonly OpsDataPlaneNarrowingTable[];
}

/**
 * 数据面运行时 hook——可选内部端口，不跨 IPC 序列化、不含原始 Token。
 *
 * 背景：拆分运行时里 Ops 适配器仍是「控制面进程内持锁写」，但**权威与依赖激活**
 * 必须由唯一 WAL 写者完成。本 hook 由 lead 的启动接线按「同一份已验证快照」构造
 * 并随 `OpsToolInvocation.dataPlane` 注入；编排层原样透传到 plan（buildPlan）与
 * commit（OpsGroupContext），适配器做两件事：
 * 1. `currentAccessConfig()`：保留查询守卫的**已验证当前**身份证据（替代 YAML
 *    `getAccessConfig()`——hook 在场禁止 YAML 回落）；
 * 2. `commitDependency(...)`：把捕获的 catalog/semantic 依赖经唯一 WAL 写者提交
 *    并完成数据面激活（替代旧 `commitEffectivePolicy()`）。
 */
export interface OpsDataPlaneRuntimeHook {
  /**
   * 已验证的**当前** AccessConfig（保留查询守卫的主体证据）。
   * 只读、不取任何 ktx 写锁／publish coordinator；读不到当前权威 → `null`
   * （守卫按证据不可用安全失败）。
   */
  currentAccessConfig(): Promise<AccessConfig | null>;
  /**
   * 把捕获的依赖经**唯一 WAL 写者**提交并完成数据面激活（lead 注入实际激活/完成
   * 回调）。返回值真 ⇒ 激活已确认；假值／抛错 ⇒ 未确认（适配器按「生效未确认」
   * 转恢复，绝不回落 YAML／`commitEffectivePolicy`）。缺省 ⇒ 接线未完成：显式 hook
   * 在场而本回调不可用 → 适配器必须在**首个不可逆写之前** fail closed（零效果）。
   */
  commitDependency?(dependency: OpsCapturedDataPlaneDependency): Promise<unknown>;
  /**
   * pre-effect 守卫（可选；REQ-0171 T08 / REQ-0173 T07 pre-effect 接线）。
   *
   * 适配器在后锁权威终判之后、**首个外部效果之前**调用一次，把同一原有
   * 「写入＋目录／语义发布流水」作为 `effect` 移交运行时：
   *
   * - `effect` 仍在适配器已持有的工作锁／发布窗口内运行，且只在回调授权后
   *   运行恰好一次；
   * - 回调自身在持锁窗口内执行——**不得**再取 ktx 写锁／publish coordinator
   *   （自等待／锁序倒置）；判定只读当前态，不得静默回落任何快照；
   * - 返回 `true` ⇒ 授权且 `effect` 已运行：依赖换代＋数据面激活由本回调一并
   *   完成（**禁止** `commitDependency`／`commitEffectivePolicy` 回落）；
   * - 返回 `replayed` ⇒ 同一操作的持久回执已确认，本次不执行 effect；
   * - 返回 `false`／抛错：适配器按 effect 是否已运行分流——已运行（有实际
   *   效果）转恢复（{@link opsDataPlaneDependencyUnconfirmedError} 同口径），
   *   未运行（明确无效果）零字节拒绝（{@link opsDataPlaneGuardRejectedError}）；
   * - 返回 `true` 却从未运行 `effect` ⇒ 接线违约——效果缺失，同按零字节拒绝
   *   （绝不虚报目录代次）。
   *
   * 本回调在场 ⇒ 守卫优先：旧 `commitDependency` 通道被取代；本回调缺省 ⇒
   * 旧通道行为逐字节不变。
   */
  runGuardedDependencyChange?(
    input: OpsGuardedDependencyChangeInput,
    effect: () => Promise<void>
  ): Promise<boolean | "replayed">;
}

/** 数据面依赖激活接线缺失的稳定失败码（接线级——接线修好前重试无益）。 */
export const OPS_DATA_PLANE_ACTIVATION_UNWIRED = "ops_data_plane_activation_unwired";
/** 数据面依赖提交后激活未确认的恢复标记（持久化结果的 `detail`，同 `policy_commit_failed` 口径）。 */
export const OPS_DATA_PLANE_DEPENDENCY_UNCONFIRMED = "data_plane_dependency_unconfirmed";
/** pre-effect 守卫拒绝的稳定失败码（回调 false／抛错／违约未运行 effect，且明确零实际效果）。 */
export const OPS_DATA_PLANE_GUARD_REJECTED = "ops_data_plane_guard_rejected";

/**
 * 显式数据面 hook 在场但未携依赖激活/完成回调 → 类型化失败（只能用于**首个不可逆
 * 效果之前**）。经既有四分类走失败/撤销分支；编排结果对外仍是组级失败，零效果。
 */
export function opsDataPlaneActivationUnwiredError(): Error {
  return Object.assign(
    new Error(
      `${OPS_DATA_PLANE_ACTIVATION_UNWIRED}：显式数据面 hook 未携依赖激活/完成回调，已在首个不可逆效果之前拒绝`
    ),
    {
      code: OPS_DATA_PLANE_ACTIVATION_UNWIRED,
      opsOutcome: Outcome.failed(OPS_DATA_PLANE_ACTIVATION_UNWIRED, {
        stage: "data_plane_activation_wiring",
        // 组回滚包装（`ops_group_rolled_back.original_failure`）只保留 outcome.detail——
        // 稳定码必须跟随 detail，避免在持久化结果里丢失（与守卫 `next_action` 同做法）。
        detail: { code: OPS_DATA_PLANE_ACTIVATION_UNWIRED }
      })
    }
  );
}

/** 数据面依赖激活未确认（写已生效但经 hook 的 WAL 提交/激活未确认）→ 转恢复。 */
export function opsDataPlaneDependencyUnconfirmedError(cause?: unknown): Error {
  return Object.assign(
    new Error(
      `${OPS_DATA_PLANE_DEPENDENCY_UNCONFIRMED}：捕获的数据面依赖提交/激活未确认` +
        (cause === undefined ? "" : `（${String(cause)}）`)
    ),
    {
      code: OPS_DATA_PLANE_DEPENDENCY_UNCONFIRMED,
      opsOutcome: Outcome.recoveryRequired({ detail: OPS_DATA_PLANE_DEPENDENCY_UNCONFIRMED })
    }
  );
}

/** Report a rejection before the first external effect using the existing zero-write path. */
export function opsDataPlaneGuardRejectedError(cause?: unknown): Error {
  return Object.assign(new OpsAuthorityRecheckDeniedError({
    ok: false, code: OPS_DATA_PLANE_GUARD_REJECTED, retryable: true
  }), { code: OPS_DATA_PLANE_GUARD_REJECTED, cause });
}

export interface OpsCommitOptions {
  adapter: OpsToolAdapter;
  projectRoot: string;
  actor: string;
  delegatedFrom: string | null;
  idempotencyKey: string;
  planId: string;
  confirmDigest: string;
  /** 本次请求提交的目标 id 集合。 */
  requestTargetIds: string[];
  grants: OpsGrant[];
  tool?: OpsToolSpec;
  /**
   * 逐组写前权威复核（可选）。仅在调用方显式提供时启用；
   * 缺省保持旧路径（仅 C2 计划对象再授权）。
   */
  recheckGroupAuthority?: OpsGroupAuthorityRecheck;
  /**
   * 数据面运行时 hook（可选）。仅当调用方显式提供时透传到
   * {@link OpsGroupContext.dataPlane}；缺省保持旧路径（YAML／`commitEffectivePolicy`
   * 行为逐字节不变）。
   */
  dataPlane?: OpsDataPlaneRuntimeHook;
  now?: () => number;
}

interface CommitRuntime {
  database: Database.Database;
  plan: OpsPlan;
  members: MemberRuntime[];
  opKey: string;
  attempt: number;
  execSet: Set<string>;
  toClaim: MemberRuntime[];
  opAuditId: number | undefined;
  blockedGroups: Set<string>;
}

/**
 * commit —— Spec §6.2 C0–C7.2。
 */
export async function runOpsCommit(options: OpsCommitOptions): Promise<OpsEnvelope> {
  const now = options.now ?? Date.now;
  const adapter = options.adapter;
  const tool = options.tool ?? getOpsToolSpec(adapter.toolName);
  if (!tool) return opsDeny(OPS_DENIAL_CODES.planToolMismatch, undefined, "未登记的控制面工具");

  const database = await getOpsDatabase();
  const opKey = operationKey(options.idempotencyKey, adapter.toolName);

  // ── C0. 先定位已有 operation，再决定是否加载计划 ─────────────────────────
  let opRec: OpsOperationRecord | undefined = loadOperationRow(database, opKey);

  // REQ-0264 F-03 / SC-07 — 已存在幂等键归属于其他 actor 时，先给出
  // `ops_idempotency_actor_mismatch`（而不是用既有 operation 的持久计划做 C1
  // actor 校验误报 `ops_plan_actor_mismatch`）。
  if (opRec && opRec.actor !== options.actor) {
    return opsDeny(OPS_DENIAL_CODES.idempotencyActorMismatch);
  }

  // ── C1. 计划自身校验 ─────────────────────────────────────────────────────
  let plan: OpsPlan;
  if (!opRec) {
    const stored = loadPlanRow(database, options.planId);
    if (!stored) return opsDeny(OPS_DENIAL_CODES.planNotFound);
    if (Date.parse(stored.expiresAt) <= now()) return opsDeny(OPS_DENIAL_CODES.planExpired);
    plan = stored.plan as unknown as OpsPlan;
  } else {
    // 已有 operation：用其**持久化的计划对象**再授权；此分支不检查计划过期。
    plan = opRec.plan as unknown as OpsPlan;
    if (!plan || !Array.isArray(plan.perTarget)) return opsDeny(OPS_DENIAL_CODES.planNotFound);
  }
  if (!Array.isArray(plan.perTarget) || !Array.isArray(plan.groups)) {
    return opsDeny(OPS_DENIAL_CODES.stateCorrupt, undefined, "计划结构损坏");
  }
  if (computePlanDigest(plan) !== plan.planDigest) {
    return opsDeny(OPS_DENIAL_CODES.planDigestMismatch);
  }
  if (plan.actor !== options.actor) return opsDeny(OPS_DENIAL_CODES.planActorMismatch);
  if (plan.toolName !== adapter.toolName) return opsDeny(OPS_DENIAL_CODES.planToolMismatch);
  if (options.confirmDigest !== plan.planDigest) return opsDeny(OPS_DENIAL_CODES.confirmDigestMismatch);
  if (plan.blockers.length > 0) {
    return opsDeny(OPS_DENIAL_CODES.planBlocked, { blockers: plan.blockers });
  }

  // 已有 operation：先核幂等键与计划一致，不得被后续制品/绑定核验绕过。
  if (opRec && opRec.planDigest !== plan.planDigest) {
    return opsDeny(OPS_DENIAL_CODES.idempotencyConflict);
  }

  // 成员视图（持久态 + 运行时）提前构建：用于判断既有 operation 是否豁免
  // 新绑定校验，并供 C3/C4/C5 复用。
  const members: MemberRuntime[] = plan.perTarget.map((target) => {
    const key = targetKey(options.idempotencyKey, plan.toolName, target.id);
    return runtimeOf(target, key, loadTargetRow(database, key));
  });

  // ── C1.5 REQ-0375 v2 计划作者绑定与当前制品实时核验 ────────────────────
  // 位置：幂等重放判定之后、再授权（C2）与认领（C5.1）之前。
  // - 已完成成交的同键重放、已认领未终结恢复、recovery_required /
  //   pending_activation 状态查询优先走 C4 幂等/恢复，不被当前制品与绑定校验阻断；
  // - 失败后重新认领、尚未认领与全新提交必须按当前制品实时复验 v2 绑定；
  // - v1 旧计划（无 authoring）不补造作者痕迹、不新增门禁；
  // - 当前制品缺失/损坏/失配或绑定缺失/失配返回 ops_plan_authoring_missing /
  //   ops_plan_authoring_mismatch（next_action:"re_preview"），不重新生成作者结果。
  const skipAuthoringCheck = skipAuthoringVerificationForExistingOperation(opRec, members);
  if (!skipAuthoringCheck) {
    if (plan.authoring !== undefined) {
      try {
        await assertAuthorManifest();
      } catch {
        return opsDeny(
          "ops_plan_authoring_mismatch",
          { next_action: "re_preview", reason: "authoring_artifact_unavailable" },
          "作者规则制品缺失或已变更，请重新预览并确认。"
        );
      }
    }
    const authoringCheck = verifyAuthoringPlanBinding(
      {
        planId: plan.planId,
        toolName: plan.toolName,
        actor: plan.actor,
        delegatedFrom: plan.delegatedFrom,
        perTarget: plan.perTarget,
        authoring: plan.authoring
      },
      (runId, planId, candidateDigest) => hasAuthorAudit(database, runId, planId, candidateDigest)
    );
    if (!authoringCheck.ok) {
      return opsDeny(
        authoringCheck.code,
        { next_action: "re_preview", reason: authoringCheck.reason },
        "作者绑定缺失或失配，请重新预览并确认。"
      );
    }
  }

  // ── C2. 计划对象再授权 ───────────────────────────────────────────────────
  const reauth = authorizeOpsTargets(
    options.grants,
    tool,
    plan.perTarget.map(planTargetAuthTarget)
  );
  if (!reauth.ok) {
    return opsDeny(
      OPS_DENIAL_CODES.grantUnmatched,
      { target_id: reauth.denied[0]?.targetId, reasons: reauth.denied[0]?.reasons },
      reauth.denied[0]?.reasons.includes("wiki_initial_readers_stale")
        ? "初始读者预设已变化或过期，请保留草稿，联系所有者复核后重新预演。"
        : undefined
    );
  }
  if (plan.perTarget.length === 0) return opsDeny(OPS_DENIAL_CODES.planTargetSetMismatch);

  const planTargetIds = new Set(plan.perTarget.map((target) => target.id));
  for (const id of options.requestTargetIds) {
    if (!planTargetIds.has(id)) return opsDeny(OPS_DENIAL_CODES.planParamTargetMismatch, { target_id: id });
  }

  // ── C3. 执行子集与组完整性【必须在认领之前】 ────────────────────────────
  const execSet = new Set(options.requestTargetIds);
  const priorState = new Map(members.map((member) => [member.target.id, member.state]));
  const touchedGroups = new Set(
    members.filter((member) => execSet.has(member.target.id)).map((member) => member.target.groupId)
  );
  for (const group of plan.groups) {
    if (!touchedGroups.has(group.id)) continue;
    const needed = members
      .filter((member) => member.target.groupId === group.id && priorState.get(member.target.id) !== "succeeded")
      .map((member) => member.target.id);
    if (!needed.every((id) => execSet.has(id))) {
      return opsDeny(OPS_DENIAL_CODES.groupSubsetIncomplete, { group_id: group.id, needed });
    }
  }

  // ── C4. 重入分派（只决定 attempt，不在这里写库） ─────────────────────────
  let attempt: number;
  if (!opRec) {
    attempt = 1;
  } else {
    if (opRec.planDigest !== plan.planDigest) return opsDeny(OPS_DENIAL_CODES.idempotencyConflict);

    let opState: OpsPersistentState;
    try {
      opState = aggregateOperationState(
        members.map((member) => ({ state: member.state, attempt: member.attempt }))
      );
    } catch (err) {
      if (err instanceof OpsStateCorruptError) {
        return opsDeny(OPS_DENIAL_CODES.stateCorrupt, err.detail);
      }
      return opsDeny(OPS_DENIAL_CODES.stateCorrupt, undefined, String(err));
    }
    if (opState === "succeeded") {
      return opsOk({ ...(opRec.result as Record<string, unknown>), replayed: true });
    }
    if (opState === "recovery_required") {
      return opsDeny(OPS_DENIAL_CODES.operationRecoveryRequired);
    }
    if (opState === "pending_activation") {
      return opsDeny(OPS_DENIAL_CODES.operationPendingActivation);
    }
    if (opState !== "pending" && opState !== "failed") {
      return opsDeny(OPS_DENIAL_CODES.stateCorrupt);
    }
    if (opState === "pending") {
      const unfinished = members.filter(
        (member) => member.state === "pending" && member.attempt !== null
      );
      if (unfinished.length > 0) {
        // C4.1 已有 operation 的续跑：恢复**只收敛**已认领未终结的成员。
        return recoverPending({
          adapter,
          projectRoot: options.projectRoot,
          actor: options.actor,
          delegatedFrom: options.delegatedFrom,
          database,
          opKey,
          opRec,
          members,
          execSet: unfinished.map((member) => member.target.id)
        });
      }
    }
    const eligible = new Set(
      members
        .filter(
          (member) =>
            (member.state === "pending" && member.attempt === null) || member.state === "failed"
        )
        .map((member) => member.target.id)
    );
    for (const id of options.requestTargetIds) {
      if (!eligible.has(id)) return opsDeny(OPS_DENIAL_CODES.operationScopeMismatch, { target_id: id });
    }
    attempt = opRec.attempt + 1;
  }

  // ── C4.9 契约守门（REQ-0171 T08）【必须在任何认领/效果之前】 ─────────────
  // 显式权威在场而适配器未声明权威执行契约 → 类型化拒绝：零认领、零执行、零效果、
  // 零回执残留（同键重试仍被拒，修好适配器前重试无益——`retryable: false`）。
  // 时序保证：已成交同键重放已在 C4 早路径返回原回执（pre-admission 语义不变）；
  // 中断 attempt 的恢复收敛已在 C4 内完成，属已受理延续，不被本门重新拦截。
  if (options.recheckGroupAuthority) {
    try {
      requireAuthorityContractAdapter(adapter);
    } catch (err) {
      if (err instanceof OpsAuthorityContractUnsupportedError) {
        return opsDeny(err.code, { retryable: false }, "控制面写适配器尚未接入权威执行契约，写已拒绝且未产生任何效果");
      }
      throw err;
    }
  }

  // ── C5. 逐对象分流：只分类，不写库 ───────────────────────────────────────
  const toClaim: MemberRuntime[] = [];
  for (const member of members) {
    const prior = member.prior;
    if (prior) {
      if (!isPersistentState(prior.status)) {
        return opsDeny(OPS_DENIAL_CODES.stateCorrupt, { target_id: member.target.id });
      }
      member.state = prior.status;
      member.attempt = prior.attempt;
      member.result = prior.result;
      member.auditId = prior.auditId;
      if (prior.status === "succeeded") continue;
      if (prior.status === "recovery_required" || prior.status === "pending_activation") {
        return opsDeny(OPS_DENIAL_CODES.operationRecoveryRequired, { target_id: member.target.id });
      }
      if (prior.status === "failed") {
        // 失败痕迹留在旧 attempt；本次范围内的失败成员进入新 attempt 认领。
        if (execSet.has(member.target.id)) toClaim.push(member);
        continue;
      }
      // prior.status === "pending"
      if (prior.attempt !== null) {
        // 已认领未终结：必须先恢复，不得重跑。
        continue;
      }
      if (!execSet.has(member.target.id)) continue;
      toClaim.push(member);
      continue;
    }
    if (!execSet.has(member.target.id)) {
      member.state = "pending";
      member.attempt = null;
      continue;
    }
    toClaim.push(member);
  }

  // ── C5.1 本 attempt 一次事务提交（G34） ─────────────────────────────────
  const runtime: CommitRuntime = {
    database,
    plan,
    members,
    opKey,
    attempt,
    execSet,
    toClaim,
    opAuditId: undefined,
    blockedGroups: new Set<string>()
  };

  let bound;
  try {
    bound = claimAttemptTransaction(database, {
      operationKey: opKey,
      toolName: adapter.toolName,
      actor: options.actor,
      delegatedFrom: options.delegatedFrom,
      planId: plan.planId,
      planDigest: plan.planDigest,
      attempt,
      execSet: [...execSet],
      groupIds: [...touchedGroups],
      plan: plan as unknown as Record<string, unknown>,
      operationFilePath: adapter.operationAudit().filePath,
      operationChangeType: adapter.operationAudit().changeType,
      operationAssetKind: adapter.operationAudit().assetKind,
      targets: toClaim.map((member) => ({
        targetKey: member.targetKey,
        targetId: member.target.id,
        groupId: member.target.groupId,
        descriptor: member.target.audit,
        before: member.target.before,
        after: member.target.after
      }))
    });
  } catch (err) {
    if (err instanceof OpsClaimConflictError) return opsDeny(OPS_DENIAL_CODES.operationInFlight);
    return opsDeny(OPS_DENIAL_CODES.claimFailed, undefined, String(err));
  }
  runtime.opAuditId = bound.opAuditId;
  for (const member of toClaim) {
    member.auditId = bound.targetAuditIds.get(member.target.id) ?? member.auditId;
    member.state = "pending"; // 持久态
    member.attempt = attempt;
  }

  // ── C6. 组级状态机 ───────────────────────────────────────────────────────
  for (const group of plan.groups) {
    const claimed = toClaim.filter((member) => member.target.groupId === group.id);
    if (claimed.length === 0) continue;

    // C6.1 组级预检：组内任一 claimed 成员不可执行 → 整组不写。
    if (claimed.some((member) => member.target.blockers.length > 0)) {
      for (const member of claimed) {
        member.result = Outcome.failed("ops_group_blocked", { stage: "group" });
        member.state = "failed";
      }
      continue;
    }

    // C6.1b 写前早拒（REQ-0171 T08）：位于适配器锁与发布窗口之外，只做提前拒绝
    // （避免明显已撤权的组白排锁队列）；授权终判在适配器持锁后的
    // `recheckAuthorityAfterLock`（C6.2），那里才闭合 TOCTOU 窗口。
    if (options.recheckGroupAuthority) {
      let recheck: OpsAuthorityRecheckDecision;
      try {
        recheck = await options.recheckGroupAuthority({
          tool,
          group,
          targets: claimed.map((member) => planTargetAuthTarget(member.target))
        });
      } catch {
        // 复核端口自身异常必须 fail-closed，绝不放行写。
        recheck = {
          ok: false,
          code: OPS_GROUP_RECHECK_UNAVAILABLE,
          retryable: true
        };
      }
      if (!recheck.ok) {
        for (const member of claimed) {
          member.result = Outcome.failed(recheck.code, {
            stage: "authority_recheck",
            detail: { retryable: recheck.retryable }
          });
          member.state = "failed";
        }
        continue;
      }
    }

    // C6.2 组级执行 + 撤销 + 核验 + 结论（同一 try 边界）。
    let afterLockRecheckInvoked = false;
    const groupContext: OpsGroupContext = {
      projectRoot: options.projectRoot,
      group,
      members: claimed.map((member) => member.target),
      actor: options.actor,
      delegatedFrom: options.delegatedFrom,
      executionId: opsExecutionId(opKey, attempt, group.id),
      // 数据面 hook（可选）：旧路径缺省 → 适配器保留 YAML／commitEffectivePolicy 旧行为。
      ...(options.dataPlane ? { dataPlane: options.dataPlane } : {}),
      setEffectPhase: (targetId, phase) => {
        const member = claimed.find((item) => item.target.id === targetId);
        if (!member) return;
        member.effectPhase = phase;
        if (member.prior) member.prior.effectPhase = phase;
        setTargetEffectPhase(database, member.targetKey, phase);
      },
      // 后锁权威复核：编排层把本组判定目标绑定进零参回调——适配器不得也无法
      // 另传目标；是否被实际调用会被记录（携带权威却一次未调 → fail closed）。
      ...(options.recheckGroupAuthority
        ? {
            recheckAuthorityAfterLock: async (): Promise<OpsAuthorityRecheckDecision> => {
              afterLockRecheckInvoked = true;
              const recheckPort = options.recheckGroupAuthority;
              if (!recheckPort) {
                return { ok: false, code: OPS_GROUP_RECHECK_UNAVAILABLE, retryable: true };
              }
              try {
                return await recheckPort({
                  tool,
                  group,
                  targets: claimed.map((member) => planTargetAuthTarget(member.target))
                });
              } catch {
                return { ok: false, code: OPS_GROUP_RECHECK_UNAVAILABLE, retryable: true };
              }
            }
          }
        : {})
    };
    try {
      const groupResult = await adapter.executeGroup(groupContext);
      if (options.recheckGroupAuthority && !afterLockRecheckInvoked) {
        // 适配器接受权威执行却从未兑现后锁复核——不依赖「可能被忽略的 hook」，
        // 视同组执行失败，进入既有失败/回滚分支收回效果（fail closed）。
        throw new OpsAuthorityAfterLockIgnoredError();
      }
      const hasGroupResult =
        groupResult !== null &&
        typeof groupResult === "object" &&
        !Array.isArray(groupResult);
      for (const member of claimed) {
        member.result = Outcome.succeeded({
          ...(keepOf(member.result) ?? {}),
          ...(hasGroupResult ? { detail: groupResult } : {})
        });
        member.state = "succeeded";
      }
      // C6.2a 组终结：延后动作（版本索引裁剪等）只在组确认成功后执行一次。
      // 组失败路径不调用——被裁剪的旧版本必须仍可读。
      if (adapter.finalizeGroup) {
        try {
          await adapter.finalizeGroup(groupContext);
        } catch (finalizeErr) {
          // 终结动作失败不改变组的成功结论（写入已生效且已核验），
          // 但必须留痕，不得静默吞掉。
          for (const member of claimed) {
            member.result = Outcome.succeeded({
              ...(keepOf(member.result) ?? {}),
              detail: { finalize_error: String(finalizeErr) }
            });
          }
        }
      }
    } catch (err) {
      if (err instanceof OpsAuthorityAfterLockIgnoredError) {
        // hook 被忽略：效果可能已发生但未获权威终判 → 收回效果，保住稳定原因码。
        let uncheckedRollback: OpsRollbackResult = { complete: true };
        try {
          uncheckedRollback = await adapter.rollbackGroup(groupContext);
        } catch (rollbackErr) {
          uncheckedRollback = { complete: false, detail: String(rollbackErr) };
        }
        if (!uncheckedRollback.complete) {
          runtime.blockedGroups.add(group.id);
          for (const member of claimed) {
            member.result = Outcome.recoveryRequired({
              keep: keepOf(member.result),
              detail: { code: "ops_authority_after_lock_unchecked", rollback: uncheckedRollback }
            });
            member.state = "recovery_required";
          }
          continue;
        }
        if (adapter.discardGroup) {
          try {
            await adapter.discardGroup(groupContext);
          } catch {
            // 清理失败只影响暂存，不改变熔断结论。
          }
        }
        for (const member of claimed) {
          member.result = Outcome.failed("ops_authority_after_lock_unchecked", {
            stage: "authority_after_lock"
          });
          member.state = "failed";
        }
        continue;
      }
      if (err instanceof OpsAuthorityRecheckDeniedError) {
        // 契约内：适配器在任何不可逆效果之前被后锁复核拒绝 → 组未写：
        // 记 failed、尽力丢弃暂存、**不走回滚**（没有需要撤销的效果）。
        if (!claimed.some((member) => member.effectPhase !== "none")) {
          if (adapter.discardGroup) {
            try {
              await adapter.discardGroup(groupContext);
            } catch {
              // 清理失败只影响暂存，不改变拒绝结论。
            }
          }
          for (const member of claimed) {
            member.result = Outcome.failed(err.decision.code, {
              stage: "authority_after_lock",
              detail: { retryable: err.decision.retryable }
            });
            member.state = "failed";
          }
          continue;
        }
        // 契约外：已记录效果后才抛出拒绝 → 无法证明无残留，保守转入恢复分支。
        runtime.blockedGroups.add(group.id);
        for (const member of claimed) {
          member.result = Outcome.recoveryRequired({
            keep: keepOf(member.result),
            detail: { code: err.decision.code, stage: "authority_after_lock" }
          });
          member.state = "recovery_required";
        }
        continue;
      }
      const outcome = outcomeOfError(err);
      if (outcome.kind === "failed") {
        // 明确失败且确认无残留效果 → 组级撤销。
        let rollback: OpsRollbackResult = { complete: true };
        try {
          rollback = await adapter.rollbackGroup(groupContext);
        } catch (rollbackErr) {
          rollback = { complete: false, detail: String(rollbackErr) };
        }
        if (!rollback.complete) {
          runtime.blockedGroups.add(group.id);
          for (const member of claimed) {
            member.result = Outcome.recoveryRequired({
              keep: keepOf(member.result),
              detail: rollback
            });
            member.state = "recovery_required";
          }
          continue;
        }
        // 撤销完成 → 丢弃该组的暂存状态，且**不再**执行组终结动作。
        if (adapter.discardGroup) {
          try {
            await adapter.discardGroup(groupContext);
          } catch (discardErr) {
            // 清理失败只影响暂存内存，不改变撤销结论。
          }
        }
        for (const member of claimed) {
          member.result = Outcome.failed("ops_group_rolled_back", {
            stage: "group_rollback",
            detail: { original_failure: outcome.detail, rollback }
          });
          member.state = "failed";
        }
        continue;
      }
      if (outcome.kind === "pending_activation") {
        for (const member of claimed) {
          member.result = Outcome.pendingActivation({
            release: outcome.release,
            activation: outcome.activation,
            keep: keepOf(member.result)
          });
          member.state = "pending_activation";
        }
        continue;
      }
      if (outcome.kind === "recovery_required") {
        runtime.blockedGroups.add(group.id);
        for (const member of claimed) {
          member.result = Outcome.recoveryRequired({
            keep: keepOf(member.result),
            detail: outcome.detail ?? outcome
          });
          member.state = "recovery_required";
        }
        continue;
      }
      // 未知异常：效果可能已发生 → 恢复分支，不得直接判失败。
      runtime.blockedGroups.add(group.id);
      for (const member of claimed) {
        member.result = Outcome.recoveryRequired({ keep: keepOf(member.result), detail: outcome.detail });
        member.state = "recovery_required";
      }
    }
  }

  // ── C7. 统一终结 ─────────────────────────────────────────────────────────
  for (const member of members) {
    if ((member.state === "succeeded" || member.state === "failed") && member.attempt === attempt) {
      try {
        updateAuditById(
          database,
          member.auditId,
          member.state === "succeeded" ? "committed" : "failed",
          member.state === "succeeded" ? null : resultCode(member.result) ?? "ops_target_failed"
        );
        finalizeTargetRow(database, member.targetKey, member.state, member.result);
      } catch (err) {
        member.result = Outcome.recoveryRequired({ keep: keepOf(member.result), detail: String(err) });
        member.state = "recovery_required";
        runtime.blockedGroups.add(member.target.groupId);
      }
    }
  }

  // ── C7.1 非终态目标：只写进度，审计行保持 pending ───────────────────────
  for (const member of members) {
    if (
      member.state === "recovery_required" ||
      member.state === "pending_activation" ||
      member.state === "pending"
    ) {
      persistTargetProgress(database, {
        targetKey: member.targetKey,
        status: member.state,
        attempt: member.attempt,
        auditId: member.auditId,
        result: member.result,
        effectPhase: member.effectPhase
      });
    }
  }

  // ── C7.2 全集聚合写 operation 记录 ──────────────────────────────────────
  let opState: OpsPersistentState;
  try {
    opState = aggregateOperationState(
      members.map((member) => ({ state: member.state, attempt: member.attempt }))
    );
  } catch (err) {
    return opsDeny(OPS_DENIAL_CODES.stateCorrupt, undefined, String(err));
  }

  const attemptMembers = members.filter(
    (member) => member.attempt === attempt && toClaim.includes(member)
  );
  let attemptState: OpsPersistentState;
  try {
    attemptState = aggregateOperationState(
      attemptMembers.map((member) => ({ state: member.state, attempt: member.attempt }))
    );
  } catch {
    attemptState = "pending";
  }

  const summary = buildSummary(members, opState, runtime.blockedGroups);

  try {
    if ((attemptState === "succeeded" || attemptState === "failed") && runtime.opAuditId !== undefined) {
      updateAuditById(
        database,
        runtime.opAuditId,
        attemptState === "succeeded" ? "committed" : "failed",
        attemptState === "succeeded" ? null : "ops_attempt_failed"
      );
    }
    if (opState === "succeeded" || opState === "failed") {
      finalizeOperationRow(database, opKey, opState, summary);
    } else {
      upsertOperationRow(database, {
        operationKey: opKey,
        toolName: adapter.toolName,
        actor: options.actor,
        delegatedFrom: options.delegatedFrom,
        planId: plan.planId,
        planDigest: plan.planDigest,
        status: opState,
        attempt,
        execSet: [...execSet],
        groupIds: [...touchedGroups],
        result: summary,
        plan: plan as unknown as Record<string, unknown>
      });
    }
  } catch (err) {
    return opsOk({ ...summary, warning: "ops_finalize_incomplete", detail: String(err) });
  }

  return opsOk(summary);
}

function buildSummary(
  members: MemberRuntime[],
  opState: OpsPersistentState,
  blockedGroups: Set<string>
): Record<string, unknown> {
  const results = members.map((member) => ({
    id: member.target.id,
    group_id: member.target.groupId,
    attempt: member.attempt,
    kind: member.state,
    ok: member.state === "succeeded" ? true : member.state === "failed" ? false : null,
    code: resultCode(member.result) ?? null,
    stage: resultStage(member.result) ?? null,
    // REQ-0264 — 回执双阶段字段与失败归因的事实源：
    // 仅当效果阶段非 none 且未因失败回滚（state !== failed）时 persisted 为真。
    effect_phase: member.effectPhase,
    persisted:
      member.state === "failed"
        ? false
        : member.state === "succeeded"
          ? true
          : member.effectPhase !== "none",
    failure_code: failureCodeOf(member.result) ?? null,
    detail: resultDetailOf(member.result) ?? null
  }));
  const succeeded = members.filter((member) => member.state === "succeeded").length;
  const failed = members.filter((member) => member.state === "failed").length;
  const pending = members.length - succeeded - failed;
  return {
    per_target: results,
    succeeded,
    failed,
    pending,
    operation_state: opState,
    blocked_groups: [...blockedGroups]
  };
}

function resultDetailOf(result: unknown): unknown {
  if (!result || typeof result !== "object") return undefined;
  const detail = (result as { detail?: unknown }).detail;
  return detail === undefined ? undefined : detail;
}

function failureCodeOf(result: unknown): string | undefined {
  if (!result || typeof result !== "object") return undefined;
  const record = result as { kind?: unknown; code?: unknown; detail?: unknown };
  if (record.kind !== "failed") return undefined;
  const code = typeof record.code === "string" ? record.code : undefined;
  if (code && code !== "ops_group_rolled_back") return code;
  const detail = record.detail && typeof record.detail === "object"
    ? (record.detail as Record<string, unknown>)
    : undefined;
  const original = detail?.original_failure && typeof detail.original_failure === "object"
    ? (detail.original_failure as Record<string, unknown>)
    : undefined;
  if (typeof original?.code === "string" && original.code) return original.code;
  const originalDetail = original?.detail && typeof original.detail === "object"
    ? (original.detail as Record<string, unknown>)
    : undefined;
  if (typeof originalDetail?.code === "string" && originalDetail.code) return originalDetail.code;
  if (typeof detail?.code === "string" && detail.code) return detail.code;
  return undefined;
}

function isPersistentState(value: unknown): value is OpsPersistentState {
  return (
    value === "pending" ||
    value === "succeeded" ||
    value === "failed" ||
    value === "recovery_required" ||
    value === "pending_activation"
  );
}

/** 结果里的稳定原因码。 */
function resultCode(result: unknown): string | undefined {
  if (!result || typeof result !== "object") return undefined;
  const code = (result as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

/** 结果里的阶段标记。 */
function resultStage(result: unknown): string | undefined {
  if (!result || typeof result !== "object") return undefined;
  const stage = (result as { stage?: unknown }).stage;
  return typeof stage === "string" ? stage : undefined;
}

/** 保留既有结果字段（`release` / `activation` 等），不得降级。 */
function keepOf(result: unknown): Record<string, unknown> | undefined {
  if (!result || typeof result !== "object") return undefined;
  const record = result as Record<string, unknown>;
  const keep: Record<string, unknown> = {};
  if (record.release !== undefined) keep.release = record.release;
  if (record.activation !== undefined) keep.activation = record.activation;
  if (record.detail !== undefined) keep.detail = record.detail;
  return Object.keys(keep).length > 0 ? keep : undefined;
}

/** 组执行异常 → 四分类结果。 */
function outcomeOfError(err: unknown): OpsOutcome & { release?: unknown; activation?: unknown } {
  const candidate = err as { opsOutcome?: OpsOutcome; code?: string } | undefined;
  if (candidate?.opsOutcome && typeof candidate.opsOutcome === "object") {
    return candidate.opsOutcome;
  }
  // P1-27 D10：claim 后加载失败保留可控码，供结算 detail 诊断（不短路 D19／D21）
  if (candidate?.code === "ops_concept_runtime_unavailable") {
    return Outcome.failed("ops_concept_runtime_unavailable", {
      stage: "group",
      detail: err instanceof Error ? err.message : String(err)
    });
  }
  return Outcome.failed("ops_group_error", { stage: "group", detail: String(err) });
}
