#!/usr/bin/env node
/**
 * REQ-0304 Capability Manifest Generator & Drift Gate
 *
 * Pure Node ESM (zero dependency on webui/node_modules).
 * Derives docs/user-guide/assets/capability-manifest.json and
 * docs/user-guide/capabilities.html strictly from:
 *   - webui/server/mcp/tool-registry.ts
 *   - webui/src/lib/mcpEndpoint.ts
 *   - root skills/ (excluding lucy-ops/)
 *   - root wiki/   (excluding lucy-ops/; forbids config/wiki/)
 *
 * Usage:
 *   node scripts/gates/capability-manifest.mjs          # verify mode (CI gate)
 *   node scripts/gates/capability-manifest.mjs --write  # regenerate manifest + HTML
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_REPO_ROOT = path.resolve(__dirname, "../..");

export const QUERY_DOMAINS = new Set(["data", "context"]);
export const ALLOWED_RISK_BADGES = new Set(["只读（元数据）", "只读（数据行）"]);
export const FORBIDDEN_WRITE_BADGE_PATTERNS = [
  /可写/,
  /写入/,
  /只写/,
  /写操作/,
  /受控写/,
  /读写/,
  /\bwrite\b/i,
];
export const FIXED_AUDIT_STATEMENT = "全链路审计留痕（每次问答落 traceId，可回放、可对账）";
export const ENDPOINT_PLACEHOLDER = "https://<your-lucy-host>/mcp";

/**
 * Parse TOOL_REGISTRY array entries from webui/server/mcp/tool-registry.ts
 * using pure Node (no TypeScript compiler or webui/node_modules dependency).
 */
export function parseToolRegistrySource(tsSource) {
  const match = tsSource.match(/export const TOOL_REGISTRY\b(?:\s*:[^=]+)?\s*=\s*\[/);
  if (!match || match.index === undefined) {
    throw new Error("Could not find `export const TOOL_REGISTRY` in tool-registry.ts");
  }
  const arrStart = match.index + match[0].length - 1;
  if (arrStart === -1) {
    throw new Error("Could not find TOOL_REGISTRY array start '['");
  }

  // Extract balanced array literal
  let depth = 0;
  let arrEnd = -1;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = arrStart; i < tsSource.length; i++) {
    const ch = tsSource[i];
    const next = tsSource[i + 1];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "\\") {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === "\\") {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inTemplate) {
      if (ch === "\\") {
        i++;
      } else if (ch === "`") {
        inTemplate = false;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      continue;
    }
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) {
        arrEnd = i;
        break;
      }
    }
  }
  if (arrEnd === -1) {
    throw new Error("Unterminated TOOL_REGISTRY array in tool-registry.ts");
  }

  const body = tsSource.slice(arrStart + 1, arrEnd);

  // Extract top-level object blocks { ... } inside TOOL_REGISTRY
  const blocks = [];
  let objDepth = 0;
  let blockStart = -1;
  inSingle = false;
  inDouble = false;
  inTemplate = false;
  inLineComment = false;
  inBlockComment = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    const next = body[i + 1];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "\\") i++;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === "\\") i++;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === "\\") i++;
      else if (ch === "`") inTemplate = false;
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      continue;
    }
    if (ch === "{") {
      if (objDepth === 0) blockStart = i;
      objDepth++;
    } else if (ch === "}") {
      objDepth--;
      if (objDepth === 0 && blockStart !== -1) {
        blocks.push(body.slice(blockStart, i + 1));
        blockStart = -1;
      }
    }
  }

  const entries = blocks.map((block, index) => {
    const strField = (name) => {
      const m = block.match(new RegExp(`\\b${name}\\s*:\\s*["']([^"']+)["']`));
      return m ? m[1] : null;
    };
    const boolField = (name) => {
      const m = block.match(new RegExp(`\\b${name}\\s*:\\s*(true|false)\\b`));
      return m ? m[1] === "true" : undefined;
    };

    const canonicalName = strField("canonicalName");
    const domain = strField("domain");
    const toolClass = strField("toolClass");
    const accessGrade = strField("accessGrade");
    const budgetTier = strField("budgetTier");
    const conditional = strField("conditional");
    const write = boolField("write") ?? false;

    if (!canonicalName || !domain || !toolClass || !accessGrade || !budgetTier) {
      throw new Error(`Incomplete ToolRegistryEntry at index ${index}`);
    }

    const legacyAliases = [];
    const aliasesMatch = block.match(/\blegacyAliases\s*:\s*\[([\s\S]*?)\]/);
    if (aliasesMatch) {
      const aliasInner = aliasesMatch[1];
      const aliasObjRe = /\{([\s\S]*?)\}/g;
      let am;
      while ((am = aliasObjRe.exec(aliasInner)) !== null) {
        const inner = am[1];
        const aliasNameMatch = inner.match(/\balias\s*:\s*["']([^"']+)["']/);
        if (aliasNameMatch) {
          const callOnlyMatch = inner.match(/\bcallOnly\s*:\s*(true|false)\b/);
          legacyAliases.push({
            alias: aliasNameMatch[1],
            ...(callOnlyMatch ? { callOnly: callOnlyMatch[1] === "true" } : {}),
          });
        }
      }
    }

    return {
      canonicalName,
      domain,
      toolClass,
      accessGrade,
      budgetTier,
      write,
      conditional: conditional ?? null,
      legacyAliases,
    };
  });

  if (entries.length === 0) {
    throw new Error("Parsed 0 entries from TOOL_REGISTRY");
  }
  return entries;
}

/**
 * Parse constants & verify template contracts in webui/src/lib/mcpEndpoint.ts
 * so any upstream drift in mcpEndpoint.ts immediately fails the gate.
 */
export function parseMcpEndpointSource(tsSource) {
  const tokenMatch = tsSource.match(/export const MCP_TOKEN_PLACEHOLDER\s*=\s*["']([^"']+)["']/);
  if (!tokenMatch) {
    throw new Error("Could not parse MCP_TOKEN_PLACEHOLDER from mcpEndpoint.ts");
  }
  const slugMatch = tsSource.match(/const DEFAULT_BRAND_SLUG\s*=\s*["']([^"']+)["']/);
  if (!slugMatch) {
    throw new Error("Could not parse DEFAULT_BRAND_SLUG from mcpEndpoint.ts");
  }
  const tokenPlaceholder = tokenMatch[1];
  const defaultBrandSlug = slugMatch[1];

  // Verify clientServerName pattern
  if (!tsSource.includes("export function clientServerName") || !tsSource.includes("`${slug}-data-agent`")) {
    throw new Error("mcpEndpoint.ts clientServerName contract drifted");
  }
  // Verify buildMcpConfig contract
  if (
    !tsSource.includes("export function buildMcpConfig") ||
    !tsSource.includes("mcpServers:") ||
    !tsSource.includes('type: "http"') ||
    !tsSource.includes("Authorization: `Bearer ${tokenPlaceholder}`")
  ) {
    throw new Error("mcpEndpoint.ts buildMcpConfig contract drifted");
  }
  // Verify buildCodexMcpToml contract
  if (
    !tsSource.includes("export function buildCodexMcpToml") ||
    !tsSource.includes("# In ~/.codex/config.toml") ||
    !tsSource.includes("[mcp_servers.${serverName}]") ||
    !tsSource.includes('type = "http"')
  ) {
    throw new Error("mcpEndpoint.ts buildCodexMcpToml contract drifted");
  }

  function clientServerName(brandSlug = defaultBrandSlug, connectionId) {
    const slug = (brandSlug && brandSlug.trim()) || defaultBrandSlug;
    return connectionId ? `${slug}-${connectionId}` : `${slug}-data-agent`;
  }

  function buildMcpConfig(endpoint, tp = tokenPlaceholder, serverName = clientServerName()) {
    return JSON.stringify(
      {
        mcpServers: {
          [serverName]: {
            type: "http",
            url: endpoint,
            headers: {
              Authorization: `Bearer ${tp}`,
            },
          },
        },
      },
      null,
      2,
    );
  }

  function buildCodexMcpToml(endpoint, tp = tokenPlaceholder, serverName = clientServerName()) {
    return [
      "# In ~/.codex/config.toml",
      `[mcp_servers.${serverName}]`,
      `url = "${endpoint}"`,
      'type = "http"',
      `headers = { Authorization = "Bearer ${tp}" }`,
    ].join("\n");
  }

  return {
    tokenPlaceholder,
    defaultBrandSlug,
    clientServerName,
    buildMcpConfig,
    buildCodexMcpToml,
  };
}

