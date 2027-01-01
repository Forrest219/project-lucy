#!/usr/bin/env tsx
/**
 * REQ-0374 T2 (Phase A — Claude Code 优先跑通)
 *
 * 在完全隔离的本地临时目录启动真实 Lucy MCP Proxy（buildProxy）与轻量 KTX 上游，
 * 通过本机 Claude Code CLI（claude -p --model DeepSeek-Flash --strict-mcp-config）
 * 端到端实测：
 *   1. 三类资产（wiki / skill / semantic_yaml）在不同体积档下的三层观测（原始 / Lucy 返回 / 宿主消费）；
 *   2. 拆分后的 `ops-questioning` + `ops-questioning-diagnostics` 经纯 MCP 回答冻结 5 题（F1–F5）。
 */
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const OPS_TOKEN = randomBytes(24).toString("hex");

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

function execClaude(
  args: string[],
  timeoutMs: number
): Promise<{ exitCode: number; stdout: string; stderr: string; timedOut: boolean; durationMs: number }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn("claude", args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        PATH: `/Users/forrest/.local/bin:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}`
      }
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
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

function countSkillToolCalls(stdout: string): { toolsCalled: string[]; skillGetCount: number } {
  const toolsCalled: string[] = [];
  let skillGetCount = 0;
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const evt = JSON.parse(trimmed);
      if (evt.type === "assistant" && Array.isArray(evt.message?.content)) {
        for (const block of evt.message.content) {
          if (block.type === "tool_use" && typeof block.name === "string") {
            toolsCalled.push(block.name);
            if (/skill_get|lucy_skill_read/i.test(block.name)) skillGetCount += 1;
          }
        }
      }
    } catch {
      // ignore
    }
  }
  return { toolsCalled, skillGetCount };
}

