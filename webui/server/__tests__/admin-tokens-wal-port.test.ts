/**
 * REQ-0171 T09 / REQ-0161 §5.2 — 可选 WalTokenRoutePort 的路由行为验证。
 *
 * 使用 app.inject（sandbox 禁止 listen），覆盖：
 * - GET 经端口已提交快照读，WAL 不可用即 503 安全失败（绝不回退文件源/冒称空清单）；
 * - issue / revoke / renew 被端口精确覆盖的原子变更：仅携带哈希、稳定 actor /
 *   operationId / 期望版本，operationId 重放去重，明文只在首次 committed 交付；
 * - 缺省（未注入端口）行为不变：access.yaml 与旧意图账本一字节不动。
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireWebuiAuthHook } from "../auth/guard.js";
import {
  registerTokenRoutes,
  type WalTokenMutationOutcome,
  type WalTokenMutationResult,
  type WalTokenRouteMutation,
  type WalTokenRoutePort,
  type WalTokenSnapshot,
  type WalTokenSnapshotAgent,
  type WalTokenSnapshotToken
} from "../admin/tokens.js";
import { buildTokenDisplayHint } from "../admin/token-display-hint.js";
import { stubAuditStatement } from "./helpers/audit-db-stub.js";

/** 旧持久化意图/回滚账本的热存储探针：WAL 模式一律不得触碰。 */
const auditProbe = vi.hoisted(() => ({
  recordConfigChange: 0,
  updateConfigChangeStatus: 0,
  preparedSql: [] as string[]
}));

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(async () => ({
    prepare: vi.fn((sql: string) => {
      auditProbe.preparedSql.push(sql);
      return stubAuditStatement(sql);
    }),
    exec: vi.fn(),
    pragma: vi.fn(),
    transaction: vi.fn((fn: (...args: unknown[]) => unknown) => fn)
  })),
  recordConfigChange: vi.fn(async () => {
    auditProbe.recordConfigChange += 1;
    return 1;
  }),
  updateConfigChangeStatus: vi.fn(async () => {
    auditProbe.updateConfigChangeStatus += 1;
  }),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

/** REQ-0170 SC-06 — 模拟运维会话：强制 requireOwnerForOps 拒签。 */
const ownerGate = vi.hoisted(() => ({ forceOperator: false }));
vi.mock("../auth/guard.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../auth/guard.js")>();
  return {
    ...original,
    requireOwnerForOps: vi.fn(async (...args: Parameters<typeof original.requireOwnerForOps>) => {
      if (ownerGate.forceOperator) {
        await args[1].status(403).send({
          ok: false,
          error: { code: "OWNER_REQUIRED", message: args[2] ?? "仅所有者可操作" }
        });
        return false;
      }
      return original.requireOwnerForOps(...args);
    })
  };
});

const LEGACY_YAML = `users:
  - id: ghost-from-yaml
    name: 旧文件源
    enabled: true
    tokens: []
defaults:
  deny_tools:
    - sql_execution
`;

type MutableSnapshotAgent = Omit<WalTokenSnapshotAgent, "tokens" | "objectVersion"> & {
  tokens: WalTokenSnapshotToken[];
  objectVersion: number;
};

function hashOf(plaintext: string): string {
  return "sha256:" + createHash("sha256").update(plaintext).digest("hex");
}

function fakeToken(overrides?: Partial<WalTokenSnapshotToken>): WalTokenSnapshotToken {
  return {
    hash: hashOf("seed-plain-0001"),
    label: "hermes-laptop",
    created: "2026-06-18",
    expires_at: "2027-01-01T00:00:00.000Z",
    token_hint: buildTokenDisplayHint("a".repeat(64)),
    device_name: null,
    ...overrides
  };
}

function fakeAgent(overrides?: Partial<WalTokenSnapshotAgent>): MutableSnapshotAgent {
  return {
    id: "zhangsan",
    name: "张三",
    enabled: true,
    roles: ["ops_role"],
    holdsWaveAWrite: false,
    holdsAllEnabledWide: false,
    objectVersion: 3,
    tokens: [fakeToken()],
    ...overrides
  } as MutableSnapshotAgent;
}

