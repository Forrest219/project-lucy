/**
 * L25-16 — `lucy_ops_connection_tables` 的批量服务（Spec §3.3 / §6.3，S3）。
 *
 * **原子性：整批全成或全拒**——全部 KTX 连接配置都在同一份 `ktx.yaml`，
 * 一次合并写就是一个原子组，组内不能报告部分成功。
 *
 * **锁顺序（唯一）**：`withKtxYamlWriteLock → withDisplayWriteBarrier(["D","P","C","L"]) → 写`。
 * 重读 → 基线比较 → 补丁生成 → 写入 → catalog 重载 → 策略提交**全部在同一把锁内**。
 *
 * **控制面不删语义文件**：工具不接受 `deleteManifest` / `deleteOverlays`，
 * 参数里出现这两个字段即拒绝，原因码 `ops_schema_content_delete_unsupported`。
 *
 * **REQ-0173 T07**：计划／锁内执行／恢复核验三个阶段各把 `ktx.yaml` 文本**只解析
 * 一次**（`parseKtxConnectionStates`），磁盘目录按规范连接每阶段只现取一次
 * （`createPhaseCatalogLoader`）。锁内合并补丁走 `patchKtxYamlBatch`——整批共享一次
 * CST 解析 + 一次最终校验，不再随目标数逐条重解析。
 *
 * **REQ-0161 §4.1**：启用表整表替换／移除 Schema 的预览与锁内提交边界都会过
 * **保留查询守卫**（`evaluateRetainedQueryGuard`）——用现有 ACL 编译口径比较
 * 已提交态与候选态；只有被显式停用的目标允许失去访问，保留的合法查询因候选
 * 失效（哪怕是选择器零匹配拖累整个 Role）即预览阻断、提交拒绝写入；证据不可用
 * 时安全失败。守卫在**写入之前**发生，因此撤销不产生任何写。
 *
 * **REQ-0171 T08 / REQ-0173 T07**：
 *
 * - 本适配器声明 {@link OPS_AUTHORITY_EXECUTION_CONTRACT}；后锁权威终判
 *   （`ctx.recheckAuthorityAfterLock`）位于锁内全部预检读取（重读、基线比较、
 *   补丁生成、守卫复核）完成之后、`ktx.yaml` 合并写（首个不可逆效果）之前；
 *   拒绝时抛 `OpsAuthorityRecheckDeniedError`，编排层按「组未写」收尾（零效果、
 *   不走回滚）。hook 不存在（未携带权威）时保持既有行为不变。
 * - 数据面运行时 hook（`ctx.dataPlane`）在场时：保留查询守卫改用 hook 的已验证
 *   当前配置；激活改为把捕获的 catalog 依赖（ktx.yaml 写后精确摘要）经 hook 的
 *   唯一 WAL 写者提交并等待激活完成——**禁止** YAML／`commitEffectivePolicy` 回落；
 *   `commitDependency` 缺省 → 首个写之前 fail closed（零效果）。hook 缺省 → 旧
 *   路径（`commitEffectivePolicy`）逐字节不变。
 * - pre-effect 接线（`runGuardedDependencyChange` 在场）：后锁权威终判之后、
 *   首个外部效果之前，把同一原有「ktx.yaml 合并写＋catalog 重载」流水作为
 *   effect 移交运行时授权一次（仍在同一持锁窗口内）；`input.files` 是最终候选
 *   合并字节的写前精确摘要，`narrowingTables` 逐表给出净缩减。守卫拒绝
 *   （false／抛错且 effect 未运行）→ 零字节拒绝；effect 已运行却未获授权 →
 *   转恢复；守卫在场**绝不**回落旧 `commitDependency`。候选字节无实际变化 ⇒
 *   无效 no-op：守卫不调用，不虚报目录代次。
 */

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { reloadCatalog } from "../catalog-reload.js";
import {
  patchKtxYamlBatch,
  validateEnabledTables
} from "../enabled-tables.js";
import { isSqlServerDriver, normalizeEnabledTableNames } from "../../src/lib/enabled-table-identity.js";
import { safeWriteAtomic } from "../fs-safe.js";
import { readHiveConnections } from "../hive/config.js";
import { resolveContentPaths } from "../paths.js";
import { normalizeSourceRef } from "../source-name-registry.js";
import {
  createPhaseCatalogLoader,
  evaluateRetainedQueryGuard,
  normalizedEnabledTablesByConnection,
  type OpsRetainedQueryGuardCode,
  type OpsRetainedQueryGuardVerdict,
  parseKtxConnectionStates,
  planEnabledListChanges
} from "./ops-ktx-shared-inputs.js";
import { withOpsWriteLocks } from "./ops-locks.js";
import { Outcome } from "./ops-outcome.js";
import { createOpsStepId, getOpsStepJournal } from "../runtime/ops-step-journal.js";
import {
  OPS_AUTHORITY_EXECUTION_CONTRACT,
  OpsAuthorityRecheckDeniedError,
  opsDataPlaneActivationUnwiredError,
  opsDataPlaneDependencyUnconfirmedError,
  opsDataPlaneGuardRejectedError,
  type OpsCapturedDataPlaneDependency,
  type OpsDataPlaneNarrowingTable,
  type OpsGuardedDependencyChangeInput
} from "./ops-batch.js";
import type {
  OpsGroupContext,
  OpsGroupVerifyResult,
  OpsPlanBuildContext,
  OpsPlanDraft,
  OpsPlanGroup,
  OpsPlanTarget,
  OpsRollbackResult,
  OpsToolAdapter
} from "./ops-batch.js";

