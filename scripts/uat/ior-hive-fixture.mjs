#!/usr/bin/env node
/**
 * REQ-0219 IOR-03 Hive 夹具：本地 lucy-uat-hive-hs2 + 隔离栈 lucy-ior-uat。
 *
 *   node scripts/uat/ior-hive-fixture.mjs network-join   # lucy 容器接入 lucy-uat-hive 网络（幂等）
 *   node scripts/uat/ior-hive-fixture.mjs bootstrap      # HS2 建库表 + 分区种子（幂等）
 *   node scripts/uat/ior-hive-fixture.mjs mount          # hive-connections / ktx / ACL / 语义层（幂等）
 *   node scripts/uat/ior-hive-fixture.mjs status
 *
 * 环境：IOR_LUCY_CONTAINER、IOR_HIVE_CONTAINER（默认 lucy-uat-hive-hs2）、
 *       LUCY_WEBUI + LUCY_ADMIN_*（mount 时可选调管理端 sync-metadata）。
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import YAML from "yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIX = path.join(ROOT, "docs/qa/uat/suites/lucy-io-full-record/fixtures");
export const HIVE_NET = "lucy-uat-hive";
export const HS2 = process.env.IOR_HIVE_CONTAINER ?? "lucy-uat-hive-hs2";
export const LUCY = process.env.IOR_LUCY_CONTAINER ?? "lucy-ior-uat-lucy-1";
export const HIVE_CONN = "ior-uat-hive";
export const HIVE_BADUSE = "ior-uat-hive-baduse";
export const HIVE_DB = "ior_uat_hive";
export const HIVE_TABLE = "orders_part";
export const PHYSICAL = `${HIVE_DB}.${HIVE_TABLE}`;
export const SOURCE = "ior_uat_hive_orders_part";
export const PART_DT = "2026-01-01";
export { HS2 as IOR_HS2_CONTAINER };

const docker = (args, input) =>
  execFileSync("docker", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
const dockerTry = (args) => { try { return docker(args).trim(); } catch { return null; } };
const readIn = (file) => docker(["exec", LUCY, "cat", file]);
const writeIn = (file, text) => docker(["exec", "-i", LUCY, "sh", "-c", `cat > '${file}'`], text);

const SEMANTIC_ROOTS = [
  "/data/lucy/semantic-layer/ior-uat-hive",
  "/data/lucy/config/semantic-layer/ior-uat-hive",
  "/data/lucy/runtime/semantic-layer/ior-uat-hive"
];

function assertLucy() {
  const label = dockerTry(["inspect", LUCY, "--format", '{{index .Config.Labels "com.docker.compose.project"}}']);
  if (!label || !String(label).startsWith("lucy-ior-")) {
    throw new Error(`拒绝容器 ${LUCY}：只允许 lucy-ior-* 隔离栈`);
  }
}

export function onHiveNetwork(container = LUCY) {
  try {
    const nets = JSON.parse(dockerTry(["inspect", container, "--format", "{{json .NetworkSettings.Networks}}"]) ?? "{}");
    return Object.prototype.hasOwnProperty.call(nets, HIVE_NET);
  } catch {
    return false;
  }
}

export function networkJoin() {
  assertLucy();
  if (onHiveNetwork()) {
    console.log(`network ok: ${LUCY} already on ${HIVE_NET}`);
    return;
  }
  docker(["network", "connect", HIVE_NET, LUCY]);
  console.log(`network join ok: ${LUCY} -> ${HIVE_NET}`);
}

function beeline(sql) {
  return docker(["exec", HS2, "beeline", "-u", "jdbc:hive2://localhost:10000/", "-e", sql]);
}

export function bootstrap() {
  if (dockerTry(["inspect", "-f", "{{.State.Running}}", HS2]) !== "true") {
    throw new Error(`HiveServer2 ${HS2} 未运行`);
  }
  const ddl = [
    `CREATE DATABASE IF NOT EXISTS ${HIVE_DB}`,
    `CREATE TABLE IF NOT EXISTS ${PHYSICAL} (` +
      "order_id BIGINT, region STRING, amount DECIMAL(18,2)" +
      ") PARTITIONED BY (dt STRING) STORED AS PARQUET",
    `INSERT OVERWRITE TABLE ${PHYSICAL} PARTITION (dt='${PART_DT}') ` +
      "SELECT 1, 'East', 10.00 UNION ALL SELECT 2, 'West', 20.00"
  ].join(";");
  beeline(ddl);
  console.log(`bootstrap ok: ${PHYSICAL} partition dt=${PART_DT}`);
}

function mergeUnique(list, value) {
  return list.includes(value) ? list : [...list, value];
}

function mergeHiveConnectionsYaml(existingText, fragmentText) {
  const base = existingText?.trim() ? YAML.parse(existingText) : { version: 1, connections: {} };
  const frag = YAML.parse(fragmentText);
  base.version = frag.version ?? base.version ?? 1;
  base.connections = { ...(base.connections ?? {}), ...(frag.connections ?? {}) };
  return YAML.stringify(base, { lineWidth: 0 });
}

function patchKtx(ktx) {
  // KTX 0.16 rejects driver:hive in ktx.yaml. Hive lives only in
  // webui/config/hive-connections.yaml (readUnifiedProject merges it).
  // Keep ktx.connections free of Hive ids so MCP upstream can start.
  if (!ktx.connections) ktx.connections = {};
  for (const id of [HIVE_CONN, HIVE_BADUSE]) {
    if (ktx.connections[id]) delete ktx.connections[id];
  }
  return ktx;
}

function mergeAccess(access, fragment) {
  const role = access.roles?.demo_readonly;
  const frag = fragment.roles?.demo_readonly?.allow;
  if (!role || !frag) return access;
  role.allow.connections = mergeUnique(role.allow.connections ?? [], ...(frag.connections ?? []));
  role.allow.tools = mergeUnique(role.allow.tools ?? [], ...(frag.tools ?? []));
  const byKey = (sel) => `${sel.connection}:${sel.schema}`;
  const selectors = [...(role.allow.tableSelectors ?? [])];
  const index = new Map(selectors.map((s) => [byKey(s), s]));
  for (const fragSel of frag.tableSelectors ?? []) {
    const key = byKey(fragSel);
    const cur = index.get(key);
    if (cur) cur.names = mergeUnique(cur.names ?? [], ...(fragSel.names ?? []));
    else selectors.push({ ...fragSel, names: [...(fragSel.names ?? [])] });
  }
  role.allow.tableSelectors = selectors;
  return access;
}

function mergeSchema(text) {
  const doc = YAML.parse(text);
  const frag = YAML.parse(readFileSync(path.join(FIX, "semantic/ior-uat-hive/_schema-fragment-ior_uat_hive.yaml"), "utf8"));
  doc.tables = { ...doc.tables, ...frag.tables };
  return YAML.stringify(doc, { lineWidth: 0 });
}

async function adminSyncIfConfigured() {
  const webui = process.env.LUCY_WEBUI;
  const id = process.env.LUCY_ADMIN_ID;
  const password = process.env.LUCY_ADMIN_PASSWORD;
  if (!webui || !id || !password) return;
  const login = await fetch(`${webui}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: id, password })
  });
  if (!login.ok) return;
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const hdr = { "content-type": "application/json", cookie };
  for (const conn of [HIVE_CONN, HIVE_BADUSE]) {
    await fetch(`${webui}/api/admin/hive/connections/${conn}/sync-metadata`, {
      method: "POST", headers: hdr, body: JSON.stringify({ database: HIVE_DB })
    }).catch(() => null);
  }
  await fetch(`${webui}/api/semantic-assets/reindex`, { method: "POST", headers: hdr, body: "{}" }).catch(() => null);
}

export async function mount() {
  assertLucy();
  const hivePath = "/data/lucy/webui/config/hive-connections.yaml";
  let existing = "";
  try { existing = readIn(hivePath); } catch { /* first write */ }
  const mergedHive = mergeHiveConnectionsYaml(
    existing,
    readFileSync(path.join(FIX, "hive-connections-fragment.yaml"), "utf8")
  );
  writeIn(hivePath, mergedHive);

  const ktx = patchKtx(YAML.parse(readIn("/data/lucy/ktx.yaml")));
  writeIn("/data/lucy/ktx.yaml", YAML.stringify(ktx, { lineWidth: 0 }));

  const access = mergeAccess(
    YAML.parse(readIn("/data/lucy/webui/config/access.yaml")),
    YAML.parse(readFileSync(path.join(FIX, "access-hive-fragment.yaml"), "utf8"))
  );
  writeIn("/data/lucy/webui/config/access.yaml", YAML.stringify(access, { lineWidth: 0 }));

  const overlay = readFileSync(path.join(FIX, "semantic/ior-uat-hive", `${SOURCE}.yaml`), "utf8");
  for (const base of SEMANTIC_ROOTS) {
    docker(["exec", LUCY, "mkdir", "-p", `${base}/_schema`]);
    writeIn(`${base}/${SOURCE}.yaml`, overlay);
    let prior = "tables: {}\n";
    try { prior = readIn(`${base}/_schema/${HIVE_DB}.yaml`); } catch { /* new schema file */ }
    writeIn(`${base}/_schema/${HIVE_DB}.yaml`, mergeSchema(prior));
  }

  await adminSyncIfConfigured();
  console.log("mount ok: hive-connections, ktx hive ACL, semantic overlays");
}

export function status() {
  const onNet = onHiveNetwork();
  let ktxHive = false;
  let acl = false;
  try {
    const ktx = YAML.parse(readIn("/data/lucy/ktx.yaml"));
    ktxHive = Boolean(ktx.connections?.[HIVE_CONN]?.driver === "hive");
    const access = YAML.parse(readIn("/data/lucy/webui/config/access.yaml"));
    acl = (access.roles?.demo_readonly?.allow?.connections ?? []).includes(HIVE_CONN);
  } catch { /* container down */ }
  console.log(JSON.stringify({ lucy: LUCY, hs2: HS2, onHiveNetwork: onNet, ktxHive, acl }));
}

const cmd = process.argv[2];
if (import.meta.url === pathToFileURL(path.resolve(process.argv[1] ?? "")).href) {
  const main = {
    "network-join": () => networkJoin(),
    bootstrap,
    mount: () => mount(),
    status
  }[cmd];
  if (!main) {
    console.error("usage: ior-hive-fixture.mjs network-join|bootstrap|mount|status");
    process.exit(2);
  }
  Promise.resolve(main()).catch((e) => { console.error(String(e?.message || e)); process.exit(1); });
}