class FakeWalPort implements WalTokenRoutePort {
  readonly agents: MutableSnapshotAgent[];
  readonly mutations: WalTokenRouteMutation[] = [];
  /** 一次性强制回执（用于覆盖 conflict / unavailable 分支）。 */
  nextOutcome: WalTokenMutationOutcome | null = null;
  failSnapshot = false;
  /** false = 读视图滞后于提交（模拟 read-your-writes 滞后），触发 operationId 去重重放。 */
  private readonly applyChanges: boolean;
  private policyRev = 900;
  private readonly ledger = new Map<string, Extract<WalTokenMutationOutcome, { status: "committed" | "replayed" }>>();

  constructor(agents: MutableSnapshotAgent[], options?: { applyChanges?: boolean }) {
    this.agents = agents;
    this.applyChanges = options?.applyChanges ?? true;
  }

  async readSnapshot(): Promise<WalTokenSnapshot | null> {
    if (this.failSnapshot) return null;
    return { agents: this.agents };
  }

  async mutateToken(mutation: WalTokenRouteMutation): Promise<WalTokenMutationOutcome> {
    this.mutations.push(mutation);
    if (this.nextOutcome) {
      const forced = this.nextOutcome;
      this.nextOutcome = null;
      return forced;
    }
    const prior = this.ledger.get(mutation.operationId);
    if (prior) return { ...prior, status: "replayed" };
    const change = mutation.change;
    const agentId = change.op === "issue" ? change.agentId : change.expect.agentId;
    const agent = this.agents.find((candidate) => candidate.id === agentId);
    if (!agent || agent.objectVersion !== mutation.expectedVersion) {
      return { status: "conflict", reason: "object_version_changed" };
    }
    let result: WalTokenMutationResult;
    if (change.op === "issue") {
      const metadata = (change.metadata ?? {}) as Record<string, unknown>;
      const label = String(metadata.label ?? "");
      result = { agentId, label, hashPrefix: change.tokenHash.slice(0, 19), expires_at: change.expiresAt };
      if (this.applyChanges) {
        agent.tokens.push({
          hash: change.tokenHash,
          label,
          created: change.issuedAt,
          expires_at: change.expiresAt,
          token_hint: (metadata.token_hint as string | undefined) ?? null,
          device_name: (metadata.device_name as string | undefined) ?? null
        });
      }
    } else {
      const existing = agent.tokens.find((token) => token.hash === change.tokenHash);
      if (
        !existing ||
        existing.created !== change.expect.issuedAt ||
        (existing.expires_at ?? null) !== change.expect.expiresAt
      ) {
        return { status: "conflict", reason: "object_version_changed" };
      }
      if (change.op === "revoke") {
        result = { agentId, label: existing.label, revokedAt: new Date().toISOString() };
        if (this.applyChanges) agent.tokens = agent.tokens.filter((token) => token.hash !== change.tokenHash);
      } else {
        result = { agentId, label: existing.label, expires_at: change.expiresAt };
        if (this.applyChanges) {
          agent.tokens = agent.tokens.map((token) =>
            token.hash === change.tokenHash ? { ...token, expires_at: change.expiresAt } : token
          );
        }
      }
    }
    if (this.applyChanges) agent.objectVersion += 1;
    const committed = {
      status: "committed" as const,
      policyRev: ++this.policyRev,
      ack: { policyVersion: "confirmed", policyRuntimeAck: true },
      result
    };
    this.ledger.set(mutation.operationId, committed);
    return committed;
  }
}

let projectRoot: string;
let prevRoot: string | undefined;
let prevAuth: string | undefined;
let app: FastifyInstance | undefined;

const ACCESS_YAML_REL = path.join("webui", "config", "access.yaml");

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-admin-tokens-wal-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(projectRoot, ACCESS_YAML_REL), LEGACY_YAML, "utf8");
  prevRoot = process.env.KTX_PROJECT_ROOT;
  prevAuth = process.env.LUCY_WEBUI_AUTH;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_WEBUI_AUTH = "off";
  process.env.LUCY_CONTENT_ROOT = ".";
  ownerGate.forceOperator = false;
  auditProbe.recordConfigChange = 0;
  auditProbe.updateConfigChangeStatus = 0;
  auditProbe.preparedSql.length = 0;
});

