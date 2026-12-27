#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { calibrated, queryOnly, verifyReadOnlyPair } from "../lib/p154-readonly.mjs";
import {
  BUSINESS_ROLE_YAML,
  EXTRA_ROLE_YAML,
  IDENTITIES,
  TOKEN_ENV,
  buildCompatAccessYaml,
  extractFixtureRolesYaml,
  genUserYaml,
  stripCompatRoleBlocks,
  stripCompatUsers,
  tokenHash,
  tokenPlain,
  writeTokenFile
} from "../seed-scale-compat-identities.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PROFILE_PATH = path.join(REPO_ROOT, "scripts/e2e/contracts/mcp-compat-config-profile.yaml");
const TEMPLATE_PATH = path.join(REPO_ROOT, "examples/docker-demo/project-template/webui/config/access.yaml");
const BANK_PATH = path.join(REPO_ROOT, "scripts/e2e/contracts/mcp-upgrade-journeys.yaml");
const FIXTURE_ROLES_YAML = extractFixtureRolesYaml(readFileSync(PROFILE_PATH, "utf8"));

function parseStrict(text) {
  const doc = YAML.parseDocument(text);
  assert.deepEqual(doc.errors, [], `YAML parse errors: ${doc.errors.map((e) => e.message).join("; ")}`);
  return doc.toJS();
}

function countOf(text, needle) {
  return text.split(needle).length - 1;
}

function oldStackAccessYaml() {
  const oldUser = [
    "  - id: uat_compat_demo_readonly",
    "    name: UAT Compat demo_readonly",
    "    enabled: true",
    "    tokens:",
    "      - hash: sha256:oldlegacyhash",
    "        label: compat1",
    "    role: uat_compat_readonly_mysql"
  ].join("\n");
  return [
    "roles:",
    EXTRA_ROLE_YAML,
    FIXTURE_ROLES_YAML,
    "  demo_readonly:",
    "    allow:",
    "      connections:",
    "        - demo-mysql",
    "users:",
    oldUser,
    "  - id: regular_agent",
    "    role: demo_readonly",
    "defaults: {}",
    ""
  ].join("\n");
}

test("old restricted role, identity and COMPAT_TOKEN_READONLY authorization stay unchanged", () => {
  const originalRole = parseStrict(`roles:\n${EXTRA_ROLE_YAML}`).roles.uat_compat_readonly_mysql;
  assert.deepEqual(originalRole.allow.connections, ["demo-mysql"]);
  assert.deepEqual(originalRole.allow.tableSelectors, [
    {
      connection: "demo-mysql",
      schema: "dataforai",
      names: ["superstore_orders", "superstore_returns", "superstore_people"]
    }
  ]);
  assert.deepEqual(originalRole.allow.tools, [
    "lucy_catalog",
    "connection_list",
    "lucy_query",
    "lucy_begin_question",
    "lucy_continue_question"
  ]);
  assert.ok(!originalRole.allow.tools.includes("lucy_read_source"), "old restricted role must not gain read-definition");
  assert.equal(EXTRA_ROLE_YAML.includes("*"), false);

  const oldIdentity = IDENTITIES.find((item) => item.id === "uat_compat_demo_readonly");
  assert.deepEqual(oldIdentity, {
    id: "uat_compat_demo_readonly",
    role: "uat_compat_readonly_mysql",
    uses: "demo_readonly（只读 demo-mysql；deny_readonly_ops 复用）"
  });
  assert.equal(TOKEN_ENV.get("uat_compat_demo_readonly"), "COMPAT_TOKEN_READONLY");
  assert.equal(tokenPlain("uat_compat_demo_readonly"), "uat-scale-token|uat_compat_demo_readonly|compat1|20261123");
  assert.match(tokenHash("uat_compat_demo_readonly"), /^sha256:[0-9a-f]{64}$/);
});