/** 控制面稳定拒绝码。 */
export const OPS_CONNECTION_ORIGIN_UNSUPPORTED = "ops_connection_origin_unsupported";
export const OPS_SCHEMA_CONTENT_DELETE_UNSUPPORTED = "ops_schema_content_delete_unsupported";
export const OPS_EXTERNAL_MODIFICATION_DETECTED = "ops_external_modification_detected";
export { OPS_RETAINED_QUERY_DENIED, OPS_RETAINED_QUERY_EVIDENCE_UNAVAILABLE } from "./ops-ktx-shared-inputs.js";

export const OPS_CONNECTION_TABLES = "lucy_ops_connection_tables";

/** 一次目标：要么设置启用表范围，要么移除 Schema。 */
export interface OpsConnectionTableTargetInput {
  connectionId: string;
  /** 设置启用表范围（整表替换）。 */
  enabledTables?: string[];
  /** 移除 Schema（只改 ktx.yaml，不删语义文件）。 */
  removeSchema?: string;
  /** 控制面**不接受**该字段——出现即拒绝。 */
  deleteManifest?: unknown;
  deleteOverlays?: unknown;
}

interface KtxBaseline {
  connectionId: string;
  enabledTables: string[];
  schemas: string[];
}

/** 锁内提交边界的守卫失败——抛出时**尚未写入**，组级撤销无事可做（不得回滚覆盖）。 */
function retainedQueryGuardError(verdict: OpsRetainedQueryGuardVerdict & { ok: false }): Error {
  return Object.assign(
    new Error(`${verdict.code}：候选会使现有问数 Agent 失去仍保留的查询能力，已拒绝写入`),
    {
      code: verdict.code as OpsRetainedQueryGuardCode,
      opsOutcome: Outcome.failed(verdict.code, {
        // 只暴露本操作范围内的下一步；不暴露任何 Agent／Role 身份。
        detail: {
          code: verdict.code,
          reason: verdict.reason,
          next_action: "narrow_targets_or_owner_adjusts_authorization_then_re_preview"
        }
      })
    }
  );
}

/**
 * 组执行状态（供组级撤销使用）。
 *
 * ⚠️ `wrote` 是**关键**：
 * - 锁内发现外部修改时，失败发生在**写入之前**——没有任何效果需要撤销。
 *   此时撤销必须**不写任何文件**：否则「回滚到基线」会把别人在预览之后的外部修改
 *   一起抹掉（那本身是一次控制面写入，违反「整批不写」）。
 * - 写入成功但生效未确认（catalog 重载 / 策略提交失败）时，才需要把 ktx.yaml
 *   **逐字节**恢复成写入前的内容。
 */
interface KtxGroupState {
  /** 写入前 ktx.yaml 的完整内容（锁内读取）。 */
  preImage: string;
  /** 本次执行是否真的写过文件。 */
  wrote: boolean;
}

/** 组级暂存——按 `executionId` 绑定到具体的一次 attempt。 */
const KTX_GROUP_STATES = new Map<string, KtxGroupState>();

function sameList(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((item, index) => item === right[index]);
}

/** 目标 id —— 稳定、可用于幂等键与审计 `target_id`。 */
export function connectionTableTargetId(input: OpsConnectionTableTargetInput): string {
  return input.removeSchema
    ? `schema:${input.connectionId}:${input.removeSchema}`
    : `tables:${input.connectionId}`;
}

