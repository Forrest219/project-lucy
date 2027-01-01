import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  collectArchAlignAdvisories,
  collectArchAlignViolations,
  checkBacklogEntryIntegrity,
  checkInteractionContract,
  checkInventoryStageMirror,
  checkStatusFunnel,
  classifyViolations,
  collectDesignSystemViolations,
  collectDocViolations,
  collectFilenameViolation,
  collectRoadmapViolations,
  collectStaleStatusViolations,
  collectStatusVocabViolations,
  inventoryPrimarySpecRels,
  inventoryStagePrefix,
  lintSingleFile,
  listNumberedSpecsUnder,
  loadRegisteredRoutes,
  scanRepo
} from "./lint-spec-docs.mjs";

const SPEC = "docs/specs/lucy-20261030-sample-spec.md";
const PLAN = "docs/plans/lucy-20261030-sample-plan.md";

const SPEC_HEADER = [
  "# 示例 Spec",
  "",
  "| 元数据 | 内容 |",
  "|---|---|",
  "| 文档类型 / 版本 | 功能设计基线 / v0.1-draft |",
  "| 状态 | 待审阅，未批准 |",
  "",
  "---",
  ""
].join("\n");

const SPEC_BODY = [
  "## 闭口层级",
  "",
  "- 层级：功能合同",
  "- 本条承诺：示例承诺",
  "- 本条出口：契约测试",
  "- 不在本条出口：整库旅程、Agent 路径、故障注入、证据等级",
  "- 上线关系：本条收口不表示可上线",
  "",
  "## 5. 核心流程（伪代码）",
  "",
  "```text",
  "step()",
  "```",
  "",
  "## 9. Terminology Compliance",
  "",
  "This feature follows `webui/docs/00-product-terminology-standard.md`.",
  "",
  "New terms:",
  "- None",
  ""
].join("\n");

const PLAN_HEADER = [
  "# 示例 Plan",
  "",
  "| 元数据 | 内容 |",
  "|---|---|",
  "| 状态 | 待审阅，未批准 |",
  "| 授权边界 | 无 |",
  "| 验收 | SC-01 全部未执行 |",
  "",
  "---",
  ""
].join("\n");

const PLAN_BODY = [
  "## 1. 目标与实施原则",
  "## 2. 开工前置",
  "## 5. 验收追踪",
  "## 6. 完成定义与非目标复核",
  "## 7. 风险与回滚",
  ""
].join("\n");

function rulesOf(violations) {
  return violations.map((v) => v.rule);
}

test("Spec：形态齐备时无违规", () => {
  const violations = collectDocViolations(SPEC, SPEC_HEADER + SPEC_BODY);
  assert.deepEqual(rulesOf(violations), []);
});

test("Spec：缺少伪代码小节 → pseudocode 违规", () => {
  const text = SPEC_HEADER + "## 9. Terminology Compliance\n\nThis feature follows x.\n\nNew terms:\n- None\n";
  assert.ok(rulesOf(collectDocViolations(SPEC, text)).includes("pseudocode"));
});

test("Spec：显式写明伪代码豁免 → 不报 pseudocode", () => {
  const text = SPEC_HEADER + "## 伪代码豁免\n\n本次为纯文案变更，伪代码不适用。\n";
  assert.ok(!rulesOf(collectDocViolations(SPEC, text)).includes("pseudocode"));
});

test("Spec：头部缺少版本或状态 → metadata 违规", () => {
  const text = "# 裸文档\n\n正文\n";
  assert.ok(rulesOf(collectDocViolations(SPEC, text)).includes("metadata"));
});

test("Design System Compliance：缺四段式模板 → 四条 ds-shape 违规", () => {
  const text = SPEC_HEADER + SPEC_BODY + "\n## 10. Design System Compliance\n\n自制表格形态。\n";
  const ds = collectDocViolations(SPEC, text).filter((v) => v.rule === "ds-shape");
  assert.equal(ds.length, 4);
  assert.match(ds.map((d) => d.message).join(" "), /Referenced Specs/);
  assert.match(ds.map((d) => d.message).join(" "), /Follow-up Needed/);
});

test("Design System Compliance：按规定模板四段 → 无 ds-shape 违规", () => {
  const text =
    SPEC_HEADER +
    SPEC_BODY +
    "\n## 10. Design System Compliance\n\n" +
    "### Referenced Specs\n\n- `a.md`\n\n" +
    "### What This Change Follows\n\n- [x] x\n\n" +
    "### Exceptions (If Any)\n\n- None\n\n" +
    "### Follow-up Needed\n\n- None\n";
  assert.ok(!rulesOf(collectDocViolations(SPEC, text)).includes("ds-shape"));
});

test("Terminology Compliance：缺 New terms 字段 → term-shape 违规", () => {
  const text = SPEC_HEADER + "## 5. 核心流程（伪代码）\n\n## 9. Terminology Compliance\n\nThis feature follows x.\n";
  const term = collectDocViolations(SPEC, text).filter((v) => v.rule === "term-shape");
  assert.equal(term.length, 1);
  assert.match(term[0].message, /New terms/);
});

test("Plan：五类小节齐备 → 无 plan-parts 违规", () => {
  const violations = collectDocViolations(PLAN, PLAN_HEADER + PLAN_BODY);
  assert.deepEqual(rulesOf(violations), []);
});

test("Plan：缺风险小节 → plan-parts 违规", () => {
  const text = PLAN_HEADER + PLAN_BODY.replace("## 7. 风险与回滚\n", "");
  const parts = collectDocViolations(PLAN, text).filter((v) => v.rule === "plan-parts");
  assert.equal(parts.length, 1);
  assert.match(parts[0].message, /风险/);
});

test("Plan：头部缺授权边界 → metadata 违规", () => {
  const text = "# 裸 Plan\n\n" + PLAN_BODY;
  assert.ok(rulesOf(collectDocViolations(PLAN, text)).includes("metadata"));
});

test("基线分类：基线内违规不阻塞，新增违规阻塞，基线失效项报 stale", () => {
  const violations = [
    { file: SPEC, rule: "index", message: "" },
    { file: PLAN, rule: "plan-parts", message: "" }
  ];
  const baselineEntries = [
    { file: SPEC, rule: "index" },
    { file: "docs/specs/gone.md", rule: "pseudocode" }
  ];
  const { blocking, stale } = classifyViolations(violations, baselineEntries);
  assert.equal(blocking.length, 1);
  assert.equal(blocking[0].rule, "plan-parts");
  assert.equal(stale.length, 1);
  assert.equal(stale[0].file, "docs/specs/gone.md");
});

test("架构对齐：合法规则引用不报违规", () => {
  const text = SPEC_HEADER.replace(
    "| 文档类型 / 版本 | 功能设计基线 / v0.1-draft |",
    "| 文档类型 / 版本 | 功能设计基线 / v0.1-draft |\n| 架构对齐 | MCP §6.3 · MCP ADR-04 · MCP Phase 1 · AUTH-06 · 治理面 §2 · AR-04 · ADJ-001 |"
  ) + SPEC_BODY;
  assert.deepEqual(
    collectArchAlignViolations(SPEC, text),
    []
  );
});

test("架构对齐：引用编号无法识别 → arch-align 违规", () => {
  const text = SPEC_HEADER.replace(
    "| 文档类型 / 版本 | 功能设计基线 / v0.1-draft |",
    "| 文档类型 / 版本 | 功能设计基线 / v0.1-draft |\n| 架构对齐 | MCP §6.3 · FOO-9 |"
  ) + SPEC_BODY;
  const violations = collectArchAlignViolations(SPEC, text);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /无法识别：FOO-9/);
});

test("架构对齐：引用不存在的 ADJ 裁定 → 违规", () => {
  const text = SPEC_HEADER.replace(
    "| 文档类型 / 版本 | 功能设计基线 / v0.1-draft |",
    "| 文档类型 / 版本 | 功能设计基线 / v0.1-draft |\n| 架构对齐 | ADJ-999 |"
  ) + SPEC_BODY;
  const violations = collectArchAlignViolations(SPEC, text);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /ADJ-999 不存在/);
});

test("架构对齐：触及管辖面但缺字段 → 提示；有字段 → 不提示", () => {
  const governed = SPEC_HEADER + "\ntools/list 与 serverInfo 属 MCP 协议面。\n" + SPEC_BODY;
  assert.equal(collectArchAlignAdvisories(SPEC, governed).length, 1);
  const declared = governed.replace(
    "| 文档类型 / 版本 | 功能设计基线 / v0.1-draft |",
    "| 文档类型 / 版本 | 功能设计基线 / v0.1-draft |\n| 架构对齐 | MCP §2.2 |"
  );
  assert.deepEqual(collectArchAlignAdvisories(SPEC, declared), []);
  assert.deepEqual(collectArchAlignAdvisories(SPEC, SPEC_HEADER + SPEC_BODY), []);
});

test("仓库现状：门禁在基线之上必须通过（已知存量残余除外）", () => {
  const result = scanRepo();
  // 已知存量残余（非本条范围，禁止在本条修）：
  //  1) 2026-11-22 编排／收口 Plan 缺 plan-parts／metadata（过程文件，非功能合同 Plan 模板）；
  //  2) status-funnel SC-10 类（已授权未迁阶段）——MIG 后应收口为 0；仍保留过滤以防回归窗口。
  const residualPlans = new Set([
    "docs/plans/lucy-20261122-prepack-closure-multi-agent-plan.md",
    "docs/plans/lucy-20261122-s4-to-s5-parallel-wave-plan.md",
    "docs/plans/lucy-20261122-p173-p135-s5-closure-multi-agent-plan.md"
  ]);
  const knownResidual = (v) =>
    (residualPlans.has(v.file) && (v.rule === "plan-parts" || v.rule === "metadata")) ||
    v.rule === "status-funnel";
  const unexpected = result.blocking.filter((v) => !knownResidual(v));
  assert.equal(
    unexpected.length,
    0,
    `新增形态违规 ${unexpected.length} 条：\n` + unexpected.map((v) => `  ${v.file} [${v.rule}]`).join("\n")
  );
});

test("判定范围：未跟踪文件的违规只告警，不阻塞（共享工作区不互相误伤）", () => {
  const violations = [
    { file: "docs/specs/draft.md", rule: "index", message: "" },
    { file: "docs/specs/tracked.md", rule: "index", message: "" }
  ];
  const tracked = new Set(["docs/specs/tracked.md"]);
  const { blocking, warnings } = classifyViolations(violations, [], tracked);
  assert.equal(blocking.length, 1);
  assert.equal(blocking[0].file, "docs/specs/tracked.md");
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].file, "docs/specs/draft.md");
});

test("判定范围：无法判定跟踪状态时保守按阻塞处理（宁可阻塞不可漏报）", () => {
  const violations = [{ file: SPEC, rule: "index", message: "" }];
  const { blocking, warnings } = classifyViolations(violations, [], null);
  assert.equal(blocking.length, 1);
  assert.equal(warnings.length, 0);
});

test("文件名：Spec 与 Plan 共用 lucy-YYYYMMDD-<slug>", () => {
  assert.equal(collectFilenameViolation(SPEC), null);
  assert.equal(collectFilenameViolation(PLAN), null);
  assert.equal(
    collectFilenameViolation("docs/plans/2026-10-30-lucy-sample-plan.md").rule,
    "filename"
  );
  assert.equal(collectFilenameViolation("docs/plans/lucy-20261030-v8-runtime-plan.md"), null);
  assert.match(
    collectFilenameViolation("docs/plans/lucy-20261030-v0p25-ops-plan.md").message,
    /版本段「v0p25」/
  );
});

