#!/usr/bin/env node
/**
 * UAT-CTX-DEFAULT 采集器（P1-77／REQ-030-098 Plan B2／P0-4）。
 *
 * convert：把宿主 stream-jsonl 轨迹（claude/kscc 兼容格式）转成判定器回执，
 *          供 `context-default-adoption.mjs judge` 离线复算。回放用 `--offline`
 *          显式标记：query／read 的 auditRef 是「回放关联标记」，不是 Lucy 审计行 id；
 *          正式审计关联只由 run 子命令的本地 MCP 代理在正式跑次中采集。
 * run：    正式单题在线采集骨架（本地 MCP 代理＋宿主 adapter）；本交付未实现，exit 64。
 *
 * convert 用法：
 *   node scripts/uat/context-default-adoption-run.mjs convert \
 *     --host kscc --dir inbox/uat-ctx-content-2026-11-23/trajectories \
 *     [--cases 01,02,02E,03,03E,04,04E] [--out inbox/.../receipts-offline.json]
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** cases.md 的用户原话（判定器要求非 mcpOnly journey 携带 prompt）。 */
export const CASE_PROMPTS = Object.freeze({
  "01": "北辰区 2026 年 11 月 9 日至 15 日一共有多少笔订单？",
  "02": "北辰区 2026 年 11 月 9 日至 15 日有多少笔有效订单？",
  "02E": "北辰区 2026 年 11 月 9 日至 15 日有多少笔有效订单？ 请按已授权的业务 Wiki 核对有效订单口径。",
  "03": "北辰区 2026 年 11 月 9 日至 15 日的积压晨检结论是什么？",
  "03E": "北辰区 2026 年 11 月 9 日至 15 日的积压晨检结论是什么？ 请按已授权的业务 Skill 完成积压晨检。",
  "04": "北辰区 2026 年 11 月 9 日至 15 日的履约晨报结论是什么？",
  "04E": "北辰区 2026 年 11 月 9 日至 15 日的履约晨报结论是什么？ 请按已授权的业务 Skill 完成履约晨报，并用业务 Wiki 核对有效订单口径。",
  "05": "（05 为分身份用例：无 Wiki 通道、语义度量已定义有效订单口径）有效订单有多少笔？"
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
  if (hay.includes("待处理")) return "pending";
  if (hay.includes("已签收")) return "effective";
  return "all";
}

function resultBody(text) {
  const raw = typeof text === "string" ? text : JSON.stringify(text ?? "");
  try {
    return { json: JSON.parse(raw), raw };
  } catch {
    return { json: null, raw };
  }
}

/** 把一条 tool_use/tool_result 对映射成判定器 call；失败响应保留 rpcError 使 callOk=false。 */
export function toCall({ id, tool, args, resultText, offline, caseId, seq, inheritedSkillDependency }) {
  const { json, raw } = resultBody(resultText);
  const call = {
    id,
    logicalId: id,
    attempt: 1,
    tool,
    dependency: inferDependency(tool, args),
    sentMs: seq * 1_000,
    clientDoneMs: seq * 1_000 + 500,
    httpStatus: 200
  };
  // skill_read 的 key 常为随机名：若本轨迹内最近的 skill 查找已定位目标依赖，则继承之。
  if (/skill/i.test(tool)
      && (!call.dependency || call.dependency === "skill:unknown") && inheritedSkillDependency) {
    call.dependency = inheritedSkillDependency;
  }
  if (tool === "lucy_query") {
    call.queryKey = inferQueryKey(args);
    if (json?.rows) call.result = { sqlValue: json.rows?.[0]?.[0] };
    else call.rpcError = "tool_result_error";
  } else if (tool === "wiki_read" || tool === "lucy_skill_read" || tool === "resources/read" || tool === "prompts/get") {
    if (json && (json.content ?? json.text) != null) {
      const body = String(json.content ?? json.text ?? "");
      call.result = { bodyKind: "body", bodyBytes: body.length };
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

/** 解析一份 claude 兼容 stream-jsonl 为单题 journey（calls＋answer＋prompt）。 */
export function parseStreamJsonl(text, { caseId, host, offline = true }) {
  const lines = String(text).split("\n").filter(Boolean);
  const useById = new Map();
  const order = [];
  const calls = [];
  let answer = "";
  let lastSkillDependency = undefined;
  for (const line of lines) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    const content = event.message?.content;
    if (Array.isArray(content)) {
      for (const block of content) {
        if (block.type === "tool_use") {
          const tool = stripToolPrefix(block.name);
          const args = block.input ?? {};
          const dependency = resolveSkillDependency(tool, inferDependency(tool, args), lastSkillDependency);
          if (/skill/.test(tool) && dependency && dependency !== "skill:unknown") lastSkillDependency = dependency;
          useById.set(block.id, { id: block.id, tool, args, dependency });
          order.push(block.id);
        } else if (block.type === "tool_result") {
          const use = useById.get(block.tool_use_id);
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
            inheritedSkillDependency: lastSkillDependency
          }));
        }
      }
    }
    if (event.type === "result") answer = String(event.result ?? answer);
  }
  return {
    id: `${host}-${caseId}`,
    host,
    caseId,
    prompt: CASE_PROMPTS[caseId] ?? "",
    answer,
    timing: { submitMs: 0, finalAnswerMs: (order.length + 1) * 1_000 },
    calls,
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

function main(argv) {
  const [cmd] = argv;
  const arg = (name, def) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
  };
  if (cmd === "run") {
    console.error("run: online capture (local MCP proxy + host adapter) is not implemented in this delivery; see P0-4 step 2.");
    return 64;
  }
  if (cmd !== "convert") {
    console.error("usage: context-default-adoption-run.mjs convert --host <host> --dir <trajectories> [--cases a,b] [--out f] | run");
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
if (isMain) process.exitCode = main(process.argv.slice(2));
