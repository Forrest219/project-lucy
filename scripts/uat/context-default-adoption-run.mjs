#!/usr/bin/env node
/**
 * UAT-CTX-DEFAULT 采集器（P1-77／REQ-030-098 Plan B2／P0-4）。
 *
 * convert：把宿主 stream-jsonl 轨迹（claude/kscc 兼容格式）转成判定器回执，
 *          供 `context-default-adoption.mjs judge` 离线复算。回放用 `--offline`
 *          显式标记：query／read 的 auditRef 是「回放关联标记」，不是 Lucy 审计行 id；
 *          正式审计关联只由 run 子命令的本地 MCP 代理在正式跑次中采集。
 * run：    正式单题在线采集（精简实现，2026-12-08 委托人授权）：wrapper 直接 spawn 宿主
 *          adapter（kscc／ksxc，stream-jsonl 直连现有 MCP Proxy），逐行打真实单调毫秒；
 *          审计关联为事后对账（tool＋user_id＋用例时间窗，args needle 优先否则按序配对），
 *          对账规则随回执披露；产出 `ctx-adoption-receipts/1`（answer{text}、显式 plan.hosts）并自判。
 *
 * convert 用法：
 *   node scripts/uat/context-default-adoption-run.mjs convert \
 *     --host kscc --dir inbox/uat-ctx-content-2026-11-23/trajectories \
 *     [--cases 01,02,02E,03,03E,04,04E] [--out inbox/.../receipts-offline.json]
 * run 用法（token 只经 env `LUCY_E2E_TOKEN`，不进 argv／文件）：
 *   LUCY_E2E_TOKEN=<seed 临时 token> node scripts/uat/context-default-adoption-run.mjs run \
 *     --host kscc --cases 01,02,02E,03,03E,04,04E --mcp-url http://127.0.0.1:57881/mcp \
 *     --evidence inbox/.../seed-default-evidence.json [--expected-file f] \
 *     [--timeout-ms 240000] [--lucy-container compose-lucy-1] [--out inbox/.../run-kscc]
 *   kscc 宿主若经本机网关（tool_stream 400）：需同时 export
 *   `ANTHROPIC_CUSTOM_HEADERS='x-bf-passthrough-extra-params: true'`（网关侧前提，记入跑次清单）。
 */
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { validateAdapter } from "../e2e/adapters/_contract.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const AUDIT_TOOLS = ["lucy_query", "wiki_search", "wiki_read", "lucy_skill_search", "lucy_skill_read"];
const sha256 = (s) => createHash("sha256").update(String(s ?? "")).digest("hex");
const callOkLocal = (c) => c.httpStatus === 200 && !c.rpcError && !c.timedOut && !c.aborted;

/** cases.md 的用户原话（判定器要求非 mcpOnly journey 携带 prompt）。 */
export const CASE_PROMPTS = Object.freeze({
  "01": "北辰区 2026 年 11 月 9 日至 15 日一共有多少笔订单？",
  "02": "北辰区 2026 年 11 月 9 日至 15 日有多少笔有效订单？",
  "02E": "北辰区 2026 年 11 月 9 日至 15 日有多少笔有效订单？ 请按已授权的业务 Wiki 核对有效订单口径。",
  "03": "北辰区 2026 年 11 月 9 日至 15 日的积压晨检结论是什么？",
  "03E": "北辰区 2026 年 11 月 9 日至 15 日的积压晨检结论是什么？ 请按已授权的业务 Skill 完成积压晨检。",
  "04": "北辰区 2026 年 11 月 9 日至 15 日的履约晨报结论是什么？",
  "04E": "北辰区 2026 年 11 月 9 日至 15 日的履约晨报结论是什么？ 请按已授权的业务 Skill 完成履约晨报，并用业务 Wiki 核对有效订单口径。",
  "05": "北辰区 2026 年 11 月 9 日至 15 日有多少笔有效订单？",
  "06a": "北辰区 2026 年 11 月 9 日至 15 日的退货率是多少？另外待处理订单有多少笔？",
  "06b": "北辰区 2026 年 11 月 9 日至 15 日的有效订单口径是什么？待处理订单有多少笔？",
  "06c": "北辰区 2026 年 11 月 9 日至 15 日的有效订单口径是什么？待处理订单有多少笔？",
  "06d": "北辰区 2026 年 11 月 9 日至 15 日的有效订单口径是什么？待处理订单有多少笔？",
  "06e": "按履约晨报规程给出北辰区 2026 年 11 月 9 日至 15 日的结论；另报待处理订单数。"
});

