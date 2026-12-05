/**
 * Build the REQ-0189 / UAT-SUITE-ROW-POLICY-DISPLAY-SCOPE fixture pack.
 * Writes files only. Does not start Docker, does not touch the running demo.
 *
 *   node scripts/uat/build-row-policy-display-scope-fixtures.mjs
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "docs/qa/uat/suites/row-policy-display-scope/data");

export const RPDS_FIXTURE = {
  wideTables: 186,
  mysqlConnection: "demo-mysql",
  hiveConnection: "uat-rpds-hive",
  schema: "uat_rpds",
  wideRoleId: "uat_rpds_wide",
  hiveRoleId: "uat_rpds_wide_hive",
  smallRoleId: "uat_rpds_small",
  noteRoleId: "uat_rpds_note",
  aliasRoleId: "uat_rpds_alias",
  catalogBoundRoleId: "uat_rpds_catalog_bound",
  searchKey: "rpds_t_00007",
  aliasSource: "rpds_alias_src",
  aliasPhysical: "rpds_alias_phys",
  missName: "not_in_role",
  agentIds: ["uat_rpds_agent_1", "uat_rpds_agent_2", "uat_rpds_agent_3", "uat_rpds_agent_4"],
  askTable: "superstore_orders"
};

function tableName(index) {
  return `rpds_t_${String(index).padStart(5, "0")}`;
}

function sourceBlock(sourceName, physicalTable) {
  return `  ${sourceName}:
    table: ${RPDS_FIXTURE.schema}.${physicalTable}
    columns:
      - name: id
        type: number
`;
}

function schemaYaml(includeAlias) {
  const blocks = [];
  for (let i = 1; i <= RPDS_FIXTURE.wideTables; i += 1) {
    const name = tableName(i);
    blocks.push(sourceBlock(name, name));
  }
  if (includeAlias) {
    blocks.push(sourceBlock(RPDS_FIXTURE.aliasSource, RPDS_FIXTURE.aliasPhysical));
  }
  return `tables:\n${blocks.join("\n")}`;
}

function overlayYaml(sourceName) {
  return `name: ${sourceName}

grain:
  - id

columns:
  - name: id
    type: number
`;
}

function namesYaml(names, indent) {
  return names.map((name) => `${indent}- ${name}`).join("\n");
}

function roleBlock(id, description, connection, names, extraLines = "") {
  return `  ${id}:
    description: ${description}
    permission_model_version: 2
    allow:
      connections:
        - ${connection}
      tableSelectors:
        - connection: ${connection}
          schema: ${RPDS_FIXTURE.schema}
          names:
${namesYaml(names, "            ")}
          row_access: all
      tools:
        - lucy_catalog
        - lucy_query
        - lucy_read_source
${extraLines}`;
}

function accessYaml() {
  const wide = Array.from({ length: RPDS_FIXTURE.wideTables }, (_, i) => tableName(i + 1));
  const small = [tableName(1), tableName(2)];
  const aliasGrant = `${RPDS_FIXTURE.schema}.${RPDS_FIXTURE.aliasPhysical}`;
  const agents = RPDS_FIXTURE.agentIds.map((id) => `  - id: ${id}
    roles: [${RPDS_FIXTURE.wideRoleId}]
    enabled: true
    tokens: []`).join("\n");
  return `# REQ-0189 fixture fragment. Merge under roles: / users:. Do not replace demo_readonly.
# No tokens. RPDS-06 keeps using the existing demo agent that can read superstore_orders.
roles:
${roleBlock(RPDS_FIXTURE.wideRoleId, "UAT RPDS 宽角色：186 张显式表，零行级策略。勿用于生产。", RPDS_FIXTURE.mysqlConnection, wide)}
${roleBlock(RPDS_FIXTURE.hiveRoleId, "UAT RPDS Hive 宽角色：186 张显式表，零行级策略。连接未注册时不得代替 MySQL 臂。", RPDS_FIXTURE.hiveConnection, wide)}
${roleBlock(RPDS_FIXTURE.smallRoleId, "UAT RPDS 小角色：2 张表，零行级策略。RPDS-03 点开第一张表。", RPDS_FIXTURE.mysqlConnection, small)}
${roleBlock(RPDS_FIXTURE.noteRoleId, "UAT RPDS 说明文字角色：2 张表，零行级策略。只改说明，不写行策略。", RPDS_FIXTURE.mysqlConnection, small)}
${roleBlock(RPDS_FIXTURE.aliasRoleId, "UAT RPDS 别名角色：授权名是物理表名，运行时表名是 rpds_alias_src。", RPDS_FIXTURE.mysqlConnection, [aliasGrant])}
  ${RPDS_FIXTURE.catalogBoundRoleId}:
    description: UAT RPDS 目录绑定角色。行级策略页应显示不支持。
    permission_model_version: 2
    allow:
      source_scope: catalog_bound
      connections:
        - ${RPDS_FIXTURE.mysqlConnection}
      tools:
        - lucy_catalog
        - lucy_query
        - lucy_read_source
users:
${agents}
`;
}

function mysqlSql() {
  const lines = [
    `CREATE DATABASE IF NOT EXISTS \`${RPDS_FIXTURE.schema}\`;`,
    `GRANT SELECT ON \`${RPDS_FIXTURE.schema}\`.* TO 'lucy'@'%';`,
    "FLUSH PRIVILEGES;"
  ];
  for (let i = 1; i <= RPDS_FIXTURE.wideTables; i += 1) {
    const name = tableName(i);
    lines.push(`CREATE TABLE IF NOT EXISTS \`${RPDS_FIXTURE.schema}\`.\`${name}\` (id INT);`);
  }
  lines.push(`CREATE TABLE IF NOT EXISTS \`${RPDS_FIXTURE.schema}\`.\`${RPDS_FIXTURE.aliasPhysical}\` (id INT);`);
  return `${lines.join("\n")}\n`;
}

function hiveSql() {
  const lines = [`CREATE DATABASE IF NOT EXISTS ${RPDS_FIXTURE.schema};`];
  for (let i = 1; i <= RPDS_FIXTURE.wideTables; i += 1) {
    const name = tableName(i);
    lines.push(`CREATE TABLE IF NOT EXISTS ${RPDS_FIXTURE.schema}.${name} (id INT);`);
  }
  return `${lines.join("\n")}\n`;
}

function enabledTables() {
  const lines = [];
  for (let i = 1; i <= RPDS_FIXTURE.wideTables; i += 1) {
    const name = tableName(i);
    lines.push(`${RPDS_FIXTURE.schema}.${name}`);
  }
  lines.push(`${RPDS_FIXTURE.schema}.${RPDS_FIXTURE.aliasPhysical}`);
  return `${lines.join("\n")}\n`;
}

async function writePack() {
  const mysqlSemantic = path.join(OUT, "semantic", RPDS_FIXTURE.mysqlConnection, "_schema");
  const hiveSemantic = path.join(OUT, "semantic", RPDS_FIXTURE.hiveConnection, "_schema");
  const mysqlOverlay = path.join(OUT, "semantic", RPDS_FIXTURE.mysqlConnection);
  await mkdir(mysqlSemantic, { recursive: true });
  await mkdir(hiveSemantic, { recursive: true });
  await writeFile(path.join(mysqlSemantic, `${RPDS_FIXTURE.schema}.yaml`), schemaYaml(true));
  await writeFile(path.join(hiveSemantic, `${RPDS_FIXTURE.schema}.yaml`), schemaYaml(false));
  for (const source of [tableName(1), tableName(2), RPDS_FIXTURE.searchKey, RPDS_FIXTURE.aliasSource]) {
    await writeFile(path.join(mysqlOverlay, `${source}.yaml`), overlayYaml(source));
  }
  await writeFile(path.join(OUT, "access-roles.yaml"), accessYaml());
  await writeFile(path.join(OUT, "mysql.sql"), mysqlSql());
  await writeFile(path.join(OUT, "hive.sql"), hiveSql());
  await writeFile(path.join(OUT, "enabled-tables.txt"), enabledTables());
  const wideNames = accessYaml().match(/- rpds_t_\d{5}/g) ?? [];
  const wideRoleNames = new Set(
    accessYaml().split(`${RPDS_FIXTURE.hiveRoleId}:`)[0].match(/- rpds_t_\d{5}/g) ?? []
  );
  if (wideRoleNames.size !== RPDS_FIXTURE.wideTables) {
    throw new Error(`wide role name count ${wideRoleNames.size} != ${RPDS_FIXTURE.wideTables}`);
  }
  if (!wideRoleNames.has(`- ${RPDS_FIXTURE.searchKey}`) && !accessYaml().includes(`- ${RPDS_FIXTURE.searchKey}`)) {
    throw new Error("search key missing");
  }
  const searchHits = (accessYaml().match(new RegExp(`- ${RPDS_FIXTURE.searchKey}\\b`, "g")) ?? []).length;
  if (searchHits !== 2) {
    throw new Error(`search key occurrences ${searchHits}, expected 2 (mysql wide and hive wide only)`);
  }
  const manifest = {
    ...RPDS_FIXTURE,
    aliasGrant: `${RPDS_FIXTURE.schema}.${RPDS_FIXTURE.aliasPhysical}`,
    clickTable: tableName(1),
    wideNameCount: wideRoleNames.size,
    enabledCount: enabledTables().trim().split("\n").length,
    note: "Pack only. Not loaded into the running demo. Loading is not a UAT run."
  };
  await writeFile(path.join(OUT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  void wideNames;
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = await writePack();
  console.log(`wrote ${OUT}`);
  console.log(`wide=${manifest.wideNameCount} enabled=${manifest.enabledCount} search=${manifest.searchKey}`);
}
