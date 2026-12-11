import { describe, expect, it } from "vitest";
import {
  ConnectionCircuitBreaker,
  isConnectionCircuitFailure
} from "../proxy/connection-circuit-breaker.js";

describe("REQ-0208 connection circuit breaker", () => {
  it("opens after 5 upstream failures and half-opens once after cooldown", () => {
    const breaker = new ConnectionCircuitBreaker();
    const start = 1_000_000;
    for (let i = 0; i < 5; i += 1) {
      expect(breaker.allowRequest("source-a", start + i)).toEqual({ allowed: true });
      breaker.recordFailure("source-a", start + i);
    }
    const open = breaker.allowRequest("source-a", start + 10);
    expect(open.allowed).toBe(false);
    expect(open.allowed === false && open.retryAfterMs).toBeGreaterThan(0);

    const halfOpen = breaker.allowRequest("source-a", start + 20_000);
    expect(halfOpen).toEqual({ allowed: true });
    expect(breaker.allowRequest("source-a", start + 20_001).allowed).toBe(false);
    breaker.recordSuccess("source-a");
    expect(breaker.allowRequest("source-a", start + 20_002)).toEqual({ allowed: true });
  });

  it("does not open for business/ACL/guard failures and is bounded", () => {
    expect(isConnectionCircuitFailure("upstream_error", "syntax error near SELECT")).toBe(false);
    expect(isConnectionCircuitFailure("source_timeout", "timeout after 90000ms")).toBe(true);
    expect(isConnectionCircuitFailure("upstream_unavailable", "socket hang up")).toBe(true);
    const breaker = new ConnectionCircuitBreaker();
    for (let i = 0; i < 300; i += 1) {
      breaker.recordFailure(`conn-${i}`, 2_000_000 + i);
    }
    expect(Object.keys(breaker.snapshot()).length).toBeLessThanOrEqual(256);
  });
});
