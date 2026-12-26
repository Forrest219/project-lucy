import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeNewTokenExpiry, presetExpiryDateString } from "../admin/token-expiry-policy.js";
import { acquirePublishCoordinatorLock, inProcessPublishWaitersForTests, releasePublishCoordinatorLock } from "../publish-coordinator.js";
import { resetAdminsCache } from "../auth/admins-store.js";
import { resetSessionSecretCache } from "../auth/session.js";
import {
  clearAccessRecoveryRequired,
  clearInMemoryRecoveryRequiredSync,
  readAccessRecoveryState
} from "../access-recovery.js";
import * as acl from "../proxy/acl.js";
import { buildServer } from "../index";
import { stubAuditStatement } from "./helpers/audit-db-stub.js";
import type { FastifyInstance } from "fastify";

const revokedRows: Array<{ token_hash: string; revoked_at: string; reason: string }> = [];
const traceWriteFailure = vi.hoisted(() => ({ enabled: false }));

/** REQ-0161 — 审计意图/终态与吊销行的落盘时序与失败注入。 */
const auditSequence = vi.hoisted(() => ({
  events: [] as string[],
  failRevokeInsert: false,
  /** 意图账本：标记故障用例须核对 durable pending 未被提前终结。 */
  intents: new Map<number, { filePath: string; status: string }>(),
  nextIntentId: 1
}));

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => ({
    prepare: vi.fn((sql: string) => {
      if (traceWriteFailure.enabled && sql.includes("INSERT INTO trace_events")) {
        throw new Error("trace write unavailable");
      }
      if (sql.includes("FROM config_change_log") && sql.includes("write_status = 'pending'")) {
        if (sql.includes("WHERE id = ?")) {
          return {
            get: vi.fn((id: number, filePath: string) => {
              const row = auditSequence.intents.get(id);
              return { count: row && row.filePath === filePath && row.status === "pending" ? 1 : 0 };
            }),
            all: vi.fn(() => []),
            run: vi.fn(() => ({ lastInsertRowid: 1 }))
          };
        }
        return {
          get: vi.fn((filePath: string) => ({
            count: [...auditSequence.intents.values()].filter(
              (intent) => intent.filePath === filePath && intent.status === "pending"
            ).length
          })),
          all: vi.fn((filePath: string) =>
            [...auditSequence.intents.entries()]
              .filter(([, intent]) => intent.filePath === filePath && intent.status === "pending")
              .map(([id]) => ({ id, new_summary: null }))
          ),
          run: vi.fn(() => ({ lastInsertRowid: 1 }))
        };
      }
      if (sql.includes("INSERT OR REPLACE INTO revoked_tokens")) {
        if (auditSequence.failRevokeInsert) {
          return {
            run: vi.fn(() => {
              throw new Error("revoked_tokens unavailable");
            })
          };
        }
        return {
          run: vi.fn((hash: string, revokedAt: string, reason: string) => {
            auditSequence.events.push("revoke_row");
            revokedRows.push({ token_hash: hash, revoked_at: revokedAt, reason });
            return { lastInsertRowid: revokedRows.length };
          })
        };
      }
      if (sql.includes("SELECT 1 AS hit FROM revoked_tokens WHERE token_hash")) {
        return {
          get: vi.fn((hash: string) =>
            revokedRows.some((row) => row.token_hash === hash) ? { hit: 1 } : undefined
          )
        };
      }
      return stubAuditStatement(sql);
    }),
    exec: vi.fn(),
    pragma: vi.fn(),
    transaction: vi.fn((fn: (...args: unknown[]) => unknown) => fn)
  })),
  recordConfigChange: vi.fn(async (input: { filePath?: string; writeStatus?: string }) => {
    auditSequence.events.push("audit_intent");
    const id = auditSequence.nextIntentId++;
    auditSequence.intents.set(id, {
      filePath: input?.filePath ?? "",
      // 带显式 writeStatus 的记录本身即终态（如 committed / failed）；缺省才是持久 pending 意图。
      status: typeof input?.writeStatus === "string" ? input.writeStatus : "pending"
    });
    return id;
  }),
  updateConfigChangeStatus: vi.fn(async (input: { id?: number; writeStatus?: string }) => {
    auditSequence.events.push(`audit_terminal:${input?.writeStatus ?? "unknown"}`);
    const row = input?.id !== undefined ? auditSequence.intents.get(input.id) : undefined;
    if (row) row.status = input?.writeStatus ?? "unknown";
  }),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const ACCESS_YAML = `users:
  - id: zhangsan
    name: 张三
    enabled: true
    tokens:
      - hash: "sha256:aaaa0000"
        label: hermes-laptop
        created: 2026-06-18
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - sl_query
defaults:
  deny_tools:
    - sql_execution
`;

let projectRoot: string;
let prevRoot: string | undefined;

function expiryInDays(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

async function makeProject(yamlContent = ACCESS_YAML) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-admin-tokens-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), yamlContent, "utf8");
  return root;
}

beforeEach(async () => {
  projectRoot = await makeProject();
  prevRoot = process.env.KTX_PROJECT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  revokedRows.length = 0;
  traceWriteFailure.enabled = false;
  auditSequence.events.length = 0;
  auditSequence.failRevokeInsert = false;
  auditSequence.intents.clear();
  auditSequence.nextIntentId = 1;
});

afterEach(async () => {
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("POST /api/admin/agents/:userId/tokens", () => {
  it("generates a 64-char hex token (32 random bytes)", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "cursor-test", expires_at: expiryInDays(30) })
      .expect(200);

    expect(res.body.ok).toBe(true);
    const { token, hash, label, token_hint: tokenHint } = res.body.data;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(tokenHint).toBe(`${token.slice(0, 6)}…${token.slice(-4)}`);
    expect(label).toBe("cursor-test");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.headers.pragma).toBe("no-cache");
    expect(res.headers.expires).toBe("0");
    expect(res.body.data.policyRuntimeAck).toBe(true);
    expect(res.body.data.runtimeAck).toBe(res.body.data.policyRuntimeAck);
    await app.close();
  });

  it("stores device_name when explicitly provided", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "cursor-desk", device_name: "xingchen-mbp", expires_at: expiryInDays(30) })
      .expect(200);

    expect(res.body.data.device_name).toBe("xingchen-mbp");
    const yamlContent = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yamlContent).toContain("device_name: xingchen-mbp");
    expect(yamlContent).toContain("label: cursor-desk");
    await app.close();
  });

  it("omits device_name from yaml when not provided", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "hermes-only", expires_at: expiryInDays(30) })
      .expect(200);

    expect(res.body.data.device_name).toBeNull();
    const yamlContent = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yamlContent).toContain("label: hermes-only");
    expect(yamlContent).not.toContain("device_name");
    await app.close();
  });

  it("does not write plaintext token to yaml", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "cursor-test", expires_at: expiryInDays(30) })
      .expect(200);

    const plainToken = res.body.data.token as string;
    const tokenHint = res.body.data.token_hint as string;
    const yamlContent = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yamlContent).not.toContain(plainToken);
    // but hash and fixed display hint should be present
    expect(yamlContent).toContain("sha256:");
    expect(yamlContent).toContain(`token_hint: ${tokenHint}`);
    expect(tokenHint).toBe(`${plainToken.slice(0, 6)}…${plainToken.slice(-4)}`);
    await app.close();
  });

  it("rejects duplicate label for same user", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "hermes-laptop", expires_at: expiryInDays(30) })
      .expect(409);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe("TOKEN_LABEL_TAKEN");
    await app.close();
  });

  it("returns 404 for non-existent user", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/nobody/tokens")
      .send({ label: "x", expires_at: expiryInDays(30) })
      .expect(404);
    expect(res.body.error.code).toBe("AGENT_NOT_FOUND");
    await app.close();
  });

  it("serializes concurrent creates so both tokens land in yaml", async () => {
    const app = buildServer();
    await app.ready();
    const [resA, resB] = await Promise.all([
      request(app.server).post("/api/admin/agents/zhangsan/tokens").send({ label: "concurrent-a", expires_at: expiryInDays(30) }),
      request(app.server).post("/api/admin/agents/zhangsan/tokens").send({ label: "concurrent-b", expires_at: expiryInDays(30) })
    ]);

    expect(resA.status, JSON.stringify(resA.body.error)).toBe(200);
    expect(resB.status, JSON.stringify(resB.body.error)).toBe(200);
    expect(resA.body.ok).toBe(true);
    expect(resB.body.ok).toBe(true);

    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).toContain("label: concurrent-a");
    expect(yaml).toContain("label: concurrent-b");
    expect(yaml).toContain("label: hermes-laptop");
    await app.close();
  });

  it("requires a future expiry no more than 365 calendar days away", async () => {
    const app = buildServer();
    await app.ready();

    const missing = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "missing-expiry" })
      .expect(400);
    expect(missing.body.error.code).toBe("EXPIRES_AT_REQUIRED");

    const past = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "past-expiry", expires_at: "2020-01-01T00:00:00.000Z" })
      .expect(400);
    expect(past.body.error.code).toBe("EXPIRES_AT_INVALID");

    const tooFar = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "too-far", expires_at: expiryInDays(366) })
      .expect(400);
    expect(tooFar.body.error.code).toBe("EXPIRES_AT_TOO_FAR");

    await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "max-boundary", expires_at: expiryInDays(365) })
      .expect(200);
    await app.close();
  });

  it("serializes a create with a revoke without losing unrelated tokens", async () => {
    const app = buildServer();
    await app.ready();
    const [created, revoked] = await Promise.all([
      request(app.server)
        .post("/api/admin/agents/zhangsan/tokens")
        .send({ label: "concurrent-create", expires_at: expiryInDays(30) }),
      request(app.server).delete("/api/admin/agents/zhangsan/tokens/hermes-laptop")
    ]);

    expect(created.status, JSON.stringify(created.body.error)).toBe(200);
    expect(revoked.status).toBe(200);
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).toContain("label: concurrent-create");
    expect(yaml).not.toContain("label: hermes-laptop");
    expect(yaml).not.toContain(created.body.data.token);
    await app.close();
  });
});

