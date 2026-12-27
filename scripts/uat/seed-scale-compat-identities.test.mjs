import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { mergeCompatFixtureRoles } from "./seed-scale-compat-identities.mjs";

const profileYaml = readFileSync(new URL("../e2e/contracts/mcp-compat-config-profile.yaml", import.meta.url), "utf8");
const { fixtureRoles } = parse(profileYaml);
const source = [
  "# unrelated comment", "roles:", "  existing:", "    allow: {connections: [internal]}",
  "users:", "  - id: untouched", "    role: existing", "defaults: {}", ""
].join("\n");
const scoped = "compat_fixture_row_policy_unproven_gate";

test("promote the version to the role without changing any allow grant or unrelated data", () => {
  const merged = mergeCompatFixtureRoles(source, profileYaml);
  const access = parse(merged);
  assert.equal(access.roles[scoped].permission_model_version, 2);
  for (const [id, fixture] of Object.entries(fixtureRoles)) {
    const { permission_model_version, ...allow } = fixture.allow;
    assert.deepEqual(access.roles[id].allow, allow);
    assert.equal(access.roles[id].permission_model_version, permission_model_version);
  }
  assert.deepEqual(access.roles[scoped].allow.tableSelectors[0].row_policy.predicates[0].values, ["East", "Southwest"]);
  assert.ok(access.roles.uat_compat_readonly_mysql.allow.tools.includes("lucy_query"));
  assert.ok(merged.startsWith("# unrelated comment\nroles:\n"));
  assert.ok(merged.endsWith(source.slice(source.indexOf("  existing:"))));
  assert.equal(mergeCompatFixtureRoles(merged, profileYaml), merged);
});

test("replace one or more exact pre-fix blocks, even when duplicate keys preclude parsing", () => {
  const clean = mergeCompatFixtureRoles(source, profileYaml);
  const auxiliary = clean.slice(clean.indexOf("  uat_compat_readonly_mysql:"), clean.indexOf("  compat_fixture_"));
  const legacy = auxiliary + profileYaml.split(/^fixtureRoles:\s*$/m)[1].split(/^\S/m)[0].trimEnd() + "\n";
  const input = source.replace("roles:\n", "roles:\n" + legacy);
  assert.equal(parse(input).roles[scoped].allow.permission_model_version, 2);
  assert.equal(parse(input).roles[scoped].permission_model_version, undefined);
  assert.equal(mergeCompatFixtureRoles(input, profileYaml), clean);
  assert.equal(mergeCompatFixtureRoles(input.replace("roles:\n", "roles:\n" + legacy), profileYaml), clean);
});

test("scope-only inference mirrors the profile role rules and preserves explicit versions", () => {
  const profile = [
    "fixtureRoles:", "  scoped:", "    allow: {tableSelectors: [{row_access: scoped}]}",
    "  object:", "    allow: {tableSelectors: [{row_access: {kind: scoped}}]}",
    "  policy:", "    allow: {tableSelectors: [{row_policy: {predicates: []}}]}",
    "  explicit:", "    allow: {permission_model_version: 1, tableSelectors: [{row_access: all}]}",
    "  unscoped:", "    allow: {tableSelectors: [{row_access: all}]}", ""
  ].join("\n");
  const { roles } = parse(mergeCompatFixtureRoles(source, profile));
  for (const id of ["scoped", "object", "policy"]) assert.equal(roles[id].permission_model_version, 2);
  assert.equal(roles.explicit.permission_model_version, 1);
  assert.equal(roles.unscoped.permission_model_version, undefined);
  assert.throws(() => mergeCompatFixtureRoles("users: []\n", profile), /roles/);
});
