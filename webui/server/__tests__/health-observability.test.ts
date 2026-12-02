import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readHealthObservabilitySnapshot,
  refreshHealthObservabilityForTests,
  startHealthObservabilityRefresh,
  stopHealthObservabilityRefreshForTests
} from "../runtime/health-observability.js";

describe("health observability snapshot", () => {
  afterEach(() => {
    stopHealthObservabilityRefreshForTests();
    vi.useRealTimers();
  });

  it("readHealthObservabilitySnapshot exposes event loop and MCP capacity fields", () => {
    const snap = refreshHealthObservabilityForTests();
    expect(snap.eventLoop).toMatchObject({ windowSeconds: 60 });
    expect(snap.mcpCapacity).toMatchObject({
      limits: expect.any(Object),
      global: expect.objectContaining({ active: expect.any(Number) })
    });
    expect(readHealthObservabilitySnapshot()).toBe(snap);
  });

  it("startHealthObservabilityRefresh refreshes on an interval", async () => {
    vi.useFakeTimers();
    const stop = startHealthObservabilityRefresh();
    const first = readHealthObservabilitySnapshot();
    const uptime = vi.spyOn(process, "uptime").mockReturnValue(999);
    vi.advanceTimersByTime(1_100);
    const second = readHealthObservabilitySnapshot();
    expect(second.uptimeS).toBe(999);
    expect(first).not.toBe(second);
    stop();
    uptime.mockRestore();
  });
});