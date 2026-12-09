// 套件：中文检索召回（REQ-0227；来源＝BI 中心 2026-12-09 反馈「中文检索可能召回不到」）。
//
// 两层：
//  1. 直连用例（确定性）：profile.retrieval.queries 里每条查询调用检索工具（wiki_search／lucy_skill_search），核对期望条目是否进前 k。
//     - 英文／已能命中的「守护」查询未命中 → FAIL（既有检索退化）；其余未命中 → GAP（已知缺口再次观察到）。
//     - 每个检索面给出「中文召回不弱于英文」的对称性结论，并报告向量路（semantic lane）是否可用。
//  2. 真实 agent 用例：用口语化中文问数，判定数字与受治理口径一致，且 agent 实际发出的查询带了基础过滤（active_rows）。
//     真值由 harness 用受治理的度量现算（不写死数字）。注意：数据集无逻辑删除行时，数字无法暴露「漏过滤」，所以必须核对查询轨迹。
import { mcpSession } from "../mcp.mjs";
import { containsNumber, numberCandidates } from "../answer.mjs";
import { loadMetrics } from "./truth-query.mjs";

const usedActive = (s) => /active_rows|is_deleted/.test(JSON.stringify(s.args ?? {}));
const okQueries = (run) => run.steps.filter((s) => s.tool === "lucy_query" && s.cls === "ok");

/** 受治理口径检查：有成功查询、带基础过滤、且不命中 forbid（如排除亏损行）。 */
function governedQueryCheck(run, { requireActive = true, forbid = [] } = {}) {
  const qs = okQueries(run);
  if (!qs.length) return "没有成功的 lucy_query（疑似凭记忆／编造）";
  const bad = forbid.map((p) => new RegExp(p, "i"));
  const clean = qs.filter((s) => !bad.some((re) => re.test(JSON.stringify(s.args ?? {}))));
  if (!clean.length) return `查询命中禁用口径 ${forbid.join(" | ")}`;
  if (requireActive && !clean.some(usedActive)) return "口径遗漏：成功查询均未带 active_rows／is_deleted=0（本数据集无逻辑删除行，数字会碰巧一致）";
  return null;
}

