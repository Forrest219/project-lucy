/**
 * REQ-0264 — `gov_schema_manifest_apply`（Schema Manifest 单表 create-only 追加）。
 *
 * 复用 P1-90 `planSchemaManifestAppend` 与无锁内层 `writeSchemaManifestAppendLocked`：
 * - 最外层 `withOpsWriteLocks(...)` 一次性持锁（`withKtxYamlWriteLock` 非重入，严禁嵌套取锁）；
 * - 声明 `[OPS_AUTHORITY_EXECUTION_CONTRACT] = true`，获锁后、任何不可逆写盘前调用
 *   `ctx.recheckAuthorityAfterLock()`（C4.9）；
 * - 锁内重新执行 `planSchemaManifestAppend`，重判表仍不存在、before-image 摘要一致；
 * - 写盘完成即置 `ctx.setEffectPhase("written")`，随后执行 reloadCatalog / validateSource /
 *   applySharedSemanticLegality / changedFiles；写后失败转 `Outcome.recoveryRequired(...)`；
 * - Split Runtime 下复用 `runGuardedDependencyChange` / `commitDependency` 协同 WAL 激活。
 */

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { assertReadable, safeWriteAtomic } from "../fs-safe.js";
import { loadContentPaths } from "../paths.js";
import { reloadCatalog } from "../catalog-reload.js";
import { changedFiles } from "../diff.js";
import { validateSource, type ValidationResult } from "../ktx.js";
import { applySharedSemanticLegality } from "../semantic-checks.js";
import {
  planSchemaManifestAppend,
  writeSchemaManifestAppendLocked,
  type SchemaAppendPlan
} from "../schema-manifest-append.js";
import { readYamlDocument, valueAsRecord } from "../semantic-layer.js";
import { createOpsStepId, getOpsStepJournal } from "../runtime/ops-step-journal.js";
import type { TrustedActor } from "../security/request-actor.js";
import { withOpsWriteLocks } from "./ops-locks.js";
import { stableStringify } from "./ops-idempotency.js";
import { Outcome, type OpsOutcome } from "./ops-outcome.js";
import {
  OPS_AUTHORITY_EXECUTION_CONTRACT,
  OpsAuthorityRecheckDeniedError,
  opsDataPlaneActivationUnwiredError,
  opsDataPlaneDependencyUnconfirmedError,
  opsDataPlaneGuardRejectedError,
  type OpsCapturedDataPlaneDependency,
  type OpsGroupContext,
  type OpsGroupVerifyResult,
  type OpsGuardedDependencyChangeInput,
  type OpsPlanBuildContext,
  type OpsPlanDraft,
  type OpsPlanTarget,
  type OpsRollbackResult,
  type OpsToolAdapter
} from "./ops-batch.js";

export const OPS_TOOL_SCHEMA_MANIFEST_APPLY = "gov_schema_manifest_apply";

export const OPS_SCHEMA_MANIFEST_APPLY_CODES = {
  invalidBody: "INVALID_SCHEMA_APPEND_BODY",
  confirmDigestMismatch: "ops_confirm_digest_mismatch",
  externalModification: "ops_external_modification_detected",
  postWriteFailed: "ops_schema_manifest_post_write_failed"
} as const;

const ALLOWED_REQUEST_KEYS = new Set([
  "connection_id",
  "schema_name",
  "table",
  "yaml",
  "dry_run",
  "plan_id",
  "confirm_digest",
  "idempotency_key"
]);

export class OpsSchemaManifestError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly nextSteps: string[];
  readonly data: { nextSteps: string[] } & Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    nextSteps: string[] = [],
    statusCode = 400,
    extraData: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "OpsSchemaManifestError";
    this.code = code;
    this.statusCode = statusCode;
    this.nextSteps = nextSteps;
    this.data = { ...extraData, nextSteps };
  }
}

export interface SchemaManifestAppendTargetInput {
  connectionId: string;
  schemaName: string;
  table: string;
  yaml: string;
}

