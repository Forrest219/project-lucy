import type { YamlRole } from "./agents.js";
import { DATA_PLANE_TOOLS, META_TOOLS } from "../proxy/acl.js";
import { DATA_HANDOFF_PREPARE_TOOL } from "../modules/data-modeling/config.js";
import { APP_HOSTING_MCP_TOOLS } from "../apps/mcp-tools.js";
import { SELF_IDENTITY_GET_TOOL } from "../mcp/tool-registry.js";
import {
  OPS_EVIDENCE_CONNECTION_ID,
  OPS_EVIDENCE_CONNECTION_ID_CANONICAL,
  OPS_EVIDENCE_FROZEN,
  OPS_EVIDENCE_ROLE_ID
} from "../ops-evidence/contract.js";
import {
  isCatalogExplorerRoleId,
  isTemplateConfigOperatorRoleId,
  isTemplateOpsObserverRoleId,
  isUsageAnalystRoleId,
  LUCY_ADMIN_ROLE_ID_LEGACY,
  LUCY_CONFIG_ROLE_ID_LEGACY,
  LUCY_OPS_PROBE_READER_ROLE_ID_LEGACY,
  LUCY_OPS_READER_ROLE_ID_LEGACY,
  SYSTEM_CATALOG_EXPLORER_ROLE_ID,
  SYSTEM_USAGE_ANALYST_ROLE_ID,
  TEMPLATE_CONFIG_OPERATOR_ROLE_ID,
  TEMPLATE_OPS_OBSERVER_ROLE_ID
} from "../../src/lib/builtinIds.js";

export interface RoleTemplate extends YamlRole {
  id: string;
}

const READONLY_TOOLS = [
  "lucy_catalog",
  "lucy_read_source",
  "lucy_query",
  "lucy_explain_query",
  "lucy_freshness",
  "lucy_begin_question",
  "lucy_continue_question",
  "kx_catalog",
  "wiki_search",
  "wiki_read",
  "entity_details"
];
export const LUCY_R1_EXACT_TOOLS = [
  "lucy_catalog",
  "lucy_read_source",
  "lucy_query",
  "lucy_explain_query",
  "lucy_freshness",
  "lucy_begin_question",
  "lucy_continue_question"
];
const SUPERSTORE_NAMES = ["superstore_orders", "superstore_people", "superstore_returns"];
const POC_R1_NAMES = [
  "poc_metric_catalog",
  "poc_app_active_daily",
  "poc_ad_revenue_daily",
  "poc_ad_revenue_by_type_daily",
  "poc_ceo_metric_snapshot"
];
const KX_NAMES = [
  "kx_dim_company",
  "kx_dim_financial_item",
  "kx_fact_financial_amount",
  "kx_vw_balance_sheet_detail",
  "kx_vw_cash_flow_statement_detail",
  "kx_vw_income_statement_detail"
];

/**
 * Spec 131 — lucy_admin tools = DataPlane ∪ Meta (AbsoluteDeny never included).
 * REQ-0248 — `data_handoff_prepare` is a module-conditional Meta tool
 * (`conditional: "data_modeling_flag"`) that must not be auto-granted to the
 * existing read-only lucy_admin template (nor appended to existing volumes by
 * ensure-system-formal-roles); admins grant it explicitly.
 */
export const LUCY_ADMIN_TOOLS = [
  ...DATA_PLANE_TOOLS,
  // REQ-0376 & REQ-0393 — self_identity_get and app hosting tools are explicit-grant only:
  // never auto-grant them to new roles, presets, system templates (incl. lucy_admin) or old-volume补写.
  ...META_TOOLS.filter(
    (tool) =>
      tool !== DATA_HANDOFF_PREPARE_TOOL &&
      tool !== SELF_IDENTITY_GET_TOOL &&
      !(APP_HOSTING_MCP_TOOLS as readonly string[]).includes(tool)
  )
];

/** Spec 131 preset ops data-plane Role id; formal yaml instance must not be deleted via Admin. */
export const LUCY_ADMIN_ROLE_ID = LUCY_ADMIN_ROLE_ID_LEGACY;