test("new business role is least-privilege: three superstore tables, readonly tools + lucy_read_source, no wildcard", () => {
  const businessRole = parseStrict(`roles:\n${BUSINESS_ROLE_YAML}`).roles.uat_compat_business_mysql;
  assert.deepEqual(businessRole.allow.connections, ["demo-mysql"]);
  assert.deepEqual(businessRole.allow.tableSelectors, [
    {
      connection: "demo-mysql",
      schema: "dataforai",
      names: ["superstore_orders", "superstore_returns", "superstore_people"]
    }
  ]);
  assert.deepEqual(businessRole.allow.tools, [
    "lucy_catalog",
    "connection_list",
    "lucy_query",
    "lucy_begin_question",
    "lucy_continue_question",
    "lucy_read_source"
  ]);
  assert.equal(BUSINESS_ROLE_YAML.includes("*"), false);
  assert.equal(BUSINESS_ROLE_YAML.includes("lucy_admin"), false);

  const businessIdentity = IDENTITIES.find((item) => item.id === "uat_compat_business");
  assert.ok(businessIdentity);
  assert.equal(businessIdentity.role, "uat_compat_business_mysql");
  assert.equal(TOKEN_ENV.get("uat_compat_business"), "COMPAT_TOKEN_BUSINESS");
  assert.notEqual(tokenPlain("uat_compat_business"), tokenPlain("uat_compat_demo_readonly"));
});

test("re-seeding an old-version stack is idempotent and preserves old restricted role exactly", () => {
  const original = oldStackAccessYaml();
  const merged = buildCompatAccessYaml(original, FIXTURE_ROLES_YAML);
  const parsed = parseStrict(merged);

  const expectedOldRole = parseStrict(`roles:\n${EXTRA_ROLE_YAML}`).roles.uat_compat_readonly_mysql;
  assert.deepEqual(parsed.roles.uat_compat_readonly_mysql, expectedOldRole);
  assert.deepEqual(parsed.roles.demo_readonly, { allow: { connections: ["demo-mysql"] } });
  assert.equal(parsed.roles.uat_compat_business_mysql.allow.connections[0], "demo-mysql");

  assert.equal(countOf(merged, "  uat_compat_readonly_mysql:\n"), 1);
  assert.equal(countOf(merged, "  uat_compat_business_mysql:\n"), 1);
  assert.equal(countOf(merged, "  compat_fixture_no_lucy_query:\n"), 1);
  assert.equal(countOf(merged, "  - id: uat_compat_demo_readonly\n"), 1);
  assert.equal(countOf(merged, "  - id: uat_compat_business\n"), 1);
  assert.equal(countOf(merged, "  - id: regular_agent\n"), 1);

  const compatUsers = parsed.users.filter((user) => String(user.id).startsWith("uat_compat_"));
  assert.equal(compatUsers.length, IDENTITIES.length);
  assert.equal(
    Object.keys(parsed.roles).filter((name) => name === "uat_compat_readonly_mysql").length,
    1,
    "old restricted role is defined exactly once"
  );
  assert.equal(
    parsed.users.filter((user) => user.role === "uat_compat_readonly_mysql").length,
    1,
    "only the original restricted identity references the old role"
  );
  assert.equal(
    parsed.users.filter((user) => user.role === "uat_compat_business_mysql").length,
    1,
    "only the business identity references the business role"
  );
  const readonlyUser = compatUsers.find((user) => user.id === "uat_compat_demo_readonly");
  assert.equal(readonlyUser.role, "uat_compat_readonly_mysql");
  assert.equal(readonlyUser.tokens[0].hash, tokenHash("uat_compat_demo_readonly"));
  const businessUser = compatUsers.find((user) => user.id === "uat_compat_business");
  assert.equal(businessUser.role, "uat_compat_business_mysql");
  assert.equal(businessUser.tokens[0].hash, tokenHash("uat_compat_business"));
  assert.equal(parsed.users.find((user) => user.id === "regular_agent").role, "demo_readonly");

  // idempotent: re-running on the result yields byte-identical YAML
  const again = buildCompatAccessYaml(merged, FIXTURE_ROLES_YAML);
  assert.equal(again, merged);
});

