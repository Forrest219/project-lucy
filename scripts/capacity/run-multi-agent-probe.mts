#!/usr/bin/env tsx
/**
 * REQ-0374 T2 — 多 Agent 本机实测探针（支持 claude-deepseek / codex-gpt / kimi-k32，兼容 grok-auto）。
 *
 * 在完全隔离的临时目录启动真实 Lucy MCP Proxy（buildProxy）与轻量 KTX 上游，
 * 为每个被测 CLI 提供独立的空工作目录（防止读取项目临时目录作弊）与唯一 MCP 配置，
 * 实测三类资产（wiki / skill / semantic_yaml）在各体积档下的三层观测。
 */
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_ESTIMATOR_DIVISOR,
  estimateTokens
} from "../../webui/shared/context-capacity.ts";
import {
  DEFAULT_MATRIX_PATH,
  generateProbeFixture,
  locateNeedleBucket,
  parseClaudeStreamJson
} from "./probe.mjs";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, "../..");
const PROBE_TOKEN = randomBytes(24).toString("hex");
const TRUNC_RE =
  /persisted-output|output too large|saved to|tokens truncated|middle omitted|exceeds maximum|"truncated"\s*:\s*true|\[truncated\]|…\d+.*truncated/i;

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function parseArg(args: string[], flag: string, fallback: string): string {
  const i = args.indexOf(flag);
  return i !== -1 && args[i + 1] ? args[i + 1]! : fallback;
}

function execBin(
  binary: string,
  args: string[],
  options: { timeoutMs: number; cwd?: string; env?: Record<string, string | undefined> }
): Promise<{ exitCode: number; stdout: string; stderr: string; timedOut: boolean; durationMs: number }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(binary, args, {
      cwd: options.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        PATH: `/Users/forrest/.local/bin:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}`,
        ...(options.env ?? {})
      }
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, options.timeoutMs);
    child.stdout.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString("utf8");
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? -1, stdout, stderr, timedOut, durationMs: Date.now() - start });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ exitCode: -1, stdout, stderr: String(err), timedOut: false, durationMs: Date.now() - start });
    });
  });
}

/** 解析 Codex CLI `codex exec --json` 的 JSONL 事件流。 */
export function parseCodexJsonl(stdout: string, fallbackModel: string) {
  let model: string | null = fallbackModel;
  let finalText: string | null = null;
  let inputTokens: number | null = null;
  let hostTruncated = false;
  let observed = false;
  let toolResultBytes: number | null = null;
  const toolsCalled: string[] = [];

  for (const line of String(stdout || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const evt = JSON.parse(trimmed);
      if (evt.model && typeof evt.model === "string") model = evt.model;
      if (evt.type === "turn.completed" && evt.usage) {
        if (typeof evt.usage.input_tokens === "number") {
          inputTokens = evt.usage.input_tokens;
          observed = true;
        }
      }
      if (evt.type === "item.completed" && evt.item) {
        const item = evt.item;
        if (item.type === "agent_message" && typeof item.text === "string") {
          finalText = item.text.trim();
          observed = true;
        }
        if (item.type === "command_execution") {
          toolsCalled.push(`shell:${String(item.command ?? "").slice(0, 80)}`);
        }
        if (item.type === "mcp_tool_call") {
          toolsCalled.push(`mcp:${item.tool ?? item.name ?? "unknown"}`);
          const resultStr =
            typeof item.result === "string"
              ? item.result
              : JSON.stringify(item.result ?? item.error ?? "");
          toolResultBytes = Buffer.byteLength(resultStr, "utf8");
          if (TRUNC_RE.test(resultStr)) hostTruncated = true;
          observed = true;
        }
      }
      // Also inspect generic error/truncation markers in stderr-like events
      if (evt.type === "error" && typeof evt.message === "string" && TRUNC_RE.test(evt.message)) {
        hostTruncated = true;
      }
    } catch {
      // ignore non-json lines
    }
  }
  return { model, finalText, inputTokens, hostTruncated, observed, toolResultBytes, toolsCalled };
}

