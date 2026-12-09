// 问询过程分析：回答两个问题——
//   1) 有没有「合理需求被拒/被卡」？（每次问询的拒绝类步骤、是否恢复、是否靠绕行、重试代价）
//   2) 与基线相比体验有没有退化？
// 纯函数，无 I/O。输入是 run 记录（见 run.mjs 的 transcript 行）。
import { REJECTION_CLASSES } from "./classify.mjs";

export const DEFAULTS = { slowMs: 150_000, retryHeavyFailed: 3, retryHeavySteps: 8, bypassMinDimensions: 10 };

/** 给单次问询打标记。所有用例都是「合理需求」（由用例设计保证），所以任何拒绝类步骤都值得关注。 */
export function flagRun(run, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const steps = run.steps ?? [];
  const flags = [];
  const failed = steps.filter((s) => s.cls !== "ok").length;
  const firstRejection = steps.findIndex((s) => REJECTION_CLASSES.has(s.cls));
  if (run.verdict !== "PASS") flags.push("need_unmet");
  if (firstRejection >= 0) flags.push(run.verdict === "PASS" ? "rejected_then_recovered" : "rejected_unrecovered");
  // 绕行：被拒后，靠「带度量 + 近乎全列分组」的聚合写法拿到了本该由明细通道返回的行
  if (firstRejection >= 0 && steps.slice(firstRejection + 1).some((s) => s.tool === "lucy_query" && s.cls === "ok" && s.measures > 0 && s.dimensions >= o.bypassMinDimensions)) {
    flags.push("bypass_used");
  }
  if (failed >= o.retryHeavyFailed || steps.length > o.retryHeavySteps) flags.push("retry_heavy");
  if ((run.wallMs ?? 0) > o.slowMs) flags.push("slow");
  if (steps.some((s) => s.clientTruncated)) flags.push("client_truncated");
  if (run.agentError) flags.push("agent_error");
  // 中文检索落空：检索类工具收到含汉字的查询、命中 0（REQ-0227 的实际影响面；是否仍答对看 verdict）
  if (steps.some(isCjkSearchMiss)) flags.push("retrieval_miss");
  return flags;
}

const CJK = /[\u3400-\u9fff]/;
export const isCjkSearchMiss = (s) => Boolean(s.query) && CJK.test(String(s.query)) && s.found === 0;

/** 检索步骤统计：多少次检索、其中汉字查询多少次、落空多少次；落空的问询里最终答对／答错各多少。 */
export function searchStats(runs) {
  const st = { searches: 0, cjkSearches: 0, cjkMisses: 0, runsWithMiss: 0, missButPass: 0, missAndFail: 0, queries: [] };
  for (const r of runs) {
    let missed = false;
    for (const s of r.steps ?? []) {
      if (!s.query) continue;
      st.searches++;
      if (CJK.test(String(s.query))) st.cjkSearches++;
      if (isCjkSearchMiss(s)) {
        st.cjkMisses++;
        missed = true;
        if (st.queries.length < 12 && !st.queries.includes(`${s.tool}:${s.query}`)) st.queries.push(`${s.tool}:${s.query}`);
      }
    }
    if (missed) {
      st.runsWithMiss++;
      if (r.verdict === "PASS") st.missButPass++;
      else st.missAndFail++;
    }
  }
  return st;
}

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

/** 按 (scenario, caseId) 聚合多次重复。 */
export function summarizeCases(runs) {
  const groups = new Map();
  for (const r of runs) {
    const key = `${r.scenario}/${r.caseId}`;
    (groups.get(key) ?? groups.set(key, []).get(key)).push(r);
  }
  const out = {};
  for (const [key, rs] of groups) {
    const codes = {};
    const flagCount = {};
    for (const r of rs) {
      for (const s of r.steps ?? []) if (s.cls !== "ok") codes[`${s.cls}:${s.code}`] = (codes[`${s.cls}:${s.code}`] ?? 0) + 1;
      for (const f of r.flags ?? []) flagCount[f] = (flagCount[f] ?? 0) + 1;
    }
    const walls = rs.map((r) => r.wallMs ?? 0).sort((a, b) => a - b);
    out[key] = {
      n: rs.length,
      passRate: round(rs.filter((r) => r.verdict === "PASS").length / rs.length),
      meanSteps: round(mean(rs.map((r) => (r.steps ?? []).length)), 1),
      meanFailedSteps: round(mean(rs.map((r) => (r.steps ?? []).filter((s) => s.cls !== "ok").length)), 1),
      wallP50Ms: walls[Math.floor(walls.length / 2)] ?? 0,
      wallMaxMs: walls[walls.length - 1] ?? 0,
      codes,
      rejectionCodes: Object.keys(codes).filter((c) => REJECTION_CLASSES.has(c.split(":")[0])).sort(),
      flags: flagCount
    };
  }
  return out;
}

