import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";
import { EXTRA_ROLE_YAML, calibrated, queryOnly, checkCalibrationStack, verifyReadOnlyPair } from "../lib/p154-readonly.mjs";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const template = parse(read("../../../examples/docker-demo/project-template/webui/config/access.yaml"));
const profile = parse(read("../../e2e/contracts/mcp-compat-config-profile.yaml"));
const bank = parse(read("../../e2e/contracts/mcp-upgrade-journeys.yaml"));
const project = "lucy-ops-accept-mip-test";
const env = { MIP_STACK_PROJECT: project, COMPOSE_PROJECT_NAME: project, UAT_LUCY_CONTAINER: project + "-lucy-1",
  UAT_COMPAT_TOKEN_FILE: "/private/fixture", UAT_COMPAT_P154_LITE: "1" };

test("calibration is restricted to the selected isolated PR stack", () => {
  checkCalibrationStack(env);
  for (const key of Object.keys(env)) assert.throws(() => checkCalibrationStack({ ...env, [key]: "" }));
  assert.throws(() => checkCalibrationStack({ ...env, UAT_LUCY_CONTAINER: "compose-lucy-1" }));
});

test("formal pressure fixtures use the same pair only on the isolated MIP stack", () => {
  const formal = (project) => ({
    MIP_STACK_PROJECT: project, COMPOSE_PROJECT_NAME: project, UAT_LUCY_CONTAINER: project + "-lucy-1",
    UAT_COMPAT_TOKEN_FILE: "/private/fixture", UAT_COMPAT_P154_READONLY: "1", UAT_MIP_PRESSURE_FIXTURES: "1"
  });
  const valid = formal("lucy-mip-formal099");
  checkCalibrationStack(valid);
  checkCalibrationStack(formal("lucy-mip-uat"));
  for (const key of Object.keys(valid)) assert.throws(() => checkCalibrationStack({ ...valid, [key]: "" }));
  for (const other of ["compose", "lucy-prod", "lucy-mip-uat-other", project]) {
    assert.throws(() => checkCalibrationStack(formal(other)));
  }
  assert.throws(() => checkCalibrationStack({ ...valid, UAT_COMPAT_P154_LITE: "1" }));
  assert.throws(() => checkCalibrationStack({ ...env, UAT_MIP_PRESSURE_FIXTURES: "1" }));
  assert.throws(() => checkCalibrationStack({ ...valid, UAT_LUCY_CONTAINER: "lucy-mip-uat-lucy-1" }));
});

function pair() {
  const config = structuredClone(template);
  Object.assign(config.roles, parse(EXTRA_ROLE_YAML));
  for (const [id,role] of [[calibrated, "demo_readonly"], [queryOnly, "uat_compat_readonly_mysql"]]) {
    config.users.push({ id, role, enabled: true, tokens: [{ hash: id }] });
  }
  return config;
}

test("original role and calibrated role produce a stable independent scope fingerprint", () => {
  const check = config => verifyReadOnlyPair(config, template, profile, bank);
  const a = check(pair());
  assert.match(a, /^sha256:[0-9a-f]{64}$/);
  const b = pair();
  b.users.at(-1).tokens[0].hash = "rotated";
  assert.equal(check(b), a);
  assert.throws(() => verifyReadOnlyPair(b, template, {...profile, version: 99}, bank));
});

test("only the exact Docker skill alias patch is accepted and hashed", () => {
  const c = pair();
  const original = verifyReadOnlyPair(c, template, profile, bank);
  const tools = c.roles.demo_readonly.allow.tools;
  tools.unshift("lucy_skill_search", "lucy_skill_read");
  assert.notEqual(verifyReadOnlyPair(c, template, profile, bank), original);
  tools.shift();
  assert.throws(() => verifyReadOnlyPair(c, template, profile, bank));
  tools.unshift("lucy_query");
  assert.throws(() => verifyReadOnlyPair(c, template, profile, bank));
});

for (const [name, mutate] of Object.entries({
  "wider connection": c => c.roles.demo_readonly.allow.connections.push("lucy-ops"),
  "extra source": c => c.roles.uat_compat_readonly_mysql.allow.tableSelectors[0].names.push("extra"),
  "negative granted schema": c => c.roles.uat_compat_readonly_mysql.allow.tools.push("data_schema_get"),
  "mixed binding": c => c.users.at(-1).role = "demo_readonly",
  "duplicate credential": c => c.users.at(-1).tokens = c.users.at(-2).tokens,
  "extra direct grant": c => c.users.at(-2).allow = {},
  "duplicate identity": c => c.users.push(c.users.at(-2)),
  "disabled": c => c.users.at(-2).enabled = false
})) test("rejects " + name, () => {
  const c = pair();
  mutate(c);
  assert.throws(() => verifyReadOnlyPair(c, template, profile, bank));
});
