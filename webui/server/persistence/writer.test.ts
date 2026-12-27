import { describe, expect, it } from "vitest";
import { beginIngressContext, reserveIngress, writerStatus, WriteLane } from "./writer.js";
import { EventEmitter } from "node:events";
import type { Worker } from "node:worker_threads";

function stub() {
  const worker = Object.assign(new EventEmitter(), {
    sent: [] as any[],
    ref() {},
    unref() {},
    postMessage(m: any) {
      this.sent.push(m);
      if (m.close) setImmediate(() => worker.emit("exit", 0));
    },
  });
  const lane = new WriteLane("security", async () => worker as unknown as Worker);
  return { lane, worker };
}

describe("isolated durable writes", () => {
  it("retains timed out work and rejects late replies without dispatch overlap", async () => {
    const { lane, worker } = stub();
    const first = lane.submit("one", {}, { deadlineMs: 30 });
    await expect(first).rejects.toMatchObject({ writeUnconfirmed: true });
    const second = lane.submit("two", {});
    expect(worker.sent).toHaveLength(1);
    expect(lane.status().unconfirmed).toBe(1);
    expect(lane.status().lastTimeout?.phase).toBe("awaiting_ack");
    worker.emit("message", { id: -1, results: [{ ok: true, value: 1 }] });
    expect(worker.sent).toHaveLength(1);
    const end = worker.sent[0].until;
    worker.emit("message", {
      id: worker.sent[0].id, results: [{ ok: false, code: "writer_deadline" }],
      times: { receive: end - 8, loaded: end, finished: end },
    });
    expect(lane.status().lastTimeout).toMatchObject({ phase: "before_execute", loadMs: 8 });
    await new Promise((r) => setTimeout(r, 8));
    worker.emit("message", { id: worker.sent[1].id, results: [{ ok: true, value: 2 }] });
    await expect(second).resolves.toBe(2);
    await lane.close();
    expect(lane.status().running).toBe(0);
  });
  it("reserves 100 independent POSTs before body reads and returns both credits once", () => {
    const releases = Array.from({ length: 112 }, () => {
      beginIngressContext();
      return reserveIngress("post");
    });
    expect(releases.every(Boolean)).toBe(true);
    beginIngressContext();
    expect(reserveIngress("post")).toBeNull();
    for (const release of releases) {
      release!();
      release!();
    }
    expect(writerStatus().audit.bytes).toBe(0);
    expect(writerStatus().security.bytes).toBe(0);
  });

  it("keeps a timed-out key frozen until a positive ordered confirmation", async () => {
    const { lane, worker } = stub();
    const key = "e1";
    await expect(lane.submit("append", {}, { key, deadlineMs: 40 })).rejects.toMatchObject({ writeUnconfirmed: true });
    worker.emit("message", { id: worker.sent[0].id, results: [{ ok: true, value: 1 }] });
    await expect(lane.submit("append", {}, { key })).rejects.toMatchObject({ code: "writer_unconfirmed" });
    for (const ok of [false, true]) {
      const proof = lane.submit("confirm", {}, { key, recovery: true });
      await new Promise((r) => setImmediate(r));
      worker.emit("message", { id: worker.sent.at(-1).id, results: [{ ok: true, value: { ok } }] });
      await proof;
      expect(lane.status().frozenKeys).toBe(ok ? 0 : 1);
    }
    await lane.close();
  });

  it.each(["audit.rebuildSnapshot", "audit.loadBudgetState"])("keeps the lease but no mutation fence for a timed out %s", async kind => {
    const { lane, worker } = stub();
    await expect(lane.submit(kind, {}, { key: "read", deadlineMs: 50 })).rejects.toMatchObject({ code: "writer_timeout" });
    expect(lane.status()).toMatchObject({ running: 1, unconfirmed: 1, frozenKeys: 0 });
    worker.emit("message", { id: worker.sent[0].id, results: [{ ok: true, value: null }] });
    expect(lane.status()).toMatchObject({ running: 0, late: 1, frozenKeys: 0 });
    await lane.close();
  });

  it("does not fence queued timeouts and pauses after two actual exits", async () => {
    const { lane, worker } = stub();
    const first = lane.submit("one", {}, { key: "1" });
    await expect(lane.submit("two", {}, { key: "2", deadlineMs: 40 })).rejects.toMatchObject({
      writeUnconfirmed: false,
    });
    expect(lane.status().lastTimeout?.phase).toBe("queued");
    expect(lane.status().frozenKeys).toBe(0);
    worker.emit("exit", 1);
    await expect(first).rejects.toMatchObject({ writeUnconfirmed: true });
    const later = lane.submit("three", {});
    while (worker.sent.length < 2) await new Promise((r) => setImmediate(r));
    worker.emit("exit", 1);
    await expect(later).rejects.toMatchObject({ writeUnconfirmed: true });
    expect(lane.status()).toMatchObject({ paused: true, generation: 2, slots: 0, frozenKeys: 1 });
    await expect(lane.submit("four", {})).rejects.toMatchObject({ code: "writer_unavailable" });
    await lane.close();
  });

  it("allows reserved recovery with all normal slots occupied, then seals", async () => {
    const { lane, worker } = stub();
    const leases = Array.from({ length: 512 }, () => lane.reserve(1024)!);
    await expect(lane.submit("one", {})).rejects.toMatchObject({ code: "writer_capacity" });
    const recover = lane.submit("recover", {}, { recovery: true });
    while (!worker.sent.length) await new Promise((r) => setImmediate(r));
    expect(lane.status().recoverySlots).toBe(1);
    worker.emit("message", { id: worker.sent[0].id, results: [{ ok: true, value: 1 }] });
    await recover;
    leases.forEach((f) => f());
    lane.seal();
    await lane.close();
    await expect(lane.submit("two", {})).rejects.toMatchObject({ code: "writer_unavailable" });
  });
  it("serves a waiting ordinary operation after eight priority batches", async () => {
    const { lane, worker } = stub();
    const jobs = Array.from({ length: 9 }, (_, i) => lane.submit("audit.saveBudgetState", {}, { key: String(i) }));
    jobs.push(lane.submit("audit.log", {}, { key: "other" }));
    for (let i = 0; i < jobs.length; i++) {
      while (worker.sent.length <= i) await new Promise((r) => setImmediate(r));
      worker.emit("message", { id: worker.sent[i].id, results: [{ ok: true, value: i }] });
    }
    await Promise.all(jobs);
    await lane.close();
    expect(worker.sent[8].kind).toBe("audit.log");
  });

  it("does not traverse or encode a payload after capacity exhaustion", async () => {
    const { lane } = stub();
    const release = lane.reserve(32 * 1024 ** 2)!;
    let read = 0;
    await expect(
      lane.submit("append", {
        get body() {
          read++;
          return "not inspected";
        },
      }),
    ).rejects.toMatchObject({ code: "writer_capacity" });
    release();
    expect(read).toBe(0);
  });
});
