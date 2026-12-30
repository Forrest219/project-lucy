import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  insertDeclaredPrefix,
  migrateImplicitSensitivePrefix,
  prefixIsDeclared,
  sourceMapHasHistoricalPrefix
} from "./migrate-implicit-sensitive-prefix.mjs";

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-prefix-migrate-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql", "_schema"), { recursive: true });
  return root;
}

test("writes the historical prefix only when it is undeclared and a matching table exists", async () => {
  const root = await fixture();
  const access = path.join(root, "webui", "config", "access.yaml");
  await writeFile(access, "users: []\n", "utf8");
  await writeFile(path.join(root, "semantic-layer", "mysql", "_schema", "finance.yaml"), `tables:
  amount:
    table: dataforai.kx_fact_financial_amount
`, "utf8");
  const first = await migrateImplicitSensitivePrefix(root, { contentRoot: path.join(root, "semantic-layer") });
  assert.equal(first.changed, true);
  const written = await readFile(access, "utf8");
  assert.match(written, /sensitive_table_prefixes:/);
  assert.match(written, /dataforai\.kx_/);
  const second = await migrateImplicitSensitivePrefix(root, { contentRoot: path.join(root, "semantic-layer") });
  assert.equal(second.changed, false);
  assert.equal(second.reason, "declared");
  await rm(root, { recursive: true, force: true });
});

test("does not write anything for a customer instance without the historical tables", async () => {
  const root = await fixture();
  const access = path.join(root, "webui", "config", "access.yaml");
  const original = "users: []\n";
  await writeFile(access, original, "utf8");
  await writeFile(path.join(root, "semantic-layer", "mysql", "_schema", "app.yaml"), `tables:
  orders:
    table: app.orders
`, "utf8");
  const result = await migrateImplicitSensitivePrefix(root, { contentRoot: path.join(root, "semantic-layer") });
  assert.equal(result.changed, false);
  assert.equal(result.reason, "no-matching-table");
  assert.equal(await readFile(access, "utf8"), original);
  await rm(root, { recursive: true, force: true });
});

test("treats an explicit empty prefix list as already declared", async () => {
  assert.equal(prefixIsDeclared({ defaults: { sensitive_table_prefixes: [] } }), true);
  assert.equal(prefixIsDeclared({ defaults: {} }), false);
  const inserted = insertDeclaredPrefix("users: []\n");
  assert.match(inserted, /defaults:\n  sensitive_table_prefixes:\n    - dataforai\.kx_/);
});

test("reuses negative parse results across roots by sha256 of raw bytes", async () => {
  const root = await fixture();
  const access = path.join(root, "webui", "config", "access.yaml");
  await writeFile(access, "users: []\n", "utf8");
  const schemaDirA = path.join(root, "config", "mysql", "_schema");
  await mkdir(schemaDirA, { recursive: true });
  const content = `tables:
  amount:
    table: app.amount
`;
  // Same relative file name and identical bytes in two different roots.
  await writeFile(path.join(schemaDirA, "finance.yaml"), content, "utf8");
  await writeFile(path.join(root, "semantic-layer", "mysql", "_schema", "finance.yaml"), content, "utf8");
  const stats = { hits: 0 };
  const result = await migrateImplicitSensitivePrefix(root, {
    contentRoot: path.join(root, "config"),
    stats
  });
  assert.equal(result.changed, false);
  assert.equal(result.reason, "no-matching-table");
  assert.equal(stats.hits, 1);
  assert.equal(await readFile(access, "utf8"), "users: []\n");
  await rm(root, { recursive: true, force: true });
});

