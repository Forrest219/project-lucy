import { realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import Database from "better-sqlite3";
import mysql, { type FieldPacket } from "mysql2";
import type { SamplingTask } from "./profiling-engine.js";
import { sampler, SamplingLimit } from "./profiling-statistics.js";

const requireDriver = createRequire(import.meta.url);

// The distribution installs these native clients alongside the pinned KTX
// executable. Use only their public driver entrypoints, never KTX server APIs.
async function bundledDriver(name: "@duckdb/node-api" | "mssql" | "@clickhouse/client" | "pg") {
  try { return requireDriver(name); } catch { /* distribution fallback */ }
  for (const bin of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(bin)) continue;
    let cli: string;
    try { cli = await realpath(path.join(bin, "ktx")); } catch { continue; }
    if (cli.endsWith(path.join("node_modules", "@kaelio", "ktx", "dist", "bin.js"))) return createRequire(cli)(name);
  }
  throw new Error("driver unavailable");
}

function remaining(task: SamplingTask) {
  const milliseconds = task.deadline - Date.now();
  if (milliseconds <= 0) throw new Error("timeout");
  return milliseconds;
}

function estimate(raw: unknown) {
  if (raw == null) return null;
  const n = Number(String(raw).split(" ")[0]);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

async function run(task: SamplingTask) {
  const { engine, database, host, port, user, password, ssl } = task.target;
  const collect = (count: unknown) => sampler(task.mode, task.limit, estimate(count));
  if (engine === "sqlite") {
    const db = new Database(database, { readonly: true, fileMustExist: true, timeout: remaining(task) });
    try {
      let count: unknown;
      // sqlite_stat1 does not exist before the first ANALYZE.
      if (db.prepare("SELECT 1 FROM main.sqlite_master WHERE type='table' AND name='sqlite_stat1' LIMIT 1").get()) {
        count = (db.prepare(task.estimate).pluck().get());
      }
      const out = collect(count);
      const stmt = db.prepare(task.select).raw().safeIntegers();
      const fields = stmt.columns();
      out.headers(fields.map(f => f.name), fields.map(f => f.type ?? ""));
      for (const row of stmt.iterate()) out.row(row as unknown[]);
      return out.finish();
    } finally { db.close(); }
  }

  if (engine === "mysql") {
    const db = mysql.createConnection({
      host, port, user, password, database, ssl: ssl ? { rejectUnauthorized: true } : undefined,
      connectTimeout: remaining(task), multipleStatements: false, rowsAsArray: true,
      supportBigNumbers: true, bigNumberStrings: true, dateStrings: true, flags: ["-LOCAL_FILES"]
    });
    try {
      const sql = (statement: string) => statement.replace(/^SELECT /,
        "SELECT /*+ MAX_EXECUTION_TIME(" + remaining(task) + ") */ ");
      const [info] = await db.promise().query(sql(task.estimate));
      const out = collect((info as unknown[][])[0]?.[0]);
      await new Promise<void>((resolve, reject) => {
        const query = db.query(sql(task.select));
        query.once("fields", (fields: FieldPacket[]) => {
          try {
            out.headers(fields.map(f => f.name), fields.map(f => String(mysql.Types[(f.columnType ?? f.type) as keyof typeof mysql.Types] ?? "")));
          } catch (e) { db.destroy(); reject(e); }
        });
        query.on("result", (row: unknown) => {
          try { out.row(row as unknown[]); } catch (err) { db.destroy(); reject(err); }
        });
        query.once("error", reject);
        query.once("end", resolve);
      });
      return out.finish();
    } finally { db.destroy(); }
  }

  if (engine === "postgres") {
    const { Client, Query } = await bundledDriver("pg");
    const db = new Client({
      host, port, user, password, database, ssl, connectionTimeoutMillis: remaining(task),
      options: "-c default_transaction_read_only=on -c statement_timeout=" + remaining(task)
    });
    await db.connect();
    try {
      const info = await db.query({ text: task.estimate, rowMode: "array" });
      const out = collect(info.rows[0]?.[0]);
      await new Promise<void>((resolve, reject) => {
        const query = new Query({ text: task.select, rowMode: "array" });
        let initialized = false;
        const fields = (r: { fields: { name: string; dataTypeID: number }[] }) => {
          if (initialized) return;
          initialized = true;
          out.headers(r.fields.map(f => f.name), r.fields.map(f => [20, 21, 23, 700, 701, 1700].includes(f.dataTypeID) ? "number" : ""));
        };
        query.on("row", (row: unknown[], r: Parameters<typeof fields>[0]) => {
          try { fields(r); out.row(row); } catch (e) { reject(e); }
        });
        query.once("error", reject);
        query.once("end", (r: Parameters<typeof fields>[0]) => {
          try { fields(r); resolve(); } catch (e) { reject(e); }
        });
        db.query(query);
      });
      return out.finish();
    } finally { await db.end(); }
  }

  if (engine === "duckdb") {
    const { DuckDBInstance } = await bundledDriver("@duckdb/node-api");
    const db = await DuckDBInstance.create(database, { access_mode: "READ_ONLY", enable_external_access: "false", threads: "1" });
    // The native API only has synchronous close methods. This read-only
    // instance belongs to the one-shot child, which exits after the IPC send.
    const conn = await db.connect();
    const info = await conn.runAndReadAll(task.estimate);
    const out = collect(info.getRowsJS()[0]?.[0]);
    const result = await conn.runAndReadAll(task.select);
    out.headers(result.columnNames(), result.columnTypes().map(String));
    for (const row of result.getRowsJS()) out.row(row);
    return out.finish();
  }

  if (engine === "clickhouse") {
    const { createClient } = await bundledDriver("@clickhouse/client");
    const db = createClient({
      url: (ssl ? "https://" : "http://") + host + ":" + port, database, username: user, password,
      request_timeout: remaining(task)
    });
    try {
      async function select(query: string) {
        const result = await db.query({
          query, format: "JSONCompact",
          clickhouse_settings: { readonly: 1, max_execution_time: remaining(task) / 1000, cancel_http_readonly_queries_on_client_close: 1 }
        });
        return result.json();
      }
      const count = await select(task.estimate);
      const out = collect(count.data[0]?.[0]);
      const result = await select(task.select);
      out.headers(result.meta.map((f: { name: string }) => f.name), result.meta.map((f: { type: string }) => f.type));
      for (const row of result.data) out.row(row);
      return out.finish();
    } finally { await db.close(); }
  }

  if (engine === "sqlserver") {
    const { ConnectionPool } = await bundledDriver("mssql");
    const pool = new ConnectionPool({
      server: host, port, user, password, database, arrayRowMode: true,
      connectionTimeout: remaining(task), requestTimeout: remaining(task),
      options: { encrypt: task.target.encrypt, trustServerCertificate: task.target.trustServerCertificate, readOnlyIntent: true },
      pool: { min: 0, max: 1 }
    });
    try {
      await pool.connect();
      const info = await pool.request().query(task.estimate);
      const out = collect(info.recordset[0]?.[0]);
      const { recordset } = await pool.request().query(task.select);
      out.headers(recordset.columns.map((c: { name: string }) => c.name));
      for (const row of recordset) out.row(row);
      return out.finish();
    } finally { await pool.close(); }
  }
  throw new Error("unsupported driver");
}

function send(result: unknown) {
  process.send!(result, () => process.exit(0));
}

process.once("disconnect", () => process.exit(1));
process.once("message", async (task: SamplingTask) => {
  try {
    send({ value: await run(task) });
  } catch (error) {
    // Only a fixed code crosses the process boundary, never database diagnostics.
    const code = (error as { code?: string })?.code;
    const timedOut = ["57014", "ER_QUERY_TIMEOUT", "ETIMEOUT", "159", "ETIMEDOUT"].includes(String(code)) ||
      (error instanceof Error && /timeout|timed out|execution time exceeded/i.test(error.message));
    send({ failure: error instanceof SamplingLimit ? "limit" : timedOut ? "timeout" : "unavailable" });
  }
});
