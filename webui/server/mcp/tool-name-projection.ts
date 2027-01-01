/**
 * REQ-0378 Batch A — MCP tool name projection and historical retrieval.
 *
 * Single source of truth derived from `TOOL_REGISTRY` (`./tool-registry.ts`).
 * This module is read-only with respect to authorization: `allKnownNames` is a
 * bounded historical retrieval set for filtering audit/monitor rows and MUST
 * NEVER be used to grant permissions or to rewrite live requests.
 */

import { TOOL_REGISTRY, type ToolDomain, type ToolRegistryClass } from "./tool-registry.js";
import { isMcpProtocolMethod } from "../proxy/usage-classification.js";

export const MCP_TOOL_MAPPING_VERSION = "2027-01-01.v1";

export const SUPPORTED_TOOL_SEARCH_MODES = ["capability", "request", "record"] as const;

export type ToolSearchMode = (typeof SUPPORTED_TOOL_SEARCH_MODES)[number];

export function isValidToolSearchMode(value: unknown): value is ToolSearchMode {
  return (
    typeof value === "string" &&
    (SUPPORTED_TOOL_SEARCH_MODES as readonly string[]).includes(value)
  );
}

export type ToolClass = ToolRegistryClass;

export interface CapabilityRecord {
  readonly capabilityId: string;
  readonly canonicalName: string;
  readonly title: string;
  readonly domain: ToolDomain;
  readonly toolClass: ToolClass;
  readonly legacyAliases: readonly string[];
  /**
   * Bounded historical read-only retrieval set:
   * canonicalName + legacyAliases + minLegacyGrant (deduplicated, order preserved).
   * NEVER used for authorization.
   */
  readonly allKnownNames: readonly string[];
}

// Pre-index canonical names and legacy aliases so `minLegacyGrant` entries that
// belong to another capability (e.g. `lucy_query` in `data_detail_fetch`'s
// `minLegacyGrant`) are NEVER pulled into this capability's retrieval set.
const OWNED_CANONICAL_OR_ALIAS = new Map<string, string>();
const GRANT_OWNERS = new Map<string, Set<string>>();

for (const entry of TOOL_REGISTRY) {
  OWNED_CANONICAL_OR_ALIAS.set(entry.canonicalName, entry.capabilityId);
  for (const aliasSpec of entry.legacyAliases) {
    if (!OWNED_CANONICAL_OR_ALIAS.has(aliasSpec.alias)) {
      OWNED_CANONICAL_OR_ALIAS.set(aliasSpec.alias, entry.capabilityId);
    }
  }
  for (const grant of entry.minLegacyGrant) {
    const owners = GRANT_OWNERS.get(grant) ?? new Set<string>();
    owners.add(entry.capabilityId);
    GRANT_OWNERS.set(grant, owners);
  }
}

const CAPABILITY_RECORDS: readonly CapabilityRecord[] = TOOL_REGISTRY.map((entry) => {
  const legacyAliases = entry.legacyAliases.map((aliasSpec) => aliasSpec.alias);
  const exclusiveGrants = entry.minLegacyGrant.filter((grant) => {
    const primaryOwner = OWNED_CANONICAL_OR_ALIAS.get(grant);
    if (primaryOwner && primaryOwner !== entry.capabilityId) return false;
    const owners = GRANT_OWNERS.get(grant);
    return !owners || owners.size === 1;
  });
  const allKnownNames = [
    ...new Set<string>([
      entry.canonicalName,
      ...legacyAliases,
      ...exclusiveGrants
    ])
  ];
  return {
    capabilityId: entry.capabilityId,
    canonicalName: entry.canonicalName,
    title: entry.title,
    domain: entry.domain,
    toolClass: entry.toolClass,
    legacyAliases,
    allKnownNames
  };
});

const BY_CAPABILITY_ID = new Map<string, CapabilityRecord>();
const BY_CANONICAL_NAME = new Map<string, CapabilityRecord>();
const BY_LEGACY_ALIAS = new Map<string, CapabilityRecord>();
const MIN_LEGACY_GRANT_CANDIDATES = new Map<string, CapabilityRecord[]>();

for (const record of CAPABILITY_RECORDS) {
  BY_CAPABILITY_ID.set(record.capabilityId, record);
  BY_CANONICAL_NAME.set(record.canonicalName, record);
  for (const alias of record.legacyAliases) {
    if (!BY_LEGACY_ALIAS.has(alias)) {
      BY_LEGACY_ALIAS.set(alias, record);
    }
  }
}