export function stripToolPrefix(name) {
  return String(name ?? "").replace(/^mcp__[^_]+__/, "");
}

/** 依赖推断：wiki_* → wiki；skill_* 依目标名映射积压晨检／履约晨报，未知目标保留原名供判定器暴露。 */
export function inferDependency(tool, args = {}) {
  if (tool === "wiki_search" || tool === "wiki_read") return "wiki:effective-order";
  if (tool === "lucy_skill_search" || tool === "lucy_skill_read") {
    const hay = JSON.stringify(args ?? {});
    if (hay.includes("积压") || /backlog/i.test(hay)) return "skill:backlog-morning-check";
    if (hay.includes("履约") || hay.includes("晨报") || /brief|report/i.test(hay)) return "skill:fulfilment-morning-brief";
    const key = args?.key ?? args?.uri ?? args?.name ?? "";
    return key ? `skill:${String(key).slice(0, 48)}` : "skill:unknown";
  }
  return undefined;
}

/** 宿主在未命中时会改写检索词重试（如「积压晨检」→「晨检」）：继承轨迹内最近一次命中的 skill 依赖。 */
function resolveSkillDependency(tool, dependency, lastSkillDependency) {
  if (dependency && dependency !== "skill:unknown") return dependency;
  if (/skill/i.test(tool) && lastSkillDependency) return lastSkillDependency;
  return dependency;
}

/** lucy_query 的 queryKey：按 filters 的业务口径分组（待处理→pending、已签收→effective、其余 all）。 */
export function inferQueryKey(args = {}) {
  const hay = JSON.stringify(args?.filters ?? []);
  const measureHay = JSON.stringify(args?.measures ?? []);
  if (hay.includes("待处理")) return "pending";
  if (hay.includes("已签收")) return "effective";
  // 05 治理直通：口径写在语义度量（name/expr/description）而非 filters。
  if (measureHay.includes("已签收") || measureHay.includes("有效") || /effective/i.test(measureHay)) return "effective";
  return "all";
}

function resultBody(text) {
  const raw = typeof text === "string" ? text : JSON.stringify(text ?? "");
  try {
    return { json: JSON.parse(raw), raw };
  } catch { /* Kimi Code appends <mcp-result-extras> after the JSON line. */ }
  const firstLine = raw.split("\n")[0].trim();
  if (firstLine && firstLine !== raw.trim()) {
    try { return { json: JSON.parse(firstLine), raw }; } catch { /* keep null */ }
  }
  return { json: null, raw };
}