test("文件名：无日期、版本段、截断日期 → filename 违规", () => {
  const undated = collectFilenameViolation("docs/specs/lucy-ci-restoration-spec.md");
  assert.equal(undated.rule, "filename");
  const versioned = collectFilenameViolation("docs/specs/lucy-20261028-v0p25-ops-spec.md");
  assert.match(versioned.message, /版本段「v0p25」/);
  const shortDate = collectFilenameViolation("docs/specs/lucy-202608-05-demo-spec.md");
  assert.equal(shortDate.rule, "filename");
  const planVersion = collectFilenameViolation("docs/plans/2026-10-28-lucy-v0.25-ops-plan.md");
  assert.equal(planVersion.rule, "filename");
});

test("文件名：v8 技术专名不当作版本段", () => {
  assert.equal(collectFilenameViolation("docs/specs/lucy-20261030-v8-runtime-spec.md"), null);
});

test("文件名：webui 数字流水号 Spec 已封板", () => {
  const violation = collectFilenameViolation("webui/docs/194-access-grade-spec.md");
  assert.equal(violation.rule, "filename");
  assert.match(violation.message, /数字流水号/);
  const oneDigit = collectFilenameViolation("webui/docs/7-access-grade-spec.md");
  assert.equal(oneDigit.rule, "filename");
  const nested = collectFilenameViolation("webui/docs/submodule/194-access-grade-spec.md");
  assert.equal(nested.rule, "filename");
});