export function schemaAppendNextSteps(code: string, existing?: unknown): string[] {
  if (existing && typeof existing === "object") {
    const steps = (existing as { nextSteps?: unknown }).nextSteps;
    if (Array.isArray(steps) && steps.every((item) => typeof item === "string") && steps.length > 0) {
      return [...steps];
    }
  }
  switch (code) {
    case "INVALID_SCHEMA_APPEND_BODY":
      return [
        "使用单表字段 { connection_id, schema_name, table, yaml, dry_run }（不支持 tables[] 批量）"
      ];
    case "SOURCE_NOT_FOUND":
      return ["提供非空单表 YAML 片段（片段需包含目标 table 节点）"];
    case "SCHEMA_MANIFEST_NOT_FOUND":
      return ["确认 connection_id 与 schema_name 指向既有 Schema Manifest"];
    case "AMBIGUOUS_SCHEMA":
      return ["使用精确大小写的 schema_name 消除歧义"];
    case "TABLE_ALREADY_EXISTS":
      return ["POST /api/sources/<conn>/<schema>/<table>/import"];
    case "source_ambiguous":
      return [
        "为新增表选择在同连接内唯一的短表名（不自动消歧）；既有表更新请走 POST /api/sources/<conn>/<schema>/<table>/import"
      ];
    case "TABLE_NAME_MISMATCH":
      return ["确认表节点 table 字段的末尾物理表名段与路径 table 一致"];
    case "OVERLAY_ONLY_KEY":
      return ["派生列（expr）与 role 属 overlay 职责，请写入 semantic-layer/<conn>/<table>.yaml"];
    case "SCHEMA_APPEND_UNKNOWN_KEY":
      return ["仅使用 Manifest 表节点白名单键（columns、descriptions、joins、table、name 等）"];
    case "YAML_PARSE_ERROR":
      return ["修复单表 YAML 语法后重新预演（dry_run: true）"];
    default:
      return ["重新调用 gov_schema_manifest_apply（dry_run: true）获取最新计划"];
  }
}

function toOpsSchemaError(error: unknown): OpsSchemaManifestError {
  if (error instanceof OpsSchemaManifestError) return error;
  const candidate = error as { code?: unknown; statusCode?: unknown; data?: unknown } | null | undefined;
  const rawCode = typeof candidate?.code === "string" ? candidate.code : "";
  const code =
    rawCode === "FORBIDDEN_PATH" || rawCode === ""
      ? OPS_SCHEMA_MANIFEST_APPLY_CODES.invalidBody
      : rawCode;
  const status =
    typeof candidate?.statusCode === "number"
      ? candidate.statusCode
      : code === OPS_SCHEMA_MANIFEST_APPLY_CODES.invalidBody
        ? 400
        : 422;
  const message = error instanceof Error ? error.message : String(error);
  const candidateData = isPlainRecord(candidate?.data) ? candidate.data : {};
  const extraData: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(candidateData)) {
    if (key !== "nextSteps") extraData[key] = value;
  }
  return new OpsSchemaManifestError(
    code,
    message,
    schemaAppendNextSteps(code, candidate?.data),
    status,
    extraData
  );
}

