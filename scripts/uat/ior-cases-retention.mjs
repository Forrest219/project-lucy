/**
 * REQ-0219 IOR-09（保留清理 T／迁移）与 IOR-10（规模 Sc／容量 Cap）。
 * 不重写夹具逻辑：编排 ior-retention-fixture.mjs／ior-cap-fixture.mjs（只允许 IOR 隔离栈），
 * 以其逐项判定输出为证据；并行纯 MCP 问数在宿主侧独立计成交。
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { McpClient, blocked, blockedCase, caseResult, cond, fail, info, pass, safeJson, sleep, createMList } from "./ior-lib.mjs";

const WRITE = "--i-know-this-writes-container";
/** obligation-365d 种子默认每天 20 条义务调用（seed-scale-audit-rows.mjs PROFILES）；sc-verify 脚本自身默认 1，须显式对齐。 */
const OBLIGATION_CALLS_PER_DAY = Number(process.env.UAT_OBLIGATION_CALLS_PER_DAY || 20);

function runAsync(script, args, { env = process.env, timeoutMs = 3_600_000 } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [script, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      const lines = out.split("\n").filter(Boolean);
      let summary = null;
      for (let i = lines.length - 1; i >= 0; i -= 1) { const j = safeJson(lines[i]); if (j && typeof j === "object") { summary = j; break; } }
      resolve({ code: code ?? -1, summary, lines, stderr: err.slice(-1500), elapsedMs: Date.now() - t0, child });
    });
  });
}

async function step(ctx, script, command, container, extra = [], { write = false } = {}) {
  const args = [command, "--container", container, ...(write ? [WRITE] : []), ...extra];
  const r = await runAsync(path.join(ctx.repoRoot, "scripts/uat", script), args);
  const failedLines = r.lines.filter((l) => l.startsWith("FAIL")).slice(0, 8);
  const ok = r.code === 0 && r.summary?.ok !== false;
  return { r, check: ok ? pass(`${command}`, { elapsedMs: r.elapsedMs, summary: r.summary }) : fail(`${command}`, "fixture_verification_failed", { exit: r.code, failed: r.summary?.failed, failedLines, stderr: r.stderr.slice(-300) }) };
}

/** purge 期间并行纯 MCP 问数（隔离栈），返回成交统计。 */
async function parallelQueries(ctx, stopSignal, mcp = ctx.cfg.env.IOR_ISOLATED_MCP) {
  const { cfg } = ctx;
  if (!mcp) return null;
  const m = createMList();
  const client = new McpClient({ mcp, token: cfg.env.IOR_ISOLATED_TOKEN || cfg.token, m, label: "ior-par" });
  await client.init();
  let ok = 0, bad = 0;
  while (!stopSignal.done) {
    const c = await client.call("lucy_query", { connectionId: cfg.connectionId, measures: [`${cfg.ordersSource}.order_count`], dimensions: [{ field: `${cfg.ordersSource}.region` }] }, { id: ctx.rid("par") });
    if (c.status === 200 && !c.payload.isError) ok += 1; else bad += 1;
    await sleep(300);
  }
  return { ok, bad };
}

async function purgeWithParallel(ctx, container, extra, mcp) {
  const stop = { done: false };
  const par = parallelQueries(ctx, stop, mcp);
  const s = await step(ctx, "ior-retention-fixture.mjs", "purge", container, extra, { write: true });
  stop.done = true;
  return { ...s, parallel: await par };
}

/** 清理之后发一条真实新问询（begin＋查数），使「新问询序号高于原高水位」有可判对象。 */
async function newInquiryAfterPurge(ctx) {
  const { cfg } = ctx;
  const mcp = cfg.env.IOR_ISOLATED_MCP || cfg.mcp;
  const client = new McpClient({ mcp, token: cfg.env.IOR_ISOLATED_TOKEN || cfg.token, m: createMList(), label: `ior-new-${ctx.runTag}` });
  if ((await client.init()).status !== 200) return { ok: false, reason: "isolated_mcp_initialize_failed" };
  const begin = await client.call("lucy_begin_question", { question: `IOR-09 清理后新问询 ${ctx.runTag}`, intentSummary: `IOR-09 purge 后新问询 ${ctx.runTag}` }, { id: ctx.rid("new-begin") });
  const q = await client.call("lucy_query", { connectionId: cfg.connectionId, measures: [`${cfg.ordersSource}.order_count`], dimensions: [{ field: `${cfg.ordersSource}.region` }] }, { id: ctx.rid("new-query") });
  await sleep(4000); // 投影异步写入
  return { ok: !begin.payload.isError && !q.payload.isError, beginError: begin.payload.isError ? begin.payload.text.slice(0, 160) : null, queryError: q.payload.isError ? q.payload.text.slice(0, 160) : null };
}

