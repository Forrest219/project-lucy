import { createConnection } from "mysql2";
import { checkServerIdentity } from "node:tls";
import {
  DetailExecutionDiagnostic,
  type DetailConfigReason,
  type DetailExecutionCause,
  type DetailExecutionRecord,
  type DetailExecutionStage
} from "./detail-execution-diagnostics.js";
import {
  verifyMysqlResultFields,
  verifyMysqlSessionProbe,
  verifyMysqlTableColumns,
  type PublishedMysqlColumn
} from "./mysql-detail-metadata.js";

export type MysqlSqlValue = string | number | boolean | null;

export type MysqlResultField = {
  name: string;
  orgName?: string;
  table?: string;
  columnType: number;
  decimals?: number;
  columnLength?: number;
  flags?: number;
};

export type MysqlDetailConnectionOptions = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl?: {
    ca?: Buffer;
    cert?: Buffer;
    key?: Buffer;
    minVersion?: string;
    maxVersion?: string;
    rejectUnauthorized: true;
    servername: string;
  } | null;
  charset?: string;
  timezone?: string;
  createConnectionImpl?: typeof createConnection;
};

export type MysqlDispatchRecheck =
  | { ok: true }
  | { ok: false; stage: "view" | "config" | "read"; cause: DetailExecutionCause; configReason?: DetailConfigReason };

export type MysqlPublishedDetailResult =
  | { ok: true; rows: MysqlSqlValue[][]; fields: MysqlResultField[] }
  | { ok: false; detailExecution?: DetailExecutionRecord };

const MAX_QUERY_BYTES = 8 * 1024 * 1024;
const MAX_QUERY_MS = 12_000;

const SESSION_PROBE_SQL =
  "SELECT VERSION() AS `version`, @@version_comment AS `version_comment`, @@server_uuid AS `server_uuid`, "
  + "DATABASE() AS `database_name`, @@sql_mode AS `sql_mode`, @@time_zone AS `time_zone`, "
  + "@@character_set_connection AS `character_set_connection`, @@collation_connection AS `collation_connection`";
const PARAM_PROBE_SQL = "SELECT ? AS `lucy_param_probe`";
const TABLE_COLUMNS_SQL =
  "SELECT COLUMN_NAME, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE, NUMERIC_PRECISION, NUMERIC_SCALE, "
  + "DATETIME_PRECISION, CHARACTER_MAXIMUM_LENGTH, ORDINAL_POSITION "
  + "FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION";

type MysqlCommandLike = {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
};

type MysqlPreparedStatementLike = {
  execute(parameters: ReadonlyArray<string | number | boolean>): MysqlCommandLike;
};

type MysqlConnectionLike = {
  once(event: string, listener: (...args: unknown[]) => void): unknown;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  execute(options: Record<string, unknown>): MysqlCommandLike;
  prepare(
    sql: string,
    callback: (err: unknown, statement?: MysqlPreparedStatementLike) => void
  ): unknown;
  destroy(): void;
};

type ExecuteOutcome = {
  rows: unknown[][];
  fields: MysqlResultField[];
};

class MysqlSessionFailure extends Error {
  readonly failureCause: DetailExecutionCause;

  constructor(cause: DetailExecutionCause) {
    super(cause);
    this.name = "MysqlSessionFailure";
    this.failureCause = cause;
  }
}

/** Mirrors the Doris reader: only transport/fatal faults are ambiguous interrupts. */
function isTransportInterrupt(err: unknown): boolean {
  if (!err || typeof err !== "object") return true;
  const e = err as { fatal?: boolean; code?: string | number; errno?: number };
  if (e.fatal === true) return true;
  const codeStr = typeof e.code === "string" ? e.code : "";
  if (
    codeStr === "PROTOCOL_CONNECTION_LOST"
    || codeStr === "ECONNRESET"
    || codeStr === "EPIPE"
    || codeStr === "ETIMEDOUT"
    || codeStr === "PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR"
    || codeStr === "PROTOCOL_ENQUEUE_AFTER_QUIT"
    || codeStr === "PROTOCOL_SEQUENCE_TIMEOUT"
    || codeStr === "ECONNREFUSED"
    || codeStr === "PROTOCOL_INCORRECT_PACKET_SEQUENCE"
  ) {
    return true;
  }
  if (typeof e.errno === "number") return false;
  if (typeof e.code === "number") return false;
  if (codeStr.startsWith("ER_")) return false;
  if (e.fatal === false) return false;
  return true;
}

