#!/usr/bin/env node
/**
 * REQ-0218 — IQC-v043 phase smoke for environment-gated fixtures.
 *
 * The strict suite runs one stack. Budget scope/off and privacy-off are
 * process-environment switches. Recreate only the isolated Lucy service,
 * preserving the demo database and restoring the baseline in finally.
 */
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  IqcMcpClient,
  dockerInspect,
  loadIdentityTokens,
  lucyContainerName,
  sqliteQuery,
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
  ...Object.fromEntries(["stable", "legacy"].flatMap(scope =>
    ["threshold", "automatic", "reopen", "automatic-reopen"].map(kind => {
      const auto = kind.startsWith("automatic");
      const reopen = kind.endsWith("reopen");
      const name = scope === "stable" && kind === "threshold" ? "budget-threshold" : scope + "-" + kind;
      return [name, {
        scope, auto, expectedMode: reopen ? "new_question" : "continue",
        env: {
          LUCY_BUDGET_AUTO_ESCAPE: auto ? "1" : "0", LUCY_QUESTION_BUDGET_SCOPE: scope,
          ...(reopen ? { QUESTION_BUDGET_MAX_CONTINUATIONS_WHEN_BEGIN_INACTIVE: "0" } : {})
        },
        description: scope + " inactive budget: " + kind
      }];
    })
  ))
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
    LUCY_DEMO_WEBUI_HOST_PORT: "127.0.0.1:" + (ports.webui ?? 56118),
    LUCY_DEMO_PROXY_HOST_PORT: "127.0.0.1:" + (ports.proxy ?? 58118),
    LUCY_DEMO_MYSQL_HOST_PORT: "127.0.0.1:" + (ports.mysql ?? 54118),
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
    ["compose", ...composeFiles(manifest, phaseOverride), "-p", project, ...args],
    { env: composeEnv(manifest), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
}

async function waitReady(manifest, label) {
  const health = await waitHealthReady(manifest.environment.webuiUrl, { timeoutMs: 240_000 });
  if (!health.ok) throw new Error(`${label}_health_not_ready`);
  return health.health;
}