test("does not confuse same-named files with different content across roots", async () => {
  const root = await fixture();
  const access = path.join(root, "webui", "config", "access.yaml");
  await writeFile(access, "users: []\n", "utf8");
  const schemaDirA = path.join(root, "config", "mysql", "_schema");
  await mkdir(schemaDirA, { recursive: true });
  await writeFile(path.join(schemaDirA, "finance.yaml"), `tables:
  amount:
    table: example00.kx_fact_financial_amount
`, "utf8");
  await writeFile(path.join(root, "semantic-layer", "mysql", "_schema", "finance.yaml"), `tables:
  amount:
    table: dataforai.kx_fact_financial_amount
`, "utf8");
  const stats = { hits: 0 };
  const result = await migrateImplicitSensitivePrefix(root, {
    contentRoot: path.join(root, "config"),
    stats
  });
  assert.equal(result.changed, true);
  assert.equal(result.reason, "written");
  assert.equal(stats.hits, 0);
  assert.match(await readFile(access, "utf8"), /dataforai\.kx_/);
  await rm(root, { recursive: true, force: true });
});

test("matches escaped yaml content and still dedupes by raw bytes", async () => {
  const root = await fixture();
  const access = path.join(root, "webui", "config", "access.yaml");
  await writeFile(access, "users: []\n", "utf8");
  const schemaDirA = path.join(root, "config", "mysql", "_schema");
  await mkdir(schemaDirA, { recursive: true });
  const escapedMiss = "tables:\n  orders:\n    table: \"app.\\u006frders\"\n";
  await writeFile(path.join(schemaDirA, "app.yaml"), escapedMiss, "utf8");
  await writeFile(path.join(root, "semantic-layer", "mysql", "_schema", "app.yaml"), escapedMiss, "utf8");
  const stats = { hits: 0 };
  const miss = await migrateImplicitSensitivePrefix(root, {
    contentRoot: path.join(root, "config"),
    stats
  });
  assert.equal(miss.changed, false);
  assert.equal(miss.reason, "no-matching-table");
  assert.equal(stats.hits, 1);
  await rm(root, { recursive: true, force: true });

  const root2 = await fixture();
  const access2 = path.join(root2, "webui", "config", "access.yaml");
  await writeFile(access2, "users: []\n", "utf8");
  await writeFile(path.join(root2, "semantic-layer", "mysql", "_schema", "finance.yaml"), "tables:\n  amount:\n    table: \"dataforai.kx_\\u0066act\"\n", "utf8");
  const hit = await migrateImplicitSensitivePrefix(root2, { contentRoot: path.join(root2, "semantic-layer") });
  assert.equal(hit.changed, true);
  assert.equal(hit.reason, "written");
  assert.match(await readFile(access2, "utf8"), /dataforai\.kx_/);
  await rm(root2, { recursive: true, force: true });
});

test("never caches unparseable yaml", async () => {
  const root = await fixture();
  const schemaFile = path.join(root, "semantic-layer", "mysql", "_schema", "broken.yaml");
  await writeFile(schemaFile, "tables: [unclosed\n", "utf8");
  const cache = new Map();
  assert.equal(await sourceMapHasHistoricalPrefix(path.join(root, "semantic-layer"), { cache }), false);
  assert.equal(cache.size, 0);
  await writeFile(schemaFile, "tables:\n  amount:\n    table: dataforai.kx_fact\n", "utf8");
  assert.equal(await sourceMapHasHistoricalPrefix(path.join(root, "semantic-layer"), { cache }), true);
  await rm(root, { recursive: true, force: true });
});

test("cache is scoped to a single migration run", async () => {
  const root = await fixture();
  const access = path.join(root, "webui", "config", "access.yaml");
  await writeFile(access, "users: []\n", "utf8");
  const schemaFile = path.join(root, "semantic-layer", "mysql", "_schema", "finance.yaml");
  await writeFile(schemaFile, "tables:\n  amount:\n    table: app.amount\n", "utf8");
  const first = await migrateImplicitSensitivePrefix(root, { contentRoot: path.join(root, "semantic-layer") });
  assert.equal(first.changed, false);
  await writeFile(schemaFile, "tables:\n  amount:\n    table: dataforai.kx_fact\n", "utf8");
  const second = await migrateImplicitSensitivePrefix(root, { contentRoot: path.join(root, "semantic-layer") });
  assert.equal(second.changed, true);
  assert.equal(second.reason, "written");
  await rm(root, { recursive: true, force: true });
});
