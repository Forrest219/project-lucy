import type Database from "better-sqlite3";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

// REQ-0310: allow a transient writer to finish within the 15s MCP window.
// A caller pays for time spent in the queue too. No Promise.race against
// a live writer: after this promise settles no late mutation can occur.
export const AUDIT_WRITE_ADMISSION_MS = 12_000;
const MAX_WAITERS = 512;
type Queue = { tail: Promise<void>; count: number };
const queues = new WeakMap<Database.Database, Queue>();

function busy(): Error {
  return Object.assign(new Error("audit write reservation unavailable"), { code: "SQLITE_BUSY" });
}

/**
 * A native busy handler blocks the entire WebUI/MCP event loop. Try BEGIN
 * IMMEDIATE without waiting and yield between reservations. The transaction
 * body runs synchronously, at most once. Never replay a statement, COMMIT,
 * SQLITE_BUSY_SNAPSHOT, or a nested transaction.
 */
export async function withAuditWriter<T>(
  database: Database.Database,
  body: () => T & (T extends PromiseLike<unknown> ? never : unknown),
  waitMs = AUDIT_WRITE_ADMISSION_MS
): Promise<T> {
  if (database.inTransaction) throw new Error("nested audit writer admission");
  const deadline = performance.now() + waitMs;
  const queue = queues.get(database) ?? { tail: Promise.resolve(), count: 0 };
  if (queue.count >= MAX_WAITERS) throw busy();
  const previous = queue.tail;
  let done!: () => void;
  queue.tail = new Promise<void>((resolve) => { done = resolve; });
  queues.set(database, queue);
  const queued = queue.count++ > 0;
  try {
    // Only one waiter probes the WAL per connection. Yield after contention
    // rather than draining all queued commits in a single microtask chain.
    if (queued) {
      await previous;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    let entered = false;
    const tx = database.transaction(() => {
      entered = true;
      return body();
    });
    for (let pause = 4; ; pause = Math.min(64, pause * 2)) {
      if (performance.now() >= deadline) throw busy();
      if (database.inTransaction) throw new Error("nested audit writer admission");
      const saved = Number(database.pragma("busy_timeout", { simple: true }));
      database.pragma("busy_timeout = 0");
      try {
        return tx.immediate();
      } catch (error) {
        if (entered || database.inTransaction || (error as { code?: string })?.code !== "SQLITE_BUSY") throw error;
      } finally {
        if (database.open) database.pragma(`busy_timeout = ${saved}`);
      }
      await sleep(Math.min(pause, Math.max(0, deadline - performance.now())));
    }
  } finally {
    if (--queue.count === 0) queues.delete(database);
    done();
  }
}
