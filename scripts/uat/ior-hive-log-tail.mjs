#!/usr/bin/env node
/**
 * REQ-0219 fixture DBL：HiveServer2 容器日志抓取助手。
 *
 * 用法：
 *   node scripts/uat/ior-hive-log-tail.mjs --since 2026-12-10T02:00:00Z [--until ...] [--grep UAT_IOR] [--container lucy-uat-hive-hs2] [--out file.json]
 * 环境变量：IOR_HIVE_CONTAINER（默认 lucy-uat-hive-hs2）。
 * 输出 JSON：{container, since, until, lines[], statements[]}，statements 是从日志行里启发式提取的
 * 实际 SQL（`Executing command(queryId=...): <sql>` 等 HS2 常见行），仅作 DBL oracle 的候选，须人工抽检。
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function extractStatements(lines) {
  const out = [];
  for (const line of lines) {
    const m = line.match(/Executing command\(queryId=([^)]*)\):\s*(.+)$/) || line.match(/Compiling command\(queryId=([^)]*)\):\s*(.+)$/);
    if (m) out.push({ queryId: m[1], sql: m[2].trim(), phase: line.includes("Executing") ? "execute" : "compile" });
  }
  return out;
}

export function filterLines(lines, grep) {
  if (!grep) return lines;
  const re = new RegExp(grep);
  return lines.filter((l) => re.test(l));
}

export function collectHiveLogs({ container, since, until, grep, run = execFileSync } = {}) {
  const args = ["logs", "--timestamps"];
  if (since) args.push("--since", since);
  if (until) args.push("--until", until);
  args.push(container);
  // docker logs 把容器 stderr 写到自身 stderr，故两路合并
  const buf = run("sh", ["-c", `docker ${args.map((a) => `'${a}'`).join(" ")} 2>&1`], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024
  });
  const lines = filterLines(String(buf).split("\n").filter(Boolean), grep);
  return { container, since: since || null, until: until || null, grep: grep || null, lines, statements: extractStatements(lines) };
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--since") o.since = argv[++i];
    else if (k === "--until") o.until = argv[++i];
    else if (k === "--grep") o.grep = argv[++i];
    else if (k === "--container") o.container = argv[++i];
    else if (k === "--out") o.out = argv[++i];
  }
  return o;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const a = parseArgs(process.argv.slice(2));
  const container = a.container || process.env.IOR_HIVE_CONTAINER || "lucy-uat-hive-hs2";
  const res = collectHiveLogs({ container, since: a.since, until: a.until, grep: a.grep });
  const text = JSON.stringify(res, null, 2);
  if (a.out) writeFileSync(a.out, text);
  else console.log(text);
}
