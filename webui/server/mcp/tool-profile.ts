import { catalogSchema, catalogScopes } from "./catalog-contract.js";
import { DATA_QUERY_COMPILE_TOOL } from "../compile/constants.js";
/**
 * REQ-0252 Step B — Session Tool Profile, Header Validation, Tools/List Projection,
 * Canonical-to-Internal Dispatch Translation, and Legacy Skill Alias Bridge.
 */

import {
  TOOL_REGISTRY,
  VALUE_LOOKUP_GUIDE,
  VALUE_LOOKUP_STOP_GUIDE,
  isToolVisibleInRegistry,
  normalizeWhitelistedToolArgs,
  resolveToolOrAlias,
  type ToolProfile,
  type ToolRegistryEntry
} from "./tool-registry.js";

export const MCP_TOOL_PROFILE_HEADER = "x-mcp-tool-profile";

export const LEGACY_SKILL_ALIAS_BRIDGE =
  "Legacy alias bridge: lucy_catalog->data_catalog_list, lucy_read_source/lucy_freshness->data_schema_get, " +
  "lucy_query->data_query_run, lucy_fetch_detail->data_detail_fetch, lucy_explain_query->data_query_explain, " +
  "lucy_skill_search->skill_search, lucy_skill_read->skill_get, wiki_read->wiki_get. For ops use only listed gov_*/obs_* names.";

export type ToolProfileHeaderResult =
  | { ok: true; profile: ToolProfile; explicit: boolean }
  | { ok: false; code: "INVALID_TOOL_PROFILE_HEADER"; message: string };

export function parseToolProfileHeader(
  raw: string | string[] | undefined
): ToolProfileHeaderResult {
  if (raw === undefined) {
    return { ok: true, profile: "canonical", explicit: false };
  }
  const values = Array.isArray(raw) ? raw : [raw];
  const nonEmpty = values.map((v) => v.trim()).filter(Boolean);
  if (nonEmpty.length === 0) {
    return { ok: true, profile: "canonical", explicit: false };
  }
  const normalized = nonEmpty.map((v) => v.toLowerCase());
  const unique = new Set(normalized);
  if (unique.size > 1) {
    return {
      ok: false,
      code: "INVALID_TOOL_PROFILE_HEADER",
      message: `Conflicting ${MCP_TOOL_PROFILE_HEADER} values: ${nonEmpty.join(", ")}`
    };
  }
  const value = normalized[0];
  if (value === "canonical" || value === "legacy") {
    return { ok: true, profile: value, explicit: true };
  }
  return {
    ok: false,
    code: "INVALID_TOOL_PROFILE_HEADER",
    message: `Invalid ${MCP_TOOL_PROFILE_HEADER} value "${nonEmpty[0]}"; expected "canonical" or "legacy"`
  };
}

const MAX_SESSION_PROFILES = 4096;
const sessionToolProfiles = new Map<string, ToolProfile>();

export function bindSessionToolProfile(sessionId: string, profile: ToolProfile): void {
  if (!sessionId) return;
  if (sessionToolProfiles.size >= MAX_SESSION_PROFILES && !sessionToolProfiles.has(sessionId)) {
    const oldest = sessionToolProfiles.keys().next().value;
    if (oldest) sessionToolProfiles.delete(oldest);
  }
  sessionToolProfiles.set(sessionId, profile);
}

export function getSessionToolProfile(sessionId: string | undefined | null): ToolProfile | undefined {
  if (!sessionId) return undefined;
  return sessionToolProfiles.get(sessionId);
}

export function clearSessionToolProfilesForTest(): void {
  sessionToolProfiles.clear();
}

export type SessionProfileResolution =
  | { ok: true; profile: ToolProfile }
  | { ok: false; code: "INVALID_TOOL_PROFILE_HEADER" | "TOOL_PROFILE_MISMATCH"; message: string };

