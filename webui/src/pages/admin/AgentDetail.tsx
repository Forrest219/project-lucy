import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AgentRoleCapability, AgentRoleField, agentRoleIds, roleSelectionSavable, sameRoleSet } from "../../components/AgentRoleField";
import { AuthorizationSummarySection } from "../../components/admin/AuthorizationSummarySection";
import { RenewTokenDialog } from "../../components/admin/RenewTokenDialog";
import { DiffViewer } from "../../components/DiffViewer";
import { PageHeader } from "../../components/PageHeader";
import { PolicyDegradeNotice } from "../../components/PolicyDegradeBanner";
import {
  AsyncRegion,
  Button,
  ConfirmDialog,
  ModalDialog,
  requestConfirm,
  StatusPill
} from "../../components/ui";
import { apiGet, apiPatch, apiDelete, ApiError, userFacingApiErrorMessage } from "../../lib/apiClient";
import { useAuthOptional } from "../../lib/auth";
import {
  agentListIdentity,
  buildAgentListReturnHref,
  buildAgentListReturnState,
  readAgentListSourceSnapshot,
  readAgentListSourceTokenFromLocationState,
  type AgentListReturnReason
} from "../../lib/agentListSourceSnapshot";
import { cancelAndInvalidateQueries } from "../../lib/queryInvalidation";
import { adminAssignableRolesQueryOptions } from "../../lib/adminGovernanceListQueries";
import { formatListLoadError } from "../../lib/displayQueryOptions";
import { copyTextWithToast } from "../../lib/clipboard";
import type {
  AccessWriteAck,
  Agent,
  AgentConstraintsConfig,
  AgentPatch,
  EffectivePermissionsPreview,
  McpToolsResponse,
  Role,
  RoleRowPolicyPredicate,
  TokenSummary
} from "../../lib/types";
import {
  buildToolNameIndex,
  formatToolDisplay,
  formatToolNameLabel,
  groupToolsByCapability
} from "../../lib/mcpToolNames";
import { formatFinalRowsPreviewLabel, formatRowGrantPreviewLabel } from "../../lib/row-grant-preview";
import {
  isLucyAdminDataPlaneRole,
  LUCY_ADMIN_ROLE_ID,
  PERSONAL_CONSTRAINT_CATALOG_BOUND_HELP,
  PERSONAL_CONSTRAINT_CAVEAT,
  PERSONAL_CONSTRAINT_DEFAULT_HELP
} from "../../lib/lucyAdminRole";
import { LucyAdminRoleWarning } from "../../lib/LucyAdminRoleWarning";
import { OPS_EVIDENCE_ROLE_ID, OPS_EVIDENCE_ROLE_WARNING } from "../../lib/opsEvidence";
import { isCatalogExplorerRoleId, isUsageAnalystRoleId } from "../../lib/builtinIds";
import { queryKeys } from "../../lib/queryKeys";
import { AccessWriteRecoveryPanel } from "../../components/admin/AccessWriteRecoveryPanel";
import {
  accessWriteAckFromCommittedStatus,
  buildRacsWriteBody,
  classifyRolesAgentWriteError,
  extractRacsPreviewBinding,
  newRolesAgentOperationId,
  isConfirmedAccessWriteStatus,
  pendingAccessActivation,
  pollAccessRuntimeActivation,
  pollAccessWriteStatusBounded,
  shouldOfferThreeWayCompare,
  type ClassifiedRolesAgentWriteError,
  type RacsPreviewBinding
} from "../../lib/rolesAgentAccessWrite";
import type { RolePermissionDraft } from "../../lib/rolePermissionDraft";

type AgentDetailResponse = { agent: Agent; version: string; baseObjectVersion?: string };
type PatchDryRunResponse = {
  diff: string;
  proposedYaml: string;
  effectivePermissions?: EffectivePermissionsPreview;
  baseObjectVersion?: string;
  previewToken?: string;
  compileInputsDigest?: string;
};
type DiffPreview = PatchDryRunResponse & { patch: AgentPatch; racs?: RacsPreviewBinding };
type PatchSaveResponse = AccessWriteAck & { agent: Agent };

/** Spec 100 TypedScalar — form keeps JSON scalar types; never trim/case-fold values. */
type ConstraintScalar = string | number | boolean;

type FormConstraintPredicate = {
  field: string;
  op: "eq" | "in";
  value: ConstraintScalar;
  values: ConstraintScalar[];
  /** When non-null, `in` list is edited as raw text (no trim on values). */
  inText: string | null;
};

type FormConstraintBinding = {
  connection: string;
  schema: string;
  names: string;
  predicates: FormConstraintPredicate[];
};

const EMPTY_CONSTRAINT_PRED: FormConstraintPredicate = {
  field: "",
  op: "eq",
  value: "",
  values: [],
  inText: null
};

function isConstraintScalar(value: unknown): value is ConstraintScalar {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function formatConstraintScalar(value: ConstraintScalar): string {
  return typeof value === "string" ? value : String(value);
}

/** Split `in` draft text; no trim. Drop only a trailing empty segment from a trailing delimiter. */
function splitConstraintListNoTrim(text: string): string[] {
  const parts = text.split(/[,，]/);
  if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
  return parts;
}

function inValuesForSerialize(pred: FormConstraintPredicate): ConstraintScalar[] {
  if (pred.inText !== null) return splitConstraintListNoTrim(pred.inText);
  return pred.values;
}

function isMissingEqValue(value: ConstraintScalar): boolean {
  return typeof value === "string" && value.length === 0;
}

export function constraintsFromAgent(agent: Agent): FormConstraintBinding[] {
  const sources = agent.constraints?.sources;
  if (!Array.isArray(sources) || sources.length === 0) return [];
  return sources.map((binding) => ({
    connection: binding.connection ?? "",
    schema: binding.schema ?? "",
    names: Array.isArray(binding.names) ? binding.names.join(", ") : "",
    predicates: (binding.predicates ?? []).map((pred) => ({
      field: typeof pred.field === "string" ? pred.field : "",
      op: pred.op === "in" ? "in" : "eq",
      // Spec 100 §8.1 — preserve TypedScalar; do not String() coerce on load.
      value: pred.op === "eq" && isConstraintScalar(pred.value) ? pred.value : "",
      values:
        pred.op === "in" && Array.isArray(pred.values)
          ? pred.values.filter(isConstraintScalar)
          : [],
      inText: null
    }))
  }));
}

export function serializeConstraints(bindings: FormConstraintBinding[]): AgentConstraintsConfig | null {
  if (bindings.length === 0) return null;
  const sources = bindings.map((binding) => {
    const names = binding.names
      .split(/[,，\s]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    const predicates: RoleRowPolicyPredicate[] = binding.predicates.map((pred) => {
      if (pred.op === "in") {
        return {
          field: pred.field.trim(),
          op: "in" as const,
          // Values: no trim / filter(Boolean) (would drop 0 / false).
          values: inValuesForSerialize(pred)
        };
      }
      return {
        field: pred.field.trim(),
        op: "eq" as const,
        value: pred.value
      };
    });
    return {
      connection: binding.connection.trim(),
      ...(binding.schema.trim() ? { schema: binding.schema.trim() } : {}),
      names,
      predicates
    };
  });
  return { sources };
}

type GrantedSourceGroup = {
  connectionId: string;
  schema: string;
  sourceNames: string[];
};

type ConstraintGrantState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "no-role" }
  | { kind: "ready"; groups: GrantedSourceGroup[] };

export function groupGrantedSources(
  sources: Array<{ connectionId?: string; schema?: string; sourceName?: string }> = []
): GrantedSourceGroup[] {
  const byKey = new Map<string, GrantedSourceGroup>();
  for (const source of sources) {
    const connectionId = source.connectionId?.trim() ?? "";
    const schema = source.schema?.trim() ?? "";
    const sourceName = source.sourceName?.trim() ?? "";
    if (!connectionId || !sourceName) continue;
    const key = `${connectionId}\0${schema}`;
    let group = byKey.get(key);
    if (!group) {
      group = { connectionId, schema, sourceNames: [] };
      byKey.set(key, group);
    }
    if (!group.sourceNames.includes(sourceName)) group.sourceNames.push(sourceName);
  }
  return Array.from(byKey.values()).map((group) => ({
    ...group,
    sourceNames: [...group.sourceNames].sort()
  }));
}

function constraintNameList(names: string): string[] {
  return names.split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean);
}

function matchingGrantGroup(
  row: FormConstraintBinding,
  groups: GrantedSourceGroup[]
): GrantedSourceGroup | undefined {
  const connection = row.connection.trim();
  const schema = row.schema.trim();
  return groups.find((group) => group.connectionId === connection && group.schema === schema);
}

function blankConstraint(groups: GrantedSourceGroup[]): FormConstraintBinding {
  const only = groups.length === 1 ? groups[0] : undefined;
  return {
    connection: only?.connectionId ?? "",
    schema: only?.schema ?? "",
    names: "",
    predicates: [{ ...EMPTY_CONSTRAINT_PRED }]
  };
}

function validateConstraintsForm(
  bindings: FormConstraintBinding[],
  groups: GrantedSourceGroup[]
): string | null {
  for (let i = 0; i < bindings.length; i += 1) {
    const row = bindings[i]!;
    const label = `行限制 ${i + 1}`;
    const names = constraintNameList(row.names);
    const group = matchingGrantGroup(row, groups);
    if (!group) {
      return row.connection.trim() ? `${label}：所选表已失效` : `${label}：请选择至少一张表`;
    }
    if (names.length === 0) return `${label}：请选择至少一张表`;
    if (names.some((name) => !group.sourceNames.includes(name))) return `${label}：所选表已失效`;
    if (row.predicates.length === 0) return `${label}：须至少一条谓词`;
    for (let j = 0; j < row.predicates.length; j += 1) {
      const pred = row.predicates[j]!;
      if (!pred.field.trim()) return `${label}：第 ${j + 1} 条缺少字段`;
      if (pred.op === "eq" && isMissingEqValue(pred.value)) {
        return `${label}：第 ${j + 1} 条缺少取值`;
      }
      if (pred.op === "in" && inValuesForSerialize(pred).length === 0) {
        return `${label}：第 ${j + 1} 条缺少取值列表`;
      }
    }
  }
  return null;
}

function constraintAddBlockReason(state: ConstraintGrantState): string | null {
  if (state.kind === "loading") return "正在读取该角色已授权的表。";
  if (state.kind === "error") return "角色的已授权表暂不可用，不能添加个人行限制。";
  if (state.kind === "no-role") return "先选择带表授权的角色，再添加个人行限制。";
  if (state.groups.length === 0) return "当前角色没有已授权的表，不能添加个人行限制。";
  return null;
}

