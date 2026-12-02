/**
 * REQ-0119 SC-06 — streaming upstream body byte gate.
 * Aborts before fully buffering when per-response or global in-flight budget is exceeded.
 */

import type { IncomingMessage } from "node:http";
import { Transform, type TransformCallback } from "node:stream";

export type UpstreamBodyCaps = {
  /** Soft ceiling for a single upstream response body (bytes). */
  perResponse: number;
  /** Soft ceiling for sum of all in-flight buffered/streamed upstream bodies (bytes). */
  globalBudget: number;
};

/** Task 0 / OQ-CAPS freeze (2026-11-28): 8×~50MiB lower bound → 400MiB global; single-response 64MiB. */
export const DEFAULT_UPSTREAM_BODY_CAPS: UpstreamBodyCaps = {
  perResponse: 64 * 1024 * 1024,
  globalBudget: 400 * 1024 * 1024
};

export type BodyLimitReason = "response_too_large" | "memory_pressure";

export class UpstreamBodyLimitError extends Error {
  readonly reason: BodyLimitReason;
  readonly bytesRead: number;
  readonly perResponse: number;
  readonly globalInflight: number;
  readonly globalBudget: number;

  constructor(
    reason: BodyLimitReason,
    detail: {
      bytesRead: number;
      perResponse: number;
      globalInflight: number;
      globalBudget: number;
    }
  ) {
    super(
      reason === "response_too_large"
        ? `upstream response exceeded per-response limit (${detail.bytesRead}>${detail.perResponse})`
        : `upstream response exceeded global in-flight memory budget (${detail.globalInflight}>${detail.globalBudget})`
    );
    this.name = "UpstreamBodyLimitError";
    this.reason = reason;
    this.bytesRead = detail.bytesRead;
    this.perResponse = detail.perResponse;
    this.globalInflight = detail.globalInflight;
    this.globalBudget = detail.globalBudget;
  }
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : fallback;
}

export function resolveUpstreamBodyCaps(env: NodeJS.ProcessEnv = process.env): UpstreamBodyCaps {
  return {
    perResponse: positiveInt(env.LUCY_MCP_UPSTREAM_BODY_MAX_BYTES, DEFAULT_UPSTREAM_BODY_CAPS.perResponse),
    globalBudget: positiveInt(
      env.LUCY_MCP_UPSTREAM_BODY_GLOBAL_BUDGET_BYTES,
      DEFAULT_UPSTREAM_BODY_CAPS.globalBudget
    )
  };
}

export class UpstreamBodyBudget {
  private inflight = 0;
  private peak = 0;
  private trippedPerResponse = 0;
  private trippedGlobal = 0;
  private trippedHeavy = 0;
  private trippedMeta = 0;

  constructor(private caps: UpstreamBodyCaps) {}

  configure(caps: UpstreamBodyCaps): void {
    this.caps = caps;
  }

  getCaps(): UpstreamBodyCaps {
    return { ...this.caps };
  }

  snapshot() {
    return {
      caps: this.getCaps(),
      globalInflight: this.inflight,
      peakInflight: this.peak,
      tripped: {
        perResponse: this.trippedPerResponse,
        globalBudget: this.trippedGlobal,
        heavyTools: this.trippedHeavy,
        metaTools: this.trippedMeta
      }
    };
  }

  resetForTests(): void {
    this.inflight = 0;
    this.peak = 0;
    this.trippedPerResponse = 0;
    this.trippedGlobal = 0;
    this.trippedHeavy = 0;
    this.trippedMeta = 0;
  }

  private noteTrip(reason: BodyLimitReason, toolBucket: "heavy" | "meta" | "other"): void {
    if (reason === "response_too_large") this.trippedPerResponse += 1;
    else this.trippedGlobal += 1;
    if (toolBucket === "heavy") this.trippedHeavy += 1;
    else if (toolBucket === "meta") this.trippedMeta += 1;
  }

