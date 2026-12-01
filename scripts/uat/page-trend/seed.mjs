/**
 * REQ-0146 — page-trend seed 命令：把一次跑次的小报告晋升到 git 内趋势目录（D15/SC-08）。
 *
 *   npm run perf:page-trend:seed -- --from inbox/webui-page-trends/<run>
 *
 * 拒绝：headless、filtered、failures > 0、worktreeGitDirty 为真、instanceGitSha
 * 与工作树 gitSha 不一致。只复制不含口令的 report.json；trace 等大文件留在 inbox。
 * LATEST 是指向该目录的符号链接；创建失败退化为单行目录名；不另写第二份 report.json。
 */

import { existsSync, readFileSync, appendFileSync, copyFileSync, mkdirSync } from "node:fs";
import { rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REPORT_SCHEMA } from "./runner.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const FORMAL_ROOT = path.join(REPO_ROOT, "docs", "qa", "perf-baselines", "page-trends");

/** 报告里不允许出现的口令形态（报告由 runner 生成本不该有；晋升前再拦一次）。 */
const SECRET_PATTERNS = [
  /"password"\s*:/i,
  /lucy_admin_password/i,
  /Bearer\s+[A-Za-z0-9._\-+=/]{16,}/i
];

export function seedRefusals(report) {
  const refusals = [];
  if (report.schema !== REPORT_SCHEMA) refusals.push(`schema 不是 ${REPORT_SCHEMA}`);
  if (report.headless === true) refusals.push("headless 跑次不得晋升");
  if (report.filtered === true) refusals.push("filtered（模块过滤）跑次不得晋升");
  if ((report.failures ?? 0) > 0) refusals.push("failures > 0 的跑次不得晋升");
  if (report.worktreeGitDirty === true) refusals.push("工作树脏的跑次不得晋升");
  if (!report.gitSha) refusals.push("报告缺少工作树 gitSha");
  if (report.gitSha && report.instanceGitSha !== report.gitSha) {
    refusals.push("instanceGitSha 与工作树 gitSha 不一致");
  }
  if (!report.counts || report.counts.roles == null || report.counts.agents == null || report.counts.enabledTables == null) {
    refusals.push("报告缺少三项计数快照");
  }
  if (!Array.isArray(report.series) || report.series.length === 0) refusals.push("报告没有任何序列");
  return refusals;
}

export function seed({ from, formalRoot = FORMAL_ROOT, now = new Date(), symlinkImpl = symlinkSync }) {
  const reportPath = path.join(from, "report.json");
  if (!existsSync(reportPath)) throw new Error(`缺样本：${reportPath} 不存在`);
  const raw = readFileSync(reportPath, "utf8");
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(raw)) throw new Error(`report.json 命中口令形态 ${pattern}；拒绝晋升`);
  }
  const report = JSON.parse(raw);
  const refusals = seedRefusals(report);
  if (refusals.length > 0) throw new Error(`拒绝晋升：${refusals.join("；")}`);

  const pad = (value) => String(value).padStart(2, "0");
  const stampText = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const dirName = `${stampText}-${report.gitSha}`;
  const destDir = path.join(formalRoot, dirName);
  mkdirSync(destDir, { recursive: true });
  copyFileSync(reportPath, path.join(destDir, "report.json"));

  mkdirSync(formalRoot, { recursive: true });
  const latestLink = path.join(formalRoot, "LATEST");
  rmSync(latestLink, { force: true });
  try {
    symlinkImpl(dirName, latestLink);
  } catch {
    writeFileSync(latestLink, `${dirName}\n`, "utf8");
  }

  appendFileSync(
    path.join(formalRoot, "index.jsonl"),
    `${JSON.stringify({
      promotedAt: now.toISOString(),
      dir: dirName,
      sourceRun: path.relative(REPO_ROOT, path.resolve(from)),
      gitSha: report.gitSha,
      instanceGitSha: report.instanceGitSha,
      tier: report.tier,
      counts: report.counts,
      rounds: report.rounds,
      status: report.relative?.status ?? "uncompared"
    })}\n`,
    "utf8"
  );
  return { dirName, destDir };
}

function parseArgs(argv) {
  const index = argv.indexOf("--from");
  return { from: index >= 0 ? argv[index + 1] : undefined };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { from } = parseArgs(process.argv.slice(2));
  if (!from) {
    console.error("usage: node scripts/uat/page-trend/seed.mjs --from inbox/webui-page-trends/<run>");
    process.exit(1);
  }
  try {
    const result = seed({ from: path.resolve(REPO_ROOT, from) });
    console.log(JSON.stringify({ ok: true, ...result, latest: "docs/qa/perf-baselines/page-trends/LATEST" }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
