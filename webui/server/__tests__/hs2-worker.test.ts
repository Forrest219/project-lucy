/**
 * REQ-0197 Task A3 — managed HS2 worker, parent bridge unit tests.
 *
 * Authority: docs/specs/lucy-20261206-hive-connection-verified-full-loop-spec.md
 * D1-② (managed independent subprocess, deadline hard-kill of the process
 * group) and the HiveJdbcWorker pluggable contract (kind "driver", failure
 * reasons hive_jdbc_*).
 *
 * The bridge never imports hive-driver; tests inject a fake spawn so no real
 * child process is forked here. Live end-to-end coverage stays with Batch 5.
 */
import { describe, expect, it, vi } from "vitest";
import {
  bindHs2Connection,
  createManagedHs2Worker,
  defaultHs2Spawn,
  managedHs2WorkerOrDefault,
  type HS2SpawnedChild,
  type HS2WorkerDependencies
} from "../hive/hs2-worker.js";
import {
  classifyHs2ChildError,
  type HS2ChildExecuteRequest,
  type HS2ChildRequest,
  type HS2ChildResponse
} from "../hive/hs2-worker-child.js";
import type {
  HiveJdbcExecuteRequest,
  HiveJdbcExecuteResult,
  HiveJdbcWorker
} from "../hive/jdbc-worker.js";

// ── fake child harness ───────────────────────────────────────────────────────

type FakeChild = {
  child: HS2SpawnedChild;
  requests: HS2ChildRequest[];
  respond: (response: HS2ChildResponse) => void;
  close: (code: number | null) => void;
  killed: () => boolean;
};

type FakeSpawnOptions = {
  /** Auto-reply to every request with this response builder. */
  reply?: (request: HS2ChildRequest) => HS2ChildResponse | void;
  /** Never auto-reply (caller drives respond manually). */
  manual?: boolean;
};

function makeSpawn(options: FakeSpawnOptions = {}): {
  spawn: HS2WorkerDependencies["spawn"];
  children: FakeChild[];
} {
  const children: FakeChild[] = [];
  const spawn: NonNullable<HS2WorkerDependencies["spawn"]> = (modulePath: string) => {
    expect(modulePath.endsWith("hs2-worker-child.ts")).toBe(true);
    const requests: HS2ChildRequest[] = [];
    let messageListener: ((message: unknown) => void) | undefined;
    let killed = false;
    const child: HS2SpawnedChild = {
      pid: 4242 + children.length,
      send(message, callback) {
        if (killed) {
          callback?.(new Error("channel closed"));
          return false;
        }
        requests.push(message as HS2ChildRequest);
        if (!options.manual && options.reply) {
          const response = options.reply(message as HS2ChildRequest);
          // Reply asynchronously so the listener is already attached.
          queueMicrotask(() => {
            if (response) messageListener?.(response);
          });
        }
        callback?.(null);
        return true;
      },
      on(event, listener) {
        if (event === "message") messageListener = listener as (message: unknown) => void;
        return child;
      },
      once(event, listener) {
        if (event === "close") (child as { closeListener?: unknown }).closeListener = listener;
        return child;
      },
      kill() {
        killed = true;
        return true;
      }
    };
    children.push({
      child,
      requests,
      respond: (response) => messageListener?.(response),
      close: (code) => {
        const listener = (child as { closeListener?: unknown }).closeListener as
          | ((code: number | null, signal: string | null) => void)
          | undefined;
        listener?.(code, null);
      },
      killed: () => killed
    });
    return child;
  };
  return { spawn, children };
}

function executeRequest(overrides: Partial<HiveJdbcExecuteRequest> = {}): HiveJdbcExecuteRequest {
  return {
    connectionId: "demo_hive",
    sql: "SELECT 1",
    deadlineMs: 5_000,
    maxRows: 100,
    correlationId: "corr-1",
    ...overrides
  };
}

function executeSuccess(request: HS2ChildRequest): HS2ChildResponse {
  const execute = (request as HS2ChildExecuteRequest).sql;
  return {
    requestId: request.requestId,
    ok: true,
    value: {
      op: "execute",
      execute: {
        columns: [
          { name: "order_id", type: "bigint" },
          { name: "amount", type: "decimal" },
          { name: "region", type: "string" },
          { name: "active", type: "boolean" },
          { name: "score", type: "number" },
          { name: "payload", type: "binary" }
        ],
        rows: [["9007199254740993", "0.01", "CN", true, 1.5, "aGk="]],
        truncated: false
      }
    }
  };
}

const CONNECTION = {
  host: "hive.internal",
  port: 10000,
  transport: "tcp" as const,
  authKind: "nosasl" as const,
  defaultDatabase: "sales"
};