describe("DELETE /api/admin/agents/:userId/tokens/:label", () => {
  it("removes token from yaml and writes to revoked_tokens", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .delete("/api/admin/agents/zhangsan/tokens/hermes-laptop")
      .expect(200);

    expect(res.body.ok).toBe(true);
    expect(res.body.data.written).toBe(true);
    expect(res.body.data.revokedAt).toBeTruthy();
    expect(res.body.data.policyRuntimeAck).toBe(true);
    expect(res.body.data.runtimeAck).toBe(res.body.data.policyRuntimeAck);

    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).not.toContain("hermes-laptop");

    // Verify revoked_tokens was written
    expect(revokedRows).toHaveLength(1);
    expect(revokedRows[0].token_hash).toBe("sha256:aaaa0000");
    expect(revokedRows[0].reason).toBe("manual_revoke");
    await app.close();
  });

  it("returns 404 for non-existent token label", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .delete("/api/admin/agents/zhangsan/tokens/not-a-label")
      .expect(404);
    expect(res.body.error.code).toBe("TOKEN_NOT_FOUND");
    await app.close();
  });

  it("serializes concurrent revokes so both tokens are removed", async () => {
    const twoTokensYaml = `users:
  - id: zhangsan
    name: 张三
    enabled: true
    tokens:
      - hash: "sha256:aaaa0000"
        label: hermes-laptop
        created: 2026-06-18
      - hash: "sha256:bbbb0000"
        label: cursor-desk
        created: 2026-06-19
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - sl_query
defaults:
  deny_tools:
    - sql_execution
`;
    await writeFile(path.join(projectRoot, "webui/config/access.yaml"), twoTokensYaml, "utf8");

    const app = buildServer();
    await app.ready();
    const [resA, resB] = await Promise.all([
      request(app.server).delete("/api/admin/agents/zhangsan/tokens/hermes-laptop"),
      request(app.server).delete("/api/admin/agents/zhangsan/tokens/cursor-desk")
    ]);

    expect(resA.status, JSON.stringify(resA.body.error)).toBe(200);
    expect(resB.status, JSON.stringify(resB.body.error)).toBe(200);
    expect(resA.body.ok).toBe(true);
    expect(resB.body.ok).toBe(true);

    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).not.toContain("hermes-laptop");
    expect(yaml).not.toContain("cursor-desk");
    expect(revokedRows).toHaveLength(2);
    expect(revokedRows.map((r) => r.token_hash).sort()).toEqual(["sha256:aaaa0000", "sha256:bbbb0000"]);
    await app.close();
  });

  it("REQ-0178 S3 B4: dryRun previews the revoked token identity and impact without writing or narrowing", async () => {
    const yaml = `users:
  - id: zhangsan
    name: 张三
    enabled: true
    tokens:
      - hash: "sha256:aaaa0000"
        label: hermes-laptop
        created: 2026-06-18
        expires_at: "2027-01-01T00:00:00.000Z"
        device_name: hermes-mbp
        token_hint: abcdef…1234
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - sl_query
defaults:
  deny_tools:
    - sql_execution
`;
    await writeFile(path.join(projectRoot, "webui/config/access.yaml"), yaml, "utf8");
    const app = buildServer();
    await app.ready();

    const res = await request(app.server)
      .delete("/api/admin/agents/zhangsan/tokens/hermes-laptop")
      .send({ dryRun: true })
      .expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.dryRun).toBe(true);
    expect(res.body.data.proposed).toMatchObject({
      userId: "zhangsan",
      label: "hermes-laptop",
      token_id: "sha256:aaaa0000",
      token_hint: "abcdef…1234",
      device_name: "hermes-mbp",
      expires_at: "2027-01-01T00:00:00.000Z"
    });
    expect(res.body.data.impact).toMatchObject({
      agentId: "zhangsan",
      revokedTokenHashes: ["sha256:aaaa0000"],
      remainingTokenCount: 0,
      revokedRecordsWritten: false,
      authorizationNarrowed: false
    });
    expect(res.body.data.impact.narrowedSubjects).toEqual({
      kind: "subjects",
      tokenHashes: ["sha256:aaaa0000"],
      agentIds: []
    });
    // 预览不落盘、不写 revoked_tokens、不移除凭据。
    expect(await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8")).toBe(yaml);
    expect(revokedRows).toHaveLength(0);

    // 正常吊销路径保持可用。
    const revoked = await request(app.server)
      .delete("/api/admin/agents/zhangsan/tokens/hermes-laptop")
      .expect(200);
    expect(revoked.body.data.written).toBe(true);
    expect(revokedRows).toHaveLength(1);
    await app.close();
  });
});

describe("Access Governance Gate — Token endpoints", () => {
  it("POST token dryRun returns gate decision without generating or writing token", async () => {
    const app = buildServer();
    await app.ready();
    const beforeYaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ dryRun: true, label: "preview-only", expires_at: expiryInDays(30) })
      .expect(200);

    expect(res.body.data.dryRun).toBe(true);
    expect(res.body.data.gate).toBeDefined();
    expect(res.body.data.gate.targetKind).toBe("token");
    expect(res.body.data.proposed).toMatchObject({ userId: "zhangsan", label: "preview-only" });
    expect(res.body.data.token).toBeUndefined();

    const afterYaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(afterYaml).toBe(beforeYaml);
    expect(afterYaml).not.toContain("preview-only");
    await app.close();
  });

  it("POST token create returns gate decision in payload", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "new-laptop", expires_at: expiryInDays(30) })
      .expect(200);
    expect(res.body.data.gate).toBeDefined();
    expect(res.body.data.gate.targetKind).toBe("token");
    expect(res.body.data.gate.targetId).toContain("zhangsan:new-laptop");
    await app.close();
  });

  it("POST token create logs trace failures without blocking the durable write", async () => {
    traceWriteFailure.enabled = true;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "trace-failure-still-writes", expires_at: expiryInDays(30) })
      .expect(200);

    expect(res.body.data.gate).toBeDefined();
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).toContain("trace-failure-still-writes");
    expect(errorSpy).toHaveBeenCalledWith(
      "[lucy-admin] failed to write access governance gate trace",
      expect.objectContaining({
        targetKind: "token",
        targetId: "zhangsan:trace-failure-still-writes",
        error: "trace write unavailable"
      })
    );
    errorSpy.mockRestore();
    await app.close();
  });

  it("DELETE token returns gate decision in payload", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .delete("/api/admin/agents/zhangsan/tokens/hermes-laptop")
      .expect(200);
    expect(res.body.data.gate).toBeDefined();
    expect(res.body.data.gate.targetKind).toBe("token");
    await app.close();
  });
});

