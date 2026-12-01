#!/usr/bin/env node
/**
 * REQ-0146 SC-03 单测：tab-inventory.json 覆盖 webui/src 里每个含 role="tab" 的
 * 源文件与其中每个 tablist。漏文件或漏 tablist → 失败。measure 行必须有 tab 键；
 * deferred 行 reason 非空。时间范围 tablist 必须是 measure。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const INVENTORY = JSON.parse(readFileSync(path.join(REPO_ROOT, "scripts/uat/page-trend/tab-inventory.json"), "utf8"));

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

/** 静态扫描：每个源文件里 role="tablist" 的出现次数与 role="tab"（精确引号）出现次数。 */
function scanTablists() {
  const files = walk(path.join(REPO_ROOT, "webui", "src"));
  const found = new Map();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (!text.includes('role="tab"')) continue;
    const tablists = (text.match(/role="tablist"/g) ?? []).length;
    const tabs = (text.match(/role="tab"/g) ?? []).length;
    found.set(path.relative(REPO_ROOT, file).split(path.sep).join("/"), { tablists, tabs });
  }
  return found;
}

test("SC-03 每个含 role=\"tab\" 的源文件都有清单行，且行数等于 tablist 数", () => {
  const scanned = scanTablists();
  assert.ok(scanned.size > 0, "扫描应找到含 role=tab 的源文件");
  const rowsBySource = new Map();
  for (const row of INVENTORY.rows) {
    rowsBySource.set(row.source, (rowsBySource.get(row.source) ?? 0) + 1);
  }
  for (const [source, { tablists }] of scanned) {
    assert.ok(rowsBySource.has(source), `漏文件：${source} 含 role="tab" 但清单没有行`);
    assert.equal(
      rowsBySource.get(source),
      tablists,
      `${source} 有 ${tablists} 个 tablist，清单只登记了 ${rowsBySource.get(source)} 行`
    );
  }
});

test("SC-03 清单行不指向不含 role=\"tab\" 的文件", () => {
  const scanned = scanTablists();
  for (const row of INVENTORY.rows) {
    assert.ok(scanned.has(row.source), `清单行 ${row.source} 的源文件里没有 role="tab"`);
  }
});

test("SC-03 measure 行必须有非空 tab 键数组；deferred 行 reason 非空", () => {
  for (const row of INVENTORY.rows) {
    assert.ok(row.source && row.tablist, `行缺 source 或 tablist 键：${JSON.stringify(row).slice(0, 80)}`);
    if (row.mode === "measure") {
      assert.ok(Array.isArray(row.tabs) && row.tabs.length > 0, `measure 行 ${row.source}::${row.tablist} 没有 tab 键`);
      for (const tab of row.tabs) {
        assert.ok(typeof tab.key === "string" && tab.key.length > 0, `measure 行 ${row.source}::${row.tablist} 有空 tab 键`);
      }
    } else if (row.mode === "deferred") {
      assert.ok(typeof row.reason === "string" && row.reason.trim().length > 0, `deferred 行 ${row.source}::${row.tablist} reason 为空`);
    } else {
      assert.fail(`未知 mode：${row.mode}（${row.source}::${row.tablist}）`);
    }
  }
});

test("D7 时间范围 tablist（统计时间窗／统计窗口／时间窗口）必须是 measure", () => {
  const timeRangeTablists = INVENTORY.rows.filter((row) =>
    ["统计时间窗", "统计窗口", "时间窗口"].includes(row.tablist)
  );
  // 5 个：CallMonitor、AgentList、GovernanceOverview、AccessMap、Monitor
  assert.equal(timeRangeTablists.length, 5);
  for (const row of timeRangeTablists) {
    assert.equal(row.mode, "measure", `时间范围 tablist ${row.source}::${row.tablist} 不得延期`);
  }
});

test("SC-03 measure 行的 tablist 稳定键在同一个源文件内不重复；detailOf/owner 指向合法侧栏 to", () => {
  const seen = new Set();
  const NAV_TOS = new Set([
    "/overview", "/ops/calls", "/admin/usage", "/admin/ops-steps",
    "/connections", "/connections/enabled-tables",
    "/catalog", "/wiki", "/skills",
    "/publish/workbench", "/publish/history",
    "/eval/cases", "/eval/runs", "/eval/monitor", "/eval/field-questions", "/eval/security-candidates",
    "/admin/agents", "/admin/tokens", "/admin/roles", "/admin/row-policies", "/admin/access-map",
    "/admin/audit", "/admin/mcp-playground", "/admin/config-audit",
    "/admin/branding", "/admin/accounts", "/admin/version"
  ]);
  for (const row of INVENTORY.rows) {
    const key = `${row.source}::${row.tablist}`;
    assert.ok(!seen.has(key), `清单键重复：${key}`);
    seen.add(key);
    if (row.detailOf != null) assert.ok(NAV_TOS.has(row.detailOf), `detailOf 不是侧栏 to：${row.detailOf}`);
    if (row.owner != null) assert.ok(NAV_TOS.has(row.owner), `owner 不是侧栏 to：${row.owner}`);
    if (row.mode === "measure") {
      assert.ok(row.owner != null || row.detailOf != null, `measure 行缺归属：${key}`);
    }
  }
});
