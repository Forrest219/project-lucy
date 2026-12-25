import { buildAuthorizationSummary } from "../admin/authorization-summary.js";
import {
  readAccessSnapshot,
  unavailableWALAccessSnapshot,
  type AccessSnapshot
} from "../admin/permission-display.js";
import { isPublishCoordinatorBusy } from "../publish-coordinator.js";
import { resolveProjectRoot } from "../project.js";

let boundAccessSnapshotSource: (() => Promise<AccessSnapshot | null>) | undefined;

export function bindPortalAccessSnapshotSource(source?: () => Promise<AccessSnapshot | null>): void {
  boundAccessSnapshotSource = source;
}

async function loadMemberPermissionSnapshot(projectRoot: string): Promise<AccessSnapshot> {
  if (!boundAccessSnapshotSource) return readAccessSnapshot(projectRoot);
  try {
    return (await boundAccessSnapshotSource()) ?? unavailableWALAccessSnapshot();
  } catch {
    return unavailableWALAccessSnapshot();
  }
}

const TOOL_GROUPS = ["query", "semanticRead", "wikiRead", "write", "meta"] as const;

export type MemberPermissionView = {
  basis: "committed";
  state: string;
  tableCount: number | null;
  toolCount: number | null;
  resources: Array<{
    connectionId: string;
    schema: string;
    sourceName: string;
    capabilities: string[];
    rowSummary: { basis: "final_rows"; kind: "all" | "scoped" | "unknown"; personalRestriction: boolean };
  }>;
  tools: Record<(typeof TOOL_GROUPS)[number], string[]>;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export async function projectMemberPermissions(agentId: string, paused: boolean): Promise<MemberPermissionView | { pending: true } | { unknown: true; reason: string }> {
  if (paused) {
    return {
      basis: "committed",
      state: "paused",
      tableCount: null,
      toolCount: null,
      resources: [],
      tools: { query: [], semanticRead: [], wikiRead: [], write: [], meta: [] }
    };
  }
  try {
    const busy = await isPublishCoordinatorBusy(await resolveProjectRoot());
    if (busy.busy) return { pending: true };
  } catch {
    // Publish lock unreadable is treated as unknown below rather than guessed as ready.
  }
  let summary;
  try {
    const projectRoot = await resolveProjectRoot();
    summary = await buildAuthorizationSummary({
      subject: { kind: "agent", id: agentId },
      basis: "committed",
      projectRoot,
      snapshot: await loadMemberPermissionSnapshot(projectRoot),
      linkTargets: { playground: false, accessMap: false, rowPolicyView: false }
    });
  } catch {
    return { unknown: true, reason: "permissions_unreadable" };
  }
  const snapshotState = summary.summaryContext.state;
  const snapshotProblem = summary.summaryContext.problem;
  if (snapshotState === "unavailable" || snapshotProblem) {
    return { unknown: true, reason: String(snapshotProblem ?? snapshotState ?? "permissions_unknown") };
  }

  const resources: MemberPermissionView["resources"] = [];
  for (const connection of summary.resources ?? []) {
    for (const schema of connection.schemas ?? []) {
      for (const table of schema.tables ?? []) {
        const row = table.rowSummary;
        const composed = Boolean(row?.agentFinalRowsAvailable);
        const kindRaw = composed && (row.kind === "all" || row.kind === "scoped") ? row.kind : "unknown";
        resources.push({
          connectionId: table.connectionId,
          schema: table.schema,
          sourceName: table.sourceName,
          capabilities: (table.capabilities ?? []).map((item) => item.tool).filter(Boolean),
          rowSummary: {
            basis: "final_rows",
            kind: kindRaw,
            personalRestriction: Boolean(row?.agentPersonalLimitsApplied)
          }
        });
      }
    }
  }

  const grouped = summary.tools ?? {};
  const tools = {
    query: [...(grouped.query ?? [])],
    semanticRead: [...(grouped.semanticRead ?? [])],
    wikiRead: [...(grouped.wikiRead ?? [])],
    write: [...(grouped.write ?? [])],
    meta: [...(grouped.meta ?? [])]
  };
  return {
    basis: "committed",
    state: snapshotState,
    tableCount: resources.length,
    toolCount: TOOL_GROUPS.reduce((sum, key) => sum + tools[key].length, 0),
    resources,
    tools
  };
}

export function mapAuditOutcome(raw: unknown): "allow" | "deny" | "error" | "budget_stop" | "unknown" {
  if (raw === "ok") return "allow";
  if (raw === "denied") return "deny";
  if (raw === "error") return "error";
  if (raw === "budget_stop") return "budget_stop";
  return "unknown";
}

export function dbOutcomesForFilter(filter: string): string[] | "unknown" | null {
  if (!filter) return null;
  if (filter === "allow") return ["ok"];
  if (filter === "deny") return ["denied"];
  if (filter === "error") return ["error"];
  if (filter === "budget_stop") return ["budget_stop"];
  if (filter === "unknown") return "unknown";
  return null;
}

const PREFIX_RE = /^sha256:[0-9a-f]{12}$/;

export function isTokenHashPrefix(value: string): boolean {
  return PREFIX_RE.test(value);
}

export function sanitizeArgsSummary(raw: unknown, truncatedFlag: unknown): { summary: string; truncated: boolean | null; note?: string } {
  if (truncatedFlag === 1 || truncatedFlag === true) {
    return { summary: rebuildSummary(raw), truncated: true, note: "upstream_or_output_truncated" };
  }
  if (raw == null || raw === "") {
    return { summary: "", truncated: truncatedFlag == null ? null : false };
  }
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== "object") {
      return { summary: "", truncated: null, note: "unparseable" };
    }
    return { summary: rebuildSummary(parsed), truncated: truncatedFlag === 0 || truncatedFlag === false ? false : null };
  } catch {
    return { summary: "", truncated: null, note: "unparseable" };
  }
}

function rebuildSummary(raw: unknown): string {
  const record = asRecord(raw) ?? {};
  const keys = Object.keys(record);
  const limit = typeof record.limit === "number" && Number.isFinite(record.limit) ? record.limit : undefined;
  const text = limit === undefined ? `params:${keys.length}` : `params:${keys.length};limit:${limit}`;
  return text.slice(0, 128);
}