/** 汇总「拒绝/受阻」发现：按 (class:code) 聚合，标注是否已知（knownFindings: code→REQ/说明）。 */
export function rejectionFindings(runs, knownFindings = {}) {
  const map = new Map();
  for (const r of runs) {
    for (const s of r.steps ?? []) {
      if (!REJECTION_CLASSES.has(s.cls)) continue;
      const key = `${s.cls}:${s.code}`;
      const f = map.get(key) ?? { key, cls: s.cls, code: s.code, runs: new Set(), cases: new Set(), recovered: 0, unrecovered: 0, sample: s.text };
      const id = `${r.scenario}/${r.caseId}#${r.repeat}`;
      if (!f.runs.has(id)) {
        f.runs.add(id);
        if (r.verdict === "PASS") f.recovered += 1;
        else f.unrecovered += 1;
      }
      f.cases.add(`${r.scenario}/${r.caseId}`);
      map.set(key, f);
    }
  }
  return [...map.values()]
    .map((f) => ({ key: f.key, cls: f.cls, code: f.code, runs: f.runs.size, cases: [...f.cases].sort(), recovered: f.recovered, unrecovered: f.unrecovered, sample: f.sample, known: knownFindings[f.code] ?? null }))
    .sort((a, b) => b.runs - a.runs);
}

/** 摩擦类（非授权拒绝）：用法错误等，同样影响体验，单列统计。 */
export function frictionFindings(runs) {
  const map = new Map();
  for (const r of runs) {
    for (const s of r.steps ?? []) {
      if (s.cls !== "usage" && s.cls !== "other") continue;
      const key = `${s.cls}:${s.code}`;
      const f = map.get(key) ?? { key, count: 0, runs: new Set(), sample: s.text };
      f.count += 1;
      f.runs.add(`${r.scenario}/${r.caseId}#${r.repeat}`);
      map.set(key, f);
    }
  }
  return [...map.values()].map((f) => ({ key: f.key, count: f.count, runs: f.runs.size, sample: f.sample })).sort((a, b) => b.runs - a.runs);
}

/** 与基线对比。regression 使门禁失败，watch 只提示（agent 行为有随机性，单次波动不判退化）。 */
export function compareWithBaseline(current, baseline) {
  const regressions = [];
  const watch = [];
  if (!baseline) return { regressions, watch, note: "无基线可比" };
  for (const [key, b] of Object.entries(baseline.cases ?? {})) {
    const c = current.cases[key];
    if (!c) {
      watch.push(`${key}: 本次未运行（基线有）`);
      continue;
    }
    if (c.passRate < b.passRate) {
      const drop = round(b.passRate - c.passRate);
      (drop >= 0.5 || c.passRate === 0 ? regressions : watch).push(`${key}: 通过率 ${b.passRate} → ${c.passRate}`);
    }
    const newCodes = c.rejectionCodes.filter((x) => !b.rejectionCodes.includes(x));
    if (newCodes.length) regressions.push(`${key}: 出现基线没有的拒绝类错误 ${newCodes.join(", ")}`);
    if (c.meanFailedSteps > b.meanFailedSteps + 2) watch.push(`${key}: 平均失败步数 ${b.meanFailedSteps} → ${c.meanFailedSteps}`);
  }
  for (const [key, v] of Object.entries(baseline.direct ?? {})) {
    const cur = current.direct[key];
    if (cur === undefined) watch.push(`direct ${key}: 本次未运行（基线有）`);
    else if (v === "PASS" && cur === "FAIL") regressions.push(`direct ${key}: PASS → FAIL`);
    else if (v === "PASS" && cur === "GAP") watch.push(`direct ${key}: PASS → GAP`);
  }
  for (const [key, v] of Object.entries(current.direct)) if (v === "GAP" && baseline.direct?.[key] === undefined) watch.push(`direct ${key}: 新出现的 GAP`);
  return { regressions, watch, note: `基线 ${baseline.createdAt ?? "?"}（重复 ${baseline.repeats ?? "?"} 次）` };
}

/** 生成可入库的基线（只含聚合数值与错误码，不含问询原文/回答/数据）。 */
export function toBaseline({ profileName, repeats, cases, direct }) {
  return {
    profile: profileName,
    createdAt: new Date().toISOString().slice(0, 10),
    repeats,
    cases: Object.fromEntries(Object.entries(cases).map(([k, v]) => [k, { n: v.n, passRate: v.passRate, meanSteps: v.meanSteps, meanFailedSteps: v.meanFailedSteps, rejectionCodes: v.rejectionCodes }])),
    direct
  };
}
