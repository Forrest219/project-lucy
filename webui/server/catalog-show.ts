import { readFile } from "node:fs/promises";
import path from "node:path";
import { createConnection, type ConnectionOptions } from "mysql2";
import { parse } from "yaml";
import { CATALOG_SCAN_TIMEOUT_MS, externalCatalogName } from "./catalog-database";
import { safeReadSecretPasswordBytesIfExists } from "./fs-safe";
import type { SqlResult } from "./ktx";

/** Callback connection keeps a destroyable handle even while authentication is pending. */
export type CatalogShowConnection = {
  connect(callback: (error: Error | null) => void): void;
  query(
    options: { sql: string; timeout: number; rowsAsArray: true },
    callback: (error: Error | null, rows?: unknown, fields?: Array<{ name: string }>) => void
  ): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  destroy(): void;
};

export type DriverDeps = {
  createConnectionImpl?: (options: ConnectionOptions) => CatalogShowConnection;
};

/** REQ-0173 T05 — absolute budget of one external catalog probe (config read, connect, all statements, cleanup). */
export const EXTERNAL_CATALOG_PROBE_BUDGET_MS = 120_000;

/** A probe stage ran past the absolute monotonic budget. Public-message only. */
export class CatalogProbeTimeoutError extends Error {
  constructor(message = "Catalog connection/query timed out") {
    super(message);
    this.name = "CatalogProbeTimeoutError";
  }
}

export type ExternalProbeClock = {
  /** Monotonic milliseconds still available (clamped at 0). Drives every stage check. */
  now(): number;
  remaining(): number;
  expired(): boolean;
  /** Throw {@link CatalogProbeTimeoutError} when the budget is already consumed. */
  check(): void;
  /** Fires once when the absolute timer runs; immediate when already expired. Returns unsubscribe. */
  onExpire(listener: () => void): () => void;
  /**
   * Race one stage's promise with the absolute deadline. When the stage's own
   * callback arrives, the deadline is checked immediately — even if the
   * scheduled timer callback has not been processed yet — and a late success
   * becomes a timeout.
   */
  bound<T>(work: Promise<T>): Promise<T>;
  /** Stop the absolute timer and drop listeners; idempotent. */
  dispose(): void;
};

/**
 * REQ-0173 T05 — one monotonic absolute deadline shared by every stage of one
 * external catalog probe: connection/config reads, handshake, all statements
 * and cleanup. The scheduled timer is a ceiling, not the only check: stages
 * validate the clock again when their own callbacks arrive.
 */
