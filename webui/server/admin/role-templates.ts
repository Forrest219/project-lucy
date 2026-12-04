import type { YamlRole } from "./agents.js";
import { DATA_PLANE_TOOLS, META_TOOLS } from "../proxy/acl.js";
import {
  OPS_EVIDENCE_CONNECTION_ID,
  OPS_EVIDENCE_FROZEN,
  OPS_EVIDENCE_ROLE_ID
} from "../ops-evidence/contract.js";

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

/** Spec 131 — lucy_admin tools = DataPlane ∪ Meta (AbsoluteDeny never included). */
export const LUCY_ADMIN_TOOLS = [...DATA_PLANE_TOOLS, ...META_TOOLS];

/** Spec 131 preset ops data-plane Role id; formal yaml instance must not be deleted via Admin. */
export const LUCY_ADMIN_ROLE_ID = "lucy_admin";

export function isDeleteProtectedRole(roleId: string): boolean {
  return roleId === LUCY_ADMIN_ROLE_ID;
}

export const ROLE_TEMPLATES: Record<string, RoleTemplate> = {
  lucy_admin: {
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
  lucy_config: {
    id: "lucy_config",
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
  }
};

export function expandTemplate(templateId: string): YamlRole | undefined {
  const template = ROLE_TEMPLATES[templateId];
  if (!template) return undefined;
  const { id: _id, ...role } = template;
  return structuredClone(role);
}
