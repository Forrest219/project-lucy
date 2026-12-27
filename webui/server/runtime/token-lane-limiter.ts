/**
 * REQ-0318 E-03 — token-level interactive/batch dual-lane concurrency limiter.
 *
 * - `interactive`: per-token default 8, short wait default 500 ms.
 * - `batch`: per-token default 2, immediate refusal (0 ms wait).
 * - Global pools keep the interactive reserve >= 70% and batch <= 30%.
 * - Refusal is HTTP 429 `CONCURRENCY_LIMIT_EXCEEDED` + `Retry-After`; never
 *   the 503 reload/drain contract owned by REQ-0319.
 */
import type { ServerResponse } from "node:http";

export type LaneName = "interactive" | "batch";

export const CONCURRENCY_LIMIT_EXCEEDED = "CONCURRENCY_LIMIT_EXCEEDED";
export const CONCURRENCY_LIMIT_HTTP_STATUS = 429;
export const CONCURRENCY_LIMIT_MESSAGE = "并发配额已满，无法继续处理，请稍后重试。";

export const TOKEN_LANE_DEFAULTS = {
  perToken: { interactive: 8, batch: 2 },
  globalTotal: 48,
  globalInteractive: 34,
  globalBatch: 14,
  waitMs: { interactive: 500, batch: 0 },
  retryAfterMs: 1_000
} as const;

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : fallback;
}

export interface TokenLaneLimitOptions {
  perToken?: Partial<Record<LaneName, number>>;
  globalTotal?: number;
  globalInteractive?: number;
  globalBatch?: number;
  waitMs?: Partial<Record<LaneName, number>>;
  retryAfterMs?: number;
}

export interface ResolvedTokenLaneLimits {
  perToken: Record<LaneName, number>;
  globalInteractive: number;
  globalBatch: number;
  waitMs: Record<LaneName, number>;
  retryAfterMs: number;
}

export function resolveTokenLaneLimits(
  options: TokenLaneLimitOptions = {}
): ResolvedTokenLaneLimits {
  const globalTotal = positiveInt(options.globalTotal, TOKEN_LANE_DEFAULTS.globalTotal);
  const maxBatch = Math.max(1, Math.floor(globalTotal * 0.3));
  const minInteractive = Math.max(1, globalTotal - maxBatch);
  const globalBatch = Math.min(
    maxBatch,
    positiveInt(options.globalBatch, Math.min(TOKEN_LANE_DEFAULTS.globalBatch, maxBatch))
  );
  const globalInteractive = Math.max(
    minInteractive,
    Math.min(
      globalTotal - globalBatch,
      positiveInt(options.globalInteractive, Math.max(TOKEN_LANE_DEFAULTS.globalInteractive, minInteractive))
    )
  );
  return {
    perToken: {
      interactive: positiveInt(options.perToken?.interactive, TOKEN_LANE_DEFAULTS.perToken.interactive),
      batch: positiveInt(options.perToken?.batch, TOKEN_LANE_DEFAULTS.perToken.batch)
    },
    globalInteractive,
    globalBatch,
    waitMs: {
      interactive: Math.max(0, Math.floor(options.waitMs?.interactive ?? TOKEN_LANE_DEFAULTS.waitMs.interactive)),
      batch: Math.max(0, Math.floor(options.waitMs?.batch ?? TOKEN_LANE_DEFAULTS.waitMs.batch))
    },
    retryAfterMs: positiveInt(options.retryAfterMs, TOKEN_LANE_DEFAULTS.retryAfterMs)
  };
}

export type LaneLease = {
  readonly lane: LaneName;
  readonly tokenId: string;
  readonly released: boolean;
  release(): void;
};

export type LaneLimitRejection = {
  readonly allowed: false;
  readonly reason: "lane_limit";
  readonly lane: LaneName;
  readonly scope: "token" | "global";
  readonly retryAfterMs: number;
  readonly retryAfterSeconds: number;
};

export type LaneCancelledRejection = {
  readonly allowed: false;
  readonly reason: "cancelled";
  readonly lane: LaneName;
  readonly retryAfterMs: 0;
  readonly retryAfterSeconds: 0;
};

export type LaneRejection = LaneLimitRejection | LaneCancelledRejection;

export type LaneAcquireResult =
  | { readonly allowed: true; readonly lease: LaneLease }
  | LaneRejection;

export function isLaneLimitRejection(result: LaneAcquireResult): result is LaneLimitRejection {
  return !result.allowed && result.reason === "lane_limit";
}

export interface LaneWaitDurationMetric {
  total: number;
  max: number;
  count: number;
}

