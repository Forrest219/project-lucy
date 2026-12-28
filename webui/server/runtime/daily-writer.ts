// REQ-0327. The only sockets visible to Lucy are the unprivileged writer
// relays. A positive ingress check is advisory; each mutation needs a ticket.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createConnection, isIPv4 } from "node:net";
import path from "node:path";
import { types } from "node:util";
import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import readAllowlist from "./daily-read-allowlist.json";

type Route = "gateway" | "direct-http" | "direct-mcp" | "background";
type MigrationState = { active: boolean; manifest: string; lease: string };
type Writer = {
  root: string;
  route: Route;
  readOnly: boolean;
  migration?: MigrationState;
};
const context = new AsyncLocalStorage<Writer>();
const unavailable = { code: "DAILY_WRITE_UNAVAILABLE", message: "写入暂不可用，请先核对操作结果。" };
const readOnlyError = { code: "DAILY_READ_ONLY", message: "当前处于关闸只读准入，不允许持久写入。" };

class WriteUnavailable extends Error {
  readonly statusCode = 503;
  readonly code: string;
  constructor(code: string = unavailable.code, message: string = unavailable.message) {
    super(message);
    this.code = code;
  }
}

export function isDailyWriteUnavailable(error: unknown): boolean {
  return error instanceof WriteUnavailable;
}

function readOnlyUnavailable(): WriteUnavailable {
  return new WriteUnavailable(readOnlyError.code, readOnlyError.message);
}

export type DailyReadAllowlist = {
  methodPaths: Array<{ method: string; path: string }>;
  mcpMethods: string[];
};

export const DAILY_READ_ALLOWLIST = readAllowlist as DailyReadAllowlist;

function pathMatches(pattern: string, actual: string): boolean {
  return pattern.endsWith("*") ? actual.startsWith(pattern.slice(0, -1)) : pattern === actual;
}

