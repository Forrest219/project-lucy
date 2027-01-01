/**
 * REQ-0378 Batch D — read-only MCP tool-name display projection.
 *
 * This module never carries its own alias dictionary. Every mapping comes from
 * the server-provided `/api/admin/mcp-tools` payload (`tools` + `capabilities`).
 * When that payload is missing or carries no capability metadata, callers fall
 * back to displaying the original raw names unchanged.
 *
 * Hard rules:
 *  - Display-only: nothing here may feed authorization, grants or save payloads.
 *  - Raw config keys are always preserved alongside their canonical display name.
 *  - Non-tool fields (e.g. role IDs stored in `agentSnapshotRoleDraft.tools`)
 *    must never be passed through this module.
 */

import type {
  CapabilityProjection,
  McpToolInfo,
  ToolDisplayProjection,
  ToolSearchMode
} from "./types";

/** REQ-0378 F05 — search modes shared by audit, monitor, playground and reconciliation. */
export const TOOL_SEARCH_MODES: readonly ToolSearchMode[] = ["capability", "request", "record"];

export const TOOL_SEARCH_MODE_LABELS: Record<ToolSearchMode, string> = {
  capability: "按能力",
  request: "按实际请求名",
  record: "按记录值"
};

export function isToolSearchMode(value: unknown): value is ToolSearchMode {
  return (
    typeof value === "string" &&
    (TOOL_SEARCH_MODES as readonly string[]).includes(value)
  );
}

export type ResolvedToolName = {
  capabilityId: string;
  canonicalName: string;
  title?: string;
  domain?: string;
  toolClass?: string;
  legacyAliases: string[];
  allKnownNames: string[];
};

export type ToolNameIndex = {
  /** raw tool/config name → capability entry (canonical name wins collisions). */
  readonly byName: ReadonlyMap<string, ResolvedToolName>;
  /** capabilityId → capability entry. */
  readonly byCapabilityId: ReadonlyMap<string, ResolvedToolName>;
  /** capabilities in server order. */
  readonly orderedCapabilities: readonly ResolvedToolName[];
  readonly mappingVersion: string | null;
  readonly supportedToolModes: readonly ToolSearchMode[];
  /**
   * True when the server provided at least one capability identity. When false
   * the projection is unavailable and every consumer falls back to raw names.
   */
  readonly hasCapabilityMetadata: boolean;
};

export type ToolDisplay = {
  primaryName: string;
  canonicalName: string | null;
  capabilityId: string | null;
  recordedName: string;
  isLegacyAlias: boolean;
  isUnmapped: boolean;
  title?: string;
  domain?: string;
  toolClass?: string;
};

export type ToolCapabilityGroup = {
  /** Stable key: `cap:<capabilityId>` for mapped groups, `unmapped:<raw>` otherwise. */
  key: string;
  capabilityId: string | null;
  primaryName: string;
  canonicalName: string | null;
  title?: string;
  domain?: string;
  toolClass?: string;
  /** Every underlying config key, in first-seen order (deduplicated). */
  recordedKeys: string[];
  /** Number of underlying config entries (raw config item count). */
  configItemCount: number;
  isUnmapped: boolean;
};

export type ToolFilterOption = {
  /** Option value: canonical name for mapped capabilities, raw name for unmapped. */
  value: string;
  label: string;
  capabilityId: string | null;
  recordedKeys: string[];
  configItemCount: number;
  isUnmapped: boolean;
};

/**
 * Build the lookup index strictly from the server payload. No local alias table.
 */