describe("POST /api/admin/agents/:userId/tokens/:label/renew", () => {
  it("extends expires_at without rotating hash or returning plaintext", async () => {
    const withExpiry = `users:
  - id: zhangsan
    name: 张三
    enabled: true
    tokens:
      - hash: "sha256:aaaa0000"
        label: hermes-laptop
        created: 2026-06-18
        token_hint: a1b2c3…9f0e
        expires_at: "${expiryInDays(30)}"
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - sl_query
defaults:
  deny_tools:
    - sql_execution
`;
    await writeFile(path.join(projectRoot, "webui/config/access.yaml"), withExpiry, "utf8");

    const app = buildServer();
    await app.ready();
    const next = expiryInDays(180);
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens/hermes-laptop/renew")
      .send({ expires_at: next })
      .expect(200);

    expect(res.body.ok).toBe(true);
    expect(res.body.data.token).toBeUndefined();
    expect(res.body.data.label).toBe("hermes-laptop");
    expect(res.body.data.expires_at).toBeTruthy();
    expect(res.body.data.runtimeAck).toBe(true);
    expect(res.body.data.gate).toBeDefined();

    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).toContain("sha256:aaaa0000");
    expect(yaml).toContain("label: hermes-laptop");
    expect(yaml).toContain("token_hint: a1b2c3…9f0e");
    expect(yaml).toContain("expires_at:");
    await app.close();
  });

  it("rejects shortening a still-valid expiry", async () => {
    const withExpiry = `users:
  - id: zhangsan
    name: 张三
    enabled: true
    tokens:
      - hash: "sha256:aaaa0000"
        label: hermes-laptop
        created: 2026-06-18
        expires_at: "${expiryInDays(180)}"
    allow:
      tables: []
      tools: []
defaults:
  deny_tools: []
`;
    await writeFile(path.join(projectRoot, "webui/config/access.yaml"), withExpiry, "utf8");
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens/hermes-laptop/renew")
      .send({ expires_at: expiryInDays(30) })
      .expect(400);
    expect(res.body.error.code).toBe("EXPIRES_AT_NOT_EXTENDED");
    await app.close();
  });

  it("allows renewing an expired token still present in YAML", async () => {
    const expiredYaml = `users:
  - id: zhangsan
    name: 张三
    enabled: true
    tokens:
      - hash: "sha256:aaaa0000"
        label: hermes-laptop
        created: 2026-06-18
        expires_at: "2020-01-01T00:00:00.000Z"
    allow:
      tables: []
      tools: []
defaults:
  deny_tools: []
`;
    await writeFile(path.join(projectRoot, "webui/config/access.yaml"), expiredYaml, "utf8");
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens/hermes-laptop/renew")
      .send({ expires_at: expiryInDays(90) })
      .expect(200);
    expect(res.body.data.runtimeAck).toBe(true);
    await app.close();
  });

  it("rejects renew when hash is in revoked_tokens even if YAML residual remains", async () => {
    revokedRows.push({
      token_hash: "sha256:aaaa0000",
      revoked_at: new Date().toISOString(),
      reason: "manual_revoke"
    });
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens/hermes-laptop/renew")
      .send({ expires_at: expiryInDays(90) })
      .expect(409);
    expect(res.body.error.code).toBe("TOKEN_REVOKED_NOT_RENEWABLE");
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).toContain("hermes-laptop");
    await app.close();
  });

  it("dryRun does not mutate YAML", async () => {
    const before = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens/hermes-laptop/renew")
      .send({ dryRun: true, expires_at: expiryInDays(90) })
      .expect(200);
    expect(res.body.data.dryRun).toBe(true);
    expect(res.body.data.gate).toBeDefined();
    expect(res.body.data.token).toBeUndefined();
    const after = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(after).toBe(before);
    await app.close();
  });

  it("allows same-expiry repair renew after a prior write", async () => {
    const withExpiry = `users:
  - id: zhangsan
    name: 张三
    enabled: true
    tokens:
      - hash: "sha256:aaaa0000"
        label: hermes-laptop
        created: 2026-06-18
        expires_at: "${expiryInDays(120)}"
    allow:
      tables: []
      tools: []
defaults:
  deny_tools: []
`;
    await writeFile(path.join(projectRoot, "webui/config/access.yaml"), withExpiry, "utf8");
    const app = buildServer();
    await app.ready();
    const target = expiryInDays(200);
    await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens/hermes-laptop/renew")
      .send({ expires_at: target })
      .expect(200);
    const repair = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens/hermes-laptop/renew")
      .send({ expires_at: target, repair: true })
      .expect(200);
    expect(repair.body.data.repair).toBe(true);
    expect(repair.body.data.token).toBeUndefined();
    await app.close();
  });
});

