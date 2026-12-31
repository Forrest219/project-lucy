/**
 * L25-16 — 控制面工具层（Spec §3.5 / §6.1，S2 第 1 项）。
 *
 * 职责：
 * 1. **工具描述**——供 MCP `tools/list` 注入（只暴露已登记的控制面工具）。
 * 2. **入参校验**——`targets` / `dry_run` / `idempotency_key` / `plan_id` / `confirm_digest`。
 * 3. **统一信封**——`{ ok, data | error }`（与既有 WebUI API 一致）。
 *
 * 调用流程（Spec §6.1）：
 * ```
 * 分类 → 全局禁用 → 身份 → 角色解析 → ops 授权 → 目标解析 → 逐对象完整匹配
 *      → 委托（owner-only）→ 写类前置 → preview / commit
 * ```
 *
 * ⚠️ 本模块**不**持有 ktx 写锁，也不做任何文件写——写路径全部在
 * `ops-batch.ts` 的组级执行里（锁内完成）。
 *
 * REQ-0171 T08：`authority`（{@link OpsToolAuthority}）为内部快照权威端口——
 * 拆分运行时控制面按**同一份已验证快照**传入身份＋Role grant＋吊销判定；
 * 显式提供即禁止 `getAccessConfig()` YAML 回落，不可用即 fail closed。
 */

import { authoringContext } from "./authoring-context.js";
import { shouldRunDirectPreviewAuthoring } from "./authoring-routing.js";
import { semanticPublishDescriptor } from "./ops-semantic-plan-adapter.js";
import { roleRecoveryAdapters, roleDescriptors, roleToolNames, invokeDelegatedRole } from "./delegated-role.js";
import { tokenApplyName, tokenRecoveryAdapter, invokeTokenChange } from "./delegated-token.js";
import { agentApplyName, agentRecoveryAdapter, invokeAgentChange } from "./delegated-agent.js";
import { CONTROL_PLANE_TOOLS, getOpsToolSpec, type OpsToolSpec } from "./control-plane.js";
import {
  runOpsCommit,
  runOpsPreview,
  type OpsAuthorityRecheckDecision,
  type OpsDataPlaneRuntimeHook,
  type OpsGroupAuthorityRecheck,
  type OpsPreviewOptions,
  type OpsToolAdapter
} from "./ops-batch.js";
import {
  CONFIG_PREPARE_TOOL_NAME,
  authorizeOpsTargets,
  collectOpsGrants,
  hasConfigPrepareSurface,
  opsToolsFromGrants,
  WAVE_A_OPS_WRITE_TOOL_NAMES,
  type OpsGrant
} from "./ops-grants.js";
import { configPrepareDescriptor, invokeConfigPrepare } from "./authoring-prepare.js";
import { resolveToolOrAlias, type ToolProfile } from "../mcp/tool-registry.js";
import { enforceOwnerOnly } from "./ops-delegation.js";
import { opsDeny, opsOk, type OpsEnvelope } from "./ops-envelope.js";
import { OpsConnectionTablesAdapter } from "./ops-ktx-batch.js";
import { OpsSourceImportAdapter } from "./ops-source-batch.js";
import {
  OPS_SCHEMA_MANIFEST_APPLY_CODES,
  OPS_TOOL_SCHEMA_MANIFEST_APPLY,
  OpsSchemaManifestApplyAdapter,
  schemaAppendCommitRequestMatchesPlan,
  schemaAppendNextSteps
} from "./ops-schema-manifest-append.js";
import {
  extractSemanticReadConnectionId,
  invokeSemanticReadTool
} from "./ops-semantic-read.js";
import {
  OPS_CONCEPT_SCAN,
  assertConceptCommitRequestMatchesPlan,
  conceptWriteAdapters,
  preloadConceptRuntimeModules
} from "./concepts-adapter.js";
import { invokeConceptReadTool, rejectConceptRootOverrides } from "./concepts-read.js";
import type { OpsPlan } from "./ops-batch.js";
import {
  getOpsDatabase,
  loadOperationMembers,
  loadOperationRow,
  loadPlanRow,
  operationKey,
  type OpsTargetRecord
} from "./ops-idempotency.js";
import { invokeProbeTool, probeDescriptors } from "./probes/registry.js";
import {
  OPS_TOOL_WIKI_ACCESS,
  OPS_TOOL_WIKI_CONTENT,
  OpsWikiAccessAdapter,
  OpsWikiContentAdapter,
  WIKI_OPS_WRITE_TOOL_NAMES,
  wikiCommitRequestMatchesPlan
} from "./wiki-adapter.js";

export const OPS_TOOL_CONNECTION_TABLES = "lucy_ops_connection_tables";
export const OPS_TOOL_SOURCE_IMPORT = "lucy_ops_source_import";
export const OPS_TOOL_CONCEPT_LIST = "lucy_ops_concept_list";
export const OPS_TOOL_CONCEPT_SHOW = "lucy_ops_concept_show";
export const OPS_TOOL_CONCEPT_SUMMARY = "lucy_ops_concept_summary";
export const OPS_TOOL_CONCEPT_SCAN = OPS_CONCEPT_SCAN;
export const OPS_TOOL_CONCEPT_SET_CANONICAL = "lucy_ops_concept_set_canonical";
export const OPS_TOOL_CONCEPT_REJECT = "lucy_ops_concept_reject";
export const OPS_TOOL_SOURCE_SEMANTIC_GET = "gov_source_semantic_get";
export const OPS_TOOL_CONFIG_PREPARE = CONFIG_PREPARE_TOOL_NAME;
export { OPS_TOOL_SCHEMA_MANIFEST_APPLY };

/** 控制面工具的稳定拒绝码（Spec §3.5 / §6.1）。 */
export const OPS_TOOL_CODES = {
  notControlPlane: "tool_not_control_plane",
  agentDisabled: "ops_agent_disabled",
  idempotencyKeyRequired: "ops_idempotency_key_required",
  planIdRequired: "ops_plan_id_required",
  confirmDigestRequired: "ops_confirm_digest_required"
} as const;

/**
 * 幂等键与 `forwardControlTool`／`unavailable()` 回落对齐：trim 后非空且 ≤256，
 * 且不含控制字符。超限或非法键在写者入口早拒，避免成交回执 `operationId`
 * 与丢包 UNAVAILABLE 详情（仅透传 ≤256）对账分裂。
 */
export const OPS_IDEMPOTENCY_KEY_MAX_LENGTH = 256;

export function normalizeOpsIdempotencyKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim();
  if (!key || key.length > OPS_IDEMPOTENCY_KEY_MAX_LENGTH) return null;
  // 拒绝 C0／DEL，避免写进回执／日志；允许 Unicode 可打印业务键。
  if (/[\u0000-\u001F\u007F]/.test(key)) return null;
  return key;
}

const ADAPTERS = new Map<string, OpsToolAdapter>([
  ...roleRecoveryAdapters.map(adapter => [adapter.toolName, adapter] as const),
  [agentApplyName, agentRecoveryAdapter],
  [tokenApplyName, tokenRecoveryAdapter],
  [OPS_TOOL_CONNECTION_TABLES, new OpsConnectionTablesAdapter()],
  [OPS_TOOL_SOURCE_IMPORT, new OpsSourceImportAdapter()],
  [OPS_TOOL_SCHEMA_MANIFEST_APPLY, new OpsSchemaManifestApplyAdapter()],
  [OPS_TOOL_WIKI_CONTENT, new OpsWikiContentAdapter()],
  [OPS_TOOL_WIKI_ACCESS, new OpsWikiAccessAdapter()],
  ...conceptWriteAdapters.map((adapter) => [adapter.toolName, adapter] as const)
]);

export function opsAdapterFor(toolName: string): OpsToolAdapter | undefined {
  return ADAPTERS.get(toolName);
}