test("扫描：模块 docs 子目录与一位流水号会被扫到", () => {
  const root = mkdtempSync(path.join(tmpdir(), "lucy-spec-docs-"));
  try {
    const nested = path.join(root, "webui", "docs", "submodule");
    mkdirSync(nested, { recursive: true });
    writeFileSync(path.join(nested, "194-access-grade-spec.md"), "# x\n");
    writeFileSync(path.join(root, "webui", "docs", "7-access-grade-spec.md"), "# x\n");
    writeFileSync(path.join(root, "webui", "docs", "readme.md"), "# x\n");
    const found = listNumberedSpecsUnder(path.join(root, "webui", "docs"), "webui/docs");
    assert.deepEqual(found, [
      "webui/docs/7-access-grade-spec.md",
      "webui/docs/submodule/194-access-grade-spec.md"
    ]);
    for (const rel of found) {
      assert.equal(collectFilenameViolation(rel).rule, "filename");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const repo = scanRepo();
  assert.ok(
    repo.violations.some((v) => v.file === "webui/docs/07-mcp-auth-proxy-spec.md" && v.rule === "filename"),
    "仓库扫描必须覆盖 webui/docs 下已有的数字流水号 Spec"
  );
});

test("闭口层级：发布取证写法通过", () => {
  const text = SPEC_HEADER + [
    "## 闭口层级",
    "",
    "- 层级：发布取证",
    "- 本条承诺：这一批承诺在目标拓扑上一起成立",
    "- 本条出口：候选集上的系统路径",
    "- 不在本条出口：各模块自己的合同",
    "- 上线关系：本条通过不表示各模块无问题",
    "",
    "## 5. 核心流程（伪代码）",
    "",
    "```text",
    "step()",
    "```",
    ""
  ].join("\n");
  assert.ok(!rulesOf(collectDocViolations(SPEC, text)).includes("close-layer"));
});

test("闭口层级：字段按行精确解析", () => {
  const notContract = SPEC_HEADER + SPEC_BODY.replace("层级：功能合同", "层级：非功能合同");
  assert.match(
    collectDocViolations(SPEC, notContract).find((v) => v.rule === "close-layer").message,
    /只能是/
  );

  const emptyPromise = SPEC_HEADER + SPEC_BODY.replace("本条承诺：示例承诺", "本条承诺：");
  assert.match(
    collectDocViolations(SPEC, emptyPromise).find((v) => v.rule === "close-layer").message,
    /本条承诺/
  );

  const mentionEvidence = SPEC_HEADER + SPEC_BODY.replace(
    "不在本条出口：整库旅程、Agent 路径、故障注入、证据等级",
    "不在本条出口：发布取证层级的整库旅程"
  );
  assert.ok(!rulesOf(collectDocViolations(SPEC, mentionEvidence)).includes("close-layer"));
});

test("闭口层级：缺少小节、层级写两个 → close-layer 违规；省略上线关系放行", () => {
  const missing = collectDocViolations(SPEC, SPEC_HEADER + "## 5. 核心流程（伪代码）\n");
  assert.match(missing.find((v) => v.rule === "close-layer").message, /缺少「闭口层级」/);

  const both = SPEC_HEADER + SPEC_BODY.replace("层级：功能合同", "层级：功能合同或发布取证");
  assert.match(
    collectDocViolations(SPEC, both).find((v) => v.rule === "close-layer").message,
    /只能是/
  );

  const withoutShip = SPEC_HEADER + SPEC_BODY.replace("- 上线关系：本条收口不表示可上线\n", "");
  assert.ok(!rulesOf(collectDocViolations(SPEC, withoutShip)).includes("close-layer"));
});

test("stale-status：作废标记必须紧贴被作废的那句", () => {
  const bare = "A01–A12 记为「未执行且不排期」，本条不可交付 UAT。";
  const marked = "曾记「未执行且不排期」，并推出「不可交付 UAT」。这两句已作废，不得当作现值。";
  const negated = "L25-09 当前仍未执行且不排期，该状态未作废。";
  const otherFact = "登录次数已作废；L25-09 当前仍未执行且不排期，本条不可交付 UAT。";
  assert.equal(collectStaleStatusViolations("docs/reviews/sample.md", bare).length, 1);
  assert.equal(collectStaleStatusViolations("docs/reviews/sample.md", marked).length, 0);
  assert.equal(collectStaleStatusViolations("docs/reviews/sample.md", negated).length, 1);
  assert.equal(collectStaleStatusViolations("docs/reviews/sample.md", otherFact).length, 1);
});

test("stale-status：不走基线豁免", () => {
  const violations = [{ file: "docs/reviews/sample.md", rule: "stale-status", message: "" }];
  const baseline = [{ file: "docs/reviews/sample.md", rule: "stale-status" }];
  const { blocking } = classifyViolations(violations, baseline);
  assert.equal(blocking.length, 1);
  assert.equal(blocking[0].rule, "stale-status");
});

test("stale-status：仓库现值里没有裸写的已作废状态", () => {
  const result = scanRepo();
  const hits = result.blocking.filter((v) => v.rule === "stale-status");
  assert.deepEqual(hits, []);
});

test("判定范围：git 跟踪集合含已入库文件；已跟踪文件不得降级为告警", () => {
  const result = scanRepo();
  assert.ok(result.trackedFiles instanceof Set, "trackedFiles 必须是 Set");
  assert.ok(result.trackedFiles.has("docs/README.md"), "已入库的索引文件应在跟踪集合内");
  for (const w of result.warnings ?? []) {
    assert.ok(
      !result.trackedFiles.has(w.file),
      `${w.file} 已被 git 跟踪，不应只落在告警通道`
    );
  }
});

const COLON = "\uff1a";
const SEMI = "\uff1b";
const COMMA = "\u3001";
const BAR = "\uff5c";
const VIEW = "1920\u00d71080";
const REL = "docs/specs/lucy-20261107-sample-interaction-spec.md";
const QUESTIONS = [
  "Q1 主任务能否从页头和主工作区开始，而不必先读 Spec",
  "Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突",
  "Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因",
  "Q4 决定信息是否足够；截断或隐藏时能否看见原因",
  "Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节",
  "Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance"
];
const ALL_LABELS = ["首访", "空", "加载", "错误", "0 条", "成功", "部分", "主动作", "决定信息"];
const STATE = ["首访", "空", "加载", "错误", "0 条", "成功", "部分"].map((label, index) => `${label}${COLON}可见${index}`).join(SEMI);

function interactionDoc(status, body) {
  return `| 元数据 | 内容 |\n|---|---|\n| 状态 | ${status} |\n\n${body}\n`;
}

function runInteraction(body, planBody, options = {}) {
  const spec = interactionDoc(options.status ?? "草案", body);
  const plan = planBody == null ? null : interactionDoc(options.planStatus ?? "草案", planBody);
  return checkInteractionContract(options.specRel ?? REL, spec, plan, options);
}

function assertFail(result, fragment) {
  assert.ok(result.length > 0, "应当失败");
  assert.match(result.map((item) => item.message).join("\n"), fragment);
}

function inventoryLines(route, labels = ALL_LABELS, start = 1) {
  return labels.map((element, index) => `- E${start + index}${BAR}${route}${BAR}${element}${BAR}主区${BAR}看得到`).join("\n");
}

function idList(count) {
  return Array.from({ length: count }, (_, index) => `E${index + 1}`).join(COMMA);
}

function reviewLines(value = "通过") {
  return QUESTIONS.map((question) => `- ${question}${COLON}${value === "不通过" ? `不通过 原因${COLON}不行` : value}`).join("\n");
}

function contractBody(options = {}) {
  const route = options.route ?? "/admin/agents";
  const prefix = `新路由${COLON}`;
  const paths = route.split(COMMA).map((token) => {
    const trimmed = token.trim();
    return trimmed.startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed;
  });
  const labels = options.labels ?? ALL_LABELS;
  let cursor = 1;
  const generated = paths.map((routePath) => {
    const block = inventoryLines(routePath, labels, cursor);
    cursor += labels.length;
    return block;
  }).join("\n");
  return [
    `见 \`${paths[0]}\`。`,
    "## 交互合同",
    "",
    `- 路由${COLON}${route}`,
    `- 基准页${COLON}${options.benchmark ?? "/catalog"}`,
    `- 一件事${COLON}看清这一页`,
    `- 状态${COLON}${options.state ?? STATE}`,
    `- 主动作${COLON}${options.action ?? "一个 primary，不做第二个"}`,
    `- 决定信息${COLON}下一跳`,
    `- 术语${COLON}${options.term ?? "已登记"}`,
    `- 台账${COLON}${options.ledger ?? "无新台账"}`,
    `- 状态维度${COLON}${options.dimension ?? "同一状态维度不得互相否定"}`,
    "",
    options.between ?? "",
    "## 元素清单",
    "",
    options.inventoryText ?? generated,
    "",
    options.afterInventory ?? "",
    "## 交互评审",
    "",
    options.reviewText ?? reviewLines(),
    ""
  ].join("\n");
}

function browserBody(options = {}) {
  return [
    "## 浏览器验证",
    "",
    `- 路由${COLON}${options.route ?? "/admin/agents"}`,
    `- 视口${COLON}${options.viewport ?? VIEW}`,
    `- 状态${COLON}${options.ids ?? idList(9)}`,
    `- 证据${COLON}${options.evidence ?? "未执行"}`,
    ""
  ].join("\n");
}

function waiverBody() {
  return `## 交互合同豁免\n\n- 原因${COLON}不改变用户可见 WebUI 表面。只加 lint。\n- 不改变${COLON}页面\n`;
}

function waiverPlan() {
  return `## 浏览器验证\n\n不适用${COLON}不改变用户可见 WebUI 表面。\n`;
}

test("SC-01：反引号路由触发，围栏内不触发，生产路由表含 joins", () => {
  assert.ok(loadRegisteredRoutes().has("/joins/:conn/:schema/:table"));
  assertFail(runInteraction("见 `/joins/:conn/:schema/:table`。\n", null), /交互合同/);
  assertFail(runInteraction("见 `/future-board`。\n", null), /交互合同/);
  assertFail(runInteraction("实现落在 webui/src/app/App.tsx。\n", null), /交互合同/);
  assert.deepEqual(runInteraction("```text\n`/future-board`\n```\n正文没有路由。\n", null), []);
  assert.deepEqual(runInteraction("普通句子 /future-board 没有反引号。\n", null), []);
  assert.deepEqual(runInteraction("桌面 `/Users/forrest/Desktop`。\n", null), []);
});

test("SC-02：豁免形状、互斥和授权口令", () => {
  assertFail(runInteraction(`${waiverBody()}\n## 交互合同\n\n- 路由${COLON}/admin/agents\n`, waiverPlan()), /不能并存/);
  assertFail(runInteraction(`${waiverBody()}\n## 交互合同豁免\n\n- 原因${COLON}不改变用户可见 WebUI 表面\n- 不改变${COLON}页面\n`, waiverPlan()), /超过一个/);
  assertFail(runInteraction(`## 交互合同豁免\n\n- 原因${COLON}不改变用户可见 WebUI 表面\n`, waiverPlan()), /2 行/);
  assertFail(runInteraction(`## 交互合同豁免\n\n- 原因${COLON}只是后端\n- 不改变${COLON}页面\n`, waiverPlan()), /不改变用户可见 WebUI 表面/);
  assertFail(runInteraction(`${waiverBody()}\n## 交互评审\n\n说明\n`, waiverPlan()), /交互评审/);
  assertFail(runInteraction(`${waiverBody()}\n## 元素清单\n\n- E1${BAR}/admin/agents${BAR}主动作${BAR}主区${BAR}看得到\n`, waiverPlan()), /元素清单/);
  assertFail(runInteraction(waiverBody(), `## 浏览器验证\n\n不适用${COLON}\n`), /不适用/);
  assert.deepEqual(runInteraction(waiverBody(), waiverPlan()), []);
  assert.deepEqual(runInteraction(waiverBody(), waiverPlan(), { status: "开发授权已获得" }), []);
});

test("SC-03：合同九行的顺序、重复、小节外、状态段和不适用原因", () => {
  const lines = contractBody().split("\n");
  const routeAt = lines.findIndex((line) => line.startsWith(`- 路由${COLON}`));
  [lines[routeAt], lines[routeAt + 1]] = [lines[routeAt + 1], lines[routeAt]];
  assertFail(runInteraction(lines.join("\n"), browserBody()), /标签应为「路由」/);
  const duplicated = contractBody().replace(`- 一件事${COLON}`, `- 路由${COLON}/catalog\n- 一件事${COLON}`);
  assertFail(runInteraction(duplicated, browserBody()), /10 行/);
  assertFail(runInteraction(contractBody().replace(`- 台账${COLON}无新台账\n`, ""), browserBody()), /8 行/);
  assertFail(runInteraction(contractBody({ state: `首访${COLON}a${SEMI}空${COLON}b` }), browserBody()), /7 段/);
  const na = STATE.replace(`首访${COLON}可见0`, `首访${COLON}不适用${COLON}`);
  assertFail(runInteraction(contractBody({ state: na }), browserBody()), /不适用缺少原因/);
  assertFail(runInteraction(contractBody().replace(`- 路由${COLON}`, "- 路由:"), browserBody()), /全角冒号/);
  assert.deepEqual(runInteraction(contractBody(), browserBody()), []);
});

test("SC-04：已登记路由、新路由和基准页", () => {
  const joins = "/joins/:conn/:schema/:table";
  assert.deepEqual(runInteraction(contractBody({ route: joins, inventoryText: inventoryLines(joins) }), browserBody({ route: joins })), []);
  assertFail(runInteraction(contractBody({ route: "/future-board" }), browserBody({ route: "/future-board" })), /路由不合法/);
  const fresh = `新路由${COLON}/future-board`;
  assert.deepEqual(runInteraction(contractBody({ route: fresh }), browserBody({ route: fresh })), []);
  const taken = `新路由${COLON}/admin/agents`;
  assertFail(runInteraction(contractBody({ route: taken }), browserBody({ route: taken })), /路由不合法/);
  assertFail(runInteraction(contractBody({ benchmark: `新模式${COLON}webui/docs/design-system/missing-file.md` }), browserBody()), /新模式文件不存在/);
  assert.deepEqual(runInteraction(contractBody({ benchmark: `新模式${COLON}webui/docs/design-system/00-principles.md` }), browserBody()), []);
});

test("SC-05：主动作必须同时有 primary 和「不做」", () => {
  assertFail(runInteraction(contractBody({ action: "不做第二个" }), browserBody()), /primary/);
  assertFail(runInteraction(contractBody({ action: "一个 primary" }), browserBody()), /不做/);
});

test("SC-06：台账必须是无新台账或合法 UX 编号", () => {
  assertFail(runInteraction(contractBody({ ledger: "以后再说" }), browserBody()), /台账/);
  assert.deepEqual(runInteraction(contractBody({ ledger: "见 UX-CATALOG-001" }), browserBody()), []);
});

test("SC-07：标记行、问句和两个合同标题之间不得插入别的二级标题", () => {
  assertFail(runInteraction("交互合同适用\n", null), /交互合同/);
  assert.deepEqual(runInteraction("```text\n交互合同适用\n```\n没有别的触发。\n", null), []);
  assertFail(runInteraction(contractBody({ reviewText: reviewLines().replace("主任务", "主路径") }), browserBody()), /标签应为/);
  assertFail(runInteraction(contractBody({ reviewText: `${reviewLines()}\n- ${QUESTIONS[0]}${COLON}通过` }), browserBody()), /7 行/);
  assertFail(runInteraction(contractBody({ between: "## 别的标题\n\n说明\n" }), browserBody()), /必须是「元素清单」/);
  assertFail(runInteraction(contractBody({ afterInventory: "## 别的标题\n\n说明\n" }), browserBody()), /必须是「交互评审」/);
});

test("SC-08：授权口令只强制触发合同的六问；已批准开工不取消 grandfather", () => {
  assertFail(runInteraction(contractBody({ reviewText: reviewLines("未评") }), browserBody(), { status: "开发授权已获得" }), /六问必须全是「通过」/);
  assert.deepEqual(runInteraction(contractBody(), browserBody(), { status: "开发授权已获得" }), []);
  assert.deepEqual(runInteraction(waiverBody(), waiverPlan(), { status: "开发授权已获得" }), []);
  assert.deepEqual(runInteraction("见 `/admin/agents`。\n", null, { status: "已批准开工", grandfatherFiles: [REL] }), []);
  assert.deepEqual(runInteraction(contractBody({ reviewText: reviewLines("未评") }), browserBody()), []);
});

test("SC-09：证据形状通过不等于台账 Verified", () => {
  const evidenceRel = "docs/reviews/interaction-shape.md";
  const linesFor = ({ missing, twice, extra } = {}) => {
    const lines = Array.from({ length: 9 }, (_, index) => `E${index + 1}`).filter((id) => id !== missing).map((id) => `${id}${COLON}通过`);
    if (twice) lines.push(`E1${COLON}失败`);
    if (extra) lines.push(`E99${COLON}通过`);
    return ["/admin/agents", VIEW, ...lines].join("\n");
  };
  assertFail(runInteraction(contractBody(), "## 其他\n\n没有浏览器。\n"), /浏览器验证/);
  assertFail(runInteraction(contractBody(), browserBody({ viewport: "1920x1080" })), /视口/);
  assertFail(runInteraction(contractBody(), browserBody({ evidence: "docs/reviews" })), /目录/);
  assertFail(runInteraction(contractBody(), browserBody({ evidence: "../docs/reviews/a.md" })), /越界/);
  assertFail(runInteraction(contractBody(), browserBody({ evidence: "docs/README.md" })), /允许范围/);
  assertFail(runInteraction(contractBody(), browserBody({ evidence: "docs/reviews/missing-interaction-evidence.md" })), /不存在/);
  assertFail(runInteraction(contractBody(), browserBody({ evidence: evidenceRel }), { files: { [evidenceRel]: linesFor({ missing: "E9" }) } }), /E9/);
  assertFail(runInteraction(contractBody(), browserBody({ evidence: evidenceRel }), { files: { [evidenceRel]: linesFor({ twice: true }) } }), /E1/);
  assertFail(runInteraction(contractBody(), browserBody({ evidence: evidenceRel }), { files: { [evidenceRel]: linesFor({ extra: true }) } }), /E99/);
  assertFail(runInteraction(contractBody(), browserBody({ ids: `${idList(9)}${COMMA}E999` })), /必须恰好是/);
  assertFail(runInteraction(contractBody(), browserBody({ ids: idList(8) })), /必须恰好是/);
  assertFail(runInteraction(contractBody(), browserBody({ ids: ["E1", "E1", "E3", "E4", "E5", "E6", "E7", "E8", "E9"].join(COMMA) })), /必须恰好是/);
  assertFail(runInteraction(contractBody(), browserBody(), { planStatus: "浏览器验证已完成" }), /未执行/);
  assert.deepEqual(runInteraction(contractBody(), browserBody({ evidence: evidenceRel }), { files: { [evidenceRel]: linesFor() } }), []);
});

test("SC-10：grandfather 先跳过；授权口令或标记行才进入检查", () => {
  const broken = `见 \`/admin/agents\`。\n\n## 交互合同豁免\n\n- 原因${COLON}随便\n`;
  assert.deepEqual(runInteraction(broken, null, { grandfatherFiles: [REL] }), []);
  assertFail(runInteraction(broken, waiverPlan(), { status: "开发授权已获得", grandfatherFiles: [REL] }), /2 行/);
  assertFail(runInteraction("交互合同适用\n见 `/admin/agents`。\n", null, { grandfatherFiles: [REL] }), /交互合同/);
});

test("SC-15：元素清单的编号、必填元素、重复、禁止记号和清单外结果", () => {
  assertFail(runInteraction(contractBody().replace("## 元素清单\n", "## 清单\n"), browserBody()), /元素清单/);
  assertFail(runInteraction(`${contractBody()}\n## 元素清单\n\n- E1${BAR}/admin/agents${BAR}主动作${BAR}主区${BAR}看得到\n`, browserBody()), /超过一个/);
  assertFail(runInteraction(contractBody().replace(`- E2${BAR}`, `- E3${BAR}`), browserBody()), /连续递增/);
  assertFail(runInteraction(contractBody().replace(`${BAR}决定信息${BAR}`, `${BAR}备注${BAR}`), browserBody()), /缺少：.*决定信息/);
  assertFail(runInteraction(contractBody().replace(`${BAR}空${BAR}`, `${BAR}首访${BAR}`), browserBody()), /元素重复/);
  assertFail(runInteraction(contractBody().replace("看得到", "看得到 class=foo"), browserBody()), /class=/);
  assertFail(runInteraction(contractBody().replace("主区", "主区 DOM"), browserBody()), /DOM/);
  assertFail(runInteraction(contractBody().replace("看得到", "间距 12px"), browserBody()), /像素/);
  assertFail(runInteraction(contractBody({ between: "## 别的标题\n\n说明\n" }), browserBody()), /元素清单/);
  const state = STATE.replace(`首访${COLON}可见0`, `首访${COLON}不适用${COLON}没有首访`);
  const labels = ALL_LABELS.filter((label) => label !== "首访");
  assert.deepEqual(runInteraction(contractBody({ state, labels }), browserBody({ ids: idList(8) })), []);
  assert.deepEqual(runInteraction(contractBody({ state }), browserBody()), []);
  const route = `/admin/agents${COMMA}/catalog`;
  assert.deepEqual(runInteraction(contractBody({ route }), browserBody({ route, ids: idList(18) })), []);
  const evidenceRel = "docs/reviews/interaction-extra.md";
  const extra = ["/admin/agents", VIEW, ...Array.from({ length: 9 }, (_, index) => `E${index + 1}${COLON}通过`), `E99${COLON}失败`].join("\n");
  assertFail(runInteraction(contractBody(), browserBody({ evidence: evidenceRel }), { files: { [evidenceRel]: extra } }), /E99/);
});

test("本门禁 Spec 的豁免在写上开发授权已获得之后仍然通过", () => {
  const specRel = "docs/specs/lucy-20261107-ui-interaction-contract-gate-spec.md";
  const spec = readFileSync(new URL("../docs/specs/lucy-20261107-ui-interaction-contract-gate-spec.md", import.meta.url), "utf8");
  const plan = readFileSync(new URL("../docs/plans/lucy-20261107-ui-interaction-contract-gate-plan.md", import.meta.url), "utf8");
  assert.deepEqual(checkInteractionContract(specRel, spec, plan, { grandfatherFiles: [] }), []);
  const authorized = spec.replace(/^\|\s*状态\s*\|([^|\n]*)\|/m, "| 状态 | 开发授权已获得 |");
  assert.match(authorized, /\| 状态 \| 开发授权已获得 \|/);
  assert.deepEqual(checkInteractionContract(specRel, authorized, plan, { grandfatherFiles: [specRel] }), []);
});

test("REQ-0165：部分状态属于单一元素状态，待执行浏览器计划覆盖全部 E 编号", () => {
  const specRel = "docs/specs/lucy-20261202-authorization-summary-ia-declutter-spec.md";
  const spec = readFileSync(new URL(`../${specRel}`, import.meta.url), "utf8");
  const plan = readFileSync(new URL("../docs/plans/lucy-20261202-authorization-summary-ia-declutter-plan.md", import.meta.url), "utf8");
  const check = (body, browserPlan) => checkInteractionContract(specRel, body, browserPlan, { grandfatherFiles: [] });
  assert.deepEqual(check(spec, plan), []);
  assertFail(check(spec.replace("｜部分｜", "｜部分／不可用／候选｜"), plan), /元素清单缺少.*部分/);
  assertFail(check(spec, plan.replace("、E14", "")), /E14/);
});

test("SC-11 / SC-12：治理句子写进 DEVELOPMENT.md 和台账 README", () => {
  const dev = readFileSync(new URL("../docs/governance/DEVELOPMENT.md", import.meta.url), "utf8");
  assert.match(dev, /其他说法不取消跳过/);
  assert.match(dev, /这一步不是 lint/);
  assert.match(dev, /六问只适用于触发且没有有效豁免的 Spec/);
  assert.match(dev, /恰好覆盖/);
  assert.match(dev, /不在本轮补清单/);
  const ledger = readFileSync(new URL("../docs/ui-ux-feedback/README.md", import.meta.url), "utf8");
  assert.match(ledger, /没有修复时不得写成 Fixed/);
  assert.match(ledger, /记号不代替复核/);
});

test("SC-14：生产 grandfather 名单内的现行 Spec 不因交互合同失败", () => {
  const listed = new Set(JSON.parse(readFileSync(new URL("../docs/governance/ui-interaction-contract-grandfather.json", import.meta.url), "utf8")).files);
  const hits = scanRepo().violations.filter((item) => item.rule === "interaction-contract" && listed.has(item.file));
  assert.deepEqual(hits, []);
});

function makeDesignSystem(files) {
  const root = mkdtempSync(path.join(tmpdir(), "ds-lint-"));
  const dir = path.join(root, "webui/docs/design-system");
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return root;
}

const DS_CHAPTER_OK = "# 章\n\n| 元数据 | 内容 |\n|---|---|\n| 版本 | v1.0 |\n| 撰写日期 | 2026-11-14 |\n";

test("设计系统：章节齐备且被 README 链接 → 无违规", () => {
  const root = makeDesignSystem({ "README.md": "- `10-a.md`：A\n", "10-a.md": DS_CHAPTER_OK });
  try {
    assert.deepEqual(collectDesignSystemViolations(root, "2026-11-14", { skipDesignDecisions: true }), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("设计系统：章节未入 README、缺版本 → ds-index、ds-meta", () => {
  const root = makeDesignSystem({ "README.md": "无\n", "10-a.md": "# 章\n\n无头部\n" });
  try {
    const rules = collectDesignSystemViolations(root, "2026-11-14", { skipDesignDecisions: true }).map((v) => v.rule);
    assert.ok(rules.includes("ds-index"));
    assert.ok(rules.includes("ds-meta"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const DS_ROOT = fileURLToPath(new URL("../", import.meta.url));
const DS_GOV_REL = "webui/docs/design-system/99-governance.md";
const DS_GOV_CHAPTERS = [
  "01-foundations-color.md",
  "14-components-filter-input.md",
  "15-components-overlay.md",
  "20-patterns-page-layout.md"
];

const DS_GOV_ARCHIVE = [
  "| TD-174-01 | [`20-patterns-page-layout.md`](20-patterns-page-layout.md) §8 | 2026-11-14 |",
  "| TD-188-01 | [`20-patterns-page-layout.md`](20-patterns-page-layout.md) §10 | 2026-11-14 |",
  "| TD-20261029-01 | [`14-components-filter-input.md`](14-components-filter-input.md)（INV-1–INV-3） | 2026-11-14 |",
  "| TD-20261030-01 | [`20-patterns-page-layout.md`](20-patterns-page-layout.md) §9 | 2026-11-14 |",
  "| TD-20261114-01 | [`15-components-overlay.md`](15-components-overlay.md) §2（v1.1，委托人裁决） | 2026-11-14 |",
  "| TD-187-01 | [`01-foundations-color.md`](01-foundations-color.md)「数据可视化双系列与信号样式」（v1.2，委托人批准升格） | 2027-01-01 |"
];

const DS_GOV_CHAPTER_TEXT =
  "# 章\n\n| 元数据 | 内容 |\n|---|---|\n| 版本 | v1.0 |\n| 撰写日期 | 2026-11-14 |\n";

function syntheticGovernance() {
  return [
    "# 设计规范治理",
    "",
    "| 元数据 | 内容 |",
    "|---|---|",
    "| 版本 | v1.0 |",
    "| 撰写日期 | 2026-11-14 |",
    "",
    "### 当前临时决策",
    "",
    "当前无未升格临时决策。",
    "",
    "### 已升格临时决策（归档，编号保留供旧 Spec 引用）",
    "",
    "| 编号 | 升格到 | 日期 |",
    "|---|---|---|",
    ...DS_GOV_ARCHIVE,
    "",
    "### 临时决策处置历史",
    "",
    "| 编号 | 次序 | 动作 | 日期 | 原期限 | 责任人 | 复核人 | 理由 | 依据 | 裁决 | 承接 | 验证 | 差异 | 影响 | 下一步 | 新期限 |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    "",
    "### 历史引用迁移",
    "",
    "| 原引用 | 后继引用 | 日期 | 裁决 |",
    "|---|---|---|---|",
    ""
  ].join("\n");
}

/** 在隔离根写入固定最小合成治理文件、六条冻结归档与四个最小章节，供设计决策静态检查夹具使用。 */
function makeGovernanceRoot(t, mutate) {
  const root = mkdtempSync(path.join(tmpdir(), "lucy-ds-gov-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "webui/docs/design-system");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "99-governance.md"), syntheticGovernance());
  for (const name of DS_GOV_CHAPTERS) writeFileSync(path.join(dir, name), DS_GOV_CHAPTER_TEXT);
  writeFileSync(
    path.join(dir, "README.md"),
    ["99-governance.md", ...DS_GOV_CHAPTERS].map((name) => `- \`${name}\``).join("\n") + "\n"
  );
  if (mutate) mutate({ root, dir, govPath: path.join(dir, "99-governance.md") });
  return root;
}

function runGovernance(root, today = "2027-02-28") {
  return collectDesignSystemViolations(root, today, { env: {}, staticOnly: true });
}

function mutateGovernance(t, mutate) {
  return makeGovernanceRoot(t, ({ govPath }) => {
    const next = mutate(readFileSync(govPath, "utf8"));
    if (next !== undefined) writeFileSync(govPath, next);
  });
}

const ACTIVE_HEADER = [
  "| 编号 | 范围 | 失效条件 | 负责人 | 升级期限 |",
  "|---|---|---|---|---|"
].join("\n");

function activeRow(deadline, id = "TD-TEST-01") {
  return `| ${id} | 访问关系图临时色板 | REQ-0400 正式规范生效 | 设计维护者 | ${deadline} |`;
}

function withActiveRow(row) {
  return (text) => text.replace("当前无未升格临时决策。", `${ACTIVE_HEADER}\n${row}`);
}

function dropGovernanceSection(title) {
  return (text) => {
    const start = text.indexOf(`### ${title}`);
    assert.ok(start >= 0, `夹具缺少小节：${title}`);
    const rest = text.slice(start + 4);
    const next = rest.search(/\n#{2,3} /);
    return text.slice(0, start) + (next >= 0 ? rest.slice(next + 1) : "");
  };
}

test("REQ-0401 设计决策：合规 99-governance 静态检查通过；缺治理文件、缺历史表或迁移表均阻塞", (t) => {
  const okRoot = makeGovernanceRoot(t);
  assert.deepEqual(runGovernance(okRoot, "2027-01-01"), []);
  assert.deepEqual(runGovernance(okRoot, "2027-02-28"), []);

  const noGov = makeGovernanceRoot(t, ({ dir }) => rmSync(path.join(dir, "99-governance.md")));
  const noGovViolations = runGovernance(noGov);
  assert.ok(noGovViolations.length > 0, "缺 99-governance.md 必须拒绝");
  assert.ok(noGovViolations.every((v) => v.file === DS_GOV_REL && v.alwaysBlocking === true));

  for (const title of ["临时决策处置历史", "历史引用迁移"]) {
    const root = mutateGovernance(t, dropGovernanceSection(title));
    const violations = runGovernance(root);
    assert.ok(violations.length > 0, `缺「${title}」表必须拒绝`);
    assert.ok(violations.every((v) => v.alwaysBlocking === true), `「${title}」违规须始终阻塞`);
  }
});

test("REQ-0401 设计决策：截止日含当日，当日／次日通过，昨日／空日期／非法日历日期定位拒绝", (t) => {
  assert.deepEqual(runGovernance(mutateGovernance(t, withActiveRow(activeRow("2027-02-28"))), "2027-02-28"), []);
  assert.deepEqual(runGovernance(mutateGovernance(t, withActiveRow(activeRow("2027-03-01"))), "2027-02-28"), []);
  for (const deadline of ["2027-02-27", "", "2027-02-30", "2027-13-01"]) {
    const violations = runGovernance(mutateGovernance(t, withActiveRow(activeRow(deadline))), "2027-02-28");
    assert.ok(violations.length > 0, `期限「${deadline}」必须拒绝`);
    const messages = violations.map((v) => `${v.file} [${v.rule}] ${v.message}`).join("\n");
    assert.match(messages, /TD-TEST-01/, `诊断应定位编号：${deadline}`);
  }
});

test("REQ-0401 设计决策：旧行内冒号格式与活动表／空态原句混写均拒绝，不静默放行", (t) => {
  const legacyHeader = "| 编号 | 模式 |\n|---|---|";
  const legacy = mutateGovernance(t, (text) =>
    text.replace("当前无未升格临时决策。", `${legacyHeader}\n| TD-1 | a | 升级期限：2027-02-28 |`)
  );
  assert.ok(runGovernance(legacy).length > 0, "旧行内冒号格式不得被当作合法活动表");

  const prefixed = mutateGovernance(t, withActiveRow(activeRow("升级期限：2027-02-28")));
  assert.ok(runGovernance(prefixed).length > 0, "期限单元格须直接 YYYY-MM-DD，带前缀应拒绝");

  const mixed = mutateGovernance(t, (text) =>
    text.replace("当前无未升格临时决策。", `当前无未升格临时决策。\n\n${ACTIVE_HEADER}\n${activeRow("2027-02-28")}`)
  );
  assert.ok(runGovernance(mixed).length > 0, "空态原句与活动表混写必须拒绝");
});

test("REQ-0401：真实仓库 99-governance 通过单文件严格检查，设计决策违规不因未跟踪或基线降级", () => {
  assert.deepEqual(
    collectDesignSystemViolations(DS_ROOT, new Date().toISOString().slice(0, 10), { env: {}, staticOnly: true }),
    []
  );
  const single = lintSingleFile(DS_GOV_REL);
  assert.equal(single.blocking.length, 0);
  assert.ok(Array.isArray(single.notes));

  const violation = { file: DS_GOV_REL, rule: "ds-td-expiry", message: "x", alwaysBlocking: true };
  const untracked = classifyViolations([violation], [], new Set(["docs/README.md"]));
  assert.equal(untracked.blocking.length, 1);
  assert.equal(untracked.warnings.length, 0);
  const baselined = classifyViolations(
    [{ file: DS_GOV_REL, rule: "ds-td-expiry", message: "x" }],
    [{ file: DS_GOV_REL, rule: "ds-td-expiry" }],
    new Set()
  );
  assert.equal(baselined.blocking.length, 1);
});

test("REQ-0401 CI：lint:spec-suite 以正式模式明传事件基线、候选 SHA 与事件类型", () => {
  const workflow = readFileSync(new URL("../.github/workflows/lucy-ci.yml", import.meta.url), "utf8");
  const step = workflow.split(/\n\s+- /).find((chunk) => chunk.includes("run: npm run lint:spec-suite"));
  assert.ok(step, "spec-checks 缺少 lint:spec-suite 步骤");
  assert.match(step, /LUCY_TD_MODE:\s*formal/);
  assert.match(step, /LUCY_TD_EVENT:\s*\$\{\{\s*github\.event_name\s*\}\}/);
  assert.match(step, /LUCY_TD_BASE:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\|\|\s*github\.event\.before\s*\}\}/);
  assert.match(step, /LUCY_TD_HEAD:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\|\|\s*github\.sha\s*\}\}/);
  assert.ok(!/^\s*if:/m.test(step), "lint:spec-suite 步骤不得条件跳过");
});

test("Design System Compliance：引用不存在的章节 → ds-ref；引用存在的章节不报", () => {
  const body = (ref) =>
    SPEC_HEADER + SPEC_BODY + "\n## 10. Design System Compliance\n\n### Referenced Specs\n\n- `webui/docs/design-system/" + ref + "`\n\n" +
    "### What This Change Follows\n\n- x\n\n### Exceptions (If Any)\n\n- None\n\n### Follow-up Needed\n\n- None\n";
  assert.ok(rulesOf(collectDocViolations(SPEC, body("99-nope-missing.md"))).includes("ds-ref"));
  assert.ok(!rulesOf(collectDocViolations(SPEC, body("10-components-button.md"))).includes("ds-ref"));
});

const VOCAB_SPEC = "docs/specs/lucy-20261122-status-vocab-fixture-spec.md";

function vocabDoc(statusRow, { header = "状态", body = "" } = {}) {
  return [
    "# 夹具",
    "",
    "| 元数据 | 内容 |",
    "|---|---|",
    `| ${header} | ${statusRow} |`,
    "",
    body
  ].join("\n");
}

test("status-vocab：英文整词命中／中文与未授权句放行／缺状态行不报（建议书 §6.2 第 2 条）", () => {
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("Implemented")).length, 1);
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("草案")).length, 0);
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("终稿已确权，未获开发授权")).length, 0);
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("当前草稿 `r6` 不是放行包")).length, 0);
  // 缺状态行 → 本规则绝不报（归 metadata）
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, "# 裸文档\n\n无元数据表\n").length, 0);
  // 扫描面＝头部元数据表；正文引用英文词不受本条约束
  assert.equal(
    collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("草案", { body: "正文提到 Implemented 与 Draft 不算违规。\n" })).length,
    0
  );
});