// REQ-0161 §5.2 — Token 提交动作与 Role/Agent 共用同一 per-project 发布协调器。
describe("REQ-0161 shared publish window for committed token writes", () => {
  const HOLDER_YAML = `users:
  - id: zhangsan
    name: 张三
    enabled: true
    tokens:
      - hash: "sha256:aaaa0000"
        label: hermes-laptop
        created: 2026-06-18
      - hash: "sha256:cccc0000"
        label: holder-write
        created: 2026-06-19
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - sl_query
defaults:
  deny_tools:
    - sql_execution
`;

  async function withShortWaitBudget<T>(fn: () => Promise<T>): Promise<T> {
    const prev = process.env.LUCY_PUBLISH_WAIT_BUDGET_MS;
    process.env.LUCY_PUBLISH_WAIT_BUDGET_MS = "120";
    try {
      return await fn();
    } finally {
      if (prev === undefined) delete process.env.LUCY_PUBLISH_WAIT_BUDGET_MS;
      else process.env.LUCY_PUBLISH_WAIT_BUDGET_MS = prev;
    }
  }

  it("blocks a committed issue behind a held access publication until a fresh config read", async () => {
    const app = buildServer();
    await app.ready();
    const { acquired, holder } = await acquirePublishCoordinatorLock(projectRoot, "role_policy_save");
    expect(acquired).toBe(true);
    let released = false;
    try {
      const pending = request(app.server)
        .post("/api/admin/agents/zhangsan/tokens")
        .send({ label: "window-create", expires_at: expiryInDays(30) });
      // 窗口被其他访问配置写持有期间，持有者先落盘自己的变更。
      await writeFile(path.join(projectRoot, "webui/config/access.yaml"), HOLDER_YAML, "utf8");
      await releasePublishCoordinatorLock(projectRoot, holder);
      released = true;
      const res = await pending;
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      // 提交在窗口内重读最新配置，持有者的落盘不被旧快照覆盖。
      const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
      expect(yaml).toContain("label: holder-write");
      expect(yaml).toContain("label: window-create");
      expect(yaml).toContain("label: hermes-laptop");
    } finally {
      if (!released) await releasePublishCoordinatorLock(projectRoot, holder);
    }
    await app.close();
  });

  it("refuses a committed issue with the shared busy mapping while publication stays held", () =>
    withShortWaitBudget(async () => {
      const app = buildServer();
      await app.ready();
      const { acquired, holder } = await acquirePublishCoordinatorLock(projectRoot, "role_policy_save");
      expect(acquired).toBe(true);
      try {
        const res = await request(app.server)
          .post("/api/admin/agents/zhangsan/tokens")
          .send({ label: "busy-create", expires_at: expiryInDays(30) });
        expect(res.status).toBe(503);
        expect(res.body.ok).toBe(false);
        expect(res.body.error.code).toBe("PUBLISH_COORDINATOR_BUSY");
        expect(res.headers["retry-after"]).toBeTruthy();
        expect(res.body.error.detail.requestedKind).toBe("agent_save");
        expect(res.body.error.detail.holder.kind).toBe("role_policy_save");
        const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
        expect(yaml).not.toContain("busy-create");
      } finally {
        await releasePublishCoordinatorLock(projectRoot, holder);
      }
      // 普通签发回归：窗口释放后同一请求照常成交。
      const after = await request(app.server)
        .post("/api/admin/agents/zhangsan/tokens")
        .send({ label: "busy-create", expires_at: expiryInDays(30) })
        .expect(200);
      expect(after.body.data.written).toBe(true);
      await app.close();
    }));

  it("revoke and renew join the same shared window", () =>
    withShortWaitBudget(async () => {
      const app = buildServer();
      await app.ready();
      const { acquired, holder } = await acquirePublishCoordinatorLock(projectRoot, "agent_save");
      expect(acquired).toBe(true);
      try {
        const revoke = await request(app.server)
          .delete("/api/admin/agents/zhangsan/tokens/hermes-laptop");
        expect(revoke.status).toBe(503);
        expect(revoke.body.error.code).toBe("PUBLISH_COORDINATOR_BUSY");
        const renew = await request(app.server)
          .post("/api/admin/agents/zhangsan/tokens/hermes-laptop/renew")
          .send({ expires_at: expiryInDays(90) });
        expect(renew.status).toBe(503);
        expect(renew.body.error.code).toBe("PUBLISH_COORDINATOR_BUSY");
        // 忙拒绝不产生任何吊销记录或 ACL 变更。
        expect(revokedRows).toHaveLength(0);
        const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
        expect(yaml).toContain("hermes-laptop");
      } finally {
        await releasePublishCoordinatorLock(projectRoot, holder);
      }
      const revokeAfter = await request(app.server)
        .delete("/api/admin/agents/zhangsan/tokens/hermes-laptop")
        .expect(200);
      expect(revokeAfter.body.data.written).toBe(true);
      await app.close();
    }));

  it("keeps dry-run previews outside the shared window", async () => {
    const app = buildServer();
    await app.ready();
    const before = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    const { acquired, holder } = await acquirePublishCoordinatorLock(projectRoot, "batch_import");
    expect(acquired).toBe(true);
    try {
      const preview = await request(app.server)
        .post("/api/admin/agents/zhangsan/tokens")
        .send({ dryRun: true, label: "preview-window", expires_at: expiryInDays(30) });
      expect(preview.status).toBe(200);
      expect(preview.body.data.dryRun).toBe(true);
      const renewPreview = await request(app.server)
        .post("/api/admin/agents/zhangsan/tokens/hermes-laptop/renew")
        .send({ dryRun: true, expires_at: expiryInDays(90) });
      expect(renewPreview.status).toBe(200);
      expect(renewPreview.body.data.dryRun).toBe(true);
      expect(await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8")).toBe(before);
    } finally {
      await releasePublishCoordinatorLock(projectRoot, holder);
    }
    await app.close();
  });
});

describe("GET /api/admin/tokens", () => {
  it("returns aggregated tokens across agents with stats", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .get("/api/admin/tokens")
      .expect(200);

    expect(res.body.ok).toBe(true);
    expect(res.body.data.tokens).toHaveLength(1);
    const token = res.body.data.tokens[0];
    expect(token.label).toBe("hermes-laptop");
    expect(token.agent.id).toBe("zhangsan");
    expect(token.agent.name).toBe("张三");
    expect(token.status).toBe("available");
    // Fixture has no token_hint — must not fabricate from hash.
    expect(token.tokenHint).toBeNull();
    expect(token.hashPrefix).toMatch(/^sha256:/);
    expect(res.body.data.stats).toEqual({
      totalTokens: 1,
      availableTokens: 1,
      activeLast7dTokens: 0,
      expiringSoonTokens: 0,
      expiredTokens: 0
    });
    await app.close();
  });

  it("returns tokenHint for newly created tokens and keeps hashPrefix for audit", async () => {
    const app = buildServer();
    await app.ready();
    const created = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "hint-list-check", expires_at: expiryInDays(30) })
      .expect(200);
    const plain = created.body.data.token as string;
    const expectedHint = `${plain.slice(0, 6)}…${plain.slice(-4)}`;

    const res = await request(app.server).get("/api/admin/tokens").expect(200);
    const row = res.body.data.tokens.find((t: { label: string }) => t.label === "hint-list-check");
    expect(row).toBeTruthy();
    expect(row.tokenHint).toBe(expectedHint);
    expect(row.hashPrefix).toMatch(/^sha256:/);
    await app.close();
  });

  it("filters tokens by search query", async () => {
    const app = buildServer();
    await app.ready();
    const resMatch = await request(app.server)
      .get("/api/admin/tokens?search=hermes")
      .expect(200);
    expect(resMatch.body.data.tokens).toHaveLength(1);

    const resNone = await request(app.server)
      .get("/api/admin/tokens?search=nonexistent")
      .expect(200);
    expect(resNone.body.data.tokens).toHaveLength(0);
    await app.close();
  });
});