/** MCP `tools/list` 用的工具描述（只含已登记的控制面工具）。 */
export function opsToolDescriptors(): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
  return [
    semanticPublishDescriptor,
    // REQ-0375 — 派生准备入口：描述以 TOOL_REGISTRY 条目为单一来源（双 profile 同名同述）。
    {
      ...configPrepareDescriptor,
      description:
        resolveToolOrAlias(configPrepareDescriptor.name)?.entry.description ??
        configPrepareDescriptor.description
    },
    {
      name: OPS_TOOL_CONNECTION_TABLES,
      description:
        "批量维护连接的启用表范围 / 移除 Schema（控制面工具）。只改 ktx.yaml，不删除语义文件。" +
        "整批全成或全拒：任一连接校验失败或检测到外部修改，整批不写。" +
        "入参：{ targets: [{ connectionId, enabledTables? , removeSchema? }], dry_run?, idempotency_key?, plan_id?, confirm_digest? }",
      inputSchema: {
        type: "object",
        properties: {
          targets: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              properties: {
                connectionId: { type: "string" },
                enabledTables: { type: "array", items: { type: "string" } },
                removeSchema: { type: "string" }
              },
              required: ["connectionId"],
              additionalProperties: false
            }
          },
          dry_run: { type: "boolean" },
          idempotency_key: { type: "string" },
          plan_id: { type: "string" },
          confirm_digest: { type: "string" }
        },
        required: ["targets"],
        additionalProperties: false
      }
    },
    {
      name: OPS_TOOL_SOURCE_IMPORT,
      description:
        "批量导入源表语义 / 版本回滚（控制面工具）。写集相交的目标构成一个原子组，" +
        "组内全成或全败，组间可部分成功并重放。版本回滚经导入写服务落盘。" +
        "入参：{ targets: [{ connectionId, schema, table, yaml?, action?, versionId? }], dry_run?, idempotency_key?, plan_id?, confirm_digest? }",
      inputSchema: {
        type: "object",
        properties: {
          targets: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              properties: {
                connectionId: { type: "string" },
                schema: { type: "string" },
                table: { type: "string" },
                yaml: { type: "string" },
                action: { type: "string", enum: ["import", "restore"] },
                versionId: { type: "string" },
                sourceFileName: { type: "string" }
              },
              required: ["connectionId", "schema", "table"],
              additionalProperties: false
            }
          },
          dry_run: { type: "boolean" },
          idempotency_key: { type: "string" },
          plan_id: { type: "string" },
          confirm_digest: { type: "string" }
        },
        required: ["targets"],
        additionalProperties: false
      }
    },
    {
      name: OPS_TOOL_CONCEPT_LIST,
      description: "概念注册表列表（只读，无计划机）。",
      inputSchema: { type: "object", properties: {}, additionalProperties: false }
    },
    {
      name: OPS_TOOL_CONCEPT_SHOW,
      description: "概念详情（只读）。入参：{ concept_id }",
      inputSchema: {
        type: "object",
        properties: { concept_id: { type: "string" } },
        required: ["concept_id"],
        additionalProperties: false
      }
    },
    {
      name: OPS_TOOL_CONCEPT_SUMMARY,
      description: "概念汇总（只读）。可选 concept_id。",
      inputSchema: {
        type: "object",
        properties: { concept_id: { type: "string" } },
        additionalProperties: false
      }
    },
    {
      name: OPS_TOOL_CONCEPT_SCAN,
      description:
        "扫描候选绑定（写，preview→commit）。dry_run 预览；commit 执行计划内全部目标。" +
        "可选 whitelist_ref（仅 seed）。",
      inputSchema: {
        type: "object",
        properties: {
          dry_run: { type: "boolean" },
          whitelist_ref: { type: "string" },
          idempotency_key: { type: "string" },
          plan_id: { type: "string" },
          confirm_digest: { type: "string" }
        },
        additionalProperties: false
      }
    },
    {
      name: OPS_TOOL_CONCEPT_SET_CANONICAL,
      description:
        "设定权威绑定（写，preview→commit）。入参：concept_id、binding_id、summary。",
      inputSchema: {
        type: "object",
        properties: {
          concept_id: { type: "string" },
          binding_id: { type: "string" },
          summary: { type: "string" },
          dry_run: { type: "boolean" },
          idempotency_key: { type: "string" },
          plan_id: { type: "string" },
          confirm_digest: { type: "string" }
        },
        required: ["concept_id", "binding_id", "summary"],
        additionalProperties: false
      }
    },
    {
      name: OPS_TOOL_CONCEPT_REJECT,
      description: "拒绝绑定（写，preview→commit）。入参：concept_id、binding_id。",
      inputSchema: {
        type: "object",
        properties: {
          concept_id: { type: "string" },
          binding_id: { type: "string" },
          dry_run: { type: "boolean" },
          idempotency_key: { type: "string" },
          plan_id: { type: "string" },
          confirm_digest: { type: "string" }
        },
        required: ["concept_id", "binding_id"],
        additionalProperties: false
      }
    },
    {
      name: OPS_TOOL_WIKI_CONTENT,
      description:
        "配置助手 Wiki 正文写工具（preview → commit）：upload（对齐 /api/wiki/upload/*）、" +
        "单篇 create/update（对齐 PUT /api/wiki/:key）、指定版本 restore。已有文档保留当前读者；" +
        "落盘前全量展开校验（all-or-nothing），任一越界/非法路径/zip-slip/符号链接/版本冲突整批拒绝。" +
        "新建需显式传 expected: null（或 must_not_exist: true），allowed_roles 须与所有者预设一致。无预设请由有权管理员在 Wiki 页面预建受限文档。",
      inputSchema: {
        type: "object",
        properties: {
          operation: { type: "string", enum: ["upload", "create", "update", "restore"] },
          targets: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              properties: {
                key: { type: "string" },
                operation: { type: "string", enum: ["upload", "create", "update", "restore"] },
                markdown: { type: "string" },
                content: { type: "string" },
                frontmatter: { type: "object" },
                mode: { type: "string", enum: ["create", "replace"] },
                expected: { type: ["string", "null"] },
                expected_version: { type: "string" },
                must_not_exist: { type: "boolean" },
                version_id: { type: "string" },
                source_file_name: { type: "string" },
                entry_type: { type: "string", enum: ["file"] },
                confirmed_empty: { type: "boolean" },
                confirmed_all: { type: "boolean" }
              },
              required: ["key"],
              additionalProperties: true
            }
          },
          dry_run: { type: "boolean" },
          idempotency_key: { type: "string" },
          plan_id: { type: "string" },
          confirm_digest: { type: "string" }
        },
        required: ["targets"],
        additionalProperties: false
      }
    },
    {
      name: OPS_TOOL_WIKI_ACCESS,
      description:
        "配置助手 Wiki 对象访问授权批量变更（preview → commit）：包装 " +
        "/api/wiki/access/batch/preview|commit。与正文写工具严格分授；受 Grant 的 " +
        "allowed_target_roles 上限与每篇 expected_version 乐观并发约束；扩权为所有角色可见" +
        "须显式 confirmed_all。",
      inputSchema: {
        type: "object",
        properties: {
          items: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              properties: {
                key: { type: "string" },
                expected_version: { type: "string" }
              },
              required: ["key", "expected_version"],
              additionalProperties: false
            }
          },
          action: {
            type: "object",
            properties: {
              mode: { type: "string", enum: ["add", "replace"] },
              role_ids: { type: "array", items: { type: "string" } },
              allowed_roles: { type: "array", items: { type: "string" } }
            },
            required: ["mode"],
            additionalProperties: false
          },
          confirmed_empty: { type: "boolean" },
          confirmed_all: { type: "boolean" },
          operation_id: { type: "string" },
          dry_run: { type: "boolean" },
          idempotency_key: { type: "string" },
          plan_id: { type: "string" },
          confirm_digest: { type: "string" }
        },
        required: ["items", "action"],
        additionalProperties: false
      }
    },
    {
      name: OPS_TOOL_SCHEMA_MANIFEST_APPLY,
      description:
        "Schema Manifest 单表追加（preview → commit，create-only）。入参全 snake_case：" +
        "{ connection_id, schema_name, table, yaml, dry_run?, plan_id?, confirm_digest?, idempotency_key? }。" +
        "省略 dry_run 默认预演（true），零磁盘写入；提交需 plan_id / confirm_digest / idempotency_key。" +
        "单次仅一张表，不提供 tables[] 批量入参。",
      inputSchema: {
        type: "object",
        properties: {
          connection_id: { type: "string" },
          schema_name: { type: "string" },
          table: { type: "string" },
          yaml: { type: "string" },
          dry_run: { type: "boolean" },
          plan_id: { type: "string" },
          confirm_digest: { type: "string" },
          idempotency_key: { type: "string" }
        },
        required: ["connection_id", "schema_name", "table", "yaml"],
        additionalProperties: false
      }
    },
    {
      name: OPS_TOOL_SOURCE_SEMANTIC_GET,
      description:
        "单表语义只读查询（无副作用、零客户库连接）。入参全 snake_case：" +
        "{ connection_id, view?: list|detail|history|diff, schema_name?, table_name?, " +
        "version_id?, compare_version_id?, candidate_yaml?, limit?, cursor? }。" +
        "history / diff 仅覆盖 per-table overlay 版本（5 版保留期）；" +
        "单次返回 ≤ 256 KiB，candidate_yaml ≤ 64 KiB。",
      inputSchema: {
        type: "object",
        properties: {
          connection_id: { type: "string" },
          view: { type: "string", enum: ["list", "detail", "history", "diff"] },
          schema_name: { type: "string" },
          table_name: { type: "string" },
          version_id: { type: "string" },
          compare_version_id: { type: "string" },
          candidate_yaml: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 200 },
          cursor: { type: "string" }
        },
        required: ["connection_id"],
        additionalProperties: false
      }
    },
    ...roleDescriptors(),
    {
      name: agentApplyName, description: getOpsToolSpec(agentApplyName)!.description,
      inputSchema: {
        type: "object", additionalProperties: false,
        required: ["action", "target_id"],
        properties: {
          action: { type: "string", enum: ["toggle", "bind", "constraints"] }, target_id: { type: "string", minLength: 1 },
          role_ids: { type: "array", items: { type: "string" }, minItems: 1 },
          constraint: { type: "object", required: ["connection_id", "source", "column", "values"], additionalProperties: false,
            properties: { connection_id: { type: "string" }, source: { type: "string" }, column: { type: "string" },
              values: { type: "array", items: { type: "string" }, minItems: 1 } } },
          enabled: { type: "boolean" }, dry_run: { type: "boolean", default: true },
          plan_id: { type: "string" }, confirm_digest: { type: "string" }, idempotency_key: { type: "string" }
        }
      }
    },
    {
      name: tokenApplyName, description: getOpsToolSpec(tokenApplyName)!.description,
      inputSchema: {
        type: "object", additionalProperties: false, required: ["action", "target_id"],
        properties: {
          action: { type: "string", enum: ["issue", "renew", "revoke"] }, target_id: { type: "string" },
          token_id: { type: "string" }, expires_at: { type: "string" }, label: { type: "string" },
          recipient_uid: { type: "string" }, channel_id: { type: "string" }, dry_run: { type: "boolean", default: true },
          plan_id: { type: "string" }, confirm_digest: { type: "string" }, idempotency_key: { type: "string" }
        }
      }
    },
    ...CONTROL_PLANE_TOOLS.filter(tool => tool.delegatedRead).map(({ name, description }) => ({
      name, description,
      inputSchema: {
        type: "object", additionalProperties: false,
        properties: {
          view: { type: "string", enum: name === "gov_role_read" ? ["list", "detail", "impact"] : ["list", "detail"] },
          target_id: { type: "string", minLength: 1 }
        }
      }
    })),
    ...probeDescriptors()
  ];
}

