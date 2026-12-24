import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type TestConnectionResult = Awaited<ReturnType<typeof import("../ktx").testConnection>>;

const testConnectionState = vi.hoisted(() => {
  const ok = (connId: string): TestConnectionResult => ({
    status: "ok" as const,
    latencyMs: 5,
    detail: "ok",
    command: `ktx connection test ${connId}`,
    args: ["connection", "test", connId],
    exitCode: 0,
    stdout: "ok",
    stderr: ""
  });
  return { ok };
});

vi.mock("../ktx", async () => {
  const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
  return {
    ...actual,
    testConnection: vi.fn(async (_root: string, connId: string) => testConnectionState.ok(connId)),
    runIngest: vi.fn(async () => ({ exitCode: 0, stdout: "ok", stderr: "" })),
    validateSource: vi.fn(async () => ({
      ok: true,
      exitCode: 0,
      stdout: "valid",
      stderr: "",
      issues: []
    }))
  };
});

const ktxMcpReload = vi.hoisted(() => ({
  reloadKtxMcpAfterConfigWrite: vi.fn(
    async (): Promise<{ status: "reloaded" | "started" | "skipped" | "failed"; detail: string }> => ({
      status: "reloaded",
      detail: "ok"
    })
  )
}));

const mcpRuntimeCanary = vi.hoisted(() => ({
  runMcpRuntimeCanary: vi.fn(async (): Promise<Pick<
    Awaited<ReturnType<typeof import("../admin/mcp-runtime.js").runMcpRuntimeCanary>>,
    "executionRuntimeAck" | "decisionReason" | "checks"
  >> => ({
    executionRuntimeAck: false,
    decisionReason: "execution_runtime_unavailable",
    checks: [{ name: "execution_query", status: "fail" as const, detail: "no upstream in unit test" }]
  }))
}));

vi.mock("../ktx-mcp-reload.js", () => ({
  reloadKtxMcpAfterConfigWrite: ktxMcpReload.reloadKtxMcpAfterConfigWrite,
  reloadKtxMcpExecutionRuntime: ktxMcpReload.reloadKtxMcpAfterConfigWrite
}));

vi.mock("../admin/mcp-runtime.js", async () => {
  const actual = await vi.importActual<typeof import("../admin/mcp-runtime.js")>("../admin/mcp-runtime.js");
  return {
    ...actual,
    runMcpRuntimeCanary: mcpRuntimeCanary.runMcpRuntimeCanary
  };
});

const causalSpy = vi.hoisted(() => ({ events: [] as Array<{ kind?: string }> }));
vi.mock("../runtime/causal-diagnostics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../runtime/causal-diagnostics")>();
  return {
    ...actual,
    recordCausalDiagnostic: (event: { kind?: string }) => {
      causalSpy.events.push(event);
    }
  };
});

function accessYaml(connectionIds: string[]): string {
  const connections = connectionIds.map((id) => `        - ${id}`).join("\n");
  return `roles:
  ok_role:
    description: Compiles cleanly
    permission_model_version: 2
    allow:
      connections:
${connections}
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - lucy_query
users:
  - id: ok_agent
    name: OK Agent
    enabled: true
    role: ok_role
    tokens: []
defaults:
  deny_tools: []
`;
}

const BASE_KTX_YAML = `connections:
  warehouse:
    driver: mysql
    host: localhost
    port: 3306
    database: fin
    username: sc
    password: inline-password-value
    schemas:
      - fin
    enabled_tables:
      - fin.fin_ledger

setup:
  database_connection_ids:
    - warehouse
`;

let projectRoot = "";
let activeServer: ReturnType<typeof import("../index").buildServer> | undefined;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

async function makeProject(connectionIds: string[]) {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0302-"));
  await writeFile(path.join(projectRoot, "ktx.yaml"), BASE_KTX_YAML, "utf8");
  await mkdir(path.join(projectRoot, ".ktx", "secrets"), { recursive: true });
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "webui", "config", "access.yaml"),
    accessYaml(["warehouse", ...connectionIds]),
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
    "tables:\n  fin_ledger:\n    table: fin.fin_ledger\n",
    "utf8"
  );
  const auditDbPath = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  await mkdir(path.dirname(auditDbPath), { recursive: true });
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
}

async function buildFreshServer() {
  const { buildServer } = await import("../index");
  activeServer = buildServer();
  return activeServer;
}

