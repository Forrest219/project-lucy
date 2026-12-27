#!/usr/bin/env node
/**
 * seed-scale-compat-identities.mjs — MCP-PERF 隔离栈的 P1-54 题库专用身份造数。
 *
 * SOT：scripts/e2e/contracts/mcp-upgrade-journeys.yaml（identities/roles）与
 * scripts/e2e/contracts/mcp-compat-config-profile.yaml（fixtureRoles 合同）。
 * 本脚本只落台：① 应用 compat profile 的 fixtureRoles（复用
 * applyCompatConfigProfile，merge 进 access.yaml roles）；② 为题库 identities
 * 引用的每个 tokenRef 造启用身份＋自有凭据（sha256 哈希入 access.yaml，
 * 明文写仓外 0600 JSON 供 COMPAT_TOKEN_* 环境变量消费）。不新增题目、
 * 不改角色合同语义。
 *
 * P1-B（REQ-0331）：在不动原 uat_compat_readonly_mysql／uat_compat_demo_readonly／
 * COMPAT_TOKEN_READONLY 授权与拒绝对照的前提下，独立新增正向业务身份
 * uat_compat_business（角色 uat_compat_business_mysql、COMPAT_TOKEN_BUSINESS），
 * 仅授权 demo-mysql 的三张 superstore 表，工具集为原只读权限外加 lucy_read_source。
 *
 * 幂等：重跑先剥离本脚本先前写入的角色块（uat_compat_*／compat_fixture_*）与
 * uat_compat_* 身份再重建，兼容旧版本已灌过的栈，不产生重复 YAML。明文 token
 * 只写仓外 0600 JSON，access.yaml 仅落 sha256 哈希。
 *
 * 用法：node scripts/uat/seed-scale-compat-identities.mjs
 * 覆盖：UAT_LUCY_CONTAINER（默认 compose-lucy-1）、UAT_COMPAT_TOKEN_FILE
 *       （默认 <repo>/../.lucy-secrets/mcp-compat-tokens-uat.json）、
 *       LUCY_DEMO_WEBUI_HOST_PORT（55176）
 */
import { execFileSync } from "node:child_process";
import { parse } from "yaml";
import { EXTRA_ROLE_YAML, calibrated, queryOnly, checkCalibrationStack, verifyReadOnlyPair } from "./lib/p154-readonly.mjs";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LUCY = process.env.UAT_LUCY_CONTAINER || "compose-lucy-1";
const ACCESS_YAML = "/data/lucy/webui/config/access.yaml";
const HEALTH_URL = `http://127.0.0.1:${process.env.LUCY_DEMO_WEBUI_HOST_PORT || 55176}/api/health`;
const TOKEN_FILE = process.env.UAT_COMPAT_TOKEN_FILE ||
  path.resolve(REPO_ROOT, "..", ".lucy-secrets", "mcp-compat-tokens-uat.json");
const SEED = 20261123;

/** 题库 identities → 落台身份（id／绑定角色）。 */
export const IDENTITIES = [
  { id: queryOnly, role: "uat_compat_readonly_mysql", uses: "demo_readonly（只读 demo-mysql；deny_readonly_ops 复用）" },
  { id: "uat_compat_business", role: "uat_compat_business_mysql", uses: "正向业务身份（demo-mysql 三张 superstore 只读＋lucy_read_source）" },
  { id: "uat_compat_demo_ops", role: "lucy_ops_reader", uses: "allow_ops_w0／deny_ops_superstore" },
  { id: "uat_compat_dual_conn", role: "uat_perf_role_a", uses: "dual_conn_readonly（demo-mysql＋lucy-ops 双连接）" },
  { id: "uat_compat_no_query", role: "compat_fixture_no_lucy_query", uses: "deny_no_query" },
  { id: "uat_compat_frozen_w0", role: "compat_fixture_frozen_w0_only", uses: "deny_frozen_w0" },
  { id: "uat_compat_table_a", role: "compat_fixture_table_a_only", uses: "table_a_only" },
  { id: "uat_compat_table_ab", role: "compat_fixture_table_ab", uses: "table_a_allow／table_ab_allow" },
  { id: "uat_compat_fields_masked", role: "compat_fixture_fields_masked", uses: "field_restricted" },
  { id: "uat_compat_fields_full", role: "compat_fixture_fields_full", uses: "field_full" },
  { id: "uat_compat_ops_w1w2", role: "compat_fixture_ops_w1w2", uses: "allow_ops_w1w2" },
  { id: "uat_compat_row_scoped", role: "compat_fixture_row_policy_unproven_gate", uses: "row_scoped_deal" },
];

