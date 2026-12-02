/**
 * REQ-0146 — page-trend compare 命令。
 *
 *   npm run perf:page-trend:compare -- --report inbox/webui-page-trends/<run>/report.json
 *
 * 解析 docs/qa/perf-baselines/page-trends/LATEST 指针后读上一份正式小报告做对照。
 * 相对判定只读浏览器 primaryReadyMs 的 p95（D11）。warn 时仍退出 0（D12）。
 * 非零退出只用于缺样本（没有可对比的当前报告）。
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareReports } from "./stats.mjs";
import { resolveLatestReport, REPORT_SCHEMA } from "./runner.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function parseArgs(argv) {
  const get = (flag) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  return { report: get("--report") };
}

/** 缺省取 inbox/webui-page-trends 下最新目录里的 report.json；没有则报缺样本。 */
function latestRunReport() {
  const root = path.join(REPO_ROOT, "inbox", "webui-page-trends");
  if (!existsSync(root)) return null;
  const entries = [];
  for (const name of readdirSync(root)) {
    const reportPath = path.join(root, name, "report.json");
    if (existsSync(reportPath)) entries.push({ mtime: statSync(path.join(root, name)).mtimeMs, reportPath });
  }
  if (entries.length === 0) return null;
  entries.sort((a, b) => b.mtime - a.mtime);
  return entries[0].reportPath;
}

export function runCompare({ reportPath, previousPath }) {
  const current = JSON.parse(readFileSync(reportPath, "utf8"));
  if (current.schema !== REPORT_SCHEMA) throw new Error(`当前报告 schema 不是 ${REPORT_SCHEMA}：${current.schema}`);
  let previous = null;
  if (previousPath && existsSync(previousPath)) {
    previous = JSON.parse(readFileSync(previousPath, "utf8"));
  }
  const verdict = compareReports(current, previous);
  return { verdict, previousPath: previousPath ?? null };
}

async function main() {
  const { report } = parseArgs(process.argv.slice(2));
  const currentPath = report ?? latestRunReport();
  if (!currentPath || !existsSync(currentPath)) {
    console.error("缺样本：没有可对比的当前报告（--report 或 inbox/webui-page-trends 下最新 report.json）");
    process.exit(1);
  }
  const previousPath = resolveLatestReport();
  const { verdict } = runCompare({ reportPath: currentPath, previousPath });
  console.log(JSON.stringify({ current: currentPath, previous: previousPath, ...verdict }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