async function policySyncHealth(app: Awaited<ReturnType<typeof buildFreshServer>>) {
  const response = await request(app.server).get("/api/health").expect(200);
  return response.body.data.policySync as Record<string, unknown>;
}

beforeEach(async () => {
  vi.resetModules();
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  causalSpy.events.length = 0;
  ktxMcpReload.reloadKtxMcpAfterConfigWrite.mockReset();
  ktxMcpReload.reloadKtxMcpAfterConfigWrite.mockResolvedValue({ status: "reloaded", detail: "ok" });
  mcpRuntimeCanary.runMcpRuntimeCanary.mockReset();
  mcpRuntimeCanary.runMcpRuntimeCanary.mockResolvedValue({
    executionRuntimeAck: false,
    decisionReason: "execution_runtime_unavailable",
    checks: [{ name: "execution_query", status: "fail" as const, detail: "no upstream in unit test" }]
  });
});

afterEach(async () => {
  const root = projectRoot;
  const app = activeServer;
  activeServer = undefined;
  projectRoot = "";
  vi.useRealTimers();
  try {
    if (app) {
      // Stop the reconciler and await the diagnostic collector before draining its file writes.
      await app.close();
      const { getOpsStepJournal } = await import("../runtime/ops-step-journal.js");
      await getOpsStepJournal().closeForTests();
      const { resetAuditDbForTests } = await import("../admin/audit.js");
      resetAuditDbForTests();
    }
  } finally {
    if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
    if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
    else process.env.LUCY_AUDIT_DB = previousAuditDb;
    if (root) await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe("REQ-0302 policySync tracker — unit", () => {
  it("captures the write seq after the 300ms debounce window so a burst does not wedge lagging", async () => {
    vi.useFakeTimers();
    try {
      const state = await import("../proxy/policy-sync-state");
      const { createPolicyCompileCoalescer, resetPolicyCompileCoalescerStats } = await import(
        "../proxy/policy-compile-coalescer"
      );
      state.resetPolicySyncStateForTests();
      resetPolicyCompileCoalescerStats();

      let runs = 0;
      const compile = async (capturedSeq: number) => {
        runs += 1;
        state.recordPolicyCompileSuccess(`v${capturedSeq}`, capturedSeq);
        return { policyVersion: `v${capturedSeq}`, degradedGlobal: false };
      };
      const schedule = createPolicyCompileCoalescer(compile, 300);
      const receipts: Array<Promise<{ policyVersion: string; degradedGlobal: boolean }>> = [];
      for (let i = 1; i <= 5; i += 1) {
        state.markPolicyDiskWrite("connection_create");
        receipts.push(schedule());
        await vi.advanceTimersByTimeAsync(100);
      }
      await vi.advanceTimersByTimeAsync(1_000);
      const results = await Promise.all(receipts);

      expect(runs).toBeLessThan(5);
      expect(results[4]?.policyVersion).toBe("v5");
      const snapshot = state.readPolicySyncHealthSnapshot();
      expect(snapshot.diskWriteSeq).toBe(5);
      expect(snapshot.compiledWriteSeq).toBe(5);
      expect(snapshot.lagging).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps lagging true for a write that arrives after capture until the trailing run finishes", async () => {
    const state = await import("../proxy/policy-sync-state");
    const { createPolicyCompileCoalescer } = await import("../proxy/policy-compile-coalescer");
    state.resetPolicySyncStateForTests();

    const gates: Array<() => void> = [];
    const compile = async (capturedSeq: number) => {
      await new Promise<void>((resolve) => gates.push(resolve));
      state.recordPolicyCompileSuccess(`v${capturedSeq}`, capturedSeq);
      return { policyVersion: `v${capturedSeq}`, degradedGlobal: false };
    };
    const schedule = createPolicyCompileCoalescer(compile, 0);

    state.markPolicyDiskWrite("connection_create");
    const first = schedule();
    while (gates.length < 1) await Promise.resolve();

    state.markPolicyDiskWrite("connection_create");
    const second = schedule();
    gates[0]!();
    await first;

    let snapshot = state.readPolicySyncHealthSnapshot();
    expect(snapshot.compiledWriteSeq).toBe(1);
    expect(snapshot.diskWriteSeq).toBe(2);
    expect(snapshot.lagging).toBe(true);

    while (gates.length < 2) await new Promise((resolve) => setTimeout(resolve, 0));
    gates[1]!();
    const secondResult = await second;

    snapshot = state.readPolicySyncHealthSnapshot();
    expect(secondResult.policyVersion).toBe("v2");
    expect(snapshot.compiledWriteSeq).toBe(2);
    expect(snapshot.lagging).toBe(false);
  });

  it("records compile failures in sanitized form and heals on the next success", async () => {
    const state = await import("../proxy/policy-sync-state");
    const { createPolicyCompileCoalescer } = await import("../proxy/policy-compile-coalescer");
    state.resetPolicySyncStateForTests();
    state.markPolicyDiskWrite("connection_create");

    let fail = true;
    const compile = async (capturedSeq: number) => {
      await Promise.resolve();
      if (fail) throw new Error("compile failed at /Users/secret/project/webui/config/access.yaml");
      state.recordPolicyCompileSuccess("v-ok", capturedSeq);
      return { policyVersion: "v-ok", degradedGlobal: false };
    };
    const schedule = createPolicyCompileCoalescer(compile, 0);

    await expect(schedule()).rejects.toThrow("compile failed");
    let snapshot = state.readPolicySyncHealthSnapshot();
    expect(snapshot.lagging).toBe(true);
    expect(snapshot.lastCompileFailed).toBe(true);
    expect(snapshot.lastCompileError).toBeTruthy();
    expect(snapshot.lastCompileError).not.toContain("/Users/");
    expect(snapshot.compiledWriteSeq).toBe(0);

    fail = false;
    await schedule();
    snapshot = state.readPolicySyncHealthSnapshot();
    expect(snapshot.lagging).toBe(false);
    expect(snapshot.lastCompileFailed).toBe(false);
    expect(snapshot.lastCompileError).toBeNull();
    expect(snapshot.compiledWriteSeq).toBe(1);
  });

  it("records degraded compile (ack=false) as lagging and recovers after success", async () => {
    const state = await import("../proxy/policy-sync-state");
    state.resetPolicySyncStateForTests();
    state.markPolicyDiskWrite("connection_create");
    state.recordPolicyCompileDegraded("v-degraded", "source_map_compile_failed: /Users/secret/x.yaml");
    let snapshot = state.readPolicySyncHealthSnapshot();
    expect(snapshot.lagging).toBe(true);
    expect(snapshot.lastCompiledPolicyVersion).toBe("v-degraded");
    expect(snapshot.lastCompileError).not.toContain("/Users/");

    state.recordPolicyCompileSuccess("v-ok", state.currentPolicyDiskWriteSeq());
    snapshot = state.readPolicySyncHealthSnapshot();
    expect(snapshot.lagging).toBe(false);
    expect(snapshot.lastCompiledPolicyVersion).toBe("v-ok");
    expect(snapshot.lastCompileError).toBeNull();
  });
});

describe("REQ-0302 POST /api/connections + /api/health — route", () => {
  it("SC-01/SC-03: compiles policy after a reload 503 and returns the full 503 envelope", async () => {
    await makeProject(["demo-mysql"]);
    ktxMcpReload.reloadKtxMcpAfterConfigWrite.mockResolvedValueOnce({
      status: "failed",
      detail: "reload busy"
    });
    const app = await buildFreshServer();
    await app.ready();

    const response = await request(app.server)
      .post("/api/connections")
      .send({
        id: "demo-mysql",
        driver: "mysql",
        host: "db.internal",
        port: 3307,
        database: "analytics",
        username: "lucy_ro",
        password: "plain-secret-value",
        schemas: ["analytics"],
        dryRun: false
      })
      .expect(503);

    expect(response.headers["retry-after"]).toBe("3");
    expect(response.body).toMatchObject({
      ok: false,
      error: {
        code: "EXECUTION_RUNTIME_NOT_LOADED",
        message: "连接配置已保存，但执行层重载忙或暂未就绪，请稍后刷新状态或重试重载（无需重复新建）。",
        detail: {
          connectionId: "demo-mysql",
          written: true,
          writtenFiles: ["ktx.yaml", ".ktx/secrets/<redacted>"],
          policyCompiled: true,
          policyRuntimeAck: true,
          retryable: true,
          nextAction: "retry_reload_or_refresh"
        }
      }
    });
    expect(response.body.error.detail.policyVersion).toMatch(/^[a-f0-9]{64}$/);
    expect(response.body.error.detail.reloadHint).toContain("重载");
    expect(response.body.error.detail.policyCompileError).toBeUndefined();
    expect(JSON.stringify(response.body)).not.toContain("plain-secret-value");

    const health = await policySyncHealth(app);
    expect(health).toMatchObject({
      scope: "connection_create_and_coalesced_compile",
      lagging: false,
      diskWriteSeq: 1,
      compiledWriteSeq: 1,
      lastCompileFailed: false,
      lastCompileError: null
    });
    expect(health.lastCompiledPolicyVersion).toBe(response.body.error.detail.policyVersion);

    const acl = await import("../proxy/acl");
    const expectedEnabled = await acl.loadEnabledTablesByConnection();
    expect([...expectedEnabled.keys()]).toContain("demo-mysql");
    expect(acl.getPolicyRuntimeStatus().enabledTablesDigest).toBe(
      acl.computeEnabledTablesDigest(expectedEnabled)
    );
    const yaml = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    expect(yaml).toContain("demo-mysql:");
  });

  it("SC-02: 100ms-spaced burst writes all 5 connections, coalesces compiles and converges policySync", async () => {
    const ids = ["demo-sqlite-1", "demo-sqlite-2", "demo-sqlite-3", "demo-sqlite-4", "demo-sqlite-5"];
    await makeProject(ids);
    let reloadCalls = 0;
    ktxMcpReload.reloadKtxMcpAfterConfigWrite.mockImplementation(async () => {
      reloadCalls += 1;
      return reloadCalls === 1
        ? { status: "reloaded", detail: "ok" }
        : { status: "failed", detail: "reload busy" };
    });
    const app = await buildFreshServer();
    // Own one listener until teardown. Supertest requests are lazy thenables,
    // so collecting them before Promise.all would send all five at once.
    await app.listen({ host: "127.0.0.1", port: 0 });
    const responses = await Promise.all(
      ids.map(async (id, index) => {
        await new Promise((resolve) => setTimeout(resolve, index * 100));
        return request(app.server)
          .post("/api/connections")
          .send({
            id,
            driver: "sqlite",
            readonly: true,
            database: `data/${id}.sqlite`,
            schemas: ["main"],
            dryRun: false
          });
      })
    );

    for (const response of responses) {
      expect([200, 503]).toContain(response.status);
      if (response.status === 503) {
        expect(response.body.error.code).toBe("EXECUTION_RUNTIME_NOT_LOADED");
        expect(response.body.error.detail).toMatchObject({
          written: true,
          writtenFiles: ["ktx.yaml"],
          policyCompiled: true,
          retryable: true,
          nextAction: "retry_reload_or_refresh"
        });
        expect(response.body.error.detail.policyVersion).toMatch(/^[a-f0-9]{64}$/);
      }
    }
    expect(responses.filter((response) => response.status === 503).length).toBeGreaterThanOrEqual(1);

    const yaml = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    for (const id of ids) expect(yaml).toContain(`${id}:`);

    const health = await policySyncHealth(app);
    expect(health).toMatchObject({
      lagging: false,
      diskWriteSeq: 5,
      compiledWriteSeq: 5,
      lastCompileFailed: false,
      lastCompileError: null
    });

    const compileEvents = causalSpy.events.filter((event) => event.kind === "policy_compile");
    expect(compileEvents.length).toBeGreaterThanOrEqual(1);
    expect(compileEvents.length).toBeLessThan(5);

    const acl = await import("../proxy/acl");
    const expectedEnabled = await acl.loadEnabledTablesByConnection();
    for (const id of ids) expect([...expectedEnabled.keys()]).toContain(id);
    expect(acl.getPolicyRuntimeStatus().enabledTablesDigest).toBe(
      acl.computeEnabledTablesDigest(expectedEnabled)
    );
  });

  it("SC-04: discloses degraded compile on reload 503 and recovers after a successful compile", async () => {
    await makeProject(["demo-mysql", "demo-mysql-2"]);
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), "{ not: valid access", "utf8");
    ktxMcpReload.reloadKtxMcpAfterConfigWrite.mockResolvedValueOnce({
      status: "failed",
      detail: "reload busy"
    });
    const app = await buildFreshServer();
    await app.ready();

    const degraded = await request(app.server)
      .post("/api/connections")
      .send({
        id: "demo-mysql",
        driver: "mysql",
        host: "db.internal",
        port: 3307,
        database: "analytics",
        username: "lucy_ro",
        password: "plain-secret-value",
        dryRun: false
      })
      .expect(503);
    expect(degraded.body.error.detail).toMatchObject({
      written: true,
      policyCompiled: true,
      policyRuntimeAck: false
    });
    expect(degraded.body.error.detail.policyCompileError).toBeTruthy();

    let health = await policySyncHealth(app);
    expect(health.lagging).toBe(true);
    expect(health.lastCompileFailed).toBe(true);
    expect(health.lastCompileError).toBeTruthy();
    expect(health.compiledWriteSeq).toBe(0);

    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), accessYaml(["warehouse", "demo-mysql", "demo-mysql-2"]), "utf8");
    await request(app.server)
      .post("/api/connections")
      .send({
        id: "demo-mysql-2",
        driver: "mysql",
        host: "db.internal",
        port: 3308,
        database: "analytics",
        username: "lucy_ro",
        password: "plain-secret-value",
        dryRun: false
      })
      .expect(200);

    health = await policySyncHealth(app);
    expect(health.lagging).toBe(false);
    expect(health.lastCompileFailed).toBe(false);
    expect(health.lastCompileError).toBeNull();
    expect(health.compiledWriteSeq).toBe(2);
  });

  it("SC-03: does not miswrap a non-reload exception as EXECUTION_RUNTIME_NOT_LOADED", async () => {
    await makeProject(["demo-mysql"]);
    ktxMcpReload.reloadKtxMcpAfterConfigWrite.mockRejectedValueOnce(new Error("unexpected reload crash"));
    const app = await buildFreshServer();
    await app.ready();

    const response = await request(app.server)
      .post("/api/connections")
      .send({
        id: "demo-mysql",
        driver: "mysql",
        host: "db.internal",
        port: 3307,
        database: "analytics",
        username: "lucy_ro",
        password: "plain-secret-value",
        dryRun: false
      });

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL");
    expect(response.body.error.message).toBe("unexpected reload crash");
    expect(response.body.error.code).not.toBe("EXECUTION_RUNTIME_NOT_LOADED");
    const health = await policySyncHealth(app);
    expect(health.lagging).toBe(false);
    expect(health.diskWriteSeq).toBe(1);
    expect(health.compiledWriteSeq).toBe(1);
  });

  it("SC-05: 400/409 before a write do not bump diskWriteSeq or trigger compile/reload", async () => {
    await makeProject(["demo-mysql"]);
    const app = await buildFreshServer();
    await app.ready();

    await request(app.server)
      .post("/api/connections")
      .send({ id: "BadId", driver: "mysql", host: "db.internal", port: 3307, database: "analytics", username: "u", password: "p", dryRun: false })
      .expect(400);
    await request(app.server)
      .post("/api/connections")
      .send({ id: "warehouse", driver: "mysql", host: "db.internal", port: 3307, database: "analytics", username: "u", password: "p", dryRun: false })
      .expect(409);

    const health = await policySyncHealth(app);
    expect(health).toMatchObject({
      lagging: false,
      diskWriteSeq: 0,
      compiledWriteSeq: 0,
      lastCompileError: null
    });
    expect(ktxMcpReload.reloadKtxMcpAfterConfigWrite).not.toHaveBeenCalled();
    const yaml = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    expect(yaml).not.toContain("demo-mysql:");
  });

  it("SC-06: keeps the 200 success path backward compatible and /api/health exposes policySync", async () => {
    await makeProject(["demo-mysql"]);
    mcpRuntimeCanary.runMcpRuntimeCanary.mockResolvedValueOnce({
      executionRuntimeAck: true,
      decisionReason: "ok",
      checks: [{ name: "execution_query", status: "pass" as const, detail: "connection loaded" }]
    });
    const app = await buildFreshServer();
    await app.ready();

    const response = await request(app.server)
      .post("/api/connections")
      .send({
        id: "demo-mysql",
        driver: "mysql",
        host: "db.internal",
        port: 3307,
        database: "analytics",
        username: "lucy_ro",
        password: "plain-secret-value",
        dryRun: false
      })
      .expect(200);

    expect(response.body.ok).toBe(true);
    expect(response.body.data).toMatchObject({
      written: true,
      policyRuntimeAck: true,
      runtimeAck: true,
      executionRuntimeAck: true,
      executionRuntimePending: false
    });
    expect(response.body.data.policyVersion).toMatch(/^[a-f0-9]{64}$/);
    expect(Array.isArray(response.body.data.policyRuntimeIssues)).toBe(true);
    const health = await policySyncHealth(app);
    expect(health).toMatchObject({
      scope: "connection_create_and_coalesced_compile",
      lagging: false,
      diskWriteSeq: 1,
      compiledWriteSeq: 1
    });
  });
});
