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

import {
  CANONICAL_OPS_CONTROL_PLANE_TOOLS,
  TOOL_REGISTRY
} from "../mcp/tool-registry.js";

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
  atomicity: OpsAtomicity;
  /**
   * REQ-0228 A1.0：只读运维探针（实例级、`write:false`）。探针的 `tools/list` 可见性与
   * 调用授权必须同源判定——**工具名∈grant.tools 且域被覆盖**才列出（见 `matchOpsGrantForTarget`）。
   */
  probe?: boolean;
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
  }
];

export const CONTROL_PLANE_TOOL_NAMES: readonly string[] = CONTROL_PLANE_TOOLS.map((tool) => tool.name);

const CONTROL_PLANE_TOOL_BY_NAME = new Map<string, OpsToolSpec>(
  CONTROL_PLANE_TOOLS.map((tool) => [tool.name, tool])
);

const CANONICAL_OPS_CONTROL_PLANE_SET = new Set<string>(CANONICAL_OPS_CONTROL_PLANE_TOOLS);

const CANONICAL_OPS_TOOL_SPEC_BY_NAME = new Map<string, OpsToolSpec>(
  TOOL_REGISTRY.filter((entry) => CANONICAL_OPS_CONTROL_PLANE_SET.has(entry.canonicalName)).map(
    (entry) => [
      entry.canonicalName,
      {
        name: entry.canonicalName,
        title: entry.title,
        description: entry.description,
        managedAssetKinds: [...(entry.managedAssetKinds ?? ["governance"])] as OpsAssetKind[],
        connectionScoped: entry.connectionScoped === true,
        ownerOnly: entry.ownerOnly === true,
        write: entry.write === true,
        atomicity: entry.atomicity ?? "batch_all_or_nothing",
        ...(entry.probe === true ? { probe: true } : {})
      }
    ]
  )
);

export function getOpsToolSpec(name: string): OpsToolSpec | undefined {
  return CONTROL_PLANE_TOOL_BY_NAME.get(name) ?? CANONICAL_OPS_TOOL_SPEC_BY_NAME.get(name);
}

export function isControlPlaneTool(name: string): boolean {
  return CONTROL_PLANE_TOOL_BY_NAME.has(name) || CANONICAL_OPS_TOOL_SPEC_BY_NAME.has(name);
}

export function isOpsAssetKind(value: string): value is OpsAssetKind {
  return (OPS_ASSET_KINDS as readonly string[]).includes(value);
}
