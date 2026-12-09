#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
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
    traces: read("SELECT COUNT(*) c FROM trace_events")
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
    const longBytes = first
      .prepare("SELECT LENGTH(args_summary) c FROM access_log WHERE request_id = 'uat-scale-long-input'")
      .get().c;
    const wideSources = first
      .prepare("SELECT COUNT(*) c FROM access_log_sources WHERE physical_table = 'dataforai.superstore_wide_30d'")
      .get().c;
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
    assert.ok(longBytes > 64 * 1024, `长入参应超过 64 KiB，实际 ${longBytes}`);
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
