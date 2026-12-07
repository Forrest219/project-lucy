#!/usr/bin/env node
/**
 * seed-target-10k.mjs — REQ-0186 MVP：将运行中栈灌至 scale-baseline §1.4。
 *
 * 并列于 seed-target-3m.mjs（不改写 3m 默认常量）。可 import 3m 纯函数补齐 §1.3；
 * 表／Role／marker 命名空间独立：uat_role_wide_5k／profile=target-10k。
 *
 * 发现：优先 UAT_SCALE_XL／uat_scale_mysql_xl（默认 12000）；缺则扩主库 ≥10000。
 * 启用：enabled_tables ≥8000（主连接落齐）。宽 Role：显式 names ≥5000。
 *
 * 用法：
 *   node scripts/uat/seed-target-10k.mjs
 *   node scripts/uat/seed-target-10k.mjs --force
 *   node scripts/uat/seed-target-10k.mjs --dry-run
 *
 * 测试：scripts/uat/__tests__/seed-target-10k.test.mjs
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { TARGET_10K, TARGET_3M } from "./check-uat-scale-baseline.mjs";
import {
  T3M_SEED,
  tableName,
  planTarget3mInfra,
  mergePrimaryConnection,
  upsertTarget3mRoles,
  parseArgs as parseSeedArgs,
  runSeed as runTarget3mSeed,
} from "./seed-target-3m.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const T10K_SEED = Object.freeze({
  ...TARGET_3M,
  minDiscoveryTables: TARGET_10K.minDiscoveryTables,
  minEnabledTables: TARGET_10K.minEnabledTables,
  wideRoleId: TARGET_10K.wideRoleId,
  wideRoleTables: TARGET_10K.minWideTables,
  catalogBoundRoleId: TARGET_10K.catalogBoundRoleId,
  smallRoleId: TARGET_10K.smallRoleId,
  mysqlDb: T3M_SEED.mysqlDb,
  mysqlXlDb: TARGET_10K.mysqlXlDb,
  mysqlXlTables: Number(process.env.UAT_SCALE_MYSQL_XL_TABLES || 12000),
  mysqlCols: T3M_SEED.mysqlCols,
  wideCols: T3M_SEED.wideCols,
  connPrefix: T3M_SEED.connPrefix,
  schemaPrefix: T3M_SEED.schemaPrefix,
  primaryConnId: T3M_SEED.primaryConnId,
  /** 主库物理表目标：至少覆盖启用下限；无 XL 时抬到发现下限。 */
  mysqlTables: TARGET_10K.minEnabledTables,
  rlsOnWide: 100,
  seedTag: "uat-target-10k",
});

export function parseArgs(argv) {
  return parseSeedArgs(argv);
}

/** 规划发现／启用补齐量（纯函数）。 */
export function planTarget10kInfra({
  existingConnections = [],
  existingSchemaKeys = [],
  existingMysqlTables = 0,
  existingXlTables = 0,
  preferXl = true,
  targets = T10K_SEED,
} = {}) {
  const base = planTarget3mInfra({
    existingConnections,
    existingSchemaKeys,
    existingMysqlTables,
    targets: {
      ...T3M_SEED,
      minConnections: targets.minConnections,
      minSchemas: targets.minSchemas,
      mysqlTables: targets.mysqlTables,
      mysqlDb: targets.mysqlDb,
      connPrefix: targets.connPrefix,
      schemaPrefix: targets.schemaPrefix,
      primaryConnId: targets.primaryConnId,
    },
  });

  const xlTarget = preferXl ? targets.mysqlXlTables : 0;
  const xlNeeded = preferXl ? Math.max(0, xlTarget - existingXlTables) : 0;
  let primaryTarget = targets.mysqlTables;
  let discoveryFromXl = preferXl && (existingXlTables + xlNeeded) >= targets.mysqlXlTables
    ? targets.mysqlXlTables
    : (preferXl ? existingXlTables : 0);

  // 无 XL 或 XL 不足以凑满发现 → 扩主库至 ≥10000。
  const projectedDiscovery = Math.max(existingMysqlTables, primaryTarget) + discoveryFromXl;
  if (projectedDiscovery < targets.minDiscoveryTables) {
    primaryTarget = Math.max(
      primaryTarget,
      targets.minDiscoveryTables - discoveryFromXl,
    );
  }

  const enabledList = Array.from({ length: Math.max(primaryTarget, targets.minEnabledTables) }, (_, i) =>
    `${targets.mysqlDb}.${tableName(i + 1)}`,
  );

  return {
    ...base,
    tablesNeeded: Math.max(0, primaryTarget - existingMysqlTables),
    targetTables: primaryTarget,
    xlNeeded,
    xlTarget,
    preferXl,
    enabledList,
  };
}