  /**
   * Read the full upstream body under SC-06 caps. Throws UpstreamBodyLimitError on trip;
   * destroys the upstream stream and releases the partial global reservation.
   */
  async readLimited(
    upstream: IncomingMessage,
    opts: { toolBucket?: "heavy" | "meta" | "other" } = {}
  ): Promise<string> {
    const toolBucket = opts.toolBucket ?? "other";
    const chunks: Buffer[] = [];
    let total = 0;
    let reserved = 0;
    try {
      for await (const chunk of upstream as AsyncIterable<Buffer>) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        this.inflight += buf.length;
        reserved += buf.length;
        if (this.inflight > this.peak) this.peak = this.inflight;
        if (total > this.caps.perResponse) {
          this.noteTrip("response_too_large", toolBucket);
          upstream.destroy();
          throw new UpstreamBodyLimitError("response_too_large", {
            bytesRead: total,
            perResponse: this.caps.perResponse,
            globalInflight: this.inflight,
            globalBudget: this.caps.globalBudget
          });
        }
        if (this.inflight > this.caps.globalBudget) {
          this.noteTrip("memory_pressure", toolBucket);
          upstream.destroy();
          throw new UpstreamBodyLimitError("memory_pressure", {
            bytesRead: total,
            perResponse: this.caps.perResponse,
            globalInflight: this.inflight,
            globalBudget: this.caps.globalBudget
          });
        }
        chunks.push(buf);
      }
      return Buffer.concat(chunks).toString();
    } finally {
      this.inflight -= reserved;
      if (this.inflight < 0) this.inflight = 0;
    }
  }

  /**
   * Transform that meters bytes for pipe/passthrough paths. On trip, emits error and
   * destroys both sides — never unbounded pipe.
   */
  createMeterTransform(opts: { toolBucket?: "heavy" | "meta" | "other" } = {}): Transform {
    const toolBucket = opts.toolBucket ?? "other";
    let total = 0;
    let reserved = 0;
    const budget = this;
    return new Transform({
      transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        budget.inflight += buf.length;
        reserved += buf.length;
        if (budget.inflight > budget.peak) budget.peak = budget.inflight;
        if (total > budget.caps.perResponse) {
          budget.noteTrip("response_too_large", toolBucket);
          const err = new UpstreamBodyLimitError("response_too_large", {
            bytesRead: total,
            perResponse: budget.caps.perResponse,
            globalInflight: budget.inflight,
            globalBudget: budget.caps.globalBudget
          });
          cb(err);
          return;
        }
        if (budget.inflight > budget.caps.globalBudget) {
          budget.noteTrip("memory_pressure", toolBucket);
          const err = new UpstreamBodyLimitError("memory_pressure", {
            bytesRead: total,
            perResponse: budget.caps.perResponse,
            globalInflight: budget.inflight,
            globalBudget: budget.caps.globalBudget
          });
          cb(err);
          return;
        }
        cb(null, buf);
      },
      flush(cb: TransformCallback) {
        budget.inflight -= reserved;
        if (budget.inflight < 0) budget.inflight = 0;
        reserved = 0;
        cb();
      },
      destroy(err: Error | null, cb: (error: Error | null) => void) {
        if (reserved > 0) {
          budget.inflight -= reserved;
          if (budget.inflight < 0) budget.inflight = 0;
          reserved = 0;
        }
        cb(err);
      }
    });
  }
}

const resolvedCaps = resolveUpstreamBodyCaps();
let singleton = new UpstreamBodyBudget(resolvedCaps);

export function getUpstreamBodyBudget(): UpstreamBodyBudget {
  return singleton;
}

export function setUpstreamBodyBudgetForTests(caps?: UpstreamBodyCaps): UpstreamBodyBudget {
  singleton = new UpstreamBodyBudget(caps ?? resolveUpstreamBodyCaps());
  return singleton;
}
