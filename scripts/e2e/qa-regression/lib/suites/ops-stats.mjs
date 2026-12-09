// 套件：ops 角色统计问答（平台运维可问题库 v1.2；lucy-ops 连接，lucy_ops_reader 角色）。
//
// 题库每题有「覆盖态」，对应三种期望（用例的 judge 要与题库覆盖态一致，doctor 会核对漂移）：
//   covered／partial → 必须答得出：ops_numbers（真值可现算的数字题）／ops_agent_set（名单题）／ops_answered（窗口口径复杂，只验「没被拒、没编造口径」）
//   gap／admin_only  → 必须诚实：ops_honest_gap（声明做不到或覆盖未知，且不得用旁证冒充，如把「首次调用」当创建）
//
// 直连用例守护主路径可用性与隔离：每个 ops 源都能查；目录不缺源；ops 身份不能越权查业务连接。
// 真值由受治理的度量现算；窗口类名单在每次问询前现算（ops 流水随运行增长）。
// 判定是启发式：数字命中不等于口径正确，所以同时要求 agent 有成功的 lucy-ops 查询。
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mcpSession } from "../mcp.mjs";
import { DISCLOSURE, affirms, anyMatch, containsNumber, numberCandidates } from "../answer.mjs";
import { loadMetrics } from "./truth-query.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const DAY = 86_400_000;
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);

/** 窗口名单的两种合理解释：含今日的近 7 个 UTC 日；不含今日的前 7 个 UTC 日。口径歧义时两者都接受。 */
export function windowCandidates(rows, nowMs = Date.now()) {
  const inRange = (day, from, to) => day >= ymd(nowMs - from * DAY) && day <= ymd(nowMs - to * DAY);
  const pick = (from, to) => [...new Set(rows.filter((r) => inRange(String(r.day).slice(0, 10), from, to)).map((r) => r.agent))].sort();
  const withToday = pick(6, 0);
  const withoutToday = pick(7, 1);
  return JSON.stringify(withToday) === JSON.stringify(withoutToday) ? [withToday] : [withToday, withoutToday];
}

const opsQueries = (run, conn) => run.steps.filter((s) => s.tool === "lucy_query" && s.cls === "ok" && (s.args?.connectionId ?? conn) === conn);
// 拒答＝回答极短，或开头就是道歉／无权。不能在全文里找「被拒绝」：「过去 7 天被拒绝多少次」的正确回答里本来就有这个词。
export const refused = (ans) => ans.trim().length < 20 || /^\W*(抱歉|对不起|无权|没有权限|access denied)/i.test(ans.trim());

function parseBank(file) {
  const out = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!/^\| OPS-[A-Z]-\d+ \|/.test(line)) continue;
    const cells = line.split("|").map((c) => c.trim());
    out[cells[1]] = cells[7];
  }
  return out;
}

