#!/usr/bin/env node
/**
 * uat-anti-greenwash-gate.mjs — REQ-0317 静态防回潮门禁。
 *
 * 递归扫描 scripts/uat/**\/*.{mjs,js,mts,ts,py}（排除 __tests__/ 与 *.test.*），拦截三类洗绿反模式：
 *   1. single-status-exclusion：断言语句里的单一状态码负向排除（status !== 502 / != 500 / !== 503），
 *      显式排除数组预筛 `.filter(...)` 与非断言的注释行；
 *   2. broad-lt-500：`.status < 500` 宽泛断言（放行 4xx）；
 *   3. docker-inspect-only-restart：同时出现 docker inspect 与 RestartCount/State.StartedAt，
 *      却未引用 process-continuity-gate / stability-sentinel / req0310-continuity 的脚本。
 *
 * 唯一行内豁免语法：JS/TS 用 `// anti-greenwash-allow: <rule> (<non-empty reason>)`，
 * Python 用 `# anti-greenwash-allow: <rule> (<non-empty reason>)`。
 *
 * 存量豁免基线（只减不增）：scripts/lint/uat-anti-greenwash-baseline.json 按 file + rule 粒度冻结；
 * 已治理 5 文件与全部新增脚本零基线豁免；原脚本修复后基线条目报 STALE 强制清理。
 *
 * 用法：node scripts/lint/uat-anti-greenwash-gate.mjs [--root <dir>] [--baseline <file>]
 * 退出码：0=通过；1=存在未基线违规 / STALE / 非法基线；2=门禁自身错误。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_UAT_DIR = "scripts/uat";
const DEFAULT_BASELINE = path.join(path.dirname(fileURLToPath(import.meta.url)), "uat-anti-greenwash-baseline.json");

export const RULES = ["single-status-exclusion", "broad-lt-500", "docker-inspect-only-restart"];

/** 已治理 5 文件：断言行零豁免，仅允许 roles-agent-scale-stress.mjs apiRetry 退避循环 1 行合法豁免。 */
export const GOVERNED_FILES = new Set([
  "scripts/uat/lib/process-continuity-gate.mjs",
  "scripts/uat/stability-sentinel.mjs",
  "scripts/uat/req0296-0297-scale-uat.mjs",
  "scripts/uat/roles-agent-scale-stress.mjs",
  "scripts/uat/ops-step-suite.mjs",
]);

const SCAN_EXTENSIONS = [".mjs", ".js", ".mts", ".ts", ".py"];
const SINGLE_STATUS_EXCLUSION_RE = /\bstatus\s*(?:!==|!=)\s*(?:500|502|503)\b/;
const BROAD_LT_500_RE = /\.status\s*<\s*500\b/;
const FILTER_PREFILTER_RE = /\.filter\s*\(/;
const DOCKER_INSPECT_RE = /\bdocker\b[\s\S]{0,160}?\binspect\b/i;
const RESTART_SIGNAL_RE = /RestartCount|State\.StartedAt/;
const CONTINUITY_REFERENCE_RE = /process-continuity-gate|stability-sentinel|req0310-continuity/;

function isPythonFile(relPath) {
  return relPath.endsWith(".py");
}

/**
 * 将注释内容替换为空格（保持字符下标与换行不变），保留字符串内容以便规则仍能识别
 * 字符串中的 `docker inspect` 等命令片段。
 */
export function maskComments(content, python = false) {
  const chars = content.split("");
  let inBlockComment = false;
  let quote = null;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    const next = content[i + 1];
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        chars[i] = " ";
        chars[i + 1] = " ";
        i += 1;
        inBlockComment = false;
      } else if (ch !== "\n") {
        chars[i] = " ";
      }
      continue;
    }
    if (quote) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (python && ch === "#") {
      while (i < content.length && content[i] !== "\n") {
        chars[i] = " ";
        i += 1;
      }
      i -= 1;
      continue;
    }
    if (!python && ch === "/" && next === "/") {
      while (i < content.length && content[i] !== "\n") {
        chars[i] = " ";
        i += 1;
      }
      i -= 1;
      continue;
    }
    if (!python && ch === "/" && next === "*") {
      chars[i] = " ";
      chars[i + 1] = " ";
      i += 1;
      inBlockComment = true;
      continue;
    }
    if (ch === '"' || ch === "'" || (!python && ch === "`")) {
      quote = ch;
      continue;
    }
    if (python && (ch === '"' || ch === "'")) {
      quote = ch;
    }
  }
  return chars.join("");
}

