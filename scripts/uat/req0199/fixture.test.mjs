import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { fixtureSql } from "./fixture.mjs";

test("SQLite sample covers the row and string boundaries, with predictable statistics", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(fixtureSql("sqlite"));
    const row = db.prepare(`
      SELECT count(*) AS total, count(DISTINCT order_id) AS unique_orders,
        count(DISTINCT customer_id) AS customers, count(empty_col) AS populated,
        count(DISTINCT const_flag) AS flags, count(DISTINCT raw_etl_batch_id) AS batches,
        count(DISTINCT is_deleted) AS states, min(order_amount) AS minimum, max(order_amount) AS maximum,
        min(length(cast(long_memo AS BLOB))) AS ascii_bytes,
        min(length(cast(memo_1 AS BLOB))) AS unicode_bytes
      FROM wide_orders_profile`).get();
    assert.deepEqual({ ...row }, {
      total: 6000, unique_orders: 6000, customers: 60, populated: 0,
      flags: 1, batches: 10, states: 2, minimum: 10, maximum: 60000,
      ascii_bytes: 2048, unicode_bytes: 3072
    });
    assert.equal(db.prepare("SELECT count(*) AS n FROM empty_orders_profile").get().n, 0);
    assert.throws(() => db.exec(fixtureSql("sqlite")), /already exists/);
  } finally {
    db.close();
  }
});

test("only explicit fixture dialects are accepted and SQL cannot overwrite existing tables", () => {
  assert.throws(() => fixtureSql("other"), /Expected/);
  for (const dialect of ["mysql", "postgres", "sqlite"]) {
    const sql = fixtureSql(dialect);
    assert.equal(sql.match(/CREATE TABLE/g).length, 2);
    assert.doesNotMatch(sql, /\b(DROP|DELETE|UPDATE|TRUNCATE)\b/i);
    assert.equal(sql.includes("zeroblob"), dialect === "sqlite");
  }
});
