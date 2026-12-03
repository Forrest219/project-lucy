/**
 * REQ-0171 T09 × REQ-0161 §5.2 — 可选类型化 Agent WAL 路由端口（WalAgentRoutePort）。
 *
 * 代表测程（真实 HTTP API + app.inject；沙箱不允许 listen）：
 *  - WAL 模式下 GET 列表/详情与 POST/PATCH/DELETE 的「校验、复读、回读含版本」全部
 *    取自已验证 WAL 快照；port 收不到未验证请求（持久仅在 owner/生命周期复核后调用）。
 *  - 解析失败 → 503 ACCESS_AUTHORITY_UNAVAILABLE（静默回落 access.yaml 被认为是失败）。
 *  - 持久拒绝由链路精确映射（不部分写入、不静默回落文件写）。
 *  - Agent 删除把已知吊销集随同一变更交给 port；不在旧审计库落 revoked_tokens。
 *  - 未挂端口为逐字节相同的旧行为（POST 仍写 access.yaml）。
 *  - 认领身份：经验证的客户端 UUID（或服务器 UUID）是唯一 operationId，随
 *    失败/提交应答回传；规范请求摘要不派生字段时间（revokedAt）影响；
 *    持久回执的 replay 早于任何现行对象校验，绝不读 legacy 审计回执。
 *
 * 注：本切片对对象协议（RACS/共同提交语义面）的裁决在 wal-joint-rows.test.ts；
 * 这里覆盖既有的 legacy 协议路由行为。
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { stringifySafe } from "../yaml-safe.js";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";
import { invalidateAccessConfigCache } from "../proxy/identity.js";
import { resetAuthorizationWriteLivenessForTests } from "../runtime/authorization-write-liveness.js";
import { resetDisplayGenerationsForTests } from "../display-generation.js";
import {
  resetDisplaySnapshotsForTests,
  startDisplayReconciler,
  stopDisplayReconciler
} from "../display-snapshot.js";
import { requireWebuiAuthHook } from "../auth/guard.js";
import { rolesAgentRequestDigest } from "../admin/access-roles-agent-concurrent-edit.js";
import { stableWalOperationActorKey } from "../security/request-actor.js";
import {
  buildRacsReceipt,
  embedRacsReceiptInSummary,
  mergeTerminalIntoRacsReceipt,
  racsIdempotencyKey
} from "../admin/access-write-status.js";
import { computeAgentBaseObjectVersion, serializeBaseObjectVersion } from "../admin/access-object-version.js";
import {
  agentCommitTestHooks,
  agentStatisticsDisplayTestState,
  registerAgentRoutes,
  type WalAgentPersistInput,
  type WalAgentPersistResult,
  type WalAgentRoutePort,
  type WalAgentSnapshot,
  type YamlAccessConfig,
  type YamlUser
} from "../admin/agents.js";

/** 回放/认领去重用的可播种审计行；播种为空时等价空库。 */
const auditSeeds = vi.hoisted(() => ({
  /** 按 `SELECT ... WHERE idempotency_key = ?` 召回的已提交回执行。 */
  racsRowsByOperation: new Map<string, { id: number; new_summary: string | null }>(),
  /** `SELECT write_status, ... WHERE id = ?` 的终态行。 */
  racsTerminalById: new Map<number, { write_status: string; new_summary: string | null; error_reason: string | null }>()
}));

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => {
    const base = createEmptyAuditDbStub();
    return {
      prepare: vi.fn((sql: string) => {
        if (sql.includes("FROM config_change_log") && sql.includes("idempotency_key = ?")) {
          return { get: vi.fn((...args: unknown[]) => auditSeeds.racsRowsByOperation.get(String(args[0]))), all: vi.fn(() => []), run: vi.fn(() => ({ lastInsertRowid: 1 })) };
        }
        if (sql.includes("write_status") && sql.includes("WHERE id = ?")) {
          return { get: vi.fn((...args: unknown[]) => auditSeeds.racsTerminalById.get(Number(args[0]))), all: vi.fn(() => []), run: vi.fn(() => ({ lastInsertRowid: 1 })) };
        }
        return base.prepare(sql);
      }),
      exec: base.exec,
      pragma: base.pragma,
      transaction: base.transaction
    };
  }),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const ACCESS_YAML_REL = path.join("webui", "config", "access.yaml");

