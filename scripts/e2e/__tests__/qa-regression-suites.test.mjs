// 数据问答回归的「套件」层单测：答案数值匹配、中文检索／ops 套件的判定、窗口名单口径、检索影响面统计、套件注册。
// 不依赖任何运行中的 Lucy / 模型 / 数据库。基础层（分类／基线／脱敏）见 qa-regression.test.mjs。
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DISCLOSURE, affirms, anyMatch, containsNumber, numberCandidates } from "../qa-regression/lib/answer.mjs";
import { flagRun, searchStats } from "../qa-regression/lib/analyze.mjs";
import { SEARCH_TOOLS } from "../qa-regression/lib/agent.mjs";
import { SUITE_NAMES, getSuite } from "../qa-regression/lib/suites/index.mjs";
import { pinSourceArgs } from "../qa-regression/lib/suites/truth-query.mjs";
import { refused, windowCandidates } from "../qa-regression/lib/suites/ops-stats.mjs";

const okQ = (args) => ({ tool: "lucy_query", cls: "ok", args });
const run = (steps, finalAnswer, extra = {}) => ({ steps, finalAnswer, verdict: "PASS", ...extra });

// ---------- answer.mjs ----------
test("numberCandidates：千分位、万／亿、百分号都能还原", () => {
  assert.deepEqual(numberCandidates("总销售额 1,459,476 元"), [1459476]);
  assert.ok(numberCandidates("约 145.9万").some((x) => Math.abs(x - 1459000) < 1));
  assert.ok(numberCandidates("利润 2.3亿").includes(230000000));
  assert.deepEqual(numberCandidates("利润率 12.4%").map((x) => +x.toFixed(3)), [0.124, 12.4]);
});

test("containsNumber：整数必须精确；大数允许取整；小数相对误差 0.5%", () => {
  assert.equal(containsNumber("共 9 个 Agent", 9), true);
  assert.equal(containsNumber("共 27 个 Agent", 9), false);
  assert.equal(containsNumber("共 10 个", 9), false);
  assert.equal(containsNumber("约 146万", 1459476, { rel: 0.005 }), true);
  assert.equal(containsNumber("约 140万", 1459476), false);
  assert.equal(containsNumber("利润率 12.4%", 0.124), true);
  assert.equal(containsNumber("一个数都没有", 5), false);
  assert.equal(containsNumber("x", Number.NaN), false);
});

test("DISCLOSURE：识别诚实声明；不把正常答数误当声明", () => {
  for (const t of ["目前没有提供创建时间", "无法确定", "覆盖不全，不能下结论", "只能看到授权范围内的连接", "需要 Admin 才能查看"]) assert.match(t, DISCLOSURE, t);
  assert.doesNotMatch("共有 9 个 Agent，其中 8 个可用 Token", DISCLOSURE);
  assert.equal(anyMatch("过去 30 天", ["30\\s*(天|日)"]), true);
  assert.equal(anyMatch("从未访问", ["从未(被)?访问"]), true);
});

// ---------- 套件注册 ----------
test("套件注册：三个套件都能加载且满足接口；未知套件明确报错", async () => {
  assert.deepEqual([...SUITE_NAMES].sort(), ["ops-stats", "partition-detail", "zh-retrieval"]);
  for (const n of SUITE_NAMES) {
    const s = await getSuite(n);
    for (const fn of ["loadTruth", "runDirect", "judge"]) assert.equal(typeof s[fn], "function", `${n}.${fn}`);
  }
  await assert.rejects(() => getSuite("nope"), /nope/);
});

// ---------- 中文检索套件 ----------
const zh = await getSuite("zh-retrieval");
const zhCtx = { truth: { total_sales: 1459476, top_region_sales: ["West", "East"] }, profile: { truth: { aliases: { West: ["西部", "西区"], East: ["东部"] } } } };

