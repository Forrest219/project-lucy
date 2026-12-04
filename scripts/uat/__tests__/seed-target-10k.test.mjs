#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import YAML from "yaml";
import {
  buildWide5kRoleYaml,
  parseArgs,
  planTarget10kInfra,
  T10K_SEED,
  upsertTarget10kRoles,
  upsertTarget10kWideRole,
} from "../seed-target-10k.mjs";
import { tableName } from "../seed-target-3m.mjs";
import { countRoleExplicitTables, TARGET_10K } from "../check-uat-scale-baseline.mjs";

test("parseArgs：合法与非法", () => {
  assert.deepEqual(parseArgs([]), { dryRun: false, force: false, skipRestart: false });
  assert.equal(parseArgs(["--force"]).force, true);
  assert.ok(parseArgs(["--bogus"]).error);
});

test("planTarget10kInfra：优先 XL 时主库只需启用下限", () => {
  const plan = planTarget10kInfra({
    existingConnections: ["demo-mysql"],
    existingSchemaKeys: ["demo-mysql/dataforai"],
    existingMysqlTables: 3200,
    existingXlTables: 0,
    preferXl: true,
  });
  assert.equal(plan.xlTarget, T10K_SEED.mysqlXlTables);
  assert.ok(plan.xlNeeded > 0);
  assert.ok(plan.enabledList.length >= TARGET_10K.minEnabledTables);
  assert.equal(plan.enabledList[0], `uat_scale_mysql.${tableName(1)}`);
});

test("planTarget10kInfra：无 XL 时扩主库至发现下限", () => {
  const plan = planTarget10kInfra({
    existingConnections: ["demo-mysql", "uat_t3m_scale"],
    existingSchemaKeys: Array.from({ length: 40 }, (_, i) => `c/s${i}`),
    existingMysqlTables: 3200,
    existingXlTables: 0,
    preferXl: false,
  });
  assert.equal(plan.xlNeeded, 0);
  assert.ok(plan.targetTables >= TARGET_10K.minDiscoveryTables);
  assert.ok(plan.enabledList.length >= TARGET_10K.minDiscoveryTables);
});

test("wide_5k Role YAML 计数 ≥5000 且不计 prefix", () => {
  const wide = YAML.parse(`roles:\n${buildWide5kRoleYaml()}`).roles[T10K_SEED.wideRoleId];
  assert.equal(countRoleExplicitTables(wide), T10K_SEED.wideRoleTables);
  assert.equal(T10K_SEED.wideRoleId, "uat_role_wide_5k");
});

test("upsertTarget10kRoles：写入 wide_5k，保留 wide_3k／catalog_bound／small", () => {
  const base = `roles:
  demo_readonly:
    allow:
      connections:
        - demo-mysql
  uat_role_wide_3k:
    description: keep-me
    allow:
      connections:
        - uat_t3m_scale
users:
  - id: x
`;
  const once = upsertTarget10kRoles(base);
  assert.match(once, /uat_role_wide_5k:/);
  assert.match(once, /uat_role_wide_3k:/);
  assert.match(once, /uat_role_catalog_bound:/);
  assert.match(once, /uat_role_small:/);
  assert.match(once, /demo_readonly:/);
  const twice = upsertTarget10kWideRole(once);
  assert.equal((twice.match(/uat_role_wide_5k:/g) || []).length, 1);
});