afterEach(async () => {
  if (app) {
    await app.close();
    app = undefined;
  }
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  if (prevAuth === undefined) delete process.env.LUCY_WEBUI_AUTH;
  else process.env.LUCY_WEBUI_AUTH = prevAuth;
  await rm(projectRoot, { recursive: true, force: true });
});

async function buildWalApp(port?: WalTokenRoutePort): Promise<FastifyInstance> {
  const instance = Fastify();
  instance.addHook("onRequest", async (request, reply) => {
    await requireWebuiAuthHook(request, reply);
  });
  registerTokenRoutes(instance, port ? { wal: port } : undefined);
  await instance.ready();
  app = instance;
  return instance;
}

async function readYaml(): Promise<string> {
  return readFile(path.join(projectRoot, ACCESS_YAML_REL), "utf8");
}

function expiryInDays(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

describe("WalTokenRoutePort — GET /api/admin/tokens", () => {
  it("projects the committed WAL snapshot (file source is never consulted)", async () => {
    const port = new FakeWalPort([fakeAgent()]);
    const wal = await buildWalApp(port);

    const res = await wal.inject({ method: "GET", url: "/api/admin/tokens" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(body.data.tokens).toHaveLength(1);
    const row = body.data.tokens[0];
    const seedHash = hashOf("seed-plain-0001");
    expect(row.hashPrefix).toBe(seedHash.slice(0, 19));
    expect(row.agent.id).toBe("zhangsan");
    expect(row.agent.roles).toEqual(["ops_role"]);
    expect(row.status).toBe("available");
    // 文件源里的 ghost-from-yaml 绝不出现：读的是已提交快照。
    expect(JSON.stringify(body)).not.toContain("ghost-from-yaml");
    expect(await readYaml()).toBe(LEGACY_YAML);
  });

  it("fails closed with 503 when the WAL snapshot is unavailable (never an empty list)", async () => {
    const port = new FakeWalPort([fakeAgent()]);
    port.failSnapshot = true;
    const wal = await buildWalApp(port);

    const res = await wal.inject({ method: "GET", url: "/api/admin/tokens" });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("WAL_TOKEN_ROUTE_UNAVAILABLE");
  });
});

describe("WalTokenRoutePort — issue", () => {
  it("commits via the port: hashes only, standard payload, plaintext delivered once", async () => {
    const port = new FakeWalPort([fakeAgent()]);
    const wal = await buildWalApp(port);

    const res = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload: { label: "cursor-test", expires_at: expiryInDays(30) }
    });
    expect(res.statusCode).toBe(200);
    const { data } = res.json();
    expect(data.written).toBe(true);
    expect(data.token).toMatch(/^[0-9a-f]{64}$/);
    expect(data.hash).toBe(hashOf(data.token));
    expect(data.token_hint).toBe(buildTokenDisplayHint(data.token));
    expect(data.policyRev).toBe(901);
    // REQ-0178 S3 — 仅持久且 runtimeAck===true 才交付明文；成功回执镜像运行确认。
    expect(data.runtimeAck).toBe(true);
    expect(data.policyRuntimeAck).toBe(true);

    expect(port.mutations).toHaveLength(1);
    const mutation = port.mutations[0];
    expect(mutation.change).toMatchObject({
      op: "issue",
      agentId: "zhangsan",
      tokenHash: data.hash,
      expiresAt: data.expires_at
    });
    expect(mutation.actor).toBe("open:local-admin");
    expect(mutation.actorIsOwner).toBe(true);
    expect(mutation.expectedVersion).toBe(3);
    expect(mutation.operationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(mutation.requestDigest).toMatch(/^[0-9a-f]{64}$/);
    // 端口绝不收到明文。
    expect(JSON.stringify(mutation)).not.toContain(data.token);

    // WAL 模式不写 access.yaml，也不触碰旧意图/回滚账本。
    expect(await readYaml()).toBe(LEGACY_YAML);
    expect(auditProbe.recordConfigChange).toBe(0);
    expect(auditProbe.updateConfigChangeStatus).toBe(0);

    // 已提交读视图反映新凭据（端口应用的快照即后续 GET 来源）。
    const listRes = await wal.inject({ method: "GET", url: "/api/admin/tokens" });
    const labels = listRes.json().data.tokens.map((row: { label: string }) => row.label);
    expect(labels).toContain("cursor-test");
    expect(labels).toContain("hermes-laptop");
  });

  it("keeps the duplicate-label 409 ahead of any port mutation", async () => {
    const port = new FakeWalPort([fakeAgent()]);
    const wal = await buildWalApp(port);

    const res = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload: { label: "hermes-laptop", expires_at: expiryInDays(30) }
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("TOKEN_LABEL_TAKEN");
    expect(port.mutations).toHaveLength(0);
  });

  it("serves dryRun from the snapshot without invoking the port", async () => {
    const port = new FakeWalPort([fakeAgent()]);
    const wal = await buildWalApp(port);

    const res = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload: { label: "preview-only", expires_at: expiryInDays(30), dryRun: true }
    });
    expect(res.statusCode).toBe(200);
    const { data } = res.json();
    expect(data.dryRun).toBe(true);
    expect(data.proposed).toMatchObject({ userId: "zhangsan", label: "preview-only" });
    expect(port.mutations).toHaveLength(0);
  });

  it("seals owner qualification for W-A agents and still commits (open mode)", async () => {
    const port = new FakeWalPort([fakeAgent({ holdsWaveAWrite: true })]);
    const wal = await buildWalApp(port);

    port.nextOutcome = {
      status: "committed", policyRev: 901,
      ack: { policyVersion: "confirmed", policyRuntimeAck: true },
      result: { agentId: "zhangsan", label: "owner-issued" }
    };

    const res = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload: { label: "owner-issued", expires_at: expiryInDays(30) }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.written).toBe(true);
    expect(port.mutations[0].actorIsOwner).toBe(true);
    expect(await readYaml()).toBe(LEGACY_YAML);
  });

  it("REQ-0170 SC-06: Ops cannot issue for lucy_admin / wide-package agents (OWNER_REQUIRED)", async () => {
    ownerGate.forceOperator = true;
    const port = new FakeWalPort([
      fakeAgent({ roles: ["lucy_admin"], holdsAllEnabledWide: true, tokens: [] })
    ]);
    const wal = await buildWalApp(port);

    const res = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload: { label: "ops-wide-blocked", expires_at: expiryInDays(30) }
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("OWNER_REQUIRED");
    expect(port.mutations).toHaveLength(0);
  });

  it("REQ-0170 SC-06: missing holdsAllEnabledWide fails closed (503), never Ops-allow", async () => {
    ownerGate.forceOperator = true;
    const agent = fakeAgent({ tokens: [] });
    delete (agent as { holdsAllEnabledWide?: boolean }).holdsAllEnabledWide;
    const port = new FakeWalPort([agent]);
    const wal = await buildWalApp(port);

    const res = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload: { label: "missing-wide-flag", expires_at: expiryInDays(30) }
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("WAL_TOKEN_ROUTE_UNAVAILABLE");
    expect(port.mutations).toHaveLength(0);
  });

  it("REQ-0170 SC-21: missing holdsWaveAWrite fails closed (503), never Ops-allow", async () => {
    ownerGate.forceOperator = true;
    const agent = fakeAgent({ tokens: [] });
    delete (agent as { holdsWaveAWrite?: boolean }).holdsWaveAWrite;
    const port = new FakeWalPort([agent]);
    const wal = await buildWalApp(port);

    const res = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload: { label: "missing-wavea-flag", expires_at: expiryInDays(30) }
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("WAL_TOKEN_ROUTE_UNAVAILABLE");
    expect(port.mutations).toHaveLength(0);
  });

  it("withholds a persisted Wave-A credential until the runtime acknowledges the policy", async () => {
    const port = new FakeWalPort([fakeAgent({ holdsWaveAWrite: true })]);
    const wal = await buildWalApp(port);
    port.nextOutcome = {
      status: "committed", policyRev: 902,
      ack: { policyVersion: "pending", policyRuntimeAck: false },
      result: { agentId: "zhangsan", label: "owner-pending" }
    };
    const response = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload: { label: "owner-pending", expires_at: expiryInDays(30) }
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      error: { code: "WAL_TOKEN_WRITE_UNCONFIRMED" },
      data: { persisted: true, runtimeAck: false, operationId: port.mutations[0].operationId }
    });
    expect(response.json().data.token).toBeUndefined();
    expect(response.json().data.clientConfigs).toBeUndefined();
  });

  it("REQ-0178 S3: withholds plaintext for an ordinary (non-Wave-A) token until runtimeAck is true", async () => {
    const port = new FakeWalPort([fakeAgent({ holdsWaveAWrite: false })]);
    const wal = await buildWalApp(port);
    port.nextOutcome = {
      status: "committed",
      policyRev: 902,
      ack: { policyVersion: "pending", policyRuntimeAck: false },
      result: { agentId: "zhangsan", label: "ordinary-pending", hashPrefix: "sha256:bbbbbb" }
    };
    const response = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload: { label: "ordinary-pending", expires_at: expiryInDays(30) }
    });
    expect(response.statusCode).toBe(503);
    const body = response.json();
    expect(body).toMatchObject({
      ok: false,
      error: { code: "WAL_TOKEN_WRITE_UNCONFIRMED" },
      data: { persisted: true, runtimeAck: false, operationId: port.mutations[0].operationId }
    });
    expect(body.error.detail).toMatchObject({
      persisted: true,
      runtimeAck: false,
      recoveryRequired: true
    });
    expect(typeof body.error.detail.nextStep).toBe("string");
    expect(body.error.detail.nextStep).toContain("吊销");
    expect(body.data.token).toBeUndefined();
    expect(body.data.clientConfigs).toBeUndefined();
    expect(JSON.stringify(body)).not.toMatch(/"token"\s*:/);
  });

  it("replays a committed issue without re-delivering plaintext", async () => {
    // 读视图滞后：先 committed，同一规范请求重试时命中 operationId 去重。
    const port = new FakeWalPort([fakeAgent()], { applyChanges: false });
    const wal = await buildWalApp(port);

    const payload = { label: "retry-me", expires_at: expiryInDays(30) };
    const first = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().data.replayed).toBeUndefined();
    expect(first.json().data.token).toMatch(/^[0-9a-f]{64}$/);

    const second = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload
    });
    expect(second.statusCode).toBe(200);
    const { data } = second.json();
    expect(data.replayed).toBe(true);
    // 持久重放回执绝不回包第二次生成的明文/新哈希。
    expect(data.token).toBeUndefined();
    expect(data.hash).toBeUndefined();
    expect(port.mutations).toHaveLength(2);
    expect(port.mutations[1].operationId).toBe(port.mutations[0].operationId);
    expect(port.mutations[1].requestDigest).toBe(port.mutations[0].requestDigest);
  });

  it("issues a new credential when all prior tokens were revoked and the same label is reused", async () => {
    const port = new FakeWalPort([fakeAgent({ tokens: [] })]);
    const wal = await buildWalApp(port);
    const url = "/api/admin/agents/zhangsan/tokens";
    const payload = { label: "same-label", expires_at: expiryInDays(30) };
    const first = await wal.inject({ method: "POST", url, payload });
    expect(first.statusCode).toBe(200);
    const removal = await wal.inject({ method: "DELETE", url: `${url}/${payload.label}` });
    expect(removal.statusCode).toBe(200);
    const second = await wal.inject({ method: "POST", url, payload });
    expect(second.statusCode).toBe(200);
    expect(second.json().data.token).toMatch(/^[0-9a-f]{64}$/);
    expect(second.json().data.token).not.toBe(first.json().data.token);
    expect(second.json().data.operationId).not.toBe(first.json().data.operationId);
  });

  it.each([
    { method: "POST" as const, suffix: "", payload: { label: "replayed-pending", expires_in: "30d" } },
    { method: "DELETE" as const, suffix: "/cli", payload: undefined },
    { method: "POST" as const, suffix: "/cli/renew", payload: { expires_at: expiryInDays(60) } }
  ])("returns the pending receipt for unconfirmed control-plane credential $method $suffix", async ({ method, suffix, payload }) => {
    const port = new FakeWalPort([fakeAgent({
      holdsWaveAWrite: true,
      tokens: [fakeToken({ label: "cli", expires_at: expiryInDays(30) })]
    })]);
    const wal = await buildWalApp(port);
    port.nextOutcome = {
      status: suffix ? "committed" : "replayed",
      operationId: "control-token-retry-1",
      policyRev: 903,
      ack: { policyVersion: "pending", policyRuntimeAck: false },
      result: { agentId: "zhangsan", label: "cli" }
    };
    const response = await wal.inject({
      method, url: `/api/admin/agents/zhangsan/tokens${suffix}`,
      ...(payload ? { payload: { ...payload, dryRun: false } } : {})
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      error: { code: "WAL_TOKEN_WRITE_UNCONFIRMED" },
      data: { operationId: "control-token-retry-1", persisted: true, runtimeAck: false }
    });
    expect(response.json().data.token).toBeUndefined();
  });

  it("maps port conflict to 409 and unavailable to a fail-safe 503", async () => {
    const port = new FakeWalPort([fakeAgent()]);
    const wal = await buildWalApp(port);

    port.nextOutcome = { status: "conflict", reason: "object_version_changed" };
    const conflict = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload: { label: "conflict-case", expires_at: expiryInDays(30) }
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe("OBJECT_VERSION_CHANGED");
    expect(conflict.json().error.detail.reason).toBe("object_version_changed");

    port.nextOutcome = { status: "unavailable", reason: "sqlite_busy" };
    const unavailable = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens",
      payload: { label: "unavailable-case", expires_at: expiryInDays(30) }
    });
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json().error.code).toBe("WAL_TOKEN_WRITE_UNCONFIRMED");
    expect(unavailable.json().data.operationId).toBe(port.mutations.at(-1)?.operationId);
    expect(unavailable.json().data.persisted).toBeUndefined();
    expect(unavailable.json().ok).toBe(false);
    expect(await readYaml()).toBe(LEGACY_YAML);
  });
});