/** 解析请求里的目标列表。 */
export function parseConnectionTableTargets(request: Record<string, unknown>): OpsConnectionTableTargetInput[] {
  const raw = request.targets;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new OpsConnectionTableError("ops_target_unresolvable", "targets 必须是非空数组");
  }
  const targets: OpsConnectionTableTargetInput[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new OpsConnectionTableError("ops_target_unresolvable", "每个 target 必须是对象");
    }
    const record = item as Record<string, unknown>;
    const connectionId = typeof record.connectionId === "string" ? record.connectionId.trim() : "";
    if (!connectionId) {
      throw new OpsConnectionTableError("ops_target_unresolvable", "target.connectionId 必填");
    }
    if (record.deleteManifest !== undefined || record.deleteOverlays !== undefined) {
      throw new OpsConnectionTableError(
        OPS_SCHEMA_CONTENT_DELETE_UNSUPPORTED,
        "控制面首期不提供语义内容删除：deleteManifest / deleteOverlays 不被接受"
      );
    }
    const hasEnabled = record.enabledTables !== undefined;
    const removeSchema =
      typeof record.removeSchema === "string" && record.removeSchema.trim()
        ? record.removeSchema.trim()
        : undefined;
    if (!hasEnabled && !removeSchema) {
      throw new OpsConnectionTableError(
        "ops_target_unresolvable",
        "target 必须携带 enabledTables 或 removeSchema"
      );
    }
    if (hasEnabled && removeSchema) {
      throw new OpsConnectionTableError(
        "ops_target_unresolvable",
        "同一 target 不得同时携带 enabledTables 与 removeSchema"
      );
    }
    const target: OpsConnectionTableTargetInput = {
      connectionId,
      ...(hasEnabled
        ? { enabledTables: Array.isArray(record.enabledTables) ? (record.enabledTables as string[]) : (record.enabledTables as never) }
        : {}),
      ...(removeSchema ? { removeSchema } : {})
    };
    const id = connectionTableTargetId(target);
    if (seen.has(id)) {
      throw new OpsConnectionTableError("ops_target_unresolvable", `重复的 target：${id}`);
    }
    seen.add(id);
    targets.push(target);
  }
  return targets;
}

export class OpsConnectionTableError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "OpsConnectionTableError";
  }
}

/**
 * `lucy_ops_connection_tables` 适配器。
 */
export class OpsConnectionTablesAdapter implements OpsToolAdapter {
  readonly toolName = OPS_CONNECTION_TABLES;

  /**
   * REQ-0171 T08：显式权威在场时的执行契约声明——本适配器在已取得工作锁／
   * 发布窗口之后、首个不可逆效果（`ktx.yaml` 合并写）之前调用一次
   * `recheckAuthorityAfterLock`（C6.2 终判），拒绝时于任何效果之前抛出类型化拒绝。
   */
  readonly [OPS_AUTHORITY_EXECUTION_CONTRACT] = true as const;

  operationAudit() {
    return {
      filePath: "ktx.yaml",
      changeType: "enabled_tables_update",
      assetKind: "governance" as const
    };
  }

  parseTargets(request: Record<string, unknown>): unknown[] {
    return parseConnectionTableTargets(request);
  }

  targetId(target: unknown): string {
    return connectionTableTargetId(target as OpsConnectionTableTargetInput);
  }

  connectionId(target: unknown): string {
    return (target as OpsConnectionTableTargetInput).connectionId;
  }

