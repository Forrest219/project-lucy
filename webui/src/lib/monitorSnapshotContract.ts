/**
 * REQ-0397 — ranking drilldown snapshot contract between CallMonitor and Audit.
 *
 * CallMonitor hands each ranking item's server-verifiable `snapshotRef` to
 * Audit through the `monitorSnapshot` query parameter. Audit must never treat
 * a snapshot entry as an ordinary link (missing reference = blocked), and may
 * only leave an old snapshot by explicitly asking CallMonitor for a fresh one.
 */
import type { ToolSearchMode } from "./types";

export const MONITOR_SNAPSHOT_PARAM = "monitorSnapshot";
export const MONITOR_SNAPSHOT_EXPIRED_CODE = "MONITOR_SNAPSHOT_EXPIRED";

export type MonitorSnapshotEntry = {
  present: boolean;
  ref: string;
  missingRef: boolean;
};

export function inspectMonitorSnapshotEntry(searchParams: URLSearchParams): MonitorSnapshotEntry {
  const present = searchParams.has(MONITOR_SNAPSHOT_PARAM);
  const raw = searchParams.get(MONITOR_SNAPSHOT_PARAM) ?? "";
  const ref = raw.trim();
  return { present, ref, missingRef: present && ref.length === 0 };
}

export type MonitorRankingTool = {
  tool: string;
  capabilityId?: string | null;
  canonicalName?: string | null;
  snapshotRef?: string | null;
};

export type MonitorRankingResponseLike = {
  window?: { since?: string; until?: string } | null;
  topTools?: MonitorRankingTool[] | null;
};

/** CallMonitor derives the drilldown tool mode from `capabilityId` (same rule as the link). */
export function rankingToolMode(row: Pick<MonitorRankingTool, "capabilityId">): ToolSearchMode {
  return row.capabilityId ? "capability" : "record";
}

/**
 * Failure classes that stop precise display/export for a ranking snapshot:
 * - `permission`: subject mismatch / revoked access / membership generation change
 * - `expired`: TTL, tampering, parameter mismatch, or changed/cleaned collection
 */
export type MonitorSnapshotFailureReason = "permission" | "expired";

const MONITOR_SNAPSHOT_PERMISSION_CODES = new Set([
  "AUDIT_READ_TOKEN_SUBJECT_MISMATCH",
  "AUDIT_READ_VIEW_INVALIDATED"
]);

const MONITOR_SNAPSHOT_EXPIRED_CODES = new Set([
  MONITOR_SNAPSHOT_EXPIRED_CODE,
  "AUDIT_READ_VIEW_EXPIRED"
]);

function errorStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const record = error as { status?: unknown; httpStatus?: unknown };
  if (typeof record.status === "number") return record.status;
  if (typeof record.httpStatus === "number") return record.httpStatus;
  return undefined;
}

function errorCode(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : "";
}

/**
 * Classify a failed snapshot-bound response (list, facet, export) into the
 * two user-facing failure kinds. Returns null for unrelated errors that must
 * not tear down the snapshot view.
 */
export function classifyMonitorSnapshotError(error: unknown): MonitorSnapshotFailureReason | null {
  if (!error || typeof error !== "object") return null;
  const code = errorCode(error);
  if (MONITOR_SNAPSHOT_PERMISSION_CODES.has(code)) return "permission";
  if (MONITOR_SNAPSHOT_EXPIRED_CODES.has(code)) return "expired";
  const status = errorStatusCode(error);
  if (status === 401 || status === 403) return "permission";
  if (status === 409) return "expired";
  return null;
}

/** Classify an HTTP export failure by status and optional server error code. */
export function classifyMonitorSnapshotResponseFailure(
  status: number,
  code?: string | null
): MonitorSnapshotFailureReason | null {
  return classifyMonitorSnapshotError({ status, code: code ?? undefined });
}

export function isMonitorSnapshotExpiredError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === MONITOR_SNAPSHOT_EXPIRED_CODE || code === "AUDIT_READ_VIEW_EXPIRED";
}

/**
 * Pick the fresh snapshot reference for the same preset/tool from a new
 * CallMonitor response. Never falls back to a different tool's reference.
 */
export function selectFreshRankingSnapshotRef(
  response: MonitorRankingResponseLike | null | undefined,
  query: { tool: string; toolMode?: string | null }
): string | null {
  const wantedTool = query.tool.trim();
  if (!wantedTool) return null;
  const rows = Array.isArray(response?.topTools) ? response!.topTools : [];
  for (const row of rows) {
    if (!row || row.tool !== wantedTool) continue;
    if (query.toolMode && rankingToolMode(row) !== query.toolMode) continue;
    const ref = typeof row.snapshotRef === "string" ? row.snapshotRef.trim() : "";
    if (ref) return ref;
  }
  return null;
}

export type MonitorSnapshotBlockedReason =
  | "missing_ref"
  | "tab_mismatch"
  | "permission"
  | "expired";

export function monitorSnapshotBlockedMessage(reason: MonitorSnapshotBlockedReason): string {
  if (reason === "missing_ref") {
    return "排行下钻入口缺少本次统计范围信息，已停止精确展示与导出，未降级为普通查询。请点击「重新查询」获取最新排行。";
  }
  if (reason === "tab_mismatch") {
    return "排行下钻仅适用于调用流水视图，已停止精确展示与导出。请点击「重新查询」获取最新排行。";
  }
  if (reason === "permission") {
    return "当前账号的查看权限或可见范围已变化，无法继续查看本次排行下钻明细，已停止精确展示与导出。请重新查询；如仍无法查看，请联系管理员确认权限。";
  }
  return "本次排行下钻的统计范围已失效：可能已过期或数据已变化，无法还原原统计结果，已停止精确展示与导出。请点击「重新查询」获取最新排行。";
}
