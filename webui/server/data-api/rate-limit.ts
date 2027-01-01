/**
 * REQ-0198 v1.7 D1 & §2.7 — Two-tier rate limiting, independent concurrency semaphore,
 * pre-auth throttle 1-minute rollup, and 300s fixed-window query/metadata budget.
 *
 * Defaults (Spec §7 Q4):
 * - Pre-auth coarse limit: global 240 req/min, per-IP 120 req/min (TCP peer IP unless trusted proxy CIDR).
 * - Post-auth per-Token limit: 60 req/min, burst 15, refill 1 token/sec.
 * - Independent concurrency pool: min(LUCY_DATA_API_MAX_CONCURRENCY || 4, floor(ktxCapacity / 2)).
 * - Fixed 300s window budget (interactive): 60 queries, 200 metadata calls; integration exempt => shadow count.
 */

import type { IncomingMessage } from "node:http";

export interface TokenBucketConfig {
  readonly capacity: number;
  readonly refillPerSec: number;
}

class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;

  constructor(private readonly cfg: TokenBucketConfig, nowMs: number) {
    this.tokens = cfg.capacity;
    this.lastRefillMs = nowMs;
  }

  tryTake(nowMs: number): { readonly ok: true } | { readonly ok: false; readonly retryAfterMs: number } {
    const elapsedSec = Math.max(0, (nowMs - this.lastRefillMs) / 1000);
    if (elapsedSec > 0) {
      this.tokens = Math.min(this.cfg.capacity, this.tokens + elapsedSec * this.cfg.refillPerSec);
      this.lastRefillMs = nowMs;
    }
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return { ok: true };
    }
    const deficit = 1 - this.tokens;
    const waitSec = Math.ceil(deficit / this.cfg.refillPerSec);
    return { ok: false, retryAfterMs: Math.max(1000, waitSec * 1000) };
  }
}

export interface PreAuthThrottleSnapshot {
  readonly totalRejected: number;
  readonly windowStartMs: number;
  readonly windowRejected: number;
  readonly windowIpBuckets: number;
}

export class PreAuthCoarseLimiter {
  private readonly globalBucket: TokenBucket;
  private readonly ipBuckets = new Map<string, { bucket: TokenBucket; lastSeenMs: number }>();
  private readonly trustedProxies: readonly string[];
  private totalRejected = 0;
  private windowStartMs: number;
  private windowRejected = 0;
  private readonly windowIps = new Set<string>();
  private readonly flushTimer?: ReturnType<typeof setInterval>;

