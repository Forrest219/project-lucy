#!/usr/bin/env tsx
/**
 * REQ-0374 T2 — 方案 A 正式并发可断点续跑探针（单组合进程隔离，支持 Phase 1 阶梯 + Phase 2 全局二分）。
 *
 * 用法：
 *   tsx scripts/capacity/run-formal-sweep.mts --combo claude-deepseek --checkpoint inbox/req0374-formal-claude-deepseek.jsonl
 *   tsx scripts/capacity/run-formal-sweep.mts --combo claude-deepseek --sizes 22500 --checkpoint inbox/req0374-formal-claude-deepseek.jsonl
 */
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import {
  appendFileSync,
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
  BUCKET_MAX_ATTEMPTS,
  BUCKET_VALID_TARGET,
  CAPACITY_LADDER_RUNGS,
  DEFAULT_ESTIMATOR_DIVISOR,
  estimateTokens,
  passesCell,
  type CapacityAssetKind,
  type NeedleBucket,
  type ProbeCellResult
} from "../../webui/shared/context-capacity.ts";
import {
  DEFAULT_MATRIX_PATH,
  generateProbeFixture,
  locateNeedleBucket,
  parseClaudeStreamJson
} from "./probe.mjs";
import { parseCodexJsonl, parseKimiStreamJson } from "./run-multi-agent-probe.mts";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, "../..");
const PROBE_TOKEN = randomBytes(24).toString("hex");
const LOCAL_BYPASS_TOOL_RE = /^(Grep|Bash|Shell|Read|ReadFile|Glob|shell:)/i;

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

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, idx: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const idx = next++;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx]!, idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

interface StoredCell extends ProbeCellResult {
  failureCounts: Record<string, number>;
  samples: Array<Record<string, unknown>>;
  completedAt: string;
}

function loadCheckpointMap(checkpointPath: string): Map<string, StoredCell> {
  const map = new Map<string, StoredCell>();
  if (!existsSync(checkpointPath)) return map;
  const lines = readFileSync(checkpointPath, "utf8").split("\n").filter((l) => l.trim().length > 0);
  for (const line of lines) {
    try {
      const obj = JSON.parse(line) as StoredCell;
      if (obj && obj.comboId && obj.assetType && obj.sizeTokens) {
        map.set(`${obj.comboId}|${obj.assetType}|${obj.sizeTokens}`, obj);
      }
    } catch {
      // ignore partial line
    }
  }
  return map;
}

