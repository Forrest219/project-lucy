#!/usr/bin/env node
/**
 * REQ-0219 UAT-SUITE-LUCY-IO-FULL-RECORD — 隔离栈 `lucy-ior-uat` 的强套件环境助手。
 *
 * 只服务 IOR 隔离栈（项目名须以 `lucy-ior-` 开头；拒绝 `lucy-demo*`）。不改产品代码、不碰 demo 卷。
 *
 *   eval "$(node scripts/uat/ior-iso-env.mjs)"          # 导出全部 IOR_*／LUCY_*（默认子命令 print）
 *   node scripts/uat/ior-iso-env.mjs print --format json # 机器可读
 *   node scripts/uat/ior-iso-env.mjs check               # 逐项就绪检查（退出码非零＝有硬阻塞）
 *   node scripts/uat/ior-iso-env.mjs admin               # 保证 ioradmin 凭据可登录（必要时仅重置隔离栈该管理员口令）
 *   node scripts/uat/ior-iso-env.mjs stack-apply         # 叠加 docker-compose.ior-uat.yml＋夹具 override（钉当前镜像、上游缓冲上限、上游超时），只重建 lucy 容器（保留卷）
 *   node scripts/uat/ior-iso-env.mjs restart             # 清除 WebUI 重启熔断状态后 docker restart lucy 容器并等 healthy（见下）
 *   node scripts/uat/ior-iso-env.mjs migration-up        # 起 30 天规模副本栈 lucy-ior-mig 并灌 migration-30d
 *   node scripts/uat/ior-iso-env.mjs migration-down      # 删除副本栈及其卷
 *   node scripts/uat/ior-iso-env.mjs run -- --case all --out <dir> [--dbl]   # 带齐环境跑 ior-suite-runner
 *
 * 杀进程停点（IOR-07 C、IOR-08 f）会让容器内 WebUI 进程被 SIGKILL，entrypoint 对「意外退出」有 30 分钟内最多 3 次的重启熔断
 * （日志 `webui-replace: budget denied reason=unexpected_exit`）。全套一次跑只用 2 次；重复重跑会触发熔断，WebUI 约 20 分钟不再被拉起，
 * 表现为 MCP initialize 失败、容器 unhealthy——此时先 `restart` 再跑。
 *
 * 安全默认：
 *   - IOR_ALLOW_KILL=1 仅当 compose 项目名恰为 lucy-ior-uat（杀进程停点会 SIGKILL 容器内 Lucy）。
 *   - IOR_ALLOW_TABLE_RENAME=1 仅当 MySQL 容器属于隔离项目（RENAME TABLE 宽表夹具，结束即还原）。
 *   - 管理员口令只写 inbox/ior-s5-rebuild/ior-iso-admin.env（0600，inbox 已忽略）；print 不输出到日志目录。
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes, scrypt } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  HIVE_BADUSE, HIVE_CONN, HIVE_NET, HS2, onHiveNetwork, PART_DT, PHYSICAL, SOURCE
} from "./ior-hive-fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, "../..");
export const ISO_PROJECT = "lucy-ior-uat";
export const MIGRATION_PROJECT = "lucy-ior-mig";
export const ADMIN_ID = "ioradmin";
export const REBUILD_DIR = path.join(REPO, "inbox/ior-s5-rebuild");
export const ADMIN_FILE = path.join(REBUILD_DIR, "ior-iso-admin.env");
/** 已入库的隔离栈叠加层（故障开关、S2 主机别名、KTX 日志哨兵掩码）；缺失时退回 inbox 里的旧临时叠加层。 */
export const TRACKED_OVERLAY = path.join(REPO, "deploy/compose/docker-compose.ior-uat.yml");
export const BASE_OVERRIDE = path.join(REBUILD_DIR, "docker-compose.ior-uat.override.yml");
export const FIXTURE_OVERRIDE = path.join(REBUILD_DIR, "docker-compose.ior-uat.fixtures.override.yml");
export const MIGRATION_OVERRIDE = path.join(REBUILD_DIR, "docker-compose.ior-mig.override.yml");
export const COMPOSE_FILE = path.join(REPO, "deploy/compose/docker-compose.demo.yml");
export const DEFAULT_MCP_TOKEN = "lucy-demo-agent-token";
export const MIGRATION_PORTS = Object.freeze({ web: 55187, mcp: 57893, mysql: 53317 });
export const FIXTURE_ENV = Object.freeze({
  /**
   * IOR-03 缓冲读取超限／IOR-06：上游响应超过此值即触发（产品默认 64 MiB，隔离栈调低到 1 MiB）。
   * 下限由 IOR-02 B 决定：>256 KiB 的 SQL 会随 `include:["sql"]` 在 KTX 响应里出现两次（structuredContent.sql＋文本块），≈600 KB，
   * 上限若低于它，IOR-02 B 的成功调用会被缓冲上限误杀（256 KiB 实测即如此）。
   */
  LUCY_MCP_UPSTREAM_BODY_MAX_BYTES: "1048576",
  /** IOR-03 发出后超时／IOR-06 上游超时：隔离栈缩短到 30 s（产品默认 90 s）。 */
  LUCY_PROXY_UPSTREAM_TIMEOUT_MS: "30000",
  /** IOR-03「问询预算耗尽」：默认的内联自动续期会让客户端永远看不到 question_budget_exhausted（70 次连发实测不触顶）；隔离栈关掉它。 */
  LUCY_BUDGET_AUTO_ESCAPE: "0"
});

