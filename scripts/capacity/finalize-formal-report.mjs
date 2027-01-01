#!/usr/bin/env node
/**
 * REQ-0374 T2 — 汇总三组并发探针 JSONL，推导最保守建议值，落库机器报告（JSON/MD）、
 * 生成 webui/config/context-capacity.json 并同步更新 3 份官方 asset-authoring.md 阈值标记。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_ESTIMATOR_DIVISOR } from "../../webui/shared/context-capacity.ts";
import { DEFAULT_MATRIX_PATH } from "./probe.mjs";
import { deriveFromReportObject, summarizeCellConfidence } from "./derive-threshold.mjs";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, "../..");

const REPORT_ID = "2027-01-01-req0374-capacity-probe";
const CONFIG_VERSION = "v2027-01-01-1";

function loadJsonlCells(filePath) {
  if (!existsSync(filePath)) return [];
  const map = new Map();
  for (const line of readFileSync(filePath, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const obj = JSON.parse(line);
    map.set(`${obj.comboId}|${obj.assetType}|${obj.sizeTokens}`, obj);
  }
  return [...map.values()];
}

const matrix = JSON.parse(readFileSync(DEFAULT_MATRIX_PATH, "utf8"));
const frozenCombos = matrix.combos.map((c) => c.id);
const windowsByCombo = Object.fromEntries(matrix.combos.map((c) => [c.id, c.officialWindowTokens]));

const allCells = [];
for (const comboId of frozenCombos) {
  const cp = path.join(REPO_ROOT, `inbox/req0374-formal-${comboId}.jsonl`);
  allCells.push(...loadJsonlCells(cp));
}

allCells.sort((a, b) => {
  if (a.comboId !== b.comboId) return a.comboId.localeCompare(b.comboId);
  if (a.assetType !== b.assetType) return a.assetType.localeCompare(b.assetType);
  return a.sizeTokens - b.sizeTokens;
});

const totalSessions = allCells.reduce(
  (acc, c) =>
    acc +
    (c.buckets.front?.attempts ?? 0) +
    (c.buckets.mid?.attempts ?? 0) +
    (c.buckets.tail?.attempts ?? 0),
  0
);

const measuredAt = new Date().toISOString();
const report = {
  reportId: REPORT_ID,
  matrixId: matrix.matrixId,
  measuredAt,
  mcpProfile: matrix.mcpProfile,
  samplingProfile: matrix.sampling,
  estimatorDivisor: DEFAULT_ESTIMATOR_DIVISOR,
  seed: matrix.sampling.baseSeed,
  frozenCombos,
  executedCombos: [...new Set(allCells.map((c) => c.comboId))],
  missingCombos: frozenCombos.filter((id) => !allCells.some((c) => c.comboId === id)),
  assetTypes: matrix.assetTypes,
  windowsByCombo,
  combosMeta: matrix.combos,
  totalSessions,
  hardCapSessions: matrix.sampling.hardCapSessions,
  stoppedReason: null,
  cells: allCells,
  confidenceSummary: allCells.map(summarizeCellConfidence)
};

const derived = deriveFromReportObject(report);
report.derivation = derived;

const reviewsDir = path.join(REPO_ROOT, "docs/reviews");
mkdirSync(reviewsDir, { recursive: true });
const reportJsonPath = path.join(reviewsDir, `${REPORT_ID}.json`);
writeFileSync(reportJsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(`Wrote machine report: ${reportJsonPath}`);

if (!derived.ok) {
  console.error(`Derivation FAILED (${derived.code}): ${derived.message}`);
  process.exit(1);
}

const v = derived.value;
const configObj = {
  configVersion: CONFIG_VERSION,
  reportId: v.reportId,
  matrixId: v.matrixId,
  measuredAt: v.measuredAt,
  estimatorDivisor: v.estimatorDivisor,
  recommendTokens: v.recommendTokens,
  decidedBy: v.decidedBy,
  binding: v.binding,
  staleAfterDays: 90
};

const configPath = path.join(REPO_ROOT, "webui/config/context-capacity.json");
writeFileSync(configPath, JSON.stringify(configObj, null, 2) + "\n", "utf8");
console.log(`Wrote config: ${configPath} (recommendTokens=${v.recommendTokens}, binding=${v.binding}, decidedBy=${v.decidedBy.join(",")})`);

// Update 3 official asset-authoring.md copies with exact threshold marker
const authoringPaths = [
  "skills/lucy-ops/asset-authoring.md",
  "config/skills/lucy-ops/asset-authoring.md",
  "webui/config/ops-evidence/skills/lucy-ops/asset-authoring.md"
];
for (const rel of authoringPaths) {
  const full = path.join(REPO_ROOT, rel);
  const src = readFileSync(full, "utf8");
  const next = src.replace(
    /<!-- capacity-threshold:[^>]+ -->/g,
    `<!-- capacity-threshold:${v.recommendTokens} -->`
  );
  writeFileSync(full, next, "utf8");
}
console.log(`Updated threshold marker to ${v.recommendTokens} in 3 official asset-authoring.md copies.`);

// Generate human-readable Markdown summary
const mdLines = [
  `# REQ-0374 容量探针正式采集报告（${REPORT_ID}）`,
  "",
  `- 采集时间：${measuredAt}`,
  `- 矩阵 ID：\`${matrix.matrixId}\``,
  `- 采样配置：方案 A（每位置桶 ${matrix.sampling.validPerBucket} 有效样本 / 单元格 15 样本；每桶失败 ≤ ${matrix.sampling.maxBucketFailures} 且单元格总失败 ≤ ${matrix.sampling.maxCellFailures}；总会话数 ${totalSessions}）`,
  `- 估算除数：\`${v.estimatorDivisor}\`（UTF-8 字节 / ${v.estimatorDivisor} 向上取整）`,
  `- **推导建议值**：**\`${v.recommendTokens}\` estTokens**（约 ${Math.round((v.recommendTokens * v.estimatorDivisor) / 1024)} KB UTF-8）`,
  `- 决定边界：\`${v.binding}\`（\`decidedBy\`: ${v.decidedBy.map((x) => `\`${x}\``).join("、")}）`,
  `- 首轮全通下界 \`G\`：\`${v.firstRoundFloorG}\`；全局二分点：\`${v.bisectPoint ?? "无"}\`（全通=${v.bisectAllPassed}）；纯召回上限：\`${v.recallLimit}\`；预算上限（5%）：\`${v.budgetCap}\``,
  "",
  "## 窗口占比敏感性对照",
  "",
  "| 窗口占比 | 预算上限（tokens） | 对应建议值（tokens） | 约束类型 |",
  "|---|---:|---:|---|",
  ...derived.sensitivity.map(
    (s) => `| ${Math.round(s.share * 100)}% | ${s.capTokens} | ${s.recommendTokens} | \`${s.binding}\` |`
  ),
  "",
  "## 单元格通过与 95% Clopper-Pearson 下界汇总",
  "",
  "| 组合 | 资产类型 | 档位 (estTokens) | 通过 | 单元格 95% 下界 | front | mid | tail | 主要失败分类 |",
  "|---|---|---:|---|---:|---|---|---|---|"
];

for (const cell of allCells) {
  const sum = summarizeCellConfidence(cell);
  const fails = Object.entries(cell.failureCounts ?? {})
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${k}:${n}`)
    .join(", ");
  mdLines.push(
    `| \`${cell.comboId}\` | \`${cell.assetType}\` | ${cell.sizeTokens} | ${sum.passed ? "✅" : "❌"} | ${(sum.cellLowerBound95 * 100).toFixed(1)}% | ${cell.buckets.front.valid - cell.buckets.front.failures}/${cell.buckets.front.valid} | ${cell.buckets.mid.valid - cell.buckets.mid.failures}/${cell.buckets.mid.valid} | ${cell.buckets.tail.valid - cell.buckets.tail.failures}/${cell.buckets.tail.valid} | ${fails || "-"} |`
  );
}

mdLines.push(
  "",
  "## 局限与复测说明",
  "",
  "- 同源合成夹具（固定种子序列 `20270101`）每次采样独立生成但共享模板结构，存在轻微同源相关性；本报告结果由 `npm run lint:capacity` 严格重推核验。",
  "- 机器可读原文见 [`" + `${REPORT_ID}.json` + "`](" + `${REPORT_ID}.json` + ")。"
);

const reportMdPath = path.join(reviewsDir, `${REPORT_ID}.md`);
writeFileSync(reportMdPath, mdLines.join("\n") + "\n", "utf8");
console.log(`Wrote markdown report: ${reportMdPath}`);
