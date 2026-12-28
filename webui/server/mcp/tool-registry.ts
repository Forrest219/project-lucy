/**
 * REQ-0252 — Single Declarative MCP ToolRegistry (Step A foundation).
 *
 * Zero runtime dependency on `proxy/acl.ts`, `proxy/mcp-proxy.ts`, or
 * `ops/control-plane.ts` so every consumer (ACL, control plane, usage
 * classification, admin mcp-tools, proxy, WebUI) can import this module
 * without introducing circular dependencies.
 *
 * Frozen 28-entry canonical catalog (24 default-active + 4 `data_modeling_flag` module-gated):
 *   - 6 allowed canonical prefixes: data_, metric_, wiki_, skill_, gov_, obs_
 *   - 6 AbsoluteDeny baseline tools (never aliasable, never registerable)
 */

import { DATA_MODELING_PUBLISHER_GRANT, GOV_STAGING_SUBMIT_TOOL, isDataModelingEnabled } from "../modules/data-modeling/config.js";

export const TOOL_REGISTRY_VERSION = "mcp-tool-registry-v1";

export const ALLOWED_CANONICAL_PREFIXES = [
  "data_",
  "metric_",
  "wiki_",
  "skill_",
  "gov_",
  "obs_"
] as const;

export const ABSOLUTE_DENY_BASELINE_TOOLS = [
  "sl_query",
  "sl_read_source",
  "sql_execution",
  "sql_dialect_notes",
  "memory_ingest",
  "memory_ingest_status"
] as const;

export type ToolProfile = "canonical" | "legacy";
export type ToolDomain = "data" | "context" | "governance" | "observe";
export type ToolRegistryClass = "DataPlane" | "Meta" | "ControlPlane";
export type BudgetTier = "none" | "metadata" | "query";
export type ToolAccessGrade = "browse" | "prepare" | "ask" | "query" | "control";

export interface LegacyAliasSpec {
  readonly alias: string;
  readonly lockedAction?: string;
  readonly lockedView?: string;
  readonly lockedScope?: string;
  /** True when the alias is accepted on tools/call only and not listed in legacy tools/list. */
  readonly callOnly?: boolean;
  readonly description?: string;
}

export interface ToolRegistryEntry {
  readonly capabilityId: string;
  readonly canonicalName: string;
  readonly title: string;
  readonly description: string;
  readonly domain: ToolDomain;
  readonly toolClass: ToolRegistryClass;
  /** Minimum legacy grant(s) that authorize this canonical tool. */
  readonly minLegacyGrant: readonly string[];
  readonly legacyAliases: readonly LegacyAliasSpec[];
  readonly budgetTier: BudgetTier;
  readonly conditional?: "frozen_detail" | "begin_question_flag" | "metrics_flag" | "data_modeling_flag";
  readonly connectionScoped?: boolean;
  readonly ownerOnly?: boolean;
  readonly write?: boolean;
  readonly probe?: boolean;
  readonly managedAssetKinds?: readonly string[];
  readonly atomicity?: "batch_all_or_nothing" | "group_all_or_nothing";
  /**
   * Top-level control-key whitelist mapping: canonical snake_case key →
   * accepted camelCase / legacy alias keys. Business payload containers
   * (filters, dimensions, measures, YAML/Markdown bodies) are NEVER listed here
   * and NEVER recursively rewritten.
   */
  readonly paramWhitelistMap?: Readonly<Record<string, readonly string[]>>;
  /** Shared cross-alias idempotency / operation namespace. */
  readonly operationNamespaceId: string;
  readonly accessGrade: ToolAccessGrade;
  readonly tableTouching?: boolean;
  readonly sensitiveMetadata?: boolean;
  readonly unscopedMetadata?: boolean;
  readonly contextChannel?: boolean;
}