/** 解析并校验单行合法豁免注释：rule 精确匹配且括号内 reason 非空。 */
export function hasValidExemption(line, rule, python = false) {
  const marker = python ? "#" : "\\/\\/";
  const re = new RegExp(`${marker}\\s*anti-greenwash-allow:\\s*([a-z0-9-]+)\\s*\\(([^)]*)\\)`, "g");
  for (const match of line.matchAll(re)) {
    if (match[1] === rule && match[2].trim().length > 0) return true;
  }
  return false;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

/**
 * 扫描单个文件文本，返回违规列表（已应用行内合法豁免）。
 * @param {string} relPath 仓库相对 POSIX 路径
 * @param {string} content 文件内容
 */
export function scanText(relPath, content) {
  const python = isPythonFile(relPath);
  const masked = maskComments(content, python);
  const originalLines = content.split("\n");
  const maskedLines = masked.split("\n");
  const violations = [];

  for (let i = 0; i < maskedLines.length; i += 1) {
    const maskedLine = maskedLines[i];
    const originalLine = originalLines[i] ?? "";
    if (!maskedLine.trim()) continue;

    if (SINGLE_STATUS_EXCLUSION_RE.test(maskedLine)) {
      // 显式排除非断言的数组预筛 `.filter(...)`
      if (!FILTER_PREFILTER_RE.test(maskedLine) && !hasValidExemption(originalLine, "single-status-exclusion", python)) {
        violations.push({
          file: relPath,
          rule: "single-status-exclusion",
          line: i + 1,
          detail: `单一状态码负向排除洗绿：${originalLine.trim().slice(0, 160)}`,
        });
      }
    }

    if (BROAD_LT_500_RE.test(maskedLine)) {
      if (!hasValidExemption(originalLine, "broad-lt-500", python)) {
        violations.push({
          file: relPath,
          rule: "broad-lt-500",
          line: i + 1,
          detail: `宽泛 status < 500 断言（放行 4xx）：${originalLine.trim().slice(0, 160)}`,
        });
      }
    }
  }

  // Rule 3（文件级）：docker inspect + RestartCount/State.StartedAt 且无进程连续性门禁引用
  const dockerMatch = DOCKER_INSPECT_RE.exec(masked);
  if (dockerMatch && RESTART_SIGNAL_RE.test(masked)) {
    if (!CONTINUITY_REFERENCE_RE.test(content)) {
      const restartIndex = RESTART_SIGNAL_RE.exec(masked)?.index ?? dockerMatch.index;
      violations.push({
        file: relPath,
        rule: "docker-inspect-only-restart",
        line: lineNumberAt(masked, dockerMatch.index ?? restartIndex),
        detail: "仅用 docker inspect RestartCount/State.StartedAt 判断重启，未引用进程连续性门禁（容器内 supervisor 重启不可见）",
      });
    }
  }

  violations.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
  return violations;
}

function isScannableFile(name) {
  if (name.includes(".test.")) return false;
  return SCAN_EXTENSIONS.some((ext) => name.endsWith(ext));
}

function* walkUatFiles(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walkUatFiles(full);
    } else if (entry.isFile() && isScannableFile(entry.name)) {
      yield full;
    }
  }
}

export function scanDirectory(rootDir = REPO_ROOT, uatDir = DEFAULT_UAT_DIR) {
  const absUat = path.resolve(rootDir, uatDir);
  if (!existsSync(absUat)) return { scannedFiles: 0, violations: [] };
  const files = [...walkUatFiles(absUat)].sort();
  const violations = [];
  for (const file of files) {
    const rel = path.relative(rootDir, file).split(path.sep).join("/");
    violations.push(...scanText(rel, readFileSync(file, "utf8")));
  }
  return { scannedFiles: files.length, violations };
}

