import { useMemo } from "react";
import type { McpToolInfo } from "../lib/types";
import {
  ABSOLUTE_DENY_TOOL_NAMES,
  BUSINESS_QA_PRESET,
  isControlPlaneCandidate,
  NON_AUTO_GRANT_TOOL_NAMES,
  READONLY_QA_PRESET,
  matchingPresetName,
  selectAllCandidateToolNames,
  stampPreset,
} from "../lib/rolePermissionDraft";

const DATA_QUERY_COMPILE_TOOL = NON_AUTO_GRANT_TOOL_NAMES[0];
const COMPILE_DECISION_NOTE = "可看到物理表和公式，不执行查询。其他工具仍按各自授权生效";
const COMPILE_SCOPE_REQUIRED = "请选择具体适用数据范围";

// ─── Group definitions (spec WO-202609-23 §5 T4) ──────────────────────────

/** 查数与解释 (DataPlane). sl_validate 旁标「建模能力」。 */
const DATA_PLANE_TOOL_NAMES: readonly string[] = [
  "lucy_query",
  "lucy_fetch_detail",
  "lucy_read_source",
  "lucy_explain_query",
  "lucy_freshness",
  "entity_details",
  "sl_validate",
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
];

const DATA_PLANE_SET = new Set<string>(DATA_PLANE_TOOL_NAMES);
const META_SET = new Set<string>(META_TOOL_NAMES);
const DENY_SET = new Set<string>(ABSOLUTE_DENY_TOOL_NAMES);

// ─── Props ──────────────────────────────────────────────────────────────────

export interface RoleToolGrantsProps {
  /** Tool candidates from /api/admin/mcp-tools. */
  candidates: McpToolInfo[];
  /** Candidates request still in flight (REQ-0151: mcp-tools deferred to this tab). */
  candidatesLoading?: boolean;
  /** Currently selected tool names. */
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  /** E2 — SQL 编译 cannot be granted/previewed without concrete sources. */
  compileDisabled?: boolean;
  compileDisabledReason?: string;
}

// ─── Component ──────────────────────────────────────────────────────────────

