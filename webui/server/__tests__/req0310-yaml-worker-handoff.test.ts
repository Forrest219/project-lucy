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

it("bounds simultaneous read-source tasks and removes cancelled waiters without affecting other calls", async () => {
  vi.useFakeTimers();
  const { parseYamlOffMainThread, withReadSourceWorkerBudget } = await import("../yaml-parse-async.js");
  const controller = new AbortController();
  const ordinary = parseYamlOffMainThread("ordinary");
  const pending = Array.from({ length: 20 }, () =>
    withReadSourceWorkerBudget(controller.signal, () => parseYamlOffMainThread("queued")).catch(error => error.name));
  await expect(withReadSourceWorkerBudget(undefined, () => parseYamlOffMainThread("excess")))
    .rejects.toThrow(/capacity/);
  controller.abort();
  expect(await Promise.all(pending)).toEqual(Array(20).fill("AbortError"));
  const worker = workers[0];
  worker.emit("message", { id: worker.id, ok: true, result: { value: "ordinary" } });
  await expect(ordinary).resolves.toBe("ordinary");
});

it.each(["timeout", "abort"])("isolates %s of a running parse and keeps the next job usable", async action => {
  vi.useFakeTimers();
  const { parseYamlOffMainThread, withReadSourceWorkerBudget } = await import("../yaml-parse-async.js");
  const controller = new AbortController();
  const first = withReadSourceWorkerBudget(controller.signal, () => parseYamlOffMainThread("blocked"));
  const rejected = expect(first).rejects.toThrow(action === "abort" ? /abort/i : /timeout/i);
  const next = parseYamlOffMainThread("still valid");
  if (action === "abort") controller.abort();
  else await vi.advanceTimersByTimeAsync(20_001);
  await rejected;
  const [old, current] = workers;
  old.emit("message", { id: current.id, ok: true, result: { value: "late" } });
  old.emit("error", new Error("late failure"));
  current.emit("message", { id: current.id, ok: true, result: { value: "ok" } });
  await expect(next).resolves.toBe("ok");
});

it("does not accept a late message or start an expired job before timeout callbacks run", async () => {
  const { parseYamlOffMainThread, withReadSourceWorkerBudget } = await import("../yaml-parse-async.js");
  const first = withReadSourceWorkerBudget(undefined, () => parseYamlOffMainThread("first"));
  const queued = withReadSourceWorkerBudget(undefined, () => parseYamlOffMainThread("queued"));
  const worker = workers[0];
  const id = worker.id;
  const clock = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 21_000);
  try {
    worker.emit("message", { id, ok: true, result: { value: "too late" } });
    expect(worker.id).toBe(id);
    await expect(first).rejects.toThrow(/timeout/);
    await expect(queued).rejects.toThrow(/timeout/);
  } finally {
    clock.mockRestore();
    worker.emit("message", { id: worker.id, ok: true, result: { value: "cleanup" } });
    await Promise.allSettled([first, queued]);
  }
});

it("pressure never retires active work, and a new parse waits for actual idle exit", async () => {
  const { parseYamlOffMainThread, releaseIdleYamlWorker } = await import("../yaml-parse-async.js");
  const first = parseYamlOffMainThread("one");
  await expect(releaseIdleYamlWorker()).resolves.toBe(false);
  const old = workers[0] as EventEmitter & { id: number; terminate: () => Promise<number> };
  old.emit("message", { id: old.id, ok: true, result: { value: "one" } });
  await first;
  let finish!: (value: number) => void;
  old.terminate = () => new Promise(resolve => { finish = resolve; });
  const released = releaseIdleYamlWorker();
  const next = parseYamlOffMainThread("two");
  expect(workers).toHaveLength(1);
  finish(1);
  await expect(released).resolves.toBe(true);
  expect(workers).toHaveLength(2);
  old.emit("exit", 1);
  workers[1].emit("message", { id: workers[1].id, ok: true, result: { value: "two" } });
  await expect(next).resolves.toBe("two");
  await releaseIdleYamlWorker();
});
