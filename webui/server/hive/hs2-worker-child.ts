/**
 * Managed HS2 worker — child process entry (REQ-0197 D1).
 *
 * A separate OS process owns the hive-driver connection. The parent keeps no
 * socket, no SASL state and no credential beyond the single request it sends
 * over IPC; a deadline abort kills the whole process group (D1-②: credentials
 * resolve inside the worker, timeouts can hard-kill, cancel is observable).
 *
 * The parent sends one request and reads back one response:
 *   request  { requestId, op: "execute" | "probe" | "listTablesAndColumns" | "describeFormatted", ... }
 *   response { requestId, ok: true, value } | { requestId, ok: false, failure }
 *
 * This module imports hive-driver directly; it is therefore NOT imported by
 * the parent bridge (hs2-worker.ts), which stays free of the dependency and
 * only spawns this file as a child process.
 */
import { createRequire } from "node:module";
import {
  hs2DecodeRowSets,
  hs2SchemaColumns,
  type HS2WireRowSet,
  type HS2WireSchema
} from "./hs2-protocol.js";
import type { HiveTargetStatementFact } from "./jdbc-worker.js";

// ── shared request/response shapes (mirrored in hs2-worker.ts) ───────────────

export type HS2ChildExecuteRequest = {
  requestId: string;
  op: "execute";
  host: string;
  port: number;
  transport: "tcp" | "http";
  httpPath?: string;
  authKind: "none" | "nosasl" | "ldap";
  username?: string;
  password?: string;
  defaultDatabase?: string;
  sql: string;
  maxRows: number;
};

export type HS2ChildProbeRequest = {
  requestId: string;
  op: "probe";
  host: string;
  port: number;
  transport: "tcp" | "http";
  httpPath?: string;
  authKind: "none" | "nosasl" | "ldap";
  username?: string;
  password?: string;
};

export type HS2ChildMetadataRequest = {
  requestId: string;
  op: "listTablesAndColumns" | "describeFormatted";
  host: string;
  port: number;
  transport: "tcp" | "http";
  httpPath?: string;
  authKind: "none" | "nosasl" | "ldap";
  username?: string;
  password?: string;
  database: string;
  table?: string;
};

export type HS2ChildRequest =
  | HS2ChildExecuteRequest
  | HS2ChildProbeRequest
  | HS2ChildMetadataRequest;

/** Sent after the request to cancel the running HS2 operation. */
export type HS2ChildCancelMessage = { requestId: string; op: "cancel" };

export type HS2ChildColumn = { name: string; type: string };

export type HS2ChildExecuteValue = {
  columns: HS2ChildColumn[];
  /** Values already string/number/boolean/null; DECIMAL + BIGINT are strings. */
  rows: Array<Array<string | number | boolean | null>>;
  truncated: boolean;
};

export type HS2ChildTableInfo = {
  name: string;
  columns: HS2ChildColumn[];
};

export type HS2ChildDescribeValue = {
  /** Raw DESCRIBE FORMATTED rows as [col_name, data_type, comment]. */
  rows: Array<[string | null, string | null, string | null]>;
};

export type HS2ChildValue =
  | { op: "execute"; execute: HS2ChildExecuteValue; targetStatement?: HiveTargetStatementFact }
  | { op: "probe"; serverVersion: string }
  | { op: "listTablesAndColumns"; tables: HS2ChildTableInfo[] }
  | { op: "describeFormatted"; describe: HS2ChildDescribeValue };

export type HS2ChildFailure = {
  /** Deterministic category the parent maps to HiveJdbcExecuteFailure.reason. */
  category: "auth" | "network" | "timeout" | "canceled" | "cancel_unconfirmed" | "sql" | "internal";
  detail: string;
};

/** REQ-0219 D8 — 目标语句（不含默认库 `USE`）的传输边界上报。 */
export type HS2ChildTargetStatementEvent = {
  requestId: string;
  event: "target_statement";
} & HiveTargetStatementFact;

