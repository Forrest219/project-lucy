#!/usr/bin/env node
// BRR-06 真实智能体问询（隔离栈；测试工具，不属于产品运行代码）。复用 REQ-0223 的 ksxc 适配器与事件流解析。
//   node agent-run.mjs --arm a --mcp http://127.0.0.1:57981/mcp --token-file <0600 文件> --out <dir> [--repeats 3] [--only D1,F1]
import { readFileSync, writeFileSync, mkdirSync, appendFileSync, copyFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../../../..");
const { loadAdapter, probeAdapter, runAgent } = await import(path.join(root, "scripts/e2e/qa-regression/lib/agent.mjs"));
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const arm = opt("arm", "a"), mcp = opt("mcp"), out = opt("out", "."), repeats = Number(opt("repeats", "3"));
const only = opt("only", "") ? opt("only").split(",") : null;
const token = readFileSync(opt("token-file"), "utf8").trim().split("=").slice(1).join("=");
const qs = JSON.parse(readFileSync(path.join(here, "agent-questions.json"), "utf8")).questions.filter((q) => !only || only.includes(q.id));
const base = await loadAdapter("ksxc");
// REQ-0223 的 ksxc 适配器写的是 CODEX_HOME；ksxc 1.9.1 实际读 KSXC_HOME（并要求公司配置 config.json），
// 否则会回落到操作者的全局 ~/.ksxc（含其他 MCP 服务器）。此处本地覆盖 prepare，不改共享适配器。
const TOOLS = ["wiki_search", "wiki_read", "lucy_catalog", "lucy_read_source", "lucy_query", "lucy_explain_query", "lucy_freshness", "lucy_begin_question", "lucy_continue_question", "connection_list", "lucy_skill_search", "lucy_skill_read"];
const adapter = {
  ...base,
  prepare({ workDir, mcpUrl }) {
    const home = path.join(workDir, "ksxc-home");
    mkdirSync(home, { recursive: true, mode: 0o700 });
    for (const f of ["auth.json", "config.json"]) copyFileSync(path.join(os.homedir(), ".ksxc", f), path.join(home, f));
    const toml = ["[mcp_servers.lucy]", `url = ${JSON.stringify(mcpUrl)}`, 'bearer_token_env_var = "LUCY_E2E_TOKEN"', "startup_timeout_sec = 30", "tool_timeout_sec = 120", "",
      ...TOOLS.flatMap((t) => [`[mcp_servers.lucy.tools.${t}]`, 'approval_mode = "approve"', ""])].join("\n");
    writeFileSync(path.join(home, "config.toml"), toml, { mode: 0o600 });
    return { env: { KSXC_HOME: home, CODEX_HOME: home }, files: [], lastMessageFile: path.join(workDir, "ksxc-last-message.txt") };
  }
};
const probe = probeAdapter(adapter);
if (probe.status !== "ready") { console.error("ksxc BLOCKED", probe.reasons); process.exit(2); }
mkdirSync(out, { recursive: true });
const log = path.join(out, `transcripts-${arm}.jsonl`);
const judge = (q, answer) => q.all.map((alts) => alts.some((p) => new RegExp(p, "i").test(answer)));
const REJ = new Set(["denied", "size_limit", "upstream"]);
for (let rep = 1; rep <= repeats; rep++) {
  for (const q of qs) {
    const r = await runAgent({ adapter, binaryPath: probe.binaryPath, token, question: q.text, mcpUrl: mcp, timeoutMs: 300_000, rawDir: path.join(out, "raw"), tag: `${arm}-${q.id}-${rep}` });
    const groups = judge(q, r.finalAnswer ?? "");
    const row = { arm, id: q.id, kind: q.kind, rep, pass: r.ok && groups.every(Boolean), groups, ok: r.ok, wallMs: r.wallMs, model: r.model,
      calls: r.steps.length, wikiSearch: r.steps.filter((s) => s.tool === "wiki_search").length, wikiRead: r.steps.filter((s) => s.tool === "wiki_read").length,
      rejected: r.steps.filter((s) => REJ.has(s.cls)).length,
      steps: r.steps.map((s) => ({ tool: s.tool, cls: s.cls, code: s.code, q: s.args?.query ?? null, text: s.text.slice(0, 160) })),
      answer: (r.finalAnswer ?? "").slice(0, 1500) };
    appendFileSync(log, JSON.stringify(row) + "\n");
    console.log(`${arm} ${q.id}#${rep} pass=${row.pass} calls=${row.calls} wiki=${row.wikiSearch}/${row.wikiRead} rej=${row.rejected} ${Math.round(row.wallMs / 1000)}s`);
  }
}