test("re-seeding an already-new stack and a duplicated legacy stack has no duplicate YAML", () => {
  const merged = buildCompatAccessYaml(oldStackAccessYaml(), FIXTURE_ROLES_YAML);
  const again = buildCompatAccessYaml(merged, FIXTURE_ROLES_YAML);
  parseStrict(again);
  assert.equal(countOf(again, "  uat_compat_business_mysql:\n"), 1);
  assert.equal(countOf(again, "  uat_compat_readonly_mysql:\n"), 1);
  assert.equal(countOf(again, "  compat_fixture_frozen_w0_only:\n"), 1);

  // simulate an older buggy seed that inserted the same role block twice
  const duplicateRole = merged.replace(
    /^(roles:\s*\n)/m,
    `$1${EXTRA_ROLE_YAML}\n`
  );
  const deduped = buildCompatAccessYaml(duplicateRole, FIXTURE_ROLES_YAML);
  parseStrict(deduped);
  assert.equal(countOf(deduped, "  uat_compat_readonly_mysql:\n"), 1);
  assert.equal(countOf(deduped, "  uat_compat_business_mysql:\n"), 1);
});

test("access.yaml never carries plaintext tokens; token file stays 0600", () => {
  const merged = buildCompatAccessYaml(oldStackAccessYaml(), FIXTURE_ROLES_YAML);
  for (const id of ["uat_compat_demo_readonly", "uat_compat_business"]) {
    assert.equal(merged.includes(tokenPlain(id)), false, `plaintext token for ${id} must not reach access.yaml`);
  }
  assert.ok(merged.includes(tokenHash("uat_compat_business")));
  assert.ok(merged.includes(tokenHash("uat_compat_demo_readonly")));
  assert.equal(genUserYaml(IDENTITIES.find((item) => item.id === "uat_compat_business")).includes(tokenPlain("uat_compat_business")), false);

  const tmp = mkdtempSync(path.join(tmpdir(), "seed-compat-test-"));
  const tokenFile = path.join(tmp, "tokens.json");
  const tokens = writeTokenFile(tokenFile);
  assert.equal(tokens.COMPAT_TOKEN_BUSINESS, tokenPlain("uat_compat_business"));
  assert.equal(tokens.COMPAT_TOKEN_READONLY, tokenPlain("uat_compat_demo_readonly"));
  assert.equal(Object.keys(tokens).length, TOKEN_ENV.size);
  const parsed = JSON.parse(readFileSync(tokenFile, "utf8"));
  assert.equal(parsed.COMPAT_TOKEN_BUSINESS, tokenPlain("uat_compat_business"));
  assert.equal(parsed.COMPAT_TOKEN_READONLY, tokenPlain("uat_compat_demo_readonly"));
  assert.equal(statSync(tokenFile).mode & 0o777, 0o600);
});

test("stripCompatRoleBlocks strips exact managed blocks and keeps unknown roles, comments and neighbors intact", () => {
  const text = [
    "roles:",
    "  # keep this comment",
    EXTRA_ROLE_YAML,
    "  uat_compat_unrelated_team:",
    "    allow:",
    "      connections: [demo-mysql]",
    "  other_role: {allow: {connections: [demo-mysql]}}",
    "  # keep another comment",
    BUSINESS_ROLE_YAML,
    FIXTURE_ROLES_YAML,
    "  compat_fixture_unrelated_custom:",
    "    allow: {}",
    "  demo_readonly:",
    "    allow: {}",
    "users:",
    "  uat_compat_keep_field:",
    "    allow: {}",
    "defaults: {}"
  ].join("\n");
  const stripped = stripCompatRoleBlocks(text, FIXTURE_ROLES_YAML);
  assert.equal(stripped.includes("uat_compat_readonly_mysql"), false);
  assert.equal(stripped.includes("uat_compat_business_mysql"), false);
  assert.equal(stripped.includes("compat_fixture_no_lucy_query"), false);
  assert.equal(stripped.includes("# O1 FROZEN"), false);
  assert.ok(stripped.includes("  uat_compat_unrelated_team:\n    allow:\n      connections: [demo-mysql]"));
  assert.ok(stripped.includes("  other_role: {allow: {connections: [demo-mysql]}}"));
  assert.ok(stripped.includes("  # keep this comment"));
  assert.ok(stripped.includes("  # keep another comment"));
  assert.ok(stripped.includes("  compat_fixture_unrelated_custom:\n    allow: {}"));
  assert.ok(stripped.includes("  demo_readonly:\n    allow: {}"));
  assert.ok(stripped.includes("users:\n  uat_compat_keep_field:\n    allow: {}"));
});

