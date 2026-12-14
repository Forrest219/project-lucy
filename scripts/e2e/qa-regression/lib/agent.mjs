// 真实 agent 客户端运行器：通过 scripts/e2e/adapters/<name>.mjs 驱动产品原生 CLI（默认 ksxc，Codex 同源），
// 把 `--json` 事件流还原成「问询过程日志」的步骤（每次工具调用：入参、结果分类、错误文本、行数）。
// 步骤级日志依赖 Codex 事件格式（item.completed / mcp 工具项）；其他适配器若事件格式不同，steps 为空并在报告里标注。
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import os from "node:os";
import path from "node:path";
import { TOKEN_ENV, locateBinary } from "../../adapters/_contract.mjs";
import { classifyStep } from "./classify.mjs";
import { clip } from "./redact.mjs";

export async function loadAdapter(name) {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`非法适配器名：${name}`);
  return import(`../../adapters/${name}.mjs`);
}

export function probeAdapter(adapter, env = process.env) {
  return adapter.probe({ env, spawnSync, locate: locateBinary });
}

export const SEARCH_TOOLS = new Set(["wiki_search", "lucy_skill_search"]);

/** 从 ksxc/codex `--json` 事件流提取步骤。纯函数，可对保存的事件流离线重放。 */
export function stepsFromStdout(stdout) {
  const steps = [];
  for (const line of stdout.split("\n")) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    const it = e.item;
    if (e.type !== "item.completed" || !it || !/mcp|tool/i.test(it.type ?? "")) continue;
    steps.push(describeStep(it, steps.length + 1));
  }
  // kscc（Claude Code stream-json）用 assistant.tool_use / user.tool_result
  // 成对事件，而不是 Codex 的 item.completed。按 tool_use_id 关联，复用同一
  // 步骤分类，避免「真实调用被算成 0 次、疑似编造」的假失败。
  const pending = new Map();
  for (const line of stdout.split("\n")) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.type === "assistant" && Array.isArray(e.message?.content)) {
      for (const item of e.message.content) {
        if (item?.type !== "tool_use") continue;
        const step = describeStep(
          { type: item.name, name: item.name, arguments: item.input, status: "running" },
          steps.length + 1
        );
        steps.push(step);
        pending.set(item.id, step);
      }
    } else if (e.type === "user" && Array.isArray(e.message?.content)) {
      for (const item of e.message.content) {
        if (item?.type !== "tool_result") continue;
        const step = pending.get(item.tool_use_id);
        if (!step) continue;
        const text = Array.isArray(item.content)
          ? item.content.map((part) => part?.text ?? "").join("\n")
          : String(item.content ?? "");
        Object.assign(
          step,
          describeStep(
            {
              type: step.tool,
              name: step.tool,
              arguments: step.args,
              result: { content: [{ text }] },
              status: item.is_error ? "error" : "completed"
            },
            step.i
          ),
          { i: step.i, tool: step.tool, args: step.args }
        );
      }
    }
  }
  return steps;
}

export function lastAgentMessage(stdout) {
  let last = "";
  for (const line of stdout.split("\n")) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.type === "item.completed" && /agent_message/i.test(e.item?.type ?? "")) last = String(e.item.text ?? "");
  }
  return last;
}

