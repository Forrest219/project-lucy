/**
 * REQ-0319 §4.2 — structured MCP `MCP_SESSION_EXPIRED` contract and single
 * transparent session rebuild.
 *
 * - `buildMcpSessionExpiredPayload` produces the machine-readable 404 body
 *   (`code: "MCP_SESSION_EXPIRED"`, `retryable: true`, `action: "reinitialize"`,
 *   `sessionState: "expired_after_reload"`).
 * - `isSessionExpiredResponse` recognizes both the structured payload and
 *   legacy session-expired signatures (raw KTX 404 `Unknown MCP session` and
 *   the proxy's `upstream_session_required` + `upstreamStatus: 404` shape).
 * - `executeWithSingleSessionReinit` rebuilds the session at most once.
 *   Idempotent reads are retried once after rebuild; non-idempotent writes are
 *   NEVER replayed — they rebuild the session and throw a typed error instead.
 */

export const MCP_SESSION_EXPIRED = "MCP_SESSION_EXPIRED" as const;
export const MCP_SESSION_EXPIRED_MESSAGE =
  "MCP 会话已因执行层重载或重启失效，请重新执行 initialize 建立会话。" as const;
export const MCP_SESSION_EXPIRED_ACTION = "reinitialize" as const;
export const MCP_SESSION_EXPIRED_SESSION_STATE = "expired_after_reload" as const;
export const MCP_SESSION_REINIT_LOOP_CODE = "MCP_SESSION_REINIT_LOOP" as const;
export const MCP_SESSION_REINIT_FAILED_CODE = "MCP_SESSION_REINIT_FAILED" as const;
export const MAX_SESSION_REINIT_ATTEMPTS = 1 as const;

// ─── Structured payload builder ──────────────────────────────────────────────

export interface McpSessionExpiredPayloadOptions {
  message?: string;
  requestId?: string | number;
  reloadGeneration?: number;
}

export interface McpSessionExpiredErrorPayload {
  code: typeof MCP_SESSION_EXPIRED;
  message: string;
  retryable: true;
  action: typeof MCP_SESSION_EXPIRED_ACTION;
  sessionState: typeof MCP_SESSION_EXPIRED_SESSION_STATE;
  requestId?: string | number;
  reloadGeneration?: number;
}

export interface McpSessionExpiredPayload extends McpSessionExpiredErrorPayload {
  ok: false;
  error: McpSessionExpiredErrorPayload;
}

/**
 * Build the structured `MCP_SESSION_EXPIRED` body. Fields are present both at
 * the top level and inside the `error` envelope so existing envelope readers
 * and flat machine readers agree.
 */
export function buildMcpSessionExpiredPayload(
  options: McpSessionExpiredPayloadOptions = {}
): McpSessionExpiredPayload {
  const message =
    typeof options.message === "string" && options.message.trim().length > 0
      ? options.message.trim()
      : MCP_SESSION_EXPIRED_MESSAGE;
  const base: McpSessionExpiredErrorPayload = {
    code: MCP_SESSION_EXPIRED,
    message,
    retryable: true,
    action: MCP_SESSION_EXPIRED_ACTION,
    sessionState: MCP_SESSION_EXPIRED_SESSION_STATE
  };
  if (
    typeof options.requestId === "string" &&
    options.requestId.length > 0
  ) {
    base.requestId = options.requestId;
  } else if (typeof options.requestId === "number" && Number.isFinite(options.requestId)) {
    base.requestId = options.requestId;
  }
  if (
    typeof options.reloadGeneration === "number" &&
    Number.isFinite(options.reloadGeneration)
  ) {
    base.reloadGeneration = options.reloadGeneration;
  }
  return {
    ok: false,
    ...base,
    error: { ...base }
  };
}

// ─── Response / error detection ──────────────────────────────────────────────

const LEGACY_SESSION_EXPIRED_PATTERNS: readonly RegExp[] = [
  /\bunknown\s+mcp\s+session\b/i,
  /\binitialize\s+request\s+is\s+required\b/i,
  /\binvalid\s+(?:mcp\s+)?session(?:[-_\s]?id)?\b/i,
  /\bmcp[-_\s]?session(?:[-_\s]?id)?\b[^\n]{0,40}\b(?:expired|unknown|invalid|missing|not\s+found)\b/i,
  /\bsession(?:[-_\s]?id)?\b[^\n]{0,40}\b(?:expired|unknown|invalid|missing|not\s+found)\b/i,
  /\bsession\s+(?:is\s+|has\s+)?(?:expired|unknown|invalid|not\s+found)\b/i
];

