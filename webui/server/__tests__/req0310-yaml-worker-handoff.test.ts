import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";

const workers = vi.hoisted(() => [] as (EventEmitter & { id: number })[]);
vi.mock("node:worker_threads", () => ({
  Worker: class extends EventEmitter {
    id = 0;
    constructor() { super(); workers.push(this); }
    postMessage(task: { id: number }) { this.id = task.id; }
    ref() {}
    unref() {}
    terminate() { return Promise.resolve(1); }
  }
}));

afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
  workers.length = 0;
});

it.each(["exit", "error"])("ignores a retired worker's delayed %s during the next read", async event => {
  vi.useFakeTimers();
  const { parseYamlOffMainThread } = await import("../yaml-parse-async.js");
  const first = parseYamlOffMainThread("table: a");
  const old = workers[0];
  old.emit("message", { id: old.id, ok: true, result: { value: "a" } });
  await first;
  await vi.advanceTimersByTimeAsync(15_001);
  const second = parseYamlOffMainThread("table: b");
  const current = workers[1];
  old.emit(event, event === "exit" ? 1 : new Error("retired"));
  current.emit("message", { id: current.id, ok: true, result: { value: "b" } });
  await expect(second).resolves.toBe("b");

  const third = parseYamlOffMainThread("table: c");
  current.emit("error", new Error("live worker failed"));
  await expect(third).rejects.toThrow("live worker failed");
});
