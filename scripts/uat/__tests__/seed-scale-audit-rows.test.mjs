#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { OBLIGATION_DDL } from "../seed-scale-audit-rows.mjs";

const SCRIPT = fileURLToPath(new URL("../seed-scale-audit-rows.mjs", import.meta.url));

function runSeed(dbPath, extra = {}) {
  execFileSync(process.execPath, [SCRIPT, "--local"], {
    env: {
      ...process.env,
      AUDIT_DB: dbPath,
      UAT_WINDOW_ROWS: "10",
      UAT_HISTORY_ROWS: "10",
      UAT_WINDOW_HEADROOM: "0",
      UAT_OBLIGATION_DAYS: "3",
      ...extra
    },
    stdio: ["pipe", "pipe", "pipe"]
  });
}

test("缺少显式目标时拒绝执行且不触碰非 uat-scale- 行", () => {
  const root = mkdtempSync(path.join(tmpdir(), "lucy-seed-audit-refuse-"));
  const dbPath = path.join(root, "audit.sqlite");
  try {
    const setup = new Database(dbPath);
    setup.exec(OBLIGATION_DDL);
    setup.prepare(
      "INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id) VALUES (?, 'real', 'lucy_query', 'ok', 1, 'real-keep')"
    ).run(new Date().toISOString());
    setup.close();

    const env = { ...process.env, AUDIT_DB: dbPath };
    delete env.UAT_SEED_LOCAL;
    delete env.UAT_LUCY_CONTAINER;
    assert.throws(
      () => execFileSync(process.execPath, [SCRIPT], { env, stdio: ["pipe", "pipe", "pipe"] }),
      (err) => {
        assert.notEqual(err.status, 0);
        assert.match(String(err.stderr), /默认拒绝写入容器/);
        assert.match(String(err.stderr), /--local/);
        return true;
      }
    );

    const after = new Database(dbPath, { readonly: true });
    assert.equal(after.prepare("SELECT COUNT(*) c FROM access_log WHERE request_id = 'real-keep'").get().c, 1);
    assert.equal(after.prepare("SELECT COUNT(*) c FROM access_log WHERE request_id LIKE 'uat-scale-%'").get().c, 0);
    after.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function counts(db) {
  const read = (sql) => db.prepare(sql).get().c;
  const hasReconcile = db.prepare(
    "SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name='ingress_reconcile_window'"
  ).get().c > 0;
  return {
    access: read("SELECT COUNT(*) c FROM access_log WHERE request_id LIKE 'uat-scale-%'"),
    inquiries: read("SELECT COUNT(*) c FROM conversation_turns WHERE turn_id LIKE 'uat-scale-%'"),
    inferred: read("SELECT COUNT(*) c FROM inferred_turns WHERE inferred_turn_id LIKE 'uat-scale-%'"),
    serial: read("SELECT COUNT(*) c FROM inquiry_correlation_serial WHERE correlation_key LIKE 'uat-scale-%'"),
    sources: read("SELECT COUNT(*) c FROM access_log_sources"),
    spans: read("SELECT COUNT(*) c FROM access_trace_span"),
    revisions: read("SELECT COUNT(*) c FROM association_revisions"),
    registrations: read("SELECT COUNT(*) c FROM inquiry_registration_requests"),
    projections: read("SELECT COUNT(*) c FROM security_operation_projection"),
    maintenance: read("SELECT COUNT(*) c FROM audit_maintenance_log"),
    traces: read("SELECT COUNT(*) c FROM trace_events"),
    reconcile: hasReconcile
      ? read("SELECT COUNT(*) c FROM ingress_reconcile_window WHERE resume_stage = 'uat-scale-seed'")
      : 0
  };
}

test("规模种子可重复、覆盖义务表/宽表/长入参且可清理", () => {
  const root = mkdtempSync(path.join(tmpdir(), "lucy-seed-audit-test-"));
  const dbPath = path.join(root, "audit.sqlite");
  try {
    const setup = new Database(dbPath);
    setup.exec(OBLIGATION_DDL);
    setup.close();

    runSeed(dbPath, { UAT_SEED_CREATE_SCHEMA: "1" });
    const first = new Database(dbPath, { readonly: true });
    const firstCounts = counts(first);
    const longRow = first
      .prepare("SELECT args_exec, sql_text, sql_sent, sql_exec, attempts FROM access_log WHERE request_id = 'uat-scale-long-input'")
      .get();
    const wideSources = first
      .prepare("SELECT COUNT(*) c FROM access_log_sources WHERE physical_table = 'dataforai.superstore_wide_30d'")
      .get().c;
    const oblArgs = first
      .prepare("SELECT args_exec, attempts FROM access_log WHERE request_id LIKE 'uat-scale-obl-report-%' LIMIT 1")
      .get();
    first.close();

    assert.equal(firstCounts.inquiries, 3);
    assert.equal(firstCounts.inferred, 3);
    assert.ok(firstCounts.serial >= 6);
    assert.ok(firstCounts.sources >= 3);
    assert.ok(firstCounts.spans >= 3);
    assert.ok(firstCounts.revisions >= 3);
    assert.ok(firstCounts.registrations >= 3);
    assert.ok(firstCounts.projections >= 3);
    assert.ok(firstCounts.maintenance >= 3);
    assert.ok(firstCounts.traces >= 3);
    assert.equal(firstCounts.reconcile, 3);
    const packed = JSON.parse(String(longRow.args_exec));
    assert.equal(packed._lucy_truncated, true);
    assert.ok(packed.original_bytes > 64 * 1024, `长入参原始应超过 64 KiB，实际 ${packed.original_bytes}`);
    assert.match(String(packed.sha256), /^[0-9a-f]{64}$/);
    assert.ok(!String(longRow.args_exec).includes("uat-synthetic-password"), "凭据应被掩码");
    assert.ok(String(longRow.sql_text).length > 0);
    assert.equal(longRow.sql_sent, "unknown");
    assert.equal(longRow.sql_exec, "unknown");
    assert.ok(String(longRow.attempts).includes('"result":"sent"'));
    assert.ok(String(oblArgs.args_exec).length > 0);
    assert.ok(String(oblArgs.attempts).includes("KTX"));
    assert.ok(wideSources >= 1);

    runSeed(dbPath);
    const second = new Database(dbPath, { readonly: true });
    assert.deepEqual(counts(second), firstCounts);
    second.close();

    const sentinel = new Database(dbPath);
    sentinel.prepare(
      "INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id) VALUES (?, 'real', 'lucy_query', 'ok', 1, 'real-keep')"
    ).run(new Date().toISOString());
    sentinel.close();

    runSeed(dbPath, { UAT_SEED_CLEAN: "1" });
    const cleaned = new Database(dbPath, { readonly: true });
    const after = counts(cleaned);
    const sentinelCount = cleaned
      .prepare("SELECT COUNT(*) c FROM access_log WHERE request_id = 'real-keep'")
      .get().c;
    cleaned.close();

    for (const value of Object.values(after)) assert.equal(value, 0);
    assert.equal(sentinelCount, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("清理与宽表插入在读表结构前取得写锁，避免 WAL 快照升级失败", () => {
  const root = mkdtempSync(path.join(tmpdir(), "lucy-seed-audit-wal-"));
  const dbPath = path.join(root, "audit.sqlite");
  const driver = path.join(root, "contended.cjs");
  const probes = path.join(root, "probes");
  try {
    const setup = new Database(dbPath);
    setup.pragma("journal_mode = WAL");
    setup.exec(OBLIGATION_DDL);
    setup.exec("CREATE TABLE rival (n INTEGER)");
    setup.close();

    // Interleave a second real writer after the schema read, before the first
    // mutation. A deferred transaction permits its commit and loses its snapshot.
    writeFileSync(driver, `
      const Database = require(${JSON.stringify(createRequire(import.meta.url).resolve("better-sqlite3"))});
      module.exports = class extends Database {
        prepare(sql) {
          const phase = sql.startsWith("DELETE FROM access_log_sources") ? "cleanup"
            : sql.startsWith("PRAGMA table_info(access_log)") ? "wide" : null;
          if (phase && this.inTransaction && !this[phase]) {
            this[phase] = true;
            const rival = new Database(this.name, { timeout: 0 });
            try {
              rival.exec("INSERT INTO rival VALUES (1)");
            } catch (error) {
              if (error.code !== "SQLITE_BUSY") throw error;
              require("node:fs").appendFileSync(${JSON.stringify(probes)}, phase + " ");
            } finally {
              rival.close();
            }
          }
          return super.prepare(sql);
        }
      };
    `);
    runSeed(dbPath, { AUDIT_SQLITE_MODULE: driver });
    assert.equal(readFileSync(probes, "utf8"), "cleanup wide ");
    const after = new Database(dbPath, { readonly: true });
    try {
      assert.equal(after.prepare("SELECT COUNT(*) c FROM access_log WHERE request_id = 'uat-scale-long-input'").get().c, 1);
    } finally {
      after.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
