import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import {
  ACCESS_WRITE_BUSY_CODE,
  ACCESS_WRITE_PREPARATION_TIMEOUT_CODE,
  DEFAULT_PREPARATION_WALL_BUDGET_MS,
  accessWriteBusyRefusal,
  accessWritePreparationTimeoutRefusal,
  allowCandidateRebuild,
  preparationWallBudgetMsFromEnv,
  publicBusyHolder,
  releaseCandidateHolder,
  reserveCandidateTicket,
  resetAuthorizationWriteLivenessForTests,
  storeCandidate
} from "../runtime/authorization-write-liveness.js";
import {
  runPreparationWithBudget,
  runRolesAgentPublishWindow,
  sendAccessWriteRefusal
} from "../admin/access-roles-agent-concurrent-edit.js";
import {
  acquirePublishCoordinatorLock,
  releasePublishCoordinatorLock
} from "../publish-coordinator.js";
import { withConnectionCapabilityFence } from "../admin/connection-capability-fence.js";

describe("REQ-0294 Track B — preparation timeout budget, 504 response, and 409 busy reason/privacy", () => {
  afterEach(() => {
    resetAuthorizationWriteLivenessForTests();
    vi.restoreAllMocks();
  });

  it("SC-06/SC-07: preparationWallBudgetMsFromEnv validates 5_000..300_000 and falls back to 45_000 with warn", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(preparationWallBudgetMsFromEnv({})).toBe(DEFAULT_PREPARATION_WALL_BUDGET_MS);
    expect(preparationWallBudgetMsFromEnv({ LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS: "" })).toBe(45_000);
    expect(preparationWallBudgetMsFromEnv({ LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS: "5000" })).toBe(5_000);
    expect(preparationWallBudgetMsFromEnv({ LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS: "60000" })).toBe(60_000);
    expect(preparationWallBudgetMsFromEnv({ LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS: "300000" })).toBe(300_000);
    expect(warnSpy).not.toHaveBeenCalled();

    for (const bad of ["4999", "300001", "abc", "12.5", "-100"]) {
      expect(preparationWallBudgetMsFromEnv({ LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS: bad })).toBe(45_000);
    }
    expect(warnSpy).toHaveBeenCalledTimes(5);
  });

  it("SC-08: runPreparationWithBudget returns 504 ACCESS_WRITE_PREPARATION_TIMEOUT with required headers and cooperative abort", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    let observedAbort = false;
    let releaseWork!: () => void;
    const workGate = new Promise<void>((resolve) => {
      releaseWork = resolve;
    });

    const result = await runPreparationWithBudget({
      budgetMs: 40,
      roleId: "slow_role",
      operationId: "op-timeout-1",
      fn: async (isAborted) => {
        await workGate;
        observedAbort = isAborted();
        return "done";
      }
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected timeout");
    expect(result.timedOut).toBe(true);
    expect(result.refusal.statusCode).toBe(504);
    expect(result.refusal.retryAfterSeconds).toBe(5);
    expect(result.refusal.headers).toEqual({
      "Cache-Control": "no-store",
      "X-Lucy-Error-Code": ACCESS_WRITE_PREPARATION_TIMEOUT_CODE
    });
    expect(result.refusal.body.error.code).toBe(ACCESS_WRITE_PREPARATION_TIMEOUT_CODE);
    expect(result.refusal.body.error.detail).toMatchObject({
      phase: "candidate_prepare",
      budgetMs: 40,
      retryable: true,
      holder: null
    });
    expect(warnSpy).toHaveBeenCalledTimes(1);

    releaseWork();
    await result.settled;
    expect(observedAbort).toBe(true);
  });

  it("SC-09: publicBusyHolder computes lockAgeMs and strictly strips internal identifiers", () => {
    const acquiredAt = new Date(Date.now() - 2500).toISOString();
    const sanitized = publicBusyHolder({
      kind: "role_policy_save",
      acquiredAt,
      phase: "verify_digest",
      operationId: "secret-op-id",
      pid: 99999,
      validationId: "val-123",
      releaseId: "rel-456"
    });
    expect(sanitized).not.toBeNull();
    expect(sanitized?.kind).toBe("role_policy_save");
    expect(sanitized?.acquiredAt).toBe(acquiredAt);
    expect(sanitized?.phase).toBe("verify_digest");
    expect(typeof sanitized?.lockAgeMs).toBe("number");
    expect((sanitized?.lockAgeMs ?? 0) >= 2000).toBe(true);
    expect(sanitized).not.toHaveProperty("operationId");
    expect(sanitized).not.toHaveProperty("pid");
    expect(sanitized).not.toHaveProperty("validationId");
    expect(sanitized).not.toHaveProperty("releaseId");
  });

  it("SC-09: candidate ticket & rebuild refusals expose admission_capacity_exhausted and candidate_rebuild_exhausted", () => {
    const now = 1000;
    const r1 = reserveCandidateTicket("op-1", now, 45_000);
    expect(r1.ok).toBe(true);
    if (r1.ok) expect(r1.deadlineAtMs).toBe(now + 45_000);

    const r2 = reserveCandidateTicket("op-2", now, 45_000);
    expect(r2.ok).toBe(true);

    const r3 = reserveCandidateTicket("op-3", now, 45_000);
    expect(r3.ok).toBe(false);
    if (!r3.ok) {
      expect(r3.refusal.statusCode).toBe(409);
      expect(r3.refusal.body.error.code).toBe(ACCESS_WRITE_BUSY_CODE);
      expect(r3.refusal.body.error.detail).toMatchObject({
        reason: "admission_capacity_exhausted",
        holder: null
      });
    }

    const stored = storeCandidate({
      operationId: "op-1",
      fingerprint: {
        defaultsDigest: "d",
        referencedTemplateDigest: "t",
        catalogEnabledTablesDigest: "c",
        toolClassificationVersion: "v1",
        sharedInputDigest: "s",
        globalPermissionGeneration: 1
      },
      memory: { capabilityEntries: 1, indexBytes: 10, bufferBytes: 10, estimatedBytes: 100 }
    });
    expect(stored.ok).toBe(true);

    expect(allowCandidateRebuild("op-1", now + 100).ok).toBe(true);
    const secondRebuild = allowCandidateRebuild("op-1", now + 200);
    expect(secondRebuild.ok).toBe(false);
    if (!secondRebuild.ok) {
      expect(secondRebuild.refusal.statusCode).toBe(409);
      expect(secondRebuild.refusal.body.error.detail).toMatchObject({
        reason: "candidate_rebuild_exhausted",
        holder: null
      });
    }
    releaseCandidateHolder("op-1");
    releaseCandidateHolder("op-2");
  });

  it("SC-09: runRolesAgentPublishWindow maps real publish lock contention to lock_held with sanitized holder", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0294-lock-"));
    const prevWaitBudget = process.env.LUCY_PUBLISH_WAIT_BUDGET_MS;
    process.env.LUCY_PUBLISH_WAIT_BUDGET_MS = "50";
    try {
      const held = await acquirePublishCoordinatorLock(tmpRoot, "batch_import", {
        validationId: "val-secret",
        releaseId: "rel-secret"
      }, { operationId: "op-secret" });
      expect(held.acquired).toBe(true);

      const app = Fastify();
      app.post("/test-lock", async (_req, reply) => {
        return runRolesAgentPublishWindow("role_policy_save", tmpRoot, reply, async () => ({ ok: true }), {
          mapPublishBusyToAccessWrite: true
        });
      });

      const res = await app.inject({ method: "POST", url: "/test-lock" });
      expect(res.statusCode).toBe(409);
      expect(res.headers["retry-after"]).toBe("5");
      const json = res.json();
      expect(json.error.code).toBe(ACCESS_WRITE_BUSY_CODE);
      expect(json.error.detail.reason).toBe("lock_held");
      expect(json.error.detail.holder).toMatchObject({
        kind: "batch_import",
        acquiredAt: held.holder.acquiredAt
      });
      expect(typeof json.error.detail.holder.lockAgeMs).toBe("number");
      expect(json.error.detail.holder).not.toHaveProperty("operationId");
      expect(json.error.detail.holder).not.toHaveProperty("pid");
      expect(json.error.detail.holder).not.toHaveProperty("validationId");
      expect(json.error.detail.holder).not.toHaveProperty("releaseId");
      expect(warnSpy).toHaveBeenCalled();

      await releasePublishCoordinatorLock(tmpRoot, held.holder);
      await app.close();
    } finally {
      if (prevWaitBudget === undefined) delete process.env.LUCY_PUBLISH_WAIT_BUDGET_MS;
      else process.env.LUCY_PUBLISH_WAIT_BUDGET_MS = prevWaitBudget;
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("SC-09: runRolesAgentPublishWindow maps connection capability fence contention to connection_fence_busy", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0294-fence-"));
    const prevWaitBudget = process.env.LUCY_PUBLISH_WAIT_BUDGET_MS;
    process.env.LUCY_PUBLISH_WAIT_BUDGET_MS = "50";
    try {
      const app = Fastify();
      app.post("/test-fence", async (_req, reply) => {
        return runRolesAgentPublishWindow("role_policy_save", tmpRoot, reply, async () => ({ ok: true }), {
          mapPublishBusyToAccessWrite: true
        });
      });

      let releaseFence!: () => void;
      const fenceHeld = new Promise<void>((resolve) => {
        releaseFence = resolve;
      });
      let fenceEntered!: () => void;
      const entered = new Promise<void>((resolve) => {
        fenceEntered = resolve;
      });

      const holderPromise = withConnectionCapabilityFence(async () => {
        fenceEntered();
        await fenceHeld;
      });
      await entered;

      const res = await app.inject({ method: "POST", url: "/test-fence" });
      releaseFence();
      await holderPromise;

      expect(res.statusCode).toBe(409);
      const json = res.json();
      expect(json.error.code).toBe(ACCESS_WRITE_BUSY_CODE);
      expect(json.error.detail.reason).toBe("connection_fence_busy");
      expect(json.error.detail.holder?.kind).toBe("connection_capability_fence");
      expect(json.error.detail.holder).not.toHaveProperty("operationId");
      expect(warnSpy).toHaveBeenCalled();
      await app.close();
    } finally {
      if (prevWaitBudget === undefined) delete process.env.LUCY_PUBLISH_WAIT_BUDGET_MS;
      else process.env.LUCY_PUBLISH_WAIT_BUDGET_MS = prevWaitBudget;
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("SC-08: sendAccessWriteRefusal forwards 504 status and Cache-Control/X-Lucy-Error-Code headers", async () => {
    const app = Fastify();
    app.post("/test-504", async (_req, reply) => {
      return sendAccessWriteRefusal(
        reply,
        accessWritePreparationTimeoutRefusal({ elapsedMs: 45123, budgetMs: 45000 })
      );
    });
    const res = await app.inject({ method: "POST", url: "/test-504" });
    expect(res.statusCode).toBe(504);
    expect(res.headers["retry-after"]).toBe("5");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-lucy-error-code"]).toBe(ACCESS_WRITE_PREPARATION_TIMEOUT_CODE);
    const json = res.json();
    expect(json.error.code).toBe(ACCESS_WRITE_PREPARATION_TIMEOUT_CODE);
    expect(json.error.detail).toEqual({
      phase: "candidate_prepare",
      elapsedMs: 45123,
      budgetMs: 45000,
      retryable: true,
      holder: null
    });
    await app.close();
  });
});

describe("REQ-0294 Track A — disabled Agent re-enable row-policy validation (SC-04/SC-05)", () => {
  let tmpRoot = "";
  let prevProjectRoot: string | undefined;
  let prevContentRoot: string | undefined;
  let prevAuthMode: string | undefined;

  afterEach(async () => {
    if (prevProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = prevProjectRoot;
    if (prevContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = prevContentRoot;
    if (prevAuthMode === undefined) delete process.env.LUCY_WEBUI_AUTH;
    else process.env.LUCY_WEBUI_AUTH = prevAuthMode;
    if (tmpRoot) {
      await rm(tmpRoot, { recursive: true, force: true });
      tmpRoot = "";
    }
  });

  it("SC-04/SC-05: PATCH /api/admin/agents/:id blocks enabled false->true with 409 AGENT_REENABLE_ROW_POLICY_BLOCKED and sorted multi-table failedTables", async () => {
    prevProjectRoot = process.env.KTX_PROJECT_ROOT;
    prevContentRoot = process.env.LUCY_CONTENT_ROOT;
    prevAuthMode = process.env.LUCY_WEBUI_AUTH;

    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0294-reenable-"));
    await mkdir(path.join(tmpRoot, "webui/config"), { recursive: true });
    await mkdir(path.join(tmpRoot, "semantic-layer/warehouse/_schema"), { recursive: true });

    await writeFile(
      path.join(tmpRoot, "ktx.yaml"),
      `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.ledger_a
      - fin.ledger_b
`,
      "utf8"
    );
    await writeFile(
      path.join(tmpRoot, "semantic-layer/warehouse/_schema/fin.yaml"),
      `tables:
  ledger_a:
    table: fin.ledger_a
    columns:
      - name: region
  ledger_b:
    table: fin.ledger_b
    columns:
      - name: region
`,
      "utf8"
    );
    await writeFile(
      path.join(tmpRoot, "webui/config/access.yaml"),
      `version: 1
defaults:
  deny_tools: []
roles:
  bad_row_policy_role:
    description: Role with invalid row policy column on two tables
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tools: [lucy_query]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [ledger_b, ledger_a]
          row_access: scoped
          row_policy:
            predicates:
              - field: missing_col
                op: eq
                value: East
  good_role:
    description: Valid role
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tools: [lucy_query]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [ledger_a]
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: East
users:
  - id: conflict_agent
    name: 冲突代理
    role: bad_row_policy_role
    enabled: false
    tokens: []
`,
      "utf8"
    );

    process.env.KTX_PROJECT_ROOT = tmpRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_WEBUI_AUTH = "off";

    vi.resetModules();
    const { buildServer } = await import("../index.js");
    const app = await buildServer();

    // 1. Re-enable with broken row policy on 2 tables -> 409 AGENT_REENABLE_ROW_POLICY_BLOCKED
    const blockedRes = await app.inject({
      method: "PATCH",
      url: "/api/admin/agents/conflict_agent",
      payload: {
        dryRun: false,
        patch: { enabled: true }
      }
    });
    expect(blockedRes.statusCode).toBe(409);
    const blockedJson = blockedRes.json();
    expect(blockedJson.ok).toBe(false);
    expect(blockedJson.error.code).toBe("AGENT_REENABLE_ROW_POLICY_BLOCKED");
    expect(Array.isArray(blockedJson.error.detail?.failedTables)).toBe(true);
    const failedTables = blockedJson.error.detail.failedTables as Array<{ tableKey: string; reason: string }>;
    // Both tables aggregated (no first-error short-circuit) and sorted ascending by tableKey
    expect(failedTables.length).toBe(2);
    expect(failedTables[0].tableKey < failedTables[1].tableKey).toBe(true);
    expect(failedTables.map((t) => t.tableKey)).toEqual([
      "warehouse.fin.ledger_a",
      "warehouse.fin.ledger_b"
    ]);

    // 2. Verify Agent remains disabled on disk
    const getRes = await app.inject({ method: "GET", url: "/api/admin/agents/conflict_agent" });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().data.agent.enabled).toBe(false);

    // 3. Re-enable while switching to valid role (with current version) -> succeeds
    const okRes = await app.inject({
      method: "PATCH",
      url: "/api/admin/agents/conflict_agent",
      payload: {
        dryRun: false,
        version: getRes.json().data.version,
        patch: { enabled: true, role: "good_role" }
      }
    });
    expect(okRes.statusCode, JSON.stringify(okRes.json())).toBe(200);
    expect(okRes.json().ok).toBe(true);

    await app.close();
  });
});
