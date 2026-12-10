#!/usr/bin/env node
/**
 * REQ-0219 IOR-01 夹具 W：把 dataforai.superstore_wide_30d（30 个维度列）挂进本机 demo。
 * 夹具文件在 docs/qa/uat/suites/lucy-io-full-record/fixtures/，不改 examples/docker-demo 常备模板。
 *
 *   node scripts/uat/ior-wide-fixture.mjs bootstrap   # demo-db 建表＋哨兵行（幂等）
 *   node scripts/uat/ior-wide-fixture.mjs mount       # 双写语义 overlay／_schema、enabled_tables、demo_readonly ACL（幂等）
 *   node scripts/uat/ior-wide-fixture.mjs status
 *
 * 环境变量：IOR_LUCY_CONTAINER（默认 lucy-demo-lucy-1）、IOR_DB_CONTAINER（默认 lucy-demo-demo-db-1）。
 * 容器重建后（卷保留）如挂载被覆盖，重跑 mount 即可；mount 后需让 Lucy 重新加载（见 fixtures.md 或重启容器）。
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIX = path.join(ROOT, "docs/qa/uat/suites/lucy-io-full-record/fixtures");
const LUCY = process.env.IOR_LUCY_CONTAINER ?? "lucy-demo-lucy-1";
const DB = process.env.IOR_DB_CONTAINER ?? "lucy-demo-demo-db-1";
const DB_ROOT_PASSWORD = process.env.IOR_DB_ROOT_PASSWORD ?? "lucy_demo_root";
const TABLE = "superstore_wide_30d";
const PHYSICAL = `dataforai.${TABLE}`;
const SENTINEL = "UAT_IOR_CELL_demo_existing";

const docker = (args, input) =>
  execFileSync("docker", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
const readIn = (file) => docker(["exec", LUCY, "cat", file]);
const writeIn = (file, text) => docker(["exec", "-i", LUCY, "sh", "-c", `cat > '${file}'`], text);
const mysql = (sql) => docker(["exec", "-i", DB, "mysql", "-uroot", `-p${DB_ROOT_PASSWORD}`, "-N", "dataforai"], sql);
const SEMANTIC_ROOTS = [
  "/data/lucy/semantic-layer/demo-mysql",
  "/data/lucy/config/semantic-layer/demo-mysql",
  "/data/lucy/runtime/semantic-layer/demo-mysql"
];
const dims = Array.from({ length: 30 }, (_, i) => `dim_${String(i + 1).padStart(2, "0")}`);

function bootstrap() {
  mysql(
    `CREATE TABLE IF NOT EXISTS ${TABLE} (row_id INT NOT NULL,\n` +
      dims.map((d) => `  ${d} VARCHAR(64) NULL,\n`).join("") +
      "  `sql` VARCHAR(128) NULL,\n  PRIMARY KEY (row_id));\n" +
      `INSERT IGNORE INTO ${TABLE} (row_id, dim_01, \`sql\`) VALUES (1, '华东', '${SENTINEL}');\n`
  );
  console.log(`bootstrap ok: ${PHYSICAL}`);
}

function mergeSchema(text) {
  const doc = YAML.parse(text);
  const frag = YAML.parse(readFileSync(path.join(FIX, "semantic/demo-mysql/_schema-fragment-dataforai.yaml"), "utf8"));
  doc.tables = { ...doc.tables, ...frag.tables };
  return YAML.stringify(doc, { lineWidth: 0 });
}

function addUnique(list, value) {
  return list.includes(value) ? list : [...list, value];
}

function mount() {
  const overlay = readFileSync(path.join(FIX, "semantic/demo-mysql", `${TABLE}.yaml`), "utf8");
  for (const base of SEMANTIC_ROOTS) {
    writeIn(`${base}/${TABLE}.yaml`, overlay);
    writeIn(`${base}/_schema/dataforai.yaml`, mergeSchema(readIn(`${base}/_schema/dataforai.yaml`)));
  }
  const ktx = YAML.parse(readIn("/data/lucy/ktx.yaml"));
  const conn = ktx.connections["demo-mysql"];
  conn.enabled_tables = addUnique(conn.enabled_tables, PHYSICAL);
  writeIn("/data/lucy/ktx.yaml", YAML.stringify(ktx, { lineWidth: 0 }));

  const access = YAML.parse(readIn("/data/lucy/webui/config/access.yaml"));
  const sel = access.roles.demo_readonly.allow.tableSelectors.find((s) => s.connection === "demo-mysql" && s.schema === "dataforai");
  sel.names = addUnique(sel.names, TABLE);
  writeIn("/data/lucy/webui/config/access.yaml", YAML.stringify(access, { lineWidth: 0 }));
  console.log("mount ok: overlay+_schema (3 roots), ktx enabled_tables, demo_readonly ACL");
}

function status() {
  const rows = mysql(`SELECT COUNT(*) FROM ${TABLE};`).trim();
  const cols = mysql(`SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='dataforai' AND table_name='${TABLE}';`).trim();
  const schema = YAML.parse(readIn("/data/lucy/semantic-layer/demo-mysql/_schema/dataforai.yaml"));
  const ktx = YAML.parse(readIn("/data/lucy/ktx.yaml"));
  const access = YAML.parse(readIn("/data/lucy/webui/config/access.yaml"));
  const names = access.roles.demo_readonly.allow.tableSelectors.flatMap((s) => s.names);
  console.log(JSON.stringify({
    dbRows: Number(rows),
    dbColumns: Number(cols),
    schemaColumns: schema.tables?.[TABLE]?.columns?.length ?? 0,
    enabled: ktx.connections["demo-mysql"].enabled_tables.includes(PHYSICAL),
    acl: names.includes(TABLE)
  }));
}

const cmd = process.argv[2];
const run = { bootstrap, mount, status }[cmd];
if (!run) {
  console.error("usage: ior-wide-fixture.mjs bootstrap|mount|status");
  process.exit(2);
}
run();
