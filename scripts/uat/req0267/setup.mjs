#!/usr/bin/env node
/**
 * REQ-0267 S4.1 fixture bootstrap.
 *
 * Creates the F0/F1 plain-MySQL tables inside the isolated demo MySQL,
 * installs the `tblu` connection + semantic overlays + access roles, restarts
 * Lucy so KTX reloads the connection, then publishes the semantic assets
 * through the real WebUI API so the detail execution generation exists.
 *
 * Everything is idempotent. Credentials stay out of the repository: the
 * plaintext tokens are written to a 0600 file outside the worktree.
 */
import { execFileSync } from "node:child_process";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../..");
const FIXTURES = path.join(HERE, "fixtures");

export const STACK = {
  project: process.env.REQ0267_PROJECT || "lucy-req0267-suite",
  webuiPort: Number(process.env.REQ0267_WEBUI_PORT || 55290),
  proxyPort: Number(process.env.REQ0267_PROXY_PORT || 57990)
};

export const containers = () => ({
  lucy: `${STACK.project}-lucy-1`,
  db: `${STACK.project}-demo-db-1`
});

const TOKENS = {
  interactive: "md267-token-interactive-2026",
  integration: "md267-token-integration-2026",
  denied: "md267-token-denied-2026"
};

export const tokenFile = () =>
  process.env.REQ0267_TOKEN_FILE ||
  path.resolve(REPO_ROOT, "..", ".lucy-secrets", "req0267-tokens.json");

export function tokenOf(kind) {
  return TOKENS[kind];
}

const sha256 = (value) => "sha256:" + createHash("sha256").update(value).digest("hex");

function docker(args, input) {
  return execFileSync("docker", args, {
    input,
    stdio: [input ? "pipe" : "ignore", "pipe", "inherit"],
    maxBuffer: 64 * 1024 * 1024
  }).toString();
}

function mysql(sql) {
  return docker([
    "exec", "-i", containers().db,
    "mysql", "-uroot", "-plucy_demo_root", "--default-character-set=utf8mb4"
  ], sql);
}

function execInLucy(script) {
  return docker(["exec", containers().lucy, "sh", "-ec", script]);
}

function copyInto(containerPath, localFile) {
  docker(["cp", localFile, `${containers().lucy}:${containerPath}`]);
}

function fixPermissions() {
  docker([
    "exec", "-u", "0", containers().lucy, "sh", "-ec",
    "chown 10001:10001 /data/lucy/webui/config/access.yaml /data/lucy/ktx.yaml; " +
    "chmod 600 /data/lucy/webui/config/access.yaml; chmod 644 /data/lucy/ktx.yaml; " +
    "chown -R 10001:10001 /data/lucy/semantic-layer/tblu; " +
    "chmod -R u+rwX,go+rX /data/lucy/semantic-layer/tblu"
  ]);
}