function safeReadPath(path: string): boolean {
  if (!path.startsWith("/") || path.includes("?") || /%(?:2e|2f|5c)/i.test(path)) return false;
  const rest = path.slice(1);
  return rest === "" || rest.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

export function isDailyReadAllowlisted(method: string, path: string): boolean {
  if (!safeReadPath(path)) return false;
  const normalized = method === "HEAD" ? "GET" : method;
  return DAILY_READ_ALLOWLIST.methodPaths.some(
    (entry) => entry.method === normalized && pathMatches(entry.path, path)
  );
}

export function isDailyMcpReadMethod(method: string): boolean {
  return DAILY_READ_ALLOWLIST.mcpMethods.includes(method);
}

export function isDailyReadOnly(): boolean {
  return context.getStore()?.readOnly === true;
}

export function dailyWriterEnabled() {
  return process.env.LUCY_DAILY_WRITER_DIR !== undefined || process.env.LUCY_DAILY_GATEWAY_PEER !== undefined;
}

function writer(route: Route, request?: IncomingMessage): Writer {
  const root = process.env.LUCY_DAILY_WRITER_DIR;
  const gateway = process.env.LUCY_DAILY_GATEWAY_PEER;
  if (!root || !path.isAbsolute(root) || !gateway || !isIPv4(gateway) ||
      gateway === "0.0.0.0" || gateway === "127.0.0.1") throw new WriteUnavailable();
  // Only a dedicated, directly observed peer. Never trust Host, Forwarded
  // or application-supplied headers. A shared NAT cannot use this profile.
  if (request) {
    const peer = request.socket.remoteAddress?.replace(/^::ffff:/, "");
    if (!peer) throw new WriteUnavailable();
    if (peer === gateway) route = "gateway";
  }
  return { root, route, readOnly: false };
}

async function exchange({ root, route }: Writer, payload: object): Promise<string> {
  try {
    const socketPath = path.join(root, route + ".sock");
    const uid = process.geteuid?.();
    if (uid === undefined || await realpath(root) !== root) throw new WriteUnavailable();
    const dir = await lstat(root);
    const sock = await lstat(socketPath);
    if (!dir.isDirectory() || (dir.uid !== 0 && dir.uid !== uid) || (dir.mode & 0o022) ||
        !sock.isSocket() || sock.uid !== uid || (sock.mode & 0o777) !== 0o600 ||
        sock.nlink !== 1 || Buffer.byteLength(socketPath) > 103) throw new WriteUnavailable();
    // The server closes after one canonical ASCII JSON frame. Never retry,
    // log the response, or return the ticket to an HTTP caller.
    return await new Promise<string>((resolve, reject) => {
      const socket = createConnection(socketPath);
      let frame = "";
      const fail = () => { socket.destroy(); reject(new WriteUnavailable()); };
      const timer = setTimeout(fail, 2000);
      socket.once("connect", () => socket.write(JSON.stringify(payload) + "\n"));
      socket.on("data", (chunk: Buffer) => {
        frame += chunk.toString("utf8");
        if (frame.length > 1024) fail();
      });
      socket.once("error", fail);
      socket.once("end", () => resolve(frame));
      socket.once("close", () => { clearTimeout(timer); reject(new WriteUnavailable()); });
    });
  } catch {
    throw new WriteUnavailable();
  }
}

async function entry(request: IncomingMessage, direct: "direct-http" | "direct-mcp") {
  const source = writer(direct, request);
  if (await exchange(source, { op: "check" }) === '{"open":true}\n') return source;
  const path = request.url?.split("?", 1)[0] ?? "/";
  if ((request.method === "GET" || request.method === "HEAD")
      && isDailyReadAllowlisted(request.method, path)
      && await exchange(source, { op: "read" }) === '{"read":true}\n') {
    return { ...source, readOnly: true };
  }
  throw new WriteUnavailable();
}

async function mcpEntry(request: IncomingMessage, direct: "direct-mcp") {
  const source = writer(direct, request);
  if (await exchange(source, { op: "check" }) === '{"open":true}\n') return source;
  const path = request.url?.split("?", 1)[0] ?? "/";
  if (request.method === "POST" && (path === "/mcp" || path === "/mcp/")
      && DAILY_READ_ALLOWLIST.mcpMethods.length > 0
      && await exchange(source, { op: "read" }) === '{"read":true}\n') {
    return { ...source, readOnly: true };
  }
  throw new WriteUnavailable();
}

export function dailyMigrationManifestDigest(steps: readonly string[]): string {
  return createHash("sha256").update(steps.join("\n")).digest("hex");
}

/**
 * Run startup migrations under a host-issued migration lease when the gate is
 * closed. Re-entrant inside an active migration context. A leaked async
 * resource that captured the context sees `active=false` once the scope ends.
 */
export async function withDailyMigration<T>(fn: () => Promise<T>): Promise<T> {
  if (!dailyWriterEnabled()) return fn();
  const current = context.getStore();
  if (current?.migration?.active) return fn();
  const base = writer("background");
  const open = await exchange(base, { op: "check" }) === '{"open":true}\n';
  if (open) return fn();
  const manifest = dailyMigrationManifestDigest(DAILY_MIGRATION_STEPS);
  const reply = await exchange(base, { op: "migrate", manifest });
  const match = /^\{"lease":"([a-f0-9]{64})"\}\n$/.exec(reply);
  if (!match) throw new WriteUnavailable();
  const lease = match[1];
  const state: MigrationState = { active: true, manifest, lease };
  const migration: Writer = { ...base, migration: state };
  let value: T | undefined;
  let failure: unknown;
  try {
    value = await context.run(migration, fn);
  } catch (error) {
    failure = error;
  }
  state.active = false;
  const finishState = failure === undefined ? "completed" : "failed";
  const digest = dailyMigrationManifestDigest([manifest, finishState]);
  try {
    const settled = await exchange(base, {
      op: "migrate-finish", lease, state: finishState, digest
    });
    if (settled !== '{"settled":true}\n') throw new WriteUnavailable();
  } catch (settleError) {
    if (failure === undefined) throw settleError;
    console.error("[daily-writer] migrate-finish failed after migration error:",
      settleError instanceof Error ? settleError.message : settleError);
  }
  if (failure !== undefined) throw failure;
  return value as T;
}

export const DAILY_MIGRATION_STEPS = [
  "access-config-recovery",
  "ops-evidence-ensure",
  "effective-policy-commit",
  "catalog-initial-scan",
  "exposure-ledger-migration",
  "ops-control-plane-recovery",
  "audit-database-warmup",
  "proxy-startup-recovery"
] as const;

function migrationActive(source: Writer | undefined): boolean {
  return source?.migration?.active === true;
}

/* The remaining helpers below read the current writer context. */

async function beginTicket(target: Writer): Promise<string> {
  const match = /^\{"ticket":"([a-f0-9]{64})"\}\n$/.exec(await exchange(target, { op: "begin" }));
  if (!match) throw new WriteUnavailable();
  return match[1];
}

async function settleTicket(target: Writer, ticket: string, state: "aborted" | "committed"): Promise<void> {
  if (await exchange(target, { op: "finish", state, ticket }) !== '{"settled":true}\n') {
    throw new WriteUnavailable();
  }
}

export function registerDailyWriter(app: FastifyInstance): void {
  if (!dailyWriterEnabled()) return;
  app.addHook("onRequest", (req, reply, done) => {
    if (req.method === "GET" && ["/api/health", "/api/livez", "/api/readyz"].includes(req.url)) {
      done();
      return;
    }
    void entry(req.raw, "direct-http").then(
      source => context.run(source, done),
      () => { void reply.code(503).send({ ok: false, error: unavailable }); }
    );
  });
}

export function guardDailyMcp(dispatch: (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
  if (!dailyWriterEnabled()) return dispatch;
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === "GET" && (req.url === "/livez" || req.url === "/readyz")) return dispatch(req, res);
    let source: Writer;
    try {
      source = await mcpEntry(req, "direct-mcp");
    } catch {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: unavailable }));
      return;
    }
    if (!req.destroyed && !res.destroyed) return context.run(source, dispatch, req, res);
  };
}

