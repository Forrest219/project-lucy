import assert from "node:assert/strict";
import test from "node:test";
import {
  GLOBAL_S4_WIP_LIMIT,
  RADAR_END,
  RADAR_START,
  TRAIN_SPEC_CAPACITY,
  isLightweightItem,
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
  const handbook = `
#### 数据库类型与只读账号

| 数据库 | UI driver | 默认端口 | 状态 | 说明 |
| --- | --- | --- | --- | --- |
| SQL Server | \`sqlserver\` | 1433 | \`verified\` | 支持 |
`;

  const report = analyzeRelease({
    version: "v0.99.0",
    scopeText: cleanScope,
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [SAMPLE_BACKLOG],
    indexText: SAMPLE_INDEX,
    matrixText: matrix,
    helpHandbookText: handbook,
    readSpec: (rel) => (rel.endsWith("demo-a-spec.md") ? SAMPLE_SPEC_A : null),
  });

  assert.equal(report.coreComplete, false);
  // REQ-0902 has targetVersion=v0.99.0 in backlog but is missing from blocker table -> caught!
  assert.equal(report.scopeAlignmentIssues.length, 1);
  assert.match(report.scopeAlignmentIssues[0], /REQ-0902/);
  assert.equal(report.blockers[0].deferredValidation, true);
  assert.equal(report.blockers[0].uatVerdict, "FAIL");
  assert.equal(report.handbookConflicts.length, 1);
  assert.equal(report.handbookConflicts[0].engine, "SQL Server");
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
test("analyzeRelease computes evidence-bound S0->S5 funnel, S4.pass separation, PASS WITH GAP/FINDINGS, S5 evidence gap, and duplicate check", () => {
  const backlog = `
| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |
|---|---|---|---|---|---|---|---|
| REQ-0910 | — | 需求 | P1 | 草稿占位 | S0｜ | — | [正文](entries/REQ-0910.md) |
| REQ-030-013／016 | P1-2 | 需求 | P1 | 合并承载历史行 | S1｜ | — | [Spec](../specs/lucy-20261205-demo-a-spec.md) |
| REQ-0911 | — | 需求 | P0 | 待测项 | S4｜ | v0.99.0 | [Spec](../specs/lucy-20261205-demo-b-spec.md) |
| REQ-0912 | — | 需求 | P0 | 多套件第二套失败 | S4｜ | v0.99.0 | [Spec](../specs/lucy-20261205-demo-c-spec.md) |
| REQ-0913 | — | 需求 | P1 | 收口且PASS WITH GAP | S5.func｜ | — | [Spec](../specs/lucy-20261205-demo-d-spec.md) |
| REQ-0914 | — | 需求 | P1 | 工程门禁收口无UAT | S5 | — | [正文](entries/REQ-0914.md) |
| REQ-0915 | — | 需求 | P0 | 显式S4.2已复验PASS待落盘 | S4.2｜ | v0.99.0 | [Spec](../specs/lucy-20261205-demo-e-spec.md) |
| REQ-0918 | — | 需求 | P1 | 历史S5但测试台FAIL | S5.func｜ | — | [正文](entries/REQ-0918.md) |
| REQ-0916 | — | 需求 | P1 | 整包回归门禁 | S5.rel｜ | — | [正文](entries/REQ-0916.md) |
| REQ-0917 | — | 需求 | P2 | 延期退出 | S5.defer｜ | — | [正文](entries/REQ-0917.md) |
`;
  const scope = `
## 本次发版阻断项

| 稳定 ID | 波次／闸 | 类别 | 静态合同边界 |
|---|---|---|---|
| \`REQ-0911\` | 波次 1 | 底座 | 待测 |
| \`REQ-0912\` | 波次 1 | 底座 | 返工 |
| \`REQ-0915\` | 波次 2 | 底座 | 已复验待收口 |
`;
  const index = `
| Suite | 总账 ID | 路径 | 必做环境 | 最近跑次 | 结果 |
|---|---|---|---|---|---|
| \`UAT-SUITE-B\` | **REQ-0911** | [b](b/suite.md) | lean | — | **NOT RUN** |
| \`UAT-SUITE-C1\` | **REQ-0912** | [c1](c1/suite.md) | lean | r1 | **PASS** |
| \`UAT-SUITE-C2\` | **REQ-0912** | [c2](c2/suite.md) | lean | r1 | **FAIL** |
| \`UAT-SUITE-D\` | **REQ-0913** | [d](d/suite.md) | lean | r1 | **PASS WITH GAP**（必做全过） |
| \`UAT-SUITE-E\` | **REQ-0915** | [e](e/suite.md) | lean | r2 | **PASS** |
| \`UAT-SUITE-F\` | **REQ-0918** | [f](f/suite.md) | lean | r1 | **FAIL** |
`;
  const report = analyzeRelease({
    version: "v0.99.0",
    scopeText: scope,
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [backlog],
    indexText: index,
    readSpec: (rel) => {
      if (rel.endsWith("demo-a-spec.md")) return "| 阶段 | S1 |\n| 状态 | S1｜草案 |\n";
      if (rel.endsWith("demo-d-spec.md")) return "| 阶段 | S5.func |\n| 状态 | S5.func｜功能合同已收口 |\n";
      if (rel.endsWith("demo-e-spec.md")) return "| 阶段 | S4.2 |\n| 状态 | S4.2｜返工复验 |\n";
      return "| 阶段 | S4 |\n| 状态 | S4｜待验收 |\n";
    },
  });
  assert.equal(report.funnel.S0, 1);
  assert.equal(report.funnel.S1, 1);
  assert.equal(report.funnel["S4.1"], 2);
  assert.equal(report.funnel["S4.2"], 1);
  assert.equal(report.funnel.S5, 3);
  assert.equal(report.funnel.S5UatPassed, 1);
  assert.equal(report.funnel.S5EngOrNoSuite, 1);
  assert.equal(report.funnel.S5EvidenceGap, 1);
  assert.equal(report.s5EvidenceGaps.length, 1);
  assert.equal(report.s5EvidenceGaps[0].id, "REQ-0918");
  assert.equal(report.funnel.releaseGate, 1);
  assert.equal(report.funnel.activeTotal, 7);
  assert.equal(report.blockers.find((b) => b.id === "REQ-0911").effectiveStage, "S4.1");
  assert.equal(report.blockers.find((b) => b.id === "REQ-0912").effectiveStage, "S4.2");
  assert.equal(report.blockers.find((b) => b.id === "REQ-0915").effectiveStage, "S4.1");
  const md = renderRadarMarkdown(report);
  assert.match(md, /全仓漏斗严格有序分布（`S0→S5`，证据强绑定）/);
  assert.match(md, /`S5` 收口 \*\*3\*\*［UAT有证 \*\*1\*\*／工程或无套件 1／\*\*证据缺口 1\*\*］/);
  assert.match(md, /S4→S4\.1/);
  assert.match(md, /S4→S4\.2/);
  assert.match(md, /S4\.2→S4\.1/);

  // Duplicate ID detection
  const dupReport = analyzeRelease({
    version: "v0.99.0",
    scopeText: scope,
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [backlog + "\n| REQ-0914 | — | 需求 | P1 | 重复登记 | S5 | — | [正文](entries/REQ-0914.md) |\n"],
    indexText: index,
    readSpec: () => "| 阶段 | S4 |\n| 状态 | S4｜待验收 |\n",
  });
  assert.ok(dupReport.scopeAlignmentIssues.some((msg) => /REQ-0914 在常青需求池重复登记/.test(msg)));
});

test("analyzeRelease flags S3/S4.x entries with no train or a closed train (GAP-STAGNANT)", () => {
  const scope = `
## 本次发版阻断项

| 稳定 ID | 波次／闸 | 类别 | 静态合同边界 |
|---|---|---|---|
| \`REQ-0921\` | 波次 1 · 隔离闸 | 底座 | 控制面隔离 |
`;
  const backlog = `
| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |
|---|---|---|---|---|---|---|---|
| REQ-0921 | — | 需求 | P0 | 在车阻断 | S4｜ | v0.99.0 | [正文](entries/REQ-0921.md) |
| REQ-0922 | — | 需求 | P1 | 无车中间态 | S4｜ | — | [正文](entries/REQ-0922.md) |
| REQ-0923 | — | 需求 | P1 | 绑已发版列车 | S3｜ | v0.98.0 | [正文](entries/REQ-0923.md) |
| REQ-0924 | — | 需求 | P1 | 已绑未发版列车 | S3｜ | v0.99.0 | [正文](entries/REQ-0924.md) |
| REQ-0925 | — | 需求 | P2 | 草稿不计 | S1｜ | — | [正文](entries/REQ-0925.md) |
`;
  const report = analyzeRelease({
    version: "v0.99.0",
    scopeText: scope,
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [backlog],
    indexText: "",
    closedVersions: ["v0.98.0"],
    scopeVersions: ["v0.99.0"],
    readSpec: () => null,
  });
  const gap = report.gaps.find((g) => g.code === "GAP-STAGNANT");
  assert.ok(gap, "GAP-STAGNANT should be raised");
  assert.equal(gap.severity, "YELLOW");
  assert.match(gap.detail, /REQ-0922/);
  assert.match(gap.detail, /REQ-0923（v0\.98\.0）/);
  assert.doesNotMatch(gap.detail, /REQ-0921|REQ-0924|REQ-0925/);

  const none = analyzeRelease({
    version: "v0.99.0",
    scopeText: scope,
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [backlog.replace("| — | [正文](entries/REQ-0922.md)", "| v0.99.0 | [正文](entries/REQ-0922.md)").replace("v0.98.0", "v0.99.0")],
    indexText: "",
    closedVersions: ["v0.98.0"],
    scopeVersions: ["v0.99.0"],
    readSpec: () => null,
  });
  assert.equal(none.gaps.some((g) => g.code === "GAP-STAGNANT"), false);
});

test("GAP-STAGNANT flags entries bound to a train that has no scope file (去向悬空)", () => {
  const scope = `
## 本次发版阻断项

| 稳定 ID | 波次／闸 | 类别 | 静态合同边界 |
|---|---|---|---|
| \`REQ-0931\` | 波次 1 · 隔离闸 | 底座 | 控制面隔离 |
`;
  const backlog = `
| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |
|---|---|---|---|---|---|---|---|
| REQ-0931 | — | 需求 | P0 | 在车阻断 | S4｜ | v0.99.0 | [正文](entries/REQ-0931.md) |
| REQ-0932 | — | 需求 | P1 | 挂未立列车 | S4｜ | v0.45.0 | [正文](entries/REQ-0932.md) |
| REQ-0933 | — | 需求 | P1 | 草稿挂未立列车 | S1｜ | v0.45.0 | [正文](entries/REQ-0933.md) |
`;
  const report = analyzeRelease({
    version: "v0.99.0",
    scopeText: scope,
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [backlog],
    indexText: "",
    closedVersions: [],
    scopeVersions: ["v0.99.0"],
    readSpec: () => null,
  });
  const gap = report.gaps.find((g) => g.code === "GAP-STAGNANT");
  assert.ok(gap, "GAP-STAGNANT should be raised for dangling train");
  assert.match(gap.detail, /去向悬空/);
  assert.match(gap.detail, /REQ-0932（v0\.45\.0）/);
  assert.doesNotMatch(gap.detail, /REQ-0931|REQ-0933/);

  const withScope = analyzeRelease({
    version: "v0.99.0",
    scopeText: scope,
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [backlog],
    indexText: "",
    closedVersions: [],
    scopeVersions: ["v0.99.0", "v0.45.0"],
    readSpec: () => null,
  });
  assert.equal(withScope.gaps.some((g) => g.code === "GAP-STAGNANT"), false);
});

test("closed train blocker that left the train is accepted only with a recorded disposition (去向)", () => {
  const backlog = `
| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |
|---|---|---|---|---|---|---|---|
| REQ-0941 | — | 需求 | P0 | 已离车 | S4｜ | v0.45.0 | [正文](entries/REQ-0941.md) |
| REQ-0942 | — | 需求 | P0 | 已离车无去向 | S4｜ | — | [正文](entries/REQ-0942.md) |
`;
  const scope = (note941, note942) => `
## 本次发版阻断项

| 稳定 ID | 历史别名 | 类别 | 备注 |
|---|---|---|---|
| \`REQ-0941\` | P0-9 | 底座 | ${note941} |
| \`REQ-0942\` | P0-10 | 底座 | ${note942} |
`;
  const run = (scopeText) =>
    analyzeRelease({
      version: "v0.99.0",
      scopeText,
      releaseJsonText: JSON.stringify({ commit: "abc123" }),
      backlogTexts: [backlog],
      indexText: "",
      closedVersions: ["v0.99.0"],
      scopeVersions: ["v0.99.0"],
      readSpec: () => null,
    });

  const ok = run(scope("去向（2026-12-06）：转 0.45", "去向（2026-12-06）：回池"));
  assert.equal(ok.scopeAlignmentIssues.length, 0);

  const bad = run(scope("转 0.45", "去向（2026-12-06）：回池"));
  assert.equal(bad.scopeAlignmentIssues.length, 1);
  assert.match(bad.scopeAlignmentIssues[0], /REQ-0941/);
});

test("GAP-LEGACY-CLOSEOUT lists closeout-list entries that lack a judgement", () => {
  const scope = `
## 本次发版阻断项

| 稳定 ID | 波次／闸 | 类别 | 静态合同边界 |
|---|---|---|---|
| \`REQ-0951\` | 波次 1 | 底座 | 隔离 |

## 拉取清单

### 同列车非核心跟踪

- **统一收口清单（巡检用）**：\`REQ-0952\`、\`REQ-0953\`、\`REQ-0954\`、\`REQ-0955\`、\`REQ-0956\`、\`REQ-0957\`、\`REQ-0958\`
`;
  const backlog = `
| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |
|---|---|---|---|---|---|---|---|
| REQ-0951 | — | 需求 | P0 | 在车阻断 | S4｜ | v0.99.0 | [正文](entries/REQ-0951.md) |
| REQ-0952 | — | 需求 | P1 | S5 且测试台通过 | S5.func｜ | v0.99.0 | [正文](entries/REQ-0952.md) |
| REQ-0953 | — | 需求 | P1 | S5 但测试台 BLOCKED | S5.func｜ | v0.99.0 | [正文](entries/REQ-0953.md) |
| REQ-0954 | — | 需求 | P1 | 终态码 | S5.defer｜ | — | [正文](entries/REQ-0954.md) |
| REQ-0955 | — | 需求 | P1 | 复测失败后改挂未关闭列车 | S4｜ | v0.45.0 | [正文](entries/REQ-0955.md) |
| REQ-0956 | — | 需求 | P1 | 仍待复测 | S4｜ | v0.99.0 | [正文](entries/REQ-0956.md) |
| REQ-0957 | — | 需求 | P1 | 目标版本被清空（静默滑出） | S4｜ | — | [正文](entries/REQ-0957.md) |
`;
  const index = `
| Suite | 总账 ID | 路径 | 必做环境 | 最近跑次 | 结果 |
|---|---|---|---|---|---|
| \`UAT-SUITE-L2\` | **REQ-0952** | [l2](l2/suite.md) | lean | r1 | **PASS** |
| \`UAT-SUITE-L3\` | **REQ-0953** | [l3](l3/suite.md) | lean | r1 | **BLOCKED** |
| \`UAT-SUITE-L6\` | **REQ-0956** | [l6](l6/suite.md) | lean | r1 | **FAIL** |
`;
  const run = (backlogText) =>
    analyzeRelease({
      version: "v0.99.0",
      scopeText: scope,
      releaseJsonText: JSON.stringify({ commit: "PENDING" }),
      backlogTexts: [backlogText],
      indexText: index,
      closedVersions: ["v0.98.0"],
      scopeVersions: ["v0.99.0"],
      readSpec: () => null,
    });

  const report = run(backlog);
  assert.equal(report.legacyCloseout.total, 7);
  assert.equal(report.legacyCloseout.judged, 3);
  assert.deepEqual(
    report.legacyCloseout.pending.map((p) => p.id),
    ["REQ-0953", "REQ-0956", "REQ-0957", "REQ-0958"]
  );
  assert.equal(report.legacyCloseout.pending.find((p) => p.id === "REQ-0958").reason, "未在常青池登记");
  const gap = report.gaps.find((g) => g.code === "GAP-LEGACY-CLOSEOUT");
  assert.ok(gap);
  assert.equal(gap.severity, "YELLOW");
  assert.match(gap.detail, /REQ-0953.*BLOCKED/);
  assert.doesNotMatch(gap.detail, /REQ-0952|REQ-0954|REQ-0955/);

  const cleared = run(
    backlog
      .replace("S5.func｜ | v0.99.0 | [正文](entries/REQ-0953.md)", "S5.defer｜ | v0.99.0 | [正文](entries/REQ-0953.md)")
      .replace("| S4｜ | v0.99.0 | [正文](entries/REQ-0956.md)", "| S4｜ | v0.45.0 | [正文](entries/REQ-0956.md)")
      .replace("| S4｜ | — | [正文](entries/REQ-0957.md)", "| S5.wont｜ | — | [正文](entries/REQ-0957.md)")
      .concat("| REQ-0958 | — | 需求 | P1 | 补登记 | S5.defer｜ | — | [正文](entries/REQ-0958.md) |\n")
  );
  assert.equal(cleared.legacyCloseout.pending.length, 0);
  assert.equal(cleared.gaps.some((g) => g.code === "GAP-LEGACY-CLOSEOUT"), false);

  const noList = analyzeRelease({
    version: "v0.99.0",
    scopeText: scope.replace("统一收口清单", "其它清单"),
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [backlog],
    indexText: index,
    closedVersions: [],
    scopeVersions: ["v0.99.0"],
    readSpec: () => null,
  });
  assert.equal(noList.legacyCloseout.total, 0);
  assert.equal(noList.gaps.some((g) => g.code === "GAP-LEGACY-CLOSEOUT"), false);
});

test("GAP-TRAIN-CAPACITY yellow when train has >5 independent Specs; boundary 5 stays quiet", () => {
  const mkBacklog = (n) => {
    const rows = [];
    for (let i = 1; i <= n; i += 1) {
      const req = `REQ-${9700 + i}`;
      rows.push(
        `| ${req} | — | 需求 | P1 | 容量${i} | S5｜ | v0.99.0 | [Spec](../specs/lucy-20261208-cap-${i}-spec.md) |`
      );
    }
    return `
| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |
|---|---|---|---|---|---|---|---|
${rows.join("\n")}
| REQ-9799 | — | 需求 | P1 | 无Spec不计 | S5｜ | v0.99.0 | [正文](entries/REQ-9799.md) |
| REQ-9798 | — | 需求 | P1 | 他车不计 | S5｜ | v0.45.0 | [Spec](../specs/lucy-20261208-other-spec.md) |
`;
  };
  const scope = `
## 本次发版阻断项

| 稳定 ID | 波次／闸 | 类别 | 静态合同边界 |
|---|---|---|---|
| \`REQ-9701\` | 波次 1 | 底座 | cap |
`;
  const over = analyzeRelease({
    version: "v0.99.0",
    scopeText: scope,
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [mkBacklog(6)],
    indexText: "",
    scopeVersions: ["v0.99.0", "v0.45.0"],
    readSpec: () => "| 阶段 | S5 |\n| 状态 | S5｜功能合同已收口 |\n",
  });
  assert.equal(over.counts.trainSpecSlots, 6);
  assert.equal(over.counts.trainSpecCapacity, TRAIN_SPEC_CAPACITY);
  const gap = over.gaps.find((g) => g.code === "GAP-TRAIN-CAPACITY");
  assert.ok(gap);
  assert.equal(gap.severity, "YELLOW");
  assert.match(gap.detail, /v0\.99\.1/);
  assert.match(gap.detail, /REQ-9701/);
  assert.doesNotMatch(gap.detail, /REQ-9799|REQ-9798/);
  assert.equal(over.gaps.some((g) => g.code === "GAP-TRAIN-CAPACITY" && g.severity === "RED"), false);

  const atLimit = analyzeRelease({
    version: "v0.99.0",
    scopeText: scope,
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [mkBacklog(5)],
    indexText: "",
    scopeVersions: ["v0.99.0"],
    readSpec: () => "| 阶段 | S5 |\n| 状态 | S5｜功能合同已收口 |\n",
  });
  assert.equal(atLimit.counts.trainSpecSlots, 5);
  assert.equal(atLimit.gaps.some((g) => g.code === "GAP-TRAIN-CAPACITY"), false);
});

test("GAP-S4-WIP yellow when global S4.* with Spec >4; counts by stable ID not stage variants", () => {
  const backlog = `
| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |
|---|---|---|---|---|---|---|---|
| REQ-9801 | — | 需求 | P1 | S4甲 | S4｜ | v0.99.0 | [Spec](../specs/lucy-20261208-s4a-spec.md) |
| REQ-9802 | — | 需求 | P1 | S4乙 | S4.1｜ | v0.45.0 | [Spec](../specs/lucy-20261208-s4b-spec.md) |
| REQ-9803 | — | 需求 | P1 | S4丙 | S4.2｜ | — | [Spec](../specs/lucy-20261208-s4c-spec.md) |
| REQ-9804 | — | 需求 | P1 | S4丁 | S4｜ | v0.99.0 | [Spec](../specs/lucy-20261208-s4d-spec.md) |
| REQ-9807 | — | 需求 | P1 | S4戊超限 | S4｜ | v0.45.0 | [Spec](../specs/lucy-20261208-s4e-spec.md) |
| REQ-9805 | — | 需求 | P1 | S3不计 | S3｜ | v0.99.0 | [Spec](../specs/lucy-20261208-s3-spec.md) |
| REQ-9806 | — | 需求 | P1 | 无Spec的S4不计 | S4｜ | v0.99.0 | [正文](entries/REQ-9806.md) |
`;
  const scope = `
## 本次发版阻断项

| 稳定 ID | 波次／闸 | 类别 | 静态合同边界 |
|---|---|---|---|
| \`REQ-9801\` | 波次 1 | 底座 | s4
`;
  const over = analyzeRelease({
    version: "v0.99.0",
    scopeText: scope,
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [backlog],
    indexText: "",
    scopeVersions: ["v0.99.0", "v0.45.0"],
    readSpec: (rel) => {
      if (rel.includes("s3-spec")) return "| 阶段 | S3 |\n| 状态 | S3｜开发中 |\n";
      if (rel.includes("s4b-spec")) return "| 阶段 | S4.1 |\n| 状态 | S4.1｜UAT |\n";
      if (rel.includes("s4c-spec")) return "| 阶段 | S4.2 |\n| 状态 | S4.2｜返工 |\n";
      return "| 阶段 | S4 |\n| 状态 | S4｜待验收 |\n";
    },
  });
  assert.equal(over.counts.globalS4Wip, 5);
  assert.equal(over.counts.globalS4WipLimit, GLOBAL_S4_WIP_LIMIT);
  const gap = over.gaps.find((g) => g.code === "GAP-S4-WIP");
  assert.ok(gap);
  assert.equal(gap.severity, "YELLOW");
  assert.match(gap.detail, /REQ-9801/);
  assert.match(gap.detail, /REQ-9807/);
  assert.doesNotMatch(gap.detail, /REQ-9805|REQ-9806/);

  const atLimitBacklog = backlog.replace(
    "| REQ-9807 | — | 需求 | P1 | S4戊超限 | S4｜ | v0.45.0 | [Spec](../specs/lucy-20261208-s4e-spec.md) |\n",
    ""
  );
  const atLimit = analyzeRelease({
    version: "v0.99.0",
    scopeText: scope,
    releaseJsonText: JSON.stringify({ commit: "PENDING" }),
    backlogTexts: [atLimitBacklog],
    indexText: "",
    scopeVersions: ["v0.99.0", "v0.45.0"],
    readSpec: (rel) => {
      if (rel.includes("s3-spec")) return "| 阶段 | S3 |\n| 状态 | S3｜开发中 |\n";
      if (rel.includes("s4b-spec")) return "| 阶段 | S4.1 |\n| 状态 | S4.1｜UAT |\n";
      if (rel.includes("s4c-spec")) return "| 阶段 | S4.2 |\n| 状态 | S4.2｜返工 |\n";
      return "| 阶段 | S4 |\n| 状态 | S4｜待验收 |\n";
    },
  });
  assert.equal(atLimit.counts.globalS4Wip, 4);
  assert.equal(atLimit.gaps.some((g) => g.code === "GAP-S4-WIP"), false);

  const md = renderRadarMarkdown(over);
  assert.equal(over.counts.trainSpecSlots, 3); // 9801／9804／9805 挂 v0.99.0 且有 Spec
  assert.match(md, /列车 Spec 席位 \*\*3\/5\*\*/);
  assert.match(md, /全局 S4\.\* WIP \*\*5\/4\*\*/);
});

test("non-core corrections require the matching train and backlog target and cannot remove blockers", () => {
  const run = (rows) => analyzeRelease({
    version: "v0.99.0",
    scopeText: `
## 本次发版阻断项

| 稳定 ID | 波次／闸 | 类别 | 静态合同边界 |
|---|---|---|---|
| REQ-0901 | 波次 1 | 底座 | 隔离 |

### 同列车非核心跟踪
- REQ-0903
`,
    backlogTexts: [SAMPLE_BACKLOG + `| REQ-0903 | — | 需求 | P1 | 复测 | S4 | v0.99.x | — |

### 非核心范围勘误
| 原列车 | 需求 | 处理 | 目标版本 | 依据与边界 |
|---|---|---|---|---|
${rows}
`],
    releaseJsonText: '{"commit":"PENDING"}',
    indexText: SAMPLE_INDEX,
    readSpec: () => SAMPLE_SPEC_A,
  });
  const add = "| v0.99.0 | REQ-0902 | 补列 | v0.99.0 | 批准保留 |";
  const defer = "| v0.99.0 | REQ-0903 | 顺延 | v0.99.x | 批准顺延 |";
  const ok = run(add + "\n" + defer);
  assert.deepEqual(ok.scopeAlignmentIssues, []);
  assert.equal(ok.blockers.length, 1);
  assert.equal(ok.blockers[0].uatVerdict, "FAIL");
  for (const bad of [add.replace("v0.99.0", "v0.98.0"), add + "\n" + add,
    add + "\n" + defer.replace("v0.99.x", "v0.98.0"), add + "\n" + add.replace("0902", "0901")]) {
    assert.ok(run(bad).scopeAlignmentIssues.length);
  }
});

test("轻量项豁免：仅当优先级列同时含「轻量≤1人周」与「不入既有核心分母」才不计容量", () => {
  assert.equal(isLightweightItem({ priority: "P1（不入既有核心分母；轻量≤1人周）" }), true);
  assert.equal(isLightweightItem({ priority: "P1（轻量≤1人周）" }), false);
  assert.equal(isLightweightItem({ priority: "P1（不入既有核心分母）" }), false);
  assert.equal(isLightweightItem({ priority: "P0" }), false);

  const mk = (n, light) => {
    const rows = [];
    for (let i = 1; i <= n; i += 1) {
      const pr = light && i > 5 ? "P1（不入既有核心分母；轻量≤1人周）" : "P1";
      rows.push(`| REQ-${9900 + i} | — | 缺陷 | ${pr} | 轻量${i} | S4｜ | v0.99.0 | [Spec](../specs/lucy-20261208-lw-${i}-spec.md) |`);
    }
    return `
| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |
|---|---|---|---|---|---|---|---|
${rows.join("\n")}
`;
  };
  const scope = `
## 本次发版阻断项

| 稳定 ID | 波次／闸 | 类别 | 静态合同边界 |
|---|---|---|---|
| \`REQ-9901\` | 波次 1 | 底座 | lw |
`;
  const run = (backlog) =>
    analyzeRelease({
      version: "v0.99.0",
      scopeText: scope,
      releaseJsonText: JSON.stringify({ commit: "PENDING" }),
      backlogTexts: [backlog],
      indexText: "",
      scopeVersions: ["v0.99.0"],
      readSpec: () => "| 阶段 | S4 |\n| 状态 | S4｜待验收 |\n",
    });
  const exempt = run(mk(8, true));
  assert.equal(exempt.counts.lightweightExempt, 3);
  assert.equal(exempt.counts.trainSpecSlots, 5);
  assert.equal(exempt.gaps.some((g) => g.code === "GAP-TRAIN-CAPACITY"), false);
  assert.equal(exempt.counts.globalS4Wip, 5);
  const noExempt = run(mk(8, false));
  assert.equal(noExempt.counts.trainSpecSlots, 8);
  assert.ok(noExempt.gaps.some((g) => g.code === "GAP-TRAIN-CAPACITY" && g.severity === "YELLOW"));
});