// ─── 身份与授权上下文 ─────────────────────────────────────────────────────────

export interface OpsActorContext {
  actor: string;
  delegatedFrom: string | null;
  grants: OpsGrant[];
}

/** access.yaml 的最小视图——避免 import `proxy/identity.ts` 的内部类型。 */
interface OpsAccessUserLike {
  id: string;
  enabled?: boolean;
  role?: string | null;
  roles?: unknown;
  delegated_from?: string | null;
}

/**
 * 解析调用者的控制面上下文：actor / 委托人 / ops grant。
 *
 * ⚠️ 角色解析失败（`role` 与 `roles` 同时声明）直接拒绝，**不猜默认**。
 */
export async function resolveOpsActorContext(
  userId: string,
  captureGeneration?: (generation: string) => void
): Promise<
  { ok: true; context: OpsActorContext } | { ok: false; code: string; message?: string }
> {
  const { getAccessConfig } = await import("../proxy/identity.js");
  const { resolveRoleIds } = await import("../proxy/acl.js");
  const config = await getAccessConfig();
  if (captureGeneration) {
    // Bind the decision to the exact configuration used for the grants below.
    // A reload between reads must never attribute this operation to the new policy.
    try {
      const { computeAccessConfigDigest, getPolicyRuntimeStatus } = await import("../proxy/acl.js");
      const { policyVersion, accessConfigDigest } = getPolicyRuntimeStatus();
      if (policyVersion && accessConfigDigest && computeAccessConfigDigest(config) === accessConfigDigest) {
        captureGeneration(`${policyVersion}+${accessConfigDigest}`);
      }
    } catch {
      // Absence is handled by the authoring audit fallback, not a fabricated generation.
    }
  }
  const user = (config.users ?? []).find((item: OpsAccessUserLike) => item.id === userId);
  if (!user) return { ok: false, code: OPS_TOOL_CODES.agentDisabled };
  if (user.enabled === false) return { ok: false, code: OPS_TOOL_CODES.agentDisabled };

  const roleIds = resolveRoleIds(user as { role?: string | null; roles?: unknown });
  if (!roleIds.ok) {
    return { ok: false, code: roleIds.reason, message: "角色解析失败" };
  }
  const grants = collectOpsGrants(
    config as unknown as Parameters<typeof collectOpsGrants>[0],
    roleIds.roleIds
  );
  return {
    ok: true,
    context: {
      actor: userId,
      delegatedFrom: typeof user.delegated_from === "string" ? user.delegated_from : null,
      grants
    }
  };
}

// ─── 快照权威端口（REQ-0171 T08 / REQ-0161 纯 MCP 控制面写前置，P0）────────────────

/**
 * 权威不可用的稳定拒绝码——与转发层 `unavailable` 同码，客户端按可重试处理
 * （保留原幂等键重试）。
 */
export const OPS_AUTHORITY_UNAVAILABLE = "ACCESS_CONTROL_WRITER_UNAVAILABLE";

/** 权威解析调用者上下文的结果；判定码与 {@link resolveOpsActorContext} 对齐。 */
export type OpsAuthorityActorContextResult =
  | { ok: true; context: OpsActorContext }
  | { ok: false; code: string; message?: string; detail?: Record<string, unknown> };

/**
 * 内部权威端口：**只在控制面进程内构造与流转**——不跨 IPC 序列化、不含原始 Token、
 * 不向工具层外暴露任何权威字段。
 *
 * 背景：拆分运行时里，`controlTool.invoke` 处理端按**已验证快照**复核 token 身份，
 * 而旧路径的 `invokeOpsTool` 仍独立读取运行时 `getAccessConfig()`（YAML）解析角色
 * 授权——两个权威来源可能不一致（陈旧 YAML 误放行／误拒）。本端口把**同一份**
 * 已验证快照同时用于 ① token 身份复核、② 当前已提交 Role grant、③ 吊销判定，
 * 再交给既有 `authorizeOpsTargets` 授权链路与 `runOpsCommit`。
 *
 * 合同：显式提供的权威**禁止 YAML 回落**；权威不可用 → fail closed
 * （{@link OPS_AUTHORITY_UNAVAILABLE}，可重试），绝不放行。
 */
