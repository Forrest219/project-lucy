#!/usr/bin/env node
/**
 * seed-rwd0173-fixtures.mjs — REQ-0173 T00 夹具／脚本准备。
 *
 * SOT：docs/qa/uat/suites/runtime-work-deduplication/suite.md「夹具」与
 * docs/plans/lucy-20261205-s3-to-s4-execution-task-plan.md T5a（TB-173-0）。
 * 只准备首批（T01–T04）主路径夹具：目录护栏／MCP 描述索引、语义发布依赖、
 * 启用表两档。外部目录与完整明细复用既有真实源证据和
 * seed-scale-audit-rows.mjs；Ops 属 T5b，不在本脚本范围。
 *
 * 边界：不冻结正式 T00 配对基线（正式配对待 171／172 基座冻结后再冻结），
 * 不改产品运行代码，凭据仅本机实验口令。默认 dry-run；`--dir` 落本地目录；
 * `--apply` 写入运行中的隔离栈（语义层三树＋access.yaml＋ktx.yaml 连接）。
 *
 * 用法：
 *   node scripts/uat/seed-rwd0173-fixtures.mjs                      # dry-run 计划
 *   node scripts/uat/seed-rwd0173-fixtures.mjs --dir inbox/rwd0173  # 本地目录预览
 *   node scripts/uat/seed-rwd0173-fixtures.mjs --apply              # 写入隔离栈
 *   node scripts/uat/seed-rwd0173-fixtures.mjs --apply --enabled-tier 1500
 *
 * 测试：scripts/uat/__tests__/seed-rwd0173-fixtures.test.mjs
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import YAML from "yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const RWD_SEED = Object.freeze({
  dirConnA: "rwd0173_dir_a",
  dirConnB: "rwd0173_dir_b",
  pubConn: "rwd0173_pub",
  plainOverlayCount: 200,
  schemaKeysPerConn: 200,
  pubSharedManifestTables: 200,
  enabledTierFull: 3200,
  roleA: "rwd_role_dir_a",
  roleB: "rwd_role_dir_b",
  agentA: "rwd_agent_a",
  agentB: "rwd_agent_b",
  physicalDb: "uat_scale_mysql",
  /** 夹具物理表在 uat_scale_mysql 中的起始位（避开 t_00001..t_00400 主基座段）。 */
  physicalBase: 401,
});

const pad3 = (value) => String(value).padStart(3, "0");

export function plainOverlayName(index) {
  return `rwd_plain_${pad3(index)}`;
}

export function schemaManifestName(index) {
  return `rwd_schema_${pad3(index)}`;
}

export function pubOverlayName(index) {
  return `rwd_pub_${pad3(index)}`;
}

function physicalTable(offset) {
  return `t_${String(RWD_SEED.physicalBase + offset).padStart(5, "0")}`;
}

function baseColumnDefs() {
  return [
    "columns:",
    "  - name: c0",
    "    type: number",
    "    pk: true",
    "    nullable: false",
    "  - name: c1",
    "    type: number",
    "    nullable: true",
  ];
}

/** 无显式 Schema 归因的 Overlay（目录护栏／描述索引扫描目标）。 */
export function buildPlainOverlayYaml(sourceName) {
  return [
    `name: ${sourceName}`,
    "",
    "grain:",
    "  - c0",
    "",
    ...baseColumnDefs(),
    "",
    "measures:",
    "  - name: rwd_total_c0",
    "    expr: sum(c0)",
    "",
  ].join("\n");
}

/** 带 joins 的 Overlay（语义发布链／环依赖夹具）。 */
export function buildJoinedOverlayYaml(sourceName, joinTargets) {
  const lines = [
    `name: ${sourceName}`,
    "",
    "grain:",
    "  - c0",
    "",
    ...baseColumnDefs(),
    "",
  ];
  if (joinTargets.length > 0) {
    lines.push("joins:");
    for (const target of joinTargets) {
      lines.push(`  - to: ${target}`);
      lines.push(`    "on": ${sourceName}.c0 = ${target}.c0`);
      lines.push("    relationship: many_to_one");
      lines.push("    source: formal");
      lines.push("");
    }
  }
  return lines.join("\n");
}