describe("WalTokenRoutePort — revoke", () => {
  it("commits via the port with the sealed old token identity; yaml and audit ledger untouched", async () => {
    const port = new FakeWalPort([fakeAgent()]);
    const wal = await buildWalApp(port);
    const seed = port.agents[0].tokens[0];

    const res = await wal.inject({ method: "DELETE", url: "/api/admin/agents/zhangsan/tokens/hermes-laptop" });
    expect(res.statusCode).toBe(200);
    const { data } = res.json();
    expect(data.written).toBe(true);
    expect(data.replayed).toBeUndefined();
    expect(typeof data.revokedAt).toBe("string");
    expect(data.policyRev).toBe(901);

    expect(port.mutations).toHaveLength(1);
    const mutation = port.mutations[0];
    expect(mutation.change).toMatchObject({
      op: "revoke",
      tokenHash: seed.hash,
      expect: { agentId: "zhangsan", issuedAt: seed.created, expiresAt: seed.expires_at },
      reason: "manual_revoke"
    });
    expect(mutation.expectedVersion).toBe(3);

    // 旧路径的 revoked_tokens 直插与持久化意图均未发生；文件源不变。
    expect(auditProbe.preparedSql.some((sql) => sql.includes("INSERT OR REPLACE INTO revoked_tokens"))).toBe(false);
    expect(auditProbe.recordConfigChange).toBe(0);
    expect(await readYaml()).toBe(LEGACY_YAML);

    const listRes = await wal.inject({ method: "GET", url: "/api/admin/tokens" });
    expect(listRes.json().data.tokens).toHaveLength(0);
  });

  it("a repeated revoke after the pre-state moved is a faithful 404, not a false success", async () => {
    const port = new FakeWalPort([fakeAgent()]);
    const wal = await buildWalApp(port);

    const first = await wal.inject({ method: "DELETE", url: "/api/admin/agents/zhangsan/tokens/hermes-laptop" });
    expect(first.statusCode).toBe(200);
    const second = await wal.inject({ method: "DELETE", url: "/api/admin/agents/zhangsan/tokens/hermes-laptop" });
    expect(second.statusCode).toBe(404);
    expect(second.json().error.code).toBe("TOKEN_NOT_FOUND");
    expect(port.mutations).toHaveLength(1);
  });
});

