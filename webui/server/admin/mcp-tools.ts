import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import type { FastifyInstance } from "fastify";
import { resolveProjectRoot } from "../project.js";
import type { YamlAccessConfig } from "./agents.js";
import { ABSOLUTE_DENY_TOOLS } from "../proxy/acl.js";

const ACCESS_YAML_REL = "webui/config/access.yaml";

// Hard-coded known tools that the KTX MCP server exposes
// These serve as the candidate list when the proxy hasn't cached them
const KNOWN_TOOLS: Array<{ name: string; description: string }> = [
  { name: "sl_query", description: "使用语义层生成并执行 SQL" },
  { name: "sl_read_source", description: "读取语义层表定义" },
  { name: "sl_validate", description: "验证语义层定义" },
  { name: "wiki_search", description: "检索 wiki / reference docs" },
  { name: "wiki_read", description: "读取 wiki 文档" },
  { name: "entity_details", description: "查询实体详情" },
  { name: "dictionary_search", description: "搜索数据字典" },
  { name: "discover_data", description: "发现可用数据源" },
  { name: "connection_list", description: "列出可用数据库连接" },
  { name: "lucy_catalog", description: "列出当前 agent 可访问的数据资产目录" },
  { name: "lucy_read_source", description: "读取当前 agent 已授权 source 的语义定义" },
  { name: "lucy_query", description: "通过 MCP 网关 guardrail 执行受控语义查询" },
  { name: "lucy_explain_query", description: "解释 MCP 网关对查询的权限与 guardrail 判断" },
  { name: "lucy_freshness", description: "查询当前 agent 已授权 source 的新鲜度元数据" },
  { name: "lucy_begin_question", description: "记录一次业务问题，用于审计链路关联" },
  { name: "lucy_continue_question", description: "问询预算用尽后继续同一问询，再开一档数据额度" },
  { name: "kx_catalog", description: "列出当前 agent 可访问的 KX 财务语义层 source" },
  { name: "lucy_skill_search", description: "检索已发布的业务 Skill" },
  { name: "lucy_skill_read", description: "读取业务 Skill 的操作规范" },
  { name: "lucy_certified_route", description: "运行已发布的认证路径" },
  { name: "lucy_report_template", description: "运行已发布的报表模板" },
  { name: "sql_execution", description: "执行原始 SQL（受限）" },
  { name: "sql_dialect_notes", description: "读取 SQL 方言说明（受限）" },
  { name: "memory_ingest", description: "注入记忆" },
  { name: "memory_ingest_status", description: "查询记忆注入状态" },
  // L25-16 — 控制面工具（由 role.allow.ops 授权，不在 allow.tools 里授予）。
  { name: "lucy_ops_connection_tables", description: "批量维护连接的启用表范围（控制面工具）" },
  { name: "lucy_ops_source_import", description: "批量导入源表语义（控制面工具）" },
  { name: "lucy_ops_concept_list", description: "概念注册表列表（控制面工具）" },
  { name: "lucy_ops_concept_show", description: "概念详情（控制面工具）" },
  { name: "lucy_ops_concept_summary", description: "概念汇总（控制面工具）" },
  { name: "lucy_ops_concept_scan", description: "扫描概念候选绑定（控制面工具）" },
  { name: "lucy_ops_concept_set_canonical", description: "设定概念权威绑定（控制面工具）" },
  { name: "lucy_ops_concept_reject", description: "拒绝概念绑定（控制面工具）" }
];

export function registerMcpToolsRoutes(app: FastifyInstance) {
  app.get("/api/admin/mcp-tools", async () => {
    const projectRoot = await resolveProjectRoot();
    const filePath = path.join(projectRoot, ACCESS_YAML_REL);
    let denyTools: string[] = [...ABSOLUTE_DENY_TOOLS];

    try {
      const raw = await readFile(filePath, "utf-8");
      const config = parse(raw) as YamlAccessConfig;
      denyTools = [...new Set([...ABSOLUTE_DENY_TOOLS, ...(config.defaults?.deny_tools ?? [])])];

      // Collect user-level allowed tools as candidates (to augment KNOWN_TOOLS)
      const userTools = new Set<string>();
      for (const user of config.users ?? []) {
        for (const t of user.allow?.tools ?? []) {
          if (t !== "*") userTools.add(t);
        }
      }
      for (const role of Object.values(config.roles ?? {})) {
        for (const t of role.allow?.tools ?? []) {
          if (t !== "*") userTools.add(t);
        }
      }

      // Merge user tools into known tools list (avoid duplicates)
      const toolMap = new Map(KNOWN_TOOLS.map((t) => [t.name, t]));
      for (const t of userTools) {
        if (!toolMap.has(t)) toolMap.set(t, { name: t, description: "" });
      }

      const tools = [...toolMap.values()].map((t) => ({
        name: t.name,
        description: t.description || undefined,
        globalDenied: denyTools.includes(t.name)
      }));

      return { ok: true, data: { tools } };
    } catch {
      // Fallback: return known tools with empty deny list
      const tools = KNOWN_TOOLS.map((t) => ({
        name: t.name,
        description: t.description || undefined,
        globalDenied: denyTools.includes(t.name)
      }));
      return { ok: true, data: { tools } };
    }
  });
}