export interface OpsToolAuthority {
  /** Internal immutable generation of the authenticated split-channel snapshot. */
  authoringGeneration?(): string;
  /** 快照内复核 token 身份（含吊销）；吊销／未知／快照不可解析 → `null`。 */
  authenticateToken(tokenHash: string): Promise<string | null>;
  /** Read a verified in-process snapshot. Never serialize this or fall back to disk. */
  governanceSnapshot?(actor: string): Promise<import("../proxy/identity.js").AccessConfig | null>;
  /** 快照内解析调用者当前已提交的角色 grant；绝不读取运行时 YAML。 */
  resolveActor(userId: string): Promise<OpsAuthorityActorContextResult>;
  /**
   * 写组权威终判（可选；REQ-0171 T08 生产权威审查）：在写前早拒与适配器持锁
   * 后的后锁终判两处被调用。**实现方必须重载当前已选中的权威**（最新现读），
   * 复核 ① 最新已提交＋已激活证明在场、② 原始 tokenHash → 同一 Agent、
   * ③ 精确工具授权（逐对象完整匹配）。
   *
   * 合同：
   * - fail closed：读不到当前权威／活跃证明不可用 → 可重试不可用拒绝
   *   （{@link OPS_AUTHORITY_UNAVAILABLE}，retryable: true）；吊销／改判／
   *   授权漂移 → 不可重试拒绝；判定只携带稳定原因码＋可重试位（不得含内部
   *   路径、摘要或异常细节——resource output 保持不变）；
   * - 只读、不取任何锁（该端口同时服务适配器已持锁位置的后锁回调）；
   * - **不得**以启动期快照／绑定初始快照充当当前权威证明；
   * - 预览与读路径**不使用**本方法——它们由 `resolveActor` 的调用初始快照
   *   合同服务（「初始快照 auth/role 即预览的当前」）。
   */
  confirmWrite?(input: OpsWriteConfirmationInput): Promise<OpsAuthorityRecheckDecision>;
}

/** {@link OpsToolAuthority.confirmWrite} 的输入：全部来自本次调用绑定。 */
export interface OpsWriteConfirmationInput {
  /** 原始调用者（与原始 tokenHash 同源，通道已验证一致）。 */
  actor: string;
  /** 本次提交的工具（逐对象完整匹配的判定对象）。 */
  tool: OpsToolSpec;
  /** 本组本次 attempt 认领成员的授权判定目标。 */
  targets: ReadonlyArray<{
    id: string;
    connectionId: string;
    wikiKey?: string;
    wikiInitialReaders?: string;
    targetRoles?: readonly string[];
  }>;
}

/** `createSnapshotOpsAuthority` 的输入：一份已通过冷读证明验证的快照原文。 */
export interface OpsAuthoritySnapshotSource {
  /** 已验证快照的 `access.yaml` 原文（与 token 复核同一份，不得另读）。 */
  raw: string;
  /**
   * 同一快照内**已验证**的吊销 Token 哈希集合——必填。
   * 空数组表示「已验证的空集」（与权威存储的空集语义一致）；**禁止省略**，
   * 杜绝把「没读到吊销表」静默当成「没有吊销」。
   */
  revokedTokenHashes: Iterable<string>;
}

function authorityUnavailable(): OpsAuthorityActorContextResult {
  return { ok: false, code: OPS_AUTHORITY_UNAVAILABLE, detail: { retryable: true } };
}

/**
 * 显式不可用的权威——一切解析 fail closed：身份不可确认、授权不可用，
 * **绝不**回落运行时 YAML。
 */
export function unavailableOpsAuthority(): OpsToolAuthority {
  return {
    async authenticateToken() {
      return null;
    },
    async resolveActor() {
      return authorityUnavailable();
    }
  };
}

/**
 * 从**一份已验证快照**创建权威：身份、角色 grant 与吊销全部同源。
 * 快照原文解析失败 → 该权威整体不可用（fail closed），不误判为「身份无效」。
 */
export function createSnapshotOpsAuthority(snapshot: OpsAuthoritySnapshotSource): OpsToolAuthority {
  interface LoadedAuthority {
    resolveToken(tokenHash: string): string | null;
    config: import("../proxy/identity.js").AccessConfig;
  }
  let loaded: Promise<LoadedAuthority | null> | undefined;
  const load = (): Promise<LoadedAuthority | null> => {
    loaded ??= (async () => {
      try {
        const identity = await import("../proxy/identity.js");
        const config = identity.parseAccessConfigText(snapshot.raw);
        const verifier = identity.createConfirmedTokenHashResolver(
          config,
          snapshot.revokedTokenHashes
        );
        return {
          config,
          resolveToken(tokenHash: string): string | null {
            const result = verifier(tokenHash);
            return result.ok ? result.identity.userId : null;
          }
        };
      } catch {
        return null;
      }
    })();
    return loaded;
  };

  return {
    async governanceSnapshot() {
      return (await load())?.config ?? null;
    },
    async authenticateToken(tokenHash) {
      const resolved = await load();
      if (!resolved) return null;
      return resolved.resolveToken(tokenHash);
    },
    async resolveActor(userId) {
      const resolved = await load();
      if (!resolved) return authorityUnavailable();
      const config = resolved.config;
      const user = (config.users ?? []).find(
        (item) => (item as OpsAccessUserLike).id === userId
      ) as OpsAccessUserLike | undefined;
      if (!user) return { ok: false, code: OPS_TOOL_CODES.agentDisabled };
      if (user.enabled === false) return { ok: false, code: OPS_TOOL_CODES.agentDisabled };
      try {
        const { resolveRoleIds } = await import("../proxy/acl.js");
        const roleIds = resolveRoleIds(user as { role?: string | null; roles?: unknown });
        if (!roleIds.ok) {
          return { ok: false, code: roleIds.reason, message: "角色解析失败" };
        }
        const grants = collectOpsGrants(
          config as unknown as Parameters<typeof collectOpsGrants>[0],
          roleIds.roleIds
        );
        return {
          ok: true,
          context: {
            actor: userId,
            delegatedFrom: typeof user.delegated_from === "string" ? user.delegated_from : null,
            grants
          }
        };
      } catch {
        return authorityUnavailable();
      }
    }
  };
}

/**
 * 逐次刷新的权威：每次解析都重新读取权威后端（即「当前已验证快照」），
 * 读取失败 → 不可用 fail closed；**绝不回退到任何既有／陈旧快照**。
 *
 * 与 {@link createSnapshotOpsAuthority} 的分工：
 * - `createSnapshotOpsAuthority` 绑定**一份**已验证快照——用于把同一份证据贯穿
 *   身份复核与授权解析（以及测试）；
 * - `createRefreshingOpsAuthority` 每次现读——用于 commit 阶段逐组复核
 *   （写前早拒与适配器后锁回调）需要的「当前已提交」判定。
 */
export function createRefreshingOpsAuthority(reader: {
  /** 读取当前已验证快照；不可解析 / 未验证 / 需要恢复 → `null`（一律按不可用处理）。 */
  readSnapshot:
    | (() => Promise<OpsAuthoritySnapshotSource | null>)
    | (() => OpsAuthoritySnapshotSource | null);
}): OpsToolAuthority {
  const readCurrent = async (): Promise<OpsToolAuthority | null> => {
    let source: OpsAuthoritySnapshotSource | null;
    try {
      source = await reader.readSnapshot();
    } catch {
      return null;
    }
    if (!source) return null;
    return createSnapshotOpsAuthority(source);
  };
  return {
    async governanceSnapshot(actor) {
      return (await readCurrent())?.governanceSnapshot?.(actor) ?? null;
    },
    async authenticateToken(tokenHash) {
      const authority = await readCurrent();
      if (!authority) return null;
      return authority.authenticateToken(tokenHash);
    },
    async resolveActor(userId) {
      const authority = await readCurrent();
      if (!authority) return authorityUnavailable();
      return authority.resolveActor(userId);
    }
  };
}

/**
 * 逐组权威复核的规范实现（REQ-0171 T08）：以权威当前解析结果逐对象完整匹配
 * 本组目标。只读、不取任何锁——可安全用于适配器已持锁位置的后锁回调。
 * 判定为窄结果：稳定原因码 + 可重试位，不携带内部异常、路径或摘要。
 *
 * 权威提供 {@link OpsToolAuthority.confirmWrite}（生产权威缝）时，写前早拒与
 * 后锁终判**都委托给它**——由它在回调现场重载当前已选中权威，闭合等锁窗口
 * （冻结快照对象不得充当当前权威）。旧权威（无 `confirmWrite`）保持原行为：
 * 以 `resolveActor` 现解析＋逐对象完整匹配。
 */