function classifyCommandError(err: unknown): MysqlSessionFailure {
  if (err instanceof MysqlSessionFailure) return err;
  const code = err && typeof err === "object" ? (err as { code?: unknown }).code : undefined;
  if (code === "PROTOCOL_SEQUENCE_TIMEOUT") return new MysqlSessionFailure("deadline");
  return new MysqlSessionFailure(isTransportInterrupt(err) ? "interrupt" : "driver_error");
}

function mapField(raw: unknown): MysqlResultField {
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return {
    name: typeof record.name === "string" ? record.name : "",
    ...(typeof record.orgName === "string" ? { orgName: record.orgName } : {}),
    ...(typeof record.table === "string" ? { table: record.table } : {}),
    columnType: typeof record.columnType === "number" ? record.columnType : -1,
    ...(typeof record.decimals === "number" ? { decimals: record.decimals } : {}),
    ...(typeof record.columnLength === "number" ? { columnLength: record.columnLength } : {}),
    ...(typeof record.flags === "number" ? { flags: record.flags } : {})
  };
}

function isSqlValue(value: unknown): value is MysqlSqlValue {
  return value === null
    || typeof value === "string"
    || typeof value === "boolean"
    || (typeof value === "number" && Number.isFinite(value));
}

/**
 * One request-dedicated MySQL session: no pooling, no cross-request reuse.
 * Every execution uses native prepared-statement binding and is bounded by the
 * shared byte/row/timeout contract; the connection is always destroyed.
 */
