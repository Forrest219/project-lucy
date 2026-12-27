import { EventEmitter } from "node:events";
import { fork, type ForkOptions } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CallMonitorJob } from "../ops/call-monitor-client.js";

const prepare = async (): Promise<CallMonitorJob> => ({
  dbPath: ":memory:",
  range: "7d",
  now: new Date(),
  thresholds: { p95LatencyMs: 100, maxErrorRate: 0.1, maxDeniedRate: 0.1 }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.doUnmock("node:child_process");
  vi.resetModules();
});

describe("REQ-0328 read worker lifecycle", () => {
  it("keeps both permits and the drain ticket until exit, even after timeout or abort", async () => {
    const workers: FakeWorker[] = [];
    class FakeWorker extends EventEmitter {
      pid = 5;
      exitCode = null;
      signalCode = null;
      kill = vi.fn();
      send = vi.fn();
      constructor() {
        super();
        workers.push(this);
      }
    }
    vi.doMock("node:child_process", () => ({ fork: () => new FakeWorker() }));
    const { runCallMonitor } = await import("../ops/call-monitor-client.js");
    vi.useFakeTimers();
    const controller = new AbortController();
    const ticket = {
      id: 1,
      registerSettle: vi.fn<(settle: () => Promise<void>) => void>(),
      retireWhenSettled: async () => undefined
    };
    const timed = runCallMonitor(prepare, undefined, ticket).catch(e => e.code);
    const cancelled = runCallMonitor(prepare, controller.signal).catch(e => e.code);
    const stopped = vi.fn();
    const done = ticket.registerSettle.mock.calls[0][0]().then(stopped);
    const refused = vi.fn(prepare);
    await expect(runCallMonitor(refused)).rejects.toMatchObject({ statusCode: 429 });
    expect(refused).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(workers).toHaveLength(2);
    controller.abort();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await timed).toBe("CALL_MONITOR_TIMEOUT");
    expect(await cancelled).toBe("CALL_MONITOR_UNAVAILABLE");
    workers[0].emit("message", { ok: true, data: { generatedAt: "late" } });
    expect(workers.every(w => w.kill.mock.calls.length === 1)).toBe(true);
    expect(stopped).not.toHaveBeenCalled();
    await expect(runCallMonitor(prepare)).rejects.toMatchObject({ code: "CALL_MONITOR_BUSY" });
    workers[0].emit("close", 1);
    await done;
    expect(stopped).toHaveBeenCalledOnce();
    const next = runCallMonitor(prepare);
    await vi.advanceTimersByTimeAsync(0);
    expect(workers).toHaveLength(3);
    workers[2].emit("message", { ok: true, data: { generatedAt: "fresh" } });
    expect(workers[2].kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(workers[2].kill).toHaveBeenCalledWith("SIGKILL");
    workers[2].emit("close", 1);
    workers[1].emit("close", 1);
    await expect(next).resolves.toEqual({ generatedAt: "fresh" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("includes preparation in the deadline, discards late preparation and recovers from spawn failure", async () => {
    const spawn = vi.fn();
    vi.doMock("node:child_process", () => ({
      fork: () => {
        spawn();
        throw new Error("/private/config");
      }
    }));
    const { runCallMonitor } = await import("../ops/call-monitor-client.js");
    vi.useFakeTimers();
    let ready!: (job: CallMonitorJob) => void;
    const pending = new Promise<CallMonitorJob>(done => { ready = done; });
    const result = runCallMonitor(() => pending).catch(e => e.code);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await result).toBe("CALL_MONITOR_TIMEOUT");
    ready(await prepare());
    await vi.advanceTimersByTimeAsync(0);
    expect(spawn).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) {
      await expect(runCallMonitor(prepare)).rejects.toMatchObject({ code: "CALL_MONITOR_UNAVAILABLE" });
    }
    expect(spawn).toHaveBeenCalledTimes(3);
  });

  it("fails closed when the deployed worker file is absent and releases its slot on exit", async () => {
    const launches = vi.fn();
    vi.doMock("node:child_process", () => ({
      fork: (url: URL, args: string[], options: ForkOptions) => {
        launches(url.pathname);
        return fork(new URL("./missing-call-monitor-worker.mjs", url), args, options);
      }
    }));
    const { runCallMonitor } = await import("../ops/call-monitor-client.js");
    for (let i = 0; i < 3; i++) {
      const ticket = {
        id: i,
        registerSettle: vi.fn<(settle: () => Promise<void>) => void>(),
        retireWhenSettled: async () => undefined
      };
      const error = await runCallMonitor(prepare, undefined, ticket).catch(e => e);
      expect(error.code).toBe("CALL_MONITOR_UNAVAILABLE");
      expect(error.message).not.toMatch(/missing|\.mjs/);
      await ticket.registerSettle.mock.calls[0][0]();
    }
    expect(launches).toHaveBeenCalledTimes(3);
    expect(launches).toHaveBeenCalledWith(expect.stringMatching(/ops\/call-monitor-worker\.mjs$/));
  });

  it("bounds real V8 heap despite inherited 384 MiB and exits normally after a reply", async () => {
    vi.stubEnv("NODE_OPTIONS", "--max-old-space-size=384");
    const exits = vi.fn();
    vi.doMock("node:child_process", () => ({
      fork: (_url: URL, _args: string[], options: ForkOptions) => {
        const child = fork("probe", [], {
          ...options,
          execArgv: [...options.execArgv!, "-e", `
            process.once("message", ({job}) => {
              const heap = require("node:v8").getHeapStatistics().heap_size_limit;
              process.send({ ok: true, data: { heap, date: job.now instanceof Date } });
            });
          `]
        });
        child.once("exit", exits);
        return child;
      }
    }));
    const { runCallMonitor } = await import("../ops/call-monitor-client.js");
    const ticket = {
      id: 1,
      registerSettle: vi.fn<(settle: () => Promise<void>) => void>(),
      retireWhenSettled: async () => undefined
    };
    const result = await runCallMonitor(prepare, undefined, ticket);
    await ticket.registerSettle.mock.calls[0][0]();
    // 256 MiB old generation + up to three 1 MiB young-generation regions.
    expect(result).toEqual({ heap: 259 * 1024 * 1024, date: true });
    expect(exits).toHaveBeenCalledWith(0, null);
  });
});