/**
 * List immediate non-ops subdirectories under root skills/ or root wiki/.
 * Explicitly forbids config/wiki/ and rejects lucy-ops/.
 */
export function listNonOpsSubdirs(repoRoot, relativeDir) {
  const normalized = relativeDir.replace(/\\/g, "/").replace(/\/+$/, "");
  if (normalized === "config/wiki" || normalized.startsWith("config/wiki/")) {
    throw new Error("Forbidden directory: config/wiki/ must never be scanned for query-persona wiki packs");
  }
  const absDir = path.join(repoRoot, normalized);
  if (!fs.existsSync(absDir)) {
    throw new Error(`Required directory not found: ${absDir}`);
  }
  const dirents = fs.readdirSync(absDir, { withFileTypes: true });
  return dirents
    .filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "lucy-ops")
    .map((d) => d.name)
    .sort();
}

export function queryPersonaEntries(registry) {
  return registry.filter((e) => QUERY_DOMAINS.has(e.domain) && e.toolClass !== "ControlPlane");
}

export function annotateStepRisk(entry) {
  if (!entry) {
    throw new Error("Cannot annotate risk for missing ToolRegistryEntry");
  }
  if (entry.write) {
    throw new Error(
      `Query-persona tool '${entry.canonicalName}' has write=true; write tools are forbidden on the capability showcase`,
    );
  }
  return entry.budgetTier === "query" ? "只读（数据行）" : "只读（元数据）";
}

export function assertNoOpsLeak({ entries, legacyAliases, skillPacks, wikiPacks }) {
  for (const e of entries) {
    if (
      e.canonicalName.startsWith("gov_") ||
      e.canonicalName.startsWith("obs_") ||
      e.toolClass === "ControlPlane" ||
      !QUERY_DOMAINS.has(e.domain)
    ) {
      throw new Error(`Ops/ControlPlane tool leaked into query-persona manifest: ${e.canonicalName}`);
    }
    if (e.write) {
      throw new Error(`Write tool leaked into query-persona manifest: ${e.canonicalName}`);
    }
  }
  for (const alias of legacyAliases) {
    if (alias.startsWith("gov_") || alias.startsWith("obs_")) {
      throw new Error(`Ops/ControlPlane alias leaked into query-persona manifest: ${alias}`);
    }
  }
  for (const dir of [...skillPacks, ...wikiPacks]) {
    if (dir === "lucy-ops" || dir.includes("lucy-ops")) {
      throw new Error(`lucy-ops leaked into capability counts/packs: ${dir}`);
    }
  }
}

export function resolveToQueryPersonaEntry(toolName, queryEntries) {
  const exact = queryEntries.find((e) => e.canonicalName === toolName);
  if (exact) return exact;
  const byAlias = queryEntries.find((e) =>
    e.legacyAliases.some((a) => a.alias === toolName),
  );
  if (byAlias) return byAlias;
  throw new Error(
    `Scenario tool '${toolName}' does not resolve to any query-persona canonical tool or legacy alias`,
  );
}

/**
 * P1 Query-Persona Scenario Definitions (5 cards, <=6 steps each).
 * Tool names are validated against queryPersonaEntries and risk badges are
 * strictly derived via annotateStepRisk() — never hand-coded.
 */
export const P1_SCENARIO_BLUEPRINTS = [
  {
    id: "first-connect-and-query",
    title: "首次接入并跑通首个查询",
    summary: "面向刚拿到 Token 的问数 Agent：先盘点可用数据目录，再读取表结构与口径，最后发出首条只读查询。",
    conditionalNote: null,
    steps: [
      {
        tool: "data_catalog_list",
        action: "列举当前身份可见的数据源与启用表目录，确认数据范围。",
      },
      {
        tool: "data_schema_get",
        action: "读取目标表的字段清单、语义描述与数据新鲜度基准时间。",
      },
      {
        tool: "data_query_run",
        action: "按指定指标、维度与过滤条件执行首条只读结构化查询。",
      },
    ],
  },
  {
    id: "daily-metric-query",
    title: "日常业务取数（指标＋维度＋过滤）",
    summary: "优先复用企业官方指标定义与已发布认证路径，减少临时口算偏差，适用于周会、月会与经营复盘。",
    conditionalNote: "其中 metric_search 与 metric_get 属条件启用工具（启用标志：metrics_flag）；未开启指标目录时可直接从 data_catalog_list 与 data_query_run 切入。",
    steps: [
      {
        tool: "metric_search",
        action: "按业务关键词检索官方指标目录，确认是否已有标准口径。",
      },
      {
        tool: "metric_get",
        action: "读取目标指标的定义、适用数据源、计算口径与维度约束。",
      },
      {
        tool: "data_query_run",
        action: "带标准度量、分组维度与时间过滤执行只读查询。",
      },
      {
        tool: "data_template_run",
        action: "对高频固定报表直接调用已发布的只读认证路径（模板查询）。",
      },
    ],
  },
  {
    id: "trace-caliber-and-freshness",
    title: "追溯计算口径与数据新鲜度",
    summary: "当会议上出现两个口径不一致的数字时，先查业务知识包与表新鲜度，再把实际查询计划透明解释出来。",
    conditionalNote: null,
    steps: [
      {
        tool: "wiki_search",
        action: "检索业务知识包中的口径说明、剔除规则与命名约定。",
      },
      {
        tool: "wiki_get",
        action: "读取命中的业务知识正文，核对官方口径边界与例外条款。",
      },
      {
        tool: "data_schema_get",
        action: "核查底层表字段暴露范围与最新数据基准截止时间。",
      },
      {
        tool: "data_query_explain",
        action: "只读解释本次查询的语义路由、过滤条件与执行计划。",
      },
    ],
  },
  {
    id: "skill-and-wiki-guided-analysis",
    title: "加载业务 Skill 与知识包自助追问",
    summary: "让 Agent 按团队沉淀的业务 Skill 规程执行拆解分析，在既有安全边界内完成多轮深入追问。",
    conditionalNote: null,
    steps: [
      {
        tool: "skill_search",
        action: "按分析主题检索当前身份可用的业务 Skill 规程清单。",
      },
      {
        tool: "skill_get",
        action: "读取业务 Skill 的分析步骤、口径检查项与输出规范。",
      },
      {
        tool: "data_query_run",
        action: "按规程分步拉取聚合结果并核对关键分项差异。",
      },
      {
        tool: "data_session_continue",
        action: "在单轮问询预算用尽后发起受控续查，继续完成剩余拆解。",
      },
    ],
  },
  {
    id: "audit-replay-and-detail-verify",
    title: "深挖明细核对与回放一次问答",
    summary: "面向需要核对原始明细行或对单次复杂问询做全链路复核的场景，兼顾预算护栏与可追溯性。",
    conditionalNote: "其中 data_session_begin（启用标志：begin_question_flag）与 data_detail_fetch（启用标志：frozen_detail）属条件启用工具，按实例策略开启后生效。",
    steps: [
      {
        tool: "data_session_begin",
        action: "显式声明本次业务问题边界，便于服务端归集同一轮问答上下文。",
      },
      {
        tool: "data_query_run",
        action: "执行聚合或预览查询，确认异常分组与目标范围。",
      },
      {
        tool: "data_detail_fetch",
        action: "在满足只读明细门禁的前提下，按条件分页提取受控明细行。",
      },
      {
        tool: "data_session_continue",
        action: "若核对跨多轮触发预算上限，经受控续查继续并保留完整 traceId 留痕。",
      },
    ],
  },
];

