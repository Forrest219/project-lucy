/**
 * REQ-0171 T09 (full route slice) — `registerRoleRoutes(app, { walRoleRoutes })`
 * 的路由级集成测试：真实 Fastify app（`app.inject`，无 listen），port 是契约
 * 一致的内存双（replay 仲裁 / 基线与对象 CAS / runtime 回执诚实传递；真实
 * WalAccessWriteService 由运行时接线方提供，本文件锁死路由侧合同）。
 *
 * 断言重点：
 *  - 六个规范 Role 入口的读全部以验证过的 WAL 投影为准——盘上 access.yaml
 *    刻意过期，任何 YAML 回读都会暴露为陈旧数据；
 *  - 治理证据、对象/版本冲突、待决延迟、上下文引用/墓碑 id 契约、语义校验、
 *    既有权限（owner）与预览门禁、复制合同全部被保留；
 *  - 命令载荷携带稳定 actor、写者代次（policyRev+deps+version）、精确操作
 *    身份、新鲜候选 + 精确变更 Role + 删除上下文；
 *  - runtimeAck 永远如实映射持久回执，绝不误报；
 *  - 在任何不确定的预览证明消费之前，先识别既有持久 replay。
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";
import { stableJson } from "../config-digest.js";
import { stringifySafe } from "../yaml-safe.js";
import type { YamlAccessConfig, YamlRole } from "../admin/access-config.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import type { PolicyDependencies } from "../access-store/policy-revisions.js";
import type {
  RegisterRoleRoutesOptions,
  WalRoleRoutePort,
  WalRoleRouteWriteCommand,
  WalRoleRouteWriteOutcome
} from "../admin/roles.js";
import type { SplitWalRoleWritePort } from "../runtime/split-wal-role-write.js";
import { recordCausalDiagnostic } from "../runtime/causal-diagnostics.js";
import { inProcessPublishWaitersForTests, isInsidePublishCoordinator, withPublishCoordinator } from "../publish-coordinator.js";

const lockedClock = vi.hoisted(() => ({
  enabled: false, now: 0, gateMs: 0, racsMs: 0, racsComplete: false, postRacsMs: 0
}));
vi.mock("../semantic-recovery-journal.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../semantic-recovery-journal.js")>();
  return {
    ...original,
    async assertSemanticWritesOpen(...args: Parameters<typeof original.assertSemanticWritesOpen>) {
      if (lockedClock.enabled) lockedClock.now += lockedClock.gateMs;
      return original.assertSemanticWritesOpen(...args);
    }
  };
});
vi.mock("../runtime/causal-diagnostics.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../runtime/causal-diagnostics.js")>();
  return { ...original, recordCausalDiagnostic: vi.fn() };
});
vi.mock("../admin/access-roles-agent-concurrent-edit.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../admin/access-roles-agent-concurrent-edit.js")>();
  return {
    ...original,
    async readRolesAgentCompileInputsDigest(...args: Parameters<typeof original.readRolesAgentCompileInputsDigest>) {
      let locked = false;
      if (lockedClock.enabled) {
        const { isInsidePublishCoordinator } = await import("../publish-coordinator.js");
        locked = isInsidePublishCoordinator();
        if (locked) lockedClock.now += lockedClock.racsMs;
      }
      const digest = await original.readRolesAgentCompileInputsDigest(...args);
      if (locked) lockedClock.racsComplete = true;
      return digest;
    }
  };
});

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

// 逐调用控制的 owner 门禁：默认转委托真实实现，排队 "deny" 模拟降级为 operator。
const ownerVerdicts = vi.hoisted(() => ({ queue: [] as Array<"allow" | "deny"> }));
vi.mock("../auth/guard.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../auth/guard.js")>();
  const requireOwnerForOps = vi.fn(async (...args: Parameters<typeof original.requireOwnerForOps>) => {
    const verdict = ownerVerdicts.queue.shift() ?? "allow";
    if (verdict === "deny") {
      await args[1].status(403).send({ ok: false, error: { code: "OWNER_REQUIRED", message: "demoted to operator" } });
      return false;
    }
    return original.requireOwnerForOps(...args);
  });
  return { ...original, requireOwnerForOps };
});

// 逐调用控制的治理门裁决：默认转委托真实实现，可排队强制 block / override_required。
const gateVerdicts = vi.hoisted(() => ({ queue: [] as Array<"block" | "override_required"> }));
vi.mock("../access-governance-gate.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../access-governance-gate.js")>();
  const evaluateAccessGovernanceGate = vi.fn(
    (input: Parameters<typeof original.evaluateAccessGovernanceGate>[0]) => {
      const forced = gateVerdicts.queue.shift();
      const decision = original.evaluateAccessGovernanceGate(input);
      return forced ? { ...decision, decision: forced } : decision;
    }
  );
  return { ...original, evaluateAccessGovernanceGate };
});

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
`;

const FIN_SCHEMA_YAML = `tables:
  fin_ledger:
    table: fin.fin_ledger
    columns:
      - name: region
      - name: status
`;

function scopedAllow(value: string): NonNullable<YamlRole["allow"]> {
  return {
    connections: ["warehouse"],
    tableSelectors: [
      {
        connection: "warehouse",
        schema: "fin",
        names: ["fin_ledger"],
        row_access: "scoped",
        row_policy: { predicates: [{ field: "region", op: "eq", value }] }
      }
    ],
    tools: ["lucy_query"]
  };
}

const ANALYST_ROLE: YamlRole = { description: "Original description", allow: { tools: ["wiki_search"] } };
const GUARDED_ROLE: YamlRole = { description: "row-policy carrier", permission_model_version: 2, allow: scopedAllow("East") };
const FREE_ROLE: YamlRole = { description: "free standing", allow: { tools: ["wiki_search"] } };
const LUCY_CONFIG_FORMAL: YamlRole = {
  description: "配置运维（正式源）",
  allow: {
    ops: [
      { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"] },
      { tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"] }
    ]
  }
};
const LUCY_ADMIN_FORMAL: YamlRole = {
  description: "protected",
  allow: { connections: ["*"], tools: ["lucy_query"] }
};
const WAL_OPS_WIKI_ROLE: YamlRole = {
  description: "Original ops wiki",
  permission_model_version: 2,
  allow: {
    connections: ["warehouse"],
    tableSelectors: [
      { connection: "warehouse", schema: "fin", names: ["fin_ledger"], row_access: "all" }
    ],
    tools: ["sl_validate", "wiki_search"],
    ops: [
      { tools: ["gov_semantic_publish"], asset_kinds: ["semantic", "publish"], connections: ["warehouse"] }
    ]
  }
};
const WAL_UNKNOWN_TOOL_ROLE: YamlRole = {
  description: "Original unknown tool role",
  permission_model_version: 2,
  allow: {
    connections: ["warehouse"],
    tableSelectors: [
      { connection: "warehouse", schema: "fin", names: ["fin_ledger"], row_access: "all" }
    ],
    tools: ["lucy_query", "unknown_custom_x"]
  }
};

function baseDocument(): YamlAccessConfig {
  return {
    defaults: { deny_tools: [] },
    roles: {
      analyst: ANALYST_ROLE,
      guarded: GUARDED_ROLE,
      free_role: FREE_ROLE,
      lucy_config: LUCY_CONFIG_FORMAL,
      lucy_admin: LUCY_ADMIN_FORMAL
    },
    users: [
      { id: "agent-1", name: "Agent One", role: "analyst", enabled: true, tokens: [] },
      { id: "agent-2", name: "Agent Two", roles: [], enabled: true, tokens: [] }
    ]
  } as YamlAccessConfig;
}

/** 刻意陈旧的遗留盘文件：任何 YAML 回读都会暴露。 */
function divergentYamlDocument(): YamlAccessConfig {
  const doc = baseDocument();
  doc.roles = { analyst: { description: "YAML stale", allow: { tools: [] } } };
  return doc;
}