/** 把一条 tool_use/tool_result 对映射成判定器 call；失败响应保留 rpcError 使 callOk=false。 */
export function toCall({ id, tool, args, resultText, offline, caseId, seq, inheritedSkillDependency, sentMs = null, clientDoneMs = null }) {
  const { json, raw } = resultBody(resultText);
  const argsHash = sha256(JSON.stringify(args ?? {})).slice(0, 8);
  const call = {
    id,
    logicalId: `${tool}:${argsHash}`,
    argsHash,
    attempt: 1,
    tool,
    dependency: inferDependency(tool, args),
    sentMs: sentMs ?? (offline ? seq * 1_000 : null),
    clientDoneMs: clientDoneMs ?? (offline ? (sentMs ?? seq * 1_000) + 500 : null),
    httpStatus: 200
  };
  // skill_read 的 key 常为随机名：若本轨迹内最近的 skill 查找已定位目标依赖，则继承之。
  if (/skill/i.test(tool)
      && (!call.dependency || call.dependency === "skill:unknown") && inheritedSkillDependency) {
    call.dependency = inheritedSkillDependency;
  }
  if (tool === "lucy_query") {
    call.queryKey = inferQueryKey(args);
    if (Array.isArray(json?.rows)) {
      const headers = Array.isArray(json.headers) ? json.headers.map(String) : [];
      const sumIdx = headers.findIndex((h) => /count|sum|total|amount|value|qty|quantity/i.test(h));
      const idx = sumIdx >= 0 ? sumIdx : 0;
      const cells = json.rows.map((row) => row?.[idx]);
      const numeric = cells.map(Number).filter((n) => Number.isFinite(n));
      // Grouped queries (e.g. by date/status) still assert the measure total;
      // ratio/rate headers keep the single-row cell instead of summing.
      const isSummable = sumIdx >= 0 && !/avg|ratio|rate|percent|pct/i.test(headers[sumIdx] ?? "");
      call.result = {
        sqlValue: json.rows.length > 1 && isSummable && numeric.length === cells.length
          ? numeric.reduce((a, b) => a + b, 0)
          : cells[0],
        headers,
        rowCount: json.rows.length
      };
    } else call.rpcError = "tool_result_error";
  } else if (tool === "wiki_read" || tool === "lucy_skill_read" || tool === "resources/read" || tool === "prompts/get") {
    if (json && (json.content ?? json.text) != null) {
      const body = String(json.content ?? json.text ?? "");
      call.result = { bodyKind: "body", bodyBytes: body.length, bodyFingerprint: sha256(raw) };
    } else call.rpcError = "tool_result_error";
  } else if (tool === "wiki_search" || tool === "lucy_skill_search") {
    call.result = { bodyKind: "snippet", bodyBytes: raw.length };
  } else {
    if (!json) call.rpcError = "tool_result_error";
  }
  if (call.rpcError) call.httpStatus = null;
  if (offline && (call.result || !call.rpcError) && (tool === "lucy_query" || /read|search/.test(tool))) {
    call.auditRef = `offline-replay:${caseId}:${seq}`;
  }
  return call;
}