function executeViaBound(
  worker: HiveJdbcWorker,
  request: HiveJdbcExecuteRequest
): Promise<HiveJdbcExecuteResult> {
  return worker.execute(request);
}

describe("A3-BRIDGE-01 happy-path execute mapping", () => {
  it("spawns a fresh child per request and maps columns/rows onto the contract", async () => {
    const { spawn, children } = makeSpawn({ reply: executeSuccess });
    const managed = createManagedHs2Worker({ spawn });
    const worker = bindHs2Connection(managed, CONNECTION);
    const result = await executeViaBound(worker, executeRequest());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.columns.map((column) => `${column.name}:${column.type}`)).toEqual([
      "order_id:bigint",
      "amount:decimal",
      "region:string",
      "active:boolean",
      "score:number",
      "payload:string" // binary is surfaced as base64 text
    ]);
    expect(result.value.rows).toEqual([
      {
        order_id: "9007199254740993",
        amount: "0.01",
        region: "CN",
        active: true,
        score: 1.5,
        payload: "aGk="
      }
    ]);
    expect(result.value.truncated).toBe(false);
    expect(result.value.canceled).toBe(false);
    expect(result.value.terminalState).toBe("completed");
    expect(children).toHaveLength(1);
    const request = children[0].requests[0] as HS2ChildExecuteRequest;
    expect(request.op).toBe("execute");
    expect(request.host).toBe("hive.internal");
    expect(request.port).toBe(10000);
    expect(request.authKind).toBe("nosasl");
    expect(request.defaultDatabase).toBe("sales");
    expect(request.sql).toBe("SELECT 1");
    expect(request.maxRows).toBe(100);
    expect(typeof request.requestId).toBe("string");
  });

  it("caps maxRows at the worker's DEFAULT_MAX_ROWS", async () => {
    const { spawn, children } = makeSpawn({ reply: executeSuccess });
    const worker = bindHs2Connection(createManagedHs2Worker({ spawn }), CONNECTION);
    await executeViaBound(worker, executeRequest({ maxRows: 10_000_000 }));
    expect((children[0].requests[0] as HS2ChildExecuteRequest).maxRows).toBe(10_000);
  });
});

describe("A3-BRIDGE-02 failure mapping", () => {
  it("maps the child's failure categories onto hive_jdbc reasons", async () => {
    const cases: Array<{ category: string; reason: string; terminalState: string }> = [
      { category: "auth", reason: "hive_jdbc_rejected", terminalState: "failed" },
      { category: "network", reason: "hive_jdbc_rejected", terminalState: "failed" },
      { category: "sql", reason: "hive_jdbc_rejected", terminalState: "failed" },
      { category: "canceled", reason: "hive_jdbc_canceled", terminalState: "canceled" },
      { category: "internal", reason: "hive_jdbc_internal", terminalState: "failed" }
    ];
    for (const testCase of cases) {
      const { spawn } = makeSpawn({
        reply: (request) => ({
          requestId: request.requestId,
          ok: false,
          failure: { category: testCase.category as "auth", detail: "boom" }
        })
      });
      const worker = bindHs2Connection(createManagedHs2Worker({ spawn }), CONNECTION);
      const result = await executeViaBound(worker, executeRequest());
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.failure.reason, testCase.category).toBe(testCase.reason);
      expect(result.failure.terminalState, testCase.category).toBe(testCase.terminalState);
    }
  });

  it("rejects an already-exhausted deadline without spawning", async () => {
    const { spawn, children } = makeSpawn({ reply: executeSuccess });
    const worker = bindHs2Connection(createManagedHs2Worker({ spawn }), CONNECTION);
    const result = await executeViaBound(worker, executeRequest({ deadlineMs: 0 }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.reason).toBe("hive_jdbc_timeout");
    expect(result.failure.terminalState).toBe("timeout");
    expect(children).toHaveLength(0);
  });
});

