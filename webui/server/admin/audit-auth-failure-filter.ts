/**
 * REQ-0391 — pure auth-failure inclusion decision shared by the legacy audit
 * list and the Trace calls query core.
 *
 * This module must stay safe for the read-only Trace Worker: it has ZERO
 * runtime imports (the `AccessGrade` import is type-only and erased at
 * compile time). It must never import Fastify, SQLite, SecurityStore, HMAC,
 * filesystem helpers or main-thread singletons.
 */
import type { AccessGrade } from "../proxy/usage-classification.js";

/**
 * Compile-time exhaustiveness check: adding a new `AccessGrade` without
 * updating this map fails typecheck (R-02).
 */
const ALL_ACCESS_GRADES: Record<AccessGrade, true> = {
  connect: true,
  browse: true,
  prepare: true,
  ask: true,
  query: true,
  control: true,
  unclassified: true
};

export const CALL_SCOPED_ACCESS_GRADES: ReadonlySet<string> = new Set(
  Object.keys(ALL_ACCESS_GRADES)
);

const CALL_SCOPED_SOURCES: ReadonlySet<string> = new Set(["agent", "playground"]);

const SHARED_CALL_SCOPED_FIELDS = [
  "tool",
  "outcome",
  "primaryStatus",
  "tableSearch",
  "sessionId",
  "key",
  "platform",
  "deviceName"
] as const;

const TRACE_ONLY_CALL_SCOPED_FIELDS = [
  "questionState",
  "truncated",
  "sqlSent",
  "sqlExec",
  "deliveryState"
] as const;

export type AuthFailureFilterMode = "legacy" | "trace";

/**
 * Read-only filter subset shared by the legacy `AccessLogFilterQuery` and the
 * Trace `CanonicalFilters`. Fields are read defensively (`typeof === "string"`).
 */
export interface AuthFailureFilterInput {
  readonly [key: string]: unknown;
  readonly includeAuthFailures?: string | null;
  readonly tool?: string | null;
  readonly outcome?: string | null;
  readonly primaryStatus?: string | null;
  readonly tableSearch?: string | null;
  readonly sessionId?: string | null;
  readonly turnId?: string | null;
  readonly eventId?: string | null;
  readonly key?: string | null;
  readonly platform?: string | null;
  readonly deviceName?: string | null;
  readonly callSource?: string | null;
  readonly accessGrade?: string | null;
  readonly accessClass?: string | null;
  readonly questionState?: string | null;
  readonly truncated?: string | null;
  readonly sqlSent?: string | null;
  readonly sqlExec?: string | null;
  readonly deliveryState?: string | null;
}

export interface AuthFailureWhereFilter {
  since?: string | null;
  until?: string | null;
  user?: string | null;
  clientIp?: string | null;
  tokenHashPrefix?: string | null;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Decide whether the merged call timeline should include `auth_failure_log`
 * rows. Priority: explicit switch → call-scoped filters effective in this
 * path's SQL → default include.
 */
export function shouldIncludeAuthFailures(
  filters: AuthFailureFilterInput,
  options: { mode?: AuthFailureFilterMode } = {}
): boolean {
  const mode: AuthFailureFilterMode = options.mode ?? "legacy";

  // 1. Explicit includeAuthFailures wins first (trimmed, case-insensitive).
  const rawInclude = asString(filters.includeAuthFailures).trim().toLowerCase();
  if (rawInclude === "0" || rawInclude === "false") return false;
  if (rawInclude === "1" || rawInclude === "true") return true;

  // 2. Call-only dimensions written by both paths for any non-empty string.
  for (const field of SHARED_CALL_SCOPED_FIELDS) {
    if (asString(filters[field]).length > 0) return false;
  }

  // 3. turnId / eventId / callSource follow each path's effective SQL condition.
  const turnId = asString(filters.turnId);
  if (mode === "legacy" && turnId.length > 0) return false;
  if (mode === "trace" && turnId.trim().length > 0) return false;

  if (asString(filters.eventId).trim().length > 0) return false;
  if (CALL_SCOPED_SOURCES.has(asString(filters.callSource).trim())) return false;

  // 4. accessGrade follows each path's effective SQL condition.
  const accessGrade = asString(filters.accessGrade);
  if (mode === "legacy") {
    if (CALL_SCOPED_ACCESS_GRADES.has(accessGrade.trim())) return false;
  } else if (
    accessGrade.length > 0 &&
    accessGrade !== "all" &&
    accessGrade !== "exclude_connect"
  ) {
    return false;
  }

  // 5. Trace-only call filters: ignored by legacy SQL, effective on Trace.
  if (mode === "trace") {
    const accessClass = asString(filters.accessClass).trim().toLowerCase();
    if (accessClass !== "" && accessClass !== "all") return false;
    for (const field of TRACE_ONLY_CALL_SCOPED_FIELDS) {
      if (asString(filters[field]).length > 0) return false;
    }
  }

  // 6. Shared timeline / identity dimensions keep auth failures.
  return true;
}