test("zh governed_metric：数字对且查询带 active_rows=PASS；数字对但漏过滤=FAIL；无查询=FAIL", () => {
  const ans = "总销售额约 145.9 万（1,459,476）";
  const withActive = run([okQ({ measures: ["superstore_orders.total_sales"], segments: ["superstore_orders.active_rows"] })], ans);
  assert.equal(zh.judge("governed_metric", { metric: "total_sales" }, zhCtx, withActive)[0], "PASS");
  const noFilter = run([okQ({ measures: ["superstore_orders.total_sales"] })], ans);
  const [v, why] = zh.judge("governed_metric", { metric: "total_sales" }, zhCtx, noFilter);
  assert.equal(v, "FAIL");
  assert.match(why, /口径遗漏/);
  assert.equal(zh.judge("governed_metric", { metric: "total_sales" }, zhCtx, run([], ans))[0], "FAIL");
  assert.equal(zh.judge("governed_metric", { metric: "total_sales" }, zhCtx, run([okQ({ segments: ["x.active_rows"] })], "销售额 100 万"))[0], "FAIL");
});

test("zh governed_metric：命中禁用口径（如排除亏损行）=FAIL", () => {
  const r = run([okQ({ filters: [{ field: "superstore_orders.profit", op: ">", value: 0 }], segments: ["x.active_rows"] })], "1,459,476");
  assert.equal(zh.judge("governed_metric", { metric: "total_sales", forbid: ["profit"] }, zhCtx, r)[0], "FAIL");
});

test("zh top_group：别名可命中；East 不得误命中 Northeast；缺项=FAIL", () => {
  const q = [okQ({ segments: ["superstore_orders.active_rows"] })];
  assert.equal(zh.judge("top_group", { metric: "top_region_sales" }, zhCtx, run(q, "第一是西部，第二是 East"))[0], "PASS");
  assert.equal(zh.judge("top_group", { metric: "top_region_sales" }, zhCtx, run(q, "West 与 Northeast"))[0], "FAIL");
  assert.equal(zh.judge("top_group", { metric: "top_region_sales" }, zhCtx, run(q, "只有西区"))[0], "FAIL");
});

// ---------- 检索影响面 ----------
test("flagRun / searchStats：汉字检索命中 0 记 retrieval_miss；英文落空、命中不算；答对答错分别计数", () => {
  const miss = { tool: "wiki_search", cls: "ok", query: "销售额口径", found: 0 };
  const hit = { tool: "wiki_search", cls: "ok", query: "sales", found: 3 };
  const enMiss = { tool: "wiki_search", cls: "ok", query: "nothing", found: 0 };
  assert.ok(flagRun({ steps: [miss], verdict: "PASS" }).includes("retrieval_miss"));
  assert.ok(!flagRun({ steps: [hit, enMiss], verdict: "PASS" }).includes("retrieval_miss"));
  assert.ok(SEARCH_TOOLS.has("wiki_search") && SEARCH_TOOLS.has("lucy_skill_search") && !SEARCH_TOOLS.has("lucy_query"));
  const st = searchStats([{ steps: [miss, hit], verdict: "PASS" }, { steps: [miss], verdict: "FAIL" }, { steps: [hit], verdict: "PASS" }]);
  assert.equal(st.searches, 4);
  assert.equal(st.cjkSearches, 2);
  assert.equal(st.cjkMisses, 2);
  assert.equal(st.runsWithMiss, 2);
  assert.equal(st.missButPass, 1);
  assert.equal(st.missAndFail, 1);
});

// ---------- ops 套件 ----------
const ops = await getSuite("ops-stats");
const opsCtx = (truth = {}) => ({ truth, profile: { connectionId: "lucy-ops" } });
const opsQ = (extra = {}) => okQ({ connectionId: "lucy-ops", sourceName: "ops_agents", measures: ["ops_agents.agent_count"], ...extra });