describe("WalTokenRoutePort — renew", () => {
  it("keeps strict-extension validation ahead of any port mutation", async () => {
    const port = new FakeWalPort([
      fakeAgent({ tokens: [fakeToken({ expires_at: expiryInDays(100) })] })
    ]);
    const wal = await buildWalApp(port);

    const res = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens/hermes-laptop/renew",
      payload: { expires_at: expiryInDays(10) }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("EXPIRES_AT_NOT_EXTENDED");
    expect(port.mutations).toHaveLength(0);
  });

  it("commits an extension with old+new expires and keeps the standard payload", async () => {
    const oldExpiry = expiryInDays(10);
    const newExpiry = expiryInDays(40);
    const port = new FakeWalPort([fakeAgent({ tokens: [fakeToken({ expires_at: oldExpiry })] })]);
    const wal = await buildWalApp(port);

    const res = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens/hermes-laptop/renew",
      payload: { expires_at: newExpiry }
    });
    expect(res.statusCode).toBe(200);
    const { data } = res.json();
    expect(data.written).toBe(true);
    expect(data.old_expires_at).toBe(oldExpiry);
    expect(data.expires_at).toBe(newExpiry);
    expect(data.repair).toBe(false);
    expect(data.policyRev).toBe(901);

    const mutation = port.mutations[0];
    expect(mutation.change).toMatchObject({
      op: "renew",
      expect: { agentId: "zhangsan", issuedAt: "2026-06-18", expiresAt: oldExpiry },
      expiresAt: newExpiry
    });
    expect(await readYaml()).toBe(LEGACY_YAML);
  });

  it("honors the durable-revocation join with the legacy 409", async () => {
    const port = new FakeWalPort([
      fakeAgent({ tokens: [fakeToken({ durablyRevoked: true })] })
    ]);
    const wal = await buildWalApp(port);

    const res = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens/hermes-laptop/renew",
      payload: { expires_at: expiryInDays(40) }
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("TOKEN_REVOKED_NOT_RENEWABLE");
    expect(port.mutations).toHaveLength(0);
  });

  it("dedupes a repair replay through the stable operation id", async () => {
    const expiry = expiryInDays(30);
    const port = new FakeWalPort([fakeAgent({ tokens: [fakeToken({ expires_at: expiry })] })]);
    const wal = await buildWalApp(port);

    const first = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens/hermes-laptop/renew",
      payload: { expires_at: expiry, repair: true }
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().data.repair).toBe(true);
    expect(first.json().data.replayed).toBeUndefined();

    const second = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/zhangsan/tokens/hermes-laptop/renew",
      payload: { expires_at: expiry, repair: true }
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().data.replayed).toBe(true);
    expect(port.mutations).toHaveLength(2);
    expect(port.mutations[1].operationId).toBe(port.mutations[0].operationId);
  });
});

