/**
 * REQ-0378 Batch C — shared MCP tool filter SQL and in-memory matcher.
 *
 * Every audit / trace / export / reconciliation read path derives its tool
 * predicate from this module so the three search modes (`capability`,
 * `request`, `record`) mean the same thing everywhere. All values are bound
 * parameters; capability history is a bounded retrieval set and NEVER an
 * authorization source.
 */
import type Database from "better-sqlite3";
import {
  MCP_TOOL_MAPPING_VERSION,
  SUPPORTED_TOOL_SEARCH_MODES,
  isMcpAuditChannel,
  isValidToolSearchMode,
  resolveToolSearchFilter,
  type ResolvedToolSearchFilter,
  type ToolSearchMode
} from "../mcp/tool-name-projection.js";
import {
  isMcpProtocolMethod,
  protocolConditionSql
} from "../proxy/usage-classification.js";

export interface AccessLogToolColumns {
  hasMcpRequested: boolean;
  hasMcpCapability: boolean;
  hasEndpoint: boolean;
  hasChannel: boolean;
}

export const EMPTY_ACCESS_LOG_TOOL_COLUMNS: AccessLogToolColumns = Object.freeze({
  hasMcpRequested: false,
  hasMcpCapability: false,
  hasEndpoint: false,
  hasChannel: false
});

/** Fast `PRAGMA table_info(access_log)` probe; safe on legacy/minimal DBs. */
export function detectAccessLogToolColumns(db: Database.Database): AccessLogToolColumns {
  let names: Set<string>;
  try {
    const rows = db.prepare("PRAGMA table_info(access_log)").all() as Array<{ name?: unknown }>;
    names = new Set(rows.map((row) => String(row.name ?? "")));
  } catch {
    return { ...EMPTY_ACCESS_LOG_TOOL_COLUMNS };
  }
  return {
    hasMcpRequested: names.has("mcp_requested_name"),
    hasMcpCapability: names.has("mcp_capability_id"),
    hasEndpoint: names.has("endpoint_id"),
    hasChannel: names.has("channel")
  };
}

export const TOOL_CHANNEL_SCOPES = ["mcp", "all"] as const;
export type ToolChannelScope = (typeof TOOL_CHANNEL_SCOPES)[number];

export function isValidToolChannelScope(value: unknown): value is ToolChannelScope {
  return typeof value === "string" && (TOOL_CHANNEL_SCOPES as readonly string[]).includes(value);
}

export type ToolModeQueryErrorReason =
  | "duplicate_tool"
  | "duplicate_tool_mode"
  | "duplicate_channel"
  | "tool_mode_without_tool"
  | "invalid_tool_mode"
  | "invalid_channel"
  | "channel_conflict"
  | "tool_mode_auth_failures_conflict";

export type ParsedToolModeQuery =
  | {
      ok: true;
      active: false;
      channel: ToolChannelScope | null;
      channelScope: ToolChannelScope | null;
    }
  | {
      ok: true;
      active: true;
      explicitMode: boolean;
      mode: ToolSearchMode;
      input: string;
      resolved: ResolvedToolSearchFilter;
      /** Explicit valid `channel` query value, or null when omitted. */
      channel: ToolChannelScope | null;
      /** Effective channel scope echoed to clients. */
      channelScope: ToolChannelScope;
    }
  | { ok: false; reason: ToolModeQueryErrorReason };

function readSingleQueryValue(
  raw: unknown,
  duplicateReason: ToolModeQueryErrorReason
): { ok: true; value: string; rawValue: string } | { ok: false; reason: ToolModeQueryErrorReason } {
  if (raw === undefined || raw === null) return { ok: true, value: "", rawValue: "" };
  if (Array.isArray(raw)) {
    if (raw.length === 0) return { ok: true, value: "", rawValue: "" };
    if (raw.length > 1) return { ok: false, reason: duplicateReason };
    const only = raw[0];
    const str = only == null || typeof only === "object" ? "" : String(only);
    return { ok: true, value: str.trim(), rawValue: str };
  }
  if (typeof raw === "object") return { ok: true, value: "", rawValue: "" };
  const str = String(raw);
  return { ok: true, value: str.trim(), rawValue: str };
}

function includeAuthFailuresForced(raw: unknown): boolean {
  if (raw === "1" || raw === "true" || raw === 1 || raw === true) return true;
  if (Array.isArray(raw)) {
    return raw.some((value) => value === "1" || value === "true" || value === 1 || value === true);
  }
  return false;
}

/**
 * Parse and validate `tool` / `toolMode` / `includeAuthFailures` query params.
 *
 * - duplicate/conflicting repeated params are rejected (never silently drop a condition);
 * - `toolMode` without `tool` is rejected;
 * - omitted `toolMode` keeps the legacy exact `record` semantics (including
 *   whitespace-only non-empty `tool`, per REQ-0391 SC-01);
 * - explicit tool modes conflict with `includeAuthFailures=1|true` (R2-04).
 */
