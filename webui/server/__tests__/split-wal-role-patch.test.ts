/**
 * REQ-0171 T09 — PATCH /api/admin/roles/:roleId in the isolated split-WAL
 * test profile: route-level integration over a REAL temporary SQLite
 * authority. No sockets: the data-plane activation boundary is a scripted
 * `WalDataPlaneActivation` double (the epoch-exact UDS client chain is
 * covered by `access-guard-client.test.ts`; the real Proxy activation and the
 * production KTX/ACL preparation closure are exercised in Docker).
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../index";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";
import { stringifySafe } from "../yaml-safe.js";
import type { YamlRole } from "../admin/access-config.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import type { AccessColdSnapshot } from "../access-store/types.js";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import { importLegacyMigration } from "../access-store/wal-migration-import.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "../access-store/wal-location.js";
import { openWalDataPlaneReader } from "../access-store/wal-reader.js";
import { createWalReceiptStatusLookup } from "../access-store/wal-receipt-status.js";
import { recordWalRuntimeAck } from "../access-store/wal-runtime-receipts.js";
import type { PolicyRevisionNotice } from "../access-store/policy-revisions.js";
import { createSplitWalRoleWritePort, type SplitWalRoleWritePort } from "../runtime/split-wal-role-write.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

// REQ-0171 T09 R2 (1) — 逐调用控制的 owner 门禁：默认转委托给真实实现，刻意
// 排队 "deny" 时模拟「等待发布窗口期间 owner 被降级为 operator」。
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

const deps = { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables", rowPolicyTemplateRev: 0 };

const ANALYST_ROLE: YamlRole = {
  description: "Original description",
  // 非触表工具：无需声明 any connection 即可编译成功，便于观测权限面来源。
  allow: { tools: ["wiki_search"] }
};
const ROW_GUARDED_ROLE: YamlRole = {
  description: "row policy carrier",
  allow: {
    connections: ["mysql-aliyun"],
    tableSelectors: [{ connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"],
      row_access: "scoped", row_policy: { predicates: [{ field: "tenant_id", op: "eq", value: 1 }] } }]
  }
};
// REQ-0389 — split-WAL 备注入口的字面量保真夹具。
const SPLIT_OPS_WIKI_ROLE: YamlRole = {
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
const SPLIT_UNKNOWN_TOOL_ROLE: YamlRole = {
  description: "Original unknown",
  permission_model_version: 2,
  allow: {
    connections: ["warehouse"],
    tableSelectors: [
      { connection: "warehouse", schema: "fin", names: ["fin_ledger"], row_access: "all" }
    ],
    tools: ["lucy_query", "unknown_custom_x"]
  }
};

const IMPORTED_DOCUMENT = {
  defaults: { deny_tools: ["sql_execution"] },
  roles: {
    analyst: ANALYST_ROLE,
    row_guarded: ROW_GUARDED_ROLE,
    ops_wiki: SPLIT_OPS_WIKI_ROLE,
    unknown_role: SPLIT_UNKNOWN_TOOL_ROLE
  },
  users: [{ id: "agent-1", name: "Agent One", role: "analyst", enabled: true, tokens: [] }]
};

/** The stale legacy YAML: same role id with OUTDATED description AND no tool grants. */
const DIVERGENT_YAML_DOCUMENT = {
  defaults: { deny_tools: ["sql_execution"] },
  roles: { analyst: { description: "YAML stale", allow: { tools: [] as string[] } } },
  users: [{ id: "agent-1", name: "Agent One", role: "analyst", enabled: true, tokens: [] }]
};