/** 只读辅助角色沿用主干 lib/p154-readonly.mjs 的同一份定义，保证 pair 预检同源。 */
export { EXTRA_ROLE_YAML };

/** P1-B 独立正向业务角色：三张 superstore 表＋原只读工具集＋lucy_read_source，无通配符。 */
export const BUSINESS_ROLE_YAML = `  uat_compat_business_mysql:
    description: UAT MCP-PERF 正向业务身份角色（demo-mysql 三张 superstore 表只读，基线只读工具集＋lucy_read_source，勿用于生产）
    allow:
      connections:
        - demo-mysql
      tableSelectors:
        - connection: demo-mysql
          schema: dataforai
          names:
            - superstore_orders
            - superstore_returns
            - superstore_people
      tools:
        - lucy_catalog
        - connection_list
        - lucy_query
        - lucy_begin_question
        - lucy_continue_question
        - lucy_read_source`;

/** token 明文 → 环境变量名（与题库 tokenRef 对齐）。 */
export const TOKEN_ENV = new Map([
  [queryOnly, "COMPAT_TOKEN_READONLY"],
  ["uat_compat_business", "COMPAT_TOKEN_BUSINESS"],
  ["uat_compat_demo_ops", "COMPAT_TOKEN_DEMO_OPS"],
  ["uat_compat_dual_conn", "COMPAT_TOKEN_DUAL_CONN"],
  ["uat_compat_no_query", "COMPAT_TOKEN_NO_QUERY"],
  ["uat_compat_frozen_w0", "COMPAT_TOKEN_FROZEN_W0"],
  ["uat_compat_table_a", "COMPAT_TOKEN_TABLE_A"],
  ["uat_compat_table_ab", "COMPAT_TOKEN_TABLE_AB"],
  ["uat_compat_fields_masked", "COMPAT_TOKEN_FIELD_RESTRICTED"],
  ["uat_compat_fields_full", "COMPAT_TOKEN_FIELD_FULL"],
  ["uat_compat_ops_w1w2", "COMPAT_TOKEN_OPS_W1W2"],
  ["uat_compat_row_scoped", "COMPAT_TOKEN_ROW_SCOPED"],
]);

const pair = process.env.UAT_COMPAT_P154_READONLY === "1";
const fresh = new Map();
if (pair) {
  checkCalibrationStack(process.env);
  IDENTITIES.push({ id: calibrated, role: "demo_readonly", uses: "P1-54 demo_readonly" });
  TOKEN_ENV.set(queryOnly, "COMPAT_TOKEN_QUERY_ONLY");
  TOKEN_ENV.set(calibrated, "COMPAT_TOKEN_READONLY");
  for (const id of [queryOnly, calibrated]) fresh.set(id, randomBytes(32).toString("hex"));
}

export function tokenPlain(agentId) {
  if (fresh.has(agentId)) return fresh.get(agentId);
  return `uat-scale-token|${agentId}|compat1|${SEED}`;
}

export function tokenHash(agentId) {
  return "sha256:" + createHash("sha256").update(tokenPlain(agentId)).digest("hex");
}

function docker(...args) {
  return execFileSync("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
}

function stopLucy() {
  docker("stop", LUCY);
  console.log(`[seed-compat] 已停止 ${LUCY}`);
}

function startLucyAndWaitHealth() {
  docker("start", LUCY);
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    try {
      const out = execFileSync("curl", ["-sf", HEALTH_URL], { stdio: ["pipe", "pipe", "pipe"] }).toString();
      if (out.includes("\"ok\"") || out.includes("gitSha")) {
        console.log("[seed-compat] 健康检查通过 " + HEALTH_URL);
        return;
      }
    } catch { /* retry */ }
    execFileSync("sleep", ["3"]);
  }
  throw new Error("健康检查超时：" + HEALTH_URL);
}

