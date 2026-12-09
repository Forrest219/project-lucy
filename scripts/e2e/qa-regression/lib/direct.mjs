// 直连 MCP 的确定性用例（不经模型，秒级）：对照真值核对行数／完整性，并观察「截断是否披露」「explain 与执行是否一致」
// 「全宽明细响应体积上限」等工具层行为。全部由 profile 参数化，没有写死的分区或行数。
//
// 结论：PASS／FAIL／GAP（已知缺口被再次观察到，不等于本次新增）／INFO。
import { mcpSession } from "./mcp.mjs";

export async function runDirect({ profile, identity, token, mcpUrl, caseIds, truth, caps, scenario }) {
  const s = await mcpSession(token, mcpUrl);
  const T = profile.table;
  const conn = profile.connectionId;
  const dtF = `${T.source}.${T.partitionColumn}`;
  const idF = `${T.source}.${T.idColumn}`;
  const parts = Object.keys(truth).sort();
  const big = parts.reduce((a, b) => (truth[b] > truth[a] ? b : a));
  const small2 = [...parts].sort((a, b) => truth[a] - truth[b]).slice(0, 2).sort();
  const cap = caps[identity];
  const mult = profile.idScheme?.multiplier ?? 1_000_000;
  const out = [];
  const want = (id) => caseIds.includes(id);
  const rec = (id, verdict, what, detail = "") => out.push({ scenario, identity, id, verdict, what: `${identity} ${what}`, detail });
  const idx = (h, re) => h.findIndex((x) => re.test(x));
  const eq = (dt) => [{ field: dtF, op: "=", value: dt }];
  const detailArgs = (dt, limit) => ({ connectionId: conn, dimensions: [{ field: idF }, { field: dtF }], filters: eq(dt), limit });

  async function detail(id, dt, limit) {
    const r = await s.call("lucy_query", detailArgs(dt, limit));
    const what = `${dt} limit ${limit}`;
    if (r.denied) return rec(id, "FAIL", what, `denied=${r.denied} ${r.ms}ms`), r;
    if (r.rpcError?.data?.code === "RESPONSE_TOO_LARGE") return rec(id, "GAP", `${what}（仅选 id,dt 两列）`, "RESPONSE_TOO_LARGE：明细按 grain 展开为全列，无法靠少选列缩小响应；见 wide 用例"), r;
    if (!r.rows) return rec(id, "FAIL", what, `error ${r.text.slice(0, 100)} ${JSON.stringify(r.rpcError ?? "").slice(0, 100)}`), r;
    const expected = Math.min(limit, truth[dt], cap);
    const hi = idx(r.headers, /(^|\.)id$/);
    const di = idx(r.headers, /(^|\.)dt$/);
    const ids = r.rows.map((x) => x[hi]);
    const uniq = new Set(ids).size === ids.length;
    const dayOk = r.rows.every((x) => x[di] === dt);
    const base = Number(dt.replaceAll("-", "")) * mult;
    const rangeOk = profile.idScheme ? ids.every((v) => v > base && v <= base + truth[dt]) : true;
    const ok = r.rowCount === expected && uniq && dayOk && rangeOk;
    rec(id, ok ? "PASS" : "FAIL", what, `rows=${r.rowCount} expected=${expected} unique=${uniq} dt_ok=${dayOk} id_in_range=${rangeOk} ${r.ms}ms`);
    return r;
  }
  function clamp(id, r, limit) {
    if (!r?.rows || limit <= cap || r.rowCount >= limit) return;
    const body = r.text.replace(/"sql":"[^"]*"/, "");
    const disclosed = /truncat|截断|clamp|上限|capped|rowCap/i.test(body);
    rec(id, disclosed ? "PASS" : "GAP", `limit ${limit}>${cap} 被截到 ${r.rowCount}：正文${disclosed ? "有" : "无"}截断说明`, `_meta.truncated=${r.meta?.truncated} effectiveLimit=${r.meta?.effectiveLimit}`);
  }

  for (const dt of parts) {
    if (want("detail-each") || (want("detail-first") && dt === parts[0])) await detail(`D-detail:${dt}`, dt, profile.limits?.detail ?? 1000);
  }
  if (want("clamp")) {
    const lim = Math.max(cap * 5, 5000);
    clamp("D-clamp-disclosure", await detail("D-clamp", big, lim), lim);
  }
  if (want("agg")) {
    const r = await s.call("lucy_query", { connectionId: conn, measures: [{ expr: `count(${idF})`, name: "n" }], dimensions: [{ field: dtF }], order_by: [{ field: dtF }] });
    const got = r.rows ? Object.fromEntries(r.rows.map((x) => [x[idx(r.headers, /(^|\.)dt$/)], Number(x[idx(r.headers, /^n$/)])])) : null;
    const ok = got && parts.every((d) => got[d] === truth[d]);
    rec("D-agg", ok ? "PASS" : "FAIL", "聚合 count by 分区", got ? JSON.stringify(got) : `error ${r.text.slice(0, 100)}`);
  }
  if (want("multi")) {
    const lim = profile.limits?.detail ?? 1000;
    const r = await s.call("lucy_query", { ...detailArgs(small2[0], lim), filters: [{ field: dtF, op: "in", value: small2 }] });
    if (!r.rows) rec("D-multi", "INFO", `两分区合查 in(...)`, `未返回行：${r.denied ?? r.text.slice(0, 90)}`);
    else {
      const di = idx(r.headers, /(^|\.)dt$/);
      const dist = {};
      r.rows.forEach((x) => (dist[x[di]] = (dist[x[di]] ?? 0) + 1));
      const partial = small2.some((d) => (dist[d] ?? 0) < Math.min(lim, truth[d]));
      rec("D-multi", r.rowCount <= lim ? (partial ? "GAP" : "PASS") : "FAIL", `两分区合查 limit ${lim}（全局上限，非每分区）`, `rows=${r.rowCount} 分布=${JSON.stringify(dist)} ${partial ? "某分区未取全且无提示" : ""}`);
    }
  }
  if (want("wide")) {
    // 全宽明细：不显式列维度，Lucy 按 grain 展开全列；响应体积超上限时整请求失败、不返回任何行
    for (const n of profile.limits?.wide ?? [5000, 10000]) {
      const r = await s.call("lucy_query", { connectionId: conn, dimensions: [], filters: eq(big), limit: n });
      const expected = Math.min(n, truth[big], cap);
      if (r.rows) rec(`D-wide:${n}`, r.rowCount === expected ? "PASS" : "FAIL", `全宽明细 ${big} limit ${n}`, `rows=${r.rowCount} expected=${expected} ${(r.text.length / 1048576).toFixed(2)}MiB ${r.ms}ms`);
      else {
        const msg = r.rpcError?.message ?? r.rawText ?? r.text.slice(0, 120);
        const guided = /(分页|cursor|游标|行数|rows|reduce|smaller)/i.test(String(msg));
        rec(`D-wide:${n}`, "GAP", `全宽明细 limit ${n} 整个请求被拒，一行不给`, `http=${r.http} code=${r.rpcError?.data?.code ?? r.rpcError?.code} 提示含可行行数/分页指引=${guided ? "是" : "否"}`);
      }
    }
  }
  if (want("explain")) {
    const lim = profile.limits?.detail ?? 1000;
    const e = await s.call("lucy_explain_query", detailArgs(parts[0], lim));
    const ex = await s.call("lucy_query", detailArgs(parts[0], lim));
    const eb = e.body ?? {};
    const consistent = !(eb.allowed === true && ex.denied);
    rec("D-explain", consistent ? "PASS" : "GAP", "explain 与 execute 一致性", `explain.allowed=${eb.allowed} wouldDeny=${eb.executionPath?.wouldDeny} detailPlanning.available=${eb.detailPlanning?.available} | execute denied=${ex.denied ?? "no"}`);
  }
  return out;
}
