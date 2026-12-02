import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MCP_RUNTIME_PROBE_TIMEOUT_MS,
  probeExecutionRuntime,
  resetExecutionRuntimeProbeForTests,
  startExecutionProbeRefresh,
  stopExecutionProbeRefresh
} from "../admin/mcp-runtime.js";

describe("mcp-runtime execution probe budget and single-flight refresh", () => {
  afterEach(() => {
    stopExecutionProbeRefresh();
    resetExecutionRuntimeProbeForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
    delete process.env.LUCY_MCP_RUNTIME_PROBE_TIMEOUT_MS;
  });

  it("defaults the probe timeout to 5000ms", async () => {
    expect(DEFAULT_MCP_RUNTIME_PROBE_TIMEOUT_MS).toBe(5_000);
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    });

    const probePromise = probeExecutionRuntime({ force: true });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2);
    const result = await probePromise;
    expect(result.status).toBe("unavailable");
    expect(result.error).toBe("KTX MCP probe timed out after 5000ms");
  });

  it("prevents overlapping background probe refreshes when a probe is still in flight", async () => {
    vi.useFakeTimers();
    let resolveFetch!: () => void;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      return new Promise((_resolve, reject) => {
        resolveFetch = () => reject(new Error("done"));
      });
    });

    startExecutionProbeRefresh(1_000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Advance several intervals while the first probe is still pending.
    await vi.advanceTimersByTimeAsync(3_500);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Once the first probe settles, the next interval can start a new probe.
    resolveFetch();
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
