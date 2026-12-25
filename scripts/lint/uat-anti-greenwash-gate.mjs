#!/usr/bin/env node
/**
 * uat-anti-greenwash-gate.mjs — 扫描 scripts/uat 防 503/5xx 洗绿与裸 docker inspect 重启判据。
 *
 * 用法：node scripts/lint/uat-anti-greenwash-gate.mjs
 * 退出码：0=通过；1=违规或基线 STALE；2=门禁自身错误。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_BASELINE = path.join(path.dirname(fileURLToPath(import.meta.url)), "uat-anti-greenwash-baseline.json");
const SCAN_EXT = new Set([".mjs", ".js", ".mts", ".ts", ".py"]);
const GOVERNED = new Set([
  "scripts/uat/lib/process-continuity-gate.mjs",
  "scripts/uat/stability-sentinel.mjs",
  "scripts/uat/req0296-0297-scale-uat.mjs",
  "scripts/uat/roles-agent-scale-stress.mjs",
  "scripts/uat/ops-step-suite.mjs",
]);
const CONTINUITY_REFS = ["process-continuity-gate", "stability-sentinel", "req0310-continuity"];
const ALLOW_RE = /(?:\/\/|#)\s*anti-greenwash-allow:\s*([a-z0-9-]+)\s+\(([^)]+)\)/;
const SINGLE_STATUS_RE = /\bstatus\s*!={1,2}\s*50[023]\b/;
const BROAD_LT_500_RE = /\.status\s*<\s*500\b/;

function isTestFile(rel) {
  return rel.includes("/__tests__/") || /\.test\./.test(path.basename(rel));
}

function walk(dir, acc = []) {
  let entries = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const name of entries) {
    const abs = path.join(dir, name);
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(abs, acc);
    else if (SCAN_EXT.has(path.extname(name))) acc.push(abs);
  }
  return acc;
}

function stripComment(line) {
  const trimmed = line.trim();
  if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("*")) return "";
  return line.replace(/\/\/.*$/, "").replace(/#.*$/, "");
}

function allowRule(line) {
  const m = line.match(ALLOW_RE);
  if (!m) return null;
  if (!m[2] || !m[2].trim()) return null;
  return m[1];
}

function isFilterPrefilter(line) {
  return /\.filter\s*\(/.test(line) && SINGLE_STATUS_RE.test(line) && /\.every\s*\(/.test(line) && /status\s*===\s*200/.test(line);
}

function scanFile(rel, text) {
  const violations = [];
  const lines = text.split(/\r?\n/);
  const hasContinuityRef = CONTINUITY_REFS.some((token) => text.includes(token));
  const hasDockerInspect = /docker inspect/.test(text) || (/\bdocker\b/.test(text) && /['"]inspect['"]/.test(text));
  const hasRestartSignal = /RestartCount/.test(text) || /State\.StartedAt/.test(text);

  lines.forEach((line, idx) => {
    const allowed = allowRule(line);
    const code = stripComment(line);
    if (!code.trim()) return;
    if (SINGLE_STATUS_RE.test(code) && !isFilterPrefilter(code)) {
      if (allowed !== "single-status-exclusion") {
        violations.push({ file: rel, rule: "single-status-exclusion", line: idx + 1, text: line.trim() });
      }
    }
    if (BROAD_LT_500_RE.test(code)) {
      if (allowed !== "broad-lt-500") {
        violations.push({ file: rel, rule: "broad-lt-500", line: idx + 1, text: line.trim() });
      }
    }
  });

  if (hasDockerInspect && hasRestartSignal && !hasContinuityRef) {
    violations.push({
      file: rel,
      rule: "docker-inspect-only-restart",
      line: 1,
      text: "docker inspect + RestartCount/State.StartedAt without process continuity gate",
    });
  }
  return violations;
}

export function evaluateAntiGreenwash({
  repoRoot = REPO_ROOT,
  baseline = null,
  baselinePath = DEFAULT_BASELINE,
} = {}) {
  const loaded = baseline ?? JSON.parse(readFileSync(baselinePath, "utf8"));
  const exemptions = Array.isArray(loaded?.exemptions) ? loaded.exemptions : [];
  const exemptKey = new Set(exemptions.map((e) => `${e.file}::${e.rule}`));
  const uatRoot = path.join(repoRoot, "scripts/uat");
  const files = walk(uatRoot);
  const raw = [];
  for (const abs of files) {
    const rel = path.relative(repoRoot, abs).split(path.sep).join("/");
    if (isTestFile(rel)) continue;
    const text = readFileSync(abs, "utf8");
    raw.push(...scanFile(rel, text));
  }

  const seenExempt = new Set();
  const violations = [];
  for (const v of raw) {
    const key = `${v.file}::${v.rule}`;
    const governed = GOVERNED.has(v.file);
    if (!governed && exemptKey.has(key)) {
      seenExempt.add(key);
      continue;
    }
    violations.push(v);
  }

  const stale = [];
  for (const e of exemptions) {
    const key = `${e.file}::${e.rule}`;
    if (GOVERNED.has(e.file) || !seenExempt.has(key)) {
      stale.push({ file: e.file, rule: e.rule, reason: GOVERNED.has(e.file) ? "governed file cannot be baselined" : "STALE" });
    }
  }

  return {
    ok: violations.length === 0 && stale.length === 0,
    scanned: files.length,
    violations,
    stale,
  };
}

export function main(argv = process.argv.slice(2)) {
  let baselinePath = DEFAULT_BASELINE;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--baseline") baselinePath = argv[++i];
    else {
      console.error(`[uat-anti-greenwash-gate] unknown argument: ${argv[i]}`);
      process.exit(2);
    }
  }
  const result = evaluateAntiGreenwash({ baselinePath });
  if (!result.ok) {
    console.error(`[uat-anti-greenwash-gate] FAIL：${result.violations.length} 违规，${result.stale.length} STALE`);
    for (const v of result.violations) {
      console.error(`  ${v.file}:${v.line} ${v.rule} ${v.text}`);
    }
    for (const s of result.stale) {
      console.error(`  STALE ${s.file} ${s.rule} (${s.reason})`);
    }
    process.exit(1);
  }
  console.log(`[uat-anti-greenwash-gate] PASS：扫描完成，无基线外违规`);
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) main();