test("stripCompatUsers removes old compat users without touching non-compat users", () => {
  const text = [
    "users:",
    "  - id: uat_compat_old_user",
    "    role: uat_compat_readonly_mysql",
    "  - id: keep_me",
    "    role: demo_readonly",
    "defaults: {}"
  ].join("\n");
  const stripped = stripCompatUsers(text);
  assert.equal(stripped.includes("uat_compat_old_user"), false);
  assert.ok(stripped.includes("  - id: keep_me\n    role: demo_readonly"));
});

test("REQ-0174 pair keeps demo_readonly/query-only scopes and stays independent from business identity", async () => {
  const project = "lucy-ops-accept-mip-test";
  const pairEnv = {
    UAT_COMPAT_P154_READONLY: "1",
    MIP_STACK_PROJECT: project,
    COMPOSE_PROJECT_NAME: project,
    UAT_LUCY_CONTAINER: `${project}-lucy-1`,
    UAT_COMPAT_TOKEN_FILE: "/private/fixture/tokens.json",
    UAT_COMPAT_P154_LITE: "1"
  };
  const saved = new Map(Object.keys(pairEnv).map((key) => [key, process.env[key]]));
  let pairModule;
  try {
    Object.assign(process.env, pairEnv);
    const pairUrl = new URL("../seed-scale-compat-identities.mjs", import.meta.url);
    pairUrl.searchParams.set("pair", "1");
    pairModule = await import(pairUrl.href);
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  assert.deepEqual(pairModule.IDENTITIES.find(({ id }) => id === calibrated), {
    id: calibrated,
    role: "demo_readonly",
    uses: "P1-54 demo_readonly"
  });
  assert.deepEqual(pairModule.IDENTITIES.find(({ id }) => id === queryOnly), {
    id: "uat_compat_demo_readonly",
    role: "uat_compat_readonly_mysql",
    uses: "demo_readonly（只读 demo-mysql；deny_readonly_ops 复用）"
  });
  const businessIdentity = pairModule.IDENTITIES.find(({ id }) => id === "uat_compat_business");
  assert.equal(businessIdentity.role, "uat_compat_business_mysql");

  assert.equal(pairModule.TOKEN_ENV.get(queryOnly), "COMPAT_TOKEN_QUERY_ONLY");
  assert.equal(pairModule.TOKEN_ENV.get(calibrated), "COMPAT_TOKEN_READONLY");
  assert.equal(pairModule.TOKEN_ENV.get("uat_compat_business"), "COMPAT_TOKEN_BUSINESS");

  const pairTokens = [queryOnly, calibrated, "uat_compat_business"].map((id) => pairModule.tokenPlain(id));
  assert.equal(new Set(pairTokens).size, 3, "pair and business credentials must stay distinct");
  assert.match(pairTokens[0], /^[0-9a-f]{64}$/);
  assert.match(pairTokens[1], /^[0-9a-f]{64}$/);
  assert.equal(pairTokens[2], tokenPlain("uat_compat_business"));
  assert.notEqual(pairTokens[0], tokenPlain(queryOnly));
  assert.notEqual(pairTokens[1], tokenPlain(calibrated));

  const original = readFileSync(TEMPLATE_PATH, "utf8");
  const finalYaml = pairModule.buildCompatAccessYaml(original, FIXTURE_ROLES_YAML);
  const parsed = parseStrict(finalYaml);
  const template = YAML.parse(original);
  const profile = YAML.parse(readFileSync(PROFILE_PATH, "utf8"));
  const bank = YAML.parse(readFileSync(BANK_PATH, "utf8"));
  assert.match(verifyReadOnlyPair(parsed, template, profile, bank), /^sha256:[0-9a-f]{64}$/);
  assert.equal(countOf(finalYaml, `  - id: ${calibrated}\n`), 1);
  assert.equal(countOf(finalYaml, "  - id: uat_compat_demo_readonly\n"), 1);
  assert.equal(countOf(finalYaml, "  - id: uat_compat_business\n"), 1);
  assert.equal(parsed.roles.uat_compat_readonly_mysql.allow.tools.includes("lucy_read_source"), false);
  assert.equal(parsed.roles.uat_compat_business_mysql.allow.tools.includes("lucy_read_source"), true);
  assert.equal(pairModule.buildCompatAccessYaml(finalYaml, FIXTURE_ROLES_YAML), finalYaml);
});