export function resolveRequestToolProfile(
  sessionId: string | undefined | null,
  rawHeader: string | string[] | undefined
): SessionProfileResolution {
  const parsed = parseToolProfileHeader(rawHeader);
  if (!parsed.ok) return parsed;
  const bound = getSessionToolProfile(sessionId);
  if (bound) {
    if (parsed.explicit && parsed.profile !== bound) {
      return {
        ok: false,
        code: "TOOL_PROFILE_MISMATCH",
        message: `Session tool profile is bound to "${bound}", cannot switch to "${parsed.profile}" mid-session`
      };
    }
    return { ok: true, profile: bound };
  }
  return { ok: true, profile: parsed.profile };
}

export function appendLegacySkillAliasBridge(
  instructions: string | undefined,
  profile: ToolProfile
): string | undefined {
  if (!instructions || profile !== "canonical") return instructions;
  if (instructions.includes("Legacy alias bridge:")) return instructions;
  return `${instructions.trimEnd()}\n\n${LEGACY_SKILL_ALIAS_BRIDGE}`;
}

export interface WireToolDef {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  [key: string]: unknown;
}

const REGISTRY_BY_CANONICAL = new Map<string, ToolRegistryEntry>(
  TOOL_REGISTRY.map((entry) => [entry.canonicalName, entry])
);

// Canonical calls dispatch to the single-source reader or freshness handler.
// An upstream entity_details schema (entities[]) cannot describe either.
function projectSchemaReader(tools: readonly WireToolDef[]): WireToolDef | undefined {
  const reader = tools.find(tool => tool.name === "lucy_read_source");
  const freshness = tools.find(tool => tool.name === "lucy_freshness");
  const handler = reader ?? freshness;
  if (!handler) return tools.find(tool => tool.name === "data_schema_get");
  const schema = handler.inputSchema;
  const projected = {
    ...handler,
    name: "data_schema_get",
    description: reader
      ? VALUE_LOOKUP_STOP_GUIDE
        + "读取当前 agent 已授权来源的语义定义。使用目录中的 connectionId 和 sourceName。"
        + (freshness ? "只查新鲜度时设置 view=freshness_only，不传 nameKind 或 schema。" : "")
        + VALUE_LOOKUP_GUIDE
      : "读取一个已授权来源的新鲜度。view 必须为 freshness_only。"
  };
  if (!freshness || !schema) return projected;
  return {
    ...projected,
    inputSchema: {
      ...schema,
      properties: {
        ...(schema.properties as Record<string, unknown>),
        view: { type: "string", enum: ["freshness_only"] }
      },
      ...(reader ? { not: { required: ["view"], anyOf: [{ required: ["nameKind"] }, { required: ["schema"] }] } } : {}),
      ...(!reader ? { required: [...(Array.isArray(schema.required) ? schema.required : []), "view"] } : {})
    }
  };
}

/**
 * Projects a session's authorized tool definitions to the requested wire profile.
 * - `legacy`: preserves legacy names untouched (R1 frozen compatibility).
 * - `canonical`: deduplicates consolidated aliases into their single canonical tool name,
 *   guaranteeing zero `lucy_*` / `kx_*` listed tool names.
 */
