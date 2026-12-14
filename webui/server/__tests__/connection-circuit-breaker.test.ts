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
      expect(breaker.allowRequest("source-a", start + i)).toMatchObject({ allowed: true });
      breaker.recordFailure("source-a", start + i);
    }
    const open = breaker.allowRequest("source-a", start + 10);
    expect(open.allowed).toBe(false);
    expect(open.allowed === false && open.retryAfterMs).toBeGreaterThan(0);

    const halfOpen = breaker.allowRequest("source-a", start + 20_000);
    expect(halfOpen).toMatchObject({ allowed: true });
    expect(breaker.allowRequest("source-a", start + 20_001).allowed).toBe(false);
    breaker.recordSuccess("source-a");
    expect(breaker.allowRequest("source-a", start + 20_002)).toMatchObject({ allowed: true });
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
  it("classifies declared errors without scanning successful rows", () => {
    for (const payload of [
      { error: { code: -32000, message: "gateway timeout", data: { reason: "gateway_timeout" } } },
      { result: { isError: true, content: [{ type: "text", text: "connection aborted" }] } },
      { result: { structuredContent: { ok: false, reason: "hive_jdbc_timeout" } } },
      { result: { ok: false, reason: "source_timeout" } },
      { result: { structuredContent: { result: { isError: true, data: { reason: "source_timeout" } } } } },
      { result: { content: [{ type: "text", text: JSON.stringify({ ok: false, reason: "hive_jdbc_timeout" }) }] } }
    ]) expect(isConnectionCircuitFailure({ payload })).toBe(true);
    expect(isConnectionCircuitFailure({ upstreamStatus: 504 })).toBe(true);
    expect(isConnectionCircuitFailure({ transportError: new Error("socket hang up") })).toBe(true);
    expect(isConnectionCircuitFailure({ payload: {
      result: { content: [{ type: "text", text: JSON.stringify({ rows: [{ status: "timeout aborted ECONNRESET" }] }) }] }
    } })).toBe(false);
    expect(isConnectionCircuitFailure({ payload: { error: { message: "syntax error near SELECT" } } })).toBe(false);
    expect(isConnectionCircuitFailure({ payload: { result: { isError: true, content: [{ type: "text", text: JSON.stringify({
      reason: "invalid_sql", message: "syntax error near SELECT", rows: [{ status: "timeout" }], sql: "SELECT 'aborted'"
    }) }] } } })).toBe(false);
    expect(isConnectionCircuitFailure({ payload: { result: { isError: true, structuredContent: {
      reason: "invalid_sql", rows: [{ status: "timeout" }], sql: "SELECT 'aborted'"
    } } } })).toBe(false);
  });

  it("cancels an unexecuted half-open probe and settles each permit once", () => {
    const breaker = new ConnectionCircuitBreaker();
    for (let i = 0; i < 5; i += 1) breaker.recordFailure("a", 1000 + i);
    const first = breaker.allowRequest("a", 21_000);
    expect(first.allowed).toBe(true);
    if (!first.allowed) throw new Error("probe should be allowed");
    first.permit.cancel();
    first.permit.complete(true);
    const second = breaker.allowRequest("a", 21_001);
    expect(second.allowed).toBe(true);
    if (!second.allowed) throw new Error("released probe should be allowed");
    expect(breaker.allowRequest("a", 21_002).allowed).toBe(false);
    second.permit.complete(false);
    second.permit.cancel();
    expect(breaker.snapshot()).toEqual({});
  });

});
