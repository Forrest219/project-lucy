/**
 * REQ-0289 R4 / SC-05a — request URL sanitizer applied at logger creation.
 *
 * Logs must never carry raw reconciliation cursors (bearer-like signed
 * tokens), credentials or raw filter values from the first access record on.
 * This helper is used by the Fastify request serializer; it never mutates the
 * parsed request input, it only shapes what gets serialized to the log.
 */

const SENSITIVE_KEY_PATTERN =
  /^(?:cursor|token|password|passwd|secret|credential|credentials|authorization|api[_-]?key|apikey|key|session|sessionid|cookie)$/i;

const RECONCILIATION_PATH_PREFIX = "/api/admin/audit/reconciliation/";

const SAFE_RECONCILIATION_VALUES: Readonly<Record<string, ReadonlySet<string>>> = {
  mode: new Set(["complete", "diagnostic"]),
  pack: new Set(["closure_v1"]),
  hours: new Set(["24", "168", "720"]),
  includeProtocol: new Set(["true", "false", "1", "0"])
};

export function sanitizeUrlForLog(rawUrl: string): string {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) return rawUrl;
  const qIdx = rawUrl.indexOf("?");
  if (qIdx < 0) return rawUrl;
  const pathPart = rawUrl.slice(0, qIdx);
  if (pathPart.startsWith("/api/admin/data-modeling/observe")) return pathPart;
  const hashIdx = rawUrl.indexOf("#", qIdx);
  const queryPart = rawUrl.slice(qIdx + 1, hashIdx >= 0 ? hashIdx : undefined);
  const hashPart = hashIdx >= 0 ? rawUrl.slice(hashIdx) : "";
  const isReconciliation = pathPart.startsWith(RECONCILIATION_PATH_PREFIX);
  const out: string[] = [];
  const params = new URLSearchParams(queryPart);
  for (const [key, value] of params.entries()) {
    const encodedKey = encodeURIComponent(key);
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out.push(`${encodedKey}=[redacted]`);
      continue;
    }
    if (isReconciliation) {
      const safe = SAFE_RECONCILIATION_VALUES[key];
      if (safe && safe.has(value)) {
        out.push(`${encodedKey}=${encodeURIComponent(value)}`);
      } else {
        out.push(`${encodedKey}=[redacted]`);
      }
      continue;
    }
    out.push(`${encodedKey}=${encodeURIComponent(value)}`);
  }
  return `${pathPart}?${out.join("&")}${hashPart}`;
}

/** Fastify/pino request serializer (kept minimal: never raw headers/cookies). */
export function serializeRequestForLog(request: {
  method?: string;
  url?: string;
  ip?: string;
  socket?: { remotePort?: number };
  headers?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    method: request.method,
    url: sanitizeUrlForLog(String(request.url ?? "")),
    ...(typeof request.headers?.host === "string" ? { host: request.headers.host } : {}),
    ...(request.ip ? { remoteAddress: request.ip } : {}),
    ...(request.socket?.remotePort !== undefined ? { remotePort: request.socket.remotePort } : {})
  };
}