/** 剥离既有 uat_compat_* 用户块（幂等）。 */
export function stripCompatUsers(text) {
  const lines = text.split("\n");
  const out = [];
  let skipping = false;
  for (const line of lines) {
    if (skipping) {
      if (/^  - id: /.test(line) || /^[A-Za-z_][A-Za-z0-9_]*:/.test(line)) {
        skipping = false;
      } else {
        continue;
      }
    }
    if (/^  - id: uat_compat_[A-Za-z0-9_]*\s*(#.*)?$/.test(line)) {
      skipping = true;
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

export function genUserYaml(identity) {
  const lines = [];
  lines.push(`  - id: ${identity.id}`);
  lines.push(`    name: UAT Compat ${identity.id.replace("uat_compat_", "")}`);
  lines.push(`    enabled: true`);
  lines.push(`    note: UAT MCP-PERF 兼容夹具身份（${identity.uses}），请勿用于生产。`);
  lines.push(`    tokens:`);
  lines.push(`      - hash: ${tokenHash(identity.id)}`);
  lines.push(`        label: compat1`);
  lines.push(`        created: 2026-11-26`);
  if (identity.role) lines.push(`    role: ${identity.role}`);
  return lines.join("\n");
}

export function writeTokenFile(outputPath = TOKEN_FILE) {
  const tokens = {};
  for (const [id, envName] of TOKEN_ENV) tokens[envName] = tokenPlain(id);
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 });
  writeFileSync(outputPath, JSON.stringify(tokens, null, 2) + "\n", { mode: 0o600 });
  chmodSync(outputPath, 0o600);
  console.log(`[seed-compat] Token 文件已写入 ${outputPath}（0600，${Object.keys(tokens).length} 条）`);
  return tokens;
}

/** 从 compat profile 合同提取 fixtureRoles YAML 段（与 access.yaml roles 同缩进）。 */
export function extractFixtureRolesYaml(profileYaml) {
  const tail = profileYaml.split(/^fixtureRoles:\s*$/m)[1];
  if (tail === undefined) throw new Error("compat profile 缺少 fixtureRoles 段");
  return tail.split(/^\S/m)[0].replace(/^  /gm, "  ").trimEnd();
}

function removeExactBlock(text, block) {
  if (!block) return text;
  let out = text;
  for (;;) {
    const idx = out.indexOf(block);
    if (idx === -1) return out;
    let start = idx;
    let end = idx + block.length;
    if (out[end] === "\n") end += 1;
    else if (start > 0 && out[start - 1] === "\n") start -= 1;
    out = out.slice(0, start) + out.slice(end);
  }
}

/**
 * 剥离本脚本先前写入的角色块（整块精确匹配，含 fixture 内的注释）。
 * 覆盖当前新组合块、旧版只读＋fixture 组合块、历史重复灌入的单块；
 * 不按前缀误删不属于本任务的其它角色（即使带 uat_compat_ 前缀）。
 */
export function stripCompatRoleBlocks(text, fixtureRolesYaml = "") {
  const extra = EXTRA_ROLE_YAML.trimEnd();
  const business = BUSINESS_ROLE_YAML.trimEnd();
  const fixture = String(fixtureRolesYaml ?? "").trimEnd();
  const fixtureVariants = [];
  if (fixture) {
    fixtureVariants.push(fixture);
    const bare = fixture.replace(/^\n+/, "");
    if (bare !== fixture) fixtureVariants.push(bare);
  }
  const blocks = [];
  for (const variant of fixtureVariants) {
    blocks.push(`${extra}\n${business}\n${variant}`);
    blocks.push(`${extra}\n${variant}`);
  }
  blocks.push(`${extra}\n${business}`);
  for (const variant of fixtureVariants) blocks.push(variant);
  blocks.push(extra, business);
  let out = String(text ?? "");
  for (const block of blocks) out = removeExactBlock(out, block);
  return out;
}

/** 生成最终 access.yaml：旧版／新版重复灌入均幂等，不产生重复角色或身份。 */
export function buildCompatAccessYaml(originalYaml, fixtureRolesYaml) {
  if (!/^roles:\s*$/m.test(originalYaml)) throw new Error("access.yaml 缺少 roles 段");
  if (!/^defaults:/m.test(originalYaml)) throw new Error("access.yaml 缺少 defaults 段");
  const rolesBlock = `${EXTRA_ROLE_YAML}\n${BUSINESS_ROLE_YAML}\n${fixtureRolesYaml.trimEnd()}`;
  let out = stripCompatRoleBlocks(originalYaml, fixtureRolesYaml);
  out = out.replace(/^(roles:\s*)$/m, `$1\n${rolesBlock}`);
  out = stripCompatUsers(out).replace(/\s+$/, "");
  const userBlock = IDENTITIES.map(genUserYaml).join("\n");
  out = out.replace(/^defaults:/m, `${userBlock}\ndefaults:`);
  return out + "\n";
}

function main() {
  console.log(`[seed-compat] 目标：compat 专用身份 ${IDENTITIES.length}（角色合同=compat-config-profile.yaml）`);
  const tmp = mkdtempSync(path.join(tmpdir(), "uat-seed-compat-"));

  if (pair) {
    const project = docker("inspect", "--format", '{{index .Config.Labels "com.docker.compose.project"}}', LUCY);
    if (project.toString().trim() !== process.env.MIP_STACK_PROJECT) throw new Error("P1-54 project mismatch");
  }
  stopLucy();

  const localYaml = path.join(tmp, "access.yaml");
  docker("cp", `${LUCY}:${ACCESS_YAML}`, localYaml);
  const original = readFileSync(localYaml, "utf8");
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
  const bakLocal = path.join(tmp, "access.yaml.bak");
  writeFileSync(bakLocal, original);
  docker("cp", bakLocal, `${LUCY}:${ACCESS_YAML}.bak-${stamp}`);
  console.log(`[seed-compat] 已备份 ${ACCESS_YAML}.bak-${stamp}`);

  // ① fixtureRoles merge（applyCompatConfigProfile 以 --project-root 方式不可用：
  // 它操作宿主路径；这里直接在容器内以同合同 merge——用其 yaml 的 fixtureRoles 段）。
  // 幂等（2026-12-07／REQ-0331 P1-B）：先剥离本脚本先前写入的全部 uat_compat_*／
  // compat_fixture_* 角色块（含旧版本只写单角色的栈），再插入当前块，避免重复 YAML。
  const profileYaml = readFileSync(path.join(REPO_ROOT, "scripts/e2e/contracts/mcp-compat-config-profile.yaml"), "utf8");
  const fixtureRolesYaml = extractFixtureRolesYaml(profileYaml);
  const finalYaml = buildCompatAccessYaml(original, fixtureRolesYaml);
  if (pair) {
    const template = readFileSync(path.join(REPO_ROOT, "examples/docker-demo/project-template/webui/config/access.yaml"), "utf8");
    const bank = readFileSync(path.join(REPO_ROOT, "scripts/e2e/contracts/mcp-upgrade-journeys.yaml"), "utf8");
    let documents;
    try { documents = [finalYaml, template, profileYaml, bank].map(text => parse(text)); }
    catch { throw new Error("P1-54 invalid fixture YAML"); }
    console.log("[seed-compat] P1-54 pair " + verifyReadOnlyPair(...documents));
  }
  writeFileSync(localYaml, finalYaml);
  docker("cp", localYaml, `${LUCY}:${ACCESS_YAML}`);
  console.log(`[seed-compat] 已写入 ${ACCESS_YAML}（${finalYaml.split("\n").length} 行）`);

  startLucyAndWaitHealth();

  const verifyJs = [
    'const y=require("/app/node_modules/yaml"),fs=require("fs");',
    `const c=y.parse(fs.readFileSync("${ACCESS_YAML}","utf8"));`,
    'const us=(c.users||[]).filter(u=>String(u.id).startsWith("uat_compat_"));',
    'const roles=Object.keys(c.roles||{}).filter(r=>r.startsWith("compat_fixture_"));',
    'const bad=us.filter(u=>u.enabled===false||(u.tokens||[]).length===0||!u.role).length;',
    'const business=Boolean(c.roles&&c.roles.uat_compat_business_mysql&&c.roles.uat_compat_readonly_mysql);',
    "console.log(JSON.stringify({users:us.length,fixtureRoles:roles.length,bad,business}));",
  ].join("");
  const r = JSON.parse(docker("exec", LUCY, "node", "-e", verifyJs).toString());
  console.log(`[seed-compat] 复核：身份 ${r.users}／fixture 角色 ${r.fixtureRoles}／不合规 ${r.bad}`);
  if (r.users < IDENTITIES.length || r.fixtureRoles < 8 || r.bad > 0 || !r.business) {
    console.error("[seed-compat] 复核未达标");
    process.exit(1);
  }

  writeTokenFile();
  console.log("[seed-compat] 完成，compat 专用身份就绪");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