export function createOpsAuthorityGroupRecheck(
  authority: OpsToolAuthority,
  actor: string,
  tool: OpsToolSpec
): OpsGroupAuthorityRecheck {
  return async (input) => {
    try {
      if (authority.confirmWrite) {
        return await authority.confirmWrite({ actor, tool, targets: input.targets });
      }
      const fresh = await authority.resolveActor(actor);
      if (!fresh.ok) {
        return {
          ok: false,
          code: fresh.code,
          retryable: fresh.code === OPS_AUTHORITY_UNAVAILABLE
        };
      }
      // REQ-0264 SC-06 — `gov_schema_manifest_apply` 锁内工具级撤权与连接级失配分码：
      // 无该工具授权 → ops_not_granted:<tool>；已授工具但目标连接不在 scope →
      // ops_grant_unmatched。其余既有工具保持既有 ops_grant_unmatched 兼容合同。
      if (
        tool.name === OPS_TOOL_SCHEMA_MANIFEST_APPLY &&
        !opsToolsFromGrants(fresh.context.grants).has(tool.name)
      ) {
        return { ok: false, code: `ops_not_granted:${tool.name}`, retryable: false };
      }
      const decision = authorizeOpsTargets(fresh.context.grants, tool, input.targets);
      if (!decision.ok) {
        return { ok: false, code: "ops_grant_unmatched", retryable: false };
      }
      return { ok: true };
    } catch {
      // fail closed：复核异常绝不放行。
      return { ok: false, code: OPS_AUTHORITY_UNAVAILABLE, retryable: true };
    }
  };
}

// ─── 调用入口 ─────────────────────────────────────────────────────────────────

export interface OpsToolInvocation {
  /** Bound by local actor resolution only, never read from RPC arguments. */
  authoringPolicyGeneration?: string;
  /** Internal, control process only. Never constructed from RPC arguments. */
  credentialWal?: import("../runtime/wal-credential-port.js").CredentialWalPort;
  /** Trusted transport metadata. Never accepted from tool arguments or persisted. */
  tokenHash?: string;
  /** 外部取消信号（HTTP 断连／发送屏障撤权）；仅服务端内部传递，绝不从工具参数构造。 */
  signal?: AbortSignal;
  /** 会话工具 profile；仅服务端内部传递，绝不从工具参数构造。 */
  profile?: ToolProfile;
  toolName: string;
  args: Record<string, unknown>;
  userId: string;
  projectRoot: string;
  /**
   * 内部权威（REQ-0171 T08）：控制面按已验证快照构造后随调用传入。
   * 显式提供 → 禁止 YAML 回落（不可用即 fail closed）；缺省 → 旧 YAML 路径。
   */
  authority?: OpsToolAuthority;
  /**
   * 数据面运行时 hook（REQ-0171 T08 / REQ-0173 T07）：控制面按「同一份已验证快照」
   * 构造后随调用传入——提供保留查询守卫的已验证当前配置与 catalog/semantic 依赖
   * 经唯一 WAL 写者的激活/完成回调（实际回调由 lead 注入）。显式提供即禁止
   * YAML／`commitEffectivePolicy` 回落；缺省 → 旧路径，行为逐字节不变。
   */
  dataPlane?: OpsDataPlaneRuntimeHook;
}

/**
 * 控制面工具的统一调用入口（Spec §6.1）。
 *
 * 任何失败都返回 `{ ok: false, error: { code } }`——**不抛异常**给协议层。
 * P1-27：概念工具读写分支均不得向外抛（含 actor／DB／owner／模块加载）。
 */
export async function invokeOpsTool(invocation: OpsToolInvocation): Promise<OpsEnvelope> {
  let envelope: OpsEnvelope;
  try {
    envelope = await invokeOpsToolInner(invocation);
  } catch (err) {
    const code = (err as { code?: string }).code;
    const errorData = (err as { data?: unknown }).data;
    envelope = opsDeny(
      typeof code === "string" ? code : "ops_tool_failed",
      errorData,
      err instanceof Error ? err.message : String(err)
    );
  }
  // REQ-0264 F-02 / SC-06 — `gov_schema_manifest_apply` 的写前拒绝信封统一透出
  // 双阶段字段（persisted:false, runtimeAck:false）；计划级拒绝补重新预演指引。
  if (
    invocation.toolName === OPS_TOOL_SCHEMA_MANIFEST_APPLY &&
    !envelope.ok &&
    !isAuthorizationDenialCode(envelope.error.code)
  ) {
    return normalizeSchemaManifestDenial(envelope.error);
  }
  return envelope;
}

/**
 * REQ-0375 — 准备入口派生谓词使用的已配置连接集合（ktx.yaml 权威来源）。
 * 读取失败一律 fail-closed 为空集（连接域派生不可见；Wiki 精确范围仍可独立成立）。
 */
async function resolveConfiguredConnectionIdsForPrepare(projectRoot: string): Promise<string[]> {
  try {
    const { readUnifiedConnections } = await import("../project.js");
    const configured = await readUnifiedConnections(projectRoot);
    return [...new Set(configured.map((connection) => connection.id))];
  } catch {
    return [];
  }
}

/** 授权类拒绝保持既有信封形状（`detail` 缺省），不附加双阶段字段。 */
function isAuthorizationDenialCode(code: string): boolean {
  return (
    code.startsWith("ops_not_granted:") ||
    code === "ops_grant_unmatched" ||
    code === "ops_agent_disabled" ||
    code === "tool_not_control_plane"
  );
}

const SCHEMA_APPEND_REPREVIEW_CODES = new Set<string>([
  "ops_plan_not_found",
  "ops_plan_expired",
  "ops_plan_digest_mismatch",
  "ops_plan_actor_mismatch",
  "ops_plan_tool_mismatch",
  "ops_confirm_digest_mismatch",
  "ops_plan_blocked",
  "ops_plan_target_set_mismatch",
  "ops_plan_param_target_mismatch"
]);

const SCHEMA_APPEND_POST_WRITE_STATE_CODES = new Set<string>([
  "ops_operation_recovery_required",
  "ops_operation_pending_activation"
]);

function normalizeSchemaManifestDenial(error: {
  code: string;
  message?: string;
  detail?: unknown;
}): OpsEnvelope {
  const existing = isRecord(error.detail) ? error.detail : {};
  const isPostWriteState = SCHEMA_APPEND_POST_WRITE_STATE_CODES.has(error.code);
  const isInFlight = error.code === "ops_operation_in_flight";
  const detail: Record<string, unknown> = {
    ...(error.detail !== undefined && !isRecord(error.detail)
      ? { original_detail: error.detail }
      : {}),
    ...existing
  };
  if (typeof existing.persisted !== "boolean") {
    if (isPostWriteState) detail.persisted = true;
    else if (!isInFlight) detail.persisted = false;
  }
  if (typeof existing.runtimeAck !== "boolean") {
    detail.runtimeAck = false;
  }
  if (SCHEMA_APPEND_REPREVIEW_CODES.has(error.code)) {
    detail.next_action = "re_preview";
    if (detail.nextSteps === undefined) {
      detail.nextSteps = schemaAppendNextSteps(error.code, existing);
    }
    if (detail.next_steps === undefined) {
      detail.next_steps = detail.nextSteps;
    }
  }
  return opsDeny(error.code, detail, error.message);
}