const FILE_ACCESS_YAML = `roles:
  analyst:
    description: Analyst
    allow:
      connections: [mysql-aliyun]
      tools: [lucy_query]
users:
  - id: file_only_agent
    name: 文件时代 Agent
    enabled: true
    roles: [analyst]
    tokens: []
defaults:
  deny_tools: [sql_execution]
`;

/** WAL 头部对应的权威文档：与 access.yaml 故意不同（wal_only_agent 只在 WAL）。 */
const WAL_HEAD_YAML = `roles:
  analyst:
    description: Analyst
    allow:
      connections: [mysql-aliyun]
      tools: [lucy_query]
users:
  - id: wal_only_agent
    name: WAL 时代 Agent
    enabled: true
    roles: [analyst]
    tokens:
      - label: device-a
        hash: sha256:${"5".repeat(64)}
        created: "2026-01-01T00:00:00.000Z"
defaults:
  deny_tools: [sql_execution]
`;

let projectRoot: string;
let savedEnv: Record<string, string | undefined>;
const ENV_KEYS = ["KTX_PROJECT_ROOT", "LUCY_WEBUI_AUTH"] as const;

let app: FastifyInstance | undefined;
let walState: { raw: string; rev: number; version: string };
let persistLog: WalAgentPersistInput[];
let failNextPersist: ((input: WalAgentPersistInput) => WalAgentPersistResult) | null;
let forceSnapshotUnavailable: boolean;
/** 内存 claims 核：模拟 WAL service.replay 的持久认领/回执。 */
let fakeClaims: Map<string, { actor: string; requestDigest: string; policyRev: number; runtimeAck: boolean; notCommitted?: boolean }>;

function walVersion(raw: string, rev: number): string {
  return `wal-${rev}-${createHash("sha256").update(raw).digest("hex").slice(0, 16)}`;
}

function parseWalConfig(raw: string): YamlAccessConfig {
  const config = parse(raw) as YamlAccessConfig;
  if (!config.users) config.users = [];
  return config;
}

function resetWalState(raw = WAL_HEAD_YAML): void {
  walState = { raw, rev: 1, version: walVersion(raw, 1) };
}