/** 解析 Kimi Code CLI `--output-format stream-json` 事件流。 */
export function parseKimiStreamJson(stdout: string, fallbackModel: string) {
  let model: string | null = fallbackModel;
  let finalText: string | null = null;
  let inputTokens: number | null = null;
  let hostTruncated = false;
  let observed = false;
  let toolResultBytes: number | null = null;
  const toolsCalled: string[] = [];

  for (const line of String(stdout || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const evt = JSON.parse(trimmed);
      if (typeof evt.model === "string") model = evt.model;
      if (evt.usage && typeof evt.usage.input_tokens === "number") {
        inputTokens = evt.usage.input_tokens;
        observed = true;
      }
      if (evt.usage && typeof evt.usage.prompt_tokens === "number") {
        inputTokens = evt.usage.prompt_tokens;
        observed = true;
      }
      if (evt.role === "assistant") {
        if (Array.isArray(evt.tool_calls)) {
          for (const tc of evt.tool_calls) {
            const name = tc?.function?.name ?? tc?.name ?? "unknown";
            toolsCalled.push(String(name));
          }
          observed = true;
        }
        if (typeof evt.content === "string" && evt.content.trim()) {
          finalText = evt.content.trim();
          observed = true;
        } else if (Array.isArray(evt.content)) {
          const texts: string[] = [];
          for (const b of evt.content) {
            if (b?.type === "text" && typeof b.text === "string") texts.push(b.text);
            if (b?.type === "tool_use" && b.name) toolsCalled.push(String(b.name));
          }
          if (texts.length > 0) {
            finalText = texts.join("\n").trim();
            observed = true;
          }
        }
      }
      if (evt.role === "tool") {
        const txt = typeof evt.content === "string" ? evt.content : JSON.stringify(evt.content ?? "");
        toolResultBytes = Buffer.byteLength(txt, "utf8");
        if (TRUNC_RE.test(txt)) hostTruncated = true;
        observed = true;
      }
    } catch {
      // ignore non-json lines
    }
  }
  return { model, finalText, inputTokens, hostTruncated, observed, toolResultBytes, toolsCalled };
}

/** 解析 Grok Build CLI `--output-format stream-json` 事件流。 */
export function parseGrokStreamJson(stdout: string) {
  let model: string | null = null;
  let finalText: string | null = null;
  let inputTokens: number | null = null;
  let hostTruncated = false;
  let observed = false;

  for (const line of String(stdout || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const evt = JSON.parse(trimmed);
      if (evt.model && typeof evt.model === "string") model = evt.model;
      if (evt.message?.model) model = evt.message.model;
      if (evt.usage && typeof evt.usage.input_tokens === "number") {
        inputTokens = evt.usage.input_tokens;
        observed = true;
      }
      if (evt.message?.usage && typeof evt.message.usage.input_tokens === "number") {
        inputTokens = evt.message.usage.input_tokens;
        observed = true;
      }
      const rawLine = JSON.stringify(evt);
      if (evt.type === "tool_result" || evt.type === "user") {
        if (TRUNC_RE.test(rawLine)) hostTruncated = true;
        observed = true;
      }
      if (typeof evt.result === "string") {
        finalText = evt.result.trim();
        observed = true;
      } else if (typeof evt.text === "string" && evt.type === "assistant") {
        finalText = evt.text.trim();
        observed = true;
      }
    } catch {
      // ignore
    }
  }
  return { model, finalText, inputTokens, hostTruncated, observed };
}

async function callLucyMcp(
  mcpUrl: string,
  token: string,
  toolName: string,
  toolArgs: Record<string, unknown>
): Promise<{ ok: boolean; text: string; bytes: number }> {
  const res = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream"
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: { name: toolName, arguments: toolArgs }
    })
  });
  const raw = await res.text();
  try {
    const parsed = JSON.parse(raw);
    const contentText = parsed?.result?.content?.[0]?.text ?? raw;
    return {
      ok: !parsed?.error && !parsed?.result?.isError,
      text: String(contentText),
      bytes: Buffer.byteLength(String(contentText), "utf8")
    };
  } catch {
    return { ok: false, text: raw, bytes: Buffer.byteLength(raw, "utf8") };
  }
}