test("status-vocab：版本段排除／词边界／大小写敏感（建议书 §3.4／B1）", () => {
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("v0.1-draft；草案")).length, 0);
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("v0.2-draft；终稿已确权")).length, 0);
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("当前 Draft `r6` 不是放行包")).length, 1);
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("当前 draft 包")).length, 0);
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("Drafts 不是独立词")).length, 0);
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("Approved for planning")).length, 1);
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("Superseded by X")).length, 1);
  assert.equal(collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("Ready for Review")).length, 1);
});

test("status-vocab：表头 Status 独立扫描，不经 statusCell（建议书 §3.4／B2）", () => {
  const headerOnly = collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("草案", { header: "Status" }));
  assert.equal(headerOnly.length, 1);
  assert.match(headerOnly[0].message, /Status/);
  const both = collectStatusVocabViolations(VOCAB_SPEC, vocabDoc("Implemented", { header: "Status" }));
  assert.equal(both.length, 2);
});

const FUNNEL_REL = "docs/specs/lucy-20261122-status-funnel-fixture-spec.md";

function funnelDoc({ stage, status, layer = "功能合同", scope = undefined, marker = false }) {
  const rows = ["| 元数据 | 内容 |", "|---|---|"];
  if (stage !== undefined) rows.push(`| 阶段 | ${stage} |`);
  rows.push(`| 状态 | ${status} |`);
  if (scope !== undefined) rows.push(`| 收口范围 | ${scope} |`);
  const parts = ["# 夹具", "", ...rows, ""];
  if (layer) {
    const ship = layer === "发布取证" ? "本条通过不表示各模块无问题" : "本条收口不表示可上线";
    parts.push("## 闭口层级", "", `- 层级：${layer}`, "- 本条承诺：x", "- 本条出口：x", "- 不在本条出口：x", `- 上线关系：${ship}`, "");
  }
  if (marker) parts.push("状态漏斗门禁：纳入检查", "");
  return parts.join("\n");
}