export type DailySqliteOperation =
  | "page-view"
  | "navigation"
  | "access-log"
  | "access-sources"
  | "mcp-ingress"
  | "auth-failure"
  | "purge"
  | "projection"
  | "projection-cursor"
  | "question-budget"
  | "conversation-turn"
  | "inquiry-registration"
  | "audit-maintenance"
  | "audit-retention"
  | "attribution-bind"
  | "association-backfill"
  | "audit-meta"
  | "security-events"
  | "config-audit"
  | "auth-session"
  | "auth-rate-limit"
  | "notifications"
  | "security-account"
  | "security-operation"
  | "wiki-access"
  | "eval-run"
  | "eval-run-cases"
  | "eval-candidate"
  | "eval-field-question"
  | "eval-smoke-event"
  | "trace-evidence"
  | "token-revoke"
  | "discovery-audit"
  | "governance-snapshot"
  | "wal-claim"
  | "wal-guard"
  | "wal-commit"
  | "wal-receipt"
  | "wal-release"
  | "trace-write"
  | "trace-purge"
  | "association-revision"
  | "ingress-reconcile"
  | "detail-fetch"
  | "model-usage"
  | "inferred-rebuild"
  | "shared-operation";

export type DailyFileOperation =
  | "file-write"
  | "file-remove"
  | "file-rename"
  | "secret-write"
  | "secret-remove";

/**
 * Admit one non-SQLite durable operation (for example an atomic file
 * replacement). The body must contain only the durable effect: a resolved
 * body reports committed, a rejected body reports aborted.
 */
export async function dailyWrite<T>(operation: DailyFileOperation, body: () => Promise<T>): Promise<T> {
  void operation;
  const source = context.getStore();
  if (source?.readOnly) throw readOnlyUnavailable();
  if (migrationActive(source)) return body();
  if (!dailyWriterEnabled()) return body();
  const target = source ?? writer("background");
  const ticket = await beginTicket(target);
  let value: T;
  try {
    value = await body();
  } catch (error) {
    await settleTicket(target, ticket, "aborted");
    throw error;
  }
  await settleTicket(target, ticket, "committed");
  return value;
}

/**
 * Admit one asynchronous durable effect that cannot run inside a synchronous
 * SQLite transaction (for example an independent worker job).
 */
export async function dailyJob<T>(operation: DailySqliteOperation, body: () => Promise<T>): Promise<T> {
  void operation;
  const source = context.getStore();
  if (source?.readOnly) throw readOnlyUnavailable();
  if (migrationActive(source)) return body();
  if (!dailyWriterEnabled()) return body();
  const target = source ?? writer("background");
  const ticket = await beginTicket(target);
  let value: T;
  try {
    value = await body();
  } catch (error) {
    await settleTicket(target, ticket, "aborted");
    throw error;
  }
  await settleTicket(target, ticket, "committed");
  return value;
}

/**
 * Read the gate state without taking a ticket. Used by defer-until-open
 * maintenance and external effects; a disabled writer is always open.
 */
export async function dailyAdmissionOpen(route: Route = "background"): Promise<boolean> {
  const current = context.getStore();
  if (current?.readOnly) return false;
  if (migrationActive(current)) return true;
  if (!dailyWriterEnabled()) return true;
  try {
    const target = current ?? writer(route);
    return await exchange(target, { op: "check" }) === '{"open":true}\n';
  } catch {
    return false;
  }
}

