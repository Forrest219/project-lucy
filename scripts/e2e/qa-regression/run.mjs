#!/usr/bin/env node
// 数据问答「最后一道关」回归：用真实 agent 客户端 + 直连 MCP，对照真值做问数回归，
// 记录每次问询的过程日志，分析是否存在「合理需求被拒」，并与基线对比有无体验退化。
// 用法与前置条件见 docs/runbooks/data-qa-regression-gate.md；`--help` 列出全部参数。
//
// 退出码：0 无退化；1 有退化（门禁失败）；2 环境/配置错误（未跑出结论）。
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { mcpSession } from "./lib/mcp.mjs";
import { getSuite } from "./lib/suites/index.mjs";
import { loadAdapter, probeAdapter, runAgent } from "./lib/agent.mjs";
import { compareWithBaseline, flagRun, frictionFindings, rejectionFindings, searchStats, summarizeCases, toBaseline } from "./lib/analyze.mjs";
import { makeRedactor } from "./lib/redact.mjs";
import { appendTranscript, openRunDir, writeReport } from "./lib/report.mjs";
import { assertMutationAllowed, injectUnconfirmed, reindex, restartContainer } from "./lib/scenarios.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../..");

const HELP = `数据问答回归（qa-regression）

  node scripts/e2e/qa-regression/run.mjs [选项]          （或 npm run e2e:qa-regression -- [选项]）

  --profile <名称|路径>      目标 profile，默认 doris-hive-partition（profiles/ 下）；可用逗号列出多个，或 all＝profiles/ 下全部，
                             依次各跑一个子进程（共用其余参数），退出码取最严重者；多 profile 时不能同时指定 --baseline／--mcp-url
  --repeats <n>              每个 agent 用例重复次数，默认 3
  --scenarios <列表|all>     healthy,restart,unconfirmed,recovered；默认 healthy（只读，不改被测实例）
  --only <用例列表>          只跑指定 agent 用例，如 A1,A3
  --no-agents                只跑直连 MCP 用例（秒级，不需要模型凭据）
  --adapter <名称>           agent 客户端适配器（scripts/e2e/adapters/），默认 ksxc
  --agent-concurrency <n>    并发问询数，默认 1（耗时指标在并发下不可与基线比）
  --timeout-ms <ms>          单次问询超时，默认 300000
  --mcp-url <url>            覆盖 profile.mcpUrl（或环境变量 LUCY_QA_MCP_URL）
  --tokens-file <路径>       KEY=VALUE 格式的 token 文件（0600；也可直接用环境变量）
  --out <目录>               输出根目录，默认 <仓库>/inbox/qa-regression-runs
  --baseline <路径>          对比基线，默认 baselines/<profile>.json（存在时）
  --update-baseline          用本次结果更新基线（需 --repeats >=3）
  --allow-lab-mutation       允许 restart/unconfirmed 场景改动被测实例（仅限隔离的一次性实例）
  --doctor                   只做环境预检，不跑用例
  --help

环境变量：各身份 token（profile.identities[*].tokenEnv）、对照库口令（profile.truth.passwordEnv，可选，无则用 profile 静态真值）、
  LUCY_QA_ADMIN_FILE（unconfirmed 场景恢复用的管理员凭据文件，格式 adminId: x / password: y）。`;

function fail(msg, code = 2) {
  console.error(`\n× ${msg}`);
  process.exit(code);
}

function parseKeyValueFile(file) {
  return Object.fromEntries(
    readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l && !l.startsWith("#") && l.includes("="))
      .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1)])
  );
}

const { values: opt } = parseArgs({
  options: {
    profile: { type: "string", default: "doris-hive-partition" },
    repeats: { type: "string", default: "3" },
    scenarios: { type: "string", default: "healthy" },
    only: { type: "string" },
    "no-agents": { type: "boolean", default: false },
    adapter: { type: "string", default: "ksxc" },
    "agent-concurrency": { type: "string", default: "1" },
    "timeout-ms": { type: "string", default: "300000" },
    "mcp-url": { type: "string" },
    "tokens-file": { type: "string" },
    out: { type: "string" },
    baseline: { type: "string" },
    "update-baseline": { type: "boolean", default: false },
    "allow-lab-mutation": { type: "boolean", default: false },
    doctor: { type: "boolean", default: false },
    help: { type: "boolean", default: false }
  },
  strict: true
});
if (opt.help) {
  console.log(HELP);
  process.exit(0);
}