  async buildPlan(ctx: OpsPlanBuildContext): Promise<OpsPlanDraft> {
    const targets = parseConnectionTableTargets(ctx.request);
    const ktxPath = path.join(ctx.projectRoot, "ktx.yaml");
    const ktxText = await readFile(ktxPath, "utf8");
    // T07：计划阶段把共享的 ktx.yaml 文本只解析一次，目标按索引定位。
    const states = parseKtxConnectionStates(ktxText);
    // T07：磁盘目录按规范连接本阶段只现取一次。
    const catalogForConnection = createPhaseCatalogLoader(ctx.projectRoot);

    // R15：连接来源边界——Hive 来源连接在 preview 阶段就拒绝。
    const hive = await readHiveConnections(ctx.projectRoot);
    const hiveIds = new Set(
      hive.ok ? hive.value.connections.map((connection) => connection.id) : []
    );

    const perTarget: OpsPlanTarget[] = [];
    const blockers: string[] = [];

    for (const target of targets) {
      const id = connectionTableTargetId(target);
      if (hiveIds.has(target.connectionId)) {
        blockers.push(OPS_CONNECTION_ORIGIN_UNSUPPORTED);
        perTarget.push({
          id,
          groupId: "ktx",
          connectionId: target.connectionId,
          payload: { ...target },
          before: null,
          after: null,
          blockers: [OPS_CONNECTION_ORIGIN_UNSUPPORTED],
          writeSet: ["ktx.yaml"],
          audit: {
            changeType: target.removeSchema ? "schema_remove" : "enabled_tables_update",
            assetKind: "governance",
            targetId: target.removeSchema
              ? `${target.connectionId}:${target.removeSchema}`
              : target.connectionId,
            filePath: "ktx.yaml"
          }
        });
        continue;
      }

      const state = states.get(target.connectionId);
      if (!state) {
        blockers.push("ops_connection_not_found");
        perTarget.push({
          id,
          groupId: "ktx",
          connectionId: target.connectionId,
          payload: { ...target },
          before: null,
          after: null,
          blockers: ["ops_connection_not_found"],
          writeSet: ["ktx.yaml"],
          audit: {
            changeType: target.removeSchema ? "schema_remove" : "enabled_tables_update",
            assetKind: "governance",
            targetId: target.removeSchema
              ? `${target.connectionId}:${target.removeSchema}`
              : target.connectionId,
            filePath: "ktx.yaml"
          }
        });
        continue;
      }

      const baseline: KtxBaseline = {
        connectionId: target.connectionId,
        enabledTables: state.enabledTables,
        schemas: state.schemas
      };

      let before: unknown = null;
      let after: unknown = null;
      let targetBlockers: string[] = [];

      if (target.removeSchema) {
        const prefix = `${target.removeSchema}.`;
        const removedEnabledTables = state.enabledTables.filter((table) => table.startsWith(prefix));
        const known = state.schemas.includes(target.removeSchema) || removedEnabledTables.length > 0;
        if (!known) {
          targetBlockers = ["ops_schema_not_found"];
        }
        before = {
          schemas: state.schemas,
          removedEnabledTables
        };
        after = {
          schemas: state.schemas.filter((schema) => schema !== target.removeSchema),
          removedEnabledTables
        };
      } else {
        // 写盘前校验默认直扫磁盘、不经读入口短缓存（REQ-0158），不得脏读。
        const catalog = await catalogForConnection(target.connectionId);
        const normalized = normalizeEnabledTableNames(
          target.enabledTables,
          catalog.entries,
          isSqlServerDriver(state.driver)
        );
        try {
          const validated = validateEnabledTables(
            normalized.tables,
            catalog.physicalTables,
            new Set(state.enabledTables),
            state.driver
          );
          before = { enabledTables: state.enabledTables, warnings: validated.warnings };
          after = { enabledTables: validated.tables, warnings: validated.warnings };
          target.enabledTables = validated.tables;
        } catch (err) {
          targetBlockers = [(err as { code?: string }).code ?? "ops_invalid_enabled_tables"];
        }
      }

      perTarget.push({
        id,
        groupId: "ktx",
        connectionId: target.connectionId,
        payload: { ...target, baseline },
        before,
        after,
        blockers: targetBlockers,
        writeSet: ["ktx.yaml"],
        audit: {
          changeType: target.removeSchema ? "schema_remove" : "enabled_tables_update",
          assetKind: "governance",
          targetId: target.removeSchema
            ? `${target.connectionId}:${target.removeSchema}`
            : target.connectionId,
          filePath: "ktx.yaml"
        }
      });
    }

    const groups: OpsPlanGroup[] = [
      { id: "ktx", memberIds: perTarget.map((target) => target.id), sharedFiles: ["ktx.yaml"] }
    ];

    // REQ-0161 §4.1：保留查询守卫——任一目标本身已不可执行时本批注定被拒，
    // 候选不完整，守卫不再评估（修正后重新预览再评估）。
    const allTargetsExecutable = perTarget.every((target) => target.blockers.length === 0);
    if (allTargetsExecutable) {
      const changes = planEnabledListChanges(states, targets);
      const verdict = await evaluateRetainedQueryGuard({
        current: normalizedEnabledTablesByConnection(states),
        candidate: normalizedEnabledTablesByConnection(states, changes.overrides),
        removed: changes.removed,
        // 数据面 hook（可选）：在场时守卫身份证据改认「已验证当前配置」，禁 YAML 回落。
        ...(ctx.dataPlane ? { dataPlane: ctx.dataPlane } : {})
      });
      if (!verdict.ok) {
        blockers.push(verdict.code);
        // 只标注本操作中使某连接启用范围缩减的目标——不暴露任何 Agent／Role 身份。
        const affectedIds = new Set(
          targets
            .filter((target) => (changes.removed.get(normalizeSourceRef(target.connectionId))?.size ?? 0) > 0)
            .map((target) => connectionTableTargetId(target))
        );
        for (const target of perTarget) {
          if (affectedIds.has(target.id)) target.blockers.push(verdict.code);
        }
      }
    }

    return { perTarget, groups, blockers };
  }