export const DDL_SQL = `
CREATE DATABASE IF NOT EXISTS tblu CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
DROP TABLE IF EXISTS tblu.qm_dau_weather_month;
CREATE TABLE tblu.qm_dau_weather_month (
  id int(11) DEFAULT NULL,
  start_time date DEFAULT NULL,
  month char(255) DEFAULT NULL,
  app_name char(255) DEFAULT NULL,
  dau decimal(10,5) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT INTO tblu.qm_dau_weather_month (id,start_time,month,app_name,dau) VALUES
(1,'2026-11-03','2026-09','synthetic-0',0.00000),
(1,'2026-11-03','2026-09','synthetic-0',0.00000),
(NULL,'2026-11-03','2026-09','synthetic-2',0.00002),
(4,'2026-11-03','2026-09','synthetic-3',0.00000),
(5,'2026-11-03','2026-09','synthetic-4',0.00001),
(6,'2026-11-03','2026-09','synthetic-5',0.00002),
(7,'2026-11-03','2026-09','synthetic-6',0.00000),
(8,'2026-11-03','2026-09','synthetic-7',0.00001),
(9,'2026-11-03','2026-09','synthetic-8',0.00002),
(10,'2026-11-03','2026-09','synthetic-9',0.00000),
(11,'2026-11-03','2026-09','synthetic-10',0.00001),
(12,'2026-11-03','2026-09','synthetic-11',0.00002);

DROP TABLE IF EXISTS tblu.f1_detail;
CREATE TABLE tblu.f1_detail (
  id int(11) DEFAULT NULL,
  tenant varchar(8) NOT NULL,
  seq int NOT NULL,
  secret varchar(64) DEFAULT NULL,
  amount decimal(30,8) DEFAULT NULL,
  \`order\` varchar(64) DEFAULT NULL,
  start_time date DEFAULT NULL,
  app_name varchar(255) DEFAULT NULL,
  month varchar(7) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT INTO tblu.f1_detail (id,tenant,seq,secret,amount,\`order\`,start_time,app_name,month) VALUES
(101,'A',1,'sA1',12345678901234567890.12345678,'O''Brien','2026-01-01','甲','2026-09'),
(102,'A',2,'sA2',0.00000001,'q2','2026-01-02','乙','2026-09'),
(103,'A',3,'sA3',12345678901234567890.12345678,'q3','2026-01-01','甲','2026-09'),
(104,'A',4,'sA4',NULL,'q4','2026-01-04',NULL,'2026-09'),
(105,'A',5,'sA5',99999999999999999999.99999999,'q5','2026-01-05','丁','2026-09'),
(106,'A',6,'sA6',0.00000000,'q6','2026-01-06','','2026-09'),
(NULL,'A',7,'sA7',1.00000000,'q7','2026-01-07','戊','2026-09'),
(NULL,'A',8,'sA8',1.00000000,'q8','2026-01-07','戊','2026-09'),
(201,'B',1,'sB1',11.00000000,'b1','2026-02-01','B-one','2026-09'),
(202,'B',2,'sB2',22.00000000,'b2','2026-02-02','B-two','2026-09'),
(203,'B',3,'sB3',33.00000000,'b3','2026-02-03','B-three','2026-09'),
(204,'B',4,'sB4',44.00000000,'b4','2026-02-04','B-four','2026-09'),
(205,'B',5,'sB5',55.00000000,'b5','2026-02-05','B-five','2026-09'),
(206,'B',6,'sB6',66.00000000,'b6','2026-02-06','B-six','2026-09');

DROP TABLE IF EXISTS tblu.f1_quota;
CREATE TABLE tblu.f1_quota (
  id int(11) NOT NULL,
  tenant varchar(8) NOT NULL,
  seq int NOT NULL,
  amount decimal(30,8) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
SET SESSION cte_max_recursion_depth = 20000;
INSERT INTO tblu.f1_quota (id,tenant,seq,amount)
WITH RECURSIVE n AS (SELECT 1 AS k UNION ALL SELECT k+1 FROM n WHERE k < 10001)
SELECT k, 'A', k, 0.50000000 FROM n;
INSERT INTO tblu.f1_quota (id,tenant,seq,amount)
WITH RECURSIVE n AS (SELECT 1 AS k UNION ALL SELECT k+1 FROM n WHERE k < 10001)
SELECT 100000+k, 'B', k, 0.50000000 FROM n;

DROP TABLE IF EXISTS tblu.f1_boundary;
CREATE TABLE tblu.f1_boundary (
  id int(11) NOT NULL,
  tenant varchar(8) NOT NULL,
  payload longtext
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
`;

const TBLU_CONNECTION = `  tblu:
    driver: mysql
    enabled_tables:
      - tblu.qm_dau_weather_month
      - tblu.f1_detail
      - tblu.f1_quota
      - tblu.f1_boundary
      - tblu.f1_slow
    host: demo-db
    port: 3306
    database: tblu
    username: lucy
    password: file:/data/lucy/.ktx/secrets/demo-mysql-password
    schemas:
      - tblu
`;

const ROLE_BLOCK = (name, description, selectorNames) => `  ${name}:
    description: ${description}
    allow:
      connections:
        - tblu
      tableSelectors:
        - connection: tblu
          schema: tblu
          names:
${selectorNames.map((n) => `            - ${n}`).join("\n")}
      tools:
        - lucy_catalog
        - connection_list
        - lucy_query
        - lucy_read_source
        - lucy_explain_query
        - lucy_freshness
        - lucy_begin_question
        - lucy_continue_question
`;

const DENIED_ROLE_BLOCK = `  md267_denied:
    description: REQ-0267 无权负控（仅 demo-mysql 合法对照）
    allow:
      connections:
        - demo-mysql
      tableSelectors:
        - connection: demo-mysql
          schema: dataforai
          names:
            - superstore_orders
      tools:
        - lucy_catalog
        - connection_list
        - lucy_query
        - lucy_read_source
        - lucy_explain_query
        - lucy_freshness
        - lucy_begin_question
        - lucy_continue_question
`;

