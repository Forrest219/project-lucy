#!/usr/bin/env node
/**
 * REQ-0146 SC-06/SC-08 单测：runCompare 的 schema 校验与 LATEST 衔接、seed 的拒绝门禁、
 * LATEST 符号链接／单行退化与 index.jsonl。全部落在临时目录，不碰 git 内正式目录。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync, lstatSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCompare } from "../compare.mjs";
import { seed, seedRefusals } from "../seed.mjs";
import { REPORT_SCHEMA } from "../runner.mjs";

function reportFixture(overrides = {}) {
  return {
    schema: REPORT_SCHEMA,
    generatedAt: "2026-12-01T00:00:00.000Z",
    webui: "http://127.0.0.1:55176",
    viewport: { width: 1920, height: 1080 },
    headless: false,
    filtered: false,
    rounds: 20,
    tier: "lean",
    gitSha: "a".repeat(40),
    worktreeGitDirty: false,
    instanceGitSha: "a".repeat(40),
    instanceGitDirty: false,
    counts: { roles: 3, agents: 4, enabledTables: 5 },
    failures: 0,
    warmupFailures: 0,
    guardViolations: [],
    series: [
      {
        id: "document-load:/overview",
        kind: "document-load",
        target: "/overview",
        metric: "primaryReadyMs",
        summary: { n: 20, min: 80, avg: 100, p50: 100, p95: 120, p99: 200, max: 200, values: [100, 120] },
        apiSummary: { n: 20, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 4, values: [2, 3] },
        apiCount: [2, 3],
        empty: "filled",
        failures: 0,
        warmupFailures: 0,
        samples: [{ primaryReadyMs: 100, apiMs: 2, apiCount: 2, empty: false }]
      }
    ],
    skips: [],
    relative: null,
    ...overrides
  };
}

test("runCompare：当前报告 schema 不对 → 报错；无上一份 → baseline-seed；有上一份 → 对照", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wpt-cmp-"));
  try {
    const bad = path.join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify({ schema: "wrong/v1" }), "utf8");
    assert.throws(() => runCompare({ reportPath: bad, previousPath: null }), /schema/);

    const current = path.join(dir, "current.json");
    writeFileSync(current, JSON.stringify(reportFixture()), "utf8");
    assert.equal(runCompare({ reportPath: current, previousPath: null }).verdict.status, "baseline-seed");

    const previous = path.join(dir, "previous.json");
    writeFileSync(previous, JSON.stringify(reportFixture({ gitSha: "b".repeat(40), counts: { roles: 3, agents: 4, enabledTables: 5 } })), "utf8");
    const compared = runCompare({ reportPath: current, previousPath: previous });
    assert.equal(compared.verdict.status, "compared");
    assert.equal(compared.verdict.series[0].status, "pass");
    assert.equal(compared.previousPath, previous);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SC-08 seedRefusals：六类拒绝各有命中；干净报告无拒绝", () => {
  assert.ok(seedRefusals(reportFixture({ headless: true })).some((line) => line.includes("headless")));
  assert.ok(seedRefusals(reportFixture({ filtered: true })).some((line) => line.includes("filtered")));
  assert.ok(seedRefusals(reportFixture({ failures: 2 })).some((line) => line.includes("failures")));
  assert.ok(seedRefusals(reportFixture({ worktreeGitDirty: true })).some((line) => line.includes("脏")));
  assert.ok(seedRefusals(reportFixture({ instanceGitSha: "c".repeat(40) })).some((line) => line.includes("不一致")));
  assert.ok(seedRefusals(reportFixture({ counts: undefined })).some((line) => line.includes("计数")));
  assert.ok(seedRefusals(reportFixture({ series: [] })).some((line) => line.includes("序列")));
  assert.deepEqual(seedRefusals(reportFixture()), []);
});

test("SC-08 seed：写小报告＋LATEST 符号链接＋index.jsonl 一行；大文件不复制", () => {
  const source = mkdtempSync(path.join(os.tmpdir(), "wpt-seed-src-"));
  const outer = mkdtempSync(path.join(os.tmpdir(), "wpt-seed-dst-"));
  const formalRoot = path.join(outer, "page-trends");
  try {
    writeFileSync(path.join(source, "report.json"), JSON.stringify(reportFixture()), "utf8");
    writeFileSync(path.join(source, "trace.zip"), "big trace".repeat(1000), "utf8");

    // Stamp uses host-local getHours/getDate (not fixed Asia/Shanghai); derive expectation
    // from the same Date so UTC runners and local Shanghai laptops both pass.
    const now = new Date("2026-12-01T08:00:00Z");
    const pad = (value) => String(value).padStart(2, "0");
    const stampText = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const result = seed({ from: source, formalRoot, now });
    assert.equal(result.dirName, `${stampText}-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`);

    assert.ok(existsQuiet(path.join(formalRoot, result.dirName, "report.json")));
    assert.equal(lstatSync(path.join(formalRoot, "LATEST")).isSymbolicLink(), true);
    assert.equal(readlinkSync(path.join(formalRoot, "LATEST")), result.dirName);

    const indexLines = readFileSync(path.join(formalRoot, "index.jsonl"), "utf8").trim().split("\n");
    assert.equal(indexLines.length, 1);
    const entry = JSON.parse(indexLines[0]);
    assert.equal(entry.dir, result.dirName);
    assert.equal(entry.tier, "lean");
    assert.equal(entry.counts.roles, 3);
    assert.equal(entry.counts.enabledTables, 5);
    // trace 留在 inbox：晋升目录里没有 trace.zip
    assert.deepEqual(readdirSync(path.join(formalRoot, result.dirName)), ["report.json"]);
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(outer, { recursive: true, force: true });
  }
});

test("SC-08 seed：符号链接失败退化为单行目录名；index.jsonl 再增一行", () => {
  const source = mkdtempSync(path.join(os.tmpdir(), "wpt-seed-src2-"));
  const outer = mkdtempSync(path.join(os.tmpdir(), "wpt-seed-dst2-"));
  const formalRoot = path.join(outer, "page-trends");
  try {
    writeFileSync(path.join(source, "report.json"), JSON.stringify(reportFixture({ gitSha: "d".repeat(40), instanceGitSha: "d".repeat(40) })), "utf8");
    const brokenSymlink = () => {
      throw new Error("EPERM: mock 拒绝创建符号链接");
    };
    const first = seed({ from: source, formalRoot, now: new Date("2026-12-01T09:00:00Z"), symlinkImpl: brokenSymlink });
    assert.equal(lstatSync(path.join(formalRoot, "LATEST")).isSymbolicLink(), false);
    assert.equal(readFileSync(path.join(formalRoot, "LATEST"), "utf8"), `${first.dirName}\n`);
    assert.equal(readdirSync(path.join(formalRoot, first.dirName)).length, 1, "退化指针时不复制第二份 report.json 以外的文件");

    const lines = readFileSync(path.join(formalRoot, "index.jsonl"), "utf8").trim().split("\n");
    assert.equal(lines.length, 1);
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(outer, { recursive: true, force: true });
  }
});

test("SC-08 seed：报告命中口令形态直接拒绝", () => {
  const source = mkdtempSync(path.join(os.tmpdir(), "wpt-seed-sec-"));
  try {
    const bad = reportFixture();
    bad.series[0].samples[0].note = "lucy_admin_password=hunter2";
    writeFileSync(path.join(source, "report.json"), JSON.stringify(bad), "utf8");
    assert.throws(() => seed({ from: source, formalRoot: path.join(source, "out") }), /口令/);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

function existsQuiet(p) {
  try {
    readFileSync(p, "utf8");
    return true;
  } catch {
    return false;
  }
}

void symlinkSync;
void mkdirSync;
