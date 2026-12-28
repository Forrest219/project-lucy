#!/usr/bin/env node

/**
 * Static gate: design-system debt baseline (REQ-0123 / Batch A).
 *
 * Rules DS-R1–R7 keep inventory honest with a per-file baseline that may only
 * shrink. Clearing the baseline (Batch B–D) turns each rule into zero-tolerance.
 *
 * Spec: docs/specs/lucy-20261128-design-system-enforcement-and-primitives-spec.md
 */

import { pageContextCounts } from "./lint-page-context.mjs";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webuiRoot = path.resolve(scriptDir, "..");
const BASELINE_PATH = path.join(scriptDir, "design-system-baseline.json");

const PALETTE_RE =
  /(?<![-\w])(?:bg|text|border)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}(?![-\w])/g;
const HEX_RE = /#[0-9a-fA-F]{3,8}\b/g;
/* REQ-0214 SC-06: raw rgb()/rgba()/hsl()/hsla() in pages/components/lib/app. */
const RGB_RE = /\b(?:rgba?|hsla?)\(/g;
const BORDER_BORDER_RE = /(?<![-\w])border-border(?![-\w])/g;
const BG_BG_RE = /(?<![-\w])bg-bg(?![-\w])/g;
const CONFIRM_RE = /\bwindow\.confirm\s*\(|(?<![.\w])confirm\s*\(/g;
const Z_ARB_RE = /\bz-\[\d+\]/g;
const Z51_RE = /z-index:\s*51\b/g;
const LOADING_RE = /加载中/;
const BUTTONISH_LOADING_RE =
  /(保存|提交|启动|删除|撤销|发布|上传|同步|重建|连接|写入|导出|导入|重试|确认).{0,4}中/;
const TABLE_OPEN_RE = /<table\b[^>]*>/g;

const RULE_IDS = ["DS-R1", "DS-R2", "DS-R3", "DS-R4", "DS-R5", "DS-R6", "DS-R7"];
const guidance = {
  "DS-R6": "页头徽章不展示时区，请在数据区随有效时间标注（页面布局 §2.1）",
  "DS-R7": "指标主值不能嵌入操作控件，请使用筛选栏或行内入口（指标卡 §2）"
};

export function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

/** Blank out :root / @theme blocks so token definitions are not flagged. */
export function stripThemeBlocks(text) {
  return text
    .replace(/:root\s*\{[\s\S]*?\n\}/g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/@theme\s*\{[\s\S]*?\n\}/g, (m) => m.replace(/[^\n]/g, " "));
}

function isTestFile(rel) {
  return rel.includes("/__tests__/") || /\.test\.(ts|tsx|mjs|js)$/.test(rel);
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "__tests__") continue;
      out.push(...walk(abs));
    } else if (/\.(ts|tsx|css)$/.test(entry.name) && !isTestFile(entry.name)) {
      out.push(abs);
    }
  }
  return out;
}

export function collectDesignSystemFiles(root = webuiRoot) {
  return walk(path.join(root, "src"))
    .map((abs) => path.relative(root, abs).split(path.sep).join("/"))
    .filter((rel) => {
      if (rel.startsWith("src/pages/") || rel.startsWith("src/components/") || rel.startsWith("src/lib/")) {
        return true;
      }
      return rel === "src/app/app.css" || rel.startsWith("src/app/");
    })
    .sort();
}

export function countMatches(text, re) {
  return (text.match(re) || []).length;
}

export function countBareTables(text) {
  let n = 0;
  for (const match of text.matchAll(TABLE_OPEN_RE)) {
    const win = text.slice(match.index, match.index + Math.max(match[0].length, 240));
    if (/pl-data-grid|pl-markdown-table|DataGrid/.test(win)) continue;
    n += 1;
  }
  return n;
}

export function countLoadingPlaceholders(text) {
  let n = 0;
  for (const line of text.split("\n")) {
    if (!LOADING_RE.test(line)) continue;
    if (BUTTONISH_LOADING_RE.test(line)) continue;
    if (/正在加载/.test(line)) continue;
    n += 1;
  }
  return n;
}

export function countDsR1(rel, raw) {
  const text = stripComments(raw);
  if (rel.endsWith(".css")) {
    const cleaned = stripThemeBlocks(text);
    return (
      countMatches(cleaned, PALETTE_RE) +
      countMatches(cleaned, HEX_RE) +
      countMatches(cleaned, RGB_RE) +
      countMatches(cleaned, BORDER_BORDER_RE) +
      countMatches(cleaned, BG_BG_RE)
    );
  }
  return (
    countMatches(text, PALETTE_RE) +
    countMatches(text, HEX_RE) +
    countMatches(text, RGB_RE) +
    countMatches(text, BORDER_BORDER_RE) +
    countMatches(text, BG_BG_RE)
  );
}

