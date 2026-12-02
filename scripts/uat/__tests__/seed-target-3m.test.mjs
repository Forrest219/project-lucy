#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCatalogBoundRoleYaml,
  buildSmallRoleYaml,
  buildWideRoleYaml,
  mergePrimaryConnection,
  parseArgs,
  planTarget3mInfra,
  tableName,
  upsertTarget3mRoles,
  T3M_SEED,
} from "../seed-target-3m.mjs";
import { countRoleExplicitTables, countScopedRlsTables } from "../check-uat-scale-baseline.mjs";
import YAML from "yaml";

test("parseArgs：合法与非法", () => {
  assert.deepEqual(parseArgs([]), { dryRun: false, force: false, skipRestart: false });
  assert.equal(parseArgs(["--force"]).force, true);
  assert.ok(parseArgs(["--bogus"]).error);
});

test("planTarget3mInfra：补齐连接／Schema／表", () => {
  const plan = planTarget3mInfra({
    existingConnections: ["demo-mysql"],
    existingSchemaKeys: ["demo-mysql/dataforai"],
    existingMysqlTables: 1200,
  });
  assert.ok(plan.connectionsToAdd.includes(T3M_SEED.primaryConnId));
  assert.ok(plan.connectionsToAdd.length >= 11);
  assert.ok(plan.schemasToCreate.length >= 39);
  assert.equal(plan.tablesNeeded, 2000);
  assert.equal(plan.enabledList.length, 3200);
  assert.equal(plan.enabledList[0], `uat_scale_mysql.${tableName(1)}`);
});

test("wide／catalog_bound／small Role YAML 可解析且计数达标", () => {
  const wide = YAML.parse(`roles:\n${buildWideRoleYaml()}`).roles[T3M_SEED.wideRoleId];
  assert.equal(countRoleExplicitTables(wide), T3M_SEED.wideRoleTables);
  assert.equal(countScopedRlsTables({ roles: { [T3M_SEED.wideRoleId]: wide } }), T3M_SEED.rlsOnWide);

  const cb = YAML.parse(`roles:\n${buildCatalogBoundRoleYaml()}`).roles[T3M_SEED.catalogBoundRoleId];
  assert.equal(cb.allow.source_scope, "catalog_bound");

  const small = YAML.parse(`roles:\n${buildSmallRoleYaml()}`).roles[T3M_SEED.smallRoleId];
  assert.equal(countRoleExplicitTables(small), 20);
});

test("upsertTarget3mRoles：幂等替换特殊 Role", () => {
  const base = `roles:\n  demo_readonly:\n    allow:\n      connections:\n        - demo-mysql\nusers:\n  - id: x\n`;
  const once = upsertTarget3mRoles(base);
  assert.match(once, /uat_role_wide_3k:/);
  assert.match(once, /uat_role_catalog_bound:/);
  assert.match(once, /uat_role_small:/);
  assert.match(once, /demo_readonly:/);
  const twice = upsertTarget3mRoles(once);
  assert.equal((twice.match(/uat_role_wide_3k:/g) || []).length, 1);
});

test("规模连接和别名沿用隔离 demo 的 MySQL 凭据及传输设置", () => {
  const fixtureConnection = {
    driver: "mysql",
    host: "isolated-db",
    port: 7340,
    username: "isolated-user",
    password: "fixture-only",
    ssl: { rejectUnauthorized: true },
    database: "fixture",
    schemas: ["fixture"],
    enabled_tables: ["fixture.keep"],
  };
  const existingAlias = `${T3M_SEED.connPrefix}01`;
  const newAlias = `${T3M_SEED.connPrefix}02`;
  const raw = YAML.stringify({ connections: {
    "demo-mysql": fixtureConnection,
    [existingAlias]: { driver: "mysql", host: "legacy-db", enabled_tables: ["uat_scale_mysql.t_00005"] },
  } });
  const enabled = ["uat_scale_mysql.t_00002"];
  const merged = mergePrimaryConnection(raw, enabled, T3M_SEED, [newAlias]);
  const { connections } = YAML.parse(merged);
  assert.deepEqual(connections["demo-mysql"], fixtureConnection);
  for (const id of [T3M_SEED.primaryConnId, existingAlias, newAlias]) {
    const connection = connections[id];
    for (const key of ["driver", "host", "port", "username", "password", "ssl"]) {
      assert.deepEqual(connection[key], fixtureConnection[key]);
    }
    assert.equal(connection.database, T3M_SEED.mysqlDb);
    assert.deepEqual(connection.schemas, [T3M_SEED.mysqlDb]);
  }
  assert.deepEqual(connections[T3M_SEED.primaryConnId].enabled_tables, enabled);
  assert.deepEqual(connections[existingAlias].enabled_tables, ["uat_scale_mysql.t_00005"]);
  assert.deepEqual(connections[newAlias].enabled_tables, ["uat_scale_mysql.t_00001"]);
  assert.deepEqual(YAML.parse(mergePrimaryConnection(merged, enabled, T3M_SEED, [newAlias])), { connections });
  assert.throws(() => mergePrimaryConnection('connections: { demo-mysql: { driver: hive } }', enabled), /MySQL/);
});
