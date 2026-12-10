/**
 * Managed HS2 worker — parent bridge (REQ-0197 D1/D5).
 *
 * Implements the existing pluggable `HiveJdbcWorker` contract with kind
 * "driver" and fronts the metadata surface the admin/probe path needs. The
 * hive-driver connection lives in a managed child process
 * (hs2-worker-child.ts): the parent holds no socket and no credential after
 * the request payload, a deadline hard-kills the whole process group, and a
 * cancel is observable through the child's operation state.
 *
 * Dependency direction: this file never imports hive-driver — only the child
 * does — so the main server process stays free of the driver surface and the
 * process-group kill is always enough to sever a hung connection.
 */
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import {
  unconfiguredHiveJdbcWorker,
  type HiveJdbcColumn,
  type HiveJdbcExecuteRequest,
  type HiveJdbcExecuteResult,
  type HiveJdbcRow,
  type HiveJdbcWorker
} from "./jdbc-worker.js";
import type {
  HS2ChildColumn,
  HS2ChildExecuteRequest,
  HS2ChildRequest,
  HS2ChildResponse,
  HS2ChildTargetStatementEvent
} from "./hs2-worker-child.js";
import type { HiveTargetStatementFact } from "./jdbc-worker.js";

// ── connection input (the parent view; secrets travel only in the payload) ──

export type HS2WorkerConnection = {
  host: string;
  port: number;
  transport: "tcp" | "http";
  httpPath?: string;
  authKind: "none" | "nosasl" | "ldap";
  username?: string;
  /** Resolved password material; never persisted, only sent to the child. */
  password?: string;
  defaultDatabase?: string;
};

export type HS2SpawnedChild = {
  pid?: number;
  send(message: unknown, callback?: (error: Error | null) => void): boolean;
  on(event: "message", listener: (message: unknown) => void): unknown;
  once(event: "close", listener: (code: number | null, signal: string | null) => void): unknown;
  kill(signal?: string): boolean;
};

export type HS2WorkerDependencies = {
  /** Injectable for tests; defaults to node:child_process fork with tsx. */
  spawn?: (modulePath: string) => HS2SpawnedChild;
  now?: () => number;
  /** How long a canceled child may take to confirm before it is killed. */
  cancelGraceMs?: number;
};

const DEFAULT_MAX_ROWS = 10000;
const DEFAULT_CANCEL_GRACE_MS = 5000;

/**
 * Fork the managed child with the repo's standard TSX loader invocation.
 * `detached` creates a private process group so a hard kill takes the whole
 * subtree down (compile-bridge / diagnostic-collector pattern).
 */
export function defaultHs2Spawn(modulePath: string): HS2SpawnedChild {
  const child = fork(modulePath, [], {
    execArgv: ["--import", import.meta.resolve("tsx") as string],
    detached: process.platform !== "win32",
    stdio: ["ignore", "ignore", "ignore", "ipc"]
  });
  return child as unknown as HS2SpawnedChild;
}

/** Kill the child's process group (fallback plain kill on win32). */
function hardKill(child: HS2SpawnedChild): void {
  if (child.pid && process.platform !== "win32") {
    try {
      process.kill(-child.pid, "SIGKILL");
      return;
    } catch {
      // group already gone — fall through to the direct kill
    }
  }
  try {
    child.kill("SIGKILL");
  } catch {
    // already exited
  }
}

/**
 * One request → one child → one response.
 *
 * A fresh child per request keeps the cancel story simple: the request is the
 * session, the deadline kills the process group, and there is no connection
 * pool whose sockets outlive the caller's authority.
 */