export function createExternalProbeClock(
  budgetMs: number = EXTERNAL_CATALOG_PROBE_BUDGET_MS,
  monotonicNow: () => number = () => performance.now()
): ExternalProbeClock {
  const startedAt = monotonicNow();
  const listeners = new Set<() => void>();
  let fired = false;
  const remaining = (): number => Math.max(0, Math.floor(budgetMs - (monotonicNow() - startedAt)));
  const clock: ExternalProbeClock = {
    now: () => monotonicNow(),
    remaining,
    expired: () => fired || remaining() <= 0,
    check(): void {
      if (clock.expired()) throw new CatalogProbeTimeoutError();
    },
    onExpire(listener) {
      if (clock.expired()) {
        listener();
        return () => undefined;
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    bound<T>(work: Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        let settled = false;
        let unsubscribe: () => void = () => undefined;
        const timeout = () => {
          if (settled) return;
          settled = true;
          unsubscribe();
          reject(new CatalogProbeTimeoutError());
        };
        unsubscribe = clock.onExpire(timeout);
        work.then(
          (value) => {
            if (settled) return;
            settled = true;
            unsubscribe();
            try {
              clock.check();
              resolve(value);
            } catch (error) {
              reject(error);
            }
          },
          (error) => {
            if (settled) return;
            settled = true;
            unsubscribe();
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        );
      });
    },
    dispose(): void {
      clearTimeout(timer);
      listeners.clear();
    }
  };
  const timer = setTimeout(() => {
    fired = true;
    for (const listener of [...listeners]) listener();
    listeners.clear();
  }, budgetMs);
  timer.unref?.();
  return clock;
}

const DEADLINE_MS = CATALOG_SCAN_TIMEOUT_MS;
const IDENT = "`(?:``|[^`\\0\\r\\n])+`";
export const CATALOG_SHOW_STATEMENT = new RegExp(
  `^(?:SHOW (?:DATABASES FROM ${IDENT}|TABLES FROM ${IDENT}\\.${IDENT}|COLUMNS FROM ${IDENT}\\.${IDENT}\\.${IDENT}|CREATE TABLE ${IDENT}\\.${IDENT}\\.${IDENT})` +
    `|(?:DESC|DESCRIBE) ${IDENT}\\.${IDENT}\\.${IDENT})$`
);

const PUBLIC_MESSAGES = new Set([
  "Unsupported catalog statement",
  "Invalid catalog connection configuration",
  "Catalog connection configuration changed",
  "Invalid catalog port",
  "Catalog password must use a file reference",
  "Catalog password file is missing",
  "Catalog connection/query timed out"
]);

export type DirectConnectionConfig = {
  host: string;
  port: number;
  user: string;
  password: string;
  /** Connection options the direct driver does not carry (TLS, sockets, URLs). */
  unsupportedOptions: string[];
};

const UNSUPPORTED_DIRECT_OPTIONS = ["ssl", "tls", "ssl_mode", "sslmode", "socket", "socket_path", "url", "dsn"];

/**
 * Read host, port, user and password file of one `ktx.yaml` connection for the direct MySQL channel.
 * Errors are the public messages in `PUBLIC_MESSAGES`; the password never appears in them.
 *
 * REQ-0173 T05 cross-generation guard: endpoint and auth ALWAYS come from this
 * single authoritative YAML read — newer credentials are never mixed with an
 * older host. `expected` carries the metadata the caller resolved earlier in
 * the same probe (host/port/database and the external catalog identity derived
 * from it); any drift against the current snapshot throws the bounded public
 * `"Catalog connection configuration changed"` before anything connects.
 */
export async function readDirectConnectionConfig(
  projectRoot: string,
  connectionId: string,
  expected?: { host?: string; port?: string | number; database?: string; externalCatalogName?: string | null }
): Promise<DirectConnectionConfig> {
  const config = parse(await readFile(path.join(projectRoot, "ktx.yaml"), "utf8")) as {
    connections?: Record<string, { host?: unknown; port?: unknown; username?: unknown; password?: unknown; database?: unknown }>;
  };
  const conn = config?.connections?.[connectionId];
  if (!conn || typeof conn.host !== "string" || !conn.host.trim() || typeof conn.username !== "string" || !conn.username.trim()) {
    throw new Error("Invalid catalog connection configuration");
  }
  const port = Number(conn.port ?? 3306);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid catalog port");
  const currentDatabase = typeof conn.database === "string" ? conn.database : "";
  // Only compare what the earlier snapshot actually knew; unknown fields skip.
  if (expected && (
    (typeof expected.host === "string" && expected.host !== conn.host) ||
    (expected.port !== undefined && Number(expected.port) !== port) ||
    (typeof expected.database === "string" && expected.database !== currentDatabase) ||
    (expected.externalCatalogName !== undefined && expected.externalCatalogName !== externalCatalogName(currentDatabase))
  )) {
    throw new Error("Catalog connection configuration changed");
  }
  if (typeof conn.password !== "string" || !conn.password.startsWith("file:")) {
    throw new Error("Catalog password must use a file reference");
  }
  const ref = conn.password.slice("file:".length);
  const relative = path.isAbsolute(ref) ? path.relative(path.resolve(projectRoot), ref) : ref;
  const bytes = await safeReadSecretPasswordBytesIfExists(projectRoot, relative.replaceAll(path.sep, "/"));
  if (bytes === null) throw new Error("Catalog password file is missing");
  return {
    host: conn.host,
    port,
    user: conn.username,
    password: bytes.toString("utf8"),
    unsupportedOptions: UNSUPPORTED_DIRECT_OPTIONS.filter((key) => (conn as Record<string, unknown>)[key] !== undefined)
  };
}

export function safeMessage(error: unknown, password: string): string {
  const text = error instanceof Error ? error.message : "读取表结构失败。";
  if (!password) return PUBLIC_MESSAGES.has(text) ? text : "读取表结构失败。";
  return text.split(password).join("[REDACTED]");
}

/**
 * Read only the generated catalog metadata statements: `SHOW DATABASES`, `SHOW TABLES`, and the
 * three-part column probes `DESC`, `SHOW COLUMNS`, `DESCRIBE`. No KTX, default database, or
 * multi-statements.
 */
export async function runCatalogShow(
  projectRoot: string,
  connectionId: string,
  sql: string,
  options: { maxRows?: number; timeoutMs?: number } = {},
  deps: DriverDeps = {}
): Promise<SqlResult> {
  const started = Date.now();
  const monotonicStart = performance.now();
  const totalTimeout = options.timeoutMs ?? DEADLINE_MS;
  const remaining = (): number => {
    const left = Math.floor(totalTimeout - (performance.now() - monotonicStart));
    if (left <= 0) throw new Error("Catalog connection/query timed out");
    return left;
  };
  let password = "";
  let connection: CatalogShowConnection | undefined;
  const base = { command: "mysql SHOW", args: [] as string[], stdout: "" };
  try {
    if (!CATALOG_SHOW_STATEMENT.test(sql)) throw new Error("Unsupported catalog statement");
    const direct = await readDirectConnectionConfig(projectRoot, connectionId);
    const { port } = direct;
    password = direct.password;
    const conn = { host: direct.host, username: direct.user };
    const factory = deps.createConnectionImpl ?? ((params: ConnectionOptions) => createConnection(params) as unknown as CatalogShowConnection);
    connection = factory({
      host: conn.host,
      port,
      user: conn.username,
      password,
      connectTimeout: remaining(),
      multipleStatements: false,
      rowsAsArray: true
    });

    const deadline = <T>(start: (done: (error: Error | null, value?: T) => void) => void): Promise<T> => new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => finish(new Error("Catalog connection/query timed out")), remaining());
      const finish = (error: Error | null, value?: T) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(value as T);
      };
      connection?.on("error", (error) => finish(error));
      try {
        start(finish);
      } catch (error) {
        finish(error instanceof Error ? error : new Error("Catalog query failed"));
      }
    });

    await deadline<void>((done) => connection!.connect((error) => done(error)));
    const answer = await deadline<{ rows: unknown[][]; headers: string[] }>((done) => {
      connection!.query({ sql, timeout: remaining(), rowsAsArray: true }, (error, rows, fields) => {
        if (error) return done(error);
        if (!Array.isArray(rows) || rows.some((row) => !Array.isArray(row))) return done(new Error("Invalid catalog rows"));
        done(null, { rows: rows as unknown[][], headers: (fields ?? []).map((field) => field.name) });
      });
    });
    const maxRows = options.maxRows ?? 10_000;
    if (answer.rows.length >= maxRows) {
      throw new Error("读取结果超过一次可读取的上限。");
    }
    return {
      ...base,
      ok: true,
      exitCode: 0,
      stderr: "",
      latencyMs: Date.now() - started,
      json: { headers: answer.headers, rows: answer.rows }
    };
  } catch (error) {
    return {
      ...base,
      ok: false,
      exitCode: 1,
      stderr: safeMessage(error, password),
      latencyMs: Date.now() - started,
      json: null
    };
  } finally {
    try {
      connection?.destroy();
    } catch {
      // A driver error here can contain the password. Drop it.
    }
  }
}

