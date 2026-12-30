import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { loadProofProjection } from "../semantic-proof-worker.js";

const workers = vi.hoisted(() => [] as (EventEmitter & {
  id: number;
  terminate: ReturnType<typeof vi.fn>;
})[]);
vi.mock("node:worker_threads", () => ({
  Worker: class extends EventEmitter {
    id = 0;
    constructor() { super(); workers.push(this); }
    postMessage({ id }: { id: number }) { this.id = id; }
    ref() {}
    unref() {}
    terminate = vi.fn(() => new Promise<number>((resolve) => this.once("exit", resolve)));
  }
}));

afterEach(() => {
  vi.useRealTimers();
  workers.length = 0;
});

it("holds replacement until physical exit while pending deadlines and late replies remain isolated", async () => {
  vi.useFakeTimers();
  const files = new Map([["semantic-layer/db/a.yaml", Buffer.alloc(128 * 1024)]]);
  const run = (ms: number) => loadProofProjection(files, "db", Date.now() + ms);
  const timedOut = expect(run(10)).rejects.toThrow("timeout");
  const waiting = expect(run(20)).rejects.toThrow("timeout");
  const next = run(100);
  const old = workers[0];

  await vi.advanceTimersByTimeAsync(10);
  await timedOut;
  expect(old.terminate).toHaveBeenCalledTimes(1);
  expect(workers).toHaveLength(1);
  old.emit("message", { id: old.id, result: [] });
  old.emit("error", new Error("late worker error"));
  await vi.advanceTimersByTimeAsync(10);
  await waiting;
  expect(workers).toHaveLength(1);

  old.emit("exit", 1);
  await vi.advanceTimersByTimeAsync(0);
  expect(workers).toHaveLength(2);
  const current = workers[1];
  old.emit("message", { id: current.id, result: [] });
  const expected = [{ name: "fresh", yaml: "table: t" }];
  current.emit("message", { id: current.id, result: expected });
  await expect(next).resolves.toEqual(expected);

  await vi.advanceTimersByTimeAsync(15_000);
  expect(current.terminate).toHaveBeenCalledTimes(1);
  const afterIdle = run(100);
  expect(workers).toHaveLength(2);
  current.emit("exit", 1);
  await vi.advanceTimersByTimeAsync(0);
  expect(workers).toHaveLength(3);
  workers[2].emit("message", { id: workers[2].id, result: [] });
  await expect(afterIdle).resolves.toEqual([]);
});