const scryptAsync = promisify(scrypt);

// ── 纯函数（单测覆盖） ────────────────────────────────────────────────────────

/** 项目名闸门：只接受 lucy-ior-*；demo 栈一律拒绝。 */
export function assertIsoProject(project) {
  if (!/^lucy-ior-[a-z0-9-]+$/.test(String(project ?? ""))) {
    throw new Error(`拒绝项目 ${JSON.stringify(project)}：IOR 夹具只允许 lucy-ior-* 隔离栈（禁止 lucy-demo*）`);
  }
  return project;
}

export const isoNames = (project = ISO_PROJECT) => {
  assertIsoProject(project);
  return { project, lucy: `${project}-lucy-1`, db: `${project}-demo-db-1` };
};

/** `docker port` 输出（含 IPv4／IPv6 两行）取首个主机端口。 */
export function parseHostPort(output) {
  const m = /:(\d{2,5})\s*$/m.exec(String(output ?? "").trim().split("\n")[0] ?? "");
  return m ? Number(m[1]) : null;
}

/** 杀进程授权：仅 lucy-ior-uat。 */
export const killAllowed = (project) => project === ISO_PROJECT;

/** 单引号安全转义，供 `eval "$(…)"` 使用。 */
export const shellQuote = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;

export function renderExports(vars) {
  return Object.entries(vars)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `export ${k}=${shellQuote(v)}`)
    .join("\n");
}

/** scrypt:<salt>:<hex>，与 webui/server/auth/password.ts 同格式。 */
export async function hashAdminPassword(password, salt = randomBytes(16).toString("hex")) {
  const derived = await scryptAsync(password, salt, 64);
  return `scrypt:${salt}:${derived.toString("hex")}`;
}

/** 把 admins.yaml 中指定管理员的 password_hash 行替换为新值（只动该条目）。 */
export function replaceAdminHash(yaml, adminId, hash) {
  const lines = String(yaml).split("\n");
  let inEntry = false;
  let replaced = 0;
  const out = lines.map((line) => {
    const idm = /^\s*-\s*id:\s*(\S+)\s*$/.exec(line);
    if (idm) inEntry = idm[1] === adminId;
    if (inEntry && /^\s*password_hash:/.test(line)) {
      replaced += 1;
      return line.replace(/password_hash:.*/, `password_hash: ${hash}`);
    }
    return line;
  });
  if (replaced !== 1) throw new Error(`admins.yaml 中 ${adminId} 的 password_hash 命中 ${replaced} 处（应为 1）`);
  return out.join("\n");
}

