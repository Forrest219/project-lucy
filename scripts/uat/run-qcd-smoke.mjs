#!/usr/bin/env node
/**
 * REQ-030-114 Lane B 接线冒烟（QCD-01 协议级先行）。
 *
 * 步骤：治理 API 发布任务 → 带能力客户端 initialize → 目录块 → 任务读取正文块
 * → 查询正文块 → 未知任务降级 → 无能力客户端不投递。
 *
 *   LUCY_UAT_PASSWORD=<pwd> node scripts/uat/run-qcd-smoke.mjs \
 *     --evidence inbox/uat-qan-2026-12-14/seed-qan-evidence.json
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (argv, name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};

async function api(baseUrl, cookiePair, method, apiPath, body) {
  const headers = body === undefined ? { cookie: cookiePair } : { "content-type": "application/json", cookie: cookiePair };
  return fetch(`${baseUrl}${apiPath}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
}

async function probeMcp(mcpUrl, token, { contextBlocks = true } = {}) {
  const capabilities = contextBlocks
    ? { experimental: { "lucy/contextBlocks": { version: 1 } } }
    : {};
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` };
  const rpc = async (body, session) => {
    const r = await fetch(mcpUrl, { method: "POST", headers: { ...headers, ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, text, session: r.headers.get("mcp-session-id") };
  };
  const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities, clientInfo: { name: "qcd-smoke", version: "0" } } });
  const session = init.session;
  await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, session);
  const call = async (id, name, args) => {
    const r = await rpc({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, session);
    let json = null;
    try { json = JSON.parse(r.text.replace(/^event: message\ndata: /, "").trim()); } catch { /* non-json */ }
    const content = json?.result?.content ?? [];
    const blocks = content.filter((c) => c.type === "text").map((c) => c.text);
    const contextBlock = blocks.map((t) => { try { return JSON.parse(t); } catch { return null; } }).find((j) => j && (j.contextTasks !== undefined || j.businessContext !== undefined)) ?? null;
    const rows = json?.result?.structuredContent?.rows ?? null;
    return { status: r.status, isError: Boolean(json?.result?.isError), rows, contextBlock, text: blocks.join("\n").slice(0, 400) };
  };
  return { init, call };
}

