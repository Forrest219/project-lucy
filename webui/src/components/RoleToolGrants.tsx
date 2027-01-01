import { useMemo } from "react";
import type { CapabilityProjection, McpToolInfo } from "../lib/types";
import {
  ABSOLUTE_DENY_TOOL_NAMES,
  BUSINESS_QA_PRESET,
  isControlPlaneCandidate,
  READONLY_QA_PRESET,
  matchingPresetName,
  stampPreset,
} from "../lib/rolePermissionDraft";
import {
  buildToolNameIndex,
  formatToolDisplay,
  groupToolsByCapability,
} from "../lib/mcpToolNames";

// ─── Group definitions (spec WO-202609-23 §5 T4) ──────────────────────────
//
// Fallback placement only: when the server capability projection is present,
// `toolClass` from `/api/admin/mcp-tools` decides the domain group. The name
// lists below are never used as an alias table — they only keep the legacy
// grouping when older servers omit capability metadata.

/** 查数与解释 (DataPlane). sl_validate 旁标「建模能力」。 */
const DATA_PLANE_TOOL_NAMES: readonly string[] = [
  "lucy_query",
  "lucy_fetch_detail",
  "lucy_read_source",
  "lucy_explain_query",
  "lucy_freshness",
  "entity_details",
  "sl_validate",
  "data_query_run",
  "data_detail_fetch",
  "data_query_explain",
  "data_template_run",
  "data_schema_get",
];

/** 目录与知识 (Meta). 续查与 begin 同组；Skill 工具若存在也归此组。 */
const META_TOOL_NAMES: readonly string[] = [
  "lucy_catalog",
  "lucy_begin_question",
  "lucy_continue_question",
  "wiki_search",
  "wiki_read",
  "dictionary_search",
  "discover_data",
  "connection_list",
  "kx_catalog",
  "lucy_skill_search",
  "lucy_skill_read",
  "lucy_certified_route",
  "lucy_report_template",
  "data_catalog_list",
  "data_session_begin",
  "data_session_continue",
  "data_handoff_prepare",
  "metric_search",
  "metric_get",
  "wiki_get",
  "skill_search",
  "skill_get",
];

const DATA_PLANE_SET = new Set<string>(DATA_PLANE_TOOL_NAMES);
const META_SET = new Set<string>(META_TOOL_NAMES);
const DENY_SET = new Set<string>(ABSOLUTE_DENY_TOOL_NAMES);

type DomainGroupKey = "dataPlane" | "meta" | "other";

const DOMAIN_GROUPS: ReadonlyArray<{ key: DomainGroupKey; label: string }> = [
  { key: "dataPlane", label: "查数与解释" },
  { key: "meta", label: "目录与知识" },
  { key: "other", label: "其他" },
];

type CandidateGroup = {
  key: string;
  capabilityId: string | null;
  primaryName: string;
  canonicalName: string | null;
  title?: string;
  domain?: string;
  toolClass?: string;
  isUnmapped: boolean;
  items: McpToolInfo[];
  recordedKeys: string[];
  configItemCount: number;
};

function classifyCandidateGroup(group: CandidateGroup): DomainGroupKey {
  if (group.toolClass === "DataPlane") return "dataPlane";
  if (group.toolClass === "Meta") return "meta";
  if (group.toolClass === "ControlPlane") return "other";
  const names = [group.primaryName, group.canonicalName, ...group.recordedKeys].filter(
    (name): name is string => Boolean(name)
  );
  if (names.some((name) => DATA_PLANE_SET.has(name))) return "dataPlane";
  if (names.some((name) => META_SET.has(name))) return "meta";
  if (group.domain === "context") return "meta";
  return "other";
}

function groupTestId(group: CandidateGroup): string {
  return group.capabilityId
    ? `tool-capability-group-${group.capabilityId}`
    : `tool-capability-group-unmapped-${group.recordedKeys[0] ?? group.primaryName}`;
}

function ConfigKeyAnnotations({ group }: { group: CandidateGroup }) {
  const aliasKeys = group.recordedKeys.filter((key) => key !== group.primaryName);
  return (
    <>
      {group.configItemCount > 1 ? (
        <span className="notranslate ml-1.5 text-[11px] text-fg-muted" translate="no">
          {`共 ${group.configItemCount} 个配置项`}
        </span>
      ) : null}
      {aliasKeys.length > 0 ? (
        <span className="notranslate ml-1.5 font-mono text-[11px] text-fg-muted" translate="no">
          {`（原键 ${aliasKeys.join("、")}）`}
        </span>
      ) : null}
      {group.isUnmapped ? (
        <span
          className="notranslate ml-1.5 text-[11px] text-fg-muted"
          translate="no"
          data-testid={`tool-unmapped-${group.recordedKeys[0] ?? group.primaryName}`}
        >
          未映射
        </span>
      ) : null}
    </>
  );
}