  async executeGroup(ctx: OpsGroupContext): Promise<void> {
    const targets = ctx.members.map(
      (member) => member.payload as unknown as OpsConnectionTableTargetInput & { baseline?: KtxBaseline }
    );
    const journal = getOpsStepJournal();
    const opId = createOpsStepId();

    // 锁内写后视图（激活段用）：合并补丁文本与「是否真的改变了 ktx.yaml 字节」。
    let mergedYaml: string | undefined;
    let yamlChanged = false;

    await withOpsWriteLocks(
      {
        projectRoot: ctx.projectRoot,
        scopes: ["D", "P", "C", "L"],
        publishWindow: Boolean(ctx.dataPlane?.runGuardedDependencyChange)
      },
      async () => {
        // pre-effect 守卫（可选）：在场且候选字节真实变化时，「写入＋catalog 重载」
        // 移交运行时授权后运行一次；缺省或无变化 → 旧路径逐字节不变。
        const runGuarded = ctx.dataPlane?.runGuardedDependencyChange;
        /** 组级暂存（write_config 内赋值，守卫 effect 复用同一实例）。 */
        let groupState: KtxGroupState | undefined;
        /** 守卫交接输入（write_config 内组装；非空即走守卫路径）。 */
        let guardInput: OpsGuardedDependencyChangeInput | null = null;

        // 写入（一次）——旧路径与守卫 effect 共用同一段落盘＋阶段标记。
        const writeOnce = async (content: string): Promise<void> => {
          const paths = await resolveContentPaths(ctx.projectRoot);
          await safeWriteAtomic(paths, ctx.projectRoot, "ktx.yaml", content);
          if (groupState) groupState.wrote = true;
          for (const target of targets) {
            // 持久态按目标 id 索引（`tables:<conn>` / `schema:<conn>:<schema>`），
            // 不能传 connectionId，否则崩溃恢复会把已写入当成「无效果」。
            ctx.setEffectPhase(connectionTableTargetId(target), "written");
          }
        };

        // catalog 重载——旧路径与守卫 effect 共用同一段生效确认。
        const reloadCatalogs = async (): Promise<void> => {
          try {
            for (const connectionId of new Set(targets.map((target) => target.connectionId))) {
              await journal.runStep({
                op: "runtime_reload",
                opId,
                step: "catalog_reload",
                body: () => reloadCatalog(ctx.projectRoot, { connectionId })
              });
            }
          } catch (err) {
            throw Object.assign(
              new Error(`catalog 重载失败：${String(err)}`),
              { opsOutcome: Outcome.recoveryRequired({ detail: "catalog_reload_failed" }) }
            );
          }
        };

        const writeConfigStep = {
          op: "runtime_reload",
          opId,
          step: "write_config",
          body: async () => {
            const ktxPath = path.join(ctx.projectRoot, "ktx.yaml");
            const currentText = await readFile(ktxPath, "utf8");
            // 组级暂存：写入前的内容 + 「是否真的写过」。
            const state: KtxGroupState = { preImage: currentText, wrote: false };
            KTX_GROUP_STATES.set(ctx.executionId, state);
            groupState = state;

            // 数据面接线门（REQ-0171 T08 / REQ-0173 T07）：显式 hook 在场但未携依赖
            // 激活/完成回调 → 首个不可逆效果之前 fail closed（零写入、零效果），
            // 绝不退回 YAML／`commitEffectivePolicy`。经既有四分类记组级失败；
            // 组级撤销按「未写过」（`wrote === false`）空载收尾，不动任何文件。
            if (
              ctx.dataPlane &&
              typeof runGuarded !== "function" &&
              typeof ctx.dataPlane.commitDependency !== "function"
            ) {
              throw opsDataPlaneActivationUnwiredError();
            }

            // T07：锁内把当前 ktx.yaml 只解析一次，逐目标按索引复核漂移。
            const states = parseKtxConnectionStates(currentText);
            for (const target of targets) {
              const baseline = target.baseline;
              if (!baseline) continue;
              const state = states.get(target.connectionId);
              if (!state) {
                throw new OpsConnectionTableError(
                  "ops_connection_not_found",
                  `连接 '${target.connectionId}' 在写入前消失`
                );
              }
              if (
                !sameList(state.enabledTables, baseline.enabledTables) ||
                !sameList(state.schemas, baseline.schemas)
              ) {
                throw new OpsConnectionTableError(
                  OPS_EXTERNAL_MODIFICATION_DETECTED,
                  `连接 '${target.connectionId}' 在预览后被外部修改，整批拒绝`
                );
              }
            }

            // 一次合并补丁（内存），最后只写一次。
            // 顺序：先把各连接的 enabled_tables 整表替换合并好，再处理 Schema 移除
            // （Schema 移除要裁剪 enabled_tables，必须在最后生效）。
            // REQ-0173 T07：整批补丁只做一次 CST 解析 + 一次最终校验，不随目标数重解析。
            const tableEntries: Array<{ connId: string; enabledTables: string[] }> = [];
            const schemaRemovals: Array<{ connId: string; schema: string }> = [];
            for (const target of targets) {
              if (target.removeSchema) {
                schemaRemovals.push({ connId: target.connectionId, schema: target.removeSchema });
                continue;
              }
              tableEntries.push({
                connId: target.connectionId,
                enabledTables: target.enabledTables ?? []
              });
            }
            let proposedYaml = currentText;
            if (tableEntries.length > 0 || schemaRemovals.length > 0) {
              proposedYaml = patchKtxYamlBatch(currentText, {
                enabledTables: tableEntries,
                removeSchemas: schemaRemovals
              }).proposedYaml;
            }

            // REQ-0161 §4.1 提交边界复核：以锁内新基线为「已提交态」、整组**唯一最终候选**
            // （将要落盘的合并补丁文本）为「候选态」，复核保留查询守卫。
            const changes = planEnabledListChanges(states, targets);
            const removesAnything = [...changes.removed.values()].some((set) => set.size > 0);
            if (removesAnything) {
              const candidateStates = parseKtxConnectionStates(proposedYaml);
              const verdict = await evaluateRetainedQueryGuard({
                current: normalizedEnabledTablesByConnection(states),
                candidate: normalizedEnabledTablesByConnection(candidateStates),
                removed: changes.removed,
                // 数据面 hook（可选）：提交边界守卫同样只认已验证当前配置。
                ...(ctx.dataPlane ? { dataPlane: ctx.dataPlane } : {})
              });
              if (!verdict.ok) {
                // 失败发生在**写入之前**：组级撤销不得写任何文件。
                throw retainedQueryGuardError(verdict);
              }
            }

            mergedYaml = proposedYaml;
            yamlChanged = proposedYaml !== currentText;

            // ── REQ-0171 T08 / C6.2 后锁权威终判 ────────────────────────────────
            // 位置合同：工作锁已持有（`withOpsWriteLocks` 回调内），锁内全部预检读取
            // （重读、漂移复核、补丁生成、守卫复核）至此全部完成——最近公共点之后到
            // 首个不可逆效果之间不再有任何异步读取，锁在判定期间持续持有。回调只读
            // 当前权威、不再取锁，无嵌套。
            // 旧路径（提交未携带权威）hook 不存在 → 跳过本判定，既有行为不变。
            const authorityDecision = await ctx.recheckAuthorityAfterLock?.();
            if (authorityDecision && !authorityDecision.ok) {
              // 首个不可逆效果之前抛出：编排层按「组未写」收尾（零效果、不走回滚）。
              throw new OpsAuthorityRecheckDeniedError(authorityDecision);
            }

            // ── pre-effect 守卫接线（REQ-0171 T08 / REQ-0173 T07）────────────────
            // 位置合同：后锁权威终判之后、首个外部效果之前。候选字节无实际变化 ⇒
            // 无效 no-op：守卫不调用、不产生目录代次，落入旧写入尾巴。
            if (typeof runGuarded === "function" && yamlChanged) {
              const rawConnByNormalized = new Map<string, string>();
              for (const target of targets) {
                rawConnByNormalized.set(normalizeSourceRef(target.connectionId), target.connectionId);
              }
              const narrowingTables: OpsDataPlaneNarrowingTable[] = [];
              for (const [connKey, removedSet] of changes.removed) {
                for (const entry of removedSet) {
                  const dot = entry.indexOf(".");
                  narrowingTables.push({
                    connectionId: rawConnByNormalized.get(connKey) ?? connKey,
                    schema: dot === -1 ? "" : entry.slice(0, dot),
                    table: dot === -1 ? entry : entry.slice(dot + 1)
                  });
                }
              }
              for (const { connId, schema } of schemaRemovals) {
                narrowingTables.push({ connectionId: connId, schema, table: "" });
              }
              guardInput = {
                kind: "catalog",
                executionId: ctx.executionId,
                connections: [...new Set(targets.map((target) => target.connectionId))],
                // 写前精确摘要：候选合并字节即将要落盘的字节（同宿主同持锁窗口）。
                files: [
                  {
                    path: "ktx.yaml",
                    sha256: createHash("sha256").update(mergedYaml ?? "").digest("hex")
                  }
                ],
                ...(narrowingTables.length > 0 ? { narrowingTables } : {})
              };
              return;
            }

            // 写入（一次）。
            if (typeof runGuarded !== "function") await writeOnce(proposedYaml);
          }
        } as const;
        if (typeof runGuarded === "function") await writeConfigStep.body();
        else await journal.runStep(writeConfigStep);

        // 守卫路径：同一原有「写入＋catalog 重载」流水作为 effect，授权后运行一次。
        if (guardInput) {
          if (typeof runGuarded !== "function") {
            // 防御：guardInput 只在 runGuarded 在场时组装，此处不可达；fail closed。
            throw opsDataPlaneActivationUnwiredError();
          }
          let effectInvoked = false;
          const effect = async (): Promise<void> => {
            if (effectInvoked) throw new Error("catalog_effect_already_invoked");
            effectInvoked = true;
            await journal.runStep({ ...writeConfigStep, body: () => writeOnce(mergedYaml ?? "") });
            await reloadCatalogs();
          };
          let authorized: boolean | "replayed";
          try {
            authorized = await runGuarded(guardInput, effect);
          } catch (guardErr) {
            // effect 自身抛出的已分类错误（如 catalog_reload_failed）原样穿透；
            // 守卫在 effect 运行后失败 → 有实际效果，转恢复；未运行 → 零字节拒绝。
            if (effectInvoked && (guardErr as { opsOutcome?: unknown }).opsOutcome !== undefined) {
              throw guardErr;
            }
            if (effectInvoked) throw opsDataPlaneDependencyUnconfirmedError(guardErr);
            throw opsDataPlaneGuardRejectedError(guardErr);
          }
          if (!authorized) {
            if (effectInvoked) throw opsDataPlaneDependencyUnconfirmedError();
            throw opsDataPlaneGuardRejectedError();
          }
          if (authorized === "replayed" && effectInvoked) throw opsDataPlaneDependencyUnconfirmedError();
          if (authorized === true && !effectInvoked) {
            // 接线违约：声称授权却从未运行 effect——效果缺失，零字节拒绝（不虚报代次）。
            throw opsDataPlaneGuardRejectedError(new Error("guard authorized without running effect"));
          }
          // 守卫已确认依赖换代＋数据面激活（禁止 commitDependency 回落）。
          for (const target of targets) {
            ctx.setEffectPhase(connectionTableTargetId(target), "activated");
          }
          return;
        }
        if (typeof runGuarded === "function") return;

        // 生效确认：catalog 重载 + 策略提交。
        await reloadCatalogs();
        try {
          if (ctx.dataPlane) {
            // REQ-0171 T08 / REQ-0173 T07：显式 WAL 权威在场——激活不在本进程落成
            // `commitEffectivePolicy`；改为把捕获的 catalog 依赖（ktx.yaml 写后精确
            // 摘要，同宿主同持锁窗口现算）经 hook 的唯一 WAL 写者提交并等待激活完成。
            // 文件未实际改变 ⇒ 无依赖换代，不提交；激活未确认 ⇒ 转恢复（零 YAML 回落）。
            if (yamlChanged) {
              const commitDependency = ctx.dataPlane.commitDependency;
              if (!commitDependency) throw opsDataPlaneActivationUnwiredError();
              const dependency: OpsCapturedDataPlaneDependency = {
                kind: "catalog",
                executionId: ctx.executionId,
                connections: [...new Set(targets.map((target) => target.connectionId))],
                files: [
                  {
                    path: "ktx.yaml",
                    sha256: createHash("sha256").update(mergedYaml ?? "").digest("hex")
                  }
                ]
              };
              let receipt: unknown;
              try {
                receipt = await commitDependency(dependency);
              } catch (dependencyErr) {
                throw opsDataPlaneDependencyUnconfirmedError(dependencyErr);
              }
              if (!receipt) throw opsDataPlaneDependencyUnconfirmedError();
            }
          } else {
            await journal.runStep({
              op: "runtime_reload",
              opId,
              step: "policy_commit",
              body: async () => {
                const { commitEffectivePolicy } = await import("../proxy/acl.js");
                await commitEffectivePolicy();
              }
            });
          }
        } catch (err) {
          if ((err as { opsOutcome?: unknown }).opsOutcome !== undefined) throw err;
          throw Object.assign(
            new Error(`策略提交失败：${String(err)}`),
            { opsOutcome: Outcome.recoveryRequired({ detail: "policy_commit_failed" }) }
          );
        }
        for (const target of targets) {
          ctx.setEffectPhase(connectionTableTargetId(target), "activated");
        }
      }
    );
  }