export function projectToolsListForProfile(
  tools: readonly WireToolDef[],
  profile: ToolProfile
): WireToolDef[] {
  if (profile === "legacy") {
    return tools.filter((tool) => {
      const resolved = resolveToolOrAlias(tool.name);
      if (!resolved) return true;
      if (!isToolVisibleInRegistry(resolved.entry)) return false;
      // REQ-0377 — canonical-only tools are never projected into legacy lists.
      if (resolved.entry.canonicalOnly) return false;
      return true;
    });
  }
  const byCanonical = new Map<string, WireToolDef>();
  const passthrough: WireToolDef[] = [];
  for (const tool of tools) {
    const resolved = resolveToolOrAlias(tool.name);
    if (!resolved) {
      // Never leak unmapped lucy_*/kx_* tools in canonical profile
      if (!/^(lucy_|kx_)/.test(tool.name)) {
        passthrough.push(tool);
      }
      continue;
    }
    const entry = resolved.entry;
    if (!isToolVisibleInRegistry(entry)) continue;
    if (!byCanonical.has(entry.canonicalName)) {
      if (entry.canonicalName === "data_schema_get") {
        const reader = projectSchemaReader(tools);
        if (reader) byCanonical.set(entry.canonicalName, reader);
        continue;
      }
      const fields = tool.inputSchema?.properties as Record<string, unknown> | undefined;
      const segments = fields?.segments;
      const projected = {
        ...tool,
        name: entry.canonicalName,
        description: entry.description || tool.description
      };
      if (entry.canonicalName === "data_catalog_list") {
        const scopes = catalogScopes(tools.map(t => t.name));
        if (!scopes.length) continue;
        projected.inputSchema = catalogSchema(scopes);
      }
      if (entry.canonicalName === "data_query_run" && segments && typeof segments === "object") {
        const description = "每个分段必须用 source.segment 完整名。将定义中的来源名、点号和分段名拼接后传入，单表也要加前缀。分析指标时分段只作用于同一来源的基础指标。";
        projected.inputSchema = { ...tool.inputSchema, properties: { ...fields, segments: { ...segments, description } } };
      }
      byCanonical.set(entry.canonicalName, projected);
    }
  }
  // Preserve deterministic registry ordering followed by any non-registry passthrough tools
  const ordered: WireToolDef[] = [];
  for (const entry of TOOL_REGISTRY) {
    const projected = byCanonical.get(entry.canonicalName);
    if (projected) ordered.push(projected);
  }
  return [...ordered, ...passthrough];
}

export type CanonicalDispatchTranslation =
  | {
      ok: true;
      canonicalName: string;
      executionToolName: string;
      executionArgs: Record<string, unknown>;
      isCanonicalInput: boolean;
    }
  | {
      ok: false;
      reason: "invalid_arguments";
      auditReasonParam: string;
      message: string;
    };

function toInternalExecutionArgs(
  canonicalName: string,
  normalizedArgs: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...normalizedArgs };
  // REQ-0175 / REQ-0264 — these canonical control-plane tools take snake_case
  // input across their whole schema; never rewrite their keys to legacy camelCase.
  if (
    canonicalName === "gov_semantic_publish" ||
    canonicalName === "gov_role_apply" ||
    canonicalName === "gov_row_policy_apply" ||
    canonicalName === "gov_wiki_content_apply" ||
    canonicalName === "gov_wiki_access_apply" ||
    canonicalName === "gov_schema_manifest_apply" ||
    canonicalName === "gov_source_semantic_get" ||
    canonicalName === DATA_QUERY_COMPILE_TOOL
  ) {
    return out;
  }
  const rename = (from: string, to: string) => {
    if (Object.prototype.hasOwnProperty.call(out, from)) {
      out[to] = out[from];
      delete out[from];
    }
  };
  rename("connection_id", "connectionId");
  rename("name_kind", "nameKind");
  rename("follow_up", "followUp");
  rename("resume_token", "resumeToken");
  rename("batch_id", "batchId");
  rename("template_id", "templateId");
  rename("route_id", "routeId");
  rename("continue_token", "continueToken");
  rename("intent_summary", "intentSummary");
  rename("operation_id", "operationId");
  rename("concept_id", "conceptId");
  rename("binding_id", "bindingId");
  if (
    canonicalName === "data_schema_get" ||
    canonicalName === "data_query_run" ||
    canonicalName === "data_query_explain" ||
    canonicalName === "wiki_search"
  ) {
    rename("source", "sourceName");
  }
  return out;
}

/**
 * Normalizes top-level whitelisted args and maps canonical tool calls onto
 * the internal execution tool name while keeping legacy calls intact.
 */
