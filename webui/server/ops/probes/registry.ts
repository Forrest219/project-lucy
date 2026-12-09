/**
 * REQ-0228 A1.0 — 探针工具的 handler 路由、描述符与统一授权入口。
 *
 * 每个探针工具先过**完整 grant**（工具名∈grant.tools 且域覆盖，复用 `authorizeOpsTargets`），
 * 再校验入参，最后交给各自 handler。拒绝一律结构化（稳定码＋工具名），不靠文本匹配。
 */
import type { OpsToolSpec } from "../control-plane.js";
import { opsDeny, opsOk, type OpsEnvelope } from "../ops-envelope.js";
import { authorizeOpsTargets, type OpsGrant } from "../ops-grants.js";
import { parseProbeArguments, runProbe, type ProbeItemDef } from "./odc.js";
import { connectionStatusDefs, CONNECTION_STATUS_ITEM_IDS, defaultConnectionStatusDeps } from "./connection-status.js";
import {
  defaultDiagnoseDeps,
  diagnoseDefs,
  DIAGNOSE_INPUT_SCHEMA,
  DIAGNOSE_ITEM_IDS,
  DIAGNOSE_MAX_ENTRIES,
  DIAGNOSE_MAX_WINDOW_MS,
  parseDiagnoseArguments,
  type DiagnoseParams
} from "./diagnose.js";
import { defaultPublishStatusDeps, publishStatusDefs, PUBLISH_STATUS_ITEM_IDS } from "./publish-status.js";
import { defaultRuntimeStatusDeps, runtimeStatusDefs, RUNTIME_STATUS_ITEM_IDS } from "./runtime-status.js";
import { defaultSemanticInventoryDeps, semanticInventoryDefs, SEMANTIC_INVENTORY_ITEM_IDS } from "./semantic-inventory.js";
import { defaultSkillInventoryDeps, skillInventoryDefs, SKILL_INVENTORY_ITEM_IDS } from "./skill-inventory.js";
import { defaultWikiInventoryDeps, wikiInventoryDefs, WIKI_INVENTORY_ITEM_IDS } from "./wiki-inventory.js";

export const OPS_TOOL_RUNTIME_STATUS = "lucy_ops_runtime_status";
export const OPS_TOOL_PUBLISH_STATUS = "lucy_ops_publish_status";
export const OPS_TOOL_CONNECTION_STATUS = "lucy_ops_connection_status";
export const OPS_TOOL_SEMANTIC_INVENTORY = "lucy_ops_semantic_inventory";
export const OPS_TOOL_SKILL_INVENTORY = "lucy_ops_skill_inventory";
export const OPS_TOOL_WIKI_INVENTORY = "lucy_ops_wiki_inventory";
export const OPS_TOOL_DIAGNOSE = "lucy_ops_diagnose";

/** 探针的稳定拒绝码（Spec §2.1 L1／L2）。 */
export const PROBE_ERROR_CODES = {
  notGranted: "ops_not_granted",
  grantUnmatched: "ops_grant_unmatched",
  invalidArguments: "invalid_arguments"
} as const;

/** 自定义入参（缺省＝`{ items? }` 选项合同）；`requested` 恒为全部登记项。 */
interface ProbeCustomInput {
  inputSchema: Record<string, unknown>;
  parseArgs: (args: Record<string, unknown>) => { ok: true; params: unknown } | { ok: false };
  /** 并入 L2 拒绝 detail 与信封 `limits` 的上限。 */
  limits: Record<string, number>;
}

interface ProbeHandler {
  itemIds: readonly string[];
  title: string;
  description: string;
  customInput?: ProbeCustomInput;
  buildDefs: (projectRoot: string, params?: unknown) => Promise<ProbeItemDef[]>;
}