export function loadBaseline(baselinePath = DEFAULT_BASELINE) {
  const raw = JSON.parse(readFileSync(baselinePath, "utf8"));
  const entries = Array.isArray(raw) ? raw : Array.isArray(raw?.entries) ? raw.entries : null;
  if (!entries) throw new Error(`baseline ${baselinePath} 缺少 entries 数组`);
  return entries.map((entry) => ({
    file: typeof entry?.file === "string" ? entry.file.split(path.sep).join("/").replace(/^\.\//, "") : null,
    rule: typeof entry?.rule === "string" ? entry.rule : null,
  }));
}

function violationKey(file, rule) {
  return `${file}::${rule}`;
}

export function evaluateAntiGreenwash({
  rootDir = REPO_ROOT,
  uatDir = DEFAULT_UAT_DIR,
  baselineEntries = [],
} = {}) {
  const { scannedFiles, violations } = scanDirectory(rootDir, uatDir);
  const normalizedBaseline = [];
  const invalidBaseline = [];

  for (const entry of baselineEntries) {
    const file = typeof entry?.file === "string" ? entry.file.split(path.sep).join("/").replace(/^\.\//, "") : null;
    const rule = typeof entry?.rule === "string" ? entry.rule : null;
    if (!file || !rule || !RULES.includes(rule)) {
      invalidBaseline.push({ file, rule, reason: "基线条目缺少合法 file/rule" });
      continue;
    }
    if (GOVERNED_FILES.has(file)) {
      invalidBaseline.push({
        file,
        rule,
        reason: "已治理 5 文件与新增脚本零基线豁免，禁止写入基线",
      });
      continue;
    }
    normalizedBaseline.push({ file, rule });
  }

  const baselineKeys = new Set(normalizedBaseline.map((e) => violationKey(e.file, e.rule)));
  const actualKeys = new Set();
  const unresolved = [];
  const suppressed = [];

  for (const v of violations) {
    const key = violationKey(v.file, v.rule);
    actualKeys.add(key);
    if (GOVERNED_FILES.has(v.file)) {
      unresolved.push({ ...v, reason: "governed-file-zero-baseline" });
    } else if (baselineKeys.has(key)) {
      suppressed.push(v);
    } else {
      unresolved.push({ ...v, reason: "unbaselined" });
    }
  }

  const stale = [];
  const seenStale = new Set();
  for (const entry of normalizedBaseline) {
    const key = violationKey(entry.file, entry.rule);
    if (!actualKeys.has(key) && !seenStale.has(key)) {
      seenStale.add(key);
      stale.push({ file: entry.file, rule: entry.rule });
    }
  }

  return {
    scannedFiles,
    violations,
    suppressed,
    unresolved,
    stale,
    invalidBaseline,
    ok: unresolved.length === 0 && stale.length === 0 && invalidBaseline.length === 0,
  };
}

export function main(argv = process.argv.slice(2)) {
  let rootArg = null;
  let baselinePath = DEFAULT_BASELINE;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root") rootArg = argv[++i];
    else if (argv[i] === "--baseline") baselinePath = argv[++i];
    else {
      console.error(`[uat-anti-greenwash] unknown argument: ${argv[i]}`);
      process.exit(2);
    }
  }

  const rootDir = rootArg ? (path.isAbsolute(rootArg) ? rootArg : path.join(REPO_ROOT, rootArg)) : REPO_ROOT;
  let baselineEntries;
  try {
    baselineEntries = loadBaseline(path.resolve(baselinePath));
  } catch (err) {
    console.error(`[uat-anti-greenwash] 读取基线失败：${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }

  const result = evaluateAntiGreenwash({ rootDir, uatDir: DEFAULT_UAT_DIR, baselineEntries });
  if (!result.ok) {
    for (const invalid of result.invalidBaseline) {
      console.error(`[uat-anti-greenwash][INVALID-BASELINE] ${invalid.file ?? "?"} ${invalid.rule ?? "?"} — ${invalid.reason}`);
    }
    for (const v of result.unresolved) {
      console.error(`[uat-anti-greenwash][FAIL:${v.rule}] ${v.file}:${v.line} — ${v.detail}`);
    }
    for (const s of result.stale) {
      console.error(`[uat-anti-greenwash][STALE] ${s.file} ${s.rule} — 原脚本已修复，请从 uat-anti-greenwash-baseline.json 移除该条目`);
    }
    console.error(
      `[uat-anti-greenwash] FAIL：扫描 ${result.scannedFiles} 个文件；未基线违规 ${result.unresolved.length}；STALE ${result.stale.length}；非法基线 ${result.invalidBaseline.length}`,
    );
    process.exit(1);
  }

  console.log(
    `[uat-anti-greenwash] PASS：扫描 ${result.scannedFiles} 个文件；基线内历史违规 ${result.suppressed.length}；无新增洗绿反模式`,
  );
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) main();