export async function readMysqlPublishedDetail(input: {
  connection: MysqlDetailConnectionOptions;
  table: { database: string; table: string };
  sql: string;
  values: ReadonlyArray<string | number | boolean>;
  projection: ReadonlyArray<{ column: string; alias: string }>;
  publishedColumns: ReadonlyArray<PublishedMysqlColumn>;
  maxRows: number;
  maxBytes?: number;
  timeoutMs?: number;
  beforeConnect?: () => Promise<MysqlDispatchRecheck>;
  onConnectionAttempt?: () => void;
  beforeDispatch?: () => Promise<MysqlDispatchRecheck>;
  leaseCurrent?: () => boolean;
  signal?: AbortSignal;
  traceId?: string;
  diagnostic?: DetailExecutionDiagnostic;
}): Promise<MysqlPublishedDetailResult> {
  const emitDiagnostics = Boolean(input.traceId || input.diagnostic);
  const ownsDiagnostic = !input.diagnostic;
  const ctx = input.diagnostic ?? new DetailExecutionDiagnostic(input.traceId ?? "");
  const maxBytes = input.maxBytes ?? MAX_QUERY_BYTES;
  const timeoutMs = Math.floor(input.timeoutMs ?? MAX_QUERY_MS);

  function fail(
    stage: DetailExecutionStage,
    cause: DetailExecutionCause,
    extras?: Parameters<DetailExecutionDiagnostic["captureFirst"]>[2]
  ): MysqlPublishedDetailResult {
    const record = ctx.captureFirst(stage, cause, extras);
    ctx.close();
    return emitDiagnostics && record ? { ok: false, detailExecution: record } : { ok: false };
  }

  if (!Number.isSafeInteger(input.maxRows) || input.maxRows < 1) return fail("read", "row_limit");
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return fail("read", "deadline");
  if (input.leaseCurrent && !input.leaseCurrent()) return fail("view", "lease_revoked");
  if (input.signal?.aborted) return fail("connect", "interrupt");

  const deadline = Date.now() + timeoutMs;
  const remainingMs = (): number => Math.max(1, deadline - Date.now());
  ctx.beginStage("connect");
  if (input.beforeConnect) {
    // The initial recheck consumes the same budget as the dedicated session.
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, remainingMs());
    timer.unref?.();
    input.signal?.addEventListener("abort", abort, { once: true });
    try {
      const cancelled = new Promise<never>((_, reject) => {
        controller.signal.addEventListener("abort", () => reject(new MysqlSessionFailure(
          input.signal?.aborted ? "interrupt" : "deadline"
        )), { once: true });
      });
      const recheck = await Promise.race([cancelled, input.beforeConnect()]);
      if (!recheck.ok) return fail(recheck.stage, recheck.cause, { configReason: recheck.configReason });
    } catch (err) {
      return fail("connect", err instanceof MysqlSessionFailure ? err.failureCause : "unknown");
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", abort);
    }
  }
  if (Date.now() >= deadline) return fail("connect", "deadline");
  if (input.leaseCurrent && !input.leaseCurrent()) return fail("view", "lease_revoked");
  if (input.signal?.aborted) return fail("connect", "interrupt");

  const factory = input.connection.createConnectionImpl ?? createConnection;
  let connection: MysqlConnectionLike;
  try {
    input.onConnectionAttempt?.();
    connection = factory({
      host: input.connection.host,
      port: input.connection.port,
      user: input.connection.user,
      password: input.connection.password,
      database: input.connection.database,
      connectTimeout: remainingMs(),
      multipleStatements: false,
      rowsAsArray: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
      dateStrings: true,
      decimalNumbers: false,
      jsonStrings: true,
      ...(input.connection.charset ? { charset: input.connection.charset } : {}),
      ...(input.connection.timezone ? { timezone: input.connection.timezone } : {}),
      ...(input.connection.ssl ? {
        ssl: {
          ...(input.connection.ssl.ca ? { ca: input.connection.ssl.ca } : {}),
          ...(input.connection.ssl.cert ? { cert: input.connection.ssl.cert } : {}),
          ...(input.connection.ssl.key ? { key: input.connection.ssl.key } : {}),
          ...(input.connection.ssl.minVersion ? { minVersion: input.connection.ssl.minVersion } : {}),
          ...(input.connection.ssl.maxVersion ? { maxVersion: input.connection.ssl.maxVersion } : {}),
          rejectUnauthorized: true,
          verifyIdentity: true
        }
      } : {})
    }) as unknown as MysqlConnectionLike;
  } catch {
    return fail("connect", "driver_error");
  }

  type ActiveOperation = { reject: (failure: MysqlSessionFailure) => void };
  let activeOperation: ActiveOperation | null = null;
  let deadlineReject: ((failure: MysqlSessionFailure) => void) | null = null;
  let directDispatched = false;
  let closed = false;
  let connectionDestroyed = false;
  const destroyConnection = (): void => {
    if (connectionDestroyed) return;
    connectionDestroyed = true;
    try { connection.destroy(); } catch { /* already gone */ }
  };
  let timedOut = false;
  let aborted = false;
  let transportFault = false;

  const rejectActive = (failure: MysqlSessionFailure): void => {
    if (closed) return;
    activeOperation?.reject(failure);
  };
  const onAbort = (): void => {
    aborted = true;
    rejectActive(new MysqlSessionFailure("interrupt"));
    deadlineReject?.(new MysqlSessionFailure("interrupt"));
    destroyConnection();
  };
  const connectPromise = new Promise<void>((resolve, reject) => {
    let connectSettled = false;
    deadlineReject = (failure) => {
      if (connectSettled) return;
      connectSettled = true;
      reject(failure);
    };
    connection.once("connect", () => {
      if (connectSettled) return;
      connectSettled = true;
      deadlineReject = null;
      resolve();
    });
    connection.on("error", () => {
      transportFault = true;
      if (!connectSettled) {
        connectSettled = true;
        deadlineReject = null;
        reject(new MysqlSessionFailure("driver_error"));
        return;
      }
      rejectActive(new MysqlSessionFailure("interrupt"));
    });
    connection.on("end", () => {
      transportFault = true;
      if (!connectSettled) {
        connectSettled = true;
        deadlineReject = null;
        reject(new MysqlSessionFailure("interrupt"));
        return;
      }
      rejectActive(new MysqlSessionFailure("interrupt"));
    });
  });

  // A synchronous factory may already have triggered cancellation. Register
  // handshake rejection and the error sink before destroying that connection.
  if (input.signal) {
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener("abort", onAbort, { once: true });
  }

  const timer = setTimeout(() => {
    if (closed) return;
    timedOut = true;
    const failure = new MysqlSessionFailure("deadline");
    rejectActive(failure);
    deadlineReject?.(failure);
    destroyConnection();
  }, remainingMs());
  timer.unref?.();

  function executeCommand(
    start: () => MysqlCommandLike,
    options: { maxRows: number; maxBytes: number }
  ): Promise<ExecuteOutcome> {
    return new Promise<ExecuteOutcome>((resolve, reject) => {
      let settled = false;
      let fields: MysqlResultField[] = [];
      const rows: unknown[][] = [];
      let bytes = 0;
      const operation: ActiveOperation = {
        reject: (failure) => {
          if (settled) return;
          settled = true;
          if (activeOperation === operation) activeOperation = null;
          reject(failure);
        }
      };
      activeOperation = operation;
      const settleError = (err: unknown): void => {
        operation.reject(classifyCommandError(err));
      };
      if (timedOut) {
        settleError(new MysqlSessionFailure("deadline"));
        return;
      }
      if (aborted) {
        settleError(new MysqlSessionFailure("interrupt"));
        return;
      }
      let command: MysqlCommandLike;
      try {
        command = start();
      } catch (err) {
        settleError(err);
        return;
      }
      command.on("fields", (fieldList: unknown) => {
        if (settled) return;
        fields = Array.isArray(fieldList) ? fieldList.map(mapField) : [];
      });
      command.on("result", (row: unknown) => {
        if (settled) return;
        if (!Array.isArray(row)) {
          settleError(new MysqlSessionFailure("type_error"));
          return;
        }
        if (rows.length >= options.maxRows) {
          settleError(new MysqlSessionFailure("row_limit"));
          return;
        }
        if (fields.length > 0 && row.length !== fields.length) {
          settleError(new MysqlSessionFailure("column_mismatch"));
          return;
        }
        if (!row.every(isSqlValue)) {
          settleError(new MysqlSessionFailure("type_error"));
          return;
        }
        bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
        if (bytes > options.maxBytes) {
          settleError(new MysqlSessionFailure("byte_limit"));
          return;
        }
        rows.push(row);
      });
      command.on("error", (err: unknown) => {
        settleError(err);
      });
      command.on("end", () => {
        if (settled) return;
        settled = true;
        if (activeOperation === operation) activeOperation = null;
        resolve({ rows, fields });
      });
    });
  }

  function executePrepared(
    sql: string,
    values: ReadonlyArray<string | number | boolean>,
    options: { maxRows: number; maxBytes: number }
  ): Promise<ExecuteOutcome> {
    return executeCommand(
      () => connection.execute({
        sql,
        values: [...values],
        rowsAsArray: true,
        timeout: remainingMs()
      }),
      options
    );
  }

  function prepareStatement(sql: string): Promise<MysqlPreparedStatementLike> {
    return new Promise<MysqlPreparedStatementLike>((resolve, reject) => {
      let settled = false;
      const operation: ActiveOperation = {
        reject: (failure) => {
          if (settled) return;
          settled = true;
          if (activeOperation === operation) activeOperation = null;
          reject(failure);
        }
      };
      activeOperation = operation;
      if (timedOut) {
        operation.reject(new MysqlSessionFailure("deadline"));
        return;
      }
      if (aborted) {
        operation.reject(new MysqlSessionFailure("interrupt"));
        return;
      }
      try {
        connection.prepare(sql, (err, statement) => {
          if (settled) return;
          if (err) {
            operation.reject(classifyCommandError(err));
            return;
          }
          if (!statement || typeof statement.execute !== "function") {
            operation.reject(new MysqlSessionFailure("driver_error"));
            return;
          }
          settled = true;
          if (activeOperation === operation) activeOperation = null;
          resolve(statement);
        });
      } catch (err) {
        operation.reject(classifyCommandError(err));
      }
    });
  }

  // Only one command or recheck is outstanding on this request's session.
  async function awaitBounded<T>(start: () => Promise<T>): Promise<T> {
    const cancelled = new Promise<never>((_, reject) => { activeOperation = { reject }; });
    try {
      return await Promise.race([cancelled, start()]);
    } finally {
      activeOperation = null;
    }
  }

  try {
    // Handshake
    try {
      await connectPromise;
    } catch (err) {
      const cause = err instanceof MysqlSessionFailure ? err.failureCause : "driver_error";
      return fail("connect", cause);
    }
    if (input.connection.ssl) {
      // mysql2 skips hostname/IP identity checking when the target is an IP
      // literal; always verify the peer certificate against the trusted host.
      try {
        const stream = (connection as unknown as {
          stream?: { getPeerCertificate?: (detailed?: boolean) => unknown };
        }).stream;
        const cert = typeof stream?.getPeerCertificate === "function"
          ? stream.getPeerCertificate(true)
          : null;
        if (!cert || typeof cert !== "object" || Object.keys(cert as object).length === 0
          || checkServerIdentity(input.connection.host, cert as Parameters<typeof checkServerIdentity>[1]) !== undefined) {
          return fail("config", "unsupported_option", { configReason: "tls_identity", unsupportedOptionKey: "tls" });
        }
      } catch {
        return fail("config", "unsupported_option", { configReason: "tls_identity", unsupportedOptionKey: "tls" });
      }
    }

    // Read-only identity/session metadata probe.
    let probeOutcome: ExecuteOutcome;
    try {
      probeOutcome = await executePrepared(SESSION_PROBE_SQL, [], { maxRows: 1, maxBytes: 64 * 1024 });
    } catch (err) {
      const cause = err instanceof MysqlSessionFailure ? err.failureCause : "driver_error";
      return fail("connect", cause);
    }
    const probeRow = probeOutcome.rows[0];
    const probeVerified = probeRow
      ? verifyMysqlSessionProbe(probeRow, input.table.database, {
          ...(input.connection.charset ? { charset: input.connection.charset } : {}),
          ...(input.connection.timezone ? { timezone: input.connection.timezone } : {})
        })
      : { ok: false as const, reason: "session_invalid" as const };
    if (!probeVerified.ok) {
      return fail("config", "unsupported_option", {
        configReason: probeVerified.reason,
        unsupportedOptionKey: probeVerified.optionKey
      });
    }

    // Prove native prepared-statement parameter binding in this same session.
    try {
      const paramOutcome = await executePrepared(PARAM_PROBE_SQL, ["lucy-param-probe"], { maxRows: 1, maxBytes: 64 * 1024 });
      const paramRow = paramOutcome.rows[0];
      if (!paramRow || paramRow[0] !== "lucy-param-probe" || paramOutcome.fields.length !== 1) {
        return fail("config", "unsupported_option", { configReason: "parameter_binding" });
      }
    } catch (err) {
      if (err instanceof MysqlSessionFailure && (err.failureCause === "deadline" || err.failureCause === "interrupt")) {
        return fail("connect", err.failureCause);
      }
      return fail("config", "unsupported_option", { configReason: "parameter_binding" });
    }

    // Verify the actual target table matches the published structure.
    let metadataOutcome: ExecuteOutcome;
    try {
      metadataOutcome = await executePrepared(
        TABLE_COLUMNS_SQL,
        [input.table.database, input.table.table],
        { maxRows: 4096, maxBytes: 1024 * 1024 }
      );
    } catch (err) {
      const cause = err instanceof MysqlSessionFailure ? err.failureCause : "driver_error";
      return fail("connect", cause);
    }
    const columnsVerified = verifyMysqlTableColumns({
      publishedColumns: input.publishedColumns,
      metadataRows: metadataOutcome.rows,
      serverVersion: probeVerified.probe
    });
    if (!columnsVerified.ok) return fail("config", "config_drift", { configReason: columnsVerified.reason });

    // Prepare the business statement explicitly. mysql2's connection.execute
    // queues Execute behind Prepare in one driver call, which would leave no
    // point to recheck authorization after preparation and before dispatch.
    ctx.beginStage("read");
    let statement: MysqlPreparedStatementLike;
    try {
      statement = await prepareStatement(input.sql);
    } catch (err) {
      const failure = err instanceof MysqlSessionFailure ? err : classifyCommandError(err);
      return fail("read", failure.failureCause);
    }

    if (aborted || transportFault || input.signal?.aborted) return fail("connect", "interrupt");
    if (timedOut || Date.now() >= deadline) return fail("read", "deadline");
    if (input.beforeDispatch) {
      let recheck: MysqlDispatchRecheck;
      try {
        recheck = await awaitBounded(input.beforeDispatch);
      } catch (err) {
        if (err instanceof MysqlSessionFailure) {
          if (err.failureCause === "deadline") return fail("read", "deadline");
          if (err.failureCause === "interrupt") return fail("connect", "interrupt");
        }
        throw err;
      }
      if (!recheck.ok) return fail(recheck.stage, recheck.cause, { configReason: recheck.configReason });
    }
    if (input.leaseCurrent && !input.leaseCurrent()) return fail("view", "lease_revoked");
    if (aborted || transportFault || input.signal?.aborted) return fail("connect", "interrupt");
    if (timedOut || Date.now() >= deadline) return fail("read", "deadline");

    // Final dispatch: no async gap between these synchronous checks and the
    // prepared statement's parameterized execute (first outbound write).
    ctx.markDirect("sent");
    directDispatched = true;
    let dataOutcome: ExecuteOutcome;
    try {
      dataOutcome = await executeCommand(
        () => statement.execute([...input.values]),
        { maxRows: input.maxRows, maxBytes }
      );
    } catch (err) {
      const failure = err instanceof MysqlSessionFailure ? err : classifyCommandError(err);
      if (failure.failureCause === "deadline" || failure.failureCause === "interrupt" || transportFault) {
        ctx.markDirect("unconfirmed");
      }
      const cause: DetailExecutionCause = failure.failureCause === "interrupt" && transportFault ? "interrupt" : failure.failureCause;
      return fail("read", cause);
    }
    if (dataOutcome.fields.length !== input.projection.length) {
      return fail("shape", "column_mismatch", {
        expectedColumns: input.projection.length,
        actualColumns: dataOutcome.fields.length
      });
    }
    const fieldsVerified = verifyMysqlResultFields({
      fields: dataOutcome.fields,
      projection: input.projection,
      publishedColumns: input.publishedColumns
    });
    if (!fieldsVerified.ok) {
      if (fieldsVerified.reason === "column_mismatch") {
        return fail("shape", "column_mismatch", {
          expectedColumns: input.projection.length,
          actualColumns: dataOutcome.fields.length
        });
      }
      return fail("shape", "type_error", {
        expectedColumns: input.projection.length,
        actualColumns: dataOutcome.fields.length
      });
    }
    const rows: MysqlSqlValue[][] = dataOutcome.rows.map((row) => row as MysqlSqlValue[]);
    if (ownsDiagnostic) ctx.close();
    return { ok: true, rows, fields: dataOutcome.fields };
  } catch {
    if (directDispatched) ctx.markDirect("unconfirmed");
    return fail(directDispatched ? "read" : "connect", timedOut ? "deadline" : aborted ? "interrupt" : "unknown");
  } finally {
    closed = true;
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onAbort);
    destroyConnection();
    if (ownsDiagnostic && ctx.record !== null) {
      // failure was captured; successful paths already closed explicitly.
      ctx.close();
    }
  }
}
