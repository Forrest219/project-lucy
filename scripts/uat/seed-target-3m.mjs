#!/usr/bin/env node
/**
 * seed-target-3m.mjs — REQ-0138 MVP：将运行中栈灌至 scale-baseline §1.3。
 *
 * 幂等：已达标维度跳过；--force 强制重灌 MySQL 表／enabled_tables／特殊 Role／追踪行。
 * 不改产品运行代码。凭据仅本机实验口令。
 *
 * 用法：
 *   node scripts/uat/seed-target-3m.mjs
 *   node scripts/uat/seed-target-3m.mjs --force
 *   node scripts/uat/seed-target-3m.mjs --dry-run
 *
 * 测试：scripts/uat/__tests__/seed-target-3m.test.mjs
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { TARGET_3M } from "./check-uat-scale-baseline.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const T3M_SEED = Object.freeze({
  ...TARGET_3M,
  mysqlDb: "uat_scale_mysql",
  mysqlCols: 10,
  wideCols: 1000,
  connPrefix: "uat_t3m_conn_",
  schemaPrefix: "t3m_schema_",
  primaryConnId: "uat_t3m_scale",
  mysqlTables: 3200,
  wideRoleTables: 2800,
  rlsOnWide: 200,
  seedTag: "uat-target-3m",
});

export function parseArgs(argv) {
  const opts = { dryRun: false, force: false, skipRestart: false };
  for (const a of argv) {
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--force") opts.force = true;
    else if (a === "--skip-restart") opts.skipRestart = true;
    else return { error: `未知参数：${a}（支持 --dry-run、--force、--skip-restart）` };
  }
  return opts;
}

export function tableName(i) {
  return `t_${String(i).padStart(5, "0")}`;
}

/** 规划连接／Schema／物理表补齐量（纯函数）。 */
export function planTarget3mInfra({
  existingConnections = [],
  existingSchemaKeys = [],
  existingMysqlTables = 0,
  targets = T3M_SEED,
} = {}) {
  const existingSet = new Set(existingConnections);
  const connectionsToAdd = [];
  if (!existingSet.has(targets.primaryConnId)) {
    connectionsToAdd.push(targets.primaryConnId);
    existingSet.add(targets.primaryConnId);
  }
  let idx = 1;
  while (existingSet.size < targets.minConnections) {
    const id = `${targets.connPrefix}${String(idx).padStart(2, "0")}`;
    idx += 1;
    if (!existingSet.has(id)) {
      connectionsToAdd.push(id);
      existingSet.add(id);
    }
  }

  const hostConns = [...existingSet].filter(
    (c) => c === targets.primaryConnId || c.startsWith(targets.connPrefix),
  );
  const hosts = hostConns.length > 0 ? hostConns : [...existingSet];

  const schemaSet = new Set(existingSchemaKeys);
  const schemasNeeded = Math.max(0, targets.minSchemas - schemaSet.size);
  const schemasToCreate = [];
  let sIdx = 1;
  let guard = 0;
  while (schemasToCreate.length < schemasNeeded && hosts.length > 0 && guard < schemasNeeded * 20) {
    guard += 1;
    const conn = hosts[(sIdx - 1) % hosts.length];
    const schema = `${targets.schemaPrefix}${String(sIdx).padStart(2, "0")}`;
    sIdx += 1;
    const key = `${conn}/${schema}`;
    if (schemaSet.has(key)) continue;
    schemaSet.add(key);
    schemasToCreate.push({ conn, schema });
  }

  return {
    connectionsToAdd,
    schemasToCreate,
    tablesNeeded: Math.max(0, targets.mysqlTables - existingMysqlTables),
    targetTables: targets.mysqlTables,
    enabledList: Array.from({ length: targets.mysqlTables }, (_, i) =>
      `${targets.mysqlDb}.${tableName(i + 1)}`,
    ),
  };
}