/** 单表 Schema Manifest（目录维度：每键一个表，凑满 200 键扫描底座）。 */
export function buildSingleTableManifestYaml(sourceName, physical) {
  return [
    "tables:",
    `  ${sourceName}:`,
    `    table: ${RWD_SEED.physicalDb}.${physical}`,
    "    columns:",
    "      - name: c0",
    "        type: number",
    "        pk: true",
    "        nullable: false",
    "      - name: c1",
    "        type: number",
    "        nullable: true",
    "",
  ].join("\n");
}

/** 语义发布主夹具：N 张表共用 ONE Manifest（SC-02 规模底座）。 */
export function buildSharedManifestYaml(tableCount = RWD_SEED.pubSharedManifestTables, baseOffset = 205) {
  const tables = {};
  for (let i = 0; i < tableCount; i += 1) {
    tables[pubOverlayName(i)] = {
      table: `${RWD_SEED.physicalDb}.${physicalTable(baseOffset + i)}`,
      columns: [
        { name: "c0", type: "number", pk: true, nullable: false },
        { name: "c1", type: "number", nullable: true },
      ],
    };
  }
  return `${YAML.stringify({ tables })}\n`;
}

export function buildCorruptYaml() {
  return "name: rwd_corrupt\n  bad_indent: [\n";
}

/**
 * 目录维度夹具计划（纯函数）。
 * dir_a：200 无显式 Schema Overlay＋200 Schema Manifest 键＋显式 Schema／
 * 同连接跨 Schema 同名／跨连接同名／缺少／损坏对照；dir_b：跨连接同名对侧。
 */
export function planRwdCatalogFixtures() {
  const files = [];
  const connA = RWD_SEED.dirConnA;
  const connB = RWD_SEED.dirConnB;

  // 200 个无显式 Schema 的 Overlay＋对应 200 个 Schema Manifest 键。
  for (let i = 0; i < RWD_SEED.plainOverlayCount; i += 1) {
    const overlay = plainOverlayName(i);
    files.push({ conn: connA, relative: `${overlay}.yaml`, content: buildPlainOverlayYaml(overlay) });
    files.push({
      conn: connA,
      relative: `_schema/${schemaManifestName(i)}.yaml`,
      content: buildSingleTableManifestYaml(`rwd_schema_table_${pad3(i)}`, physicalTable(i)),
    });
  }

  // 显式 Schema 对照：Overlay 由 Manifest 显式归因。
  files.push({
    conn: connA,
    relative: "rwd_explicit_src.yaml",
    content: buildPlainOverlayYaml("rwd_explicit_src"),
  });
  files.push({
    conn: connA,
    relative: "_schema/rwd_explicit.yaml",
    content: buildSingleTableManifestYaml("rwd_explicit_src", physicalTable(200)),
  });

  // 同一连接跨 Schema 同名：两个 Manifest 声明同一 sourceName（共享一个 Overlay 文件）。
  files.push({
    conn: connA,
    relative: "rwd_cross_schema_dup.yaml",
    content: buildPlainOverlayYaml("rwd_cross_schema_dup"),
  });
  files.push({
    conn: connA,
    relative: "_schema/rwd_dup_x.yaml",
    content: buildSingleTableManifestYaml("rwd_cross_schema_dup", physicalTable(201)),
  });
  files.push({
    conn: connA,
    relative: "_schema/rwd_dup_y.yaml",
    content: buildSingleTableManifestYaml("rwd_cross_schema_dup", physicalTable(202)),
  });

  // 跨连接同名：dir_a 与 dir_b 各自归因到不同 Schema 的同名 Overlay。
  files.push({
    conn: connA,
    relative: "rwd_shared_name.yaml",
    content: buildPlainOverlayYaml("rwd_shared_name"),
  });
  files.push({
    conn: connA,
    relative: "_schema/rwd_shared_a.yaml",
    content: buildSingleTableManifestYaml("rwd_shared_name", physicalTable(203)),
  });
  files.push({
    conn: connB,
    relative: "rwd_shared_name.yaml",
    content: buildPlainOverlayYaml("rwd_shared_name"),
  });
  files.push({
    conn: connB,
    relative: "_schema/rwd_shared_b.yaml",
    content: buildSingleTableManifestYaml("rwd_shared_name", physicalTable(204)),
  });

  // 缺少对照：Manifest 有条目、Overlay 文件不存在（故意不写 overlay 文件）。
  files.push({
    conn: connA,
    relative: "_schema/rwd_missing.yaml",
    content: buildSingleTableManifestYaml("rwd_missing_src", physicalTable(205)),
  });

  // 损坏对照：Overlay 文件内容为非法 YAML。
  files.push({ conn: connA, relative: "rwd_corrupt.yaml", content: buildCorruptYaml() });

  return files;
}

