import { metricActionNames, metricActionTuple } from "../../shared/metric-actions.js";
import type { DutyMigrationTask } from "../../shared/duty-migration.js";
import { computePolicyDigest as digest } from "../config-digest.js";
import type { DutyPolicy } from "./duty-policy.js";
import { dutyEndpoints, sameTuple, type DutyEndpoint } from "./duty-registry.js";

// Group the frozen inventory for review. Never use label matching for admission.
function taskTitle(e: DutyEndpoint) {
  if (e.scope_kind === "runtime") return e.action === "canary" ? "主动检查连接" : "重载执行层";
  if (e.scope_kind === "metric") return "指标字典、来源与维护";
  if (e.scope_kind === "wiki") return "知识文档查阅与正文编辑";
  if (e.capability_id === "system.runtime" || e.capability_id === "system.diagnostics") return "运行状态和诊断摘要";
  const groups: [RegExp,string][] = [
    [/\/wiki\//,"知识上传、移动、删除和恢复"],
    [/\/admin\/ui-usage\//,"界面使用统计"],
    [/\/admin\/audit|\/agent-audit|\/config-audit/,"审计、问询明细和导出"],
    [/\/semantic-assets|\/semantic-execution|\/publish-workbench/,"语义资产校验、发布和恢复"],
    [/\/connections$|\/connections\/probe$/,"连接清单、新建和探测"],
    [/\/connections|\/hive\//,"连接配置与采集"],
    [/\/sources|\/catalog|\/schema-manifests|\/semantic-tasks|\/joins/,"数据目录、表和语义建模"],
    [/\/eval\//,"评估执行和用例管理"],
    [/\/skills/,"业务技能维护"],
    [/\/branding/,"站点品牌设置"],
    [/\/governance|\/agents|\/roles|\/row-policy|\/access-map|\/mcp-/,"治理核查和工具调试"]
  ];
  return (groups.find(([pattern]) => pattern.test(e.route))?.[1] ?? "运行监控、通知和项目配置") +
    (e.scope_kind === "blocked" ? "（启用后停用）" : "（按授权保留）");
}

export function migrationTasks(policy: DutyPolicy): DutyMigrationTask[] {
  if (policy.mode === "enforced") return policy.duty_grants.map(g=>({
    task_id:digest(g), prior_grant_id:g.grant_id, title:"原职责变更", routes:[], capabilities:g.capabilities
  }));
  const groups = new Map<string,DutyMigrationTask>();
  for (const [key,e] of dutyEndpoints) {
    if (["original","test","owner"].includes(e.scope_kind)) continue;
    const title = taskTitle(e);
    const group = groups.get(title) ?? {task_id:"",title,routes:[],capabilities:[]} as DutyMigrationTask;
    group.routes.push(key);
    const { capability_id,action,view } = e;
    if (e.scope_kind !== "blocked" && !(e.scope_kind === "metric" && e.method !== "GET")
        && !group.capabilities.some(t=>sameTuple(t,e))) group.capabilities.push({capability_id,action,view});
    groups.set(title,group);
  }
  groups.get("指标字典、来源与维护")!.capabilities.push(...metricActionNames.map(metricActionTuple),
    {capability_id:"source.metadata",action:"read",view:"metric_binding"});
  return [...groups.values()].map(g=>({...g,task_id:digest(g)}));
}
