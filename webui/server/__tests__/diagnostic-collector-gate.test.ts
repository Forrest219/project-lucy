import { EventEmitter } from "node:events";
import type { fork } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  collectDiagnosticIo,
  DiagnosticCollectorCooldownError,
  diagnosticCollectCooldownRemainingMs,
  DIAGNOSTIC_COLLECT_COOLDOWN_MS,
  readDiagnosticCollectorGate,
  resetDiagnosticCollectorGateForTests,
  resolveDiagnosticWorkerLaunch,
  type DiagnosticCollectorResult
} from "../runtime/diagnostic-collector.js";

const RESULT: DiagnosticCollectorResult = {
  ktxRuntime: { ready: true, status: "ready" },
  execution: {
    status: "ok",
    lastCheckedAt: "2026-12-25T00:00:00.000Z",
    activation: "current",
    reload: { state: "idle" },
    verification: { state: "verified" }
  }
};

class FakeChild extends EventEmitter {
  pid?: number; // No real process group for a fake child.
  sent: unknown[] = [];
  killSignals: string[] = [];
  hangUntilKilled = false;
  closeOnTerm = true;
  failOnClose = false;
  private closed = false;
  send(message: unknown, callback?: (error: Error | null) => void): boolean {
    this.sent.push(message);
    callback?.(null);
    if (this.hangUntilKilled) return true;
    queueMicrotask(() => this.finish());
    return true;
  }
  finish(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.failOnClose) {
      this.emit("close", 1, null);
      return;
    }
    this.emit("message", { ok: true, data: RESULT });
    this.emit("disconnect");
    this.emit("close", 0, null);
  }
  kill(signal?: NodeJS.Signals): boolean {
    const effective = signal ?? "SIGTERM";
    this.killSignals.push(effective);
    if (effective === "SIGTERM" && !this.closeOnTerm) return true;
    queueMicrotask(() => {
      if (this.closed) return;
      this.closed = true;
      if (effective === "SIGKILL") this.emit("close", null, "SIGKILL");
      else this.emit("close", null, effective);
    });
    return true;
  }
}

const fakeJournal = { writeStep() { /* ignore */ } } as never;