async function main(argv) {
  const evidenceFile = path.resolve(ROOT, arg(argv, "evidence", "inbox/uat-qan-2026-12-14/seed-qan-evidence.json"));
  if (!existsSync(evidenceFile)) { console.error("smoke requires --evidence"); return 64; }
  const seed = JSON.parse(readFileSync(evidenceFile, "utf8"));
  const ids = seed.ids;
  const tokensFile = path.join(path.dirname(evidenceFile), "tokens.json");
  if (!existsSync(tokensFile)) { console.error("smoke requires seed tokens.json"); return 64; }
  const tokens = JSON.parse(readFileSync(tokensFile, "utf8")).tokens;
  const baseUrl = arg(argv, "base-url", "http://127.0.0.1:56176").replace(/\/$/, "");
  const mcpUrl = arg(argv, "mcp-url", "http://127.0.0.1:58881/mcp");
  const adminId = arg(argv, "admin-id", "qanuat");
  const password = process.env.LUCY_UAT_PASSWORD ?? "";
  const outDir = path.resolve(ROOT, arg(argv, "out", path.dirname(evidenceFile)));
  mkdirSync(outDir, { recursive: true });

  const evidence = { day: "Lane B 接线冒烟（QCD-01 协议级先行）", date: new Date().toISOString().slice(0, 10), seedNonce: seed.nonce, marker: seed.marker, steps: [], checks: [] };
  const check = (id, ok, detail) => { evidence.checks.push({ id, ok, detail }); console.log(`[${ok ? "PASS" : "FAIL"}] ${id}`, JSON.stringify(detail).slice(0, 260)); return ok; };

  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminId, password }) });
  const cookiePair = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const call = async (method, apiPath, body) => api(baseUrl, cookiePair, method, apiPath, body);

  // 1) 治理方发布任务（brief → 语义度量 W）
  const publish = await call("POST", `/api/admin/semantic-tasks/demo-mysql/${ids.sourceA}`, {
    id: "brief",
    label: "履约晨报",
    scope: "北辰区 2026-11-09 至 15 日",
    purpose: "按履约情况判断当日复核优先级",
    objects: [{ kind: "semantic", ref: `${ids.sourceA}.effective_order_count` }]
  });
  const publishJson = await publish.json().catch(() => ({}));
  evidence.steps.push({ step: "publish", status: publish.status, version: publishJson?.data?.version ?? null });
  check("smoke.publish_task", publish.status === 200 && Boolean(publishJson?.data?.task), { status: publish.status, version: publishJson?.data?.version ?? null });

  // 2) 能力客户端 initialize
  const m = await probeMcp(mcpUrl, tokens.roleA.token, { contextBlocks: true });
  check("smoke.init_with_capability", m.init.status === 200, { status: m.init.status });

  // 3) read_source 无任务 → 目录块
  const dirRead = await m.call(10, "lucy_read_source", { connectionId: "demo-mysql", sourceName: ids.tableA });
  const dirBlock = dirRead.contextBlock;
  const dirOk = dirBlock && Array.isArray(dirBlock.contextTasks) && dirBlock.contextTasks.some((t) => t.id === "brief");
  check("smoke.read_source_directory_block", Boolean(dirOk), { hasBlock: Boolean(dirBlock), taskCount: Array.isArray(dirBlock?.contextTasks) ? dirBlock.contextTasks.length : 0 });

  // 4) read_source 带 brief → businessContext complete（含 W 正文与版本指纹）
  const taskRead = await m.call(11, "lucy_read_source", { connectionId: "demo-mysql", sourceName: ids.tableA, contextTask: "brief" });
  const bodyBlock = taskRead.contextBlock;
  const bizOk = bodyBlock && bodyBlock.businessContext && bodyBlock.businessContext.status === "complete"
    && Array.isArray(bodyBlock.businessContext.items)
    && bodyBlock.businessContext.items.some((it) => it.ref === `${ids.sourceA}.effective_order_count` && typeof it.body === "string" && it.body.includes("有效订单"));
  check("smoke.read_source_business_context", Boolean(bizOk), { hasBlock: Boolean(bodyBlock), status: bodyBlock?.businessContext?.status ?? null, refs: bodyBlock?.businessContext?.items?.map((i) => i.ref) ?? [] });

  // 5) query 带 brief → businessContext + 数据 2
  const taskQuery = await m.call(12, "lucy_query", { connectionId: "demo-mysql", sourceName: ids.tableA, measures: [`${ids.sourceA}.effective_order_count`], filters: [{ field: `${ids.tableA}.region`, op: "=", value: "北辰区" }, { field: `${ids.tableA}.order_date`, op: ">=", value: "2026-11-09" }, { field: `${ids.tableA}.order_date`, op: "<", value: "2026-11-16" }], contextTask: "brief" });
  const queryBlock = taskQuery.contextBlock;
  const queryOk = taskQuery.status === 200 && !taskQuery.isError && String(taskQuery.rows?.[0]?.[0]) === "2" && queryBlock?.businessContext?.status === "complete";
  check("smoke.query_business_context_2", Boolean(queryOk), { value: taskQuery.rows?.[0]?.[0] ?? null, status: queryBlock?.businessContext?.status ?? null });

  // 6) 未知任务 → 无正文块、无目录（读来源回退目录……unknown→目录；未知标识降级与省略一致）
  const unknownRead = await m.call(13, "lucy_read_source", { connectionId: "demo-mysql", sourceName: ids.tableA, contextTask: "nope" });
  const unknownDirOk = unknownRead.contextBlock && Array.isArray(unknownRead.contextBlock.contextTasks);
  check("smoke.unknown_task_falls_back_to_directory", Boolean(unknownDirOk), { hasBlock: Boolean(unknownRead.contextBlock) });

  // 7) 无能力客户端 + contextTask → 不投递（保留原响应）
  const plain = await probeMcp(mcpUrl, tokens.roleA.token, { contextBlocks: false });
  const plainRead = await plain.call(20, "lucy_read_source", { connectionId: "demo-mysql", sourceName: ids.tableA, contextTask: "brief" });
  check("smoke.no_capability_no_blocks", plainRead.contextBlock === null, { hasBlock: Boolean(plainRead.contextBlock) });

  // 8) 撤回任务 → 旧标识 unknown → 读来源回退目录（空目录→整块省略）
  const withdraw = await call("DELETE", `/api/admin/semantic-tasks/demo-mysql/${ids.sourceA}/brief`);
  evidence.steps.push({ step: "withdraw", status: withdraw.status });
  const afterWithdraw = await m.call(21, "lucy_read_source", { connectionId: "demo-mysql", sourceName: ids.tableA, contextTask: "brief" });
  const withdrawnOk = afterWithdraw.contextBlock === null || (Array.isArray(afterWithdraw.contextBlock?.contextTasks) && afterWithdraw.contextBlock.contextTasks.length === 0);
  check("smoke.withdrawn_task_degrades", Boolean(withdrawnOk), { hasBlock: Boolean(afterWithdraw.contextBlock) });

  const failed = evidence.checks.filter((c) => !c.ok);
  evidence.ok = failed.length === 0;
  evidence.failed = failed.map((c) => c.id);
  writeFileSync(path.join(outDir, "qcd-smoke-evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`evidence -> ${path.join(outDir, "qcd-smoke-evidence.json")} ok=${evidence.ok} failed=${evidence.failed.join(",") || "(none)"}`);
  return evidence.ok ? 0 : 1;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main(process.argv.slice(2))
    .then((code) => { process.exitCode = code; })
    .catch((err) => { console.error(err); process.exitCode = 3; });
}