export type HS2ChildResponse =
  | { requestId: string; ok: true; value: HS2ChildValue; targetStatement?: HiveTargetStatementFact }
  | { requestId: string; ok: false; failure: HS2ChildFailure; targetStatement?: HiveTargetStatementFact };

// ── auth mapping (probe-report ruling: none/nosasl/ldap endpoints) ───────────

type HiveDriverBundle = {
  HiveClient: new (TCLIService: object, types: object) => {
    connect(options: { host: string; port: number; options?: { path?: string } },
      connectionProvider: unknown,
      authProvider: unknown): Promise<{
        openSession(request: { client_protocol: number }): Promise<HS2Session>;
        close(): void;
      }>;
    close(): void;
  };
  HiveUtils: new (types: object) => {
    waitUntilReady(operation: HS2Operation): Promise<HS2Operation>;
    fetchAll(operation: HS2Operation): Promise<HS2Operation>;
  };
  auth: {
    NoSaslAuthentication: new () => unknown;
    PlainTcpAuthentication: new (options: { username?: string; password?: string }) => unknown;
    PlainHttpAuthentication: new (options: { username?: string; password?: string }) => unknown;
  };
  connections: {
    TcpConnection: new () => unknown;
    HttpConnection: new () => unknown;
  };
  thrift: { TCLIService: object; TCLIService_types: object };
};

type HiveClientInstance = {
  connect(options: { host: string; port: number; options?: { path?: string } },
    connectionProvider: unknown,
    authProvider: unknown): Promise<HiveClientInstance>;
  close(): void;
};

/** The parent-facing client surface the ops actually touch after connect. */
type HiveClientHandle = {
  close(): void;
};

type HiveUtilsInstance = {
  waitUntilReady(operation: HS2Operation): Promise<HS2Operation>;
  fetchAll(operation: HS2Operation): Promise<HS2Operation>;
};

type HS2Session = {
  executeStatement(statement: string, options?: { runAsync?: boolean }): Promise<HS2Operation>;
  getInfo(infoType: number): Promise<{ getValue(): string | number | null }>;
  getTables(request: { schemaName: string; tableName: string }): Promise<HS2Operation>;
  getColumns(request: { schemaName: string; tableName: string; columnName: string }): Promise<HS2Operation>;
  close(): Promise<unknown>;
};

type HS2Operation = {
  setMaxRows(maxRows: number): void;
  status(): Promise<{ operationState?: number }>;
  cancel(): Promise<unknown>;
  close(): Promise<unknown>;
  finished(): boolean;
  hasMoreRows(): boolean;
  fetch(orientation?: number): Promise<unknown>;
  flush(): void;
  getSchema(): HS2WireSchema | null;
  getData(): HS2WireRowSet[];
};

/** Wire constants (verified against hive-driver 1.0.1 thrift enums). */
const TOSTATE_CANCELED = 3;
const TOSTATE_TIMEDOUT = 8;
const TGETINFO_CLI_DBMS_VER = 18;
const HIVE_CLI_SERVICE_PROTOCOL_V10 = 9;
const FETCH_NEXT = 1;

function classify(error: unknown): HS2ChildFailure {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack ?? "" : "";
  if (/AuthenticationError/i.test(stack) || /authentication error|(?:status(?: code)?[ :]+)401/i.test(message)) {
    return { category: "auth", detail: message };
  }
  if (/ECONNREFUSED|EHOSTUNREACH|ENOTFOUND|ETIMEDOUT|ECONNRESET|EPIPE|socket|connect/i.test(message)) {
    return { category: "network", detail: message };
  }
  const errorClass = error instanceof Error ? error.constructor.name : "";
  if (errorClass === "OperationStateError" || /OperationStateError/i.test(message) || stack.includes("OperationStateError")) {
    if (/canceled/i.test(message)) return { category: "canceled", detail: message };
    if (/timedout/i.test(message)) return { category: "timeout", detail: message };
    return { category: "sql", detail: message };
  }
  if (errorClass === "StatusError"
    || /StatusError|error executing|ParseException|SemanticException|TApplicationException/i.test(message)
    || stack.includes("StatusError")) {
    return { category: "sql", detail: message };
  }
  return { category: "internal", detail: message };
}

