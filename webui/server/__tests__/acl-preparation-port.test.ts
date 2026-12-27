/**
 * REQ-0171 T05 — 可组合 ACL preparation port（captureCommittedAclPreparation /
 * installConfirmedAclPreparation）。
 *
 * 不变式：
 *  - 捕获工件不含 YAML/config 本体与预物化 byUserId，只钉住代次轻量数据；
 *  - 安装以 exact config + 捕获工件为唯一输入：不读盘、不扫字段目录、不编任何
 *    角色，scoped 行权限与启用表随代次钉住（即便目录文件已被移除）；
 *  - 摘要／版本任一不一致即 fail-closed，绝不发布；
 *  - 安装后不存在任何预物化主体权限，全部 Agent 登记懒编译。
 *
 * 夹具沿用 row-policy-ac-p1.test.ts 的 scoped 角色 + 字段目录布局。
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { deserialize, serialize } from "node:v8";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import type { Identity } from "../proxy/identity";

const FIN_SCHEMA_YAML = `tables:
  fin_ledger:
    table: fin.fin_ledger
    columns:
      - name: region
      - name: category
      - name: order_date
  fin_budget:
    table: fin.fin_budget
    columns:
      - name: region
      - name: department
`;

const FIN_LEDGER_OVERLAY_YAML = `columns:
  - name: region
  - name: total_by_region
    expr: sum(fin_ledger.category)
measures:
  - name: total_sales
`;

const FIN_BUDGET_OVERLAY_YAML = `columns:
  - name: region
  - name: department
measures:
  - name: budget_amount
`;

const ACCESS_YAML = `roles:
  scoped_ok:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: East
      tools:
        - lucy_query
  ledger_all:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin_budget]
          row_access: all
      tools:
        - lucy_query
users:
  - id: scoped_agent
    name: Scoped
    role: scoped_ok
    enabled: true
    tokens: []
  - id: ledger_agent
    name: Ledger
    role: ledger_all
    enabled: true
    tokens: []
defaults:
  deny_tools: []
`;

let projectRoot = "";
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousProven: string | undefined;
let previousSnapshot: string | undefined;

function identity(userId: string): Identity {
  return { userId, tokenLabel: "unit-test", tokenHashPrefix: "unit-test" };
}

async function makeProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0171-t05-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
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
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), FIN_SCHEMA_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "fin_ledger.yaml"), FIN_LEDGER_OVERLAY_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "fin_budget.yaml"), FIN_BUDGET_OVERLAY_YAML, "utf8");
  return root;
}

async function loadAcl() {
  vi.resetModules();
  const acl = await import("../proxy/acl");
  const rowPolicy = await import("../proxy/row-policy");
  const warmup = await import("../proxy/policy-warmup");
  rowPolicy.resetRowPolicyCatalogCacheForTests();
  acl.resetEffectivePolicyForTests();
  warmup.resetPolicyWarmupForTests();
  return { acl, rowPolicy, warmup };
}

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousProven = process.env.LUCY_UPSTREAM_FORCED_PREDICATE_PROVEN;
  previousSnapshot = process.env.LUCY_POLICY_SNAPSHOT;
  delete process.env.LUCY_UPSTREAM_FORCED_PREDICATE_PROVEN;
  delete process.env.LUCY_POLICY_SNAPSHOT;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousProven === undefined) delete process.env.LUCY_UPSTREAM_FORCED_PREDICATE_PROVEN;
  else process.env.LUCY_UPSTREAM_FORCED_PREDICATE_PROVEN = previousProven;
  if (previousSnapshot === undefined) delete process.env.LUCY_POLICY_SNAPSHOT;
  else process.env.LUCY_POLICY_SNAPSHOT = previousSnapshot;
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
  projectRoot = "";
});

describe("REQ-0171 T05 — composable ACL preparation port", () => {
  it("prepares referenced roles without composing Agents on split cold start", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const { acl } = await loadAcl();

    await acl.commitSplitReadOnlyPolicy();

    expect(acl.policyRuntimeByUserIdForTests()?.size).toBe(0);
    expect(acl.policyRoleIndexForTests()?.get("scoped_ok")?.artifact.ok).toBe(true);
    expect(acl.captureCommittedAclPreparation()?.policyVersion).toBeTruthy();
    const compiledRoles = acl.policyRoleCompileInvocationsForTests();
    expect((await acl.effectivePermissions(identity("scoped_agent"))).ok).toBe(true);
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(compiledRoles);
  });

  it("shares an ordered Role composition within a generation and keeps personal constraints separate", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const { acl } = await loadAcl();
    const config = parse(ACCESS_YAML);
    config.users.push({ ...config.users[0], id: "peer" },
      { ...config.users[0], id: "invalid_constraints", constraints: "invalid" },
      { ...config.users[0], id: "disabled", enabled: false });
    const { stringify } = await import("yaml");
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), stringify(config));
    await acl.commitSplitReadOnlyPolicy();
    const subjectIds = ["scoped_agent", "peer", "invalid_constraints", "disabled"];
    const context = await acl.buildAdminPermissionContext(config);
    const results = await acl.resolveEffectivePermissionsBatchForAdmin(subjectIds, context);
    expect(results.get("scoped_agent")).toBe(results.get("peer"));
    expect(results.get("invalid_constraints")?.ok).toBe(false);
    expect(results.get("disabled")).toMatchObject({ ok: false, reason: "agent_disabled" });

    const [first, second, constrained] = await Promise.all(subjectIds.slice(0, 3).map((id) => acl.effectivePermissions(identity(id))));
    expect(first.ok).toBe(true);
    expect(first).toBe(second);
    expect(constrained.ok).toBe(false);
    await acl.commitSplitReadOnlyPolicy();
    const current = await acl.effectivePermissions(identity("peer"));
    expect(current).toEqual(second);
    expect(current).not.toBe(second);
  });

  it("install pins scoped roles and enabled tables even after catalog files are removed", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const { acl } = await loadAcl();

    // 未提交的代次没有可捕获的确认快照。
    expect(acl.captureCommittedAclPreparation()).toBeNull();

    await acl.commitEffectivePolicy();
    const committedScoped = acl.policyRoleIndexForTests()?.get("scoped_ok");
    expect(committedScoped?.artifact.ok).toBe(true);

    const prepared = acl.captureCommittedAclPreparation();
    expect(prepared).not.toBeNull();
    expect(prepared!.enabledTablesDigest).not.toBe("");
    // 工件不携带 config 本体、YAML 原文或预物化 byUserId。
    expect("config" in prepared!).toBe(false);
    expect("byUserId" in prepared!).toBe(false);

    // 模拟冷 Proxy 进程接手：目录文件（字段清单 + overlay + source map 载体）全部
    // 移除，运行时清空——捕获工件必须自足。
    await rm(path.join(projectRoot, "semantic-layer"), { recursive: true, force: true });
    acl.resetEffectivePolicyForTests();

    const installed = acl.installConfirmedAclPreparation(parse(ACCESS_YAML), deserialize(serialize(prepared)));
    expect(installed).toEqual({ ok: true, policyVersion: prepared!.policyVersion });

    const status = acl.getPolicyRuntimeStatus();
    expect(status.policyVersion).toBe(prepared!.policyVersion);
    expect(status.accessConfigDigest).toBe(prepared!.accessConfigDigest);
    expect(status.sourceMapVersion).toBe(prepared!.sourceMapVersion);
    expect(status.enabledTablesDigest).toBe(prepared!.enabledTablesDigest);
    expect(acl.getVerifiedCommittedSourceMap()).toEqual(prepared!.sourceMap);

    // 跨进程序列化后角色工件保持等价，安装不重新编译。
    const installedScoped = acl.policyRoleIndexForTests()?.get("scoped_ok");
    expect(installedScoped).toEqual(committedScoped);
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(0);
    expect(acl.policyRoleGenerationMemoSizeForTests()).toBe(0);

    // 目录文件已不存在，请求时 scoped 行权限仍按捕获代次原样成交。
    const resolved = await acl.effectivePermissions(identity("scoped_agent"));
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.permissions.capabilities[0]?.rowGrant.kind).toBe("scoped");
      expect(
        resolved.permissions.capabilities.some((cap) => cap.physicalTable === "fin.fin_ledger")
      ).toBe(true);
      // 启用表钉在捕获代次：fin_budget 在册但不在 scoped_ok 授权范围内。
      expect(
        resolved.permissions.capabilities.some((cap) => cap.physicalTable === "fin.fin_budget")
      ).toBe(false);
    }
    // 角色解析全程 memo 命中捕获代次：零实际编译＝未触碰任何目录文件。
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(0);
    expect(acl.policyRoleGenerationMemoSizeForTests()).toBe(0);
  });

  it("hot installs require the exact preceding policy and local generation, including ABA", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const { acl } = await loadAcl();
    const next = ACCESS_YAML.replace("value: East", "value: West");
    await acl.commitSplitReadOnlyPolicy(ACCESS_YAML);
    const a = acl.captureCommittedAclPreparation()!;
    await acl.commitSplitReadOnlyPolicy(next);
    const b = acl.captureCommittedAclPreparation()!;
    expect(b.policyVersion).not.toBe(a.policyVersion);
    acl.resetEffectivePolicyForTests();
    expect(acl.installConfirmedAclPreparation(parse(ACCESS_YAML),a).ok).toBe(true);
    const first = acl.captureAclPredecessor()!;
    const refused = {ok:false,reason:"acl_preparation_stale_generation"};
    expect(acl.installConfirmedAclPreparation(parse(next),b)).toEqual(refused);
    expect(acl.installConfirmedAclPreparation(parse(next),b,{...first,policyVersion:""})).toEqual(refused);
    expect(acl.installConfirmedAclPreparation(parse(next),b,{...first,policyVersion:b.policyVersion})).toEqual(refused);
    expect(acl.installConfirmedAclPreparation(parse(next),b,first).ok).toBe(true);
    expect(acl.installConfirmedAclPreparation(parse(ACCESS_YAML),a,first)).toEqual(refused);
    expect(acl.installConfirmedAclPreparation(parse(ACCESS_YAML),a,acl.captureAclPredecessor()).ok).toBe(true);
    expect(acl.installConfirmedAclPreparation(parse(next),b,first)).toEqual(refused);
    expect(acl.getPolicyRuntimeStatus().policyVersion).toBe(a.policyVersion);
  });

  it("a tampered config digest never publishes", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const { acl, warmup } = await loadAcl();
    await acl.commitEffectivePolicy();
    const prepared = acl.captureCommittedAclPreparation();
    expect(prepared).not.toBeNull();

    acl.resetEffectivePolicyForTests();
    warmup.resetPolicyWarmupForTests();

    const tampered = parse(ACCESS_YAML);
    tampered.defaults = { deny_tools: ["wiki_search"] };
    const installed = acl.installConfirmedAclPreparation(tampered, prepared!);
    expect(installed.ok).toBe(false);
    if (!installed.ok) expect(installed.reason).toBe("access_config_digest_mismatch");

    // fail-closed：运行时保持未发布状态，无部分快照、无懒编译登记泄漏。
    expect(acl.policyRuntimeByUserIdForTests()).toBeNull();
    expect(acl.getPolicyRuntimeStatus().policyVersion).toBe("");
    expect(acl.getVerifiedCommittedSourceMap()).toBeNull();
    expect(warmup.isAgentLazyPending("scoped_agent")).toBe(false);
    expect(warmup.policyCompilationStatus().totalAgents).toBe(0);
  });

  it("publishes zero eager subject permissions; every agent stays lazy", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const { acl, warmup } = await loadAcl();
    await acl.commitEffectivePolicy();
    const prepared = acl.captureCommittedAclPreparation();
    expect(prepared).not.toBeNull();

    acl.resetEffectivePolicyForTests();
    warmup.resetPolicyWarmupForTests();

    const installed = acl.installConfirmedAclPreparation(parse(ACCESS_YAML), prepared!);
    expect(installed.ok).toBe(true);

    const byUserId = acl.policyRuntimeByUserIdForTests();
    expect(byUserId).not.toBeNull();
    expect(byUserId!.size).toBe(0);
    for (const agentId of ["scoped_agent", "ledger_agent"]) {
      expect(acl.policyRuntimeHasCompiledAgent(agentId)).toBe(false);
      expect(warmup.isAgentLazyPending(agentId)).toBe(true);
    }
    const compilation = warmup.policyCompilationStatus();
    expect(compilation).toEqual({ totalAgents: 2, compiledAgents: 0, lazyPending: 2 });
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(0);
    expect(acl.policyRoleGenerationMemoSizeForTests()).toBe(0);
  });
});

it("advances only a verified WAL predecessor, rejecting duplicate, stale and intervening compiles", async () => {
  projectRoot = await makeProject();
  process.env.KTX_PROJECT_ROOT = projectRoot;
  const { acl } = await loadAcl();
  const next = parse(ACCESS_YAML);
  next.users[0].name = "Changed by authority";
  await acl.commitSplitReadOnlyPolicy(ACCESS_YAML);
  const a = acl.captureCommittedAclPreparation()!;
  await acl.commitSplitReadOnlyPolicy(JSON.stringify(next));
  const b = acl.captureCommittedAclPreparation()!;
  expect(a.accessConfigDigest).not.toBe(b.accessConfigDigest);
  acl.resetEffectivePolicyForTests();
  const first = acl.installConfirmedAclPreparation(parse(ACCESS_YAML), a, { rev: 3 });
  if (!first.ok) throw Error(first.reason);
  expect(first.walInstallId).toBeDefined();
  const previous = first.walInstallId;
  for (const invalid of [undefined, { rev: 4 }, { previous, rev: 3 }, { previous: Symbol(), rev: 4 }]) {
    expect(acl.installConfirmedAclPreparation(next, b, invalid)).toMatchObject({ ok: false });
  }
  const second = acl.installConfirmedAclPreparation(next, b, { rev: 4, previous });
  if (!second.ok) throw Error(second.reason);
  expect(acl.installConfirmedAclPreparation(parse(ACCESS_YAML), a, { rev: 5, previous })).toMatchObject({ ok: false });
  await acl.commitSplitReadOnlyPolicy(JSON.stringify(next));
  expect(acl.installConfirmedAclPreparation(parse(ACCESS_YAML), a, { rev: 5, previous: second.walInstallId }))
    .toMatchObject({ ok: false });
  expect(acl.getPolicyRuntimeStatus().accessConfigDigest).toBe(b.accessConfigDigest);
});