export async function assertDailyAdmissionOpen(route: Route = "background"): Promise<void> {
  if (!(await dailyAdmissionOpen(route))) throw new WriteUnavailable();
}

const receiptCounters = new WeakMap<object, number>();
const receiptTables = new WeakSet<object>();

/**
 * The body may only use synchronous writes on this connection. No awaits,
 * external effects or nested transaction boundaries. Startup/migration work
 * and other stores require separate coverage before a switch is possible.
 */

export async function dailySqlite<T>(
  db: Database.Database,
  operation: DailySqliteOperation,
  body: () => T & (T extends PromiseLike<unknown> ? never : unknown)
): Promise<T> {
  // The scheduler may have inherited an HTTP async context from its first trigger.
  const raw = context.getStore();
  if (raw?.readOnly) throw readOnlyUnavailable();
  const source = (operation === "projection" || operation === "projection-cursor")
    && !migrationActive(raw) ? undefined : raw;
  if (migrationActive(source)) {
    if (types.isAsyncFunction(body)) throw new WriteUnavailable();
    if (!db.open || db.inTransaction || db.memory || db.readonly) throw new WriteUnavailable();
    return db.transaction(() => body())();
  }
  if (!source && !dailyWriterEnabled()) return body();
  if (types.isAsyncFunction(body)) throw new WriteUnavailable();
  if (!db.open || db.inTransaction || db.memory || db.readonly) throw new WriteUnavailable();
  const target = source ?? writer("background");
  const ticket = await beginTicket(target);
  const finish = async (state: "aborted" | "committed") => {
    await settleTicket(target, ticket, state);
  };
  const marker = "daily_" + randomBytes(16).toString("hex");
  try {
    if (Number(db.pragma("synchronous", { simple: true })) < 2) db.pragma("synchronous = FULL");
    if (Number(db.pragma("synchronous", { simple: true })) < 2 ||
        !["wal", "delete", "truncate", "persist"].includes(String(db.pragma("journal_mode", { simple: true })))) {
      throw new WriteUnavailable();
    }
    db.exec("BEGIN IMMEDIATE");
  } catch (err) {
    await finish("aborted").catch(() => undefined);
    throw err;
  }
  let value: T;
  let marked = false;
  let ambiguous = false;
  let schemaChecked = false;
  try {
    db.exec("SAVEPOINT " + marker);
    marked = true;
    db.exec(`CREATE TABLE IF NOT EXISTS daily_write_receipts (
      admission TEXT PRIMARY KEY NOT NULL, route TEXT NOT NULL, operation TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT 0
    )`);
    if (!receiptTables.has(db)) {
      const columns = db.prepare("PRAGMA table_info(daily_write_receipts)").all() as Array<{ name: string }>;
      if (!columns.some((column) => column.name === "created_at")) {
        db.exec("ALTER TABLE daily_write_receipts ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0");
      }
      schemaChecked = true;
    }
    db.prepare("INSERT INTO daily_write_receipts VALUES (?, ?, ?, ?)").run(
      createHash("sha256").update(ticket).digest("hex"), target.route, operation, Date.now());
    const count = (receiptCounters.get(db) ?? 0) + 1;
    receiptCounters.set(db, count);
    if (count % 256 === 0) {
      db.exec("DELETE FROM daily_write_receipts WHERE rowid <= " +
        "(SELECT COALESCE(MAX(rowid), 0) - 5000 FROM daily_write_receipts)");
    }
    value = body();
    if (value != null && typeof (value as { then?: unknown }).then === "function") {
      ambiguous = true;
      throw new WriteUnavailable();
    }
    // A lost SAVEPOINT can mean an unexpected commit followed by BEGIN.
    // Never report a terminal based solely on the inTransaction flag.
    // Check continuity before committing. Leave a fresh marker under the
    // same outer BEGIN so a failed COMMIT may still prove a rollback.
    db.exec("RELEASE " + marker + "; SAVEPOINT " + marker + "; COMMIT");
  } catch (err) {
    if (db.open && db.inTransaction) {
      let known = true;
      try {
        if (marked) db.exec("ROLLBACK TO " + marker);
      } catch {
        // The body may have replaced our transaction. Discard the still
        // open transaction, but never settle the first one in that case.
        known = false;
      }
      try {
        db.exec("ROLLBACK");
      } catch {
        if (db.open && db.inTransaction) db.close();
        throw new WriteUnavailable();
      }
      if (known && !ambiguous) await finish("aborted");
    }
    throw err;
  }
  await finish("committed");
  if (schemaChecked) receiptTables.add(db);
  return value;
}