/**
 * REQ-0173 T05 — one external catalog probe over one direct connection.
 *
 * A single already authorized readonly connection carries `SHOW DATABASES`
 * and every `SHOW TABLES` of one live-schemas refresh, replacing the previous
 * connection-per-statement behavior. The absolute budget (default
 * {@link EXTERNAL_CATALOG_PROBE_BUDGET_MS}) starts before the connection
 * configuration is read; each statement keeps the per-scan cap
 * (`CATALOG_SCAN_TIMEOUT_MS`) clamped to the monotonic remaining budget. A
 * deadline terminates the connection, execution failures terminate the probe,
 * late driver callbacks are discarded, and the connection is destroyed exactly
 * once via {@link ExternalCatalogSession.close}. Local grammar refusals never
 * touch the driver and leave the session usable.
 *
 * Sessions never publish results: caching, generation checks and failure
 * classification stay with the caller. Same statement grammar, connection
 * options and password-safe messages as {@link runCatalogShow}; no pools, no
 * multi-statements.
 */
export type ExternalCatalogSession = {
  /**
   * Run one validated catalog SHOW statement on the probe connection. Never
   * throws: failures come back as an `ok: false` result whose stderr is
   * already password-safe. After an execution failure the connection is
   * terminated and later runs fail with the recorded reason.
   */
  run(sql: string, options?: { maxRows?: number; timeoutMs?: number }): Promise<SqlResult>;
  /** Milliseconds left of the absolute probe budget (monotonic clock). */
  remainingMs(): number;
  /** Destroy the connection exactly once; late driver callbacks are dropped. */
  close(): void;
};