export function countDsR2(rel, raw) {
  if (rel.endsWith(".css")) return 0;
  return countMatches(stripComments(raw), CONFIRM_RE);
}

export function countDsR3(rel, raw) {
  if (!(rel.startsWith("src/pages/") || rel.startsWith("src/components/"))) return 0;
  if (rel === "src/components/MarkdownPreview.tsx") return 0;
  return countBareTables(stripComments(raw));
}

export function countDsR4(rel, raw) {
  const text = stripComments(raw);
  if (rel.endsWith(".css")) {
    return countMatches(stripThemeBlocks(text), Z51_RE) + countMatches(text, Z_ARB_RE);
  }
  if (!(rel.startsWith("src/pages/") || rel.startsWith("src/components/"))) return 0;
  return countMatches(text, Z_ARB_RE);
}

export function countDsR5(rel, raw) {
  if (!rel.startsWith("src/pages/")) return 0;
  return countLoadingPlaceholders(stripComments(raw));
}

const COUNTERS = {
  "DS-R1": countDsR1,
  "DS-R2": countDsR2,
  "DS-R3": countDsR3,
  "DS-R4": countDsR4,
  "DS-R5": countDsR5
};

export function scanViolations(root = webuiRoot) {
  /** @type {Record<string, Record<string, number>>} */
  const rules = Object.fromEntries(RULE_IDS.map((id) => [id, {}]));
  const sources = new Map(collectDesignSystemFiles(root).map(rel => [rel, readFileSync(path.join(root, rel), "utf8")]));
  for (const [rel, raw] of sources) {
    const context = pageContextCounts(rel, raw, sources);
    for (const id of RULE_IDS) {
      const n = context[id] ?? COUNTERS[id](rel, raw);
      if (n > 0) rules[id][rel] = n;
    }
  }
  return rules;
}

export function checkAgainstBaseline(actual, baseline) {
  const problems = [];
  const baselineRules = baseline?.rules ?? {};
  for (const id of RULE_IDS) {
    const actualFiles = actual[id] ?? {};
    const baseFiles = baselineRules[id]?.files ?? {};
    const allRels = new Set([...Object.keys(actualFiles), ...Object.keys(baseFiles)]);
    for (const rel of [...allRels].sort()) {
      const got = actualFiles[rel] ?? 0;
      const max = baseFiles[rel] ?? 0;
      if (got > max) {
        problems.push(
          `${id} ${rel}: 违规 ${got} 处，基线 ${max}（只减不增；新增违规必须清零或不得引入）${guidance[id] ? " " + guidance[id] : ""}`
        );
      } else if (got < max) {
        problems.push(
          `${id} ${rel}: 违规已降至 ${got}，基线仍为 ${max}（请同步调低 webui/scripts/design-system-baseline.json）`
        );
      }
    }
  }
  return problems;
}

export function buildBaselineDocument(actual, meta = {}) {
  return {
    version: 1,
    generatedAt: meta.generatedAt ?? new Date().toISOString().slice(0, 10),
    baselineCommit: meta.baselineCommit ?? "8057bf76",
    note: "Per-file counts for DS-R1–R7. Counts may only decrease; update this file when fixing debt.",
    rules: Object.fromEntries(
      RULE_IDS.map((id) => [
        id,
        {
          files: Object.fromEntries(
            Object.entries(actual[id] ?? {})
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([rel, n]) => [rel, n])
          )
        }
      ])
    )
  };
}

export function main(argv = process.argv.slice(2)) {
  const writeBaseline = argv.includes("--write-baseline");
  const actual = scanViolations();

  if (writeBaseline) {
    const doc = buildBaselineDocument(actual);
    writeFileSync(BASELINE_PATH, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    console.log(`Wrote ${BASELINE_PATH}`);
    return;
  }

  if (!existsSync(BASELINE_PATH)) {
    console.error(`Missing baseline: ${BASELINE_PATH} (run with --write-baseline once)`);
    process.exit(1);
  }

  const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
  const problems = checkAgainstBaseline(actual, baseline);
  if (problems.length > 0) {
    console.error("Design system lint failed.\n");
    for (const p of problems) console.error(`  - ${p}`);
    console.error("\nSpec: docs/specs/lucy-20261128-design-system-enforcement-and-primitives-spec.md §2.2");
    process.exit(1);
  }

  const totals = RULE_IDS.map((id) => {
    const n = Object.values(actual[id] ?? {}).reduce((a, b) => a + b, 0);
    return `${id}=${n}`;
  }).join(" ");
  console.log(`Design system lint passed (${totals}).`);
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) main();
