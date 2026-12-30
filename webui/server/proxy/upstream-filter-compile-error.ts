import { containsStringFilterItem } from "./between-filter-expansion.js";

/**
 * REQ-0372 G4 (B5) — Strict allowlisted classifier for deterministic KTX
 * string-filter compilation errors.
 *
 * Security invariants:
 * - Paired with `rawArgs` containing a string filter AND HTTP 200 tool `isError: true`.
 * - Explicitly excludes timeout / cancellation / connection / auth / resource-limit errors.
 * - Matches ONLY fixed KTX compiler error prefixes/templates (no arbitrary guessing).
 * - NEVER returns or echoes any substring of the upstream error text (zero REQ-0233 leak).
 */

export const UPSTREAM_FILTER_COMPILE_ERROR = "upstream_filter_compile_error";

const INFRA_OR_AUTH_EXCLUSION_RE =
  /\b(?:timeout|timed\s+out|cancel(?:led|ed)?|econnrefused|econnreset|etimedout|socket|network|connection\s+(?:lost|closed|refused|reset)|permission|access\s+denied|unauthorized|forbidden|out\s+of\s+memory|memory\s+limit|too\s+many|rate\s+limit|service\s+unavailable|deadlock)\b/i;

const ALLOWLISTED_FILTER_COMPILE_PATTERNS: readonly RegExp[] = [
  /^Column\s+'[^']+'\s+does not exist in source\s+'[^']+'/i,
  /^Unknown (?:column|field)\s+'[^']+'/i,
  /^Source\s+'[^']+'\s+not found\b/i,
  /^Unknown source\s+'[^']+'/i,
  /^(?:Invalid filter|Failed to parse filter|Filter syntax error)\b/i
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function classifyUpstreamFilterCompileError(
  payload: unknown,
  rawArgs: unknown
): typeof UPSTREAM_FILTER_COMPILE_ERROR | undefined {
  if (!isRecord(rawArgs) || !containsStringFilterItem(rawArgs.filters)) return undefined;
  if (!isRecord(payload) || payload.error) return undefined;
  const result = payload.result;
  if (
    !isRecord(result) ||
    result.isError !== true ||
    !Array.isArray(result.content) ||
    result.content.length !== 1 ||
    result.structuredContent ||
    result.data
  ) {
    return undefined;
  }
  const item: unknown = result.content[0];
  if (!isRecord(item) || item.type !== "text" || typeof item.text !== "string") return undefined;
  const text = item.text.trim();
  if (!text || text.length > 8192) return undefined;
  if (INFRA_OR_AUTH_EXCLUSION_RE.test(text)) return undefined;
  if (ALLOWLISTED_FILTER_COMPILE_PATTERNS.some((pattern) => pattern.test(text))) {
    return UPSTREAM_FILTER_COMPILE_ERROR;
  }
  return undefined;
}