function runFunnel({ stage, status, layer, scope, marker = false, planStatus = null, grandfather = false }) {
  const text = funnelDoc({ stage, status, layer, scope, marker });
  const planText = planStatus == null ? null : `| 元数据 | 内容 |\n|---|---|\n| 状态 | ${planStatus} |\n`;
  return checkStatusFunnel(FUNNEL_REL, text, planText, {
    grandfatherFiles: grandfather ? [FUNNEL_REL] : []
  });
}

function funnelFail(result, fragment) {
  assert.ok(result.length > 0, "应当失败");
  assert.match(result[0].message, fragment);
}

test("SC-01／SC-02：非 grandfather 缺阶段行失败；非法 CODE 失败；去 * 后整格匹配", () => {
  funnelFail(runFunnel({ stage: undefined, status: "草案" }), /恰好一行「阶段」/);
  funnelFail(runFunnel({ stage: "S6", status: "草案" }), /不是合法阶段码/);
  funnelFail(runFunnel({ stage: "S3｜可上线", status: "草案" }), /不是合法阶段码/);
  funnelFail(runFunnel({ stage: "s3", status: "草案" }), /不是合法阶段码/);
  assert.deepEqual(runFunnel({ stage: "*S3*", status: "草案" }), []);
  assert.deepEqual(runFunnel({ stage: " S3 ", status: "开发授权已获得；实现进行中" }), []);
});

test("SC-03：S5／S5.func 命中未收口短语表失败（含 ≠功能已收口），无短语通过", () => {
  funnelFail(runFunnel({ stage: "S5", status: "≠功能已收口" }), /未收口短语「≠功能已收口」/);
  funnelFail(runFunnel({ stage: "S5", status: "≠ 功能合同收口" }), /未收口短语/);
  funnelFail(runFunnel({ stage: "S5", status: "功能合同尚未收口" }), /未收口短语/);
  funnelFail(runFunnel({ stage: "S5", status: "实现进行中" }), /未收口短语「实现进行中」/);
  funnelFail(runFunnel({ stage: "S5.func", status: "实现进行中" }), /未收口短语「实现进行中」/);
  assert.deepEqual(runFunnel({ stage: "S5", status: "功能合同已收口" }), []);
  assert.deepEqual(runFunnel({ stage: "S5.func", status: "功能合同已收口" }), []);
});

test("SC-04：S1／S2 含授权口令失败；S3 含口令通过", () => {
  funnelFail(runFunnel({ stage: "S1", status: "开发授权已获得；实现中" }), /不得含「开发授权已获得」/);
  funnelFail(runFunnel({ stage: "S2", status: "开发授权已获得；实现中" }), /不得含「开发授权已获得」/);
  assert.deepEqual(runFunnel({ stage: "S3", status: "开发授权已获得；实现进行中" }), []);
});

test("SC-05：状态行 ≠ 可上线 通过；阶段:后把可上线／UAT 当作阶段码失败；≠-前缀放行", () => {
  assert.deepEqual(runFunnel({ stage: "S3", status: "S3｜v1.0。仍 ≠ 可上线；≠ UAT PASS" }), []);
  assert.deepEqual(runFunnel({ stage: "S3", status: "S3｜v1.0。阶段：≠ 可上线" }), []);
  assert.deepEqual(runFunnel({ stage: "S3", status: "S3｜v1.0。阶段：≠ UAT PASS" }), []);
  funnelFail(runFunnel({ stage: "S3", status: "阶段：可上线" }), /当作阶段码/);
  funnelFail(runFunnel({ stage: "S3", status: "阶段： UAT PASS" }), /当作阶段码/);
  funnelFail(runFunnel({ stage: "S3", status: "阶段：测试台PASS" }), /当作阶段码/);
  assert.deepEqual(runFunnel({ stage: "S3", status: "阶段：S3｜v1.0。仍 ≠ 可上线" }), []);
});

test("SC-06：发布取证禁止 S5／S5.func；放行 S1–S4／S5.rel／退出子态；功能合同禁止 S5.rel；S5.rel 不得含在途短语", () => {
  funnelFail(runFunnel({ stage: "S5", status: "功能合同已收口", layer: "发布取证" }), /不得为 S5/);
  funnelFail(runFunnel({ stage: "S5.func", status: "功能合同已收口", layer: "发布取证" }), /不得为 S5/);
  funnelFail(runFunnel({ stage: "S5.rel", status: "发布取证已收口", layer: "功能合同" }), /不得为 S5\.rel/);
  assert.deepEqual(runFunnel({ stage: "S3", status: "开发授权已获得；实现进行中", layer: "发布取证" }), []);
  assert.deepEqual(runFunnel({ stage: "S4", status: "开发授权已获得；待验收", layer: "发布取证" }), []);
  assert.deepEqual(runFunnel({ stage: "S5.rel", status: "发布取证已收口", layer: "发布取证" }), []);
  assert.deepEqual(runFunnel({ stage: "S5.defer", status: "S5.defer｜延期", layer: "发布取证" }), []);
  assert.deepEqual(runFunnel({ stage: "S5.wont", status: "S5.wont｜结案不做", layer: "发布取证" }), []);
  assert.deepEqual(runFunnel({ stage: "S5.superseded", status: "S5.superseded｜被取代", layer: "发布取证" }), []);
  funnelFail(runFunnel({ stage: "S5.rel", status: "实现进行中", layer: "发布取证" }), /在途短语/);
  funnelFail(runFunnel({ stage: "X_REL", status: "发布取证已收口", layer: "发布取证" }), /不是合法阶段码/);
});

test("SC-06b：S5 终态带子态合法；旧 X_* 非法", () => {
  assert.deepEqual(runFunnel({ stage: "S5.defer", status: "S5.defer｜延期" }), []);
  assert.deepEqual(runFunnel({ stage: "S5.wont", status: "S5.wont｜结案不做" }), []);
  assert.deepEqual(runFunnel({ stage: "S5.superseded", status: "S5.superseded｜被取代" }), []);
  funnelFail(runFunnel({ stage: "X_DEF", status: "延期" }), /不是合法阶段码/);
  funnelFail(runFunnel({ stage: "X_SUP", status: "被取代" }), /不是合法阶段码/);
});

