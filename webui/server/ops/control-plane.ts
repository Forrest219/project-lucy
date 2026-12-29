/**
 * L25-16 — 运维控制面工具登记表（Spec §3.1 / §3.3）。
 *
 * 本模块是控制面工具的**单一事实源**：工具名、适用域（managed_asset_kinds）、
 * 是否连接域（connection_scoped）、是否 owner-only、读/写标记与原子性口径。
 *
 * 分类判定（`ToolClass = "ControlPlane"`）在 `webui/server/proxy/acl.ts` 中实现，
 * 但**工具名单从本模块导入**，避免两处各写一份清单。
 *
 * 本模块不得 import `proxy/acl.ts`：`acl.ts` 反向依赖本模块，导入会形成循环。
 */

import { TOOL_REGISTRY } from "../mcp/tool-registry.js";
import { GOV_STAGING_SUBMIT_TOOL } from "../modules/data-modeling/config.js";

/**
 * 域词汇复用 `ConfigAuditAssetKind`（governance | semantic | wiki | eval | publish | skill），
 * 不新增枚举，使授权与审计分类同源。这里结构化重复一次，避免 import 环。
 */
export type OpsAssetKind = "governance" | "semantic" | "wiki" | "eval" | "publish" | "skill";

export const OPS_ASSET_KINDS: readonly OpsAssetKind[] = [
  "governance",
  "semantic",
  "wiki",
  "eval",
  "publish",
  "skill"
];

/**
 * 原子性口径（Spec §4.3）：
 * - `batch_all_or_nothing`：整批全成或全拒（连接表——全部 KTX 连接配置在同一份 ktx.yaml）。
 * - `group_all_or_nothing`：组内全成或全败，组间部分成功可重放（源表导入——按写集交集分组）。
 */
export type OpsAtomicity = "batch_all_or_nothing" | "group_all_or_nothing";

export interface OpsToolSpec {
  name: string;
  title: string;
  description: string;
  /** 该工具适用的域集合；授权判定要求 grant 的 `asset_kinds` 覆盖它。 */
  managedAssetKinds: OpsAssetKind[];
  /** 是否绑定连接域；为真时 grant 必须显式给出 `connections`（缺省即拒绝）。 */
  connectionScoped: boolean;
  /** 是否要求 owner-only 委托人。 */
  ownerOnly: boolean;
  /** 是否写类。 */
  write: boolean;
  /**
   * 写类工具的 `dry_run` 缺省语义：为 true 时省略 `dry_run` 按预演处理
   * （`gov_schema_manifest_apply`），缺省保持既有 `lucy_ops_*` 写工具语义
   * （缺省 `dry_run === true` 才预演）。
   */
  defaultDryRun?: boolean;
  atomicity: OpsAtomicity;
  /**
   * REQ-0228 A1.0：只读运维探针（实例级、`write:false`）。探针的 `tools/list` 可见性与
   * 调用授权必须同源判定——**工具名∈grant.tools 且域被覆盖**才列出（见 `matchOpsGrantForTarget`）。
   */
  probe?: boolean;
  delegatedRead?: boolean;
  delegatedAction?: readonly string[];
  /**
   * REQ-0175：Wiki 目标域工具。授权除工具＋`wiki` 域外，还要求同一条 grant 的
   * 精确 `wiki_keys` / `wiki_path_prefixes` 覆盖目标；缺省即 fail-closed。
   */
  wikiScoped?: boolean;
  /**
   * REQ-0175：ACL 授权工具（`gov_wiki_access_apply`）。除 Wiki 目标范围外，还要求
   * 同一条 grant 的 `allowed_target_roles` 覆盖本次授予的目标角色集合。
   */
  accessRoleScoped?: boolean;
}