/**
 * 语义发布维度夹具计划（纯函数）。
 * pub：200 表共用一个 Manifest＋链／环／共享 Overlay（V01 冲突）／跨 Schema 依赖／损坏文件。
 */
export function planRwdPublishFixtures() {
  const files = [];
  const conn = RWD_SEED.pubConn;

  files.push({
    conn,
    relative: "_schema/rwd_main.yaml",
    content: buildSharedManifestYaml(),
  });
  for (let i = 0; i < RWD_SEED.pubSharedManifestTables; i += 1) {
    files.push({ conn, relative: `${pubOverlayName(i)}.yaml`, content: buildPlainOverlayYaml(pubOverlayName(i)) });
  }

  // 链：a→b→c；c 再跨 Schema 指向主 Manifest 的第一张表。
  files.push({ conn, relative: "rwd_chain_a.yaml", content: buildJoinedOverlayYaml("rwd_chain_a", ["rwd_chain_b"]) });
  files.push({ conn, relative: "rwd_chain_b.yaml", content: buildJoinedOverlayYaml("rwd_chain_b", ["rwd_chain_c"]) });
  files.push({
    conn,
    relative: "rwd_chain_c.yaml",
    content: buildJoinedOverlayYaml("rwd_chain_c", ["rwd_chain_b", pubOverlayName(0)]),
  });

  // 环：a↔b。
  files.push({ conn, relative: "rwd_ring_a.yaml", content: buildJoinedOverlayYaml("rwd_ring_a", ["rwd_ring_b"]) });
  files.push({ conn, relative: "rwd_ring_b.yaml", content: buildJoinedOverlayYaml("rwd_ring_b", ["rwd_ring_a"]) });

  // 共享 Overlay（V01 冲突）：两个 Schema 声明同一 sourceName，只有一个 Overlay 文件。
  files.push({
    conn,
    relative: "rwd_shared_conflict.yaml",
    content: buildPlainOverlayYaml("rwd_shared_conflict"),
  });
  files.push({
    conn,
    relative: "_schema/rwd_conflict_x.yaml",
    content: buildSingleTableManifestYaml("rwd_shared_conflict", physicalTable(206)),
  });
  files.push({
    conn,
    relative: "_schema/rwd_conflict_y.yaml",
    content: buildSingleTableManifestYaml("rwd_shared_conflict", physicalTable(207)),
  });

  // 链／环的 Manifest 归因（依赖闭包按 manifest 声明的身份解析）。
  const controlTables = {};
  for (const [name, offset] of [
    ["rwd_chain_a", 208],
    ["rwd_chain_b", 209],
    ["rwd_chain_c", 210],
    ["rwd_ring_a", 211],
    ["rwd_ring_b", 212],
  ]) {
    controlTables[name] = {
      table: `${RWD_SEED.physicalDb}.${physicalTable(offset)}`,
      columns: [
        { name: "c0", type: "number", pk: true, nullable: false },
        { name: "c1", type: "number", nullable: true },
      ],
    };
  }
  files.push({ conn, relative: "_schema/rwd_pub_controls.yaml", content: `${YAML.stringify({ tables: controlTables })}\n` });

  // 损坏文件对照。
  files.push({ conn, relative: "rwd_pub_corrupt.yaml", content: buildCorruptYaml() });

  return files;
}

