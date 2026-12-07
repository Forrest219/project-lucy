#!/usr/bin/env node
// Provisions a running Lucy + HiveServer2 demo stack for the Hive fixture smoke and UAT.
// Everything goes through the public admin API; credentials stay in the secret directory.
//
//   LUCY_HIVE_DEMO_SECRET_DIR=/path/to/private-dir node examples/hive-demo/provision.mjs
//
// Writes <secretDir>/mcp-tokens.json (0600) with the `full`, `east` and `none` agent tokens.
import { randomBytes, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DATABASE = "lucy_hive_demo";
export const ORDERS_SOURCE = "lucy_hive_demo_orders_part";
export const FLIP_SOURCE = "lucy_hive_demo_flip_probe";
const TOOLS = ["connection_list", "lucy_catalog", "lucy_query", "lucy_explain_query", "lucy_read_source"];

const overlay = (name, grain, measures) => `name: ${name}
grain:
  - ${grain}
measures:
${measures.map(([measure, expr]) => `  - name: ${measure}\n    expr: ${expr}`).join("\n")}
`;
const OVERLAYS = [
  [ORDERS_SOURCE, overlay(ORDERS_SOURCE, "order_id", [["total_amount", "sum(amount)"], ["row_count", "count(order_id)"]])],
  [FLIP_SOURCE, overlay(FLIP_SOURCE, "event_id", [["row_count", "count(event_id)"]])]
];

export async function readOrCreateSecret(file, create) {
  try {
    const existing = (await readFile(file, "utf8")).trim();
    if (existing) {
      await chmod(file, 0o600);
      return existing;
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const value = create();
  await writeFile(file, `${value}\n`, { mode: 0o600 });
  await chmod(file, 0o600);
  return value;
}

export function createAdminApi(origin) {
  let cookie;
  async function call(method, route, body, { allowFailure = false } = {}) {
    const response = await fetch(origin + route, {
      method,
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(120_000)
    });
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON gateway body */ }
    if (!allowFailure && (!response.ok || json?.ok === false)) {
      throw new Error(`${method} ${route}: HTTP ${response.status} ${json?.error?.code ?? "UNEXPECTED_RESPONSE"}`);
    }
    return { response, json, data: json?.data };
  }
  return { call, setCookie(value) { cookie = value.split(";")[0]; } };
}

async function waitForAuthStatus(origin, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${origin}/api/auth/status`, { signal: AbortSignal.timeout(2000) })).ok) return; } catch { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Lucy WebUI did not answer /api/auth/status within ${timeoutMs} ms`);
}

/** Bootstraps the first owner (or logs in on reruns) and returns an authenticated API client. */
export async function ownerSession({ origin, secretDir, waitMs = 180_000 }) {
  await waitForAuthStatus(origin, waitMs);
  const password = await readOrCreateSecret(path.join(secretDir, "owner-password"), () => `Owner!${randomBytes(12).toString("hex")}`);
  const api = createAdminApi(origin);
  const bootstrapToken = (await readFile(path.join(secretDir, "webui-bootstrap-token"), "utf8")).trim();
  const bootstrap = await fetch(`${origin}/api/auth/bootstrap`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lucy-bootstrap-token": bootstrapToken },
    body: JSON.stringify({ adminId: "hive-owner", displayName: "Hive Fixture Owner", password })
  });
  if (bootstrap.ok) {
    api.setCookie(bootstrap.headers.get("set-cookie"));
    return api;
  }
  if (![403, 409].includes(bootstrap.status)) throw new Error(`owner bootstrap failed: HTTP ${bootstrap.status}`);
  const login = await api.call("POST", "/api/auth/login", { adminId: "hive-owner", password });
  api.setCookie(login.response.headers.get("set-cookie"));
  return api;
}

export async function createHiveConnection(api, { id, host, port, authKind = "none" }) {
  const connection = {
    id, host, port, default_database: DATABASE, allowed_databases: [DATABASE], enabled_tables: [],
    transport: "tcp", auth: { kind: authKind }
  };
  await api.call("POST", "/api/admin/hive/connections", { connection, dryRun: false });
}

export async function syncAndEnable(api, id, enabledTables) {
  const synced = await api.call("POST", `/api/admin/hive/connections/${id}/sync-metadata`, { database: DATABASE });
  await api.call("PUT", `/api/connections/${id}/enabled-tables`, { enabledTables, dryRun: false });
  return synced.data.tables;
}