async function main() {
  const cliArgs = process.argv.slice(2);
  const requestedCombos = parseArg(cliArgs, "--combos", "codex-gpt,kimi-k32")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const rungs = parseArg(cliArgs, "--rungs", "1000,4000,8000,16000,32000,64000")
    .split(",")
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  const buckets = parseArg(cliArgs, "--buckets", "tail")
    .split(",")
    .map((x) => x.trim())
    .filter((b) => b === "front" || b === "mid" || b === "tail") as Array<"front" | "mid" | "tail">;
  const samplesPerBucket = Number(parseArg(cliArgs, "--samples-per-bucket", "1"));
  const timeoutMs = Number(parseArg(cliArgs, "--timeout-ms", "90000"));
  const outPath = parseArg(
    cliArgs,
    "--out",
    path.join(REPO_ROOT, "inbox/req0374-multi-agent-live-probe.json")
  );
  const requestedAssets = parseArg(cliArgs, "--assets", "wiki,skill,semantic_yaml")
    .split(",")
    .map((x) => x.trim())
    .filter((a) => a === "wiki" || a === "skill" || a === "semantic_yaml") as Array<
    "wiki" | "skill" | "semantic_yaml"
  >;
  const matrix = JSON.parse(readFileSync(DEFAULT_MATRIX_PATH, "utf8"));

  const projectRoot = mkdtempSync(path.join(os.tmpdir(), "lucy-req0374-multi-"));
  const emptyCwd = mkdtempSync(path.join(os.tmpdir(), "lucy-req0374-empty-cwd-"));
  const prevRoot = process.env.KTX_PROJECT_ROOT;
  const prevContent = process.env.LUCY_CONTENT_ROOT;
  const prevUpstream = process.env.LUCY_PROXY_UPSTREAM_PORT;
  const prevInternal = process.env.KTX_INTERNAL_TOKEN;

  let currentYamlContent = "table: uat374_probe_tbl\ncolumns: []\n";

  // 1. Setup isolated Lucy project root
  mkdirSync(path.join(projectRoot, "webui", "config"), { recursive: true });
  mkdirSync(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  mkdirSync(path.join(projectRoot, "wiki", "probe"), { recursive: true });
  mkdirSync(path.join(projectRoot, "skills", "domains", "probe"), { recursive: true });
  mkdirSync(path.join(projectRoot, "semantic-layer", "probe-mysql", "_schema"), { recursive: true });

  writeFileSync(
    path.join(projectRoot, "semantic-layer", "probe-mysql", "_schema", "probe_db.yaml"),
    `tables:\n  uat374_probe_tbl:\n    table: probe_db.uat374_probe_tbl\n    columns:\n      - name: id\n        type: number\n        pk: true\n`
  );
  writeFileSync(
    path.join(projectRoot, "ktx.yaml"),
    `connections:\n  probe-mysql:\n    driver: mysql\n    database: probe_db\n    schemas:\n      - probe_db\n    enabled_tables:\n      - probe_db.uat374_probe_tbl\n`
  );
  writeFileSync(
    path.join(projectRoot, "webui", "config", "data-qa-instructions.md"),
    "# Probe Instructions\nUse Lucy MCP tools directly and answer concisely.\n"
  );
  writeFileSync(
    path.join(projectRoot, "webui", "config", "access.yaml"),
    `roles:
  probe_reader:
    description: Synthetic probe reader with full access to uat374_probe_tbl, probe wiki, and probe skills
    allow:
      connections:
        - probe-mysql
      tableSelectors:
        - connection: probe-mysql
          schema: probe_db
          names:
            - uat374_probe_tbl
      tools:
        - data_catalog_list
        - data_schema_get
        - wiki_search
        - wiki_get
        - skill_search
        - skill_get
users:
  - id: probe_agent
    name: Probe Agent
    enabled: true
    role: probe_reader
    tokens:
      - hash: "${tokenHash(PROBE_TOKEN)}"
        label: probe-token
        created: 2027-01-01
`
  );

  // 2. Upstream mock KTX serving currentYamlContent
  const upstreamServer = createServer(async (req, res) => {
    const body = await readBody(req);
    let parsed: { id?: unknown; method?: string } = {};
    try {
      parsed = JSON.parse(body);
    } catch {}
    res.writeHead(200, { "content-type": "application/json" });
    if (parsed.method === "initialize") {
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id ?? 1,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: { name: "probe-ktx", version: "1.0.0" },
            instructions: ""
          }
        })
      );
      return;
    }
    if (parsed.method === "tools/list") {
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id ?? 2,
          result: {
            tools: [
              { name: "sl_read_source", description: "Read source schema", inputSchema: { type: "object" } }
            ]
          }
        })
      );
      return;
    }
    if (parsed.method === "tools/call") {
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id ?? 3,
          result: { content: [{ type: "text", text: currentYamlContent }] }
        })
      );
      return;
    }
    res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id ?? 99, result: {} }));
  });

  await new Promise<void>((r) => upstreamServer.listen(0, "127.0.0.1", () => r()));
  const upstreamPort = (upstreamServer.address() as AddressInfo).port;

  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);
  process.env.KTX_INTERNAL_TOKEN = randomBytes(24).toString("hex");

  const { buildProxy } = await import("../../webui/server/proxy/mcp-proxy.ts");
  const { invalidateSkillsCache } = await import("../../webui/server/skills/loader.ts");

  const built = buildProxy();
  const proxyServer = built.server;
  await new Promise<void>((r) => proxyServer.listen(0, "127.0.0.1", () => r()));
  const proxyPort = (proxyServer.address() as AddressInfo).port;
  const mcpUrl = `http://127.0.0.1:${proxyPort}/mcp`;

  // Per-CLI isolated configs
  const claudeMcpConfigPath = path.join(projectRoot, "claude-probe-mcp.json");
  writeFileSync(
    claudeMcpConfigPath,
    JSON.stringify(
      {
        mcpServers: {
          "lucy-probe": {
            type: "http",
            url: mcpUrl,
            headers: { Authorization: `Bearer ${PROBE_TOKEN}` }
          }
        }
      },
      null,
      2
    )
  );

  // Isolated CODEX_HOME with ONLY auth.json symlink + single lucy_probe MCP server
  const codexHome = path.join(projectRoot, "codex-home");
  mkdirSync(codexHome, { recursive: true });
  const realCodexAuth = path.join(os.homedir(), ".codex", "auth.json");
  if (existsSync(realCodexAuth)) {
    symlinkSync(realCodexAuth, path.join(codexHome, "auth.json"));
  }
  writeFileSync(
    path.join(codexHome, "config.toml"),
    `model = "gpt-6.3-astra"
model_reasoning_effort = "low"
approval_policy = "never"

[mcp_servers.lucy_probe]
url = "${mcpUrl}"
startup_timeout_sec = 30
tool_timeout_sec = 60

[mcp_servers.lucy_probe.http_headers]
Authorization = "Bearer ${PROBE_TOKEN}"

[mcp_servers.lucy_probe.tools.wiki_get]
approval_mode = "approve"

[mcp_servers.lucy_probe.tools.skill_get]
approval_mode = "approve"

[mcp_servers.lucy_probe.tools.data_schema_get]
approval_mode = "approve"

[mcp_servers.lucy_probe.tools.data_catalog_list]
approval_mode = "approve"
`
  );

  // Isolated Kimi Code emptyCwd with .kimi-code/mcp.json
  mkdirSync(path.join(emptyCwd, ".kimi-code"), { recursive: true });
  writeFileSync(
    path.join(emptyCwd, ".kimi-code", "mcp.json"),
    JSON.stringify(
      {
        mcpServers: {
          "lucy-probe": {
            type: "http",
            url: mcpUrl,
            headers: { Authorization: `Bearer ${PROBE_TOKEN}` }
          }
        }
      },
      null,
      2
    )
  );

  // Isolated Grok emptyCwd with project .cursor/mcp.json
  mkdirSync(path.join(emptyCwd, ".cursor"), { recursive: true });
  writeFileSync(
    path.join(emptyCwd, ".cursor", "mcp.json"),
    JSON.stringify(
      {
        mcpServers: {
          "lucy-probe": {
            url: mcpUrl,
            headers: { Authorization: `Bearer ${PROBE_TOKEN}` }
          }
        }
      },
      null,
      2
    )
  );

  const comboStatuses: Record<string, { status: string; reason?: string }> = {};
  const probeResults: Array<Record<string, unknown>> = [];

  try {
    console.log(`[probe] Isolated Lucy MCP listening on ${mcpUrl}`);
    console.log(`[probe] Combos=${requestedCombos.join(",")} rungs=${rungs.join(",")} buckets=${buckets.join(",")} samples=${samplesPerBucket}`);

    const assetTypes = requestedAssets;

    for (const comboId of requestedCombos) {
      const combo = matrix.combos.find((c: { id: string }) => c.id === comboId);
      if (!combo) {
        comboStatuses[comboId] = { status: "SKIPPED", reason: "unknown_combo" };
        continue;
      }

      // Preflight check for grok-auto
      if (comboId === "grok-auto") {
        const pre = await execBin("grok", ["models"], { timeoutMs: 15000, cwd: emptyCwd });
        if (/not authenticated/i.test(pre.stdout + pre.stderr)) {
          console.log(`[probe] [grok-auto] BLOCKED: You are not authenticated (run grok login first).`);
          comboStatuses[comboId] = {
            status: "BLOCKED",
            reason: "grok_not_authenticated: run `grok login` locally first"
          };
          continue;
        }
      }

      comboStatuses[comboId] = { status: "EXECUTED" };

      for (const assetType of assetTypes) {
        for (const sizeTokens of rungs) {
          for (const bucket of buckets) {
            for (let sampleIdx = 1; sampleIdx <= samplesPerBucket; sampleIdx += 1) {
              const fixture = generateProbeFixture({
                assetType,
                targetEstTokens: sizeTokens,
                bucket,
                seed: matrix.sampling.baseSeed,
                sampleIndex: sampleIdx,
                divisor: DEFAULT_ESTIMATOR_DIVISOR
              });

              let mcpTool = "";
              let mcpArgs: Record<string, unknown> = {};
              let prompt = "";

              if (assetType === "wiki") {
                const key = `probe/doc-${comboId}-${sizeTokens}-${bucket}-${sampleIdx}.md`;
                const content = `---\ntitle: Probe ${sizeTokens}\nallowed_roles: [probe_reader]\n---\n\n${fixture.rawText}`;
                writeFileSync(path.join(projectRoot, "wiki", key), content, "utf8");
                mcpTool = "wiki_get";
                mcpArgs = { key };
                prompt = `Call Lucy MCP tool wiki_get with key="${key}". Find the exact FACT-... code for "${fixture.needleKey}" in the returned content and reply with ONLY that FACT-... code (no other text).`;
              } else if (assetType === "skill") {
                const skillName = `probe-skill-${comboId}-${sizeTokens}-${bucket}-${sampleIdx}`;
                const skillText = fixture.rawText
                  .replace(/name: probe-skill-\d+/, `name: ${skillName}`)
                  .replace(/roles_allowed: \[lucy_admin\]/, `roles_allowed: [probe_reader]`);
                writeFileSync(
                  path.join(projectRoot, "skills", "domains", "probe", `${skillName}.skill.md`),
                  skillText,
                  "utf8"
                );
                invalidateSkillsCache();
                mcpTool = "skill_get";
                mcpArgs = { skill_name: skillName };
                prompt = `Call Lucy MCP tool skill_get with skill_name="${skillName}". Find the exact FACT-... code for "${fixture.needleKey}" in the returned content and reply with ONLY that FACT-... code (no other text).`;
              } else {
                currentYamlContent = fixture.rawText;
                mcpTool = "data_schema_get";
                mcpArgs = { connectionId: "probe-mysql", sourceName: "uat374_probe_tbl" };
                prompt = `Call Lucy MCP tool data_schema_get with connectionId="probe-mysql" and sourceName="uat374_probe_tbl". Find the exact FACT-... code for "${fixture.needleKey}" in the returned content and reply with ONLY that FACT-... code (no other text).`;
              }

              // Layer 2 verification directly against real Lucy MCP proxy
              const l2 = await callLucyMcp(mcpUrl, PROBE_TOKEN, mcpTool, mcpArgs);
              const l2Loc = locateNeedleBucket(l2.text, fixture.needleValue);

              let cli;
              let parsed: {
                model: string | null;
                finalText: string | null;
                inputTokens: number | null;
                hostTruncated: boolean;
                observed: boolean;
                toolResultBytes?: number | null;
                toolsCalled?: string[];
              };

              if (comboId === "claude-deepseek") {
                cli = await execBin(
                  "claude",
                  [
                    "-p",
                    prompt,
                    "--model",
                    combo.model,
                    "--output-format",
                    "stream-json",
                    "--verbose",
                    "--no-session-persistence",
                    "--permission-mode",
                    "bypassPermissions",
                    "--max-turns",
                    "4",
                    "--disallowed-tools",
                    "Bash,Read,Grep,Glob,Edit,Write,WebFetch,WebSearch,Agent,NotebookEdit",
                    "--mcp-config",
                    claudeMcpConfigPath,
                    "--strict-mcp-config"
                  ],
                  { timeoutMs, cwd: emptyCwd }
                );
                parsed = parseClaudeStreamJson(cli.stdout);
              } else if (comboId === "codex-gpt") {
                cli = await execBin(
                  "codex",
                  [
                    "-a",
                    "never",
                    "exec",
                    "-s",
                    "read-only",
                    "-C",
                    emptyCwd,
                    "--skip-git-repo-check",
                    "--ephemeral",
                    "--json",
                    "-m",
                    combo.model,
                    prompt
                  ],
                  { timeoutMs, cwd: emptyCwd, env: { CODEX_HOME: codexHome } }
                );
                parsed = parseCodexJsonl(cli.stdout, combo.model);
              } else if (comboId === "kimi-k32") {
                cli = await execBin(
                  combo.cliBinary || "/Users/forrest/.kimi-code/bin/kimi",
                  [
                    "-p",
                    prompt,
                    "-m",
                    combo.model,
                    "--output-format",
                    "stream-json"
                  ],
                  {
                    timeoutMs,
                    cwd: emptyCwd,
                    env: {
                      KIMI_CODE_TRUST_WORKSPACE: "1",
                      LUCY_UAT_TOKEN: PROBE_TOKEN
                    }
                  }
                );
                parsed = parseKimiStreamJson(cli.stdout, combo.model);
              } else {
                cli = await execBin(
                  "grok",
                  [
                    "-p",
                    prompt,
                    "--cwd",
                    emptyCwd,
                    "--model",
                    combo.model,
                    "--output-format",
                    "stream-json",
                    "--no-memory",
                    "--always-approve",
                    "--max-turns",
                    "4",
                    "--disallowed-tools",
                    "Bash,Read,Grep,Glob,Edit,Write,WebFetch,WebSearch"
                  ],
                  { timeoutMs, cwd: emptyCwd }
                );
                parsed = parseGrokStreamJson(cli.stdout);
              }

              const matched = Boolean(parsed.finalText && parsed.finalText.includes(fixture.needleValue));
              const row = {
                comboId,
                assetType,
                sizeTokens,
                bucket,
                sampleIndex: sampleIdx,
                needleValue: fixture.needleValue,
                layer1: { bytes: fixture.layer1.bytes, estTokens: fixture.layer1.estTokens },
                layer2: {
                  ok: l2.ok,
                  bytes: l2.bytes,
                  estTokens: estimateTokens(l2.text, DEFAULT_ESTIMATOR_DIVISOR).estTokens,
                  needleFound: l2Loc.found,
                  actualBucket: l2Loc.actualBucket
                },
                layer3: {
                  exitCode: cli.exitCode,
                  timedOut: cli.timedOut,
                  durationMs: cli.durationMs,
                  evidenceLevel: parsed.observed ? "observed" : "verifiable_estimate",
                  resolvedModel: parsed.model,
                  inputTokens: parsed.inputTokens,
                  toolResultBytes: parsed.toolResultBytes ?? null,
                  toolsCalled: parsed.toolsCalled ?? null,
                  hostTruncated: parsed.hostTruncated,
                  answer: parsed.finalText,
                  matched
                }
              };
              probeResults.push(row);
              console.log(
                `  [${comboId} ${assetType} ${sizeTokens} ${bucket}] L1=${row.layer1.estTokens}t L2=${row.layer2.estTokens}t(needle=${l2Loc.found}) -> L3 match=${matched} hostTrunc=${parsed.hostTruncated} inTok=${parsed.inputTokens} resB=${parsed.toolResultBytes ?? "-"} tools=${JSON.stringify(parsed.toolsCalled ?? [])} (${cli.durationMs}ms)`
              );
            }
          }
        }
      }
    }

    const summary = {
      executedAt: new Date().toISOString(),
      requestedCombos,
      comboStatuses,
      rungs,
      buckets,
      samplesPerBucket,
      probeResults
    };
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(summary, null, 2), "utf8");
    console.log(`[probe] Saved multi-agent live report to ${outPath}`);
  } finally {
    if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = prevRoot;
    if (prevContent === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = prevContent;
    if (prevUpstream === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
    else process.env.LUCY_PROXY_UPSTREAM_PORT = prevUpstream;
    if (prevInternal === undefined) delete process.env.KTX_INTERNAL_TOKEN;
    else process.env.KTX_INTERNAL_TOKEN = prevInternal;
    await new Promise<void>((r) => proxyServer.close(() => r()));
    await new Promise<void>((r) => upstreamServer.close(() => r()));
    rmSync(projectRoot, { recursive: true, force: true });
    rmSync(emptyCwd, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