test("SC-07／SC-08：收口范围仅 S5／S5.func；S5／S5.func 合法收口范围通过", () => {
  assert.deepEqual(runFunnel({ stage: "S5", status: "功能合同已收口", scope: "示例范围" }), []);
  assert.deepEqual(runFunnel({ stage: "S5.func", status: "功能合同已收口", scope: "示例范围" }), []);
  funnelFail(runFunnel({ stage: "S4", status: "实现已落地", scope: "示例范围" }), /收口范围/);
  funnelFail(runFunnel({ stage: "S5.rel", status: "发布取证已收口", layer: "发布取证", scope: "示例范围" }), /收口范围/);
  funnelFail(runFunnel({ stage: "S5.defer", status: "延期", scope: "示例范围" }), /收口范围/);
  funnelFail(runFunnel({ stage: "S5", status: "功能合同已收口", scope: "" }), /收口范围/);
});

test("SC-09／SC-10／SC-11：grandfather 跳过；口令或标记行取消跳过", () => {
  assert.deepEqual(runFunnel({ stage: undefined, status: "草案", grandfather: true }), []);
  funnelFail(runFunnel({ stage: undefined, status: "开发授权已获得；实现中", grandfather: true }), /恰好一行「阶段」/);
  funnelFail(runFunnel({ stage: undefined, status: "草案", marker: true, grandfather: true }), /恰好一行「阶段」/);
});

test("SC-12：Plan 镜像前缀与 Spec 阶段码一致（含点分码边界）", () => {
  assert.deepEqual(runFunnel({ stage: "S3", status: "开发授权已获得；实现进行中", planStatus: "阶段:S3｜v1.0。实现进行中" }), []);
  assert.deepEqual(runFunnel({ stage: "S3", status: "开发授权已获得；实现进行中", planStatus: "S3｜v1.0" }), []);
  assert.deepEqual(runFunnel({ stage: "S3", status: "开发授权已获得；实现进行中", planStatus: "S3。v1.0" }), []);
  assert.deepEqual(runFunnel({ stage: "S3", status: "开发授权已获得；实现进行中", planStatus: "*S3｜v1.0*" }), []);
  assert.deepEqual(runFunnel({ stage: "S5.rel", status: "发布取证已收口", layer: "发布取证", planStatus: "S5.rel｜v1.0" }), []);
  assert.deepEqual(runFunnel({ stage: "S5.defer", status: "延期", planStatus: "阶段:S5.defer｜v1.0" }), []);
  funnelFail(runFunnel({ stage: "S5.rel", status: "发布取证已收口", layer: "发布取证", planStatus: "S5｜v1.0" }), /未镜像/);
  funnelFail(runFunnel({ stage: "S3", status: "开发授权已获得；实现进行中", planStatus: "**S3**｜v1.0" }), /未镜像/);
  funnelFail(runFunnel({ stage: "S3", status: "开发授权已获得；实现进行中", planStatus: "阶段:S4｜v1.0" }), /未镜像/);
  funnelFail(runFunnel({ stage: "S4", status: "实现已落地", planStatus: "S3｜v1.0" }), /未镜像/);
});

test("inventory-stage：前缀解析与主 Spec 提取", () => {
  assert.equal(inventoryStagePrefix("S5｜功能合同已收口"), "S5");
  assert.equal(inventoryStagePrefix("S5.rel｜发布取证已收口"), "S5.rel");
  assert.equal(inventoryStagePrefix("S5.defer｜延期"), "S5.defer");
  assert.equal(inventoryStagePrefix("*S3｜实现进行中*"), "S3");
  assert.equal(inventoryStagePrefix("功能合同已收口"), null);
  assert.equal(inventoryStagePrefix("X_REL｜发布取证已收口"), null);
  assert.deepEqual(
    inventoryPrimarySpecRels(
      "[Spec](../specs/lucy-20261118-lucy-ops-reader-headless-governance-acl-spec.md) · 前序 [可问治理面](../specs/lucy-20261101-ops-evidence-askable-governance-spec.md)"
    ),
    ["docs/specs/lucy-20261118-lucy-ops-reader-headless-governance-acl-spec.md"]
  );
  assert.deepEqual(
    inventoryPrimarySpecRels("[Spec 191](../../webui/docs/191-execution-runtime-reload-spec.md)"),
    []
  );
  assert.deepEqual(
    inventoryPrimarySpecRels(
      "前序 [P1-45](../specs/lucy-20261118-inferred-turn-rebuild-recovery-spec.md) · [fde-pack-gate-parallel-plan](lucy-20261118-fde-pack-gate-parallel-plan.md)"
    ),
    []
  );
});

test("inventory-stage：缺前缀／与 Spec 阶段不一致失败；对齐通过", () => {
  const inv = [
    "| 清单 ID | 优先级 | 标题 | REQ | 闸 / 轨 | 核心分母 | 跟进状态 | Spec／Plan |",
    "|---|---|---|---|---|---|---|---|",
    "| P1-99 | P1 | 示例 | REQ-x | x | 否 | 功能合同已收口 | [Spec](../specs/lucy-fixture-a-spec.md) |",
    "| P1-98 | P1 | 示例2 | REQ-y | x | 否 | S4｜实现已落地 | [Spec](../specs/lucy-fixture-b-spec.md) |",
    "| P1-97 | P1 | 示例3 | REQ-z | x | 否 | S5｜功能合同已收口 | [Spec](../specs/lucy-fixture-c-spec.md) |"
  ].join("\n");
  const files = {
    "docs/plans/fixture-inventory.md": inv,
    "docs/specs/lucy-fixture-a-spec.md": "| 阶段 | S5 |\n| 状态 | S5｜功能合同已收口 |\n",
    "docs/specs/lucy-fixture-b-spec.md": "| 阶段 | S5 |\n| 状态 | S5｜功能合同已收口 |\n",
    "docs/specs/lucy-fixture-c-spec.md": "| 阶段 | S5 |\n| 状态 | S5｜功能合同已收口 |\n"
  };
  const result = checkInventoryStageMirror({
    inventoryFiles: ["docs/plans/fixture-inventory.md"],
    readText: (rel) => files[rel],
    exists: (rel) => Object.prototype.hasOwnProperty.call(files, rel)
  });
  assert.equal(result.length, 2);
  assert.match(result[0].message, /P1-99.*须以阶段码/);
  assert.match(result[1].message, /P1-98.*S4 ≠ Spec .* S5/);
  const okInv = inv.replace("功能合同已收口 | [Spec](../specs/lucy-fixture-a-spec.md)", "S5｜功能合同已收口 | [Spec](../specs/lucy-fixture-a-spec.md)")
    .replace("S4｜实现已落地 | [Spec](../specs/lucy-fixture-b-spec.md)", "S5｜功能合同已收口 | [Spec](../specs/lucy-fixture-b-spec.md)");
  files["docs/plans/fixture-inventory.md"] = okInv;
  assert.deepEqual(
    checkInventoryStageMirror({
      inventoryFiles: ["docs/plans/fixture-inventory.md"],
      readText: (rel) => files[rel],
      exists: (rel) => Object.prototype.hasOwnProperty.call(files, rel)
    }),
    []
  );
});

test("inventory-stage：常青需求池格式（稳定 ID REQ-0113+／概念类型／加粗 ID 不再跳过）", () => {
  const backlog = [
    "| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |",
    "|---|---|---|---|---|---|---|---|",
    "| REQ-0113 | — | 需求 | P1 | 新稳定 ID 示例 | S2｜ | v0.35.0 | [Spec](../specs/lucy-fixture-new-spec.md) |",
    "| **REQ-0114** | — | 概念 | P2 | 加粗 ID 仍须校验 | S4｜ | — | [Spec](../specs/lucy-fixture-bold-spec.md) |"
  ].join("\n");
  const files = {
    "docs/backlog/fixture.md": backlog,
    "docs/specs/lucy-fixture-new-spec.md": "| 阶段 | S2 |\n| 状态 | S2｜终稿已确权 |\n",
    "docs/specs/lucy-fixture-bold-spec.md": "| 阶段 | S1 |\n| 状态 | S1｜草案 |\n"
  };
  const result = checkInventoryStageMirror({
    inventoryFiles: ["docs/backlog/fixture.md"],
    readText: (rel) => files[rel],
    exists: (rel) => Object.prototype.hasOwnProperty.call(files, rel)
  });
  assert.equal(result.length, 1);
  assert.match(result[0].message, /REQ-0114.*S4 ≠ Spec .* S1/);

  files["docs/specs/lucy-fixture-bold-spec.md"] = "| 阶段 | S4 |\n| 状态 | S4｜待验收 |\n";
  assert.deepEqual(
    checkInventoryStageMirror({
      inventoryFiles: ["docs/backlog/fixture.md"],
      readText: (rel) => files[rel],
      exists: (rel) => Object.prototype.hasOwnProperty.call(files, rel)
    }),
    []
  );
});

test("inventory-stage：按表头列名定位列号，增删重排列不错位；缺失必需列立即报错", () => {
  const reordered = [
    "| 稳定 ID | 标题 | 关联文档 | 新增备注 | 漏斗阶段 |",
    "|---|---|---|---|---|",
    "| REQ-0115 | 列重排仍可精准校验 | [Spec](../specs/lucy-fixture-reordered-spec.md) | 备注 | S3｜ |"
  ].join("\n");
  const files = {
    "docs/backlog/reordered.md": reordered,
    "docs/specs/lucy-fixture-reordered-spec.md": "| 阶段 | S1 |\n| 状态 | S1｜草案 |\n"
  };
  const mismatch = checkInventoryStageMirror({
    inventoryFiles: ["docs/backlog/reordered.md"],
    readText: (rel) => files[rel],
    exists: (rel) => Object.prototype.hasOwnProperty.call(files, rel)
  });
  assert.equal(mismatch.length, 1);
  assert.match(mismatch[0].message, /REQ-0115.*S3 ≠ Spec .* S1/);

  files["docs/specs/lucy-fixture-reordered-spec.md"] = "| 阶段 | S3 |\n| 状态 | S3｜开发中 |\n";
  assert.deepEqual(
    checkInventoryStageMirror({
      inventoryFiles: ["docs/backlog/reordered.md"],
      readText: (rel) => files[rel],
      exists: (rel) => Object.prototype.hasOwnProperty.call(files, rel)
    }),
    []
  );

  const missingCol = [
    "| 稳定 ID | 标题 | 优先级 | 关联文档 |",
    "|---|---|---|---|",
    "| REQ-0116 | 缺少漏斗阶段列 | P1 | [Spec](../specs/lucy-fixture-reordered-spec.md) |"
  ].join("\n");
  files["docs/backlog/missing-col.md"] = missingCol;
  const headerFail = checkInventoryStageMirror({
    inventoryFiles: ["docs/backlog/missing-col.md"],
    readText: (rel) => files[rel],
    exists: (rel) => Object.prototype.hasOwnProperty.call(files, rel)
  });
  assert.equal(headerFail.length, 1);
  assert.match(headerFail[0].message, /表头缺少必需列.*漏斗阶段/);
});