describe("token issue discoverability", () => {
  const t0 = Date.parse("2026-06-15T08:00:00.000Z");
  let dateNow: ReturnType<typeof vi.spyOn> | undefined;
  const previousMcp = process.env.LUCY_PUBLIC_MCP_URL;

  function expectedPreset(days: number): string {
    return normalizeNewTokenExpiry(presetExpiryDateString(days, t0), t0);
  }

  beforeEach(() => {
    dateNow = vi.spyOn(Date, "now").mockReturnValue(t0);
  });

  afterEach(() => {
    dateNow?.mockRestore();
    if (previousMcp === undefined) delete process.env.LUCY_PUBLIC_MCP_URL;
    else process.env.LUCY_PUBLIC_MCP_URL = previousMcp;
  });

  it("SC-07 duplicate label returns a non-sensitive existingToken", async () => {
    const app = buildServer();
    await app.ready();
    const created = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "taken-label", expires_in: "30d" })
      .expect(200);
    const plain = created.body.data.token as string;
    const again = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "taken-label", expires_in: "30d" })
      .expect(409);
    expect(again.body.error.code).toBe("TOKEN_LABEL_TAKEN");
    const existing = again.body.error.detail.existingToken;
    expect(existing.label).toBe("taken-label");
    expect(existing.created).toBeTruthy();
    expect(existing.expires_at).toBe(expectedPreset(30));
    expect(existing.status).toBe("available");
    expect(existing.tokenHint).toBe(created.body.data.token_hint);
    expect(existing.hashPrefix).toMatch(/^sha256:/);
    expect(existing.token).toBeUndefined();
    expect(existing.hash).toBeUndefined();
    expect(JSON.stringify(again.body)).not.toContain(plain);
    const listed = await request(app.server).get("/api/admin/tokens").expect(200);
    const row = listed.body.data.tokens.find((token: { label: string }) => token.label === "taken-label");
    expect(row.label).toBe(existing.label);
    expect(row.created).toBe(existing.created);
    expect(row.expires_at).toBe(existing.expires_at);
    expect(row.status).toBe(existing.status);
    expect(row.tokenHint).toBe(existing.tokenHint);
    expect(row.hashPrefix).toBe(existing.hashPrefix);
    await app.close();
  });

  it("SC-11 expires_in 365d matches the fixed t0 preset", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "year-token", expires_in: "365d" })
      .expect(200);
    expect(res.body.data.expires_at).toBe(expectedPreset(365));
    await app.close();
  });

  it("SC-12 accepts equal expiry fields and rejects a conflict", async () => {
    const app = buildServer();
    await app.ready();
    const equal = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "equal-expiry", expires_in: "365d", expires_at: expectedPreset(365) })
      .expect(200);
    expect(equal.body.data.expires_at).toBe(expectedPreset(365));
    const conflict = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "conflict-expiry", expires_in: "30d", expires_at: expectedPreset(365) })
      .expect(400);
    expect(conflict.body.error.code).toBe("EXPIRES_CONFLICT");
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).not.toContain("conflict-expiry");
    await app.close();
  });

  it("SC-13 rejects expires_in 7d", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "week-token", expires_in: "7d" })
      .expect(400);
    expect(res.body.error.code).toBe("EXPIRES_IN_INVALID");
    await app.close();
  });

  it("SC-14 gates clientConfigs on a configured MCP endpoint", async () => {
    const app = buildServer();
    await app.ready();
    const before = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");

    delete process.env.LUCY_PUBLIC_MCP_URL;
    const fallback = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "fallback-token", expires_in: "30d", includeClientConfigs: true })
      .expect(503);
    expect(fallback.body.error.code).toBe("MCP_ENDPOINT_UNAVAILABLE");
    expect(fallback.body.data?.token).toBeUndefined();
    expect(fallback.body.data?.clientConfigs).toBeUndefined();

    process.env.LUCY_PUBLIC_MCP_URL = "not-a-url";
    const invalid = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "invalid-token", expires_in: "30d", includeClientConfigs: true })
      .expect(503);
    expect(invalid.body.error.code).toBe("MCP_ENDPOINT_UNAVAILABLE");

    process.env.LUCY_PUBLIC_MCP_URL = "ftp://lucy.example.com/mcp";
    const ftp = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "ftp-token", expires_in: "30d", includeClientConfigs: true })
      .expect(503);
    expect(ftp.body.error.code).toBe("MCP_ENDPOINT_UNAVAILABLE");
    expect(await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8")).toBe(before);

    process.env.LUCY_PUBLIC_MCP_URL = "https://lucy.example.com/agent";
    const recommended = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "path-token", expires_in: "30d", includeClientConfigs: true })
      .expect(200);
    expect(recommended.body.data.token).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(recommended.body.data.clientConfigs).sort()).toEqual(["claude_code", "codex", "cursor", "json"]);

    process.env.LUCY_PUBLIC_MCP_URL = "https://lucy.example.com/mcp";
    const issued = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "config-token", expires_in: "30d", includeClientConfigs: true })
      .expect(200);
    const plain = issued.body.data.token as string;
    const configs = issued.body.data.clientConfigs;
    expect(Object.keys(configs).sort()).toEqual(["claude_code", "codex", "cursor", "json"]);
    const cursor = JSON.parse(configs.cursor.snippet);
    const generic = JSON.parse(configs.json.snippet);
    expect(JSON.stringify(cursor)).toContain("https://lucy.example.com/mcp");
    expect(JSON.stringify(cursor)).toContain(plain);
    expect(JSON.stringify(generic)).toContain(plain);
    expect(configs.claude_code.snippet).toContain("https://lucy.example.com/mcp");
    expect(configs.codex.snippet).toContain("https://lucy.example.com/mcp");
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).not.toContain(plain);
    expect(yaml).not.toContain(recommended.body.data.token);
    await app.close();
  });

  it("SC-15 omits clientConfigs unless includeClientConfigs is true", async () => {
    process.env.LUCY_PUBLIC_MCP_URL = "https://lucy.example.com/mcp";
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "no-fragment", expires_in: "30d" })
      .expect(200);
    expect(res.body.data).not.toHaveProperty("clientConfigs");
    await app.close();
  });

  it("SC-19 dryRun shares resolve_expiry and skips mint plus endpoint failures", async () => {
    delete process.env.LUCY_PUBLIC_MCP_URL;
    const app = buildServer();
    await app.ready();
    const before = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    const preview = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ dryRun: true, label: "preview-year", expires_in: "365d", includeClientConfigs: true })
      .expect(200);
    expect(preview.body.data.dryRun).toBe(true);
    expect(preview.body.data.proposed.expires_at).toBe(expectedPreset(365));
    expect(preview.body.data.token).toBeUndefined();
    expect(preview.body.data).not.toHaveProperty("clientConfigs");
    expect(await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8")).toBe(before);

    const invalid = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ dryRun: true, label: "preview-bad", expires_in: "7d", includeClientConfigs: true })
      .expect(400);
    expect(invalid.body.error.code).toBe("EXPIRES_IN_INVALID");

    const conflict = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({
        dryRun: true,
        label: "preview-conflict",
        expires_in: "30d",
        expires_at: expectedPreset(365),
        includeClientConfigs: true
      })
      .expect(400);
    expect(conflict.body.error.code).toBe("EXPIRES_CONFLICT");
    expect(await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8")).toBe(before);

    const issued = await request(app.server)
      .post("/api/admin/agents/zhangsan/tokens")
      .send({ label: "real-year", expires_in: "90d" })
      .expect(200);
    expect(issued.body.data.expires_at).toBe(expectedPreset(90));
    await app.close();
  });
});

