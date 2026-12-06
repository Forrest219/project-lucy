// REQ-0115 D5 — DuckDB 冻结只读样本幂等生成脚本（容器内 lucy-data-init 执行）。
// 数据形状与 Spec D5 / UAT-SUITE-ANALYTICAL-CONNECTORS 冻结真值完全一致：
// - main.orders: 6 行非均匀小数总额 600.00（East 3 行 300.00 / West 2 行 200.00 /
//   North 1 行 100.00，含 note NULL 与确定性时间戳 2026-01-01 00:00:00）
// - main.people: 3 行（East / West / North）
// - empty_stage: 空 Schema（区分空 Schema 与 SCHEMA_NOT_FOUND）
// - views_demo.v_orders: 视图（验证 VIEW 列入清单且默认不自动启用）
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DuckDBInstance } = require("/usr/local/lib/node_modules/@kaelio/ktx/node_modules/@duckdb/node-api");

const FILE = process.env.LUCY_DUCKDB_FIXTURE_FILE || "/data/lucy/data/duckdb-demo-fixture.duckdb";
const TMP_FILE = `${FILE}.tmp`;
const FROZEN_TS = "2026-01-01 00:00:00";

function cleanupTmp() {
  for (const candidate of [TMP_FILE, `${TMP_FILE}.wal`]) {
    if (fs.existsSync(candidate)) {
      fs.rmSync(candidate, { force: true });
    }
  }
}

async function main() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  if (fs.existsSync(FILE)) {
    console.log(`[duckdb-fixture-init] fixture exists at ${FILE}, skip generation`);
    return;
  }

  cleanupTmp();
  const inst = await DuckDBInstance.create(TMP_FILE);
  const conn = await inst.connect();
  try {
    await conn.run("CREATE SCHEMA IF NOT EXISTS empty_stage");
    await conn.run("CREATE SCHEMA IF NOT EXISTS views_demo");
    await conn.run(
      "CREATE TABLE main.orders(" +
        "order_id BIGINT PRIMARY KEY, region VARCHAR NOT NULL, amount DECIMAL(18,2) NOT NULL, " +
        "note VARCHAR, created_at TIMESTAMP NOT NULL)"
    );
    await conn.run(
      "CREATE TABLE main.people(" +
        "person_id BIGINT PRIMARY KEY, region VARCHAR NOT NULL, owner_name VARCHAR NOT NULL)"
    );
    await conn.run(
      "CREATE OR REPLACE VIEW views_demo.v_orders AS SELECT order_id, region, amount FROM main.orders"
    );
    const orders = [
      [1, "East", "100.50", "regular note", FROZEN_TS],
      [2, "East", "150.25", null, FROZEN_TS],
      [3, "East", "49.25", "another note", FROZEN_TS],
      [4, "West", "120.75", "west note", FROZEN_TS],
      [5, "West", "79.25", null, FROZEN_TS],
      [6, "North", "100.00", "north note", FROZEN_TS]
    ];
    for (const [id, region, amount, note, createdAt] of orders) {
      await conn.run(
        "INSERT INTO main.orders VALUES (?, ?, ?, ?, STRPTIME(?, '%Y-%m-%d %H:%M:%S'))",
        [id, region, amount, note, createdAt]
      );
    }
    const people = [
      [1, "East", "alice"],
      [2, "West", "bob"],
      [3, "North", "carol"]
    ];
    for (const row of people) {
      await conn.run("INSERT INTO main.people VALUES (?, ?, ?)", row);
    }
    const check = await conn.runAndReadAll(
      "SELECT count(*) AS n, sum(amount)::VARCHAR AS total, (SELECT count(*) FROM main.people) AS people_n FROM main.orders"
    );
    const stringify = (v) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
    console.log("[duckdb-fixture-init] fixture check:", stringify(check.getRowObjects()));
  } catch (err) {
    try { conn.closeSync(); } catch {}
    try { inst.closeSync(); } catch {}
    cleanupTmp();
    throw err;
  }
  conn.closeSync();
  inst.closeSync();
  fs.renameSync(TMP_FILE, FILE);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