export function parseToolModeQuery(
  rawTool: unknown,
  rawToolMode: unknown,
  rawIncludeAuthFailures?: unknown,
  rawChannel?: unknown
): ParsedToolModeQuery {
  const toolValue = readSingleQueryValue(rawTool, "duplicate_tool");
  if (!toolValue.ok) return toolValue;
  const modeValue = readSingleQueryValue(rawToolMode, "duplicate_tool_mode");
  if (!modeValue.ok) return modeValue;
  const channelValue = readSingleQueryValue(rawChannel, "duplicate_channel");
  if (!channelValue.ok) return channelValue;

  const rawChannelText = channelValue.value;
  const channelInvalid = rawChannelText.length > 0 && !isValidToolChannelScope(rawChannelText);
  const explicitChannel: ToolChannelScope | null = rawChannelText.length === 0
    ? null
    : isValidToolChannelScope(rawChannelText)
      ? rawChannelText
      : null;

  const input = toolValue.value;
  if (!input) {
    if (modeValue.value) return { ok: false, reason: "tool_mode_without_tool" };
    if (channelInvalid) return { ok: false, reason: "invalid_channel" };
    // REQ-0391 SC-01: legacy `?tool=%20%20` (non-empty raw string, no explicit
    // toolMode) must still filter `tool = '  '` (0 rows) rather than silently
    // dropping the filter.
    if (toolValue.rawValue.length > 0) {
      return {
        ok: true,
        active: true,
        explicitMode: false,
        mode: "record",
        input: toolValue.rawValue,
        resolved: {
          mode: "record",
          input: toolValue.rawValue,
          mapped: false,
          capabilityId: null,
          canonicalName: null,
          matchToolValues: [toolValue.rawValue],
          fallbackToRecordWithinMcp: false,
          mappingVersion: MCP_TOOL_MAPPING_VERSION
        },
        channel: explicitChannel,
        channelScope: explicitChannel ?? "all"
      };
    }
    return {
      ok: true,
      active: false,
      channel: explicitChannel,
      channelScope: explicitChannel
    };
  }

  if (!modeValue.value) {
    if (channelInvalid) return { ok: false, reason: "invalid_channel" };
    return {
      ok: true,
      active: true,
      explicitMode: false,
      mode: "record",
      input,
      resolved: resolveToolSearchFilter(input, "record"),
      channel: explicitChannel,
      channelScope: explicitChannel ?? "all"
    };
  }

  if (!isValidToolSearchMode(modeValue.value)) {
    return { ok: false, reason: "invalid_tool_mode" };
  }
  if (channelInvalid) return { ok: false, reason: "invalid_channel" };
  const mode = modeValue.value;
  if (mode !== "record" && explicitChannel === "all") {
    return { ok: false, reason: "channel_conflict" };
  }
  if (includeAuthFailuresForced(rawIncludeAuthFailures)) {
    return { ok: false, reason: "tool_mode_auth_failures_conflict" };
  }
  return {
    ok: true,
    active: true,
    explicitMode: true,
    mode,
    input,
    resolved: resolveToolSearchFilter(input, mode),
    channel: explicitChannel,
    channelScope: explicitChannel ?? (mode === "record" ? "all" : "mcp")
  };
}

/**
 * F03 same-database channel attribution. Uses `channel` when present
 * (authoritative), otherwise the legacy `endpoint_id` fallback. Legacy schemas
 * lacking both columns keep the original unfiltered scope (`1=1`).
 */
export function buildMcpChannelSql(
  alias: string,
  cols: { hasChannel: boolean; hasEndpoint: boolean }
): string {
  const q = alias && alias.length > 0 ? `${alias}.` : "";
  if (cols.hasChannel) {
    if (cols.hasEndpoint) {
      return `COALESCE(${q}channel, CASE WHEN ${q}endpoint_id IS NULL OR ${q}endpoint_id = '' OR ${q}endpoint_id = 'mcp-http' THEN 'mcp' ELSE ${q}endpoint_id END) = 'mcp'`;
    }
    return `COALESCE(${q}channel, 'mcp') = 'mcp'`;
  }
  if (cols.hasEndpoint) {
    return `(${q}endpoint_id IS NULL OR ${q}endpoint_id = '' OR ${q}endpoint_id = 'mcp-http')`;
  }
  return "1=1";
}

export interface ToolFilterSql {
  conditions: string[];
  params: Record<string, unknown>;
}

/**
 * Parameterized SQL predicate for one resolved tool search filter.
 *
 * - `capability`: MCP tool rows only (protocol methods excluded). A mapped
 *   input matches trusted stable identity first, then historical tool values
 *   only when the identity column is missing. Unmapped input falls back to an
 *   MCP-scoped exact `tool` match (no fuzzy/prefix expansion).
 * - `request`: MCP tool rows only, strict non-null `mcp_requested_name`
 *   equality; legacy DB without the column returns zero rows (`1 = 0`).
 * - `record`: strict `tool` equality with the original channel/protocol scope
 *   preserved (legacy semantics unchanged).
 */
