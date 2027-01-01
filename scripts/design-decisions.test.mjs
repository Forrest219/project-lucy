// REQ-0401 设计系统临时决策复核与退出：checkDesignDecisions 的静态与差分（真实临时 git 仓库）测试。
// 固定 UTC 日期、六条冻结归档、最小 Markdown 夹具；每例独立临时仓库，不触碰真实仓库。
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkDesignDecisions } from "./design-decisions.mjs";

const GOV = "webui/docs/design-system/99-governance.md";
const DS_DIR = "webui/docs/design-system";
const REVIEW = "docs/reviews/td-fixture.md";
const OLD_CHAPTER = `${DS_DIR}/18-old-chapter.md`;
const NEW_CHAPTER = `${DS_DIR}/18-new-chapter.md`;
const DASH = "—";
const TODAY = "2027-02-28";

// ---------- git / 文件夹具 ----------

function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" }
  }).trim();
}

function makeRepo() {
  const root = mkdtempSync(path.join(tmpdir(), "td-check-"));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "td-fixture@example.test");
  git(root, "config", "user.name", "TD Fixture");
  git(root, "config", "commit.gpgsign", "false");
  return root;
}

function withRepo(fn) {
  const root = makeRepo();
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function write(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
}

function commit(root, message, files = {}) {
  write(root, files);
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", message);
  return git(root, "rev-parse", "HEAD");
}

// 从 fromSha 拉出独立分支并提交，工作树停在该提交。
function branchCommit(root, from, name, { gov = null, files = {}, remove = [] } = {}) {
  git(root, "checkout", "-q", "-f", "-B", name, from);
  for (const rel of remove) rmSync(path.join(root, rel), { force: true });
  if (gov) write(root, { [GOV]: governance(gov) });
  write(root, files);
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", name);
  return git(root, "rev-parse", "HEAD");
}

// ---------- 夹具内容 ----------

const ARCHIVED = [
  "| TD-174-01 | [`20-patterns-page-layout.md`](20-patterns-page-layout.md) §8 | 2026-11-14 |",
  "| TD-188-01 | [`20-patterns-page-layout.md`](20-patterns-page-layout.md) §10 | 2026-11-14 |",
  "| TD-20261029-01 | [`14-components-filter-input.md`](14-components-filter-input.md)（INV-1–INV-3） | 2026-11-14 |",
  "| TD-20261030-01 | [`20-patterns-page-layout.md`](20-patterns-page-layout.md) §9 | 2026-11-14 |",
  "| TD-20261114-01 | [`15-components-overlay.md`](15-components-overlay.md) §2（v1.1，委托人裁决） | 2026-11-14 |",
  "| TD-187-01 | [`01-foundations-color.md`](01-foundations-color.md)「数据可视化双系列与信号样式」（v1.2，委托人批准升格） | 2027-01-01 |"
];

const EVENT_HEADER =
  "| 编号 | 次序 | 动作 | 日期 | 原期限 | 责任人 | 复核人 | 理由 | 依据 | 裁决 | 承接 | 验证 | 差异 | 影响 | 下一步 | 新期限 |";

const REVIEW_FILES = {
  [REVIEW]:
    "# TD Fixture Review\n\n## approval\n\napproved\n\n## evidence\n\nevidence\n\n## verify\n\nverified\n",
  "docs/reviews/td-migrate-1.md": "# Migration 1\n\n## approval\n\napproved\n",
  "docs/reviews/td-migrate-2.md": "# Migration 2\n\n## approval\n\napproved\n",
  "docs/unrelated.md": "unrelated\n",
  [`${DS_DIR}/README.md`]:
    "- `99-governance.md`\n- `01-foundations-color.md`\n- `20-patterns-page-layout.md`\n- `14-components-filter-input.md`\n- `15-components-overlay.md`\n",
  [`${DS_DIR}/01-foundations-color.md`]: "# 颜色\n\n## formal-color\n\n正文\n\n## revised-color\n\n正文\n",
  [`${DS_DIR}/20-patterns-page-layout.md`]: "# 页面布局\n\n## 8\n\n## 9\n\n## 10\n",
  [`${DS_DIR}/14-components-filter-input.md`]: "# 筛选输入\n\n## INV-1\n",
  [`${DS_DIR}/15-components-overlay.md`]: "# 浮层\n\n## 2\n",
  [OLD_CHAPTER]: "# 旧章\n\n## old-color\n\n正文\n"
};

function govLink(rel, anchor = "", text = rel) {
  const target = path.posix.relative(DS_DIR, rel) + (anchor ? `#${anchor}` : "");
  return `[${text}](${target})`;
}

const EVIDENCE = govLink(REVIEW, "evidence", "证据");
const DECISION = govLink(REVIEW, "approval", "裁决");
const VERIFY = govLink(REVIEW, "verify", "验证");
const FORMAL = govLink(`${DS_DIR}/01-foundations-color.md`, "formal-color", "正式章节");
const REVISED = govLink(`${DS_DIR}/01-foundations-color.md`, "revised-color", "修订章节");
const CHAPTER = govLink(OLD_CHAPTER, "old-color", "旧章条目");
const CHAPTER_NEW_B = govLink(NEW_CHAPTER, "old-color", "迁移章条目");
const CHAPTER_NEW_C = govLink(NEW_CHAPTER, "new-color", "新标题条目");

function governance({ active = null, events = [], migrations = [], sentence = false } = {}) {
  const parts = [
    "# 设计规范治理",
    "",
    "## 临时决策机制",
    "",
    "### 当前临时决策",
    ""
  ];
  if (sentence || !active) {
    parts.push("当前无未升格临时决策。");
  } else {
    parts.push("| 编号 | 范围 | 失效条件 | 负责人 | 升级期限 |");
    parts.push("|---|---|---|---|---|");
    for (const row of active) parts.push(`| ${row.join(" | ")} |`);
  }
  parts.push("", "### 已升格临时决策（归档，编号保留供旧 Spec 引用）", "");
  parts.push("| 编号 | 升格到 | 日期 |", "|---|---|---|", ...ARCHIVED);
  parts.push("", "### 临时决策处置历史", "", EVENT_HEADER, "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const row of events) parts.push(`| ${row.join(" | ")} |`);
  parts.push("", "### 历史引用迁移", "", "| 原引用 | 后继引用 | 日期 | 裁决 |", "|---|---|---|---|");
  for (const row of migrations) parts.push(`| ${row.join(" | ")} |`);
  parts.push("");
  return parts.join("\n");
}

function activeRow(id = "TD-TEST-01", deadline = "2027-02-28", owner = "维护者") {
  return [id, "测试范围", "测试约定修订", owner, deadline];
}

function eventRow(id, order, action, fields = {}) {
  const merged = {
    date: "2027-02-20",
    orig: "2027-02-28",
    owner: "维护者",
    reviewer: "复核人",
    reason: "测试理由",
    basis: EVIDENCE,
    decision: DECISION,
    handover: DASH,
    verify: DASH,
    diff: DASH,
    impact: DASH,
    next: DASH,
    newDate: DASH,
    ...fields
  };
  return [
    id,
    String(order),
    action,
    merged.date,
    merged.orig,
    merged.owner,
    merged.reviewer,
    merged.reason,
    merged.basis,
    merged.decision,
    merged.handover,
    merged.verify,
    merged.diff,
    merged.impact,
    merged.next,
    merged.newDate
  ];
}

const promote = (id, order, fields = {}) =>
  eventRow(id, order, "升格", { handover: FORMAL, verify: VERIFY, ...fields });
const promoteRevised = (id, order, fields = {}) =>
  eventRow(id, order, "修订后升格", {
    handover: REVISED,
    verify: VERIFY,
    diff: "保留原色板，删除旧例外",
    ...fields
  });
const supersede = (id, order, fields = {}) =>
  eventRow(id, order, "被替代", {
    handover: FORMAL,
    impact: "替代范围：全量；残余约束：无",
    ...fields
  });
const abolish = (id, order, fields = {}) =>
  eventRow(id, order, "废止", { impact: "已检索旧引用并处理残余引用", ...fields });
const delay = (id, order, fields = {}) =>
  eventRow(id, order, "延期", { date: "2027-02-28", orig: "2027-02-27", next: "下一迭代复核", newDate: "2027-03-31", ...fields });

function baseCommit(root, { deadline = "2027-02-28", active = undefined, events = [], migrations = [] } = {}) {
  const rows = active === undefined ? [activeRow("TD-TEST-01", deadline)] : active;
  return commit(root, "base", {
    ...REVIEW_FILES,
    [GOV]: governance({ active: rows, sentence: rows === null, events, migrations })
  });
}

function setGov(root, opts) {
  write(root, { [GOV]: governance(opts) });
}

function check(root, { today = TODAY, env = {}, staticOnly = true } = {}) {
  return checkDesignDecisions({ root, today, env, staticOnly });
}

function formalEnv(event, base, head) {
  return { LUCY_TD_MODE: "formal", LUCY_TD_EVENT: event, LUCY_TD_BASE: base, LUCY_TD_HEAD: head };
}

function checkPush(root, base, head, today = TODAY) {
  return check(root, { today, env: formalEnv("push", base, head), staticOnly: false });
}

function assertPass(result, label = "") {
  assert.ok(result && Array.isArray(result.violations), `${label} 返回结构不合法`);
  assert.equal(result.violations.length, 0, `${label} 应当通过：${JSON.stringify(result.violations)}`);
  assert.ok(Array.isArray(result.notes), `${label} notes 应为数组`);
}

function assertFail(result, label = "") {
  assert.ok(result && Array.isArray(result.violations), `${label} 返回结构不合法`);
  assert.ok(result.violations.length > 0, `${label} 应当失败但通过`);
  for (const item of result.violations) {
    assert.equal(typeof item.file, "string", `${label} 违规缺 file`);
    assert.equal(typeof item.rule, "string", `${label} 违规缺 rule`);
    assert.equal(typeof item.message, "string", `${label} 违规缺 message`);
  }
}

function assertBlocked(fn, label = "") {
  let result;
  try {
    result = fn();
  } catch (error) {
    assert.fail(`${label} 应当返回 violations 而非抛出异常：${error?.message ?? error}`);
  }
  assertFail(result, label);
}

// ---------- 用例 ----------

test("结构：合法治理与六条冻结归档通过；原句与活动表混写、缺历史表拒绝", () => {
  withRepo((root) => {
    baseCommit(root);
    assertPass(check(root), "静态基准");
    const valid = governance({ active: [activeRow("TD-TEST-01", "2027-02-28")] });
    write(root, {
      [GOV]: valid.replace("### 当前临时决策\n\n|", "### 当前临时决策\n\n当前无未升格临时决策。\n\n|")
    });
    assertFail(check(root), "原句与活动表混写");
    write(root, { [GOV]: valid.replace("### 临时决策处置历史", "### 其它") });
    assertFail(check(root), "缺历史处置表");
  });
});

test("TDEX-02：升格与修订后升格正反例，补齐后复跑通过", () => {
  withRepo((root) => {
    baseCommit(root);
    setGov(root, { active: null, events: [promote("TD-TEST-01", 1)] });
    assertPass(check(root), "原样升格");
    setGov(root, { active: null, events: [promoteRevised("TD-TEST-01", 1)] });
    assertPass(check(root), "修订后升格");
    setGov(root, { active: null, events: [promote("TD-TEST-01", 1, { verify: DASH })] });
    assertFail(check(root), "升格缺验证记录");
    setGov(root, { active: null, events: [promoteRevised("TD-TEST-01", 1, { diff: DASH })] });
    assertFail(check(root), "修订后升格缺差异说明");
    setGov(root, {
      active: null,
      events: [promote("TD-TEST-01", 1, { handover: govLink(`${DS_DIR}/01-foundations-color.md`, "no-such-anchor", "坏锚点") })]
    });
    assertFail(check(root), "承接锚点不存在");
    setGov(root, { active: null, events: [promote("TD-TEST-01", 1)] });
    assertPass(check(root), "补齐后复跑");
  });
});

test("TDEX-03：被替代与废止正反例；无事件删除和同批凭空登记退出由差分拒绝", () => {
  withRepo((root) => {
    const base = baseCommit(root);
    setGov(root, { active: null, events: [supersede("TD-TEST-01", 1)] });
    assertPass(check(root), "被替代");
    setGov(root, { active: null, events: [abolish("TD-TEST-01", 1)] });
    assertPass(check(root), "废止");
    setGov(root, { active: null, events: [supersede("TD-TEST-01", 1, { handover: DASH })] });
    assertFail(check(root), "被替代无承接条款");
    setGov(root, { active: null, events: [abolish("TD-TEST-01", 1, { decision: DASH })] });
    assertFail(check(root), "废止无裁决依据");

    const deleted = branchCommit(root, base, "delete-no-event", { gov: { active: null, events: [] } });
    assertFail(checkPush(root, base, deleted), "无事件删除活动项");

    const ghost = branchCommit(root, base, "ghost-exit", {
      gov: { active: [activeRow("TD-TEST-01", "2027-02-28")], events: [promote("TD-NEW-99", 1)] }
    });
    assertFail(checkPush(root, base, ghost), "同批凭空登记又退出");
  });
});

test("TDEX-04：过期修复、直接改期拒绝、延期各字段反例", () => {
  withRepo((root) => {
    const base = baseCommit(root, { deadline: "2027-02-27" });
    assertFail(check(root), "过期未处置");

    const direct = branchCommit(root, base, "direct-change", {
      gov: { active: [activeRow("TD-TEST-01", "2027-03-31")] }
    });
    assertFail(checkPush(root, base, direct), "过期直接改期无事件");

    const fixed = branchCommit(root, base, "valid-delay", {
      gov: { active: [activeRow("TD-TEST-01", "2027-03-31")], events: [delay("TD-TEST-01", 1)] }
    });
    assertPass(checkPush(root, base, fixed), "过期补齐延期事件");
    assertPass(check(root), "过期修复后静态");

    const variants = [
      ["等期", [activeRow("TD-TEST-01", "2027-02-27")], [delay("TD-TEST-01", 1, { newDate: "2027-02-27" })]],
      ["倒退", [activeRow("TD-TEST-01", "2027-02-26")], [delay("TD-TEST-01", 1, { newDate: "2027-02-26" })]],
      ["缺批准", [activeRow("TD-TEST-01", "2027-03-31")], [delay("TD-TEST-01", 1, { decision: DASH })]],
      ["缺负责人", [activeRow("TD-TEST-01", "2027-03-31", DASH)], [delay("TD-TEST-01", 1)]],
      ["无下一步", [activeRow("TD-TEST-01", "2027-03-31")], [delay("TD-TEST-01", 1, { next: DASH })]],
      ["新期与活动行不同", [activeRow("TD-TEST-01", "2027-03-30")], [delay("TD-TEST-01", 1)]],
      ["未来裁决", [activeRow("TD-TEST-01", "2027-03-31")], [delay("TD-TEST-01", 1, { date: "2027-03-01" })]],
      ["断序", [activeRow("TD-TEST-01", "2027-03-31")], [delay("TD-TEST-01", 2)]],
      ["原期限不衔接", [activeRow("TD-TEST-01", "2027-03-31")], [delay("TD-TEST-01", 1, { orig: "2027-02-26" })]]
    ];
    for (const [name, active, events] of variants) {
      const head = branchCommit(root, base, `bad-${variants.findIndex((v) => v[0] === name)}`, { gov: { active, events } });
      assertFail(checkPush(root, base, head), `延期反例：${name}`);
    }
    const sameBatch = branchCommit(root, base, "same-batch-exit", {
      gov: { active: null, events: [promote("TD-TEST-01", 1, { orig: "2027-02-27", date: "2027-02-28" })] }
    });
    assertPass(checkPush(root, base, sameBatch), "目标已登记项单批合法处置应放行");
  });
});

test("TDEX-05：延期历史逐次保留、终止后追加与复活拒绝、先登记后延期分步与集成通过", () => {
  withRepo((root) => {
    const c0 = baseCommit(root, { deadline: "2027-02-27" });
    const delay1 = delay("TD-TEST-01", 1, { date: "2027-02-27", orig: "2027-02-27", newDate: "2027-03-31" });
    const delay2 = delay("TD-TEST-01", 2, { date: "2027-03-30", orig: "2027-03-31", newDate: "2027-04-30" });
    const exit = promote("TD-TEST-01", 3, { date: "2027-04-10", orig: "2027-04-30" });

    const c1 = branchCommit(root, c0, "delay1", {
      gov: { active: [activeRow("TD-TEST-01", "2027-03-31")], events: [delay1] }
    });
    assertPass(checkPush(root, c0, c1, TODAY), "第一步延期");

    const c2 = branchCommit(root, c1, "delay2", {
      gov: { active: [activeRow("TD-TEST-01", "2027-04-30")], events: [delay1, delay2] }
    });
    assertPass(checkPush(root, c1, c2, "2027-03-31"), "第二次延期");
    assertPass(checkPush(root, c0, c2, "2027-03-31"), "两步集成重放");
    assertFail(check(root, { today: "2027-05-01" }), "最终仍过期应拒绝");

    const c3 = branchCommit(root, c2, "exit", {
      gov: { active: null, events: [delay1, delay2, exit] }
    });
    assertPass(check(root, { today: "2027-05-01" }), "过往期限已过但最终合法退出");
    assertPass(checkPush(root, c2, c3, "2027-05-01"), "单步终止");
    assertPass(checkPush(root, c0, c3, "2027-05-01"), "跨步重放合法退出");

    const rewritten = branchCommit(root, c3, "rewrite-history", {
      gov: { active: null, events: [delay1, delay2, exit].map((row) => (row === delay1 ? [...row.slice(0, 3), "2027-02-26", ...row.slice(4)] : row)) }
    });
    assertFail(checkPush(root, c3, rewritten, "2027-05-01"), "历史事件改期");

    const dropped = branchCommit(root, c3, "drop-history", {
      gov: { active: null, events: [delay1, exit] }
    });
    assertFail(checkPush(root, c3, dropped, "2027-05-01"), "删除已生效事件");

    const afterExit = branchCommit(root, c3, "after-exit", {
      gov: {
        active: null,
        events: [delay1, delay2, exit, delay("TD-TEST-01", 4, { date: "2027-04-11", orig: "2027-04-30", newDate: "2027-05-31" })]
      }
    });
    assertFail(checkPush(root, c3, afterExit, "2027-05-01"), "终止后追加事件");

    const revived = branchCommit(root, c3, "revive", {
      gov: {
        active: [activeRow("TD-TEST-01", "2027-05-31")],
        events: [delay1, delay2, exit, delay("TD-TEST-01", 4, { date: "2027-04-11", orig: "2027-04-30", newDate: "2027-05-31" })]
      }
    });
    assertFail(checkPush(root, c3, revived, "2027-05-01"), "终止项复活");

    const reuse = branchCommit(root, c3, "reuse-id", {
      gov: { active: [activeRow("TD-TEST-01", "2027-05-31")], events: [delay1, delay2, exit] }
    });
    assertFail(checkPush(root, c3, reuse, "2027-05-01"), "复用终止 ID 重新登记");

  });
  // 先登记后处置：另建空初始分支，避免复用 c0 中已过期的 TD-TEST-01，仅测 TD-NEW-02
  withRepo((empty) => {
    const e0 = baseCommit(empty, { active: null });
    const reg = branchCommit(empty, e0, "register-new", {
      gov: { active: [activeRow("TD-NEW-02", "2027-02-28")], events: [] }
    });
    assertPass(checkPush(empty, e0, reg, TODAY), "登记新 ID");
    const proc = branchCommit(empty, reg, "delayed-new", {
      gov: {
        active: [activeRow("TD-NEW-02", "2027-03-31")],
        events: [delay("TD-NEW-02", 1, { date: "2027-02-28", orig: "2027-02-28", newDate: "2027-03-31" })]
      }
    });
    assertPass(checkPush(empty, reg, proc, TODAY), "先登记后延期单步");
    assertPass(checkPush(empty, e0, proc, TODAY), "先登记后延期集成");
  });
});

test("TDEX-05：PR 合成树保留主干并放行未触碰项，旧分支复活拒绝，缺基线阻断", () => {
  withRepo((root) => {
    const b0 = baseCommit(root);
    const target = branchCommit(root, b0, "target", {
      gov: { active: null, events: [promote("TD-TEST-01", 1)] }
    });
    assertPass(check(root), "目标已退出");

    const candidateOk = branchCommit(root, b0, "cand-unrelated", { files: { "docs/unrelated.md": "candidate change\n" } });
    const syntheticOk = branchCommit(root, target, "synthetic-ok", { files: { "docs/unrelated.md": "candidate change\n" } });
    assertPass(
      check(root, { env: formalEnv("pull_request", target, candidateOk), staticOnly: false }),
      "PR 旧分支未触碰该项且合成树保留主干"
    );

    const candidateTouch = branchCommit(root, b0, "cand-touch", {
      gov: { active: [activeRow("TD-TEST-01", "2027-03-31")] }
    });
    branchCommit(root, target, "synthetic-revive", {
      gov: { active: [activeRow("TD-TEST-01", "2027-03-31")], events: [promote("TD-TEST-01", 1)] }
    });
    assertFail(
      check(root, { env: formalEnv("pull_request", target, candidateTouch), staticOnly: false }),
      "PR 旧分支复活已退出项"
    );

    assertBlocked(
      () => check(root, { env: { LUCY_TD_MODE: "formal", LUCY_TD_EVENT: "pull_request", LUCY_TD_HEAD: candidateOk }, staticOnly: false }),
      "正式 PR 缺基线"
    );
    assertBlocked(
      () => check(root, { env: formalEnv("push", "0".repeat(40), candidateOk), staticOnly: false }),
      "基线对象不可读"
    );
  });
});

test("正式模式：schedule 与 workflow_dispatch 单步回归，根提交缺父基线阻断", () => {
  withRepo((root) => {
    const b0 = baseCommit(root);
    const b1 = branchCommit(root, b0, "valid-change", { files: { "docs/unrelated.md": "changed\n" } });
    assertPass(
      check(root, { env: { LUCY_TD_MODE: "formal", LUCY_TD_EVENT: "schedule", LUCY_TD_BASE: b0, LUCY_TD_HEAD: b1 }, staticOnly: false }),
      "schedule 单步"
    );
    assertPass(
      check(root, { env: { LUCY_TD_MODE: "formal", LUCY_TD_EVENT: "workflow_dispatch", LUCY_TD_BASE: b0, LUCY_TD_HEAD: b1 }, staticOnly: false }),
      "workflow_dispatch 单步"
    );
  });
  withRepo((root) => {
    const only = baseCommit(root);
    assertBlocked(
      () => check(root, { env: { LUCY_TD_MODE: "formal", LUCY_TD_EVENT: "schedule", LUCY_TD_HEAD: only }, staticOnly: false }),
      "未检出父提交按缺基线阻断"
    );
  });
});

test("TDEX-05：历史引用两跳迁移可达；缺映射、分叉、环、无效终点、无裁决、改写旧行拒绝；新引用不得借迁移掩盖", () => {
  const TERMINATE_OLD = eventRow("TD-OLD-01", 1, "升格", { handover: CHAPTER, verify: VERIFY });
  const map1 = [
    govLink(OLD_CHAPTER, "old-color", "旧章#旧色"),
    govLink(NEW_CHAPTER, "old-color", "新章#旧色"),
    "2027-02-25",
    govLink("docs/reviews/td-migrate-1.md", "approval", "迁移裁决一")
  ];
  const map2 = [
    govLink(NEW_CHAPTER, "old-color", "新章#旧色"),
    govLink(NEW_CHAPTER, "new-color", "新章#新色"),
    "2027-02-26",
    govLink("docs/reviews/td-migrate-2.md", "approval", "迁移裁决二")
  ];
  const chapterFile = (heading) => `# 新章\n\n## ${heading}\n\n正文\n`;

  withRepo((root) => {
    const c0 = commit(root, "register", {
      ...REVIEW_FILES,
      [GOV]: governance({ active: [activeRow("TD-OLD-01", "2027-02-28")] })
    });
    const c1 = branchCommit(root, c0, "terminate", { gov: { active: null, events: [TERMINATE_OLD] } });
    assertPass(check(root), "原章节直接有效");

    // 第一步：仅移动文件
    const step2 = branchCommit(root, c1, "move-file", {
      gov: { active: null, events: [TERMINATE_OLD], migrations: [map1] },
      remove: [OLD_CHAPTER],
      files: { [NEW_CHAPTER]: chapterFile("old-color") }
    });
    assertPass(check(root), "一跳迁移可达");
    assertPass(checkPush(root, c1, step2), "一跳迁移差分");

    // 第二步：改标题并追加下一跳
    const step3 = branchCommit(root, step2, "rename-heading", {
      gov: { active: null, events: [TERMINATE_OLD], migrations: [map1, map2] },
      files: { [NEW_CHAPTER]: chapterFile("new-color") }
    });
    assertPass(check(root), "两跳迁移可达");
    assertPass(checkPush(root, step2, step3), "两跳迁移差分");

    // 反例：撤去映射
    const noMap = branchCommit(root, step3, "no-map", {
      gov: { active: null, events: [TERMINATE_OLD], migrations: [map2] }
    });
    assertFail(check(root), "撤去历史映射");

    // 反例：同键分叉
    const fork = branchCommit(root, step3, "fork-map", {
      gov: {
        active: null,
        events: [TERMINATE_OLD],
        migrations: [map1, [map1[0], govLink(NEW_CHAPTER, "new-color", "另一去向"), "2027-02-27", DECISION], map2]
      }
    });
    assertFail(check(root), "迁移同键分叉");

    // 反例：环路
    const cycle = branchCommit(root, step3, "cycle-map", {
      gov: {
        active: null,
        events: [TERMINATE_OLD],
        migrations: [map1, map2, [map2[1], govLink(OLD_CHAPTER, "old-color", "回到旧章"), "2027-02-27", DECISION]]
      }
    });
    assertFail(check(root), "迁移环路");

    // 反例：无效终点
    const badEnd = branchCommit(root, step3, "bad-end", {
      gov: {
        active: null,
        events: [TERMINATE_OLD],
        migrations: [[map1[0], govLink(NEW_CHAPTER, "gone", "失效终点"), map1[2], map1[3]]]
      }
    });
    assertFail(check(root), "迁移终点失效");

    // 反例：无裁决
    const noDecision = branchCommit(root, step3, "no-decision-map", {
      gov: { active: null, events: [TERMINATE_OLD], migrations: [map1, [map2[0], map2[1], map2[2], DASH]] }
    });
    assertFail(check(root), "迁移行无裁决");

    // 反例：改写旧行（追加历史前缀被破坏）
    const rewriteOld = branchCommit(root, step2, "rewrite-old-map", {
      gov: {
        active: null,
        events: [TERMINATE_OLD],
        migrations: [[map1[0], map1[1], "2027-02-27", map1[3]], map2]
      },
      files: { [NEW_CHAPTER]: chapterFile("new-color") }
    });
    assertFail(checkPush(root, step2, rewriteOld), "改写迁移旧行");

    // 新登记 + 新事件：不得借迁移掩盖断链
    const reg = branchCommit(root, step3, "register-new", {
      gov: { active: [activeRow("TD-NEW-02", "2027-02-28")], events: [TERMINATE_OLD], migrations: [map1, map2] }
    });
    assertPass(checkPush(root, step3, reg), "新登记");

    const hidden = branchCommit(root, reg, "hidden-old-ref", {
      gov: {
        active: null,
        events: [TERMINATE_OLD, eventRow("TD-NEW-02", 1, "升格", { date: "2027-02-28", handover: CHAPTER, verify: VERIFY })],
        migrations: [map1, map2]
      }
    });
    assertFail(checkPush(root, reg, hidden), "新事件用已迁走旧地址掩盖断链");

    const directFixed = branchCommit(root, reg, "direct-new-ref", {
      gov: {
        active: null,
        events: [TERMINATE_OLD, eventRow("TD-NEW-02", 1, "升格", { date: "2027-02-28", handover: CHAPTER_NEW_C, verify: VERIFY })],
        migrations: [map1, map2]
      }
    });
    assertPass(checkPush(root, reg, directFixed), "新事件改直接有效引用");

    // 新增迁移行自身目标必须直接有效（不能借已有迁移间接可达）
    const indirectRow = branchCommit(root, step3, "indirect-migration-row", {
      gov: {
        active: null,
        events: [TERMINATE_OLD],
        migrations: [map1, map2, [govLink(`${DS_DIR}/18-ghost.md`, "x", "幽灵"), CHAPTER_NEW_B, "2027-02-27", DECISION]]
      }
    });
    assertFail(checkPush(root, step3, indirectRow), "新增迁移行目标仅经迁移间接可达");
  });
});

test("回归：活动负责人与最后延期责任人不一致拒绝", () => {
  withRepo((root) => {
    baseCommit(root, { deadline: "2027-02-27" });
    setGov(root, {
      active: [activeRow("TD-TEST-01", "2027-03-31", "另一位负责人")],
      events: [delay("TD-TEST-01", 1, { date: "2027-02-27", orig: "2027-02-27", newDate: "2027-03-31", owner: "维护者" })]
    });
    assertFail(check(root), "活动负责人不同于最后延期责任人");
  });
});

test("回归：两目标均直接有效仍拒绝 A→B→A 迁移循环", () => {
  withRepo((root) => {
    const A = govLink(OLD_CHAPTER, "old-color", "旧章#旧色");
    const B = govLink(NEW_CHAPTER, "old-color", "新章#旧色");
    commit(root, "migration-cycle", {
      ...REVIEW_FILES,
      [NEW_CHAPTER]: "# 新章\n\n## old-color\n\n正文\n",
      [GOV]: governance({
        active: null,
        migrations: [
          [A, B, "2027-02-26", DECISION],
          [B, A, "2027-02-27", DECISION]
        ]
      })
    });
    assertFail(check(root), "两目标均有效仍迁移循环");
  });
});

test("回归：合法活动表首行后接缺少开头竖线的第二行必须拒绝", () => {
  withRepo((root) => {
    baseCommit(root);
    const valid = governance({ active: [activeRow("TD-TEST-01", "2027-02-28")] });
    const firstRow = "| TD-TEST-01 | 测试范围 | 测试约定修订 | 维护者 | 2027-02-28 |";
    assert.ok(valid.includes(firstRow), "夹具应包含合法首行");
    write(root, {
      [GOV]: valid.replace(firstRow, `${firstRow}\nTD-TEST-02 | a | b | Tom | 2027-02-27 |`)
    });
    assertFail(check(root), "活动表第二行缺少开头竖线");
  });
});

test("回归：新增活动行范围引用旧失效地址借迁移被拒，改直达通过", () => {
  const TERMINATE_OLD = eventRow("TD-OLD-01", 1, "升格", { handover: CHAPTER, verify: VERIFY });
  const map1 = [
    govLink(OLD_CHAPTER, "old-color", "旧章#旧色"),
    govLink(NEW_CHAPTER, "old-color", "新章#旧色"),
    "2027-02-25",
    govLink("docs/reviews/td-migrate-1.md", "approval", "迁移裁决一")
  ];
  const chapterFile = (heading) => `# 新章\n\n## ${heading}\n\n正文\n`;
  const scopeRow = (scope) => ["TD-NEW-03", scope, "测试约定修订", "维护者", "2027-02-28"];

  withRepo((root) => {
    const c0 = commit(root, "register", {
      ...REVIEW_FILES,
      [GOV]: governance({ active: [activeRow("TD-OLD-01", "2027-02-28")] })
    });
    const c1 = branchCommit(root, c0, "migrated", {
      gov: { active: null, events: [TERMINATE_OLD], migrations: [map1] },
      remove: [OLD_CHAPTER],
      files: { [NEW_CHAPTER]: chapterFile("old-color") }
    });
    const oldRef = branchCommit(root, c1, "new-scope-old-ref", {
      gov: { active: [scopeRow(CHAPTER)], events: [TERMINATE_OLD], migrations: [map1] }
    });
    assertFail(checkPush(root, c1, oldRef), "新增活动行范围引用旧失效地址");

    const directRef = branchCommit(root, c1, "new-scope-direct", {
      gov: { active: [scopeRow(CHAPTER_NEW_B)], events: [TERMINATE_OLD], migrations: [map1] }
    });
    assertPass(checkPush(root, c1, directRef), "新增活动行范围改直达");
  });
});

test("无 Git 静态检查：结构/期限仍生效并提示差分未评", () => {
  const root = mkdtempSync(path.join(tmpdir(), "td-nogit-"));
  try {
    write(root, { ...REVIEW_FILES, [GOV]: governance({ active: [activeRow("TD-TEST-01", "2027-02-28")] }) });
    const ok = checkDesignDecisions({ root, today: TODAY, env: {}, staticOnly: true });
    assertPass(ok, "无 Git 静态合法");
    assert.ok(ok.notes.some((note) => /差分|diff/i.test(String(note))), "应标明差分未评");

    write(root, { [GOV]: governance({ active: [activeRow("TD-TEST-01", "2027-02-27")] }) });
    assertFail(checkDesignDecisions({ root, today: TODAY, env: {}, staticOnly: true }), "无 Git 过期仍拒绝");

    rmSync(path.join(root, GOV));
    assertBlocked(
      () => checkDesignDecisions({ root, today: TODAY, env: {}, staticOnly: true }),
      "缺治理文件"
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 独立真实 Git fixtures：首次推送、HEAD 一致性与合并提交 ----------

const ZERO_SHA = "0".repeat(40);

function setOriginMain(root, sha) {
  git(root, "update-ref", "refs/remotes/origin/main", sha);
}

// 用 git commit-tree 构造双亲合并提交，并把工作树检出到合并结果，保证 HEAD 与实际检出提交一致。
function mergeCommit(root, parent1, parent2, { gov = null, files = {}, remove = [] } = {}) {
  git(root, "checkout", "-q", "-f", parent1);
  for (const rel of remove) rmSync(path.join(root, rel), { force: true });
  if (gov) write(root, { [GOV]: governance(gov) });
  write(root, files);
  git(root, "add", "-A");
  const tree = git(root, "write-tree");
  const sha = git(root, "commit-tree", tree, "-p", parent1, "-p", parent2, "-m", "merge");
  git(root, "checkout", "-q", "-f", sha);
  return sha;
}

test("首次推送：全零 before 以 origin/main 指向的基线通过，origin/main 指向候选则拒绝", () => {
  withRepo((root) => {
    const base = baseCommit(root);
    const head = branchCommit(root, base, "first-push", { files: { "docs/unrelated.md": "first push\n" } });
    assert.equal(git(root, "rev-parse", "HEAD"), head);

    setOriginMain(root, base);
    assertPass(checkPush(root, ZERO_SHA, head), "全零 before 且 origin/main 指向基线");

    setOriginMain(root, head);
    assertFail(checkPush(root, ZERO_SHA, head), "全零 before 且 origin/main 等于候选，无法证明增量");
  });
});

test("正式 push/schedule：LUCY_TD_HEAD 非实际检出的 HEAD 提交拒绝", () => {
  withRepo((root) => {
    const base = baseCommit(root);
    const other = branchCommit(root, base, "other-head", { files: { "docs/unrelated.md": "other\n" } });
    const actual = branchCommit(root, base, "actual-head", { files: { "docs/unrelated.md": "actual\n" } });
    assert.notEqual(other, actual);
    assert.equal(git(root, "rev-parse", "HEAD"), actual);

    assertFail(checkPush(root, base, other), "push 传入非实际 HEAD 的提交");
    assertFail(
      check(root, { env: formalEnv("schedule", base, other), staticOnly: false }),
      "schedule 传入非实际 HEAD 的提交"
    );
    assertPass(checkPush(root, base, actual), "push 候选与实际检出 HEAD 一致");
  });
});

test("push 合并提交：保留父2已批准延期通过，合成结果未保留该事件拒绝", () => {
  withRepo((root) => {
    const ancestor = baseCommit(root);
    const parent1 = branchCommit(root, ancestor, "mainline-parent", {
      files: { "docs/unrelated.md": "mainline\n" }
    });
    const delay1 = delay("TD-TEST-01", 1, {
      date: "2027-02-28",
      orig: "2027-02-28",
      newDate: "2027-03-31"
    });
    const parent2 = branchCommit(root, ancestor, "feature-delay-parent", {
      gov: { active: [activeRow("TD-TEST-01", "2027-03-31")], events: [delay1] }
    });

    const dropped = mergeCommit(root, parent1, parent2);
    assert.equal(git(root, "rev-parse", "HEAD"), dropped);
    assertFail(checkPush(root, parent1, dropped), "合并结果沿用父1、未保留父2已批准延期事件");

    const kept = mergeCommit(root, parent1, parent2, {
      gov: { active: [activeRow("TD-TEST-01", "2027-03-31")], events: [delay1] }
    });
    assert.equal(git(root, "rev-parse", "HEAD"), kept);
    assertPass(checkPush(root, parent1, kept), "合并结果保留父2已批准延期事件");
  });
});

test("PR 回归：目标先登记后延期，旧未触碰候选合成结果同目标应通过；同步后篡改事件拒绝", () => {
  withRepo((root) => {
    const base = baseCommit(root, { active: null });
    const reg = branchCommit(root, base, "register-new", {
      gov: { active: [activeRow("TD-NEW-02", "2027-02-28")], events: [] }
    });
    const delayNew = delay("TD-NEW-02", 1, {
      date: "2027-02-28",
      orig: "2027-02-28",
      newDate: "2027-03-31"
    });
    const target = branchCommit(root, reg, "delay-new", {
      gov: { active: [activeRow("TD-NEW-02", "2027-03-31")], events: [delayNew] }
    });
    const candidate = branchCommit(root, base, "cand-unrelated", {
      files: { "docs/unrelated.md": "candidate change\n" }
    });
    branchCommit(root, target, "synthetic-pr", { files: { "docs/unrelated.md": "candidate change\n" } });
    assertPass(
      check(root, { env: formalEnv("pull_request", target, candidate), staticOnly: false }),
      "PR 目标分步登记并延期，旧未触碰候选合成结果与目标一致"
    );

    branchCommit(root, target, "tampered-pr", {
      gov: {
        active: [activeRow("TD-NEW-02", "2027-03-31")],
        events: [delay("TD-NEW-02", 1, { date: "2027-02-28", orig: "2027-02-20", newDate: "2027-03-31" })]
      },
      files: { "docs/unrelated.md": "candidate change\n" }
    });
    assertFail(
      check(root, { env: formalEnv("pull_request", target, candidate), staticOnly: false }),
      "PR 合成树同步后篡改延期事件原期限"
    );
  });
});

test("PR 回归：候选 git merge 目标（目标为第二父）正常同步应通过；同步后篡改事件拒绝", () => {
  withRepo((root) => {
    const ancestor = baseCommit(root);
    const delay1 = delay("TD-TEST-01", 1, {
      date: "2027-02-28",
      orig: "2027-02-28",
      newDate: "2027-03-31"
    });
    const target = branchCommit(root, ancestor, "target-delay", {
      gov: { active: [activeRow("TD-TEST-01", "2027-03-31")], events: [delay1] }
    });
    branchCommit(root, ancestor, "candidate-mainline", {
      files: { "docs/unrelated.md": "candidate change\n" }
    });
    git(root, "merge", "--no-ff", "-q", "-m", "candidate merges target", target);
    const candidate = git(root, "rev-parse", "HEAD");
    assert.equal(git(root, "rev-list", "--parents", "-n", "1", candidate).split(" ").slice(1).length, 2, "候选应为双亲合并提交");
    assertPass(
      check(root, { env: formalEnv("pull_request", target, candidate), staticOnly: false }),
      "候选合并目标并保留父2已批准延期事件"
    );

    const tampered = branchCommit(root, candidate, "tampered-sync", {
      gov: {
        active: [activeRow("TD-TEST-01", "2027-03-31")],
        events: [delay("TD-TEST-01", 1, { date: "2027-02-28", orig: "2027-02-20", newDate: "2027-03-31" })]
      },
      files: { "docs/unrelated.md": "candidate change\n" }
    });
    assertFail(
      check(root, { env: formalEnv("pull_request", target, tampered), staticOnly: false }),
      "候选同步后篡改延期事件原期限"
    );
  });
});
