import assert from "node:assert/strict";
import test from "node:test";
import {
  RADAR_END,
  RADAR_START,
  analyzeRelease,
  checkScopeHygiene,
  renderRadarMarkdown,
  syncChecklistText,
} from "./release-gap-radar.mjs";

const SAMPLE_BACKLOG = `
| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |
|---|---|---|---|---|---|---|---|
| REQ-0901 | — | 需求 | P0 | 隔离模块 | S4｜ | v0.99.0 | [Spec](../specs/lucy-20261205-demo-a-spec.md) |
| REQ-0902 | — | 需求 | P0 | 连接闭环 | S1｜ | v0.99.0 | [正文](entries/REQ-0902.md) |
`;

const SAMPLE_SPEC_A = `
# Demo A Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v1.0 |
| 阶段 | S4 |
| 状态 | S4｜实现已落地，待验收。WebUI／Docker／统一验证后置；≠ UAT PASS；≠ 可上线 |
`;

const SAMPLE_INDEX = `
| Suite | 总账 ID | 路径 | 必做环境 | 最近跑次 | 结果 |
|---|---|---|---|---|---|
| \`UAT-SUITE-DEMO-A\` | **REQ-0901** | [suites/demo-a](suites/demo-a/suite.md) | 隔离 Docker target-10k | — | **FAIL**（宽角色预览替换） |
`;

test("checkScopeHygiene rejects hand-copied stage, draft version and UAT prose in scope table", () => {
  const dirtyScope = `
## 本次发版阻断项

| 稳定 ID | 波次／闸 | 类别 | 静态合同边界 |
|---|---|---|---|
| \`REQ-0901\` | 波次 1 · 隔离闸 | 底座 | S4｜实现已落地（UAT PASS）；v0.2-draft |
`;
  const issues = checkScopeHygiene(dirtyScope);
  assert.equal(issues.length, 3);
});

test("analyzeRelease joins SSOTs, catches missing spec, UAT FAIL, over-promise and scope drift", () => {
  const cleanScope = `
## 本次发版阻断项

| 稳定 ID | 波次／闸 | 类别 | 静态合同边界 |
|---|---|---|---|
| \`REQ-0901\` | 波次 1 · 隔离闸 | 底座 | 控制面隔离 |

## 连接闸目标矩阵

| 目标引擎 | 归属 ID | 目标状态 | 必过闭环 |
|---|---|---|---|
| \`SQL Server\` | \`REQ-0902\` | \`verified\` | 隔离 Docker 实机证据 |
`;
  const matrix = `
## 3. 数据库类型支持矩阵

| 数据库类型 | UI driver | 协议 | 默认端口 | 状态 | 证据 / 依据 | 对外口径 |
|---|---|---|---|---|---|---|
| SQL Server | \`sqlserver\` | TDS | 1433 | \`experimental\` | 零实机证据 | 不得写支持 |
`;
  const html = `
<section>
  <h2>支持的数据库</h2>
  <table><tbody>
    <tr><td>SQL Server</td><td><code>sqlserver</code></td><td>1433</td><td>支持</td></tr>
  </tbody></table>
</section>
`;

  const report = analyzeRelease({
    version: "v0.99.0",
    scopeText: cleanScope,
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [SAMPLE_BACKLOG],
    indexText: SAMPLE_INDEX,
    matrixText: matrix,
    userGuideHtml: html,
    readSpec: (rel) => (rel.endsWith("demo-a-spec.md") ? SAMPLE_SPEC_A : null),
  });

  assert.equal(report.coreComplete, false);
  // REQ-0902 has targetVersion=v0.99.0 in backlog but is missing from blocker table -> caught!
  assert.equal(report.scopeAlignmentIssues.length, 1);
  assert.match(report.scopeAlignmentIssues[0], /REQ-0902/);
  assert.equal(report.blockers[0].deferredValidation, true);
  assert.equal(report.blockers[0].uatVerdict, "FAIL");
  assert.equal(report.userGuideConflicts.length, 1);
  assert.equal(report.userGuideConflicts[0].engine, "SQL Server");
  assert.ok(report.gaps.some((g) => g.code === "GAP-UAT-RED"));
  assert.ok(report.gaps.some((g) => g.code === "GAP-DOC-OVERPROMISE"));
});

test("syncChecklistText idempotently replaces only the PM-AUTO-RADAR block", () => {
  const doc = `# Header\n\n${RADAR_START}\nold snapshot\n${RADAR_END}\n\n## Footer\n`;
  const rendered = "### Live Block\n- ok";
  const synced = syncChecklistText(doc, rendered);
  assert.ok(synced.includes("### Live Block\n- ok"));
  assert.ok(synced.includes("# Header"));
  assert.ok(synced.includes("## Footer"));
  assert.equal(syncChecklistText(synced, rendered), synced);

  const reportMd = renderRadarMarkdown({
    version: "v0.99.0",
    releaseCommit: "PENDING",
    coreComplete: false,
    blockers: [],
    connectors: [],
    journeyFaces: [],
    gaps: [],
    counts: {
      blockersTotal: 0,
      blockersS5: 0,
      blockersUatGreen: 0,
      connectorsReady: 0,
      connectorsTotal: 0,
      redGaps: 0,
      yellowGaps: 0,
    },
  });
  assert.match(reportMd, /实时聚合摘要/);
});