function sameConstraints(a: FormConstraintBinding[], b: FormConstraintBinding[]): boolean {
  return JSON.stringify(serializeConstraints(a)) === JSON.stringify(serializeConstraints(b));
}

/** Spec 14 §0.3 — success only when runtimeAck === true (missing/false both fail). */
function toastAccessWriteAck(result: AccessWriteAck, fallback = "已保存"): boolean {
  if (result.runtimeAck !== true) {
    toast.error("保存未生效：runtime 未确认（runtimeAck≠true）。磁盘可能已回滚，请检查策略降级 banner。");
    return false;
  }
  const version = result.policyVersion ? ` · policyVersion=${result.policyVersion.slice(0, 12)}…` : "";
  toast.success(`${fallback}${version}`);
  return true;
}

type Tab = "info" | "tokens" | "permissions" | "diff";

function tabFromSearch(search: string): Tab {
  const tab = new URLSearchParams(search).get("tab");
  return tab === "tokens" || tab === "permissions" || tab === "diff" || tab === "info" ? tab : "info";
}

/**
 * Group effective-permission sources by connection and schema so the UI
 * can render a Connection → Schema → Source/Table tree.
 */
export function groupSourcesByConnectionAndSchema(
  sources: EffectivePermissionsPreview["sources"] = []
): Array<{
  connectionId: string;
  schemas: Array<{ schema: string; sources: Array<{ sourceName: string; tables: string[] }> }>;
}> {
  const byConn = new Map<string, Map<string, Map<string, Set<string>>>>();
  for (const src of sources) {
    let schemaMap = byConn.get(src.connectionId);
    if (!schemaMap) {
      schemaMap = new Map();
      byConn.set(src.connectionId, schemaMap);
    }
    let sourceMap = schemaMap.get(src.schema);
    if (!sourceMap) {
      sourceMap = new Map();
      schemaMap.set(src.schema, sourceMap);
    }
    let tables = sourceMap.get(src.sourceName);
    if (!tables) {
      tables = new Set();
      sourceMap.set(src.sourceName, tables);
    }
    tables.add(src.table);
  }
  return Array.from(byConn.entries()).map(([connectionId, schemaMap]) => ({
    connectionId,
    schemas: Array.from(schemaMap.entries()).map(([schema, sourceMap]) => ({
      schema,
      sources: Array.from(sourceMap.entries()).map(([sourceName, tableSet]) => ({
        sourceName,
        tables: Array.from(tableSet).sort()
      }))
    }))
  }));
}

function usesCatalogBoundContext(
  selectedRoleIds: string[],
  formalRoles: Role[]
): boolean {
  return selectedRoleIds.some((roleId) => {
    if (isCatalogExplorerRoleId(roleId)) return true;
    const match = formalRoles.find((role) => role.id === roleId);
    return isLucyAdminDataPlaneRole(match) || match?.source_scope === "catalog_bound";
  });
}

/**
 * REQ-0378 §三 — `tools` here holds ROLE IDs (`agentRoleIds`). Even when a role
 * id is literally named `lucy_query` it must never pass through MCP tool-name
 * projection. Exported for the REQ-0378 regression test.
 */
export function agentSnapshotRoleDraft(agent: Agent, id: string): RolePermissionDraft {
  return {
    roleId: id,
    description: `${agent.name}${agent.note ? ` · ${agent.note}` : ""}`,
    scope: { mode: "names", tables: [] },
    tools: agentRoleIds(agent)
  };
}

function agentCompareFields(agent: Agent) {
  return [
    { label: "显示名", value: agent.name },
    { label: "备注", value: agent.note || "—" },
    { label: "状态", value: agent.enabled ? "已启用" : "已禁用" },
    { label: "角色", value: agentRoleIds(agent).join("\n") || "—" },
    { label: "强制约束", value: agent.constraints ? JSON.stringify(agent.constraints, null, 2) : "—" }
  ];
}
function agentEditableFingerprint(agent: Agent) {
  return JSON.stringify({ name: agent.name, note: agent.note ?? "", enabled: agent.enabled,
    roles: [...agentRoleIds(agent)].sort(), constraints: agent.constraints ?? null });
}

function buildChangeSummary(
  patch: AgentPatch,
  currentAgent: Agent
): Array<{ field: string; from: string; to: string }> {
  const items: Array<{ field: string; from: string; to: string }> = [];
  if (patch.name !== undefined) items.push({ field: "名称", from: currentAgent.name, to: patch.name });
  if (patch.note !== undefined) items.push({ field: "备注", from: currentAgent.note ?? "—", to: patch.note || "—" });
  if (patch.enabled !== undefined) {
    items.push({ field: "状态", from: currentAgent.enabled ? "已启用" : "已禁用", to: patch.enabled ? "已启用" : "已禁用" });
  }
  if (patch.roles !== undefined) {
    items.push({
      field: "角色",
      from: agentRoleIds(currentAgent).join(", ") || "旧 ACL",
      to: patch.roles.join(", ") || "旧 ACL"
    });
  }
  if (patch.constraints !== undefined) items.push({ field: "个人行限制", from: "—", to: "已变更" });
  return items;
}

function tokenContextParts(token: TokenSummary): Array<{ key: string; label: string | null; value: string }> {
  const parts: Array<{ key: string; label: string | null; value: string }> = [];
  if (token.device_name) {
    parts.push({ key: "remark", label: "备注", value: token.device_name });
  }
  if (token.last_client) {
    parts.push({
      key: "client",
      label: null,
      value: token.last_client_version ? `${token.last_client} ${token.last_client_version}` : token.last_client
    });
  }
  if (token.last_device_name_seen) {
    parts.push({ key: "device", label: "最近设备名", value: token.last_device_name_seen });
  }
  return parts;
}