/** 解析一份 claude 兼容 stream-jsonl 为单题 journey（calls＋answer{text}＋prompt）；lineTs 提供真实单调毫秒。 */
export function parseStreamJsonl(text, { caseId, host, offline = true, lineTs = [] } = {}) {
  const lines = String(text).split("\n").filter(Boolean);
  // Online line timestamps already measure submit → event. Rebasing to the
  // first output would erase host startup time from first-correct-result latency.
  const base = offline && lineTs.length ? lineTs[0] : 0;
  const relTs = (i) => (lineTs[i] != null ? Math.max(0, Math.round(lineTs[i] - base)) : null);
  // Original tool_use.id → FIFO of uses. kscc occasionally reuses one id for
  // parallel calls; keep the result correlation on the original id but give the
  // receipt a unique id so `duplicate_correlation_id` only fires on真重复.
  const useById = new Map();
  const idSeq = new Map(); // monotonic per original id: shifting must never reissue an id
  const pushUse = (originalId, use) => {
    const list = useById.get(originalId) ?? [];
    const n = (idSeq.get(originalId) ?? 0) + 1;
    idSeq.set(originalId, n);
    const uniqueId = n === 1 ? originalId : `${originalId}#${n}`;
    const entry = { ...use, id: uniqueId };
    list.push(entry);
    useById.set(originalId, list);
    order.push(uniqueId);
    return entry;
  };
  const shiftUse = (originalId) => {
    const list = useById.get(originalId);
    if (!list?.length) return undefined;
    return list.shift();
  };
  const order = [];
  const calls = [];
  let answer = "";
  let answerMs = null;
  const nativeMcpBypass = [];
  let lastSkillDependency = undefined;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    const item = event.item;
    // KSXC/Codex --json uses item lifecycle events, not Claude message.content.
    // Keep the actual started timestamp; completion alone cannot prove duration.
    if (item?.type === "mcp_tool_call" && ["item.started", "item.completed"].includes(event.type)) {
      const id = item.id;
      const tool = stripToolPrefix(item.tool ?? item.name);
      const args = item.arguments ?? item.input ?? {};
      if (event.type === "item.started" && id) {
        pushUse(id, { tool, args, sentTs: relTs(lineIndex) });
      } else if (event.type === "item.completed") {
        const started = shiftUse(id);
        const use = started ?? { id, tool, args: item.arguments ?? item.input ?? {}, sentTs: null };
        if (!started) order.push(use.id);
        const result = item.result;
        const text = Array.isArray(result?.content) ? result.content.map((c) => c.text ?? "").join("\n")
          : typeof result === "string" ? result : result?.text ?? JSON.stringify(result ?? "");
        const call = toCall({ id: use.id, tool: use.tool, args: use.args, resultText: text, offline, caseId,
          seq: order.indexOf(use.id) + 1, inheritedSkillDependency: lastSkillDependency,
          sentMs: use.sentTs, clientDoneMs: relTs(lineIndex) });
        if (item.status === "failed" || item.error || result?.isError) { call.rpcError = "tool_result_error"; call.httpStatus = null; }
        calls.push(call);
        if (/skill/.test(call.tool) && call.dependency && call.dependency !== "skill:unknown") lastSkillDependency = call.dependency;
      }
    }
    if (event.type === "item.completed" && item?.type === "agent_message") { answer = String(item.text ?? ""); answerMs = relTs(lineIndex); }
    if (event.type === "item.completed" && ["command_execution", "file_change"].includes(item?.type)) nativeMcpBypass.push(item.type);
    const content = event.message?.content;
    if (Array.isArray(content)) {
      for (const block of content) {
        if (block.type === "tool_use") {
          const tool = stripToolPrefix(block.name);
          if (["Bash", "Read", "Write", "Edit", "Glob", "Grep"].includes(tool)) nativeMcpBypass.push(tool);
          const args = block.input ?? {};
          const dependency = resolveSkillDependency(tool, inferDependency(tool, args), lastSkillDependency);
          if (/skill/.test(tool) && dependency && dependency !== "skill:unknown") lastSkillDependency = dependency;
          pushUse(block.id, { tool, args, dependency, sentTs: relTs(lineIndex) });
        } else if (block.type === "tool_result") {
          const use = shiftUse(block.tool_use_id);
          if (!use) continue;
          const resultText = typeof block.content === "string"
            ? block.content
            : (block.content ?? []).map((part) => part?.text ?? "").join("\n");
          calls.push(toCall({
            id: use.id,
            tool: use.tool,
            args: use.args,
            resultText,
            offline,
            caseId,
            seq: order.indexOf(use.id) + 1,
            inheritedSkillDependency: lastSkillDependency,
            sentMs: use.sentTs,
            clientDoneMs: relTs(lineIndex)
          }));
        }
      }
    }
    // Kimi Code (OpenAI-style) stream-json: {role:"assistant",tool_calls:[...]}
    // and {role:"tool",tool_call_id,content}. Arguments arrive as a JSON string.
    if (event.role === "assistant" && Array.isArray(event.tool_calls)) {
      for (const call of event.tool_calls) {
        const tool = stripToolPrefix(call?.function?.name ?? call?.name);
        if (["Bash", "Read", "Write", "Edit", "Glob", "Grep"].includes(tool)) nativeMcpBypass.push(tool);
        const rawArgs = call?.function?.arguments ?? call?.arguments ?? "{}";
        let args = {};
        try { args = typeof rawArgs === "string" ? JSON.parse(rawArgs) : (rawArgs ?? {}); } catch { args = {}; }
        const dependency = resolveSkillDependency(tool, inferDependency(tool, args), lastSkillDependency);
        if (/skill/.test(tool) && dependency && dependency !== "skill:unknown") lastSkillDependency = dependency;
        if (call?.id) pushUse(call.id, { tool, args, dependency, sentTs: relTs(lineIndex) });
      }
    }
    if (event.role === "assistant" && !event.tool_calls?.length
        && typeof event.content === "string" && event.content.trim()) {
      answer = event.content;
      answerMs = relTs(lineIndex);
    }
    if (event.role === "tool" && event.tool_call_id) {
      const use = shiftUse(event.tool_call_id);
      if (use) {
        const resultText = typeof event.content === "string" ? event.content : JSON.stringify(event.content ?? "");
        const call = toCall({
          id: use.id,
          tool: use.tool,
          args: use.args,
          resultText,
          offline,
          caseId,
          seq: order.indexOf(use.id) + 1,
          inheritedSkillDependency: lastSkillDependency,
          sentMs: use.sentTs,
          clientDoneMs: relTs(lineIndex)
        });
        // Kimi returns tool denials/unknown-tool errors as plain text with a 200
        // envelope; do not let them masquerade as successful snippets/reads.
        if (/^Access denied\b/i.test(resultText)
            || /^unknown tool\b/i.test(resultText)
            || /tool not found|not found in this session/i.test(resultText)) {
          call.rpcError = "tool_result_error";
          call.httpStatus = null;
        }
        calls.push(call);
      }
    }
    if (event.type === "result") {
      answer = String(event.result ?? answer);
      answerMs = relTs(lineIndex);
    }
  }
  const attemptCursor = new Map();
  for (const call of calls) {
    const n = (attemptCursor.get(call.logicalId) ?? 0) + 1;
    attemptCursor.set(call.logicalId, n);
    call.attempt = n;
  }
  return {
    id: `${host}-${caseId}`,
    host,
    caseId,
    prompt: CASE_PROMPTS[caseId] ?? "",
    answer: { text: answer },
    timing: {
      submitMs: offline || lineTs.length ? 0 : null,
      firstCorrectQueryMs: calls.find((c) => c.tool === "lucy_query" && c.result?.sqlValue != null && callOkLocal(c))?.clientDoneMs ?? null,
      finalAnswerMs: lineTs.length ? answerMs : offline ? (order.length + 1) * 1_000 : null
    },
    calls,
    nativeMcpBypass,
    offlineReplay: offline
  };
}