async function invokeOpsToolInner(invocation: OpsToolInvocation): Promise<OpsEnvelope> {
  const spec = getOpsToolSpec(invocation.toolName);
  if (!spec) {
    return opsDeny(OPS_TOOL_CODES.notControlPlane, undefined, `未登记的控制面工具：${invocation.toolName}`);
  }

  // 身份 → 角色 → ops grant
  // 显式提供权威 → 只用权威解析，禁止 YAML 回落；权威解析异常同样 fail closed。
  let actorContext:
    | { ok: true; context: OpsActorContext }
    | { ok: false; code: string; message?: string; detail?: Record<string, unknown> };
  if (invocation.authority === undefined) {
    if (invocation.toolName === OPS_TOOL_CONFIG_PREPARE ||
        shouldRunDirectPreviewAuthoring(invocation.toolName, invocation.args)) {
      let generation = "";
      actorContext = await resolveOpsActorContext(invocation.userId, value => { generation = value; });
      invocation = { ...invocation, authoringPolicyGeneration: generation };
    } else {
      actorContext = await resolveOpsActorContext(invocation.userId);
    }
  } else {
    try {
      actorContext = await invocation.authority.resolveActor(invocation.userId);
    } catch {
      actorContext = { ok: false, code: OPS_AUTHORITY_UNAVAILABLE, detail: { retryable: true } };
    }
  }
  if (!actorContext.ok) {
    if (invocation.toolName === OPS_TOOL_CONFIG_PREPARE && actorContext.code === OPS_AUTHORITY_UNAVAILABLE) {
      // 只读准备入口的不可用不复用写者码，避免提示写幂等键重试。
      return opsDeny("control_plane_unavailable", { retryable: true }, "控制面暂不可用，请稍后重试。");
    }
    return opsDeny(actorContext.code, actorContext.detail, actorContext.message);
  }
  const { actor, delegatedFrom, grants } = actorContext.context;

  // REQ-0375 — 派生准备入口：在 resolveActor 之后、工具级授权之前分流。
  // 调用级派生谓词（与 allowedToolNames / aclCheck 同一实现）先于任何对象探查；
  // 逐目标完整匹配、混合拒绝与准备协议由 authoring-prepare 执行器完成。
  if (invocation.toolName === OPS_TOOL_CONFIG_PREPARE) {
    const configuredConnectionIds = await resolveConfiguredConnectionIdsForPrepare(
      invocation.projectRoot
    );
    if (!hasConfigPrepareSurface(grants, configuredConnectionIds)) {
      return opsDeny(`ops_not_granted:${invocation.toolName}`);
    }
    const prepared = await invokeConfigPrepare(invocation, grants);
    return !prepared.ok && prepared.error.code === OPS_AUTHORITY_UNAVAILABLE
      ? opsDeny("control_plane_unavailable", { retryable: true }, "控制面暂不可用，请稍后重试。")
      : prepared;
  }

  // REQ-0228 A1.0：只读探针按工具名路由到各自 handler；先过完整 grant（工具＋域），
  // 拒绝结构化（稳定码＋工具名），不走下方概念处理器的文本拒绝。
  if (spec.probe) {
    return invokeProbeTool({ spec, grants, args: invocation.args, projectRoot: invocation.projectRoot });
  }

  // 工具级授权：工具必须在某条 grant 的 `tools` 内；写工具不得仅由
  // `instance_scope: "read_only"` 的只读 grant 授予（REQ-0264 SC-02）。
  const toolGrants = grants.filter((grant) => grant.tools.includes(invocation.toolName));
  if (
    toolGrants.length === 0 ||
    (spec.write && !toolGrants.some((grant) => grant.instance_scope !== "read_only"))
  ) {
    return opsDeny(`ops_not_granted:${invocation.toolName}`);
  }

  // REQ-0178 CAC-08. The legacy runtime can still resolve the previous
  // grants while an access commit is unproved. Fence every registered write
  // (including concepts) without consulting YAML on snapshot-backed runtimes.
  if (spec.write && !invocation.authority && !invocation.dataPlane) {
    const { readAccessRecoveryState } = await import("../access-recovery.js");
    if ((await readAccessRecoveryState(invocation.projectRoot)).required) {
      return opsDeny("ACCESS_RECOVERY_REQUIRED", { retryable: true }, "访问配置尚待恢复。请在所有者核实恢复结果后，以原操作号重试。");
    }
  }
  const args = invocation.args;
  const rootBlocked = rejectConceptRootOverrides(args);
  if (rootBlocked && invocation.toolName.startsWith("lucy_ops_concept_")) {
    return rootBlocked;
  }

  if (invocation.toolName === semanticPublishDescriptor.name) {
    const { invokeSemanticPublish } = await import("./ops-semantic-publish.js");
    return invokeSemanticPublish(invocation, grants, normalizeOpsIdempotencyKey(args.idempotency_key));
  }
  if (roleToolNames.includes(invocation.toolName)) {
    return invokeDelegatedRole(invocation, normalizeOpsIdempotencyKey(args.idempotency_key));
  }
  if (invocation.toolName === tokenApplyName) {
    return invokeTokenChange(invocation, normalizeOpsIdempotencyKey(args.idempotency_key));
  }
  if (invocation.toolName === agentApplyName) {
    return invokeAgentChange(invocation, normalizeOpsIdempotencyKey(args.idempotency_key));
  }
  if (spec.delegatedRead) {
    const { readDelegatedGovernance } = await import("./delegated-governance.js");
    return readDelegatedGovernance(invocation);
  }

  // D15 / REQ-0264：只读工具不走 preview/commit，也不要求适配器写路径。
  if (!spec.write) {
    if (spec.connectionScoped) {
      // REQ-0264 — 单表语义只读：携带真实 connection_id 经 authorizeOpsTargets
      // 鉴权（未授权先于存在性判定，且不走 concept:governance 分支）。
      const connectionId = extractSemanticReadConnectionId(args);
      if (!connectionId) {
        return opsDeny(
          "ops_grant_unmatched",
          { target_id: "connection:", reasons: ["connection_scope_absent"] },
          "目标未被授权"
        );
      }
      const readAuth = authorizeOpsTargets(grants, spec, [
        { id: `connection:${connectionId}`, connectionId }
      ]);
      if (!readAuth.ok) {
        const first = readAuth.denied[0];
        return opsDeny(
          "ops_grant_unmatched",
          { target_id: first?.targetId, reasons: first?.reasons },
          "目标未被授权"
        );
      }
      if (invocation.toolName === OPS_TOOL_SOURCE_SEMANTIC_GET) {
        return invokeSemanticReadTool({ projectRoot: invocation.projectRoot, args });
      }
      return opsDeny(
        OPS_TOOL_CODES.notControlPlane,
        undefined,
        `未登记的控制面只读工具：${invocation.toolName}`
      );
    }
    const readAuth = authorizeOpsTargets(grants, spec, [{ id: "concept:governance", connectionId: "" }]);
    if (!readAuth.ok) {
      const first = readAuth.denied[0];
      return opsDeny(
        "ops_grant_unmatched",
        { target_id: first?.targetId, reasons: first?.reasons },
        "目标未被授权"
      );
    }
    return invokeConceptReadTool(invocation.toolName, invocation.projectRoot, args);
  }

  const adapter = opsAdapterFor(invocation.toolName);
  if (!adapter) {
    return opsDeny(OPS_TOOL_CODES.notControlPlane, undefined, `未登记的控制面工具：${invocation.toolName}`);
  }

  // REQ-0264 — 按工具声明解析 dry_run 默认值：`defaultDryRun: true`（gov_schema_manifest_apply）
  // 省略即预演；既有 lucy_ops_* 写工具保持 `dry_run === true` 才预演。
  const dryRun =
    spec.defaultDryRun === true ? args.dry_run !== false : args.dry_run === true;

  // 目标解析
  let targets: unknown[];
  try {
    targets = adapter.parseTargets(invocation.args);
  } catch (err) {
    const code = (err as { code?: string }).code;
    const errorData = (err as { data?: unknown }).data;
    const fallbackCode = typeof code === "string" ? code : "ops_target_unresolvable";
    const detail =
      errorData ??
      (invocation.toolName === OPS_TOOL_SCHEMA_MANIFEST_APPLY
        ? { nextSteps: schemaAppendNextSteps(fallbackCode) }
        : undefined);
    return opsDeny(
      fallbackCode,
      detail,
      err instanceof Error ? err.message : String(err)
    );
  }

  let requestTargetIds: string[];
  if (!dryRun && invocation.toolName === OPS_TOOL_CONCEPT_SCAN) {
    const planId = typeof args.plan_id === "string" ? args.plan_id.trim() : "";
    if (!planId) {
      return opsDeny(OPS_TOOL_CODES.planIdRequired);
    }
    const database = await (await import("./ops-idempotency.js")).getOpsDatabase();
    const stored = loadPlanRow(database, planId);
    if (!stored) {
      return opsDeny("ops_plan_not_found");
    }
    const plan = stored.plan as unknown as OpsPlan;
    requestTargetIds = plan.perTarget.map((target) => target.id);
  } else {
    requestTargetIds = targets.map((target) => ({
      id: adapter.targetId(target),
      connectionId: adapter.connectionId(target)
    })).map((target) => target.id);
  }

  const authTargets =
    !dryRun && invocation.toolName === OPS_TOOL_CONCEPT_SCAN
      ? requestTargetIds.map((id) => ({ id, connectionId: "" }))
      : targets.map((target) => {
          const targetAuth = adapter.targetAuth?.(target);
          return {
            id: adapter.targetId(target),
            connectionId: adapter.connectionId(target),
            ...(targetAuth?.wikiKey === undefined ? {} : { wikiKey: targetAuth.wikiKey }),
            ...(targetAuth?.targetRoles === undefined ? {} : { targetRoles: targetAuth.targetRoles })
          };
        });

  const authorization = authorizeOpsTargets(grants, spec, authTargets);
  if (!authorization.ok) {
    const first = authorization.denied[0];
    return opsDeny(
      "ops_grant_unmatched",
      { target_id: first?.targetId, reasons: first?.reasons },
      "目标未被授权"
    );
  }

  // 委托（owner-only）
  const ownerGate = await enforceOwnerOnly(spec.ownerOnly, delegatedFrom);
  if (!ownerGate.ok) {
    return opsDeny(ownerGate.reason, undefined, "owner-only 操作需要有效的委托人");
  }

  // 写类前置（Spec §6.1 步骤 9）
  let idempotencyKey = "";
  if (!dryRun) {
    const normalizedKey = normalizeOpsIdempotencyKey(args.idempotency_key);
    if (normalizedKey === null) {
      return opsDeny(OPS_TOOL_CODES.idempotencyKeyRequired);
    }
    idempotencyKey = normalizedKey;
    if (typeof args.plan_id !== "string" || !args.plan_id.trim()) {
      return opsDeny(OPS_TOOL_CODES.planIdRequired);
    }
    if (typeof args.confirm_digest !== "string" || !args.confirm_digest.trim()) {
      return opsDeny(OPS_TOOL_CODES.confirmDigestRequired);
    }
  }

  // REQ-0175 SC-15 — 同幂等键异参拒绝：在认领/执行之前，将本次提交请求与既有
  // 已持久化计划（或新计划）的请求参数逐项比对；不一致即拒绝，绝不重放或写入。
  if (
    !dryRun &&
    (WIKI_OPS_WRITE_TOOL_NAMES.includes(invocation.toolName) ||
      invocation.toolName === OPS_TOOL_SCHEMA_MANIFEST_APPLY)
  ) {
    try {
      const checkDb = await getOpsDatabase();
      const checkOpRec = loadOperationRow(checkDb, operationKey(idempotencyKey, invocation.toolName));
      // F-03: if another actor owns this idempotency key, let runOpsCommit return
      // ops_idempotency_actor_mismatch instead of leaking parameter mismatch via ops_idempotency_conflict.
      if (checkOpRec && checkOpRec.actor !== actor) {
        // fall through to runOpsCommit
      } else {
      const planId = (args.plan_id as string).trim();
      const storedPlan =
        checkOpRec?.plan ??
        (loadPlanRow(checkDb, planId)?.plan as Record<string, unknown> | undefined);
      const perTarget = Array.isArray(storedPlan?.perTarget)
        ? (storedPlan.perTarget as Array<{ payload?: unknown }>)
        : [];
      if (perTarget.length > 0) {
        if (invocation.toolName === OPS_TOOL_SCHEMA_MANIFEST_APPLY) {
          if (
            !schemaAppendCommitRequestMatchesPlan(
              args,
              perTarget.map((target) => target?.payload ?? {})
            )
          ) {
            return opsDeny(
              "ops_idempotency_conflict",
              { reason: "request_mismatch" },
              "同一幂等键携带了不同的提交参数。"
            );
          }
        } else {
          const payloads = perTarget.map((target) =>
            target && typeof target.payload === "object" && target.payload !== null
              ? (target.payload as Record<string, unknown>)
              : {}
          );
          if (!wikiCommitRequestMatchesPlan(invocation.toolName, args, payloads)) {
            return opsDeny(
              "ops_idempotency_conflict",
              { reason: "request_mismatch" },
              "同一幂等键携带了不同的提交参数。"
            );
          }
        }
      }
      }
    } catch {
      // Plan lookup failure falls through to runOpsCommit's own fail-closed checks.
    }
  }

  if (dryRun) {
    const previewOptions: OpsPreviewOptions = {
      adapter,
      grants,
      projectRoot: invocation.projectRoot,
      actor,
      delegatedFrom,
      request: args,
      ...(invocation.dataPlane === undefined ? {} : { dataPlane: invocation.dataPlane }),
      ...(invocation.signal === undefined ? {} : { signal: invocation.signal }),
      ...(shouldRunDirectPreviewAuthoring(adapter.toolName, args) ? await authoringContext(invocation) : {})
    };
    const preview = await runOpsPreview(previewOptions);
    if (invocation.toolName === OPS_TOOL_SCHEMA_MANIFEST_APPLY) {
      return shapeSchemaManifestPreview(preview);
    }
    return preview;
  }
  if (invocation.toolName.startsWith("lucy_ops_concept_")) {
    // P1-27 D10：claim 前预加载；失败 → 信封、不 claim
    await preloadConceptRuntimeModules();
    const planId = (args.plan_id as string).trim();
    const database = await (await import("./ops-idempotency.js")).getOpsDatabase();
    const stored = loadPlanRow(database, planId);
    if (stored) {
      assertConceptCommitRequestMatchesPlan(
        invocation.toolName,
        args,
        stored.plan as unknown as OpsPlan
      );
    }
  }
  const committed = await runOpsCommit({
    adapter,
    projectRoot: invocation.projectRoot,
    actor,
    delegatedFrom,
    idempotencyKey,
    planId: (args.plan_id as string).trim(),
    confirmDigest: (args.confirm_digest as string).trim(),
    requestTargetIds,
    grants,
    tool: spec,
    // REQ-0171 T08：显式权威 → 逐组复核「当前已提交」grant（写前早拒 +
    // 适配器持锁后的后锁终判，见 ops-batch C6.1b / C6.2）；
    // 未提供 → 不挂复核，旧路径按 C2 再授权，行为不变。
    ...(invocation.authority === undefined
      ? {}
      : { recheckGroupAuthority: createOpsAuthorityGroupRecheck(invocation.authority, actor, spec) }),
    // REQ-0171 T08 / REQ-0173 T07：数据面 hook 原样透传（守卫已验证当前配置 +
    // catalog/semantic 依赖经唯一 WAL 写者激活）；未提供 → 旧路径。
    ...(invocation.dataPlane === undefined ? {} : { dataPlane: invocation.dataPlane })
  });
  // REQ-0264 — Schema Manifest 单表追加：写前拒绝返回具体拒绝码（零效果），
  // 写后失败如实透出 persisted/runtimeAck/failed_stage 与恢复指引。
  if (committed.ok && invocation.toolName === OPS_TOOL_SCHEMA_MANIFEST_APPLY) {
    return finalizeSchemaManifestCommit(
      committed.data as Record<string, unknown>,
      idempotencyKey
    );
  }
  // REQ-0171 §3／T08／G-171-WRITE：Wave-A 纯 MCP 配置写回执分列
  // persisted／runtimeAck，并用申请者幂等键作为可核对的 operationId，
  // 以便「写者已提交、转发回包丢失」重放与控制面接收／落盘／激活同操作核对。
  if (
    committed.ok &&
    WAVE_A_OPS_WRITE_TOOL_NAMES.includes(invocation.toolName)
  ) {
    return opsOk(
      annotateWaveAWriteReceipt(committed.data as Record<string, unknown>, idempotencyKey)
    );
  }
  // REQ-0175 — Wiki 控制面写工具：成功回执标注 persisted/runtimeAck/operationId；
  // 冲突/校验失败从已持久化的目标结果中提取稳定原因码与 HTTP 状态（409/428 等），
  // 不把「失败」包装成完整成功。
  if (committed.ok && WIKI_OPS_WRITE_TOOL_NAMES.includes(invocation.toolName)) {
    return finalizeWikiOpsCommit(committed.data as Record<string, unknown>, invocation.toolName, idempotencyKey);
  }
  return committed;
}

