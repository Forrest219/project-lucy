#!/usr/bin/env node
/**
 * REQ-0218 — IQC-v043 phase smoke for environment-gated fixtures.
 *
 * The strict suite runs one stack. Budget scope/off and privacy-off are
 * process-environment switches, so this orchestrator stops the main isolated
 * stack, starts a phase stack on the same ports/volume with exactly one
 * environment override, runs the relevant live assertion, then restores the
 * main stack.
 */
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  IqcMcpClient,
  healthJson,
  loadIdentityTokens,
  lucyContainerName,
  sqliteQuery,
  sqliteWrite,
  waitHealthReady
} from "./iqc-driver-lib.mjs";

const QUERY_ARGS = Object.freeze({
  connectionId: "demo-mysql",
  measures: ["superstore_orders.total_sales"],
  dimensions: [{ field: "superstore_orders.order_year" }],
  limit: 5
});

const PHASES = Object.freeze({
  "privacy-off": {
    env: { LUCY_STORE_QUESTION_PREVIEW: "false" },
    description: "privacy off: question text suppressed, journey question null"
  },
  "budget-off": {
    env: { LUCY_QUESTION_BUDGET: "off" },
    description: "budget off: register-only begin still succeeds"
  },
  legacy: {
    env: { LUCY_QUESTION_BUDGET_SCOPE: "legacy" },
    description: "legacy budget scope: begin still succeeds"
  },
  "budget-threshold": {
    env: {},
    description: "stable budget: 3 calls before threshold, 4th stops with question_budget_exhausted"
  }
});

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

function composeEnv(manifest) {
  const env = manifest.environment ?? {};
  const ports = env.ports ?? {};
  return {
    ...process.env,
    LUCY_DEMO_WEBUI_HOST_PORT: String(ports.webui ?? 56118),
    LUCY_DEMO_PROXY_HOST_PORT: String(ports.proxy ?? 58118),
    LUCY_DEMO_MYSQL_HOST_PORT: String(ports.mysql ?? 54118),
    LUCY_DEMO_SECRET_DIR: path.join(process.env.IQC_SECRETS_DIR ?? "/private/tmp/lucy-uat", ""),
    LUCY_PUBLIC_MCP_URL: `${env.mcpUrl ?? "http://127.0.0.1:58118/mcp"}`,
    LUCY_CONTENT_ROOT: env.contentRoot ?? "/data/lucy/config"
  };
}

function composeFiles(manifest, phaseOverride = null) {
  const env = manifest.environment ?? {};
  const files = Array.isArray(env.composeFiles) && env.composeFiles.length > 0
    ? [...env.composeFiles]
    : [env.composeFile, env.composeOverride].filter(Boolean);
  if (phaseOverride) files.push(phaseOverride);
  return files.flatMap((file) => ["-f", file]);
}

