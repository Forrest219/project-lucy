#!/usr/bin/env node
/**
 * REQ-030-113 QAN-08 — 兼容与性能（mip local 局部对照）。
 * 覆盖：旧客户端显式请求形状一致；显式 / 单源推断 / 多源拒绝 / 示例重放
 * 各 3 轮耗时、下游调用次数（audit attempts）、行集与错误类别。
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (argv, name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : def; };

async function connect(mcpUrl, token, capabilities = {}) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` };
  const rpc = async (body, session) => {
    const r = await fetch(mcpUrl, { method: "POST", headers: { ...headers, ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, text, session: r.headers.get("mcp-session-id") };
  };
  const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities, clientInfo: { name: "qan-08", version: "0" } } });
  const session = init.session;
  await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, session);
  let id = 10;
  const call = async (name, args) => {
    const t0 = performance.now();
    const r = await rpc({ jsonrpc: "2.0", id: id++, method: "tools/call", params: { name, arguments: args } }, session);
    const wallMs = Math.round(performance.now() - t0);
    let json = null; try { json = JSON.parse(r.text.replace(/^event: message\ndata: /, "").trim()); } catch {}
    const text = (json?.result?.content ?? []).map((c) => c.text ?? "").join("\n") || r.text;
    const rows = json?.result?.structuredContent?.rows ?? null;
    return { status: r.status, json, text, rows, wallMs, isError: Boolean(json?.result?.isError) };
  };
  return { session, call };
}

function auditQuery(container, sinceId) {
  const js = `const D=require('/app/webui/node_modules/better-sqlite3');const db=new D('/data/lucy/.ktx-ui/audit.sqlite',{readonly:true});const r=db.prepare("SELECT id,ts,user_id,tool,outcome,duration_ms,attempts,response_row_count,response_bytes,error_category,decision_reason,args_summary FROM access_log WHERE id>? AND tool='lucy_query' ORDER BY id DESC LIMIT 1").get(${Number(sinceId)});console.log(JSON.stringify(r||null));`;
  const out = execFileSync("docker", ["exec", container, "node", "-e", js], { encoding: "utf8", timeout: 15000 }).trim();
  const row = JSON.parse(out || "null");
  if (!row) return null;
  let attempts = [];
  try { attempts = JSON.parse(row.attempts || "[]"); } catch {}
  const downstream = Array.isArray(attempts) ? attempts.filter((a) => a && (a.result === "sent" || a.target === "KTX")).length : 0;
  return { ...row, downstream, attemptCount: Array.isArray(attempts) ? attempts.length : null };
}
function maxAuditId(container) {
  const js = `const D=require('/app/webui/node_modules/better-sqlite3');const db=new D('/data/lucy/.ktx-ui/audit.sqlite',{readonly:true});console.log(db.prepare('SELECT COALESCE(MAX(id),0) m FROM access_log').get().m)`;
  return Number(execFileSync("docker", ["exec", container, "node", "-e", js], { encoding: "utf8" }).trim());
}
function parseRepairJson(text, sourceName) {
  const out = [];
  let depth = 0, start = -1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "{") { if (depth === 0) start = i; depth += 1; }
    else if (ch === "}" && depth > 0) { depth -= 1; if (depth === 0 && start >= 0) { try { const o = JSON.parse(text.slice(start, i + 1)); if (o && typeof o === "object" && "measures" in o) out.push(o); } catch {} start = -1; } }
  }
  return out.find((o) => JSON.stringify(o).includes(sourceName)) ?? out[0] ?? null;
}

async function main(argv) {
  const evidenceFile = path.resolve(ROOT, arg(argv, "evidence", "inbox/uat-qan-2026-12-25/seed-qan-evidence.json"));
  if (!existsSync(evidenceFile)) { console.error("missing --evidence"); return 64; }
  const seed = JSON.parse(readFileSync(evidenceFile, "utf8"));
  const ids = seed.ids;
  const tokens = JSON.parse(readFileSync(path.join(path.dirname(evidenceFile), "tokens.json"), "utf8")).tokens;
  const mcpUrl = arg(argv, "mcp-url", "http://127.0.0.1:58881/mcp");
  const lucyContainer = arg(argv, "lucy-container", "lucy-qan-uat-lucy-1");
  const outDir = path.resolve(ROOT, arg(argv, "out", path.dirname(evidenceFile)));
  mkdirSync(outDir, { recursive: true });
  const nameA = ids.sourceA, nameB = ids.sourceB;
  const RF = (pfx) => [
    { field: `${pfx}region`, op: "=", value: "北辰区" },
    { field: `${pfx}order_date`, op: ">=", value: "2026-11-09" },
    { field: `${pfx}order_date`, op: "<", value: "2026-11-16" }
  ];
  const explicitArgs = { connectionId: "demo-mysql", sourceName: nameA, measures: [`count(distinct ${nameA}.order_id)`], filters: RF(`${nameA}.`) };
  const inferredArgs = { connectionId: "demo-mysql", measures: ["order_count"], filters: RF("") };
  const denyArgs = { connectionId: "demo-mysql", measures: ["order_count"], filters: RF("") };

  const evidence = { suite: "UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION", case: "QAN-08", date: new Date().toISOString().slice(0, 10), nonce: ids.nonce, marker: seed.marker, rounds: 3, checks: [], samples: {} };
  const check = (id, ok, detail) => { evidence.checks.push({ id, ok, detail }); console.log(`[${ok ? "PASS" : "FAIL"}] ${id}`, JSON.stringify(detail).slice(0, 260)); return ok; };
  const sampleRounds = async (key, token, args, { capabilities = {} } = {}) => {
    const arr = [];
    for (let i = 0; i < 3; i += 1) {
      const before = maxAuditId(lucyContainer);
      const c = await connect(mcpUrl, token, capabilities);
      const r = await c.call("lucy_query", args);
      const audit = auditQuery(lucyContainer, before);
      arr.push({ round: i + 1, wallMs: r.wallMs, isError: r.isError, rows: r.rows, audit: audit ? { duration_ms: audit.duration_ms, downstream: audit.downstream, attemptCount: audit.attemptCount, outcome: audit.outcome, error_category: audit.error_category } : null, args });
      await new Promise((res) => setTimeout(res, 150));
    }
    evidence.samples[key] = arr;
    return arr;
  };

  // 08 legacy/new explicit response shape (same request; old client has no capabilities)
  {
    const before = maxAuditId(lucyContainer);
    const legacy = await connect(mcpUrl, tokens.roleA.token, {});
    const lr = await legacy.call("lucy_query", explicitArgs);
    const lAudit = auditQuery(lucyContainer, before);
    const before2 = maxAuditId(lucyContainer);
    const modern = await connect(mcpUrl, tokens.roleA.token, { experimental: { "lucy/contextBlocks": { version: 1 } } });
    const mr = await modern.call("lucy_query", explicitArgs);
    const mAudit = auditQuery(lucyContainer, before2);
    const legacyShape = lr.json?.result?.structuredContent ?? null;
    const modernShape = mr.json?.result?.structuredContent ?? null;
    const sameRows = JSON.stringify(legacyShape?.rows ?? null) === JSON.stringify(modernShape?.rows ?? null);
    const sameColumns = JSON.stringify(legacyShape?.columns ?? legacyShape?.headers ?? null) === JSON.stringify(modernShape?.columns ?? modernShape?.headers ?? null);
    const sameKeys = JSON.stringify(Object.keys(legacyShape ?? {}).sort()) === JSON.stringify(Object.keys(modernShape ?? {}).sort());
    check("qan08.old_client_explicit_shape_same", !lr.isError && !mr.isError && sameRows && sameColumns && sameKeys,
      { rows: lr.rows, sameRows, sameColumns, sameKeys, legacyMs: lr.wallMs, modernMs: mr.wallMs, legacyDownstream: lAudit?.downstream, modernDownstream: mAudit?.downstream });
  }

  // explicit / inferred / denial / replay, 3 rounds each
  const exp = await sampleRounds("explicit", tokens.roleA.token, explicitArgs);
  check("qan08.explicit_3x_value7_one_downstream", exp.every((s) => !s.isError && String(s.rows?.[0]?.[0]) === "7" && s.audit?.downstream === 1),
    exp.map((s) => ({ wallMs: s.wallMs, rows: s.rows, downstream: s.audit?.downstream })));

  const inf = await sampleRounds("inferred", tokens.roleA.token, inferredArgs);
  check("qan08.inferred_3x_value7_one_downstream", inf.every((s) => !s.isError && String(s.rows?.[0]?.[0]) === "7" && s.audit?.downstream === 1),
    inf.map((s) => ({ wallMs: s.wallMs, rows: s.rows, downstream: s.audit?.downstream })));

  // denial + replay (replay from first denial reply in a separate session)
  const den = await sampleRounds("denial", tokens.roleAB.token, denyArgs);
  check("qan08.denial_3x_error_zero_downstream", den.every((s) => s.isError && s.audit?.downstream === 0),
    den.map((s) => ({ wallMs: s.wallMs, isError: s.isError, downstream: s.audit?.downstream })));

  let repairArgs = null;
  for (let i = 0; i < 3 && !repairArgs; i += 1) {
    const c = await connect(mcpUrl, tokens.roleAB.token);
    const r = await c.call("lucy_query", denyArgs);
    repairArgs = parseRepairJson(r.text, nameA);
  }
  const rep = repairArgs ? await sampleRounds("replay", tokens.roleAB.token, repairArgs) : [];
  check("qan08.replay_3x_value7_one_downstream", rep.length === 3 && rep.every((s) => !s.isError && String(s.rows?.[0]?.[0]) === "7" && s.audit?.downstream === 1),
    rep.map((s) => ({ wallMs: s.wallMs, rows: s.rows, downstream: s.audit?.downstream })));

  // Error class + row-domain/pagination shape on explicit request (stable fields)
  evidence.compat = { explicitSourceCount: evidence.samples.explicit?.[0]?.rows?.[0]?.[0] ?? null };
  const failed = evidence.checks.filter((c) => !c.ok);
  evidence.ok = failed.length === 0;
  evidence.failed = failed.map((c) => c.id);
  writeFileSync(path.join(outDir, "qan08-evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`evidence -> ${path.join(outDir, "qan08-evidence.json")} ok=${evidence.ok} failed=${evidence.failed.join(",") || "(none)"}`);
  return evidence.ok ? 0 : 1;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }).catch((e) => { console.error(e); process.exitCode = 3; });