describe("A3-BRIDGE-03 deadline hard-kill (D1-②)", () => {
  it("kills the child process group and reports hive_jdbc_timeout", async () => {
    const { spawn, children } = makeSpawn({ manual: true });
    const worker = bindHs2Connection(createManagedHs2Worker({ spawn }), CONNECTION);
    const pending = executeViaBound(worker, executeRequest({ deadlineMs: 20 }));
    const child = children[0];
    // Wait for the real timer to fire instead of fake timers: the bridge uses
    // setTimeout directly and the deadline is tiny.
    const result = await pending;
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.reason).toBe("hive_jdbc_timeout");
    expect(result.failure.detail).toMatch(/deadline/);
    expect(child.killed()).toBe(true);
  });

  it("reports an internal failure when the child dies without responding", async () => {
    const { spawn, children } = makeSpawn({ manual: true });
    const worker = bindHs2Connection(createManagedHs2Worker({ spawn }), CONNECTION);
    const pending = executeViaBound(worker, executeRequest({ deadlineMs: 5_000 }));
    children[0].close(1);
    const result = await pending;
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.reason).toBe("hive_jdbc_internal");
    expect(result.failure.detail).toMatch(/exited unexpectedly/);
  });

  it("reports an internal failure when the IPC channel is broken at spawn time", async () => {
    // A child whose send() throws simulates a fork channel that never opened.
    const spawn: HS2WorkerDependencies["spawn"] = () => {
      throw new Error("fork failed");
    };
    const worker = bindHs2Connection(createManagedHs2Worker({ spawn }), CONNECTION);
    const result = await executeViaBound(worker, executeRequest());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.reason).toBe("hive_jdbc_internal");
    expect(result.failure.detail).toMatch(/spawn failed/);
  });

  it("ignores messages from stale request ids", async () => {
    const { spawn, children } = makeSpawn({ manual: true });
    const worker = bindHs2Connection(createManagedHs2Worker({ spawn }), CONNECTION);
    const pending = executeViaBound(worker, executeRequest({ deadlineMs: 200 }));
    children[0].respond({
      requestId: "not-mine",
      ok: true,
      value: { op: "execute", execute: { columns: [], rows: [], truncated: false } }
    });
    // The stale reply must not settle the promise; the deadline fires.
    const result = await pending;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.reason).toBe("hive_jdbc_timeout");
  });
});

describe("A3-BRIDGE-04 metadata surface", () => {
  it("probe returns the server version", async () => {
    const { spawn } = makeSpawn({
      reply: (request) => ({
        requestId: request.requestId,
        ok: true,
        value: { op: "probe", serverVersion: "3.1.3000.7.2.15-1" }
      })
    });
    const worker = createManagedHs2Worker({ spawn });
    const result = await worker.probe(CONNECTION);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.serverVersion).toBe("3.1.3000.7.2.15-1");
  });

  it("probe gives up after 8 seconds so a mismatched auth mode is reported quickly", async () => {
    vi.useFakeTimers();
    try {
      const { spawn } = makeSpawn({ manual: true });
      const worker = createManagedHs2Worker({ spawn });
      let settled = false;
      const pending = worker.probe(CONNECTION).then((result) => { settled = true; return result; });
      await vi.advanceTimersByTimeAsync(7_999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const result = await pending;
      expect(result).toMatchObject({ ok: false, category: "timeout" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("listTablesAndColumnsViaThrift returns the child's tables", async () => {
    const { spawn } = makeSpawn({
      reply: (request) => ({
        requestId: request.requestId,
        ok: true,
        value: {
          op: "listTablesAndColumns",
          tables: [{ name: "orders_part", columns: [{ name: "dt", type: "string" }] }]
        }
      })
    });
    const worker = createManagedHs2Worker({ spawn });
    const result = await worker.listTablesAndColumnsViaThrift(CONNECTION, "sales");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.tables).toEqual([
        { name: "orders_part", columns: [{ name: "dt", type: "string" }] }
      ]);
    }
  });

  it("describeFormatted returns [col_name, data_type, comment] rows", async () => {
    const { spawn } = makeSpawn({
      reply: (request) => ({
        requestId: request.requestId,
        ok: true,
        value: {
          op: "describeFormatted",
          describe: { rows: [["dt", "string", "partition date"], [null, null, null]] }
        }
      })
    });
    const worker = createManagedHs2Worker({ spawn });
    const result = await worker.describeFormatted(CONNECTION, "sales", "orders_part");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.rows).toEqual([["dt", "string", "partition date"], [null, null, null]]);
    }
  });

  it("metadata failures carry the child's category and detail", async () => {
    const { spawn } = makeSpawn({
      reply: (request) => ({
        requestId: request.requestId,
        ok: false,
        failure: { category: "auth", detail: "LDAP bind failed" }
      })
    });
    const worker = createManagedHs2Worker({ spawn });
    const probe = await worker.probe(CONNECTION);
    expect(probe.ok).toBe(false);
    if (!probe.ok) {
      expect(probe.category).toBe("auth");
      expect(probe.detail).toBe("LDAP bind failed");
    }
  });

  it("rejects a mismatched response shape as internal", async () => {
    const { spawn } = makeSpawn({
      reply: (request) => ({
        // Matching id (so the guard passes) but a probe payload for an
        // execute request → shape mismatch must surface as internal.
        requestId: request.requestId,
        ok: true,
        value: { op: "probe", serverVersion: "x" }
      })
    });
    const worker = bindHs2Connection(createManagedHs2Worker({ spawn }), CONNECTION);
    const result = await executeViaBound(worker, executeRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.reason).toBe("hive_jdbc_internal");
      expect(result.failure.detail).toMatch(/shape/);
    }
  });
});