export interface LaneMetrics {
  in_flight: number;
  queued: number;
  rejected_429_total: number;
  wait_duration_ms: LaneWaitDurationMetric;
}

export interface TokenLaneMetricsSnapshot {
  interactive: LaneMetrics;
  batch: LaneMetrics;
}

type TokenCounts = Record<LaneName, number>;

type AcquireAttempt =
  | { allowed: true; lease: LaneLease }
  | { allowed: false; scope: "token" | "global" };

type Waiter = {
  lane: LaneName;
  tokenId: string;
  enqueuedAt: number;
  timeout: NodeJS.Timeout;
  abortCleanup?: () => void;
  finish: (result: LaneAcquireResult) => void;
};

function cancelledRejection(lane: LaneName): LaneCancelledRejection {
  return { allowed: false, reason: "cancelled", lane, retryAfterMs: 0, retryAfterSeconds: 0 };
}

export class TokenLaneLimiter {
  private readonly limits: ResolvedTokenLaneLimits;
  private readonly now: () => number;
  private readonly active: TokenCounts = { interactive: 0, batch: 0 };
  private readonly byToken = new Map<string, TokenCounts>();
  private readonly waiters: Waiter[] = [];
  private readonly rejected: TokenCounts = { interactive: 0, batch: 0 };
  private readonly waitDuration: Record<LaneName, LaneWaitDurationMetric> = {
    interactive: { total: 0, max: 0, count: 0 },
    batch: { total: 0, max: 0, count: 0 }
  };

  constructor(options: TokenLaneLimitOptions & { now?: () => number } = {}) {
    this.limits = resolveTokenLaneLimits(options);
    this.now = options.now ?? Date.now;
  }

  tryAcquire(tokenId: string, lane: LaneName): LaneAcquireResult {
    const attempt = this.attempt(tokenId, lane);
    if (attempt.allowed) return attempt;
    return this.rejectLimit(lane, attempt.scope);
  }

  async acquire(
    tokenId: string,
    lane: LaneName,
    options: { signal?: AbortSignal; timeoutMs?: number } = {}
  ): Promise<LaneAcquireResult> {
    if (options.signal?.aborted) return cancelledRejection(lane);
    const attempt = this.attempt(tokenId, lane);
    if (attempt.allowed) return attempt;
    const waitMs = Math.max(0, Math.floor(options.timeoutMs ?? this.limits.waitMs[lane]));
    if (waitMs <= 0) return this.rejectLimit(lane, attempt.scope);
    return await this.enqueue(tokenId, lane, waitMs, options.signal);
  }

  snapshot(): TokenLaneMetricsSnapshot {
    return {
      interactive: this.laneMetrics("interactive"),
      batch: this.laneMetrics("batch")
    };
  }

  private attempt(tokenId: string, lane: LaneName): AcquireAttempt {
    const tokenCount = this.byToken.get(tokenId)?.[lane] ?? 0;
    if (tokenCount >= this.limits.perToken[lane]) return { allowed: false, scope: "token" };
    const globalLimit = lane === "interactive" ? this.limits.globalInteractive : this.limits.globalBatch;
    if (this.active[lane] >= globalLimit) return { allowed: false, scope: "global" };
    return { allowed: true, lease: this.reserve(tokenId, lane) };
  }

  private reserve(tokenId: string, lane: LaneName): LaneLease {
    this.active[lane] += 1;
    const counts = this.byToken.get(tokenId) ?? { interactive: 0, batch: 0 };
    counts[lane] += 1;
    this.byToken.set(tokenId, counts);
    let released = false;
    const limiter = this;
    return {
      lane,
      tokenId,
      get released(): boolean {
        return released;
      },
      release(): void {
        if (released) return;
        released = true;
        limiter.active[lane] = Math.max(0, limiter.active[lane] - 1);
        const current = limiter.byToken.get(tokenId);
        if (current) {
          current[lane] = Math.max(0, current[lane] - 1);
          if (current.interactive === 0 && current.batch === 0) limiter.byToken.delete(tokenId);
        }
        limiter.pump(lane);
      }
    };
  }

