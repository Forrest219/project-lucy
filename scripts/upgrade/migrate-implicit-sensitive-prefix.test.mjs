import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  insertDeclaredPrefix,
  migrateImplicitSensitivePrefix,
  prefixIsDeclared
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
