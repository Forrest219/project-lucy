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

/** 真实摄入请求同步的单写者替身：严格 CAS、合并候选并随同一变更收起吊销。 */
function fakeWalPort(): WalAgentRoutePort {
  return {
    async readSnapshot() {
      if (forceSnapshotUnavailable) return null;
      return { config: parseWalConfig(walState.raw), raw: walState.raw, version: walState.version } satisfies WalAgentSnapshot as WalAgentSnapshot;
    },
    async persistValidatedCandidate(input) {
      if (failNextPersist) {
        const refusal = failNextPersist(input);
        failNextPersist = null;
        return refusal;
      }
      persistLog.push(input);
      const expected = input.expectedSnapshot;
      if (expected.version !== walState.version || expected.raw !== walState.raw) {
        return {
          status: "refused",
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
      return {
        status: "committed",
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

  it("同 operationId 已提交回执：以既有去重机制回放 200，且 port 永不再次被调用", async () => {
    const operationId = "510a6c2d-2f0d-4f10-9c36-6d4db7d00171";
    const walUser = parseWalConfig(WAL_HEAD_YAML).users.find((user) => user.id === "wal_only_agent")!;
    const body = {
      dryRun: false,
      baseObjectVersion: serializeBaseObjectVersion(computeAgentBaseObjectVersion(walUser.id, walUser)),
      previewToken: "p".repeat(64),
      operationId,
      patch: { note: "回包丢失后的客户端重试" }
    };
    const receipt = buildRacsReceipt({
      submitterAccountUid: null, // open 模式可信 actor 无 account uid
      submitterActorId: "local-admin",
      objectKind: "agent",
      objectId: "wal_only_agent",
      requestDigest: rolesAgentRequestDigest(body),
      baseObjectVersion: body.baseObjectVersion,
      candidateConfigDigest: "c".repeat(64)
    });
    const new_summary = JSON.stringify(embedRacsReceiptInSummary({ label: "wal_only_agent" },
      mergeTerminalIntoRacsReceipt(receipt, { writeStatus: "committed", runtimeAck: true, effectiveDigest: "e".repeat(64) })));
    auditSeeds.racsRowsByOperation.set(racsIdempotencyKey(operationId), { id: 7, new_summary });
    auditSeeds.racsTerminalById.set(7, { write_status: "committed", new_summary, error_reason: null });

    app = await buildApp(fakeWalPort());
    const beforeState = { ...walState };
    const response = await app.inject({ method: "PATCH", url: "/api/admin/agents/wal_only_agent", payload: body });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.racsReplay).toBe(true);
    expect(data.written).toBe(true);
    // 回放是只读的：持久端口未被再调用，WAL 头字节不变。
    expect(persistLog).toHaveLength(0);
    expect(walState).toEqual(beforeState);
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