const HANDLERS: ReadonlyMap<string, ProbeHandler> = new Map<string, ProbeHandler>([
  [
    OPS_TOOL_RUNTIME_STATUS,
    {
      itemIds: RUNTIME_STATUS_ITEM_IDS,
      title: "实例运行状态探针",
      description:
        "只读：实例就绪、版本、执行层 activation／verification（控制面探针，披露合同 ODC）。" +
        "每项独立给出 read_state（ok／unready／forbidden）、finding、as_of；unready 项没有数据，不得当作「正常」。" +
        "不探测 KTX、不访问客户库、不写文件。入参：{ items?: 项 ID 数组 }。",
      buildDefs: async (projectRoot) => runtimeStatusDefs(await defaultRuntimeStatusDeps(projectRoot))
    }
  ],
  [
    OPS_TOOL_PUBLISH_STATUS,
    {
      itemIds: PUBLISH_STATUS_ITEM_IDS,
      title: "发布状态探针",
      description:
        "只读：发布权威、同步待办总量、最近 catalog reload 结果（控制面探针，披露合同 ODC）。" +
        "每项独立给出 read_state、finding、as_of；待办数无法证明时 pending_total 为 null，不是 0。" +
        "不触发发布、reindex 或 reload。入参：{ items?: 项 ID 数组 }。",
      buildDefs: async (projectRoot) => publishStatusDefs(await defaultPublishStatusDeps(projectRoot))
    }
  ],
  [
    OPS_TOOL_CONNECTION_STATUS,
    {
      itemIds: CONNECTION_STATUS_ITEM_IDS,
      title: "连接状态探针",
      description:
        "只读：连接清单（白名单字段）、已启用／已发现表计数、最近一次已存连通结果、已验证缓存中的列漂移（控制面探针，披露合同 ODC）。" +
        "缓存项带 stale／cache_age_seconds；无缓存时 unready，不是「正常」。不触发连通测试、不访问客户库、不调用 KTX，不支持 on_demand。" +
        "入参：{ items?: 项 ID 数组 }。",
      buildDefs: async (projectRoot) => connectionStatusDefs(await defaultConnectionStatusDeps(projectRoot))
    }
  ],
  [
    OPS_TOOL_SEMANTIC_INVENTORY,
    {
      itemIds: SEMANTIC_INVENTORY_ITEM_IDS,
      title: "语义层库存探针",
      description:
        "只读：语义层 Manifest／overlay 文件计数（控制面探针，披露合同 ODC）。只数文件，不含名称、路径或内容；目录读失败如实 partial。" +
        "入参：{ items?: 项 ID 数组 }。",
      buildDefs: async (projectRoot) => semanticInventoryDefs(await defaultSemanticInventoryDeps(projectRoot))
    }
  ],
  [
    OPS_TOOL_SKILL_INVENTORY,
    {
      itemIds: SKILL_INVENTORY_ITEM_IDS,
      title: "Skill 库存探针",
      description:
        "只读：Skill 文件计数（控制面探针，披露合同 ODC）。仅计数，不含名称、路径或正文。入参：{ items?: 项 ID 数组 }。",
      buildDefs: async (projectRoot) => skillInventoryDefs(await defaultSkillInventoryDeps(projectRoot))
    }
  ],
  [
    OPS_TOOL_WIKI_INVENTORY,
    {
      itemIds: WIKI_INVENTORY_ITEM_IDS,
      title: "Wiki 库存探针",
      description:
        "只读：Wiki 页面清单（页面键、目录、更新时间、ACL 状态类别、sl_refs 缺失、冻结标记；控制面探针，披露合同 ODC）。" +
        "含调用者无权读取的页与冻结页，绝无正文、不含角色名；枚举不完整时 total 为 null 并 partial。入参：{ items?: 项 ID 数组 }。",
      buildDefs: async (projectRoot) => wikiInventoryDefs(await defaultWikiInventoryDeps(projectRoot))
    }
  ],
  [
    OPS_TOOL_DIAGNOSE,
    {
      itemIds: DIAGNOSE_ITEM_IDS,
      title: "因果诊断记录查询",
      description:
        "只读：按 request_id 或有上下界的 time_window（至少给一个，窗口不超过 24 小时）查询实例因果诊断记录（控制面探针，披露合同 ODC）。" +
        "每行只含 kind、faultDomain、ts、requestId；按时间降序、有条数上限，truncated:true 时 earliest_at 只代表已返回样本。" +
        "无记录是 no_entries_observed＋coverage unknown（没有写入水位），不等于「不存在」；记录文件缺失或读失败是 unready。" +
        "入参：{ request_id?: string, time_window?: { since, until } }。",
      customInput: {
        inputSchema: DIAGNOSE_INPUT_SCHEMA,
        parseArgs: parseDiagnoseArguments,
        limits: { max_window_ms: DIAGNOSE_MAX_WINDOW_MS, max_entries: DIAGNOSE_MAX_ENTRIES }
      },
      buildDefs: async (projectRoot, params) =>
        diagnoseDefs(await defaultDiagnoseDeps(projectRoot), params as DiagnoseParams)
    }
  ]
]);

