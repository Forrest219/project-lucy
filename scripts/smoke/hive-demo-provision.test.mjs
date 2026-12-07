import assert from "node:assert/strict";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { provisionHiveDemo } from "../../examples/hive-demo/provision.mjs";

// A fake Lucy admin API: records every call and answers just enough for the provisioning order.
function fakeLucy({ ownerExists = false } = {}) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method ?? "GET", route: url.pathname, body, headers: init.headers ?? {} });
    const reply = (data, status = 200, headers = { "set-cookie": "session=abc; Path=/" }) =>
      new Response(JSON.stringify({ ok: status < 400, data }), { status, headers });
    if (url.pathname === "/api/auth/status") return reply({});
    if (url.pathname === "/api/auth/bootstrap") return ownerExists ? reply({}, 409) : reply({});
    if (url.pathname === "/api/auth/login") return reply({});
    if (url.pathname.endsWith("/sync-metadata")) return reply({ tables: [] });
    if (url.pathname.endsWith("/preview-row-policy")) return reply({ confirmation: "confirm-token" });
    if (url.pathname === "/api/admin/roles" || url.pathname === "/api/admin/agents") {
      return reply(body.dryRun ? { previewToken: "preview", baseObjectVersion: "v1" } : {});
    }
    if (url.pathname.endsWith("/tokens")) return reply({ token: `token-for-${url.pathname.split("/")[4]}` });
    return reply({});
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

async function secretDirWithBootstrapToken() {
  const dir = await mkdtemp(path.join(tmpdir(), "hive-provision-"));
  await writeFile(path.join(dir, "webui-bootstrap-token"), "bootstrap-secret\n");
  return dir;
}

test("provisions connection, tables, overlays and three agents in dependency order", async () => {
  const fake = fakeLucy();
  const secretDir = await secretDirWithBootstrapToken();
  try {
    const { tokens, tokenFile } = await provisionHiveDemo({ origin: "http://lucy.test", secretDir });
    const routes = fake.calls.map(({ method, route }) => `${method} ${route}`);
    const at = (pattern) => routes.findIndex((route) => pattern.test(route));
    assert.ok(at(/auth\/bootstrap/) < at(/admin\/hive\/connections$/));
    assert.ok(at(/admin\/hive\/connections$/) < at(/sync-metadata/));
    assert.ok(at(/sync-metadata/) < at(/enabled-tables/));
    assert.ok(at(/enabled-tables/) < at(/\/import$/));
    assert.ok(at(/\/import$/) < at(/semantic-assets\/reindex/));
    assert.ok(at(/semantic-assets\/reindex/) < at(/\/tokens$/));
    assert.deepEqual(Object.keys(tokens).sort(), ["east", "full", "none"]);
    assert.equal(fake.calls.filter(({ route }) => route.endsWith("/import")).length, 2);
    const enabled = fake.calls.find(({ route }) => route.endsWith("/enabled-tables")).body.enabledTables;
    assert.deepEqual(enabled, ["lucy_hive_demo.orders_part", "lucy_hive_demo.people_dim", "lucy_hive_demo.flip_probe"]);
    const eastRole = fake.calls.find(({ route, body }) => route === "/api/admin/roles" && body?.roleId === "hive_east" && !body.dryRun);
    assert.equal(eastRole.body.role.allow.tableSelectors[0].row_policy.predicates[0].value, "East");
    assert.equal((await stat(tokenFile)).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(await readFile(tokenFile, "utf8")), tokens);
  } finally {
    fake.restore();
  }
});

test("a rerun against an owned stack logs in with the stored password instead of failing", async () => {
  const fake = fakeLucy({ ownerExists: true });
  const secretDir = await secretDirWithBootstrapToken();
  try {
    await provisionHiveDemo({ origin: "http://lucy.test", secretDir });
    const login = fake.calls.find(({ route }) => route === "/api/auth/login");
    assert.equal(login.body.password, (await readFile(path.join(secretDir, "owner-password"), "utf8")).trim());
    assert.equal((await stat(path.join(secretDir, "owner-password"))).mode & 0o777, 0o600);
  } finally {
    fake.restore();
  }
});

test("an API failure names the route and code", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => String(input).endsWith("/api/auth/status")
    ? new Response("{}")
    : new Response(JSON.stringify({ ok: false, error: { code: "HIVE_PROBE_TIMEOUT" } }), { status: 422 });
  try {
    await assert.rejects(
      provisionHiveDemo({ origin: "http://lucy.test", secretDir: await secretDirWithBootstrapToken() }),
      /422/
    );
  } finally {
    globalThis.fetch = original;
  }
});