  private enqueue(
    tokenId: string,
    lane: LaneName,
    waitMs: number,
    signal?: AbortSignal
  ): Promise<LaneAcquireResult> {
    return new Promise<LaneAcquireResult>((resolve) => {
      const enqueuedAt = this.now();
      let settled = false;
      const waiter = {} as Waiter;
      waiter.lane = lane;
      waiter.tokenId = tokenId;
      waiter.enqueuedAt = enqueuedAt;
      waiter.finish = (result: LaneAcquireResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(waiter.timeout);
        waiter.abortCleanup?.();
        const index = this.waiters.indexOf(waiter);
        if (index !== -1) this.waiters.splice(index, 1);
        this.recordWait(lane, Math.max(0, this.now() - enqueuedAt));
        resolve(result);
      };
      waiter.timeout = setTimeout(() => {
        waiter.finish(this.rejectLimit(lane, this.currentScope(tokenId, lane)));
      }, waitMs);
      waiter.timeout.unref?.();
      if (signal) {
        const onAbort = () => waiter.finish(cancelledRejection(lane));
        signal.addEventListener("abort", onAbort, { once: true });
        waiter.abortCleanup = () => signal.removeEventListener("abort", onAbort);
      }
      this.waiters.push(waiter);
      if (signal?.aborted) waiter.finish(cancelledRejection(lane));
    });
  }

  private pump(lane: LaneName): void {
    let index = 0;
    while (index < this.waiters.length) {
      const waiter = this.waiters[index]!;
      if (waiter.lane !== lane) {
        index += 1;
        continue;
      }
      const attempt = this.attempt(waiter.tokenId, lane);
      if (!attempt.allowed) {
        index += 1;
        continue;
      }
      waiter.finish({ allowed: true, lease: attempt.lease });
    }
  }

  private currentScope(tokenId: string, lane: LaneName): "token" | "global" {
    const tokenCount = this.byToken.get(tokenId)?.[lane] ?? 0;
    if (tokenCount >= this.limits.perToken[lane]) return "token";
    return "global";
  }

  private rejectLimit(lane: LaneName, scope: "token" | "global"): LaneLimitRejection {
    this.rejected[lane] += 1;
    const retryAfterMs = this.limits.retryAfterMs;
    return {
      allowed: false,
      reason: "lane_limit",
      lane,
      scope,
      retryAfterMs,
      retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1_000))
    };
  }

  private recordWait(lane: LaneName, durationMs: number): void {
    const metric = this.waitDuration[lane];
    metric.total += durationMs;
    metric.max = Math.max(metric.max, durationMs);
    metric.count += 1;
  }

  private laneMetrics(lane: LaneName): LaneMetrics {
    return {
      in_flight: this.active[lane],
      queued: this.waiters.reduce((count, waiter) => count + (waiter.lane === lane ? 1 : 0), 0),
      rejected_429_total: this.rejected[lane],
      wait_duration_ms: { ...this.waitDuration[lane] }
    };
  }
}

export interface ConcurrencyLimitErrorEnvelope {
  code: typeof CONCURRENCY_LIMIT_EXCEEDED;
  message: string;
  lane: LaneName;
  retryable: true;
  retryAfterMs: number;
  scope?: "token" | "global";
}

export interface ConcurrencyLimitBody {
  ok: false;
  error: ConcurrencyLimitErrorEnvelope;
}

export type ConcurrencyLimitResponseInput = {
  lane: LaneName;
  retryAfterMs: number;
  scope?: "token" | "global";
  message?: string;
};

export function buildConcurrencyLimitBody(input: ConcurrencyLimitResponseInput): ConcurrencyLimitBody {
  const error: ConcurrencyLimitErrorEnvelope = {
    code: CONCURRENCY_LIMIT_EXCEEDED,
    message: input.message ?? CONCURRENCY_LIMIT_MESSAGE,
    lane: input.lane,
    retryable: true,
    retryAfterMs: Math.max(0, Math.floor(input.retryAfterMs))
  };
  if (input.scope) error.scope = input.scope;
  return { ok: false, error };
}

export interface SendConcurrencyLimitResult {
  sent: boolean;
  retryAfterMs: number;
  retryAfterSeconds: number;
  body: ConcurrencyLimitBody;
  payload: string;
  responseBytes: number;
}

export function sendConcurrencyLimitExceeded(
  res: ServerResponse,
  input: ConcurrencyLimitResponseInput
): SendConcurrencyLimitResult {
  const retryAfterMs = Math.max(0, Math.floor(input.retryAfterMs));
  const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1_000));
  const body = buildConcurrencyLimitBody({ ...input, retryAfterMs });
  const payload = JSON.stringify(body);
  const responseBytes = Buffer.byteLength(payload);
  if (res.writableEnded || res.destroyed || res.headersSent) {
    return { sent: false, retryAfterMs, retryAfterSeconds, body, payload, responseBytes };
  }
  res.writeHead(CONCURRENCY_LIMIT_HTTP_STATUS, {
    "content-type": "application/json",
    "cache-control": "no-store",
    "retry-after": String(retryAfterSeconds)
  });
  res.end(payload);
  return { sent: true, retryAfterMs, retryAfterSeconds, body, payload, responseBytes };
}
