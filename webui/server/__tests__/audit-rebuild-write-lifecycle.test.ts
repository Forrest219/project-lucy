import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeRebuildWriteWorker, runAuditProjectionOffThread, runDeleteWindowOffThread } from "../proxy/audit-rebuild-write.js";

type Message = { id: number; type: string };

// Deliver events in a fixed order. The real worker and SQLite are covered by
// inferred-turn-watermark-snapshot and UAT-IRR-06.
class ControlledWorker extends EventEmitter {
  static instances: ControlledWorker[] = [];
  messages: Message[] = [];
  constructor() {
    super();
    ControlledWorker.instances.push(this);
  }
  ref() {}
  unref() {}
  postMessage(msg: Message) {
    this.messages.push(msg);
  }
  reply(index: number, written = 0) {
    this.emit("message", { id: this.messages[index].id, ok: true, written });
  }
  async terminate() {
    this.emit("exit", 1);
    return 1;
  }
}

vi.mock("node:worker_threads", () => ({
  Worker: class {
    constructor() {
      return new ControlledWorker();
    }
  }
}));

const submit = () => runDeleteWindowOffThread("isolated.sqlite", ["one"]);

afterEach(async () => {
  const closing = closeRebuildWriteWorker();
  for (const worker of ControlledWorker.instances) {
    const last = worker.messages.length - 1;
    if (worker.messages[last]?.type === "close") worker.reply(last);
  }
  await closing;
  ControlledWorker.instances.length = 0;
});

describe("rebuild writer handoff", () => {
  it("drains the old writer without rejecting or replacing its successor", async () => {
    const first = submit();
    const old = ControlledWorker.instances[0];
    const closing = closeRebuildWriteWorker();
    await closeRebuildWriteWorker();
    const next = submit();
    const current = ControlledWorker.instances[1];
    old.reply(0, 1);
    old.reply(1);
    await closing;
    current.reply(0, 2);
    expect((await first).written).toBe(1);
    expect((await next).written).toBe(2);
    const followUp = submit();
    expect(ControlledWorker.instances).toHaveLength(2);
    current.reply(1, 3);
    expect((await followUp).written).toBe(3);
  });

  it("rejects only jobs belonging to a failed worker even when exit arrives late", async () => {
    const first = expect(submit()).rejects.toThrow("writer failed");
    const second = expect(submit()).rejects.toThrow("writer failed");
    const old = ControlledWorker.instances[0];
    old.emit("error", new Error("writer failed"));
    const next = submit();
    old.emit("exit", 1);
    ControlledWorker.instances[1].reply(0, 1);
    await Promise.all([first, second]);
    expect((await next).written).toBe(1);
  });

  it("rejects in-flight work on unexpected exit and starts a fresh writer", async () => {
    const lost = expect(submit()).rejects.toThrow("exited with code 17");
    ControlledWorker.instances[0].emit("exit", 17);
    await lost;
    const next = submit();
    ControlledWorker.instances[1].reply(0, 1);
    expect((await next).written).toBe(1);
  });
});

it("does not settle stalled projections until exit, never replays, and retains the operation ID", async () => {
  vi.useFakeTimers();
  try {
    const submitted = runAuditProjectionOffThread("isolated.sqlite", "1:1", {
      row: { operationId: "late" }, spans: [], inquiryTurnId: null, abortBeforeCommit: false
    });
    const worker = ControlledWorker.instances[0]!;
    const stop = vi.spyOn(worker, "terminate").mockResolvedValue(1);
    const settled = vi.fn();
    const done = submitted.then(settled, settled);
    await vi.advanceTimersByTimeAsync(30_001);
    expect(stop).toHaveBeenCalledOnce();
    worker.emit("message", { id: worker.messages[0]!.id, ok: true, accessLogId: 22 });
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).not.toHaveBeenCalled();
    await expect(submit()).rejects.toThrow("stalled");
    expect(worker.messages).toHaveLength(1);
    worker.emit("exit", 1);
    await done;
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({
      operationId: "late", code: "AUDIT_PROJECTION_OUTCOME_UNKNOWN"
    }));
    expect(ControlledWorker.instances).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});