/** Reserved delete-protected Role ids: 核心双 ID（lucy_admin / lucy_ops_reader）；REQ-0177 S3 B6 同时覆盖规范 ID。 */
export const DELETE_PROTECTED_ROLE_IDS: readonly string[] = [LUCY_ADMIN_ROLE_ID, OPS_EVIDENCE_ROLE_ID];

/** REQ-0262 Wave P0-A — canonical v3 built-in role IDs. */
export {
  SYSTEM_CATALOG_EXPLORER_ROLE_ID,
  SYSTEM_USAGE_ANALYST_ROLE_ID,
  TEMPLATE_CONFIG_OPERATOR_ROLE_ID,
  TEMPLATE_OPS_OBSERVER_ROLE_ID
};

/** Delete protection applies equally to legacy and canonical built-in IDs. */
export function isDeleteProtectedRole(roleId: string): boolean {
  return DELETE_PROTECTED_ROLE_IDS.includes(roleId)
    || isCatalogExplorerRoleId(roleId)
    || isUsageAnalystRoleId(roleId);
}

/** Whether a role id is a built-in reference template (old or new spelling). */
export function isBuiltinTemplateRoleId(roleId: string): boolean {
  const template = ROLE_TEMPLATES[roleId];
  if (!template) return false;
  return isCatalogExplorerRoleId(roleId)
    || isUsageAnalystRoleId(roleId)
    || isTemplateConfigOperatorRoleId(roleId)
    || isTemplateOpsObserverRoleId(roleId)
    || roleId in ROLE_TEMPLATES;
}