// `minLegacyGrant` is a grant list, not an alias table: some grants (e.g.
// `lucy_query` for `data_detail_fetch`) are also another capability's alias.
// Only a unique grant-only match resolves; ambiguity stays unmapped.
for (const entry of TOOL_REGISTRY) {
  const record = BY_CAPABILITY_ID.get(entry.capabilityId);
  if (!record) continue;
  for (const grant of entry.minLegacyGrant) {
    const existing = MIN_LEGACY_GRANT_CANDIDATES.get(grant);
    if (existing) {
      if (!existing.includes(record)) existing.push(record);
    } else {
      MIN_LEGACY_GRANT_CANDIDATES.set(grant, [record]);
    }
  }
}

function resolveByMinLegacyGrant(name: string): CapabilityRecord | null {
  const candidates = MIN_LEGACY_GRANT_CANDIDATES.get(name);
  if (!candidates || candidates.length !== 1) return null;
  return candidates[0] ?? null;
}

/**
 * Exact-match capability resolution.
 *
 * Accepts `canonicalName`, any `legacyAlias` (including `callOnly`), any
 * `minLegacyGrant` (only when unique), or `capabilityId`. No fuzzy/prefix
 * matching and no stripping of `mcp__<server>__` client prefixes.
 */
export function resolveCapabilityRecord(name: string): CapabilityRecord | null {
  if (typeof name !== "string" || name.length === 0) return null;
  return (
    BY_CAPABILITY_ID.get(name) ??
    BY_CANONICAL_NAME.get(name) ??
    BY_LEGACY_ALIAS.get(name) ??
    resolveByMinLegacyGrant(name)
  );
}

export function getCapabilityRecordById(capabilityId: string): CapabilityRecord | null {
  if (typeof capabilityId !== "string" || capabilityId.length === 0) return null;
  return BY_CAPABILITY_ID.get(capabilityId) ?? null;
}

export function getHistoricalNamesForCapability(capabilityId: string): readonly string[] {
  return getCapabilityRecordById(capabilityId)?.allKnownNames ?? [];
}

/**
 * F03 — same-database channel attribution.
 *
 * When `channel` is present it is authoritative (`channel === "mcp"`). Legacy
 * schemas without `channel` fall back to `endpoint_id`: NULL, empty or
 * `mcp-http` is MCP.
 */
export function isMcpAuditChannel(row: {
  channel?: string | null;
  endpoint_id?: string | null;
}): boolean {
  if (row.channel != null && row.channel !== "") {
    return row.channel === "mcp";
  }
  return row.endpoint_id == null || row.endpoint_id === "" || row.endpoint_id === "mcp-http";
}

export interface ResolvedToolSearchFilter {
  readonly mode: ToolSearchMode;
  readonly input: string;
  readonly mapped: boolean;
  readonly capabilityId: string | null;
  readonly canonicalName: string | null;
  /** Bounded list of tool column values for historical match (capability mode only when mapped; [input] when unmapped/record). */
  readonly matchToolValues: readonly string[];
  readonly fallbackToRecordWithinMcp: boolean;
  readonly mappingVersion: string;
}

export function resolveToolSearchFilter(
  input: string,
  mode: ToolSearchMode
): ResolvedToolSearchFilter {
  const trimmed = typeof input === "string" ? input.trim() : "";

  if (mode === "capability") {
    const record = resolveCapabilityRecord(trimmed);
    if (record) {
      return {
        mode,
        input: trimmed,
        mapped: true,
        capabilityId: record.capabilityId,
        canonicalName: record.canonicalName,
        matchToolValues: record.allKnownNames,
        fallbackToRecordWithinMcp: false,
        mappingVersion: MCP_TOOL_MAPPING_VERSION
      };
    }
    return {
      mode,
      input: trimmed,
      mapped: false,
      capabilityId: null,
      canonicalName: null,
      matchToolValues: [trimmed],
      fallbackToRecordWithinMcp: true,
      mappingVersion: MCP_TOOL_MAPPING_VERSION
    };
  }

  // `request` and `record` filter strictly on their own single field; the
  // capability lookup is metadata echo only.
  const record = resolveCapabilityRecord(trimmed);
  return {
    mode,
    input: trimmed,
    mapped: record !== null,
    capabilityId: record?.capabilityId ?? null,
    canonicalName: record?.canonicalName ?? null,
    matchToolValues: [trimmed],
    fallbackToRecordWithinMcp: false,
    mappingVersion: MCP_TOOL_MAPPING_VERSION
  };
}

const MAX_MCP_TOOL_NAME_LENGTH = 128;
// eslint-disable-next-line no-control-regex
const ASCII_CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

function sanitizeMcpToolName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const sanitized = raw.replace(ASCII_CONTROL_CHARS, "").trim();
  if (sanitized.length === 0) return null;
  return sanitized.slice(0, MAX_MCP_TOOL_NAME_LENGTH);
}

export interface McpToolCapture {
  readonly mcpRequestedName: string | null;
  readonly mcpCapabilityId: string | null;
  readonly mcpMappingVersion: string | null;
  readonly mcpExecutionName: string | null;
}

