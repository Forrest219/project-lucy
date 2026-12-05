#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import YAML from "yaml";
import {
  RWD_SEED,
  allRwdFixtureFiles,
  buildCorruptYaml,
  buildJoinedOverlayYaml,
  buildPlainOverlayYaml,
  buildRwdAgentRolesYaml,
  buildRwdAgentUsersYaml,
  buildSharedManifestYaml,
  buildSingleTableManifestYaml,
  fixtureConnectionIds,
  fixtureConnectionEntry,
  mergeFixtureConnections,
  parseArgs,
  plainOverlayName,
  planRwdCatalogFixtures,
  planRwdPublishFixtures,
  pubOverlayName,
  rewriteEnabledTier,
  rwdEnabledTierList,
  upsertRwdAccessEntries,
} from "../seed-rwd0173-fixtures.mjs";

test("parseArgs：合法与非法", () => {
  assert.deepEqual(parseArgs([]), { dryRun: true, dir: null, apply: false, enabledTier: null, skipRestart: false });
  assert.equal(parseArgs(["--apply"]).apply, true);
  assert.equal(parseArgs(["--dir", "x"]).dir, "x");
  assert.equal(parseArgs(["--enabled-tier", "1500"]).enabledTier, 1500);
  assert.ok(parseArgs(["--enabled-tier", "999"]).error);
  assert.ok(parseArgs(["--bogus"]).error);
});

test("目录夹具：200 无显式 Schema Overlay＋对照齐全", () => {
  const files = planRwdCatalogFixtures();
  const overlays = files.filter((file) => file.conn === RWD_SEED.dirConnA && !file.relative.startsWith("_schema/"));
  const plainOverlays = overlays.filter((file) => file.relative.startsWith("rwd_plain_"));
  assert.equal(plainOverlays.length, RWD_SEED.plainOverlayCount);
  assert.equal(plainOverlays[0].relative, `${plainOverlayName(0)}.yaml`);
  assert.equal(plainOverlays[199].relative, `${plainOverlayName(199)}.yaml`);

  const schemaKeys = files.filter((file) => file.conn === RWD_SEED.dirConnA && file.relative.startsWith("_schema/"));
  assert.ok(schemaKeys.length >= RWD_SEED.schemaKeysPerConn);

  const relatives = new Set(files.map((file) => `${file.conn}/${file.relative}`));
  assert.ok(relatives.has(`${RWD_SEED.dirConnA}/_schema/rwd_explicit.yaml`), "显式 Schema 对照");
  assert.ok(relatives.has(`${RWD_SEED.dirConnA}/_schema/rwd_dup_x.yaml`), "同连接跨 Schema 同名 x");
  assert.ok(relatives.has(`${RWD_SEED.dirConnA}/_schema/rwd_dup_y.yaml`), "同连接跨 Schema 同名 y");
  assert.ok(relatives.has(`${RWD_SEED.dirConnA}/rwd_shared_name.yaml`), "跨连接同名 a");
  assert.ok(relatives.has(`${RWD_SEED.dirConnB}/rwd_shared_name.yaml`), "跨连接同名 b");
  assert.ok(!relatives.has(`${RWD_SEED.dirConnA}/rwd_missing_src.yaml`), "缺少对照不写 overlay");
  assert.ok(relatives.has(`${RWD_SEED.dirConnA}/rwd_corrupt.yaml`), "损坏对照");
});

test("语义发布夹具：200 表共用一个 Manifest＋链环共享冲突损坏", () => {
  const files = planRwdPublishFixtures();
  const main = files.find((file) => file.relative === "_schema/rwd_main.yaml");
  assert.ok(main, "共享 Manifest 存在");
  const parsed = YAML.parse(main.content);
  assert.equal(Object.keys(parsed.tables).length, RWD_SEED.pubSharedManifestTables);
  assert.equal(Object.keys(parsed.tables)[0], pubOverlayName(0));

  const relatives = new Set(files.map((file) => file.relative));
  for (const name of ["rwd_chain_a.yaml", "rwd_chain_b.yaml", "rwd_chain_c.yaml", "rwd_ring_a.yaml", "rwd_ring_b.yaml"]) {
    assert.ok(relatives.has(name), name);
  }
  assert.ok(relatives.has("_schema/rwd_conflict_x.yaml"), "共享 Overlay x");
  assert.ok(relatives.has("_schema/rwd_conflict_y.yaml"), "共享 Overlay y");
  assert.ok(relatives.has("rwd_pub_corrupt.yaml"), "损坏文件");
});

test("生成的 YAML 均可解析", () => {
  for (const file of allRwdFixtureFiles()) {
    if (file.content === buildCorruptYaml()) continue;
    const parsed = YAML.parse(file.content);
    assert.ok(parsed && typeof parsed === "object", file.relative);
  }
});

test("损坏对照为非法 YAML", () => {
  assert.throws(() => YAML.parse(buildCorruptYaml()));
});

test("链依赖跨 Schema 指向主 Manifest 表", () => {
  const chainC = buildJoinedOverlayYaml("rwd_chain_c", ["rwd_chain_b", pubOverlayName(0)]);
  assert.match(chainC, /to: rwd_chain_b/);
  assert.match(chainC, new RegExp(`to: ${pubOverlayName(0)}`));
});

test("环依赖双向闭合", () => {
  const ringA = buildJoinedOverlayYaml("rwd_ring_a", ["rwd_ring_b"]);
  const ringB = buildJoinedOverlayYaml("rwd_ring_b", ["rwd_ring_a"]);
  assert.match(ringA, /to: rwd_ring_b/);
  assert.match(ringB, /to: rwd_ring_a/);
});