async function runChildRequest(
  request: HS2ChildRequest,
  dependencies: HS2WorkerDependencies,
  deadlineMs: number,
  onCancelable?: (cancel: (() => void) | undefined) => void,
  onTargetStatement?: (fact: HiveTargetStatementFact) => void
): Promise<HS2ChildResponse> {
  const spawn = dependencies.spawn ?? defaultHs2Spawn;
  const now = dependencies.now ?? (() => Date.now());
  const startedAt = now();
  let child: HS2SpawnedChild;
  try {
    child = spawn(fileURLToPath(new URL("./hs2-worker-child.ts", import.meta.url)));
  } catch (error) {
    return {
      requestId: request.requestId,
      ok: false,
      failure: {
        category: "internal",
        detail: `hs2 worker spawn failed: ${error instanceof Error ? error.message : String(error)}`
      }
    };
  }
  return new Promise<HS2ChildResponse>((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    let cancelTimer: NodeJS.Timeout | undefined;

    const finish = (response: HS2ChildResponse) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (cancelTimer) clearTimeout(cancelTimer);
      onCancelable?.(undefined);
      resolve(response);
    };

    const hardStop = () => {
      hardKill(child);
    };

    onCancelable?.(() => {
      if (settled || cancelTimer) return;
      const graceMs = dependencies.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS;
      cancelTimer = setTimeout(() => {
        hardStop();
        finish({
          requestId: request.requestId,
          ok: false,
          failure: {
            category: "cancel_unconfirmed",
            detail: `hs2 worker did not confirm the cancel within ${graceMs}ms and was killed`
          }
        });
      }, graceMs);
      try {
        child.send({ requestId: request.requestId, op: "cancel" });
      } catch {
        // The grace timer still kills the child.
      }
    });

    child.on("message", (message: unknown) => {
      if (!message || typeof message !== "object") return;
      const incoming = message as Partial<HS2ChildTargetStatementEvent> & Partial<HS2ChildResponse>;
      if (incoming.requestId !== request.requestId) return;
      if (incoming.event === "target_statement") {
        onTargetStatement?.({
          state: incoming.state as HiveTargetStatementFact["state"],
          ...(incoming.sentAt ? { sentAt: incoming.sentAt } : {}),
          ...(incoming.reason ? { reason: incoming.reason } : {})
        });
        return;
      }
      const response = incoming as HS2ChildResponse;
      finish(response);
    });
    child.once("close", (code) => {
      if (!settled) {
        finish({
          requestId: request.requestId,
          ok: false,
          failure: { category: "internal", detail: `hs2 worker child exited unexpectedly (code=${code})` }
        });
      }
    });

    timer = setTimeout(() => {
      hardStop();
      finish({
        requestId: request.requestId,
        ok: false,
        failure: { category: "timeout", detail: `hs2 worker exceeded the ${deadlineMs}ms deadline and was killed` }
      });
    }, Math.max(deadlineMs - (now() - startedAt), 0));

    try {
      const sent = child.send(request, (error) => {
        if (error && !settled) {
          hardStop();
          finish({
            requestId: request.requestId,
            ok: false,
            failure: { category: "internal", detail: `hs2 worker IPC failed: ${error.message}` }
          });
        }
      });
      if (!sent) {
        hardStop();
        finish({
          requestId: request.requestId,
          ok: false,
          failure: { category: "internal", detail: "hs2 worker IPC channel closed before send" }
        });
      }
    } catch (error) {
      hardStop();
      finish({
        requestId: request.requestId,
        ok: false,
        failure: {
          category: "internal",
          detail: `hs2 worker spawn failed: ${error instanceof Error ? error.message : String(error)}`
        }
      });
    }
  });
}

// ── response → HiveJdbcWorker surface mapping ────────────────────────────────

const FAILURE_CATEGORY_TO_REASON: Record<
  string,
  "hive_jdbc_rejected" | "hive_jdbc_timeout" | "hive_jdbc_canceled" | "hive_jdbc_internal"
> = {
  auth: "hive_jdbc_rejected",
  network: "hive_jdbc_rejected",
  timeout: "hive_jdbc_timeout",
  canceled: "hive_jdbc_canceled",
  cancel_unconfirmed: "hive_jdbc_canceled",
  sql: "hive_jdbc_rejected",
  internal: "hive_jdbc_internal"
};

function failureTerminalState(category: string): "canceled" | "timeout" | "unknown" | "failed" {
  if (category === "canceled") return "canceled";
  if (category === "cancel_unconfirmed") return "unknown";
  if (category === "timeout") return "timeout";
  return "failed";
}

function childKindToJdbcType(kind: string): HiveJdbcColumn["type"] {
  if (kind === "bigint" || kind === "decimal") return kind;
  if (kind === "number" || kind === "boolean" || kind === "null") return kind;
  // binary is surfaced as base64 text — string on the JDBC surface.
  return "string";
}

function toJdbcRows(
  columns: HS2ChildColumn[],
  rows: Array<Array<string | number | boolean | null>>
): HiveJdbcRow[] {
  return rows.map((row) => {
    const record: HiveJdbcRow = {};
    columns.forEach((column, index) => {
      record[column.name] = row[index] ?? null;
    });
    return record;
  });
}

/**
 * Run one execute request through the child and map the response to the
 * HiveJdbcWorker surface. Shared by bindHs2Connection (the only execute path).
 */