/** 真实摄入请求同步的单写者替身：严格 CAS、合并候选并随同一变更收起吊销；claims 仲裁与真实 service.replay 同形。 */
function fakeWalPort(): WalAgentRoutePort {
  return {
    async readSnapshot() {
      if (forceSnapshotUnavailable) return null;
      return { config: parseWalConfig(walState.raw), raw: walState.raw, version: walState.version } satisfies WalAgentSnapshot as WalAgentSnapshot;
    },
    async replayAgentWrite(identity) {
      expect(identity.operationId).toMatch(/^[0-9a-f-]{36}$/);
      expect(identity.requestDigest).toMatch(/^[0-9a-f]{64}$/);
      expect(identity.actor.length).toBeGreaterThan(0);
      const claim = fakeClaims.get(identity.operationId);
      if (!claim) return { kind: "none" } as const;
      if (claim.actor !== identity.actor) return { kind: "actor_mismatch" } as const;
      if (claim.requestDigest !== identity.requestDigest) return { kind: "payload_mismatch" } as const;
      if (claim.notCommitted) return { kind: "not_committed" } as const;
      return {
        kind: "replayed",
        operationId: identity.operationId,
        policyRev: claim.policyRev,
        runtimeAck: claim.runtimeAck,
        receipt: { operationId: identity.operationId, policyRev: claim.policyRev, runtimeAck: claim.runtimeAck }
      } as const;
    },
    async persistValidatedCandidate(input) {
      // 认领契约：经验证的 UUID operationId + 规范请求摘要（64-hex），绝非 legacy 审计幂等键。
      expect(input.operationId).toMatch(/^[0-9a-f-]{36}$/);
      expect(input.operationId.startsWith("racs-v1:")).toBe(false);
      expect(input.requestDigest).toMatch(/^[0-9a-f]{64}$/);
      if (failNextPersist) {
        const refusal = failNextPersist(input);
        failNextPersist = null;
        return refusal;
      }
      persistLog.push(input);
      // commit 前再仲裁：同 operationId 已有持久认领时,与真实 service 一样按
      // actor+payload 一致回放（不移动修订号）,否则冲突拒绝。
      const prior = fakeClaims.get(input.operationId);
      if (prior && !prior.notCommitted) {
        const actorKey = stableWalOperationActorKey(input.actor);
        if (prior.actor !== actorKey || prior.requestDigest !== input.requestDigest) {
          return { status: "refused", operationId: input.operationId, statusCode: 409, code: "OPERATION_CONFLICT", message: "操作标识冲突,请更换 operationId 重试。" };
        }
        return {
          status: "committed",
          operationId: input.operationId,
          snapshot: { config: parseWalConfig(walState.raw), raw: walState.raw, version: walState.version },
          policyVersion: `wal-${walState.rev}`,
          policyRuntimeAck: prior.runtimeAck,
          runtimeAck: prior.runtimeAck
        };
      }
      const expected = input.expectedSnapshot;
      if (expected.version !== walState.version || expected.raw !== walState.raw) {
        return {
          status: "refused",
          operationId: input.operationId,
          statusCode: 409,
          code: "VERSION_CONFLICT",
          message: "yaml has been modified by another source, please refresh"
        };
      }
      const config = parseWalConfig(walState.raw);
      // 合并语义与路由侧 `mergeConfigWithAgent` 对齐：upsert 按 id 原位替换（缺失追加）；
      // 删除（agent 为 null）以审计意图 targetId 为移除目标。
      let users: YamlUser[];
      if (input.agent === null) {
        users = config.users.filter((user) => user.id !== input.audit.targetId);
      } else {
        users = [...config.users];
        const index = users.findIndex((user) => user.id === input.agent!.id);
        if (index === -1) users.push(input.agent);
        else users[index] = input.agent;
      }
      const nextConfig: YamlAccessConfig = { ...config, users };
      const nextRaw = stringifySafe(nextConfig, { lineWidth: 0 });
      walState = { raw: nextRaw, rev: walState.rev + 1, version: walVersion(nextRaw, walState.rev + 1) };
      fakeClaims.set(input.operationId, {
        actor: stableWalOperationActorKey(input.actor),
        requestDigest: input.requestDigest,
        policyRev: walState.rev,
        runtimeAck: false
      });
      return {
        status: "committed",
        operationId: input.operationId,
        snapshot: { config: nextConfig, raw: nextRaw, version: walState.version },
        policyVersion: `wal-${walState.rev}`,
        policyRuntimeAck: false,
        runtimeAck: false,
        candidateDigest: createHash("sha256").update(nextRaw).digest("hex").slice(0, 64),
        effectiveDigest: createHash("sha256").update(nextRaw).digest("hex").slice(0, 64)
      };
    }
  };
}

async function buildApp(port?: WalAgentRoutePort): Promise<FastifyInstance> {
  const instance = Fastify({ logger: false });
  instance.addHook("onRequest", requireWebuiAuthHook); // 与 index.ts:1213 同挂点
  registerAgentRoutes(instance, port);
  await instance.ready();
  return instance;
}

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-agents-wal-port-"));
  await mkdir(path.dirname(path.join(projectRoot, ACCESS_YAML_REL)), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "name: wal-port-fixture\n");
  await writeFile(path.join(projectRoot, ACCESS_YAML_REL), FILE_ACCESS_YAML);
  savedEnv = {};
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_WEBUI_AUTH = "off";
  resetDisplayGenerationsForTests();
  resetDisplaySnapshotsForTests();
  await startDisplayReconciler({ fullDigestIntervalMs: 60_000 });
  resetWalState();
  auditSeeds.racsRowsByOperation.clear();
  auditSeeds.racsTerminalById.clear();
  fakeClaims = new Map();
  persistLog = [];
  failNextPersist = null;
  forceSnapshotUnavailable = false;
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  stopDisplayReconciler();
  resetDisplayGenerationsForTests();
  resetDisplaySnapshotsForTests();
  resetAuthorizationWriteLivenessForTests();
  agentStatisticsDisplayTestState.reset();
  agentCommitTestHooks.afterCapture = null;
  agentCommitTestHooks.beforeResponse = null;
  invalidateAccessConfigCache();
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  await rm(projectRoot, { recursive: true, force: true });
});