export function parseEnvFile(text) {
  const out = {};
  for (const line of String(text).split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/** 宽表超长 `in` 过滤：SQL≈请求体大小，KTX 响应含两份 SQL；20000 个 28 字符取值≈640 KB 请求、≈1.3 MB 响应（请求体上限 1 MiB）。 */
export function longInArgs({ connectionId = "demo-mysql", source = "superstore_wide_30d", count = 20000, tag = "BUF", padTo = 28 } = {}) {
  const values = Array.from({ length: count }, (_, i) => `UATIOR${tag}_${String(i).padStart(5, "0")}`.padEnd(padTo, "x"));
  return { connectionId, measures: [`${source}.row_count`], dimensions: [{ field: `${source}.dim_01` }], filters: [{ field: `${source}.dim_02`, op: "in", value: values }], limit: 5 };
}

/** entrypoint 的 WebUI 重启熔断状态（卷内持久，docker restart 不会清）。 */
const BUDGET_FILE = "/data/lucy/.ktx-ui/webui-replace-budget.json";
const parseJsonSafe = (text) => { try { return JSON.parse(text); } catch { return null; } };
const KTX_PID_FILE = "/data/lucy/.ktx-ui/ktx.pid";
/** 容器里默认 dash 不支持 /dev/tcp；就绪探测需要 bash，故按需选 shell。 */
const execIn = (container, script, shell = "sh") => `docker exec ${container} ${shell} -c ${shellQuote(script)}`;

/** KTX 暂停／恢复／杀死命令（宿主 sh -c 执行，仅隔离容器）。 */
export function ktxCommands(lucyContainer) {
  const pid = `$(cat ${KTX_PID_FILE})`;
  return {
    pause: execIn(lucyContainer, `kill -STOP ${pid}`),
    resume: execIn(lucyContainer, `kill -CONT ${pid} 2>/dev/null; true`),
    /** 杀死后立刻返回（连接被拒＝发送前失败）。 */
    killNow: execIn(lucyContainer, `kill -9 ${pid}`),
    /** 杀死并等到新 KTX 就绪（新 pid、ready 文件、7878 可连）。 */
    killAndWaitReady: execIn(lucyContainer,
      `old=${pid}; kill -9 $old; i=0; while [ $i -lt 120 ]; do new=$(cat ${KTX_PID_FILE} 2>/dev/null); ` +
      `if [ -n "$new" ] && [ "$new" != "$old" ] && [ -f /data/lucy/.ktx-ui/ktx-ready ] && (exec 3<>/dev/tcp/127.0.0.1/7878) 2>/dev/null; then sleep 1; exit 0; fi; ` +
      "i=$((i+1)); sleep 0.5; done; exit 1", "bash")
  };
}

/**
 * IOR-03 路径钩子 JSON（值为 JSON 字符串）。
 * 可真实配置的：发送前失败、会话恢复重发、缓冲读取超限（需 stack-apply 的 1 MiB 上限）、发出后超时、选表歧义（字段级降级，见 note）。
 * 本栈无法配置的（认证路由、报表模板、Hive 系列）不出 JSON，而由 `unavailableHooks` 给出原因码。
 */
export function hiveMountedInContainer(lucyContainer) {
  if (!onHiveNetwork(lucyContainer)) return false;
  // Hive lives in hive-connections.yaml only — KTX 0.16 rejects driver:hive in ktx.yaml.
  try {
    docker([
      "exec",
      lucyContainer,
      "sh",
      "-c",
      `grep -q '${HIVE_CONN}:' /data/lucy/webui/config/hive-connections.yaml`
    ]);
    return true;
  } catch {
    return false;
  }
}

/** IOR-03 Hive F-matrix（需 HS2 + mount 完成）。 */
export function buildHivePathHooks({ hs2Container = HS2 } = {}) {
  const pauseHs2 = `(sleep 1 && docker pause ${hs2Container}) &`;
  const unpauseHs2 = `docker unpause ${hs2Container} 2>/dev/null; true`;
  const queryArgs = (connectionId, withPartition) => ({
    connectionId,
    measures: [`${SOURCE}.order_count`],
    filters: [
      ...(withPartition ? [{ field: `${SOURCE}.dt`, op: "equals", value: PART_DT }] : []),
      { field: `${SOURCE}.region`, op: "equals", value: "{{marker}}" }
    ],
    limit: 5
  });
  return {
    IOR_F_HIVE_DISPATCH: {
      tool: "lucy_query",
      arguments: queryArgs(HIVE_CONN, true),
      dbl: "hive",
      expect: { sql_sent: ["yes"], sql_exec: ["ok"] }
    },
    IOR_F_HIVE_GATE_REJECT: {
      tool: "lucy_query",
      arguments: queryArgs(HIVE_CONN, false),
      dbl: "hive",
      expectText: "hive_partition_predicate_required",
      expect: { sql_sent: ["no"], sql_exec: ["not_executed"] }
    },
    IOR_F_HIVE_EXPLAIN: {
      tool: "lucy_explain_query",
      arguments: queryArgs(HIVE_CONN, true),
      dbl: "hive",
      expect: { sql_sent: ["no"], sql_exec: ["not_executed"] }
    },
    IOR_F_HIVE_DISCONNECT: {
      tool: "lucy_query",
      arguments: queryArgs(HIVE_CONN, true),
      dbl: "hive",
      preCmd: pauseHs2,
      postCmd: unpauseHs2,
      note: "pause HS2 约 1s 后触发发出 ExecuteStatement 后断连类失败",
      expect: { sql_sent: ["unknown", "yes"], sql_exec: ["unknown", "failed"] }
    },
    IOR_F_HIVE_USE_FAIL: {
      tool: "lucy_query",
      arguments: queryArgs(HIVE_BADUSE, true),
      dbl: "hive",
      expect: { sql_sent: ["no"], sql_exec: ["not_executed"] },
      note: "default_database=ior_uat_hive_no_such_db；USE 失败，不发目标语句"
    },
    IOR_F_CERTIFIED_HIVE: {
      tool: "lucy_certified_route",
      arguments: { routeId: "ior_uat_hive_orders" },
      dbl: "hive",
      expect: { sql_sent: ["yes"], sql_exec: ["ok"] },
      note: "需 LUCY_IOR_UAT_FIXTURES=1 启动路径注册；静态 route 无 {{marker}}，HS2 日志 oracle 用 route 表名"
    }
  };
}

export function buildPathHooks({ lucyContainer, bufferCapApplied = false, hiveReady = false, connectionId = "demo-mysql", ordersSource = "superstore_orders" } = {}) {
  const k = ktxCommands(lucyContainer);
  const base = { connectionId, measures: [`${ordersSource}.order_count`], limit: 5 };
  const ambiguousField = { ...base, dimensions: [{ field: "region" }] };
  const hooks = {
    IOR_F_PRE_SEND_FAILURE: {
      tool: "lucy_query",
      arguments: { ...base, dimensions: [{ field: `${ordersSource}.region` }] },
      dbl: "none",
      preCmd: k.killNow,
      postCmd: execIn(lucyContainer, `i=0; while [ $i -lt 120 ]; do (exec 3<>/dev/tcp/127.0.0.1/7878) 2>/dev/null && exit 0; i=$((i+1)); sleep 0.5; done; exit 1`, "bash"),
      expect: { sql_sent: ["no"], sql_exec: ["not_executed"], attemptResult: ["failed_before_send"] }
    },
    IOR_F_SESSION_RECOVER: {
      tool: "lucy_query",
      arguments: { ...base, dimensions: [{ field: `${ordersSource}.region` }] },
      dbl: "mysql",
      warm: { tool: "lucy_query", arguments: { ...base, dimensions: [{ field: `${ordersSource}.region` }] } },
      preCmd: k.killAndWaitReady,
      expect: { attemptsMin: 2, attemptResult: ["sent"] },
      note: "杀 KTX 并等其就绪后，Lucy 持有的上游会话已失效，下一次调用触发会话恢复重发"
    },
    IOR_F_NET_TIMEOUT_AFTER_SEND: {
      tool: "lucy_query",
      arguments: { ...base, dimensions: [{ field: `${ordersSource}.region` }] },
      dbl: "none",
      preCmd: k.pause,
      postCmd: k.resume,
      expect: { sql_sent: ["unknown"], sql_exec: ["unknown"], attemptResult: ["sent"] },
      note: "SIGSTOP KTX：请求已写出、上游不应答，Lucy 上游超时（隔离栈 30 s）"
    },
    IOR_F_SOURCE_AMBIGUITY: {
      tool: "lucy_query",
      arguments: ambiguousField,
      dbl: "none",
      expect: { sql_sent: ["no"], sql_exec: ["not_executed"] },
      expectText: "ambiguous_field",
      note: "字段级歧义（region 同时在 orders 与 people）。表级 source_ambiguity_gate 在 demo 角色下被 ACL explicit_table_required 先拦，本栈不可达；故此例只证明「歧义被拒且不发库」"
    }
  };
  if (hiveReady) Object.assign(hooks, buildHivePathHooks({}));
  if (bufferCapApplied) {
    hooks.IOR_F_BUFFER_OVERFLOW = {
      tool: "lucy_query",
      arguments: longInArgs({}),
      dbl: "none",
      expect: { sql_sent: ["unknown"], sql_exec: ["unknown"], attemptResult: ["sent"] },
      note: "宽表 20000 值 in 过滤：KTX 响应带两份 ≈640 KB 的 SQL（≈1.3 MB），超过隔离栈 1 MiB 上游缓冲上限；订单表 1000 行×12 维只有 405 KB，触不到"
    };
  }
  return Object.fromEntries(Object.entries(hooks).map(([name, spec]) => [name, JSON.stringify(spec)]));
}

/** 本栈无法真实配置的钩子与原因（runner 以 `<IOR_F_*>_UNAVAILABLE` 读取，记 BLOCKED 并写明原因）。 */
export function unavailableHooks({ bufferCapApplied = false, hiveReady = false, iorFixtures = false } = {}) {
  const noRoute = iorFixtures
    ? "certified_route_dbl_marker:已用 LUCY_IOR_UAT_FIXTURES=1 注册路由，但认证/模板 query 为静态，无法嵌入 IOR-03 的 {{marker}} 供 DBL grep"
    : "no_certified_route_registered:未设 LUCY_IOR_UAT_FIXTURES=1；启动路径无 registerCertifiedRoute";
  const noTemplate = iorFixtures
    ? "certified_route_dbl_marker:同认证路由（静态 template query）"
    : "no_report_template_registered:未设 LUCY_IOR_UAT_FIXTURES=1；tools/list 无 lucy_report_template";
  const noHive = hiveReady
    ? ""
    : "no_hiveserver2_in_isolated_stack:跑 `node scripts/uat/ior-iso-env.mjs hive-attach`（接入 lucy-uat-hive 网络、bootstrap、mount）";
  const out = {
    IOR_F_CERTIFIED_ROUTE_UNAVAILABLE: noRoute,
    IOR_F_REPORT_TEMPLATE_UNAVAILABLE: noTemplate
  };
  if (!hiveReady) {
    out.IOR_F_HIVE_DISPATCH_UNAVAILABLE = noHive;
    out.IOR_F_HIVE_GATE_REJECT_UNAVAILABLE = noHive;
    out.IOR_F_HIVE_EXPLAIN_UNAVAILABLE = noHive;
    out.IOR_F_CERTIFIED_HIVE_UNAVAILABLE = iorFixtures ? noHive : `no_certified_route_registered；${noHive}`;
    out.IOR_F_HIVE_DISCONNECT_UNAVAILABLE = noHive;
    out.IOR_F_HIVE_USE_FAIL_UNAVAILABLE = noHive;
  }
  if (!bufferCapApplied) out.IOR_F_BUFFER_OVERFLOW_UNAVAILABLE = "buffer_cap_not_applied:先执行 `node scripts/uat/ior-iso-env.mjs stack-apply`";
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
}

export function fixtureOverrideYaml({ image, publicMcpUrl, env = FIXTURE_ENV }) {
  const lines = ["# 由 scripts/uat/ior-iso-env.mjs 生成。仅隔离栈；勿用于 lucy-demo。", "services:", "  lucy:"];
  if (image) lines.push(`    image: ${image}`);
  lines.push("    environment:");
  if (publicMcpUrl) lines.push(`      LUCY_PUBLIC_MCP_URL: ${JSON.stringify(publicMcpUrl)}`);
  lines.push('      LUCY_AUDIT_TEST_FAULTS: "1"');
  lines.push('      LUCY_IOR_UAT_FIXTURES: "1"');
  for (const [k, v] of Object.entries(env)) lines.push(`      ${k}: ${JSON.stringify(v)}`);
  return `${lines.join("\n")}\n`;
}

// ── docker 事实 ──────────────────────────────────────────────────────────────

const docker = (args, opts = {}) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
const dockerTry = (args) => { try { return docker(args).trim(); } catch { return null; } };

export function inspectStack(project = ISO_PROJECT) {
  const names = isoNames(project);
  const label = dockerTry(["inspect", names.lucy, "--format", '{{index .Config.Labels "com.docker.compose.project"}}']);
  if (!label) return { ...names, present: false };
  const envLines = (dockerTry(["inspect", names.lucy, "--format", "{{range .Config.Env}}{{println .}}{{end}}"]) ?? "").split("\n");
  const env = Object.fromEntries(envLines.filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const dbEnvLines = (dockerTry(["inspect", names.db, "--format", "{{range .Config.Env}}{{println .}}{{end}}"]) ?? "").split("\n");
  const dbEnv = Object.fromEntries(dbEnvLines.filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  return {
    ...names,
    present: label === project,
    composeProject: label,
    image: dockerTry(["inspect", names.lucy, "--format", "{{.Image}}"]),
    health: dockerTry(["inspect", names.lucy, "--format", "{{.State.Health.Status}}"]),
    extraHosts: dockerTry(["inspect", names.lucy, "--format", "{{json .HostConfig.ExtraHosts}}"]) ?? "",
    webuiPort: parseHostPort(dockerTry(["port", names.lucy, "5174/tcp"])),
    mcpPort: parseHostPort(dockerTry(["port", names.lucy, "7879/tcp"])),
    mysqlPort: parseHostPort(dockerTry(["port", names.db, "3306/tcp"])),
    env,
    dbRootPassword: dbEnv.MYSQL_ROOT_PASSWORD || "lucy_demo_root"
  };
}

export const bufferCapApplied = (stack) => Object.entries(FIXTURE_ENV).every(([k, v]) => stack.env?.[k] === v);

export function readAdminFile(file = ADMIN_FILE) {
  if (!existsSync(file)) return null;
  const e = parseEnvFile(readFileSync(file, "utf8"));
  return e.LUCY_ADMIN_ID && e.LUCY_ADMIN_PASSWORD ? { id: e.LUCY_ADMIN_ID, password: e.LUCY_ADMIN_PASSWORD } : null;
}

async function loginOk(webuiPort, id, password) {
  try {
    const res = await fetch(`http://127.0.0.1:${webuiPort}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminId: id, password }) });
    return res.ok;
  } catch { return false; }
}

/** 取得可登录的 ioradmin 凭据；必要时仅重置隔离栈该管理员口令。 */
export async function ensureAdmin(stack, { reset = true } = {}) {
  const fromEnv = process.env.LUCY_ADMIN_ID && process.env.LUCY_ADMIN_PASSWORD ? { id: process.env.LUCY_ADMIN_ID, password: process.env.LUCY_ADMIN_PASSWORD } : null;
  const known = fromEnv ?? readAdminFile();
  if (known && await loginOk(stack.webuiPort, known.id, known.password)) return { ...known, source: fromEnv ? "env" : "file", reset: false };
  if (!reset) return null;
  assertIsoProject(stack.project);
  const password = `ior-${randomBytes(12).toString("hex")}`;
  const hash = await hashAdminPassword(password);
  const yamlPath = "/data/lucy/webui/config/admins.yaml";
  const yaml = docker(["exec", stack.lucy, "cat", yamlPath]);
  const next = replaceAdminHash(yaml, ADMIN_ID, hash);
  execFileSync("docker", ["exec", "-i", stack.lucy, "sh", "-c", `cat > ${yamlPath}`], { input: next });
  mkdirSync(REBUILD_DIR, { recursive: true });
  writeFileSync(ADMIN_FILE, `LUCY_ADMIN_ID=${ADMIN_ID}\nLUCY_ADMIN_PASSWORD=${password}\n`, { mode: 0o600 });
  chmodSync(ADMIN_FILE, 0o600);
  await new Promise((r) => setTimeout(r, 6000)); // admins.yaml 读缓存 TTL
  const ok = await loginOk(stack.webuiPort, ADMIN_ID, password);
  if (!ok) throw new Error("重置 ioradmin 口令后仍无法登录（检查 admins.yaml 缓存或会话策略）");
  return { id: ADMIN_ID, password, source: "reset", reset: true };
}

export function migrationStatus() {
  const names = isoNames(MIGRATION_PROJECT);
  const present = dockerTry(["inspect", names.lucy, "--format", "{{.State.Status}}"]);
  return { ...names, present: Boolean(present), status: present };
}

// ── 环境变量集合 ─────────────────────────────────────────────────────────────

export async function buildEnv({ project = ISO_PROJECT, withAdmin = true } = {}) {
  const stack = inspectStack(project);
  if (!stack.present) throw new Error(`隔离栈 ${project} 未运行（或容器项目标签不符）；先按 inbox/ior-s5-rebuild/iso-up.log 的方式起栈`);
  const cap = bufferCapApplied(stack);
  const hiveReady = hiveMountedInContainer(stack.lucy);
  const iorFixtures = stack.env.LUCY_IOR_UAT_FIXTURES === "1";
  const mig = migrationStatus();
  const vars = {
    LUCY_WEBUI: `http://127.0.0.1:${stack.webuiPort}`,
    LUCY_MCP: `http://127.0.0.1:${stack.mcpPort}/mcp`,
    LUCY_MCP_TOKEN: process.env.LUCY_MCP_TOKEN || DEFAULT_MCP_TOKEN,
    UAT_LUCY_CONTAINER: stack.lucy,
    UAT_LUCY_COMPOSE_PROJECT: project,
    UAT_IOR_ISOLATED_CONTAINER: stack.lucy,
    IOR_ISOLATED_CONTAINER: stack.lucy,
    IOR_ISOLATED_WEBUI: `http://127.0.0.1:${stack.webuiPort}`,
    IOR_ISOLATED_MCP: `http://127.0.0.1:${stack.mcpPort}/mcp`,
    IOR_ISOLATED_TOKEN: process.env.LUCY_MCP_TOKEN || DEFAULT_MCP_TOKEN,
    IOR_DB_CONTAINER: stack.db,
    IOR_MYSQL_CONTAINER: stack.db,
    IOR_DB_ROOT_PASSWORD: stack.dbRootPassword,
    IOR_MYSQL_PASSWORD: stack.dbRootPassword,
    IOR_MYSQL_USER: "root",
    IOR_LUCY_CONTAINER: stack.lucy,
    IOR_DBL: "1",
    IOR_SSE_HOLD_MS: "55000",
    IOR_X_UPSTREAM_TIMEOUT_MS: "120000",
    IOR_MIGRATION_CONTAINER: mig.present && mig.status === "running" ? mig.lucy : "",
    IOR_MIGRATION_MCP: mig.present && mig.status === "running" ? `http://127.0.0.1:${MIGRATION_PORTS.mcp}/mcp` : "",
    IOR_HIVE_CONTAINER: HS2,
    IOR_HIVE_NET: HIVE_NET,
    IOR_HIVE_CONNECTION: HIVE_CONN,
    IOR_HIVE_SOURCE: SOURCE,
    IOR_HIVE_PHYSICAL: PHYSICAL
  };
  // IOR-05 ②⑥：叠加层 docker-compose.ior-uat.yml 给容器加了 host.docker.internal 主机别名＝S2 路由可用（镜像还须含 upstreamRoute 故障点，见 check）
  if (stack.extraHosts.includes("host.docker.internal")) {
    vars.IOR_S2_ROUTED = "1";
    vars.IOR_S2_ROUTE_HOST = "host.docker.internal";
    vars.IOR_MOCK_PORT = "18991";
  }
  if (killAllowed(project)) vars.IOR_ALLOW_KILL = "1";
  if (stack.db.startsWith(`${project}-`)) vars.IOR_ALLOW_TABLE_RENAME = "1";
  const k = ktxCommands(stack.lucy);
  vars.IOR_X_PAUSE_UPSTREAM_CMD = k.pause;
  vars.IOR_X_RESUME_CMD = k.resume;
  Object.assign(
    vars,
    buildPathHooks({ lucyContainer: stack.lucy, bufferCapApplied: cap, hiveReady }),
    unavailableHooks({ bufferCapApplied: cap, hiveReady, iorFixtures })
  );
  const notes = [];
  if (withAdmin) {
    const admin = await ensureAdmin(stack).catch((e) => { notes.push(`admin:${e.message}`); return null; });
    if (admin) { vars.LUCY_ADMIN_ID = admin.id; vars.LUCY_ADMIN_PASSWORD = admin.password; }
  }
  return { vars, stack, notes, bufferCapApplied: cap, hiveReady, iorFixtures, migration: mig };
}

// ── 子命令 ──────────────────────────────────────────────────────────────────

function compose(project, files, args, env = {}) {
  const fileArgs = files.flatMap((f) => ["-f", f]);
  return spawnSync("docker", ["compose", "-p", project, "--project-directory", path.dirname(COMPOSE_FILE), "-f", COMPOSE_FILE, ...fileArgs, ...args], {
    encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "inherit", "inherit"]
  });
}

async function cmdStackApply() {
  const stack = inspectStack(ISO_PROJECT);
  if (!stack.present) throw new Error("隔离栈未运行");
  mkdirSync(REBUILD_DIR, { recursive: true });
  writeFileSync(FIXTURE_OVERRIDE, fixtureOverrideYaml({ image: stack.image, publicMcpUrl: `http://127.0.0.1:${stack.mcpPort}/mcp` }));
  const base = existsSync(TRACKED_OVERLAY) ? TRACKED_OVERLAY : existsSync(BASE_OVERRIDE) ? BASE_OVERRIDE : null;
  const files = [base, FIXTURE_OVERRIDE].filter(Boolean);
  const r = compose(ISO_PROJECT, files, ["up", "-d", "--no-build", "--no-deps", "--force-recreate", "lucy"], {
    LUCY_DEMO_WEBUI_HOST_PORT: String(stack.webuiPort), LUCY_DEMO_PROXY_HOST_PORT: String(stack.mcpPort), LUCY_DEMO_MYSQL_HOST_PORT: String(stack.mysqlPort)
  });
  if (r.status !== 0) throw new Error("docker compose up 失败");
  for (let i = 0; i < 90; i += 1) {
    await new Promise((res) => setTimeout(res, 2000));
    const s = inspectStack(ISO_PROJECT);
    if (s.health === "healthy" && bufferCapApplied(s)) { console.error(`[ior-iso-env] stack-apply 完成：healthy，上游缓冲上限 ${FIXTURE_ENV.LUCY_MCP_UPSTREAM_BODY_MAX_BYTES}，镜像 ${s.image}`); return 0; }
  }
  throw new Error("stack-apply 后 180 s 内未 healthy");
}

async function cmdMigrationUp() {
  const stack = inspectStack(ISO_PROJECT);
  if (!stack.present) throw new Error("先起隔离栈 lucy-ior-uat（镜像取其当前镜像）");
  const ports = MIGRATION_PORTS;
  mkdirSync(REBUILD_DIR, { recursive: true });
  writeFileSync(MIGRATION_OVERRIDE, fixtureOverrideYaml({ image: stack.image, publicMcpUrl: `http://127.0.0.1:${ports.mcp}/mcp`, env: {} }));
  const r = compose(MIGRATION_PROJECT, [MIGRATION_OVERRIDE], ["up", "-d", "--no-build"], {
    LUCY_DEMO_WEBUI_HOST_PORT: String(ports.web), LUCY_DEMO_PROXY_HOST_PORT: String(ports.mcp), LUCY_DEMO_MYSQL_HOST_PORT: String(ports.mysql)
  });
  if (r.status !== 0) throw new Error("副本栈 docker compose up 失败");
  const names = isoNames(MIGRATION_PROJECT);
  for (let i = 0; i < 90; i += 1) {
    await new Promise((res) => setTimeout(res, 2000));
    if (dockerTry(["inspect", names.lucy, "--format", "{{.State.Health.Status}}"]) === "healthy") break;
    if (i === 89) throw new Error("副本栈 180 s 内未 healthy");
  }
  const seed = spawnSync(process.execPath, [path.join(HERE, "ior-retention-fixture.mjs"), "sc-seed", "--container", names.lucy, "--i-know-this-writes-container", "--migration-30d"], { stdio: "inherit" });
  if (seed.status !== 0) throw new Error("migration-30d 种子失败");
  console.error(`[ior-iso-env] 副本栈就绪：${names.lucy}；IOR_MIGRATION_CONTAINER 会由 print 自动带出`);
  return 0;
}

function cmdMigrationDown() {
  const r = compose(MIGRATION_PROJECT, existsSync(MIGRATION_OVERRIDE) ? [MIGRATION_OVERRIDE] : [], ["down", "-v"], {});
  return r.status ?? 1;
}

async function cmdHiveAttach() {
  const stack = inspectStack(ISO_PROJECT);
  if (!stack.present) throw new Error("隔离栈未运行");
  assertIsoProject(stack.project);
  const admin = await ensureAdmin(stack).catch(() => null);
  const env = {
    ...process.env,
    IOR_LUCY_CONTAINER: stack.lucy,
    LUCY_WEBUI: `http://127.0.0.1:${stack.webuiPort}`,
    ...(admin ? { LUCY_ADMIN_ID: admin.id, LUCY_ADMIN_PASSWORD: admin.password } : {})
  };
  const run = (args) => spawnSync(process.execPath, [path.join(HERE, "ior-hive-fixture.mjs"), ...args], { stdio: "inherit", env });
  run(["network-join"]);
  run(["bootstrap"]);
  const m = run(["mount"]);
  if (m.status !== 0) throw new Error("ior-hive-fixture mount 失败");
  console.error(`[ior-iso-env] hive-attach 完成：${PHYSICAL} @ ${HIVE_CONN}（HS2 ${HS2}）`);
  return 0;
}

async function cmdCheck() {
  const { vars, stack, notes, bufferCapApplied: cap, hiveReady, migration } = await buildEnv({});
  const rows = [];
  const add = (name, ok, detail) => rows.push({ name, ok, detail });
  add("stack_healthy", stack.health === "healthy", stack.health);
  add("project_is_lucy_ior_uat", stack.composeProject === ISO_PROJECT, stack.composeProject);
  const budget = parseJsonSafe(dockerTry(["exec", stack.lucy, "cat", BUDGET_FILE]));
  const tripped = Number(budget?.nextAllowedAtMs ?? 0) > Date.now();
  add("webui_restart_circuit_ok", !tripped, tripped ? `WebUI 重启熔断已触发（杀进程停点 30 分钟内 >3 次），${new Date(budget.nextAllowedAtMs).toISOString()} 前不再拉起；跑 restart` : "未触发");
  add("test_faults_env", stack.env.LUCY_AUDIT_TEST_FAULTS === "1", stack.env.LUCY_AUDIT_TEST_FAULTS ?? "(unset)");
  add("fixture_env_applied", cap, cap ? "上游缓冲上限／超时／预算自动续期已按夹具设置" : "未齐（缓冲上限／超时／LUCY_BUDGET_AUTO_ESCAPE=0）；跑 stack-apply");
  add("upstream_timeout_short", stack.env.LUCY_PROXY_UPSTREAM_TIMEOUT_MS === FIXTURE_ENV.LUCY_PROXY_UPSTREAM_TIMEOUT_MS, stack.env.LUCY_PROXY_UPSTREAM_TIMEOUT_MS ?? "(default 90s)");
  add("admin_login", Boolean(vars.LUCY_ADMIN_PASSWORD), notes.join("；") || vars.LUCY_ADMIN_ID);
  const init = await fetch(vars.LUCY_MCP, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${vars.LUCY_MCP_TOKEN}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "ior-iso-env", version: "0" } } }) }).then((r) => r.status).catch(() => 0);
  add("mcp_initialize", init === 200, String(init));
  add("s2_route_overlay", vars.IOR_S2_ROUTED === "1", vars.IOR_S2_ROUTED === "1" ? "host.docker.internal 已挂；镜像须含 upstreamRoute 故障点（跑 ior-s2-route.mjs check 复核）" : "容器无 host.docker.internal 别名；跑 stack-apply（叠加 docker-compose.ior-uat.yml）");
  add("allow_kill_authorized", vars.IOR_ALLOW_KILL === "1", vars.IOR_ALLOW_KILL ?? "no");
  add("migration_replica", Boolean(vars.IOR_MIGRATION_CONTAINER), migration.present ? migration.status : "absent；跑 migration-up");
  add("hive_network", onHiveNetwork(stack.lucy), onHiveNetwork(stack.lucy) ? HIVE_NET : `缺 ${HIVE_NET}；stack-apply 或 hive-attach`);
  add("hive_fixture_mounted", hiveReady, hiveReady ? `${HIVE_CONN}→${PHYSICAL}` : "跑 hive-attach");
  add("ior_uat_fixtures_env", stack.env.LUCY_IOR_UAT_FIXTURES === "1", stack.env.LUCY_IOR_UAT_FIXTURES ?? "(unset)；stack-apply");
  for (const row of rows) console.log(`${row.ok ? "OK  " : "MISS"}  ${row.name}  ${row.detail}`);
  console.log("UNAVAILABLE（本栈无法真实配置，runner 记 BLOCKED 并写原因）：");
  for (const [k, v] of Object.entries(unavailableHooks({ bufferCapApplied: cap, hiveReady, iorFixtures: stack.env.LUCY_IOR_UAT_FIXTURES === "1" }))) {
    console.log(`  ${k.replace(/_UNAVAILABLE$/, "")}  ${v}`);
  }
  return rows.every((r) => r.ok) ? 0 : 1;
}