export const ROLE_TEMPLATES: Record<string, RoleTemplate> = {
  [LUCY_ADMIN_ROLE_ID_LEGACY]: {
    id: LUCY_ADMIN_ROLE_ID,
    // REQ-0170 SC-08 — outward primary name 全启用表; machine id lucy_admin retained.
    description:
      "全启用表（兼容旧称 Platform Explorer／平台探索）：当前全部业务已启用表只读问数，不含平台用量；属授权角色模板，不是站点 Admin／不是第四站点角色。新启用表随目录自动生效。",
    permission_model_version: 2,
    allow: {
      connections: ["*"],
      source_scope: "catalog_bound",
      tools: LUCY_ADMIN_TOOLS
    }
  },
  lucy_r1_exact_readonly: {
    id: "lucy_r1_exact_readonly",
    description:
      "Lucy R1 发布证据账号模板：仅允许访问 POC 数据源和 6 个受控查询工具。用于发布验收，不建议作为日常 Agent 角色。",
    allow: {
      connections: ["poc-mysql-aliyun"],
      tableSelectors: [
        {
          connection: "poc-mysql-aliyun",
          schema: "data_agent_poc",
          names: POC_R1_NAMES
        }
      ],
      tools: LUCY_R1_EXACT_TOOLS
    }
  },
  kx_readonly: {
    id: "kx_readonly",
    description: "KX 财务数据只读问答",
    allow: {
      connections: ["mysql-aliyun"],
      tableSelectors: [
        {
          connection: "mysql-aliyun",
          schema: "dataforai",
          names: KX_NAMES
        }
      ],
      tools: READONLY_TOOLS
    }
  },
  superstore_readonly: {
    id: "superstore_readonly",
    description: "Superstore 零售只读",
    allow: {
      connections: ["mysql-aliyun"],
      tableSelectors: [
        {
          connection: "mysql-aliyun",
          schema: "dataforai",
          names: SUPERSTORE_NAMES
        }
      ],
      tools: READONLY_TOOLS
    }
  },
  wiki_only: {
    id: "wiki_only",
    description: "仅访问 wiki / context",
    allow: {
      tools: ["wiki_search", "wiki_read", "dictionary_search", "discover_data"]
    }
  },
  guard_test: {
    id: "guard_test",
    description: "安全 attack 工具，无数据权限",
    allow: {
      connections: ["mysql-aliyun"],
      tools: ["entity_details"]
    }
  },
  dev_superstore: {
    id: "dev_superstore",
    description: "开发者模板：superstore 全表 + wiki + discover",
    allow: {
      connections: ["mysql-aliyun"],
      tableSelectors: [
        {
          connection: "mysql-aliyun",
          schema: "dataforai",
          names: SUPERSTORE_NAMES
        }
      ],
      tools: [...READONLY_TOOLS, "discover_data", "dictionary_search"]
    }
  },
  /**
   * Spec 149 §6 + 可问治理面 D22 — 运维问数角色参考模板。
   *
   * 连接只有 `lucy-ops`；`names` 必须列出**当前全部** sourceName（含 W1）；
   * `row_access: all`；禁止 `source_scope: catalog_bound`。
   * `schema` 用 T0 冻结的 schema 字段，`names` 用 sourceName（都**不是** physicalTable）。
   *
   * 已落盘正式 Role 不会被 ensure 自动扩表（SC-17c）；须运营显式扩权或从本模板新建。
   */
  [OPS_EVIDENCE_ROLE_ID]: {
    id: OPS_EVIDENCE_ROLE_ID,
    // REQ-0170 SC-09 — access-role pack, not a fourth site role.
    description:
      "平台用量分析（授权角色，非站点角色；旧称运维问数角色）：只读访问平台用量连接（lucy-ops）的调用流水与可问治理面源，可查看生成 SQL。与全启用表正交，不并入 lucy_admin。",
    allow: {
      connections: [OPS_EVIDENCE_CONNECTION_ID],
      tableSelectors: [
        {
          connection: OPS_EVIDENCE_CONNECTION_ID,
          schema: OPS_EVIDENCE_FROZEN.schema,
          names: Object.values(OPS_EVIDENCE_FROZEN.sourceName),
          row_access: "all"
        }
      ],
      tools: [
        "lucy_catalog",
        "connection_list",
        "lucy_query",
        "lucy_read_source",
        "lucy_explain_query",
        "lucy_freshness",
        "lucy_begin_question",
        "lucy_continue_question",
        "wiki_search",
        "wiki_read",
        "lucy_skill_search",
        "lucy_skill_read"
      ]
    }
  },
  /**
   * REQ-0161 §2/§4 — 配置运维参考模板（lucy_config Role）。
   *
   * 只含两条 `allow.ops` grant：`lucy_ops_connection_tables` 必需 `governance`，
   * `lucy_ops_source_import` 必需 `semantic`。模板 grant **不带连接**——授权连接
   * 待实例选择；现有通用匹配唯有精确连接命中才授权（fail-closed），未填写前
   * 不授予任何目标。纯配置模板省略数据面 `allow.tools`、数据连接与通配符。
   */
  [LUCY_CONFIG_ROLE_ID_LEGACY]: {
    id: LUCY_CONFIG_ROLE_ID_LEGACY,
    // REQ-0170 SC-09 — config-assistant capability pack, not a fourth site role.
    description:
      "配置助手能力包（授权角色，非第四站点角色）：经 allow.ops 在授权连接执行配置写入——lucy_ops_connection_tables 设置启用表范围、移除 Schema；lucy_ops_source_import 导入表语义、恢复历史版本。授权连接待实例选择。",
    allow: {
      ops: [
        {
          tools: ["lucy_ops_connection_tables"],
          asset_kinds: ["governance"]
        },
        {
          tools: ["lucy_ops_source_import"],
          asset_kinds: ["semantic"]
        }
      ]
    }
  },
  /**
   * REQ-0228 A1.4 — 只读运维探针参考模板（独立于 `lucy_ops_reader`，后者不改）。
   *
   * 五条只读 grant（`instance_scope: read_only`）：`lucy_ops_runtime_status`／`lucy_ops_connection_status` 需 `governance`，
   * `lucy_ops_publish_status` 需 `publish`，`lucy_ops_semantic_inventory` 需 `semantic`，`lucy_ops_skill_inventory` 需 `skill`。**模板不是正式角色**：Owner 须经既有 Role API
   * （复制）创建同名或自选名的正式角色后才能绑定 Agent；不自动 ensure、不自动绑定、
   * 不依赖统计连接。后续切片新增的探针由对应切片另行追加 grant。
   */
  [LUCY_OPS_PROBE_READER_ROLE_ID_LEGACY]: {
    id: LUCY_OPS_PROBE_READER_ROLE_ID_LEGACY,
    description:
      "运维探针只读能力包（授权角色，非站点角色）：经 allow.ops 只读查询实例运行状态、发布状态、连接状态，以及语义层／Skill 文件计数。不含 Wiki 页面清单（须显式追加 wiki 域授权）与任何数据面能力，不写配置。需由所有者复制为正式角色后绑定 Agent。",
    allow: {
      ops: [
        {
          tools: ["lucy_ops_runtime_status"],
          asset_kinds: ["governance"],
          instance_scope: "read_only"
        },
        {
          tools: ["lucy_ops_publish_status"],
          asset_kinds: ["publish"],
          instance_scope: "read_only"
        },
        {
          tools: ["lucy_ops_connection_status"],
          asset_kinds: ["governance"],
          instance_scope: "read_only"
        },
        {
          tools: ["lucy_ops_semantic_inventory"],
          asset_kinds: ["semantic"],
          instance_scope: "read_only"
        },
        {
          tools: ["lucy_ops_skill_inventory"],
          asset_kinds: ["skill"],
          instance_scope: "read_only"
        }
        // `lucy_ops_wiki_inventory` 刻意不在模板内：它按 D12 跨 ACL 披露页面键／目录，
        // 须由 Owner 在复制出的正式角色里**显式**追加 wiki 域 grant。
      ]
    }
  }
};