function matchesLegacySessionExpired(text: string): boolean {
  return LEGACY_SESSION_EXPIRED_PATTERNS.some((pattern) => pattern.test(text));
}

function normalizedUpper(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim().toUpperCase()
    : undefined;
}

function decodeBodyText(body: unknown): string | undefined {
  if (typeof body === "string") return body;
  if (Buffer.isBuffer(body)) return body.toString("utf8");
  if (body instanceof Uint8Array) return Buffer.from(body).toString("utf8");
  return undefined;
}

function readStatus(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function objectIndicatesSessionExpired(
  value: unknown,
  httpStatus: number | undefined,
  depth: number,
  seen: WeakSet<object>
): boolean {
  if (depth > 8 || value === null || typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((item) =>
      objectIndicatesSessionExpired(item, httpStatus, depth + 1, seen)
    );
  }
  const record = value as Record<string, unknown>;
  const localStatus =
    readStatus(record.status) ??
    readStatus(record.statusCode) ??
    readStatus(record.httpStatus) ??
    readStatus(record.upstreamStatus);
  const notFound = httpStatus === 404 || localStatus === 404;
  const effectiveHttpStatus = notFound ? 404 : httpStatus;
  const isSuccessStatus =
    effectiveHttpStatus !== undefined &&
    effectiveHttpStatus >= 200 &&
    effectiveHttpStatus < 300;

  // On 2xx responses, never treat success payloads (ok: true or JSON-RPC result
  // without an error envelope) as session-expired even if the returned data
  // mentions "MCP_SESSION_EXPIRED" (e.g. audit logs or docs).
  if (depth === 0 && isSuccessStatus) {
    if (record.ok === true && !("error" in record)) return false;
    if ("result" in record && !("error" in record)) return false;
  }

  for (const key of ["code", "reason", "errorCode", "error_code"]) {
    const code = normalizedUpper(record[key]);
    if (code === MCP_SESSION_EXPIRED) return true;
  }
  const sessionState = normalizedUpper(
    record.sessionState ?? record.session_state
  );
  if (sessionState === MCP_SESSION_EXPIRED_SESSION_STATE.toUpperCase()) return true;
  if (normalizedUpper(record.reason) === "UPSTREAM_SESSION_REQUIRED" && notFound) {
    return true;
  }

  for (const key of ["message", "hint", "detail", "error"]) {
    const text = record[key];
    if (typeof text !== "string") continue;
    if (!isSuccessStatus && text.toUpperCase().includes(MCP_SESSION_EXPIRED)) return true;
    if (notFound && matchesLegacySessionExpired(text)) return true;
  }

  for (const key of Object.keys(record)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (isSuccessStatus && key === "result") continue;
    const child = record[key];
    if (child !== null && typeof child === "object") {
      if (
        objectIndicatesSessionExpired(child, effectiveHttpStatus, depth + 1, seen)
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * True when an HTTP response represents a session-expired refusal.
 *
 * Structured `MCP_SESSION_EXPIRED` payloads are detected regardless of status
 * (for 2xx, only inside an explicit error envelope, never in success `result`
 * payloads); legacy text/JSON signatures require a 404 (either the HTTP status
 * or an embedded `upstreamStatus`/`status` of 404).
 */
export function isSessionExpiredResponse(
  status: number | null | undefined,
  body: unknown
): boolean {
  const httpStatus = readStatus(status);
  const isSuccessStatus =
    httpStatus !== undefined && httpStatus >= 200 && httpStatus < 300;
  const text = decodeBodyText(body);
  if (text !== undefined) {
    const trimmed = text.trim();
    if (trimmed.length > 0) {
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          const parsed: unknown = JSON.parse(trimmed);
          return objectIndicatesSessionExpired(
            parsed,
            httpStatus,
            0,
            new WeakSet()
          );
        } catch {
          // Not JSON — fall through to raw text matching for non-2xx responses.
        }
      }
      if (!isSuccessStatus && text.toUpperCase().includes(MCP_SESSION_EXPIRED)) {
        return true;
      }
      if (httpStatus === 404 && matchesLegacySessionExpired(text)) return true;
    }
    return false;
  }
  if (body !== null && typeof body === "object") {
    return objectIndicatesSessionExpired(body, httpStatus, 0, new WeakSet());
  }
  return false;
}

/** True when a thrown error represents a session-expired failure. */
export function isSessionExpiredError(error: unknown): boolean {
  if (typeof error === "string") {
    return (
      error.toUpperCase().includes(MCP_SESSION_EXPIRED) ||
      matchesLegacySessionExpired(error)
    );
  }
  if (error === null || typeof error !== "object") return false;
  if (error instanceof McpSessionReinitFailedError) return false;
  if (error instanceof McpSessionExpiredError) return true;
  const record = error as Record<string, unknown>;
  const status =
    readStatus(record.status) ??
    readStatus(record.statusCode) ??
    readStatus(record.httpStatus);
  if (isSessionExpiredResponse(status, record)) return true;
  const body = record.body ?? record.responseBody ?? record.response;
  if (body !== undefined && isSessionExpiredResponse(status, body)) return true;
  if (normalizedUpper(record.code) === MCP_SESSION_EXPIRED) return true;
  if (
    normalizedUpper(record.sessionState ?? record.session_state) ===
    MCP_SESSION_EXPIRED_SESSION_STATE.toUpperCase()
  ) {
    return true;
  }
  if (
    typeof record.message === "string" &&
    (status === undefined || status === 404) &&
    matchesLegacySessionExpired(record.message)
  ) {
    return true;
  }
  return false;
}

// ─── Typed errors ────────────────────────────────────────────────────────────

export interface McpSessionExpiredErrorOptions {
  statusCode?: number;
  body?: unknown;
  cause?: unknown;
}

/** Client-side structured session-expired error. */
export class McpSessionExpiredError extends Error {
  readonly code = MCP_SESSION_EXPIRED;
  readonly retryable = true;
  readonly action = MCP_SESSION_EXPIRED_ACTION;
  readonly sessionState = MCP_SESSION_EXPIRED_SESSION_STATE;
  readonly statusCode: number;
  readonly body?: unknown;

  constructor(
    message: string = MCP_SESSION_EXPIRED_MESSAGE,
    options: McpSessionExpiredErrorOptions = {}
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "McpSessionExpiredError";
    this.statusCode = options.statusCode ?? 404;
    if (options.body !== undefined) this.body = options.body;
  }
}

/**
 * Anti-loop guard error: the session was already rebuilt once in this call and
 * the request still reported itself expired. No further rebuild/retry occurs.
 */
export class McpSessionReinitLoopError extends Error {
  readonly code = MCP_SESSION_REINIT_LOOP_CODE;
  readonly retryable = true;
  readonly action = MCP_SESSION_EXPIRED_ACTION;
  readonly sessionState = MCP_SESSION_EXPIRED_SESSION_STATE;
  readonly reinitialized = true;
  readonly antiLoopGuard = true;
  readonly statusCode: number;
  readonly body?: unknown;

  constructor(
    message = "MCP 会话在单次自动重建后仍然失效；已触发防循环护栏，停止继续重建与重试。",
    options: McpSessionExpiredErrorOptions = {}
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "McpSessionReinitLoopError";
    this.statusCode = options.statusCode ?? 404;
    if (options.body !== undefined) this.body = options.body;
  }
}

/**
 * Thrown for non-idempotent (write) requests after the session was rebuilt
 * once. The write is NEVER replayed; callers must verify side effects first.
 */
export class McpNonIdempotentSessionExpiredError extends Error {
  readonly code = MCP_SESSION_EXPIRED;
  readonly retryable = false;
  readonly action = MCP_SESSION_EXPIRED_ACTION;
  readonly sessionState = MCP_SESSION_EXPIRED_SESSION_STATE;
  readonly reinitialized: boolean;
  readonly replayed = false;
  readonly nonIdempotent = true;
  readonly statusCode: number;
  readonly body?: unknown;

  constructor(
    message = "MCP 会话已因重载/重启失效；会话已重建，但该写操作未自动重放（可能已产生副作用），请确认结果后再决定是否手动重试。",
    options: McpSessionExpiredErrorOptions & { reinitialized?: boolean } = {}
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "McpNonIdempotentSessionExpiredError";
    this.statusCode = options.statusCode ?? 404;
    this.reinitialized = options.reinitialized ?? true;
    if (options.body !== undefined) this.body = options.body;
  }
}

/** Session rebuild itself failed (for example initialize handshake error). */
export class McpSessionReinitFailedError extends Error {
  readonly code = MCP_SESSION_REINIT_FAILED_CODE;
  readonly retryable = true;
  readonly action = MCP_SESSION_EXPIRED_ACTION;
  readonly sessionState = MCP_SESSION_EXPIRED_SESSION_STATE;
  readonly reinitialized = false;
  readonly replayed = false;
  readonly nonIdempotent: boolean;

  constructor(
    message = "MCP 会话失效后重建失败，请确认执行层恢复后重新执行 initialize。",
    options: { cause?: unknown; nonIdempotent?: boolean } = {}
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "McpSessionReinitFailedError";
    this.nonIdempotent = options.nonIdempotent === true;
  }
}

// ─── Single automatic rebuild helper ─────────────────────────────────────────

export interface SessionReinitAttemptContext {
  /** 0 = original call; 1 = single retry after rebuild (idempotent only). */
  attempt: 0 | 1;
  reinitialized: boolean;
}

export interface SessionReinitContext {
  reason: typeof MCP_SESSION_EXPIRED;
  attempt: number;
}

export interface ExecuteWithSingleSessionReinitOptions<T> {
  /** Only `true` allows replaying `execute` after a session rebuild. */
  isIdempotent: boolean;
  execute: (context: SessionReinitAttemptContext) => T | Promise<T>;
  reinitialize: (context: SessionReinitContext) => unknown;
}

interface ExpiredObservation {
  statusCode?: number;
  body?: unknown;
  cause: unknown;
}

function isAlreadyReinitialized(error: unknown): boolean {
  return isPlainRecord(error) && error.reinitialized === true;
}

function responseLikeParts(
  value: unknown
): { status?: number; body?: unknown; hasBodyKey: boolean } | undefined {
  if (!isPlainRecord(value)) return undefined;
  const status = readStatus(value.status) ?? readStatus(value.statusCode);
  const hasBodyKey =
    "body" in value || "responseBody" in value || "text" in value;
  if (status === undefined && !hasBodyKey) return undefined;
  const body =
    value.body !== undefined
      ? value.body
      : value.responseBody !== undefined
        ? value.responseBody
        : value.text;
  return {
    ...(status !== undefined ? { status } : {}),
    ...(body !== undefined ? { body } : {}),
    hasBodyKey
  };
}

function observeExpiredResult(value: unknown): ExpiredObservation | undefined {
  if (value === undefined || value === null) return undefined;
  if (value instanceof McpSessionExpiredError) {
    return {
      statusCode: value.statusCode,
      ...(value.body !== undefined ? { body: value.body } : {}),
      cause: value
    };
  }
  if (!isPlainRecord(value)) return undefined;
  const parts = responseLikeParts(value);
  if (parts) {
    const effectiveBody = parts.hasBodyKey ? parts.body : value;
    if (isSessionExpiredResponse(parts.status, effectiveBody)) {
      return {
        ...(parts.status !== undefined ? { statusCode: parts.status } : {}),
        ...(effectiveBody !== undefined ? { body: effectiveBody } : {}),
        cause: value
      };
    }
    return undefined;
  }
  if (isSessionExpiredResponse(undefined, value)) {
    const status = readStatus(value.status) ?? readStatus(value.statusCode);
    return {
      ...(status !== undefined ? { statusCode: status } : {}),
      body: value,
      cause: value
    };
  }
  return undefined;
}

function observeExpiredThrown(error: unknown): ExpiredObservation | undefined {
  if (!isSessionExpiredError(error)) return undefined;
  if (isPlainRecord(error)) {
    const status =
      readStatus(error.status) ??
      readStatus(error.statusCode) ??
      readStatus(error.httpStatus);
    const body =
      error.body !== undefined
        ? error.body
        : error.responseBody !== undefined
          ? error.responseBody
          : error.response;
    return {
      ...(status !== undefined ? { statusCode: status } : {}),
      ...(body !== undefined ? { body } : {}),
      cause: error
    };
  }
  return { cause: error };
}

function observationErrorOptions(observation: ExpiredObservation): McpSessionExpiredErrorOptions {
  return {
    ...(observation.statusCode !== undefined ? { statusCode: observation.statusCode } : {}),
    ...(observation.body !== undefined ? { body: observation.body } : {}),
    cause: observation.cause
  };
}

/**
 * Run `execute` with at most ONE transparent `reinitialize()`.
 *
 * - On success, returns the value unchanged.
 * - On session-expired (thrown error or response-shaped return):
 *   - non-idempotent: rebuilds the session once, then throws
 *     `McpNonIdempotentSessionExpiredError` WITHOUT calling `execute` again;
 *   - idempotent: rebuilds the session once and retries `execute` once; if the
 *     retry is still expired, throws `McpSessionReinitLoopError` (anti-loop).
 * - Non-session errors propagate unchanged with no rebuild or retry.
 */
export async function executeWithSingleSessionReinit<T>(
  options: ExecuteWithSingleSessionReinitOptions<T>
): Promise<T> {
  if (!options || typeof options.execute !== "function") {
    throw new TypeError("executeWithSingleSessionReinit requires an execute function");
  }
  if (typeof options.reinitialize !== "function") {
    throw new TypeError("executeWithSingleSessionReinit requires a reinitialize function");
  }
  const idempotent = options.isIdempotent === true;
  let reinitAttempted = false;

  const reinitOnce = async (): Promise<void> => {
    if (reinitAttempted) {
      // Explicit anti-loop guard: never rebuild the session more than once.
      throw new McpSessionReinitLoopError();
    }
    reinitAttempted = true;
    try {
      await options.reinitialize({ reason: MCP_SESSION_EXPIRED, attempt: 1 });
    } catch (cause) {
      throw new McpSessionReinitFailedError(
        idempotent
          ? "MCP 会话失效后重建失败，请确认执行层恢复后重新执行 initialize。"
          : "MCP 会话失效后重建失败；该写操作未自动重放，请确认执行层恢复后再处理。",
        { cause, nonIdempotent: !idempotent }
      );
    }
  };

  const runAttempt = async (
    attempt: 0 | 1,
    reinitialized: boolean
  ): Promise<{ ok: true; value: T } | { ok: false; observation: ExpiredObservation }> => {
    try {
      const value = await options.execute({ attempt, reinitialized });
      const observation = observeExpiredResult(value);
      if (observation) return { ok: false, observation };
      return { ok: true, value };
    } catch (error) {
      const observation = observeExpiredThrown(error);
      if (observation) return { ok: false, observation };
      throw error;
    }
  };

  const first = await runAttempt(0, false);
  if (first.ok) return first.value;
  const firstObservation = first.observation;

  // Cross-layer anti-loop: the error already carries `reinitialized: true`.
  if (isAlreadyReinitialized(firstObservation.cause)) {
    if (idempotent) {
      throw new McpSessionReinitLoopError(
        "MCP 会话防循环护栏：该失效错误已重建过一次会话，不再自动重建或重试。",
        observationErrorOptions(firstObservation)
      );
    }
    throw new McpNonIdempotentSessionExpiredError(undefined, {
      ...observationErrorOptions(firstObservation),
      reinitialized: true
    });
  }

  if (!idempotent) {
    await reinitOnce();
    throw new McpNonIdempotentSessionExpiredError(undefined, {
      ...observationErrorOptions(firstObservation),
      reinitialized: true
    });
  }

  await reinitOnce();
  // Explicit invariant: replay is only legal after the single rebuild.
  if (!reinitAttempted || MAX_SESSION_REINIT_ATTEMPTS < 1) {
    throw new McpSessionReinitLoopError(
      "MCP 会话防循环护栏：未完成单次会话重建，拒绝重试。",
      observationErrorOptions(firstObservation)
    );
  }

  const retry = await runAttempt(1, true);
  if (retry.ok) return retry.value;
  throw new McpSessionReinitLoopError(
    "MCP 会话在单次自动重建后仍然失效；已触发防循环护栏，停止继续重建与重试。",
    observationErrorOptions(retry.observation)
  );
}