export function buildToolNameIndex(
  tools: readonly McpToolInfo[] = [],
  capabilities?: readonly CapabilityProjection[],
  meta?: {
    mappingVersion?: string | null;
    supportedToolModes?: readonly ToolSearchMode[];
  }
): ToolNameIndex {
  const byName = new Map<string, ResolvedToolName>();
  const byCapabilityId = new Map<string, ResolvedToolName>();
  const orderedCapabilities: ResolvedToolName[] = [];

  const ensureCapability = (input: {
    capabilityId: string;
    canonicalName: string;
    title?: string;
    domain?: string;
    toolClass?: string;
    legacyAliases?: readonly string[];
    allKnownNames?: readonly string[];
  }): ResolvedToolName | null => {
    if (!input.capabilityId || !input.canonicalName) return null;
    let entry = byCapabilityId.get(input.capabilityId);
    if (!entry) {
      entry = {
        capabilityId: input.capabilityId,
        canonicalName: input.canonicalName,
        ...(input.title ? { title: input.title } : {}),
        ...(input.domain ? { domain: input.domain } : {}),
        ...(input.toolClass ? { toolClass: input.toolClass } : {}),
        legacyAliases: [...(input.legacyAliases ?? [])],
        allKnownNames: [...(input.allKnownNames ?? [])]
      };
      byCapabilityId.set(input.capabilityId, entry);
      orderedCapabilities.push(entry);
    } else {
      if (!entry.title && input.title) entry.title = input.title;
      if (!entry.domain && input.domain) entry.domain = input.domain;
      if (!entry.toolClass && input.toolClass) entry.toolClass = input.toolClass;
      for (const alias of input.legacyAliases ?? []) {
        if (!entry.legacyAliases.includes(alias)) entry.legacyAliases.push(alias);
      }
      for (const name of input.allKnownNames ?? []) {
        if (!entry.allKnownNames.includes(name)) entry.allKnownNames.push(name);
      }
    }
    return entry;
  };

  // 1) Authoritative server capability projections.
  const capabilityEntries: Array<{ cap: CapabilityProjection; entry: ResolvedToolName }> = [];
  for (const cap of capabilities ?? []) {
    const entry = ensureCapability({
      capabilityId: cap.capabilityId,
      canonicalName: cap.canonicalName,
      title: cap.title,
      domain: cap.domain,
      toolClass: cap.toolClass,
      legacyAliases: cap.legacyAliases,
      allKnownNames: cap.allKnownNames
    });
    if (entry) capabilityEntries.push({ cap, entry });
  }

  // Canonical names are registered first so an alias can never shadow another
  // capability's canonical name.
  for (const { cap, entry } of capabilityEntries) {
    if (!byName.has(cap.canonicalName)) byName.set(cap.canonicalName, entry);
  }
  for (const { cap, entry } of capabilityEntries) {
    const names = [...(cap.legacyAliases ?? []), ...(cap.allKnownNames ?? [])];
    for (const name of names) {
      if (name && !byName.has(name)) byName.set(name, entry);
    }
  }

  // 2) Tool entries may also carry capability metadata (e.g. when the server
  //    omits the capabilities array, or for config-only names).
  const toolEntries: Array<{ tool: McpToolInfo; entry: ResolvedToolName }> = [];
  for (const tool of tools ?? []) {
    if (!tool || typeof tool.name !== "string" || tool.name.length === 0) continue;
    if (!tool.canonicalName) continue;
    let entry: ResolvedToolName | null = null;
    if (tool.capabilityId) {
      entry = ensureCapability({
        capabilityId: tool.capabilityId,
        canonicalName: tool.canonicalName,
        title: tool.title,
        domain: tool.domain,
        toolClass: tool.toolClass,
        legacyAliases: tool.legacyAliases
      });
    } else {
      entry = byName.get(tool.canonicalName) ?? null;
    }
    if (entry) toolEntries.push({ tool, entry });
  }
  // Canonical names first, then raw names and aliases without overriding.
  for (const { tool, entry } of toolEntries) {
    if (!byName.has(tool.canonicalName!)) byName.set(tool.canonicalName!, entry);
  }
  for (const { tool, entry } of toolEntries) {
    if (!byName.has(tool.name)) byName.set(tool.name, entry);
    for (const alias of tool.legacyAliases ?? []) {
      if (alias && !byName.has(alias)) byName.set(alias, entry);
    }
  }

  return {
    byName,
    byCapabilityId,
    orderedCapabilities,
    mappingVersion: meta?.mappingVersion ?? null,
    supportedToolModes: meta?.supportedToolModes ?? [],
    hasCapabilityMetadata: orderedCapabilities.length > 0
  };
}

/**
 * Project one raw tool/config name into its display form.
 *
 * - Mapped name → canonical name as `primaryName`; `isLegacyAlias` flags raw
 *   spellings that differ from the canonical name.
 * - Unknown name → raw value kept as `primaryName`, `isUnmapped: true`.
 */
export function formatToolDisplay(rawName: string, index: ToolNameIndex): ToolDisplay {
  const recordedName = typeof rawName === "string" ? rawName : "";
  const entry = recordedName.length > 0 ? index.byName.get(recordedName) ?? null : null;
  if (entry) {
    return {
      primaryName: entry.canonicalName,
      canonicalName: entry.canonicalName,
      capabilityId: entry.capabilityId,
      recordedName,
      isLegacyAlias: recordedName !== entry.canonicalName,
      isUnmapped: false,
      ...(entry.title ? { title: entry.title } : {}),
      ...(entry.domain ? { domain: entry.domain } : {}),
      ...(entry.toolClass ? { toolClass: entry.toolClass } : {})
    };
  }
  return {
    primaryName: recordedName,
    canonicalName: null,
    capabilityId: null,
    recordedName,
    isLegacyAlias: false,
    isUnmapped: true
  };
}

/**
 * Deduplicate selected/granted tools by capability for display, preserving
 * every underlying raw config key in `recordedKeys`.
 */