test("inventory-stage：常青池正文完整性（撞号、丢行、头部 ID、正文链接错位）", () => {
  const header = [
    "| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |",
    "|---|---|---|---|---|---|---|---|"
  ];
  const files = {
    "docs/backlog/fixture.md": [
      ...header,
      "| REQ-0301 | — | 需求 | P1 | 主线 | S0｜ | — | [正文](entries/REQ-0301-main.md) |",
      "| REQ-0302 | — | 需求 | P1 | 交叉引用不算归属 | S0｜ | — | [正文](entries/REQ-0302-other.md)。承接 [REQ-0301](entries/REQ-0301-main.md) |"
    ].join("\n"),
    "docs/backlog/entries/REQ-0301-main.md": "| 稳定 ID | `REQ-0301` |\n",
    "docs/backlog/entries/REQ-0302-other.md": "无头部稳定 ID 行也允许\n"
  };
  const run = () =>
    checkBacklogEntryIntegrity({
      inventoryFiles: ["docs/backlog/fixture.md"],
      readText: (rel) => files[rel],
      exists: (rel) => Object.prototype.hasOwnProperty.call(files, rel),
      listEntries: () =>
        Object.keys(files)
          .filter((rel) => rel.startsWith("docs/backlog/entries/"))
          .map((rel) => path.posix.basename(rel))
          .concat("_template.md")
    });
  assert.deepEqual(run(), []);

  files["docs/backlog/entries/REQ-0301-lost-in-merge.md"] = "| 稳定 ID | `REQ-0301` |\n";
  files["docs/backlog/entries/REQ-0303-orphan.md"] = "| 稳定 ID | `REQ-0399` |\n";
  files["docs/backlog/entries/no-id.md"] = "";
  const messages = run().map((v) => `${v.file} ${v.message}`);
  assert.equal(messages.length, 5);
  assert.ok(messages.some((m) => /REQ-0301-main\.md .*撞号/.test(m)));
  assert.ok(messages.some((m) => /REQ-0301-lost-in-merge\.md .*未被常青需求池中 REQ-0301 的池行链接/.test(m)));
  assert.ok(messages.some((m) => /REQ-0303-orphan\.md .*头部稳定 ID REQ-0399 ≠ 文件名稳定 ID REQ-0303/.test(m)));
  assert.ok(messages.some((m) => /REQ-0303-orphan\.md .*未被常青需求池中 REQ-0303/.test(m)));
  assert.ok(messages.some((m) => /no-id\.md .*须以稳定 ID 开头/.test(m)));

  for (const rel of ["docs/backlog/entries/REQ-0301-lost-in-merge.md", "docs/backlog/entries/REQ-0303-orphan.md", "docs/backlog/entries/no-id.md"]) {
    delete files[rel];
  }
  files["docs/backlog/fixture.md"] = [
    ...header,
    "| REQ-0301 | — | 需求 | P1 | 主线 | S0｜ | — | [正文](entries/REQ-0302-other.md) |",
    "| REQ-0302 | — | 需求 | P1 | 链接缺失 | S0｜ | — | [正文](entries/REQ-0302-missing.md) |"
  ].join("\n");
  const linkMessages = run().map((v) => v.message);
  assert.ok(linkMessages.some((m) => /REQ-0301 的「正文」链接指向其他稳定 ID 的正文/.test(m)));
  assert.ok(linkMessages.some((m) => /REQ-0302 链接的正文不存在：entries\/REQ-0302-missing\.md/.test(m)));
  assert.ok(linkMessages.some((m) => /未被常青需求池中 REQ-0301 的池行链接/.test(m)));
});

test("SC-09／SC-10 生产名单：grandfather 内无口令无标记不被误伤；失败只限授权缺阶段类", () => {
  const listed = new Set(
    JSON.parse(readFileSync(new URL("../docs/governance/spec-status-funnel-grandfather.json", import.meta.url), "utf8")).files
  );
  const hits = scanRepo().blocking.filter((v) => v.rule === "status-funnel");
  // 双向：名单内「状态行含口令 OR 标记行」且头部无「| 阶段 |」的文件集合（预期失败集）须与实际失败集一致。
  // 预期集为空 → 实际须 0 失败（无口令无标记不被误伤）；预期集非空 → 实际须全部判失败（SC-10 类）。
  const head60 = (text) => text.split("\n").slice(0, 60).join("\n");
  const expectedFail = [...listed].filter((file) => {
    const text = readFileSync(new URL("../" + file, import.meta.url), "utf8");
    const status = head60(text).match(/^\|\s*\*{0,2}状态\*{0,2}\s*\|([^|\n]*)/m)?.[1] ?? "";
    const marked = text
      .replace(/```[\s\S]*?```/g, "")
      .split("\n")
      .some((line) => line.trim() === "状态漏斗门禁：纳入检查");
    const hasPhase = /^\|\s*\*{0,2}阶段\*{0,2}\s*\|/m.test(head60(text));
    return (status.includes("开发授权已获得") || marked) && !hasPhase;
  });
  assert.deepEqual(
    hits.filter((h) => listed.has(h.file)).map((h) => h.file).sort(),
    expectedFail.sort(),
    "grandfather 名单内实际 status-funnel 失败集应等于「授权口令或标记行且缺阶段」预期集"
  );
  for (const h of hits) {
    assert.ok(listed.has(h.file), `${h.file} 不在 grandfather 名单却被判失败`);
    const text = readFileSync(new URL("../" + h.file, import.meta.url), "utf8");
    assert.ok(text.includes("开发授权已获得"), `${h.file} 失败须因状态含授权口令（SC-10 类）`);
  }
});

test("Roadmap 文档（docs/roadmap/）：不强制 -plan.md 与五段施工小节，但检元数据／中文状态词／作废句", () => {
  const valid = [
    "# Lucy 0.40 升级核心方向",
    "",
    "| 字段 | 内容 |",
    "|---|---|",
    "| 状态 | 生效中（2026-12-05）。≠ 开发授权；≠ 可上线 |",
    "| 授权边界 | 只定方向，不授权开发 |",
    "",
    "## 1. 一句话",
    "说明。"
  ].join("\n");
  assert.deepEqual(collectRoadmapViolations("docs/roadmap/lucy-20261205-core-direction.md", valid), []);

  const bad = [
    "# 缺元数据与英文状态词",
    "",
    "| 字段 | 内容 |",
    "|---|---|",
    "| 状态 | Draft |",
    "",
    "未执行且不排期"
  ].join("\n");
  const rules = collectRoadmapViolations("docs/roadmap/lucy-20261205-bad.md", bad).map((v) => v.rule);
  assert.ok(rules.includes("metadata"));
  assert.ok(rules.includes("status-vocab"));
  assert.ok(rules.includes("stale-status"));
});

test("Plan：目标小节接受英文 Goal 标题", () => {
  const planWithGoal = [
    "# 示例 Plan",
    "",
    "| 字段 | 内容 |",
    "|---|---|",
    "| 状态 | S1｜草案 |",
    "| 授权边界 | 仅评审 |",
    "| 验收 | 见套件 |",
    "",
    "## Goal",
    "目标。",
    "## 开工前置",
    "前置。",
    "## 验收",
    "验收。",
    "## 完成定义",
    "定义。",
    "## 风险",
    "风险。"
  ].join("\n");
  assert.deepEqual(collectDocViolations(PLAN, planWithGoal), []);
});

test("单文件严格模式（lintSingleFile）：覆盖 docs/roadmap 且未跟踪新文件违规不降级告警", () => {
  const ok = lintSingleFile("docs/roadmap/lucy-20261204-lucy-0-40-core-direction.md");
  assert.equal(ok.blocking.length, 0);
  assert.equal(ok.scanned, 1);

  const tmpRel = "docs/plans/__tmp_lint_single_file_strict_test__.md";
  const tmpAbs = path.resolve(new URL("..", import.meta.url).pathname, tmpRel);
  writeFileSync(tmpAbs, "# bad\n", "utf8");
  try {
    const res = lintSingleFile(tmpRel);
    assert.ok(res.blocking.length > 0, "未跟踪的新文件在 --file 严格模式下必须直接 blocking，不能降级 WARN");
    assert.equal(res.warnings.length, 0);
  } finally {
    rmSync(tmpAbs, { force: true });
  }
});
test("S0 与 S4.1/S4.2：阶段码合法、S0 禁授权口令、Spec 自身状态前缀自洽、S3–S4.2 禁未授权短语、池表去重", () => {
  assert.deepEqual(runFunnel({ stage: "S0", status: "S0｜草稿占位", planStatus: "S0｜草稿占位" }), []);
  funnelFail(runFunnel({ stage: "S0", status: "开发授权已获得；实现中" }), /不得含「开发授权已获得」/);
  funnelFail(runFunnel({ stage: "S0", status: "S1｜v0.3 复核修订草案", planStatus: "S0｜草稿占位" }), /状态」行阶段前缀 S1 与「阶段」格 S0 不一致/);
  funnelFail(runFunnel({ stage: "S4.1", status: "S4.1｜待测；未获开发授权", planStatus: "S4.1｜待测" }), /未授权短语「未获开发授权」/);
  funnelFail(runFunnel({ stage: "S3", status: "S3｜终稿未确权", planStatus: "S3｜开发中" }), /未授权短语「终稿未确权」/);
  assert.deepEqual(runFunnel({ stage: "S4.1", status: "S4.1｜实现已落地，待测", planStatus: "S4.1｜实现已落地，待测" }), []);
  assert.deepEqual(runFunnel({ stage: "S4.2", status: "S4.2｜UAT FAIL 返工", planStatus: "S4.2｜UAT FAIL 返工" }), []);
  assert.equal(inventoryStagePrefix("S0｜草稿占位"), "S0");
  assert.equal(inventoryStagePrefix("S4.1｜实现已落地，待测"), "S4.1");
  assert.equal(inventoryStagePrefix("S4.2｜UAT FAIL 返工"), "S4.2");

  const dupBacklog = [
    "| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |",
    "|---|---|---|---|---|---|---|---|",
    "| REQ-0195 | — | 需求 | P1 | 门禁A | S4｜ | — | [正文](entries/a.md) |",
    "| REQ-0195 | — | 需求 | P1 | 门禁B | S5 | — | [正文](entries/a.md) |"
  ].join("\n");
  const dupViolations = checkInventoryStageMirror({
    inventoryFiles: ["docs/backlog/dup.md"],
    readText: () => dupBacklog,
    exists: () => true
  });
  assert.equal(dupViolations.length, 1);
  assert.match(dupViolations[0].message, /REQ-0195 在常青需求池重复登记/);
});

test("REQ-0334 SC-04 非法架构定义与同名正文不能提供有效依据", () => {
  for (const token of ["MCP §999.99", "MCP ADR-99", "MCP Phase 9", "AUTH-99", "治理面 §3.1", "AR-99", "ADJ-999", "M C P § 6 . 3", "MCP §6. 3", " "]) {
    const doc = SPEC_HEADER.replace("| 状态 |", "| 架构对齐 | " + token + " |\n| 状态 |");
    assert.ok(collectArchAlignViolations(SPEC, doc).length, token);
  }
});

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { requirementId, architecture, catalog, legacyFile, metadata, registration, sources } from "./governance/standards.mjs";
import { eventBase, impacts, migration, snapshot } from "./governance/alignment-baseline.mjs";
import { iaFile, inventory, navFile, refinementFile } from "../webui/scripts/ia-inventory.mjs";

const root334 = fileURLToPath(new URL("../",import.meta.url));
const read334 = file => readFileSync(path.join(root334,file),"utf8");
const intro334 = "| 字段 | 内容 |\n|---|---|\n";
const scope334 = "| 适用域 | 不适用 |\n| 原因 | 仅修订索引 |\n| 对齐依据 | [规则](../governance/vision.md) |\n";
const registered334 = (file, body, options={}) => {
  const text = intro334 + body;
  return registration({file, root:root334,text, rows:metadata(text),...options});
};

