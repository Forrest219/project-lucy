import { describe, expect, it } from "vitest";
import { McpExecutionCapacity } from "../runtime/mcp-execution-capacity.js";

describe("REQ-0208 per-connection capacity overrides", () => {
  function makeCapacity() {
    return new McpExecutionCapacity({ token: 8, agent: 1, connection: 2, global: 4 }, 2);
  }

  it("uses the per-connection limit and reports the first saturated scope", () => {
    const capacity = makeCapacity();
    capacity.setConnectionLimits({ sourceA: 2 });
    expect(capacity.tryAcquire({
      agentId: "a1", tokenKey: "t1", connectionId: "sourceA", enforceToken: true
    }).allowed).toBe(true);
    expect(capacity.tryAcquire({
      agentId: "a2", tokenKey: "t2", connectionId: "sourceA", enforceToken: true
    }).allowed).toBe(true);
    const third = capacity.tryAcquire({
      agentId: "a3", tokenKey: "t3", connectionId: "sourceA", enforceToken: true
    });
    expect(third).toMatchObject({ allowed: false, scope: "connection", max: 2 });
  });

  it("ignores overrides that violate agent < limit <= global", () => {
    const capacity = makeCapacity();
    capacity.setConnectionLimits({ tooLow: 1, tooHigh: 9, ok: 3 });
    expect(capacity.getConnectionLimits()).toEqual({ ok: 3 });
  });
});