export function groupToolsByCapability(
  toolNames: readonly string[],
  index: ToolNameIndex
): ToolCapabilityGroup[] {
  const groups = new Map<string, ToolCapabilityGroup>();
  for (const raw of toolNames ?? []) {
    const display = formatToolDisplay(raw, index);
    const key = display.capabilityId
      ? `cap:${display.capabilityId}`
      : `unmapped:${raw}`;
    const existing = groups.get(key);
    if (existing) {
      if (!existing.recordedKeys.includes(raw)) {
        existing.recordedKeys.push(raw);
        existing.configItemCount = existing.recordedKeys.length;
      }
      continue;
    }
    groups.set(key, {
      key,
      capabilityId: display.capabilityId,
      primaryName: display.primaryName,
      canonicalName: display.canonicalName,
      ...(display.title ? { title: display.title } : {}),
      ...(display.domain ? { domain: display.domain } : {}),
      ...(display.toolClass ? { toolClass: display.toolClass } : {}),
      recordedKeys: [raw],
      configItemCount: 1,
      isUnmapped: display.isUnmapped
    });
  }
  return [...groups.values()];
}

/**
 * Role list filter predicate: selecting a canonical name matches roles carrying
 * that capability under any legacy alias, and selecting a legacy alias matches
 * roles carrying the canonical name. Unmapped values match exactly.
 */
export function matchesCapabilityFilter(
  roleTools: readonly string[],
  filterValue: string,
  index: ToolNameIndex
): boolean {
  const target = typeof filterValue === "string" ? filterValue.trim() : "";
  if (!target) return true;
  const filterEntry = index.byName.get(target) ?? index.byCapabilityId.get(target) ?? null;
  if (!filterEntry) {
    return roleTools.includes(filterValue) || roleTools.includes(target);
  }
  return roleTools.some((raw) => {
    if (raw === target) return true;
    const display = formatToolDisplay(raw, index);
    return display.capabilityId === filterEntry.capabilityId;
  });
}

/**
 * Plain-text label for one raw tool/config key: `规范名（原键 raw）` when the
 * raw value is a legacy alias, `raw（未映射）` for unknown values, and the raw
 * value verbatim when no projection is available.
 */
export function formatToolNameLabel(rawName: string, index?: ToolNameIndex | null): string {
  if (!index || !index.hasCapabilityMetadata) return rawName;
  const display = formatToolDisplay(rawName, index);
  if (display.isUnmapped) return `${rawName}（未映射）`;
  if (display.isLegacyAlias) return `${display.primaryName}（原键 ${rawName}）`;
  return display.primaryName;
}

/** Origin annotation for a raw tool name, or null when none is needed. */
export function toolOriginLabel(rawName: string, index?: ToolNameIndex | null): string | null {
  if (!index || !index.hasCapabilityMetadata) return null;
  const display = formatToolDisplay(rawName, index);
  if (display.isUnmapped) return "未映射";
  if (display.isLegacyAlias) return `原键 ${rawName}`;
  return null;
}

/** Filter dropdown options: canonical names deduped by capability, unmapped raw kept. */
export function listToolFilterOptions(
  toolNames: readonly string[],
  index: ToolNameIndex
): ToolFilterOption[] {
  const groups = groupToolsByCapability(toolNames, index);
  return groups
    .map((group): ToolFilterOption => {
      const unmapped = group.isUnmapped && index.hasCapabilityMetadata;
      return {
        value: group.primaryName,
        label: unmapped ? `${group.primaryName}（未映射）` : group.primaryName,
        capabilityId: group.capabilityId,
        recordedKeys: group.recordedKeys,
        configItemCount: group.configItemCount,
        isUnmapped: unmapped
      };
    })
    .sort((a, b) => a.value.localeCompare(b.value));
}

/**
 * Render a server `ToolDisplayProjection` (audit/monitor rows) into display
 * text. Evidence boundaries are spelled out; unknown/legacy values are never
 * promoted to "verified".
 */
export function formatToolDisplayProjection(projection: ToolDisplayProjection): string {
  switch (projection.evidenceState) {
    case "non_mcp":
      return `${projection.recordedTool ?? projection.displayName}（非 MCP）`;
    case "protocol":
      return `${projection.displayName}（协议方法）`;
    case "unknown":
      return projection.displayName || "unknown";
    case "unmapped":
      return `${projection.recordedTool ?? projection.displayName}（未映射）`;
    case "verified":
    case "legacy_mapped": {
      const parts: string[] = [projection.displayName];
      if (projection.recordedTool && projection.recordedTool !== projection.displayName) {
        parts.push(`记录值 ${projection.recordedTool}`);
      }
      if (projection.requestedNameKnown) {
        parts.push(`实际请求名 ${projection.requestedName ?? "—"}`);
      } else {
        parts.push("原始请求名未记录");
      }
      if (
        projection.executionName
        && projection.executionName !== projection.requestedName
        && projection.executionName !== projection.displayName
      ) {
        parts.push(`执行名 ${projection.executionName}`);
      }
      return parts.join(" · ");
    }
    default:
      return projection.displayName;
  }
}