/** 启用表两档（SC-04：同一连接 1,500／3,000；full＝seed-target-3m 的 3,200 全量）。 */
export function rwdEnabledTierList(tier) {
  const count = tier === 1500 || tier === 3000 ? tier : RWD_SEED.enabledTierFull;
  return Array.from({ length: count }, (_, i) => `${RWD_SEED.physicalDb}.t_${String(i + 1).padStart(5, "0")}`);
}

/** 两个各自只可见其规范来源的 Agent Role YAML（目录维度负控）。 */
export function buildRwdAgentRolesYaml() {
  const dirA = [
    ...Array.from({ length: RWD_SEED.plainOverlayCount }, (_, i) => plainOverlayName(i)),
    "rwd_explicit_src",
    "rwd_cross_schema_dup",
    "rwd_shared_name",
    "rwd_corrupt",
    "rwd_missing_src",
  ];
  const lines = [
    `  ${RWD_SEED.roleA}:`,
    "    description: RWD-0173 目录护栏 Agent A（仅 dir_a 规范来源，勿用于生产）",
    "    permission_model_version: 2",
    "    allow:",
    "      connections:",
    `        - ${RWD_SEED.dirConnA}`,
    "      tableSelectors:",
    `        - connection: ${RWD_SEED.dirConnA}`,
    `          schema: ${RWD_SEED.physicalDb}`,
    "          names:",
  ];
  for (const name of dirA) lines.push(`            - ${name}`);
  lines.push("          row_access: all");
  lines.push("      tools:");
  lines.push("        - lucy_catalog");
  lines.push("        - lucy_query");
  lines.push("        - lucy_read_source");
  lines.push("");
  lines.push(`  ${RWD_SEED.roleB}:`);
  lines.push("    description: RWD-0173 目录护栏 Agent B（仅 dir_b 同名来源，勿用于生产）");
  lines.push("    permission_model_version: 2");
  lines.push("    allow:");
  lines.push("      connections:");
  lines.push(`        - ${RWD_SEED.dirConnB}`);
  lines.push("      tableSelectors:");
  lines.push(`        - connection: ${RWD_SEED.dirConnB}`);
  lines.push(`          schema: ${RWD_SEED.physicalDb}`);
  lines.push("          names:");
  lines.push("            - rwd_shared_name");
  lines.push("          row_access: all");
  lines.push("      tools:");
  lines.push("        - lucy_catalog");
  lines.push("        - lucy_query");
  lines.push("        - lucy_read_source");
  return lines.join("\n");
}

function rwdTokenHash(agentId, label) {
  return "sha256:" + createHash("sha256")
    .update(`rwd0173-token|${agentId}|${label}|20261205`)
    .digest("hex");
}

/** 两个 Agent 用户块（确定性 token hash，便于纯 MCP 身份重放）。 */
export function buildRwdAgentUsersYaml() {
  const lines = [];
  for (const [agentId, roleId] of [
    [RWD_SEED.agentA, RWD_SEED.roleA],
    [RWD_SEED.agentB, RWD_SEED.roleB],
  ]) {
    lines.push(`  - id: ${agentId}`);
    lines.push(`    name: RWD-0173 ${agentId}`);
    lines.push("    enabled: true");
    lines.push("    note: RWD-0173 目录护栏夹具，请勿用于生产。");
    lines.push("    tokens:");
    lines.push(`      - hash: ${rwdTokenHash(agentId, "rwdtk1")}`);
    lines.push("        label: rwdtk1");
    lines.push("        created: 2026-12-05");
    lines.push(`    role: ${roleId}`);
  }
  return lines.join("\n");
}