test("REQ-0334 SC-02/03 新文件、条件字段、文件边界及旧修辞", () => {
  for (const file of [SPEC,PLAN,"docs/roadmap/lucy-20261228-sample.md"]) {
    assert.deepEqual(registered334(file,scope334),[]);
    assert.deepEqual(registered334(file,"",{legacy:true}),[]);
    for (const text of ["",scope334.replace("[规则](../governance/vision.md)","`[规则](../governance/vision.md)`"),scope334.repeat(2),scope334.replace("仅修订索引","待填"),
      ...["架构","产品取舍","WebUI","不适用、架构","代码"].map(s => scope334.replace("不适用",s)),
      ...["../../missing.md","../governance/vision.md#x",path.basename(file),"../../../outside.md","/abs.md","https://example.org/a.md"]
        .map(s => scope334.replace("../governance/vision.md",s))
    ]) assert.ok(registered334(file,text).length, text);
    assert.ok(registered334(file,scope334,{tracked:new Set()}).length);
    assert.deepEqual(registered334(file,scope334.replace("不适用","WebUI") +
      "| 设计章节 | [颜色](../../webui/docs/design-system/01-foundations-color.md) |"),[]);
    const product = scope334.replace("不适用","产品取舍");
    assert.deepEqual(registered334(file,product+"\n## 产品取舍\n任务：问数\n取舍：延后页面\n可验证结果：合法查询有回执"),[]);
  }
  const realSpec = "docs/specs/lucy-20261228-core-standards-spec.md";
  const realPlan = "docs/plans/lucy-20261228-core-standards-plan.md";
  const inherit = scope334.replace("不适用","产品取舍").replace("../governance/vision.md","../specs/"+path.basename(realSpec));
  assert.deepEqual(registered334(realPlan,inherit,{paired: f=>f===realSpec}),[]);
  assert.ok(registered334(realPlan,inherit,{paired:()=>false}).length);
});

test("REQ-0334 SC-05/06 正式定义、诱饵、版本及双向反查", () => {
  const index = catalog(read334);
  assert.deepEqual(index.errors,[]);
  const valid = metadata(intro334+"| 架构对齐 | mcp §6.3、MCP Phase 1；AUTH-06;AR-04 · ADJ-004 |\n\n| 架构对齐 | AR-99 |");
  assert.deepEqual(architecture(SPEC,valid,index).errors,[]);
  const defects = [
    ["AR", s=>s.replace(/^(\| [^|]*mcp-capability-architecture-spec\.md\) \| )v[^（\s|]+/m, "$1v99.99")],
    ["MCP", s=>s+"\n## 6. 重复标题"],
    ["AUTH", ()=>""]
  ];
  for (const [kind,change] of defects) {
    const modified = catalog(f=>f===sources[kind] ? change(read334(f)) : read334(f));
    assert.ok(modified.errors.length, kind);
  }
  const decoys = "\n    ### 5.3 fake\n~~~text\n### 5.3 fake\n~~~\n<!-- ### 5.3 fake -->\n## 修订记录\n### 5.3 fake\n| AUTH-99 | fake |\n";
  const altered = f => f===sources.MCP ? read334(f)+decoys : read334(f);
  assert.equal(catalog(altered).definitions.has("MCP§5.3"),false);
  const old = new Map(Object.values(sources).map(f=>[f,read334(f)]));
  const registry = "lucy-20261212-mcp-tool-registry-and-compatibility";
  const registrySpec = "docs/specs/" + registry + "-spec.md";
  const registryPlan = "docs/plans/" + registry + "-plan.md";
  assert.equal(requirementId(read334("docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md")), "REQ-0176");
  assert.equal(requirementId(read334(registrySpec)), "REQ-0252");
  assert.equal(requirementId(read334(registryPlan)), undefined);
  old.set(registrySpec, read334(registrySpec));
  old.set(registryPlan, read334(registryPlan));
  old.set(SPEC,intro334+"| 架构对齐 | MCP §6.3 |");
  for (const change of [s=>s.replace("### 6.3 ","### 6.99 "), s=>s+"\n语义改动"]) {
    const read = f=>f===sources.MCP ? change(read334(f)) : read334(f);
    const next = catalog(read);
    const report = impacts(old,read,next,[{owner:sources.MCP,key:"MCP§5",file:PLAN,line:4}]).join("\n");
    assert.ok(report.includes(SPEC) && report.includes(PLAN));
    assert.match(report, /MCP§6\.3 .*compatibility-spec\.md:\d+ REQ-0252/);
    assert.doesNotMatch(report, /compatibility-plan\.md:\d+ REQ-/);
    if (read(sources.MCP).includes("### 6.99 ")) assert.match(report,/-MCP§6\.3.*\+MCP§6\.99/);
  }
  for (const f of ["docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md",
    "docs/plans/lucy-20261203-ops-config-assistant-semantic-publish-plan.md",
    "docs/specs/lucy-20261203-ops-full-config-assistant-program-spec.md"]) {
    const doc = read334(f);
    assert.deepEqual(architecture(f,metadata(doc),index).errors,[]);
    const broken = doc.replace(/^\| 架构对齐 .*$/m,"| 架构对齐 | MCP §5.3 · 治理面 §3.1 |");
    assert.equal(architecture(f,metadata(broken),index).errors.length,2);
  }
});

test("REQ-0334 SC-08 同数量替换、动态表达式、重复和缺少路由均失败", () => {
  assert.deepEqual(inventory(read334),[]);
  for (const doc of [iaFile, refinementFile]) {
    assert.equal(inventory(f=>f===doc ? "<!--\n"+read334(f)+"\n-->" : read334(f))[0].file,doc);
  }
  for (const [file,from,to] of [
    [navFile,'to: "/overview"','to: "/other"'],[navFile,'to: "/overview"','to: route()'],
    [navFile,"topLevelEntry,","topLevelEntry, topLevelEntry,"],[navFile,"topLevelEntry,",""],
    [iaFile,"| 运行状态 | 系统概览 |","| 访问治理 | 系统概览 |"],
    [refinementFile,"运行状态（4）","运行状态（3）"],[refinementFile,"系统概览、调用监控","调用监控、调用监控"]
  ]) assert.equal(inventory(f=>f===file ? read334(f).replace(from,to) : read334(f)).length,1,from);
});

test("REQ-0334 SC-10 文档站分栏互斥且覆盖边界值（仅规范）", () => {
  const doc = read334("webui/docs/design-system/21-patterns-docs-site.md");
  const ranges = [...doc.matchAll(/^\| (?:(\d+) < )?w (≤|>) (\d+) \| (\d+) \|/gm)];
  assert.equal(ranges.length,3);
  for (const [width, expected] of [[1024,1],[1024.5,2],[1025,2],[1240,2],[1241,3]]) {
    const hits = ranges.filter(([,min,op,max]) => (!min || width>Number(min)) &&
      (op==="≤" ? width<=Number(max) : width>Number(max)));
    assert.deepEqual(hits.map(m=>Number(m[4])),[expected]);
  }
});

test("REQ-0334 SC-11 首次冻结、清单只减、撤销架构、同文件新错", () => {
  const old = intro334 + "| 架构对齐 | AUTH-06 |";
  const state = (t)=>new Map([[SPEC,{rows:metadata(t)}]]);
  const base = new Map([[SPEC,old]]);
  const list = JSON.stringify([SPEC]);
  assert.deepEqual(migration(state(old),base,list).errors,[]);
  base.set(legacyFile,list);
  assert.ok(migration(state(old),base,JSON.stringify([PLAN])).errors.length);
  assert.ok(migration(state(intro334),base,list).errors.length);
  assert.ok(migration(state(old+"\n"+scope334),base,list).errors.length);
  assert.deepEqual(migration(state(old+"\n"+scope334),base,"[]").errors,[]);
  assert.ok(registered334(SPEC,"| 适用域 | 架构 |",{legacy:true}).length);
  assert.ok(collectArchAlignViolations(SPEC,old.replace("06","99")).length);
  assert.equal(classifyViolations([{file:SPEC,rule:"arch-align"}],[{file:SPEC,rule:"arch-align"}]).blocking.length,1);
});

test("REQ-0334 SC-11 真实 Git 快照验证四种事件与缺少基线", t => {
  const dir=mkdtempSync(path.join(tmpdir(),"lucy-core-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const git=(...args)=>execFileSync("git",args,{cwd:dir,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  git("init","-q","--template=");
  mkdirSync(path.join(dir,"docs/specs"),{recursive:true});
  const commit=(value,...parents)=>{
    writeFileSync(path.join(dir,SPEC),value);
    git("add",SPEC);
    const hash=git("-c","user.name=Fixture","-c","user.email=fixture@example.org","commit-tree",git("write-tree"),...parents.flatMap(p=>["-p",p]),"-m","fixture");
    git("update-ref","HEAD",hash);
    return hash;
  };
  const first=commit("one");
  const eventPath=path.join(dir,"payload.json");
  writeFileSync(eventPath,JSON.stringify({before:first,pull_request:{base:{sha:first}}}));
  const run=(name,sha)=>snapshot(dir,{GITHUB_ACTIONS:"true",GITHUB_EVENT_NAME:name,GITHUB_SHA:sha,GITHUB_EVENT_PATH:eventPath});
  for (const name of ["schedule","workflow_dispatch"]) assert.throws(()=>run(name,first));
  const second=commit("two",first);
  for (const name of ["schedule","workflow_dispatch"]) assert.equal(run(name,second).sha,first);
  const third=commit("three",first);
  const merge=commit("four",second,third);
  for (const name of ["schedule","workflow_dispatch"]) assert.equal(run(name,merge).files.get(SPEC),"two");
  for (const name of ["push","pull_request"]) assert.equal(run(name,merge).files.get(SPEC),"one");
  assert.equal(eventBase("merge_group",{merge_group:{base_sha:second}}),second);
  for (const before of [merge, "0".repeat(40), "1".repeat(40), "HEAD^1"]) {
    writeFileSync(eventPath,JSON.stringify({before, pull_request:{base:{sha:before}}}));
    for (const name of ["push","pull_request"]) assert.throws(()=>run(name,merge));
  }
  const tag = "refs/tags/v0.0.0-fixture";
  git("update-ref", tag, merge);
  const release = {GITHUB_ACTIONS:"true", GITHUB_EVENT_NAME:"push", GITHUB_SHA:merge, GITHUB_EVENT_PATH:eventPath,
    GITHUB_REF:tag, GITHUB_REF_TYPE:"tag", GITHUB_WORKFLOW_REF:"fixture/repo/.github/workflows/lucy-release.yml@" + tag};
  const creation = {created:true, ref:tag, before:"0".repeat(40), after:merge};
  writeFileSync(eventPath,JSON.stringify(creation));
  assert.throws(()=>run("push",merge));
  assert.equal(snapshot(dir,release).sha,second);
  writeFileSync(eventPath,JSON.stringify({...creation, after:third}));
  assert.throws(()=>snapshot(dir,release));
  // A release push may report the tag object and the checked-out commit
  // separately. Another tag pointing at the same commit is not equivalent.
  const annotate = name => git("-c","user.name=Fixture","-c","user.email=fixture@example.org",
    "tag","-a","-m","fixture",name,merge);
  annotate("v1.2.3");
  annotate("v1.2.4");
  const ref = "refs/tags/v1.2.3";
  const object = git("rev-parse",ref);
  const other = git("rev-parse","refs/tags/v1.2.4");
  const tagged = {...release,GITHUB_REF:ref,GITHUB_WORKFLOW_REF:release.GITHUB_WORKFLOW_REF.replace(tag,ref)};
  const push = (after,sha) => {
    writeFileSync(eventPath,JSON.stringify({...creation,ref,after}));
    return snapshot(dir,{...tagged,GITHUB_SHA:sha});
  };
  for (const after of [merge,object]) {
    for (const sha of [merge,object]) assert.equal(push(after,sha).sha,second);
    for (const wrong of [third,other]) {
      assert.throws(()=>push(wrong,after),/发布标签与检出提交不匹配/);
      assert.throws(()=>push(after,wrong),/发布标签与检出提交不匹配/);
    }
  }
  git("update-ref","HEAD",third);
  assert.throws(()=>push(object,merge),/事件与检出提交不匹配/);
  git("update-ref","HEAD",merge);
  git("update-ref",ref,merge);
  assert.throws(()=>push(object,merge),/发布标签与检出提交不匹配/);
  writeFileSync(eventPath,"{}");
  for (const name of ["push","pull_request"]) assert.throws(()=>run(name,merge));
});