function describeStep(it, i) {
  const args = it.arguments ?? it.input ?? {};
  const raw =
    it.result?.content?.map?.((c) => c.text ?? "").join("\n") ??
    it.result?.text ??
    (typeof it.result === "string" ? it.result : "") ??
    "";
  const text = raw || it.error?.message || "";
  let body = null;
  try {
    body = JSON.parse(raw);
  } catch {
    /* 文本，或被客户端截断的超长 JSON */
  }
  // 部分形态会再包一层 {"content":[{"text":"<json>"}]}
  if (body && Array.isArray(body.content) && typeof body.content[0]?.text === "string") {
    try {
      body = JSON.parse(body.content[0].text);
    } catch {
      /* 保持外层 */
    }
  }
  // 客户端会把过长工具输出从中间截断（"…N chars truncated…"）：此时拿不到 rows，只能用尾部保留的 totalRows
  const clientTruncated = /\d+ chars truncated/.test(raw);
  const totalRows = Number(raw.match(/totalRows\\*"\s*:\s*(\d+)/)?.[1] ?? NaN);
  const hasHeaders = Array.isArray(body?.rows) && Array.isArray(body?.headers);
  const idCol = hasHeaders ? body.headers.findIndex((h) => /(^|\.)id$/.test(h)) : -1;
  const { cls, code } = classifyStep({ status: it.status ?? "", text });
  // Codex / kscc 都可能给出 `mcp__<server>__<tool>`；报告与判定统一用工具短名。
  const tool = String(it.tool ?? it.name ?? it.type ?? "").replace(/^mcp__[^_]+__/, "");
  const isSearch = SEARCH_TOOLS.has(tool);
  return {
    i,
    tool,
    // 检索类调用：查询词与命中数（wiki_search＝totalFound，lucy_skill_search＝count）。用于统计「中文检索落空」的实际影响面
    query: isSearch ? (args.query ?? args.q ?? null) : null,
    found: isSearch ? (Number.isFinite(Number(body?.totalFound ?? body?.count)) ? Number(body?.totalFound ?? body?.count) : null) : null,
    status: it.status ?? "",
    args,
    cls,
    code,
    denied: cls === "denied" ? code : null,
    clientTruncated,
    dts: [...new Set(JSON.stringify(args.filters ?? "").match(/20\d\d-\d\d-\d\d/g) ?? [])],
    measures: Array.isArray(args.measures) ? args.measures.length : 0,
    dimensions: Array.isArray(args.dimensions) ? args.dimensions.length : 0,
    limit: args.limit ?? null,
    rowCount: Array.isArray(body?.rows) ? body.rows.length : Number.isFinite(totalRows) ? totalRows : null,
    ids: idCol >= 0 ? body.rows.map((r) => r[idCol]) : null, // 仅内存使用，不写入日志
    text: clip(text, 300)
  };
}

export async function runAgent({ adapter, binaryPath, token, question, mcpUrl, timeoutMs = 300_000, rawDir = null, tag = "run", env = process.env }) {
  const workDir = mkdtempSync(path.join(os.tmpdir(), "qa-regression-"));
  try {
    const prepared = adapter.prepare({ workDir, mcpUrl });
    const inv = adapter.buildInvocation({ binaryPath, question, workDir, prepared, env, secrets: [token] });
    const t0 = performance.now();
    const { stdout, exit, signal } = await new Promise((resolve) => {
      const child = spawn(inv.command, inv.args, {
        cwd: inv.cwd,
        env: { ...env, ...inv.env, [TOKEN_ENV]: token },
        stdio: ["ignore", "pipe", "ignore"],
        detached: true // 独立进程组：超时要连同客户端子进程一起杀，否则 stdout 管道被子进程占着，close 迟迟不来
      });
      const chunks = [];
      child.stdout.on("data", (c) => chunks.push(c));
      const timer = setTimeout(() => {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }, timeoutMs);
      child.on("close", (code, sig) => {
        clearTimeout(timer);
        resolve({ stdout: Buffer.concat(chunks).toString("utf8"), exit: code, signal: sig ?? "" });
      });
    });
    const wallMs = Math.round(performance.now() - t0);
    const safeStdout = stdout.replaceAll(token, "<redacted>");
    const lastMessage = existsSync(prepared.lastMessageFile) ? readFileSync(prepared.lastMessageFile, "utf8") : "";
    const parsed = adapter.parseResult({ stdout, exitCode: exit, lastMessage });
    if (rawDir) {
      mkdirSync(rawDir, { recursive: true });
      writeFileSync(path.join(rawDir, `${tag}.events.jsonl.gz`), gzipSync(safeStdout));
    }
    return {
      exit,
      signal,
      wallMs,
      ok: Boolean(parsed.ok),
      model: parsed.model ?? "",
      finalAnswer: (parsed.finalAnswer ?? "") || lastAgentMessage(stdout),
      steps: stepsFromStdout(stdout)
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
