import type { ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import {
  RETRY_AFTER_DEFAULT_MS,
  RETRY_AFTER_DEFAULT_SECONDS,
  RETRY_AFTER_MAX_MS,
  RETRY_AFTER_MAX_SECONDS,
  RETRY_AFTER_MIN_MS,
  RETRY_AFTER_MIN_SECONDS,
  buildUnavailableRetryBody,
  computeRetryAfterMs,
  computeRetryAfterSeconds,
  sendUnavailableWithRetryAfter
} from "../runtime/unavailable-retry-after.js";

function createMockResponse(overrides: Partial<Record<string, unknown>> = {}) {
  const res = {
    writableEnded: false,
    destroyed: false,
    headersSent: false,
    writeHead: vi.fn(),
    end: vi.fn(),
    ...overrides
  };
  return res;
}

describe("REQ-0319 computeRetryAfterMs / computeRetryAfterSeconds", () => {
  it("defaults to 2s / 2000ms when deadlineAt is missing or invalid", () => {
    for (const missing of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(computeRetryAfterMs(missing, 10_000)).toBe(RETRY_AFTER_DEFAULT_MS);
      expect(computeRetryAfterSeconds(missing, 10_000)).toBe(RETRY_AFTER_DEFAULT_SECONDS);
    }
  });

  it("computes an exact delta and rounds seconds up", () => {
    const now = 50_000;
    expect(computeRetryAfterMs(now + 3_500, now)).toBe(3_500);
    expect(computeRetryAfterSeconds(now + 3_500, now)).toBe(4);
    expect(computeRetryAfterMs(now + 2_000, now)).toBe(2_000);
    expect(computeRetryAfterSeconds(now + 2_000, now)).toBe(2);
    expect(computeRetryAfterMs(now + 1_000, now)).toBe(1_000);
    expect(computeRetryAfterSeconds(now + 1_000, now)).toBe(1);
    expect(computeRetryAfterMs(now + 2_500, now)).toBe(2_500);
    expect(computeRetryAfterSeconds(now + 2_500, now)).toBe(3);
  });

  it("never returns negative/late values on clock skew", () => {
    const now = 100_000;
    expect(computeRetryAfterMs(now - 5_000, now)).toBe(RETRY_AFTER_MIN_MS);
    expect(computeRetryAfterSeconds(now - 5_000, now)).toBe(RETRY_AFTER_MIN_SECONDS);
    expect(computeRetryAfterMs(now, now)).toBe(RETRY_AFTER_MIN_MS);
    // Sub-second remaining time is lifted to the 1s floor.
    expect(computeRetryAfterMs(now + 200, now)).toBe(RETRY_AFTER_MIN_MS);
    expect(computeRetryAfterSeconds(now + 200, now)).toBe(RETRY_AFTER_MIN_SECONDS);
  });

  it("clamps huge deltas to 30 seconds", () => {
    const now = 1_000_000;
    expect(computeRetryAfterMs(now + 120_000, now)).toBe(RETRY_AFTER_MAX_MS);
    expect(computeRetryAfterSeconds(now + 120_000, now)).toBe(RETRY_AFTER_MAX_SECONDS);
    expect(computeRetryAfterMs(now + 30_001, now)).toBe(RETRY_AFTER_MAX_MS);
    expect(computeRetryAfterSeconds(now + 30_001, now)).toBe(RETRY_AFTER_MAX_SECONDS);
    expect(computeRetryAfterMs(now + 29_500, now)).toBe(29_500);
    expect(computeRetryAfterSeconds(now + 29_500, now)).toBe(30);
  });

  it("falls back to Date.now() when nowMs is not provided", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-25T10:00:00.000Z"));
      const now = Date.now();
      expect(computeRetryAfterMs(now + 4_200)).toBe(4_200);
      expect(computeRetryAfterSeconds(now + 4_200)).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("REQ-0319 buildUnavailableRetryBody", () => {
  it("preserves the existing error envelope and adds retryable/retryAfterMs", () => {
    const nowMs = 10_000;
    const body = buildUnavailableRetryBody({
      code: "EXECUTION_RUNTIME_RELOADING",
      message: "执行层正在重载，请在重载完成后重试。",
      deadlineAt: nowMs + 2_500,
      nowMs,
      requestId: "reload-42",
      rejectedAt: nowMs - 10,
      reloadGeneration: 7
    });
    expect(body).toEqual({
      ok: false,
      error: {
        code: "EXECUTION_RUNTIME_RELOADING",
        message: "执行层正在重载，请在重载完成后重试。",
        retryable: true,
        retryAfterMs: 2_500,
        requestId: "reload-42",
        deadlineAt: nowMs + 2_500,
        rejectedAt: nowMs - 10,
        reloadGeneration: 7
      }
    });
  });

  it("omits optional fields when absent and supports numeric reloadGeneration 0", () => {
    const body = buildUnavailableRetryBody({
      code: "SERVICE_DRAINING",
      message: "服务正在停止接收新请求。",
      nowMs: 10_000,
      reloadGeneration: 0
    });
    expect(body.ok).toBe(false);
    expect(body.error).toEqual({
      code: "SERVICE_DRAINING",
      message: "服务正在停止接收新请求。",
      retryable: true,
      retryAfterMs: 2_000,
      reloadGeneration: 0
    });
    expect("requestId" in body.error).toBe(false);
    expect("deadlineAt" in body.error).toBe(false);
    expect("rejectedAt" in body.error).toBe(false);
  });

  it("keeps retryAfterMs positive under clock skew and supports numeric requestId", () => {
    const body = buildUnavailableRetryBody({
      code: "SERVICE_DRAINING",
      message: "draining",
      deadlineAt: 1_000,
      nowMs: 50_000,
      requestId: 99,
      rejectedAt: 50_000
    });
    expect(body.error.retryAfterMs).toBe(1_000);
    expect(body.error.retryAfterMs).toBeGreaterThan(0);
    expect(body.error.requestId).toBe(99);
    expect(body.error.deadlineAt).toBe(1_000);
    expect(body.error.rejectedAt).toBe(50_000);
  });
});

describe("REQ-0319 sendUnavailableWithRetryAfter", () => {
  it("writes 503 with JSON/no-store/Retry-After headers and the structured body", () => {
    const res = createMockResponse();
    const nowMs = 20_000;
    const result = sendUnavailableWithRetryAfter(res as unknown as ServerResponse, {
      code: "EXECUTION_RUNTIME_RELOADING",
      message: "reloading",
      deadlineAt: nowMs + 2_400,
      nowMs,
      requestId: "req-1",
      rejectedAt: nowMs
    });

    expect(result.sent).toBe(true);
    expect(result.retryAfterMs).toBe(2_400);
    expect(result.retryAfterSeconds).toBe(3);
    expect(res.writeHead).toHaveBeenCalledTimes(1);
    expect(res.writeHead).toHaveBeenCalledWith(503, {
      "content-type": "application/json",
      "cache-control": "no-store",
      "retry-after": "3"
    });
    expect(res.end).toHaveBeenCalledTimes(1);
    const payload = res.end.mock.calls[0][0] as string;
    expect(payload).toBe(result.payload);
    expect(result.responseBytes).toBe(Buffer.byteLength(payload));
    expect(JSON.parse(payload)).toEqual({
      ok: false,
      error: {
        code: "EXECUTION_RUNTIME_RELOADING",
        message: "reloading",
        retryable: true,
        retryAfterMs: 2_400,
        requestId: "req-1",
        deadlineAt: nowMs + 2_400,
        rejectedAt: nowMs
      }
    });
  });

  it("defaults Retry-After to 2 seconds for SERVICE_DRAINING without deadlineAt", () => {
    const res = createMockResponse();
    const result = sendUnavailableWithRetryAfter(res as unknown as ServerResponse, {
      code: "SERVICE_DRAINING",
      message: "draining",
      nowMs: 1_000
    });
    expect(result.retryAfterMs).toBe(2_000);
    expect(result.retryAfterSeconds).toBe(2);
    expect(res.writeHead).toHaveBeenCalledWith(503, {
      "content-type": "application/json",
      "cache-control": "no-store",
      "retry-after": "2"
    });
  });

  it("never emits a negative Retry-After on clock skew", () => {
    const res = createMockResponse();
    const result = sendUnavailableWithRetryAfter(res as unknown as ServerResponse, {
      code: "EXECUTION_RUNTIME_RELOADING",
      message: "reloading",
      deadlineAt: 5_000,
      nowMs: 60_000
    });
    expect(result.retryAfterMs).toBe(1_000);
    expect(result.retryAfterSeconds).toBe(1);
    expect(res.writeHead).toHaveBeenCalledWith(503, {
      "content-type": "application/json",
      "cache-control": "no-store",
      "retry-after": "1"
    });
  });

  it("does not write when the response is already ended/destroyed/headersSent", () => {
    for (const state of [
      { writableEnded: true },
      { destroyed: true },
      { headersSent: true }
    ]) {
      const res = createMockResponse(state);
      const result = sendUnavailableWithRetryAfter(res as unknown as ServerResponse, {
        code: "EXECUTION_RUNTIME_RELOADING",
        message: "reloading",
        nowMs: 1_000
      });
      expect(result.sent).toBe(false);
      expect(res.writeHead).not.toHaveBeenCalled();
      expect(res.end).not.toHaveBeenCalled();
    }
  });

  it("decouples monotonic Retry-After delta from wall-clock error.deadlineAt", () => {
    const res = createMockResponse();
    const wallEpochDeadline = 1_766_650_000_000;
    const result = sendUnavailableWithRetryAfter(res as unknown as ServerResponse, {
      code: "EXECUTION_RUNTIME_RELOADING",
      message: "reloading",
      deadlineAt: wallEpochDeadline,
      deadlineMonoMs: 12_500,
      nowMonoMs: 10_000,
      nowMs: wallEpochDeadline + 999_999 // simulated severe NTP rollback/skew
    });
    expect(result.retryAfterMs).toBe(2_500);
    expect(result.retryAfterSeconds).toBe(3);
    expect(result.body.error.deadlineAt).toBe(wallEpochDeadline);
    expect(res.writeHead).toHaveBeenCalledWith(503, {
      "content-type": "application/json",
      "cache-control": "no-store",
      "retry-after": "3"
    });
  });
});