  async rollbackGroup(ctx: OpsGroupContext): Promise<OpsRollbackResult> {
    // ktx.yaml 的合并写要么整体成功要么整体未写；写成功但生效未确认时，
    // 撤销 = **逐字节**恢复写入前的 ktx.yaml 内容。
    const state = KTX_GROUP_STATES.get(ctx.executionId);
    if (!state) {
      // 没有前像（例如进程重启后的恢复）——无法证明撤销完整 ⇒ 交恢复处理。
      return { complete: false, detail: "ops_ktx_preimage_unavailable" };
    }
    if (!state.wrote) {
      // 失败发生在**写入之前**（例如锁内发现外部修改）：没有效果需要撤销。
      // ⚠️ 这里**不得**写文件——否则会用基线覆盖别人的外部修改，
      // 那本身是一次控制面写入，违反「整批不写」。
      KTX_GROUP_STATES.delete(ctx.executionId);
      return { complete: true };
    }
    try {
      await withOpsWriteLocks(
        { projectRoot: ctx.projectRoot, scopes: ["D", "P", "C", "L"], publishWindow: false },
        async () => {
          const paths = await resolveContentPaths(ctx.projectRoot);
          await safeWriteAtomic(paths, ctx.projectRoot, "ktx.yaml", state.preImage);
        }
      );
      KTX_GROUP_STATES.delete(ctx.executionId);
      return { complete: true };
    } catch (err) {
      return { complete: false, detail: String(err) };
    }
  }