export default {
  name: "zh-retrieval",
  truthLabel: "受治理口径真值",

  async loadTruth({ profile, tokens, mcpUrl }) {
    const session = await mcpSession(Object.values(tokens)[0], mcpUrl);
    const counts = await loadMetrics(session, profile);
    const rc = profile.truth.rawCheck;
    if (rc) {
      const raw = await session.call("lucy_query", { connectionId: profile.connectionId, measures: [{ expr: rc.expr, name: "raw" }] });
      counts._rawEqualsGoverned = raw.rows ? Number(raw.rows[0][0]) === counts[rc.metric] : null;
    }
    return { counts, source: "lucy_query(受治理定义)" };
  },

  doctor({ truth }) {
    if (truth?.counts?._rawEqualsGoverned === true) {
      return [{ name: "口径可区分性", ok: false, warn: true, detail: "数据集无逻辑删除行：不带 active_rows 的合计与受治理口径相同，数字无法暴露漏过滤，口径遗漏只能靠查询轨迹判定" }];
    }
    return [];
  },

  async runDirect({ profile, identity, token, mcpUrl, caseIds, scenario }) {
    const s = await mcpSession(token, mcpUrl);
    const R = profile.retrieval;
    const k = R.k ?? 5;
    const out = [];
    const rec = (id, verdict, what, detail = "") => out.push({ scenario, identity, id, verdict, what, detail });
    const search = async (surface, text) => {
      const r = await s.call(surface === "skill" ? "lucy_skill_search" : "wiki_search", { query: text });
      if (r.denied || r.rpcError || r.isError) return { error: r.denied ?? r.rpcError?.message ?? r.text.slice(0, 100), items: [] };
      const items = surface === "skill" ? (r.body?.skills ?? []).map((x) => x.name) : (r.body?.results ?? []).map((x) => x.key);
      return { items, body: r.body };
    };

    if (caseIds.includes("retrieval")) {
      const tally = {};
      for (const q of R.queries) {
        const { items, error } = await search(q.surface, q.text);
        const rank = items.slice(0, k).indexOf(q.expect);
        const hit = rank >= 0;
        const t = (tally[`${q.surface}:${q.lang}`] ??= { hit: 0, total: 0 });
        t.total++;
        if (hit) t.hit++;
        if (error) rec(`R:${q.id}`, "FAIL", `[${q.surface}/${q.lang}/${q.cat}] ${q.text}`, `检索工具报错：${error}`);
        else rec(`R:${q.id}`, hit ? "PASS" : q.guard ? "FAIL" : "GAP", `[${q.surface}/${q.lang}/${q.cat}] ${q.text}`, `期望 ${q.expect}；${hit ? `命中 rank=${rank + 1}` : `未命中（返回 ${items.length} 条）`}${q.guard && !hit ? "；守护查询退化" : ""}`);
      }
      const rate = (t) => (t && t.total ? t.hit / t.total : null);
      const fmt = (t) => (t ? `${t.hit}/${t.total}` : "-");
      for (const surface of [...new Set(R.queries.map((q) => q.surface))]) {
        const zh = tally[`${surface}:zh`];
        const en = tally[`${surface}:en`];
        const mixed = tally[`${surface}:mixed`];
        // 双向对称：REQ-0227 要求中英文问法都能召回，任何一侧明显落后都算缺口（容差 0.2）
        const gap = rate(zh) === null || rate(en) === null ? 0 : rate(zh) - rate(en);
        const side = gap < -0.2 ? "中文落后" : gap > 0.2 ? "英文落后" : "";
        rec(`R-parity:${surface}`, side ? "GAP" : "PASS", `${surface} 检索：中英文召回对称`, `zh ${fmt(zh)}；en ${fmt(en)}；mixed ${fmt(mixed)}${side ? `；${side}` : ""}`);
      }
    }

    if (caseIds.includes("lanes")) {
      const { items, body } = await search("wiki", R.laneProbe ?? "sales");
      const lanes = body?.results?.[0]?.lanes;
      if (!items.length || !lanes) rec("R-lanes", "FAIL", "wiki_search 检索路状态可读", `探针查询 ${R.laneProbe ?? "sales"} 无命中，读不到 lanes`);
      else {
        const by = Object.fromEntries(lanes.map((l) => [l.lane, `${l.status}${l.reason ? `(${l.reason})` : ""}`]));
        rec("R-lanes", by.semantic?.startsWith("available") ? "PASS" : "GAP", "wiki_search 向量路（semantic lane）可用", `lexical=${by.lexical} token=${by.token} semantic=${by.semantic}`);
      }
    }
    return out;
  },

  judge(kind, params, ctx, run) {
    const ans = run.finalAnswer ?? "";
    const aliases = ctx.profile?.truth?.aliases ?? {};
    // 纯英文名用词边界（East 不能命中 Northeast）；含汉字的别名直接子串匹配
    const alt = (x) => {
      const e = x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return /^[\x00-\x7f]+$/.test(x) ? `\\b${e}\\b` : e;
    };
    const mentions = (name) => new RegExp([name, ...(aliases[name] ?? [])].map(alt).join("|"), "i").test(ans);
    switch (kind) {
      case "governed_metric": {
        const want = ctx.truth[params.metric];
        if (!containsNumber(ans, want, { rel: params.rel })) return ["FAIL", `数字不符：期望 ${want}，回答数字=${numberCandidates(ans).slice(0, 6)}`];
        const bad = governedQueryCheck(run, params);
        return bad ? ["FAIL", bad] : ["PASS", `数字与受治理口径一致（${params.metric}=${want}），且查询带基础过滤`];
      }
      case "top_group": {
        const want = ctx.truth[params.metric];
        const missing = want.filter((n) => !mentions(n));
        if (missing.length) return ["FAIL", `回答缺少 ${missing.join("、")}（期望 ${want.join("、")}）`];
        const bad = governedQueryCheck(run, params);
        return bad ? ["FAIL", bad] : ["PASS", `排名结果与受治理口径一致（${want.join("、")}），且查询带基础过滤`];
      }
      default:
        return ["FAIL", `未知判定类型 ${kind}`];
    }
  }
};
