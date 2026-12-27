import { fork } from "node:child_process";
import path from "node:path";
import { readCatalogYamlEntry } from "../catalog-yaml-cache.js";
import { isTelemetryConnectionId } from "../../src/lib/builtinIds.js";
import { safeReadSecretPasswordBytesIfExists } from "../fs-safe.js";
import { readHiveConnections } from "../hive/config.js";
import { booleanValue, connectionEngine, displayString, stringArray, valueAsRecord } from "../project-read.js";
import { assertSchemaIdent, sqlStringLiteral } from "../schema-structure.js";
import { resolveSafeDuckdbPath, resolveSafeSqlitePath } from "../sqlite-path-guard.js";
import { GovernanceError, type TableScope } from "./pruning-contract.js";
import { MAX_PREVIEW_ROWS, MAX_PROFILE_SAMPLE_ROWS, type Preview, type Profile } from "./profiling-statistics.js";

const ports = { mysql: 3306, postgres: 5432, clickhouse: 8123, sqlserver: 1433 };
export type Engine = keyof typeof ports | "sqlite" | "duckdb";
export type ProfileTarget = {
  engine: Engine; database: string; host?: string; port?: number; user?: string; password?: string;
  ssl?: boolean; encrypt?: boolean; trustServerCertificate?: boolean;
};
export type QueryPlan = {
  mode: "preview" | "profile"; limit: number; estimate: string; select: string;
};
export type SamplingTask = QueryPlan & { target: ProfileTarget; deadline: number };

function unsupported(): never {
  throw new GovernanceError(501, "PROFILING_ENGINE_UNSUPPORTED", "该数据源暂不支持探查，请改用已认证的连接。");
}
function denied(): never {
  throw new GovernanceError(403, "PROFILING_SOURCE_FORBIDDEN", "此连接或表不允许探查，请核对连接范围与只读配置。");
}
export function invalid(): never {
  throw new GovernanceError(400, "INVALID_PROFILING_REQUEST", "请核对连接、表名和采样参数。");
}
export function timeout() {
  return new GovernanceError(504, "PROFILING_TIMEOUT", "探查超时，已中止本次查询。请减少采样行数或稍后重试。");
}
export function unavailable() {
  return new GovernanceError(503, "PROFILING_UNAVAILABLE", "无法读取样本，请检查表结构和连接的只读权限后重试。");
}

function safeName(value: string) {
  try {
    if (assertSchemaIdent(value) !== value) return invalid();
    return value;
  } catch { return invalid(); }
}

// Business data only. Never fall through to a telemetry DB, a system schema,
// federation or a warehouse on an unverified wire-compatible engine.
export async function resolveProfileTarget(root: string, scope: TableScope): Promise<ProfileTarget & { configRevision: string }> {
  const { connectionId, schema, sourceName } = scope;
  if (typeof connectionId !== "string" || !/^[\w-]+$/.test(connectionId)) invalid();
  safeName(schema);
  safeName(sourceName);
  if (isTelemetryConnectionId(connectionId) || /^(?:sys|information_schema|mysql|performance_schema|pg_catalog|system)$/i.test(schema)) denied();
  const { value, digest: configRevision } = await readCatalogYamlEntry(path.join(root, "ktx.yaml"));
  const config = valueAsRecord(value);
  const entries = valueAsRecord(config.connections);
  if (!Object.hasOwn(entries, connectionId)) {
    const hive = await readHiveConnections(root);
    if (hive.ok && hive.value.connections.some(c => c.id === connectionId)) unsupported();
    throw new GovernanceError(404, "PROFILING_CONNECTION_UNKNOWN", "连接不存在，请刷新连接列表。");
  }
  const raw = valueAsRecord(entries[connectionId]);
  const driver = String(raw.driver ?? "").toLowerCase();
  const engine = driver === "mssql" ? "sqlserver" : driver === "postgresql" ? "postgres" : driver;
  if (engine !== "sqlite" && engine !== "duckdb" && engine !== "mysql" &&
      engine !== "postgres" && engine !== "clickhouse" && engine !== "sqlserver") unsupported();
  if (![driver, engine].includes(connectionEngine(raw) ?? "")) unsupported();
  if ([raw.readonly, raw.read_only, raw.readOnly].some(v => v !== undefined && booleanValue(v) !== true) ||
      (raw.query_policy !== undefined && raw.query_policy !== "read-only-sql")) denied();
  const schemas = stringArray(raw.schemas);
  if (schemas.length && !schemas.some(s => engine === "sqlserver" ? s.toLowerCase() === schema.toLowerCase() : s === schema)) denied();
  if (engine === "sqlite" || engine === "duckdb") {
    if (engine === "sqlite" && (schema !== "main" || /^sqlite_/i.test(sourceName))) denied();
    const guard = engine === "sqlite" ? resolveSafeSqlitePath : resolveSafeDuckdbPath;
    const file = await guard(root, raw.path ?? raw.database, process.env).catch(denied);
    return { engine, database: file.probeAbsolutePath, configRevision };
  }
  // Do not silently downgrade a configured secure connection to plain TCP.
  if (["url", "dsn", "tls", "sslmode", "ssl_mode", "socket", "socket_path"].some(k => raw[k] != null) ||
      (raw.ssl !== undefined && typeof raw.ssl !== "boolean")) denied();
  const host = displayString(raw.host);
  const user = displayString(raw.username ?? raw.user);
  const database = displayString(raw.database ?? raw.db ?? raw.dbname);
  const port = Number(raw.port ?? ports[engine]);
  if (!host || !/^[\w.-]+$/.test(host) || !user || !database || !Number.isInteger(port) || port < 1 || port === 7878 || port > 65535) denied();
  let password = typeof raw.password === "string" ? raw.password : "";
  if (password.startsWith("file:")) {
    const file = password.slice(5);
    const rel = path.isAbsolute(file) ? path.relative(root, file) : file;
    const bytes = await safeReadSecretPasswordBytesIfExists(root, rel).catch(denied);
    if (!bytes) denied();
    password = bytes.toString("utf8").replace(/\r?\n$/, "");
  } else if (password.startsWith("env:")) {
    password = process.env[password.slice(4)] ?? denied();
  }
  return {
    configRevision, engine, database, host, port, user, password, ssl: raw.ssl === true, encrypt: raw.encrypt !== false,
    trustServerCertificate: (raw.trustServerCertificate ?? raw.trust_server_certificate) === true
  };
}