/** Read a stable wiki failure code/status from the persisted target outcome. */
function extractWikiFailure(
  rows: readonly OpsTargetRecord[]
): { code: string; status: number; detail?: unknown } | null {
  for (const row of rows) {
    const result = row.result as
      | { code?: unknown; detail?: { original_failure?: { detail?: unknown } | unknown; code?: unknown; status?: unknown } }
      | null
      | undefined;
    if (!result || typeof result !== "object") continue;
    const original = result.detail?.original_failure;
    const payload =
      original && typeof original === "object" && "detail" in (original as Record<string, unknown>)
        ? (original as { detail?: unknown }).detail
        : original ?? result.detail;
    const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : undefined;
    const code =
      typeof record?.code === "string" && record.code
        ? record.code
        : typeof result.code === "string" && result.code && result.code !== "ops_group_rolled_back"
          ? result.code
          : undefined;
    if (!code) continue;
    const status =
      typeof record?.status === "number"
        ? record.status
        : code === "wiki_write_conflict" || code === "wiki_batch_preview_stale" || code === "wiki_upload_preview_stale"
          ? 409
          : code === "wiki_expected_version_required" || code === "wiki_expected_null_required"
            ? 428
            : code === "ops_grant_unmatched" || code === "ops_not_granted"
              ? 403
              : 400;
    return {
      code,
      status,
      ...(record && Object.keys(record).length > 0 ? { detail: record } : {})
    };
  }
  return null;
}