/**
 * F04 — capture MCP request evidence BEFORE any alias conversion, metric
 * legacy rewrite, catalog dispatch or generic translation. The requested name
 * is preserved verbatim (sanitized only); never strip `mcp__` prefixes or
 * rewrite aliases here.
 */
export function captureMcpToolEvidence(args: {
  rawRequestedName: unknown;
  executionToolName?: string | null;
  dispatched: boolean;
}): McpToolCapture {
  const requestedName = sanitizeMcpToolName(args.rawRequestedName);
  if (requestedName === null || isMcpProtocolMethod(requestedName)) {
    return {
      mcpRequestedName: null,
      mcpCapabilityId: null,
      mcpMappingVersion: null,
      mcpExecutionName: null
    };
  }

  const record = resolveCapabilityRecord(requestedName);
  const executionRaw =
    args.dispatched === true && typeof args.executionToolName === "string"
      ? args.executionToolName.trim()
      : "";
  const mcpExecutionName = executionRaw.length > 0 ? executionRaw : null;

  return {
    mcpRequestedName: requestedName,
    mcpCapabilityId: record ? record.capabilityId : null,
    mcpMappingVersion: record ? MCP_TOOL_MAPPING_VERSION : null,
    mcpExecutionName
  };
}

export interface AuditToolDisplayProjection {
  readonly isMcpTool: boolean;
  readonly displayName: string;
  readonly canonicalName: string | null;
  readonly capabilityId: string | null;
  readonly recordedTool: string | null;
  readonly requestedName: string | null;
  readonly requestedNameKnown: boolean;
  readonly executionName: string | null;
  readonly mappingVersion: string | null;
  readonly evidenceState: "verified" | "legacy_mapped" | "unmapped" | "protocol" | "non_mcp" | "unknown";
}

function nonEmptyTrimmed(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Server-side read projection for audit/monitor rows (F04 display contract).
 *
 * Never infers `requestedNameKnown` from the recorded tool value, even when
 * the recorded value happens to equal the canonical name.
 */
export function projectAuditToolDisplay(row: {
  tool?: string | null;
  mcp_requested_name?: string | null;
  mcp_capability_id?: string | null;
  mcp_mapping_version?: string | null;
  mcp_execution_name?: string | null;
  endpoint_id?: string | null;
  channel?: string | null;
}): AuditToolDisplayProjection {
  const recordedTool =
    typeof row.tool === "string" && row.tool.trim().length > 0 ? row.tool : null;

  if (!isMcpAuditChannel(row)) {
    return {
      isMcpTool: false,
      displayName: recordedTool ?? "unknown",
      canonicalName: null,
      capabilityId: null,
      recordedTool,
      requestedName: null,
      requestedNameKnown: false,
      executionName: null,
      mappingVersion: null,
      evidenceState: "non_mcp"
    };
  }

  if (recordedTool === null) {
    return {
      isMcpTool: false,
      displayName: "unknown",
      canonicalName: null,
      capabilityId: null,
      recordedTool: null,
      requestedName: null,
      requestedNameKnown: false,
      executionName: null,
      mappingVersion: null,
      evidenceState: "unknown"
    };
  }

  if (isMcpProtocolMethod(recordedTool)) {
    return {
      isMcpTool: false,
      displayName: recordedTool,
      canonicalName: null,
      capabilityId: null,
      recordedTool,
      requestedName: null,
      requestedNameKnown: false,
      executionName: null,
      mappingVersion: null,
      evidenceState: "protocol"
    };
  }

  const requestedName = nonEmptyTrimmed(row.mcp_requested_name);
  const requestedNameKnown = requestedName !== null;
  const executionName = nonEmptyTrimmed(row.mcp_execution_name);
  const mappingVersion = nonEmptyTrimmed(row.mcp_mapping_version);

  const storedCapability =
    typeof row.mcp_capability_id === "string"
      ? getCapabilityRecordById(row.mcp_capability_id)
      : null;
  const record = storedCapability ?? resolveCapabilityRecord(recordedTool);

  if (record) {
    return {
      isMcpTool: true,
      displayName: record.canonicalName,
      canonicalName: record.canonicalName,
      capabilityId: record.capabilityId,
      recordedTool,
      requestedName,
      requestedNameKnown,
      executionName,
      mappingVersion,
      evidenceState: requestedNameKnown ? "verified" : "legacy_mapped"
    };
  }

  return {
    isMcpTool: true,
    displayName: recordedTool,
    canonicalName: null,
    capabilityId: null,
    recordedTool,
    requestedName,
    requestedNameKnown,
    executionName,
    mappingVersion,
    evidenceState: "unmapped"
  };
}

/** All registry capabilities in registry order, for admin APIs and UI. */
export function listCanonicalCapabilityProjections(): readonly CapabilityRecord[] {
  return CAPABILITY_RECORDS;
}
