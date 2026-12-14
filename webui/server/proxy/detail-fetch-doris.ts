import { createConnection } from "mysql2";
import { readDirectConnectionConfig } from "../catalog-show.js";
import { quoteMysqlIdent } from "../catalog-database.js";
import {
  DetailExecutionDiagnostic,
  causeFromConfigError,
  type DetailExecutionRecord
} from "./detail-execution-diagnostics.js";

type SqlValue = string | number | boolean | null;

export type DorisReadFailure = {
  truncated: true;
  detailExecution?: DetailExecutionRecord;
};

export type DorisReadResult =
  | { rows: SqlValue[][] }
  | DorisReadFailure
  | {
      tooWide: true;
      singleRowTooWide: boolean;
      fitRows: number;
      detailExecution?: DetailExecutionRecord;
    };

const MAX_QUERY_BYTES = 8 * 1024 * 1024;
const MAX_QUERY_MS = 12_000;

/** True when the error is a transport/fatal fault without a determined SQL reject. */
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
  ) {
    return true;
  }
  // Clear server SQL rejection (mysql2 asError sets errno + ER_* code; fatal unset).
  if (typeof e.errno === "number") return false;
  if (typeof e.code === "number") return false;
  if (codeStr.startsWith("ER_")) return false;
  if (e.fatal === false) return false;
  // Ambiguous — cannot claim a determined source-side SQL failure.
  return true;
}