// ---------- 多 profile 分发 ----------
{
  const list = opt.profile === "all"
    ? readdirSync(path.join(HERE, "profiles")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort()
    : opt.profile.split(",").map((x) => x.trim()).filter(Boolean);
  if (list.length > 1) {
    if (opt.baseline || opt["mcp-url"]) fail("多 profile 运行时不能指定 --baseline／--mcp-url（各 profile 自带）");
    const rest = process.argv.slice(2);
    const i = rest.indexOf("--profile");
    const without = i >= 0 ? [...rest.slice(0, i), ...rest.slice(i + 2)] : rest;
    const codes = {};
    for (const name of list) {
      console.log(`\n######## profile ${name} ########`);
      codes[name] = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--profile", name, ...without], { stdio: "inherit" }).status ?? 2;
    }
    console.log(`\n多 profile 汇总：${list.map((n) => `${n}=${codes[n]}`).join("  ")}（0 无退化／1 有退化／2 环境或配置错误）`);
    const vals = Object.values(codes);
    process.exit(vals.includes(2) ? 2 : vals.includes(1) ? 1 : 0);
  }
}

// ---------- 配置与环境 ----------
const profilePath = existsSync(opt.profile) ? opt.profile : path.join(HERE, "profiles", `${opt.profile}.json`);
if (!existsSync(profilePath)) fail(`找不到 profile：${opt.profile}`);
const profile = JSON.parse(readFileSync(profilePath, "utf8"));
let suite;
try {
  suite = await getSuite(profile.suite);
} catch (e) {
  fail(e.message);
}
const env = { ...process.env, ...(opt["tokens-file"] ? parseKeyValueFile(opt["tokens-file"]) : {}) };
const mcpUrl = opt["mcp-url"] ?? env.LUCY_QA_MCP_URL ?? profile.mcpUrl;
const repeats = Number(opt.repeats);
const timeoutMs = Number(opt["timeout-ms"]);
const concurrency = Math.max(1, Number(opt["agent-concurrency"]));
const identities = profile.identities;
const caps = Object.fromEntries(Object.entries(identities).map(([k, v]) => [k, v.cap]));
const tokens = Object.fromEntries(Object.entries(identities).map(([k, v]) => [k, env[v.tokenEnv] ?? ""]));
const redact = makeRedactor([...Object.values(tokens), env[profile.truth?.passwordEnv ?? ""] ?? ""]);

const allScenarios = profile.scenarios.map((s) => s.name);
let selected = opt.scenarios === "all" ? allScenarios : opt.scenarios.split(",").map((s) => s.trim()).filter(Boolean);
for (const s of selected) if (!allScenarios.includes(s)) fail(`未知场景 ${s}（可选：${allScenarios.join(", ")}）`);
for (const sc of profile.scenarios) if (selected.includes(sc.after) && !selected.includes(sc.name)) selected.push(sc.name); // 注入后必须验证恢复
selected = profile.scenarios.map((s) => s.name).filter((n) => selected.includes(n)); // 按 profile 顺序

const useAgents = !opt["no-agents"];
const only = opt.only ? opt.only.split(",").map((s) => s.trim()) : null;

// ---------- 预检 ----------
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "✓" : "×"} ${name}${detail ? `  ${detail}` : ""}`);
  return ok;
};

for (const [id, tok] of Object.entries(tokens)) check(`token ${id}`, Boolean(tok), tok ? "" : `缺少环境变量 ${identities[id].tokenEnv}`);
const idsNeeded = [...new Set(selected.flatMap((n) => Object.keys(profile.scenarios.find((s) => s.name === n).direct ?? {})))];
try {
  const firstTok = tokens[idsNeeded[0] ?? Object.keys(tokens)[0]];
  if (firstTok) await mcpSession(firstTok, mcpUrl);
  check("MCP 可达", Boolean(firstTok), mcpUrl);
} catch (e) {
  check("MCP 可达", false, `${mcpUrl} ${e.message}`);
}
// 真值依赖 token 与 MCP（中文检索／ops 套件用受治理的查询现算），所以放在它们之后
let truth;
if (checks.every((c) => c.ok)) {
  try {
    truth = await suite.loadTruth({ profile, env, tokens, mcpUrl });
    check("对照真值", true, `${truth.source} ${JSON.stringify(truth.counts).slice(0, 220)}`);
  } catch (e) {
    check("对照真值", false, e.message);
  }
}
for (const c of (await suite.doctor?.({ profile, env, truth })) ?? []) {
  checks.push({ name: c.name, ok: c.ok || Boolean(c.warn), detail: c.detail });
  console.log(`${c.ok ? "✓" : c.warn ? "⚠" : "×"} ${c.name}${c.detail ? `  ${c.detail}` : ""}`);
}
let adapter = null;
let binaryPath = null;
let agentInfo = {};
if (useAgents) {
  try {
    adapter = await loadAdapter(opt.adapter);
    const probe = probeAdapter(adapter, env);
    binaryPath = probe.binaryPath;
    agentInfo = { version: probe.version, model: probe.model };
    check(`agent 客户端 ${opt.adapter}`, probe.status === "ready", probe.status === "ready" ? `${probe.version} ${probe.model ?? ""}` : probe.reasons.join("; "));
  } catch (e) {
    check(`agent 客户端 ${opt.adapter}`, false, e.message);
  }
}
const mutating = selected.some((n) => profile.scenarios.find((s) => s.name === n).setup);
if (mutating) {
  try {
    assertMutationAllowed({ allow: opt["allow-lab-mutation"], profile, mcpUrl });
    check("实例改动授权", true, "仅隔离实例");
  } catch (e) {
    check("实例改动授权", false, e.message);
  }
  if (selected.some((n) => profile.scenarios.find((s) => s.name === n).teardown === "reindex")) {
    // 注入前先确认能恢复：没有管理员凭据就不允许把实例置为未确认
    check("恢复凭据 LUCY_QA_ADMIN_FILE", Boolean(env.LUCY_QA_ADMIN_FILE) && existsSync(env.LUCY_QA_ADMIN_FILE ?? ""), "unconfirmed 场景注入后需 reindex 恢复");
  }
}
if (opt.doctor || checks.some((c) => !c.ok)) {
  if (!opt.doctor) console.error("\n预检未通过，未运行任何用例。");
  process.exit(checks.every((c) => c.ok) ? 0 : 2);
}

// ---------- 运行 ----------
const outBase = opt.out ?? path.join(REPO, "inbox", "qa-regression-runs");
mkdirSync(outBase, { recursive: true });
const runDir = openRunDir(outBase, profile.name);
const startedAt = new Date().toISOString();
const t0 = Date.now();
const runs = [];
const directRows = [];
let pendingTeardown = null;
process.on("SIGINT", async () => {
  console.error("\n中断：执行收尾恢复…");
  try {
    await pendingTeardown?.();
  } finally {
    process.exit(130);
  }
});

const fillQuestion = (q) => q.replaceAll("{connection}", profile.connectionId).replaceAll("{source}", profile.table?.source ?? "");

async function setup(scenario) {
  if (scenario.setup === "restart") {
    const ok = restartContainer(profile.lab);
    directRows.push({ scenario: scenario.name, identity: "-", id: "S-restart", verdict: ok ? "PASS" : "FAIL", what: "重启被测 Lucy 并恢复 healthy", detail: "" });
  } else if (scenario.setup === "injectUnconfirmed") {
    const doRecover = async () => reindex({ webuiUrl: profile.lab.webuiUrl, adminFile: env.LUCY_QA_ADMIN_FILE });
    if (!env.LUCY_QA_ADMIN_FILE) fail("unconfirmed 场景需要环境变量 LUCY_QA_ADMIN_FILE（用于恢复，注入前先校验）");
    pendingTeardown = doRecover;
    injectUnconfirmed(profile.lab);
  }
}

async function teardown(scenario) {
  if (scenario.teardown === "reindex") {
    const status = await reindex({ webuiUrl: profile.lab.webuiUrl, adminFile: env.LUCY_QA_ADMIN_FILE });
    pendingTeardown = null;
    console.log(`[${scenario.name}] 恢复 reindex HTTP ${status}`);
  }
}

async function runAgentCase(scenario, caseId, repeat) {
  const c = profile.cases[caseId];
  const question = fillQuestion(c.question);
  const kind = scenario.judgeOverride?.[caseId] ?? c.judge;
  // 真值随时间变化的套件（ops 统计）在每次问询前现算，避免拿陈旧真值判新答案
  const caseTruth = (await suite.caseTruth?.({ profile, caseId, tokens, mcpUrl, truth })) ?? truth;
  const r = await runAgent({ adapter, binaryPath, token: tokens[c.identity], question, mcpUrl, timeoutMs, rawDir: path.join(runDir, "raw"), tag: `${scenario.name}-${caseId}-${repeat}`, env });
  const agentError = !r.ok || r.exit !== 0;
  const [verdict, why] = agentError
    ? ["FAIL", `agent 未正常结束 exit=${r.exit} signal=${r.signal}`]
    : suite.judge(kind, { ...c.params, identity: c.identity, caseId }, { truth: caseTruth.counts, caps, profile, idMultiplier: profile.idScheme?.multiplier }, r);
  const run = { scenario: scenario.name, caseId, repeat, identity: c.identity, question, judge: kind, adapter: opt.adapter, model: r.model, startedAt: new Date().toISOString(), wallMs: r.wallMs, exit: r.exit, agentError, verdict, why, steps: r.steps, finalAnswer: r.finalAnswer };
  run.flags = flagRun(run, profile.analysis);
  runs.push(run);
  appendTranscript(runDir, run, redact);
  const failed = run.steps.filter((s) => s.cls !== "ok").length;
  console.log(`[${scenario.name}] ${caseId}#${repeat} ${verdict} ${Math.round(r.wallMs / 1000)}s 调用${run.steps.length}(失败${failed}) ${run.flags.join(",")} — ${why}`);
}

