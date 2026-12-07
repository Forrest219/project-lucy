import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyUpstreamLane, UpstreamLaneGate } from "../proxy/mcp-proxy.js";

describe("REQ-0213 SC-06 upstream lanes", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("single call acquires immediately and invokes upstream", async () => {
    const gate = new UpstreamLaneGate();
    const upstream = vi.fn();
    const release = await gate.acquire("t1", "query");
    expect(release).not.toBeNull();
    upstream();
    release?.();
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it("queues over running cap and release admits next", async () => {
    const gate = new UpstreamLaneGate();
    const r1 = await gate.acquire("t1", "query");
    const r2 = await gate.acquire("t1", "query");
    let third: (() => void) | null | undefined;
    const p = gate.acquire("t1", "query").then((r) => { third = r; });
    await vi.advanceTimersByTimeAsync(100);
    expect(third).toBeUndefined();
    r1?.();
    await p;
    expect(typeof third).toBe("function");
    r2?.();
    third?.();
  });

  it("queue timeout returns null so upstream is not invoked", async () => {
    const gate = new UpstreamLaneGate();
    const upstream = vi.fn();
    await gate.acquire("t1", "read");
    await gate.acquire("t1", "read");
    const p = gate.acquire("t1", "read");
    await vi.advanceTimersByTimeAsync(5001);
    const r = await p;
    if (r) upstream();
    expect(r).toBeNull();
    expect(upstream).not.toHaveBeenCalled();
  });

  it("full queue rejects immediately", async () => {
    const gate = new UpstreamLaneGate();
    await gate.acquire("t1", "query");
    await gate.acquire("t1", "query");
    const waiting = [1, 2, 3, 4].map(() => gate.acquire("t1", "query"));
    expect(await gate.acquire("t1", "query")).toBeNull();
    await vi.advanceTimersByTimeAsync(5001);
    await Promise.all(waiting);
  });

  it("query lane is not blocked by a full initialize/catalog lane", async () => {
    const gate = new UpstreamLaneGate();
    for (let i = 0; i < 4; i++) await gate.acquire("t1", "initialize_catalog");
    const q = await gate.acquire("t1", "query");
    expect(q).not.toBeNull();
  });

  it("two tokens do not share the cap", async () => {
    const gate = new UpstreamLaneGate();
    await gate.acquire("a", "query");
    await gate.acquire("a", "query");
    expect(await gate.acquire("b", "query")).not.toBeNull();
  });

  it("classifies lanes exactly", () => {
    expect(classifyUpstreamLane("initialize", undefined)).toBe("initialize_catalog");
    expect(classifyUpstreamLane("tools/call", "wiki_read")).toBe("initialize_catalog");
    expect(classifyUpstreamLane("tools/call", "sl_query")).toBe("query");
    expect(classifyUpstreamLane("tools/call", "sl_read_source")).toBe("read");
    expect(classifyUpstreamLane("tools/call", "other")).toBeNull();
    expect(classifyUpstreamLane("resources/list", undefined)).toBeNull();
  });
});
