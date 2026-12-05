import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCESS_WRITE_PREPARATION_LIMIT_CODE,
  CANDIDATE_MEMORY_BUDGET_BYTES,
  resetAuthorizationWriteLivenessForTests
} from "../runtime/authorization-write-liveness.js";

let projectRoot = "";
let previousRoot: string | undefined;

const ROLES = `roles:
  shared:
    description: shared role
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

const SCHEMA = `tables:
  fin_ledger:
    table: fin.fin_ledger
`;

function accessYaml(usersBlock: string): string {
  return `${ROLES}users:
${usersBlock}
defaults:
  deny_tools: []
`;
}

async function makeProject(yaml: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "awl-req0143-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), yaml, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), SCHEMA, "utf8");
  return root;
}

beforeEach(() => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  process.env.LUCY_CONTENT_ROOT = ".";
  resetAuthorizationWriteLivenessForTests();
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
  projectRoot = "";
});

async function loadAcl() {
  vi.resetModules();
  return import("../proxy/acl.js");
}

describe("REQ-0143 compile dedupe and candidate prep", () => {
  it("compiles each role once when many agents share it", async () => {
    const users = Array.from({ length: 6 }, (_, index) => `  - id: agent_${index}
    name: Agent ${index}
    enabled: true
    role: shared
    tokens: []`).join("\n");
    projectRoot = await makeProject(accessYaml(users));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);
  });

  it("prepareAccessCandidateOutsideLock stores role artifacts and enforces memory budget", async () => {
    projectRoot = await makeProject(accessYaml(`  - id: solo
    name: Solo
    enabled: true
    role: shared
    tokens: []`));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    const liveness = await import("../runtime/authorization-write-liveness.js");
    liveness.reserveCandidateTicket("op-awl", 0);
    const prepared = await acl.prepareAccessCandidateOutsideLock({
      operationId: "op-awl",
      projectRoot,
      roleId: "shared"
    });
    expect(prepared).toEqual({ ok: true });
    const candidate = liveness.currentCandidate();
    expect(candidate?.operationId).toBe("op-awl");
    expect(candidate?.artifacts.some((item) => item.roleId === "shared")).toBe(true);

    const compiled = acl.policyRoleCompileInvocationsForTests();
    const preview = () => liveness.withAccessWriteCandidate("op-awl", () => acl.previewRolePermissionsForAdmin("shared"));
    expect((await preview()).ok).toBe(true);
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(compiled);
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), accessYaml(`  - id: solo
    name: Solo
    enabled: true
    role: shared
    tokens: []`).replace("deny_tools: []", "deny_tools: [lucy_catalog]"));
    await expect(preview()).rejects.toBeInstanceOf(liveness.AccessWriteCandidateChangedError);

    const over = liveness.storeCandidate({
      operationId: "op-awl",
      fingerprint: candidate!.fingerprint,
      memory: {
        capabilityEntries: 1,
        indexBytes: 1,
        bufferBytes: 1,
        estimatedBytes: CANDIDATE_MEMORY_BUDGET_BYTES + 1
      }
    });
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.refusal.body.error.code).toBe(ACCESS_WRITE_PREPARATION_LIMIT_CODE);
    }
  });

  it("returns policy_runtime_preparing when listening without confirmed policy", async () => {
    projectRoot = await makeProject(accessYaml(`  - id: solo
    name: Solo
    enabled: true
    role: shared
    tokens: []`));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    const warmup = await import("../proxy/policy-warmup.js");
    warmup.setWebUiListeningForPolicy(true);
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => {
      clock += 200;
      return clock;
    });
    const outcome = await acl.acquirePolicyRuntimeForQueryForTests();
    vi.mocked(performance.now).mockRestore();
    expect(outcome).toBe("policy_runtime_preparing");
  });

  it("REQ-0172 Day-0 follow-up — standalone role preview reads fresh manifest bytes and fails closed on same-signature drift", async () => {
    const scoped = accessYaml(`  - id: agent_reader
    name: Reader
    enabled: true
    role: shared
    tokens: []`).replace(
      "          row_access: all",
      "          row_access: scoped\n          row_policy:\n            predicates:\n              - field: c00000\n                op: eq\n                value: 1"
    );
    projectRoot = await makeProject(scoped);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const schemaPath = path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml");
    const FIXED_MTIME = new Date("2026-12-03T00:00:00.000Z");
    const schemaWith = (field: string) =>
      `${SCHEMA}    columns:\n      - name: ${field}\n        type: number\n        nullable: false\n`;
    // `c00000` → `c11111`: byte-identical length at a fixed mtime, so the
    // process-global display cache's stat signature never changes — a stale
    // stat-trusted answer would still report `c00000` as present.
    const writeSchema = async (field: string) => {
      await writeFile(schemaPath, schemaWith(field), "utf8");
      await utimes(schemaPath, FIXED_MTIME, FIXED_MTIME);
    };
    await writeSchema("c00000");
    const acl = await loadAcl();

    // 独立 Role 详情读路径（未显式传 roleCompileMemo）：每趟调用一串新鲜
    // memo＋phase，从当前字节独立观测目录，不读进程级 display cache。
    const first = await acl.previewRolePermissionsForAdmin("shared");
    expect(first.ok).toBe(true);

    await writeSchema("c11111");
    const second = await acl.previewRolePermissionsForAdmin("shared");
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.reason).toContain("row_policy_field_unknown");
  });
});

describe("REQ-0171 T02 committed immutable role policy index", () => {
  function agentsYaml(count: number): string {
    return Array.from({ length: count }, (_, index) => `  - id: agent_${index}
    name: Agent ${index}
    enabled: true
    role: shared
    tokens: []`).join("\n");
  }

  it("reuses the unchanged normalized role across commits (50 → 500 agents)", async () => {
    projectRoot = await makeProject(accessYaml(agentsYaml(50)));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);
    const firstIndex = acl.policyRoleIndexForTests();
    const firstEntry = firstIndex?.get("shared");
    expect(firstEntry?.artifact.ok).toBe(true);
    expect(Object.isFrozen(firstEntry)).toBe(true);

    // 规模 50 → 500：角色块逐字不变，指纹命中——整趟零次角色编译，索引条目按引用复用。
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      accessYaml(agentsYaml(500)),
      "utf8"
    );
    await acl.commitEffectivePolicy();
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(0);
    // REQ-0171 T02（N-01）— 提交不再逐主体物化；byUserId 保持空，主体请求时组合。
    expect(acl.policyRuntimeByUserIdForTests()?.size).toBe(0);
    const secondIndex = acl.policyRoleIndexForTests();
    expect(secondIndex).not.toBe(firstIndex);
    expect(secondIndex?.size).toBe(1);
    expect(secondIndex?.get("shared")).toBe(firstEntry);

    // 反例：角色内容变化 → 指纹错配 → 恰一次重编（与引用 Agent 数无关）且产出新冻结工件；
    // 合并语义照旧可观测（metaTools 含新授予的 lucy_catalog）。
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      accessYaml(agentsYaml(500)).replace("        - lucy_query", "        - lucy_query\n        - lucy_catalog"),
      "utf8"
    );
    await acl.commitEffectivePolicy();
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);
    const thirdIndex = acl.policyRoleIndexForTests();
    expect(thirdIndex?.get("shared")).not.toBe(firstEntry);
    expect(Object.isFrozen(thirdIndex?.get("shared")?.artifact)).toBe(true);
    const sample = await acl.effectivePermissions({ userId: "agent_499", tokenLabel: "t", tokenHashPrefix: "t" });
    expect(sample?.ok).toBe(true);
    if (sample?.ok) expect(sample.permissions.metaTools).toContain("lucy_catalog");
  });

  it("reuses the compiled scoped Role for two lazy Agents within the committed generation", async () => {
    vi.stubEnv("LUCY_POLICY_SNAPSHOT", "1");
    vi.stubEnv("LUCY_POLICY_ACTIVE_WARM_RATIO", "0.2");
    const scoped = accessYaml(agentsYaml(3)).replace(
      "          row_access: all",
      "          row_access: scoped\n          row_policy:\n            predicates:\n              - field: c0\n                op: eq\n                value: 1"
    );
    try {
      projectRoot = await makeProject(scoped);
      process.env.KTX_PROJECT_ROOT = projectRoot;
      const schemaPath = path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml");
      const schemaWith = (field: string) =>
        `${SCHEMA}    columns:\n      - name: ${field}\n        type: number\n        nullable: false\n`;
      await writeFile(schemaPath, schemaWith("c0"), "utf8");
      const acl = await loadAcl();
      await acl.commitEffectivePolicy();
      expect(acl.policyRuntimeHasCompiledAgent("agent_0")).toBe(true);
      expect(acl.policyRuntimeHasCompiledAgent("agent_1")).toBe(false);
      expect(acl.policyRuntimeHasCompiledAgent("agent_2")).toBe(false);
      expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);

      await writeFile(schemaPath, schemaWith("c1"), "utf8");
      (await import("../proxy/row-policy-catalog.js")).resetRowPolicyCatalogCacheForTests();
      for (const agentId of ["agent_1", "agent_2"]) {
        await expect(acl.compileAgentForLazyWarmup(agentId)).resolves.toBe("compiled");
        expect(acl.policyRuntimeByUserIdForTests()?.get(agentId)?.ok).toBe(true);
      }
      expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);
      expect(acl.policyRoleGenerationMemoSizeForTests()).toBe(0);

      const next = await acl.commitEffectivePolicy();
      expect(next.degradedAgents).toEqual(["agent_0", "agent_1", "agent_2"]);
      expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rebinds scoped grants when the catalog field changes within the same source mapping", async () => {
    const scoped = (count: number) => accessYaml(agentsYaml(count)).replace(
      "          row_access: all",
      "          row_access: scoped\n          row_policy:\n            predicates:\n              - field: c0\n                op: eq\n                value: 1"
    );
    projectRoot = await makeProject(scoped(1));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const schemaPath = path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml");
    const schemaWith = (field: string) =>
      `${SCHEMA}    columns:\n      - name: ${field}\n        type: number\n        nullable: false\n`;
    await writeFile(schemaPath, schemaWith("c0"), "utf8");
    const acl = await loadAcl();
    const catalog = await import("../proxy/row-policy-catalog.js");
    const previous = await acl.commitEffectivePolicy();
    const identity = { userId: "agent_0", tokenLabel: "t", tokenHashPrefix: "t" };
    expect((await acl.effectivePermissions(identity)).ok).toBe(true);

    await writeFile(schemaPath, schemaWith("c1"), "utf8");
    catalog.resetRowPolicyCatalogCacheForTests();
    const next = await acl.commitEffectivePolicy();
    expect(next.sourceMapVersion).toBe(previous.sourceMapVersion);
    expect(next.accessConfigDigest).toBe(previous.accessConfigDigest);
    // REQ-0171 T02（N-01）— scoped 重绑随提交代次生效；请求时组合读到失败工件。
    const result = await acl.effectivePermissions(identity);
    expect(result?.ok).toBe(false);
    if (result && !result.ok) expect(result.reason).toContain("row_policy_field_unknown");
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);

    await writeFile(schemaPath, schemaWith("c0"), "utf8");
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), scoped(1), "utf8");
    catalog.resetRowPolicyCatalogCacheForTests();
    const restored = await acl.commitEffectivePolicy();
    expect(restored.sourceMapVersion).toBe(previous.sourceMapVersion);
    expect((await acl.effectivePermissions(identity)).ok).toBe(true);
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);
  });
});

describe("REQ-0171 T02b.1 committed agent meta index", () => {
  it("indexes per-generation metadata with exact enabled and first-match semantics", async () => {
    projectRoot = await makeProject(accessYaml(`  - id: disabled_agent
    name: Disabled
    enabled: false
    role: shared
    tokens: []
  - id: reader
    name: Reader
    enabled: true
    role: shared
    tokens:
      - hash: "sha256:deadbeef"
        label: default
  - id: dup
    name: First
    enabled: false
    role: shared
    tokens: []
  - id: dup
    name: Second
    enabled: true
    role: shared
    tokens: []`));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();

    const index = acl.policyAgentIndexForTests();
    expect(index?.size).toBe(3);
    const disabledEntry = index?.get("disabled_agent");
    expect(Object.isFrozen(disabledEntry)).toBe(true);
    expect(disabledEntry?.enabled).toBe(false);
    expect(disabledEntry?.roleSet).toMatchObject({ ok: true, roleIds: ["shared"] });

    const denied = await acl.effectivePermissions({ userId: "disabled_agent", tokenLabel: "t", tokenHashPrefix: "t" });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.reason).toBe("agent_disabled");

    const readerEntry = index?.get("reader");
    expect(readerEntry?.enabled).toBe(true);
    expect(readerEntry?.tokenHashes).toEqual(["sha256:deadbeef"]);

    // 首个匹配 id 生效（与既有 `users.find` 同语义）：重复条目不覆盖。
    expect(index?.get("dup")?.enabled).toBe(false);
    expect(index?.get("dup")?.user.name).toBe("First");

    // admission 兜底（byUserId 未命中）与懒编译门禁都走同一份已提交索引。
    const unknown = await acl.effectivePermissions({ userId: "ghost", tokenLabel: "t", tokenHashPrefix: "t" });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.reason).toBe("tool_forbidden");
    expect(await acl.compileAgentForLazyWarmup("ghost")).toBe("unknown_agent");
  });

  it("keeps invalid role-set resolution identical through the index", async () => {
    projectRoot = await makeProject(accessYaml(`  - id: bad_roles
    name: Bad Roles
    enabled: true
    role: shared
    roles:
      - shared
    tokens: []`));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    const status = await acl.commitEffectivePolicy();

    const entry = acl.policyAgentIndexForTests()?.get("bad_roles");
    expect(entry?.roleSet).toMatchObject({ ok: false, reason: "role_resolution_failed:role_and_roles" });

    const resolved = await acl.effectivePermissions({ userId: "bad_roles", tokenLabel: "t", tokenHashPrefix: "t" });
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) expect(resolved.reason).toBe("role_resolution_failed:role_and_roles");
    expect(status.degradedAgents).toContain("bad_roles");
  });

  it("recompiles the shared role once when enabled_tables digest changes (500 agents)", async () => {
    // R2-W1／T02：依赖代次（enabledTablesDigest）进入角色 inputDigest；
    // 启用表变更时不得跨提交复用旧索引工件，且仍与引用 Agent 数解耦。
    const agentsBlock = (count: number) => Array.from({ length: count }, (_, index) => `  - id: agent_${index}
    name: Agent ${index}
    enabled: true
    role: shared
    tokens: []`).join("\n");
    projectRoot = await makeProject(accessYaml(agentsBlock(500)));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    // Keep the source mapping fixed so this case isolates enabledTablesDigest.
    await writeFile(
      path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
      `${SCHEMA}  fin_extra:
    table: fin.fin_extra
