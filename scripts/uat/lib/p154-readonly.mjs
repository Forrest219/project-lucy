import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { isPressureProject } from "./mip-pressure-fixtures.mjs";
import { parse, stringify } from "yaml";
import { computeConfigProfileFingerprint, mergeFixtureRoles } from "../../e2e/lib/mcp-compat-config-profile.mjs";

export const queryOnly = "uat_compat_demo_readonly";
export const calibrated = "uat_compat_p154_readonly";

/** 本脚本新增的辅助角色（测试基建夹具；不改 compat profile 合同语义）。 */
export const EXTRA_ROLE_YAML = `  uat_compat_readonly_mysql:
    description: UAT MCP-PERF 只读 demo-mysql 角色（基线夹具，勿用于生产）
    allow:
      connections:
        - demo-mysql
      tableSelectors:
        - connection: demo-mysql
          schema: dataforai
          names:
            - superstore_orders
            - superstore_returns
            - superstore_people
      tools:
        - lucy_catalog
        - connection_list
        - lucy_query
        - lucy_begin_question
        - lucy_continue_question`;

export function checkCalibrationStack(env) {
  const project = env.MIP_STACK_PROJECT;
  const lite = env.UAT_COMPAT_P154_LITE === "1";
  const pressure = env.UAT_MIP_PRESSURE_FIXTURES === "1";
  const prStack = lite && !pressure && /^lucy-ops-accept-mip[a-z0-9-]+$/.test(project ?? "");
  const formalStack = !lite && pressure && env.UAT_COMPAT_P154_READONLY === "1" &&
    isPressureProject(project);
  if ((!prStack && !formalStack) ||
      env.COMPOSE_PROJECT_NAME !== project || env.UAT_LUCY_CONTAINER !== project + "-lucy-1" ||
      !env.UAT_COMPAT_TOKEN_FILE) {
    throw new Error("P1-54 requires an explicit isolated PR lite or formal MIP stack");
  }
}

// Never log configuration values, including malformed roles or users.
export function verifyReadOnlyPair(config, template, profile, bank) {
  const scope = {
    connections: ["demo-mysql"],
    tableSelectors: [{ connection: "demo-mysql", schema: "dataforai",
      names: ["superstore_orders", "superstore_returns", "superstore_people"] }]
  };
  const bindings = [
    [calibrated, "demo_readonly", ["data_catalog_list", "data_query_run", "data_schema_get",
      "data_query_explain", "data_session_begin", "data_session_continue",
      "wiki_search", "wiki_get", "skill_get", "skill_search"]],
    [queryOnly, "uat_compat_readonly_mysql", ["lucy_catalog", "connection_list",
      "lucy_query", "lucy_begin_question", "lucy_continue_question"]]
  ];
  const contract = computeConfigProfileFingerprint(profile);
  // docker-entrypoint.sh patch_demo_skill_tools prepends these two legacy
  // names for the same skill_search / skill_get capabilities. Compare the
  // complete shape, and fingerprint the actual list, including both aliases.
  const expected = template.roles.demo_readonly;
  const actual = config.roles.demo_readonly;
  const patched = structuredClone(expected);
  patched.allow.tools.unshift("lucy_skill_search", "lucy_skill_read");
  if (bank.requiredConfigFingerprint !== contract ||
      !isDeepStrictEqual(expected.allow, { ...scope, tools: bindings[0][2] }) ||
      !(isDeepStrictEqual(expected, actual) || isDeepStrictEqual(patched, actual))) {
    throw new Error("P1-54 source profile or demo role drift");
  }
  bindings[0][2] = actual.allow.tools;
  const hashes = new Set();
  for (const [id, name, tools] of bindings) {
    const role = config.roles[name];
    const users = config.users.filter(u => u.id === id);
    const user = users[0];
    if (!role || !isDeepStrictEqual(role, { description: role.description, allow: { ...scope, tools } }) ||
        users.length !== 1 || !user.enabled || user.role !== name ||
        Object.keys(user).some(key => !["id","name","note","enabled","role","tokens"].includes(key)) ||
        user.tokens?.length !== 1 || !user.tokens[0].hash) {
      throw new Error("P1-54 role scope or binding mismatch");
    }
    hashes.add(user.tokens[0].hash);
  }
  if (hashes.size !== 2) throw new Error("P1-54 credentials must differ");
  // Supplemental fingerprint. The question bank and its required profile are immutable.
  return "sha256:" + createHash("sha256").update(JSON.stringify({ contract, scope, bindings })).digest("hex");
}

// The compatibility profile describes the allow-list. Runtime role version lives one level up.
// Only replace the two exact, seed-owned blocks, preserving unrelated roles and comments.
export function installCompatRoles(access, profileYaml) {
  const profile = parse(profileYaml);
  const { roles } = mergeFixtureRoles({}, profile);
  const legacy = profileYaml.split(/^fixtureRoles:\s*$/m)[1].split(/^\S/m)[0].trimEnd();
  const compiled = stringify(roles).trimEnd().replace(/^/gm, "  ");
  const block = body => EXTRA_ROLE_YAML + "\n" + body + "\n";
  const clean = access.replaceAll(block(legacy), "").replaceAll(block(compiled), "");
  if (!/^roles:[ \t]*$/m.test(clean)) throw new Error("missing roles section");
  const updated = clean.replace(/^roles:[ \t]*\n/m, () => "roles:\n" + block(compiled));
  const installed = parse(updated).roles;
  for (const [id, expected] of Object.entries(roles)) {
    if (!isDeepStrictEqual(installed[id], expected)) throw new Error("inconsistent compat fixture role");
  }
  return updated;
}