async function main() {
  const cliArgs = process.argv.slice(2);
  const comboId = parseArg(cliArgs, "--combo", "");
  if (!comboId) {
    console.error("Missing --combo <claude-deepseek|codex-gpt|kimi-k32>");
    process.exit(2);
  }
  const concurrency = Math.max(1, Number(parseArg(cliArgs, "--concurrency", "3")));
  const timeoutMs = Number(parseArg(cliArgs, "--timeout-ms", "120000"));
  const explicitSizesRaw = parseArg(cliArgs, "--sizes", "");
  const explicitSizes = explicitSizesRaw
    ? explicitSizesRaw.split(",").map((x) => Number(x.trim())).filter((n) => Number.isFinite(n) && n > 0)
    : null;
  const checkpointPath = parseArg(
    cliArgs,
    "--checkpoint",
    path.join(REPO_ROOT, `inbox/req0374-formal-${comboId}.jsonl`)
  );

  const matrix = JSON.parse(readFileSync(DEFAULT_MATRIX_PATH, "utf8"));
  const combo = matrix.combos.find((c: { id: string }) => c.id === comboId);
  if (!combo) {
    console.error(`Combo not found in probe-matrix.json: ${comboId}`);
    process.exit(2);
  }

  const validPerBucket = matrix.sampling?.validPerBucket ?? BUCKET_VALID_TARGET;
  const maxAttemptsPerBucket = matrix.sampling?.maxAttemptsPerBucket ?? BUCKET_MAX_ATTEMPTS;
  const baseSeed = matrix.sampling?.baseSeed ?? 20270101;
  const buckets: NeedleBucket[] = ["front", "mid", "tail"];
  const assetTypes: CapacityAssetKind[] = matrix.assetTypes;

  // Pre-register 18 synthetic probe tables (3 buckets x 6 max attempts) for concurrency-safe YAML serving
  const probeTableNames: string[] = [];
  for (const b of buckets) {
    for (let a = 1; a <= maxAttemptsPerBucket; a += 1) {
      probeTableNames.push(`uat374_${b}_${a}`);
    }
  }
  const yamlBySource = new Map<string, string>();

  const projectRoot = mkdtempSync(path.join(os.tmpdir(), `lucy-formal-${comboId}-`));
  const emptyCwd = mkdtempSync(path.join(os.tmpdir(), `lucy-formal-cwd-${comboId}-`));
  const prevRoot = process.env.KTX_PROJECT_ROOT;
  const prevContent = process.env.LUCY_CONTENT_ROOT;
  const prevUpstream = process.env.LUCY_PROXY_UPSTREAM_PORT;
  const prevInternal = process.env.KTX_INTERNAL_TOKEN;
  const prevQBudget = process.env.LUCY_QUESTION_BUDGET;

  mkdirSync(path.join(projectRoot, "webui", "config"), { recursive: true });
  mkdirSync(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  mkdirSync(path.join(projectRoot, "wiki", "probe"), { recursive: true });
  mkdirSync(path.join(projectRoot, "skills", "domains", "probe"), { recursive: true });
  mkdirSync(path.join(projectRoot, "semantic-layer", "probe-mysql", "_schema"), { recursive: true });

  const schemaTablesYaml = probeTableNames
    .map(
      (t) =>
        `  ${t}:\n    table: probe_db.${t}\n    columns:\n      - name: id\n        type: number\n        pk: true`
    )
    .join("\n");
  writeFileSync(
    path.join(projectRoot, "semantic-layer", "probe-mysql", "_schema", "probe_db.yaml"),
    `tables:\n${schemaTablesYaml}\n`
  );
  writeFileSync(
    path.join(projectRoot, "ktx.yaml"),
    `connections:\n  probe-mysql:\n    driver: mysql\n    database: probe_db\n    schemas:\n      - probe_db\n    enabled_tables:\n${probeTableNames.map((t) => `      - probe_db.${t}`).join("\n")}\n`
  );
  writeFileSync(
    path.join(projectRoot, "webui", "config", "data-qa-instructions.md"),
    "# Probe Instructions\nUse Lucy MCP tools directly and answer concisely.\n"
  );
  writeFileSync(
    path.join(projectRoot, "webui", "config", "access.yaml"),
    `roles:
  probe_reader:
    description: Synthetic probe reader with full access to uat374 probe tables, wiki, and skills
    allow:
      connections:
        - probe-mysql
      tableSelectors:
        - connection: probe-mysql
          schema: probe_db
          names:
${probeTableNames.map((t) => `            - ${t}`).join("\n")}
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

  // Upstream mock KTX serving per-table YAML safely under concurrency
  const upstreamServer = createServer(async (req, res) => {
    const body = await readBody(req);
    let parsed: { id?: unknown; method?: string; params?: { arguments?: Record<string, unknown> } } = {};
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
            tools: [{ name: "sl_read_source", description: "Read source schema", inputSchema: { type: "object" } }]
          }
        })
      );
      return;
    }
    if (parsed.method === "tools/call") {
      const rawSrc = String(parsed.params?.arguments?.sourceName ?? "");
      const shortName = rawSrc.includes(".") ? rawSrc.split(".").pop()! : rawSrc;
      const content = yamlBySource.get(shortName) ?? yamlBySource.get(rawSrc) ?? `table: ${rawSrc}\ncolumns: []\n`;
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id ?? 3,
          result: { content: [{ type: "text", text: content }] }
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
  process.env.LUCY_QUESTION_BUDGET = "off";

  const { buildProxy } = await import("../../webui/server/proxy/mcp-proxy.ts");
  const { invalidateSkillsCache } = await import("../../webui/server/skills/loader.ts");

  const built = buildProxy();
  const proxyServer = built.server;
  await new Promise<void>((r) => proxyServer.listen(0, "127.0.0.1", () => r()));
  const proxyPort = (proxyServer.address() as AddressInfo).port;
  const mcpUrl = `http://127.0.0.1:${proxyPort}/mcp`;

  // Per-combo isolated CLI configs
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

  const codexHome = path.join(projectRoot, "codex-home");
  mkdirSync(codexHome, { recursive: true });
  const realCodexAuth = path.join(os.homedir(), ".codex", "auth.json");
  if (existsSync(realCodexAuth)) {
    symlinkSync(realCodexAuth, path.join(codexHome, "auth.json"));
  }
  writeFileSync(
    path.join(codexHome, "config.toml"),
    `model = "${combo.model}"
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

  const checkpointMap = loadCheckpointMap(checkpointPath);
  mkdirSync(path.dirname(checkpointPath), { recursive: true });

  async function executeOneSample(
    assetType: CapacityAssetKind,
    sizeTokens: number,
    bucket: NeedleBucket,
    attempt: number
  ) {
    const fixture = generateProbeFixture({
      assetType,
      targetEstTokens: sizeTokens,
      bucket,
      seed: baseSeed,
      sampleIndex: attempt,
      divisor: DEFAULT_ESTIMATOR_DIVISOR
    });

    let mcpTool = "";
    let mcpArgs: Record<string, unknown> = {};
    let prompt = "";

    if (assetType === "wiki") {
      const key = `probe/doc-${comboId}-${sizeTokens}-${bucket}-${attempt}.md`;
      const content = `---\ntitle: Probe ${sizeTokens}\nallowed_roles: [probe_reader]\n---\n\n${fixture.rawText}`;
      writeFileSync(path.join(projectRoot, "wiki", key), content, "utf8");
      mcpTool = "wiki_get";
      mcpArgs = { key };
      prompt = `Call Lucy MCP tool wiki_get with key="${key}". Find the exact FACT-... code for "${fixture.needleKey}" in the returned content and reply with ONLY that FACT-... code (no other text).`;
    } else if (assetType === "skill") {
      const skillName = `probe-skill-${comboId}-${sizeTokens}-${bucket}-${attempt}`;
      const skillPath = path.join(projectRoot, "skills", "domains", "probe", `${skillName}.skill.md`);
      if (!existsSync(skillPath)) {
        const skillText = fixture.rawText
          .replace(/name: probe-skill-\d+/, `name: ${skillName}`)
          .replace(/roles_allowed: \[lucy_admin\]/, `roles_allowed: [probe_reader]`);
        writeFileSync(skillPath, skillText, "utf8");
        invalidateSkillsCache();
      }
      mcpTool = "skill_get";
      mcpArgs = { skill_name: skillName };
      prompt = `Call Lucy MCP tool skill_get with skill_name="${skillName}". Find the exact FACT-... code for "${fixture.needleKey}" in the returned content and reply with ONLY that FACT-... code (no other text).`;
    } else {
      const sourceName = `uat374_${bucket}_${attempt}`;
      yamlBySource.set(sourceName, fixture.rawText);
      mcpTool = "data_schema_get";
      mcpArgs = { connectionId: "probe-mysql", sourceName };
      prompt = `Call Lucy MCP tool data_schema_get with connectionId="probe-mysql" and sourceName="${sourceName}". Find the exact FACT-... code for "${fixture.needleKey}" in the returned content and reply with ONLY that FACT-... code (no other text).`;
    }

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
    } else {
      cli = await execBin(
        combo.cliBinary || "/Users/forrest/.kimi-code/bin/kimi",
        ["-p", prompt, "-m", combo.model, "--output-format", "stream-json"],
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
    }

    const localBypass = Boolean(
      parsed.toolsCalled && parsed.toolsCalled.some((t) => LOCAL_BYPASS_TOOL_RE.test(t))
    );
    const effectiveHostTruncated = parsed.hostTruncated || localBypass;

    let excluded = false;
    let passed = false;
    let failureKind: string | null = null;

    if (!l2.ok || !l2.text) {
      failureKind = "missing_layer2_evidence";
    } else if (!l2Loc.found) {
      excluded = true;
      failureKind = "projection_loss";
    } else if (cli.timedOut) {
      failureKind = "timeout";
    } else if (!parsed.observed) {
      failureKind = "unobservable_layer3";
    } else if (effectiveHostTruncated) {
      failureKind = "host_truncation";
    } else if (cli.exitCode !== 0 && !parsed.finalText) {
      failureKind = "tool_error";
    } else if (parsed.finalText && parsed.finalText.includes(fixture.needleValue)) {
      passed = true;
    } else {
      failureKind = "model_miss";
    }

    return {
      sessionId: `s-${comboId}-${assetType}-${sizeTokens}-${bucket}-${attempt}`,
      bucket,
      attempt,
      excluded,
      passed,
      failureKind,
      durationMs: cli.durationMs,
      layer1Bytes: fixture.layer1.bytes,
      layer2Bytes: l2.bytes,
      layer2EstTokens: estimateTokens(l2.text, DEFAULT_ESTIMATOR_DIVISOR).estTokens,
      layer3EvidenceLevel: parsed.observed ? "observed" : "verifiable_estimate",
      resolvedModel: parsed.model,
      inputTokens: parsed.inputTokens,
      hostTruncated: effectiveHostTruncated,
      localBypass,
      toolsCalled: parsed.toolsCalled ?? []
    };
  }

  async function runCell(assetType: CapacityAssetKind, sizeTokens: number): Promise<StoredCell> {
    const key = `${comboId}|${assetType}|${sizeTokens}`;
    const cached = checkpointMap.get(key);
    if (cached) {
      const pass = passesCell(cached);
      console.log(
        `[${comboId}] CACHED ${assetType}@${sizeTokens}: pass=${pass} f=${cached.buckets.front.failures}/${cached.buckets.front.valid} m=${cached.buckets.mid.failures}/${cached.buckets.mid.valid} t=${cached.buckets.tail.failures}/${cached.buckets.tail.valid}`
      );
      return cached;
    }

    // Pre-write all initial 5 samples per bucket for skill/wiki so concurrent reads never race on cache invalidation
    const initialTasks: Array<{ bucket: NeedleBucket; attempt: number }> = [];
    for (const b of buckets) {
      for (let a = 1; a <= validPerBucket; a += 1) {
        initialTasks.push({ bucket: b, attempt: a });
      }
    }

    if (assetType === "skill") {
      for (const t of initialTasks) {
        const fixture = generateProbeFixture({
          assetType,
          targetEstTokens: sizeTokens,
          bucket: t.bucket,
          seed: baseSeed,
          sampleIndex: t.attempt,
          divisor: DEFAULT_ESTIMATOR_DIVISOR
        });
        const skillName = `probe-skill-${comboId}-${sizeTokens}-${t.bucket}-${t.attempt}`;
        const skillText = fixture.rawText
          .replace(/name: probe-skill-\d+/, `name: ${skillName}`)
          .replace(/roles_allowed: \[lucy_admin\]/, `roles_allowed: [probe_reader]`);
        writeFileSync(
          path.join(projectRoot, "skills", "domains", "probe", `${skillName}.skill.md`),
          skillText,
          "utf8"
        );
      }
      invalidateSkillsCache();
    }

    const initialOutcomes = await mapWithConcurrency(initialTasks, concurrency, (t) =>
      executeOneSample(assetType, sizeTokens, t.bucket, t.attempt)
    );

    const failureCounts: Record<string, number> = {
      projection_loss: 0,
      lucy_truncation: 0,
      host_truncation: 0,
      model_miss: 0,
      tool_error: 0,
      timeout: 0,
      missing_layer2_evidence: 0,
      unobservable_layer3: 0
    };
    const samples: Array<Record<string, unknown>> = [...initialOutcomes];

    const bucketStats: Record<NeedleBucket, { valid: number; attempts: number; failures: number }> = {
      front: { valid: 0, attempts: 0, failures: 0 },
      mid: { valid: 0, attempts: 0, failures: 0 },
      tail: { valid: 0, attempts: 0, failures: 0 }
    };

    for (const out of initialOutcomes) {
      const st = bucketStats[out.bucket];
      st.attempts += 1;
      if (out.failureKind && out.failureKind in failureCounts) failureCounts[out.failureKind]! += 1;
      if (!out.excluded) {
        st.valid += 1;
        if (!out.passed) st.failures += 1;
      }
    }

    // Replenish ONLY projection_loss up to maxAttemptsPerBucket
    for (const b of buckets) {
      const st = bucketStats[b];
      while (st.valid < validPerBucket && st.attempts < maxAttemptsPerBucket) {
        st.attempts += 1;
        const out = await executeOneSample(assetType, sizeTokens, b, st.attempts);
        samples.push(out);
        if (out.failureKind && out.failureKind in failureCounts) failureCounts[out.failureKind]! += 1;
        if (!out.excluded) {
          st.valid += 1;
          if (!out.passed) st.failures += 1;
        }
      }
    }

    const cell: StoredCell = {
      comboId,
      assetType,
      sizeTokens,
      buckets: bucketStats,
      failureCounts,
      samples,
      completedAt: new Date().toISOString()
    };

    appendFileSync(checkpointPath, JSON.stringify(cell) + "\n", "utf8");
    checkpointMap.set(key, cell);
    const pass = passesCell(cell);
    const failSummary = Object.entries(failureCounts)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${k}=${n}`)
      .join(",");
    console.log(
      `[${comboId}] DONE ${assetType}@${sizeTokens}: pass=${pass} f=${stStr(cell.buckets.front)} m=${stStr(cell.buckets.mid)} t=${stStr(cell.buckets.tail)} ${failSummary ? `[${failSummary}]` : ""}`
    );
    return cell;
  }

  function stStr(s: { valid: number; attempts: number; failures: number }) {
    return `${s.valid - s.failures}/${s.valid}`;
  }

  try {
    console.log(
      `[${comboId}] Formal sweep start: mcp=${mcpUrl} concurrency=${concurrency} sizes=${explicitSizes ? explicitSizes.join(",") : "phase1-ladder"} checkpoint=${checkpointPath}`
    );

    if (explicitSizes) {
      for (const assetType of assetTypes) {
        for (const sz of explicitSizes) {
          await runCell(assetType, sz);
        }
      }
    } else {
      for (const assetType of assetTypes) {
        let firstFailIdx = -1;
        for (let i = 0; i < CAPACITY_LADDER_RUNGS.length; i += 1) {
          if (firstFailIdx !== -1 && i > firstFailIdx + 2) break;
          const rung = CAPACITY_LADDER_RUNGS[i]!;
          const cell = await runCell(assetType, rung);
          if (firstFailIdx === -1 && !passesCell(cell)) {
            firstFailIdx = i;
          }
        }
      }
    }

    console.log(`[${comboId}] Sweep complete.`);
  } finally {
    if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = prevRoot;
    if (prevContent === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = prevContent;
    if (prevUpstream === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
    else process.env.LUCY_PROXY_UPSTREAM_PORT = prevUpstream;
    if (prevInternal === undefined) delete process.env.KTX_INTERNAL_TOKEN;
    else process.env.KTX_INTERNAL_TOKEN = prevInternal;
    if (prevQBudget === undefined) delete process.env.LUCY_QUESTION_BUDGET;
    else process.env.LUCY_QUESTION_BUDGET = prevQBudget;
    await new Promise<void>((r) => proxyServer.close(() => r()));
    await new Promise<void>((r) => upstreamServer.close(() => r()));
    rmSync(projectRoot, { recursive: true, force: true });
    rmSync(emptyCwd, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