const DEPS: PolicyDependencies = { catalogRev: 0, sourceMapVersion: "src", enabledTablesDigest: "tbl", rowPolicyTemplateRev: 0 };

type ClaimRow = {
  actor: string;
  requestDigest: string;
  status: "committed" | "not_committed";
  policyRev?: number;
  runtimeAck: boolean;
};

/**
 * 契约一致的内存 WAL port 双：在 commit 里重新证明路由必须满足的全部不变量
 * （digest 经由精确复证路径、prev/next Role 精确、基线与对象 CAS、replay 仲裁）。
 */
function createContractWalRolePort(initial: YamlAccessConfig) {
  const state = {
    config: initial,
    raw: stringifySafe(initial, { lineWidth: 0 }),
    mtimeMs: 1_000,
    policyRev: 1,
    deps: { ...DEPS } as PolicyDependencies,
    claims: new Map<string, ClaimRow>(),
    pendingConfirmation: false,
    scriptedAck: true,
    failClosed: undefined as undefined | "unavailable" | "recovery_required",
    failNextCommit: undefined as WalRoleRouteWriteOutcome | undefined,
    events: [] as string[],
    commands: [] as WalRoleRouteWriteCommand[]
  };
  const versionOf = (rev: number, raw: string) =>
    `wal-${rev}-${createHash("sha256").update(raw).digest("hex").slice(0, 16)}`;

  function assertContract(command: WalRoleRouteWriteCommand) {
    expect(command.actor.length).toBeGreaterThan(0);
    expect(command.operationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(command.requestDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(command.expectedVersion).toBe(versionOf(state.policyRev, state.raw));
    expect(command.expectedPolicyRev).toBe(state.policyRev);
    expect(command.expectedDeps).toEqual(state.deps);
    const reDigest = computeAccessConfigDigest(
      parseAccessConfigText(stringifySafe(command.candidateConfig, { lineWidth: 0 }))
    );
    expect(reDigest).toBe(command.candidateAccessDigest);
    const stored = state.config.roles?.[command.roleId];
    if (command.kind === "create" || command.kind === "copy") {
      expect(stored).toBeUndefined();
      expect(command.previousRole).toBeUndefined();
    } else {
      expect(stableJson(stored)).toBe(stableJson(command.previousRole));
    }
    if (command.kind === "delete") {
      expect(command.changedRole).toBeUndefined();
    } else {
      expect(stableJson(command.candidateConfig.roles?.[command.roleId])).toBe(stableJson(command.changedRole));
    }
  }

  function applyCommitted(config: YamlAccessConfig) {
    state.config = config;
    state.raw = stringifySafe(config, { lineWidth: 0 });
    state.mtimeMs += 1;
    state.policyRev += 1;
  }

  const port: WalRoleRoutePort = {
    async readSnapshot() {
      if (state.failClosed) return { status: state.failClosed } as never;
      return {
        status: "ok",
        snapshot: {
          config: state.config,
          raw: state.raw,
          version: versionOf(state.policyRev, state.raw),
          mtimeMs: state.mtimeMs,
          policyRev: state.policyRev,
          deps: state.deps
        }
      };
    },
    async replayRoleWrite(identity) {
      state.events.push(`replay:${identity.operationId}`);
      const claim = state.claims.get(identity.operationId);
      if (!claim) return { kind: "none" } as const;
      if (claim.status === "not_committed") return { kind: "not_committed" } as const;
      if (claim.actor !== identity.actor) return { kind: "actor_mismatch" } as const;
      if (claim.requestDigest !== identity.requestDigest) return { kind: "payload_mismatch" } as const;
      return {
        kind: "replayed",
        operationId: identity.operationId,
        policyRev: claim.policyRev ?? state.policyRev,
        runtimeAck: claim.runtimeAck,
        receipt: { operationId: identity.operationId, runtimeAck: claim.runtimeAck }
      } as const;
    },
    async commitRoleWrite(command) {
      assertContract(command);
      state.commands.push(command);
      const claim = state.claims.get(command.operationId);
      if (claim) {
        state.events.push(`commit-arbitrate:${command.operationId}`);
        if (claim.status === "not_committed") return { kind: "claim_refused", code: "OPERATION_NOT_COMMITTED" } as const;
        if (claim.actor !== command.actor) return { kind: "claim_refused", code: "IDEMPOTENCY_ACTOR_MISMATCH" } as const;
        if (claim.requestDigest !== command.requestDigest) {
          return { kind: "claim_refused", code: "IDEMPOTENCY_PAYLOAD_MISMATCH" } as const;
        }
        return {
          kind: "replayed",
          operationId: command.operationId,
          policyRev: claim.policyRev ?? state.policyRev,
          runtimeAck: claim.runtimeAck,
          receipt: { operationId: command.operationId, runtimeAck: claim.runtimeAck }
        } as const;
      }
      if (state.failNextCommit) {
        const outcome = state.failNextCommit;
        state.failNextCommit = undefined;
        state.events.push(`commit-refused:${command.kind}:${outcome.kind}`);
        return outcome;
      }
      if (state.pendingConfirmation) {
        state.events.push(`commit-pending:${command.kind}`);
        return { kind: "runtime_confirmation_pending" } as const;
      }
      applyCommitted(command.candidateConfig);
      const runtimeAck = state.scriptedAck;
      state.claims.set(command.operationId, {
        actor: command.actor,
        requestDigest: command.requestDigest,
        status: "committed",
        policyRev: state.policyRev,
        runtimeAck
      });
      state.events.push(`commit:${command.kind}:${command.roleId}`);
      return {
        kind: "committed",
        operationId: command.operationId,
        policyRev: state.policyRev,
        version: versionOf(state.policyRev, state.raw),
        runtimeAck
      } as const;
    }
  };

  return {
    port,
    state,
    /** 模拟另一写者在发布窗口外推进权威（版本冲突场景）。 */
    applyExternal(mutate: (config: YamlAccessConfig) => void) {
      const next = structuredClone(state.config);
      mutate(next);
      applyCommitted(next);
    },
    /** 同一代次内裸改 Role 行内容（对象级 CAS 场景）。 */
    mutateRoleRaw(roleId: string, role: YamlRole) {
      const next = structuredClone(state.config);
      next.roles = { ...(next.roles ?? {}), [roleId]: role };
      state.config = next;
    }
  };
}

let projectRoot: string;
let prevRoot: string | undefined;
let prevContentRoot: string | undefined;
let fixture: ReturnType<typeof createContractWalRolePort>;

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-wal-role-routes-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(
    path.join(projectRoot, "webui", "config", "access.yaml"),
    stringifySafe(divergentYamlDocument(), { lineWidth: 0 }),
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
    FIN_SCHEMA_YAML,
    "utf8"
  );
  prevRoot = process.env.KTX_PROJECT_ROOT;
  prevContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  fixture = createContractWalRolePort(baseDocument());
  // 与进程入口一致：准备态来自已提交策略（WAL 投影），无 socket。
  const { commitSplitReadOnlyPolicy } = await import("../proxy/acl.js");
  await commitSplitReadOnlyPolicy(stringifySafe(baseDocument(), { lineWidth: 0 }));
});

