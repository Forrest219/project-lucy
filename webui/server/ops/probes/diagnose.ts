/**
 * REQ-0228 切片 B／D5 — `lucy_ops_diagnose`：因果记录环的只读查询（实例级，单项 `causal_records`）。
 *
 * - 入参 `request_id`｜`time_window`（至少一个；窗口须上下界且不超过上限）；`request_id` 显式传入读口；
 * - ENOENT → `unready:store_missing`；其它读失败 → `unready:read_failed`；超时由 ODC 给 `item_timeout`；
 * - 读成功才 `ok`：已知缺口（`rows_skipped`／`retention_limited`）存在则 `partial`，否则 `unknown`，
 *   恒带 `no_write_watermark`；窗内无记录 → `no_entries_observed`，**不产出 `not_found`**；
 * - 返回行只含白名单字段 kind／faultDomain／ts／requestId。
 */
import type { CausalDiagnosticEntry, CausalReadV2Query, CausalReadV2Result } from "../../runtime/causal-diagnostics.js";
import type { ProbeItemDef, ProbeRawRead } from "./odc.js";

export const DIAGNOSE_ITEM_IDS = ["causal_records"] as const;
/** 窗口上限＝因果记录环的留存时长（24h）。 */
export const DIAGNOSE_MAX_WINDOW_MS = 24 * 60 * 60 * 1000;
export const DIAGNOSE_MAX_ENTRIES = 100;
const MAX_REQUEST_ID_LEN = 256;

export interface DiagnoseParams {
  requestId?: string;
  sinceMs?: number;
  untilMs?: number;
}

export interface DiagnoseDeps {
  now: () => Date;
  readRecords: (query: Omit<CausalReadV2Query, "projectRoot" | "nowMs">) => Promise<CausalReadV2Result>;
}

export async function defaultDiagnoseDeps(projectRoot: string): Promise<DiagnoseDeps> {
  const { readCausalDiagnosticsV2 } = await import("../../runtime/causal-diagnostics.js");
  return {
    now: () => new Date(),
    readRecords: (query) => readCausalDiagnosticsV2({ ...query, projectRoot })
  };
}

function parseRequestId(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= MAX_REQUEST_ID_LEN ? trimmed : null;
}

function parseWindow(value: unknown): { sinceMs: number; untilMs: number } | null | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== "since" && key !== "until")) return null;
  if (typeof record.since !== "string" || typeof record.until !== "string") return null;
  const sinceMs = Date.parse(record.since);
  const untilMs = Date.parse(record.until);
  if (!Number.isFinite(sinceMs) || !Number.isFinite(untilMs)) return null;
  if (sinceMs > untilMs || untilMs - sinceMs > DIAGNOSE_MAX_WINDOW_MS) return null;
  return { sinceMs, untilMs };
}

/** L2：只接受 `request_id`／`time_window`；都不给、未知键或越界一律拒绝。 */
export function parseDiagnoseArguments(args: Record<string, unknown>): { ok: true; params: DiagnoseParams } | { ok: false } {
  if (Object.keys(args).some((key) => key !== "request_id" && key !== "time_window")) return { ok: false };
  const requestId = parseRequestId(args.request_id);
  const window = parseWindow(args.time_window);
  if (requestId === null || window === null) return { ok: false };
  if (requestId === undefined && window === undefined) return { ok: false };
  return { ok: true, params: { ...(requestId !== undefined ? { requestId } : {}), ...(window ?? {}) } };
}

export const DIAGNOSE_INPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    request_id: { type: "string", minLength: 1, maxLength: MAX_REQUEST_ID_LEN },
    time_window: {
      type: "object",
      properties: {
        since: { type: "string", format: "date-time" },
        until: { type: "string", format: "date-time" }
      },
      required: ["since", "until"],
      additionalProperties: false
    }
  },
  additionalProperties: false
};

function whitelist(entry: CausalDiagnosticEntry): Record<string, string> {
  return {
    kind: entry.kind,
    ...(entry.faultDomain ? { faultDomain: entry.faultDomain } : {}),
    ts: new Date(entry.tsMs).toISOString(),
    ...(entry.requestId ? { requestId: entry.requestId } : {})
  };
}

function toRawRead(res: CausalReadV2Result, asOf: string): ProbeRawRead {
  if (res.status !== "ok") return { outcome: "unreadable", reasons: [res.status] };
  const gaps = [
    ...(res.rowsSkipped > 0 ? ["rows_skipped"] : []),
    ...(res.evictionBoundaryMs !== undefined ? ["retention_limited"] : [])
  ];
  const empty = res.entries.length === 0;
  // truncated:true + no_entries_observed = the ring was line-truncated (or matched set
  // exceeded the return cap) yet no row matched; honest and conservative, not a contradiction.
  const data: Record<string, unknown> = empty
    ? { result: "no_entries_observed", truncated: res.truncated }
    : {
        entries: res.entries.map(whitelist),
        truncated: res.truncated,
        earliest_at: new Date(Math.min(...res.entries.map((entry) => entry.tsMs))).toISOString(),
        earliest_scope: "returned_sample"
      };
  return {
    outcome: "value",
    as_of: asOf,
    finding: empty ? "normal" : "attention",
    coverage: gaps.length > 0 ? "partial" : "unknown",
    reasons: [...gaps, "no_write_watermark"],
    data
  };
}

export function diagnoseDefs(deps: DiagnoseDeps, params: DiagnoseParams): ProbeItemDef[] {
  return [
    {
      id: "causal_records",
      sourceKind: "live",
      coverageSensitive: true,
      read: async () => {
        const res = await deps.readRecords({ ...params, limit: DIAGNOSE_MAX_ENTRIES });
        return toRawRead(res, deps.now().toISOString());
      }
    }
  ];
}