  constructor(options: {
    readonly globalPerMin?: number;
    readonly perIpPerMin?: number;
    readonly trustedProxyCidrs?: string;
    readonly nowMs?: number;
    readonly enablePeriodicLog?: boolean;
  } = {}) {
    const now = options.nowMs ?? Date.now();
    const globalPerMin = options.globalPerMin ?? 240;
    const perIpPerMin = options.perIpPerMin ?? 120;
    this.globalBucket = new TokenBucket({ capacity: globalPerMin, refillPerSec: globalPerMin / 60 }, now);
    this.perIpConfig = { capacity: perIpPerMin, refillPerSec: perIpPerMin / 60 };
    this.trustedProxies = (options.trustedProxyCidrs ?? process.env.LUCY_TRUSTED_PROXY_CIDRS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    this.windowStartMs = now;
    if (options.enablePeriodicLog !== false) {
      this.flushTimer = setInterval(() => this.flushWindowSummary(Date.now()), 60_000);
      this.flushTimer.unref?.();
    }
  }

  private readonly perIpConfig: TokenBucketConfig;

  resolveClientIp(req: IncomingMessage): string {
    const peer = req.socket?.remoteAddress ?? "unknown";
    if (this.trustedProxies.length > 0 && this.isTrustedProxy(peer)) {
      const xff = req.headers["x-forwarded-for"];
      const raw = Array.isArray(xff) ? xff[0] : xff;
      if (raw) {
        const first = raw.split(",")[0]?.trim();
        if (first) return first;
      }
    }
    return peer;
  }

  private isTrustedProxy(peerIp: string): boolean {
    const normalized = peerIp.replace(/^::ffff:/, "");
    return this.trustedProxies.some((cidr) => {
      const [base] = cidr.split("/");
      return base === normalized || base === peerIp;
    });
  }

  check(clientIp: string, nowMs: number = Date.now()): { readonly ok: true } | { readonly ok: false; readonly retryAfterMs: number } {
    const globalRes = this.globalBucket.tryTake(nowMs);
    if (!globalRes.ok) {
      this.recordRejection(clientIp, nowMs);
      return globalRes;
    }
    let entry = this.ipBuckets.get(clientIp);
    if (!entry) {
      if (this.ipBuckets.size > 4096) {
        // Evict stale IP buckets to bound memory
        for (const [ip, item] of this.ipBuckets) {
          if (nowMs - item.lastSeenMs > 120_000) this.ipBuckets.delete(ip);
        }
      }
      entry = { bucket: new TokenBucket(this.perIpConfig, nowMs), lastSeenMs: nowMs };
      this.ipBuckets.set(clientIp, entry);
    }
    entry.lastSeenMs = nowMs;
    const ipRes = entry.bucket.tryTake(nowMs);
    if (!ipRes.ok) {
      this.recordRejection(clientIp, nowMs);
      return ipRes;
    }
    return { ok: true };
  }

  private recordRejection(clientIp: string, nowMs: number): void {
    this.totalRejected += 1;
    this.windowRejected += 1;
    this.windowIps.add(clientIp);
    if (nowMs - this.windowStartMs >= 60_000) {
      this.flushWindowSummary(nowMs);
    }
  }

  flushWindowSummary(nowMs: number = Date.now()): PreAuthThrottleSnapshot | null {
    const snapshot = this.getSnapshot();
    if (this.windowRejected > 0) {
      console.warn(
        `[lucy-data-api-throttle] windowStart=${new Date(this.windowStartMs).toISOString()} windowEnd=${new Date(nowMs).toISOString()} rejected=${this.windowRejected} ipBuckets=${this.windowIps.size} totalRejected=${this.totalRejected}`
      );
    }
    this.windowStartMs = nowMs;
    this.windowRejected = 0;
    this.windowIps.clear();
    return snapshot;
  }

  getSnapshot(): PreAuthThrottleSnapshot {
    return {
      totalRejected: this.totalRejected,
      windowStartMs: this.windowStartMs,
      windowRejected: this.windowRejected,
      windowIpBuckets: this.windowIps.size
    };
  }

  close(): void {
    if (this.flushTimer) clearInterval(this.flushTimer);
  }
}

export class PerTokenRateLimiter {
  private readonly buckets = new Map<string, { bucket: TokenBucket; lastSeenMs: number }>();
  private readonly cfg: TokenBucketConfig;

  constructor(options: { readonly burst?: number; readonly refillPerSec?: number } = {}) {
    // Spec §2.7 / Q4: 60 req/min, burst 15, continuous 1 req/sec refill
    this.cfg = {
      capacity: options.burst ?? 15,
      refillPerSec: options.refillPerSec ?? 1
    };
  }

  tryTake(tokenHash: string, nowMs: number = Date.now()): { readonly ok: true } | { readonly ok: false; readonly retryAfterMs: number } {
    let entry = this.buckets.get(tokenHash);
    if (!entry) {
      if (this.buckets.size > 4096) {
        for (const [k, v] of this.buckets) {
          if (nowMs - v.lastSeenMs > 300_000) this.buckets.delete(k);
        }
      }
      entry = { bucket: new TokenBucket(this.cfg, nowMs), lastSeenMs: nowMs };
      this.buckets.set(tokenHash, entry);
    }
    entry.lastSeenMs = nowMs;
    return entry.bucket.tryTake(nowMs);
  }
}

export class DataApiConcurrencyPool {
  private active = 0;
  readonly maxConcurrency: number;