/**
 * REQ-0219 D8 — 目标语句调用抛错时只按传输事实分类：
 * Thrift 服务端状态错误＝已到达；网络错误与超时＝不可判定。
 */
export function classifyTargetStatementFailure(error: unknown): HiveTargetStatementFact {
  const category = classify(error).category;
  if (category === "sql") {
    return { state: "sent", sentAt: new Date().toISOString(), reason: "thrift_status_error" };
  }
  if (category === "network") {
    return { state: "unknown", reason: "network" };
  }
  if (category === "timeout") {
    return { state: "unknown", reason: "timeout" };
  }
  return { state: "unknown", reason: category };
}

const requireDriver = createRequire(import.meta.url);

function driver(): HiveDriverBundle {
  // hive-driver is CJS without an exports map; the named surface comes from
  // its index interop.
  const mod = requireDriver("hive-driver") as Partial<HiveDriverBundle> & { default?: HiveDriverBundle };
  const resolved = (mod.default ?? mod) as HiveDriverBundle;
  if (!resolved.HiveClient || !resolved.thrift?.TCLIService) {
    throw new Error("hive-driver module did not expose the expected surface");
  }
  return resolved;
}

function connectionOptions(request: HS2ChildRequest): { host: string; port: number; options?: { path?: string } } {
  return request.transport === "http"
    ? { host: request.host, port: request.port, options: { path: request.httpPath ?? "/cliservice" } }
    : { host: request.host, port: request.port };
}

function authProvider(request: HS2ChildRequest, bundle: HiveDriverBundle): unknown {
  if (request.authKind === "nosasl") {
    return new bundle.auth.NoSaslAuthentication();
  }
  // NONE still needs nonempty SASL PLAIN or HTTP Basic fields on Hive 4.
  const options = {
    username: request.username ?? "anonymous",
    password: request.authKind === "none" ? "anonymous" : request.password ?? ""
  };
  return request.transport === "http"
    ? new bundle.auth.PlainHttpAuthentication(options)
    : new bundle.auth.PlainTcpAuthentication(options);
}

async function connect(request: HS2ChildRequest): Promise<{ client: HiveClientHandle; session: HS2Session; utils: HiveUtilsInstance }> {
  const bundle = driver();
  const client = new bundle.HiveClient(bundle.thrift.TCLIService, bundle.thrift.TCLIService_types);
  const connected = await client.connect(
    connectionOptions(request),
    request.transport === "http" ? new bundle.connections.HttpConnection() : new bundle.connections.TcpConnection(),
    authProvider(request, bundle)
  );
  const session = await connected.openSession({ client_protocol: HIVE_CLI_SERVICE_PROTOCOL_V10 });
  return { client, session, utils: new bundle.HiveUtils(bundle.thrift.TCLIService_types) };
}

let cancelRequested = false;
let activeOperation: HS2Operation | undefined;

function requestCancel(): void {
  cancelRequested = true;
  void activeOperation?.cancel().catch(() => undefined);
}