async function pool(tasks, n) {
  const queue = [...tasks];
  await Promise.all(Array.from({ length: Math.min(n, queue.length) }, async () => {
    while (queue.length) await queue.shift()();
  }));
}

try {
  for (const name of selected) {
    const scenario = profile.scenarios.find((s) => s.name === name);
    console.log(`\n===== 场景 ${name} =====`);
    let preSession = null;
    if (scenario.setup === "restart") preSession = await mcpSession(tokens.INTERACTIVE ?? Object.values(tokens)[0], mcpUrl); // 重启前已建立的客户端会话
    try {
      await setup(scenario);
      if (preSession && suite.afterRestart) directRows.push(await suite.afterRestart({ profile, preSession, truth, scenario: { name } }));
      for (const [identity, ids] of Object.entries(scenario.direct ?? {})) {
        const rows = await suite.runDirect({ profile, identity, token: tokens[identity], mcpUrl, caseIds: ids, truth: truth.counts, caps, scenario: name });
        for (const r of rows) console.log(`[${name}] ${r.verdict.padEnd(4)} ${r.id.padEnd(22)} ${r.what}${r.detail ? ` — ${r.detail}` : ""}`);
        directRows.push(...rows);
      }
      if (useAgents) {
        const ids = (scenario.agents ?? []).filter((id) => !only || only.includes(id));
        const tasks = ids.flatMap((id) => Array.from({ length: repeats }, (_, i) => () => runAgentCase(scenario, id, i + 1)));
        await pool(tasks, concurrency);
      }
    } finally {
      await teardown(scenario);
    }
  }
} finally {
  if (pendingTeardown) await pendingTeardown().catch((e) => console.error(`收尾恢复失败：${e.message}`));
}