  constructor(configuredMax: number, ktxQueryCapacity: number) {
    const halfKtx = Math.floor(Math.max(0, ktxQueryCapacity) / 2);
    this.maxConcurrency = Math.max(0, Math.min(Math.max(0, configuredMax), halfKtx));
  }

  tryAcquire(): (() => void) | null {
    if (this.maxConcurrency <= 0 || this.active >= this.maxConcurrency) {
      return null;
    }
    this.active += 1;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.active = Math.max(0, this.active - 1);
      }
    };
  }

  get inFlight(): number {
    return this.active;
  }
}

export type RestBudgetPool = "query" | "metadata";

interface RestBudgetWindowRecord {
  windowStartMs: number;
  queryUsed: number;
  metadataUsed: number;
  shadowQueryUsed: number;
  shadowMetadataUsed: number;
}

/**
 * Spec §2.7: Fixed 300s window per (agentId, tokenHash, data_api).
 * Interactive default: 60 queries / 200 metadata calls.
 * Integration with exemption enabled: shadow count only, never blocks.
 */
export class RestFixedWindowBudget {
  private readonly windows = new Map<string, RestBudgetWindowRecord>();
  readonly windowMs: number;
  readonly queryLimit: number;
  readonly metadataLimit: number;

  constructor(options: { readonly windowMs?: number; readonly queryLimit?: number; readonly metadataLimit?: number } = {}) {
    this.windowMs = options.windowMs ?? 300_000;
    this.queryLimit = options.queryLimit ?? 60;
    this.metadataLimit = options.metadataLimit ?? 200;
  }

  private getWindow(key: string, nowMs: number): RestBudgetWindowRecord {
    let rec = this.windows.get(key);
    if (!rec || nowMs >= rec.windowStartMs + this.windowMs) {
      rec = { windowStartMs: nowMs, queryUsed: 0, metadataUsed: 0, shadowQueryUsed: 0, shadowMetadataUsed: 0 };
      this.windows.set(key, rec);
    }
    return rec;
  }

  reserve(input: {
    readonly agentId: string;
    readonly tokenHash: string;
    readonly pool: RestBudgetPool;
    readonly workloadClass: "interactive" | "integration";
    readonly integrationExempt: boolean;
    readonly nowMs?: number;
  }):
    | { readonly ok: true; readonly refund: () => void }
    | { readonly ok: false; readonly retryAfterMs: number; readonly pool: RestBudgetPool } {
    const nowMs = input.nowMs ?? Date.now();
    const key = `${input.agentId}::${input.tokenHash}::data_api`;
    const rec = this.getWindow(key, nowMs);
    const exempt = input.workloadClass === "integration" && input.integrationExempt;

    if (exempt) {
      if (input.pool === "query") rec.shadowQueryUsed += 1;
      else rec.shadowMetadataUsed += 1;
      let refunded = false;
      return {
        ok: true,
        refund: () => {
          if (refunded) return;
          refunded = true;
          if (input.pool === "query") rec.shadowQueryUsed = Math.max(0, rec.shadowQueryUsed - 1);
          else rec.shadowMetadataUsed = Math.max(0, rec.shadowMetadataUsed - 1);
        }
      };
    }

    const limit = input.pool === "query" ? this.queryLimit : this.metadataLimit;
    const used = input.pool === "query" ? rec.queryUsed : rec.metadataUsed;
    if (used >= limit) {
      const remainingMs = Math.max(1000, rec.windowStartMs + this.windowMs - nowMs);
      const retryAfterMs = Math.ceil(remainingMs / 1000) * 1000;
      return { ok: false, retryAfterMs, pool: input.pool };
    }

    if (input.pool === "query") rec.queryUsed += 1;
    else rec.metadataUsed += 1;

    let refunded = false;
    return {
      ok: true,
      refund: () => {
        if (refunded) return;
        refunded = true;
        if (input.pool === "query") rec.queryUsed = Math.max(0, rec.queryUsed - 1);
        else rec.metadataUsed = Math.max(0, rec.metadataUsed - 1);
      }
    };
  }
}