export function translateIncomingToolCall(
  incomingName: string,
  rawArgs: unknown
): CanonicalDispatchTranslation {
  const resolved = resolveToolOrAlias(incomingName);
  const plainArgs =
    rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
      ? { ...(rawArgs as Record<string, unknown>) }
      : {};

  if (!resolved) {
    return {
      ok: true,
      canonicalName: incomingName,
      executionToolName: incomingName,
      executionArgs: plainArgs,
      isCanonicalInput: false
    };
  }

  const normalized = normalizeWhitelistedToolArgs(incomingName, plainArgs);
  if (!normalized.ok) {
    return {
      ok: false,
      reason: "invalid_arguments",
      auditReasonParam: normalized.auditReasonParam,
      message: `Conflicting parameter "${normalized.conflictingParam}" for ${resolved.entry.canonicalName}`
    };
  }

  const args = normalized.args;
  const canonicalName = resolved.entry.canonicalName;

  // Keep legacy entity_details independent. A canonical single-source call
  // cannot silently ignore a second target or read the wrong view.
  if (incomingName === "data_schema_get") {
    const fresh = args.view === "freshness_only";
    const invalidFresh = fresh && (
      typeof args.connection_id !== "string" || !args.connection_id.trim() ||
      typeof args.source !== "string" || !args.source.trim() ||
      args.name_kind !== undefined || args.schema !== undefined
    );
    if ((args.view !== undefined && !fresh) || invalidFresh ||
        args.entities !== undefined || (args.sources !== undefined && args.source !== undefined)) {
      return {
        ok: false,
        reason: "invalid_arguments",
        auditReasonParam: "invalid_arguments:data_schema_get:single_source",
        message: "Use connectionId and sourceName for one source. For freshness, add only view=freshness_only."
      };
    }
  }
  // Retain the existing normalization range check. A sources-only shape
  // still fails the single-source handler's required sourceName validation.
  if (canonicalName === "data_schema_get" && args.sources !== undefined) {
    if (!Array.isArray(args.sources) || args.sources.length < 1 || args.sources.length > 4) {
      return {
        ok: false,
        reason: "invalid_arguments",
        auditReasonParam: "invalid_arguments:data_schema_get:sources_range",
        message: "data_schema_get.sources must be an array of 1 to 4 source names"
      };
    }
  }

  const executionArgs = toInternalExecutionArgs(canonicalName, args);

  if (resolved.matchedAs === "alias") {
    if (resolved.aliasSpec?.lockedScope && !Object.prototype.hasOwnProperty.call(plainArgs, "scope")) {
      delete executionArgs.scope;
    }
    if (resolved.aliasSpec?.lockedView && !Object.prototype.hasOwnProperty.call(plainArgs, "view")) {
      delete executionArgs.view;
    }
    if (resolved.aliasSpec?.lockedAction && !Object.prototype.hasOwnProperty.call(plainArgs, "action")) {
      delete executionArgs.action;
    }
    return {
      ok: true,
      canonicalName,
      executionToolName: ["gov_role_apply", "gov_row_policy_apply", "gov_role_read", "gov_row_policy_read", "gov_agent_read", "gov_token_read", "gov_token_apply", "gov_agent_apply"].includes(canonicalName)
        ? canonicalName : incomingName,
      executionArgs,
      isCanonicalInput: false
    };
  }

  // Map canonical tool name to internal execution handler name
  let executionToolName: string;
  switch (canonicalName) {
    case "data_catalog_list":
      executionToolName = args.scope === "connections" ? "connection_list" : "lucy_catalog";
      break;
    case "data_schema_get":
      executionToolName = args.view === "freshness_only" ? "lucy_freshness" : "lucy_read_source";
      break;
    case "data_query_run":
      executionToolName = "lucy_query";
      break;
    case DATA_QUERY_COMPILE_TOOL:
      // REQ-0377 — local compile handler only; never forwarded to query/run/explain/template.
      executionToolName = DATA_QUERY_COMPILE_TOOL;
      break;
    case "data_detail_fetch":
      executionToolName = "lucy_fetch_detail";
      break;
    case "data_query_explain":
      executionToolName = "lucy_explain_query";
      break;
    case "data_template_run":
      executionToolName =
        args.view === "template" || typeof args.template_id === "string"
          ? "lucy_report_template"
          : "lucy_certified_route";
      break;
    case "data_session_continue":
      executionToolName = "lucy_continue_question";
      break;
    case "data_session_begin":
      executionToolName = "lucy_begin_question";
      break;
    case "data_handoff_prepare":
      executionToolName = "data_handoff_prepare";
      break;
    case "metric_search":
      executionToolName = "metric_search";
      break;
    case "metric_get":
      executionToolName = "metric_get";
      break;
    case "wiki_search":
      executionToolName = "wiki_search";
      break;
    case "wiki_get":
      executionToolName = "wiki_read";
      break;
    case "skill_search":
      executionToolName = "lucy_skill_search";
      break;
    case "skill_get":
      executionToolName = "lucy_skill_read";
      break;
    case "gov_semantic_validate":
      executionToolName = "sl_validate";
      break;
    case "gov_connection_tables_apply":
      executionToolName = "lucy_ops_connection_tables";
      break;
    case "gov_semantic_publish":
      executionToolName = "ops_semantic_publish";
      break;
    case "gov_source_semantic_apply":
      executionToolName = "lucy_ops_source_import";
      break;
    case "gov_concept_get":
      if (args.view === "detail" || typeof args.concept_id === "string") {
        executionToolName = "lucy_ops_concept_show";
      } else if (args.view === "summary") {
        executionToolName = "lucy_ops_concept_summary";
      } else {
        executionToolName = "lucy_ops_concept_list";
      }
      break;
    case "gov_concept_scan":
      executionToolName = "lucy_ops_concept_scan";
      break;
    case "gov_concept_binding_apply":
      executionToolName =
        args.action === "reject"
          ? "lucy_ops_concept_reject"
          : "lucy_ops_concept_set_canonical";
      break;
    case "gov_wiki_content_apply":
      executionToolName = "gov_wiki_content_apply";
      break;
    case "gov_wiki_access_apply":
      executionToolName = "gov_wiki_access_apply";
      break;
    case "gov_schema_manifest_apply":
      executionToolName = "gov_schema_manifest_apply";
      break;
    case "gov_source_semantic_get":
      executionToolName = "gov_source_semantic_get";
      break;
    case "obs_status_get":
      if (args.scope === "publish") {
        executionToolName = "lucy_ops_publish_status";
      } else if (args.scope === "connections") {
        executionToolName = "lucy_ops_connection_status";
      } else {
        executionToolName = "lucy_ops_runtime_status";
      }
      break;
    case "obs_inventory_list":
      executionToolName =
        args.scope === "skill"
          ? "lucy_ops_skill_inventory"
          : "lucy_ops_semantic_inventory";
      break;
    case "obs_wiki_inventory_list":
      executionToolName = "lucy_ops_wiki_inventory";
      break;
    case "obs_diagnose_run":
      executionToolName = "lucy_ops_diagnose";
      break;
    default:
      executionToolName = REGISTRY_BY_CANONICAL.get(canonicalName)?.minLegacyGrant[0] ?? canonicalName;
      break;
  }

  return {
    ok: true,
    canonicalName,
    executionToolName,
    executionArgs,
    isCanonicalInput: true
  };
}

export interface CatalogPageResult<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

export function paginateAndFilterCatalog<T extends Record<string, unknown>>(
  items: readonly T[],
  options: { query?: string; connection_id?: string; limit?: number; offset?: number }
): CatalogPageResult<T> {
  const q = typeof options.query === "string" ? options.query.trim().toLowerCase() : "";
  const conn = typeof options.connection_id === "string" ? options.connection_id.trim().toLowerCase() : "";
  const filtered = items.filter((item) => {
    if (conn) {
      const itemConn = String(item.connectionId ?? item.connection_id ?? item.connection ?? "").toLowerCase();
      if (itemConn !== conn) return false;
    }
    if (q) {
      const haystack = [
        item.sourceName,
        item.source_name,
        item.name,
        item.description,
        item.table,
        item.physicalTable
      ]
        .filter((v) => typeof v === "string")
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
  const limit = Math.max(1, Math.min(200, Math.floor(Number(options.limit) || 50)));
  const offset = Math.max(0, Math.floor(Number(options.offset) || 0));
  const slice = filtered.slice(offset, offset + limit);
  return {
    items: slice,
    total: filtered.length,
    limit,
    offset,
    has_more: offset + slice.length < filtered.length
  };
}