export function buildScenarioCards(blueprints, queryEntries) {
  if (blueprints.length < 4 || blueprints.length > 6) {
    throw new Error(`Scenario card count must be 4..6, got ${blueprints.length}`);
  }
  return blueprints.map((bp) => {
    if (!bp.steps || bp.steps.length === 0 || bp.steps.length > 6) {
      throw new Error(`Scenario '${bp.id}' must have 1..6 steps, got ${bp.steps?.length ?? 0}`);
    }
    const steps = bp.steps.map((s, idx) => {
      const entry = resolveToQueryPersonaEntry(s.tool, queryEntries);
      const riskBadge = annotateStepRisk(entry);
      const legacyNames = entry.legacyAliases
        .map((a) => a.alias)
        .filter((a) => a !== entry.canonicalName);
      return {
        stepNumber: String(idx + 1).padStart(2, "0"),
        tool: entry.canonicalName,
        legacyAliases: legacyNames,
        conditional: entry.conditional,
        action: s.action,
        riskBadge,
      };
    });
    return {
      id: bp.id,
      title: bp.title,
      summary: bp.summary,
      conditionalNote: bp.conditionalNote ?? null,
      steps,
    };
  });
}

export function validateScenarioCards(scenarios, queryEntries) {
  if (!Array.isArray(scenarios) || scenarios.length < 4 || scenarios.length > 6) {
    throw new Error(`Scenario count out of bounds (expected 4..6, got ${scenarios?.length})`);
  }
  for (const card of scenarios) {
    if (!Array.isArray(card.steps) || card.steps.length === 0 || card.steps.length > 6) {
      throw new Error(`Scenario '${card.id}' step count must be 1..6`);
    }
    const cardText = `${card.title} ${card.summary} ${card.conditionalNote ?? ""}`;
    if (/lucy-ops|\bgov_|\bobs_/.test(cardText)) {
      throw new Error(`Ops/ControlPlane token leaked into scenario card '${card.id}'`);
    }
    for (const step of card.steps) {
      const entry = resolveToQueryPersonaEntry(step.tool, queryEntries);
      const expectedBadge = annotateStepRisk(entry);
      if (!ALLOWED_RISK_BADGES.has(step.riskBadge)) {
        throw new Error(`Forbidden riskBadge '${step.riskBadge}' in scenario '${card.id}' step ${step.stepNumber}`);
      }
      for (const re of FORBIDDEN_WRITE_BADGE_PATTERNS) {
        if (re.test(step.riskBadge)) {
          throw new Error(`Write-state riskBadge '${step.riskBadge}' detected in scenario '${card.id}'`);
        }
      }
      if (step.riskBadge !== expectedBadge) {
        throw new Error(
          `Risk badge mismatch for '${step.tool}' in scenario '${card.id}': expected '${expectedBadge}', got '${step.riskBadge}'`,
        );
      }
      if (/lucy-ops|\bgov_|\bobs_/.test(step.action)) {
        throw new Error(`Ops/ControlPlane token leaked into step action of '${card.id}'`);
      }
    }
  }
}