export function AgentDetail() {
  const { userId } = useParams<{ userId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const auth = useAuthOptional();
  const identity = agentListIdentity(auth?.status);
  const queryClient = useQueryClient();
  const routeSourceToken = readAgentListSourceTokenFromLocationState(location.state);
  const sourceTokenRef = useRef<string | null>(routeSourceToken);
  if (routeSourceToken) sourceTokenRef.current = routeSourceToken;
  // Keep the one-shot source across the detail page's own ?tab= URL replaces.
  const sourceToken = routeSourceToken ?? sourceTokenRef.current;
  const returnSnapshot = sourceToken && userId
    ? readAgentListSourceSnapshot(sourceToken, identity, userId)
    : null;
  const returnHref = returnSnapshot ? buildAgentListReturnHref(returnSnapshot) : "/admin/agents";
  const returnState = returnSnapshot
    ? buildAgentListReturnState(returnSnapshot.token)
    : undefined;
  const returnNavRef = useRef<{ href: string; state?: unknown }>({
    href: returnHref,
    state: returnState
  });
  returnNavRef.current = { href: returnHref, state: returnState };

  /**
   * A hover prefetch of a list page may still be in flight; cancel it first so
   * its pre-mutation response cannot clear the invalidation and become fresh.
   */
  function cancelAndInvalidate(queryKey: readonly unknown[]) {
    void cancelAndInvalidateQueries(queryClient, queryKey);
  }

  function navigateBackToList(reason?: AgentListReturnReason) {
    if (returnSnapshot) {
      navigate(buildAgentListReturnHref(returnSnapshot), {
        state: buildAgentListReturnState(returnSnapshot.token, reason)
      });
      return;
    }
    navigate("/admin/agents");
  }

  const [, setSearchParams] = useSearchParams();
  const activeTab: Tab = tabFromSearch(location.search);
  const [leaveConfirmVisible, setLeaveConfirmVisible] = useState(false);
  const [pendingNavTarget, setPendingNavTarget] = useState<{ href: string; state?: unknown } | null>(null);

  function goToTab(tab: Tab) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (tab === "info") next.delete("tab");
        else next.set("tab", tab);
        return next;
      },
      { replace: false, state: location.state }
    );
  }

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["admin", "agent", userId],
    queryFn: () => apiGet<AgentDetailResponse>(`/api/admin/agents/${userId}`)
  });

  const {
    data: rolesData,
    isPending: rolesPending,
    isFetching: rolesFetching,
    isError: rolesError,
    error: rolesQueryError,
    refetch: refetchRoles
  } = useQuery(adminAssignableRolesQueryOptions(false));

  const [editName, setEditName] = useState<string | null>(null);
  const [editNote, setEditNote] = useState<string | null>(null);
  const [editEnabled, setEditEnabled] = useState<boolean | null>(null);
  const [editRoles, setEditRoles] = useState<string[] | null>(null);
  /** null = untouched; array (possibly empty) = dirty Constraints editor. */
  const [editConstraints, setEditConstraints] = useState<FormConstraintBinding[] | null>(null);
  const [diffPreview, setDiffPreview] = useState<DiffPreview | null>(null);
  const [confirmSave, setConfirmSave] = useState<DiffPreview | null>(null);
  const [selectedTokenLabels, setSelectedTokenLabels] = useState<string[]>([]);
  const [renewingTokenLabel, setRenewingTokenLabel] = useState<string | null>(null);
  const [writeRecoveryError, setWriteRecoveryError] = useState<ClassifiedRolesAgentWriteError | null>(null);
  const [pendingOperation, setPendingOperation] = useState<{
    operationId: string;
    checking?: boolean;
    status?: import("../../lib/rolesAgentAccessWrite").AccessWriteStatusResult;
  } | null>(null);
  const [compareCurrentAgent, setCompareCurrentAgent] = useState<Agent | null>(null);
  const [compareDraftMatchesCurrent, setCompareDraftMatchesCurrent] = useState(false);
  const writeInflightOperationIdRef = useRef<string | null>(null);
  const writeKindRef = useRef<"save" | "delete">("save");

  // REQ-0378 — display-only tool-name projection from `/api/admin/mcp-tools`.
  // Fetched only when the permission surfaces need it; failure falls back to
  // raw names and never affects role IDs or save payloads.
  const mcpToolsQuery = useQuery({
    queryKey: ["admin", "mcp-tools"],
    queryFn: () => apiGet<McpToolsResponse>("/api/admin/mcp-tools"),
    enabled: activeTab === "permissions" || editRoles !== null,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });
  const toolIndex = useMemo(
    () =>
      buildToolNameIndex(mcpToolsQuery.data?.tools ?? [], mcpToolsQuery.data?.capabilities, {
        mappingVersion: mcpToolsQuery.data?.mappingVersion ?? null,
        supportedToolModes: mcpToolsQuery.data?.supportedToolModes
      }),
    [mcpToolsQuery.data]
  );

  const editBaselineRef = useRef<AgentDetailResponse | null>(null);
  const agent = data?.agent;
  const editingAgent = editBaselineRef.current?.agent ?? agent;
  const version = data?.version;
  const baseObjectVersion = data?.baseObjectVersion;
  const constraintsDirty =
    editConstraints !== null
    && (!editingAgent || !sameConstraints(editConstraints, constraintsFromAgent(editingAgent)));
  const hasEdits =
    editName !== null
    || editNote !== null
    || editEnabled !== null
    || editRoles !== null
    || constraintsDirty;

  function buildPatch(): AgentPatch {
    const patch: AgentPatch = {};
    if (editName !== null) patch.name = editName;
    if (editNote !== null) patch.note = editNote;
    if (editEnabled !== null) patch.enabled = editEnabled;
    if (editRoles !== null) patch.roles = editRoles;
    if (editConstraints !== null && editingAgent) {
      const baseline = constraintsFromAgent(editingAgent);
      if (!sameConstraints(editConstraints, baseline)) {
        patch.constraints = serializeConstraints(editConstraints);
      }
    }
    return patch;
  }

  function patchChangesRole(patch: AgentPatch, currentAgent: Agent): boolean {
    if (patch.roles === undefined) return false;
    return !sameRoleSet(patch.roles, agentRoleIds(currentAgent)) || Boolean(currentAgent.roleResolutionError);
  }

  function clearStaleDiffPreview() {
    if (diffPreview) setDiffPreview(null);
  }

  function updateEditName(value: string) {
    if (!editBaselineRef.current && data) editBaselineRef.current = data;
    clearStaleDiffPreview();
    setEditName(value);
  }

  function updateEditNote(value: string) {
    if (!editBaselineRef.current && data) editBaselineRef.current = data;
    clearStaleDiffPreview();
    setEditNote(value);
  }

  function updateEditEnabled(value: boolean) {
    if (!editBaselineRef.current && data) editBaselineRef.current = data;
    clearStaleDiffPreview();
    setEditEnabled(value === editingAgent?.enabled ? null : value);
  }

  function updateEditRoles(value: string[]) {
    if (!editBaselineRef.current && data) editBaselineRef.current = data;
    clearStaleDiffPreview();
    if (!agent) {
      setEditRoles(value);
      return;
    }
    if (sameRoleSet(value, agentRoleIds(editingAgent ?? agent)) && !(editingAgent ?? agent).roleResolutionError) setEditRoles(null);
    else setEditRoles(value);
  }

  function updateEditConstraints(next: FormConstraintBinding[]) {
    if (!editBaselineRef.current && data) editBaselineRef.current = data;
    clearStaleDiffPreview();
    setEditConstraints(next);
  }

  function clearEditForm() {
    editBaselineRef.current = null;
    setEditName(null);
    setEditNote(null);
    setEditEnabled(null);
    setEditRoles(null);
    setEditConstraints(null);
  }

  function clearWriteRecovery() {
    setWriteRecoveryError(null);
    setPendingOperation(null);
    setCompareCurrentAgent(null);
    setCompareDraftMatchesCurrent(false);
    writeInflightOperationIdRef.current = null;
  }

  function currentAgentView(): Agent | null {
    if (!editingAgent) return null;
    return {
      ...editingAgent,
      name: editName ?? editingAgent.name,
      note: editNote !== null ? editNote : editingAgent.note,
      enabled: editEnabled ?? editingAgent.enabled,
      roles: editRoles ?? editingAgent.roles,
      role: editRoles?.[0] ?? editingAgent.role,
      ...(editConstraints !== null ? { constraints: serializeConstraints(editConstraints) ?? undefined } : {})
    };
  }

  function handleClassifiedWriteError(error: unknown) {
    const classified = classifyRolesAgentWriteError(error);
    const inflight = writeInflightOperationIdRef.current;
    if (inflight && classified.kind === "transport_uncertain") {
      setWriteRecoveryError(classified);
      setPendingOperation({ operationId: inflight, checking: true });
      void pollAccessWriteStatusBounded(inflight).then((status) => {
        setPendingOperation({ operationId: inflight, checking: false, status });
        if (isConfirmedAccessWriteStatus(status)) {
          if (writeKindRef.current === "delete") { toast.success("Agent 已删除"); cancelAndInvalidate(queryKeys.adminAgents); cancelAndInvalidate(["admin", "tokens"]); cancelAndInvalidate(["admin", "roles", "list-page"]); navigateBackToList("deleted"); return; }
          const ack = accessWriteAckFromCommittedStatus(status);
          if (ack && userId && toastAccessWriteAck(ack)) {
            cancelAndInvalidate(["admin", "agent", userId]);
            cancelAndInvalidate(queryKeys.adminAgents);
            cancelAndInvalidate(["admin", "tokens"]);
            cancelAndInvalidate(["admin", "roles", "list-page"]);
            clearWriteRecovery();
            clearEditForm();
          }
        }
      });
      writeInflightOperationIdRef.current = null;
      return;
    }
    writeInflightOperationIdRef.current = null;
    if (classified.kind === "agent_reenable_row_policy_blocked") {
      setEditEnabled(null);
      setWriteRecoveryError(classified);
      return;
    }
    if (classified.kind === "write_terminal_failure") {
      toast.error(classified.userMessage);
      return;
    }
    if (classified.kind === "auth" || classified.kind === "rate_limited" || classified.kind === "other") {
      toast.error(classified.userMessage);
      return;
    }
    setWriteRecoveryError(classified);
    if (shouldOfferThreeWayCompare(classified.kind)) void refreshCurrentAgentForCompare();
  }

  async function refreshCurrentAgentForCompare() {
    if (!userId) return;
    try {
      const fresh = await apiGet<AgentDetailResponse>(`/api/admin/agents/${userId}`);
      setCompareCurrentAgent(fresh.agent);
      const mine = currentAgentView();
      if (mine) {
        setCompareDraftMatchesCurrent(
          agentEditableFingerprint(mine) === agentEditableFingerprint(fresh.agent)
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "读取最新值失败");
    }
  }

  async function recheckPendingOperation() {
    if (!pendingOperation?.operationId) return;
    setPendingOperation({ ...pendingOperation, checking: true });
    const previous = pendingOperation.status;
    const status = previous?.persisted === true && previous.runtimeAck === false
      ? await pollAccessRuntimeActivation(previous) : await pollAccessWriteStatusBounded(pendingOperation.operationId);
    setPendingOperation({ operationId: pendingOperation.operationId, checking: false, status });
    if (isConfirmedAccessWriteStatus(status)) {
      if (writeKindRef.current === "delete") {
        toast.success("Agent 已删除");
        cancelAndInvalidate(queryKeys.adminAgents);
        cancelAndInvalidate(["admin", "tokens"]);
        cancelAndInvalidate(["admin", "roles", "list-page"]);
        navigateBackToList("deleted");
        return;
      }
      const ack = accessWriteAckFromCommittedStatus(status);
      if (ack && userId && toastAccessWriteAck(ack)) {
        cancelAndInvalidate(["admin", "agent", userId]);
        cancelAndInvalidate(queryKeys.adminAgents);
        cancelAndInvalidate(["admin", "tokens"]);
        cancelAndInvalidate(["admin", "roles", "list-page"]);
        clearWriteRecovery();
        clearEditForm();
      }
    }
  }

  function patchRequestBody(patch: AgentPatch, dryRun: boolean, racs?: RacsPreviewBinding, operationId?: string) {
    let body: Record<string, unknown> = { dryRun, patch };
    const basis = editBaselineRef.current ?? data;
    if (basis?.baseObjectVersion) body.baseObjectVersion = basis.baseObjectVersion;
    else if (basis?.version) body.version = basis.version;
    if (!dryRun && racs && operationId) body = buildRacsWriteBody(racs, operationId, body);
    return body;
  }

  async function confirmSavedActivation(result: AccessWriteAck): Promise<AccessWriteAck | null> {
    const pending = pendingAccessActivation(result);
    if (!pending) return result;
    setConfirmSave(null);
    setPendingOperation({ operationId: pending.operationId, checking: true, status: pending });
    const status = await pollAccessRuntimeActivation(pending);
    setPendingOperation({ operationId: pending.operationId, checking: false, status });
    const confirmed = accessWriteAckFromCommittedStatus(status);
    return confirmed ? { ...result, ...confirmed } : null;
  }

  const previewMutation = useMutation({
    mutationFn: async ({ patch, refreshBaseline }: { patch: AgentPatch; refreshBaseline?: boolean }) => {
      let body = patchRequestBody(patch, true);
      if (refreshBaseline) {
        const fresh = await apiGet<AgentDetailResponse>(`/api/admin/agents/${userId}`);
        editBaselineRef.current = fresh;
        queryClient.setQueryData(["admin", "agent", userId], fresh);
        body = { dryRun: true, patch, ...(fresh.baseObjectVersion
          ? { baseObjectVersion: fresh.baseObjectVersion } : { version: fresh.version }) };
      }
      const data = await apiPatch<PatchDryRunResponse>(`/api/admin/agents/${userId}`, body);
      return { ...data, patch, racs: extractRacsPreviewBinding(data) };
    },
    onSuccess: (data) => {
      setDiffPreview(data);
      setWriteRecoveryError(null);
      goToTab("diff");
    },
    onError: (err: Error) => handleClassifiedWriteError(err)
  });

  const saveMutation = useMutation({
    mutationFn: ({ patch, racs, operationId }: { patch: AgentPatch; racs?: RacsPreviewBinding; operationId?: string }) =>
      apiPatch<PatchSaveResponse>(`/api/admin/agents/${userId}`, patchRequestBody(patch, false, racs, operationId)),
    onSuccess: async (result) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "policy-runtime"] });
      const confirmed = await confirmSavedActivation(result);
      if (!confirmed || !toastAccessWriteAck(confirmed)) return;
      cancelAndInvalidate(["admin", "agent", userId]);
      cancelAndInvalidate(queryKeys.adminAgents);
      cancelAndInvalidate(["admin", "tokens"]);
      cancelAndInvalidate(["admin", "roles", "list-page"]);
      setDiffPreview(null);
      setConfirmSave(null);
      clearWriteRecovery();
      goToTab("info");
      clearEditForm();
    },
    onError: (err: Error) => handleClassifiedWriteError(err)
  });

  function commitAgentSave(preview: DiffPreview) {
    const operationId = preview.racs ? newRolesAgentOperationId() : undefined;
    if (operationId) { writeInflightOperationIdRef.current = operationId; writeKindRef.current = "save"; }
    saveMutation.mutate({ patch: preview.patch, racs: preview.racs, operationId });
  }

  const directSaveMutation = useMutation({
    mutationFn: async (patch: AgentPatch) => {
      if (!version && !baseObjectVersion) throw new Error("配置版本未知，请刷新后重试");
      const preview = await apiPatch<PatchDryRunResponse>(`/api/admin/agents/${userId}`, patchRequestBody(patch, true));
      const racs = extractRacsPreviewBinding(preview);
      const operationId = racs ? newRolesAgentOperationId() : undefined;
      if (operationId) { writeInflightOperationIdRef.current = operationId; writeKindRef.current = "save"; }
      return apiPatch<PatchSaveResponse>(`/api/admin/agents/${userId}`, patchRequestBody(patch, false, racs, operationId));
    },
    onSuccess: async (result) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "policy-runtime"] });
      const confirmed = await confirmSavedActivation(result);
      if (!confirmed || !toastAccessWriteAck(confirmed)) return;
      cancelAndInvalidate(["admin", "agent", userId]);
      cancelAndInvalidate(queryKeys.adminAgents);
      cancelAndInvalidate(["admin", "tokens"]);
      cancelAndInvalidate(["admin", "roles", "list-page"]);
      setDiffPreview(null);
      setConfirmSave(null);
      clearWriteRecovery();
      clearEditForm();
    },
    onError: (err: Error) => handleClassifiedWriteError(err)
  });

  const confirmPreviewMutation = useMutation({
    mutationFn: async (patch: AgentPatch) => {
      const data = await apiPatch<PatchDryRunResponse>(`/api/admin/agents/${userId}`, patchRequestBody(patch, true));
      return { ...data, patch, racs: extractRacsPreviewBinding(data) };
    },
    onSuccess: (data) => setConfirmSave(data),
    onError: (err: Error) => handleClassifiedWriteError(err)
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const preview = await apiDelete<{ baseObjectVersion?: string; previewToken?: string; compileInputsDigest?: string }>(`/api/admin/agents/${userId}`, { dryRun: true });
      const binding = extractRacsPreviewBinding(preview);
      const operationId = binding ? newRolesAgentOperationId() : undefined;
      if (operationId) { writeInflightOperationIdRef.current = operationId; writeKindRef.current = "delete"; }
      return apiDelete<AccessWriteAck>(`/api/admin/agents/${userId}`,
        binding && operationId ? buildRacsWriteBody(binding, operationId, { dryRun: false }) : { dryRun: false });
    },
    onSuccess: async (result) => {
      if (!result || !(await confirmSavedActivation(result))) return;
      clearWriteRecovery();
      toast.success(`Agent ${userId} 已删除`);
      cancelAndInvalidate(queryKeys.adminAgents);
      cancelAndInvalidate(["admin", "tokens"]);
      cancelAndInvalidate(["admin", "roles", "list-page"]);
      navigateBackToList("deleted");
    },
    onError: (err: Error) => handleClassifiedWriteError(err)
  });

  const revokeTokenMutation = useMutation({
    mutationFn: (label: string) => apiDelete<{ written: boolean; revokedAt: string }>(`/api/admin/agents/${userId}/tokens/${encodeURIComponent(label)}`),
    onSuccess: (_, label) => {
      toast.success(`Token "${label}" 已撤销，新请求将立即拒绝。`);
      setSelectedTokenLabels((prev) => prev.filter((item) => item !== label));
      cancelAndInvalidate(queryKeys.adminAgents);
      cancelAndInvalidate(["admin", "agent", userId]);
      cancelAndInvalidate(["admin", "tokens"]);
    },
    onError: (err: Error) => toast.error(err.message)
  });

  const bulkRevokeMutation = useMutation({
    mutationFn: async (labels: string[]) => {
      for (const label of labels) {
        await apiDelete<{ written: boolean; revokedAt: string }>(
          `/api/admin/agents/${userId}/tokens/${encodeURIComponent(label)}`
        );
        // A later failure must not keep an already-revoked label selected.
        setSelectedTokenLabels((prev) => prev.filter((item) => item !== label));
      }
      return labels;
    },
    onSuccess: (labels) => {
      toast.success(`已撤销 ${labels.length} 个 Token，新请求将立即拒绝。`);
      setSelectedTokenLabels([]);
    },
    onError: (err: Error) => toast.error(err.message),
    // A batch can fail after earlier deletions committed: always refresh so a
    // partially revoked inventory never lingers in the cache.
    onSettled: () => {
      cancelAndInvalidate(queryKeys.adminAgents);
      cancelAndInvalidate(["admin", "agent", userId]);
      cancelAndInvalidate(["admin", "tokens"]);
    }
  });

  async function handleDelete() {
    const ok = await requestConfirm({
      translate: "no",
      title: "确认删除 Agent",
      description: `确认删除 Agent ${userId}？其凭据将被撤销。`,
      impactItems: [`将删除 Agent ${userId}`, "其凭据将被撤销"],
      confirmLabel: `确认删除 ${userId}`,
      tone: "danger"
    });
    if (!ok) return;
    deleteMutation.mutate();
  }

  async function handleRevokeToken(label: string) {
    const ok = await requestConfirm({
      translate: "no",
      title: "确认撤销 Token",
      description: `确定要撤销 token "${label}" 吗？`,
      impactItems: [`将撤销 Token「${label}」`, "新请求将立即拒绝"],
      confirmLabel: `确认撤销 ${label}`,
      tone: "danger"
    });
    if (!ok) return;
    revokeTokenMutation.mutate(label);
  }

  async function handleBulkRevoke() {
    if (selectedTokenLabels.length === 0) return;
    const count = selectedTokenLabels.length;
    const ok = await requestConfirm({
      translate: "no",
      title: "确认批量撤销 Token",
      description: `确定要撤销选中的 ${count} 个 Token 吗？`,
      impactItems: [`将撤销 ${count} 个 Token`, "新请求将立即拒绝"],
      confirmLabel: `确认撤销 ${count} 个 Token`,
      tone: "danger"
    });
    if (!ok) return;
    bulkRevokeMutation.mutate(selectedTokenLabels);
  }

  function toggleTokenSelection(label: string) {
    setSelectedTokenLabels((prev) =>
      prev.includes(label) ? prev.filter((item) => item !== label) : [...prev, label]
    );
  }

  function handleDiscardEdits() {
    clearEditForm();
    setDiffPreview(null);
    setConfirmSave(null);
  }

  function handleSave() {
    if (!agent) return;
    if (!canSavePatch) {
      if (!rolesReady) toast.error("请先完成角色列表读取，再保存此改动。");
      else toast.error(selectedRoleIds.length === 0 ? "至少选择 1 个角色" : "所选角色待修复，不能保存");
      return;
    }
    const constraintError = constraintRowsSaveError(agent);
    if (constraintError) {
      toast.error(constraintError);
      return;
    }
    const patch = buildPatch();
    if (Object.keys(patch).length === 0) {
      toast.message("没有可保存的修改");
      return;
    }
    if (patchChangesRole(patch, agent) || patch.constraints !== undefined) {
      confirmPreviewMutation.mutate(patch);
    } else {
      directSaveMutation.mutate(patch);
    }
  }

  function handleViewDiff() {
    if (!agent || !canSavePatch) return;
    const constraintError = constraintRowsSaveError(agent);
    if (constraintError) {
      toast.error(constraintError);
      return;
    }
    previewMutation.mutate({ patch: buildPatch() });
  }

  // Normalize unknown ?tab= values to info via URL replace.
  useEffect(() => {
    const rawTab = new URLSearchParams(location.search).get("tab");
    if (rawTab && !["info", "tokens", "permissions", "diff"].includes(rawTab)) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete("tab");
        return next;
      }, { replace: true, state: location.state });
    }
  }, [location.search, location.state, setSearchParams]);

  // beforeunload guard when there are unsaved edits.
  useEffect(() => {
    if (!hasEdits && !pendingOperation) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasEdits, pendingOperation]);

  // Capture-phase <a> intercept: prompt when navigating away from this agent's page.
  useEffect(() => {
    if (!hasEdits && !pendingOperation) return;
    const agentPathname = `/admin/agents/${userId}`;
    function onCapture(e: MouseEvent) {
      const anchor = (e.target as Element).closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (!href) return;
      try {
        const url = new URL(href, window.location.href);
        if (url.pathname === agentPathname) return;
      } catch {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const isReturnLink = anchor.hasAttribute("data-agent-detail-return");
      setPendingNavTarget(isReturnLink ? returnNavRef.current : { href });
      setLeaveConfirmVisible(true);
    }
    document.addEventListener("click", onCapture, true);
    return () => document.removeEventListener("click", onCapture, true);
  }, [hasEdits, userId, pendingOperation]);

  const formalRoleOptions = (rolesData?.roles ?? []).filter((role) => role.source !== "template");
  const savedRoleIds = agent ? agentRoleIds(agent) : [];
  const selectedRoleIds = editRoles ?? savedRoleIds;
  const allowEmptyRoles = Boolean(agent?.allow) && savedRoleIds.length === 0 && !agent?.roleResolutionError;
  const rolesLoading = rolesPending || (rolesError && rolesFetching);
  const rolesReady = !rolesLoading && !rolesError && rolesData !== undefined;
  const roleSelectionValid = roleSelectionSavable(selectedRoleIds, formalRoleOptions, allowEmptyRoles);
  const metadataOnly = (editName !== null || editNote !== null)
    && editEnabled === null && editRoles === null && !constraintsDirty;
  const unchangedRoleConflict = Boolean(agent?.roleResolutionError) && editRoles === null;
  const canSavePatch = !unchangedRoleConflict && (rolesReady
    ? roleSelectionValid
    : metadataOnly && (rolesData === undefined || roleSelectionValid));

  // Cmd+S / Ctrl+S mirrors the sticky-bar save action (low-risk one-step or role confirm).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key.toLowerCase() !== "s") return;
      if (!agent || !hasEdits) return;
      e.preventDefault();
      handleSave();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent, hasEdits, editName, editNote, editEnabled, editRoles, editConstraints, version, canSavePatch, rolesReady]);

  const roleCapabilityQuery = useQuery({
    queryKey: ["admin", "agent", userId, "role-capability", selectedRoleIds.join("\n")],
    enabled: Boolean(userId && rolesReady && editRoles && editRoles.length > 0 && roleSelectionValid),
    queryFn: () => apiPatch<PatchDryRunResponse>(`/api/admin/agents/${userId}`, {
      dryRun: true,
      patch: { roles: editRoles ?? [] }
    })
  });

  function readConstraintGrants(): ConstraintGrantState {
    if (selectedRoleIds.length === 0) return { kind: "no-role" };
    if (editRoles !== null) {
      if (!roleSelectionSavable(editRoles, formalRoleOptions, false)) return { kind: "no-role" };
      if (roleCapabilityQuery.isError) return { kind: "error" };
      if (!roleCapabilityQuery.data) return { kind: "loading" };
      return {
        kind: "ready",
        groups: groupGrantedSources(roleCapabilityQuery.data.effectivePermissions?.sources ?? [])
      };
    }
    return {
      kind: "ready",
      groups: groupGrantedSources(agent?.effectivePermissions?.sources ?? [])
    };
  }

  function constraintRowsSaveError(currentAgent: Agent): string | null {
    const rows = editConstraints ?? constraintsFromAgent(currentAgent);
    if (rows.length === 0) return null;
    const grants = readConstraintGrants();
    if (grants.kind === "loading") return "正在读取该角色已授权的表，请稍后再保存";
    if (grants.kind !== "ready") return "行限制引用的表不在当前角色授权中";
    return validateConstraintsForm(rows, grants.groups);
  }

  if (isLoading) {
    return (
      <div data-testid="agent-detail-read-loading">
        <AsyncRegion status="pending" label="Agent 详情" minHeight={320} />
      </div>
    );
  }
  if (error || !agent) {
    const notFound = error instanceof ApiError && error.httpStatus === 404 && error.code === "AGENT_NOT_FOUND";
    return <section className="pl-notice" role="alert" data-testid={notFound ? "agent-detail-not-found" : "agent-detail-read-error"}>
      <p className="notranslate" translate="no">{notFound ? "未找到该 Agent" : error ? userFacingApiErrorMessage(error) : "Agent 详情数据不完整，请重试。"}</p>
      <div className="mt-3 flex gap-2">
        <Link
          className="pl-btn pl-btn--secondary"
          to={returnHref}
          state={
            returnSnapshot
              ? buildAgentListReturnState(returnSnapshot.token, notFound ? "not_found" : undefined)
              : undefined
          }
          data-agent-detail-return="true"
        >
          返回 <span className="notranslate" translate="no">Agent</span>
        </Link>
        {!notFound && <button type="button" className="pl-btn pl-btn--secondary" disabled={isFetching} onClick={() => void refetch()}>重试</button>}
      </div>
    </section>;
  }

  const formalRoles = formalRoleOptions;
  const extraRoleIds = rolesReady
    ? [
        ...savedRoleIds,
        ...(agent.declaredRole ? [agent.declaredRole] : []),
        ...(agent.declaredRoles ?? [])
      ]
    : [];
  const showLucyAdminWarning = selectedRoleIds.some((roleId) => {
    const match = formalRoles.find((role) => role.id === roleId);
    return isLucyAdminDataPlaneRole(match) || isCatalogExplorerRoleId(roleId);
  });
  // Spec 149 §6 / SC-23 — 绑定运维问数角色时的警示。
  const showOpsEvidenceWarning = selectedRoleIds.some((roleId) => roleId === OPS_EVIDENCE_ROLE_ID || isUsageAnalystRoleId(roleId));
  const effective = editRoles !== null
    ? roleCapabilityQuery.data?.effectivePermissions
    : agent.effectivePermissions;
  const legacyWildcard = agent.allow?.tables?.includes("*") || agent.allow?.tools?.includes("*");
  const constraintRows = editConstraints !== null ? editConstraints : constraintsFromAgent(agent);
  const grantState = readConstraintGrants();
  const constraintGroups = grantState.kind === "ready" ? grantState.groups : [];
  const addBlockReason = constraintAddBlockReason(grantState);
  const groupedSources = effective ? groupSourcesByConnectionAndSchema(effective.sources) : [];
  const dryRunEffective = diffPreview?.effectivePermissions ?? confirmSave?.effectivePermissions;
  // REQ-0378 — read-only projection of MCP tool names for the permission preview.
  // Role IDs (`effective.roleIds`, `agentRoleIds(agent)`) are never projected.
  const effectiveToolGroups = effective ? groupToolsByCapability(effective.tools, toolIndex) : [];
  const effectiveMappedToolCount = effectiveToolGroups.filter((group) => group.capabilityId !== null).length;
  const effectiveUnmappedToolCount = effectiveToolGroups.filter((group) => group.capabilityId === null).length;
  const hasToolProjection = toolIndex.hasCapabilityMetadata;

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: "info", label: "基本信息" },
    { key: "tokens", label: "Token" },
    { key: "permissions", label: "权限预览" },
    { key: "diff", label: "变更预览" }
  ];

  return (
    <div className="pl-page-stack">
      <PageHeader
        title={<span className="pl-page-header-title-text notranslate" translate="no" title={agent.name}>{agent.name}</span>}
        backAction={
          <Link
            to={returnHref}
            state={returnState}
            className="pl-page-header-back"
            data-agent-detail-return="true"
          >
            ‹ 返回 <span className="notranslate" translate="no">Agent</span>
          </Link>
        }
        description="编辑显示名、备注或启用状态后可一步保存；变更角色需确认变更 diff。Cmd+S / Ctrl+S 保存。"
        actions={
          <>
            <Link
              to={`/admin/mcp-playground?agentId=${encodeURIComponent(agent.id)}&mode=dry-run`}
              className="pl-btn pl-btn--secondary text-sm notranslate"
              translate="no"
              data-testid="agent-detail-mcp-playground"
            >
              在 MCP 调试台试调
            </Link>
            <Link to={`/admin/config-audit?targetId=${encodeURIComponent(agent.id)}`} className="pl-btn pl-btn--secondary text-sm">
              变更历史
            </Link>
            <button
              type="button"
              className="pl-btn pl-btn--danger text-sm"
              onClick={handleDelete}
              disabled={deleteMutation.isPending}
            >
              删除
            </button>
          </>
        }
      />

      <AccessWriteRecoveryPanel
        error={writeRecoveryError}
        pending={pendingOperation}
        compare={
          agent && userId && writeRecoveryError && shouldOfferThreeWayCompare(writeRecoveryError.kind)
            ? {
                baseline: {
                  title: "原始值",
                  draft: agentSnapshotRoleDraft(editingAgent ?? agent, userId),
                  fields: agentCompareFields(editingAgent ?? agent),
                  subtitle: "加载时的基线"
                },
                mine: {
                  title: "我的修改",
                  draft: agentSnapshotRoleDraft(currentAgentView() ?? agent, userId),
                  fields: agentCompareFields(currentAgentView() ?? agent)
                },
                current: compareCurrentAgent
                  ? { title: "当前值", draft: agentSnapshotRoleDraft(compareCurrentAgent, userId), fields: agentCompareFields(compareCurrentAgent) }
                  : null,
                draftMatchesCurrent: compareDraftMatchesCurrent
              }
            : null
        }
        onDismiss={clearWriteRecovery}
        onRepreview={() => {
          clearWriteRecovery();
          const patch = buildPatch();
          if (Object.keys(patch).length) previewMutation.mutate({ patch, refreshBaseline: true });
        }}
        onRefreshCurrent={() => void refreshCurrentAgentForCompare()}
        onRecheckStatus={() => void recheckPendingOperation()}
        onDiscardDraft={handleDiscardEdits}
      />

      <PolicyDegradeNotice
        scope={{
          agentId: agent.id,
          agentNames: { [agent.id]: agent.name }
        }}
      />

      <div className="pl-admin-tabbar" role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            aria-controls={`tab-panel-${tab.key}`}
            id={`tab-${tab.key}`}
            className={`pl-admin-tab ${activeTab === tab.key ? "pl-admin-tab--active" : ""}`}
            onClick={() => goToTab(tab.key)}
          >
            {tab.key === "tokens" ? <span className="notranslate" translate="no">{tab.label}</span> : tab.label}
            {tab.key === "diff" && diffPreview && (
              <StatusPill tone="warning" variant="soft" size="xs" className="ml-2">
                待保存
              </StatusPill>
            )}
          </button>
        ))}
      </div>

      <div className="pl-admin-tab-panel" role="tabpanel" id={`tab-panel-${activeTab}`} aria-labelledby={`tab-${activeTab}`}>
        {activeTab === "info" && (
          <div className="grid gap-4 max-w-3xl pb-32">
            <div className="grid gap-4 max-w-md">
              <div className="grid gap-1">
                <span className="text-sm text-fg-muted">用户 ID（不可改）</span>
                <span className="font-mono text-sm notranslate" translate="no">{agent.id}</span>
              </div>
              <label className="grid gap-1">
                <span className="text-sm font-medium">显示名</span>
                <input
                  className="pl-input notranslate"
                  translate="no"
                  value={editName !== null ? editName : agent.name}
                  onChange={(e) => updateEditName(e.target.value)}
                />
              </label>
              <label className="grid gap-1">
                <span className="text-sm font-medium">备注</span>
                <textarea
                  className="pl-input"
                  rows={3}
                  value={editNote !== null ? editNote : (agent.note ?? "")}
                  onChange={(e) => updateEditNote(e.target.value)}
                />
              </label>
              <div className="grid gap-1">
                <span className="text-sm font-medium">状态</span>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={editEnabled !== null ? editEnabled : agent.enabled}
                    onChange={(e) => updateEditEnabled(e.target.checked)}
                  />
                  启用
                </label>
              </div>
              <div className="grid gap-2">
                {rolesLoading ? (
                  <span className="text-xs text-fg-muted" data-testid="agent-roles-loading">
                    正在加载角色…
                  </span>
                ) : rolesError ? (
                  <div className="grid gap-2" data-testid="agent-roles-error" role="alert">
                    <p className="text-xs text-danger">角色列表加载失败。{formatListLoadError(rolesQueryError)}</p>
                    <Button variant="secondary" className="justify-self-start text-xs" onClick={() => void refetchRoles()}>
                      重试
                    </Button>
                  </div>
                ) : (
                  <AgentRoleField
                    roles={formalRoles}
                    selected={selectedRoleIds}
                    extraIds={extraRoleIds}
                    onChange={updateEditRoles}
                    header={
                      <Link to="/admin/roles" className="text-xs text-accent hover:underline" aria-label="管理角色">
                        管理角色 →
                      </Link>
                    }
                  />
                )}
                {agent.roleResolutionError && (
                  <div className="text-xs text-warning">
                    当前角色声明冲突，请重新选择至少 1 个角色后再保存。
                  </div>
                )}
                {rolesReady && !roleSelectionValid && (
                  <span className="text-xs text-warning">
                    {selectedRoleIds.length === 0 ? "至少选择 1 个角色" : "所选角色待修复，不能保存"}
                  </span>
                )}
                {savedRoleIds.length === 0 && agent.allow && (
                  <span className="text-xs text-fg-muted">
                    旧 ACL 只读兼容；保存角色后会移除该 <span className="notranslate" translate="no">Agent</span> 的 legacy allow。
                  </span>
                )}
                {showLucyAdminWarning && <LucyAdminRoleWarning />}
                {showOpsEvidenceWarning && (
                  <div
                    className="rounded-md border border-warning-strong bg-warning-soft p-3 text-sm text-warning-strong"
                    data-testid="agent-ops-evidence-role-warning"
                  >
                    {OPS_EVIDENCE_ROLE_WARNING}
                  </div>
                )}
                {editRoles !== null && (
                  <AgentRoleCapability
                    loading={roleCapabilityQuery.isFetching}
                    error={roleCapabilityQuery.error ? (roleCapabilityQuery.error as Error).message : undefined}
                    permissions={roleCapabilityQuery.data?.effectivePermissions}
                    toolIndex={toolIndex}
                  />
                )}
              </div>
            </div>

            <div className="pl-card grid gap-3" data-testid="agent-constraints-editor">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">个人行限制</span>
                    <span
                      className="text-xs text-fg-muted font-mono notranslate"
                      translate="no"
                    >
                      constraints
                    </span>
                    <span
                      className="cursor-help text-xs text-fg-muted"
                      data-testid="agent-constraints-caveat-tooltip"
                      title={PERSONAL_CONSTRAINT_CAVEAT}
                      aria-label={PERSONAL_CONSTRAINT_CAVEAT}
                    >
                      ⓘ
                    </span>
                  </div>
                  {constraintRows.length > 0 ? (
                    <p className="text-xs text-fg-muted mt-1">
                      {usesCatalogBoundContext(selectedRoleIds, formalRoles)
                        ? PERSONAL_CONSTRAINT_CATALOG_BOUND_HELP
                        : PERSONAL_CONSTRAINT_DEFAULT_HELP}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="pl-btn pl-btn--ghost text-xs"
                    disabled={addBlockReason !== null}
                    onClick={() =>
                      updateEditConstraints([
                        ...constraintRows,
                        blankConstraint(constraintGroups)
                      ])
                    }
                  >
                    添加行限制
                  </button>
                  {constraintRows.length > 0 && (
                    <button
                      type="button"
                      className="pl-btn pl-btn--ghost text-xs"
                      onClick={() => updateEditConstraints([])}
                    >
                      清除全部
                    </button>
                  )}
                </div>
              </div>

              {addBlockReason ? (
                <p className="text-xs text-fg-muted">{addBlockReason}</p>
              ) : null}

              {constraintRows.length === 0 ? (
                <p className="text-sm text-fg-muted" data-testid="agent-constraints-empty">
                  未设置
                </p>
              ) : (
                <ul className="grid gap-4">
                  {constraintRows.map((row, idx) => {
                    const names = constraintNameList(row.names);
                    const group = grantState.kind === "ready" ? matchingGrantGroup(row, constraintGroups) : undefined;
                    const groupStale = grantState.kind === "ready" && Boolean(row.connection.trim()) && !group;
                    const staleNames = group
                      ? names.filter((name) => !group.sourceNames.includes(name))
                      : names;
                    const groupKey = group ? `${group.connectionId}\0${group.schema}` : "";
                    return (
                    <li key={idx} className="grid gap-2 rounded-md border border-border-default p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">行限制 {idx + 1}</span>
                        <button
                          type="button"
                          className="pl-btn pl-btn--ghost text-xs"
                          onClick={() => updateEditConstraints(constraintRows.filter((_, i) => i !== idx))}
                        >
                          删除
                        </button>
                      </div>
                      {grantState.kind === "loading" ? (
                        <p className="text-xs text-fg-muted">正在读取该角色已授权的表。</p>
                      ) : null}
                      {grantState.kind === "ready" && constraintGroups.length > 1 && !groupStale ? (
                        <label className="grid gap-1 text-xs">
                          <span>已授权来源</span>
                          <select
                            className="pl-input text-xs notranslate"
                            translate="no"
                            value={groupKey}
                            onChange={(e) => {
                              const nextGroup = constraintGroups.find(
                                (item) => `${item.connectionId}\0${item.schema}` === e.target.value
                              );
                              if (!nextGroup) return;
                              const kept = names.filter((name) => nextGroup.sourceNames.includes(name));
                              const next = [...constraintRows];
                              next[idx] = {
                                ...row,
                                connection: nextGroup.connectionId,
                                schema: nextGroup.schema,
                                names: kept.join(", ")
                              };
                              updateEditConstraints(next);
                            }}
                          >
                            <option value="" disabled className="notranslate" translate="no">选择连接与 schema</option>
                            {constraintGroups.map((item) => (
                              <option
                                key={`${item.connectionId}\0${item.schema}`}
                                value={`${item.connectionId}\0${item.schema}`}
                              >
                                {item.schema ? `${item.connectionId} · ${item.schema}` : item.connectionId}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                      {group ? (
                        <div className="grid gap-2">
                          {constraintGroups.length === 1 ? (
                            <p className="text-xs text-fg-muted">
                              <span className="notranslate" translate="no">{group.connectionId}</span>
                              {group.schema ? (
                                <>
                                  {" · "}
                                  <span className="notranslate" translate="no">{group.schema}</span>
                                </>
                              ) : null}
                            </p>
                          ) : null}
                          <fieldset className="grid gap-1">
                            <legend className="text-xs text-fg-muted">已授权的表</legend>
                            {group.sourceNames.map((sourceName) => (
                              <label key={sourceName} className="flex items-center gap-2 text-xs">
                                <input
                                  type="checkbox"
                                  checked={names.includes(sourceName)}
                                  onChange={(e) => {
                                    const nextNames = e.target.checked
                                      ? (names.includes(sourceName) ? names : [...names, sourceName])
                                      : names.filter((name) => name !== sourceName);
                                    const next = [...constraintRows];
                                    next[idx] = { ...row, names: nextNames.join(", ") };
                                    updateEditConstraints(next);
                                  }}
                                />
                                <span className="notranslate" translate="no">{sourceName}</span>
                              </label>
                            ))}
                          </fieldset>
                        </div>
                      ) : null}
                      {groupStale ? (
                        <p className="text-xs text-warning">
                          <span className="notranslate" translate="no">{row.connection}</span>
                          {row.schema ? (
                            <>
                              {" · "}
                              <span className="notranslate" translate="no">{row.schema}</span>
                            </>
                          ) : null}
                          {" "}已失效
                        </p>
                      ) : null}
                      {(grantState.kind === "ready" ? (groupStale ? names : staleNames) : []).map((sourceName) => (
                        <div key={sourceName} className="flex flex-wrap items-center gap-2 text-xs text-warning">
                          <span className="notranslate" translate="no">{sourceName}</span>
                          <span>已失效</span>
                          <button
                            type="button"
                            className="pl-btn pl-btn--ghost text-xs"
                            aria-label={`移除已失效的 ${sourceName}`}
                            onClick={() => {
                              const next = [...constraintRows];
                              next[idx] = {
                                ...row,
                                names: names.filter((name) => name !== sourceName).join(", ")
                              };
                              updateEditConstraints(next);
                            }}
                          >
                            移除
                          </button>
                        </div>
                      ))}
                      <div className="grid gap-2">
                        <div className="text-xs text-fg-muted">
                          谓词（同组 AND；op 仅
                          <span className="mx-1 font-mono notranslate" translate="no">eq</span>/
                          <span className="mx-1 font-mono notranslate" translate="no">in</span>）
                        </div>
                        {row.predicates.map((pred, predIdx) => (
                          <div key={predIdx} className="grid gap-2 sm:grid-cols-[1fr_6rem_1fr_auto] items-end">
                            <label className="grid gap-1 text-xs">
                              <span>字段</span>
                              <input
                                className="pl-input font-mono text-xs"
                                value={pred.field}
                                onChange={(e) => {
                                  const predicates = [...row.predicates];
                                  predicates[predIdx] = { ...pred, field: e.target.value };
                                  const next = [...constraintRows];
                                  next[idx] = { ...row, predicates };
                                  updateEditConstraints(next);
                                }}
                              />
                            </label>
                            <label className="grid gap-1 text-xs">
                              <span className="notranslate" translate="no">op</span>
                              <select
                                className="pl-input text-xs notranslate"
                                translate="no"
                                value={pred.op}
                                onChange={(e) => {
                                  const op = e.target.value === "in" ? "in" : "eq";
                                  const predicates = [...row.predicates];
                                  predicates[predIdx] = {
                                    ...pred,
                                    op,
                                    value: op === "eq" ? pred.value : "",
                                    values: op === "in" ? pred.values : [],
                                    inText: op === "in" ? (pred.inText ?? "") : null
                                  };
                                  const next = [...constraintRows];
                                  next[idx] = { ...row, predicates };
                                  updateEditConstraints(next);
                                }}
                              >
                                <option value="eq">eq</option>
                                <option value="in">in</option>
                              </select>
                            </label>
                            <label className="grid gap-1 text-xs">
                              <span>{pred.op === "in" ? "取值列表（逗号分隔）" : "取值"}</span>
                              {pred.op === "eq" ? (
                                <input
                                  className="pl-input font-mono text-xs"
                                  value={formatConstraintScalar(pred.value)}
                                  onChange={(e) => {
                                    // Text input yields string; typed scalars preserved until edited.
                                    const predicates = [...row.predicates];
                                    predicates[predIdx] = { ...pred, value: e.target.value };
                                    const next = [...constraintRows];
                                    next[idx] = { ...row, predicates };
                                    updateEditConstraints(next);
                                  }}
                                />
                              ) : (
                                <input
                                  className="pl-input font-mono text-xs"
                                  value={
                                    pred.inText !== null
                                      ? pred.inText
                                      : pred.values.map(formatConstraintScalar).join(",")
                                  }
                                  onChange={(e) => {
                                    // Spec 100 — no trim on values; keep draft until serialize.
                                    const predicates = [...row.predicates];
                                    predicates[predIdx] = { ...pred, inText: e.target.value };
                                    const next = [...constraintRows];
                                    next[idx] = { ...row, predicates };
                                    updateEditConstraints(next);
                                  }}
                                />
                              )}
                            </label>
                            <button
                              type="button"
                              className="pl-btn pl-btn--ghost text-xs"
                              disabled={row.predicates.length <= 1}
                              onClick={() => {
                                const next = [...constraintRows];
                                next[idx] = {
                                  ...row,
                                  predicates: row.predicates.filter((_, i) => i !== predIdx)
                                };
                                updateEditConstraints(next);
                              }}
                            >
                              删谓词
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          className="pl-btn pl-btn--ghost text-xs w-fit"
                          onClick={() => {
                            const next = [...constraintRows];
                            next[idx] = {
                              ...row,
                              predicates: [...row.predicates, { ...EMPTY_CONSTRAINT_PRED }]
                            };
                            updateEditConstraints(next);
                          }}
                        >
                          添加谓词
                        </button>
                      </div>
                    </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}

        {activeTab === "tokens" && (
          <div className="grid gap-4 max-w-3xl">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-fg-muted">
                <span className="notranslate" translate="no">当前活跃 token：{agent.tokens.length} 个</span>。可按设备或客户端吊销。已吊销的凭据可在变更历史中查询。
              </p>
              <div className="flex flex-wrap gap-2">
                {selectedTokenLabels.length > 0 ? (
                  <button
                    type="button"
                    className="pl-btn pl-btn--danger text-sm notranslate"
                    translate="no"
                    onClick={handleBulkRevoke}
                    disabled={bulkRevokeMutation.isPending}
                    aria-label={`批量撤销 ${selectedTokenLabels.length} 个 Token`}
                  >
                    撤销选中（{selectedTokenLabels.length}）
                  </button>
                ) : null}
                <Link
                  to={`/admin/agents/${userId}/tokens/new`}
                  className="pl-btn pl-btn--primary text-sm notranslate"
                  translate="no"
                  aria-label="生成新 Token"
                >
                  + 生成新 <span className="notranslate" translate="no">Token</span>
                </Link>
              </div>
            </div>
            {agent.tokens.length === 0 ? (
              <p className="text-sm text-fg-muted">暂无凭据，点「生成新 <span className="notranslate" translate="no">Token</span>」创建。</p>
            ) : (
              <ul
                className="m-0 list-none divide-y divide-border-default rounded-md border border-border-default bg-bg-surface p-0"
                data-testid="agent-token-list"
              >
                {agent.tokens.map((token) => {
                  const contextParts = tokenContextParts(token);
                  return (
                    <li
                      key={token.hash}
                      data-testid={`agent-token-row-${token.label}`}
                      className="flex items-start gap-3 px-4 py-3"
                    >
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={selectedTokenLabels.includes(token.label)}
                        onChange={() => toggleTokenSelection(token.label)}
                        aria-label={`选择 ${token.label}`}
                      />
                      <div className="grid min-w-0 flex-1 gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium notranslate" translate="no">{token.label}</span>
                          <span className="pl-status-badge pl-status-done">活跃</span>
                          {token.protocols_corrupted ? (
                            <span className="pl-status-badge pl-status-validation_failed text-xs">协议异常（已隔离）</span>
                          ) : (
                            (token.protocols && token.protocols.length > 0 ? token.protocols : (["mcp"] as const)).map((proto) => (
                              <span key={proto} className="pl-badge text-xs" data-testid={`agent-token-protocol-${proto}`}>
                                {proto === "mcp" ? <span className="notranslate" translate="no">MCP</span> : "语义数据 API"}
                              </span>
                            ))
                          )}
                        </div>
                        {contextParts.length > 0 ? (
                          <div className="truncate text-xs text-fg-muted">
                            {contextParts.map((part, index) => (
                              <span key={part.key}>
                                {index > 0 ? " · " : null}
                                {part.label ? <span>{part.label} </span> : null}
                                <span className="notranslate" translate="no">{part.value}</span>
                              </span>
                            ))}
                          </div>
                        ) : null}
                        <div className="text-xs text-fg-muted">
                          <span>创建 {token.created}</span>
                          {token.expires_at ? <span> · 过期 {token.expires_at}</span> : null}
                          <span>
                            {" · "}最近访问{" "}
                            {token.last_used ? new Date(token.last_used).toLocaleString("zh-CN") : "尚未访问"}
                          </span>
                          {token.last_tool ? (
                            <span>
                              {" · "}
                              <span className="notranslate" translate="no">{token.last_tool}</span>
                            </span>
                          ) : null}
                          {token.last_outcome ? (
                            <span>
                              {" · "}
                              <span className="notranslate" translate="no">{token.last_outcome}</span>
                            </span>
                          ) : null}
                        </div>
                        <details className="text-xs text-fg-muted">
                          <summary className="cursor-pointer select-none">安全信息 / 技术详情</summary>
                          <div className="mt-1 grid gap-1 pl-2">
                            <div>
                              访问 IP：
                              <span className="notranslate font-mono" translate="no">
                                {token.last_ip ?? "—"}
                              </span>
                              {token.distinct_ips_7d != null && token.distinct_ips_7d > 1 ? (
                                <span className="text-warning"> · 近 7 日 {token.distinct_ips_7d} 个 <span className="notranslate" translate="no">IP</span></span>
                              ) : null}
                            </div>
                            {token.last_user_agent ? (
                              <div className="truncate" title={token.last_user_agent}>
                                <span className="notranslate" translate="no">User-Agent</span>：
                                <span className="notranslate" translate="no">{token.last_user_agent}</span>
                              </div>
                            ) : null}
                            <div className="font-mono notranslate" translate="no">
                              hash: [REDACTED]
                            </div>
                            <button
                              type="button"
                              className="pl-btn pl-btn--ghost w-fit text-xs"
                              onClick={() => void copyTextWithToast(token.hash, { successMessage: "Hash 已复制" })}
                              aria-label={`复制 ${token.label} 的 hash`}
                            >
                              复制 hash
                            </button>
                          </div>
                        </details>
                      </div>
                      <div className="flex shrink-0 flex-col gap-2">
                        <button
                          type="button"
                          className="pl-btn pl-btn--ghost text-xs"
                          data-testid={`agent-token-renew-${token.label}`}
                          onClick={() => setRenewingTokenLabel(token.label)}
                          aria-label={`续期 ${token.label}`}
                        >
                          续期
                        </button>
                        <button
                          type="button"
                          className="pl-btn pl-btn--danger text-xs notranslate"
                          translate="no"
                          onClick={() => handleRevokeToken(token.label)}
                          aria-label={`撤销 ${token.label}`}
                        >
                          撤销 <span className="notranslate" translate="no">Token</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {renewingTokenLabel && userId ? (
              <RenewTokenDialog
                userId={userId}
                label={renewingTokenLabel}
                onClose={() => setRenewingTokenLabel(null)}
                onSuccess={() => {
                  cancelAndInvalidate(queryKeys.adminAgents);
                  cancelAndInvalidate(["admin", "agent", userId]);
                  cancelAndInvalidate(["admin", "tokens"]);
                }}
              />
            ) : null}
          </div>
        )}

        {activeTab === "permissions" && (
          <div data-testid="permissions-tree" className="grid gap-4 max-w-3xl pb-32">
            {/* Lucy v0.25 P1-2 §4.1 —「权限预览」首屏的授权摘要（只读投影）。 */}
            <AuthorizationSummarySection
              kind="agent"
              id={userId ?? ""}
              title="授权摘要"
              testId="agent-authorization-summary"
              toolIndex={toolIndex}
            />
            <p className="text-xs text-fg-muted" data-testid="permission-scope-notice">
              下方权限仅表示配置范围，不是实际会话的{" "}
              <span className="notranslate" translate="no">tools/list</span> 清单；本次会话未核验。
            </p>
            <div className="pl-card">
              <div className="text-sm font-medium">当前角色</div>
              <div className="text-sm text-fg-muted mt-1">
                <span className="notranslate" translate="no">
                  {(effective?.roleIds ?? selectedRoleIds).join(", ") || "旧 ACL"}
                </span>
                {legacyWildcard ? " · legacy wildcard" : ""}
              </div>
              {agent.permissionWarnings && agent.permissionWarnings.length > 0 && (
                <ul className="text-sm text-danger mt-2 list-disc pl-5">
                  {agent.permissionWarnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
            {effective ? (
              <div className="grid gap-4">
                <div>
                  <p className="text-xs font-semibold tracking-wider text-fg-muted uppercase mb-2">权限摘要</p>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="pl-metric-card">
                      <span>工具</span>
                      <strong>{hasToolProjection ? effectiveMappedToolCount : effective.tools.length}</strong>
                      <small>{effective.roleIds.join(", ") || "legacy"}</small>
                      {hasToolProjection && effective.tools.length > 0 ? (
                        <small data-testid="effective-tool-count-detail">
                          {`${effective.tools.length} 个配置项${effectiveUnmappedToolCount > 0 ? ` · ${effectiveUnmappedToolCount} 个未映射` : ""}`}
                        </small>
                      ) : null}
                    </div>
                    <div className="pl-metric-card"><span>连接</span><strong>{effective.connections.length}</strong><small>{effective.connections.join(", ") || "—"}</small></div>
                    <div className="pl-metric-card"><span className="notranslate" translate="no">Source</span><strong>{effective.sources.length}</strong><small>{effective.snapshotHash.slice(0, 12)}</small></div>
                  </div>
                </div>
                <div className="grid gap-2">
                  <div className="text-sm font-medium notranslate" translate="no">连接 / Schema / Source / Table</div>
                  {groupedSources.length === 0 ? (
                    <p className="text-sm text-fg-muted">无可展开 source。</p>
                  ) : (
                    <ul className="grid gap-3 pl-2">
                      {groupedSources.map((connGroup) => (
                        <li key={connGroup.connectionId} className="grid gap-2">
                          <div className="flex items-center gap-2">
                            <span className="pl-status-badge pl-status-included">{connGroup.connectionId}</span>
                            <span className="text-xs text-fg-muted">连接</span>
                          </div>
                          <ul className="grid gap-2 pl-4">
                            {connGroup.schemas.map((schemaGroup) => (
                              <li key={`${connGroup.connectionId}:${schemaGroup.schema}`} className="grid gap-1">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-sm">{schemaGroup.schema}</span>
                                  <span className="text-xs text-fg-muted notranslate" translate="no">Schema</span>
                                </div>
                                <ul className="grid gap-1 pl-4">
                                  {schemaGroup.sources.map((sourceGroup) => (
                                    <li
                                      key={`${connGroup.connectionId}:${schemaGroup.schema}:${sourceGroup.sourceName}`}
                                      className="font-mono text-xs text-fg-muted"
                                    >
                                      {sourceGroup.sourceName}
                                      {sourceGroup.tables.length > 0 && (
                                        <ul className="pl-4">
                                          {sourceGroup.tables.map((tbl) => (
                                            <li key={tbl}>
                                              <span>{tbl}</span>
                                            </li>
                                          ))}
                                        </ul>
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              </li>
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="grid gap-2">
                  <div className="text-sm font-medium">允许的 <span className="notranslate" translate="no">MCP</span> 工具</div>
                  <div className="flex flex-wrap gap-2" data-testid="effective-tools-list">
                    {effective.tools.length === 0 ? (
                      <span className="text-sm text-fg-muted">—</span>
                    ) : hasToolProjection ? (
                      effectiveToolGroups.map((group) => {
                        const aliasKeys = group.recordedKeys.filter((key) => key !== group.primaryName);
                        return (
                          <span
                            key={group.key}
                            className="pl-status-badge pl-status-included notranslate inline-flex flex-wrap items-center gap-1"
                            translate="no"
                            title={group.recordedKeys.join(", ")}
                            data-testid={`effective-tool-${group.primaryName}`}
                            data-config-keys={group.recordedKeys.join(",")}
                          >
                            <span className="notranslate" translate="no">{group.primaryName}</span>
                            {aliasKeys.length > 0 ? (
                              <span className="notranslate text-[11px] opacity-80" translate="no">{`（原键 ${aliasKeys.join("、")}）`}</span>
                            ) : null}
                            {group.configItemCount > 1 ? (
                              <span className="notranslate text-[11px] opacity-80" translate="no">{`· ${group.configItemCount} 项`}</span>
                            ) : null}
                            {group.isUnmapped ? (
                              <span className="notranslate text-[11px]" translate="no">未映射</span>
                            ) : null}
                          </span>
                        );
                      })
                    ) : (
                      effective.tools.map((tool) => <span key={tool} className="pl-status-badge pl-status-included">{tool}</span>)
                    )}
                  </div>
                </div>
                <div className="grid gap-2" data-testid="capability-preview">
                  <div className="text-sm font-medium">数据能力</div>
                  {(effective.capabilities?.length ?? 0) === 0 ? (
                    <p className="text-sm text-fg-muted">
                      {legacyWildcard
                        ? "legacy tables:* — capability 列表为空（按设计）。"
                        : "无 DataPlane capability。"}
                    </p>
                  ) : (
                    <>
                      <ul className="grid gap-1 text-sm">
                        {effective.capabilities!.map((cap) => {
                          const display = hasToolProjection ? formatToolDisplay(cap.tool, toolIndex) : null;
                          return (
                          <li key={`${cap.tool}:${cap.sourceKey}`}>
                            {display ? (
                              <>
                                <span className="notranslate" translate="no">{display.primaryName}</span>
                                {display.isLegacyAlias ? (
                                  <span className="notranslate text-[11px] text-fg-muted" translate="no">{`（原键 ${cap.tool}）`}</span>
                                ) : null}
                                {display.isUnmapped ? (
                                  <span className="notranslate text-[11px] text-fg-muted" translate="no">未映射</span>
                                ) : null}
                              </>
                            ) : (
                              <span className="notranslate" translate="no">{cap.tool}</span>
                            )}
                            {" × "}
                            <span className="notranslate" translate="no">{cap.sourceKey}</span>
                            {cap.constraintsSummary ? (
                              <span className="notranslate" translate="no">{` · constraints=${cap.constraintsSummary}`}</span>
                            ) : null}
                            {cap.protected ? " · protected" : ""}
                          </li>
                          );
                        })}
                      </ul>
                      <details>
                        <summary className="text-xs text-fg-muted cursor-pointer select-none">技术详情</summary>
                        <div className="mt-2 grid gap-1">
                          {effective.capabilityDigest ? (
                            <div className="font-mono text-xs notranslate" translate="no">
                              {`digest=${effective.capabilityDigest}`}
                            </div>
                          ) : null}
                          <ul className="grid gap-1 font-mono text-xs">
                            {effective.capabilities!.map((cap) => (
                              <li key={`tech:${cap.tool}:${cap.sourceKey}`} className="notranslate" translate="no">
                                {formatToolNameLabel(cap.tool, toolIndex)} × {cap.sourceKey}
                                {" · rowGrant="}
                                {formatRowGrantPreviewLabel(cap.rowGrant)}
                                {" · FinalRows="}
                                {formatFinalRowsPreviewLabel(cap.finalRows, cap.rowGrant)}
                                {cap.protected ? " · protected" : ""}
                                {cap.constraintsSummary ? ` · constraints=${cap.constraintsSummary}` : ""}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </details>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid gap-2" data-testid="capability-preview">
                <div className="text-sm font-medium">数据能力</div>
                <p className="text-sm text-fg-muted">当前权限无法解析。请先迁移到有效角色。</p>
              </div>
            )}
          </div>
        )}

        {activeTab === "diff" && (
          <div className="grid gap-4 pb-32">
            {diffPreview ? (
              <>
                {(() => {
                  const summary = buildChangeSummary(diffPreview.patch, agent);
                  return summary.length > 0 ? (
                    <div className="pl-card grid gap-2" data-testid="diff-change-summary">
                      <div className="text-sm font-medium">变更摘要</div>
                      <ul className="grid gap-1 text-sm">
                        {summary.map(({ field, from, to }) => (
                          <li key={field} className="flex flex-wrap items-center gap-1">
                            <span className="font-medium">{field}</span>
                            <span className="text-fg-muted">{from}</span>
                            <span>→</span>
                            <span>{to}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null;
                })()}
                <details>
                  <summary className="text-xs text-fg-muted cursor-pointer select-none mb-2 notranslate" translate="no">
                    技术详情（access.yaml diff）
                  </summary>
                  <DiffViewer diff={diffPreview.diff} />
                </details>
                {dryRunEffective?.capabilities && dryRunEffective.capabilities.length > 0 && (
                  <div className="pl-card grid gap-2" data-testid="dryrun-finalrows-preview">
                    <div className="text-sm font-medium">
                      dryRun
                      <span className="mx-1 font-mono notranslate" translate="no">FinalRows</span>
                      摘要
                    </div>
                    <p className="text-xs text-fg-muted">编译预览；不表示行级取数已生效。</p>
                    <ul className="grid gap-1 font-mono text-xs">
                      {dryRunEffective.capabilities.map((cap) => (
                        <li key={`dry:${cap.tool}:${cap.sourceKey}`} className="notranslate" translate="no">
                          {formatToolNameLabel(cap.tool, toolIndex)} × {cap.sourceKey}
                          {" · FinalRows="}
                          {formatFinalRowsPreviewLabel(cap.finalRows, cap.rowGrant)}
                          {cap.protected ? " · protected" : ""}
                          {cap.constraintsSummary ? ` · constraints=${cap.constraintsSummary}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    className="pl-btn pl-btn--ghost"
                    onClick={() => {
                      setDiffPreview(null);
                      goToTab("info");
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="pl-btn pl-btn--primary"
                    onClick={() => canSavePatch && commitAgentSave(diffPreview)}
                    disabled={!canSavePatch || saveMutation.isPending}
                  >
                    {saveMutation.isPending ? "保存中…" : "保存"}
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm text-fg-muted">在其他标签页编辑后，可点「查看变更 diff」审阅，或保存角色 / 强制约束变更时在确认框中查看 diff。</p>
            )}
          </div>
        )}
      </div>

      {hasEdits && activeTab !== "diff" && !confirmSave && (
        <div
          data-testid="sticky-save-bar"
          className="pl-floating-action-bar"
          role="region"
          aria-label="未保存修改"
        >
          <span className="pl-floating-action-bar-text">您有未保存的修改</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="pl-btn pl-btn--ghost"
              onClick={handleDiscardEdits}
              aria-label="放弃修改"
            >
              放弃修改
            </button>
            <button
              type="button"
              className="pl-btn pl-btn--ghost"
              onClick={handleViewDiff}
              disabled={!canSavePatch || previewMutation.isPending}
              aria-label="查看变更 diff"
            >
              {previewMutation.isPending ? "生成中…" : "查看变更 diff"}
            </button>
            <button
              type="button"
              className="pl-btn pl-btn--primary"
              onClick={handleSave}
              disabled={!canSavePatch || directSaveMutation.isPending || confirmPreviewMutation.isPending}
              aria-label="保存"
            >
              {directSaveMutation.isPending || confirmPreviewMutation.isPending ? "保存中…" : "保存"}
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={leaveConfirmVisible}
        tone="danger"
        title="确认离开"
        description={
          pendingOperation
            ? "保存结果仍待确认，离开后请使用请求编号继续核对。"
            : "您有未保存的修改，离开后将丢失。"
        }
        confirmLabel="确认离开"
        onConfirm={() => {
          const target = pendingNavTarget;
          setLeaveConfirmVisible(false);
          setPendingNavTarget(null);
          if (!target) return;
          if (target.state !== undefined) navigate(target.href, { state: target.state });
          else navigate(target.href);
        }}
        onOpenChange={(open) => {
          if (!open) {
            setLeaveConfirmVisible(false);
            setPendingNavTarget(null);
          }
        }}
        data-testid="agent-leave-confirm-modal"
      />

      <ModalDialog
        open={Boolean(confirmSave)}
        onClose={() => setConfirmSave(null)}
        size="lg"
        title={
          confirmSave?.patch.constraints !== undefined ? "确认个人行限制变更" : "确认角色变更"
        }
        description={
          <span className="notranslate" translate="no">
            以下改动将写入 access.yaml，确认后才会落盘。
          </span>
        }
        data-testid="agent-save-confirm-modal"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmSave(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              data-testid="agent-save-confirm-submit"
              onClick={() => {
                if (confirmSave && canSavePatch) commitAgentSave(confirmSave);
              }}
              disabled={!canSavePatch || saveMutation.isPending}
              loading={saveMutation.isPending}
            >
              {saveMutation.isPending ? "保存中…" : "确认保存"}
            </Button>
          </>
        }
      >
        {confirmSave ? (
          <>
            <DiffViewer diff={confirmSave.diff} />
            {confirmSave.effectivePermissions?.capabilities
              && confirmSave.effectivePermissions.capabilities.length > 0 && (
              <div className="mt-3 grid gap-1" data-testid="confirm-finalrows-preview">
                <div className="text-xs text-fg-muted">
                  编译态
                  <span className="mx-1 font-mono notranslate" translate="no">FinalRows</span>
                  （不表示行级取数已生效）
                </div>
                <ul className="grid gap-1 font-mono text-xs">
                  {confirmSave.effectivePermissions.capabilities.map((cap) => (
                    <li key={`c:${cap.tool}:${cap.sourceKey}`} className="notranslate" translate="no">
                      {cap.sourceKey}
                      {" · FinalRows="}
                      {formatFinalRowsPreviewLabel(cap.finalRows, cap.rowGrant)}
                      {cap.protected ? " · protected" : ""}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : null}
      </ModalDialog>
    </div>
  );
}