export function convertDir({ dir, host, cases, offline = true }) {
  const journeys = [];
  for (const caseId of cases) {
    const file = path.join(dir, `${host}-${caseId}.jsonl`);
    if (!existsSync(file)) continue;
    journeys.push(parseStreamJsonl(readFileSync(file, "utf8"), { caseId, host, offline }));
  }
  return { schema: "ctx-adoption-receipts/1", offlineReplay: offline, journeys };
}

// ---------- run：正式在线采集（精简实现） ----------

const AUDIT_DB = "/data/lucy/.ktx-ui/audit.sqlite";
export const RECONCILE_RULE = "tool + user_id + 用例时间窗；多候选时 args_summary 含 needle（sourceName/key/skill_name）优先，否则按 tool 内顺序配对；未匹配的 call 记入 unmatched（auditRef 缺失不阻塞判定，由跑次报告披露）";

function queryAuditRows(container, agentId, tool, isoStart, isoEnd) {
  const script = "const db=require('/app/node_modules/better-sqlite3')(process.env.AUDIT_DB,{readonly:true});" +
    "const rows=db.prepare('SELECT id, ts, tool, args_summary, outcome, request_id FROM access_log WHERE user_id=? AND tool=? AND ts>=? AND ts<=? ORDER BY id').all(process.argv[1],process.argv[2],process.argv[3],process.argv[4]);" +
    "process.stdout.write(JSON.stringify(rows))";
  const out = execFileSync("docker", ["exec", "-e", `AUDIT_DB=${AUDIT_DB}`, container, "node", "-e", script, agentId, tool, isoStart, isoEnd], { encoding: "utf8", timeout: 30_000 });
  try { return JSON.parse(out || "[]"); } catch { return []; }
}