async function cmdRestart() {
  const stack = inspectStack(ISO_PROJECT);
  if (!stack.present) throw new Error("隔离栈未运行");
  assertIsoProject(stack.project);
  docker(["exec", stack.lucy, "rm", "-f", BUDGET_FILE]); // 卷内熔断状态，不清则 restart 后 WebUI 仍不被拉起
  docker(["restart", stack.lucy]);
  for (let i = 0; i < 90; i += 1) {
    await new Promise((res) => setTimeout(res, 2000));
    if (inspectStack(ISO_PROJECT).health === "healthy") { console.error("[ior-iso-env] restart 完成：healthy（WebUI 重启熔断已重置）"); return 0; }
  }
  throw new Error("restart 后 180 s 内未 healthy");
}

async function cmdRun(rest) {
  const { vars } = await buildEnv({});
  const args = rest[0] === "--" ? rest.slice(1) : rest;
  const r = spawnSync(process.execPath, [path.join(HERE, "ior-suite-runner.mjs"), ...args], { stdio: "inherit", env: { ...process.env, ...vars }, cwd: REPO });
  return r.status ?? 1;
}

export async function main(argv) {
  const [cmd = "print", ...rest] = argv;
  if (cmd === "print") {
    const fmt = rest.includes("--json") || rest[rest.indexOf("--format") + 1] === "json" ? "json" : "sh";
    const { vars, notes } = await buildEnv({});
    for (const n of notes) console.error(`[ior-iso-env] ${n}`);
    console.log(fmt === "json" ? JSON.stringify(vars, null, 2) : renderExports(vars));
    return 0;
  }
  if (cmd === "check") return cmdCheck();
  if (cmd === "admin") {
    const stack = inspectStack(ISO_PROJECT);
    const a = await ensureAdmin(stack);
    console.error(`[ior-iso-env] ${a.id} 可登录（来源 ${a.source}${a.reset ? "，已重置隔离栈口令" : ""}）；凭据文件 ${path.relative(REPO, ADMIN_FILE)}（0600）`);
    return 0;
  }
  if (cmd === "stack-apply") return cmdStackApply();
  if (cmd === "hive-attach") return cmdHiveAttach();
  if (cmd === "restart") return cmdRestart();
  if (cmd === "migration-up") return cmdMigrationUp();
  if (cmd === "migration-down") return cmdMigrationDown();
  if (cmd === "run") return cmdRun(rest);
  console.error("usage: ior-iso-env.mjs [print|check|admin|stack-apply|hive-attach|restart|migration-up|migration-down|run -- <runner args>]");
  return 2;
}

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirect) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (err) => { console.error(String(err?.message || err)); process.exit(2); });
}