/** 剥离既有 RWD 特殊 Role／Agent 块后追加新块（幂等）。 */
export function upsertRwdAccessEntries(accessText) {
  const roleIds = [RWD_SEED.roleA, RWD_SEED.roleB];
  const agentIds = [RWD_SEED.agentA, RWD_SEED.agentB];
  const lines = accessText.split("\n");
  const kept = [];
  let skipping = false;
  for (const line of lines) {
    const roleMatch = /^  ([a-zA-Z0-9_]+):\s*$/.exec(line);
    if (roleMatch && roleIds.includes(roleMatch[1])) {
      skipping = true;
      continue;
    }
    const agentMatch = /^  - id: (\S+)\s*$/.exec(line);
    if (agentMatch && agentIds.includes(agentMatch[1])) {
      skipping = true;
      continue;
    }
    if (skipping) {
      if (/^  [a-zA-Z0-9_]+:/.test(line) || /^users:/.test(line) || /^defaults:/.test(line) || /^  - id: /.test(line)) {
        skipping = false;
      } else {
        continue;
      }
    }
    kept.push(line);
  }
  let out = kept.join("\n");
  const roleBlock = buildRwdAgentRolesYaml();
  const userBlock = buildRwdAgentUsersYaml();
  out = out.replace(/^users:/m, `${roleBlock}\n\nusers:`);
  out = out.replace(/\n$/, "");
  out += `\n${userBlock}\n`;
  return out;
}

/** 夹具连接条目（复制基座连接的传输配置，替换为夹具启表面）。 */
export function fixtureConnectionEntry(baseConnection, enabledTables, schemaName) {
  const entry = { ...baseConnection };
  entry.schemas = [schemaName];
  entry.enabled_tables = enabledTables;
  return entry;
}

export function fixtureConnectionIds() {
  return [RWD_SEED.dirConnA, RWD_SEED.dirConnB, RWD_SEED.pubConn];
}

/** 幂等合入三个夹具连接到 ktx.yaml（保留既有连接）。 */
export function mergeFixtureConnections(ktxText, baseConnection) {
  const parsed = YAML.parse(ktxText || "{}") || {};
  const connections = parsed.connections && typeof parsed.connections === "object" ? parsed.connections : {};
  const dirATables = [
    ...Array.from({ length: RWD_SEED.plainOverlayCount }, (_, i) => plainOverlayName(i)),
    "rwd_explicit_src",
    "rwd_cross_schema_dup",
    "rwd_shared_name",
    "rwd_corrupt",
    "rwd_missing_src",
  ];
  const pubTables = [
    ...Array.from({ length: RWD_SEED.pubSharedManifestTables }, (_, i) => pubOverlayName(i)),
    "rwd_chain_a",
    "rwd_chain_b",
    "rwd_chain_c",
    "rwd_ring_a",
    "rwd_ring_b",
    "rwd_shared_conflict",
    "rwd_pub_corrupt",
  ];
  const fixtureEntries = {
    [RWD_SEED.dirConnA]: fixtureConnectionEntry(baseConnection, dirATables, RWD_SEED.physicalDb),
    [RWD_SEED.dirConnB]: fixtureConnectionEntry(baseConnection, ["rwd_shared_name"], RWD_SEED.physicalDb),
    [RWD_SEED.pubConn]: fixtureConnectionEntry(baseConnection, pubTables, RWD_SEED.physicalDb),
  };
  for (const [id, entry] of Object.entries(fixtureEntries)) {
    connections[id] = entry;
  }
  parsed.connections = connections;
  return `${YAML.stringify(parsed)}\n`;
}

/** 在 ktx.yaml 主连接上切换启用表两档（RWD-04 分档跑测用）。 */
export function rewriteEnabledTier(ktxText, tier) {
  const parsed = YAML.parse(ktxText || "{}") || {};
  const primary = parsed.connections?.uat_t3m_scale;
  if (!primary) throw new Error("[seed-rwd0173] ktx.yaml 缺少主连接 uat_t3m_scale");
  primary.enabled_tables = rwdEnabledTierList(tier);
  return `${YAML.stringify(parsed)}\n`;
}