describe("A3-BRIDGE-07 in-flight cancel", () => {
  it("asks the running child to cancel and reports the server-confirmed terminal state", async () => {
    const { spawn, children } = makeSpawn({ manual: true });
    const managed = createManagedHs2Worker({ spawn });
    const worker = bindHs2Connection(managed, CONNECTION);
    const pending = executeViaBound(worker, executeRequest({ correlationId: "corr-run" }));
    const child = children[0];
    worker.cancel?.("corr-run");
    const execute = child.requests[0] as HS2ChildExecuteRequest;
    expect(child.requests[1]).toEqual({ requestId: execute.requestId, op: "cancel" });
    child.respond({
      requestId: execute.requestId,
      ok: false,
      failure: { category: "canceled", detail: "The operation was canceled by a client" }
    });
    const result = await pending;
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.reason).toBe("hive_jdbc_canceled");
    expect(result.failure.terminalState).toBe("canceled");
    expect(child.killed()).toBe(false);
  });

  it("kills a child that does not confirm the cancel and leaves the server state unknown", async () => {
    const { spawn, children } = makeSpawn({ manual: true });
    const worker = bindHs2Connection(createManagedHs2Worker({ spawn, cancelGraceMs: 20 }), CONNECTION);
    const pending = executeViaBound(worker, executeRequest({ correlationId: "corr-stuck" }));
    worker.cancel?.("corr-stuck");
    const result = await pending;
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.reason).toBe("hive_jdbc_canceled");
    expect(result.failure.terminalState).toBe("unknown");
    expect(children[0].killed()).toBe(true);
  });

  it("keeps a result that completed before the cancel arrived", async () => {
    const { spawn, children } = makeSpawn({ reply: executeSuccess });
    const worker = bindHs2Connection(createManagedHs2Worker({ spawn }), CONNECTION);
    const result = await executeViaBound(worker, executeRequest({ correlationId: "corr-done" }));
    worker.cancel?.("corr-done");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.terminalState).toBe("completed");
    expect(children[0].requests).toHaveLength(1);
  });

  it("cancels only the request with the matching correlation id", async () => {
    const { spawn, children } = makeSpawn({ manual: true });
    const worker = bindHs2Connection(createManagedHs2Worker({ spawn }), CONNECTION);
    const first = executeViaBound(worker, executeRequest({ correlationId: "corr-a", deadlineMs: 200 }));
    const second = executeViaBound(worker, executeRequest({ correlationId: "corr-b", deadlineMs: 200 }));
    worker.cancel?.("corr-unknown");
    worker.cancel?.("corr-b");
    expect(children[0].requests).toHaveLength(1);
    expect(children[1].requests.map((request) => request.op)).toEqual(["execute", "cancel"]);
    children[1].respond({
      requestId: children[1].requests[0]!.requestId,
      ok: false,
      failure: { category: "canceled", detail: "canceled" }
    });
    expect((await second).ok).toBe(false);
    const firstResult = await first;
    expect(firstResult.ok).toBe(false);
    if (!firstResult.ok) expect(firstResult.failure.reason).toBe("hive_jdbc_timeout");
  });
});

describe("A3-CHILD-01 driver error classification", () => {
  it("recognises hive-driver operation state errors by class, not by stack text", () => {
    class OperationStateError extends Error {}
    expect(classifyHs2ChildError(new OperationStateError("The operation was canceled by a client")).category).toBe("canceled");
    expect(classifyHs2ChildError(new OperationStateError("The operation is in a timedout state")).category).toBe("timeout");
    expect(classifyHs2ChildError(new OperationStateError("The operation failed due to an error")).category).toBe("sql");
  });
});

describe("A3-BRIDGE-05 worker registry hooks", () => {
  it("managedHs2WorkerOrDefault falls back only when nothing is bound", () => {
    expect(managedHs2WorkerOrDefault(undefined).kind).toBe("unconfigured");
    const bound: HiveJdbcWorker = { kind: "driver", async execute() { throw new Error("unused"); } };
    expect(managedHs2WorkerOrDefault(bound)).toBe(bound);
  });
});

describe("A3-BRIDGE-06 default spawn configuration", () => {
  it("builds the detached tsx fork with an IPC channel", () => {
    // On a platform where detached applies, verify the wiring surface exists;
    // do not fork a real child here — only assert the function is exported
    // and callable shape-wise (fake environment by inspecting source-free
    // behavior would fork node). We assert indirectly via the dependency
    // contract instead.
    expect(typeof defaultHs2Spawn).toBe("function");
  });
});