export type OpenExternalCatalogSessionOptions = {
  budgetMs?: number;
  perStatementTimeoutMs?: number;
  /** Shared absolute deadline; the caller owns its disposal. */
  clock?: ExternalProbeClock;
  monotonicNow?: () => number;
  /** Metadata the caller resolved earlier in this probe; compared for drift, never merged into the handshake. */
  expected?: { host?: string; port?: string | number; database?: string; externalCatalogName?: string | null };
  /** Test seam for a stalled/late direct configuration read. */
  readConfigImpl?: typeof readDirectConnectionConfig;
};

/**
 * Open the probe session for one external catalog connection. When the caller
 * already started a probe clock (live-schemas starts it before reading the
 * connection list), that clock is shared so the absolute budget covers the
 * whole discovery; otherwise a clock starts here, before the direct config
 * read. Every stage is raced with the clock: a config read that never settles
 * still fails at the deadline, a callback arriving late is checked against the
 * deadline, and no driver is created after expiration. Connect errors surface
 * from the first `run` (like `runCatalogShow`); only configuration errors
 * throw, with the closed public vocabulary.
 */
export async function openExternalCatalogSession(
  projectRoot: string,
  connectionId: string,
  options: OpenExternalCatalogSessionOptions = {},
  deps: DriverDeps = {}
): Promise<ExternalCatalogSession> {
  const perStatementCap = options.perStatementTimeoutMs ?? CATALOG_SCAN_TIMEOUT_MS;
  const clock = options.clock ?? createExternalProbeClock(options.budgetMs ?? EXTERNAL_CATALOG_PROBE_BUDGET_MS, options.monotonicNow);
  const ownsClock = options.clock === undefined;
  const openError = (error: unknown, password: string): Error => {
    if (ownsClock) clock.dispose();
    return new Error(safeMessage(error, password));
  };
  // Configuration errors only carry the closed public messages list; password is unknown here.
  // The config read is bound to the absolute budget even if its promise never settles.
  const readConfig = options.readConfigImpl ?? readDirectConnectionConfig;
  let direct: DirectConnectionConfig;
  try {
    direct = await clock.bound(readConfig(projectRoot, connectionId, options.expected));
  } catch (error) {
    throw openError(error, "");
  }
  const { password } = direct;
  let connection: CatalogShowConnection;
  try {
    clock.check(); // never create the driver once the absolute budget is gone
    connection = (deps.createConnectionImpl ??
      ((params: ConnectionOptions) => createConnection(params) as unknown as CatalogShowConnection))({
      host: direct.host,
      port: direct.port,
      user: direct.user,
      password,
      connectTimeout: Math.max(1, Math.min(perStatementCap, clock.remaining())),
      multipleStatements: false,
      rowsAsArray: true
    });
  } catch (error) {
    throw openError(error, password);
  }

  let destroyed = false;
  let terminalMessage = "Catalog connection/query timed out";
  let failInFlight: ((error: Error) => void) | null = null;
  connection.on("error", (error) => failInFlight?.(error));

  let unsubscribeExpire: () => void = () => undefined;
  const destroyOnce = (reason?: string): void => {
    if (destroyed) return;
    destroyed = true;
    if (reason) terminalMessage = reason;
    unsubscribeExpire();
    if (ownsClock) clock.dispose();
    try {
      connection.destroy();
    } catch {
      // A driver error here can contain the password. Drop it.
    }
  };

  // The absolute deadline terminates the connection even while a statement hangs.
  unsubscribeExpire = clock.onExpire(() => {
    failInFlight?.(new CatalogProbeTimeoutError());
    destroyOnce();
  });

  // One wait at a time; `settled` drops late driver callbacks after a deadline.
  // Callbacks are checked against the absolute clock AND the stage allowance at
  // arrival, even when the scheduled stage timer has not been processed yet.
  const bounded = <T>(timeoutMs: number, start: (done: (error: Error | null, value?: T) => void) => void): Promise<T> =>
    new Promise((resolve, reject) => {
      let settled = false;
      const stageStart = clock.now();
      const finish = (error: Error | null, value?: T): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        failInFlight = null;
        if (!error && clock.expired()) error = new CatalogProbeTimeoutError();
        if (!error && clock.now() - stageStart >= timeoutMs) error = new CatalogProbeTimeoutError();
        if (error) reject(error);
        else resolve(value as T);
      };
      const timer = setTimeout(() => finish(new CatalogProbeTimeoutError()), timeoutMs);
      timer.unref?.();
      failInFlight = (error) => finish(error);
      try {
        start(finish);
      } catch (error) {
        finish(error instanceof Error ? error : new Error("Catalog query failed"));
      }
    });

  let connected: Promise<void> | undefined;
  const base = { command: "mysql SHOW", args: [] as string[], stdout: "" };

  return {
    remainingMs: () => clock.remaining(),
    async run(sql, runOptions = {}) {
      const started = Date.now();
      const settledResult = (ok: boolean, stderr: string, json: SqlResult["json"]): SqlResult => ({
        ...base,
        ok,
        exitCode: ok ? 0 : 1,
        stderr,
        latencyMs: Date.now() - started,
        json
      });
      // Grammar refusal is local: the driver is never touched and the session stays usable.
      if (!CATALOG_SHOW_STATEMENT.test(sql)) {
        return settledResult(false, "Unsupported catalog statement", null);
      }
      try {
        if (destroyed) throw new Error(terminalMessage);
        // Per-stage allowance is the smaller of the scan cap and the remaining absolute budget.
        const allowance = (): number => {
          const left = clock.remaining();
          if (left <= 0) throw new CatalogProbeTimeoutError();
          return Math.max(1, Math.min(runOptions.timeoutMs ?? perStatementCap, perStatementCap, left));
        };
        connected ??= bounded<void>(allowance(), (done) => connection.connect((error) => done(error)));
        await connected;
        // Recompute after the handshake: the query gets no more than what the absolute budget leaves.
        const queryTimeoutMs = allowance();
        const answer = await bounded<{ rows: unknown[][]; headers: string[] }>(queryTimeoutMs, (done) => {
          connection.query({ sql, timeout: queryTimeoutMs, rowsAsArray: true }, (error, rows, fields) => {
            if (error) return done(error);
            if (!Array.isArray(rows) || rows.some((row) => !Array.isArray(row))) return done(new Error("Invalid catalog rows"));
            done(null, { rows: rows as unknown[][], headers: (fields ?? []).map((field) => field.name) });
          });
        });
        const maxRows = runOptions.maxRows ?? 10_000;
        if (answer.rows.length >= maxRows) throw new Error("读取结果超过一次可读取的上限。");
        return settledResult(true, "", { headers: answer.headers, rows: answer.rows });
      } catch (error) {
        // An execution failure leaves the connection in an unknown state: the
        // probe is over and the connection is terminated exactly once.
        const message = safeMessage(error, password);
        destroyOnce(message);
        return settledResult(false, message, null);
      }
    },
    close() {
      destroyOnce();
    }
  };
}
