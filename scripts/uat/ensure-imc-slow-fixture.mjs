#!/usr/bin/env node
/**
 * Ensure REQ-0119 / IMC high-pressure slow_gauge fixture on the local demo stack.
 *
 * Idempotent:
 *   1) CREATE DATABASE slow_gauge + gauge_fact + v_sleep_{45,60,90}
 *   2) POST connection slow-mysql (query_timeout_ms=300000 patched into ktx.yaml)
 *   3) schema_manifest upload + enabled-tables
 *   4) source overlays (measure total_amount / dim sleep_seconds)
 *   5) role imc_slow_readonly + publish/reindex
 *
 * Usage:
 *   node scripts/uat/ensure-imc-slow-fixture.mjs \
 *     --webui http://127.0.0.1:55176 \
 *     --cookie-file /private/tmp/imc-uat.cookie
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DB_ROOT_PASSWORD = process.env.IMC_DB_ROOT_PASSWORD || "lucy_demo_root";
const CONN = "slow-mysql";
const SCHEMA = "slow_gauge";
const ROLE = "imc_slow_readonly";
const VIEWS = ["v_sleep_45", "v_sleep_60", "v_sleep_90"];
const TABLES = ["gauge_fact", ...VIEWS];

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, arr) => {
    if (cur.startsWith("--")) {
      const key = cur.slice(2);
      const next = arr[i + 1];
      acc.push([key, next && !next.startsWith("--") ? next : true]);
    }
    return acc;
  }, [])
);

const WEBUI = String(args.webui || "http://127.0.0.1:55176").replace(/\/$/, "");
const cookieFile = args["cookie-file"];
if (!cookieFile) {
  console.error("missing --cookie-file");
  process.exit(2);
}

function loadCookieHeader(file) {
  const raw = readFileSync(file, "utf8");
  for (const name of ["console_admin_session", "lucy_admin_session"]) {
    if (raw.includes(name)) {
      const m = raw.match(new RegExp(`${name}\\s+(\\S+)`)) || raw.match(new RegExp(`${name}=([^;\\s]+)`));
      if (m) return `${name}=${m[1].trim()}`;
    }
  }
  throw new Error(`no console_admin_session/lucy_admin_session in ${file}`);
}

const cookie = loadCookieHeader(cookieFile);

function docker(argsList, opts = {}) {
  return execFileSync("docker", argsList, {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    ...opts
  });
}

function demoDbContainer() {
  const id = docker(["ps", "--filter", "name=demo-db", "--format", "{{.Names}}"])
    .trim()
    .split("\n")[0];
  if (!id) throw new Error("demo-db container not running");
  return id;
}

function lucyContainer() {
  const id = docker(["ps", "--filter", "name=lucy-1", "--format", "{{.Names}}"])
    .trim()
    .split("\n")
    .find((n) => /lucy-1$/.test(n) || n.includes("project-lucy-lucy"));
  if (!id) throw new Error("lucy container not running");
  return id;
}

function mysql(sql) {
  return docker(
    ["exec", "-i", demoDbContainer(), "mysql", "-uroot", `-p${DB_ROOT_PASSWORD}`],
    { input: sql }
  );
}

async function api(method, route, body) {
  const res = await fetch(`${WEBUI}${route}`, {
    method,
    headers: { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 400) };
  }
  return { status: res.status, json };
}

function must(label, r) {
  if (r.status >= 300 || r.json?.ok === false) {
    throw new Error(`${label} failed: status=${r.status} ${JSON.stringify(r.json).slice(0, 500)}`);
  }
  return r;
}

function seedSql() {
  const parts = [
    `CREATE DATABASE IF NOT EXISTS \`${SCHEMA}\`;`,
    `CREATE TABLE IF NOT EXISTS \`${SCHEMA}\`.gauge_fact (
      id INT PRIMARY KEY,
      amount DECIMAL(18,2) NOT NULL
    );`,
    `DELETE FROM \`${SCHEMA}\`.gauge_fact;`,
    `INSERT INTO \`${SCHEMA}\`.gauge_fact (id, amount) VALUES
      (1, 100.00),(2, 120.50),(3, 149.35),(4, 100.00),(5, 100.00);`
  ];
  for (const sec of [45, 60, 90]) {
    parts.push(
      `CREATE OR REPLACE VIEW \`${SCHEMA}\`.v_sleep_${sec} AS
        SELECT
          1 AS id,
          ${sec} AS sleep_seconds,
          SLEEP(${sec}) AS slept_flag,
          CAST(100.00 AS DECIMAL(18,2)) AS amount;`
    );
  }
  parts.push(`GRANT SELECT ON \`${SCHEMA}\`.* TO 'lucy'@'%'; FLUSH PRIVILEGES;`);
  return parts.join("\n");
}

function schemaManifest() {
  const lines = ["tables:"];
  const col = (name, type, pk = false) => {
    lines.push(
      `      - name: ${name}`,
      `        type: ${type}`,
      ...(pk ? ["        pk: true", "        nullable: false"] : ["        nullable: true"]),
      "        descriptions:",
      `          db: ${name}`,
      `          ai: IMC slow_gauge fixture column ${name}.`
    );
  };
  lines.push("  gauge_fact:", "    table: slow_gauge.gauge_fact", "    columns:");
  col("id", "number", true);
  col("amount", "number");
  for (const v of VIEWS) {
    lines.push(`  ${v}:`, `    table: slow_gauge.${v}`, "    columns:");
    col("id", "number", true);
    col("sleep_seconds", "number");
    col("slept_flag", "number");
    col("amount", "number");
  }
  return `${lines.join("\n")}\n`;
}

function overlayYaml(sourceName) {
  // Do not redeclare manifest columns (e.g. sleep_seconds) — KTX rejects duplicates.
  return `name: ${sourceName}

grain:
  - id

measures:
  - name: total_amount
    expr: sum(amount)
    description: IMC slow fixture amount sum.

segments:
  - name: all_rows
    expr: id IS NOT NULL
    description: All fixture rows.
`;
}

function patchQueryTimeout() {
  const c = lucyContainer();
  const script = `
const fs = require('fs');
const p = '/data/lucy/ktx.yaml';
let t = fs.readFileSync(p, 'utf8');
if (!/\\n  slow-mysql:/.test(t) && !/^  slow-mysql:/m.test(t)) {
  console.error('slow-mysql stanza missing');
  process.exit(2);
}
if (/slow-mysql:[\\s\\S]*?query_timeout_ms:/.test(t)) {
  t = t.replace(/(slow-mysql:[\\s\\S]*?query_timeout_ms:\\s*)\\d+/, '$1300000');
} else {
  t = t.replace(/(  slow-mysql:\\n(?:    .+\\n)*?)(    schemas:)/, '$1    query_timeout_ms: 300000\\n$2');
  if (!/slow-mysql:[\\s\\S]*?query_timeout_ms:/.test(t)) {
    t = t.replace(/(  slow-mysql:\\n)/, '$1    query_timeout_ms: 300000\\n');
  }
}
fs.writeFileSync(p, t);
console.log('patched query_timeout_ms on slow-mysql');
`;
  docker(["exec", "-i", c, "node", "-e", script]);
}

async function main() {
  console.log("==> seeding MySQL slow_gauge");
  mysql(seedSql());

  const listed = await api("GET", "/api/connections");
  const existing = (listed.json?.data?.connections || listed.json?.data || []).some(
    (c) => c.id === CONN || c === CONN
  );
  const hasConn =
    existing ||
    JSON.stringify(listed.json || {}).includes(`"${CONN}"`) ||
    JSON.stringify(listed.json || {}).includes(CONN);

  if (!hasConn) {
    console.log("==> creating connection slow-mysql");
    must(
      "create connection",
      await api("POST", "/api/connections", {
        id: CONN,
        driver: "mysql",
        host: "demo-db",
        port: 3306,
        database: SCHEMA,
        username: "lucy",
        password: "lucy_demo",
        schemas: [SCHEMA],
        readonly: true,
        dryRun: false,
        acknowledgeSeparateConnection: true
      })
    );
  } else {
    console.log("==> connection slow-mysql already present");
  }

  console.log("==> patching query_timeout_ms=300000");
  patchQueryTimeout();

  console.log("==> uploading schema_manifest");
  must(
    "manifest",
    await api("POST", "/api/catalog/assets/upload", {
      connectionId: CONN,
      schema: SCHEMA,
      assetKind: "schema_manifest",
      filename: `${SCHEMA}.yaml`,
      content: schemaManifest(),
      confirmOverwrite: true
    })
  );

  console.log("==> enabling tables");
  must(
    "enabled-tables",
    await api("PUT", `/api/connections/${CONN}/enabled-tables`, {
      enabledTables: TABLES.map((n) => `${SCHEMA}.${n}`),
      dryRun: false
    })
  );

  // Catalog upload API only accepts schema_manifest; write source overlays
  // directly into the content root (same shape as demo-mysql/*.yaml) then reindex.
  console.log("==> writing source overlays into content root");
  const c = lucyContainer();
  for (const src of TABLES) {
    const content = overlayYaml(src);
    const rel = `config/semantic-layer/${CONN}/${src}.yaml`;
    const mirror = `semantic-layer/${CONN}/${src}.yaml`;
    for (const target of [rel, mirror]) {
      docker(["exec", "-i", c, "sh", "-ec", `mkdir -p "$(dirname /data/lucy/${target})" && cat > /data/lucy/${target}`], {
        input: content
      });
    }
    console.log(`==> overlay ${src} written`);
  }

  const roleBody = {
    description: "IMC high-pressure slow_gauge readonly",
    allow: {
      connections: [CONN, "demo-mysql"],
      tableSelectors: [
        {
          connection: CONN,
          schema: SCHEMA,
          names: TABLES
        },
        {
          connection: "demo-mysql",
          schema: "dataforai",
          names: ["superstore_orders", "superstore_returns", "superstore_people"]
        }
      ],
      tools: [
        "lucy_catalog",
        "lucy_query",
        "lucy_read_source",
        "lucy_explain_query",
        "lucy_begin_question",
        "wiki_search",
        "wiki_read",
        "connection_list",
        "lucy_skill_read",
        "lucy_skill_search"
      ]
    }
  };

  console.log("==> ensuring role", ROLE);
  const roles = await api("GET", "/api/admin/roles");
  const roleMap = roles.json?.data?.roles || roles.json?.data || {};
  const roleExists = roleMap[ROLE] || (Array.isArray(roleMap) && roleMap.some((r) => r.id === ROLE));
  if (!roleExists) {
    const created = await api("POST", "/api/admin/roles", { dryRun: false, roleId: ROLE, role: roleBody });
    if (created.status >= 300 || created.json?.ok === false) {
      // preview token path
      const dry = must("role dry", await api("POST", "/api/admin/roles", { dryRun: true, roleId: ROLE, role: roleBody }));
      must(
        "role create",
        await api("POST", "/api/admin/roles", {
          dryRun: false,
          roleId: ROLE,
          role: roleBody,
          baseObjectVersion: dry.json?.data?.baseObjectVersion,
          previewToken: dry.json?.data?.previewToken,
          operationId: crypto.randomUUID()
        })
      );
    }
  } else {
    console.log("==> role already exists");
  }

  const reindex = await api("POST", "/api/semantic-assets/reindex", { dryRun: false, connectionId: CONN });
  console.log("==> reindex", reindex.status, reindex.json?.ok ?? reindex.json?.error ?? "done");

  // Force execution reload by re-putting enabled tables (triggers reload path).
  must(
    "enabled-tables reload",
    await api("PUT", `/api/connections/${CONN}/enabled-tables`, {
      enabledTables: TABLES.map((n) => `${SCHEMA}.${n}`),
      dryRun: false
    })
  );

  console.log(
    JSON.stringify(
      {
        ok: true,
        connection: CONN,
        schema: SCHEMA,
        views: VIEWS,
        role: ROLE,
        webui: WEBUI,
        root: ROOT
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