async function finalizeWikiOpsCommit(
  summary: Record<string, unknown>,
  toolName: string,
  idempotencyKey: string
): Promise<OpsEnvelope> {
  const state = summary.operation_state;
  if (state === "failed") {
    try {
      const database = await getOpsDatabase();
      const rows = loadOperationMembers(database, operationKey(idempotencyKey, toolName));
      const failure = extractWikiFailure(rows);
      if (failure) {
        return opsDeny(failure.code, {
          http_status: failure.status,
          operation_state: state,
          per_target: summary.per_target,
          ...(failure.detail ? { detail: failure.detail } : {})
        });
      }
    } catch {
      // fall through to the generic failure body below
    }
    return opsDeny("ops_wiki_apply_failed", {
      operation_state: state,
      per_target: summary.per_target
    });
  }
  return opsOk(annotateWaveAWriteReceipt(summary, idempotencyKey));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** REQ-0264 — 将适配器 after 字段摊平到 preview 顶层（同时保留 per_target）。 */
function shapeSchemaManifestPreview(envelope: OpsEnvelope): OpsEnvelope {
  if (!envelope.ok) return envelope;
  const data = envelope.data;
  const perTarget = Array.isArray(data.per_target) ? data.per_target : [];
  const first = isRecord(perTarget[0]) ? perTarget[0] : {};
  const after = isRecord(first.after) ? first.after : {};
  const before = isRecord(first.before) ? first.before : {};
  return opsOk({
    ...data,
    schema_name: after.schema_name,
    rel_path: after.rel_path,
    table: after.table,
    diff: after.diff,
    proposed_yaml: after.proposed_yaml,
    warnings: after.warnings ?? [],
    before_image: {
      digest: before.before_image_digest,
      path: before.manifest_path
    },
    before_image_digest: before.before_image_digest
  });
}

/** REQ-0264 — 写前拒绝返回具体拒绝码；写后失败如实透出双阶段字段与失败阶段。 */
function finalizeSchemaManifestCommit(
  data: Record<string, unknown>,
  idempotencyKey: string
): OpsEnvelope {
  const state = data.operation_state;
  const perTarget = Array.isArray(data.per_target) ? data.per_target : [];
  if (state === "failed") {
    const failed = perTarget.find(
      (item) => isRecord(item) && item.kind === "failed"
    ) as Record<string, unknown> | undefined;
    const detail = failed && isRecord(failed.detail) ? failed.detail : {};
    const original = isRecord(detail.original_failure) ? detail.original_failure : detail;
    const conflictingSchemas = Array.isArray(original.conflicting_schemas)
      ? original.conflicting_schemas
      : undefined;
    const candidateCodes = [
      original.code,
      failed?.failure_code,
      failed?.code
    ];
    const code =
      candidateCodes.find(
        (value): value is string =>
          typeof value === "string" &&
          value.length > 0 &&
          value !== "ops_group_rolled_back"
      ) ?? OPS_SCHEMA_MANIFEST_APPLY_CODES.postWriteFailed;
    const rawNextSteps = original.nextSteps ?? original.next_steps;
    const nextSteps = Array.isArray(rawNextSteps)
      ? rawNextSteps.filter((item): item is string => typeof item === "string")
      : schemaAppendNextSteps(code);
    const message =
      typeof original.message === "string"
        ? original.message
        : typeof detail.message === "string"
          ? detail.message
          : undefined;
    return opsDeny(
      code,
      {
        operation_state: "failed",
        operationId: idempotencyKey,
        persisted: false,
        runtimeAck: false,
        nextSteps,
        next_steps: nextSteps,
        next_action: "re_preview",
        ...(conflictingSchemas ? { conflicting_schemas: conflictingSchemas } : {}),
        per_target: data.per_target,
        succeeded: data.succeeded,
        failed: data.failed,
        pending: data.pending
      },
      message
    );
  }

  const annotated = annotateWaveAWriteReceipt(data, idempotencyKey);
  const first = perTarget.find(isRecord) as Record<string, unknown> | undefined;
  const detail = first && isRecord(first.detail) ? first.detail : {};
  const receipt: Record<string, unknown> = { ...annotated };
  for (const key of [
    "schema_name",
    "rel_path",
    "table",
    "writtenFiles",
    "changedFiles",
    "validation",
    "warnings",
    "nextSteps",
    "before_image_digest"
  ]) {
    if (detail[key] !== undefined) receipt[key] = detail[key];
  }
  if (state !== "succeeded") {
    if (detail.failed_stage !== undefined) receipt.failed_stage = detail.failed_stage;
    if (typeof detail.message === "string") receipt.message = detail.message;
    if (typeof detail.code === "string") receipt.failure_code = detail.code;
    receipt.next_action = "recovery_verify_or_re_preview";
  }
  return opsOk(receipt);
}

/**
 * Wave-A 写回执的双阶段字段（REQ-0171 §3 / REQ-0264 修正）。
 *
 * `succeeded` ⇒ 本进程已落盘且生效确认完成（`persisted:true, runtimeAck:true`）；
 * `pending_activation`／`recovery_required` ⇒ 已落盘但运行面未完全确认
 * （`persisted:true, runtimeAck:false`）；
 * `failed` ⇒ **仅当**目标效果阶段已 written 且未回滚时 `persisted:true`；
 * 写前拒绝或回滚成功必须 `persisted:false, runtimeAck:false`；
 * `pending`／未知态 ⇒ 显式 `persisted:false, runtimeAck:false`（不留给消费方猜）。
 *
 * 诚实边界：本进程 `runtimeAck:true` ≠ Docker／跨进程 Proxy 激活代次证明。
 */
export function annotateWaveAWriteReceipt(
  data: Record<string, unknown>,
  operationId: string
): Record<string, unknown> {
  const state = data.operation_state;
  const base = { ...data, operationId };
  if (state === "succeeded") {
    return { ...base, persisted: true, runtimeAck: true };
  }
  if (state === "pending_activation" || state === "recovery_required") {
    return { ...base, persisted: true, runtimeAck: false };
  }
  if (state === "failed") {
    const perTarget = Array.isArray(data.per_target) ? data.per_target : [];
    const persisted = perTarget.some((item) => {
      if (!isRecord(item)) return false;
      if (item.persisted === true) return true;
      if (item.persisted === false) return false;
      // 向后兼容无 persisted 字段的旧回执：仅 effectPhase 已 written/activated
      // 且未给出「回滚完整完成」证据时认定 persisted。
      if (item.effect_phase !== "written" && item.effect_phase !== "activated") return false;
      const detail = isRecord(item.detail) ? item.detail : undefined;
      const rollback = detail && isRecord(detail.rollback) ? detail.rollback : undefined;
      if (rollback && rollback.complete === true) return false;
      return true;
    });
    return { ...base, persisted, runtimeAck: false };
  }
  return { ...base, persisted: false, runtimeAck: false };
}

export { opsOk, opsDeny, type OpsEnvelope };