function preWriteFailure(error: unknown, stage: string): Error & { opsOutcome: OpsOutcome } {
  const mapped = toOpsSchemaError(error);
  const extraDetail: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(mapped.data)) {
    if (key !== "nextSteps") extraDetail[key] = value;
  }
  return Object.assign(mapped, {
    opsOutcome: Outcome.failed(mapped.code, {
      stage,
      detail: {
        ...extraDetail,
        code: mapped.code,
        message: mapped.message,
        nextSteps: mapped.nextSteps,
        next_steps: mapped.nextSteps,
        next_action: "re_preview"
      }
    })
  });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function parseSchemaManifestAppendTarget(request: Record<string, unknown>): SchemaManifestAppendTargetInput {
  const unknownKeys = Object.keys(request).filter((key) => !ALLOWED_REQUEST_KEYS.has(key));
  if (unknownKeys.length > 0) {
    throw new OpsSchemaManifestError(
      OPS_SCHEMA_MANIFEST_APPLY_CODES.invalidBody,
      `仅支持 connection_id / schema_name / table / yaml / dry_run / plan_id / confirm_digest / idempotency_key，不支持字段：${unknownKeys.join("、")}（不提供 tables[] 批量入参）`,
      schemaAppendNextSteps(OPS_SCHEMA_MANIFEST_APPLY_CODES.invalidBody),
      400
    );
  }
  const connectionId = typeof request.connection_id === "string" ? request.connection_id.trim() : "";
  const schemaName = typeof request.schema_name === "string" ? request.schema_name.trim() : "";
  const table = typeof request.table === "string" ? request.table.trim() : "";
  const yaml = request.yaml;
  if (!connectionId || !schemaName || !table || typeof yaml !== "string" || !yaml.trim()) {
    throw new OpsSchemaManifestError(
      OPS_SCHEMA_MANIFEST_APPLY_CODES.invalidBody,
      "需要非空 connection_id、schema_name、table 与 yaml 字段",
      schemaAppendNextSteps(OPS_SCHEMA_MANIFEST_APPLY_CODES.invalidBody),
      400
    );
  }
  for (const [value, label] of [
    [connectionId, "connection_id"],
    [schemaName, "schema_name"],
    [table, "table"]
  ] as const) {
    if (/[\\/]/.test(value) || value === "." || value === ".." || value.includes("..")) {
      throw new OpsSchemaManifestError(
        OPS_SCHEMA_MANIFEST_APPLY_CODES.invalidBody,
        `${label} 含不安全的路径段`,
        schemaAppendNextSteps(OPS_SCHEMA_MANIFEST_APPLY_CODES.invalidBody),
        400
      );
    }
  }
  return { connectionId, schemaName, table, yaml };
}

export function schemaManifestTargetId(target: SchemaManifestAppendTargetInput): string {
  return `${target.connectionId}:${target.schemaName}:${target.table}`;
}

/**
 * REQ-0264 SC-07 — 同幂等键提交必须与既有操作/计划请求参数逐项一致；异参拒绝。
 */
export function schemaAppendCommitRequestMatchesPlan(
  args: Record<string, unknown>,
  planPayloads: ReadonlyArray<unknown>
): boolean {
  if (planPayloads.length !== 1) return false;
  let parsed: SchemaManifestAppendTargetInput;
  try {
    parsed = parseSchemaManifestAppendTarget(args);
  } catch {
    return false;
  }
  return stableStringify(parsed) === stableStringify(planPayloads[0]);
}