let projectRoot: string;
let prevRoot: string | undefined;
let staged: {
  writer: Awaited<ReturnType<typeof openPrivateAccessWriter>>;
  reader: Awaited<ReturnType<typeof openWalDataPlaneReader>>;
  sql: Awaited<ReturnType<typeof openPrivateAccessReader>>;
  port: SplitWalRoleWritePort;
  events: string[];
  prepared: AccessColdSnapshot[];
  activatePolicy: ReturnType<typeof vi.fn>;
  activateResult: boolean;
};

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-split-wal-patch-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "ktx.yaml"),
    `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
`,
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
    `tables:
  fin_ledger:
    table: fin.fin_ledger
`,
    "utf8"
  );
  // 真实剖面拓扑：WAL 权威由既有 access.yaml 迁移而来，迁移源文件可能仍在盘上；
  // divergence/absence 用例分别让这份旧文件过期或缺席——读路径仍必须以 WAL 为准。
  await writeFile(
    path.join(projectRoot, "webui", "config", "access.yaml"),
    stringifySafe(IMPORTED_DOCUMENT, { lineWidth: 0 }),
    "utf8"
  );
  prevRoot = process.env.KTX_PROJECT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";

  const writer = await openPrivateAccessWriter(projectRoot);
  const reader = await openWalDataPlaneReader(projectRoot);
  const sql = await openPrivateAccessReader(projectRoot);
  const accessConfigDigest = computeAccessConfigDigest(parseAccessConfigText(stringifySafe(IMPORTED_DOCUMENT, { lineWidth: 0 })));
  expect(importLegacyMigration(writer, {
    sourceDigest: "1".repeat(64), recoveryRequired: false, guards: [],
    documentMetadata: { defaults: { deny_tools: ["sql_execution"] } },
    roles: [
      { id: "analyst", enabled: true, spec: ANALYST_ROLE as unknown as Record<string, unknown> },
      { id: "row_guarded", enabled: true, spec: ROW_GUARDED_ROLE as unknown as Record<string, unknown> },
      { id: "ops_wiki", enabled: true, spec: SPLIT_OPS_WIKI_ROLE as unknown as Record<string, unknown> },
      { id: "unknown_role", enabled: true, spec: SPLIT_UNKNOWN_TOOL_ROLE as unknown as Record<string, unknown> }
    ],
    agents: [{ id: "agent-1", enabled: true, bindings: { name: "Agent One", role: "analyst" } }],
    tokens: [], rowPolicyTemplates: [], revokedTokens: [], deps
  }, { accessConfigDigest, capabilityDigest: "2".repeat(64) }).status).toBe("imported");
  // 与生产启动核对一致：迁移 rev-1 回执先经精确冷激活完成运行时确认。
  recordWalRuntimeAck(writer.db, { operationId: `migration-import-${"1".repeat(64)}`, activePolicyRev: 1 });
  // 与本入口进程一致的冷准备：角色预览只编译自已提交策略（无 socket）。
  const { commitSplitReadOnlyPolicy } = await import("../proxy/acl.js");
  await commitSplitReadOnlyPolicy(stringifySafe(IMPORTED_DOCUMENT, { lineWidth: 0 }));

  const events: string[] = [];
  const prepared: AccessColdSnapshot[] = [];
  const eventsRef = events;
  const activatePolicy = vi.fn(async (notice: PolicyRevisionNotice) => {
    eventsRef.push("activate");
    expect(notice.newRev).toBe(notice.baseRev + 1);
    return staged.activateResult;
  });
  const activate: WalDataPlaneActivation = {
    installGuard: vi.fn<WalDataPlaneActivation["installGuard"]>(async () => ({ status: "active", mode: "installed" })),
    activatePolicy: activatePolicy as WalDataPlaneActivation["activatePolicy"],
    confirmCutoff: vi.fn(async () => true),
    reconcileGuard: vi.fn(async () => undefined)
  };
  const port = createSplitWalRoleWritePort({
    reader,
    writer,
    activate,
    prepareCommittedPolicy: async (snapshot) => {
      eventsRef.push("prepare");
      prepared.push(snapshot);
      return true;
    }
  });
  staged = { writer, reader, sql, port, events, prepared, activatePolicy: activatePolicy as ReturnType<typeof vi.fn>, activateResult: true };
});