/**
 * REQ-0262 Wave P0-A — canonical (v3) built-in reference templates.
 *
 * Kept non-enumerable so existing admin template listings and legacy seeds do
 * not suddenly duplicate every built-in role, while `ROLE_TEMPLATES.<newId>`
 * and `expandTemplate("<newId>")` resolve with the canonical machine ID and
 * canonical telemetry connection ID.
 */
const CANONICAL_ALIAS_TEMPLATES: Record<string, RoleTemplate> = {
  [SYSTEM_CATALOG_EXPLORER_ROLE_ID]: {
    ...structuredClone(ROLE_TEMPLATES[LUCY_ADMIN_ROLE_ID_LEGACY]),
    id: SYSTEM_CATALOG_EXPLORER_ROLE_ID
  },
  [SYSTEM_USAGE_ANALYST_ROLE_ID]: (() => {
    const base = structuredClone(ROLE_TEMPLATES[OPS_EVIDENCE_ROLE_ID]) as RoleTemplate;
    base.id = SYSTEM_USAGE_ANALYST_ROLE_ID;
    if (base.allow) {
      base.allow.connections = (base.allow.connections ?? []).map((id) =>
        id === OPS_EVIDENCE_CONNECTION_ID ? OPS_EVIDENCE_CONNECTION_ID_CANONICAL : id
      );
      for (const selector of base.allow.tableSelectors ?? []) {
        if (selector.connection === OPS_EVIDENCE_CONNECTION_ID) {
          selector.connection = OPS_EVIDENCE_CONNECTION_ID_CANONICAL;
        }
      }
    }
    return base;
  })(),
  [TEMPLATE_CONFIG_OPERATOR_ROLE_ID]: {
    ...structuredClone(ROLE_TEMPLATES[LUCY_CONFIG_ROLE_ID_LEGACY]),
    id: TEMPLATE_CONFIG_OPERATOR_ROLE_ID
  },
  [TEMPLATE_OPS_OBSERVER_ROLE_ID]: {
    ...structuredClone(ROLE_TEMPLATES[LUCY_OPS_PROBE_READER_ROLE_ID_LEGACY]),
    id: TEMPLATE_OPS_OBSERVER_ROLE_ID
  }
};

for (const [canonicalId, template] of Object.entries(CANONICAL_ALIAS_TEMPLATES)) {
  if (!(canonicalId in ROLE_TEMPLATES)) {
    Object.defineProperty(ROLE_TEMPLATES, canonicalId, {
      value: template,
      enumerable: false,
      configurable: false,
      writable: false
    });
  }
}

export function expandTemplate(templateId: string): YamlRole | undefined {
  const template = ROLE_TEMPLATES[templateId];
  if (!template) return undefined;
  const { id: _id, ...role } = template;
  return structuredClone(role);
}