// ---------- 分析与输出 ----------
const cases = summarizeCases(runs);
const direct = Object.fromEntries(directRows.map((r) => [`${r.scenario}/${r.identity}/${r.id}`, r.verdict]));
const findings = rejectionFindings(runs, profile.knownFindings);
const friction = frictionFindings(runs);
const baselinePath = opt.baseline ?? path.join(HERE, "baselines", `${profile.name}.json`);
const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")) : null;
const comparison = compareWithBaseline({ cases, direct }, baseline);
let gitSha = "";
try {
  gitSha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim();
  if (execFileSync("git", ["status", "--porcelain", "--", "scripts/e2e/qa-regression", "scripts/e2e/adapters"], { cwd: REPO, encoding: "utf8" }).trim()) gitSha += "+dirty";
} catch {
  /* 非 git 环境 */
}
const meta = {
  profile: profile.name,
  startedAt,
  elapsedMs: Date.now() - t0,
  mcpHost: new URL(mcpUrl).host,
  connectionId: profile.connectionId,
  adapter: useAgents ? opt.adapter : "(未运行 agent)",
  agentVersion: agentInfo.version,
  model: runs.find((r) => r.model)?.model ?? agentInfo.model,
  truthSource: truth.source,
  truth: truth.counts,
  truthLabel: suite.truthLabel,
  suite: suite.name,
  scenarios: selected,
  repeats,
  gitSha
};
writeReport(runDir, { meta, cases, direct, directRows, findings, friction, comparison, runs, caseInfo: profile.cases, search: searchStats(runs), refs: profile.refs });

if (opt["update-baseline"]) {
  if (repeats < 3) fail("更新基线需要 --repeats >=3", 2);
  const fresh = toBaseline({ profileName: profile.name, repeats, cases, direct });
  const merged = baseline ? { ...fresh, cases: { ...baseline.cases, ...fresh.cases }, direct: { ...baseline.direct, ...fresh.direct } } : fresh;
  mkdirSync(path.dirname(baselinePath), { recursive: true });
  writeFileSync(baselinePath, `${JSON.stringify(merged, null, 2)}\n`);
  console.log(`基线已更新：${path.relative(REPO, baselinePath)}`);
}

console.log(`\n报告：${path.relative(process.cwd(), path.join(runDir, "report.md"))}`);
console.log(`问询过程日志：${path.relative(process.cwd(), path.join(runDir, "transcripts.jsonl"))}`);
if (comparison.regressions.length) {
  console.log(`\n退化 ${comparison.regressions.length} 项：`);
  for (const r of comparison.regressions) console.log(`  - ${r}`);
  process.exit(1);
}
console.log(comparison.watch.length ? `\n无退化；关注项 ${comparison.watch.length} 个（见报告）。` : "\n无退化。");
