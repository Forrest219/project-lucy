/**
 * REQ-0228 A1.1／A1.3 — `lucy_ops_publish_status` 的项目录与读取（只读、无副作用）。
 *
 * - 发布权威复用 `readPublishAuthority`（不另写判定）；
 * - 同步待办总量：扫描由本模块持有，以便区分 scan_error／scan_truncated／baseline_unverified；
 * - 最近 catalog reload：严格读取，文件缺失／结构损坏／不可读三分，不归一为空历史；
 * - 最近 reindex：记录类型未指定前一律 `unready`（Spec §1.3 N-05）。
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { PublishAuthorityVerdict } from "../../publish-authority.js";
import type { PublishContentScan, PublishPendingSnapshot } from "../../publish-workbench-state.js";
import type { ProbeItemDef, ProbeRawRead } from "./odc.js";

export interface PublishStatusDeps {
  projectRoot: string;
  now: () => Date;
  readAuthority: (projectRoot: string) => Promise<PublishAuthorityVerdict>;
  scanContent: (projectRoot: string) => Promise<PublishContentScan>;
  readPendingSnapshot: (projectRoot: string, scan: PublishContentScan) => Promise<PublishPendingSnapshot>;
}

export async function defaultPublishStatusDeps(projectRoot: string): Promise<PublishStatusDeps> {
  const [{ readPublishAuthority }, state] = await Promise.all([
    import("../../publish-authority.js"),
    import("../../publish-workbench-state.js")
  ]);
  return {
    projectRoot,
    now: () => new Date(),
    readAuthority: readPublishAuthority,
    scanContent: (root) => state.scanPublishContent(root),
    readPendingSnapshot: (root, scan) => state.readPublishPendingSnapshot(root, undefined, { scan })
  };
}

export const PUBLISH_STATUS_ITEM_IDS = ["publish_authority", "pending_sync", "catalog_reload", "reindex"] as const;

const CATALOG_RELOADS_REL = ".ktx-ui/catalog-reloads.json";
const RELOAD_STATUSES = new Set(["success", "failed", "deferred"]);

async function readPublishAuthorityItem(deps: PublishStatusDeps): Promise<ProbeRawRead> {
  const verdict = await deps.readAuthority(deps.projectRoot);
  if (verdict.state === "proven") {
    return {
      outcome: "value",
      as_of: verdict.confirmedAt,
      finding: "normal",
      data: { state: "proven", generation: verdict.generation }
    };
  }
  // 读取本身失败：没有可交付的结论。
  if (verdict.reason === "state_io_error") return { outcome: "unreadable", reasons: ["state_io_error"] };
  // 证据链读成功但**未证明**：无论发布记录如何，都不得呈现为 normal。
  return {
    outcome: "value",
    as_of: deps.now().toISOString(),
    finding: "attention",
    reasons: [verdict.reason],
    data: {
      state: "unavailable",
      reason: verdict.reason,
      ...(verdict.observedGeneration !== undefined ? { observed_generation: verdict.observedGeneration } : {})
    }
  };
}

async function readPendingSyncItem(deps: PublishStatusDeps): Promise<ProbeRawRead> {
  const scan = await deps.scanContent(deps.projectRoot);
  if (scan.problems.length > 0) return { outcome: "unreadable", reasons: ["scan_error"] };
  const asOf = deps.now().toISOString();
  if (scan.truncated) {
    return { outcome: "value", as_of: asOf, finding: "attention", coverage: "partial", reasons: ["scan_truncated"], data: { pending_total: null } };
  }
  const snapshot = await deps.readPendingSnapshot(deps.projectRoot, scan);
  if (snapshot.baselineState === "needs_verification" || snapshot.baselineIssue !== undefined) {
    return { outcome: "value", as_of: asOf, finding: "attention", coverage: "partial", reasons: ["baseline_unverified"], data: { pending_total: null } };
  }
  if (!snapshot.complete) return { outcome: "unreadable", reasons: ["scan_error"] };
  const total = snapshot.changes.length;
  return {
    outcome: "value",
    as_of: asOf,
    finding: total > 0 ? "attention" : "normal",
    coverage: "observed",
    data: { pending_total: total, baseline_state: snapshot.baselineState }
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validReloadRun(run: unknown): run is Record<string, unknown> {
  return (
    isRecord(run) &&
    typeof run.id === "string" &&
    typeof run.status === "string" &&
    RELOAD_STATUSES.has(run.status) &&
    typeof run.startedAt === "string" &&
    typeof run.finishedAt === "string" &&
    Array.isArray(run.warnings)
  );
}

async function readCatalogReloadItem(deps: PublishStatusDeps): Promise<ProbeRawRead> {
  let text: string;
  try {
    text = await readFile(path.join(deps.projectRoot, CATALOG_RELOADS_REL), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { outcome: "value", as_of: deps.now().toISOString(), finding: "normal", data: { history: "no_history", last: null } };
    }
    return { outcome: "unreadable", reasons: ["state_io_error"] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { outcome: "unreadable", reasons: ["corrupt_history"] };
  }
  if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.runs) || !parsed.runs.every(validReloadRun)) {
    return { outcome: "unreadable", reasons: ["corrupt_history"] };
  }
  const runs = parsed.runs as Array<Record<string, unknown>>;
  const last = runs[runs.length - 1];
  if (!last) {
    return { outcome: "value", as_of: deps.now().toISOString(), finding: "normal", data: { history: "no_history", last: null } };
  }
  const warnings = (last.warnings as unknown[]).length;
  return {
    outcome: "value",
    as_of: last.finishedAt as string,
    finding: last.status === "success" && warnings === 0 ? "normal" : "attention",
    data: {
      history: "present",
      last: {
        status: last.status,
        started_at: last.startedAt,
        finished_at: last.finishedAt,
        duration_ms: typeof last.durationMs === "number" ? last.durationMs : null,
        connections: typeof last.connections === "number" ? last.connections : null,
        tables: typeof last.tables === "number" ? last.tables : null,
        enabled_tables: typeof last.enabledTables === "number" ? last.enabledTables : null,
        warnings_count: warnings
      }
    }
  };
}

export function publishStatusDefs(deps: PublishStatusDeps): ProbeItemDef[] {
  return [
    { id: "publish_authority", sourceKind: "evidence_chain", read: () => readPublishAuthorityItem(deps) },
    { id: "pending_sync", sourceKind: "content_scan", coverageSensitive: true, read: () => readPendingSyncItem(deps) },
    { id: "catalog_reload", sourceKind: "persisted_state", read: () => readCatalogReloadItem(deps) },
    {
      id: "reindex",
      sourceKind: "none",
      read: async () => ({ outcome: "unreadable", reasons: ["record_type_not_specified"] })
    }
  ];
}