export function profilePlan(engine: Engine, scope: TableScope, mode: QueryPlan["mode"], limit: number): QueryPlan {
  const schema = safeName(scope.schema);
  const table = safeName(scope.sourceName);
  const s = sqlStringLiteral(schema);
  const t = sqlStringLiteral(table);
  if (!Number.isInteger(limit) || limit < 1 || limit > (mode === "preview" ? MAX_PREVIEW_ROWS : MAX_PROFILE_SAMPLE_ROWS)) invalid();
  const quote = (id: string) => engine === "mysql" || engine === "clickhouse" ? "\x60" + id + "\x60"
    : engine === "sqlserver" ? "[" + id + "]" : '"' + id + '"';
  const qualified = quote(schema) + "." + quote(table);
  const estimates: Record<Engine, string> = {
    mysql: "SELECT table_rows FROM information_schema.tables WHERE table_schema=" + s + " AND table_name=" + t + " LIMIT 1",
    postgres: "SELECT c.reltuples FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=" + s + " AND c.relname=" + t + " LIMIT 1",
    sqlite: "SELECT stat FROM main.sqlite_stat1 WHERE tbl=" + t + " LIMIT 1",
    clickhouse: "SELECT total_rows FROM system.tables WHERE database=" + s + " AND name=" + t + " LIMIT 1",
    duckdb: "SELECT estimated_size FROM duckdb_tables() WHERE schema_name=" + s + " AND table_name=" + t + " LIMIT 1",
    sqlserver: "SELECT SUM(p.rows) FROM sys.partitions p JOIN sys.tables t ON t.object_id=p.object_id JOIN sys.schemas s ON t.schema_id=s.schema_id WHERE p.index_id IN (0,1) AND s.name=" + s + " AND t.name=" + t
  };
  const select = engine === "sqlserver" ? "SELECT TOP (" + limit + ") * FROM " + qualified
    : "SELECT * FROM " + qualified + " LIMIT " + limit;
  return { mode, limit, estimate: estimates[engine], select };
}

type ChildResult = { value: Preview | Profile } | { failure: "timeout" | "limit" | "unavailable" };

// One process per permit. CPU-bound projections, local DB scans and large
// samples never execute on the HTTP event loop. Release only after close.
export async function executeProfileTask(task: SamplingTask): Promise<Preview | Profile> {
  const remaining = task.deadline - Date.now();
  if (remaining <= 0) throw timeout();
  const child = fork(new URL("./profiling-worker.ts", import.meta.url), [], {
    execArgv: ["--import", import.meta.resolve("tsx"), "--max-old-space-size=256"],
    env: { PATH: process.env.PATH, TZ: process.env.TZ, LANG: process.env.LANG, TMPDIR: process.env.TMPDIR },
    stdio: ["ignore", "ignore", "ignore", "ipc"]
  });
  return new Promise((resolve, reject) => {
    let result: ChildResult | undefined;
    let expired = false;
    const stop = () => { if (child.exitCode == null) child.kill("SIGKILL"); };
    const timer = setTimeout(() => { expired = true; stop(); }, remaining);
    child.once("error", stop);
    child.once("message", message => { result = message as ChildResult; });
    child.once("close", code => {
      clearTimeout(timer);
      if (expired || Date.now() > task.deadline || (result && "failure" in result && result.failure === "timeout")) {
        reject(timeout());
      } else if (result && "failure" in result && result.failure === "limit") {
        reject(new GovernanceError(413, "PROFILING_BUDGET_EXCEEDED", "本次样本过大，请减少采样行数后重试。"));
      } else if (code === 0 && result && "value" in result) resolve(result.value);
      else reject(unavailable());
    });
    child.send(task, err => { if (err) stop(); });
  });
}