/** Executes a bounded read produced by the server's approved detail planner. */
export async function readDorisDetailRows(
  projectRoot: string,
  connectionId: string,
  sql: string,
  maxRows: number,
  options?: {
    catalog?: string;
    expected?: {
      host?: string;
      port?: string | number;
      database?: string;
      externalCatalogName?: string | null;
    };
    leaseCurrent?: () => boolean;
    /** Existing request trace; diagnostics reuse it and never mint a new id. */
    traceId?: string;
    diagnostic?: DetailExecutionDiagnostic;
  }
): Promise<DorisReadResult> {
  const emitDiagnostics = Boolean(options?.diagnostic || options?.traceId);
  // Shared ctx is closed by the outermost adapter after post-read validation.
  // An owned ctx is sealed here so late driver callbacks cannot rewrite it.
  const ownsDiagnostic = !options?.diagnostic;
  const ctx = options?.diagnostic
    ?? new DetailExecutionDiagnostic(options?.traceId ?? "");

  function sealOwnedDiagnostic(): void {
    if (ownsDiagnostic) ctx.close();
  }

  function fail(
    stage: DetailExecutionRecord["stage"],
    cause: DetailExecutionRecord["cause"],
    extras?: { expectedColumns?: number; actualColumns?: number }
  ): DorisReadFailure {
    const detailExecution = ctx.captureFirst(stage, cause, extras);
    sealOwnedDiagnostic();
    if (emitDiagnostics && detailExecution) {
      return { truncated: true, detailExecution };
    }
    return { truncated: true };
  }

  if (options?.leaseCurrent && !options.leaseCurrent()) {
    return fail("view", "lease_revoked");
  }
  if (options?.catalog && !/^[A-Za-z_][A-Za-z0-9_$]*$/.test(options.catalog)) {
    return fail("catalog_switch", "unknown");
  }

  ctx.beginStage("config");
  let config: Awaited<ReturnType<typeof readDirectConnectionConfig>>;
  try {
    config = await readDirectConnectionConfig(projectRoot, connectionId, options?.expected);
  } catch (error) {
    return fail("config", causeFromConfigError(error));
  }
  if (config.unsupportedOptions.length) {
    return fail("config", "unsupported_option");
  }

  return new Promise((resolve) => {
    ctx.beginStage("connect");
    let activeStage: DetailExecutionRecord["stage"] = "connect";
    let handshakeDone = false;
    let directDispatched = false;
    let finished = false;

    const connection = createConnection({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      connectTimeout: MAX_QUERY_MS,
      multipleStatements: false,
      rowsAsArray: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
      dateStrings: true
    });

    const timeout = setTimeout(() => {
      if (finished) return;
      if (directDispatched) ctx.markDirect("unconfirmed");
      const stage: DetailExecutionRecord["stage"] =
        activeStage === "catalog_switch"
          ? "catalog_switch"
          : directDispatched || activeStage === "read"
            ? "read"
            : "connect";
      finish(fail(stage, "deadline"));
    }, MAX_QUERY_MS);

    function finish(result: DorisReadResult) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      // Absorb late driver emissions after the first terminal outcome.
      connection.on("error", () => {});
      connection.destroy();
      resolve(result);
    }

    function onConnectionTransportFault(_err?: unknown) {
      if (finished) return;
      if (!handshakeDone || activeStage === "connect") {
        finish(fail("connect", "driver_error"));
        return;
      }
      if (activeStage === "catalog_switch") {
        finish(fail("catalog_switch", "driver_error"));
        return;
      }
      if (directDispatched) {
        ctx.markDirect("unconfirmed");
        finish(fail("read", "interrupt"));
        return;
      }
      finish(fail("connect", "driver_error"));
    }

    // Connection-level transport faults. Stage attribution follows handshake/dispatch.
    connection.on("error", (err) => {
      onConnectionTransportFault(err);
    });

    // Proveable stream close after dispatch with no terminal query result.
    connection.on("end", () => {
      if (finished) return;
      if (directDispatched && activeStage === "read") {
        ctx.markDirect("unconfirmed");
        finish(fail("read", "interrupt"));
      }
    });

    const rows: SqlValue[][] = [];
    let bytes = 0;

    const execute = () => {
      if (options?.leaseCurrent && !options.leaseCurrent()) {
        finish(fail("view", "lease_revoked"));
        return;
      }
      activeStage = "read";
      ctx.beginStage("read");
      ctx.markDirect("sent");
      directDispatched = true;
      const request = connection.query({ sql, timeout: MAX_QUERY_MS, rowsAsArray: true });
      request.on("error", (err: unknown) => {
        if (finished) return;
        if (isTransportInterrupt(err)) {
          ctx.markDirect("unconfirmed");
          finish(fail("read", "interrupt"));
          return;
        }
        finish(fail("read", "driver_error"));
      });
      request.on("result", (row: unknown) => {
        if (finished) return;
        if (!Array.isArray(row)) {
          finish(fail("read", "type_error"));
          return;
        }
        if (rows.length >= maxRows) {
          finish(fail("read", "row_limit"));
          return;
        }
        if (!row.every((value) => value === null || ["string", "number", "boolean"].includes(typeof value))) {
          finish(fail("read", "type_error"));
          return;
        }
        bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
        if (bytes > MAX_QUERY_BYTES) {
          const detailExecution = ctx.captureFirst("read", "byte_limit");
          sealOwnedDiagnostic();
          finish({
            tooWide: true,
            singleRowTooWide: rows.length === 0,
            fitRows: rows.length,
            ...(emitDiagnostics && detailExecution ? { detailExecution } : {})
          });
          return;
        }
        rows.push(row);
      });
      request.on("end", () => {
        if (finished) return;
        // Success: only seal an owned diagnostic. A shared ctx stays open so the
        // adapter can still latch shape / view failures after the read returns.
        sealOwnedDiagnostic();
        finish({ rows });
      });
    };

    const runAfterHandshake = () => {
      if (finished) return;
      handshakeDone = true;
      if (options?.catalog) {
        activeStage = "catalog_switch";
        ctx.beginStage("catalog_switch");
        connection.query(`SWITCH ${quoteMysqlIdent(options.catalog)}`, (error) => {
          if (finished) return;
          if (error) {
            finish(fail("catalog_switch", "driver_error"));
            return;
          }
          execute();
        });
      } else {
        execute();
      }
    };

    // Stay in connect until the driver emits handshake completion.
    // Do not SWITCH / read while the TCP handshake is still in flight.
    connection.once("connect", () => {
      runAfterHandshake();
    });
  });
}
