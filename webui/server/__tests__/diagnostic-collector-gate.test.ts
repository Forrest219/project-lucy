import { EventEmitter } from "node:events";
import type { fork } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  collectDiagnosticIo,
  resetDiagnosticCollectorGateForTests,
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
  pid = 4242;
  sent: unknown[] = [];
  killSignals: string[] = [];
  hangUntilKilled = false;
  send(message: unknown, callback?: (error: Error | null) => void): boolean {
    this.sent.push(message);
    callback?.(null);
    if (this.hangUntilKilled) return true;
    queueMicrotask(() => {
      this.emit("message", { ok: true, data: RESULT });
      this.emit("disconnect");
      this.emit("close", 0, null);
    });
    return true;
  }
  kill(signal?: NodeJS.Signals): boolean {
    this.killSignals.push(signal ?? "SIGTERM");
    queueMicrotask(() => this.emit("close", null, signal ?? "SIGTERM"));
    return true;
  }
}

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
      journal: { writeStep() { /* ignore */ } } as never,
      createOpId: () => "ops_0123456789abcdef0123456789abcdef"
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    await promise.catch(() => undefined);
    expect(child.killSignals[0]).toBe("SIGTERM");
    expect(child.killSignals.includes("SIGKILL")).toBe(false);
  });
});