describe("registration default (no port)", () => {
  it("keeps the legacy yaml behavior byte-compatible", async () => {
    const wal = await buildWalApp();

    const res = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/ghost-from-yaml/tokens",
      payload: { label: "legacy-written", expires_at: expiryInDays(30) }
    });
    expect(res.statusCode).toBe(200);
    const yaml = await readYaml();
    expect(yaml).not.toBe(LEGACY_YAML);
    expect(yaml).toContain("label: legacy-written");
    expect(yaml).not.toContain(res.json().data.token);
  });

  it("keeps the legacy revoke and renew contract on the file source", async () => {
    const wal = await buildWalApp();

    const issued = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/ghost-from-yaml/tokens",
      payload: { label: "legacy-renew", expires_at: expiryInDays(10) }
    });
    expect(issued.statusCode).toBe(200);

    const renewed = await wal.inject({
      method: "POST",
      url: "/api/admin/agents/ghost-from-yaml/tokens/legacy-renew/renew",
      payload: { expires_at: expiryInDays(40) }
    });
    expect(renewed.statusCode).toBe(200);
    expect(renewed.json().data.written).toBe(true);

    const revoked = await wal.inject({
      method: "DELETE",
      url: "/api/admin/agents/ghost-from-yaml/tokens/legacy-renew"
    });
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json().data.written).toBe(true);
    expect(revoked.json().data.policyRuntimeAck).toBe(true);
    // 旧路径确实直插 revoked_tokens（热存储），文件源也被更新。
    expect(auditProbe.preparedSql.some((sql) => sql.includes("INSERT OR REPLACE INTO revoked_tokens"))).toBe(true);
    const yaml = await readYaml();
    expect(yaml).not.toContain("legacy-renew");
  });
});