async function executeViaChild(
  request: HS2ChildExecuteRequest,
  dependencies: HS2WorkerDependencies,
  deadlineMs: number,
  onCancelable?: (cancel: (() => void) | undefined) => void
): Promise<HiveJdbcExecuteResult> {
  if (deadlineMs <= 0) {
    return {
      ok: false,
      failure: { reason: "hive_jdbc_timeout", detail: "Deadline already exhausted", terminalState: "timeout" }
    };
  }
  let observedTarget: HiveTargetStatementFact | undefined;
  const response = await runChildRequest(
    request,
    dependencies,
    deadlineMs,
    onCancelable,
    (fact) => { observedTarget = fact; }
  );
  const finalTarget = response.targetStatement
    ?? (response.ok && response.value.op === "execute" ? response.value.targetStatement : undefined)
    ?? observedTarget
    ?? { state: "not_sent" as const, reason: "before_target_statement" };
  if (!response.ok) {
    return {
      ok: false,
      failure: {
        reason: FAILURE_CATEGORY_TO_REASON[response.failure.category] ?? "hive_jdbc_internal",
        detail: response.failure.detail,
        terminalState: failureTerminalState(response.failure.category),
        targetStatement: finalTarget
      }
    };
  }
  if (response.value.op !== "execute") {
    return {
      ok: false,
      failure: {
        reason: "hive_jdbc_internal",
        detail: "unexpected hs2 execute response shape",
        terminalState: "failed",
        targetStatement: finalTarget
      }
    };
  }
  const columns: HiveJdbcColumn[] = response.value.execute.columns.map((column) => ({
    name: column.name,
    type: childKindToJdbcType(column.type)
  }));
  return {
    ok: true,
    value: {
      columns,
      rows: toJdbcRows(response.value.execute.columns, response.value.execute.rows),
      truncated: response.value.execute.truncated,
      canceled: false,
      terminalState: "completed",
      targetStatement: finalTarget
    }
  };
}

// ── public API ────────────────────────────────────────────────────────────────

/**
 * The managed worker surface. `execute` is deliberately absent here: the
 * HiveJdbcWorker contract carries only connectionId, so the execute path is
 * per-connection via bindHs2Connection (see below). Everything else — probe
 * and the metadata surface — takes an explicit HS2WorkerConnection.
 */
export type ManagedHs2Worker = Omit<HiveJdbcWorker, "execute"> & {
  /** OpenSession + DBMS version — the Spec §2 probeHiveConnection body. */
  probe(connection: HS2WorkerConnection, deadlineMs?: number): Promise<
    { ok: true; serverVersion: string } | { ok: false; category: string; detail: string }
  >;
  /** GetTables + per-table GetColumns over the Thrift metadata RPCs (D4-①). */
  listTablesAndColumnsViaThrift(
    connection: HS2WorkerConnection,
    database: string,
    deadlineMs?: number
  ): Promise<
    { ok: true; tables: Array<{ name: string; columns: Array<{ name: string; type: string }> }> }
    | { ok: false; category: string; detail: string }
  >;
  /** Controlled read-only `DESCRIBE FORMATTED <db>.<table>` rows (D4-①). */
  describeFormatted(
    connection: HS2WorkerConnection,
    database: string,
    table: string,
    deadlineMs?: number
  ): Promise<
    { ok: true; rows: Array<[string | null, string | null, string | null]> }
    | { ok: false; category: string; detail: string }
  >;
  /** Graceful no-op hook for symmetry with the contract's close story. */
  close(): void;
};

/** Injectable spawn/now wired through createManagedHs2Worker → bindHs2Connection. */
const workerDependencies = new WeakMap<ManagedHs2Worker, HS2WorkerDependencies>();
/** In-flight execute requests by correlation id, for cancel. */
const workerInflight = new WeakMap<ManagedHs2Worker, Map<string, () => void>>();