  /** 组终结：成功即丢弃暂存（无需再回滚）。 */
  async finalizeGroup(ctx: OpsGroupContext): Promise<void> {
    KTX_GROUP_STATES.delete(ctx.executionId);
  }

  /** 组撤销或未写拒绝后的清理：丢弃本组前像暂存，避免内存泄漏。 */
  async discardGroup(ctx: OpsGroupContext): Promise<void> {
    KTX_GROUP_STATES.delete(ctx.executionId);
  }

  async verifyGroup(ctx: OpsGroupContext): Promise<OpsGroupVerifyResult> {
    // 核验：目标连接的 enabled_tables / schemas 是否与计划一致。
    try {
      const ktxPath = path.join(ctx.projectRoot, "ktx.yaml");
      const currentText = await readFile(ktxPath, "utf8");
      // T07：恢复核验阶段同样只解析一次共享输入。
      const states = parseKtxConnectionStates(currentText);
      const members = ctx.members.map((member) => {
        const target = member.payload as unknown as OpsConnectionTableTargetInput & {
          baseline?: KtxBaseline;
        };
        const state = states.get(target.connectionId);
        if (!state) {
          return { id: member.id, state: "unknown" as const, detail: "connection_missing" };
        }
        const after = member.after as { enabledTables?: string[] } | null;
        if (target.removeSchema) {
          const removed = state.schemas.includes(target.removeSchema);
          return {
            id: member.id,
            state: removed ? ("failed" as const) : ("succeeded" as const),
            detail: { schemas: state.schemas }
          };
        }
        if (!after?.enabledTables) {
          return { id: member.id, state: "unknown" as const, detail: "no_expected_state" };
        }
        const matches = sameList(state.enabledTables, after.enabledTables);
        return {
          id: member.id,
          state: matches ? ("succeeded" as const) : ("failed" as const),
          detail: { enabledTables: state.enabledTables }
        };
      });
      return { members };
    } catch (err) {
      return {
        members: ctx.members.map((member) => ({
          id: member.id,
          state: "unknown" as const,
          detail: String(err)
        }))
      };
    }
  }
}