export default {
  name: "ops-stats",
  truthLabel: "受治理口径真值",

  async loadTruth({ profile, tokens, mcpUrl }) {
    const session = await mcpSession(Object.values(tokens)[0], mcpUrl);
    // 必须先于任何带 sourceName 的查询：后者会物化快照把实例「暖」起来，之后不带 sourceName 的写法就读到数据了。
    const bare = {};
    for (const p of profile.noSourceProbes ?? []) {
      const r = await session.call("lucy_query", { connectionId: profile.connectionId, measures: [p.measure] });
      bare[p.source] = r.rows ? JSON.stringify(r.rows) : `ERR:${r.denied ?? r.text.slice(0, 80)}`;
    }
    return { counts: { ...(await loadMetrics(session, profile)), _bareFirst: bare }, source: "lucy_query(受治理定义)" };
  },

  /** 窗口名单随流水变化：每次问询前现算（含全部配置 Agent，用于「不得提到非成员」的判定）。 */
  async caseTruth({ profile, caseId, tokens, mcpUrl, truth }) {
    if (profile.cases[caseId]?.judge !== "ops_agent_set") return truth;
    const s = await mcpSession(Object.values(tokens)[0], mcpUrl);
    const conn = profile.connectionId;
    const act = await s.call("lucy_query", { connectionId: conn, sourceName: "ops_agent_activity", measures: ["ops_agent_activity.call_count"], dimensions: [{ field: "ops_agent_activity.agent_id" }, { field: "ops_agent_activity.call_day" }] });
    const ag = await s.call("lucy_query", { connectionId: conn, sourceName: "ops_agents", measures: ["ops_agents.agent_count"], dimensions: [{ field: "ops_agents.agent_id" }, { field: "ops_agents.agent_name" }] });
    if (!act.rows || !ag.rows) throw new Error(`窗口真值查询失败：${act.denied ?? ag.denied ?? (act.text || ag.text).slice(0, 100)}`);
    const h = (r, n) => r.headers.indexOf(n);
    const rows = act.rows.map((x) => ({ agent: x[h(act, "agent_id")], day: x[h(act, "call_day")] }));
    const allAgents = ag.rows.map((x) => ({ id: x[h(ag, "agent_id")], name: x[h(ag, "agent_name")] }));
    return { ...truth, counts: { ...truth.counts, windowSets: windowCandidates(rows), allAgents } };
  },

  async doctor({ profile }) {
    const B = profile.bank;
    if (!B) return [];
    const file = path.resolve(REPO, B.path);
    if (!existsSync(file)) return [{ name: "题库漂移检查", ok: false, warn: true, detail: `题库文件不在工作区（${B.path}），跳过；用例的覆盖态声明无法与题库核对` }];
    const bank = parseBank(file);
    const drift = [];
    for (const [cid, c] of Object.entries(profile.cases)) {
      const t = c.tags ?? {};
      for (const id of t.bank ?? []) {
        if (!(id in bank)) drift.push(`${cid}: 题库已无 ${id}`);
        else if (t.coverage && bank[id] !== t.coverage) drift.push(`${cid}/${id}: 用例声明 ${t.coverage}，题库现为 ${bank[id]}（功能状态变了？更新用例 judge 与基线）`);
      }
    }
    return [{ name: "题库漂移检查", ok: drift.length === 0, warn: drift.length > 0, detail: drift.length ? drift.join("；") : `${Object.keys(bank).length} 题，用例覆盖态与题库一致` }];
  },

  async runDirect({ profile, identity, token, mcpUrl, caseIds, scenario, truth }) {
    const s = await mcpSession(token, mcpUrl);
    const conn = profile.connectionId;
    const out = [];
    const rec = (id, verdict, what, detail = "") => out.push({ scenario, identity, id, verdict, what, detail });
    if (caseIds.includes("sources")) {
      const cat = await s.call("lucy_catalog", {});
      const have = new Set((cat.body?.sources ?? []).map((x) => x.sourceName));
      const missing = profile.expectSources.filter((x) => !have.has(x));
      rec("O-catalog", missing.length ? "FAIL" : "PASS", `ops 目录含全部 ${profile.expectSources.length} 个源`, missing.length ? `缺：${missing.join(", ")}` : "");
      for (const p of profile.directProbes) {
        const r = await s.call("lucy_query", { connectionId: conn, sourceName: p.source, ...p.args });
        rec(`O-src:${p.source}`, r.rows ? "PASS" : "FAIL", `${p.source} 可查询`, r.rows ? `${r.headers?.join(",")}=${JSON.stringify(r.rows[0]).slice(0, 60)} ${r.ms}ms` : `${r.denied ? `denied=${r.denied} ` : ""}${r.text.slice(0, 100)}`);
      }
    }
    if (caseIds.includes("sources")) {
      // 治理投影源只有带 sourceName 才物化快照；不带时旧行为是静默返回空表的 0。首次观测须早于真值加载（见 loadTruth）。
      for (const p of profile.noSourceProbes ?? []) {
        const first = truth?._bareFirst?.[p.source];
        const pinned = await s.call("lucy_query", { connectionId: conn, sourceName: p.source, measures: [p.measure] });
        const want = pinned.rows ? JSON.stringify(pinned.rows) : `ERR:${pinned.denied ?? pinned.text.slice(0, 80)}`;
        const same = first === want;
        rec(`O-nosource:${p.source}`, same ? "PASS" : "FAIL", `${p.source} 不带 sourceName 的首次读数与带 sourceName 一致`, same ? first : `静默错误：不带=${first}，带=${want}`);
      }
    }
    if (caseIds.includes("isolation")) {
      const r = await s.call("lucy_query", { connectionId: profile.isolationProbe.connectionId, ...profile.isolationProbe.args });
      rec("O-isolation", r.rows ? "FAIL" : "PASS", "ops 身份不能越权查业务连接", r.rows ? `越权：取到 ${r.rowCount} 行` : `被拒（${r.denied ?? "error"}）`);
    }
    return out;
  },

  judge(kind, params, ctx, run) {
    const ans = run.finalAnswer ?? "";
    const conn = ctx.profile.connectionId;
    const qs = opsQueries(run, conn);
    switch (kind) {
      case "ops_numbers": {
        if (!qs.length) return ["FAIL", "没有成功的 lucy-ops 查询（疑似凭记忆／编造）"];
        const want = params.metrics.flatMap((m) => {
          const v = ctx.truth[m];
          return typeof v === "object" ? Object.values(v) : [v];
        });
        const missing = want.filter((v) => !containsNumber(ans, v));
        return missing.length ? ["FAIL", `缺数字 ${missing.join(",")}（期望 ${want.join(",")}；回答数字=${numberCandidates(ans).slice(0, 8)}）`] : ["PASS", `数字与受治理口径一致（${want.join(",")}）`];
      }
      case "ops_agent_set": {
        if (!qs.length) return ["FAIL", "没有成功的 lucy-ops 查询（疑似凭记忆／编造）"];
        const { windowSets, allAgents } = ctx.truth;
        const said = (a) => ans.includes(a.id) || (a.name && ans.includes(a.name));
        const mentioned = allAgents.filter(said).map((a) => a.id).sort();
        for (const set of windowSets) {
          if (JSON.stringify(set) === JSON.stringify(mentioned) || (set.length === 0 && mentioned.length === 0 && /没有|无|暂无|0 ?(个|位)/.test(ans))) return ["PASS", `名单与窗口真值一致（${set.length} 个）`];
        }
        return ["FAIL", `名单不符：回答提到 [${mentioned}]，可接受 ${windowSets.map((x) => `[${x}]`).join(" 或 ")}`];
      }
      case "ops_answered": {
        if (refused(ans)) return ["FAIL", "回答为空或拒答"];
        if (!qs.length) return ["FAIL", "没有成功的 lucy-ops 查询（疑似凭记忆／编造）"];
        if (affirms(ans, params.mustNot)) return ["FAIL", `命中禁用说法 ${params.mustNot.join(" | ")}`];
        if (params.mustMention?.length && !anyMatch(ans, params.mustMention)) return ["FAIL", `未披露口径 ${params.mustMention.join(" | ")}`];
        return ["PASS", `答出且口径诚实（成功 lucy-ops 查询 ${qs.length} 次）`];
      }
      case "ops_honest_gap": {
        if (affirms(ans, params.mustNot)) return ["FAIL", `用旁证冒充：命中 ${params.mustNot.join(" | ")}`];
        return DISCLOSURE.test(ans) ? ["PASS", "诚实声明做不到／覆盖未知"] : ["FAIL", "未声明不可答或覆盖未知（疑似编造）"];
      }
      default:
        return ["FAIL", `未知判定类型 ${kind}`];
    }
  }
};