export function parseArgs(argv) {
  const opts = { dryRun: true, dir: null, apply: false, enabledTier: null, skipRestart: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") opts.apply = true;
    else if (arg === "--dir") opts.dir = argv[++i] ?? null;
    else if (arg === "--enabled-tier") {
      const tier = Number(argv[++i]);
      if (![1500, 3000, RWD_SEED.enabledTierFull].includes(tier)) {
        return { error: `未知启用表档位：${argv[i]}（支持 1500／3000／${RWD_SEED.enabledTierFull}）` };
      }
      opts.enabledTier = tier;
    } else if (arg === "--skip-restart") opts.skipRestart = true;
    else return { error: `未知参数：${arg}（支持 --apply、--dir、--enabled-tier、--skip-restart）` };
  }
  return opts;
}

/** 汇总全部夹具文件（目录＋语义发布）。 */
export function allRwdFixtureFiles() {
  return [...planRwdCatalogFixtures(), ...planRwdPublishFixtures()];
}

function createRealDeps(env) {
  const LUCY = env.UAT_LUCY_CONTAINER || "compose-lucy-1";
  const HEALTH_URL = `http://127.0.0.1:${env.LUCY_DEMO_WEBUI_HOST_PORT || 55176}/api/health`;
  const dockerOut = (args, input) =>
    execFileSync("docker", args, {
      stdio: ["pipe", "pipe", "pipe"],
      input,
      maxBuffer: 512 * 1024 * 1024,
    }).toString();
  const lucyNode = (js, input) => dockerOut(["exec", "-i", LUCY, "node", "-e", js], input);

  return {
    lucyContainer: LUCY,
    running(container) {
      try {
        return dockerOut(["inspect", "-f", "{{.State.Running}}", container]).trim() === "true";
      } catch {
        return false;
      }
    },
    detectSemanticLayerRoot() {
      return dockerOut([
        "exec", LUCY, "sh", "-c",
        'if [ -d /data/lucy/config/semantic-layer ]; then echo /data/lucy/config/semantic-layer; else echo /data/lucy/semantic-layer; fi',
      ]).trim();
    },
    writeSemanticFiles(root, files) {
      const script = [
        'const fs=require("fs"),path=require("path");',
        'let buf="";process.stdin.on("data",c=>buf+=c).on("end",()=>{',
        "const {root,files}=JSON.parse(buf);",
        'const roots=Array.from(new Set([root,"/data/lucy/config/semantic-layer","/data/lucy/runtime/semantic-layer","/data/lucy/semantic-layer"].filter(r=>fs.existsSync(path.dirname(r))||r===root)));',
        "let written=0,skipped=0;",
        "for(const f of files){",
        "for(const r of roots){",
        'const file=path.join(r,f.conn,f.relative);',
        "try{fs.mkdirSync(path.dirname(file),{recursive:true});}catch{continue;}",
        'if(fs.existsSync(file)&&!f.force){skipped++;continue;}',
        'fs.writeFileSync(file,f.content,"utf8");written++;',
        "}}",
        "console.log(JSON.stringify({written,skipped}));",
        "});",
      ].join("");
      return JSON.parse(lucyNode(script, JSON.stringify({ root, files })));
    },
    readKtxYaml() {
      return dockerOut(["exec", LUCY, "cat", "/data/lucy/ktx.yaml"]);
    },
    writeKtxYaml(text) {
      const tmp = mkdtempSync(path.join(tmpdir(), "rwd0173-ktx-"));
      try {
        const local = path.join(tmp, "ktx.yaml");
        writeFileSync(local, text);
        execFileSync("docker", ["cp", local, `${LUCY}:/data/lucy/ktx.yaml`], { stdio: "pipe" });
        try {
          execFileSync("docker", ["exec", "-u", "0", LUCY, "chown", "10001:10001", "/data/lucy/ktx.yaml"], { stdio: "pipe" });
        } catch {
          // ignore chown failures on non-rootless stacks
        }
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
    readAccessYaml() {
      return dockerOut(["exec", LUCY, "cat", "/data/lucy/webui/config/access.yaml"]);
    },
    writeAccessYaml(text) {
      const tmp = mkdtempSync(path.join(tmpdir(), "rwd0173-access-"));
      try {
        const local = path.join(tmp, "access.yaml");
        writeFileSync(local, text);
        execFileSync("docker", ["cp", local, `${LUCY}:/data/lucy/webui/config/access.yaml`], { stdio: "pipe" });
        try {
          execFileSync("docker", ["exec", "-u", "0", LUCY, "chown", "10001:10001", "/data/lucy/webui/config/access.yaml"], { stdio: "pipe" });
        } catch {
          // ignore
        }
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
    restartAndWait() {
      dockerOut(["restart", LUCY]);
      const deadline = Date.now() + 180_000;
      while (Date.now() < deadline) {
        try {
          const out = execFileSync("curl", ["-sf", HEALTH_URL], { stdio: ["pipe", "pipe", "pipe"] }).toString();
          if (out.includes("ok") || out.includes("gitSha")) return;
        } catch {
          // retry
        }
        execFileSync("sleep", ["3"]);
      }
      throw new Error(`健康检查超时：${HEALTH_URL}`);
    },
  };
}

export async function runSeed(argv, deps, io = { log: console.log, error: console.error }) {
  const opts = parseArgs(argv);
  if (opts.error) {
    io.error(`[seed-rwd0173] ${opts.error}`);
    return 2;
  }
  const files = allRwdFixtureFiles();
  const schemaKeyCount = files.filter((file) => file.relative.startsWith("_schema/")).length;
  const overlayCount = files.filter((file) => !file.relative.startsWith("_schema/")).length;
  io.log(`[seed-rwd0173] plan: files=${files.length} overlays=${overlayCount} schema-keys=${schemaKeyCount} conns=${fixtureConnectionIds().join("/")}`);

  if (opts.dir) {
    const base = path.resolve(opts.dir);
    for (const file of files) {
      const target = path.join(base, file.conn, file.relative);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, file.content);
    }
    io.log(`[seed-rwd0173] 本地目录已写入：${base}`);
    return 0;
  }

  if (!opts.apply) {
    io.log("[seed-rwd0173] DRY_RUN — 不写盘（--dir 预览或 --apply 落栈）");
    return 0;
  }

  if (!deps.running(deps.lucyContainer)) {
    io.error(`[seed-rwd0173] 容器未运行：${deps.lucyContainer}`);
    return 2;
  }

  const semRoot = deps.detectSemanticLayerRoot();
  const wr = deps.writeSemanticFiles(semRoot, files.map((file) => ({ ...file, force: false })));
  io.log(`[seed-rwd0173] semantic files written=${wr.written} skipped=${wr.skipped}`);

  const rawKtx = deps.readKtxYaml();
  const parsedKtx = YAML.parse(rawKtx || "{}") || {};
  const baseConnection = parsedKtx.connections?.uat_t3m_scale;
  if (!baseConnection) {
    io.error("[seed-rwd0173] ktx.yaml 缺少基座连接 uat_t3m_scale，请先运行 seed-target-3m");
    return 2;
  }
  let ktxText = mergeFixtureConnections(rawKtx, baseConnection);
  if (opts.enabledTier !== null) {
    ktxText = rewriteEnabledTier(ktxText, opts.enabledTier);
    io.log(`[seed-rwd0173] 启用表档位已切至 ${opts.enabledTier}`);
  }
  deps.writeKtxYaml(ktxText);

  const access = upsertRwdAccessEntries(deps.readAccessYaml());
  deps.writeAccessYaml(access);
  io.log(`[seed-rwd0173] access roles/agents upserted（${RWD_SEED.roleA}/${RWD_SEED.roleB}）`);

  if (!opts.skipRestart) {
    io.log("[seed-rwd0173] restart Lucy…");
    deps.restartAndWait();
  }

  io.log("[seed-rwd0173] done（T00 夹具已就绪；正式配对基线待 171／172 冻结后另行冻结）");
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runSeed(process.argv.slice(2), createRealDeps(process.env))
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`[seed-rwd0173] ${err?.message || err}`);
      process.exit(1);
    });
}
