#!/usr/bin/env node
/**
 * REQ-0219 UAT-SUITE-LUCY-IO-FULL-RECORD 全量探针矩阵（IOR-R0／IOR-01…IOR-12）。
 *
 *   node scripts/uat/ior-suite-runner.mjs --case all --out docs/qa/uat/suites/lucy-io-full-record/runs/
 *   node scripts/uat/ior-suite-runner.mjs --case IOR-01 --out inbox/ior/run1
 *   node scripts/uat/ior-suite-runner.mjs --case IOR-R0,IOR-05 [--dbl] [--strict] [--accept-frozen-guard]
 *   node scripts/uat/ior-suite-runner.mjs --profile narrow [--accept-frozen-guard]
 *
 * --case  IOR-R0|IOR-01…IOR-12|all，可逗号分隔。
 * --out   目录（默认文件名 <日期>-ior-suite[-case]）或 .json／.md 前缀；同时写 .json 与 .md。
 * --dbl   开启隔离库语句日志 DBL（等价 IOR_DBL=1；跑完自动关闭）。
 * --strict  任一 BLOCKED 也以非零退出（默认只有 FAIL 非零）。
 * --accept-frozen-guard  IOR-11 无 Base 实机哈希时，显式接受冻结守卫代替（记录为 INFO，不记 PASS 依据）。
 * --profile narrow  只跑普通问数留痕（IOR-R0／01／04／08／10／11）。延期项不进入本轮裁决，结论不是整套 PASS。
 *
 * 环境：LUCY_WEBUI、LUCY_MCP、LUCY_MCP_TOKEN、UAT_LUCY_CONTAINER、LUCY_ADMIN_ID／LUCY_ADMIN_PASSWORD（故障点路由与出口扫描）、
 *   IOR_*（见 docs/qa/uat/suites/lucy-io-full-record/fixtures-ior.md「全量矩阵 runner」）。
 *
 * 判定：PASS／FAIL／BLOCKED／SKIPPED；IOR-12 恒 SKIPPED（委托人指示 optimization-ab 不做）；整套永不输出裸 PASS。
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { collectMysql, mysqlExec as dblMysqlExec } from "./ior-dbl-collect.mjs";
import {
  DEFERRED_UNTIL_045, McpClient, NARROW_REQUIRED, SUITE_ID, adminLogin, auditColumns, blockedCase, createMList,
  dockerInspect, faultsHandle, iorEnv, narrowCheckpointVerdict, randomTag, resolveOutBase, suiteVerdict, writeRunArtifacts
} from "./ior-lib.mjs";
import { ior00, ior01, ior02, ior04, ior11, ior12 } from "./ior-cases-core.mjs";
import { ior03, ior05 } from "./ior-cases-paths.mjs";
import { ior06, ior07, ior08 } from "./ior-cases-faults.mjs";
import { ior09, ior10 } from "./ior-cases-retention.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");

export const CASES = {
  "IOR-R0": ior00, "IOR-01": ior01, "IOR-02": ior02, "IOR-03": ior03, "IOR-04": ior04, "IOR-05": ior05,
  "IOR-06": ior06, "IOR-07": ior07, "IOR-08": ior08, "IOR-09": ior09, "IOR-10": ior10, "IOR-11": ior11, "IOR-12": ior12
};
const ORDER = Object.keys(CASES);
/** 用到故障点的用例；跑完后须关闭故障点并重跑 IOR-01。 */
const FAULT_CASES = new Set(["IOR-04", "IOR-06", "IOR-07", "IOR-08"]);

export function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith("--")) continue;
    const eq = argv[i].indexOf("=");
    if (eq > 0) { flags[argv[i].slice(2, eq)] = argv[i].slice(eq + 1); continue; }
    const name = argv[i].slice(2);
    if (["dbl", "strict", "accept-frozen-guard"].includes(name) || i + 1 >= argv.length || argv[i + 1].startsWith("--")) flags[name] = true;
    else { flags[name] = argv[i + 1]; i += 1; }
  }
  return flags;
}

export function selectCases(sel) {
  if (!sel || sel === "all") return ORDER;
  const picked = String(sel).split(",").map((s) => s.trim().toUpperCase().replace(/^IOR-?R0$/, "IOR-R0")).filter(Boolean);
  const bad = picked.filter((id) => !CASES[id]);
  if (bad.length) throw new Error(`未知用例：${bad.join(",")}（可选 ${ORDER.join("|")}|all）`);
  return ORDER.filter((id) => picked.includes(id));
}

function createContext(cfg, flags) {
  const runTag = randomTag(3);
  let counter = 0;
  const m = createMList();
  const cache = {};
  const ctx = {
    cfg, flags, repoRoot: REPO, runTag, m, actor: null, columns: [],
    tag: () => randomTag(3),
    rid: (label) => `ior-${runTag}-${label}-${++counter}`,
    client: (label = "ior") => new McpClient({ mcp: cfg.mcp, token: cfg.token, m, label: `ior-${runTag}-${label}` }),
    async adminCookie() {
      if (cache.cookie !== undefined) return cache.cookie;
      const l = await adminLogin(cfg.webui, cfg.adminId, cfg.adminPassword);
      cache.cookie = l.ok ? l.cookie : null;
      return cache.cookie;
    },
    async faults(force = false) {
      if (!force && cache.faults) return cache.faults;
      cache.faults = await faultsHandle(cfg);
      return cache.faults;
    },
    async dbl() {
      if (cache.dbl) return cache.dbl;
      if (!(flags.dbl || cfg.env.IOR_DBL === "1")) return (cache.dbl = { available: false, reason: "dbl_not_enabled" });
      const dep = { container: cfg.mysqlContainer, user: cfg.mysqlUser, password: cfg.mysqlPassword };
      try {
        dblMysqlExec({ ...dep, sql: "SET GLOBAL log_output='TABLE'; SET GLOBAL general_log='ON'" });
      } catch (e) {
        return (cache.dbl = { available: false, reason: `dbl_enable_failed:${String(e.message ?? e).slice(0, 80)}` });
      }
      cache.dbl = {
        available: true,
        mark: () => dblMysqlExec({ ...dep, sql: "SELECT DATE_FORMAT(NOW(6),'%Y-%m-%d %H:%i:%s.%f')" }).trim(),
        collect: (since, grep) => collectMysql({ since, grep }, dep),
        disable: () => { try { dblMysqlExec({ ...dep, sql: "SET GLOBAL general_log='OFF'" }); } catch { /* 已关 */ } }
      };
      return cache.dbl;
    },
    async shutdown() {
      if (cache.dbl?.available) cache.dbl.disable();
      if (cache.faults?.available) { try { await cache.faults.clear(); } catch { /* 容器重启中 */ } }
    }
  };
  return ctx;
}