export function buildWide5kRoleYaml(targets = T10K_SEED) {
  const wideNames = Array.from({ length: targets.wideRoleTables }, (_, i) => tableName(i + 1));
  const rlsNames = wideNames.slice(0, targets.rlsOnWide);
  const rest = wideNames.slice(targets.rlsOnWide);
  const lines = [];
  lines.push(`  ${targets.wideRoleId}:`);
  lines.push(`    description: UAT target-10k wide role（${targets.wideRoleTables} 表夹具，勿用于生产）`);
  lines.push(`    permission_model_version: 2`);
  lines.push(`    allow:`);
  lines.push(`      connections:`);
  lines.push(`        - ${targets.primaryConnId}`);
  lines.push(`      tableSelectors:`);
  lines.push(`        - connection: ${targets.primaryConnId}`);
  lines.push(`          schema: ${targets.mysqlDb}`);
  lines.push(`          names:`);
  for (const n of rlsNames) lines.push(`            - ${n}`);
  lines.push(`          row_access: scoped`);
  lines.push(`          row_policy:`);
  lines.push(`            predicates:`);
  lines.push(`              - field: c0`);
  lines.push(`                op: eq`);
  lines.push(`                value: 1`);
  lines.push(`        - connection: ${targets.primaryConnId}`);
  lines.push(`          schema: ${targets.mysqlDb}`);
  lines.push(`          names:`);
  for (const n of rest) lines.push(`            - ${n}`);
  lines.push(`          row_access: all`);
  lines.push(`      tools:`);
  lines.push(`        - lucy_catalog`);
  lines.push(`        - lucy_query`);
  lines.push(`        - lucy_read_source`);
  return lines.join("\n");
}

/**
 * 追加／替换 uat_role_wide_5k，保留 catalog_bound／small／wide_3k。
 * 不删除 uat_role_wide_3k。
 */
export function upsertTarget10kWideRole(accessText, targets = T10K_SEED) {
  const id = targets.wideRoleId;
  const lines = accessText.split("\n");
  const kept = [];
  let skipping = false;
  for (const line of lines) {
    const m = /^  ([a-zA-Z0-9_]+):\s*$/.exec(line);
    if (m && m[1] === id) {
      skipping = true;
      continue;
    }
    if (skipping) {
      if (/^  [a-zA-Z0-9_]+:\s*$/.test(line) || /^[a-z_]+:/.test(line)) {
        skipping = false;
      } else {
        continue;
      }
    }
    if (!skipping) kept.push(line);
  }
  let text = kept.join("\n");
  const block = buildWide5kRoleYaml(targets);
  if (/^roles:\s*$/m.test(text)) {
    text = text.replace(/^roles:\s*$/m, `roles:\n${block}`);
  } else if (/^roles:/m.test(text)) {
    text = text.replace(/^roles:\s*\n/m, `roles:\n${block}\n`);
  } else {
    text = `roles:\n${block}\n${text}`;
  }
  return text;
}

/**
 * 确保 catalog_bound／small 存在（复用 3m builder），再写入 wide_5k。
 * 保留既有 wide_3k。
 */
export function upsertTarget10kRoles(accessText, targets = T10K_SEED) {
  // 先用 3m upsert 保证 catalog_bound／small（会重写 wide_3k，属可接受幂等）。
  let text = upsertTarget3mRoles(accessText, {
    ...T3M_SEED,
    catalogBoundRoleId: targets.catalogBoundRoleId,
    smallRoleId: targets.smallRoleId,
    primaryConnId: targets.primaryConnId,
    mysqlDb: targets.mysqlDb,
  });
  return upsertTarget10kWideRole(text, targets);
}