describe("GET 代表（WAL 快照是 Agent 唯一权威）", () => {
  it("列表 200：行与 version 全部来自已验证 WAL 快照，而非 access.yaml", async () => {
    app = await buildApp(fakeWalPort());
    const response = await app.inject({ method: "GET", url: "/api/admin/agents" });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.version).toBe(walState.version);
    expect(body.data.version).toMatch(/^wal-1-[0-9a-f]{16}$/); // wal 头部版本，而非文件 mtime-hash
    const ids = body.data.agents.map((agent: { id: string }) => agent.id);
    expect(ids).toEqual(["wal_only_agent"]);
    expect(ids).not.toContain("file_only_agent");
  });

  it("详情 200：WAL 中的 Agent 可读并携带 WAL version；文件期 Agent 404", async () => {
    app = await buildApp(fakeWalPort());
    const detail = await app.inject({ method: "GET", url: "/api/admin/agents/wal_only_agent" });
    expect(detail.statusCode).toBe(200);
    const body = detail.json();
    expect(body.ok).toBe(true);
    expect(body.data.agent.id).toBe("wal_only_agent");
    expect(body.data.version).toBe(walState.version);
    expect(body.data.baseObjectVersion).toBeTruthy();

    const fileEra = await app.inject({ method: "GET", url: "/api/admin/agents/file_only_agent" });
    expect(fileEra.statusCode).toBe(404);
    expect(fileEra.json().error.code).toBe("AGENT_NOT_FOUND");
  });

  it("名册视图（view=roster）同样只绑定 WAL 快照与版本", async () => {
    app = await buildApp(fakeWalPort());
    const response = await app.inject({ method: "GET", url: "/api/admin/agents?view=roster" });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.version).toBe(walState.version);
    expect(body.data.agents.map((agent: { id: string }) => agent.id)).toEqual(["wal_only_agent"]);
  });

  it("快照未被验可：GET 列表/详情 503 ACCESS_AUTHORITY_UNAVAILABLE，且绝不回落 access.yaml", async () => {
    forceSnapshotUnavailable = true;
    app = await buildApp(fakeWalPort());
    const list = await app.inject({ method: "GET", url: "/api/admin/agents" });
    expect(list.statusCode).toBe(503);
    expect(list.json().error.code).toBe("ACCESS_AUTHORITY_UNAVAILABLE");
    expect(persistLog).toHaveLength(0);

    const detail = await app.inject({ method: "GET", url: "/api/admin/agents/file_only_agent" });
    expect(detail.statusCode).toBe(503);
  });
});

