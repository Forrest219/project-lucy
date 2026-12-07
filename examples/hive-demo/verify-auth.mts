import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { bindHs2Connection, createManagedHs2Worker, type HS2WorkerConnection } from "../../webui/server/hive/hs2-worker.js";

const secretDir = process.env.LUCY_HIVE_DEMO_SECRET_DIR;
assert.ok(secretDir, "Set LUCY_HIVE_DEMO_SECRET_DIR to the private fixture secret directory");
const password = (await readFile(`${secretDir}/hive-ldap-password`, "utf8")).trim();
const managed = createManagedHs2Worker();
const nosasl = { host: "127.0.0.1", port: Number(process.env.LUCY_HIVE_DEMO_NOSASL_PORT ?? 55195), transport: "tcp", authKind: "nosasl" } as const;
const ldap = {
  host: "127.0.0.1",
  port: Number(process.env.LUCY_HIVE_DEMO_LDAP_PORT ?? 55196),
  transport: "tcp",
  authKind: "ldap",
  username: "lucy-ldap",
  password
} as const;

async function accepted(name: string, connection: HS2WorkerConnection) {
  const probe = await managed.probe(connection);
  assert.ok(probe.ok, `${name} probe: ${JSON.stringify(probe)}`);
  const listed = await managed.listTablesAndColumnsViaThrift(connection, "default");
  assert.ok(listed.ok, `${name} metadata: ${JSON.stringify(listed)}`);
  const result = await bindHs2Connection(managed, connection).execute({
    connectionId: name, sql: "SELECT 1 AS ok", maxRows: 1, deadlineMs: 60000
  });
  assert.ok(result.ok, `${name} query: ${JSON.stringify(result)}`);
  assert.equal(String(result.value.rows[0]?.ok), "1");
  console.log(`${name}: accepted, HS2 ${probe.serverVersion}`);
}

async function rejected(name: string, connection: HS2WorkerConnection, category: string) {
  const startedAt = Date.now();
  const probe = await managed.probe(connection, 15000);
  assert.ok(!probe.ok, `${name} must be rejected`);
  assert.equal(probe.category, category, `${name}: ${probe.detail}`);
  console.log(`${name}: rejected as ${probe.category} in ${Date.now() - startedAt}ms (${probe.detail})`);
}

await accepted("nosasl", nosasl);
await accepted("ldap", ldap);
await rejected("ldap wrong password", { ...ldap, password: `${password}-wrong` }, "auth");
await rejected("ldap unknown user", { ...ldap, username: "lucy-nobody" }, "auth");
// A mismatched SASL / NOSASL handshake never completes; only the probe deadline ends it.
await rejected("plain client on NOSASL server", { ...nosasl, authKind: "none", username: "hive" }, "timeout");
await rejected("NOSASL client on LDAP server", { ...ldap, authKind: "nosasl" }, "timeout");
