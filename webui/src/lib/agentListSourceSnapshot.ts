// REQ-0214 / 3.4 J4 — same-tab, memory-only source snapshot for the Agent roster.
//
// Editing an Agent or opening the full page from the Object Detail Drawer returns
// to the roster with the previous source conditions. `range` / `page` / `search`
// continue to travel in the URL; local filters, sorting, scroll position, source
// object and the originating trigger stay in this module's memory. Nothing here
// is persisted to sessionStorage/localStorage, so a refresh loses the snapshot.

import type { AgentStatsRange } from "./agentStatsRange";

export type AgentListSourceTrigger = "name" | "edit";
export type AgentListEnabledFilter = "all" | "enabled" | "disabled";
export type AgentListActivityFilter = "all" | "business" | "connect_only" | "idle";

export type AgentListSourceFilters = {
  enabled: AgentListEnabledFilter;
  role: string;
  activity: AgentListActivityFilter;
};

export type AgentListSourceSort = {
  columnId: string;
  direction: "asc" | "desc";
} | null;

export type AgentListSourceContext = {
  /** List URL search string without object-detail params (leading `?` when non-empty). */
  sourceSearch: string;
  range: AgentStatsRange;
  page: number;
  search: string;
  filters: AgentListSourceFilters;
  sort: AgentListSourceSort;
  documentTop?: number;
  scrollTop: number;
  scrollLeft: number;
};

export type AgentListSourceSnapshot = AgentListSourceContext & {
  token: string;
  identity: string;
  agentId: string;
  agentName: string;
  trigger: AgentListSourceTrigger;
  capturedAt: number;
};

export type AgentListReturnReason = "deleted" | "not_found";

export type AgentListSourceProviderResult = {
  agentName?: string;
  context: AgentListSourceContext;
};

export const AGENT_LIST_SOURCE_STATE_KEY = "agentListSourceToken";
export const AGENT_LIST_RETURN_STATE_KEY = "agentListReturnToken";
export const AGENT_LIST_RETURN_REASON_KEY = "agentListReturnReason";

const MAX_SOURCE_SNAPSHOTS = 20;
const snapshots = new Map<string, AgentListSourceSnapshot>();

type SourceProvider = {
  identity: string;
  read: (agentId: string) => AgentListSourceProviderResult | null;
};

let activeProvider: SourceProvider | null = null;

/** Stable identity token for the current browser login (or anonymous/open in tests). */
export function agentListIdentity(
  status: { mode?: string; me?: { id?: string } | null } | null | undefined
): string {
  if (!status) return "anonymous";
  return `${status.mode ?? ""}:${status.me?.id ?? ""}`;
}

// Distinct visits to the same object must not overwrite one another.
let nextSource = 0;

/** Only plain primary clicks leave the list in this tab and capture a source snapshot. */
export function isUnmodifiedPrimaryClick(event: {
  button?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}): boolean {
  return (
    (event.button ?? 0) === 0
    && !event.metaKey
    && !event.ctrlKey
    && !event.shiftKey
    && !event.altKey
  );
}

export function storeAgentListSourceSnapshot(input: {
  identity: string;
  agentId: string;
  agentName?: string;
  trigger: AgentListSourceTrigger;
  context: AgentListSourceContext;
}): AgentListSourceSnapshot {
  const token = `agent-list-source:${Date.now()}:${++nextSource}`;
  const snapshot: AgentListSourceSnapshot = {
    ...input.context,
    token,
    identity: input.identity,
    agentId: input.agentId,
    agentName: input.agentName ?? input.agentId,
    trigger: input.trigger,
    capturedAt: Date.now()
  };
  snapshots.set(token, snapshot);
  if (snapshots.size > MAX_SOURCE_SNAPSHOTS) {
    const oldest = [...snapshots.values()].sort((left, right) => left.capturedAt - right.capturedAt)[0];
    if (oldest) snapshots.delete(oldest.token);
  }
  return snapshot;
}

/** The mounted roster exposes a read-only provider so the drawer can capture on deep-link click. */
export function registerAgentListSourceProvider(
  identity: string,
  read: SourceProvider["read"]
): () => void {
  const entry: SourceProvider = { identity, read };
  activeProvider = entry;
  return () => {
    if (activeProvider === entry) activeProvider = null;
  };
}

export function captureAgentListSourceFromActive(
  identity: string,
  agentId: string,
  trigger: AgentListSourceTrigger
): AgentListSourceSnapshot | null {
  const provider = activeProvider;
  if (!provider || provider.identity !== identity) return null;
  const captured = provider.read(agentId);
  if (!captured) return null;
  return storeAgentListSourceSnapshot({
    identity,
    agentId,
    agentName: captured.agentName,
    trigger,
    context: captured.context
  });
}

export function readAgentListSourceSnapshot(
  token: string | null | undefined,
  identity: string,
  agentId?: string
): AgentListSourceSnapshot | null {
  if (!token) return null;
  const snapshot = snapshots.get(token);
  if (!snapshot) return null;
  if (snapshot.identity !== identity) return null;
  if (agentId !== undefined && snapshot.agentId !== agentId) return null;
  return snapshot;
}

export function readAgentListSourceTokenFromLocationState(state: unknown): string | null {
  if (!state || typeof state !== "object") return null;
  const token = (state as Record<string, unknown>)[AGENT_LIST_SOURCE_STATE_KEY];
  return typeof token === "string" ? token : null;
}

export function readAgentListReturnSnapshot(
  state: unknown,
  identity: string
): AgentListSourceSnapshot | null {
  if (!state || typeof state !== "object") return null;
  const token = (state as Record<string, unknown>)[AGENT_LIST_RETURN_STATE_KEY];
  return readAgentListSourceSnapshot(typeof token === "string" ? token : null, identity);
}

export function readAgentListReturnReason(state: unknown): AgentListReturnReason | null {
  if (!state || typeof state !== "object") return null;
  const reason = (state as Record<string, unknown>)[AGENT_LIST_RETURN_REASON_KEY];
  return reason === "deleted" || reason === "not_found" ? reason : null;
}

export function consumeAgentListSourceSnapshot(token: string | null | undefined): void {
  if (token) snapshots.delete(token);
}

export function buildAgentListReturnHref(
  snapshot: Pick<AgentListSourceSnapshot, "sourceSearch">
): string {
  const raw = snapshot.sourceSearch;
  if (!raw) return "/admin/agents";
  return `/admin/agents${raw.startsWith("?") ? raw : `?${raw}`}`;
}

export function buildAgentListReturnState(
  token: string,
  reason?: AgentListReturnReason
): Record<string, string> {
  return {
    [AGENT_LIST_RETURN_STATE_KEY]: token,
    ...(reason ? { [AGENT_LIST_RETURN_REASON_KEY]: reason } : {})
  };
}

/** Test-only reset for module-level memory state. */
export function clearAgentListSourceSnapshots(): void {
  snapshots.clear();
  activeProvider = null;
}