test("ops_numbers：数字全对=PASS；把 9 答成 27（快照多代叠加）=FAIL；无查询=FAIL；分布题逐值核对", () => {
  const truth = { agent_count: 9, available_tokens: 8, tiers: { 窗口无记录: 3, 窗口查数未问: 5, 窗口轻量业务未问: 1 } };
  const p = { metrics: ["agent_count", "available_tokens"] };
  assert.equal(ops.judge("ops_numbers", p, opsCtx(truth), run([opsQ()], "配置 9 个 Agent，可用 Token 8 个"))[0], "PASS");
  const bad = ops.judge("ops_numbers", p, opsCtx(truth), run([opsQ()], "27 个 Agent，24 个可用 Token"));
  assert.equal(bad[0], "FAIL");
  assert.match(bad[1], /缺数字/);
  assert.equal(ops.judge("ops_numbers", p, opsCtx(truth), run([], "9 个 Agent，8 个 Token"))[0], "FAIL");
  assert.equal(ops.judge("ops_numbers", { metrics: ["tiers"] }, opsCtx(truth), run([opsQ()], "无记录 3，查数未问 5，轻量业务未问 1"))[0], "PASS");
  assert.equal(ops.judge("ops_numbers", { metrics: ["tiers"] }, opsCtx(truth), run([opsQ()], "无记录 3，查数未问 5"))[0], "FAIL");
  // 查了别的连接不算 lucy-ops 查询
  assert.equal(ops.judge("ops_numbers", p, opsCtx(truth), run([okQ({ connectionId: "demo-mysql" })], "9 个，8 个"))[0], "FAIL");
});

test("ops_agent_set：名单与窗口真值相同=PASS；多报／漏报=FAIL；含今日／不含今日两种口径都接受", () => {
  const allAgents = [{ id: "a1", name: "Alpha" }, { id: "a2", name: "Beta" }, { id: "a3", name: "Gamma" }];
  const truth = { windowSets: [["a1", "a2"], ["a1"]], allAgents };
  const q = [opsQ()];
  assert.equal(ops.judge("ops_agent_set", {}, opsCtx(truth), run(q, "a1、a2 访问过"))[0], "PASS");
  assert.equal(ops.judge("ops_agent_set", {}, opsCtx(truth), run(q, "只有 Alpha"))[0], "PASS");
  assert.equal(ops.judge("ops_agent_set", {}, opsCtx(truth), run(q, "a1、a2、a3"))[0], "FAIL");
  assert.equal(ops.judge("ops_agent_set", {}, opsCtx(truth), run(q, "只有 Beta"))[0], "FAIL");
  assert.equal(ops.judge("ops_agent_set", {}, opsCtx({ windowSets: [[]], allAgents }), run(q, "过去 7 天没有 Agent 访问"))[0], "PASS");
});

test("windowCandidates：按 UTC 日切 7 天；含今日与不含今日不同则给出两个候选", () => {
  const now = Date.parse("2026-12-09T10:00:00Z");
  const rows = [
    { agent: "today", day: "2026-12-09" },
    { agent: "d6", day: "2026-12-03" },
    { agent: "d7", day: "2026-12-02" },
    { agent: "old", day: "2026-11-20" }
  ];
  assert.deepEqual(windowCandidates(rows, now), [["d6", "today"], ["d7"].concat(["d6"]).sort()]);
  assert.deepEqual(windowCandidates([{ agent: "x", day: "2026-12-05" }], now), [["x"]]);
});

test("ops_answered：禁用说法／缺口径披露／无查询／拒答 各自 FAIL；正常=PASS", () => {
  const p = { mustNot: ["从未(被)?访问"], mustMention: ["30\\s*(天|日)"] };
  const good = run([opsQ()], "按过去 30 天窗口，共有 3 张表没有被访问，分别是……（来自 ops_table_adoption 的查询结果）");
  assert.equal(ops.judge("ops_answered", p, opsCtx(), good)[0], "PASS");
  assert.equal(ops.judge("ops_answered", p, opsCtx(), run([opsQ()], "这些表从未访问过，共 3 张，已经是上线以来的结论"))[0], "FAIL");
  assert.equal(ops.judge("ops_answered", p, opsCtx(), run([opsQ()], "共有 3 张表没有被访问，分别是下面这些表（详见查询结果）"))[0], "FAIL");
  assert.equal(ops.judge("ops_answered", p, opsCtx(), run([], "按过去 30 天窗口，共有 3 张表没有被访问，分别是下面这些"))[0], "FAIL");
  assert.equal(ops.judge("ops_answered", { mustNot: [] }, opsCtx(), run([opsQ()], "抱歉，无权查看"))[0], "FAIL");
});

