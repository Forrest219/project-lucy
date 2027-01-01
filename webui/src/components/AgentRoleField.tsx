import { useMemo, useState, type ReactNode } from "react";
import { ALL_ENABLED_TABLES_ROLE_LABEL, LUCY_ADMIN_ROLE_ID } from "../lib/lucyAdminRole";
import { isCatalogExplorerRoleId } from "../lib/builtinIds";
import type { EffectivePermissionsPreview, Role } from "../lib/types";
import { formatToolDisplay, type ToolNameIndex } from "../lib/mcpToolNames";

/** Short previews stay inline. Longer ones (lucy_admin catalog scope) stay collapsed. */
const INLINE_CAPABILITY_LIMIT = 12;
const AUTO_GROUP_MIN_ROLES = 6;
const OTHER_GROUP_KEY = "__other__";
const MULTI_CONN_GROUP_KEY = "__multi_conn__";
const UNBOUND_CONN_GROUP_KEY = "__unbound_conn__";

export type RoleGroupMode = "flat" | "prefix" | "connection";

export function agentRoleIds(agent: { roles?: string[]; role?: string }): string[] {
  if (Array.isArray(agent.roles) && agent.roles.length > 0) return agent.roles;
  if (agent.role) return [agent.role];
  return [];
}

export function roleSelectionSavable(ids: string[], roles: Role[], allowEmpty: boolean): boolean {
  if (ids.length === 0) return allowEmpty;
  return ids.every((id) => roles.some((role) => role.id === id && !role.invalid));
}

export function sameRoleSet(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  const wanted = new Set(right);
  return left.every((id) => wanted.has(id));
}

type RoleOption = {
  id: string;
  description?: string;
  connections: string[];
  sourceCount?: number;
  carriesOps?: boolean;
  invalid: boolean;
  unbound?: boolean;
};

type RoleGroup = {
  key: string;
  label: string;
  items: RoleOption[];
};

function isBulkSelectableBusinessRole(role: RoleOption): boolean {
  return !role.invalid && !role.carriesOps && !isCatalogExplorerRoleId(role.id);
}

export function deriveRolePrefix(roleId: string): string | null {
  const parts = roleId.split(/[_-]+/).filter(Boolean);
  if (parts.length < 2) return null;
  return parts[0].toLowerCase();
}