afterEach(() => {
  resetDiagnosticCollectorGateForTests();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("REQ-0316 diagnostic collector gate", () => {
  it("records SIGTERM before any SIGKILL on abort", async () => {
    resetDiagnosticCollectorGateForTests();
    const child = new FakeChild();
    child.hangUntilKilled = true;
    const controller = new AbortController();
    const promise = collectDiagnosticIo(controller.signal, {
      observations: [],
      ktxRuntime: { ready: true, status: "ready" }
    }, {
      fork: (() => child) as unknown as typeof fork,
      journal: fakeJournal,
      createOpId: () => "ops_0123456789abcdef0123456789abcdef"
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    await promise.catch(() => undefined);
    expect(child.killSignals[0]).toBe("SIGTERM");
    expect(child.killSignals.includes("SIGKILL")).toBe(false);
  });

  it("escalates SIGTERM to SIGKILL only after the 3s grace window", async () => {
    vi.useFakeTimers();
    resetDiagnosticCollectorGateForTests();
    const child = new FakeChild();
    child.hangUntilKilled = true;
    child.closeOnTerm = false;
    const groupKill = vi.spyOn(process, "kill").mockImplementation((_pid, signal) => {
      child.kill(signal as NodeJS.Signals);
      return true as const;
    });
    child.pid = 4242;
    const controller = new AbortController();
    const promise = collectDiagnosticIo(controller.signal, {
      observations: [],
      ktxRuntime: { ready: true, status: "ready" }
    }, {
      fork: (() => child) as unknown as typeof fork,
      journal: fakeJournal,
      createOpId: () => "ops_0123456789abcdef0123456789abcdef"
    });
    const settled = promise.then(
      () => new Error("unexpected resolve"),
      (error: unknown) => error
    );
    controller.abort();
    expect(child.killSignals).toEqual(["SIGTERM"]);
    await vi.advanceTimersByTimeAsync(2_000);
    child.emit("disconnect");
    child.emit("error", new Error("IPC closed during abort"));
    await vi.advanceTimersByTimeAsync(999);
    expect(child.killSignals).toEqual(["SIGTERM"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(child.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(await settled).toMatchObject({ message: expect.stringMatching(/aborted/) });
    child.emit("error", new Error("late IPC error"));
    expect(child.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
    if (process.platform !== "win32") {
      expect(groupKill.mock.calls).toEqual([[-4242, "SIGTERM"], [-4242, "SIGKILL"]]);
    }
  });

  it("enters the 30s cooldown after a failed attempt and never re-forks inside it", async () => {
    resetDiagnosticCollectorGateForTests();
    let nowMs = Date.now();
    const children: FakeChild[] = [];
    const forkCalls = () => children.length;
    const run = (fail: boolean) => collectDiagnosticIo(
      new AbortController().signal,
      { observations: [], ktxRuntime: { ready: true, status: "ready" } },
      {
        fork: (() => {
          const child = new FakeChild();
          child.failOnClose = fail;
          children.push(child);
          return child;
        }) as unknown as typeof fork,
        journal: fakeJournal,
        createOpId: () => "ops_0123456789abcdef0123456789abcdef",
        productionGate: true,
        now: () => nowMs,
        cooldownMs: DIAGNOSTIC_COLLECT_COOLDOWN_MS
      }
    );

    await expect(run(true)).rejects.toThrow(/diagnostic collection failed/);
    expect(forkCalls()).toBe(1);
    expect(readDiagnosticCollectorGate().lastFinishedAt).toBe(nowMs);
    expect(diagnosticCollectCooldownRemainingMs(nowMs)).toBe(DIAGNOSTIC_COLLECT_COOLDOWN_MS);

    // Inside the cooldown window: no new fork, recorded as skipped.
    nowMs += 10_000;
    await expect(run(false)).rejects.toBeInstanceOf(DiagnosticCollectorCooldownError);
    expect(forkCalls()).toBe(1);
    expect(readDiagnosticCollectorGate().skippedInFlight).toBe(1);
    expect(diagnosticCollectCooldownRemainingMs(nowMs)).toBe(20_000);

    // Cooldown expiry re-allows a real attempt.
    nowMs += 20_001;
    await expect(run(false)).resolves.toEqual(RESULT);
    expect(forkCalls()).toBe(2);
    expect(readDiagnosticCollectorGate().lastFinishedAt).toBe(nowMs);
    expect(diagnosticCollectCooldownRemainingMs(nowMs)).toBe(DIAGNOSTIC_COLLECT_COOLDOWN_MS);

    // Success also enforces the cooldown and reuses the latest snapshot.
    nowMs += 1_000;
    await expect(run(false)).resolves.toEqual(RESULT);
    expect(forkCalls()).toBe(2);
    expect(readDiagnosticCollectorGate().skippedInFlight).toBe(2);
  });

  it("prefers the precompiled worker entry with no tsx loader when present", async () => {
    const compiled = await resolveDiagnosticWorkerLaunch({
      compiledPath: "/app/webui/dist/runtime-js/diagnostic-collector-worker.mjs",
      sourcePath: "/app/webui/server/runtime/diagnostic-collector-worker.ts",
      preferCompiled: true,
      compiledExists: true
    });
    expect(compiled).toEqual({
      path: "/app/webui/dist/runtime-js/diagnostic-collector-worker.mjs",
      execArgv: []
    });
    const source = await resolveDiagnosticWorkerLaunch({
      compiledPath: "/app/webui/dist/runtime-js/diagnostic-collector-worker.mjs",
      sourcePath: "/app/webui/server/runtime/diagnostic-collector-worker.ts",
      preferCompiled: true,
      compiledExists: false
    });
    expect(source.path).toBe("/app/webui/server/runtime/diagnostic-collector-worker.ts");
    expect(source.execArgv[0]).toBe("--import");
    expect(source.execArgv[1]).toMatch(/tsx/);
  });
});