afterEach(async () => {
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  if (prevContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = prevContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

async function buildRoleApp(options?: RegisterRoleRoutesOptions): Promise<FastifyInstance> {
  const { registerRoleRoutes } = await import("../admin/roles");
  const { ensureDisplayReconciler, stopDisplayReconciler } = await import("../display-snapshot.js");
  const app = Fastify();
  app.addHook("onReady", async () => {
    await ensureDisplayReconciler();
  });
  app.addHook("onClose", async () => {
    stopDisplayReconciler();
  });
  // open 模式：发布窗口内的认证复核（requireWebuiAuthHook）会经
  // attachAdminContext 重建上下文——open 模式下前后皆解析为同一个
  // local-admin，预览绑定不会因 actor 中途切换而失效；owner 门禁由
  // ownerVerdicts 队列按调用控制。
  app.addHook("onRequest", async (request) => {
    request.lucyAdmin = {
      session: null,
      admin: null,
      stateUnavailable: false,
      authMode: "open"
    };
  });
  registerRoleRoutes(app, options ?? { walRoleRoutes: fixture.port });
  const { registerRowPolicyRoutes } = await import("../admin/row-policy-routes.js");
  registerRowPolicyRoutes(app, async () => {
    const read = await fixture.port.readSnapshot();
    return read.status === "ok" ? read.snapshot : null;
  });
  await app.ready();
  return app;
}

function patchRole(app: FastifyInstance, roleId: string, payload: Record<string, unknown>) {
  return app.inject({ method: "PATCH", url: `/api/admin/roles/${roleId}`, payload });
}

function walVersion(): Promise<string> {
  return fixture.port.readSnapshot().then((read) => (read.status === "ok" ? read.snapshot.version : ""));
}

async function mintConfirmation(opts: {
  roleId: string;
  candidate?: unknown;
  operation: "role.patch" | "role.create" | "role.copy" | "role.delete";
  removeRole?: boolean;
  copySourceRoleId?: string;
  withProof?: boolean;
}) {
  const { buildRowPolicyPreviewSession, makeRowPolicyPreviewConfirmation, previewSessionTables, roleObjectVersionForProof } =
    await import("../proxy/row-policy-preview.js");
  const { sharedPreviewProofLifecycle } = await import("../admin/row-policy-confirmation.js");
  const read = await fixture.port.readSnapshot();
  if (read.status !== "ok") throw new Error("snapshot unavailable");
  const snapshot = read.snapshot;
  // 预览与保存消费同一份规范化候选：按写路径同款 normalizeRoleForSave 先规范化。
  let candidate = opts.candidate;
  if (!opts.removeRole && candidate !== undefined) {
    const { normalizeRoleForSave } = await import("../admin/roles.js");
    const normalized = await normalizeRoleForSave(opts.roleId, candidate, { accessConfig: snapshot.config } as never);
    if (!normalized.ok) throw new Error(`normalize failed: ${normalized.code} ${normalized.message}`);
    candidate = normalized.value;
  }
  const session = await buildRowPolicyPreviewSession({
    roleId: opts.roleId,
    ...(opts.removeRole ? { removeRole: true } : { role: candidate }),
    baseConfig: snapshot.config as never,
    baseAccessVersion: snapshot.version
  });
  const outcomes = await previewSessionTables(session);
  const accepted = outcomes.every((o) => o.preview || (opts.removeRole === true && o.error?.reason === "row_policy_no_applicable_grant"));
  expect(accepted).toBe(true);
  const base = makeRowPolicyPreviewConfirmation(session) as unknown as Record<string, unknown>;
  if (!opts.withProof) return base;
  const issue = sharedPreviewProofLifecycle.mint({
    projectId: projectRoot,
    actorAccountId: "open:local-admin",
    actorIdentityId: "local-admin",
    operation: opts.operation,
    target: {
      roleId: opts.roleId,
      version: opts.operation === "role.patch" || opts.operation === "role.delete"
        ? roleObjectVersionForProof(snapshot.config as never, opts.roleId) ?? null
        : null
    },
    source: opts.copySourceRoleId
      ? { roleId: opts.copySourceRoleId, version: roleObjectVersionForProof(snapshot.config as never, opts.copySourceRoleId) ?? null }
      : null,
    candidateDigest: session.candidateDigest,
    baseAccessVersion: session.baseAccessVersion,
    basePolicyVersion: session.basePolicyVersion,
    compileInputsDigest: session.compileInputsDigest,
    impactDigest: session.impactDigest,
    affectedTables: session.impact.tables,
    affectedAgentIds: session.impact.agentIds
  });
  return { ...base, previewProof: issue.previewProof };
}

describe("REQ-0171 T09 full route slice — verified WAL reads", () => {
  it("serves list + detail + context-access + draft preview from the verified WAL projection", async () => {
    const app = await buildRoleApp();
    try {
      const list = await app.inject({ method: "GET", url: "/api/admin/roles" });
      expect(list.statusCode, list.payload).toBe(200);
      const ids = list.json().data.roles.map((row: { id: string }) => row.id);
      expect(ids).toEqual(expect.arrayContaining(["analyst", "guarded", "free_role", "lucy_config", "lucy_admin", "wiki_only"]));
      const analystRow = list.json().data.roles.find((row: { id: string }) => row.id === "analyst");
      expect(analystRow.description).toBe("Original description");
      expect(analystRow.usageCount).toBe(1);

      const detail = await app.inject({ method: "GET", url: "/api/admin/roles/analyst" });
      expect(detail.statusCode, detail.payload).toBe(200);
      expect(detail.json().data.role.description).toBe("Original description");
      expect(detail.json().data.version).toBe(await walVersion());
      // 「无 fallback」证据：陈旧 YAML 的 description 永不出现于响应。
      expect(detail.payload).not.toContain("YAML stale");

      const ctx = await app.inject({ method: "GET", url: "/api/admin/roles/analyst/context-access" });
      expect(ctx.statusCode, ctx.payload).toBe(200);
      expect(ctx.json().data.contextPolicyVersion).toMatch(/^ctx-[0-9a-f]+$/);

      const preview = await app.inject({
        method: "POST",
        url: "/api/admin/roles/_preview",
        payload: { roleId: "draft", role: { description: "d", allow: { tools: ["wiki_search"] } } }
      });
      expect(preview.statusCode, preview.payload).toBe(200);
      expect(preview.json().data.effectivePermissions.tools).toContain("wiki_search");
    } finally {
      await app.close();
    }
  });

  it("fails reads closed when the verified projection is unavailable", async () => {
    fixture.state.failClosed = "unavailable";
    const app = await buildRoleApp();
    try {
      const list = await app.inject({ method: "GET", url: "/api/admin/roles" });
      expect(list.statusCode).toBe(503);
      expect(list.json().error.code).toBe("ACCESS_GUARD_SYNC_UNAVAILABLE");
      const detail = await app.inject({ method: "GET", url: "/api/admin/roles/analyst" });
      expect(detail.statusCode).toBe(503);
      const patch = await patchRole(app, "analyst", { dryRun: false, version: "whatever", patch: { description: "x" } });
      expect(patch.statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });
});

describe("REQ-0171 T09 full route slice — PATCH through the WAL port", () => {
  it("commits a description patch and passes the exact trusted command", async () => {
    const app = await buildRoleApp();
    try {
      const before = await app.inject({ method: "GET", url: "/api/admin/roles/analyst" });
      const version = before.json().data.version as string;
      const res = await patchRole(app, "analyst", { dryRun: false, version, patch: { description: "Renamed" } });
      expect(res.statusCode, res.payload).toBe(200);
      const data = res.json().data;
      expect(data).toMatchObject({
        status: "committed", written: true, persisted: true, runtimeAck: true,
        recoveryRequired: false, policyRev: 2
      });
      expect(data.version).toMatch(/^wal-2-/);
      // 命令载荷合同：稳定 actor、写者代次、候选与双侧 Role 上下文。
      const command = fixture.state.commands[0];
      expect(command.kind).toBe("patch");
      expect(command.actor).toBe("open:local-admin");
      expect(command.expectedVersion).toBe(version);
      expect(command.expectedPolicyRev).toBe(1);
      expect(command.previousRole).toEqual(ANALYST_ROLE);
      expect(command.changedRole?.description).toBe("Renamed");
      expect(command.changedRole?.allow?.tools).toEqual(["wiki_search"]);
      expect(command.changedAgentIds).toEqual(["agent-1"]);

      const after = await app.inject({ method: "GET", url: "/api/admin/roles/analyst" });
      expect(after.json().data.role.description).toBe("Renamed");
      // 盘上 YAML 逐字未动：本分支不写任何物化文件。
      const yamlAfter = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
      expect(yamlAfter).toContain("YAML stale");
    } finally {
      await app.close();
    }
  });

  it("dryRun previews from the WAL snapshot without claiming anything; stale version conflicts", async () => {
    const app = await buildRoleApp();
    try {
      const version = await walVersion();
      const res = await patchRole(app, "analyst", { dryRun: true, patch: { description: "Preview only" } });
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.json().data.proposedYaml).toContain("Preview only");
      expect(res.json().data.version).toBe(version);
      expect(fixture.state.events.filter((e) => e.startsWith("commit") || e.startsWith("replay"))).toEqual([]);

      const stale = await patchRole(app, "analyst", { dryRun: false, version: "wal-0-deadbeef", patch: { description: "x" } });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().error.code).toBe("VERSION_CONFLICT");
      expect(fixture.state.events.filter((e) => e.startsWith("commit"))).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("keeps the closed patch surface (unknown keys, id immutability) and template/404 rules", async () => {
    const app = await buildRoleApp();
    try {
      const badKey = await patchRole(app, "analyst", { dryRun: false, patch: { description: "x", permission_model_version: 3 } });
      expect(badKey.statusCode).toBe(400);
      const idChange = await patchRole(app, "analyst", { dryRun: false, patch: { roleId: "other", description: "x" } });
      expect(idChange.statusCode).toBe(400);
      expect(idChange.json().error.message).toBe("role id cannot be changed");
      const missing = await patchRole(app, "missing", { dryRun: false, patch: { description: "x" } });
      expect(missing.statusCode).toBe(404);
      const tpl = await patchRole(app, "wiki_only", { dryRun: false, patch: { description: "x" } });
      expect(tpl.statusCode).toBe(400);
      expect(tpl.json().error.code).toBe("TEMPLATE_ROLE_READONLY");
      expect(fixture.state.commands).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("runs the full object-mode protocol: dryRun binding, commit, then replay BEFORE any uncertain proof consumption", async () => {
    const app = await buildRoleApp();
    try {
      const detail = await app.inject({ method: "GET", url: "/api/admin/roles/analyst" });
      const baseObjectVersion = detail.json().data.baseObjectVersion as string;
      const dry = await patchRole(app, "analyst", { dryRun: true, baseObjectVersion, patch: { description: "RACS rename" } });
      expect(dry.statusCode, dry.payload).toBe(200);
      const previewToken = dry.json().data.previewToken as string;
      expect(dry.json().data.compileInputsDigest).toMatch(/^[0-9a-f]{64}$/);

      const operationId = randomUUID();
      const commit = await patchRole(app, "analyst", {
        dryRun: false, baseObjectVersion, previewToken, operationId, patch: { description: "RACS rename" }
      });
      expect(commit.statusCode, commit.payload).toBe(200);
      expect(commit.json().data).toMatchObject({ status: "committed", operationId, policyRev: 2 });
      expect(commit.json().data.baseObjectVersion).toBeTruthy();

      // 相同 operationId + 相同请求语义的精确重试，刻意携带伪造的预览证明：
      // 路由必须先识别持久 replay——若先消费证明会得到 409 ROW_POLICY_PREVIEW_REQUIRED。
      const retry = await patchRole(app, "analyst", {
        dryRun: false, baseObjectVersion, previewToken, operationId, patch: { description: "RACS rename" },
        rowPolicyConfirmation: { previewProof: "not-a-proof" }
      });
      expect(retry.statusCode, retry.payload).toBe(200);
      expect(retry.json().data).toMatchObject({ status: "committed", replayed: true, operationId, runtimeAck: true });
      expect(fixture.state.events.filter((e) => e.startsWith("commit:"))).toEqual(["commit:patch:analyst"]);
      expect(fixture.state.events.filter((e) => e.startsWith("replay:")).length).toBeGreaterThanOrEqual(2);

      // 同 id 不同语义：payload mismatch。
      const mutation = await patchRole(app, "analyst", {
        dryRun: false, baseObjectVersion, previewToken, operationId, patch: { description: "DIFFERENT rename" }
      });
      expect(mutation.statusCode).toBe(409);
      expect(mutation.json().error.code).toBe("RACS_IDEMPOTENCY_PAYLOAD_MISMATCH");
    } finally {
      await app.close();
    }
  });

  it("measures the whole locked PATCH verification, excluding fence wait and commit", async () => {
    const app = await buildRoleApp();
    let releaseHolder: () => void = () => undefined;
    let holder: Promise<unknown> | undefined;
    let clockSpy: ReturnType<typeof vi.spyOn> | undefined;
    try {
      const detail = await app.inject({ method: "GET", url: "/api/admin/roles/analyst" });
      const baseObjectVersion = detail.json().data.baseObjectVersion as string;
      const patch = { description: "timed RACS rename" };
      const dry = await patchRole(app, "analyst", { dryRun: true, baseObjectVersion, patch });
      expect(dry.statusCode, dry.payload).toBe(200);

      lockedClock.enabled = true;
      lockedClock.now = 1_000;
      lockedClock.gateMs = 7;
      lockedClock.racsMs = 29;
      lockedClock.racsComplete = false;
      lockedClock.postRacsMs = 0;
      clockSpy = vi.spyOn(performance, "now").mockImplementation(() => lockedClock.now);
      const users = fixture.state.config.users;
      const filterUsers = users.filter.bind(users);
      vi.spyOn(users, "filter").mockImplementation((...args) => {
        // In particular, building command.changedAgentIds is precommit work,
        // even though it used to execute inside commitRoleWrite's arguments.
        if (lockedClock.racsComplete && isInsidePublishCoordinator()) {
          lockedClock.now += 23;
          lockedClock.postRacsMs += 23;
        }
        return filterUsers(...args);
      });
      const readSnapshot = fixture.port.readSnapshot;
      vi.spyOn(fixture.port, "readSnapshot").mockImplementation(async () => {
        if (isInsidePublishCoordinator()) lockedClock.now += 17;
        return readSnapshot();
      });
      const commitRoleWrite = fixture.port.commitRoleWrite;
      vi.spyOn(fixture.port, "commitRoleWrite").mockImplementation(async (command) => {
        lockedClock.now += 83;
        return commitRoleWrite(command);
      });

      // A real competing publish owner delays admission. That time belongs to
      // publishWaitMs, not the common-fence verification budget.
      let markHeld!: () => void;
      const held = new Promise<void>((resolve) => { markHeld = resolve; });
      const gate = new Promise<void>((resolve) => { releaseHolder = resolve; });
      holder = withPublishCoordinator("role_policy_save", async () => { markHeld(); await gate; }, { projectRoot });
      await held;
      const operationId = randomUUID();
      const pending = patchRole(app, "analyst", {
        dryRun: false, baseObjectVersion, previewToken: dry.json().data.previewToken, operationId, patch
      });
      await vi.waitFor(() => expect(inProcessPublishWaitersForTests()).toBe(1));
      lockedClock.now += 11;
      releaseHolder();
      await holder;
      const response = await pending;
      expect(response.statusCode, response.payload).toBe(200);
      expect(response.json().data.status).toBe("committed");

      const diagnostic = vi.mocked(recordCausalDiagnostic).mock.calls
        .map(([entry]) => entry).find((entry) => entry.operationId === operationId && entry.kind === "role_save");
      expect(diagnostic?.timingsMs).toMatchObject({
        // Recovery-journal gate, baseline and RACS work were outside the old
        // local timer's bounds; command construction must also precede its end.
        lockedRouteVerifyMs: 7 + 17 + 29 + lockedClock.postRacsMs,
        publishWaitMs: 11,
        lockedTotalMs: 7 + 17 + 29 + lockedClock.postRacsMs + 83,
        verifyMs: 0,
        compileMs: 29 + lockedClock.postRacsMs,
        commitMs: 83
      });
      // This route contract double has no durable writer instrumentation; a
      // route-only duration must not be relabelled as the full confirmation.
      expect(diagnostic?.timingsMs?.lockedVerifyMs).toBeUndefined();
      expect(diagnostic?.evidence?.lockedVerifyBoundary).toBe("unobserved");
      expect(lockedClock.postRacsMs).toBeGreaterThan(0);
      expect(fixture.state.commands).toHaveLength(1);
    } finally {
      releaseHolder();
      await holder;
      lockedClock.enabled = false;
      lockedClock.gateMs = 0;
      lockedClock.racsMs = 0;
      lockedClock.racsComplete = false;
      clockSpy?.mockRestore();
      await app.close();
    }
  });

  it("refuses a row-policy binding change without confirmation and commits with a minted confirmation + proof", async () => {
    const app = await buildRoleApp();
    try {
      const refused = await patchRole(app, "guarded", { dryRun: false, patch: { allow: scopedAllow("West") } });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.code).toBe("ROW_POLICY_PREVIEW_REQUIRED");
      expect(fixture.state.commands).toEqual([]);

      const candidate: YamlRole = { description: "row-policy carrier", permission_model_version: 2, allow: scopedAllow("West") };
      const previewed = await app.inject({
        method: "POST",
        url: "/api/admin/roles/preview-row-policy",
        payload: {
          roleId: "guarded", role: candidate, operation: "role.patch",
          tables: [{ connection: "warehouse", schema: "fin", name: "fin_ledger" }]
        }
      });
      expect(previewed.statusCode, previewed.payload).toBe(200);
      const confirmation = previewed.json().data.confirmation;
      expect(confirmation).toMatchObject({ baseAccessVersion: await walVersion(), previewProof: expect.any(String) });
      const res = await patchRole(app, "guarded", {
        dryRun: false,
        patch: { allow: scopedAllow("West") },
        rowPolicyConfirmation: confirmation
      });
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.json().data).toMatchObject({ status: "committed", runtimeAck: true });
      expect(res.json().data.rowPolicy?.afterDigest).toBeTruthy();
      const command = fixture.state.commands[0];
      expect(command.kind).toBe("patch");
      expect(command.changedRole?.allow?.tableSelectors?.[0]).toMatchObject({ row_access: "scoped" });

      const after = await app.inject({ method: "GET", url: "/api/admin/roles/guarded" });
      expect(after.json().data.version).toMatch(/^wal-2-/);
    } finally {
      await app.close();
    }
  });

  it("maps the pending-confirmation delay and never claims a runtime ack it cannot prove", async () => {
    const app = await buildRoleApp();
    try {
      const version = await walVersion();
      fixture.state.pendingConfirmation = true;
      const pending = await patchRole(app, "analyst", { dryRun: false, version, patch: { description: "delayed" } });
      expect(pending.statusCode).toBe(503);
      expect(pending.json().error.code).toBe("RUNTIME_CONFIRMATION_PENDING");
      fixture.state.pendingConfirmation = false;

      fixture.state.scriptedAck = false;
      const unconfirmed = await patchRole(app, "analyst", { dryRun: false, version, patch: { description: "ack pending" } });
      expect(unconfirmed.statusCode).toBe(200);
      expect(unconfirmed.json().data).toMatchObject({ status: "committed", persisted: true, written: true, runtimeAck: false, recoveryRequired: false });
      fixture.state.scriptedAck = true;
    } finally {
      await app.close();
    }
  });

  it("maps version- and object-level conflicts exactly", async () => {
    const app = await buildRoleApp();
    try {
      const version = await walVersion();
      fixture.applyExternal((config) => {
        config.roles = { ...(config.roles ?? {}), analyst: { ...ANALYST_ROLE, description: "other writer" } };
      });
      const conflicted = await patchRole(app, "analyst", { dryRun: false, version, patch: { description: "x" } });
      expect(conflicted.statusCode).toBe(409);
      expect(conflicted.json().error.code).toBe("VERSION_CONFLICT");

      // 事务内对象漂移（同一代次内行内容被改）：由服务以 object_conflict 报告。
      fixture.state.failNextCommit = { kind: "object_conflict", roleId: "analyst" } as WalRoleRouteWriteOutcome;
      const objectConflict = await patchRole(app, "analyst", {
        dryRun: false,
        version: await walVersion(),
        patch: { description: "x" }
      });
      expect(objectConflict.statusCode, objectConflict.payload).toBe(409);
      expect(objectConflict.json().error.code).toBe("OBJECT_TARGET_CHANGED");
    } finally {
      await app.close();
    }
  });

  it("tells the owner to revoke historical credentials when the shared-role first grant is refused", async () => {
    const app = await buildRoleApp();
    try {
      fixture.state.failNextCommit = {
        kind: "not_committed",
        operationId: randomUUID(),
        reason: "JOINT_COMMIT_REJECTED"
      };
      const response = await patchRole(app, "analyst", {
        dryRun: false,
        version: await walVersion(),
        patch: { description: "denied by WAL joint commit" }
      });
      expect(response.statusCode).toBe(409);
      expect(response.json().error).toMatchObject({
        code: "JOINT_COMMIT_REJECTED",
        message: expect.stringContaining("吊销")
      });
      expect(fixture.state.policyRev).toBe(1);
    } finally {
      await app.close();
    }
  });

  it("holds the owner gate for ops-carrying patches", async () => {
    const app = await buildRoleApp();
    try {
      ownerVerdicts.queue.push("deny");
      const res = await patchRole(app, "analyst", {
        dryRun: false,
        patch: {
          allow: {
            tools: ["wiki_search"],
            ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["warehouse"] }]
          }
        }
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("OWNER_REQUIRED");
      expect(fixture.state.commands).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("preserves the governance gate block before any commit", async () => {
    const app = await buildRoleApp();
    try {
      gateVerdicts.queue.push("block");
      const res = await patchRole(app, "analyst", { dryRun: false, patch: { description: "blocked" } });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe("GOVERNANCE_GATE_BLOCKED");
      expect(res.json().error.detail.gate.decision).toBe("block");
      expect(fixture.state.commands).toEqual([]);
    } finally {
      await app.close();
    }
  });
});

describe("REQ-0389 全量 WAL 入口 — 保存无损、残缺保护与未分类工具边界", () => {
  function seedRoles(roles: Record<string, YamlRole>) {
    fixture.applyExternal((config) => {
      config.roles = { ...(config.roles ?? {}), ...roles };
    });
  }

  it("仅改备注保留 gov_semantic_publish 字面量与 tools 顺序（预览与提交候选一致）", async () => {
    seedRoles({ ops_wiki: WAL_OPS_WIKI_ROLE });
    const app = await buildRoleApp();
    try {
      const version = await walVersion();
      const dry = await patchRole(app, "ops_wiki", { dryRun: true, patch: { description: "WAL description" } });
      expect(dry.statusCode, dry.payload).toBe(200);
      expect(dry.json().data.proposedYaml).toContain("gov_semantic_publish");
      expect(dry.json().data.proposedYaml).not.toContain("ops_semantic_publish");
      expect(fixture.state.commands).toHaveLength(0);

      const commit = await patchRole(app, "ops_wiki", {
        dryRun: false,
        version,
        patch: { description: "WAL description" }
      });
      expect(commit.statusCode, commit.payload).toBe(200);
      const stored = fixture.state.config.roles?.ops_wiki;
      expect(stored?.description).toBe("WAL description");
      expect(stored?.allow).toEqual(WAL_OPS_WIKI_ROLE.allow);
      expect(stored?.allow?.tools).toEqual(["sl_validate", "wiki_search"]);
      expect((stored?.allow?.ops?.[0]?.tools as string[])).toEqual(["gov_semantic_publish"]);

      const command = fixture.state.commands.at(-1)!;
      expect(command.changedRole?.allow).toEqual(WAL_OPS_WIKI_ROLE.allow);
      expect(command.candidateConfig.roles?.ops_wiki.allow).toEqual(WAL_OPS_WIKI_ROLE.allow);
    } finally {
      await app.close();
    }
  });

  it("对象模式 description-only 预演绑定与提交使用同一字面量候选", async () => {
    seedRoles({ ops_wiki: WAL_OPS_WIKI_ROLE });
    const app = await buildRoleApp();
    try {
      const detail = await app.inject({ method: "GET", url: "/api/admin/roles/ops_wiki" });
      expect(detail.statusCode, detail.payload).toBe(200);
      const baseObjectVersion = detail.json().data.baseObjectVersion as string;
      expect(baseObjectVersion).toBeTruthy();
      const dry = await patchRole(app, "ops_wiki", {
        dryRun: true,
        baseObjectVersion,
        patch: { description: "Object mode rename" }
      });
      expect(dry.statusCode, dry.payload).toBe(200);
      expect(dry.json().data.proposedYaml).toContain("gov_semantic_publish");
      expect(dry.json().data.proposedYaml).not.toContain("ops_semantic_publish");
      const previewToken = dry.json().data.previewToken as string;
      const operationId = randomUUID();
      const commit = await patchRole(app, "ops_wiki", {
        dryRun: false,
        baseObjectVersion,
        previewToken,
        operationId,
        patch: { description: "Object mode rename" }
      });
      expect(commit.statusCode, commit.payload).toBe(200);
      expect(fixture.state.config.roles?.ops_wiki.allow).toEqual(WAL_OPS_WIKI_ROLE.allow);
    } finally {
      await app.close();
    }
  });

  it("省略 tools 的残缺 patch.allow 在预演与提交均返回 400，零写入", async () => {
    seedRoles({ ops_wiki: WAL_OPS_WIKI_ROLE });
    const app = await buildRoleApp();
    try {
      const version = await walVersion();
      for (const dryRun of [true, false]) {
        const res = await patchRole(app, "ops_wiki", {
          dryRun,
          ...(dryRun ? {} : { version }),
          patch: { description: "edited", allow: {} }
        });
        expect(res.statusCode, res.payload).toBe(400);
        expect(res.json().error.code).toBe("BAD_REQUEST");
      }
      expect(fixture.state.commands).toHaveLength(0);
      expect(fixture.state.config.roles?.ops_wiki).toEqual(WAL_OPS_WIKI_ROLE);
    } finally {
      await app.close();
    }
  });

  it("显式编辑 tools 时未改的 ops 保留字面量；显式编辑 ops 时按现行规则规范化", async () => {
    seedRoles({ ops_wiki: WAL_OPS_WIKI_ROLE });
    const app = await buildRoleApp();
    try {
      const editedTools = {
        description: "Shorter tools",
        allow: {
          connections: ["warehouse"],
          tableSelectors: [
            { connection: "warehouse", schema: "fin", names: ["fin_ledger"], row_access: "all" }
          ],
          tools: ["sl_validate"]
        }
      };
      const first = await patchRole(app, "ops_wiki", { dryRun: false, patch: editedTools });
      expect(first.statusCode, first.payload).toBe(200);
      expect(fixture.state.config.roles?.ops_wiki.allow?.tools).toEqual(["sl_validate"]);
      expect((fixture.state.config.roles?.ops_wiki.allow?.ops?.[0]?.tools as string[]))
        .toEqual(["gov_semantic_publish"]);

      const editedOps = {
        description: "Edited ops",
        allow: {
          connections: ["warehouse"],
          tableSelectors: [
            { connection: "warehouse", schema: "fin", names: ["fin_ledger"], row_access: "all" }
          ],
          tools: ["sl_validate"],
          ops: [
            { tools: ["gov_semantic_publish"], asset_kinds: ["semantic", "publish"], connections: ["warehouse", "warehouse_backup"] }
          ]
        }
      };
      const second = await patchRole(app, "ops_wiki", { dryRun: false, patch: editedOps });
      expect(second.statusCode, second.payload).toBe(200);
      expect((fixture.state.config.roles?.ops_wiki.allow?.ops?.[0]?.tools as string[]))
        .toEqual(["ops_semantic_publish"]);
    } finally {
      await app.close();
    }
  });

  it("含历史未分类工具的角色仅改备注成功并保留原 allow；显式编辑仍含未分类项返回 400", async () => {
    seedRoles({ unknown_wal_role: WAL_UNKNOWN_TOOL_ROLE });
    const app = await buildRoleApp();
    try {
      const version = await walVersion();
      const dry = await patchRole(app, "unknown_wal_role", { dryRun: true, patch: { description: "renamed" } });
      expect(dry.statusCode, dry.payload).toBe(200);
      expect(dry.json().data.proposedYaml).toContain("unknown_custom_x");
      const commit = await patchRole(app, "unknown_wal_role", {
        dryRun: false,
        version,
        patch: { description: "renamed" }
      });
      expect(commit.statusCode, commit.payload).toBe(200);
      expect(fixture.state.config.roles?.unknown_wal_role.description).toBe("renamed");
      expect(fixture.state.config.roles?.unknown_wal_role.allow).toEqual(WAL_UNKNOWN_TOOL_ROLE.allow);
      expect(fixture.state.config.roles?.unknown_wal_role.allow?.tools)
        .toEqual(["lucy_query", "unknown_custom_x"]);

      const rejected = await patchRole(app, "unknown_wal_role", {
        dryRun: true,
        patch: {
          description: "still unknown",
          allow: {
            connections: ["warehouse"],
            tableSelectors: [
              { connection: "warehouse", schema: "fin", names: ["fin_ledger"], row_access: "all" }
            ],
            tools: ["lucy_query", "unknown_custom_x"]
          }
        }
      });
      expect(rejected.statusCode, rejected.payload).toBe(400);
      expect(rejected.json().error.code).toBe("INVALID_ROLE");
    } finally {
      await app.close();
    }
  });

  it("预演后授权被令牌外写者变更，旧版本提交 409 且不覆盖新权限", async () => {
    seedRoles({ ops_wiki: WAL_OPS_WIKI_ROLE });
    const app = await buildRoleApp();
    try {
      const version = await walVersion();
      const dry = await patchRole(app, "ops_wiki", { dryRun: true, patch: { description: "stale" } });
      expect(dry.statusCode, dry.payload).toBe(200);

      fixture.applyExternal((config) => {
        const roles = config.roles ?? {};
        const current = roles.ops_wiki;
        roles.ops_wiki = {
          ...current,
          allow: { ...current.allow, tools: ["sl_validate"] }
        };
        config.roles = roles;
      });

      const commit = await patchRole(app, "ops_wiki", {
        dryRun: false,
        version,
        patch: { description: "stale" }
      });
      expect(commit.statusCode).toBe(409);
      expect(commit.json().error.code).toBe("VERSION_CONFLICT");
      expect(fixture.state.config.roles?.ops_wiki.description).toBe("Original ops wiki");
      expect(fixture.state.config.roles?.ops_wiki.allow?.tools).toEqual(["sl_validate"]);
      expect(fixture.state.commands).toHaveLength(0);
    } finally {
      await app.close();
    }
  });
});

describe("REQ-0171 T09 full route slice — create / delete / copy through the WAL port", () => {
  it("creates a role through the WAL port, then refuses ROLE_ID_TAKEN", async () => {
    const app = await buildRoleApp();
    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/admin/roles",
        payload: { dryRun: false, roleId: "ops_reader", role: { description: "ops reader", allow: { tools: ["wiki_search"] } } }
      });
      expect(res.statusCode, res.payload).toBe(200);
      const data = res.json().data;
      expect(data).toMatchObject({ status: "committed", written: true, runtimeAck: true, policyRev: 2 });
      expect(data.role.id).toBe("ops_reader");
      const command = fixture.state.commands[0];
      expect(command.kind).toBe("create");
      expect(command.previousRole).toBeUndefined();
      expect(command.changedRole?.description).toBe("ops reader");

      const again = await app.inject({
        method: "POST",
        url: "/api/admin/roles",
        payload: { dryRun: false, roleId: "ops_reader", role: { description: "x", allow: { tools: ["wiki_search"] } } }
      });
      expect(again.statusCode).toBe(409);
      expect(again.json().error.code).toBe("ROLE_ID_TAKEN");
    } finally {
      await app.close();
    }
  });

  it("delete retires the id; a later create hits ROLE_ID_RETIRED", async () => {
    const app = await buildRoleApp();
    try {
      const del = await app.inject({ method: "DELETE", url: "/api/admin/roles/free_role", payload: { dryRun: false } });
      expect(del.statusCode, del.payload).toBe(200);
      expect(del.json().data).toMatchObject({ status: "committed", runtimeAck: true });
      expect(fixture.state.commands[0].kind).toBe("delete");
      expect(fixture.state.commands[0].changedRole).toBeUndefined();
      expect(fixture.state.commands[0].previousRole).toEqual(FREE_ROLE);
      expect(fixture.state.commands[0].changedAgentIds).toEqual([]);

      const recreate = await app.inject({
        method: "POST",
        url: "/api/admin/roles",
        payload: { dryRun: false, roleId: "free_role", role: { description: "again", allow: { tools: ["wiki_search"] } } }
      });
      expect(recreate.statusCode).toBe(409);
      expect(recreate.json().error.code).toBe("ROLE_ID_RETIRED");
    } finally {
      await app.close();
    }
  });

  it("preserves ROLE_IN_USE and the protected-role contract on delete", async () => {
    const app = await buildRoleApp();
    try {
      const inUse = await app.inject({ method: "DELETE", url: "/api/admin/roles/analyst", payload: { dryRun: false } });
      expect(inUse.statusCode).toBe(409);
      expect(inUse.json().error.code).toBe("ROLE_IN_USE");
      expect(inUse.json().error.detail.users.map((u: { id: string }) => u.id)).toEqual(["agent-1"]);

      const protectedRole = await app.inject({ method: "DELETE", url: "/api/admin/roles/lucy_admin", payload: { dryRun: false } });
      expect(protectedRole.statusCode).toBe(403);
      expect(protectedRole.json().error.code).toBe("PROTECTED_ROLE");
      expect(fixture.state.commands).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("copies a template-sourced role; the lucy_config copy contract keeps its owner restriction", async () => {
    const app = await buildRoleApp();
    try {
      const copied = await app.inject({
        method: "POST",
        url: "/api/admin/roles/wiki_only/copy",
        payload: { dryRun: false, newRoleId: "wiki_clone" }
      });
      expect(copied.statusCode, copied.payload).toBe(200);
      expect(copied.json().data.role.tools).toContain("wiki_search");
      expect(copied.json().data.role.role.allow.tools).toContain("wiki_search");
      const copyCommand = fixture.state.commands[0];
      expect(copyCommand.kind).toBe("copy");
      expect(copyCommand.copySourceRoleId).toBe("wiki_only");
      expect(copyCommand.changedRole?.allow?.tools).toContain("wiki_search");

      ownerVerdicts.queue.push("deny");
      const denied = await app.inject({
        method: "POST",
        url: "/api/admin/roles/lucy_config/copy",
        payload: { dryRun: false, newRoleId: "ops_clone" }
      });
      expect(denied.statusCode, denied.payload).toBe(403);
      expect(fixture.state.commands.length).toBe(1);

      const allowed = await app.inject({
        method: "POST",
        url: "/api/admin/roles/lucy_config/copy",
        payload: {
          dryRun: false,
          newRoleId: "ops_clone",
          role: {
            description: "配置运维克隆",
            allow: {
              ops: [
                { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["warehouse"] },
                { tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"], connections: ["warehouse"] }
              ]
            }
          }
        }
      });
      expect(allowed.statusCode, allowed.payload).toBe(200);
      expect(allowed.json().data.status).toBe("committed");
      const opsCommand = fixture.state.commands.at(-1)!;
      expect(opsCommand.kind).toBe("copy");
      expect(opsCommand.changedRole?.allow?.ops?.every((grant) => grant.connections?.includes("warehouse"))).toBe(true);
    } finally {
      await app.close();
    }
  });
});

describe("REQ-0171 T09 full route slice — profile coexistence", () => {
  it("old narrow toggle keeps ownership of PATCH when only it is wired", async () => {
    // 旧测试开关：PATCH 仍被窄剖面拒绝除 description 外的一切字段。
    const narrow: SplitWalRoleWritePort = {
      readSnapshot: async () => {
        const read = await fixture.port.readSnapshot();
        if (read.status !== "ok") return undefined;
        const { config, raw, version, mtimeMs, policyRev } = read.snapshot;
        return { config, raw, version, mtimeMs, policyRev };
      },
      commitDescriptionPatch: vi.fn(async () => ({ kind: "authority_unavailable" }) as never),
      reconcilePendingReceipt: vi.fn(async () => true),
      close: vi.fn()
    };
    const app = await buildRoleApp({ splitWalRoleWrite: narrow });
    try {
      const res = await patchRole(app, "analyst", {
        dryRun: false,
        version: "wal-1-0000",
        patch: { description: "x", allow: { tools: ["wiki_search"] } }
      });
      expect(res.statusCode).toBe(400);
      // 与旧窄剖面完全一致的封闭面口径。
      expect(res.json().error.message).toBe("patch.allow is not editable");
      expect(narrow.commitDescriptionPatch).not.toHaveBeenCalled();
      // 窄剖面独占 PATCH 时 full port 完全不接收命令。
      expect(fixture.state.commands).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("legacy defaults preserved when no WAL option is wired", async () => {
    // 无 WAL 接线：PATCH 走既有 legacy 文件路径（以陈旧 YAML 为准）。
    const app = await buildRoleApp({});
    try {
      const detail = await app.inject({ method: "GET", url: "/api/admin/roles/analyst" });
      expect(detail.statusCode, detail.payload).toBe(200);
      expect(detail.json().data.role.description).toBe("YAML stale");
      const list = await app.inject({ method: "GET", url: "/api/admin/roles" });
      expect(list.statusCode).toBe(200);
      expect(list.json().data.roles.map((row: { id: string }) => row.id)).toContain("analyst");
    } finally {
      await app.close();
    }
  });
});
