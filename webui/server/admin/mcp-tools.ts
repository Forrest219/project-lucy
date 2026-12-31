import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseAccessYamlDocument } from "../yaml-parse-async.js";
import type { FastifyInstance } from "fastify";
import { resolveProjectRoot } from "../project.js";
import type { YamlAccessConfig } from "./agents.js";
import { ABSOLUTE_DENY_TOOLS } from "../proxy/acl.js";
import { TOOL_REGISTRY, type ToolDomain } from "../mcp/tool-registry.js";

const ACCESS_YAML_REL = "webui/config/access.yaml";

interface KnownToolEntry {
  name: string;
  description: string;
  canonicalName?: string;
  capabilityId?: string;
  domain?: ToolDomain;
  legacyAliases?: string[];
}

const ABSOLUTE_DENY_DESCRIPTIONS: Record<string, string> = {
  sl_query: "使用语义层生成并执行 SQL",
  sl_read_source: "读取语义层表定义",
  sql_execution: "执行原始 SQL（受限）",
  sql_dialect_notes: "读取 SQL 方言说明（受限）",
  memory_ingest: "注入记忆",
  memory_ingest_status: "查询记忆注入状态"
};

/**
 * REQ-0252 Step A — Derive candidate tool catalog from single declarative `TOOL_REGISTRY`
 * plus the immutable `ABSOLUTE_DENY_TOOLS` code baseline.
 * Preserves legacy tool names in Step A while attaching canonical metadata
 * (`canonicalName`, `capabilityId`, `domain`, `legacyAliases`) for dual-track WebUI fidelity.
 */
function buildKnownToolsFromRegistry(): KnownToolEntry[] {
  const entries: KnownToolEntry[] = [];
  const seen = new Set<string>();

  for (const denyName of ABSOLUTE_DENY_TOOLS) {
    seen.add(denyName);
    entries.push({
      name: denyName,
      description: ABSOLUTE_DENY_DESCRIPTIONS[denyName] ?? "系统绝对禁止工具"
    });
  }

  for (const reg of TOOL_REGISTRY) {
    // REQ-0375 — 派生工具（gov_config_prepare）不进入管理员工具目录 / 角色编辑器。
    if (reg.derived) continue;
    const aliasNames = reg.legacyAliases.map((a) => a.alias);
    for (const aliasSpec of reg.legacyAliases) {
      if (aliasSpec.callOnly) continue;
      if (seen.has(aliasSpec.alias)) continue;
      seen.add(aliasSpec.alias);
      entries.push({
        name: aliasSpec.alias,
        description: aliasSpec.description ?? reg.description,
        canonicalName: reg.canonicalName,
        capabilityId: reg.capabilityId,
        domain: reg.domain,
        legacyAliases: aliasNames
      });
    }
    // REQ-0175 — canonical-only control-plane tools (no legacy alias, e.g.
    // gov_wiki_content_apply / gov_wiki_access_apply) must still appear in the
    // admin tool catalog.
    if (reg.legacyAliases.length === 0 && !seen.has(reg.canonicalName)) {
      seen.add(reg.canonicalName);
      entries.push({
        name: reg.canonicalName,
        description: reg.description,
        canonicalName: reg.canonicalName,
        capabilityId: reg.capabilityId,
        domain: reg.domain,
        legacyAliases: []
      });
    }
  }

  return entries;
}

export const KNOWN_TOOLS: readonly KnownToolEntry[] = buildKnownToolsFromRegistry();

export function registerMcpToolsRoutes(app: FastifyInstance) {
  app.get("/api/admin/mcp-tools", async () => {
    const projectRoot = await resolveProjectRoot();
    const filePath = path.join(projectRoot, ACCESS_YAML_REL);
    let denyTools: string[] = [...ABSOLUTE_DENY_TOOLS];

    try {
      const raw = await readFile(filePath, "utf-8");
      const config = await parseAccessYamlDocument(raw) as YamlAccessConfig;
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
      const toolMap = new Map<string, KnownToolEntry>(KNOWN_TOOLS.map((t) => [t.name, t]));
      for (const t of userTools) {
        if (!toolMap.has(t)) toolMap.set(t, { name: t, description: "" });
      }

      const tools = [...toolMap.values()].map((t) => ({
        name: t.name,
        description: t.description || undefined,
        globalDenied: denyTools.includes(t.name),
        ...(t.canonicalName ? { canonicalName: t.canonicalName } : {}),
        ...(t.capabilityId ? { capabilityId: t.capabilityId } : {}),
        ...(t.domain ? { domain: t.domain } : {}),
        ...(t.legacyAliases ? { legacyAliases: t.legacyAliases } : {})
      }));

      return { ok: true, data: { tools } };
    } catch {
      // Fallback: return known tools with baseline deny list
      const tools = KNOWN_TOOLS.map((t) => ({
        name: t.name,
        description: t.description || undefined,
        globalDenied: denyTools.includes(t.name),
        ...(t.canonicalName ? { canonicalName: t.canonicalName } : {}),
        ...(t.capabilityId ? { capabilityId: t.capabilityId } : {}),
        ...(t.domain ? { domain: t.domain } : {}),
        ...(t.legacyAliases ? { legacyAliases: t.legacyAliases } : {})
      }));
      return { ok: true, data: { tools } };
    }
  });
}