`,
      "utf8"
    );
    const acl = await loadAcl();
    const firstStatus = await acl.commitEffectivePolicy();
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);
    const firstEntry = acl.policyRoleIndexForTests()?.get("shared");
    expect(firstEntry?.artifact.ok).toBe(true);

    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
      - fin.fin_extra
`,
      "utf8"
    );
    const secondStatus = await acl.commitEffectivePolicy();
    expect(secondStatus.sourceMapVersion).toBe(firstStatus.sourceMapVersion);
    expect(secondStatus.accessConfigDigest).toBe(firstStatus.accessConfigDigest);
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);
    const secondEntry = acl.policyRoleIndexForTests()?.get("shared");
    expect(secondEntry).not.toBe(firstEntry);
    expect(secondEntry?.inputDigest).not.toBe(firstEntry?.inputDigest);
    expect(acl.policyRuntimeByUserIdForTests()?.size).toBe(0);
  });

  it("rebuilds the index per generation with the same 50 → 500 role compile result", async () => {
    const agentsYaml = (count: number) => Array.from({ length: count }, (_, index) => `  - id: agent_${index}
    name: Agent ${index}
    enabled: true
    role: shared
    tokens: []`).join("\n");
    projectRoot = await makeProject(accessYaml(agentsYaml(50)));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);
    const firstIndex = acl.policyAgentIndexForTests();
    expect(firstIndex?.size).toBe(50);

    // 与 T02 相同的 50 → 500 结果：角色块逐字不变 → 指纹命中，整趟零次角色编译；
    // 主体索引随新代次重建（按引用持有所选 user 本体，非陈旧派生别名）。
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      accessYaml(agentsYaml(500)),
      "utf8"
    );
    await acl.commitEffectivePolicy();
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(0);
    const secondIndex = acl.policyAgentIndexForTests();
    expect(secondIndex).not.toBe(firstIndex);
    expect(secondIndex?.size).toBe(500);
    const entry = secondIndex?.get("agent_499");
    expect(Object.isFrozen(entry)).toBe(true);
    expect(entry?.enabled).toBe(true);
    expect(entry?.roleSet).toMatchObject({ ok: true, roleIds: ["shared"] });
    const resolved = await acl.effectivePermissions({ userId: "agent_499", tokenLabel: "t", tokenHashPrefix: "t" });
    expect(resolved.ok).toBe(true);
  });
});