afterEach(async () => {
  staged.port.close();
  await staged.reader.close();
  staged.sql.close();
  staged.writer.close();
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

async function getRole(app: Awaited<ReturnType<typeof buildServer>>, roleId: string) {
  return app.inject({ method: "GET", url: `/api/admin/roles/${roleId}` });
}

async function patchRole(app: Awaited<ReturnType<typeof buildServer>>, roleId: string, body: unknown) {
  return app.inject({ method: "PATCH", url: `/api/admin/roles/${roleId}`, payload: body as Record<string, unknown> });
}

describe("REQ-0171 T09 split-WAL description-only Role PATCH (route level)", () => {
  it("PATCHes a description through the WAL writer chain and serves the committed snapshot on GET", async () => {
    const app = buildServer({
      splitReadOnlyTest: true,
      splitWalRoleWrite: staged.port,
      accessWriteStatusWalLookup: createWalReceiptStatusLookup(staged.sql.db)
    });
    await app.ready();
    try {
      const before = await getRole(app, "analyst");
      expect(before.statusCode, before.payload).toBe(200);
      expect(before.json().data.role.description).toBe("Original description");
      expect(before.json().data.version).toMatch(/^wal-1-/);
      const version = before.json().data.version as string;
      const migrationSource = await import("node:fs/promises").then(({ readFile }) =>
        readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8"));

      const res = await patchRole(app, "analyst", { dryRun: false, version, patch: { description: "Renamed" } });
      expect(res.statusCode).toBe(200);
      const data = res.json().data;
      expect(data).toMatchObject({
        status: "committed", written: true, persisted: true, runtimeAck: true, recoveryRequired: false,
        roleId: "analyst", policyRev: 2
      });
      expect(data.operationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(data.version).toMatch(/^wal-2-/);
      const receipt = await app.inject({ method: "GET", url: `/api/admin/access-write-status/${data.operationId}` });
      expect(receipt.statusCode).toBe(200);
      expect(receipt.json().data).toMatchObject({
        outcome: "committed", persisted: true, runtimeAck: true, policyRev: 2
      });
      expect(data.role).toEqual({ ...ANALYST_ROLE, description: "Renamed" });
      // 提交 → KTX/ACL 准备 → 激活 的顺序是请求链路的一部分。
      expect(staged.events).toEqual(["prepare", "activate"]);

      const after = await getRole(app, "analyst");
      expect(after.statusCode, after.payload).toBe(200);
      expect(after.json().data.version).toBe(data.version);
      expect(after.json().data.role).toEqual({ description: "Renamed", allow: ANALYST_ROLE.allow });
      // 迁移源 access.yaml 逐字未动：本剖面的写路径不直接写 YAML。
      const yamlAfter = await import("node:fs/promises").then(({ readFile }) =>
        readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8"));
      expect(yamlAfter).toBe(migrationSource);
    } finally {
      await app.close();
    }
  });

  it("serves a dryRun preview from the verified WAL snapshot without claiming an operation", async () => {
    const app = buildServer({ splitReadOnlyTest: true, splitWalRoleWrite: staged.port });
    await app.ready();
    try {
      const res = await patchRole(app, "analyst", { dryRun: true, patch: { description: "Preview only" } });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.version).toMatch(/^wal-1-/);
      expect(res.json().data.proposedYaml).toContain("Preview only");
      expect(res.json().data.diff).toContain("Preview only");
      expect(staged.events).toEqual([]);
      expect(staged.sql.db.prepare(`SELECT COUNT(*) AS n FROM idempotency_keys
        WHERE operation_id NOT LIKE 'migration-import-%'`).pluck().get()).toBe(0);
      expect((await getRole(app, "analyst")).json().data.role.description).toBe("Original description");
    } finally {
      await app.close();
    }
  });

  it("rejects every writable field other than patch.description with a closed surface", async () => {
    const app = buildServer({ splitReadOnlyTest: true, splitWalRoleWrite: staged.port });
    await app.ready();
    try {
      const cases: Array<{ body: Record<string, unknown>; code: string }> = [
        { body: { dryRun: false, patch: { description: "x", allow: {} } }, code: "patch.allow is not editable" },
        { body: { dryRun: false, patch: { description: "x", permission_model_version: 2 } }, code: "patch.permission_model_version is not editable" },
        { body: { dryRun: false, patch: { description: "x", roleId: "analyst" } }, code: "role id cannot be changed" },
        { body: { dryRun: false, baseObjectVersion: "v", patch: { description: "x" } }, code: "body.baseObjectVersion is not editable" },
        { body: { dryRun: false, previewToken: "t", patch: { description: "x" } }, code: "body.previewToken is not editable" }
      ];
      for (const { body, code } of cases) {
        const res = await patchRole(app, "analyst", body);
        expect(res.statusCode).toBe(400);
        expect(res.json().error.message).toBe(code);
      }
      const nonString = await patchRole(app, "analyst", { dryRun: false, patch: { description: 7 } });
      expect(nonString.statusCode).toBe(400);
      const tooLong = await patchRole(app, "analyst", { dryRun: false, patch: { description: "x".repeat(2049) } });
      expect(tooLong.statusCode).toBe(400);
      const missingVersion = await patchRole(app, "analyst", { dryRun: false, patch: { description: "x" } });
      expect(missingVersion.statusCode).toBe(400);
      expect(missingVersion.json().error.message).toBe("version is required");
      expect(staged.events).toEqual([]);
      expect((await getRole(app, "analyst")).json().data.role.description).toBe("Original description");
    } finally {
      await app.close();
    }
  });

  it("enforces the exact version CAS and the formal-role boundary", async () => {
    const app = buildServer({ splitReadOnlyTest: true, splitWalRoleWrite: staged.port });
    await app.ready();
    try {
      const version = (await getRole(app, "analyst")).json().data.version as string;
      const stale = await patchRole(app, "analyst", { dryRun: false, version: "wal-0-stale", patch: { description: "x" } });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().error.code).toBe("VERSION_CONFLICT");
      const ghost = await patchRole(app, "ghost", { dryRun: false, version, patch: { description: "x" } });
      expect(ghost.statusCode).toBe(404);
      const template = await patchRole(app, "wiki_only", { dryRun: false, version, patch: { description: "x" } });
      expect(template.statusCode).toBe(400);
      expect(template.json().error.code).toBe("TEMPLATE_ROLE_READONLY");
      const rowGuarded = await patchRole(app, "row_guarded", { dryRun: false, version, patch: { description: "x" } });
      expect(rowGuarded.statusCode).toBe(400);
      expect(staged.events).toEqual([]);
      expect(staged.sql.db.prepare(`SELECT COUNT(*) AS n FROM idempotency_keys
        WHERE operation_id NOT LIKE 'migration-import-%'`).pluck().get()).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("keeps every other mutation behind the existing read-only gate while the write port is open", async () => {
    const app = buildServer({ splitReadOnlyTest: true, splitWalRoleWrite: staged.port });
    await app.ready();
    try {
      for (const attempt of [
        { method: "POST" as const, url: "/api/admin/roles", payload: { dryRun: false, roleId: "n", role: {} } },
        { method: "DELETE" as const, url: "/api/admin/roles/analyst" },
        { method: "PUT" as const, url: "/api/admin/roles/analyst", payload: {} },
        { method: "PATCH" as const, url: "/api/admin/agents/agent-1", payload: {} },
        { method: "POST" as const, url: "/api/admin/roles/_preview", payload: { roleId: "a", role: {} } }
      ]) {
        const res = await app.inject(attempt);
        expect(res.statusCode).toBe(503);
        expect(res.json().error.code).toBe("ACCESS_GUARD_SYNC_UNAVAILABLE");
      }
    } finally {
      await app.close();
    }
  });

  it("replays an idempotent retry and conflicts a mismatched operationId reuse", async () => {
    const app = buildServer({ splitReadOnlyTest: true, splitWalRoleWrite: staged.port });
    await app.ready();
    try {
      const version = (await getRole(app, "analyst")).json().data.version as string;
      const operationId = "11111111-2222-4333-8444-555555555555";
      const first = await patchRole(app, "analyst", { dryRun: false, version, operationId, patch: { description: "once" } });
      expect(first.statusCode).toBe(200);
      const replay = await patchRole(app, "analyst", { dryRun: false, version, operationId, patch: { description: "once" } });
      expect(replay.statusCode).toBe(200);
      expect(replay.json().data).toMatchObject({ replayed: true, operationId, policyRev: 2, runtimeAck: true, written: true });
      const conflict = await patchRole(app, "analyst", { dryRun: false, version, operationId, patch: { description: "twice" } });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json().error.code).toBe("OPERATION_CONFLICT");
      const invalid = await patchRole(app, "analyst", { dryRun: false, version, operationId: "not-a-uuid", patch: { description: "x" } });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error.code).toBe("INVALID_OPERATION_ID");
    } finally {
      await app.close();
    }
  });

  it("answers 200 with runtimeAck:false when the activation is not confirmed", async () => {
    staged.activateResult = false;
    const app = buildServer({ splitReadOnlyTest: true, splitWalRoleWrite: staged.port });
    await app.ready();
    try {
      const version = (await getRole(app, "analyst")).json().data.version as string;
      const res = await patchRole(app, "analyst", { dryRun: false, version, patch: { description: "Unconfirmed" } });
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toMatchObject({ written: true, persisted: true, runtimeAck: false, policyRev: 2 });
      expect(staged.sql.db.prepare(`SELECT runtime_ack FROM idempotency_keys WHERE operation_id = ?`)
        .pluck().get(res.json().data.operationId)).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("fences a fresh write while the current confirmation is pending, and the exact retry settles it", async () => {
    staged.activateResult = false;
    const app = buildServer({ splitReadOnlyTest: true, splitWalRoleWrite: staged.port });
    await app.ready();
    try {
      const version = (await getRole(app, "analyst")).json().data.version as string;
      const operationId = "33333333-4444-4333-8444-777777777777";
      const first = await patchRole(app, "analyst", { dryRun: false, version, operationId, patch: { description: "Unconfirmed" } });
      expect(first.statusCode).toBe(200);
      expect(first.json().data).toMatchObject({ persisted: true, runtimeAck: false, policyRev: 2 });
      const nextVersion = first.json().data.version as string;

      // 回执待确认期间的合法读路径保持可用（既有 MCP 面同理不打断）。
      expect((await getRole(app, "analyst")).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: "/api/admin/roles" })).statusCode).toBe(200);

      // 新的后写（不同 operationId / 新默认 operationId）被拒绝且可重试。
      for (const next of [
        patchRole(app, "analyst", { dryRun: false, version: nextVersion, patch: { description: "Second" } }),
        patchRole(app, "analyst", { dryRun: false, version: nextVersion, operationId: "44444444-5555-4333-8444-888888888888", patch: { description: "Second" } })
      ]) {
        const fenced = await next;
        expect(fenced.statusCode, JSON.stringify(fenced.json().error)).toBe(503);
        expect(fenced.json().error.code).toBe("RUNTIME_CONFIRMATION_PENDING");
      }

      // 同 actor + 原请求摘要的精确重试：先回执后校验；无精确证明时不推进。
      const retryPending = await patchRole(app, "analyst", { dryRun: false, version, operationId, patch: { description: "Unconfirmed" } });
      expect(retryPending.statusCode).toBe(200);
      expect(retryPending.json().data).toMatchObject({ replayed: true, persisted: true, runtimeAck: false, policyRev: 2 });

      // 数据面完成精确激活后，同一重试推进回执并解除后写门禁。
      staged.activateResult = true;
      const retrySettled = await patchRole(app, "analyst", { dryRun: false, version, operationId, patch: { description: "Unconfirmed" } });
      expect(retrySettled.statusCode).toBe(200);
      expect(retrySettled.json().data).toMatchObject({ replayed: true, persisted: true, runtimeAck: true, policyRev: 2 });
      expect(staged.sql.db.prepare(`SELECT runtime_ack FROM idempotency_keys WHERE operation_id = ?`)
        .pluck().get(operationId)).toBe(1);

      const fresh = await patchRole(app, "analyst", { dryRun: false, version: nextVersion, patch: { description: "Second" } });
      expect(fresh.statusCode).toBe(200);
      expect(fresh.json().data).toMatchObject({ persisted: true, runtimeAck: true, policyRev: 3 });
    } finally {
      await app.close();
    }
  });

  it("re-checks owner inside the publish window before any claim when the owner was demoted while waiting", async () => {
    ownerVerdicts.queue.push("allow", "deny");
    const app = buildServer({ splitReadOnlyTest: true, splitWalRoleWrite: staged.port });
    await app.ready();
    try {
      const version = (await getRole(app, "analyst")).json().data.version as string;
      const res = await patchRole(app, "analyst", { dryRun: false, version, patch: { description: "no claim" } });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("OWNER_REQUIRED");
      // 任何 claim/SQL 变更都没有发生：写口在该复核之前止于内存。
      expect(staged.events).toEqual([]);
      expect(staged.activatePolicy).not.toHaveBeenCalled();
      expect(staged.sql.db.prepare(`SELECT COUNT(*) AS n FROM idempotency_keys
        WHERE operation_id NOT LIKE 'migration-import-%'`).pluck().get()).toBe(0);
      expect(staged.sql.db.prepare("SELECT spec FROM roles WHERE role_id = 'analyst'").pluck().get())
        .toContain("Original description");
    } finally {
      ownerVerdicts.queue.length = 0;
      await app.close();
    }
  });

  it("serves fields AND permissions from the verified WAL config when the legacy YAML diverges", async () => {
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"),
      stringifySafe(DIVERGENT_YAML_DOCUMENT, { lineWidth: 0 }), "utf8");
    const app = buildServer({ splitReadOnlyTest: true, splitWalRoleWrite: staged.port });
    await app.ready();
    try {
      const detail = await getRole(app, "analyst");
      expect(detail.statusCode, detail.payload).toBe(200);
      const data = detail.json().data;
      expect(data.role.description).toBe("Original description");
      // 权限面同样来自 WAL：旧 YAML 的 analyst.tools 为空，WAL 的带 lucy_query。
      expect(data.invalid).toBe(false);
      expect(data.effectivePermissions?.tools).toContain("wiki_search");
      const list = await app.inject({ method: "GET", url: "/api/admin/roles" });
      expect(list.statusCode, list.payload).toBe(200);
      const analyst = (list.json().data.roles as { id: string; description: string }[])
        .find((row) => row.id === "analyst");
      expect(analyst?.description).toBe("Original description");
    } finally {
      await app.close();
    }
  });

  it("serves role detail and the list from the WAL snapshot when access.yaml is absent", async () => {
    await rm(path.join(projectRoot, "webui", "config", "access.yaml"), { force: true });
    const app = buildServer({ splitReadOnlyTest: true, splitWalRoleWrite: staged.port });
    await app.ready();
    try {
      const detail = await getRole(app, "analyst");
      expect(detail.statusCode, detail.payload).toBe(200);
      expect(detail.json().data.role.description).toBe("Original description");
      const list = await app.inject({ method: "GET", url: "/api/admin/roles" });
      expect(list.statusCode, list.payload).toBe(200);
      const analyst = (list.json().data.roles as { id: string; description: string }[])
        .find((row) => row.id === "analyst");
      expect(analyst?.description).toBe("Original description");
    } finally {
      await app.close();
    }
  });
});

describe("REQ-0389 split-WAL 专用备注入口 — 字面量保真与并发/保护", () => {
  it("仅改备注保存成功，proposedYaml 与落盘角色保留 gov_semantic_publish 及 tools 顺序", async () => {
    const app = buildServer({
      splitReadOnlyTest: true,
      splitWalRoleWrite: staged.port,
      accessWriteStatusWalLookup: createWalReceiptStatusLookup(staged.sql.db)
    });
    await app.ready();
    try {
      const before = await getRole(app, "ops_wiki");
      expect(before.statusCode, before.payload).toBe(200);
      expect(before.json().data.role.allow).toEqual(SPLIT_OPS_WIKI_ROLE.allow);
      const version = before.json().data.version as string;
      expect(version).toMatch(/^wal-1-/);

      const dry = await patchRole(app, "ops_wiki", { dryRun: true, patch: { description: "Split renamed" } });
      expect(dry.statusCode, dry.payload).toBe(200);
      const proposedYaml = dry.json().data.proposedYaml as string;
      expect(proposedYaml).toContain("gov_semantic_publish");
      expect(proposedYaml).not.toContain("ops_semantic_publish");
      const opsWikiStart = proposedYaml.indexOf("ops_wiki:");
      expect(opsWikiStart).toBeGreaterThanOrEqual(0);
      expect(proposedYaml.indexOf("- sl_validate", opsWikiStart))
        .toBeLessThan(proposedYaml.indexOf("- wiki_search", opsWikiStart));
      expect(staged.events).toEqual([]);

      const committed = await patchRole(app, "ops_wiki", {
        dryRun: false,
        version,
        patch: { description: "Split renamed" }
      });
      expect(committed.statusCode, committed.payload).toBe(200);
      expect(committed.json().data).toMatchObject({
        status: "committed", written: true, persisted: true, runtimeAck: true, policyRev: 2
      });
      const committedRole = committed.json().data.role as { description?: string; allow?: unknown };
      expect(committedRole.description).toBe("Split renamed");
      expect(committedRole.allow).toEqual(SPLIT_OPS_WIKI_ROLE.allow);

      const after = await getRole(app, "ops_wiki");
      expect(after.statusCode, after.payload).toBe(200);
      expect(after.json().data.role.description).toBe("Split renamed");
      expect(after.json().data.role.allow).toEqual(SPLIT_OPS_WIKI_ROLE.allow);
      expect(after.json().data.role.allow.tools).toEqual(["sl_validate", "wiki_search"]);

      const storedSpecRaw = staged.sql.db.prepare("SELECT spec FROM roles WHERE role_id = 'ops_wiki'")
        .pluck().get() as string;
      const storedSpec = JSON.parse(storedSpecRaw) as { description?: string; allow?: unknown };
      expect(storedSpec.description).toBe("Split renamed");
      expect(storedSpec.allow).toEqual(SPLIT_OPS_WIKI_ROLE.allow);
      expect(storedSpecRaw).toContain("gov_semantic_publish");
      expect(storedSpecRaw).not.toContain("ops_semantic_publish");

      // 陈旧版本提交 409，不写入、不自动重试。
      const eventsAfterCommit = [...staged.events];
      const stale = await patchRole(app, "ops_wiki", {
        dryRun: false,
        version,
        patch: { description: "stale write" }
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().error.code).toBe("VERSION_CONFLICT");
      expect(staged.events).toEqual(eventsAfterCommit);
      expect((await getRole(app, "ops_wiki")).json().data.role.description).toBe("Split renamed");

      // 专用入口仍拒绝任何 patch.allow（含残缺 {} 与显式编辑）。
      const withAllow = await patchRole(app, "ops_wiki", {
        dryRun: false,
        version: (await getRole(app, "ops_wiki")).json().data.version,
        patch: { description: "x", allow: {} }
      });
      expect(withAllow.statusCode).toBe(400);
      expect(withAllow.json().error.message).toBe("patch.allow is not editable");
      expect(staged.events).toEqual(eventsAfterCommit);
    } finally {
      await app.close();
    }
  });

  it("含历史未分类工具的备注保存原样保留 allow 字面量", async () => {
    const app = buildServer({
      splitReadOnlyTest: true,
      splitWalRoleWrite: staged.port,
      accessWriteStatusWalLookup: createWalReceiptStatusLookup(staged.sql.db)
    });
    await app.ready();
    try {
      const before = await getRole(app, "unknown_role");
      expect(before.statusCode, before.payload).toBe(200);
      const version = before.json().data.version as string;
      const res = await patchRole(app, "unknown_role", {
        dryRun: false,
        version,
        patch: { description: "Unknown renamed" }
      });
      expect(res.statusCode, res.payload).toBe(200);
      const after = await getRole(app, "unknown_role");
      expect(after.json().data.role.description).toBe("Unknown renamed");
      expect(after.json().data.role.allow).toEqual(SPLIT_UNKNOWN_TOOL_ROLE.allow);
      expect(after.json().data.role.allow.tools).toEqual(["lucy_query", "unknown_custom_x"]);
      const storedSpecRaw = staged.sql.db.prepare("SELECT spec FROM roles WHERE role_id = 'unknown_role'")
        .pluck().get() as string;
      expect(storedSpecRaw).toContain("unknown_custom_x");
    } finally {
      await app.close();
    }
  });
});