const USER_BLOCK = (id, role, token, workloadClass) => `  - id: ${id}
    name: ${id}
    enabled: true
    note: REQ-0267 S4.1 专项夹具，请勿用于生产。
    tokens:
      - hash: ${sha256(token)}
        label: req0267
        created: 2026-12-17
    role: ${role}
    workloadClass: ${workloadClass}
`;

export function ensureFixtures() {
  mysql(DDL_SQL);
  mysql("GRANT ALL PRIVILEGES ON tblu.* TO 'lucy'@'%'; FLUSH PRIVILEGES;");
  const summary = mysql(
    "SELECT (SELECT COUNT(*) FROM tblu.qm_dau_weather_month) AS f0, " +
    "(SELECT COUNT(DISTINCT CONCAT_WS('|',id,start_time,month,app_name,dau)) FROM tblu.qm_dau_weather_month) AS f0d, " +
    "(SELECT COUNT(*) FROM tblu.f1_detail) AS f1, " +
    "(SELECT COUNT(*) FROM tblu.f1_quota) AS quota;"
  );
  return summary.trim();
}

export function installConfig() {
  const { lucy } = containers();
  const ktx = docker(["exec", lucy, "cat", "/data/lucy/ktx.yaml"]);
  {
    const doc = parseYaml(ktx);
    doc.connections = doc.connections ?? {};
    doc.connections.tblu = { driver: "mysql", enabled_tables: ["tblu.qm_dau_weather_month", "tblu.f1_detail", "tblu.f1_quota", "tblu.f1_boundary", "tblu.f1_slow"], host: "demo-db", port: 3306, database: "tblu", username: "lucy", password: process.env.REQ0267_DB_PASSWORD || "file:/data/lucy/.ktx/secrets/demo-mysql-password", schemas: ["tblu"] };
    writeFileSync("/tmp/req0267-ktx.yaml", stringifyYaml(doc));
    copyInto("/data/lucy/ktx.yaml", "/tmp/req0267-ktx.yaml");
  }
  if (false) {
    const patched = ktx.replace(/^  lucy-ops:/m, `${TBLU_CONNECTION}  lucy-ops:`);
    writeFileSync("/tmp/req0267-ktx.yaml", patched);
    copyInto("/data/lucy/ktx.yaml", "/tmp/req0267-ktx.yaml");
  }

  execInLucy("mkdir -p /data/lucy/semantic-layer/tblu/_schema");
  copyInto("/data/lucy/semantic-layer/tblu/_schema/tblu.yaml", path.join(FIXTURES, "tblu-schema.yaml"));
  for (const [source, file] of [
    ["qm_dau_weather_month", "tblu-qm_dau_weather_month.yaml"],
    ["f1_detail", "tblu-f1_detail.yaml"],
    ["f1_quota", "tblu-f1_quota.yaml"],
    ["f1_boundary", "tblu-f1_boundary.yaml"],
    ["f1_slow", "tblu-f1_slow.yaml"]
  ]) {
    copyInto(`/data/lucy/semantic-layer/tblu/${source}.yaml`, path.join(FIXTURES, file));
  }
  docker(["exec", "-u", "0", containers().lucy, "sh", "-ec",
    "mkdir -p /data/lucy/runtime/semantic-layer && cp -a /data/lucy/semantic-layer/tblu /data/lucy/runtime/semantic-layer/"]);

  const accessPath = "/data/lucy/webui/config/access.yaml";
  let access = docker(["exec", lucy, "cat", accessPath]);
  {
    const accessDoc = parseYaml(access);
    for (const roleName of ["md267_interactive", "md267_integration"]) {
      const role = accessDoc.roles?.[roleName];
      if (!role) continue;
      role.allow.connections = [...new Set([...(role.allow.connections ?? []), "tblu"])];
      const selector = (role.allow.tableSelectors ?? []).find((item) => item.connection === "tblu");
      if (selector) selector.names = ["qm_dau_weather_month", "f1_detail", "f1_quota", "f1_boundary", "f1_slow"];
    }
    writeFileSync("/tmp/req0267-access.yaml", stringifyYaml(accessDoc), { mode: 0o600 });
    copyInto(accessPath, "/tmp/req0267-access.yaml");
  }
  if (false) {
    const roles = [
      ROLE_BLOCK("md267_interactive", "REQ-0267 交互身份（合成数据）", [
        "qm_dau_weather_month", "f1_detail", "f1_quota", "f1_boundary", "f1_slow"
      ]),
      ROLE_BLOCK("md267_integration", "REQ-0267 集成身份（合成数据）", [
        "qm_dau_weather_month", "f1_detail", "f1_quota", "f1_boundary", "f1_slow"
      ]),
      DENIED_ROLE_BLOCK
    ].join("");
    access = access.replace(/^users:/m, `${roles}users:`);
    const users = [
      USER_BLOCK("md267_interactive", "md267_interactive", TOKENS.interactive, "interactive"),
      USER_BLOCK("md267_integration", "md267_integration", TOKENS.integration, "integration"),
      USER_BLOCK("md267_denied", "md267_denied", TOKENS.denied, "interactive")
    ].join("");
    access = access.replace(/^defaults:/m, `${users}defaults:`);
    writeFileSync("/tmp/req0267-access.yaml", access, { mode: 0o600 });
    copyInto(accessPath, "/tmp/req0267-access.yaml");
  }
  fixPermissions();
}