export const TOOL_REGISTRY: readonly ToolRegistryEntry[] = [
  // ─── Data (9 default + 1 conditional) ────────────────────────────────────
  {
    capabilityId: "cap.data.catalog.list",
    canonicalName: "data_catalog_list",
    title: "数据资产目录列表",
    description: "列出当前 agent 可访问的连接与数据资产目录（支持范围、连接、关键字筛选与分页）",
    domain: "data",
    toolClass: "Meta",
    minLegacyGrant: ["lucy_catalog", "kx_catalog", "connection_list"],
    legacyAliases: [
      { alias: "lucy_catalog", description: "列出当前 agent 可访问的数据资产目录" },
      { alias: "kx_catalog", lockedScope: "kx", description: "列出当前 agent 可访问的 KX 财务语义层 source" },
      { alias: "connection_list", lockedScope: "connections", description: "列出可用数据库连接" },
      { alias: "discover_data", description: "发现可用数据源" },
      { alias: "dictionary_search", description: "搜索数据字典" }
    ],
    budgetTier: "none",
    paramWhitelistMap: {
      connection_id: ["connectionId"],
      scope: ["scope"],
      query: ["query"],
      limit: ["limit"],
      cursor: ["cursor"]
    },
    operationNamespaceId: "op.data.catalog.list",
    accessGrade: "browse"
  },
  {
    capabilityId: "cap.data.schema.get",
    canonicalName: "data_schema_get",
    title: "数据语义定义与新鲜度读取",
    description: "读取当前 agent 已授权 source 的语义定义与新鲜度元数据（支持单源或 1–4 批量读取）",
    domain: "data",
    toolClass: "DataPlane",
    minLegacyGrant: ["lucy_read_source", "lucy_freshness"],
    legacyAliases: [
      { alias: "lucy_read_source", description: "读取当前 agent 已授权 source 的语义定义" },
      { alias: "lucy_freshness", lockedView: "freshness_only", description: "查询当前 agent 已授权 source 的新鲜度元数据" },
      { alias: "entity_details", description: "查询实体详情" }
    ],
    budgetTier: "metadata",
    paramWhitelistMap: {
      connection_id: ["connectionId"],
      source: ["sourceName", "source_name", "table"],
      sources: ["sourceNames", "source_names"],
      name_kind: ["nameKind"],
      view: ["view"]
    },
    operationNamespaceId: "op.data.schema.get",
    accessGrade: "prepare",
    tableTouching: true
  },
  {
    capabilityId: "cap.data.query.run",
    canonicalName: "data_query_run",
    title: "受控语义查询",
    description: '执行受控语义查询。先确认可见字段标识，勿用展示标签。优先用已定义的 "source.measure"。临时聚合示例 {"expr":"sum(source.amount)","name":"amount_sum"}。每个表达式都要带来源，输出名避开原列名。计行数可用已定义的行数度量，或对非空主键使用 count(source.key)。维度和排序用对象数组，勿按时间粒度别名排序。',
    domain: "data",
    toolClass: "DataPlane",
    minLegacyGrant: ["lucy_query"],
    legacyAliases: [
      { alias: "lucy_query", description: "通过 MCP 网关 guardrail 执行受控语义查询" }
    ],
    budgetTier: "query",
    paramWhitelistMap: {
      connection_id: ["connectionId"],
      order_by: ["orderBy"],
      follow_up: ["followUp"],
      source: ["sourceName", "source_name"]
    },
    operationNamespaceId: "op.data.query.run",
    accessGrade: "query",
    tableTouching: true
  },
  {
    capabilityId: "cap.data.detail.fetch",
    canonicalName: "data_detail_fetch",
    title: "受控明细拉取",
    description: "按冻结快照与批次游标拉取受控明细数据",
    domain: "data",
    toolClass: "DataPlane",
    minLegacyGrant: ["lucy_fetch_detail", "lucy_query"],
    legacyAliases: [
      { alias: "lucy_fetch_detail", description: "按冻结快照与批次游标拉取受控明细数据" }
    ],
    budgetTier: "query",
    conditional: "frozen_detail",
    paramWhitelistMap: {
      resume_token: ["resumeToken"],
      batch_id: ["batchId"],
      connection_id: ["connectionId"]
    },
    operationNamespaceId: "op.data.detail.fetch",
    accessGrade: "query"
  },
  {
    capabilityId: "cap.data.query.explain",
    canonicalName: "data_query_explain",
    title: "查询权限与 Guardrail 解释",
    description: "解释 MCP 网关对查询的权限与 guardrail 判断（不取数）",
    domain: "data",
    toolClass: "DataPlane",
    minLegacyGrant: ["lucy_explain_query"],
    legacyAliases: [
      { alias: "lucy_explain_query", description: "解释 MCP 网关对查询的权限与 guardrail 判断" }
    ],
    budgetTier: "metadata",
    paramWhitelistMap: {
      connection_id: ["connectionId"],
      order_by: ["orderBy"],
      follow_up: ["followUp"],
      source: ["sourceName", "source_name"]
    },
    operationNamespaceId: "op.data.query.explain",
    accessGrade: "query",
    tableTouching: true
  },
  {
    capabilityId: "cap.data.template.run",
    canonicalName: "data_template_run",
    title: "认证路径与报表模板执行",
    description: "运行已发布的认证路径或报表模板（受 DataPlane 权限约束）",
    domain: "data",
    toolClass: "DataPlane",
    minLegacyGrant: ["lucy_certified_route", "lucy_report_template"],
    legacyAliases: [
      { alias: "lucy_certified_route", description: "运行已发布的认证路径" },
      { alias: "lucy_report_template", lockedView: "template", description: "运行已发布的报表模板" }
    ],
    budgetTier: "query",
    paramWhitelistMap: {
      template_id: ["templateId"],
      route_id: ["routeId"],
      connection_id: ["connectionId"]
    },
    operationNamespaceId: "op.data.template.run",
    accessGrade: "query"
  },
  {
    capabilityId: "cap.data.session.continue",
    canonicalName: "data_session_continue",
    title: "续查问询会话",
    description: "问询预算用尽后继续同一问询，再开一档数据额度",
    domain: "data",
    toolClass: "Meta",
    minLegacyGrant: ["lucy_continue_question"],
    legacyAliases: [
      { alias: "lucy_continue_question", description: "问询预算用尽后继续同一问询，再开一档数据额度" }
    ],
    budgetTier: "none",
    paramWhitelistMap: {
      continue_token: ["continueToken"]
    },
    operationNamespaceId: "op.data.session.continue",
    accessGrade: "prepare"
  },
  {
    capabilityId: "cap.data.session.begin",
    canonicalName: "data_session_begin",
    title: "开启问询会话",
    description: "记录一次业务问题，用于审计链路关联",
    domain: "data",
    toolClass: "Meta",
    minLegacyGrant: ["lucy_begin_question"],
    legacyAliases: [
      { alias: "lucy_begin_question", description: "记录一次业务问题，用于审计链路关联" }
    ],
    budgetTier: "none",
    conditional: "begin_question_flag",
    paramWhitelistMap: {
      intent_summary: ["intentSummary"],
      follow_up: ["followUp"]
    },
    operationNamespaceId: "op.data.session.begin",
    accessGrade: "ask"
  },
  {
    capabilityId: "cap.data.handoff.prepare",
    canonicalName: "data_handoff_prepare",
    title: "问数现场源表上下文移交",
    description: "导出已通过 ACL 校验的源表坐标、语义层裁剪视图、关联 Wiki 摘要与行级策略键，供外部数据加工模块立项消费",
    domain: "data",
    toolClass: "Meta",
    minLegacyGrant: ["data_handoff_prepare"],
    legacyAliases: [],
    budgetTier: "none",
    conditional: "data_modeling_flag",
    paramWhitelistMap: {
      tables: ["tables"],
      business_question: ["businessQuestion"],
      requested_schedule: ["requestedSchedule"],
      wiki_keys: ["wikiKeys"],
      submit_async: ["submitAsync"]
    },
    operationNamespaceId: "op.data.handoff.prepare",
    accessGrade: "prepare"
  },
  {
    capabilityId: "cap.data.modeling.status.get",
    canonicalName: "data_modeling_status",
    title: "数据加工异步进度与门禁查询",
    description: "只读查询数据加工产品的异步生命周期阶段、同步状态与五门禁最近结果摘要，或按交接单号查询入队与立项状态",
    domain: "data",
    toolClass: "Meta",
    minLegacyGrant: ["data_modeling_status"],
    legacyAliases: [],
    budgetTier: "none",
    conditional: "data_modeling_flag",
    paramWhitelistMap: {
      product_id: ["productId"],
      handoff_id: ["handoffId"],
      refresh: ["refresh"]
    },
    operationNamespaceId: "op.data.modeling.status.get",
    accessGrade: "prepare"
  },
  {
    capabilityId: "cap.data.modeling.preview.get",
    canonicalName: "data_modeling_preview",
    title: "脱敏样本预演预览",
    description: "以只读方式预览沙箱产出表的列清单、估算行数、指标前后对比与脱敏截断样本行（仅用于口径核对，不等于已上线，仍需管理员审批）",
    domain: "data",
    toolClass: "Meta",
    minLegacyGrant: ["data_modeling_preview"],
    legacyAliases: [],
    budgetTier: "none",
    conditional: "data_modeling_flag",
    paramWhitelistMap: {
      product_id: ["productId"],
      limit: ["limit"]
    },
    operationNamespaceId: "op.data.modeling.preview.get",
    accessGrade: "prepare"
  },
  {
    capabilityId: "cap.metric.search",
    canonicalName: "metric_search",
    title: "认证指标检索",
    description: "检索已认证的业务指标定义",
    domain: "data",
    toolClass: "Meta",
    minLegacyGrant: ["metric_search", "lucy_metric_search"],
    legacyAliases: [
      { alias: "lucy_metric_search", callOnly: true, description: "检索已认证的业务指标定义（旧别名）" }
    ],
    budgetTier: "none",
    conditional: "metrics_flag",
    operationNamespaceId: "op.metric.search",
    accessGrade: "browse"
  },
  {
    capabilityId: "cap.metric.get",
    canonicalName: "metric_get",
    title: "认证指标详情读取",
    description: "读取已认证业务指标的完整定义与口径",
    domain: "data",
    toolClass: "Meta",
    minLegacyGrant: ["metric_get", "lucy_metric_read"],
    legacyAliases: [
      { alias: "lucy_metric_read", callOnly: true, description: "读取已认证业务指标的完整定义与口径（旧别名）" }
    ],
    budgetTier: "none",
    conditional: "metrics_flag",
    paramWhitelistMap: {
      metric_id: ["metricId"]
    },
    operationNamespaceId: "op.metric.get",
    accessGrade: "prepare"
  },

  // ─── Context (4) ─────────────────────────────────────────────────────────
  {
    capabilityId: "cap.context.wiki.search",
    canonicalName: "wiki_search",
    title: "Wiki 检索",
    description: "检索 wiki / reference docs",
    domain: "context",
    toolClass: "Meta",
    minLegacyGrant: ["wiki_search"],
    legacyAliases: [
      { alias: "wiki_search", description: "检索 wiki / reference docs" }
    ],
    budgetTier: "none",
    operationNamespaceId: "op.context.wiki.search",
    accessGrade: "prepare",
    contextChannel: true
  },
  {
    capabilityId: "cap.context.wiki.get",
    canonicalName: "wiki_get",
    title: "Wiki 文档读取",
    description: "读取 wiki 文档",
    domain: "context",
    toolClass: "Meta",
    minLegacyGrant: ["wiki_read"],
    legacyAliases: [
      { alias: "wiki_read", description: "读取 wiki 文档" }
    ],
    budgetTier: "none",
    operationNamespaceId: "op.context.wiki.get",
    accessGrade: "prepare",
    contextChannel: true
  },
  {
    capabilityId: "cap.context.skill.search",
    canonicalName: "skill_search",
    title: "业务 Skill 检索",
    description: "检索已发布的业务 Skill",
    domain: "context",
    toolClass: "Meta",
    minLegacyGrant: ["lucy_skill_search"],
    legacyAliases: [
      { alias: "lucy_skill_search", description: "检索已发布的业务 Skill" }
    ],
    budgetTier: "none",
    operationNamespaceId: "op.context.skill.search",
    accessGrade: "browse",
    contextChannel: true
  },
  {
    capabilityId: "cap.context.skill.get",
    canonicalName: "skill_get",
    title: "业务 Skill 读取",
    description: "读取业务 Skill 的操作规范（支持 skill:// 与 lucy-skill:// URI）",
    domain: "context",
    toolClass: "Meta",
    minLegacyGrant: ["lucy_skill_read"],
    legacyAliases: [
      { alias: "lucy_skill_read", description: "读取业务 Skill 的操作规范" }
    ],
    budgetTier: "none",
    operationNamespaceId: "op.context.skill.get",
    accessGrade: "prepare",
    contextChannel: true
  },

  // ─── Governance (6) ──────────────────────────────────────────────────────
  {
    capabilityId: "cap.gov.semantic.validate",
    canonicalName: "gov_semantic_validate",
    title: "语义层定义校验",
    description: "验证语义层定义（控制面与历史 allow.tools sl_validate 兼容）",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["sl_validate"],
    legacyAliases: [
      { alias: "sl_validate", description: "验证语义层定义" }
    ],
    budgetTier: "metadata",
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    managedAssetKinds: ["semantic"],
    atomicity: "batch_all_or_nothing",
    paramWhitelistMap: {
      connection_id: ["connectionId"],
      source: ["sourceName", "source_name"]
    },
    operationNamespaceId: "op.gov.semantic.validate",
    accessGrade: "prepare",
    tableTouching: true,
    unscopedMetadata: true
  },
  {
    capabilityId: "cap.gov.connection_tables.apply",
    canonicalName: "gov_connection_tables_apply",
    title: "批量维护连接启用表范围",
    description: "批量维护连接的启用表范围（控制面工具）",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["lucy_ops_connection_tables"],
    legacyAliases: [
      { alias: "lucy_ops_connection_tables", description: "批量维护连接的启用表范围（控制面工具）" }
    ],
    budgetTier: "none",
    connectionScoped: true,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    paramWhitelistMap: {
      connection_id: ["connectionId"],
      operation_id: ["operationId"]
    },
    operationNamespaceId: "op.gov.connection_tables.apply",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.semantic.publish",
    canonicalName: "gov_semantic_publish",
    title: "整批发布已交接的语义资产",
    description: "仅消费所有者已明确交接的暂存维护包。先用 validation_id 和 targets 预演，再确认完整影响集并整批提交。任何一项不满足均阻断，受理不等于问数面已生效。重试请保持原幂等键。",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["ops_semantic_publish"],
    legacyAliases: [{ alias: "ops_semantic_publish" }],
    budgetTier: "none",
    connectionScoped: true,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["semantic", "publish"],
    atomicity: "batch_all_or_nothing",
    paramWhitelistMap: {
      validation_id: ["validationId"], plan_id: ["planId"], confirm_digest: ["confirmDigest"],
      plan_digest: ["planDigest"], dry_run: ["dryRun"], idempotency_key: ["idempotencyKey"]
    },
    operationNamespaceId: "op.gov.semantic.publish",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.source_semantic.apply",
    canonicalName: "gov_source_semantic_apply",
    title: "批量导入源表语义",
    description: "批量导入源表语义（控制面工具）",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["lucy_ops_source_import"],
    legacyAliases: [
      { alias: "lucy_ops_source_import", description: "批量导入源表语义（控制面工具）" }
    ],
    budgetTier: "none",
    connectionScoped: true,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["semantic"],
    atomicity: "group_all_or_nothing",
    paramWhitelistMap: {
      connection_id: ["connectionId"],
      operation_id: ["operationId"]
    },
    operationNamespaceId: "op.gov.source_semantic.apply",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.concept.get",
    canonicalName: "gov_concept_get",
    title: "概念注册表读取",
    description: "只读查看概念列表、详情或统计汇总（控制面工具）",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["lucy_ops_concept_list", "lucy_ops_concept_show", "lucy_ops_concept_summary"],
    legacyAliases: [
      { alias: "lucy_ops_concept_list", lockedView: "list", description: "概念注册表列表（控制面工具）" },
      { alias: "lucy_ops_concept_show", lockedView: "detail", description: "概念详情（控制面工具）" },
      { alias: "lucy_ops_concept_summary", lockedView: "summary", description: "概念汇总（控制面工具）" }
    ],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    paramWhitelistMap: {
      concept_id: ["conceptId"],
      view: ["view"]
    },
    operationNamespaceId: "op.gov.concept.get",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.concept.scan",
    canonicalName: "gov_concept_scan",
    title: "扫描概念候选绑定",
    description: "扫描概念候选绑定（控制面工具）",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["lucy_ops_concept_scan"],
    legacyAliases: [
      { alias: "lucy_ops_concept_scan", description: "扫描概念候选绑定（控制面工具）" }
    ],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.concept.scan",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.concept_binding.apply",
    canonicalName: "gov_concept_binding_apply",
    title: "概念绑定仲裁写入",
    description: "设定概念权威绑定或拒绝概念绑定（控制面工具）",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["lucy_ops_concept_set_canonical", "lucy_ops_concept_reject"],
    legacyAliases: [
      { alias: "lucy_ops_concept_set_canonical", lockedAction: "set_canonical", description: "设定概念权威绑定（控制面工具）" },
      { alias: "lucy_ops_concept_reject", lockedAction: "reject", description: "拒绝概念绑定（控制面工具）" }
    ],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    paramWhitelistMap: {
      concept_id: ["conceptId"],
      binding_id: ["bindingId"],
      action: ["action"]
    },
    operationNamespaceId: "op.gov.concept_binding.apply",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.staging.submit",
    // The handbook gate reads literal canonical names from this array.
    canonicalName: "gov_staging_submit",
    title: "外部加工成品暂存提交",
    description: "幂等接收外部数据加工成品与语义/Wiki 草稿并写入待审暂存区（默认 fail-closed，须管理员批准后生效）",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: [DATA_MODELING_PUBLISHER_GRANT],
    legacyAliases: [],
    budgetTier: "none",
    conditional: "data_modeling_flag",
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["governance", "semantic", "wiki"],
    atomicity: "batch_all_or_nothing",
    paramWhitelistMap: {
      idempotency_key: ["idempotencyKey"],
      publish_id: ["publishId"]
    },
    operationNamespaceId: "op.gov.staging.submit",
    accessGrade: "control"
  },

  {
    capabilityId: "cap.gov.role.apply",
    canonicalName: "gov_role_apply",
    title: "受托授权角色维护",
    description: "仅在受托范围内创建、复制或更新普通窄包授权角色。先预演影响助手与数据范围，再原样附确认信息提交。行策略另行维护。仅支持本地文件权限模式。",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["gov_role_apply"],
    legacyAliases: [{ alias: "ops_role_apply" }],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.role_apply",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.row_policy.apply",
    canonicalName: "gov_row_policy_apply",
    title: "受托行策略绑定",
    description: "仅在受托授权角色的指定表绑定或解绑已批准的静态模板。先预演再确认。模板定义与内联谓词不可修改。仅支持本地文件权限模式。",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["gov_row_policy_apply"],
    legacyAliases: [{ alias: "ops_row_policy_apply" }],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.row_policy_apply",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.role.read",
    canonicalName: "gov_role_read",
    title: "授权角色核对",
    description: "查看获授角色的范围与影响。仅限所有者明确委托的对象，不返回凭证原文或写入确认。",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["gov_role_read"],
    legacyAliases: [{ alias: "ops_role_read" }],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.role_read",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.row_policy.read",
    canonicalName: "gov_row_policy_read",
    title: "行策略核对",
    description: "查看获授角色的静态行策略模板引用。仅限所有者明确委托的对象，不返回凭证原文或写入确认。",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["gov_row_policy_read"],
    legacyAliases: [{ alias: "ops_row_policy_read" }],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.row_policy_read",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.agent.apply",
    canonicalName: "gov_agent_apply",
    title: "受托助手管理",
    description: "预演或确认普通助手启停（enabled）、完整角色绑定（role_ids）或追加个人行限制（constraint）。仅限获准的普通角色和约束值，本地文件模式。",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["gov_agent_apply"],
    legacyAliases: [{ alias: "ops_agent_apply" }],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.agent_apply",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.token.apply",
    canonicalName: "gov_token_apply",
    title: "受托凭据管理",
    description: "仅在本地文件模式预演或确认普通助手凭据的签发、续期或吊销。签发只交已核验的本人私有端，需 label、recipient_uid、channel_id、expires_at；续期需 token_id、expires_at；吊销需 token_id。",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["gov_token_apply"],
    legacyAliases: [{ alias: "ops_token_issue" }],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.token_apply",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.agent.read",
    canonicalName: "gov_agent_read",
    title: "助手身份核对",
    description: "查看指定助手的启用状态与授权角色。仅限所有者明确委托的对象，不返回凭证原文或写入确认。",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["gov_agent_read"],
    legacyAliases: [{ alias: "ops_agent_read" }],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.agent_read",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.token.read",
    canonicalName: "gov_token_read",
    title: "凭证核对",
    description: "查看指定助手的脱敏凭证标识与有效期。仅限所有者明确委托的对象，不返回凭证原文或写入确认。",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["gov_token_read"],
    legacyAliases: [{ alias: "ops_token_read" }],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.token_read",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.wiki_content.apply",
    canonicalName: "gov_wiki_content_apply",
    title: "Wiki 正文批量写入",
    description:
      "配置助手 Wiki 正文写工具：包装既有 upload / 单篇 create·update / 版本 restore（preview → commit）；不改对象 ACL",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["gov_wiki_content_apply"],
    legacyAliases: [],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["wiki"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.wiki_content.apply",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.wiki_access.apply",
    canonicalName: "gov_wiki_access_apply",
    title: "Wiki 对象访问授权批量变更",
    description:
      "配置助手 Wiki 对象 ACL 批量变更：包装 /api/wiki/access/batch/preview|commit（preview → commit）；与正文写工具严格分授",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["gov_wiki_access_apply"],
    legacyAliases: [],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["wiki"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.wiki_access.apply",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.schema_manifest.apply",
    canonicalName: "gov_schema_manifest_apply",
    title: "Schema Manifest 单表追加",
    description:
      "向既有 Schema Manifest 以 preview → commit 方式 create-only 追加一张新表（单表，preview → commit）",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["gov_schema_manifest_apply"],
    legacyAliases: [],
    budgetTier: "none",
    connectionScoped: true,
    ownerOnly: false,
    write: true,
    managedAssetKinds: ["semantic"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.schema_manifest.apply",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.gov.source_semantic.get",
    canonicalName: "gov_source_semantic_get",
    title: "单表语义只读查询",
    description:
      "只读查看授权连接下单表语义资产：list / detail / history（仅 overlay）/ diff",
    domain: "governance",
    toolClass: "ControlPlane",
    minLegacyGrant: ["gov_source_semantic_get"],
    legacyAliases: [],
    budgetTier: "none",
    connectionScoped: true,
    ownerOnly: false,
    write: false,
    managedAssetKinds: ["semantic"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.gov.source_semantic.get",
    accessGrade: "control"
  },

  // ─── Observe (4) ─────────────────────────────────────────────────────────
  {
    capabilityId: "cap.obs.status.get",
    canonicalName: "obs_status_get",
    title: "实例/发布/连接状态探针",
    description: "只读探针：查看实例运行态、发布态与连接态（按已授权子域聚合返回）",
    domain: "observe",
    toolClass: "ControlPlane",
    minLegacyGrant: ["lucy_ops_runtime_status", "lucy_ops_publish_status", "lucy_ops_connection_status"],
    legacyAliases: [
      { alias: "lucy_ops_runtime_status", lockedScope: "runtime", description: "实例运行状态探针" },
      { alias: "lucy_ops_publish_status", lockedScope: "publish", description: "发布状态探针" },
      { alias: "lucy_ops_connection_status", lockedScope: "connections", description: "连接状态探针" }
    ],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    probe: true,
    managedAssetKinds: ["governance", "publish"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.obs.status.get",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.obs.inventory.list",
    canonicalName: "obs_inventory_list",
    title: "语义层与 Skill 库存探针",
    description: "只读探针：查看语义层与 Skill 文件计数（按已授权子域聚合返回）",
    domain: "observe",
    toolClass: "ControlPlane",
    minLegacyGrant: ["lucy_ops_semantic_inventory", "lucy_ops_skill_inventory"],
    legacyAliases: [
      { alias: "lucy_ops_semantic_inventory", lockedScope: "semantic", description: "语义层库存探针" },
      { alias: "lucy_ops_skill_inventory", lockedScope: "skill", description: "Skill 库存探针" }
    ],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    probe: true,
    managedAssetKinds: ["semantic", "skill"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.obs.inventory.list",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.obs.wiki_inventory.list",
    canonicalName: "obs_wiki_inventory_list",
    title: "Wiki 库存探针",
    description: "只读探针：查看 Wiki 页面清单（独立 wiki 域授权）",
    domain: "observe",
    toolClass: "ControlPlane",
    minLegacyGrant: ["lucy_ops_wiki_inventory"],
    legacyAliases: [
      { alias: "lucy_ops_wiki_inventory", description: "Wiki 库存探针" }
    ],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    probe: true,
    managedAssetKinds: ["wiki"],
    atomicity: "batch_all_or_nothing",
    operationNamespaceId: "op.obs.wiki_inventory.list",
    accessGrade: "control"
  },
  {
    capabilityId: "cap.obs.diagnose.run",
    canonicalName: "obs_diagnose_run",
    title: "因果诊断记录查询",
    description: "只读探针：按 request_id 或有界 time_window 查询实例因果诊断记录",
    domain: "observe",
    toolClass: "ControlPlane",
    minLegacyGrant: ["lucy_ops_diagnose"],
    legacyAliases: [
      { alias: "lucy_ops_diagnose", description: "因果诊断记录查询" }
    ],
    budgetTier: "none",
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    probe: true,
    managedAssetKinds: ["governance"],
    atomicity: "batch_all_or_nothing",
    paramWhitelistMap: {
      request_id: ["requestId"],
      time_window: ["timeWindow"]
    },
    operationNamespaceId: "op.obs.diagnose.run",
    accessGrade: "control"
  }
] as const;

// ─── Startup / Activation Fail-Closed Validator ──────────────────────────────

export interface ToolRegistryValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

export function validateToolRegistry(
  entries: readonly ToolRegistryEntry[] = TOOL_REGISTRY
): ToolRegistryValidationResult {
  const errors: string[] = [];
  const denySet = new Set<string>(ABSOLUTE_DENY_BASELINE_TOOLS);
  const seenCanonical = new Set<string>();
  const seenCapability = new Set<string>();
  const seenAliases = new Map<string, string>();

  for (const entry of entries) {
    if (!entry.canonicalName || !entry.canonicalName.trim()) {
      errors.push("empty_canonical_name");
      continue;
    }
    if (!ALLOWED_CANONICAL_PREFIXES.some((prefix) => entry.canonicalName.startsWith(prefix))) {
      errors.push(`invalid_canonical_prefix:${entry.canonicalName}`);
    }
    if (denySet.has(entry.canonicalName)) {
      errors.push(`canonical_overlaps_absolute_deny:${entry.canonicalName}`);
    }
    if (seenCanonical.has(entry.canonicalName)) {
      errors.push(`duplicate_canonical_name:${entry.canonicalName}`);
    }
    seenCanonical.add(entry.canonicalName);

    if (!entry.capabilityId || seenCapability.has(entry.capabilityId)) {
      errors.push(`duplicate_or_empty_capability_id:${entry.capabilityId}`);
    }
    seenCapability.add(entry.capabilityId);

    if (!entry.operationNamespaceId || !entry.operationNamespaceId.trim()) {
      errors.push(`empty_operation_namespace:${entry.canonicalName}`);
    }

    const validName = /^[a-z][a-z0-9_]{0,63}$/;
    if (!validName.test(entry.canonicalName)) errors.push("unsafe_canonical");
    for (const aliasSpec of entry.legacyAliases) {
      if (!validName.test(aliasSpec.alias)) errors.push("unsafe_alias");
      const locks = [aliasSpec.lockedScope, aliasSpec.lockedView, aliasSpec.lockedAction].filter(x => x !== undefined);
      if (locks.some(x => !validName.test(x!)) ||
          (aliasSpec.alias === entry.canonicalName && (locks.length || aliasSpec.callOnly))) {
        errors.push(`ambiguous_action:${aliasSpec.alias}`);
      }
      if (denySet.has(aliasSpec.alias)) {
        errors.push(`alias_overlaps_absolute_deny:${aliasSpec.alias}`);
      }
      const existingOwner = seenAliases.get(aliasSpec.alias);
      if (existingOwner) {
        errors.push(`duplicate_legacy_alias:${aliasSpec.alias}:${existingOwner}:${entry.canonicalName}`);
      }
      seenAliases.set(aliasSpec.alias, entry.canonicalName);
    }
  }

  if (entries !== TOOL_REGISTRY) {
    for (const published of TOOL_REGISTRY) {
      const next = entries.find(e => e.capabilityId === published.capabilityId);
      if (!next || next.canonicalName !== published.canonicalName)
        errors.push(`missing_binding:${published.canonicalName}`);
      else if (next.legacyAliases.some(a => !published.legacyAliases.some(old => old.alias === a.alias)))
        errors.push(`unverified_alias:${published.canonicalName}`);
    }
  }
  for (const [alias, owner] of seenAliases.entries()) {
    if (seenCanonical.has(alias) && alias !== owner) {
      errors.push(`alias_collides_with_other_canonical:${alias}:${owner}`);
    }
  }

  // This grant is deliberately not a tool. Only the module-gated staging
  // capability consumes it, and its reviewed handler has its own name.
  if (seenCanonical.has(DATA_MODELING_PUBLISHER_GRANT) || seenAliases.has(DATA_MODELING_PUBLISHER_GRANT)) {
    errors.push("publisher_grant_is_not_callable");
  }
  for (const entry of entries) {
    if (entry.canonicalName === GOV_STAGING_SUBMIT_TOOL &&
        (entry.capabilityId !== "cap.gov.staging.submit" || entry.conditional !== "data_modeling_flag" ||
         entry.minLegacyGrant.length !== 1 || entry.minLegacyGrant[0] !== DATA_MODELING_PUBLISHER_GRANT)) {
      errors.push("invalid_staging_grant");
    }
    for (const target of entry.minLegacyGrant) {
      if (entry.canonicalName === GOV_STAGING_SUBMIT_TOOL && target === DATA_MODELING_PUBLISHER_GRANT) continue;
      if (!seenCanonical.has(target) && !seenAliases.has(target)) errors.push(`unknown_target:${target}`);
    }
    // Reject candidates without a matching, reviewed dispatch binding.
    if (entries !== TOOL_REGISTRY) {
      const published = TOOL_REGISTRY.find(e => e.capabilityId === entry.capabilityId);
      if (!published) errors.push(`unverified_capability:${entry.canonicalName}`);
      for (const old of published?.legacyAliases ?? []) {
        const next = entry.legacyAliases.find(a => a.alias === old.alias);
        if (!next || next.lockedScope !== old.lockedScope || next.lockedView !== old.lockedView ||
            next.lockedAction !== old.lockedAction || !!next.callOnly !== !!old.callOnly) {
          errors.push(`incompatible_binding:${old.alias}`);
        }
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

// Fail-closed at module load time if built-in registry violates invariants.
const BUILTIN_VALIDATION = validateToolRegistry(TOOL_REGISTRY);
if (!BUILTIN_VALIDATION.ok) {
  throw new Error(`TOOL_REGISTRY validation failed: ${BUILTIN_VALIDATION.errors.join(", ")}`);
}

// ─── Lookup Indexes ──────────────────────────────────────────────────────────

const BY_CANONICAL = new Map<string, ToolRegistryEntry>();
const BY_ALIAS = new Map<string, { entry: ToolRegistryEntry; aliasSpec: LegacyAliasSpec }>();

for (const entry of TOOL_REGISTRY) {
  BY_CANONICAL.set(entry.canonicalName, entry);
  for (const aliasSpec of entry.legacyAliases) {
    BY_ALIAS.set(aliasSpec.alias, { entry, aliasSpec });
  }
}

export interface ResolvedToolMatch {
  readonly entry: ToolRegistryEntry;
  readonly matchedAs: "canonical" | "alias";
  readonly aliasSpec?: LegacyAliasSpec;
}

export function resolveToolOrAlias(name: string): ResolvedToolMatch | undefined {
  if (typeof name !== "string" || name.length === 0) return undefined;
  const canonical = BY_CANONICAL.get(name);
  if (canonical) {
    const sameNameAlias = canonical.legacyAliases.find((a) => a.alias === name);
    return { entry: canonical, matchedAs: "canonical", ...(sameNameAlias ? { aliasSpec: sameNameAlias } : {}) };
  }
  const aliasMatch = BY_ALIAS.get(name);
  if (aliasMatch) {
    return { entry: aliasMatch.entry, matchedAs: "alias", aliasSpec: aliasMatch.aliasSpec };
  }
  return undefined;
}

export function canonicalizeToolName(name: string): string {
  return resolveToolOrAlias(name)?.entry.canonicalName ?? name;
}

export function operationNamespaceForTool(name: string): string | undefined {
  return resolveToolOrAlias(name)?.entry.operationNamespaceId;
}

export function formatToolNameForSession(name: string, profile: ToolProfile): string {
  const match = resolveToolOrAlias(name);
  if (!match) return name;
  if (profile === "canonical") return match.entry.canonicalName;
  if (match.matchedAs === "alias" && match.aliasSpec && !match.aliasSpec.callOnly) return match.aliasSpec.alias;
  const preferredLegacy = match.entry.legacyAliases.find((a) => !a.callOnly);
  return preferredLegacy?.alias ?? match.entry.canonicalName;
}

export function expandCanonicalGrantToLegacy(toolName: string): readonly string[] {
  const canonical = BY_CANONICAL.get(toolName);
  if (!canonical) return [toolName];
  return canonical.minLegacyGrant;
}

// ─── Derived Sets for Consumers ──────────────────────────────────────────────

export const ALL_REGISTERED_CANONICAL_TOOLS: readonly string[] = TOOL_REGISTRY.map((e) => e.canonicalName);

export const CANONICAL_DATA_PLANE_TOOLS: readonly string[] = TOOL_REGISTRY
  .filter((e) => e.toolClass === "DataPlane")
  .map((e) => e.canonicalName);

export const CANONICAL_META_TOOLS: readonly string[] = TOOL_REGISTRY
  .filter((e) => e.toolClass === "Meta")
  .map((e) => e.canonicalName);

export const CANONICAL_CONTEXT_TOOLS: readonly string[] = TOOL_REGISTRY
  .filter((e) => e.contextChannel)
  .map((e) => e.canonicalName);

export const CANONICAL_CONTROL_PLANE_TOOLS: readonly string[] = TOOL_REGISTRY
  .filter((e) => e.toolClass === "ControlPlane")
  .map((e) => e.canonicalName);

export const CANONICAL_TABLE_TOUCHING_TOOLS: readonly string[] = TOOL_REGISTRY
  .filter((e) => e.tableTouching)
  .map((e) => e.canonicalName);

export const CANONICAL_OPS_CONTROL_PLANE_TOOLS: readonly string[] = TOOL_REGISTRY
  .filter((e) => e.toolClass === "ControlPlane" && e.canonicalName !== "gov_semantic_validate")
  .map((e) => e.canonicalName);

export function canonicalToolsByAccessGrade(grade: ToolAccessGrade): readonly string[] {
  return TOOL_REGISTRY.filter((e) => e.accessGrade === grade).map((e) => e.canonicalName);
}

export interface ToolRegistryVisibilityOptions {
  readonly dataModelingEnabled?: boolean;
}

/**
 * Evaluates module-level conditional visibility for a registry entry.
 * Entries gated by `data_modeling_flag` are strictly invisible when
 * `modules.data_modeling.enabled` is false (default).
 */
export function isToolVisibleInRegistry(
  entryOrName: ToolRegistryEntry | string,
  options?: ToolRegistryVisibilityOptions
): boolean {
  const entry =
    typeof entryOrName === "string"
      ? resolveToolOrAlias(entryOrName)?.entry
      : entryOrName;
  if (!entry) return false;
  if (entry.conditional === "data_modeling_flag") {
    return options?.dataModelingEnabled ?? isDataModelingEnabled();
  }
  return true;
}

/** Returns only entries currently visible under active module switches. */
export function getActiveToolRegistry(
  options?: ToolRegistryVisibilityOptions
): readonly ToolRegistryEntry[] {
  return TOOL_REGISTRY.filter((entry) => isToolVisibleInRegistry(entry, options));
}

// ─── Top-Level Whitelist Control-Key Normalization (REQ-0252 §4.1) ──────────

function valuesCanonicallyEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== "object") return false;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export type NormalizeWhitelistedArgsResult =
  | {
      readonly ok: true;
      readonly args: Record<string, unknown>;
      readonly canonicalTool: string;
      readonly lockedAction?: string;
      readonly lockedView?: string;
      readonly lockedScope?: string;
    }
  | {
      readonly ok: false;
      readonly reason: "invalid_arguments";
      readonly auditReasonParam: string;
      readonly conflictingParam: string;
    };

/**
 * Normalizes ONLY top-level keys declared in `entry.paramWhitelistMap` (plus
 * locked alias action/view/scope). Business payload fields (`filters`,
 * `dimensions`, `measures`, YAML/Markdown content) are copied by reference
 * without any recursive key rewriting.
 */
export function normalizeWhitelistedToolArgs(
  toolName: string,
  rawArgs: unknown
): NormalizeWhitelistedArgsResult {
  const match = resolveToolOrAlias(toolName);
  const input: Record<string, unknown> =
    rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
      ? { ...(rawArgs as Record<string, unknown>) }
      : {};

  if (!match) {
    return { ok: true, args: input, canonicalTool: toolName };
  }

  const { entry, aliasSpec } = match;
  const whitelist = entry.paramWhitelistMap;

  if (whitelist) {
    for (const [canonicalKey, aliasKeys] of Object.entries(whitelist)) {
      const presentEntries: Array<{ key: string; value: unknown }> = [];
      if (Object.prototype.hasOwnProperty.call(input, canonicalKey) && input[canonicalKey] !== undefined) {
        presentEntries.push({ key: canonicalKey, value: input[canonicalKey] });
      }
      for (const aliasKey of aliasKeys) {
        if (aliasKey === canonicalKey) continue;
        if (Object.prototype.hasOwnProperty.call(input, aliasKey) && input[aliasKey] !== undefined) {
          presentEntries.push({ key: aliasKey, value: input[aliasKey] });
        }
      }
      if (presentEntries.length === 0) continue;
      const firstValue = presentEntries[0]!.value;
      for (let i = 1; i < presentEntries.length; i += 1) {
        if (!valuesCanonicallyEqual(firstValue, presentEntries[i]!.value)) {
          return {
            ok: false,
            reason: "invalid_arguments",
            auditReasonParam: `invalid_arguments:${entry.canonicalName}:${canonicalKey}_conflict`,
            conflictingParam: canonicalKey
          };
        }
      }
      input[canonicalKey] = firstValue;
      for (const aliasKey of aliasKeys) {
        if (aliasKey !== canonicalKey) {
          delete input[aliasKey];
        }
      }
    }
  }

  // Enforce locked action / view / scope when invoked through a locked legacy alias
  if (aliasSpec?.lockedAction) {
    if (input.action !== undefined && input.action !== aliasSpec.lockedAction) {
      return {
        ok: false,
        reason: "invalid_arguments",
        auditReasonParam: `invalid_arguments:${entry.canonicalName}:action_conflict`,
        conflictingParam: "action"
      };
    }
    input.action = aliasSpec.lockedAction;
  }
  if (aliasSpec?.lockedView) {
    if (input.view !== undefined && input.view !== aliasSpec.lockedView) {
      return {
        ok: false,
        reason: "invalid_arguments",
        auditReasonParam: `invalid_arguments:${entry.canonicalName}:view_conflict`,
        conflictingParam: "view"
      };
    }
    input.view = aliasSpec.lockedView;
  }
  if (aliasSpec?.lockedScope) {
    if (input.scope !== undefined && input.scope !== aliasSpec.lockedScope) {
      return {
        ok: false,
        reason: "invalid_arguments",
        auditReasonParam: `invalid_arguments:${entry.canonicalName}:scope_conflict`,
        conflictingParam: "scope"
      };
    }
    input.scope = aliasSpec.lockedScope;
  }

  return {
    ok: true,
    args: input,
    canonicalTool: entry.canonicalName,
    ...(aliasSpec?.lockedAction ? { lockedAction: aliasSpec.lockedAction } : {}),
    ...(aliasSpec?.lockedView ? { lockedView: aliasSpec.lockedView } : {}),
    ...(aliasSpec?.lockedScope ? { lockedScope: aliasSpec.lockedScope } : {})
  };
}