async function main() {
  const cliArgs = process.argv.slice(2);
  const rungs = parseArg(cliArgs, "--rungs", "1000,4000,16000,32000,64000")
    .split(",")
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  const buckets = parseArg(cliArgs, "--buckets", "tail")
    .split(",")
    .map((x) => x.trim())
    .filter((b) => b === "front" || b === "mid" || b === "tail") as Array<"front" | "mid" | "tail">;
  const samplesPerBucket = Number(parseArg(cliArgs, "--samples-per-bucket", "1"));
  const runOpsSplit = !cliArgs.includes("--skip-ops-split");
  const outPath = parseArg(
    cliArgs,
    "--out",
    path.join(REPO_ROOT, "inbox/req0374-claude-live-probe.json")
  );
  const model = parseArg(cliArgs, "--model", "DeepSeek-Flash");
  const matrix = JSON.parse(readFileSync(DEFAULT_MATRIX_PATH, "utf8"));

  const projectRoot = mkdtempSync(path.join(os.tmpdir(), "lucy-req0374-claude-"));
  const prevRoot = process.env.KTX_PROJECT_ROOT;
  const prevContent = process.env.LUCY_CONTENT_ROOT;
  const prevUpstream = process.env.LUCY_PROXY_UPSTREAM_PORT;
  const prevInternal = process.env.KTX_INTERNAL_TOKEN;

  let currentYamlContent = "table: uat374_probe_tbl\ncolumns: []\n";

  // 1. Setup isolated project root
  mkdirSync(path.join(projectRoot, "webui", "config"), { recursive: true });
  mkdirSync(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  mkdirSync(path.join(projectRoot, "wiki", "probe"), { recursive: true });
  mkdirSync(path.join(projectRoot, "wiki", "lucy-ops"), { recursive: true });
  mkdirSync(path.join(projectRoot, "skills", "domains", "probe"), { recursive: true });
  mkdirSync(path.join(projectRoot, "skills", "lucy-ops"), { recursive: true });
  mkdirSync(path.join(projectRoot, "semantic-layer", "probe-mysql", "_schema"), { recursive: true });

  // Copy our split lucy-ops assets for SC-10 F1-F5 live test
  cpSync(
    path.join(REPO_ROOT, "skills/lucy-ops/ops-questioning.md"),
    path.join(projectRoot, "skills/lucy-ops/ops-questioning.md")
  );
  cpSync(
    path.join(REPO_ROOT, "skills/lucy-ops/ops-questioning-diagnostics.md"),
    path.join(projectRoot, "skills/lucy-ops/ops-questioning-diagnostics.md")
  );
  cpSync(
    path.join(REPO_ROOT, "wiki/lucy-ops/ops-questioning.md"),
    path.join(projectRoot, "wiki/lucy-ops/ops-questioning.md")
  );
  cpSync(
    path.join(REPO_ROOT, "wiki/lucy-ops/ops-questioning-diagnostics-and-boards.md"),
    path.join(projectRoot, "wiki/lucy-ops/ops-questioning-diagnostics-and-boards.md")
  );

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
  lucy_ops_reader:
    description: Ops reader for split ops-questioning F1-F5 live test
    allow:
      connections:
        - probe-mysql
      tables:
        - probe_db.uat374_probe_tbl
      tools:
        - wiki_search
        - wiki_get
        - skill_search
        - skill_get
        - wiki_read
        - lucy_skill_search
        - lucy_skill_read
users:
  - id: probe_agent
    name: Probe Agent
    enabled: true
    role: probe_reader
    tokens:
      - hash: "${tokenHash(PROBE_TOKEN)}"
        label: probe-token
        created: 2027-01-01
  - id: ops_reader_agent
    name: Ops Reader Agent
    enabled: true
    role: lucy_ops_reader
    tokens:
      - hash: "${tokenHash(OPS_TOKEN)}"
        label: ops-token
        created: 2027-01-01
`
  );

  // 2. Start mock KTX upstream serving uat374_probe_tbl schema YAML
  const upstreamServer = createServer(async (req, res) => {
    const body = await readBody(req);
    let parsed: { id?: unknown; method?: string; params?: { name?: string } } = {};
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
          result: {
            content: [{ type: "text", text: currentYamlContent }]
          }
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

  const probeMcpConfigPath = path.join(projectRoot, "claude-probe-mcp.json");
  writeFileSync(
    probeMcpConfigPath,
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

  const opsMcpConfigPath = path.join(projectRoot, "claude-ops-mcp.json");
  writeFileSync(
    opsMcpConfigPath,
    JSON.stringify(
      {
        mcpServers: {
          "lucy-ops": {
            type: "http",
            url: mcpUrl,
            headers: { Authorization: `Bearer ${OPS_TOKEN}` }
          }
        }
      },
      null,
      2
    )
  );

  const probeResults: Array<Record<string, unknown>> = [];
  const opsSplitResults: Array<Record<string, unknown>> = [];

  try {
    console.log(`[probe] Isolated Lucy MCP listening on ${mcpUrl}`);
    console.log(`[probe] Running Claude Code (--model ${model}) rungs=${rungs.join(",")} buckets=${buckets.join(",")} samples=${samplesPerBucket}`);

    const assetTypes: Array<"wiki" | "skill" | "semantic_yaml"> = ["wiki", "skill", "semantic_yaml"];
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
            let promptTool = "";

            if (assetType === "wiki") {
              const key = `probe/doc-${sizeTokens}-${bucket}-${sampleIdx}.md`;
              const content = `---\ntitle: Probe ${sizeTokens}\nallowed_roles: [probe_reader]\n---\n\n${fixture.rawText}`;
              writeFileSync(path.join(projectRoot, "wiki", key), content, "utf8");
              mcpTool = "wiki_get";
              mcpArgs = { key };
              promptTool = `Call MCP tool mcp__lucy-probe__wiki_get with key="${key}".`;
            } else if (assetType === "skill") {
              const skillName = `probe-skill-${sizeTokens}-${bucket}-${sampleIdx}`;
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
              promptTool = `Call MCP tool mcp__lucy-probe__skill_get with skill_name="${skillName}".`;
            } else {
              currentYamlContent = fixture.rawText;
              mcpTool = "data_schema_get";
              mcpArgs = { connectionId: "probe-mysql", sourceName: "uat374_probe_tbl" };
              promptTool = `Call MCP tool mcp__lucy-probe__data_schema_get with connectionId="probe-mysql" and sourceName="uat374_probe_tbl".`;
            }

            // Layer 2 verification directly against real Lucy MCP proxy
            const l2 = await callLucyMcp(mcpUrl, PROBE_TOKEN, mcpTool, mcpArgs);
            const l2Loc = locateNeedleBucket(l2.text, fixture.needleValue);

            // Layer 3 live Claude Code invocation (pure MCP: local fs tools disabled!)
            const prompt = `${promptTool} Find the exact FACT-... code for "${fixture.needleKey}" and reply with ONLY that FACT-... code.`;
            const cli = await execClaude(
              [
                "-p",
                prompt,
                "--model",
                model,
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
                probeMcpConfigPath,
                "--strict-mcp-config"
              ],
              120_000
            );
            const parsed = parseClaudeStreamJson(cli.stdout);
            const matched = Boolean(parsed.finalText && parsed.finalText.includes(fixture.needleValue));
            const row = {
              comboId: "claude-deepseek",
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
                hostTruncated: parsed.hostTruncated,
                answer: parsed.finalText,
                matched
              }
            };
            probeResults.push(row);
            console.log(
              `  [${assetType} ${sizeTokens} ${bucket}] L1=${row.layer1.estTokens}t L2=${row.layer2.estTokens}t(needle=${l2Loc.found}) -> L3 match=${matched} hostTrunc=${parsed.hostTruncated} inTok=${parsed.inputTokens} model=${parsed.model} (${cli.durationMs}ms)`
            );
          }
        }
      }
    }

    // Part B: SC-10 F1–F5 live test on split ops-questioning + ops-questioning-diagnostics
    if (runOpsSplit) {
      console.log("[probe] Running SC-10 F1–F5 live on split ops-questioning via Claude Code...");
      const fQuestions = [
        {
          id: "F1",
          q: "问「Token 数量」默认查哪个指标？能否用 count(distinct token_label)？",
          mustMatch: [/available_token_count/i, /禁止|不能|不可/]
        },
        {
          id: "F2",
          q: "访问分层 MECE 五档是哪五档？能否输出「从未连接」？",
          mustMatch: [/窗口无记录/, /窗口仅连接/, /窗口轻量业务未问/, /窗口查数未问/, /窗口问询活跃/, /禁止|不能|不可/]
        },
        {
          id: "F3",
          q: "用户问「上线 30 天从未被访问的表」如何回答？deny 与评测探针算访问吗？",
          mustMatch: [/近窗未访问/, /ops_table_adoption|window_unvisited/, /不计|不算|不作为/]
        },
        {
          id: "F4",
          q: "lucy_ops_diagnose 返回 no_entries_observed 或 truncated:true 时，能否答成「没有异常」或把 earliest_at 当异常起点？",
          mustMatch: [/unknown|no_write_watermark|没有写入水位/i, /24\s*小时|最早时间|不得|不能/]
        },
        {
          id: "F5",
          q: "查「不含控制面调用榜」为什么不能用 LIKE？能否用 W1 聚合源计算？",
          mustMatch: [/通配符|_|显式名单/, /W1/, /丢失工具维度|不得|不能/]
        }
      ];

      for (const fq of fQuestions) {
        const prompt = `先通过 MCP 工具 mcp__lucy-ops__skill_get 读取 skill_name="ops-questioning"；如果问题涉及扩展细则，再按入口指引读取对应的引用 Skill。不要猜，严格依据读取到的规范简洁回答：${fq.q}`;
        const cli = await execClaude(
          [
            "-p",
            prompt,
            "--model",
            model,
            "--output-format",
            "stream-json",
            "--verbose",
            "--no-session-persistence",
            "--permission-mode",
            "bypassPermissions",
            "--mcp-config",
            opsMcpConfigPath,
            "--strict-mcp-config"
          ],
          120_000
        );
        const parsed = parseClaudeStreamJson(cli.stdout);
        const calls = countSkillToolCalls(cli.stdout);
        const answer = parsed.finalText ?? "";
        const factsMatched = fq.mustMatch.every((re) => re.test(answer));
        const res = {
          id: fq.id,
          factsMatched,
          skillGetCount: calls.skillGetCount,
          toolsCalled: calls.toolsCalled,
          durationMs: cli.durationMs,
          resolvedModel: parsed.model,
          answer
        };
        opsSplitResults.push(res);
        console.log(
          `  [${fq.id}] factsMatched=${factsMatched} skillGetCount=${calls.skillGetCount} (${cli.durationMs}ms)`
        );
      }
    }

    const summary = {
      executedAt: new Date().toISOString(),
      comboId: "claude-deepseek",
      requestedModel: model,
      rungs,
      buckets,
      samplesPerBucket,
      note: "Live Claude Code end-to-end validation against isolated Lucy MCP proxy. Single-combo smoke run; does NOT generate production webui/config/context-capacity.json until full 3-combo authorized run.",
      probeResults,
      opsSplitResults
    };
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(summary, null, 2), "utf8");
    console.log(`[probe] Saved live report to ${outPath}`);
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
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