function createRealDeps(env = process.env) {
  const LUCY = env.UAT_LUCY_CONTAINER || "compose-lucy-1";
  const DB = env.UAT_DEMO_DB_CONTAINER || "compose-demo-db-1";
  const MYSQL_ROOT_PW = env.UAT_DEMO_DB_ROOT_PASSWORD || "lucy_demo_root";
  const APP_USER = env.UAT_SCALE_MYSQL_APP_USER;
  const basePort = env.LUCY_DEMO_WEBUI_HOST_PORT || 55176;
  const HEALTH_URL = `http://127.0.0.1:${basePort}/api/health`;
  const READY_URL = `http://127.0.0.1:${basePort}/api/readyz`;

  const dockerOut = (args, input) =>
    execFileSync("docker", args, {
      stdio: ["pipe", "pipe", "pipe"],
      input,
      maxBuffer: 512 * 1024 * 1024,
    }).toString();

  const lucyNode = (js, input) => dockerOut(["exec", "-i", LUCY, "node", "-e", js], input);

  return {
    env,
    lucyContainer: LUCY,
    dbContainer: DB,
    running(container) {
      try {
        return dockerOut(["inspect", "-f", "{{.State.Running}}", container]).trim() === "true";
      } catch {
        return false;
      }
    },
    readKtxYaml() {
      return dockerOut(["exec", LUCY, "cat", "/data/lucy/ktx.yaml"]);
    },
    writeKtxYaml(text) {
      const tmp = mkdtempSync(path.join(tmpdir(), "uat-t10k-ktx-"));
      try {
        const bak = path.join(tmp, "ktx.yaml.bak");
        const local = path.join(tmp, "ktx.yaml");
        try {
          execFileSync("docker", ["cp", `${LUCY}:/data/lucy/ktx.yaml`, bak], { stdio: "pipe" });
          execFileSync("docker", ["cp", bak, `${LUCY}:/data/lucy/ktx.yaml.bak.target-10k`], { stdio: "pipe" });
        } catch {
          // best-effort backup
        }
        writeFileSync(local, text);
        execFileSync("docker", ["cp", local, `${LUCY}:/data/lucy/ktx.yaml`], { stdio: "pipe" });
        try {
          execFileSync(
            "docker",
            ["exec", "-u", "0", LUCY, "chown", "10001:10001", "/data/lucy/ktx.yaml"],
            { stdio: "pipe" },
          );
        } catch {
          // ignore
        }
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
    detectSemanticLayerRoot() {
      return dockerOut([
        "exec", LUCY, "sh", "-c",
        'if [ -d /data/lucy/config/semantic-layer ]; then echo /data/lucy/config/semantic-layer; else echo /data/lucy/semantic-layer; fi',
      ]).trim();
    },
    listSchemaKeys(root) {
      const js = [
        'const fs=require("fs"),path=require("path");',
        `const root=${JSON.stringify(root)};`,
        "const keys=[];",
        "try{",
        "for(const c of fs.readdirSync(root,{withFileTypes:true})){",
        "if(!c.isDirectory()||c.name.startsWith('.'))continue;",
        'const sdir=path.join(root,c.name,"_schema");',
        "if(!fs.existsSync(sdir))continue;",
        "for(const f of fs.readdirSync(sdir,{withFileTypes:true})){",
        "if(f.isFile()&&/\\.ya?ml$/i.test(f.name)&&!f.name.startsWith('.')){",
        'keys.push(`${c.name}/${f.name.replace(/\\.ya?ml$/i,"")}`);',
        "}}}}",
        "catch{}",
        "console.log(JSON.stringify(keys));",
      ].join("");
      return JSON.parse(lucyNode(js));
    },
    writeSchemaManifests(root, entries) {
      const script = [
        'const fs=require("fs"),path=require("path");',
        'let buf="";process.stdin.on("data",c=>buf+=c).on("end",()=>{',
        "const {root,entries}=JSON.parse(buf);",
        'const roots=Array.from(new Set([root,"/data/lucy/config/semantic-layer","/data/lucy/runtime/semantic-layer","/data/lucy/semantic-layer"].filter(r=>fs.existsSync(path.dirname(r))||r===root)));',
        "let written=0,skipped=0;",
        "for(const e of entries){",
        "for(const r of roots){",
        'const dir=path.join(r,e.conn,"_schema");',
        "try{fs.mkdirSync(dir,{recursive:true});}catch{continue;}",
        'const file=path.join(dir,`${e.schema}.yaml`);',
        "if(fs.existsSync(file)&&!e.force){skipped++;continue;}",
        'fs.writeFileSync(file,e.yaml,"utf8");written++;',
        "}}",
        "console.log(JSON.stringify({written,skipped,roots}));",
        "});",
      ].join("");
      return JSON.parse(lucyNode(script, JSON.stringify({ root, entries })));
    },
    countMysqlTables(db) {
      const out = dockerOut([
        "exec", DB, "mysql", "-uroot", `-p${MYSQL_ROOT_PW}`, "-N", "-B", "-e",
        `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${db}';`,
      ]).trim();
      return Number(out) || 0;
    },
    seedMysqlTables(db, targetTables, cols, wideCols, demoUsername) {
      const appUser = APP_USER || demoUsername || "lucy";
      if (typeof appUser !== "string" || !/^[A-Za-z0-9_.-]+$/.test(appUser)) {
        throw new Error("[seed-target-10k] 无法确认实验 MySQL 账号");
      }
      const lines = [`CREATE DATABASE IF NOT EXISTS \`${db}\`;`, `USE \`${db}\`;`];
      const colDefs = Array.from({ length: cols }, (_, j) => `c${j} INT`).join(", ");
      for (let i = 1; i <= targetTables; i += 1) {
        lines.push(`CREATE TABLE IF NOT EXISTS t_${String(i).padStart(5, "0")} (${colDefs});`);
      }
      if (wideCols > 0) {
        const wideDefs = Array.from({ length: wideCols }, (_, j) => `c${j} INT`).join(", ");
        lines.push(`CREATE TABLE IF NOT EXISTS w_${wideCols} (${wideDefs});`);
      }
      lines.push(`GRANT SELECT ON \`${db}\`.* TO '${appUser}'@'%';`);
      lines.push("FLUSH PRIVILEGES;");
      dockerOut(["exec", "-i", DB, "mysql", "-uroot", `-p${MYSQL_ROOT_PW}`], `${lines.join("\n")}\n`);
    },
    seedXlMysql() {
      const r = spawnSync(
        "bash",
        [path.join(ROOT, "scripts/uat/seed-large-schema-fixtures.sh"), "mysql"],
        {
          cwd: ROOT,
          env: {
            ...process.env,
            ...env,
            UAT_LUCY_CONTAINER: LUCY,
            UAT_DEMO_DB_CONTAINER: DB,
            UAT_SCALE_XL: "1",
          },
          stdio: "inherit",
        },
      );
      return r.status ?? 1;
    },
    readAccessYaml() {
      return dockerOut(["exec", LUCY, "cat", "/data/lucy/webui/config/access.yaml"]);
    },
    writeAccessYaml(text) {
      const tmp = mkdtempSync(path.join(tmpdir(), "uat-t10k-access-"));
      try {
        const local = path.join(tmp, "access.yaml");
        try {
          execFileSync("docker", ["cp", `${LUCY}:/data/lucy/webui/config/access.yaml`, path.join(tmp, "access.bak")], {
            stdio: "pipe",
          });
          execFileSync(
            "docker",
            ["cp", path.join(tmp, "access.bak"), `${LUCY}:/data/lucy/webui/config/access.yaml.bak.target-10k`],
            { stdio: "pipe" },
          );
        } catch {
          // best-effort
        }
        writeFileSync(local, text);
        execFileSync("docker", ["cp", local, `${LUCY}:/data/lucy/webui/config/access.yaml`], { stdio: "pipe" });
        try {
          execFileSync(
            "docker",
            ["exec", "-u", "0", LUCY, "chown", "10001:10001", "/data/lucy/webui/config/access.yaml"],
            { stdio: "pipe" },
          );
        } catch {
          // ignore
        }
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
    ensureTarget3m(extraArgs = []) {
      // 复用 3m seed 补齐 §1.3；同进程 deps 由 3m 自建。
      const r = spawnSync(
        process.execPath,
        [path.join(ROOT, "scripts/uat/seed-target-3m.mjs"), ...extraArgs],
        {
          cwd: ROOT,
          env: { ...process.env, ...env, UAT_LUCY_CONTAINER: LUCY, UAT_DEMO_DB_CONTAINER: DB },
          stdio: "inherit",
        },
      );
      return r.status ?? 1;
    },
    restartAndWait() {
      dockerOut(["restart", LUCY]);
      const deadline = Date.now() + 240_000;
      while (Date.now() < deadline) {
        try {
          const out = execFileSync("curl", ["-sf", READY_URL], { stdio: ["pipe", "pipe", "pipe"] }).toString();
          const parsed = JSON.parse(out);
          if (parsed?.ok === true) return;
        } catch {
          try {
            const status = execFileSync(
              "curl",
              ["-s", "-o", "/dev/null", "-w", "%{http_code}", READY_URL],
              { stdio: ["pipe", "pipe", "pipe"] },
            ).toString().trim();
            if (status === "404") {
              const out = execFileSync("curl", ["-sf", HEALTH_URL], { stdio: ["pipe", "pipe", "pipe"] }).toString();
              if (out.includes("ok") || out.includes("gitSha")) return;
            }
          } catch {
            // retry
          }
        }
        execFileSync("sleep", ["3"]);
      }
      throw new Error(`就绪检查超时：${READY_URL}`);
    },
  };
}

export async function runSeed(argv, deps, io = { log: console.log, error: console.error }) {
  const opts = parseArgs(argv);
  if (opts.error) {
    io.error(`[seed-target-10k] ${opts.error}`);
    return 2;
  }
  if (!deps.running(deps.lucyContainer) || !deps.running(deps.dbContainer)) {
    io.error(`[seed-target-10k] 容器未运行：lucy=${deps.lucyContainer} db=${deps.dbContainer}`);
    return 2;
  }

  const targets = T10K_SEED;
  const preferXl = String(deps.env?.UAT_SCALE_XL ?? process.env.UAT_SCALE_XL ?? "1") !== "0";

  // §1.3 下限：先跑 3m seed（幂等）；允许已达标时快速跳过内部维度。
  if (typeof deps.ensureTarget3m === "function") {
    io.log("[seed-target-10k] ensuring §1.3 via seed-target-3m…");
    const t3mArgs = [];
    if (opts.force) t3mArgs.push("--force");
    if (opts.skipRestart) t3mArgs.push("--skip-restart");
    if (opts.dryRun) t3mArgs.push("--dry-run");
    const t3mRc = deps.ensureTarget3m(t3mArgs);
    if (t3mRc !== 0) return t3mRc;
  } else if (typeof runTarget3mSeed === "function" && deps.readKtxYaml) {
    // 单测／注入 deps 路径：同 deps 跑 3m（若调用方提供完整 deps）。
    io.log("[seed-target-10k] ensuring §1.3 via in-process 3m seed…");
    const t3mRc = await runTarget3mSeed(
      [...(opts.force ? ["--force"] : []), ...(opts.skipRestart ? ["--skip-restart"] : []), ...(opts.dryRun ? ["--dry-run"] : [])],
      deps,
      io,
    );
    if (t3mRc !== 0) return t3mRc;
  }

  const rawKtx = deps.readKtxYaml();
  const parsedKtx = YAML.parse(rawKtx || "{}") || {};
  const existingConnections = Object.keys(parsedKtx.connections || {});
  const semRoot = deps.detectSemanticLayerRoot();
  const existingSchemaKeys = deps.listSchemaKeys(semRoot);
  const existingMysqlTables = deps.countMysqlTables(targets.mysqlDb);
  const existingXlTables = preferXl ? deps.countMysqlTables(targets.mysqlXlDb) : 0;

  const plan = planTarget10kInfra({
    existingConnections,
    existingSchemaKeys,
    existingMysqlTables,
    existingXlTables,
    preferXl,
    targets,
  });

  io.log(
    `[seed-target-10k] plan: +conn=${plan.connectionsToAdd.length} +schema=${plan.schemasToCreate.length} +tables=${plan.tablesNeeded} xlNeeded=${plan.xlNeeded} enabled=${plan.enabledList.length}`,
  );

  if (opts.dryRun) {
    io.log("[seed-target-10k] DRY_RUN — 不写盘");
    return 0;
  }

  if (preferXl && (plan.xlNeeded > 0 || opts.force)) {
    io.log(`[seed-target-10k] seeding XL ${targets.mysqlXlDb} → ${plan.xlTarget}…`);
    if (typeof deps.seedXlMysql === "function") {
      const xlRc = deps.seedXlMysql();
      if (xlRc !== 0) {
        io.log("[seed-target-10k] XL seed 失败，改扩主库凑满发现 ≥10000");
      }
    } else {
      deps.seedMysqlTables(
        targets.mysqlXlDb, plan.xlTarget, 3, 0,
        parsedKtx.connections?.["demo-mysql"]?.username,
      );
    }
  }

  // 复核 XL；不足则抬主库目标。
  const xlAfter = preferXl ? deps.countMysqlTables(targets.mysqlXlDb) : 0;
  let primaryTarget = plan.targetTables;
  if (existingMysqlTables + Math.max(0, primaryTarget - existingMysqlTables) + xlAfter < targets.minDiscoveryTables) {
    primaryTarget = Math.max(primaryTarget, targets.minDiscoveryTables - xlAfter);
  }
  const enabledList = Array.from({ length: Math.max(primaryTarget, targets.minEnabledTables) }, (_, i) =>
    `${targets.mysqlDb}.${tableName(i + 1)}`,
  );

  const ktxText = mergePrimaryConnection(rawKtx, enabledList, {
    ...T3M_SEED,
    primaryConnId: targets.primaryConnId,
    mysqlDb: targets.mysqlDb,
    connPrefix: targets.connPrefix,
  }, plan.connectionsToAdd);

  if (primaryTarget > existingMysqlTables || opts.force) {
    io.log(`[seed-target-10k] seeding MySQL ${targets.mysqlDb} → ${primaryTarget} tables…`);
    deps.seedMysqlTables(
      targets.mysqlDb, primaryTarget, targets.mysqlCols, targets.wideCols,
      parsedKtx.connections?.["demo-mysql"]?.username,
    );
  }

  deps.writeKtxYaml(ktxText);
  io.log(`[seed-target-10k] ktx.yaml updated（primary=${targets.primaryConnId} enabled=${enabledList.length}）`);

  {
    const entries = plan.schemasToCreate.map(({ conn, schema }) => {
      const short = `${schema}__${tableName(1)}`;
      return {
        conn,
        schema,
        force: Boolean(opts.force),
        yaml: YAML.stringify({
          tables: {
            [short]: {
              table: `${targets.mysqlDb}.${tableName(1)}`,
              columns: [
                { name: "c0", type: "number", pk: true, nullable: false },
                { name: "c1", type: "number" },
              ],
            },
          },
        }),
      };
    });
    const primaryTables = {};
    for (let i = 1; i <= primaryTarget; i += 1) {
      const n = tableName(i);
      primaryTables[n] = {
        table: `${targets.mysqlDb}.${n}`,
        columns: Array.from({ length: targets.mysqlCols }, (_, j) => ({
          name: `c${j}`,
          type: "number",
          nullable: true,
        })),
      };
    }
    entries.push({
      conn: targets.primaryConnId,
      schema: targets.mysqlDb,
      force: true,
      yaml: YAML.stringify({ tables: primaryTables }),
    });
    const wr = deps.writeSchemaManifests(semRoot, entries);
    io.log(`[seed-target-10k] schema manifests written=${wr.written} skipped=${wr.skipped}`);
  }

  io.log("[seed-target-10k] upserting wide_5k／catalog_bound／small（保留 wide_3k）…");
  const access = upsertTarget10kRoles(deps.readAccessYaml(), targets);
  deps.writeAccessYaml(access);

  if (!opts.skipRestart) {
    io.log("[seed-target-10k] restart Lucy…");
    deps.restartAndWait();
  }

  io.log("[seed-target-10k] done");
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runSeed(process.argv.slice(2), createRealDeps(process.env))
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`[seed-target-10k] ${err?.message || err}`);
      process.exit(1);
    });
}