export async function importOverlays(api, id) {
  for (const [table, yaml] of OVERLAYS) {
    await api.call("POST", `/api/sources/${id}/${DATABASE}/${table}/import`, { yaml, dryRun: false });
  }
  await api.call("POST", "/api/semantic-assets/reindex", { force: true });
}

async function applyConfigured(api, route, key, value) {
  const draft = (await api.call("POST", route, { dryRun: true, [key]: value })).data;
  await api.call("POST", route, {
    dryRun: false, [key]: value, previewToken: draft.previewToken,
    baseObjectVersion: draft.baseObjectVersion, operationId: randomUUID()
  });
}

/** Creates the east-only and no-data roles, three agents, and one short-lived token per agent. */
export async function provisionAgents(api, id) {
  const table = { connection: id, schema: DATABASE, name: ORDERS_SOURCE };
  const roles = {
    hive_east: { permission_model_version: 2, description: "Hive fixture East", allow: {
      connections: [id], tools: TOOLS,
      tableSelectors: [{ connection: id, schema: DATABASE, names: [ORDERS_SOURCE], row_access: "scoped",
        row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] } }]
    } },
    hive_none: { permission_model_version: 2, description: "Hive fixture no data scope", allow: {
      connections: [], tools: ["connection_list", "wiki_search"], tableSelectors: []
    } }
  };
  const agents = { full: ["hive-full", "lucy_admin"], east: ["hive-east", "hive_east"], none: ["hive-none", "hive_none"] };
  const tokens = {};
  for (const [name, [agentId, roleId]] of Object.entries(agents)) {
    const role = roles[roleId];
    if (role) {
      const confirmation = roleId === "hive_east"
        ? (await api.call("POST", "/api/admin/roles/preview-row-policy", {
          roleId, role, tables: [table], confirmationOnly: true, operation: "role.create"
        })).data.confirmation
        : undefined;
      const draft = (await api.call("POST", "/api/admin/roles", { dryRun: true, roleId, role, rowPolicyConfirmation: confirmation })).data;
      await api.call("POST", "/api/admin/roles", {
        dryRun: false, roleId, role, rowPolicyConfirmation: confirmation, previewToken: draft.previewToken,
        baseObjectVersion: draft.baseObjectVersion, operationId: randomUUID()
      });
    }
    await applyConfigured(api, "/api/admin/agents", "agent", { id: agentId, name: `Hive fixture ${name}`, role: roleId });
    tokens[name] = (await api.call("POST", `/api/admin/agents/${agentId}/tokens`, {
      label: `hive-smoke-${name}`, expires_at: new Date(Date.now() + 4 * 3_600_000).toISOString()
    })).data.token;
  }
  return tokens;
}

export async function provisionHiveDemo({ origin, secretDir, connectionId = "hive-demo", hs2Host = "hs2", hs2Port = 10000 }) {
  await mkdir(secretDir, { recursive: true, mode: 0o700 });
  await chmod(secretDir, 0o700);
  const api = await ownerSession({ origin, secretDir });
  await createHiveConnection(api, { id: connectionId, host: hs2Host, port: hs2Port });
  const enabled = [`${DATABASE}.orders_part`, `${DATABASE}.people_dim`, `${DATABASE}.flip_probe`];
  await syncAndEnable(api, connectionId, enabled);
  await importOverlays(api, connectionId);
  const tokens = await provisionAgents(api, connectionId);
  const tokenFile = path.join(secretDir, "mcp-tokens.json");
  await writeFile(tokenFile, JSON.stringify(tokens), { mode: 0o600 });
  await chmod(tokenFile, 0o600);
  return { api, tokens, tokenFile };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const secretDir = process.env.LUCY_HIVE_DEMO_SECRET_DIR;
  if (!secretDir) throw new Error("Set LUCY_HIVE_DEMO_SECRET_DIR to the private directory holding webui-bootstrap-token");
  const result = await provisionHiveDemo({
    origin: `http://127.0.0.1:${process.env.LUCY_HIVE_DEMO_WEBUI_PORT ?? 55198}`,
    secretDir,
    connectionId: process.env.LUCY_HIVE_DEMO_CONNECTION_ID ?? "hive-demo"
  });
  console.log(`Provisioned Hive demo; agent tokens written to ${result.tokenFile}`);
}