export const CONTROL_PLANE_TOOLS: readonly OpsToolSpec[] = [
  {
    name: "lucy_ops_connection_tables",
    title: "批量维护连接的启用表范围",
    description:
      "批量设置连接的启用表范围 / 移除 Schema。只改 ktx.yaml，不删除语义文件。" +
      "整批全成或全拒：任一连接校验失败或检测到外部修改，整批不写。",
    managedAssetKinds: ["governance"],
    connectionScoped: true,
    ownerOnly: false,
    write: true,
    atomicity: "batch_all_or_nothing"
  },
  {
    name: "ops_semantic_publish",
    title: "整批发布已交接的语义资产",
    description: "仅消费所有者已明确交接的暂存维护包。先用 validation_id 和 targets 预演，再确认完整影响集并整批提交。任何一项不满足均阻断，受理不等于问数面已生效。重试请保持原幂等键。",
    managedAssetKinds: ["semantic", "publish"],
    connectionScoped: true,
    ownerOnly: false,
    write: true,
    defaultDryRun: true,
    atomicity: "batch_all_or_nothing"
  },
  {
    name: "lucy_ops_source_import",
    title: "批量导入源表语义",
    description:
      "批量导入源表语义 / 校验 / 版本回滚。写集相交的目标构成一个原子组，组内全成或全败，" +
      "组间可部分成功并重放。版本回滚经导入写服务落盘。",
    managedAssetKinds: ["semantic"],
    connectionScoped: true,
    ownerOnly: false,
    write: true,
    atomicity: "group_all_or_nothing"
  },
  {
    name: "lucy_ops_concept_list",
    title: "概念注册表列表",
    description: "只读列出 concepts/ 中的概念摘要（无计划机、不创建目录）。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing"
  },
  {
    name: "lucy_ops_concept_show",
    title: "概念详情",
    description: "只读查看单个概念及冲突状态。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing"
  },
  {
    name: "lucy_ops_concept_summary",
    title: "概念汇总",
    description: "只读汇总全部概念或单概念统计。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing"
  },
  {
    name: "lucy_ops_concept_scan",
    title: "扫描候选绑定",
    description:
      "预览→提交扫描 semantic/wiki，写集仅 concepts/*.yaml；单组 batch_all_or_nothing。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    atomicity: "batch_all_or_nothing"
  },
  {
    name: "lucy_ops_concept_set_canonical",
    title: "设定权威绑定",
    description: "预览→提交将 binding 升为 canonical（需 summary）。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    atomicity: "batch_all_or_nothing"
  },
  {
    name: "lucy_ops_concept_reject",
    title: "拒绝绑定",
    description: "预览→提交将 binding 标为 rejected。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    atomicity: "batch_all_or_nothing"
  },
  {
    name: "lucy_ops_runtime_status",
    title: "实例运行状态探针",
    description:
      "只读：实例就绪、版本、执行层 activation／verification 等活态状态（披露合同 ODC：逐项 read_state／finding／as_of）。" +
      "只做 peek 读取，不探测 KTX、不访问客户库、不写文件。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing",
    probe: true
  },
  {
    name: "lucy_ops_publish_status",
    title: "发布状态探针",
    description:
      "只读：发布权威、同步待办总量、最近 catalog reload 结果（披露合同 ODC）。" +
      "只做 peek 读取，不触发发布、reindex 或 reload。",
    managedAssetKinds: ["publish"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing",
    probe: true
  },
  {
    name: "lucy_ops_connection_status",
    title: "连接状态探针",
    description:
      "只读：连接清单（白名单字段）、已启用／已发现表计数、最近一次已存连通结果与已验证缓存中的列漂移（披露合同 ODC）。只读缓存与配置，不触发连通测试、不访问客户库、不调用 KTX，不支持 on_demand。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing",
    probe: true
  },
  {
    name: "lucy_ops_semantic_inventory",
    title: "语义层库存探针",
    description:
      "只读：语义层 Manifest／overlay 文件计数（披露合同 ODC）。只数文件，不含名称、路径或内容。",
    managedAssetKinds: ["semantic"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing",
    probe: true
  },
  {
    name: "lucy_ops_skill_inventory",
    title: "Skill 库存探针",
    description:
      "只读：Skill 文件计数（披露合同 ODC）。仅计数，不含名称、路径或正文。",
    managedAssetKinds: ["skill"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing",
    probe: true
  },
  {
    name: "lucy_ops_wiki_inventory",
    title: "Wiki 库存探针",
    description:
      "只读：Wiki 页面清单（页面键、目录、更新时间、ACL 状态类别、sl_refs 缺失、冻结标记；披露合同 ODC）。含调用者无权读取的页与冻结页，绝无正文、不含角色名；仅随显式 wiki 域授权。",
    managedAssetKinds: ["wiki"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing",
    probe: true
  },
  {
    name: "lucy_ops_diagnose",
    title: "因果诊断记录查询",
    description:
      "只读：按 request_id 或有上下界的 time_window 查询实例因果诊断记录（披露合同 ODC）。每行只含 kind、faultDomain、ts、requestId；" +
      "无记录为 no_entries_observed＋coverage unknown，不产出「不存在」；不写文件、不触发探测。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing",
    probe: true
  },
  {
    name: "gov_role_apply",
    title: "受托授权角色维护",
    description: "仅在受托范围内创建、复制或更新普通窄包授权角色。先预演影响助手与数据范围，再原样附确认信息提交。行策略另行维护。仅支持本地文件权限模式。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    defaultDryRun: true,
    atomicity: "batch_all_or_nothing",
    delegatedAction: ["create", "update"]
  },
  {
    name: "gov_row_policy_apply",
    title: "受托行策略绑定",
    description: "仅在受托授权角色的指定表绑定或解绑已批准的静态模板。先预演再确认。模板定义与内联谓词不可修改。仅支持本地文件权限模式。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    defaultDryRun: true,
    atomicity: "batch_all_or_nothing",
    delegatedAction: ["bind", "unbind"]
  },
  {
    name: "gov_role_read",
    title: "授权角色核对",
    description: "查看获授角色的范围与影响",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing",
    delegatedRead: true
  },
  {
    name: "gov_row_policy_read",
    title: "行策略核对",
    description: "查看获授角色的静态行策略模板引用",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing",
    delegatedRead: true
  },
  {
    name: "gov_agent_apply",
    title: "受托助手管理",
    description: "预演或确认普通助手启停（enabled）、完整角色绑定（role_ids）或追加个人行限制（constraint）。仅限获准的普通角色和约束值，本地文件模式。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    defaultDryRun: true,
    atomicity: "batch_all_or_nothing",
    delegatedAction: ["toggle", "bind", "constraints"]
  },
  {
    name: "gov_token_apply",
    title: "受托凭据管理",
    description: "仅在本地文件模式预演或确认普通助手凭据的签发、续期或吊销。签发只交已核验的本人私有端，需 label、recipient_uid、channel_id、expires_at；续期需 token_id、expires_at；吊销需 token_id。",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    defaultDryRun: true,
    atomicity: "batch_all_or_nothing",
    delegatedAction: ["issue", "renew", "revoke"]
  },
  {
    name: "gov_agent_read",
    title: "助手身份核对",
    description: "查看指定助手的启用状态与授权角色",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing",
    delegatedRead: true
  },
  {
    name: "gov_token_read",
    title: "凭证核对",
    description: "查看指定助手的脱敏凭证标识与有效期",
    managedAssetKinds: ["governance"],
    connectionScoped: false,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing",
    delegatedRead: true
  },
  {
    name: "gov_wiki_content_apply",
    title: "Wiki 正文批量写入",
    description:
      "REQ-0175 — 包装既有 Wiki upload / 单篇 create·update / 版本 restore 写服务（preview → commit）。" +
      "不改对象 ACL；落盘前全量展开校验（all-or-nothing），越界/非法路径/zip-slip/符号链接/版本冲突整批拒绝。",
    managedAssetKinds: ["wiki"],
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    atomicity: "batch_all_or_nothing",
    wikiScoped: true
  },
  {
    name: "gov_wiki_access_apply",
    title: "Wiki 对象访问授权批量变更",
    description:
      "REQ-0175 — 包装既有 /api/wiki/access/batch/preview|commit（preview → commit）。" +
      "与正文写工具严格分授；受 allowed_target_roles 目标角色上限与 expected/hash 乐观并发约束。",
    managedAssetKinds: ["wiki"],
    connectionScoped: false,
    ownerOnly: false,
    write: true,
    atomicity: "batch_all_or_nothing",
    wikiScoped: true,
    accessRoleScoped: true
  },
  {
    name: "gov_schema_manifest_apply",
    title: "Schema Manifest 单表追加",
    description:
      "REQ-0264 — 向既有 Schema Manifest 以 preview → commit 方式 create-only 追加一张新表（单表）。" +
      "复用 P1-90 校验与无锁内层落盘；省略 dry_run 默认预演；锁内复核权威与 before-image CAS。",
    managedAssetKinds: ["semantic"],
    connectionScoped: true,
    ownerOnly: false,
    write: true,
    defaultDryRun: true,
    atomicity: "batch_all_or_nothing"
  },
  {
    name: "gov_source_semantic_get",
    title: "单表语义只读查询",
    description:
      "REQ-0264 — 只读查看授权连接下单表语义资产：list（已纳管表摘要）、detail（原始 Manifest 片段＋原始 overlay）、" +
      "history（仅 overlay 版本历史）、diff（两个 overlay 版本或当前 overlay vs candidate_yaml 的 Unified Diff）。",
    managedAssetKinds: ["semantic"],
    connectionScoped: true,
    ownerOnly: false,
    write: false,
    atomicity: "batch_all_or_nothing"
  }
];

export const CONTROL_PLANE_TOOL_NAMES: readonly string[] = CONTROL_PLANE_TOOLS.map((tool) => tool.name);

const CONTROL_PLANE_TOOL_BY_NAME = new Map<string, OpsToolSpec>(
  CONTROL_PLANE_TOOLS.map((tool) => [tool.name, tool])
);

// Register only the modeling extension. Legacy and Wiki permissions retain their full domain metadata.
const stagingEntry = TOOL_REGISTRY.find((entry) => entry.canonicalName === GOV_STAGING_SUBMIT_TOOL);
if (stagingEntry?.write && stagingEntry.managedAssetKinds?.length) {
  CONTROL_PLANE_TOOL_BY_NAME.set(stagingEntry.canonicalName, {
    name: stagingEntry.canonicalName,
    title: stagingEntry.title,
    description: stagingEntry.description,
    managedAssetKinds: [...stagingEntry.managedAssetKinds] as OpsAssetKind[],
    connectionScoped: stagingEntry.connectionScoped === true,
    ownerOnly: stagingEntry.ownerOnly === true,
    write: true,
    atomicity: stagingEntry.atomicity ?? "batch_all_or_nothing"
  });
}

export function getOpsToolSpec(name: string): OpsToolSpec | undefined {
  return CONTROL_PLANE_TOOL_BY_NAME.get(name);
}

export function isControlPlaneTool(name: string): boolean {
  return CONTROL_PLANE_TOOL_BY_NAME.has(name);
}

export function isOpsAssetKind(value: string): value is OpsAssetKind {
  return (OPS_ASSET_KINDS as readonly string[]).includes(value);
}