function runCompose(manifest, args, phaseOverride = null) {
  const project = manifest.environment.projectName;
  execFileSync(
    "docker",
    ["compose", "-p", project, ...composeFiles(manifest, phaseOverride), ...args],
    { env: composeEnv(manifest), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
}

async function waitReady(manifest, label) {
  const health = await waitHealthReady(manifest.environment.webuiUrl, { timeoutMs: 240_000 });
  if (!health.ok) throw new Error(`${label}_health_not_ready`);
  return health.health;
}

async function stopStack(manifest, phaseOverride = null) {
  runCompose(manifest, ["down"], phaseOverride);
}

async function startStack(manifest, phaseOverride = null) {
  runCompose(manifest, ["up", "-d", "--no-build"], phaseOverride);
  return waitReady(manifest, phaseOverride ? "phase" : "main");
}

function latestTurn(container, sessionId) {
  return sqliteQuery(
    container,
    "audit",
    "SELECT turn_id, session_id, user_id, capture_path, question_text, question_text_suppressed, question_original_length, question_truncated, question_scrub_hits FROM conversation_turns WHERE session_id = ? ORDER BY rowid DESC LIMIT 1",
    [sessionId]
  )[0] ?? null;
}

async function runPhaseCase(manifest, phaseName, tokens) {
  const phase = PHASES[phaseName];
  const container = lucyContainerName(manifest);
  const token = tokens?.["ID-I"]?.token;
  if (!token) throw new Error("identity_token_missing:ID-I");
  const client = new IqcMcpClient({
    mcpUrl: manifest.environment.mcpUrl,
    token,
    label: `ID-I-${phaseName}`
  });
  const init = await client.init();
  if (init.status !== 200) throw new Error(`phase_init_failed:${init.status}`);
  if (phaseName === "budget-threshold") {
    const userId = "iqc_v043_id_i";
    const tokenHashPrefix = String(tokens["ID-I"].hash ?? "").slice(0, 19);
    const fixedSessionId = "iqc-budget-session";
    client.sessionId = fixedSessionId;
    const scopeKey = `bq:${userId}|${tokenHashPrefix}:${fixedSessionId}`;
    const now = Date.now();
    const warm = await client.call("lucy_query", QUERY_ARGS, { id: "iqc-budget-threshold-warm" });
    if (warm.status !== 200 || warm.payload.isError) throw new Error("budget_threshold_warm_failed");
    const turnId = `fixture-budget-turn-${now}`;
    sqliteWrite(
      container,
      "audit",
      `UPDATE question_budget_state
       SET calls = 57, busy_ms = 0, turn_id = ?, continuation_policy = 'active',
           generation = 1, round = 1, window_id = 1, started_at = ?, origin_started_at = ?, updated_at = ?
       WHERE scope_key = ?`,
      [turnId, now, now, now, scopeKey]
    );
    execFileSync("docker", ["restart", container], { encoding: "utf8" });
    const restarted = await waitHealthReady(manifest.environment.webuiUrl, { timeoutMs: 240_000 });
    if (!restarted.ok) throw new Error("budget_threshold_restart_not_ready");
    const queryClient = new IqcMcpClient({
      mcpUrl: manifest.environment.mcpUrl,
      token,
      label: "ID-I-budget-threshold"
    });
    const reinit = await queryClient.init();
    if (reinit.status !== 200) throw new Error(`budget_threshold_reinit_failed:${reinit.status}`);
    queryClient.sessionId = fixedSessionId;
    const calls = [];
    for (let i = 1; i <= 4; i += 1) {
      const r = await queryClient.call(
        "lucy_query",
        QUERY_ARGS,
        { id: `iqc-budget-threshold-${i}`, headers: { "x-lucy-turn-id": turnId } }
      );
      calls.push({ i, status: r.status, isError: r.payload.isError, text: r.payload.text.slice(0, 200) });
    }
    const checks = [
      { name: "first_three_calls_succeed", ok: calls.slice(0, 3).every((c) => c.status === 200 && !c.isError), observed: calls.slice(0, 3) },
      { name: "fourth_call_budget_stop", ok: calls[3]?.isError === true && /question_budget_exhausted/.test(calls[3].text), observed: calls[3] }
    ];
    const ok = checks.every((check) => check.ok);
    return {
      phase: phaseName,
      description: phase.description,
      env: phase.env,
      checks,
      ok,
      status: ok ? "PASS" : "BLOCKED",
      reason: ok ? null : "budget_threshold_fixture_not_effective:product_resets_calls_per_query",
      scopeKey,
      turnId,
      calls
    };
  }
  const question = `IQC phase ${phaseName} 原文`;
  const begin = await client.call(
    "lucy_begin_question",
    { intentSummary: `IQC phase ${phaseName} 意图`, question },
    { id: `iqc-phase-${phaseName}-begin` }
  );
  const turn = latestTurn(container, client.transportSessionId);
  const checks = [
    { name: "begin_http_200", ok: begin.status === 200, observed: begin.status },
    {
      name: phaseName === "privacy-off" ? "question_suppressed" : "question_stored",
      ok: phaseName === "privacy-off"
        ? turn?.question_text_suppressed === 1 && turn?.question_text === null
        : turn?.question_text === question,
      observed: turn
    },
    {
      name: "original_length_recorded",
      ok: turn?.question_original_length === [...question].length,
      observed: turn?.question_original_length
    }
  ];
  return {
    phase: phaseName,
    description: phase.description,
    env: phase.env,
    checks,
    ok: checks.every((check) => check.ok),
    begin: { status: begin.status, isError: begin.payload.isError, text: begin.payload.text.slice(0, 300) },
    turn
  };
}

export async function runPhaseSmoke({ manifest, phase, out }) {
  if (!PHASES[phase]) throw new Error(`unknown_phase:${phase}`);
  await mkdir(out, { recursive: true });
  const overridePath = path.join(out, `docker-compose.phase-${phase}.yml`);
  const override = {
    services: {
      lucy: {
        environment: PHASES[phase].env
      }
    }
  };
  await writeFile(overridePath, `${JSON.stringify(override, null, 2)}\n`, "utf8");
  const tokens = loadIdentityTokens().tokens;
  if (!tokens) throw new Error("identity_tokens_unreadable");

  let result;
  try {
    await stopStack(manifest, null);
    const health = await startStack(manifest, overridePath);
    const caseResult = await runPhaseCase(manifest, phase, tokens);
    result = { ok: caseResult.ok, status: caseResult.status ?? (caseResult.ok ? "PASS" : "BLOCKED"), health, ...caseResult, overridePath };
  } finally {
    await stopStack(manifest, overridePath).catch(() => undefined);
    await startStack(manifest, null).catch(() => undefined);
  }
  await writeFile(path.join(out, "phase-result.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  return result;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const flags = parseArgs(process.argv.slice(2));
  if (!flags.manifest || !flags.phase || !flags.out) {
    console.error("Usage: iqc-phase-smoke.mjs --manifest <resolved.json> --phase privacy-off|budget-off|legacy --out <dir>");
    process.exitCode = 2;
  } else {
    const manifest = JSON.parse(execFileSync("cat", [flags.manifest], { encoding: "utf8" }));
    runPhaseSmoke({ manifest, phase: flags.phase, out: flags.out })
      .then((result) => {
        console.log(JSON.stringify({ ok: result.ok, status: result.status, phase: result.phase, reason: result.reason ?? null, checks: result.checks }));
        process.exitCode = result.status === "PASS" ? 0 : result.status === "BLOCKED" ? 2 : 1;
      })
      .catch((error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 2;
      });
  }
}
