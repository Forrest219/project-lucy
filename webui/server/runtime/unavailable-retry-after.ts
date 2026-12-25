/**
 * REQ-0319 §1 — standard 503 `Retry-After` contract for MCP proxy
 * `EXECUTION_RUNTIME_RELOADING` and `SERVICE_DRAINING` refusals.
 *
 * Every retry hint is derived from one deadline delta and clamped to
 * `1..30` seconds, so a host clock rollback can never produce a negative or
 * unbounded `Retry-After`. A missing/invalid deadline falls back to `2s`.
 *
 * Only MCP proxy reload/drain 503s use this helper; it intentionally does not
 * touch `/api/admin/audit`'s `503 AUDIT_QUERY_BUSY` contract (REQ-0317).
 */
import type { ServerResponse } from "node:http";

export const RETRY_AFTER_DEFAULT_MS = 2_000;
export const RETRY_AFTER_DEFAULT_SECONDS = 2;
export const RETRY_AFTER_MIN_MS = 1_000;
export const RETRY_AFTER_MAX_MS = 30_000;
export const RETRY_AFTER_MIN_SECONDS = 1;
export const RETRY_AFTER_MAX_SECONDS = 30;
export const UNAVAILABLE_HTTP_STATUS = 503;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function finiteOrUndefined(value: number | null | undefined): number | undefined {
  return isFiniteNumber(value) ? value : undefined;
}

function resolveNowMs(nowMs: number | null | undefined): number {
  return isFiniteNumber(nowMs) ? nowMs : Date.now();
}

/**
 * Milliseconds until the reload/drain deadline, clamped to `1_000..30_000`.
 *
 * Callers should pass `nowMs` sampled from the same monotonic timeline used to
 * derive `deadlineAt`; the helper itself only performs delta arithmetic on the
 * supplied values, so clock skew can only ever narrow the clamp window.
 */
export function computeRetryAfterMs(
  deadlineAt: number | null | undefined,
  nowMs?: number | null
): number {
  if (!isFiniteNumber(deadlineAt)) return RETRY_AFTER_DEFAULT_MS;
  const now = resolveNowMs(nowMs);
  const raw = deadlineAt - now;
  if (!Number.isFinite(raw)) return RETRY_AFTER_DEFAULT_MS;
  const clamped = Math.min(RETRY_AFTER_MAX_MS, Math.max(RETRY_AFTER_MIN_MS, raw));
  return Math.ceil(clamped);
}

/** Whole-second `Retry-After` header value, clamped to `1..30` (default `2`). */
export function computeRetryAfterSeconds(
  deadlineAt: number | null | undefined,
  nowMs?: number | null
): number {
  const ms = computeRetryAfterMs(deadlineAt, nowMs);
  return Math.min(
    RETRY_AFTER_MAX_SECONDS,
    Math.max(RETRY_AFTER_MIN_SECONDS, Math.ceil(ms / 1_000))
  );
}

export interface UnavailableRetryBodyInput {
  code: string;
  message: string;
  /** Wall-clock epoch deadline serialized into `error.deadlineAt`. */
  deadlineAt?: number | null;
  nowMs?: number | null;
  /**
   * Optional monotonic clock timeline (`performance.now()`), decoupled from
   * wall-clock `error.deadlineAt` so NTP clock rollbacks cannot skew
   * `Retry-After` / `retryAfterMs` (Spec §1.2).
   */
  deadlineMonoMs?: number | null;
  nowMonoMs?: number | null;
  requestId?: string | number | null;
  rejectedAt?: number | null;
  reloadGeneration?: number | null;
}

function resolveRetryAfterTimeline(input: {
  deadlineAt?: number | null;
  nowMs?: number | null;
  deadlineMonoMs?: number | null;
  nowMonoMs?: number | null;
}): { deadline: number | null | undefined; now: number } {
  if (isFiniteNumber(input.deadlineMonoMs)) {
    const monoNow = isFiniteNumber(input.nowMonoMs)
      ? input.nowMonoMs
      : performance.now();
    return { deadline: input.deadlineMonoMs, now: monoNow };
  }
  return { deadline: input.deadlineAt, now: resolveNowMs(input.nowMs) };
}