describe("写代表（持久唯一经由 port，早于它的副作用为 0）", () => {
  it("POST 创建：精确期望快照 + 服务端可信 actor + 既有审计意图 + Agent 终态候选交给 port", async () => {
    app = await buildApp(fakeWalPort());
    const beforeVersion = walState.version;
    const fileBefore = await readFile(path.join(projectRoot, ACCESS_YAML_REL), "utf-8");
    const response = await app.inject({
      method: "POST",
      url: "/api/admin/agents",
      payload: {
        dryRun: false,
        agent: { id: "wal_new_agent", name: "WAL 新 Agent", roles: ["analyst"] }
      }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.written).toBe(true);
    expect(body.data.agent?.id ?? body.data.after?.agent?.id).toBe("wal_new_agent");

    expect(persistLog).toHaveLength(1);
    const input = persistLog[0];
    expect(input.expectedSnapshot.version).toBe(beforeVersion);
    expect(input.expectedSnapshot.raw).toBe(WAL_HEAD_YAML);
    expect(input.projectRoot).toBe(projectRoot);
    expect(input.actor.actorType).toBe("ui_admin"); // 服务端可信 actor，非客户端字段
    expect(input.audit.changeType).toBe("agent_create");
    expect(input.audit.targetId).toBe("wal_new_agent");
    expect(input.agent?.id).toBe("wal_new_agent");
    expect(input.agent?.roles).toEqual(["analyst"]);
    expect(input.revokeTokens).toEqual([]);

    // 持久后读回仍是 WAL（且 access.yaml 未被触碰）。
    expect(await readFile(path.join(projectRoot, ACCESS_YAML_REL), "utf-8")).toBe(fileBefore);
    const detail = await app.inject({ method: "GET", url: "/api/admin/agents/wal_new_agent" });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data.agent.name).toBe("WAL 新 Agent");
  });

  it("PATCH 改 note：候选精确反映补丁；回读版本前进", async () => {
    app = await buildApp(fakeWalPort());
    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/agents/wal_only_agent",
      payload: { dryRun: false, patch: { note: "WAL 批注" } }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.written).toBe(true);
    expect(persistLog).toHaveLength(1);
    const input = persistLog[0];
    expect(input.audit.changeType).toBe("agent_patch");
    expect(input.agent?.note).toBe("WAL 批注");
    expect(input.agent?.id).toBe("wal_only_agent");
    const detail = await app.inject({ method: "GET", url: "/api/admin/agents/wal_only_agent" });
    expect(detail.json().data.agent.note).toBe("WAL 批注");
    expect(detail.json().data.version).toBe(walState.version);
  });

  it("DELETE：Agent 终态候选为 null，已知吊销集随同一变更交给 port，旧审计库零写入", async () => {
    app = await buildApp(fakeWalPort());
    const fileBefore = await readFile(path.join(projectRoot, ACCESS_YAML_REL), "utf-8");
    const response = await app.inject({
      method: "DELETE",
      url: "/api/admin/agents/wal_only_agent",
      payload: {}
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.written).toBe(true);
    expect(persistLog).toHaveLength(1);
    const input = persistLog[0];
    expect(input.audit.changeType).toBe("agent_delete");
    expect(input.agent).toBeNull();
    expect(input.revokeTokens).toEqual([
      { tokenHash: `sha256:${"5".repeat(64)}`, revokedAt: expect.any(String), reason: "agent_deleted" }
    ]);
    expect(await readFile(path.join(projectRoot, ACCESS_YAML_REL), "utf-8")).toBe(fileBefore);
    const detail = await app.inject({ method: "GET", url: "/api/admin/agents/wal_only_agent" });
    expect(detail.statusCode).toBe(404);
  });

  it("port 精确拒绝：PATCH 原样转递 409 / code / detail，WAL 头不变、文件不变", async () => {
    app = await buildApp(fakeWalPort());
    failNextPersist = () => ({
      status: "refused",
      statusCode: 409,
      code: "WAL_CAS_CONFLICT",
      message: "期望快照已不再为头，重读后重试。",
      detail: { conflictKind: "head_changed", current: "wal-9", requested: "wal-1" }
    });
    const beforeState = { ...walState };
    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/agents/wal_only_agent",
      payload: { dryRun: false, patch: { note: "不应持久" } }
    });
    expect(response.statusCode).toBe(409);
    const body = response.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("WAL_CAS_CONFLICT");
    expect(body.error.detail).toEqual({ conflictKind: "head_changed", current: "wal-9", requested: "wal-1" });
    expect(walState).toEqual(beforeState);
    expect(persistLog).toHaveLength(0); // 拒绝不是成功持久
  });

  it("port CAS：同端另一次移动后旧期望快照被拒绝（不部分写入）", async () => {
    const port = fakeWalPort();
    app = await buildApp(port);
    const staleExpected: WalAgentPersistInput = {
      projectRoot,
      operationId: "9f2b7e2a-1c2d-4b3c-8e9f-1a2b3c4d5e6f",
      requestDigest: "a".repeat(64),
      expectedSnapshot: {
        config: parseWalConfig(WAL_HEAD_YAML),
        raw: WAL_HEAD_YAML,
        version: walVersion(WAL_HEAD_YAML, 1)
      },
      actor: {
        actorId: "local-admin",
        actorType: "ui_admin",
        accountUid: null,
        role: "owner",
        authMode: "open",
        sessionId: null,
        requestId: null,
        actorIp: null
      },
      audit: { enabled: true, changeType: "agent_patch", targetId: "wal_only_agent" },
      agent: null,
      revokeTokens: []
    };
    // 先由合法流程移动一次头
    const ok = await app.inject({ method: "PATCH", url: "/api/admin/agents/wal_only_agent", payload: { dryRun: false, patch: { note: "head 前进" } } });
    expect(ok.statusCode).toBe(200);
    // 后端直接调用同一 port 用旧期望快照 → 精确拒绝
    const refusal = await port.persistValidatedCandidate(staleExpected);
    expect(refusal.status).toBe("refused");
    if (refusal.status === "refused") expect(refusal.code).toBe("VERSION_CONFLICT");
  });