async function environmentFacts(ctx, results) {
  const { cfg } = ctx;
  let inspect = null;
  try { inspect = dockerInspect(cfg.container); } catch { /* 无 docker */ }
  let head = "";
  try { head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).stdout.trim(); } catch { /* 非 git */ }
  const r0 = results["IOR-R0"]?.facts ?? {};
  return {
    webui: cfg.webui, mcp: cfg.mcp, container: cfg.container, imageId: r0.imageId ?? inspect?.imageId, gitSha: r0.gitSha, worktreeHead: head,
    isolatedContainer: cfg.isolatedContainer || "(未设置)", adminLogin: Boolean(await ctx.adminCookie().catch(() => null)),
    faultsRoute: (await ctx.faults().catch(() => ({ available: false }))).available ? "available" : "unavailable",
    dbl: (await ctx.dbl()).available ? "enabled" : "disabled", runTag: ctx.runTag
  };
}

export async function runSuite({ flags, env = process.env, log = console.log } = {}) {
  const cfg = iorEnv(env);
  const narrow = flags.profile === "narrow";
  const selector = narrow ? "narrow" : (flags.case ? String(flags.case) : "all");
  const ids = narrow ? [...NARROW_REQUIRED] : selectCases(selector);
  const ctx = createContext(cfg, flags);
  try { ctx.columns = auditColumns(cfg.container); } catch { ctx.columns = []; }
  const results = {};
  for (const id of ids) {
    const t0 = Date.now();
    try {
      results[id] = await CASES[id](ctx);
    } catch (error) {
      results[id] = blockedCase(id, `runner_exception:${String(error?.message ?? error).slice(0, 160)}`, { stack: String(error?.stack ?? "").split("\n").slice(0, 4) });
    }
    results[id].elapsedMs = Date.now() - t0;
    log(`${id}\t${results[id].status}\t${(results[id].reasons ?? []).map((r) => r.reason).filter(Boolean).slice(0, 3).join(",")}`);
    if (id === "IOR-08" || id === "IOR-07") await sleep500();
  }
  // 结束后关闭故障点并重跑 IOR-01 证明主路径成交（suite.md 执行与 oracle 第 3 条）
  if (ids.some((id) => FAULT_CASES.has(id))) {
    const f = await ctx.faults(true).catch(() => ({ available: false }));
    if (f.available) await f.clear();
    try {
      const post = await ior01Recheck(ctx);
      results["IOR-01-post-fault-recheck"] = post;
      log(`IOR-01-post-fault-recheck\t${post.status}`);
    } catch (error) {
      results["IOR-01-post-fault-recheck"] = blockedCase("IOR-01-post-fault-recheck", `runner_exception:${String(error?.message ?? error).slice(0, 120)}`);
    }
  }
  const environment = await environmentFacts(ctx, results);
  await ctx.shutdown();
  const report = {
    suite: SUITE_ID, kind: narrow ? "narrow-ops-deferred" : "full-matrix", at: new Date().toISOString(), caseSelector: selector,
    profile: narrow ? "narrow" : "full",
    deferredUntil045: narrow ? [...DEFERRED_UNTIL_045] : undefined,
    outBase: resolveOutBase(flags.out, new Date(), selector === "all" ? "all" : selector.replaceAll(",", "-")),
    environment, cases: results, suiteVerdict: narrow ? narrowCheckpointVerdict(results) : suiteVerdict(results, ORDER), mList: ctx.m.entries
  };
  return report;
}

const sleep500 = () => new Promise((r) => setTimeout(r, 500));

async function ior01Recheck(ctx) {
  const r = await ior01(ctx);
  return { ...r, id: "IOR-01-post-fault-recheck" };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  if (flags.help || flags.h) {
    console.log("usage: ior-suite-runner.mjs --case IOR-R0|IOR-01…IOR-12|all [--out <dir|prefix>] [--dbl] [--strict] [--accept-frozen-guard] [--profile narrow]");
    return 0;
  }
  const report = await runSuite({ flags });
  const { jsonPath, mdPath } = writeRunArtifacts(report);
  console.log(JSON.stringify({ suiteVerdict: report.suiteVerdict, json: jsonPath, md: mdPath, cases: Object.fromEntries(Object.entries(report.cases).map(([k, v]) => [k, v.status])) }, null, 2));
  const statuses = Object.values(report.cases).map((c) => c.status);
  if (statuses.includes("FAIL")) return 1;
  if (flags.strict && statuses.includes("BLOCKED")) return 3;
  return 0;
}

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirect) {
  main().then((code) => process.exit(code), (err) => { console.error(String(err?.stack || err)); process.exit(2); });
}