export function createManagedHs2Worker(dependencies: HS2WorkerDependencies = {}): ManagedHs2Worker {
  const inflight = new Map<string, () => void>();
  const worker: ManagedHs2Worker = {
    kind: "driver",
    close() {
      // Each request owns a short-lived child; nothing pooled to release.
    },
    cancel(correlationId) {
      inflight.get(correlationId)?.();
    },
    async probe(connection, deadlineMs = 8000) {
      const response = await runChildRequest({
        requestId: randomUUID(),
        op: "probe",
        host: connection.host,
        port: connection.port,
        transport: connection.transport,
        httpPath: connection.httpPath,
        authKind: connection.authKind,
        username: connection.username,
        password: connection.password
      }, dependencies, deadlineMs);
      if (!response.ok) {
        return { ok: false, category: response.failure.category, detail: response.failure.detail };
      }
      if (response.value.op !== "probe") {
        return { ok: false, category: "internal", detail: "unexpected hs2 probe response shape" };
      }
      return { ok: true, serverVersion: response.value.serverVersion };
    },
    async listTablesAndColumnsViaThrift(connection, database, deadlineMs = 30000) {
      const response = await runChildRequest({
        requestId: randomUUID(),
        op: "listTablesAndColumns",
        host: connection.host,
        port: connection.port,
        transport: connection.transport,
        httpPath: connection.httpPath,
        authKind: connection.authKind,
        username: connection.username,
        password: connection.password,
        database
      }, dependencies, deadlineMs);
      if (!response.ok) {
        return { ok: false, category: response.failure.category, detail: response.failure.detail };
      }
      if (response.value.op !== "listTablesAndColumns") {
        return { ok: false, category: "internal", detail: "unexpected hs2 metadata response shape" };
      }
      return { ok: true, tables: response.value.tables };
    },
    async describeFormatted(connection, database, table, deadlineMs = 30000) {
      const response = await runChildRequest({
        requestId: randomUUID(),
        op: "describeFormatted",
        host: connection.host,
        port: connection.port,
        transport: connection.transport,
        httpPath: connection.httpPath,
        authKind: connection.authKind,
        username: connection.username,
        password: connection.password,
        database,
        table
      }, dependencies, deadlineMs);
      if (!response.ok) {
        return { ok: false, category: response.failure.category, detail: response.failure.detail };
      }
      if (response.value.op !== "describeFormatted") {
        return { ok: false, category: "internal", detail: "unexpected hs2 describe response shape" };
      }
      return { ok: true, rows: response.value.describe.rows };
    }
  };
  workerDependencies.set(worker, dependencies);
  workerInflight.set(worker, inflight);
  return worker;
}

/**
 * Bind a resolved connection to the worker surface.
 *
 * `HiveJdbcWorker.execute` receives only `connectionId`, so the production
 * wiring (Batch 2 admin routes / Batch 3 proxy context) resolves the
 * configuration + secret once and hands the bound view downstream. The
 * binding closes over the connection material in memory only.
 */
export function bindHs2Connection(
  worker: ManagedHs2Worker,
  connection: HS2WorkerConnection
): HiveJdbcWorker {
  return {
    kind: worker.kind,
    async execute(request: HiveJdbcExecuteRequest): Promise<HiveJdbcExecuteResult> {
      const inflight = workerInflight.get(worker);
      const { correlationId } = request;
      let registered: (() => void) | undefined;
      const onCancelable = inflight && correlationId
        ? (cancel: (() => void) | undefined) => {
          if (cancel) inflight.set(correlationId, registered = cancel);
          else if (inflight.get(correlationId) === registered) inflight.delete(correlationId);
        }
        : undefined;
      return executeViaChild({
        requestId: randomUUID(),
        op: "execute",
        host: connection.host,
        port: connection.port,
        transport: connection.transport,
        httpPath: connection.httpPath,
        authKind: connection.authKind,
        username: connection.username,
        password: connection.password,
        defaultDatabase: connection.defaultDatabase,
        sql: request.sql,
        maxRows: Math.min(request.maxRows, DEFAULT_MAX_ROWS)
      }, workerDependencies.get(worker) ?? {}, request.deadlineMs, onCancelable);
    },
    cancel: worker.cancel
      ? (correlationId: string) => worker.cancel!(correlationId)
      : undefined
  };
}

/** Singleton for production wiring; explicit construction stays available. */
let sharedWorker: ManagedHs2Worker | undefined;

export function getManagedHs2Worker(): ManagedHs2Worker {
  if (!sharedWorker) sharedWorker = createManagedHs2Worker();
  return sharedWorker;
}

/**
 * Test/edge hook: never silently falls back to the synthetic worker.
 * The shared worker itself is not directly executable (see ManagedHs2Worker);
 * callers bind a connection first — this hook hands through whatever the
 * production wiring already bound.
 */
export function managedHs2WorkerOrDefault(bound: HiveJdbcWorker | undefined, unconfigured: HiveJdbcWorker = unconfiguredHiveJdbcWorker()): HiveJdbcWorker {
  return bound ?? unconfigured;
}