test("单表 Manifest 指向夹具物理表段", () => {
  const manifest = YAML.parse(buildSingleTableManifestYaml("rwd_schema_table_000", "t_00401"));
  assert.equal(manifest.tables.rwd_schema_table_000.table, `${RWD_SEED.physicalDb}.t_00401`);
});

test("启用表两档：1,500／3,000／full 边界", () => {
  const tier1500 = rwdEnabledTierList(1500);
  assert.equal(tier1500.length, 1500);
  assert.equal(tier1500[0], `${RWD_SEED.physicalDb}.t_00001`);
  assert.equal(tier1500[1499], `${RWD_SEED.physicalDb}.t_01500`);

  const tier3000 = rwdEnabledTierList(3000);
  assert.equal(tier3000.length, 3000);
  assert.equal(tier3000[2999], `${RWD_SEED.physicalDb}.t_03000`);

  const full = rwdEnabledTierList(RWD_SEED.enabledTierFull);
  assert.equal(full.length, RWD_SEED.enabledTierFull);
});

test("两个 Agent 角色互斥且引用夹具连接", () => {
  const roles = buildRwdAgentRolesYaml();
  assert.match(roles, new RegExp(`^  ${RWD_SEED.roleA}:`, "m"));
  assert.match(roles, new RegExp(`^  ${RWD_SEED.roleB}:`, "m"));
  assert.match(roles, new RegExp(`- ${RWD_SEED.dirConnA}`, "m"));
  assert.match(roles, new RegExp(`- ${RWD_SEED.dirConnB}`, "m"));
  const parsed = YAML.parse(`roles:\n${roles}`);
  assert.ok(parsed.roles[RWD_SEED.roleA].allow.tableSelectors[0].names.includes("rwd_shared_name"));
  assert.ok(parsed.roles[RWD_SEED.roleB].allow.tableSelectors[0].names.includes("rwd_shared_name"));
});

test("Agent 用户块绑定角色并带确定性 token", () => {
  const users = buildRwdAgentUsersYaml();
  assert.match(users, new RegExp(`id: ${RWD_SEED.agentA}`));
  assert.match(users, new RegExp(`role: ${RWD_SEED.roleA}`));
  assert.match(users, /hash: sha256:[0-9a-f]{64}/);
});

test("upsertRwdAccessEntries：幂等合入", () => {
  const base = "roles:\n  demo_readonly:\n    allow:\n      connections:\n        - demo-mysql\nusers:\n  - id: demo_agent\n    role: demo_readonly\n";
  const once = upsertRwdAccessEntries(base);
  assert.match(once, new RegExp(RWD_SEED.roleA));
  assert.match(once, new RegExp(RWD_SEED.roleB));
  assert.match(once, new RegExp(RWD_SEED.agentA));
  assert.match(once, new RegExp(RWD_SEED.agentB));
  assert.match(once, /demo_readonly:/);
  assert.match(once, /demo_agent/);
  const twice = upsertRwdAccessEntries(once);
  assert.equal((twice.match(new RegExp(`  ${RWD_SEED.roleA}:`, "g")) || []).length, 1);
  assert.equal((twice.match(new RegExp(`- id: ${RWD_SEED.agentA}`, "g")) || []).length, 1);
});

test("夹具连接合入：幂等且复制传输配置", () => {
  const base = {
    driver: "mysql",
    host: "isolated-db",
    port: 7340,
    username: "lucy",
    password: "fixture-only",
    database: RWD_SEED.physicalDb,
    schemas: [RWD_SEED.physicalDb],
    enabled_tables: [`${RWD_SEED.physicalDb}.t_00001`],
  };
  const raw = YAML.stringify({ connections: { uat_t3m_scale: base, "demo-mysql": { driver: "mysql" } } });
  const once = mergeFixtureConnections(raw, base);
  const parsedOnce = YAML.parse(once);
  assert.equal(fixtureConnectionIds().every((id) => id in parsedOnce.connections), true);
  assert.equal(parsedOnce.connections[RWD_SEED.dirConnA].host, "isolated-db");
  assert.ok(parsedOnce.connections[RWD_SEED.dirConnA].enabled_tables.includes("rwd_shared_name"));
  assert.ok(parsedOnce.connections[RWD_SEED.pubConn].enabled_tables.includes(pubOverlayName(0)));
  assert.ok("demo-mysql" in parsedOnce.connections);
  const twice = YAML.parse(mergeFixtureConnections(once, base));
  assert.deepEqual(Object.keys(twice.connections).sort(), Object.keys(parsedOnce.connections).sort());
});

test("夹具连接条目替换启表面保留传输", () => {
  const entry = fixtureConnectionEntry(
    { driver: "mysql", host: "h", port: 1, enabled_tables: ["old"] },
    ["a", "b"],
    RWD_SEED.physicalDb,
  );
  assert.equal(entry.host, "h");
  assert.deepEqual(entry.enabled_tables, ["a", "b"]);
  assert.deepEqual(entry.schemas, [RWD_SEED.physicalDb]);
});

test("启用表档位切换改写主连接", () => {
  const raw = YAML.stringify({
    connections: {
      uat_t3m_scale: { driver: "mysql", enabled_tables: ["x"] },
      "demo-mysql": { driver: "mysql" },
    },
  });
  const switched = YAML.parse(rewriteEnabledTier(raw, 1500));
  assert.equal(switched.connections.uat_t3m_scale.enabled_tables.length, 1500);
  assert.equal(switched.connections["demo-mysql"].driver, "mysql");
  assert.throws(() => rewriteEnabledTier(YAML.stringify({ connections: {} }), 1500));
});
