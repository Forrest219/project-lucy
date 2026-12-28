#!/usr/bin/env node
/**
 * REQ-030-113 QAN-05.3 — 同一服务进程三段独立会话（双源 → 仅A → 双源）
 * 与并行交错隔离检查（双源拒绝 → 仅A首查成功 → 双源重新消歧）。
 *
 * 用法：
 *   node scripts/uat/run-qan-053.mjs --evidence inbox/uat-qan-2026-12-25/seed-qan-evidence.json \
 *     --base-url http://127.0.0.1:56176 --mcp-url http://127.0.0.1:58881/mcp \
 *     --out inbox/uat-qan-2026-12-25
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (argv, name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : def; };

async function connect(mcpUrl, token) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` };
  const rpc = async (body, session) => {
    const r = await fetch(mcpUrl, { method: "POST", headers: { ...headers, ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, text, session: r.headers.get("mcp-session-id") };
  };
  const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "qan-053", version: "0" } } });
  const session = init.session;
  await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, session);
  let id = 10;
  const call = async (name, args) => {
    const r = await rpc({ jsonrpc: "2.0", id: id++, method: "tools/call", params: { name, arguments: args } }, session);
    let json = null;
    try { json = JSON.parse(r.text.replace(/^event: message\ndata: /, "").trim()); } catch {}
    const text = (json?.result?.content ?? []).map((c) => c.text ?? "").join("\n") || r.text;
    const rows = json?.result?.structuredContent?.rows ?? null;
    return { status: r.status, json, text, rows, isError: Boolean(json?.result?.isError), session };
  };
  return { session, call };
}

async function main(argv) {
  const evidenceFile = path.resolve(ROOT, arg(argv, "evidence", "inbox/uat-qan-2026-12-25/seed-qan-evidence.json"));
  if (!existsSync(evidenceFile)) { console.error("missing --evidence"); return 64; }
  const seed = JSON.parse(readFileSync(evidenceFile, "utf8"));
  const ids = seed.ids;
  const tokens = JSON.parse(readFileSync(path.join(path.dirname(evidenceFile), "tokens.json"), "utf8")).tokens;
  const mcpUrl = arg(argv, "mcp-url", "http://127.0.0.1:58881/mcp");
  const outDir = path.resolve(ROOT, arg(argv, "out", path.dirname(evidenceFile)));
  mkdirSync(outDir, { recursive: true });
  const marker = seed.marker || "UAT-QAN";
  const RF = (pfx, mark) => [
    { field: `${pfx}region`, op: "=", value: "北辰区" },
    { field: `${pfx}order_date`, op: ">=", value: "2026-11-09" },
    { field: `${pfx}order_date`, op: "<", value: "2026-11-16" },
    { field: `${pfx}status`, op: "!=", value: mark }
  ];
  const evidence = { suite: "UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION", case: "QAN-05.3", date: new Date().toISOString().slice(0, 10), nonce: ids.nonce, marker, checks: [], steps: [] };
  const check = (id, ok, detail) => { evidence.checks.push({ id, ok, detail }); console.log(`[${ok ? "PASS" : "FAIL"}] ${id}`, JSON.stringify(detail).slice(0, 240)); return ok; };

  // Sequential three segments, each on a new independent MCP session.
  const m1 = "QAN053-S1-" + marker;
  const m2 = "QAN053-S2-" + marker;
  const m3 = "QAN053-S3-" + marker;
  const s1 = await connect(mcpUrl, tokens.roleAB.token);
  const r1 = await s1.call("lucy_query", { connectionId: "demo-mysql", measures: ["order_count"], filters: RF("", m1) });
  check("qan053.seg1_dual_first_rejected", r1.isError && !r1.rows, { isError: r1.isError, text: r1.text.slice(0, 180) });
  check("qan053.seg1_lists_A_and_B", r1.text.includes(ids.sourceA) && r1.text.includes(ids.sourceB), { listsA: r1.text.includes(ids.sourceA), listsB: r1.text.includes(ids.sourceB) });

  const s2 = await connect(mcpUrl, tokens.roleA.token);
  const r2 = await s2.call("lucy_query", { connectionId: "demo-mysql", measures: ["order_count"], filters: RF("", m2) });
  check("qan053.seg2_onlyA_first_success_7", !r2.isError && String(r2.rows?.[0]?.[0]) === "7", { value: r2.rows?.[0]?.[0] ?? null, text: r2.text.slice(0, 160) });
  check("qan053.seg2_no_prior_candidate_or_marker", !r2.text.includes(m1) && !r2.text.includes(ids.sourceB) && !r2.text.includes(ids.tableB), { leakS1: r2.text.includes(m1), leakB: r2.text.includes(ids.sourceB) || r2.text.includes(ids.tableB) });

  const s3 = await connect(mcpUrl, tokens.roleAB.token);
  const r3 = await s3.call("lucy_query", { connectionId: "demo-mysql", measures: ["order_count"], filters: RF("", m3) });
  check("qan053.seg3_dual_reambiguated", r3.isError && !r3.rows && r3.text.includes(ids.sourceA) && r3.text.includes(ids.sourceB), { isError: r3.isError, listsA: r3.text.includes(ids.sourceA), listsB: r3.text.includes(ids.sourceB), text: r3.text.slice(0, 160) });
  check("qan053.seg3_no_stale_A_only_or_prior_marker", !r3.text.includes(m1) && !r3.text.includes(m2), { leakS1: r3.text.includes(m1), leakS2: r3.text.includes(m2) });

  // Parallel interleaved: three independent sessions, simultaneous requests.
  const p1 = "QAN053-P1-" + marker;
  const p2 = "QAN053-P2-" + marker;
  const p3 = "QAN053-P3-" + marker;
  const [c1, c2, c3] = await Promise.all([
    connect(mcpUrl, tokens.roleAB.token),
    connect(mcpUrl, tokens.roleA.token),
    connect(mcpUrl, tokens.roleAB.token)
  ]);
  const [q1, q2, q3] = await Promise.all([
    c1.call("lucy_query", { connectionId: "demo-mysql", measures: ["order_count"], filters: RF("", p1) }),
    c2.call("lucy_query", { connectionId: "demo-mysql", measures: ["order_count"], filters: RF("", p2) }),
    c3.call("lucy_query", { connectionId: "demo-mysql", measures: ["order_count"], filters: RF("", p3) })
  ]);
  check("qan053.parallel_dual_rejected_onlyA_7_dual_rejected",
    q1.isError && !q1.rows && !q2.isError && String(q2.rows?.[0]?.[0]) === "7" && q3.isError && !q3.rows,
    { p1: { isError: q1.isError, value: q1.rows?.[0]?.[0] ?? null }, p2: { isError: q2.isError, value: q2.rows?.[0]?.[0] ?? null }, p3: { isError: q3.isError, value: q3.rows?.[0]?.[0] ?? null } });
  check("qan053.parallel_no_cross_marker_leak",
    !q2.text.includes(p1) && !q2.text.includes(ids.sourceB) && !q3.text.includes(p1) && !q3.text.includes(p2),
    { p2LeakP1: q2.text.includes(p1), p2LeakB: q2.text.includes(ids.sourceB), p3LeakP1: q3.text.includes(p1), p3LeakP2: q3.text.includes(p2) });

  evidence.markers = { seq: [m1, m2, m3], parallel: [p1, p2, p3] };
  evidence.steps = [
    { step: "seq_seg1", session: s1.session, isError: r1.isError, text: r1.text.slice(0, 800) },
    { step: "seq_seg2", session: s2.session, isError: r2.isError, rows: r2.rows, text: r2.text.slice(0, 800) },
    { step: "seq_seg3", session: s3.session, isError: r3.isError, text: r3.text.slice(0, 800) },
    { step: "parallel", sessions: [c1.session, c2.session, c3.session], p1: q1.text.slice(0, 300), p2: q2.text.slice(0, 300), p3: q3.text.slice(0, 300) }
  ];
  const failed = evidence.checks.filter((c) => !c.ok);
  evidence.ok = failed.length === 0;
  evidence.failed = failed.map((c) => c.id);
  writeFileSync(path.join(outDir, "qan05-3-evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`evidence -> ${path.join(outDir, "qan05-3-evidence.json")} ok=${evidence.ok} failed=${evidence.failed.join(",") || "(none)"}`);
  return evidence.ok ? 0 : 1;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }).catch((e) => { console.error(e); process.exitCode = 3; });