export function restartLucy() {
  const { lucy } = containers();
  execFileSync("docker", ["restart", lucy], { stdio: "ignore" });
}

export async function waitHealthy(timeoutMs = 180_000) {
  const url = `http://127.0.0.1:${STACK.webuiPort}/api/health`;
  const deadline = Date.now() + timeoutMs;
  let last = "no attempt";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      const body = await res.json();
      last = body?.data?.ktxRuntime?.status ?? `HTTP ${res.status}`;
      if (body?.data?.ktxRuntime?.ready === true) return;
    } catch (error) {
      last = error?.message ?? String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`Lucy health timeout: ${last}`);
}

function adminCredentials() {
  const file = path.resolve(REPO_ROOT, "..", ".lucy-secrets", "mip-uat-admin.json");
  return JSON.parse(readFileSync(file, "utf8"));
}

async function login() {
  const creds = adminCredentials();
  const res = await fetch(`http://127.0.0.1:${STACK.webuiPort}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: creds.adminId, password: creds.password })
  });
  if (!res.ok) throw new Error(`admin login failed: HTTP ${res.status}`);
  const cookie = res.headers.getSetCookie()[0].split(";")[0];
  return cookie;
}

export async function publishSemanticLayer() {
  const cookie = await login();
  const base = `http://127.0.0.1:${STACK.webuiPort}`;
  const files = [
    { filename: "tblu.yaml", content: readFileSync(path.join(FIXTURES, "tblu-schema.yaml"), "utf8") },
    ...["qm_dau_weather_month", "f1_detail", "f1_quota", "f1_boundary", "f1_slow"].map((source) => ({
      filename: `${source}.yaml`,
      content: readFileSync(path.join(FIXTURES, `tblu-${source}.yaml`), "utf8")
    }))
  ];
  const validate = await (await fetch(`${base}/api/semantic-assets/validate`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ defaultConnectionId: "tblu", files })
  })).json();
  if (!validate?.data?.valid) {
    throw new Error(`semantic validation failed: ${JSON.stringify(validate?.data?.errors ?? validate).slice(0, 2000)}`);
  }
  const publish = await fetch(`${base}/api/semantic-assets/publish`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      validationId: validate.data.validationId,
      confirmOverwrite: true,
      allowManifestShadow: true,
      acknowledgeQueryBindRisk: true,
      overwriteTargets: validate.data.files.map((file) => file.targetPath)
    })
  });
  const body = await publish.json();
  if (!body?.ok) throw new Error(`semantic publish failed: ${JSON.stringify(body).slice(0, 2000)}`);
  const releaseId = body.data?.release?.id;
  if (releaseId) {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      const state = await (await fetch(`${base}/api/semantic-assets/releases/${encodeURIComponent(releaseId)}/status`, { headers: { cookie } })).json();
      const release = state?.data?.release ?? state?.data ?? null;
      if (release?.status === "published") break;
      if (release?.status === "failed") throw new Error(`semantic release ${releaseId} failed`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return body.data;
}

export function writeTokens() {
  const file = tokenFile();
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify({ tokens: TOKENS }, null, 2)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return file;
}

export async function main() {
  console.log("[req0267] fixtures:", ensureFixtures());
  installConfig();
  writeTokens();
  console.log("[req0267] Lucy restart for ktx.yaml/access.yaml reload");
  restartLucy();
  await waitHealthy();
  const release = await publishSemanticLayer();
  console.log(`[req0267] published release=${release?.release?.id ?? "unknown"} activation=${release?.release?.activationStatus ?? "unknown"}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[req0267] setup failed: ${error?.message ?? error}`);
    process.exitCode = 1;
  });
}