export interface UnavailableRetryErrorEnvelope {
  code: string;
  message: string;
  retryable: true;
  retryAfterMs: number;
  requestId?: string | number;
  deadlineAt?: number;
  rejectedAt?: number;
  reloadGeneration?: number;
}

export interface UnavailableRetryBody {
  ok: false;
  error: UnavailableRetryErrorEnvelope;
}

/**
 * Build the backward-compatible `{ ok: false, error: {...} }` 503 body.
 *
 * Existing fields (`code` / `message` / `requestId` / `deadlineAt` /
 * `rejectedAt`) keep their names and types; `retryable`, `retryAfterMs` and
 * optional `reloadGeneration` are additive.
 */
export function buildUnavailableRetryBody(
  input: UnavailableRetryBodyInput
): UnavailableRetryBody {
  const timeline = resolveRetryAfterTimeline(input);
  const retryAfterMs = computeRetryAfterMs(timeline.deadline, timeline.now);
  const error: UnavailableRetryErrorEnvelope = {
    code: input.code,
    message: input.message,
    retryable: true,
    retryAfterMs
  };
  if (typeof input.requestId === "string" && input.requestId.length > 0) {
    error.requestId = input.requestId;
  } else if (isFiniteNumber(input.requestId)) {
    error.requestId = input.requestId;
  }
  const deadlineAt = finiteOrUndefined(input.deadlineAt);
  if (deadlineAt !== undefined) error.deadlineAt = deadlineAt;
  const rejectedAt = finiteOrUndefined(input.rejectedAt);
  if (rejectedAt !== undefined) error.rejectedAt = rejectedAt;
  const reloadGeneration = finiteOrUndefined(input.reloadGeneration);
  if (reloadGeneration !== undefined) error.reloadGeneration = reloadGeneration;
  return { ok: false, error };
}

export interface SendUnavailableWithRetryAfterOptions extends UnavailableRetryBodyInput {}

export interface SendUnavailableWithRetryAfterResult {
  sent: boolean;
  retryAfterMs: number;
  retryAfterSeconds: number;
  body: UnavailableRetryBody;
  payload: string;
  responseBytes: number;
}

/**
 * Write a standard 503 refusal:
 * `content-type: application/json`, `cache-control: no-store`,
 * `retry-after: <1..30>` plus the structured retry body.
 *
 * Skips writing when the response is already closed/committed and reports
 * `sent: false`; callers may still use `responseBytes` for telemetry.
 */
export function sendUnavailableWithRetryAfter(
  res: ServerResponse,
  options: SendUnavailableWithRetryAfterOptions
): SendUnavailableWithRetryAfterResult {
  const timeline = resolveRetryAfterTimeline(options);
  const body = buildUnavailableRetryBody({
    ...options,
    ...(isFiniteNumber(options.deadlineMonoMs)
      ? { deadlineMonoMs: timeline.deadline, nowMonoMs: timeline.now }
      : { nowMs: timeline.now })
  });
  const retryAfterMs = body.error.retryAfterMs;
  const retryAfterSeconds = computeRetryAfterSeconds(timeline.deadline, timeline.now);
  const payload = JSON.stringify(body);
  const responseBytes = Buffer.byteLength(payload);
  const alreadyClosed = Boolean(res.writableEnded || res.destroyed || res.headersSent);
  if (alreadyClosed) {
    return {
      sent: false,
      retryAfterMs,
      retryAfterSeconds,
      body,
      payload,
      responseBytes
    };
  }
  res.writeHead(UNAVAILABLE_HTTP_STATUS, {
    "content-type": "application/json",
    "cache-control": "no-store",
    "retry-after": String(retryAfterSeconds)
  });
  res.end(payload);
  return {
    sent: true,
    retryAfterMs,
    retryAfterSeconds,
    body,
    payload,
    responseBytes
  };
}