export function buildWideRoleYaml(targets = T3M_SEED) {
  const wideNames = Array.from({ length: targets.wideRoleTables }, (_, i) => tableName(i + 1));
  const rlsNames = wideNames.slice(0, targets.rlsOnWide);
  const rest = wideNames.slice(targets.rlsOnWide);
  const lines = [];
  lines.push(`  ${targets.wideRoleId}:`);
  lines.push(`    description: UAT target-3m wide role（${targets.wideRoleTables} 表夹具，勿用于生产）`);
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

export function buildCatalogBoundRoleYaml(targets = T3M_SEED) {
  return [
    `  ${targets.catalogBoundRoleId}:`,
    `    description: UAT target-3m catalog_bound 对照（勿用于生产）`,
    `    permission_model_version: 2`,
    `    allow:`,
    `      source_scope: catalog_bound`,
    `      connections:`,
    `        - ${targets.primaryConnId}`,
    `      tools:`,
    `        - lucy_catalog`,
    `        - lucy_query`,
  ].join("\n");
}

export function buildSmallRoleYaml(targets = T3M_SEED) {
  const names = Array.from({ length: 20 }, (_, i) => tableName(i + 1));
  const lines = [
    `  ${targets.smallRoleId}:`,
    `    description: UAT target-3m small role（勿用于生产）`,
    `    permission_model_version: 2`,
    `    allow:`,
    `      connections:`,
    `        - ${targets.primaryConnId}`,
    `      tableSelectors:`,
    `        - connection: ${targets.primaryConnId}`,
    `          schema: ${targets.mysqlDb}`,
    `          names:`,
  ];
  for (const n of names) lines.push(`            - ${n}`);
  lines.push(`          row_access: all`);
  lines.push(`      tools:`);
  lines.push(`        - lucy_catalog`);
  lines.push(`        - lucy_query`);
  return lines.join("\n");
}

/** 剥离既有 T3M 特殊 Role 块后追加新块。 */
export function upsertTarget3mRoles(accessText, targets = T3M_SEED) {
  const ids = [targets.wideRoleId, targets.catalogBoundRoleId, targets.smallRoleId];
  const lines = accessText.split("\n");
  const kept = [];
  let skipping = false;
  for (const line of lines) {
    const m = /^  ([a-zA-Z0-9_]+):\s*$/.exec(line);
    if (m && ids.includes(m[1])) {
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
  const block = [
    buildWideRoleYaml(targets),
    buildCatalogBoundRoleYaml(targets),
    buildSmallRoleYaml(targets),
  ].join("\n");
  if (/^roles:\s*$/m.test(text)) {
    text = text.replace(/^roles:\s*$/m, `roles:\n${block}`);
  } else if (/^roles:/m.test(text)) {
    text = text.replace(/^roles:\s*\n/m, `roles:\n${block}\n`);
  } else {
    text = `roles:\n${block}\n${text}`;
  }
  return text;
}

export function mergePrimaryConnection(rawYamlText, enabledList, targets = T3M_SEED, connectionsToAdd = []) {
  const doc = YAML.parse(rawYamlText || "{}") || {};
  doc.connections ??= {};
  const demo = doc.connections["demo-mysql"] ?? {
    driver: "mysql",
    host: "demo-db",
    port: 3306,
    username: "lucy",
    password: "lucy_demo",
  };
  if (demo.driver !== "mysql") {
    throw new Error("[seed-target-3m] demo-mysql 连接不是 MySQL");
  }
  const transport = {
    driver: demo.driver,
    host: demo.host,
    port: demo.port,
    username: demo.username,
    password: demo.password,
    ...(demo.ssl === undefined ? {} : { ssl: demo.ssl }),
    ...(demo.sslmode === undefined ? {} : { sslmode: demo.sslmode }),
  };
  const aliasIds = new Set([...Object.keys(doc.connections), ...connectionsToAdd]
    .filter((id) => id.startsWith(targets.connPrefix)));
  for (const id of [targets.primaryConnId, ...aliasIds]) {
    const existing = doc.connections[id];
    doc.connections[id] = {
      ...existing,
      ...transport,
      database: targets.mysqlDb,
      schemas: [targets.mysqlDb],
      enabled_tables: id === targets.primaryConnId
        ? enabledList
        : existing?.enabled_tables ?? [`${targets.mysqlDb}.${tableName(1)}`],
    };
  }
  return YAML.stringify(doc);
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
      const tmp = mkdtempSync(path.join(tmpdir(), "uat-t3m-ktx-"));
      try {
        const bak = path.join(tmp, "ktx.yaml.bak");
        const local = path.join(tmp, "ktx.yaml");
        try {
          execFileSync("docker", ["cp", `${LUCY}:/data/lucy/ktx.yaml`, bak], { stdio: "pipe" });
          execFileSync("docker", ["cp", bak, `${LUCY}:/data/lucy/ktx.yaml.bak.target-3m`], { stdio: "pipe" });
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
          // ignore chown failures on non-rootless stacks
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
      // 同步写 authoring／mirror／legacy 三树，避免只改 config 时 runtime 仍撞
      // duplicate_source_name（访问关系图授权面 unavailable）。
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
        throw new Error("[seed-target-3m] 无法确认实验 MySQL 账号");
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
    readAccessYaml() {
      return dockerOut(["exec", LUCY, "cat", "/data/lucy/webui/config/access.yaml"]);
    },
    writeAccessYaml(text) {
      const tmp = mkdtempSync(path.join(tmpdir(), "uat-t3m-access-"));
      try {
        const local = path.join(tmp, "access.yaml");
        try {
          execFileSync("docker", ["cp", `${LUCY}:/data/lucy/webui/config/access.yaml`, path.join(tmp, "access.bak")], {
            stdio: "pipe",
          });
          execFileSync(
            "docker",
            ["cp", path.join(tmp, "access.bak"), `${LUCY}:/data/lucy/webui/config/access.yaml.bak.target-3m`],
            { stdio: "pipe" },
          );
        } catch {
          // best-effort backup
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
    seedTraceRows(needTotal) {
      const js = [
        'const Database=require("better-sqlite3");',
        `const need=${Number(needTotal)};`,
        'const db=new Database("/data/lucy/.ktx-ui/audit.sqlite");',
        'const cur=(db.prepare("SELECT (SELECT COUNT(*) FROM trace_events)+(SELECT COUNT(*) FROM evidence_events) c").get().c)|0;',
        "const gap=Math.max(0,need-cur);",
        'if(gap===0){console.log(JSON.stringify({cur,inserted:0}));db.close();process.exit(0);}',
        'const now=new Date().toISOString();',
        'const ins=db.prepare("INSERT INTO trace_events(trace_id,span_id,span_type,actor_kind,status,started_at,artifact_hashes_json,metadata_json,created_at) VALUES (?,?,?,?,?,?,?,?,?)");',
        "const tx=db.transaction((n)=>{",
        "for(let i=0;i<n;i++){",
        'const tid=`uat-t3m-trace-${String(i).padStart(7,"0")}`;',
        'ins.run(tid,`span-${i}`,"uat_seed","system","ok",now,"[]",JSON.stringify({seed:"uat-target-3m"}),now);',
        "}});",
        "tx(gap);",
        'const after=(db.prepare("SELECT (SELECT COUNT(*) FROM trace_events)+(SELECT COUNT(*) FROM evidence_events) c").get().c)|0;',
        "db.close();",
        "console.log(JSON.stringify({cur,inserted:gap,after}));",
      ].join("");
      return JSON.parse(lucyNode(js));
    },
    runWikiSkills(wiki, skills) {
      const r = spawnSync(
        process.execPath,
        [path.join(ROOT, "scripts/uat/seed-scale-wiki-skills.mjs")],
        {
          cwd: ROOT,
          env: {
            ...process.env,
            ...env,
            UAT_LUCY_CONTAINER: LUCY,
            UAT_TARGET_WIKI: String(wiki),
            UAT_TARGET_SKILLS: String(skills),
          },
          stdio: "inherit",
        },
      );
      return r.status ?? 1;
    },
    runAccessScale() {
      const r = spawnSync(
        process.execPath,
        [path.join(ROOT, "scripts/uat/seed-scale-access.mjs")],
        {
          cwd: ROOT,
          env: {
            ...process.env,
            ...env,
            UAT_LUCY_CONTAINER: LUCY,
            // 略高于 §1 下限，避免基座 Agent 计数波动导致复核差几十落空。
            UAT_TARGET_AGENTS: env.UAT_TARGET_AGENTS || "560",
            UAT_TARGET_ROLES: env.UAT_TARGET_ROLES || "220",
          },
          stdio: "inherit",
        },
      );
      return r.status ?? 1;
    },
    runAuditSeed() {
      const r = spawnSync(
        process.execPath,
        [path.join(ROOT, "scripts/uat/seed-scale-audit-rows.mjs"),
          "--container", LUCY, "--i-know-this-writes-container"],
        {
          cwd: ROOT,
          env: { ...process.env, ...env, UAT_LUCY_CONTAINER: LUCY },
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
    io.error(`[seed-target-3m] ${opts.error}`);
    return 2;
  }
  if (!deps.running(deps.lucyContainer) || !deps.running(deps.dbContainer)) {
    io.error(`[seed-target-3m] 容器未运行：lucy=${deps.lucyContainer} db=${deps.dbContainer}`);
    return 2;
  }

  const targets = T3M_SEED;
  const rawKtx = deps.readKtxYaml();
  const parsedKtx = YAML.parse(rawKtx || "{}") || {};
  const existingConnections = Object.keys(parsedKtx.connections || {});
  const semRoot = deps.detectSemanticLayerRoot();
  const existingSchemaKeys = deps.listSchemaKeys(semRoot);
  const existingMysqlTables = deps.countMysqlTables(targets.mysqlDb);

  const plan = planTarget3mInfra({
    existingConnections,
    existingSchemaKeys,
    existingMysqlTables,
    targets,
  });

  io.log(
    `[seed-target-3m] plan: +conn=${plan.connectionsToAdd.length} +schema=${plan.schemasToCreate.length} +tables=${plan.tablesNeeded} enabled=${plan.enabledList.length}`,
  );

  if (opts.dryRun) {
    io.log("[seed-target-3m] DRY_RUN — 不写盘");
    return 0;
  }

  // Resolve the existing demo transport before applying any fixture changes.
  const ktxText = mergePrimaryConnection(rawKtx, plan.enabledList, targets, plan.connectionsToAdd);

  if (plan.tablesNeeded > 0 || opts.force) {
    io.log(`[seed-target-3m] seeding MySQL ${targets.mysqlDb} → ${plan.targetTables} tables…`);
    deps.seedMysqlTables(
      targets.mysqlDb, plan.targetTables, targets.mysqlCols, targets.wideCols,
      parsedKtx.connections?.["demo-mysql"]?.username,
    );
  }

  deps.writeKtxYaml(ktxText);
  io.log(`[seed-target-3m] ktx.yaml updated（primary=${targets.primaryConnId} enabled=${plan.enabledList.length}）`);

  {
    // 额外 Schema 的短名必须连接内唯一（否则 ACL source_map 报
    // duplicate_source_name，访问关系图授权面整页 unavailable）。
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
    // Primary schema manifest：全量写入 t_00001…t_N，列 c0..c{mysqlCols-1}（type number、nullable、无 pk）
    // 与 seedMysqlTables 物理定义一一对应；启用表以 ktx.enabled_tables 为准。每张表用全新列对象，
    // 共享引用会让 YAML.stringify 输出 anchor/alias。
    const primaryTables = {};
    for (let i = 1; i <= targets.mysqlTables; i += 1) {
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
    io.log(`[seed-target-3m] schema manifests written=${wr.written} skipped=${wr.skipped}`);
  }

  // Access：仅在未达 §1 角色／Agent／凭据下限时重灌；否则只 upsert 特殊 Role，避免误剥规模夹具。
  {
    const cur = YAML.parse(deps.readAccessYaml() || "{}") || {};
    const roleN = Object.keys(cur.roles || {}).length;
    const users = Array.isArray(cur.users) ? cur.users : [];
    const agentN = users.length;
    const tokenN = users.reduce((s, u) => s + ((u.tokens || []).length), 0);
    const needAccess =
      opts.force ||
      roleN < targets.minRoles ||
      agentN < targets.minAgents ||
      tokenN < targets.minTokens;
    if (needAccess) {
      io.log(
        `[seed-target-3m] ensuring scale access.yaml（roles=${roleN} agents=${agentN} tokens=${tokenN}）…`,
      );
      const accessRc = deps.runAccessScale();
      if (accessRc !== 0) return accessRc;
    } else {
      io.log(
        `[seed-target-3m] access floors already ok（roles=${roleN} agents=${agentN} tokens=${tokenN}）— skip seed-scale-access`,
      );
    }
  }

  io.log("[seed-target-3m] upserting wide / catalog_bound / small roles…");
  const access = upsertTarget3mRoles(deps.readAccessYaml(), targets);
  deps.writeAccessYaml(access);

  io.log(`[seed-target-3m] wiki≥${targets.minWiki} skills≥${targets.minSkills}…`);
  const wikiRc = deps.runWikiSkills(targets.minWiki, targets.minSkills);
  if (wikiRc !== 0) return wikiRc;

  io.log("[seed-target-3m] audit rows ensure…");
  const auditRc = deps.runAuditSeed();
  if (auditRc !== 0) return auditRc;

  io.log(`[seed-target-3m] trace/evidence → ≥${targets.minTraceRows}…`);
  const tr = deps.seedTraceRows(targets.minTraceRows);
  io.log(`[seed-target-3m] traces cur=${tr.cur} inserted=${tr.inserted} after=${tr.after}`);

  if (!opts.skipRestart) {
    io.log("[seed-target-3m] restart Lucy…");
    deps.restartAndWait();
  }

  io.log("[seed-target-3m] done");
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runSeed(process.argv.slice(2), createRealDeps(process.env))
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`[seed-target-3m] ${err?.message || err}`);
      process.exit(1);
    });
}