async function runOperation(
  session: HS2Session,
  utils: HiveUtilsInstance,
  sql: string,
  maxRows: number,
  reportTarget?: (fact: HiveTargetStatementFact) => void
): Promise<{ columns: HS2ChildColumn[]; rows: Array<Array<string | number | boolean | null>>; truncated: boolean }> {
  if (cancelRequested) throw new Error("OperationStateError: canceled before execute");
  let operation: HS2Operation;
  try {
    operation = await session.executeStatement(sql, { runAsync: true });
  } catch (error) {
    reportTarget?.(classifyTargetStatementFailure(error));
    throw error;
  }
  // 拿到操作句柄即上报：不等结果，也不因后续 fetch/wait 改变「已发出」。
  reportTarget?.({ state: "sent", sentAt: new Date().toISOString() });
  activeOperation = operation;
  try {
    if (cancelRequested) await operation.cancel().catch(() => undefined);
    await utils.waitUntilReady(operation);
    const rows: Array<Array<string | number | boolean | null>> = [];
    do {
      operation.setMaxRows(maxRows + 1 - rows.length);
      await operation.fetch(FETCH_NEXT);
      rows.push(...hs2DecodeRowSets(operation.getSchema(), operation.getData()));
      operation.flush();
    } while (rows.length <= maxRows && operation.hasMoreRows());

    const columns = hs2SchemaColumns(operation.getSchema()).map((column) => ({
      name: column.name,
      type: column.kind
    }));
    return { columns, rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
  } finally {
    activeOperation = undefined;
    await operation.close().catch(() => undefined);
  }
}

function hiveIdentifier(value: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
    throw new Error("Invalid Hive metadata identifier");
  }
  return `\`${value}\``;
}

class TargetStatementError extends Error {
  constructor(readonly original: unknown, readonly targetStatement: HiveTargetStatementFact) {
    super(original instanceof Error ? original.message : String(original));
  }
}

export type HS2ChildConnect = (request: HS2ChildRequest) => Promise<{
  client: HiveClientHandle;
  session: HS2Session;
  utils: HiveUtilsInstance;
}>;

async function handle(
  request: HS2ChildRequest,
  connectImpl: HS2ChildConnect = connect
): Promise<HS2ChildValue> {
  if (request.op === "probe") {
    const { client, session } = await connectImpl(request);
    try {
      const info = await session.getInfo(TGETINFO_CLI_DBMS_VER);
      return { op: "probe", serverVersion: String(info.getValue() ?? "") };
    } finally {
      await session.close().catch(() => undefined);
      client.close();
    }
  }

  if (request.op === "execute") {
    const { client, session, utils } = await connectImpl(request);
    let targetStatement: HiveTargetStatementFact | undefined;
    try {
      if (request.defaultDatabase) {
        // 默认库 `USE` 是前置语句：不作为目标语句上报。
        await runOperation(session, utils, `USE ${hiveIdentifier(request.defaultDatabase)}`, 1);
      }
      const result = await runOperation(session, utils, request.sql, request.maxRows, (fact) => {
        targetStatement = fact;
        sendTargetStatement(request.requestId, fact);
      });
      return { op: "execute", execute: result, targetStatement };
    } catch (error) {
      throw new TargetStatementError(
        error,
        targetStatement ?? {
          state: "not_sent",
          reason: request.defaultDatabase
            ? "default_database_use_failed"
            : "before_target_statement"
        }
      );
    } finally {
      await session.close().catch(() => undefined);
      client.close();
    }
  }

  const { client, session, utils } = await connectImpl(request);
  try {
    if (request.op === "listTablesAndColumns") {
      const tablesOp = await session.getTables({ schemaName: request.database, tableName: "%" });
      let tableRows: Array<Record<string, unknown>> = [];
      try {
        await utils.waitUntilReady(tablesOp);
        await utils.fetchAll(tablesOp);
        tableRows = decodeJsonRows(tablesOp);
      } finally {
        await tablesOp.close().catch(() => undefined);
      }
      const tables: HS2ChildTableInfo[] = [];
      for (const row of tableRows) {
        const name = String(row.TABLE_NAME ?? "");
        if (!name) continue;
        const columnsOp = await session.getColumns({
          schemaName: request.database,
          tableName: name,
          columnName: "%"
        });
        try {
          await utils.waitUntilReady(columnsOp);
          await utils.fetchAll(columnsOp);
          const columnRows = decodeJsonRows(columnsOp);
          tables.push({
            name,
            columns: columnRows.filter((columnRow) => columnRow.TABLE_NAME === name).map((columnRow) => ({
              name: String(columnRow.COLUMN_NAME ?? ""),
              type: String(columnRow.TYPE_NAME ?? "")
            })).filter((column) => column.name)
          });
        } finally {
          await columnsOp.close().catch(() => undefined);
        }
      }
      return { op: "listTablesAndColumns", tables };
    }

    // describeFormatted
    const describeOp = await session.executeStatement(
      `DESCRIBE FORMATTED ${hiveIdentifier(request.database)}.${hiveIdentifier(request.table ?? "")}`,
      { runAsync: true }
    );
    try {
      await utils.waitUntilReady(describeOp);
      await utils.fetchAll(describeOp);
      const schema = describeOp.getSchema();
      const decoded = hs2DecodeRowSets(schema, describeOp.getData());
      const rows = decoded.map((row) => {
        const [colName, dataType, comment] = row;
        return [strOrNull(colName), strOrNull(dataType), strOrNull(comment)] as [string | null, string | null, string | null];
      });
      return { op: "describeFormatted", describe: { rows } };
    } finally {
      await describeOp.close().catch(() => undefined);
    }
  } finally {
    await session.close().catch(() => undefined);
    client.close();
  }
}