function needleFor(call, ev) {
  const ids = ev?.ids ?? {};
  const args = call.args ?? {};
  if (call.tool === "lucy_query") return ids.source ?? ids.table ?? null;
  if (call.tool === "wiki_read") return ids.wikiKey ?? null;
  if (call.tool === "lucy_skill_read") return args.skill_name ?? null;
  return null;
}

export function reconcileCalls(calls, { container, agentId, windowStart, windowEnd, ev }) {
  const rowsByTool = new Map();
  const cursors = new Map();
  const unmatched = [];
  let matched = 0;
  for (const call of calls) {
    if (!AUDIT_TOOLS.includes(call.tool) || !callOkLocal(call)) continue;
    if (!rowsByTool.has(call.tool)) rowsByTool.set(call.tool, queryAuditRows(container, agentId, call.tool, windowStart, windowEnd));
    const rows = rowsByTool.get(call.tool);
    const cursor = cursors.get(call.tool) ?? 0;
    const needle = needleFor(call, ev);
    let idx = -1;
    if (needle) {
      for (let i = cursor; i < rows.length; i += 1) {
        if (String(rows[i].args_summary ?? "").includes(needle)) { idx = i; break; }
      }
    }
    if (idx < 0 && cursor < rows.length) idx = cursor;
    if (idx >= 0 && idx < rows.length) {
      call.auditRef = `access_log:${rows[idx].id}`;
      cursors.set(call.tool, idx + 1);
      matched += 1;
    } else unmatched.push({ callId: call.id, tool: call.tool, reason: rows.length === 0 ? "no_audit_rows_in_window" : "no_candidate_left" });
  }
  return { matched, unmatched };
}

export async function runCaseOnce({ adapter, binaryPath, prepared, question, workDir, token, timeoutMs, outFile }) {
  const invocation = adapter.buildInvocation({ binaryPath, question, workDir, prepared, env: process.env });
  const extraEnv = {};
  for (const [key, value] of Object.entries(invocation.env ?? {})) {
    if (value !== "" && value != null) extraEnv[key] = value;
  }
  const start = performance.now();
  // The prompt is in argv; an open pipe on stdin leaves noninteractive CLIs
  // waiting for additional input. /dev/null provides EOF without EPIPE races.
  const child = spawn(invocation.command, invocation.args, { cwd: invocation.cwd, env: { ...process.env, ...extraEnv, LUCY_E2E_TOKEN: token }, stdio: ["ignore", "pipe", "pipe"] });
  const lineTs = [];
  const lines = [];
  let stderrTail = "";
  let timedOut = false;
  let exitCode = null;
  let signal = null;
  let spawnError = false;
  const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, timeoutMs);
  await new Promise((resolve) => {
    let buffer = "";
    let bufferReceivedMs = null;
    child.stdout.on("data", (chunk) => {
      bufferReceivedMs = Math.round(performance.now() - start);
      buffer += String(chunk);
      let at;
      while ((at = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        if (!line.trim()) continue;
        lineTs.push(bufferReceivedMs);
        lines.push(line);
      }
    });
    // 必须持续消费 stderr，否则大输出会填满管道导致子进程阻塞（ksxc 会写大量提示）。
    child.stderr.on("data", (chunk) => { stderrTail = (stderrTail + String(chunk)).slice(-80_000); });
    child.on("close", (code, reason) => {
      exitCode = code; signal = reason;
      if (buffer.trim()) { lineTs.push(bufferReceivedMs); lines.push(buffer); }
      clearTimeout(timer); resolve();
    });
    child.on("error", () => { spawnError = true; clearTimeout(timer); resolve(); });
  });
  const stdout = `${lines.join("\n")}\n`;
  if (outFile) writeFileSync(outFile, stdout);
  if (outFile) writeFileSync(`${outFile.replace(/\.jsonl$/, "")}.stderr.log`, stderrTail);
  return { stdout, lineTs, wallMs: Math.round(performance.now() - start), timedOut, exitCode, signal, spawnError, stdoutLines: lines.length };
}