describe("REQ-0171 T02c.1 role index pre-pass", () => {
  it("traverses 500 agent metadata records for unique roles before composition", async () => {
    const twoRoles = ROLES + `  reader:
    description: reader role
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
    const users = Array.from({ length: 500 }, (_, index) => {
      if (index === 498) return `  - id: agent_${index}
    name: Disabled
    enabled: false
    role: never_compiles
    tokens: []`;
      if (index === 499) return `  - id: agent_${index}
    name: Agent ${index}
    enabled: true
    role: reader
    roles:
      - reader
    tokens: []`;
      return `  - id: agent_${index}
    name: Agent ${index}
    enabled: true
    role: ${index < 250 ? "shared" : "reader"}
    tokens: []`;
    }).join("\n");
    projectRoot = await makeProject(
      `${twoRoles}users:\n${users}\ndefaults:\n  deny_tools: []\n`
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();

    // 500 份轻量元数据 → 去重后的有效引用角色集合；helper 只接收元数据索引，
    // 不接触 config，也不触发任何 byUserId 级权限物化。
    const index = acl.policyAgentIndexForTests();
    expect(index?.size).toBe(500);
    const unique = acl.collectReferencedRoleIds(index!);
    expect([...unique].sort()).toEqual(["reader", "shared"]);
    // 无效 roleSet（role 与 roles 并存）不参与引用遍历。
    expect(index?.get("agent_499")?.roleSet).toMatchObject({
      ok: false,
      reason: "role_resolution_failed:role_and_roles"
    });

    // 预编趟按唯一角色驱动：恰 2 次编译，与 500 个引用主体无关；无效 roleSet
    // 的主体仍按既有 fail-closed 降级。
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(2);
    // REQ-0171 T02（N-01）— 无效 roleSet 的 Agent 在提交期推导登记降级，请求时
    // 组合返回同一失败；byUserId 保持空（无逐主体物化）。
    expect(acl.getPolicyRuntimeStatus().degradedAgents).toContain("agent_499");
    const invalidRoleSet = await acl.effectivePermissions({ userId: "agent_499", tokenLabel: "t", tokenHashPrefix: "t" });
    expect(invalidRoleSet.ok).toBe(false);
    expect(acl.policyRuntimeByUserIdForTests()?.size).toBe(0);

    // include 过滤与主体组合趟的跳过口径同语义。
    const sharedOnly = acl.collectReferencedRoleIds(index!, (agentId) => Number(agentId.slice("agent_".length)) < 250);
    expect([...sharedOnly]).toEqual(["shared"]);
  });

  it("keeps the failed role stage and the declared ordinal after a memo hit", async () => {
    projectRoot = await makeProject(accessYaml(`  - id: mixed
    name: Mixed
    enabled: true
    roles:
      - shared
      - missing_role
    tokens: []`));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();
    const result = await acl.effectivePermissions({ userId: "mixed", tokenLabel: "t", tokenHashPrefix: "t" });
    expect(result).toMatchObject({
      ok: false,
      failedRoleId: "missing_role",
      diagnostic: {
        declaredRoleIds: ["shared", "missing_role"],
        steps: expect.arrayContaining([
          expect.objectContaining({ roleId: "shared", ordinal: 0, status: "compiled" }),
          expect.objectContaining({ roleId: "missing_role", ordinal: 1, status: "failed", stage: "role_declaration" })
        ])
      }
    });
  });
});