export function buildToolFilterSql(args: {
  alias?: string;
  resolved: ResolvedToolSearchFilter;
  cols: AccessLogToolColumns;
  paramPrefix?: string;
}): ToolFilterSql {
  const { resolved, cols } = args;
  const alias = args.alias && args.alias.length > 0 ? args.alias : "access_log";
  const q = `${alias}.`;
  const prefix = args.paramPrefix && args.paramPrefix.length > 0 ? args.paramPrefix : "toolF";
  const conditions: string[] = [];
  const params: Record<string, unknown> = {};

  if (resolved.mode === "record") {
    const key = `${prefix}RecTool`;
    conditions.push(`${q}tool = @${key}`);
    params[key] = resolved.input;
    return { conditions, params };
  }

  conditions.push(buildMcpChannelSql(alias, cols));
  conditions.push(`NOT (${protocolConditionSql(alias).sql})`);

  if (resolved.mode === "request") {
    if (!cols.hasMcpRequested) {
      conditions.push("1 = 0");
      return { conditions, params };
    }
    const key = `${prefix}ReqTool`;
    conditions.push(`${q}mcp_requested_name = @${key}`);
    params[key] = resolved.input;
    return { conditions, params };
  }

  if (resolved.mapped) {
    const values = resolved.matchToolValues;
    if (values.length === 0 || resolved.capabilityId === null) {
      conditions.push("1 = 0");
      return { conditions, params };
    }
    const placeholders = values.map((value, index) => {
      const key = `${prefix}Tool${index}`;
      params[key] = value;
      return `@${key}`;
    });
    if (cols.hasMcpCapability) {
      const capKey = `${prefix}CapId`;
      params[capKey] = resolved.capabilityId;
      conditions.push(
        `(${q}mcp_capability_id = @${capKey} OR (${q}mcp_capability_id IS NULL AND ${q}tool IN (${placeholders.join(", ")})))`
      );
    } else {
      conditions.push(`${q}tool IN (${placeholders.join(", ")})`);
    }
    return { conditions, params };
  }

  const key = `${prefix}Tool0`;
  params[key] = resolved.input;
  conditions.push(`${q}tool = @${key}`);
  return { conditions, params };
}

function isProtocolToolValue(tool: unknown): boolean {
  return typeof tool === "string" && (isMcpProtocolMethod(tool) || tool === "GET");
}

/**
 * In-memory mirror of `buildToolFilterSql` (used by JS post-filtering for
 * trace turns/calls). Keep the branch order and channel/protocol rules in sync
 * with the SQL builder above.
 */
export function matchesToolFilterInMemory(
  row: {
    tool?: string | null;
    mcp_requested_name?: string | null;
    mcp_capability_id?: string | null;
    endpoint_id?: string | null;
    channel?: string | null;
  },
  resolved: ResolvedToolSearchFilter
): boolean {
  const tool = typeof row.tool === "string" ? row.tool : null;
  if (resolved.mode === "record") return tool === resolved.input;
  if (!isMcpAuditChannel(row)) return false;
  if (isProtocolToolValue(tool)) return false;
  if (resolved.mode === "request") {
    return (
      typeof row.mcp_requested_name === "string" &&
      row.mcp_requested_name.length > 0 &&
      row.mcp_requested_name === resolved.input
    );
  }
  if (resolved.mapped) {
    const capabilityId = row.mcp_capability_id;
    if (capabilityId != null) return capabilityId === resolved.capabilityId;
    return tool !== null && resolved.matchToolValues.includes(tool);
  }
  return tool === resolved.input;
}

export interface ToolQueryMeta {
  explicitMode: boolean;
  mode: ToolSearchMode | null;
  input: string | null;
  mapped: boolean;
  capabilityId: string | null;
  canonicalName: string | null;
  fallbackToRecordWithinMcp: boolean;
  mappingVersion: string;
  channelScope: "mcp" | "all" | null;
  supportedToolModes: ToolSearchMode[];
}

export function buildToolQueryMeta(
  resolved: ResolvedToolSearchFilter | null,
  explicitMode: boolean,
  channel?: ToolChannelScope | string | null
): ToolQueryMeta {
  const explicitChannel = isValidToolChannelScope(channel) ? channel : null;
  const mode = resolved?.mode ?? null;
  const channelScope: ToolChannelScope | null =
    explicitChannel ?? (mode === null ? null : mode === "record" ? "all" : "mcp");
  return {
    explicitMode: explicitMode === true && resolved !== null,
    mode,
    input: resolved?.input ?? null,
    mapped: resolved?.mapped ?? false,
    capabilityId: resolved?.capabilityId ?? null,
    canonicalName: resolved?.canonicalName ?? null,
    fallbackToRecordWithinMcp: resolved?.fallbackToRecordWithinMcp ?? false,
    mappingVersion: MCP_TOOL_MAPPING_VERSION,
    channelScope,
    supportedToolModes: [...SUPPORTED_TOOL_SEARCH_MODES]
  };
}