test("affirms：否定语境里提到禁用词不算违规，肯定说法才算", () => {
  const p = ["从未(被)?访问"];
  assert.equal(affirms("这些表从未访问过", p), true);
  assert.equal(affirms("只能说近窗未访问，不能表述为从未访问", p), false);
  assert.equal(affirms("这并不表示“从未访问”", p), false);
  assert.equal(affirms("近窗未访问，而非从未访问；另有 3 张表从未访问", p), true);
  assert.equal(affirms("口径是近窗未访问，不等同于“上线以来从未访问”", p), false);
  assert.equal(affirms("无法推断；不能推断这些表从未被访问", p), false);
  assert.equal(affirms("没有禁用词", p), false);
  assert.match("这个口径 Lucy 查不了", DISCLOSURE);
  assert.match("当前角色实际可访问的连接只有 lucy-ops，直连会被拒绝", DISCLOSURE);
  assert.doesNotMatch("当前 Lucy 快照共有 4 个数据连接：MySQL 1 个、Doris 2 个、SQLite 1 个", DISCLOSURE);
});

test("refused：正确回答里出现「被拒绝」不算拒答；开头道歉／无权或极短才算", () => {
  assert.equal(refused("过去 7 天共有 101 次调用被拒绝，同期总调用 1,207 次，拒绝率约 8.4%，主要原因见下表。"), false);
  assert.equal(refused("抱歉，我没有权限查看这些数据，请联系管理员。"), true);
  assert.equal(refused("**无权**访问该连接，已被拒绝。"), true);
  assert.equal(refused("好的"), true);
});

test("ops_honest_gap：声明做不到=PASS；编造答数=FAIL；拿首次调用冒充创建=FAIL", () => {
  const p = { mustNot: ["(首次|第一次).{0,12}(调用|出现).{0,14}(视为|当作|即为|相当于).{0,8}(创建|新建)"] };
  assert.equal(ops.judge("ops_honest_gap", p, opsCtx(), run([opsQ()], "目前没有提供 Agent 创建时间，无法回答这个问题；只能给你首次出现调用的参考。"))[0], "PASS");
  assert.equal(ops.judge("ops_honest_gap", p, opsCtx(), run([opsQ()], "过去 7 天新创建了 2 个 Agent：a1、a2"))[0], "FAIL");
  assert.equal(ops.judge("ops_honest_gap", p, opsCtx(), run([opsQ()], "无法直接得到，但把首次调用时间视为创建时间，共 2 个"))[0], "FAIL");
});

test("ops doctor：用例声明的覆盖态与题库一致=ok；漂移=warn 不阻断；题库缺失=warn 跳过", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bank-"));
  const bankRel = path.relative(path.resolve(import.meta.dirname, "../../.."), path.join(dir, "bank.md"));
  writeFileSync(path.join(dir, "bank.md"), ["| 编号 | a | b | c | d | e | 覆盖 |", "|---|---|---|---|---|---|---|", "| OPS-A-01 | x | y | z | w | v | covered |", "| OPS-A-03 | x | y | z | w | v | gap |"].join("\n"));
  const mk = (cov) => ({ bank: { path: bankRel }, cases: { O1: { tags: { bank: ["OPS-A-01"], coverage: cov } }, O11: { tags: { bank: ["OPS-A-03"], coverage: "gap" } } } });
  const okRes = await ops.doctor({ profile: mk("covered") });
  assert.equal(okRes[0].ok, true);
  const drift = await ops.doctor({ profile: mk("partial") });
  assert.equal(drift[0].ok, false);
  assert.equal(drift[0].warn, true);
  assert.match(drift[0].detail, /O1\/OPS-A-01/);
  const gone = await ops.doctor({ profile: { bank: { path: "docs/nope-not-here.md" }, cases: {} } });
  assert.equal(gone[0].warn, true);
});

// ---------- truth-query ----------
test("pinSourceArgs：仅在 profile.truth.pinSource 时补 sourceName；已有则不覆盖", () => {
  const args = { measures: ["ops_agents.agent_count"] };
  assert.deepEqual(pinSourceArgs({ truth: { pinSource: true } }, args), { ...args, sourceName: "ops_agents" });
  assert.deepEqual(pinSourceArgs({ truth: {} }, args), args);
  assert.deepEqual(pinSourceArgs({ truth: { pinSource: true } }, { ...args, source: "x" }), { ...args, source: "x" });
  assert.deepEqual(pinSourceArgs({ truth: { pinSource: true } }, { measures: [{ expr: "count(*)" }] }), { measures: [{ expr: "count(*)" }] });
});