export function buildCapabilityManifest({
  repoRoot = DEFAULT_REPO_ROOT,
  toolRegistrySource,
  mcpEndpointSource,
  skillPacks,
  wikiPacks,
  scenarioBlueprints = P1_SCENARIO_BLUEPRINTS,
} = {}) {
  const regSrc =
    toolRegistrySource ??
    fs.readFileSync(path.join(repoRoot, "webui/server/mcp/tool-registry.ts"), "utf8");
  const epSrc =
    mcpEndpointSource ??
    fs.readFileSync(path.join(repoRoot, "webui/src/lib/mcpEndpoint.ts"), "utf8");

  const fullRegistry = parseToolRegistrySource(regSrc);
  const queryEntries = queryPersonaEntries(fullRegistry);
  const mcpEp = parseMcpEndpointSource(epSrc);

  const resolvedSkillPacks = skillPacks ?? listNonOpsSubdirs(repoRoot, "skills");
  const resolvedWikiPacks = wikiPacks ?? listNonOpsSubdirs(repoRoot, "wiki");

  const distinctLegacyAliases = Array.from(
    new Set(
      queryEntries.flatMap((e) =>
        e.legacyAliases.map((a) => a.alias).filter((a) => a !== e.canonicalName),
      ),
    ),
  );

  assertNoOpsLeak({
    entries: queryEntries,
    legacyAliases: distinctLegacyAliases,
    skillPacks: resolvedSkillPacks,
    wikiPacks: resolvedWikiPacks,
  });

  const domainGroups = {};
  for (const e of queryEntries) {
    if (!domainGroups[e.domain]) domainGroups[e.domain] = [];
    domainGroups[e.domain].push(e.canonicalName);
  }

  const defaultServerName = mcpEp.clientServerName(mcpEp.defaultBrandSlug);
  const jsonSnippet = mcpEp.buildMcpConfig(
    ENDPOINT_PLACEHOLDER,
    mcpEp.tokenPlaceholder,
    defaultServerName,
  );
  const codexSnippet = mcpEp.buildCodexMcpToml(
    ENDPOINT_PLACEHOLDER,
    mcpEp.tokenPlaceholder,
    defaultServerName,
  );

  const scenarios = buildScenarioCards(scenarioBlueprints, queryEntries);
  validateScenarioCards(scenarios, queryEntries);

  return {
    schemaVersion: 1,
    sourceFiles: [
      "webui/server/mcp/tool-registry.ts",
      "webui/src/lib/mcpEndpoint.ts",
      "skills/",
      "wiki/",
    ],
    toolCount: queryEntries.length,
    legacyAliasCount: distinctLegacyAliases.length,
    conditionalCount: queryEntries.filter((e) => Boolean(e.conditional)).length,
    domainCount: Object.keys(domainGroups).length,
    domainGroups,
    skillCount: resolvedSkillPacks.length,
    skillPacks: resolvedSkillPacks,
    wikiPackCount: resolvedWikiPacks.length,
    wikiPacks: resolvedWikiPacks,
    auditStatement: FIXED_AUDIT_STATEMENT,
    tools: queryEntries.map((e) => ({
      canonicalName: e.canonicalName,
      domain: e.domain,
      toolClass: e.toolClass,
      accessGrade: e.accessGrade,
      budgetTier: e.budgetTier,
      write: false,
      conditional: e.conditional,
      riskBadge: annotateStepRisk(e),
      legacyAliases: e.legacyAliases
        .map((a) => a.alias)
        .filter((a) => a !== e.canonicalName),
    })),
    onboarding: {
      defaultBrandSlug: mcpEp.defaultBrandSlug,
      defaultServerName,
      tokenPlaceholder: mcpEp.tokenPlaceholder,
      endpointPlaceholder: ENDPOINT_PLACEHOLDER,
      clients: {
        hermes: {
          label: "Hermes",
          format: "json",
          snippet: jsonSnippet,
        },
        "claude-code": {
          label: "Claude Code",
          format: "json",
          snippet: jsonSnippet,
        },
        codex: {
          label: "Codex",
          format: "toml",
          snippet: codexSnippet,
        },
        generic: {
          label: "Generic（含 Cursor）",
          format: "json",
          snippet: jsonSnippet,
        },
      },
    },
    scenarios,
  };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function nt(text, tag = "span", extraClass = "") {
  const cls = extraClass ? `${extraClass} notranslate` : "notranslate";
  return `<${tag} translate="no" class="${cls}">${escapeHtml(text)}</${tag}>`;
}

function renderScenarioCardHtml(card, idx) {
  const stepsHtml = card.steps
    .map((s) => {
      const badgeClass = s.riskBadge === "只读（数据行）" ? "badge badge-gold" : "badge badge-teal";
      const aliasText =
        s.legacyAliases.length > 0
          ? ` <span class="step-alias">（${nt("legacy", "span")}：${s.legacyAliases.map((a) => nt(a, "code")).join(" / ")}）</span>`
          : "";
      const condText = s.conditional
        ? ` <span class="badge badge-cond">条件启用：${nt(s.conditional, "code")}</span>`
        : "";
      return `          <li class="cap-step">
            <span class="cap-step-num">${escapeHtml(s.stepNumber)}</span>
            <div class="cap-step-body">
              <div class="cap-step-head">
                ${nt(s.tool, "code", "cap-tool-name")}${aliasText}
                <span class="${badgeClass}" data-risk-badge="${escapeHtml(s.riskBadge)}">${escapeHtml(s.riskBadge)}</span>${condText}
              </div>
              <p>${escapeHtml(s.action).replace(/\btraceId\b/g, nt("traceId", "code")).replace(/\bSkill\b/g, nt("Skill", "span"))}</p>
            </div>
          </li>`;
    })
    .join("\n");

  const condNoteHtml = card.conditionalNote
    ? `\n        <p class="cap-cond-note">${escapeHtml(card.conditionalNote)
        .replace(/\b(metric_search|metric_get|metrics_flag|data_catalog_list|data_query_run|data_session_begin|begin_question_flag|data_detail_fetch|frozen_detail)\b/g, (m) => nt(m, "code"))}</p>`
    : "";

  return `      <article class="card cap-scenario-card" data-scenario-id="${escapeHtml(card.id)}">
        <div class="cap-card-kicker">场景 ${String(idx + 1).padStart(2, "0")}</div>
        <h3>${escapeHtml(card.title).replace(/\bSkill\b/g, nt("Skill", "span"))}</h3>
        <p class="cap-card-summary">${escapeHtml(card.summary)
          .replace(/\bToken\b/g, nt("Token", "span"))
          .replace(/\bAgent\b/g, nt("Agent", "span"))
          .replace(/\bSkill\b/g, nt("Skill", "span"))}</p>
        <ol class="cap-step-list">
${stepsHtml}
        </ol>${condNoteHtml}
      </article>`;
}

export function renderCapabilitiesHtml(manifest) {
  const brandSpan = `<span translate="no" class="notranslate brand-product" data-brand-product="Lucy">Lucy</span>`;
  const serverCode = `<code translate="no" class="notranslate brand-server" data-brand-server="${escapeHtml(manifest.onboarding.defaultServerName)}">${escapeHtml(manifest.onboarding.defaultServerName)}</code>`;

  const naturalLanguagePrompt = [
    `请帮我把当前助手接入 {{productName}} 数据问询服务（MCP Streamable HTTP）：`,
    `1. 服务地址：${manifest.onboarding.endpointPlaceholder}（请替换为管理员提供的部署地址）`,
    `2. 服务名称：${manifest.onboarding.defaultServerName}（按实例品牌自动派生）`,
    `3. 认证方式：HTTP Header Authorization: Bearer ${manifest.onboarding.tokenPlaceholder}（凭据按现行 Token 签发流程向管理员获取）`,
    `4. 接入后先调用 tools/list 确认可用工具，再用 data_catalog_list（legacy: lucy_catalog）与 data_query_run（legacy: lucy_query）跑通首条只读查询。`,
  ].join("\n");

  const scenarioCardsHtml = manifest.scenarios
    .map((card, i) => renderScenarioCardHtml(card, i))
    .join("\n\n");

  const clientTabsOrder = ["hermes", "claude-code", "codex", "generic"];
  const tabButtonsHtml = clientTabsOrder
    .map((key, i) => {
      const client = manifest.onboarding.clients[key];
      const activeClass = i === 0 ? " is-active" : "";
      const selected = i === 0 ? "true" : "false";
      const labelHtml =
        key === "generic"
          ? `${nt("Generic", "span")}（含 ${nt("Cursor", "span")}）`
          : nt(client.label, "span");
      return `          <button type="button" class="cap-tab-btn${activeClass}" role="tab" aria-selected="${selected}" data-tab-target="${key}">${labelHtml}</button>`;
    })
    .join("\n");

  const tabPanelsHtml = clientTabsOrder
    .map((key, i) => {
      const client = manifest.onboarding.clients[key];
      const hiddenAttr = i === 0 ? "" : " hidden";
      const hint =
        key === "codex"
          ? `写入 ${nt("~/.codex/config.toml", "code")} 后重启 ${nt("Codex", "span")} 会话生效。`
          : key === "generic"
            ? `适用于 ${nt("Cursor", "span")} 及任意支持 ${nt("Streamable HTTP", "span")} 的 ${nt("MCP", "span")} 客户端。`
            : `粘贴到 ${nt(client.label, "span")} 的 ${nt("MCP", "span")} 配置文件，替换部署地址与 ${nt("Token", "span")}。`;
      return `        <div class="cap-tab-panel" role="tabpanel" data-tab-panel="${key}"${hiddenAttr}>
          <div class="cap-code-bar">
            <span class="cap-code-hint">${hint}</span>
            <button type="button" class="cap-copy-btn" data-copy-target="snippet-${key}">复制配置</button>
          </div>
          <pre translate="no" class="notranslate" id="snippet-${key}" data-client="${key}" data-format="${client.format}"><code>${escapeHtml(client.snippet)}</code></pre>
        </div>`;
    })
    .join("\n");

  const dataDomainTools = (manifest.domainGroups.data ?? []).map((t) => nt(t, "code")).join(" · ");
  const contextDomainTools = (manifest.domainGroups.context ?? []).map((t) => nt(t, "code")).join(" · ");

  return `<!DOCTYPE html>
<!--
| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy 能力总览与 Agent 自接入 |
| 文档类型 | User Guide（由 scripts/gates/capability-manifest.mjs 自动生成，禁止手工修改数字） |
| 关联需求 | REQ-0304（目标版本 v0.45.0） |
| 事实源 | webui/server/mcp/tool-registry.ts · webui/src/lib/mcpEndpoint.ts · skills/ · wiki/ |
| 输出位置 | docs/user-guide/capabilities.html |
-->
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="google" content="notranslate">
<title translate="no" class="notranslate">能力总览与 Agent 自接入 · Lucy 帮助文档</title>
<link rel="stylesheet" href="assets/user-guide.css">
<style>
  .cap-kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 14px;
    margin-top: 22px;
  }
  .cap-kpi {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 14px;
    padding: 16px 18px;
  }
  .cap-kpi-value {
    font-size: 28px;
    font-weight: 700;
    line-height: 1.15;
    color: var(--deep);
    letter-spacing: -0.02em;
  }
  .cap-kpi-label {
    margin-top: 4px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink);
  }
  .cap-kpi-sub {
    margin-top: 4px;
    font-size: 12px;
    color: var(--muted);
  }
  .cap-scenario-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
    gap: 18px;
    margin-top: 16px;
  }
  .cap-scenario-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .cap-card-kicker {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: var(--teal);
  }
  .cap-card-summary {
    margin: 0;
    color: var(--muted);
    font-size: 14px;
  }
  .cap-step-list {
    list-style: none;
    padding: 0;
    margin: 6px 0 0;
    display: grid;
    gap: 10px;
  }
  .cap-step {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--paper);
    border: 1px solid var(--line);
  }
  .cap-step-num {
    flex: none;
    width: 24px;
    height: 24px;
    border-radius: 999px;
    background: var(--deep);
    color: #fff;
    font-size: 11px;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-top: 2px;
  }
  .cap-step-body {
    flex: 1;
    min-width: 0;
  }
  .cap-step-body p {
    margin: 5px 0 0;
    font-size: 13.5px;
    color: var(--ink);
  }
  .cap-step-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .cap-tool-name {
    font-weight: 600;
    color: var(--deep);
  }
  .step-alias {
    font-size: 12px;
    color: var(--muted);
  }
  .badge-cond {
    background: var(--soft);
    color: var(--ink);
  }
  .cap-cond-note {
    margin: 4px 0 0;
    padding-top: 8px;
    border-top: 1px dashed var(--line);
    font-size: 12.5px;
    color: var(--muted);
  }
  .cap-defense-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 14px;
    margin-top: 16px;
  }
  .cap-defense-card {
    background: var(--surface);
    border: 1px solid var(--line);
    border-top: 4px solid var(--teal);
    border-radius: 14px;
    padding: 16px 18px;
  }
  .cap-defense-level {
    font-size: 12px;
    font-weight: 700;
    color: var(--teal);
    letter-spacing: 0.06em;
  }
  .cap-defense-card h3 {
    margin: 4px 0 8px;
    font-size: 16px;
  }
  .cap-defense-card p {
    margin: 0;
    font-size: 13.5px;
    color: var(--muted);
  }
  .cap-defense-gate {
    margin-top: 10px !important;
    padding-top: 8px;
    border-top: 1px solid var(--soft);
    color: var(--ink) !important;
    font-size: 13px !important;
  }
  .cap-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 14px 0 12px;
  }
  .cap-tab-btn {
    border: 1px solid var(--line);
    background: var(--surface);
    color: var(--ink);
    border-radius: 999px;
    padding: 7px 14px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  .cap-tab-btn.is-active {
    background: var(--deep);
    border-color: var(--deep);
    color: #fff;
  }
  .cap-code-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 8px;
  }
  .cap-code-hint {
    font-size: 13px;
    color: var(--muted);
  }
  .cap-copy-btn {
    border: 1px solid var(--teal);
    background: var(--surface);
    color: var(--teal);
    border-radius: 8px;
    padding: 5px 12px;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .cap-copy-btn:hover {
    background: var(--teal);
    color: #fff;
  }
  .cap-domain-list {
    margin-top: 12px;
    font-size: 13px;
    color: var(--muted);
  }
  @media (max-width: 640px) {
    .cap-scenario-grid {
      grid-template-columns: 1fr;
    }
  }
</style>
</head>
<body>
<div class="shell">
  <aside class="sidebar">
    <a class="brand" href="index.html"><strong translate="no" class="notranslate brand-product" data-brand-product="Lucy">Lucy</strong><span>帮助文档中心</span></a>
    <div class="nav-group">
      <p class="nav-title">开始</p>
      <a class="nav-link" href="index.html">帮助中心首页</a>
      <a class="nav-link active" href="capabilities.html">能力总览与自接入</a>
      <a class="nav-link" href="product-intro.html">产品介绍</a>
      <a class="nav-link" href="lucy-architecture-diagram.html">架构总览</a>
      <a class="nav-link" href="lucy-docs-flows.html">摄取与服务</a>
      <a class="nav-link" href="getting-started.html">5 分钟理解 ${brandSpan}</a>
      <a class="nav-link" href="concepts.html">核心概念</a>
    </div>
    <div class="nav-group">
      <p class="nav-title">用户指南</p>
      <a class="nav-link" href="workflows.html">常见任务流</a>
      <a class="nav-link" href="asking-better.html">如何问得更好</a>
      <a class="nav-link" href="troubleshooting.html">故障处理</a>
    </div>
    <div class="nav-group">
      <p class="nav-title">管理员指南</p>
      <a class="nav-link" href="quickstart-admin.html">快速部署</a>
      <a class="nav-link" href="data-sources.html">数据源接入</a>
      <a class="nav-link" href="permissions.html">权限与 ${nt("ACL", "span")}</a>
      <a class="nav-link" href="webui-guide.html">${nt("WebUI", "span")} 指南</a>
    </div>
    <div class="nav-group">
      <p class="nav-title">治理与安全</p>
      <a class="nav-link" href="trust.html">可信机制</a>
      <a class="nav-link" href="eval-meta-governance-training.html">质量评测培训</a>
      <a class="nav-link" href="skills.html">${nt("Skill", "span")} 管理</a>
    </div>
    <div class="nav-group">
      <p class="nav-title">参考</p>
      <a class="nav-link" href="mcp-reference.html">${nt("MCP", "span")} 接入参考</a>
      <a class="nav-link" href="integration-mcp-python-java.html">${nt("Python", "span")}／${nt("Java", "span")} 查数</a>
      <a class="nav-link" href="glossary.html">术语表</a>
      <a class="nav-link" href="release-notes.html">更新日志</a>
    </div>
  </aside>

  <main class="content">
    <header class="hero" id="capability-hero">
      <span translate="no" class="eyebrow notranslate">Capability Showcase · Agent Self-Onboarding</span>
      <h1>${brandSpan} 问数能力总览与 ${nt("Agent", "span")} 自接入</h1>
      <p class="lead">面向企业问数场景的受治理只读 ${nt("MCP", "span")} 数据层：所有工具数量、业务 ${nt("Skill", "span")} 与知识包计数均由代码事实源自动派生并受 ${nt("CI", "span")} 门禁校验，安全拦截全部由服务端强制执行。</p>

      <div class="cap-kpi-grid" aria-label="能力规模总览">
        <div class="cap-kpi">
          <div class="cap-kpi-value" data-manifest-field="toolCount">${manifest.toolCount}</div>
          <div class="cap-kpi-label">问数面 ${nt("MCP", "span")} 工具（${nt("canonical", "span")}）</div>
          <div class="cap-kpi-sub">单列 ${manifest.legacyAliasCount} 个 ${nt("legacy alias", "span")} · 含 ${manifest.conditionalCount} 个条件启用工具</div>
        </div>
        <div class="cap-kpi">
          <div class="cap-kpi-value" data-manifest-field="domainCount">${manifest.domainCount}</div>
          <div class="cap-kpi-label">问数能力域</div>
          <div class="cap-kpi-sub">${nt("data", "code")}（${manifest.domainGroups.data.length}）· ${nt("context", "code")}（${manifest.domainGroups.context.length}）</div>
        </div>
        <div class="cap-kpi">
          <div class="cap-kpi-value" data-manifest-field="skillCount">${manifest.skillCount}</div>
          <div class="cap-kpi-label">业务 ${nt("Skill", "span")} 目录</div>
          <div class="cap-kpi-sub">由根级 ${nt("skills/", "code")} 派生（不含运维包）</div>
        </div>
        <div class="cap-kpi">
          <div class="cap-kpi-value" data-manifest-field="wikiPackCount">${manifest.wikiPackCount}</div>
          <div class="cap-kpi-label">业务知识包</div>
          <div class="cap-kpi-sub">由根级 ${nt("wiki/", "code")} 派生（不含运维包）</div>
        </div>
        <div class="cap-kpi">
          <div class="cap-kpi-value">全链路</div>
          <div class="cap-kpi-label">审计留痕</div>
          <div class="cap-kpi-sub">每次问答落 ${nt("traceId", "code")}，可回放、可对账</div>
        </div>
      </div>

      <p class="cap-domain-list">
        <strong>能力域工具清单：</strong>
        ${nt("data", "code")}（${dataDomainTools}）；${nt("context", "code")}（${contextDomainTools}）。
      </p>
    </header>

    <section id="quickstart-5min">
      <h2>5 分钟最小验证路径</h2>
      <p>在 ${nt("lean Docker demo", "span")} 栈（${nt("demo-mysql", "code")}）上验证连通与首查。<strong>计时口径</strong>：自 ${nt("/api/health", "code")} 返回 ${nt("200", "code")} 后执行首个接入动作起，至首条 ${nt("demo", "span")} ${nt("lucy_query", "code")} 返回结果止，目标 ≤ 5 分钟（不含镜像构建与代码检出）。</p>
      <div class="step-list">
        <div class="step-item">
          <div class="step-num">1</div>
          <div class="step-body">
            <h3>调用 ${nt("tools/list", "code")} 验证连通与身份可见面</h3>
            <p>使用下方自接入片段配置好 ${nt("MCP", "span")} ${nt("Endpoint", "span")} 与 ${nt("Bearer Token", "span")} 后，发起 ${nt("tools/list", "code")}。正常连接将返回当前角色授权的只读问数工具清单（${nt("R1", "span")} 冻结档位默认暴露 6 工具子集）。</p>
          </div>
        </div>
        <div class="step-item">
          <div class="step-num">2</div>
          <div class="step-body">
            <h3>执行首条 ${nt("demo", "span")} ${nt("lucy_query", "code")} 获取只读结果</h3>
            <p>调用 ${nt("data_query_run", "code")}（${nt("legacy", "span")}：${nt("lucy_query", "code")}）查询示例表聚合指标；返回结果即完成最小端到端验证。若遇到 401／403 或连接超时，请先核对 ${nt("Token", "span")} 权限与 <a href="troubleshooting.html">故障处理指南</a>，完整步骤见 <a href="mcp-reference.html">${nt("MCP", "span")} 接入参考</a>。</p>
          </div>
        </div>
      </div>
    </section>

    <section id="scenarios">
      <h2>5 个高频问数场景与只读步骤流</h2>
      <p>以下场景仅覆盖普通问数 ${nt("MCP", "span")} 用户路径，全部工具名均从 ${nt("Tool Registry", "span")} 问数面派生，每步风险标注严格限定为 <span class="badge badge-teal">只读（元数据）</span> 或 <span class="badge badge-gold">只读（数据行）</span>，无任何写工具步骤。</p>
      <div class="cap-scenario-grid">
${scenarioCardsHtml}
      </div>
    </section>

    <section id="security-levels">
      <h2>四级服务端强制安全防线</h2>
      <p>与依赖客户端自觉传参的确认模式不同，${brandSpan} 的全部拦截、裁剪与拒绝均在<strong>服务端 ${nt("Proxy", "span")} 强制执行</strong>，不依赖客户端自觉，也不存在绕过参数。</p>
      <div class="cap-defense-grid">
        <article class="cap-defense-card">
          <div translate="no" class="cap-defense-level notranslate">LEVEL 1</div>
          <h3>只读数据面硬锁</h3>
          <p>数据面声明 ${nt("writeOperationsAllowed: false", "code")} 与 ${nt("rawSqlAllowed: false", "code")}，问数工具天然只读、不接受任意裸 ${nt("SQL", "span")}。</p>
          <p class="cap-defense-gate"><strong>拦截时机：</strong>服务端执行层在请求入口直接锁死写操作与裸 ${nt("SQL", "span")}，阻断一切数据篡改副作用。</p>
        </article>
        <article class="cap-defense-card">
          <div translate="no" class="cap-defense-level notranslate">LEVEL 2</div>
          <h3>鉴权前置与行列／口径门禁</h3>
          <p>身份鉴权与行列级权限裁剪在参数校验与查询执行前强制完成；多源歧义由 ${nt("source_ambiguity_gate", "code")}、口径歧义由 ${nt("caliber_binding", "code")} 拦截澄清。</p>
          <p class="cap-defense-gate"><strong>拦截时机：</strong>服务端 ${nt("Proxy", "span")} 在工具调度前置阶段拦住越权表／列／行访问以及未消歧的多源或口径猜测。</p>
        </article>
        <article class="cap-defense-card">
          <div translate="no" class="cap-defense-level notranslate">LEVEL 3</div>
          <h3>问询预算与受控续查</h3>
          <p>服务端按单次问询步数与预算配额限流；用尽后须经 ${nt("data_session_continue", "code")}（${nt("legacy", "span")}：${nt("lucy_continue_question", "code")}）受控续查再开一档数据额度。</p>
          <p class="cap-defense-gate"><strong>拦截时机：</strong>服务端预算账本在配额触顶时暂停继续拉数，防止失控循环查询拖垮底层库。</p>
        </article>
        <article class="cap-defense-card">
          <div translate="no" class="cap-defense-level notranslate">LEVEL 4</div>
          <h3>全链路审计留痕</h3>
          <p>每次问答与工具调用落独立 ${nt("traceId", "code")}，完整记录身份、工具、参数与裁决结果，支持事后回放与对账。</p>
          <p class="cap-defense-gate"><strong>拦截时机：</strong>服务端审计链路同步留痕每一次放行与拒绝，确保谁在何时问了什么均有据可查。</p>
        </article>
      </div>
      <div class="callout warning">
        <strong>管理面边界：</strong>配置与治理类写操作属 ${nt("gov_*", "code")} 控制面，不在问数面开放、不在本页展开。
      </div>
    </section>

    <section id="agent-onboarding">
      <h2>两层 ${nt("Agent", "span")} 自接入</h2>
      <p>第一层提供可直接粘贴给任意 ${nt("AI", "span")} 助手的自然语言接入引导；第二层提供与 ${nt("Token", "span")} 签发成功页完全同源的配置片段（由 ${nt("webui/src/lib/mcpEndpoint.ts", "code")} 派生，默认服务名为 ${serverCode}，品牌环境随 ${nt("brandSlug", "code")} 动态替换）。</p>

      <h3>第一层：自然语言引导话术</h3>
      <div class="cap-code-bar">
        <span class="cap-code-hint">复制后发送给你的 ${nt("AI", "span")} 助手，并将部署地址与 ${nt("Token", "span")} 替换为管理员签发值。</span>
        <button type="button" class="cap-copy-btn" data-copy-target="onboarding-prompt">复制话术</button>
      </div>
      <pre translate="no" class="notranslate" id="onboarding-prompt" data-brand-template="true"><code>${escapeHtml(naturalLanguagePrompt)}</code></pre>

      <h3>第二层：四客户端标准配置片段</h3>
      <div class="cap-tabs notranslate" translate="no" role="tablist" aria-label="MCP 客户端配置片段">
${tabButtonsHtml}
      </div>
${tabPanelsHtml}
    </section>

    <section id="deep-links">
      <h2>深入资料</h2>
      <div class="hub-grid">
        <a class="hub-card" href="getting-started.html">
          <span class="tag">新手入门</span>
          <h3>5 分钟理解 ${brandSpan}</h3>
          <p>了解会议里最适合问的三类问题、边界条件与示例提问方式。</p>
        </a>
        <a class="hub-card" href="mcp-reference.html">
          <span class="tag">接入参考</span>
          <h3>${nt("MCP", "span")} 接入参考</h3>
          <p>查看完整的协议细节、鉴权头规范与多客户端排障手册。</p>
        </a>
        <a class="hub-card" href="trust.html">
          <span class="tag">治理与安全</span>
          <h3>可信机制</h3>
          <p>深入了解语义口径守卫、行列级权限与审计回放机制。</p>
        </a>
        <a class="hub-card" href="workflows.html">
          <span class="tag">进阶实战</span>
          <h3>常见任务流</h3>
          <p>按业务角色浏览完整分析任务流与问答协作范式。</p>
        </a>
      </div>
    </section>

    <nav class="section-nav" aria-label="上一篇和下一篇">
      <a class="prev" href="index.html"><span class="nav-kicker">上一篇</span><span class="nav-label">帮助中心首页</span></a>
      <a class="next" href="getting-started.html"><span class="nav-kicker">下一篇</span><span class="nav-label">5 分钟理解 ${brandSpan}</span></a>
    </nav>

    <p class="footer"><a href="index.html">返回帮助中心首页</a> · 事实源快照：<a href="assets/capability-manifest.json" translate="no" class="notranslate">capability-manifest.json</a></p>
  </main>
</div>
<script>
(function () {
  var DEFAULT_PRODUCT = "Lucy";
  var DEFAULT_SLUG = "${escapeHtml(manifest.onboarding.defaultBrandSlug)}";
  var brand = (window.__LUCY_BRANDING__ && typeof window.__LUCY_BRANDING__ === "object") ? window.__LUCY_BRANDING__ : {};
  try {
    var params = new URLSearchParams(window.location.search || "");
    if (params.get("brand")) brand.productName = params.get("brand");
    if (params.get("brandSlug")) brand.brandSlug = params.get("brandSlug");
  } catch (_) {}
  var productName = (brand.productName && String(brand.productName).trim()) || DEFAULT_PRODUCT;
  var brandSlug = (brand.brandSlug && String(brand.brandSlug).trim()) || DEFAULT_SLUG;
  var serverName = brandSlug + "-data-agent";

  if (productName !== DEFAULT_PRODUCT) {
    document.title = document.title.replace(/Lucy/g, productName);
  }
  document.querySelectorAll("[data-brand-product]").forEach(function (el) {
    el.textContent = productName;
  });
  document.querySelectorAll("[data-brand-server]").forEach(function (el) {
    el.textContent = serverName;
  });
  var promptEl = document.getElementById("onboarding-prompt");
  if (promptEl) {
    var promptCode = promptEl.querySelector("code") || promptEl;
    promptCode.textContent = promptCode.textContent
      .replace(/\\{\\{productName\\}\\}/g, productName)
      .replace(new RegExp(DEFAULT_SLUG + "-data-agent", "g"), serverName);
  }
  if (brandSlug !== DEFAULT_SLUG) {
    document.querySelectorAll("pre[data-client]").forEach(function (pre) {
      var preCode = pre.querySelector("code") || pre;
      preCode.textContent = preCode.textContent.replace(new RegExp(DEFAULT_SLUG + "-data-agent", "g"), serverName);
    });
  }

  document.querySelectorAll(".cap-tab-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var target = btn.getAttribute("data-tab-target");
      document.querySelectorAll(".cap-tab-btn").forEach(function (b) {
        var active = b === btn;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", active ? "true" : "false");
      });
      document.querySelectorAll(".cap-tab-panel").forEach(function (panel) {
        panel.hidden = panel.getAttribute("data-tab-panel") !== target;
      });
    });
  });

  function fallbackCopy(text) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  function flashCopyButton(btn, label) {
    var orig = btn.getAttribute("data-orig-label") || btn.textContent;
    btn.setAttribute("data-orig-label", orig);
    btn.textContent = label;
    setTimeout(function () { btn.textContent = orig; }, 1500);
  }

  document.querySelectorAll(".cap-copy-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var targetId = btn.getAttribute("data-copy-target");
      var targetEl = targetId ? document.getElementById(targetId) : null;
      if (!targetEl) return;
      var text = targetEl.textContent || "";
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(function () {
          flashCopyButton(btn, "已复制");
        }).catch(function () {
          flashCopyButton(btn, fallbackCopy(text) ? "已复制" : "复制失败，请手动复制");
        });
      } else {
        flashCopyButton(btn, fallbackCopy(text) ? "已复制" : "复制失败，请手动复制");
      }
    });
  });
})();
</script>
</body>
</html>
`;
}

function unescapeHtml(str) {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

/**
 * Extract embedded <pre data-client="..."> snippets from capabilities.html
 * and perform structured parity verification against live mcpEndpoint.ts output.
 */
export function extractHtmlClientSnippets(html) {
  const result = {};
  const re = /<pre\b[^>]*\bdata-client="([^"]+)"[^>]*\bdata-format="([^"]+)"[^>]*><code>([\s\S]*?)<\/code><\/pre>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    result[m[1]] = {
      format: m[2],
      snippet: unescapeHtml(m[3]),
    };
  }
  return result;
}

export function verifyOnboardingParity(html, manifest) {
  const embedded = extractHtmlClientSnippets(html);
  const expectedClients = ["hermes", "claude-code", "codex", "generic"];
  for (const clientKey of expectedClients) {
    const actual = embedded[clientKey];
    const expected = manifest.onboarding.clients[clientKey];
    if (!actual) {
      throw new Error(`Missing embedded onboarding snippet for client '${clientKey}' in capabilities.html`);
    }
    if (actual.format !== expected.format) {
      throw new Error(`Format mismatch for '${clientKey}': expected ${expected.format}, got ${actual.format}`);
    }
    if (expected.format === "json") {
      const parsedActual = JSON.parse(actual.snippet);
      const parsedExpected = JSON.parse(expected.snippet);
      if (JSON.stringify(parsedActual) !== JSON.stringify(parsedExpected)) {
        throw new Error(`Structured JSON drift detected in '${clientKey}' snippet vs mcpEndpoint.ts`);
      }
    } else {
      if (actual.snippet.trim() !== expected.snippet.trim()) {
        throw new Error(`TOML drift detected in '${clientKey}' snippet vs mcpEndpoint.ts`);
      }
    }
  }
}

export function scanHtmlForForbiddenLeaks(html) {
  if (/\blucy-ops\b/i.test(html)) {
    throw new Error("Forbidden ops directory token 'lucy-ops' leaked into capabilities.html");
  }
  const govMatch = html.match(/\bgov_[a-z0-9_]+\b/i);
  if (govMatch) {
    throw new Error(`Concrete control-plane tool '${govMatch[0]}' leaked into capabilities.html`);
  }
  const obsMatch = html.match(/\bobs_(?:[a-z0-9_]+|\*)/i);
  if (obsMatch) {
    throw new Error(`Control-plane observe token '${obsMatch[0]}' leaked into capabilities.html`);
  }
  const badgeRe = /data-risk-badge="([^"]+)"/g;
  let bm;
  while ((bm = badgeRe.exec(html)) !== null) {
    if (!ALLOWED_RISK_BADGES.has(bm[1])) {
      throw new Error(`Forbidden risk badge in capabilities.html: ${bm[1]}`);
    }
    for (const re of FORBIDDEN_WRITE_BADGE_PATTERNS) {
      if (re.test(bm[1])) {
        throw new Error(`Write-state risk badge in capabilities.html: ${bm[1]}`);
      }
    }
  }
}

