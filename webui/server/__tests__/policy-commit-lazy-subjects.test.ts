/**
 * REQ-0171 T02（N-01）— commitEffectivePolicy 的两层索引替换：提交只预编角色，
 * 不逐主体物化 byUserId；主体在请求时按本代钉住参数集组合。
 *
 * 不变式：
 *  - 提交后 byUserId 为空、全部 Agent 登记 pending、roleIndex 按唯一角色冻结；
 *  - 跨提交角色块逐字不变 → 角色零重编；主体请求时结果与上一代逐字等价；
 *  - 提交期降级集合由角色级工件推导（与逐主体物化同集合、同 reason）；
 *  - 恢复提交后主体请求时按新代次组合成功。
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot = "";
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
  projectRoot = "";
});

const ROLES = `roles:
  alpha:
    description: alpha
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - lucy_query
  beta:
    description: beta
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_budget
          row_access: all
      tools:
        - lucy_query
`;

const SCHEMA = `tables:
  fin_ledger:
    table: fin.fin_ledger
  fin_budget:
    table: fin.fin_budget
`;

function accessYaml(usersBlock: string, rolesBlock = ROLES, defaultsBlock = "defaults:\n  deny_tools: []\n"): string {
  return `${rolesBlock}users:
${usersBlock}
${defaultsBlock}`;
}

async function makeProject(yaml: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0171-lazy-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
      - fin.fin_budget
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), yaml, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), SCHEMA, "utf8");
  return root;
}

async function loadAcl() {
  vi.resetModules();
  return import("../proxy/acl.js");
}

const USERS_THREE = `  - id: agent_a
    name: A
    enabled: true
    role: alpha
    tokens: []
  - id: agent_b
    name: B
    enabled: true
    role: beta
    tokens: []
  - id: agent_c
    name: C
    enabled: true
    roles:
      - alpha
      - beta
    tokens: []
`;

function identity(userId: string) {
  return { userId, tokenLabel: "t", tokenHashPrefix: "t" };
}

describe("REQ-0171 T02 — policy commit composes subjects lazily", () => {
  it("commit materializes roles only; every agent stays lazy-pending", async () => {
    projectRoot = await makeProject(accessYaml(USERS_THREE));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    const status = await acl.commitEffectivePolicy();
    expect(status.degradedAgents).toEqual([]);
    expect(acl.policyRuntimeByUserIdForTests()?.size).toBe(0);
    expect(acl.policyRoleIndexForTests()?.size).toBe(2);
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(2);

    const warmup = await import("../proxy/policy-warmup.js");
    expect(warmup.isAgentLazyPending("agent_a")).toBe(true);
    expect(warmup.isAgentLazyPending("agent_c")).toBe(true);
    expect(acl.policyRuntimeHasCompiledAgent("agent_a")).toBe(false);

    const resolved = await acl.effectivePermissions(identity("agent_c"));
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.permissions.tables.sort()).toEqual(["fin.fin_budget", "fin.fin_ledger"]);
    }
  });

  it("agent save: role index is reused and request-time results stay identical", async () => {
    projectRoot = await makeProject(accessYaml(USERS_THREE));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();
    const firstIndex = acl.policyRoleIndexForTests();
    const before = await acl.effectivePermissions(identity("agent_c"));

    const renamed = accessYaml(USERS_THREE.replace("name: B", "name: B2"));
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), renamed, "utf8");
    await acl.commitEffectivePolicy();

    expect(acl.policyRoleCompileInvocationsForTests()).toBe(0);
    const secondIndex = acl.policyRoleIndexForTests();
    expect(secondIndex?.get("alpha")).toBe(firstIndex?.get("alpha"));
    expect(secondIndex?.get("beta")).toBe(firstIndex?.get("beta"));

    const after = await acl.effectivePermissions(identity("agent_c"));
    expect(after.ok).toBe(before.ok);
    if (before.ok && after.ok) {
      expect(after.permissions).toEqual(before.permissions);
    }
  });

  it("role save: the changed role recompiles exactly once; unaffected results stay equivalent", async () => {
    projectRoot = await makeProject(accessYaml(USERS_THREE));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();
    const firstIndex = acl.policyRoleIndexForTests();
    const beforeB = await acl.effectivePermissions(identity("agent_b"));

    const changed = accessYaml(USERS_THREE, ROLES.replace("description: alpha", "description: alpha2"));
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), changed, "utf8");
    await acl.commitEffectivePolicy();
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);

    const secondIndex = acl.policyRoleIndexForTests();
    expect(secondIndex?.get("alpha")).not.toBe(firstIndex?.get("alpha"));
    expect(secondIndex?.get("beta")).toBe(firstIndex?.get("beta"));

    const afterB = await acl.effectivePermissions(identity("agent_b"));
    expect(afterB.ok).toBe(beforeB.ok);
    if (beforeB.ok && afterB.ok) {
      expect(afterB.permissions).toEqual(beforeB.permissions);
    }
  });

  it("global input change (defaults) falls back to a full role recompile", async () => {
    projectRoot = await makeProject(accessYaml(USERS_THREE));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();
    const firstIndex = acl.policyRoleIndexForTests();

    const changed = accessYaml(USERS_THREE, ROLES, "defaults:\n  deny_tools:\n  - wiki_search\n");
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), changed, "utf8");
    await acl.commitEffectivePolicy();
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(2);
    const secondIndex = acl.policyRoleIndexForTests();
    expect(secondIndex?.get("alpha")).not.toBe(firstIndex?.get("alpha"));
    expect(secondIndex?.get("beta")).not.toBe(firstIndex?.get("beta"));
  });

  it("added / removed roles propagate to their users at request time", async () => {
    projectRoot = await makeProject(accessYaml(USERS_THREE));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();
    const beforeB = await acl.effectivePermissions(identity("agent_b"));
    const beforeC = await acl.effectivePermissions(identity("agent_c"));

    const changed = accessYaml(
      USERS_THREE.replace("role: beta", "role: gamma"),
      `${ROLES}  gamma:
    description: gamma
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_budget
          row_access: all
      tools:
        - lucy_query
`);
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), changed, "utf8");
    await acl.commitEffectivePolicy();
    expect(acl.policyRoleIndexForTests()?.size).toBe(3);

    const afterB = await acl.effectivePermissions(identity("agent_b"));
    expect(afterB.ok).toBe(beforeB.ok);
    if (beforeB.ok && afterB.ok) {
      // 角色改名重绑：能力面等价（同表同工具），roleIds 指向新角色。
      expect(afterB.permissions.tables).toEqual(beforeB.permissions.tables);
      expect(afterB.permissions.roleIds).toEqual(["gamma"]);
    }
    const afterC = await acl.effectivePermissions(identity("agent_c"));
    expect(afterC.ok).toBe(beforeC.ok);
    if (beforeC.ok && afterC.ok) {
      expect(afterC.permissions).toEqual(beforeC.permissions);
    }
  });

  it("broken role degrades its agents at commit with the derived reason and recovers", async () => {
    const badUsers = USERS_THREE.replace("role: beta", "role: broken");
    projectRoot = await makeProject(accessYaml(badUsers, `${ROLES}  broken:
    description: broken
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - missing_table
          row_access: all
      tools:
        - lucy_query
`));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    const degraded = await acl.commitEffectivePolicy();
    expect(degraded.degradedAgents).toEqual(["agent_b"]);
    expect(degraded.issues).toEqual([
      expect.objectContaining({
        agentId: "agent_b",
        reason: expect.stringContaining("role_resolution_failed:broken")
      })
    ]);
    const badPerms = await acl.effectivePermissions(identity("agent_b"));
    expect(badPerms.ok).toBe(false);

    const fixed = accessYaml(USERS_THREE);
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), fixed, "utf8");
    const recovered = await acl.commitEffectivePolicy();
    expect(recovered.degradedAgents).toEqual([]);
    expect((await acl.effectivePermissions(identity("agent_b"))).ok).toBe(true);
  });

  it("request-time composition equals the eager snapshot-mode warmup results", async () => {
    const SCHEMA = `tables:
  fin_ledger:
    table: fin.fin_ledger
    columns:
      - name: region
  fin_budget:
    table: fin.fin_budget
    columns:
      - name: region
`;
    const mixedYaml = `${ROLES}  scoped_east:
    description: scoped east
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: East
      tools:
        - lucy_query
users:
  - id: multi_or
    name: Multi OR
    enabled: true
    roles:
      - alpha
      - scoped_east
    tokens: []
  - id: constrained
    name: Constrained
    enabled: true
    role: alpha
    constraints:
      sources:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          predicates:
            - field: region
              op: eq
              value: West
    tokens: []
  - id: legacy
    name: Legacy
    enabled: true
    allow:
      tools: [lucy_query]
      tables: ["fin.fin_ledger"]
    tokens: []
  - id: disabled_agent
    name: Disabled
    enabled: false
    role: alpha
    tokens: []
  - id: plain_wide
    name: Plain
    enabled: true
    role: beta
    tokens: []
defaults:
  deny_tools: []
`;
    projectRoot = await makeProject(mixedYaml);
    await writeFile(
      path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
      SCHEMA,
      "utf8"
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;

    const subjectIds = ["multi_or", "constrained", "legacy", "disabled_agent", "plain_wide"];
    const eager = await loadAcl();
    let eagerResults: Map<string, { ok: boolean; reason?: string; permissions?: unknown }> | null = null;
    vi.stubEnv("LUCY_POLICY_SNAPSHOT", "1");
    vi.stubEnv("LUCY_POLICY_ACTIVE_WARM_RATIO", "1");
    try {
      await eager.commitEffectivePolicy();
      eagerResults = eager.policyRuntimeByUserIdForTests();
      expect(eagerResults?.size).toBe(subjectIds.length);
    } finally {
      vi.unstubAllEnvs();
    }

    const lazy = await loadAcl();
    await lazy.commitEffectivePolicy();
    expect(lazy.policyRuntimeByUserIdForTests()?.size).toBe(0);
    for (const subjectId of subjectIds) {
      const composed = await lazy.effectivePermissions(identity(subjectId));
      const reference = eagerResults!.get(subjectId)!;
      expect(composed.ok).toBe(reference.ok);
      if (composed.ok && reference.ok) {
        expect(composed.permissions).toEqual(reference.permissions);
      } else if (!composed.ok && !reference.ok) {
        expect(composed.reason).toBe(reference.reason);
      }
    }
  });

  it("500 subjects sharing one Role keep memory bounded: one composition, zero materialization", async () => {
    const users = Array.from({ length: 500 }, (_, index) => `  - id: agent_${index}
    name: Agent ${index}
    enabled: true
    role: alpha
    tokens: []`).join("\n");
    projectRoot = await makeProject(accessYaml(users));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);
    expect(acl.policyRuntimeByUserIdForTests()?.size).toBe(0);

    const results = [];
    for (let index = 0; index < 500; index += 1) {
      results.push(await acl.effectivePermissions(identity(`agent_${index}`)));
    }
    const failures = results.filter((result) => !result.ok).map((result) => ("reason" in result ? result.reason : ""));
    expect(failures, failures.join(" | ")).toEqual([]);
    // 同一无约束角色集合 → 全体共享同一组合结果对象（同代 subjectResults 复用）。
    expect(results[0]).toBe(results[499]);
    const runtime = acl.policyRuntimeByUserIdForTests();
    expect(runtime?.size).toBe(0);
    expect(acl.policySubjectResultsSizeForTests()).toBe(1);
  });

  it("distinct per-agent compositions stay within the bounded subject cache", async () => {
    const count = 150;
    // 角色块按已验证可解析的模板逐字克隆，避免手拼 YAML 的缩进/换行漂移。
    const roleBlock = `  shared:
    description: shared
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - lucy_query
`;
    const roles = `roles:\n${Array.from({ length: count }, (_, index) =>
      roleBlock.replace("shared", `variant_${index}`)
    ).join("")}`;
    const users = Array.from({ length: count }, (_, index) => `  - id: agent_${index}
    name: Agent ${index}
    enabled: true
    role: variant_${index}
    tokens: []`).join("\n");
    projectRoot = await makeProject(`${roles}users:
${users}
defaults:
  deny_tools: []
`);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(count);
    for (let index = 0; index < count; index += 1) {
      await acl.effectivePermissions(identity(`agent_${index}`));
    }
    // MAX_LAZY_AGENT_RESULTS = 128 — 超出后最旧组合被淘汰，峰值有界。
    expect(acl.policyRuntimeByUserIdForTests()?.size).toBe(0);
    expect(acl.policySubjectResultsSizeForTests()).toBeLessThanOrEqual(128);
  });
});