export function RoleToolGrants({
  candidates,
  candidatesLoading = false,
  value,
  onChange,
  disabled = false,
  compileDisabled = false,
  compileDisabledReason = COMPILE_SCOPE_REQUIRED,
}: RoleToolGrantsProps) {
  // Exclude globalDenied + AbsoluteDeny from renderable candidates
  const grantableCandidates = useMemo(
    () => candidates.filter((t) => !t.globalDenied && !DENY_SET.has(t.name) && !isControlPlaneCandidate(t)),
    [candidates]
  );

  const grantableNameSet = useMemo(
    () => new Set(grantableCandidates.map((t) => t.name)),
    [grantableCandidates]
  );

  // Groups: intersect group definition with actual grantable candidates
  const dataPlaneGroup = useMemo(
    () =>
      DATA_PLANE_TOOL_NAMES.filter((n) => grantableNameSet.has(n)).map(
        (n) => grantableCandidates.find((t) => t.name === n)!
      ),
    [grantableCandidates, grantableNameSet]
  );

  const metaGroup = useMemo(
    () =>
      META_TOOL_NAMES.filter((n) => grantableNameSet.has(n)).map(
        (n) => grantableCandidates.find((t) => t.name === n)!
      ),
    [grantableCandidates, grantableNameSet]
  );

  const compileCandidate = useMemo(
    () =>
      grantableCandidates.find(
        (tool) => tool.name === DATA_QUERY_COMPILE_TOOL || tool.canonicalName === DATA_QUERY_COMPILE_TOOL
      ),
    [grantableCandidates]
  );

  const otherGroup = useMemo(
    () =>
      grantableCandidates.filter(
        (tool) =>
          !DATA_PLANE_SET.has(tool.name) &&
          !META_SET.has(tool.name) &&
          tool.name !== DATA_QUERY_COMPILE_TOOL &&
          tool.canonicalName !== DATA_QUERY_COMPILE_TOOL
      ),
    [grantableCandidates]
  );

  // REQ-0377 — "全选" uses the same candidate set for selection, disabled
  // state and write payload; explicit selection of non-auto-grant tools
  // (e.g. data_query_compile) is preserved and never added automatically.
  const selectAllNames = useMemo(
    () => selectAllCandidateToolNames(grantableCandidates),
    [grantableCandidates]
  );
  const selectAllNameSet = useMemo(() => new Set(selectAllNames), [selectAllNames]);

  const allGrantableSelected = selectAllNames.length > 0
    && selectAllNames.every((name) => value.includes(name));

  // Count selected grantable tools (no denominator); keep counting explicit
  // selections even when the candidate list is empty/loading (E3/E5).
  const selectedGrantableCount = useMemo(
    () => value.filter((n) => !DENY_SET.has(n)).length,
    [value]
  );

  const presetMatch = useMemo(() => matchingPresetName(value), [value]);

  function handlePreset(preset: readonly string[]) {
    if (disabled) return;
    onChange(stampPreset(value, preset));
  }

  function selectAll() {
    if (disabled || allGrantableSelected) return;
    const names = selectAllNames;
    const extras = value.filter((name) => !selectAllNameSet.has(name) && !DENY_SET.has(name));
    onChange([...new Set([...names, ...extras])]);
  }

  function toggleTool(name: string, checked: boolean) {
    if (disabled) return;
    if (checked) {
      onChange(value.includes(name) ? value : [...value, name]);
    } else {
      onChange(value.filter((n) => n !== name));
    }
  }

  return (
    <div className="grid gap-4">
      {/* Preset buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="pl-btn pl-btn--secondary text-sm"
          onClick={() => handlePreset(BUSINESS_QA_PRESET)}
          disabled={disabled}
        >
          业务问答
        </button>
        <button
          type="button"
          className="pl-btn pl-btn--secondary text-sm"
          onClick={() => handlePreset(READONLY_QA_PRESET)}
          disabled={disabled}
        >
          只读问答
        </button>
        <button
          type="button"
          className="pl-btn pl-btn--secondary text-sm"
          onClick={selectAll}
          disabled={disabled || allGrantableSelected || selectAllNames.length === 0}
          data-testid="role-tools-select-all"
        >
          全选（不含 SQL 编译）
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
          已选 {selectedGrantableCount} 个
        </p>
      )}
      {value.length > 0 ? (
        <ul className="notranslate flex flex-wrap gap-2" translate="no" aria-label="当前选择的 MCP 工具">
          {value.map((tool) => (
            <li key={tool} className="notranslate rounded-full bg-bg-subtle px-2 py-1 font-mono text-xs text-fg-muted" translate="no">{tool}</li>
          ))}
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
          {compileCandidate ? (
            <div className="grid gap-2" data-testid="role-compile-tool">
              <div className="text-sm font-medium">SQL 编译</div>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={value.includes(compileCandidate.name)}
                  onChange={(e) => toggleTool(compileCandidate.name, e.target.checked)}
                  disabled={disabled || (compileDisabled && !value.includes(compileCandidate.name))}
                  aria-describedby="role-compile-decision-note"
                />
                <span>
                  <span className="font-medium">SQL 编译</span>
                  <span className="notranslate ml-1.5 font-mono text-xs text-fg-muted" translate="no">
                    {compileCandidate.name}
                  </span>
                  <span id="role-compile-decision-note" className="mt-0.5 block text-xs text-fg-muted">
                    {COMPILE_DECISION_NOTE}
                  </span>
                  {compileDisabled ? (
                    <span className="mt-0.5 block text-xs text-warning-strong" data-testid="role-compile-scope-required">
                      {compileDisabledReason}
                    </span>
                  ) : null}
                </span>
              </label>
            </div>
          ) : null}
          {dataPlaneGroup.length > 0 ? (
            <div className="grid gap-2">
              <div className="text-sm font-medium">查数与解释</div>
              <div className="grid gap-1">
                {dataPlaneGroup.map((tool) => (
                  <label key={tool.name} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5" checked={value.includes(tool.name)} onChange={(e) => toggleTool(tool.name, e.target.checked)} disabled={disabled} />
                    <span>
                      <span className="notranslate font-mono text-xs" translate="no">{tool.name}</span>
                      {tool.canonicalName && tool.canonicalName !== tool.name ? (
                        <span className="notranslate ml-1.5 font-mono text-[11px] text-fg-muted" translate="no">
                          ({tool.canonicalName})
                        </span>
                      ) : null}
                      {tool.name === "sl_validate" ? <span className="ml-1 text-xs text-fg-muted">建模能力</span> : null}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          {metaGroup.length > 0 ? (
            <div className="grid gap-2">
              <div className="text-sm font-medium">目录与知识</div>
              <div className="grid gap-1">
                {metaGroup.map((tool) => (
                  <label key={tool.name} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5" checked={value.includes(tool.name)} onChange={(e) => toggleTool(tool.name, e.target.checked)} disabled={disabled} />
                    <span>
                      <span className="notranslate font-mono text-xs" translate="no">{tool.name}</span>
                      {tool.canonicalName && tool.canonicalName !== tool.name ? (
                        <span className="notranslate ml-1.5 font-mono text-[11px] text-fg-muted" translate="no">
                          ({tool.canonicalName})
                        </span>
                      ) : null}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          {otherGroup.length > 0 ? (
            <div className="grid gap-2">
              <div className="text-sm font-medium">其他</div>
              <div className="grid gap-1">
                {otherGroup.map((tool) => (
                  <label key={tool.name} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5" checked={value.includes(tool.name)} onChange={(e) => toggleTool(tool.name, e.target.checked)} disabled={disabled} />
                    <span>
                      <span className="notranslate font-mono text-xs" translate="no">{tool.name}</span>
                      {tool.canonicalName && tool.canonicalName !== tool.name ? (
                        <span className="notranslate ml-1.5 font-mono text-[11px] text-fg-muted" translate="no">
                          ({tool.canonicalName})
                        </span>
                      ) : null}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </details>

      {/* System-denied static sentence — no checkbox */}
      <p className="text-xs text-fg-muted">
        角色只能授予受控查数、知识能力与只读身份自查等已登记能力；不能授予直接执行 SQL，也不能绕过 Lucy 的权限与审计通道。
      </p>
    </div>
  );
}