export function verifyCapabilityArtifacts({ repoRoot = DEFAULT_REPO_ROOT } = {}) {
  const manifestPath = path.join(repoRoot, "docs/user-guide/assets/capability-manifest.json");
  const htmlPath = path.join(repoRoot, "docs/user-guide/capabilities.html");

  const liveManifest = buildCapabilityManifest({ repoRoot });
  const liveJson = `${JSON.stringify(liveManifest, null, 2)}\n`;
  const liveHtml = renderCapabilitiesHtml(liveManifest);

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing capability manifest: ${manifestPath} (run with --write)`);
  }
  if (!fs.existsSync(htmlPath)) {
    throw new Error(`Missing capability showcase HTML: ${htmlPath} (run with --write)`);
  }

  const diskJson = fs.readFileSync(manifestPath, "utf8");
  const diskHtml = fs.readFileSync(htmlPath, "utf8");

  // Validate parsed disk manifest against rules before exact equality
  const parsedDisk = JSON.parse(diskJson);
  const regSrc = fs.readFileSync(path.join(repoRoot, "webui/server/mcp/tool-registry.ts"), "utf8");
  const queryEntries = queryPersonaEntries(parseToolRegistrySource(regSrc));
  assertNoOpsLeak({
    entries: parsedDisk.tools ?? [],
    legacyAliases: (parsedDisk.tools ?? []).flatMap((t) => t.legacyAliases ?? []),
    skillPacks: parsedDisk.skillPacks ?? [],
    wikiPacks: parsedDisk.wikiPacks ?? [],
  });
  validateScenarioCards(parsedDisk.scenarios, queryEntries);

  // Dual-tamper check 1: manifest JSON must match live derived manifest
  if (diskJson !== liveJson) {
    throw new Error(
      "capability-manifest.json is out of sync with source of truth (tool-registry.ts / mcpEndpoint.ts / skills/ / wiki/). Run `node scripts/gates/capability-manifest.mjs --write`.",
    );
  }

  // Structured parity check on HTML onboarding snippets vs mcpEndpoint.ts
  verifyOnboardingParity(diskHtml, liveManifest);

  // Full-HTML negative content scan (lucy-ops, concrete gov_*/obs_*, write-state risk badges)
  scanHtmlForForbiddenLeaks(diskHtml);

  // Dual-tamper check 2: rendered HTML must match live template output
  if (diskHtml !== liveHtml) {
    throw new Error(
      "docs/user-guide/capabilities.html is out of sync with capability-manifest.json / template. Run `node scripts/gates/capability-manifest.mjs --write`.",
    );
  }

  return {
    ok: true,
    toolCount: liveManifest.toolCount,
    legacyAliasCount: liveManifest.legacyAliasCount,
    conditionalCount: liveManifest.conditionalCount,
    skillCount: liveManifest.skillCount,
    wikiPackCount: liveManifest.wikiPackCount,
    scenarioCount: liveManifest.scenarios.length,
  };
}

export function writeCapabilityArtifacts({ repoRoot = DEFAULT_REPO_ROOT } = {}) {
  const manifestPath = path.join(repoRoot, "docs/user-guide/assets/capability-manifest.json");
  const htmlPath = path.join(repoRoot, "docs/user-guide/capabilities.html");

  const manifest = buildCapabilityManifest({ repoRoot });
  const jsonText = `${JSON.stringify(manifest, null, 2)}\n`;
  const htmlText = renderCapabilitiesHtml(manifest);

  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, jsonText, "utf8");
  fs.writeFileSync(htmlPath, htmlText, "utf8");

  return { manifestPath, htmlPath, manifest };
}

function main() {
  const args = process.argv.slice(2);
  const writeMode = args.includes("--write");
  if (writeMode) {
    const { manifestPath, htmlPath, manifest } = writeCapabilityArtifacts();
    console.log(
      `[capability-manifest] wrote ${path.relative(DEFAULT_REPO_ROOT, manifestPath)} & ${path.relative(DEFAULT_REPO_ROOT, htmlPath)} ` +
        `(tools=${manifest.toolCount}, legacyAliases=${manifest.legacyAliasCount}, conditional=${manifest.conditionalCount}, skills=${manifest.skillCount}, wiki=${manifest.wikiPackCount}, scenarios=${manifest.scenarios.length})`,
    );
    return;
  }

  const res = verifyCapabilityArtifacts();
  console.log(
    `[capability-manifest] OK (tools=${res.toolCount}, legacyAliases=${res.legacyAliasCount}, conditional=${res.conditionalCount}, skills=${res.skillCount}, wiki=${res.wikiPackCount}, scenarios=${res.scenarioCount})`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    main();
  } catch (err) {
    console.error(`[capability-manifest] FAIL: ${err.message}`);
    process.exit(1);
  }
}