async function recreateLucy(manifest, phaseOverride = null) {
  runCompose(manifest, ["up", "-d", "--no-build", "--no-deps", "--force-recreate", "lucy"], phaseOverride);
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

// SC-T1 / SC-E1: 60 successful heavy queries, the first stop is #61.
// The earlier 57-call observation remains a fourth-attempt control.
const FIRST_STOP = 61;
const WARMUP = FIRST_STOP - 3;

export function judgeBudgetBoundary({ warm, attempts, declaration, retry, nextMode, after,
  expectedMode = "continue", auto = false, windowChanged }) {
  const stopOrdinal = attempts.findIndex(a => a.exhausted) + 1;
  const continuous = [57, WARMUP].includes(warm) && warm + stopOrdinal === FIRST_STOP
    && attempts.length === stopOrdinal && attempts.every((a, i) =>
      a.calls === Math.min(warm + i + 1, FIRST_STOP - 1)
      && (i + 1 === stopOrdinal ? !a.success && a.exhausted : a.success && !a.exhausted));
  const automatic = auto && windowChanged === true && warm === WARMUP && attempts.length === 3
    && attempts.every((a, i) => a.success && !a.exhausted && a.calls === (i === 2 ? 1 : warm + i + 1));
  return {
    continuous, stopOrdinal: stopOrdinal || null, automatic,
    thirdStopped: continuous && stopOrdinal === 3,
    recovered: continuous && nextMode === expectedMode && declaration === true && retry === true && after === 1
  };
}

/** Real inactive scope. Keep credentials in memory, never write counters. */
export async function runBudgetBoundary(client, container, scope, { auto = false, expectedMode = "continue" } = {}) {
  const tag = "iqc-b-" + randomUUID();
  client.sessionId = tag;
  const begin = await client.call("lucy_begin_question", { intentSummary: tag, question: tag }, { id: tag + "-begin" });
  const turn = begin.payload.parsed?.correlationKey;
  if (!turn || begin.payload.isError) throw new Error("budget_missing_registered_turn");
  const headers = { "x-lucy-turn-id": turn };
  const query = (i, suffix = "") => client.call("lucy_query",
    { ...QUERY_ARGS, question: "IQC budget " + i }, { id: tag + "-" + i + suffix, headers });
  const success = r => r.status === 200 && !!r.json?.result && !r.payload.isError
    && !r.payload.parsed?.reason && Array.isArray(r.payload.parsed?.rows);
  let confirmedKey;
  function state() {
    const rows = sqliteQuery(container, "audit",
      "SELECT scope_key, calls, window_id, round, generation, continuations, continuation_policy FROM question_budget_state " +
      "WHERE scope_key LIKE ? OR scope_key = ?",
      [(scope === "legacy" ? "scope:" : "bq:") + "%:" + tag, scope === "legacy" ? "turn:" + turn : null]);
    if (rows.length !== 1 || rows[0].continuation_policy !== "inactive") throw new Error("budget_scope_unconfirmed");
    confirmedKey ??= rows[0].scope_key;
    if (confirmedKey !== rows[0].scope_key) throw new Error("budget_scope_changed");
    return rows[0];
  }
  for (let i = 1; i <= WARMUP; i++) {
    if (!success(await query(i))) throw new Error("budget_warmup_failed_" + i);
    if (i === 1 && state().calls !== 1) throw new Error("budget_scope_not_fresh");
  }
  const before = state();
  const sample = { scope, auto, expectedMode, keyKind: confirmedKey.split(":")[0], warm: before.calls, attempts: [] };
  // D11: five registrations in the same live session must not move the budget.
  sample.unchangedBegins = 0;
  for (let n = 1; n <= 5; n++) {
    const id = tag + "-register-" + n;
    const r = await client.call("lucy_begin_question", { question: id, intentSummary: id }, { id });
    if (r.status === 200 && !r.payload.isError && r.payload.parsed?.ok && r.payload.parsed.correlationKey
      && JSON.stringify(state()) === JSON.stringify(before)) sample.unchangedBegins++;
  }
  for (let i = WARMUP + 1; i <= FIRST_STOP; i++) {
    const response = await query(i);
    const payload = response.payload.parsed;
    const exhausted = payload?.reason === "question_budget_exhausted";
    const current = state();
    sample.attempts.push({ calls: current.calls, success: success(response), exhausted });
    if (auto && exhausted) break;
    if (exhausted) {
      sample.nextMode = payload.next_step?.mode;
      if (payload.next_step?.action !== "lucy_continue_question" || sample.nextMode !== expectedMode || !payload.continueToken) break;
      const declaration = await client.call("lucy_continue_question", {
        mode: sample.nextMode, token: payload.continueToken
      }, { id: tag + "-continue", headers });
      sample.declaration = declaration.status === 200 && declaration.payload.parsed?.ok === true && declaration.payload.parsed?.declared === true && !declaration.payload.isError;
      const reason = declaration.payload.parsed?.reason ?? declaration.json?.result?.data?.reason;
      sample.declarationError = ["not_exhausted", "mismatch"].includes(reason) ? reason : null;
      sample.retry = success(await query(i, "-retry"));
      break;
    }
    if (!success(response)) break;
  }
  const final = state();
  sample.after = final.calls;
  sample.windowChanged = final.window_id === before.window_id + 1 && final.generation === before.generation + 1
    && (expectedMode === "new_question"
      ? final.round === before.round + 1 && final.continuations === 0
      : final.round === before.round && final.continuations === before.continuations + 1);
  const judgment = judgeBudgetBoundary(sample);
  return { ...sample, ...judgment, recovered: judgment.recovered && sample.windowChanged };
}

export async function runPhaseCase(manifest, phaseName, tokens) {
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
  if (phase.scope) {
    const sample = await runBudgetBoundary(client, container, phase.scope, phase);
    const checks = [
      { name: "five_registrations_preserve_window", ok: sample.unchangedBegins === 5 },
      ...(phase.auto ? [{ name: "automatic_rollover_at_61", ok: sample.automatic }] : [
        { name: "budget_scope_continuous", ok: sample.continuous },
        { name: "third_call_budget_stop", ok: sample.thirdStopped },
        { name: "inactive_" + phase.expectedMode + "_restores_query", ok: sample.recovered }
      ])
    ];
    const ok = checks.every(c => c.ok);
    return { phase: phaseName, description: phase.description, env: phase.env, checks, sample,
      ok, status: ok ? "PASS" : "FAIL", reason: ok ? null : checks.find(c => !c.ok).name };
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
  if (!Object.hasOwn(PHASES, phase)) throw new Error(`unknown_phase:${phase}`);
  const { projectName, mcpUrl, webuiUrl } = manifest.environment;
  const env = composeEnv(manifest);
  const target = dockerInspect(lucyContainerName(manifest));
  const bound = (port, url) => target.NetworkSettings.Ports[port]?.some(p =>
    p.HostIp === "127.0.0.1" && url === "http://127.0.0.1:" + p.HostPort);
  if (!/^lucy-(trace-|iqc-)/.test(projectName) || !composeFiles(manifest).length
    || target.Config.Labels["com.docker.compose.project"] !== projectName
    || target.Config.Labels["com.docker.compose.service"] !== "lucy"
    || mcpUrl !== "http://" + env.LUCY_DEMO_PROXY_HOST_PORT + "/mcp"
    || webuiUrl !== "http://" + env.LUCY_DEMO_WEBUI_HOST_PORT
    || !bound("7879/tcp", mcpUrl.slice(0, -4)) || !bound("5174/tcp", webuiUrl)) {
    throw new Error("iqc_isolated_target_required");
  }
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
    const health = await recreateLucy(manifest, overridePath);
    const active = dockerInspect(lucyContainerName(manifest));
    if (active.Image !== target.Image || !Object.entries(PHASES[phase].env)
      .every(([key, value]) => active.Config.Env.includes(key + "=" + value))) {
      throw new Error("phase_environment_mismatch");
    }
    const caseResult = await runPhaseCase(manifest, phase, tokens);
    result = { projectName, imageDigest: active.Image, ok: caseResult.ok, status: caseResult.status ?? (caseResult.ok ? "PASS" : "BLOCKED"), health, ...caseResult, overridePath };
  } finally {
    await recreateLucy(manifest);
    const restored = dockerInspect(lucyContainerName(manifest));
    const setting = (instance, key) => instance.Config.Env.find(entry => entry.startsWith(key + "="));
    if (restored.Image !== target.Image || Object.keys(PHASES[phase].env)
      .some(key => setting(restored, key) !== setting(target, key))) {
      throw new Error("phase_restore_mismatch");
    }
  }
  await writeFile(path.join(out, "phase-result.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  return result;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const flags = parseArgs(process.argv.slice(2));
  if (!flags.manifest || !flags.phase || !flags.out) {
    console.error("Usage: iqc-phase-smoke.mjs --manifest <resolved.json> --phase " + Object.keys(PHASES).join("|") + " --out <dir>");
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