function itemsInputSchema(itemIds: readonly string[]): Record<string, unknown> {
  return {
    type: "object",
    properties: {
      items: { type: "array", minItems: 1, items: { type: "string", enum: [...itemIds] } }
    },
    additionalProperties: false
  };
}

type ParsedInvocation =
  | { ok: true; requested: string[]; params?: unknown }
  | { ok: false; detail: Record<string, unknown> };

function parseInvocation(handler: ProbeHandler, args: Record<string, unknown>): ParsedInvocation {
  const custom = handler.customInput;
  if (custom) {
    const parsed = custom.parseArgs(args);
    return parsed.ok
      ? { ok: true, requested: [...handler.itemIds], params: parsed.params }
      : { ok: false, detail: { limits: custom.limits } };
  }
  const parsed = parseProbeArguments(args, handler.itemIds);
  return parsed.ok ? { ok: true, requested: parsed.requested } : { ok: false, detail: { items: [...handler.itemIds] } };
}

export function isProbeToolName(name: string): boolean {
  return HANDLERS.has(name);
}

export function probeDescriptors(): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
  return [...HANDLERS.entries()].map(([name, handler]) => ({
    name,
    description: handler.description,
    inputSchema: handler.customInput?.inputSchema ?? itemsInputSchema(handler.itemIds)
  }));
}

export interface ProbeInvocation {
  spec: OpsToolSpec;
  grants: readonly OpsGrant[];
  args: Record<string, unknown>;
  projectRoot: string;
}

export async function invokeProbeTool(invocation: ProbeInvocation): Promise<OpsEnvelope> {
  const { spec, grants, args, projectRoot } = invocation;
  const handler = HANDLERS.get(spec.name);
  if (!handler) return opsDeny("tool_not_control_plane", undefined, `未登记的控制面工具：${spec.name}`);

  // ① 完整 grant：与 `tools/list` 可见性同一函数（`matchOpsGrantForTarget`）。
  const authorization = authorizeOpsTargets(grants, spec, [{ id: `probe:${spec.name}`, connectionId: "" }]);
  if (!authorization.ok) {
    const reasons = authorization.denied[0]?.reasons ?? [];
    const listed = reasons.some((reason) => reason !== "tool_not_listed");
    return opsDeny(
      listed ? PROBE_ERROR_CODES.grantUnmatched : PROBE_ERROR_CODES.notGranted,
      { tool: spec.name, ...(listed ? { reasons: reasons.filter((reason) => reason !== "tool_not_listed") } : {}) },
      listed ? "工具已授权，但授权域未覆盖该探针" : "该探针未被授权"
    );
  }

  // ② 入参（L2）。
  const parsed = parseInvocation(handler, args);
  if (!parsed.ok) {
    return opsDeny(PROBE_ERROR_CODES.invalidArguments, { tool: spec.name, ...parsed.detail }, "入参无效");
  }

  // ③ handler：逐项隔离，整体不抛。`buildDefs` 自身失败（路径解析／模块加载抛出，
  // 异常文本可能含文件路径）也不得进入响应：全部 requested 项按统一 `unready`＋`read_failed`
  // 处理，走 `resolveItem` 的固定码构造。
  let defs: readonly ProbeItemDef[];
  try {
    defs = await handler.buildDefs(projectRoot, parsed.params);
  } catch {
    defs = parsed.requested.map((id) => ({
      id,
      sourceKind: "unknown",
      coverageSensitive: true,
      read: async () => {
        throw new Error("probe_defs_build_failed");
      }
    }));
  }
  const envelope = await runProbe({
    tool: spec.name,
    defs,
    requested: parsed.requested,
    extraLimits: handler.customInput?.limits
  });
  return opsOk(envelope as unknown as Record<string, unknown>);
}