export async function ior09(ctx) {
  const { cfg } = ctx;
  const target = cfg.isolatedContainer;
  if (!target) return blockedCase("IOR-09", "isolated_stack_absent", { hint: "UAT_IOR_ISOLATED_CONTAINER=<含 ior 的隔离栈容器>；夹具脚本拒绝 lucy-demo*" });
  const checks = [];
  for (const [cmd, extra, write] of [["t-seed", [], true]]) {
    const s = await step(ctx, "ior-retention-fixture.mjs", cmd, target, extra, { write });
    checks.push(s.check);
    if (s.check.status !== "PASS") return caseResult("IOR-09", checks);
  }
  const p = await purgeWithParallel(ctx, target, ["--until-done", "--sleep-ms", "200"]);
  checks.push(p.check);
  checks.push(p.parallel
    ? cond("parallel_pure_mcp_queries_all_succeed", p.parallel.ok > 0 && p.parallel.bad === 0, "parallel_query_failed_during_purge", p.parallel)
    : blocked("parallel_pure_mcp_queries_all_succeed", "isolated_mcp_unconfigured", { hint: "IOR_ISOLATED_MCP／IOR_ISOLATED_TOKEN" }));
  const ni = await newInquiryAfterPurge(ctx);
  checks.push(ni.ok ? pass("new_inquiry_created_after_purge", {}) : blocked("new_inquiry_created_after_purge", ni.reason ?? "new_inquiry_call_failed", ni));
  checks.push((await step(ctx, "ior-retention-fixture.mjs", "t-verify", target, ["--expect-new-inquiry"])).check);
  // 30 天规模副本迁移
  if (!cfg.migrationContainer) {
    for (const n of ["migration_batches_complete_le_10min", "migration_lock_wait_le_500ms_per_batch", "migration_interrupt_resume_ready"]) checks.push(blocked(n, "migration_replica_absent", { hint: "IOR_MIGRATION_CONTAINER（sc-seed --migration-30d 的独立隔离栈）" }));
  } else {
    const m = await purgeWithParallel(ctx, cfg.migrationContainer, ["--until-done"], cfg.env.IOR_MIGRATION_MCP || cfg.env.IOR_ISOLATED_MCP);
    checks.push(cond("migration_batches_complete_le_10min", m.r.code === 0 && m.r.elapsedMs <= 600_000, "migration_over_10min_or_failed", { elapsedMs: m.r.elapsedMs, exit: m.r.code }));
    checks.push(blocked("migration_lock_wait_le_500ms_per_batch", "lock_wait_measurement_not_exposed_by_fixture", { note: "purge 输出无逐批锁等待；需产品／夹具暴露" }));
    checks.push(blocked("migration_interrupt_resume_ready", "interrupt_resume_hook_unconfigured", { note: "中断后重启续跑需运维钩子（容器重启＋再次 purge）" }));
  }
  return caseResult("IOR-09", checks);
}

export async function ior10(ctx) {
  const { cfg } = ctx;
  const target = cfg.isolatedContainer;
  if (!target) return blockedCase("IOR-10", "isolated_stack_absent", { hint: "UAT_IOR_ISOLATED_CONTAINER" });
  const checks = [info("order", { sequence: "sc-seed → purge → sc-verify → cap-seed → cap-purge → cap-verify" })];
  const seq = [
    ["ior-retention-fixture.mjs", "sc-seed", [], true],
    ["ior-retention-fixture.mjs", "purge", ["--until-done"], true],
    ["ior-retention-fixture.mjs", "sc-verify", ["--calls-per-day", String(OBLIGATION_CALLS_PER_DAY)], false],
    ["ior-cap-fixture.mjs", "cap-seed", [], true],
    ["ior-cap-fixture.mjs", "cap-purge", [], true],
    ["ior-cap-fixture.mjs", "cap-verify", [], false]
  ];
  for (const [script, cmd, extra, write] of seq) {
    const s = await step(ctx, script, cmd, target, extra, { write });
    checks.push(s.check);
    if (s.check.status !== "PASS") break;
  }
  return caseResult("IOR-10", checks);
}