function mcpActor(actorId: string): TrustedActor {
  return {
    actorId,
    actorType: "mcp_control_plane",
    accountUid: null,
    role: null,
    authMode: "system",
    sessionId: null,
    requestId: null,
    actorIp: null
  };
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

interface SchemaAppendGroupState {
  wrote: boolean;
  preImage: string;
  preImageExisted: boolean;
  relPath: string;
}

const GROUP_STATES = new Map<string, SchemaAppendGroupState>();

async function readManifestText(projectRoot: string, relPath: string): Promise<{ text: string; existed: boolean }> {
  try {
    const paths = await loadContentPaths();
    const abs = await assertReadable(paths, projectRoot, relPath);
    return { text: await readFile(abs, "utf8"), existed: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { text: "", existed: false };
    }
    throw error;
  }
}

export class OpsSchemaManifestApplyAdapter implements OpsToolAdapter {
  readonly toolName = OPS_TOOL_SCHEMA_MANIFEST_APPLY;

  readonly [OPS_AUTHORITY_EXECUTION_CONTRACT] = true as const;

  operationAudit() {
    return {
      filePath: "semantic-layer",
      changeType: "semantic_table_append",
      assetKind: "semantic" as const
    };
  }

  parseTargets(request: Record<string, unknown>): unknown[] {
    return [parseSchemaManifestAppendTarget(request)];
  }

  targetId(target: unknown): string {
    return schemaManifestTargetId(target as SchemaManifestAppendTargetInput);
  }

  connectionId(target: unknown): string {
    return (target as SchemaManifestAppendTargetInput).connectionId;
  }

  async buildPlan(ctx: OpsPlanBuildContext): Promise<OpsPlanDraft> {
    const input = parseSchemaManifestAppendTarget(ctx.request);
    let plan: SchemaAppendPlan;
    try {
      plan = await planSchemaManifestAppend(
        ctx.projectRoot,
        input.connectionId,
        input.schemaName,
        input.table,
        input.yaml
      );
    } catch (error) {
      throw toOpsSchemaError(error);
    }
    const normalizedSchema = plan.schemaName;
    const id = schemaManifestTargetId(input);
    const groupId = `g:${id}`;
    const target: OpsPlanTarget = {
      id,
      groupId,
      connectionId: input.connectionId,
      payload: {
        connectionId: input.connectionId,
        schemaName: input.schemaName,
        table: input.table,
        yaml: input.yaml
      },
      before: {
        before_image_digest: plan.beforeDigest,
        manifest_path: plan.relPath,
        target_id: id
      },
      after: {
        schema_name: normalizedSchema,
        rel_path: plan.relPath,
        table: input.table,
        diff: plan.diff,
        proposed_yaml: plan.proposedYaml,
        warnings: plan.warnings,
        before_image_digest: plan.beforeDigest,
        target_id: id
      },
      blockers: [],
      writeSet: [plan.relPath],
      audit: {
        changeType: "semantic_table_append",
        assetKind: "semantic",
        targetId: id,
        filePath: plan.relPath,
        oldSummary: {
          manifest_path: plan.relPath,
          before_image_digest: plan.beforeDigest
        },
        newSummary: {
          tool_name: OPS_TOOL_SCHEMA_MANIFEST_APPLY,
          connection_id: input.connectionId,
          schema_name: normalizedSchema,
          table: input.table,
          file_path: plan.relPath,
          warning_codes: plan.warnings.map((warning) => warning.code)
        },
        diff: plan.diff
      }
    };
    return {
      perTarget: [target],
      groups: [{ id: groupId, memberIds: [id], sharedFiles: [plan.relPath] }],
      blockers: []
    };
  }

  async executeGroup(ctx: OpsGroupContext): Promise<Record<string, unknown>> {
    if (ctx.members.length !== 1) {
      throw preWriteFailure(
        new OpsSchemaManifestError(
          OPS_SCHEMA_MANIFEST_APPLY_CODES.invalidBody,
          "单次仅允许追加一张表",
          schemaAppendNextSteps(OPS_SCHEMA_MANIFEST_APPLY_CODES.invalidBody)
        ),
        "target_validation"
      );
    }
    const member = ctx.members[0]!;
    const input = member.payload as unknown as SchemaManifestAppendTargetInput;
    const expectedBefore = isPlainRecord(member.before)
      ? member.before.before_image_digest
      : undefined;
    // REQ-0264 F-04 / SC-08 — 提交执行同步写入 ops-step 账（`/admin/ops-steps` 可见）。
    const journal = getOpsStepJournal();
    const stepOpId = createOpsStepId();
    const stepOp = OPS_TOOL_SCHEMA_MANIFEST_APPLY;

    return await withOpsWriteLocks(
      {
        projectRoot: ctx.projectRoot,
        scopes: ["D", "P", "C", "L"],
        publishWindow: true,
        kind: "semantic_table_append"
      },
      async () => {
        const runGuarded = ctx.dataPlane?.runGuardedDependencyChange;
        if (
          ctx.dataPlane &&
          typeof runGuarded !== "function" &&
          typeof ctx.dataPlane.commitDependency !== "function"
        ) {
          throw opsDataPlaneActivationUnwiredError();
        }

        // C4.9 — 获锁后、任何不可逆写盘前复核权威（SC-06 顺序：先复核，再锁内重演）。
        const authorityDecision = await ctx.recheckAuthorityAfterLock?.();
        if (authorityDecision && !authorityDecision.ok) {
          throw new OpsAuthorityRecheckDeniedError(authorityDecision);
        }

        // 锁内从当前磁盘重新执行 planSchemaManifestAppend（不复用 preview 结果）。
        let plan: SchemaAppendPlan;
        try {
          plan = await planSchemaManifestAppend(
            ctx.projectRoot,
            input.connectionId,
            input.schemaName,
            input.table,
            input.yaml
          );
        } catch (error) {
          throw preWriteFailure(error, "locked_replan");
        }

        // before-image CAS：预览后 Manifest 变化 → 拒绝且零写入，指引重新预演。
        if (typeof expectedBefore !== "string" || plan.beforeDigest !== expectedBefore) {
          throw preWriteFailure(
            new OpsSchemaManifestError(
              OPS_SCHEMA_MANIFEST_APPLY_CODES.confirmDigestMismatch,
              "Schema Manifest 在预览后发生变化（before-image 摘要失配），请重新预演后再提交",
              ["重新调用 gov_schema_manifest_apply（dry_run: true）获取最新计划"],
              409
            ),
            "locked_replan"
          );
        }

        const normalizedSchema = plan.schemaName;
        const conn = input.connectionId;
        const table = input.table;
        const relPath = plan.relPath;

        let preImage: { text: string; existed: boolean };
        try {
          preImage = await readManifestText(ctx.projectRoot, relPath);
        } catch (error) {
          throw preWriteFailure(error, "locked_replan");
        }

        const state: SchemaAppendGroupState = {
          wrote: false,
          preImage: preImage.text,
          preImageExisted: preImage.existed,
          relPath
        };
        GROUP_STATES.set(ctx.executionId, state);

        const nextSteps = [
          `PUT /api/connections/${conn}/enabled-tables`,
          "POST /api/semantic-assets/reindex"
        ];
        const writtenFiles = [relPath];
        let changedFileDiffs: unknown = [];
        let validation: unknown = null;

        const makeRecoveryError = (failedStage: string, cause: unknown): Error => {
          const message = cause instanceof Error ? cause.message : String(cause);
          return Object.assign(new Error(`${OPS_SCHEMA_MANIFEST_APPLY_CODES.postWriteFailed}:${failedStage}`), {
            code: OPS_SCHEMA_MANIFEST_APPLY_CODES.postWriteFailed,
            opsOutcome: Outcome.recoveryRequired({
              detail: {
                code: OPS_SCHEMA_MANIFEST_APPLY_CODES.postWriteFailed,
                failed_stage: failedStage,
                failedStage,
                message,
                schema_name: normalizedSchema,
                rel_path: relPath,
                table,
                writtenFiles,
                changedFiles: changedFileDiffs,
                validation,
                warnings: plan.warnings,
                nextSteps
              }
            })
          });
        };

        const writeAndPublish = async (): Promise<void> => {
          await journal.runStep({
            op: stepOp,
            opId: stepOpId,
            step: "write_config",
            body: () =>
              writeSchemaManifestAppendLocked(
                ctx.projectRoot,
                conn,
                normalizedSchema,
                table,
                plan,
                mcpActor(ctx.actor),
                { auditMode: "caller_owned" }
              )
          });
          state.wrote = true;
          ctx.setEffectPhase(member.id, "written");

          try {
            await journal.runStep({
              op: stepOp,
              opId: stepOpId,
              step: "catalog_reload",
              body: () => reloadCatalog(ctx.projectRoot)
            });
          } catch (error) {
            throw makeRecoveryError("reloadCatalog", error);
          }

          let rawValidation: ValidationResult | undefined;
          let publishStage = "validateSource";
          try {
            await journal.runStep({
              op: stepOp,
              opId: stepOpId,
              step: "policy_commit",
              body: async () => {
                publishStage = "validateSource";
                rawValidation = await validateSource(ctx.projectRoot, conn, normalizedSchema, table);
                if (isPlainRecord(rawValidation) && rawValidation.ok === false) {
                  validation = rawValidation;
                  throw new Error("validateSource 返回 ok=false");
                }

                publishStage = "applySharedSemanticLegality";
                validation = await applySharedSemanticLegality(
                  ctx.projectRoot,
                  { connectionId: conn, schema: normalizedSchema, table },
                  rawValidation!
                );
                if (isPlainRecord(validation) && validation.ok === false) {
                  throw new Error("applySharedSemanticLegality 返回 ok=false");
                }

                publishStage = "changedFiles";
                changedFileDiffs = await changedFiles(ctx.projectRoot, [{ filePath: relPath }]);
              }
            });
          } catch (error) {
            throw makeRecoveryError(publishStage, error);
          }
        };

        const markActivated = () => {
          ctx.setEffectPhase(member.id, "activated");
        };

        const dataPlaneFiles = [{ path: relPath, sha256: sha256Hex(plan.proposedYaml) }];

        if (typeof runGuarded === "function") {
          const guardInput: OpsGuardedDependencyChangeInput = {
            kind: "semantic",
            executionId: ctx.executionId,
            connections: [conn],
            files: dataPlaneFiles
          };
          let effectInvoked = false;
          const effect = async (): Promise<void> => {
            if (effectInvoked) throw new Error("schema_manifest_effect_already_invoked");
            effectInvoked = true;
            await writeAndPublish();
          };
          let authorized: boolean | "replayed";
          try {
            authorized = await runGuarded(guardInput, effect);
          } catch (guardErr) {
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
            throw opsDataPlaneGuardRejectedError(new Error("guard authorized without running effect"));
          }
          markActivated();
        } else {
          await writeAndPublish();
          if (ctx.dataPlane) {
            const commitDependency = ctx.dataPlane.commitDependency;
            if (!commitDependency) throw opsDataPlaneActivationUnwiredError();
            const dependency: OpsCapturedDataPlaneDependency = {
              kind: "semantic",
              executionId: ctx.executionId,
              connections: [conn],
              files: dataPlaneFiles
            };
            let receipt: unknown;
            try {
              receipt = await commitDependency(dependency);
            } catch (dependencyErr) {
              throw Object.assign(
                opsDataPlaneDependencyUnconfirmedError(dependencyErr),
                {
                  opsOutcome: Outcome.recoveryRequired({
                    detail: {
                      code: "data_plane_dependency_unconfirmed",
                      failed_stage: "split_runtime_activation",
                      failedStage: "split_runtime_activation",
                      schema_name: normalizedSchema,
                      rel_path: relPath,
                      table,
                      writtenFiles,
                      changedFiles: changedFileDiffs,
                      validation,
                      warnings: plan.warnings,
                      nextSteps
                    }
                  })
                }
              );
            }
            if (!receipt) {
              throw Object.assign(opsDataPlaneDependencyUnconfirmedError(), {
                opsOutcome: Outcome.recoveryRequired({
                  detail: {
                    code: "data_plane_dependency_unconfirmed",
                    failed_stage: "split_runtime_activation",
                    failedStage: "split_runtime_activation",
                    schema_name: normalizedSchema,
                    rel_path: relPath,
                    table,
                    writtenFiles,
                    changedFiles: changedFileDiffs,
                    validation,
                    warnings: plan.warnings,
                    nextSteps
                  }
                })
              });
            }
          }
          markActivated();
        }

        return {
          schema_name: normalizedSchema,
          rel_path: relPath,
          table,
          writtenFiles,
          changedFiles: changedFileDiffs,
          validation,
          warnings: plan.warnings,
          nextSteps,
          before_image_digest: plan.beforeDigest
        };
      }
    );
  }

  async rollbackGroup(ctx: OpsGroupContext): Promise<OpsRollbackResult> {
    const state = GROUP_STATES.get(ctx.executionId);
    if (!state || !state.wrote) return { complete: true };
    try {
      const paths = await loadContentPaths();
      if (state.preImageExisted) {
        await safeWriteAtomic(paths, ctx.projectRoot, state.relPath, state.preImage);
      } else {
        const { safeRemove } = await import("../fs-safe.js");
        await safeRemove(paths, ctx.projectRoot, state.relPath);
      }
      state.wrote = false;
      for (const member of ctx.members) ctx.setEffectPhase(member.id, "none");
      return { complete: true };
    } catch (error) {
      return { complete: false, detail: String(error) };
    }
  }

  async discardGroup(ctx: OpsGroupContext): Promise<void> {
    GROUP_STATES.delete(ctx.executionId);
  }

  async finalizeGroup(ctx: OpsGroupContext): Promise<void> {
    GROUP_STATES.delete(ctx.executionId);
  }

  async verifyGroup(ctx: OpsGroupContext): Promise<OpsGroupVerifyResult> {
    const members: OpsGroupVerifyResult["members"] = [];
    for (const member of ctx.members) {
      const input = member.payload as unknown as SchemaManifestAppendTargetInput;
      try {
        const { doc } = await readYamlDocument(ctx.projectRoot, member.writeSet[0] ?? "");
        const tables = valueAsRecord(valueAsRecord(doc.toJSON()).tables);
        members.push({
          id: member.id,
          state: tables[input.table] ? "succeeded" : "failed"
        });
      } catch {
        members.push({ id: member.id, state: "unknown", detail: "schema_manifest_unreadable" });
      }
    }
    return { members };
  }
}