function strOrNull(value: string | number | boolean | null): string | null {
  if (value === null) return null;
  return String(value);
}

/** Drive the fetch loop manually and pull JSON rows for metadata RPCs. */
function decodeJsonRows(operation: HS2Operation): Array<Record<string, unknown>> {
  const schema = operation.getSchema();
  const columns = hs2SchemaColumns(schema);
  const decoded = hs2DecodeRowSets(schema, operation.getData());
  return decoded.map((row) => {
    const record: Record<string, unknown> = {};
    columns.forEach((column, index) => {
      record[column.name.toUpperCase()] = row[index];
    });
    return record;
  });
}

/** The wire TOperationState the cancel path must report. */
export function isCanceledState(operationState: number | undefined): boolean {
  return operationState === TOSTATE_CANCELED;
}

export function isTimedOutState(operationState: number | undefined): boolean {
  return operationState === TOSTATE_TIMEDOUT;
}

function sendTargetStatement(requestId: string, fact: HiveTargetStatementFact): void {
  if (!process.send) return;
  try {
    process.send({ requestId, event: "target_statement", ...fact });
  } catch {
    // 传输边界上报是尽力而为；主响应仍是权威结果。
  }
}

function startWorker(): void {
  process.once("disconnect", () => process.exit(0));
  let started: string | undefined;
  process.on("message", (raw: unknown) => {
    if (started !== undefined) {
      const message = raw as Partial<HS2ChildCancelMessage> | null;
      if (message?.op === "cancel" && message.requestId === started) requestCancel();
      return;
    }
    void (async () => {
      const request = raw as HS2ChildRequest;
      if (!request || typeof request !== "object" || typeof request.requestId !== "string") {
        process.exit(1);
        return;
      }
      started = request.requestId;
      try {
        const value = await handle(request);
        respond({
          requestId: request.requestId,
          ok: true,
          value,
          ...(value.op === "execute" && value.targetStatement
            ? { targetStatement: value.targetStatement }
            : {})
        });
      } catch (error) {
        const original = error instanceof TargetStatementError ? error.original : error;
        const targetStatement = error instanceof TargetStatementError
          ? error.targetStatement
          : undefined;
        respond({
          requestId: request.requestId,
          ok: false,
          failure: classify(original),
          ...(targetStatement ? { targetStatement } : {})
        });
      }
    })();
  });
}

function respond(response: HS2ChildResponse): void {
  if (!process.send) {
    process.exit(1);
    return;
  }
  process.send(response, () => process.exit(0));
}

// Only run the IPC loop when executed as the worker entry, not under tests.
if (process.argv[1] && process.argv[1].endsWith("hs2-worker-child.ts")) {
  startWorker();
}

// Exported for direct (in-process) testing of the request handler.
export {
  handle as handleHs2ChildRequest,
  classify as classifyHs2ChildError,
  runOperation as runHs2Operation
};
