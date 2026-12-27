import { EventEmitter } from "node:events";
import type { Worker } from "node:worker_threads";
import { describe, expect, it, vi } from "vitest";
import { WriteLane } from "../persistence/writer.js";

// The old dedicated writer could overlap its successor. All rebuild steps
// now share the audit lane. Test its actual exit fence with controlled ACKs.
class ControlledWorker extends EventEmitter {
  messages: Array<{ id: number; close?: boolean }> = [];
  ref() {}
  unref() {}
  postMessage(msg: { id: number; close?: boolean }) {
    this.messages.push(msg);
  }
  reply(index: number, written: number) {
    this.emit("message", { id: this.messages[index].id, results: [{ ok: true, value: { written } }] });
  }
}

function harness() {
  const workers: ControlledWorker[] = [];
  const lane = new WriteLane("audit", async () => {
    const worker = new ControlledWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
  const submit = () => lane.submit("audit.rebuild", { dbPath: "isolated.sqlite", step: { type: "delete_window", turnIds: ["one"] } });
  const pending = async (generation: number, index = 0) => {
    await vi.waitFor(() => expect(workers[generation]?.messages[index]).toBeDefined(), { interval: 5 });
    return workers[generation];
  };
  return { lane, workers, pending, submit };
}

describe("rebuild writer handoff", () => {
  it("drains the old writer before starting a successor and ignores stale replies", async () => {
    const { lane, workers, pending, submit } = harness();
    const first = submit();
    const old = await pending(0);
    const closing = lane.close();
    expect(lane.close()).toBe(closing);
    await expect(submit()).rejects.toMatchObject({ code: "writer_unavailable" });
    old.reply(0, 1);
    expect(await first).toEqual({ written: 1 });
    await pending(0, 1);
    expect(old.messages[1].close).toBe(true);
    expect(workers).toHaveLength(1);
    old.emit("exit", 0);
    await closing;
    const next = submit();
    const current = await pending(1);
    old.reply(0, 999);
    current.reply(0, 2);
    expect(await next).toEqual({ written: 2 });
    const followUp = submit();
    await pending(1, 1);
    current.reply(1, 3);
    expect(await followUp).toEqual({ written: 3 });
    expect(workers).toHaveLength(2);
  });

  it("waits for actual exit and distinguishes sent from queued losses", async () => {
    const { workers, pending, submit } = harness();
    const first = expect(submit()).rejects.toMatchObject({ code: "writer_exited", writeUnconfirmed: true });
    const old = await pending(0);
    old.emit("error", new Error("writer failed"));
    const second = expect(submit()).rejects.toMatchObject({ code: "writer_exited", writeUnconfirmed: false });
    expect(workers).toHaveLength(1);
    old.emit("exit", 1);
    await Promise.all([first, second]);
    const next = submit();
    (await pending(1)).reply(0, 1);
    expect(await next).toEqual({ written: 1 });
  });

  it("rejects in-flight work on unexpected exit and starts a fresh writer", async () => {
    const { pending, submit } = harness();
    const lost = expect(submit()).rejects.toMatchObject({ code: "writer_exited", writeUnconfirmed: true });
    (await pending(0)).emit("exit", 0);
    await lost;
    const next = submit();
    (await pending(1)).reply(0, 1);
    expect(await next).toEqual({ written: 1 });
  });
});