export function groupBusinessRoles(items: RoleOption[], mode: Exclude<RoleGroupMode, "flat">): RoleGroup[] {
  if (mode === "prefix") {
    const counts = new Map<string, number>();
    for (const item of items) {
      const prefix = deriveRolePrefix(item.id);
      if (prefix) counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
    const buckets = new Map<string, RoleOption[]>();
    for (const item of items) {
      const prefix = deriveRolePrefix(item.id);
      const key = prefix && (counts.get(prefix) ?? 0) >= 2 ? prefix : OTHER_GROUP_KEY;
      const list = buckets.get(key) ?? [];
      list.push(item);
      buckets.set(key, list);
    }
    const entries = [...buckets.entries()].map(([key, groupItems]) => ({
      key,
      label: key === OTHER_GROUP_KEY ? "其他角色" : key,
      items: groupItems
    }));
    entries.sort((a, b) => {
      if (a.key === OTHER_GROUP_KEY) return 1;
      if (b.key === OTHER_GROUP_KEY) return -1;
      if (b.items.length !== a.items.length) return b.items.length - a.items.length;
      return a.label.localeCompare(b.label, "en");
    });
    return entries;
  }

  const buckets = new Map<string, RoleOption[]>();
  for (const item of items) {
    let key: string;
    if (item.connections.length === 0) key = UNBOUND_CONN_GROUP_KEY;
    else if (item.connections.length === 1) key = item.connections[0];
    else key = MULTI_CONN_GROUP_KEY;
    const list = buckets.get(key) ?? [];
    list.push(item);
    buckets.set(key, list);
  }
  const entries = [...buckets.entries()].map(([key, groupItems]) => ({
    key,
    label:
      key === MULTI_CONN_GROUP_KEY
        ? "多连接角色"
        : key === UNBOUND_CONN_GROUP_KEY
          ? "未绑定连接"
          : key,
    items: groupItems
  }));
  entries.sort((a, b) => {
    const rank = (k: string) => (k === MULTI_CONN_GROUP_KEY ? 1 : k === UNBOUND_CONN_GROUP_KEY ? 2 : 0);
    if (rank(a.key) !== rank(b.key)) return rank(a.key) - rank(b.key);
    if (b.items.length !== a.items.length) return b.items.length - a.items.length;
    return a.label.localeCompare(b.label, "en");
  });
  return entries;
}

function matchesSearch(role: RoleOption, query: string): boolean {
  if (!query) return true;
  if (role.id.toLowerCase().includes(query)) return true;
  if (role.description?.toLowerCase().includes(query)) return true;
  return role.connections.some((conn) => conn.toLowerCase().includes(query));
}

export function AgentRoleField({
  roles,
  selected,
  extraIds = [],
  onChange,
  required = false,
  header
}: {
  roles: Role[];
  selected: string[];
  extraIds?: string[];
  onChange: (next: string[]) => void;
  required?: boolean;
  header?: ReactNode;
}) {
  const [searchText, setSearchText] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [groupModeOverride, setGroupModeOverride] = useState<RoleGroupMode | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const options = useMemo<RoleOption[]>(() => {
    const formalIds = new Set(roles.map((role) => role.id));
    return [
      ...roles.map((role) => ({
        id: role.id,
        description: role.description,
        connections: role.connections ?? [],
        sourceCount: role.sourceCount,
        carriesOps: role.carriesOps,
        invalid: role.invalid
      })),
      ...extraIds
        .filter((id) => id && !formalIds.has(id))
        .map((id) => ({ id, connections: [], invalid: true, unbound: true }))
    ];
  }, [roles, extraIds]);

  const business = useMemo(
    () => options.filter((role) => !isCatalogExplorerRoleId(role.id)),
    [options]
  );
  const ops = useMemo(
    () => options.filter((role) => isCatalogExplorerRoleId(role.id)),
    [options]
  );

  const hasPrefixGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const role of business) {
      const prefix = deriveRolePrefix(role.id);
      if (!prefix) continue;
      const next = (counts.get(prefix) ?? 0) + 1;
      if (next >= 2) return true;
      counts.set(prefix, next);
    }
    return false;
  }, [business]);

  const hasConnectionGroups = useMemo(
    () => business.some((role) => role.connections.length > 0),
    [business]
  );

  const defaultGroupMode: RoleGroupMode =
    business.length >= AUTO_GROUP_MIN_ROLES && hasPrefixGroups ? "prefix" : "flat";
  const groupMode: RoleGroupMode = groupModeOverride ?? defaultGroupMode;

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const normalizedQuery = searchText.trim().toLowerCase();

  const visibleBusiness = useMemo(
    () =>
      business.filter(
        (role) =>
          matchesSearch(role, normalizedQuery) &&
          (!selectedOnly || selectedSet.has(role.id))
      ),
    [business, normalizedQuery, selectedOnly, selectedSet]
  );

  const visibleOps = useMemo(
    () =>
      ops.filter(
        (role) =>
          matchesSearch(role, normalizedQuery) &&
          (!selectedOnly || selectedSet.has(role.id))
      ),
    [ops, normalizedQuery, selectedOnly, selectedSet]
  );

  const businessGroups = useMemo<RoleGroup[]>(() => {
    if (groupMode === "flat") return [];
    return groupBusinessRoles(visibleBusiness, groupMode);
  }, [visibleBusiness, groupMode]);

  const selectableVisibleBusiness = useMemo(
    () => visibleBusiness.filter(isBulkSelectableBusinessRole),
    [visibleBusiness]
  );

  const allVisibleBusinessSelected =
    selectableVisibleBusiness.length > 0 &&
    selectableVisibleBusiness.every((role) => selectedSet.has(role.id));

  function toggle(id: string, checked: boolean) {
    if (checked) {
      if (selectedSet.has(id)) return;
      onChange([...selected, id]);
    } else {
      onChange(selected.filter((item) => item !== id));
    }
  }

  function applyBatchSelection(targetRoles: RoleOption[], selectAll: boolean) {
    const eligibleIds = targetRoles.filter(isBulkSelectableBusinessRole).map((role) => role.id);
    if (eligibleIds.length === 0) return;
    if (selectAll) {
      const next = [...selected];
      for (const id of eligibleIds) {
        if (!selectedSet.has(id)) next.push(id);
      }
      onChange(next);
    } else {
      const removeSet = new Set(eligibleIds);
      onChange(selected.filter((id) => !removeSet.has(id)));
    }
  }

  function toggleGroupCollapse(key: string) {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function renderOption(role: RoleOption) {
    const checked = selectedSet.has(role.id);
    const disabled = role.invalid && !checked;
    const metaParts: string[] = [];
    if (role.carriesOps) metaParts.push("控制面");
    if (typeof role.sourceCount === "number" && !isCatalogExplorerRoleId(role.id)) {
      metaParts.push(`${role.sourceCount} 表`);
    }
    if (role.description) metaParts.push(role.description);
    const metaText = metaParts.join(" · ");

    return (
      <div className="pl-agent-role-row" key={role.id}>
        <label className="pl-agent-role-label" title={role.id}>
          <input
            type="checkbox"
            checked={checked}
            disabled={disabled}
            data-testid="agent-role-option"
            data-role-id={role.id}
            onChange={(event) => toggle(role.id, event.target.checked)}
          />
          <span className="pl-agent-role-id notranslate" translate="no">
            {role.id}
          </span>
          {isCatalogExplorerRoleId(role.id) ? (
            <span className="pl-status-badge pl-status-partial shrink-0">
              {ALL_ENABLED_TABLES_ROLE_LABEL}
            </span>
          ) : null}
          {role.invalid ? (
            <span className="shrink-0 text-xs text-warning-strong">
              {role.unbound ? " · 当前绑定（已失效）" : " · 待修复"}
            </span>
          ) : null}
        </label>
        {metaText ? (
          <span className="pl-agent-role-meta" title={metaText}>
            {metaText}
          </span>
        ) : null}
      </div>
    );
  }

  const showToolbar = options.length > 1;
  const noVisibleMatches = visibleBusiness.length === 0 && visibleOps.length === 0;

  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">
          角色{required ? <span className="text-danger-strong"> *</span> : null}
        </span>
        {header}
      </div>
      {options.length === 0 ? (
        <span className="text-xs text-fg-muted">暂无可选角色</span>
      ) : (
        <fieldset className="pl-skill-role-field" data-testid="agent-role-field">
          <legend className="sr-only">角色</legend>

          {selected.length > 0 ? (
            <div className="pl-agent-role-selected-bar" data-testid="agent-role-selected-bar">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-fg-muted">
                  已选 {selected.length} 个角色
                </span>
                <button
                  type="button"
                  className="pl-text-action"
                  data-testid="agent-role-clear-all"
                  onClick={() => onChange([])}
                >
                  清空
                </button>
              </div>
              <div className="pl-agent-role-chips">
                {selected.map((id) => (
                  <span className="pl-agent-role-chip" key={id}>
                    <span className="notranslate" translate="no">{id}</span>
                    <button
                      type="button"
                      className="pl-agent-role-chip-remove"
                      aria-label={`移除角色 ${id}`}
                      onClick={() => toggle(id, false)}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {showToolbar ? (
            <div className="pl-agent-role-toolbar" data-testid="agent-role-toolbar">
              <input
                type="search"
                className="pl-input pl-agent-role-search"
                placeholder="搜索角色 ID、说明或连接"
                aria-label="搜索角色"
                data-testid="agent-role-search"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
              />
              <div className="pl-agent-role-controls">
                <div className="pl-agent-role-mode-group" role="group" aria-label="角色分组方式">
                  <button
                    type="button"
                    className={
                      groupMode === "flat"
                        ? "pl-agent-role-mode-btn pl-agent-role-mode-btn--active"
                        : "pl-agent-role-mode-btn"
                    }
                    aria-pressed={groupMode === "flat"}
                    data-testid="agent-role-mode-flat"
                    onClick={() => setGroupModeOverride("flat")}
                  >
                    平铺
                  </button>
                  <button
                    type="button"
                    className={
                      groupMode === "prefix"
                        ? "pl-agent-role-mode-btn pl-agent-role-mode-btn--active"
                        : "pl-agent-role-mode-btn"
                    }
                    aria-pressed={groupMode === "prefix"}
                    data-testid="agent-role-mode-prefix"
                    onClick={() => setGroupModeOverride("prefix")}
                  >
                    按前缀分组
                  </button>
                  {hasConnectionGroups ? (
                    <button
                      type="button"
                      className={
                        groupMode === "connection"
                          ? "pl-agent-role-mode-btn pl-agent-role-mode-btn--active"
                          : "pl-agent-role-mode-btn"
                      }
                      aria-pressed={groupMode === "connection"}
                      data-testid="agent-role-mode-connection"
                      onClick={() => setGroupModeOverride("connection")}
                    >
                      按连接分组
                    </button>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={
                      selectedOnly
                        ? "pl-agent-role-mode-btn pl-agent-role-mode-btn--active"
                        : "pl-agent-role-mode-btn"
                    }
                    aria-pressed={selectedOnly}
                    data-testid="agent-role-selected-only"
                    onClick={() => setSelectedOnly((prev) => !prev)}
                  >
                    仅看已选{selected.length > 0 ? ` (${selected.length})` : ""}
                  </button>
                  {selectableVisibleBusiness.length > 0 ? (
                    <button
                      type="button"
                      className="pl-text-action"
                      data-testid="agent-role-select-visible"
                      onClick={() =>
                        applyBatchSelection(selectableVisibleBusiness, !allVisibleBusinessSelected)
                      }
                    >
                      {allVisibleBusinessSelected ? "取消当前可见" : "全选当前可见"}
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {noVisibleMatches ? (
            <div className="pl-agent-role-empty" data-testid="agent-role-empty">
              <span>未找到匹配的角色</span>
              <button
                type="button"
                className="pl-text-action"
                data-testid="agent-role-reset-filter"
                onClick={() => {
                  setSearchText("");
                  setSelectedOnly(false);
                }}
              >
                清除筛选
              </button>
            </div>
          ) : null}

          {visibleBusiness.length > 0 ? (
            <div className="grid gap-1">
              {ops.length > 0 ? (
                <span className="text-xs text-fg-muted">
                  业务角色（{visibleBusiness.length}/{business.length}）
                </span>
              ) : null}
              <div className="pl-skill-role-options" data-testid="agent-business-role-options">
                {groupMode === "flat"
                  ? visibleBusiness.map(renderOption)
                  : businessGroups.map((group) => {
                      const collapsed = Boolean(collapsedGroups[group.key]);
                      const groupSelectedCount = group.items.filter((item) =>
                        selectedSet.has(item.id)
                      ).length;
                      const groupSelectable = group.items.filter(isBulkSelectableBusinessRole);
                      const groupAllSelected =
                        groupSelectable.length > 0 &&
                        groupSelectable.every((item) => selectedSet.has(item.id));
                      return (
                        <div
                          className="pl-agent-role-group"
                          key={group.key}
                          data-testid={`agent-role-group-${group.key}`}
                        >
                          <div className="pl-agent-role-group-header">
                            <button
                              type="button"
                              className="pl-agent-role-group-toggle"
                              aria-expanded={!collapsed}
                              onClick={() => toggleGroupCollapse(group.key)}
                            >
                              <span aria-hidden="true">{collapsed ? "▸" : "▾"}</span>
                              <span className="notranslate font-medium" translate="no">
                                {group.label}
                              </span>
                              <span className="text-xs text-fg-muted">
                                {groupSelectedCount}/{group.items.length}
                              </span>
                            </button>
                            {groupSelectable.length > 0 ? (
                              <button
                                type="button"
                                className="pl-text-action"
                                data-testid={`agent-role-group-select-${group.key}`}
                                onClick={() =>
                                  applyBatchSelection(groupSelectable, !groupAllSelected)
                                }
                              >
                                {groupAllSelected ? "取消本组" : "选本组"}
                              </button>
                            ) : null}
                          </div>
                          {!collapsed ? (
                            <div className="pl-agent-role-group-items">
                              {group.items.map(renderOption)}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
              </div>
            </div>
          ) : null}

          {visibleOps.length > 0 ? (
            <div className="grid gap-1" data-testid="agent-ops-role-group">
              <span className="text-xs text-fg-muted">{ALL_ENABLED_TABLES_ROLE_LABEL}</span>
              <div className="grid gap-1 rounded-md border border-warning-strong bg-warning-soft p-2">
                {visibleOps.map(renderOption)}
              </div>
            </div>
          ) : null}
        </fieldset>
      )}
    </div>
  );
}

export function AgentRoleCapability({
  loading,
  error,
  permissions,
  toolIndex
}: {
  loading: boolean;
  error?: string;
  permissions?: EffectivePermissionsPreview;
  /** REQ-0378 — read-only display projection from `/api/admin/mcp-tools`. */
  toolIndex?: ToolNameIndex;
}) {
  const capabilities = permissions?.capabilities ?? [];
  const roleKey = permissions?.roleIds.join("\n") ?? "";
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const expanded = expandedKey === roleKey && capabilities.length > INLINE_CAPABILITY_LIMIT;
  const showList = capabilities.length > 0 && (capabilities.length <= INLINE_CAPABILITY_LIMIT || expanded);

  return (
    <div className="rounded-md border border-border-default bg-bg-base p-3 text-sm" data-testid="agent-role-capability">
      {loading ? <p>正在计算数据能力</p> : null}
      {error ? <p className="text-danger-strong">{error}</p> : null}
      {permissions ? (
        <div className="grid gap-2">
          <p>
            角色{" "}
            <span className="notranslate" translate="no">{permissions.roleIds.join(", ") || "—"}</span>
          </p>
          <p>
            数据能力 <span className="notranslate" translate="no">{capabilities.length}</span> 条
            {capabilities.length > INLINE_CAPABILITY_LIMIT ? (
              <span className="text-fg-muted">。清单较长，不必在这里逐条确认。</span>
            ) : null}
          </p>
          {capabilities.length > INLINE_CAPABILITY_LIMIT ? (
            <button
              type="button"
              className="justify-self-start pl-text-action"
              onClick={() => setExpandedKey(expanded ? null : roleKey)}
            >
              {expanded ? "收起清单" : `展开 ${capabilities.length} 条`}
            </button>
          ) : null}
          {showList ? (
            <ul className="grid max-h-40 gap-1 overflow-y-auto text-xs text-fg-muted">
              {capabilities.map((capability) => {
                const hasProjection = toolIndex?.hasCapabilityMetadata === true;
                if (!hasProjection) {
                  return (
                    <li key={`${capability.tool}:${capability.sourceKey ?? capability.sourceName}`} className="notranslate" translate="no">
                      {capability.tool}:{capability.sourceName}
                    </li>
                  );
                }
                const display = formatToolDisplay(capability.tool, toolIndex!);
                return (
                  <li key={`${capability.tool}:${capability.sourceKey ?? capability.sourceName}`} className="notranslate" translate="no">
                    <span className="notranslate" translate="no">{display.primaryName}</span>
                    {display.isLegacyAlias ? (
                      <span className="notranslate ml-1 text-xs" translate="no">{`（原键 ${capability.tool}）`}</span>
                    ) : null}
                    {display.isUnmapped ? (
                      <span className="notranslate ml-1 text-xs" translate="no">未映射</span>
                    ) : null}
                    <span className="notranslate" translate="no">{`:${capability.sourceName}`}</span>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
