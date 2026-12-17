#!/usr/bin/env node
/**
 * Lucy 发版编排器（A：`/release <version>`）。
 *
 * `plan <version>`：只读预检（VERSION / HEAD / clean / 一致性 / tag），输出「能否发版 + 8 步待办 + 停止点」。
 * 真正的打 tag / push / gh release create 由人按 SKILL.md 8 步在停止点确认后执行。
 *
 * 退出码：0 READY（无阻断）；1 BLOCKED（有阻断）；2 参数错误。
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectConsistencyErrors } from "./release-consistency.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function git(args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

export function planRelease(version, root = ROOT) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    return { exitCode: 2, error: `非法版本 ${JSON.stringify(version)}，需 X.Y.Z` };
  }
  const checks = [];
  const blockers = [];

  const ver = readFileSync(path.join(root, "VERSION"), "utf8").trim();
  checks.push({ name: "VERSION", ok: ver === version, detail: `VERSION=${ver}` });
  if (ver !== version) blockers.push(`VERSION=${ver} ≠ 目标 ${version}（先改 VERSION）`);

  const head = git(["rev-parse", "HEAD"]);
  checks.push({ name: "HEAD", ok: Boolean(head), detail: head ?? "(not a git repo)" });

  const status = git(["status", "--porcelain"]);
  const dirty = status ? status.split("\n").filter(Boolean) : [];
  checks.push({ name: "clean", ok: dirty.length === 0, detail: dirty.length ? `${dirty.length} 个未提交` : "干净" });
  if (dirty.length) blockers.push(`工作区不干净（${dirty.length} 项）；发版请用干净 worktree 隔离`);

  const consistency = collectConsistencyErrors(root);
  checks.push({ name: "consistency", ok: consistency.length === 0, detail: consistency.length ? consistency.join("; ") : "CHANGELOG/台账/notes 一致" });
  blockers.push(...consistency);

  const tag = git(["rev-parse", `v${version}^{}`]);
  checks.push({ name: "tag", ok: true, detail: tag ? `v${version} 已存在 → ${tag.slice(0, 12)}` : `v${version} 未打（待打）` });

  const next = [
    `1. 写 CHANGELOG.md ## ${version}（从 scope 生成 Added/Changed/发布边界）`,
    `2. 回填 docs/releases/v${version}.json（commit 先 PENDING + gates）`,
    "3. 跑 npm run lint:release-consistency",
    "4. [停止点] 报告全 SHA / 平台 / 风险，等委托人明确同意",
    `5. 打 annotated tag v${version} → push`,
    "6. 等 tag CI（四项保护 + customer-amd64-native）",
    "7. 回填 runs[]（main push + tag run）",
    `8. gh release create v${version} --notes-file <(sed -n "/^## ${version}/,/^---/p" CHANGELOG.md)`
  ];

  return { exitCode: blockers.length === 0 ? 0 : 1, version, head, checks, blockers, next };
}

function main() {
  const [command, version] = process.argv.slice(2);
  if (command !== "plan" || !version) {
    console.error("Usage: release-runner.mjs plan <version>");
    return 2;
  }
  const result = planRelease(version);
  if (result.error) {
    console.error(`[release] ${result.error}`);
    return 2;
  }
  const ready = result.exitCode === 0;
  console.log(`\n[release] plan v${result.version} @ ${(result.head ?? "?").slice(0, 12)} — ${ready ? "READY" : "BLOCKED"}`);
  console.log("\n检查:");
  for (const c of result.checks) console.log(`  ${c.ok ? "✅" : "❌"} ${c.name}: ${c.detail}`);
  if (result.blockers.length) {
    console.log("\n阻断项:");
    for (const b of result.blockers) console.log(`  - ${b}`);
  }
  console.log("\n下一步（8 步）：");
  for (const n of result.next) console.log(`  ${n}`);
  console.log("");
  return result.exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