describe("WAL 认领身份与持久回执 replay（早于对象校验，绝不读 legacy 回执）", () => {
  function walPatchDigest(body: Record<string, unknown>, agentId = "wal_only_agent") {
    return rolesAgentRequestDigest({
      ...body,
      patch: { objectKind: "agent", action: "patch", agentId, change: body.patch, version: body.version, override: body.override }
    });
  }

  function racsBodyFor(userId: string, overrides: Record<string, unknown> = {}) {
    const walUser = parseWalConfig(walState.raw).users.find((user) => user.id === userId)!;
    return {
      dryRun: false,
      baseObjectVersion: serializeBaseObjectVersion(computeAgentBaseObjectVersion(walUser.id, walUser)),
      previewToken: "p".repeat(64),
      operationId: "510a6c2d-2f0d-4f10-9c36-6d4db7d00171",
      patch: { note: "WAL 口径重试" },
      ...overrides
    };
  }

  /** 同步播种 legacy 审计行 —— 用来证明 WAL 模式绝不读它。 */
  function seedLegacyReceipt(operationId: string, body: Record<string, unknown>) {
    const receipt = buildRacsReceipt({
      submitterAccountUid: null,
      submitterActorId: "local-admin",
      objectKind: "agent",
      objectId: "wal_only_agent",
      requestDigest: rolesAgentRequestDigest(body),
      baseObjectVersion: String(body.baseObjectVersion),
      candidateConfigDigest: "c".repeat(64)
    });
    const new_summary = JSON.stringify(embedRacsReceiptInSummary({ label: "wal_only_agent" },
      mergeTerminalIntoRacsReceipt(receipt, { writeStatus: "committed", runtimeAck: true, effectiveDigest: "e".repeat(64) })));
    auditSeeds.racsRowsByOperation.set(racsIdempotencyKey(operationId), { id: 7, new_summary });
    auditSeeds.racsTerminalById.set(7, { write_status: "committed", new_summary, error_reason: null });
  }

  it("同 operationId + 同规范摘要：WAL 持久回执先行回放 200（现行对象已移除也不例外），persist 不再被调用；legacy 审计行未被读取", async () => {
    const body = racsBodyFor("wal_only_agent");
    fakeClaims.set(body.operationId, {
      actor: "open:local-admin",
      requestDigest: walPatchDigest(body),
      policyRev: 7,
      runtimeAck: true
    });
    seedLegacyReceipt(body.operationId, body); // 若误读 legacy，将以 racsReplay 形态应答
    app = await buildApp(fakeWalPort());
    // 模拟历史已删除该 Agent：现行校验若先于回放，这里会以 OBJECT_TARGET_CHANGED 409 告终。
    const withoutUser = WAL_HEAD_YAML.replace(/users:[\s\S]*?(?=defaults:)/, "users: []\n");
    walState = { raw: withoutUser, rev: 9, version: walVersion(withoutUser, 9) };
    const response = await app.inject({ method: "PATCH", url: "/api/admin/agents/wal_only_agent", payload: body });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.replayed).toBe(true);
    expect(data.racsReplay).toBeUndefined();
    expect(data.written).toBe(true);
    expect(data.persisted).toBe(true);
    expect(data.runtimeAck).toBe(true);
    expect(data.operationId).toBe(body.operationId);
    expect(data.policyRev).toBe(7);
    expect(persistLog).toHaveLength(0);
    expect(walState.rev).toBe(9);
  });

  it("同 operationId 不同请求摘要：RACS_IDEMPOTENCY_PAYLOAD_MISMATCH 409", async () => {
    const body = racsBodyFor("wal_only_agent");
    fakeClaims.set(body.operationId, {
      actor: "open:local-admin",
      requestDigest: walPatchDigest({ ...body, patch: { note: "另一个请求" } }),
      policyRev: 7,
      runtimeAck: true
    });
    app = await buildApp(fakeWalPort());
    const response = await app.inject({ method: "PATCH", url: "/api/admin/agents/wal_only_agent", payload: body });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe("RACS_IDEMPOTENCY_PAYLOAD_MISMATCH");
    expect(persistLog).toHaveLength(0);
  });

  it("认领未提交：显式 409 OPERATION_NOT_COMMITTED，绝不升级为成功", async () => {
    app = await buildApp(fakeWalPort());
    const body = racsBodyFor("wal_only_agent", { operationId: "11111111-2222-4333-8444-555555555555" });
    fakeClaims.set(body.operationId, {
      actor: "open:local-admin",
      requestDigest: walPatchDigest(body),
      policyRev: 0,
      runtimeAck: false,
      notCommitted: true
    });
    const blocked = await app.inject({
      method: "PATCH", url: "/api/admin/agents/wal_only_agent",
      payload: body
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe("OPERATION_NOT_COMMITTED");
    expect(persistLog).toHaveLength(0);
  });

  it("WAL 模式不读 legacy 回执：只播种 legacy 审计行时请求继续按现行协议校验（无 racsReplay）", async () => {
    const body = racsBodyFor("wal_only_agent");
    seedLegacyReceipt(body.operationId, body);
    app = await buildApp(fakeWalPort());
    const response = await app.inject({ method: "PATCH", url: "/api/admin/agents/wal_only_agent", payload: body });
    // 不走 legacy racsReplay(200)；预览证明(previewToken 伪造)走现行校验被拒。
    expect(response.statusCode).not.toBe(200);
    expect(response.json().data?.racsReplay).toBeUndefined();
    expect(persistLog).toHaveLength(0);
  });

  it("binds a legacy-version client UUID to its original Agent and replays it before checking today's object", async () => {
    app = await buildApp(fakeWalPort());
    const payload = { dryRun: false, operationId: "510a6c2d-2f0d-4f10-9c36-6d4db7d00171", patch: { note: "scope fixture" } };
    const original = { method: "PATCH" as const, url: "/api/admin/agents/wal_only_agent", payload };
    expect((await app.inject(original)).statusCode).toBe(200);
    const replay = await app.inject(original);
    expect(replay.statusCode).toBe(200);
    expect(replay.json().data).toMatchObject({ operationId: payload.operationId, replayed: true });

    const otherAgent = await app.inject({ ...original, url: "/api/admin/agents/another_agent" });
    expect(otherAgent.statusCode).toBe(409);
    expect(otherAgent.json().error.code).toBe("RACS_IDEMPOTENCY_PAYLOAD_MISMATCH");
    expect(persistLog).toHaveLength(1);
  });

  it("无客户端 UUID 的 legacy 协议写：服务器 UUID operationId 随提交应答回传", async () => {
    app = await buildApp(fakeWalPort());
    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/agents/wal_only_agent",
      payload: { dryRun: false, patch: { note: "无 operationId 的写" } }
    });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.operationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(persistLog[0].operationId).toBe(data.operationId);
  });

  it("非法 operationId：400 INVALID_OPERATION_ID；对象协议缺少 operationId：400", async () => {
    app = await buildApp(fakeWalPort());
    const bad = await app.inject({
      method: "PATCH", url: "/api/admin/agents/wal_only_agent",
      payload: { dryRun: false, operationId: "not-a-uuid", patch: { note: "x" } }
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe("INVALID_OPERATION_ID");
    const missing = await app.inject({
      method: "PATCH", url: "/api/admin/agents/wal_only_agent",
      payload: (() => { const { operationId: _omit, ...rest } = racsBodyFor("wal_only_agent"); return rest; })()
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error.code).toBe("OPERATION_ID_REQUIRED");
    expect(persistLog).toHaveLength(0);
  });
});
});

describe("legacy 模式（未挂端口）：行为逐字节不变", () => {
  it("POST 创建仍写 access.yaml，持久链路不经任何 WAL 端口", async () => {
    app = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/admin/agents",
      payload: {
        dryRun: false,
        agent: { id: "legacy_new_agent", name: "文件时代新 Agent", roles: ["analyst"] }
      }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().ok).toBe(true);
    expect(response.json().data.written).toBe(true);
    const after = await readFile(path.join(projectRoot, ACCESS_YAML_REL), "utf-8");
    expect(after).toContain("legacy_new_agent");
    expect(persistLog).toHaveLength(0);
  });
});