// ─── Props ──────────────────────────────────────────────────────────────────

export interface RoleToolGrantsProps {
  /** Tool candidates from /api/admin/mcp-tools. */
  candidates: McpToolInfo[];
  /** Server capability projection from the same /api/admin/mcp-tools response. */
  capabilities?: CapabilityProjection[];
  mappingVersion?: string | null;
  /** Candidates request still in flight (REQ-0151: mcp-tools deferred to this tab). */
  candidatesLoading?: boolean;
  /** Currently selected tool names. Always original config keys (SC-06). */
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}

// ─── Component ──────────────────────────────────────────────────────────────

export function RoleToolGrants({
  candidates,
  capabilities,
  mappingVersion,
  candidatesLoading = false,
  value,
  onChange,
  disabled = false,
}: RoleToolGrantsProps) {
  const index = useMemo(
    () =>
      buildToolNameIndex(candidates ?? [], capabilities, {
        mappingVersion: mappingVersion ?? null
      }),
    [candidates, capabilities, mappingVersion]
  );
  const hasProjection = index.hasCapabilityMetadata;

  // Exclude globalDenied + AbsoluteDeny from renderable candidates
  const grantableCandidates = useMemo(
    () => (candidates ?? []).filter((t) => !t.globalDenied && !DENY_SET.has(t.name) && !isControlPlaneCandidate(t)),
    [candidates]
  );

  const grantableNameSet = useMemo(
    () => new Set(grantableCandidates.map((t) => t.name)),
    [grantableCandidates]
  );

  // Group renderable candidates by capability (display only; raw keys stay the
  // selection unit and are never rewritten).
  const candidateGroups = useMemo(() => {
    const groups: CandidateGroup[] = [];
    const byKey = new Map<string, CandidateGroup>();
    for (const tool of grantableCandidates) {
      const display = formatToolDisplay(tool.name, index);
      const key = display.capabilityId ? `cap:${display.capabilityId}` : `raw:${tool.name}`;
      let group = byKey.get(key);
      if (!group) {
        const capability = display.capabilityId
          ? index.byCapabilityId.get(display.capabilityId)
          : undefined;
        group = {
          key,
          capabilityId: display.capabilityId,
          primaryName: display.primaryName,
          canonicalName: display.canonicalName,
          title: capability?.title ?? tool.title,
          domain: capability?.domain ?? tool.domain,
          toolClass: capability?.toolClass ?? tool.toolClass,
          isUnmapped: display.isUnmapped,
          items: [],
          recordedKeys: [],
          configItemCount: 0
        };
        byKey.set(key, group);
        groups.push(group);
      }
      if (!group.recordedKeys.includes(tool.name)) group.recordedKeys.push(tool.name);
      group.configItemCount = group.recordedKeys.length;
      group.items.push(tool);
    }
    // A single-item group whose only raw key is the canonical name needs no
    // "unmapped" label; the index already decided `display.isUnmapped`.
    return groups;
  }, [grantableCandidates, index]);

  const groupedByDomain = useMemo(() => {
    const buckets: Record<DomainGroupKey, CandidateGroup[]> = {
      dataPlane: [],
      meta: [],
      other: []
    };
    for (const group of candidateGroups) {
      buckets[classifyCandidateGroup(group)].push(group);
    }
    return buckets;
  }, [candidateGroups]);

  const allGrantableSelected = grantableCandidates.length > 0
    && grantableCandidates.every((tool) => value.includes(tool.name));

  // Count selected grantable raw config entries (never display-group counts).
  const selectedGrantable = useMemo(
    () => value.filter((n) => grantableNameSet.has(n)),
    [value, grantableNameSet]
  );
  const selectedGrantableCount = selectedGrantable.length;
  const selectedCapabilityGroups = useMemo(
    () => groupToolsByCapability(selectedGrantable, index),
    [selectedGrantable, index]
  );
  const selectedMappedCapabilityCount = selectedCapabilityGroups.filter(
    (group) => group.capabilityId !== null
  ).length;
  const selectedUnmappedCount = selectedCapabilityGroups.filter(
    (group) => group.capabilityId === null
  ).length;

  const selectedDisplayGroups = useMemo(
    () => groupToolsByCapability(value, index),
    [value, index]
  );

  const presetMatch = useMemo(() => matchingPresetName(value), [value]);

  function handlePreset(preset: readonly string[]) {
    if (disabled || candidatesLoading) return;
    onChange(stampPreset(value, preset));
  }

  function selectAll() {
    if (disabled || candidatesLoading || allGrantableSelected) return;
    const names = grantableCandidates.map((tool) => tool.name);
    const extras = value.filter((name) => !grantableNameSet.has(name) && !DENY_SET.has(name));
    onChange([...names, ...extras]);
  }

  function toggleTool(name: string, checked: boolean) {
    if (disabled) return;
    if (checked) {
      onChange(value.includes(name) ? value : [...value, name]);
    } else {
      onChange(value.filter((n) => n !== name));
    }
  }

  function renderSingleGroup(group: CandidateGroup) {
    const tool = group.items[0]!;
    const display = formatToolDisplay(tool.name, index);
    const selected = value.includes(tool.name);
    return (
      <label
        key={group.key}
        className="flex items-center gap-2 text-sm"
        data-testid={groupTestId(group)}
        data-capability-id={group.capabilityId ?? undefined}
        data-config-keys={group.recordedKeys.join(",")}
        data-selection-state={selected ? "all" : "none"}
        data-tool-key={tool.name}
        title={tool.description || undefined}
      >
        <input
          type="checkbox"
          className="mt-0.5"
          checked={selected}
          onChange={(e) => toggleTool(tool.name, e.target.checked)}
          disabled={disabled}
        />
        <span>
          {hasProjection ? (
            <>
              <span className="notranslate font-mono text-xs" translate="no">
                {display.primaryName}
              </span>
              <ConfigKeyAnnotations group={group} />
            </>
          ) : (
            <>
              <span className="notranslate font-mono text-xs" translate="no">
                {tool.name}
              </span>
              {tool.canonicalName && tool.canonicalName !== tool.name ? (
                <span className="notranslate ml-1.5 font-mono text-[11px] text-fg-muted" translate="no">
                  ({tool.canonicalName})
                </span>
              ) : null}
            </>
          )}
          {tool.name === "sl_validate" ? <span className="ml-1 text-xs text-fg-muted">建模能力</span> : null}
        </span>
      </label>
    );
  }

  function renderMultiGroup(group: CandidateGroup) {
    const selectedCount = group.items.filter((tool) => value.includes(tool.name)).length;
    const state = selectedCount === 0
      ? "none"
      : selectedCount === group.items.length
        ? "all"
        : "partial";
    const partial = state === "partial";
    return (
      <div
        key={group.key}
        className="grid gap-1 rounded-md border border-border-default p-2"
        role="group"
        aria-label={group.primaryName}
        data-testid={groupTestId(group)}
        data-capability-id={group.capabilityId ?? undefined}
        data-config-keys={group.recordedKeys.join(",")}
        data-selection-state={state}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="notranslate font-mono text-xs font-medium" translate="no">
            {group.primaryName}
          </span>
          {group.title ? <span className="text-xs text-fg-muted">{group.title}</span> : null}
          <span className="notranslate text-[11px] text-fg-muted" translate="no">
            {`共 ${group.items.length} 个配置项`}
          </span>
          {partial ? (
            <span
              className="pl-status-badge pl-status-partial notranslate text-[11px]"
              translate="no"
              data-testid={`tool-capability-partial-${group.capabilityId ?? group.key}`}
            >
              {`部分已选 ${selectedCount}/${group.items.length}`}
            </span>
          ) : null}
          {state === "all" ? (
            <span
              className="pl-status-badge pl-status-included notranslate text-[11px]"
              translate="no"
              data-testid={`tool-capability-all-${group.capabilityId ?? group.key}`}
            >
              {`已选 ${selectedCount}/${group.items.length}`}
            </span>
          ) : null}
        </div>
        <div className="grid gap-1">
          {group.items.map((tool) => {
            const isCanonical = tool.name === group.primaryName;
            return (
              <label
                key={tool.name}
                className="flex items-center gap-2 text-sm"
                data-tool-key={tool.name}
                title={tool.description || undefined}
              >
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={value.includes(tool.name)}
                  onChange={(e) => toggleTool(tool.name, e.target.checked)}
                  disabled={disabled}
                />
                <span>
                  <span
                    className={isCanonical ? "notranslate font-mono text-xs font-medium" : "notranslate font-mono text-xs text-fg-muted"}
                    translate="no"
                  >
                    {tool.name}
                  </span>
                  {!isCanonical ? (
                    <span className="notranslate ml-1.5 text-[11px] text-fg-muted" translate="no">
                      （兼容名）
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      {/* Preset buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="pl-btn pl-btn--secondary text-sm"
          onClick={() => handlePreset(BUSINESS_QA_PRESET)}
          disabled={disabled || candidatesLoading}
        >
          业务问答
        </button>
        <button
          type="button"
          className="pl-btn pl-btn--secondary text-sm"
          onClick={() => handlePreset(READONLY_QA_PRESET)}
          disabled={disabled || candidatesLoading}
        >
          只读问答
        </button>
        <button
          type="button"
          className="pl-btn pl-btn--secondary text-sm"
          onClick={selectAll}
          disabled={disabled || candidatesLoading || allGrantableSelected || grantableCandidates.length === 0}
        >
          全选
        </button>
        {presetMatch ? (
          <span className="text-xs text-fg-muted">当前与{presetMatch}一致</span>
        ) : null}
      </div>

      {/* Selection count — 「已选 N 个」，不含分母；候选请求在途时不给误导性的 0（REQ-0151 MAJOR-2） */}
      {candidatesLoading ? (
        <p className="text-xs text-fg-muted" aria-live="polite">工具候选：正在加载…</p>
      ) : (
        <p className="text-xs text-fg-muted" aria-live="polite">
          {hasProjection ? (
            <>
              已选 {selectedGrantableCount} 个配置项 · {selectedMappedCapabilityCount} 个能力
              {selectedUnmappedCount > 0 ? ` · ${selectedUnmappedCount} 个未映射` : ""}
            </>
          ) : (
            <>已选 {selectedGrantableCount} 个</>
          )}
        </p>
      )}
      {value.length > 0 ? (
        <ul className="notranslate flex flex-wrap gap-2" translate="no" aria-label="当前选择的 MCP 工具">
          {hasProjection ? (
            selectedDisplayGroups.map((group) => {
              const aliasKeys = group.recordedKeys.filter((key) => key !== group.primaryName);
              return (
                <li
                  key={group.key}
                  className="notranslate flex flex-wrap items-center gap-1 rounded-full bg-bg-subtle px-2 py-1 font-mono text-xs text-fg-muted"
                  translate="no"
                  data-config-keys={group.recordedKeys.join(",")}
                >
                  <span className="notranslate" translate="no">{group.primaryName}</span>
                  {group.configItemCount > 1 ? (
                    <span className="notranslate text-[11px]" translate="no">{`共 ${group.configItemCount} 项`}</span>
                  ) : null}
                  {aliasKeys.length > 0 ? (
                    <span className="notranslate text-[11px]" translate="no">{`（原键 ${aliasKeys.join("、")}）`}</span>
                  ) : null}
                  {group.isUnmapped ? (
                    <span className="notranslate text-[11px]" translate="no">未映射</span>
                  ) : null}
                </li>
              );
            })
          ) : (
            value.map((tool) => (
              <li key={tool} className="notranslate rounded-full bg-bg-subtle px-2 py-1 font-mono text-xs text-fg-muted" translate="no">{tool}</li>
            ))
          )}
        </ul>
      ) : <p className="text-xs text-fg-muted">当前未授权任何工具。</p>}

      <details open data-testid="role-custom-tools">
        <summary className="notranslate cursor-pointer text-sm font-medium" translate="no">自定义 MCP 工具</summary>
        <div className="mt-3 grid gap-4 rounded-md border border-border-default p-3">
          {!candidatesLoading && grantableCandidates.length === 0 ? (
            <p className="text-xs text-fg-muted" data-testid="role-tools-no-grantable">
              当前无可授予的 <span className="notranslate" translate="no">MCP</span> 工具（已被系统或全局策略限制）。
            </p>
          ) : null}
          {DOMAIN_GROUPS.map(({ key, label }) => {
            const groups = groupedByDomain[key];
            if (groups.length === 0) return null;
            return (
              <div className="grid gap-2" key={key} data-testid={`tool-domain-${key}`}>
                <div className="text-sm font-medium">{label}</div>
                <div className="grid gap-1">
                  {groups.map((group) =>
                    group.items.length > 1 ? renderMultiGroup(group) : renderSingleGroup(group)
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </details>

      {/* System-denied static sentence — no checkbox */}
      <p className="text-xs text-fg-muted">
        角色只能授予受控查数、知识能力与只读身份自查等已登记能力；不能授予直接执行 SQL，也不能绕过 Lucy 的权限与审计通道。
      </p>
    </div>
  );
}