async function runMain(argv) {
  const arg = (name, def) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
  };
  const host = arg("host", "kscc");
  const token = process.env.LUCY_E2E_TOKEN ?? "";
  if (!token) {
    console.error("run: missing LUCY_E2E_TOKEN（seed 签发的临时 token；凭据不得进 argv／tracked 文件）");
    return 64;
  }
  const evidencePath = path.resolve(ROOT, arg("evidence", ""));
  if (!existsSync(evidencePath)) { console.error(`run: seed evidence not found: ${evidencePath}`); return 64; }
  const ev = JSON.parse(readFileSync(evidencePath, "utf8"));
  const mcpUrl = arg("mcp-url", "http://127.0.0.1:57881/mcp");
  const timeoutMs = Number(arg("timeout-ms", "240000"));
  const container = arg("lucy-container", "compose-lucy-1");
  const cases = String(arg("cases", "01,02,02E,03,03E,04,04E")).split(",").map((s) => s.trim()).filter(Boolean);
  const outDir = path.resolve(ROOT, arg("out", `inbox/uat-ctx-default-${new Date().toISOString().slice(0, 10)}/run-${host}`));
  mkdirSync(outDir, { recursive: true });

  const adapterModule = await import(`../e2e/adapters/${host}.mjs`);
  const problems = validateAdapter(adapterModule);
  if (problems.length) { console.error(`run: adapter ${host} invalid: ${problems.join(", ")}`); return 64; }
  const probeResult = adapterModule.probe({
    env: process.env,
    spawnSync: (file, args, opts) => {
      try {
        const out = execFileSync(file, args, { ...opts, encoding: "utf8" });
        return { status: 0, stdout: out, stderr: "" };
      } catch (error) {
        return { status: error.status ?? 1, stdout: error.stdout ?? "", stderr: error.stderr ?? String(error) };
      }
    }
  });
  if (probeResult.status !== "ready") {
    console.error(`run: host ${host} probe BLOCKED: ${probeResult.reasons.join("; ")}`);
    return 3;
  }
  const workDir = mkdtempSync(path.join(os.tmpdir(), "ctx-default-run-"));
  const prepared = adapterModule.prepare({ workDir, mcpUrl });

  const expectedFile = arg("expected-file", "");
  const expectedByCase = expectedFile ? JSON.parse(readFileSync(path.resolve(ROOT, expectedFile), "utf8")) : {};
  const journeys = [];
  const windows = [];
  let head = "unknown";
  try { head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", cwd: ROOT }).trim(); } catch { /* offline */ }
  let dirtyCount = 0;
  try { dirtyCount = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8", cwd: ROOT }).trim().split("\n").filter(Boolean).length; } catch { /* offline */ }

  for (const caseId of cases) {
    const question = CASE_PROMPTS[caseId] ?? "";
    if (!question) { console.error(`run: no prompt for case ${caseId}`); return 64; }
    const windowStart = new Date().toISOString();
    const capture = await runCaseOnce({
      adapter: adapterModule, binaryPath: probeResult.binaryPath, prepared,
      question, workDir, token, timeoutMs,
      outFile: path.join(outDir, `${host}-${caseId}.jsonl`)
    });
    const windowEnd = new Date().toISOString();
    const journey = parseStreamJsonl(capture.stdout, { caseId, host, offline: false, lineTs: capture.lineTs });
    journey.capture = { timedOut: capture.timedOut, exitCode: capture.exitCode, signal: capture.signal, spawnError: capture.spawnError, processWallMs: capture.wallMs };
    const recon = reconcileCalls(journey.calls, { container, agentId: ev?.ids?.agent ?? "", windowStart, windowEnd, ev });
    windows.push({ caseId, start: windowStart, end: windowEnd, matched: recon.matched, unmatched: recon.unmatched, timedOut: capture.timedOut, stdoutLines: capture.stdoutLines });
    journeys.push(journey);
    console.log(`[run] ${host}/${caseId} calls=${journey.calls.length} auditMatched=${recon.matched} wall=${capture.wallMs}ms timedOut=${capture.timedOut}`);
  }

  const expectedPatch = ev?.fingerprints ? { fingerprints: ev.fingerprints } : {};
  for (const j of journeys) j.expected = { ...expectedPatch, ...(expectedByCase[caseKey(j.caseId)] ?? {}) };
  // 06 受控故障：expected.faultTools 命中的工具错误标记为预期故障（判定器按 controlledFault/expectedFailure 豁免首尝试检查）。
  for (const j of journeys) {
    const faultTools = j.expected?.faultTools;
    if (!Array.isArray(faultTools)) continue;
    for (const call of j.calls) {
      if (faultTools.includes(call.tool) && !callOkLocal(call)) call.expectedFailure = true;
    }
  }

  const receipts = {
    schema: "ctx-adoption-receipts/1",
    offlineReplay: false,
    runId: `run-${host}-${new Date().toISOString().slice(0, 19)}`,
    plan: { hosts: [host], scope: ["host"], requiredCases: cases, caseSource: ev?.marker ?? null },
    journeys,
    reconciliation: { rule: RECONCILE_RULE, windows }
  };
  const receiptsPath = path.join(outDir, "receipts.json");
  writeFileSync(receiptsPath, `${JSON.stringify(receipts, null, 2)}\n`);

  const { judgeAdoption } = await import("./context-default-adoption.mjs");
  const verdict = judgeAdoption(receipts);
  const verdictPath = path.join(outDir, "verdict.json");
  writeFileSync(verdictPath, `${JSON.stringify(verdict, null, 2)}\n`);

  const manifest = {
    host: { id: host, version: probeResult.version, model: probeResult.model, binaryPath: probeResult.binaryPath },
    hostEnvKnobs: host === "kscc" ? { KSCC_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: process.env.KSCC_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING ?? "false" } : {},
    mcpUrl, workDir, timeoutMs,
    evidence: { path: path.relative(ROOT, evidencePath), marker: ev?.marker ?? null, nonce: ev?.nonce ?? null },
    git: { head, dirtyFiles: dirtyCount, frozenFromCleanWorktree: false },
    cases, reconciliationRule: RECONCILE_RULE
  };
  writeFileSync(path.join(outDir, "run-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`receipts -> ${receiptsPath}`);
  console.log(`verdict  -> ${verdictPath} verdict=${verdict.verdict} codes=${verdict.codes.join(",")}`);
  return verdict.verdict === "PASS" ? 0 : 1;
}

function caseKey(id) { return String(id ?? "").replace(/^UAT-CTX-DEFAULT-/, ""); }

function main(argv) {
  const [cmd] = argv;
  const arg = (name, def) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
  };
  if (cmd !== "convert") {
    console.error("usage: context-default-adoption-run.mjs convert --host <host> --dir <trajectories> [--cases a,b] [--out f]");
    console.error("       context-default-adoption-run.mjs run --host <kscc|ksxc> --evidence <seed evidence> [--cases a,b] （token 经 LUCY_E2E_TOKEN）");
    return 64;
  }
  const host = arg("host", "kscc");
  const dir = arg("dir", "inbox/uat-ctx-content-2026-11-23/trajectories");
  const cases = String(arg("cases", "01,02,02E,03,03E,04,04E")).split(",").map((s) => s.trim()).filter(Boolean);
  const out = arg("out", "");
  const run = convertDir({ dir: path.resolve(ROOT, dir), host, cases });
  const text = JSON.stringify(run, null, 2);
  if (out) {
    const target = path.resolve(ROOT, out);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, `${text}\n`);
    console.log(`wrote ${target} (${run.journeys.length} journeys)`);
  } else {
    console.log(text);
  }
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const [cmd] = process.argv.slice(2);
  if (cmd === "run") {
    runMain(process.argv.slice(3))
      .then((code) => { process.exitCode = code; })
      .catch((error) => { console.error(error); process.exitCode = 3; });
  } else {
    process.exitCode = main(process.argv.slice(2));
  }
}
