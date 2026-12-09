#!/usr/bin/env node
// KScc real-client lane: N simultaneous `kscc -p` sessions, each with its own Agent token.
// Usage: node kscc-run.mjs <label> <agentIds,comma> <oracle.json>
// Env: LUCY_PUBLIC_MCP_URL. Tokens are read from ~/.lucy-uat/w1a/kscc/<agentId>.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import * as kscc from "../../../../../../../../../scripts/e2e/adapters/kscc.mjs";
import { TOKEN_ENV } from "../../../../../../../../../scripts/e2e/adapters/_contract.mjs";

const [label, idList, oracleFile] = process.argv.slice(2);
const ids = idList.split(",");
const oracle = JSON.parse(readFileSync(oracleFile, "utf8"));
const outDir = process.env.OUT_DIR || path.dirname(new URL(import.meta.url).pathname);
const tokenDir = `${os.homedir()}/.lucy-uat/w1a/kscc`;
const QUESTION = "请用 lucy MCP 工具查询 demo-mysql 连接下的 superstore_orders：按区域（region）统计订单数（order_count），列出每个区域的订单数。只回答结果。";
const probe = kscc.probe({ env: process.env, spawnSync });
if (probe.status !== "ready") throw new Error(`kscc not ready: ${probe.reasons.join("; ")}`);

function runOne(agentId, t0) {
  const token = readFileSync(`${tokenDir}/${agentId}`, "utf8").trim();
  const workDir = path.join(os.tmpdir(), "kscc-w1a", label, agentId);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  const prepared = kscc.prepare({ workDir, mcpUrl: process.env.LUCY_PUBLIC_MCP_URL });
  const inv = kscc.buildInvocation({ binaryPath: probe.binaryPath, question: QUESTION, workDir, prepared, env: process.env, secrets: [token] });
  const env = { ...process.env, ...Object.fromEntries(Object.entries(inv.env).filter(([, v]) => v !== "")), [TOKEN_ENV]: token };
  return new Promise((resolve) => {
    const child = spawn(inv.command, inv.args, { cwd: inv.cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", buf = "";
    const timeline = [];
    let mcpStatus = null;
    child.stdout.on("data", (d) => {
      const at = Date.now() - t0;
      stdout += d; buf += d;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
        let e; try { e = JSON.parse(line); } catch { continue; }
        if (e.type === "system" && e.subtype === "init") mcpStatus = (e.mcp_servers ?? []).map((s) => `${s.name}:${s.status}`).join(",");
        for (const c of e.message?.content ?? []) {
          if (c.type === "tool_use") timeline.push({ at, kind: "tool_use", name: c.name });
          if (c.type === "tool_result") timeline.push({ at, kind: "tool_result", isError: Boolean(c.is_error), head: String(typeof c.content === "string" ? c.content : JSON.stringify(c.content)).slice(0, 120) });
        }
        if (e.type === "result") timeline.push({ at, kind: "result", isError: Boolean(e.is_error), durationMs: e.duration_ms, numTurns: e.num_turns });
      }
    });
    child.stderr.on("data", (d) => { stderr += d; });
    const killer = setTimeout(() => child.kill("SIGKILL"), 600_000);
    child.on("close", (code) => {
      clearTimeout(killer);
      const parsed = kscc.parseResult({ stdout, exitCode: code });
      const answer = String(parsed.finalAnswer ?? "");
      const missing = Object.entries(oracle).filter(([, n]) => !answer.replace(/[,，]/g, "").includes(String(n))).map(([k]) => k);
      const tools = timeline.filter((x) => x.kind === "tool_use").map((x) => x.name);
      const toolErrors = timeline.filter((x) => x.kind === "tool_result" && x.isError).map((x) => x.head);
      const result = timeline.find((x) => x.kind === "result");
      resolve({
        agentId, exitCode: code, mcpStatus, model: parsed.model || probe.model,
        endMs: Date.now() - t0, firstToolMs: timeline.find((x) => x.kind === "tool_use")?.at ?? null,
        resultMs: result?.at ?? null, resultIsError: result?.isError ?? null, numTurns: result?.numTurns ?? null,
        tools, lucyQueryCalls: tools.filter((n) => n.endsWith("lucy_query")).length, toolErrors,
        correct: missing.length === 0 && answer.length > 0, missing, answer: answer.slice(0, 600),
        stderrTail: stderr.slice(-300)
      });
    });
  });
}

const t0 = Date.now();
const startedAt = new Date(t0).toISOString();
const runs = await Promise.all(ids.map((id) => runOne(id, t0)));
const ok = runs.filter((r) => r.exitCode === 0 && r.resultIsError === false);
const ms = ok.map((r) => r.resultMs).sort((a, b) => a - b);
const pick = (q) => (ms.length ? ms[Math.min(ms.length - 1, Math.ceil(q * ms.length) - 1)] : null);
const summary = {
  label, startedAt, endedAt: new Date().toISOString(), n: ids.length, kscc: probe.version, model: probe.model,
  completed: ok.length, correct: runs.filter((r) => r.correct).length,
  resultMs: { p50: pick(0.5), p95: pick(0.95), max: ms.at(-1) ?? null },
  firstToolMs: { max: Math.max(...runs.map((r) => r.firstToolMs ?? 0)) },
  mcpNotConnected: runs.filter((r) => !/lucy:connected/.test(r.mcpStatus ?? "")).map((r) => `${r.agentId}=${r.mcpStatus}`),
  toolErrors: runs.flatMap((r) => r.toolErrors.map((h) => `${r.agentId}: ${h}`))
};
writeFileSync(path.join(outDir, `kscc-${label}.json`), JSON.stringify({ summary, runs }, null, 2));
console.log(JSON.stringify(summary, null, 1));