// REQ-0161 Spec §5.1 — 绑定 Wave-1 写授权的 Agent 的 Token 仅所有者可签发/吊销/续期；
// 明文仅在运行策略确认后交付。本组用例用 `app.inject`（不监听端口）。
describe("REQ-0161 §5.1 Wave-A write-grant token owner gate", () => {
  const WAVE_A_KTX_YAML = `connections:
  demo-mysql:
    driver: mysql
    host: 127.0.0.1
    database: demo
`;

  function waveAAccessYaml(options?: {
    scope?: string;
    multiRole?: boolean;
    legacyRole?: boolean;
    disabled?: boolean;
  }): string {
    const scope = options?.scope ?? "demo-mysql";
    const binding = options?.legacyRole
      ? "    role: lucy_config\n"
      : options?.multiRole
        ? "    roles:\n      - viewer\n      - lucy_config\n"
        : "    roles:\n      - lucy_config\n";
    return `roles:
  viewer:
    description: 普通问数
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - sl_query
  lucy_config:
    description: 配置运维（Wave-1 写授权）
    allow:
      ops:
        - tools:
            - lucy_ops_connection_tables
          asset_kinds:
            - governance
          connections:
            - ${scope}
        - tools:
            - lucy_ops_source_import
          asset_kinds:
            - semantic
          connections:
            - ${scope}
users:
  - id: demo_config
    name: 配置运维 Agent
    enabled: ${options?.disabled ? "false" : "true"}
${binding}    tokens:
      - hash: "sha256:cccc0000"
        label: cfg-laptop
        created: 2026-06-18
  - id: zhangsan
    name: 张三
    enabled: true
    tokens: []
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - sl_query
defaults:
  deny_tools: []
`;
  }

  let prevAuth: string | undefined;
  let prevAdmins: string | undefined;
  let prevSecret: string | undefined;

  function accessYamlPath(): string {
    return path.join(projectRoot, "webui", "config", "access.yaml");
  }

  async function mountWaveA(options?: Parameters<typeof waveAAccessYaml>[0]): Promise<void> {
    await writeFile(path.join(projectRoot, "ktx.yaml"), WAVE_A_KTX_YAML, "utf8");
    await writeFile(accessYamlPath(), waveAAccessYaml(options), "utf8");
  }

  function useRequiredAuth(): void {
    process.env.LUCY_WEBUI_AUTH = "required";
    process.env.LUCY_ADMINS_CONFIG_PATH = path.join(projectRoot, "webui", "config", "admins.yaml");
    process.env.LUCY_WEBUI_SESSION_SECRET = "test-session-secret-32bytes-min!!";
    resetAdminsCache();
    resetSessionSecretCache();
  }

  function setCookieOf(headers: Record<string, unknown>): string {
    const raw = headers["set-cookie"];
    return String(Array.isArray(raw) ? raw[0] : raw).split(";")[0];
  }

  async function loginCookies(app: FastifyInstance): Promise<{ owner: string; operator: string }> {
    const boot = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      payload: { adminId: "owner_1", displayName: "owner", password: "owner-password-1" }
    });
    expect(boot.statusCode).toBe(200);
    const owner = setCookieOf(boot.headers);
    const created = await app.inject({
      method: "POST",
      url: "/api/admin/admins",
      headers: { cookie: owner },
      payload: { adminId: "op_1", displayName: "op", password: "operator-password-1", role: "operator" }
    });
    expect(created.statusCode).toBe(200);
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { adminId: "op_1", password: "operator-password-1" }
    });
    expect(login.statusCode).toBe(200);
    return { owner, operator: setCookieOf(login.headers) };
  }

  function issueToken(app: FastifyInstance, cookie: string, userId: string, label: string) {
    return app.inject({
      method: "POST",
      url: `/api/admin/agents/${userId}/tokens`,
      headers: { cookie },
      payload: { label, expires_at: expiryInDays(30) }
    });
  }

  function revokeToken(app: FastifyInstance, cookie: string, userId: string, label: string) {
    return app.inject({
      method: "DELETE",
      url: `/api/admin/agents/${userId}/tokens/${label}`,
      headers: { cookie }
    });
  }

  beforeEach(() => {
    prevAuth = process.env.LUCY_WEBUI_AUTH;
    prevAdmins = process.env.LUCY_ADMINS_CONFIG_PATH;
    prevSecret = process.env.LUCY_WEBUI_SESSION_SECRET;
  });

  afterEach(() => {
    if (prevAuth === undefined) delete process.env.LUCY_WEBUI_AUTH;
    else process.env.LUCY_WEBUI_AUTH = prevAuth;
    if (prevAdmins === undefined) delete process.env.LUCY_ADMINS_CONFIG_PATH;
    else process.env.LUCY_ADMINS_CONFIG_PATH = prevAdmins;
    if (prevSecret === undefined) delete process.env.LUCY_WEBUI_SESSION_SECRET;
    else process.env.LUCY_WEBUI_SESSION_SECRET = prevSecret;
    clearInMemoryRecoveryRequiredSync();
    resetAdminsCache();
    resetSessionSecretCache();
  });

  it("rejects operator issue/revoke with OWNER_REQUIRED and keeps the owner path working", async () => {
    await mountWaveA();
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);
    const before = await readFile(accessYamlPath(), "utf8");

    const deniedIssue = await issueToken(app, cookies.operator, "demo_config", "op-token");
    expect(deniedIssue.statusCode).toBe(403);
    expect(deniedIssue.json().error.code).toBe("OWNER_REQUIRED");

    const deniedRevoke = await revokeToken(app, cookies.operator, "demo_config", "cfg-laptop");
    expect(deniedRevoke.statusCode).toBe(403);
    expect(deniedRevoke.json().error.code).toBe("OWNER_REQUIRED");

    // 拒绝不产生任何凭据变更或吊销记录。
    expect(await readFile(accessYamlPath(), "utf8")).toBe(before);
    expect(revokedRows).toHaveLength(0);

    const issued = await issueToken(app, cookies.owner, "demo_config", "owner-token");
    expect(issued.statusCode).toBe(200);
    // recheck 的第二道 auth 不得覆盖路由原始的 private, no-store 口径。
    expect(issued.headers["cache-control"]).toBe("private, no-store");
    expect(issued.headers.pragma).toBe("no-cache");
    expect(issued.headers.expires).toBe("0");
    expect(issued.json().data.token).toMatch(/^[0-9a-f]{64}$/);
    expect(issued.json().data.runtimeAck).toBe(true);

    const revoked = await revokeToken(app, cookies.owner, "demo_config", "owner-token");
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json().data.written).toBe(true);
    expect(revokedRows.some((row) => row.reason === "manual_revoke")).toBe(true);
    await app.close();
  });

  it("rejects the operator before exposing the duplicate-label hint", async () => {
    await mountWaveA();
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);

    const res = await issueToken(app, cookies.operator, "demo_config", "cfg-laptop");
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("OWNER_REQUIRED");
    expect(res.json().error.detail?.existingToken).toBeUndefined();
    await app.close();
  });

  it("covers multi-role, legacy single role and disabled agents without delegated_from", async () => {
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);

    for (const variant of [{ multiRole: true }, { legacyRole: true }, { disabled: true }] as const) {
      await mountWaveA(variant);
      const label = `op-${Object.keys(variant)[0]}`;
      const res = await issueToken(app, cookies.operator, "demo_config", label);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("OWNER_REQUIRED");
      const yaml = await readFile(accessYamlPath(), "utf8");
      expect(yaml).not.toContain(label);
    }
    await app.close();
  });

  it("does not gate grants whose connections are absent from the actual project", async () => {
    await mountWaveA({ scope: "ghost-conn" });
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);

    // 复审 1：声明域结构精确即计为 W-A 绑定，即使授权连接当前不在 ktx.yaml——
    // 连接新增不经 ACL 发布窗口，休眠声明不可绕开管理面门禁。
    const denied = await issueToken(app, cookies.operator, "demo_config", "ghost-scope");
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe("OWNER_REQUIRED");

    const issued = await issueToken(app, cookies.owner, "demo_config", "ghost-scope");
    expect(issued.statusCode).toBe(200);
    expect(issued.json().data.token).toMatch(/^[0-9a-f]{64}$/);
    await app.close();
  });

  it("keeps the existing operator path for ordinary inquiry agents", async () => {
    await mountWaveA();
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);

    // 普通问数 Agent 的 Token 管理沿用现行规则（§5.1 第四行），运维可执行成功路径。
    const issued = await issueToken(app, cookies.operator, "zhangsan", "op-ordinary");
    expect(issued.statusCode).toBe(200);
    expect(issued.json().data.token).toMatch(/^[0-9a-f]{64}$/);
    expect(issued.json().data.runtimeAck).toBe(true);

    const revoked = await revokeToken(app, cookies.operator, "zhangsan", "op-ordinary");
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json().data.written).toBe(true);
    await app.close();
  });

  it("withholds plaintext on failed runtime ack, marks durable recovery and keeps the revocation path", async () => {
    await mountWaveA();
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);

    const ackSpy = vi.spyOn(acl, "evaluateRuntimeAck").mockReturnValueOnce(false);
    const res = await issueToken(app, cookies.owner, "demo_config", "wa-ack-failed");
    ackSpy.mockRestore();

    // 复审 3：写入已落盘但运行策略未确认属未知闭环——明文不交付，实例进入持久恢复。
    expect(res.statusCode).toBe(503);
    const body = res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("ACCESS_RECOVERY_REQUIRED");
    expect(body.error.detail.runtimeAck).toBe(false);
    expect(body.error.detail.recoveryRequired).toBe(true);
    expect(body.error.message).toContain("恢复");
    const serialized = JSON.stringify(body);
    expect(serialized).not.toMatch(/"token"\s*:/);
    expect(serialized).not.toMatch(/"hash"\s*:/);
    expect(serialized).not.toContain("clientConfigs");
    expect(serialized).not.toContain('"written":true');
    // 精确恢复标记已持久化且先于终态写入；受影响写被既有 recheck 阻断。
    expect((await readAccessRecoveryState(projectRoot)).required).toBe(true);
    expect(auditSequence.events).toContain("audit_intent");
    expect(auditSequence.events).toContain("audit_terminal:failed");
    const blocked = await issueToken(app, cookies.owner, "demo_config", "blocked-after-marker");
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error.code).toBe("ACCESS_RECOVERY_REQUIRED");
    expect(await readFile(accessYamlPath(), "utf8")).not.toContain("blocked-after-marker");

    // 磁盘凭据行保持持久；恢复核验后可沿既有路径吊销未确认凭据。
    const yamlAfterWrite = await readFile(accessYamlPath(), "utf8");
    expect(yamlAfterWrite).toContain("label: wa-ack-failed");
    const persistedHash = yamlAfterWrite.match(/hash:\s*"?(sha256:[0-9a-f]{64})"?/)?.[1];
    expect(persistedHash).toBeTruthy();

    await clearAccessRecoveryRequired(projectRoot);
    const revoked = await revokeToken(app, cookies.owner, "demo_config", "wa-ack-failed");
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json().data.written).toBe(true);
    expect(revokedRows.some((row) => row.token_hash === persistedHash)).toBe(true);

    // 运行策略恢复后由所有者重新签发同一标签并交付明文。
    const reissued = await issueToken(app, cookies.owner, "demo_config", "wa-ack-failed");
    expect(reissued.statusCode).toBe(200);
    expect(reissued.json().data.token).toMatch(/^[0-9a-f]{64}$/);
    expect(reissued.json().data.runtimeAck).toBe(true);
    await app.close();
  });

  it("W-A revoke persists the audit intent before the irrevocable revocation", async () => {
    await mountWaveA();
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);

    const res = await revokeToken(app, cookies.owner, "demo_config", "cfg-laptop");
    expect(res.statusCode).toBe(200);
    expect(res.json().data.written).toBe(true);
    expect(res.json().data.runtimeAck).toBe(true);
    expect(revokedRows.some((row) => row.token_hash === "sha256:cccc0000")).toBe(true);
    const intentAt = auditSequence.events.indexOf("audit_intent");
    const revokeAt = auditSequence.events.indexOf("revoke_row");
    // 意图先于不可撤销的吊销落盘；运行确认完成后写 committed 终态。
    expect(intentAt).toBeGreaterThanOrEqual(0);
    expect(revokeAt).toBeGreaterThan(intentAt);
    expect(auditSequence.events).toContain("audit_terminal:committed");
    expect((await readAccessRecoveryState(projectRoot)).required).toBe(false);
    await app.close();
  });

  it("W-A revoke without durable revocation never touches ACL and needs no marker", async () => {
    await mountWaveA();
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);
    const before = await readFile(accessYamlPath(), "utf8");

    auditSequence.failRevokeInsert = true;
    const res = await revokeToken(app, cookies.owner, "demo_config", "cfg-laptop");
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe("TOKEN_REVOKE_WRITE_FAILED");
    // 闭环可证明：意图已持久，吊销未落实，ACL 完全不动，也无需恢复标记。
    expect(await readFile(accessYamlPath(), "utf8")).toBe(before);
    expect(revokedRows).toHaveLength(0);
    expect(auditSequence.events).toContain("audit_intent");
    expect((await readAccessRecoveryState(projectRoot)).required).toBe(false);
    await app.close();
  });

  it("W-A revoke with unconfirmed runtime never rolls back and blocks writes via the recovery marker", async () => {
    await mountWaveA();
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);

    const ackSpy = vi.spyOn(acl, "evaluateRuntimeAck").mockReturnValueOnce(false);
    const res = await revokeToken(app, cookies.owner, "demo_config", "cfg-laptop");
    ackSpy.mockRestore();

    expect(res.statusCode).toBe(503);
    expect(res.json().ok).toBe(false);
    expect(res.json().error.code).toBe("ACCESS_RECOVERY_REQUIRED");
    expect(res.json().error.detail.recoveryRequired).toBe(true);
    // 已知持久的吊销绝不回滚。
    expect(revokedRows.some((row) => row.token_hash === "sha256:cccc0000")).toBe(true);
    expect(await readFile(accessYamlPath(), "utf8")).not.toContain("cfg-laptop");
    // 精确恢复标记已写；受影响写（含本 W-A 后续写）被既有 recheck 阻断。
    expect((await readAccessRecoveryState(projectRoot)).required).toBe(true);
    const blocked = await issueToken(app, cookies.owner, "demo_config", "after-marker");
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error.code).toBe("ACCESS_RECOVERY_REQUIRED");
    expect(await readFile(accessYamlPath(), "utf8")).not.toContain("after-marker");
    await clearAccessRecoveryRequired(projectRoot);
    await app.close();
  });

  it("ordinary revoke keeps the legacy outcome on unconfirmed ack and sets no marker", async () => {
    // 普通 Agent 沿用既有行为：ack 未确认不构成失败返回，也不触发恢复标记。
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);

    const ackSpy = vi.spyOn(acl, "evaluateRuntimeAck").mockReturnValueOnce(false);
    const res = await revokeToken(app, cookies.owner, "zhangsan", "hermes-laptop");
    ackSpy.mockRestore();

    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    expect(res.json().data.written).toBe(true);
    expect(res.json().data.runtimeAck).toBe(false);
    expect(revokedRows.some((row) => row.token_hash === "sha256:aaaa0000")).toBe(true);
    expect((await readAccessRecoveryState(projectRoot)).required).toBe(false);
    await app.close();
  });

  it("keeps the durable pending intent when the recovery marker itself cannot persist (real fs fault)", async () => {
    await mountWaveA();
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);
    // 真实故障注入：窗口内运行确认返回 false 的瞬间，把恢复标记路径换成目录，
    // 标记的原子 tmp+rename 必然失败；此前窗口入口的恢复核验已通过（目录尚未存在）。
    const markerAbs = path.join(projectRoot, ".ktx-ui", "access-recovery.json");

    let res: Awaited<ReturnType<typeof issueToken>>;
    try {
      const ackSpy = vi.spyOn(acl, "evaluateRuntimeAck").mockImplementationOnce(() => {
        mkdirSync(markerAbs, { recursive: true });
        return false;
      });
      res = await issueToken(app, cookies.owner, "demo_config", "wa-marker-fault");
      ackSpy.mockRestore();
    } finally {
      await rm(markerAbs, { recursive: true, force: true }).catch(() => undefined);
    }

    expect(res.statusCode).toBe(503);
    const body = res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("ACCESS_RECOVERY_REQUIRED");
    expect(body.error.detail.recoveryRequired).toBe(true);
    const serialized = JSON.stringify(body);
    // 未知闭环绝不交付明文，也不返回存储层原文。
    expect(serialized).not.toMatch(/"token"\s*:/);
    expect(serialized).not.toMatch(/"hash"\s*:/);
    expect(serialized).not.toContain('"written":true');
    // 标记未持久化 ⇒ 保持原 durable pending 意图，不提前写终态。
    expect(auditSequence.events).toContain("audit_intent");
    const accessIntents = [...auditSequence.intents.entries()].filter(
      ([, intent]) => intent.filePath === "webui/config/access.yaml"
    );
    expect(accessIntents).toHaveLength(1);
    expect(accessIntents[0][1].status).toBe("pending");
    // 模拟重启：进程内 latch 无效后按持久记录重读——pending 意图关闭恢复门禁。
    clearInMemoryRecoveryRequiredSync();
    expect((await readAccessRecoveryState(projectRoot)).required).toBe(true);
    // 恢复闸关闭期间新的写被 recheck 阻断（不留隐式开放窗口）。
    const blocked = await issueToken(app, cookies.owner, "demo_config", "after-marker-fault");
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error.code).toBe("ACCESS_RECOVERY_REQUIRED");

    await clearAccessRecoveryRequired(projectRoot);
    await app.close();
  });

  it("re-gates an Agent lifecycle write when the owner session is demoted while queued", async () => {
    await mountWaveA();
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);
    const before = await readFile(accessYamlPath(), "utf8");

    const { acquired, holder } = await acquirePublishCoordinatorLock(projectRoot, "agent_save");
    expect(acquired).toBe(true);
    let released = false;
    try {
      // owner 会话发起停用 W-A 绑定 Agent 的提交，请求持有合法会话但在窗口外排队。
      const pending = app.inject({
        method: "PATCH",
        url: "/api/admin/agents/demo_config",
        headers: { cookie: cookies.owner },
        payload: { dryRun: false, patch: { enabled: false } }
      });
      // 排队期间 owner_1 被降级为 operator（会话本身仍有效），复审 2 要求提交窗口重判。
      await vi.waitFor(() => expect(inProcessPublishWaitersForTests()).toBe(1));
      const adminsPath = path.join(projectRoot, "webui", "config", "admins.yaml");
      const adminsYaml = await readFile(adminsPath, "utf8");
      const stagedAdminsPath = `${adminsPath}.demoted`;
      await writeFile(stagedAdminsPath, adminsYaml.replace("role: owner", "role: operator"), "utf8");
      await rename(stagedAdminsPath, adminsPath);
      resetAdminsCache();
      await releasePublishCoordinatorLock(projectRoot, holder);
      released = true;
      const res = await pending;
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("OWNER_REQUIRED");
      expect(await readFile(accessYamlPath(), "utf8")).toBe(before);
    } finally {
      if (!released) await releasePublishCoordinatorLock(projectRoot, holder);
    }
    await app.close();
  });

  it("grants the same lifecycle write when the owner session stays current", async () => {
    await mountWaveA();
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);

    const res = await app.inject({
      method: "PATCH",
      url: "/api/admin/agents/demo_config",
      headers: { cookie: cookies.owner },
      payload: { dryRun: false, patch: { enabled: false } }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.written).toBe(true);
    await app.close();
  });

  async function mountManualSelectorProject(): Promise<void> {
    await mkdir(path.join(projectRoot, "semantic-layer", "demo-mysql", "_schema"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "semantic-layer", "demo-mysql", "_schema", "dataforai.yaml"),
      `tables:
  superstore_orders:
    table: dataforai.superstore_orders
  orders:
    table: dataforai.orders
`,
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  demo-mysql:
    driver: mysql
    host: 127.0.0.1
    database: demo
    enabled_tables:
      - dataforai.superstore_orders
      - dataforai.orders
`,
      "utf8"
    );
    await writeFile(
      accessYamlPath(),
      `roles:
  manual_wide:
    description: 手工选择器宽包
    allow:
      connections:
        - demo-mysql
      tableSelectors:
        - connection: demo-mysql
          schema: dataforai
          names:
            - superstore_orders
            - orders
      tools:
        - lucy_query
  manual_narrow:
    description: 手工选择器窄包
    allow:
      connections:
        - demo-mysql
      tableSelectors:
        - connection: demo-mysql
          schema: dataforai
          names:
            - superstore_orders
      tools:
        - lucy_query
users:
  - id: wide_agent
    name: 宽包 Agent
    enabled: true
    roles:
      - manual_wide
    tokens: []
  - id: narrow_agent
    name: 窄包 Agent
    enabled: true
    roles:
      - manual_narrow
    tokens: []
  - id: mixed_agent
    name: 混合角色 Agent
    enabled: true
    roles:
      - manual_wide
      - manual_narrow
    tokens: []
defaults:
  deny_tools: []
`,
      "utf8"
    );
  }

  it("REQ-0177 S3 B1: manual tableSelectors covering all enabled tables requires owner for token issue; narrow selector stays Ops-manageable", async () => {
    await mountManualSelectorProject();
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);
    const before = await readFile(accessYamlPath(), "utf8");

    const denied = await issueToken(app, cookies.operator, "wide_agent", "op-manual-wide");
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe("OWNER_REQUIRED");
    expect(await readFile(accessYamlPath(), "utf8")).toBe(before);

    // 合法主路径：纯窄包 Agent 仍由运维签发。
    const narrow = await issueToken(app, cookies.operator, "narrow_agent", "op-manual-narrow");
    expect(narrow.statusCode).toBe(200);
    expect(narrow.json().data.token).toMatch(/^[0-9a-f]{64}$/);
    expect(await readAccessRecoveryState(projectRoot)).toEqual({ required: false });

    // Owner 仍可签发手工选择器宽包 Agent。
    const ownerIssue = await issueToken(app, cookies.owner, "wide_agent", "owner-manual-wide");
    expect(ownerIssue.statusCode, JSON.stringify(ownerIssue.json())).toBe(200);
    expect(ownerIssue.json().data.token).toMatch(/^[0-9a-f]{64}$/);
    await app.close();
  });

  it("REQ-0178 S3 B2: mixed [wide, narrow] role agent requires owner for toggle and delete; pure narrow agent stays Ops-manageable", async () => {
    await mountManualSelectorProject();
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);

    const deniedToggle = await app.inject({
      method: "PATCH",
      url: "/api/admin/agents/mixed_agent",
      headers: { cookie: cookies.operator },
      payload: { dryRun: false, patch: { enabled: false } }
    });
    expect(deniedToggle.statusCode).toBe(403);
    expect(deniedToggle.json().error.code).toBe("OWNER_REQUIRED");

    const deniedDelete = await app.inject({
      method: "DELETE",
      url: "/api/admin/agents/mixed_agent",
      headers: { cookie: cookies.operator }
    });
    expect(deniedDelete.statusCode).toBe(403);
    expect(deniedDelete.json().error.code).toBe("OWNER_REQUIRED");
    expect(await readFile(accessYamlPath(), "utf8")).toContain("mixed_agent");

    // 对照：纯窄包 Agent 非 Owner 仍可启停与删除。
    const allowedToggle = await app.inject({
      method: "PATCH",
      url: "/api/admin/agents/narrow_agent",
      headers: { cookie: cookies.operator },
      payload: { dryRun: false, patch: { enabled: false } }
    });
    expect(allowedToggle.statusCode).toBe(200);
    expect(allowedToggle.json().data.written).toBe(true);

    const allowedDelete = await app.inject({
      method: "DELETE",
      url: "/api/admin/agents/narrow_agent",
      headers: { cookie: cookies.operator }
    });
    expect(allowedDelete.statusCode, JSON.stringify(allowedDelete.json())).toBe(200);
    expect(allowedDelete.json().data.written).toBe(true);

    // Owner 混合角色启停仍可用。
    const ownerToggle = await app.inject({
      method: "PATCH",
      url: "/api/admin/agents/mixed_agent",
      headers: { cookie: cookies.owner },
      payload: { dryRun: false, patch: { enabled: false } }
    });
    expect(ownerToggle.statusCode).toBe(200);
    await app.close();
  });

  it("REQ-0178 S3 B3: ordinary token issue withholds plaintext and marks recovery when runtimeAck is not confirmed", async () => {
    useRequiredAuth();
    const app = buildServer();
    await app.ready();
    const cookies = await loginCookies(app);

    const ackSpy = vi.spyOn(acl, "evaluateRuntimeAck").mockReturnValueOnce(false);
    const res = await issueToken(app, cookies.operator, "zhangsan", "ordinary-ack-failed");
    ackSpy.mockRestore();

    expect(res.statusCode).toBe(503);
    const body = res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("ACCESS_RECOVERY_REQUIRED");
    expect(body.error.detail.runtimeAck).toBe(false);
    expect(body.error.detail.recoveryRequired).toBe(true);
    expect(body.error.message).toContain("恢复");
    const serialized = JSON.stringify(body);
    expect(serialized).not.toMatch(/"token"\s*:/);
    expect(serialized).not.toMatch(/"hash"\s*:/);
    expect(serialized).not.toContain("clientConfigs");
    expect(serialized).not.toContain('"written":true');
    expect((await readAccessRecoveryState(projectRoot)).required).toBe(true);
    expect(auditSequence.events).toContain("audit_intent");
    expect(auditSequence.events).toContain("audit_terminal:failed");
    // 凭据行已落盘（持久），但未经确认不对外交付明文。
    expect(await readFile(accessYamlPath(), "utf8")).toContain("ordinary-ack-failed");
    await clearAccessRecoveryRequired(projectRoot);
    await app.close();
  });
});
