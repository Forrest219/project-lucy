import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type TestConnectionResult = Awaited<ReturnType<typeof import("../ktx").testConnection>>;

/** Mutable fake so once-queues cannot leak across tests after `vi.resetModules()`. */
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
  return {
    ok,
    next: null as null | ((connId: string) => TestConnectionResult | Promise<TestConnectionResult>),
    reset() {
      this.next = null;
    },
    queueOnce(result: TestConnectionResult | ((connId: string) => TestConnectionResult)) {
      this.next = typeof result === "function" ? result : () => result;
    }
  };
});

vi.mock("../ktx", async () => {
  const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
  return {
    ...actual,
    testConnection: vi.fn(async (_root: string, connId: string) => {
      if (testConnectionState.next) {
        const fn = testConnectionState.next;
        testConnectionState.next = null;
        return fn(connId);
      }
      return testConnectionState.ok(connId);
    }),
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
  reloadKtxMcpAfterConfigWrite: vi.fn(async (): Promise<{ status: "reloaded" | "started" | "skipped" | "failed"; detail: string }> => ({ status: "reloaded", detail: "ok" }))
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

let projectRoot: string;
let auditDbPath: string;
let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

function baseYaml(): string {
  return `connections:
  mysql-aliyun:
    driver: mysql
    host: localhost
    port: 3306
    database: dataforai
    username: sc
    password: inline-password-value
    schemas:
      - dataforai
    enabled_tables:
      - dataforai.superstore_orders

setup:
  database_connection_ids:
    - mysql-aliyun
`;
}

async function makeProject(yaml = baseYaml()) {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-api-create-connection-"));
  await writeFile(path.join(projectRoot, "ktx.yaml"), yaml, "utf8");
  await mkdir(path.join(projectRoot, ".ktx", "secrets"), { recursive: true });
  auditDbPath = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  await mkdir(path.dirname(auditDbPath), { recursive: true });
}

async function buildFreshServer() {
  const { buildServer } = await import("../index");
  return buildServer();
}

beforeEach(async () => {
  vi.resetModules();
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  testConnectionState.reset();
  vi.clearAllMocks();
  ktxMcpReload.reloadKtxMcpAfterConfigWrite.mockResolvedValue({ status: "reloaded", detail: "ok" });
  mcpRuntimeCanary.runMcpRuntimeCanary.mockResolvedValue({
    executionRuntimeAck: false,
    decisionReason: "execution_runtime_unavailable",
    checks: [{ name: "execution_query", status: "fail" as const, detail: "no upstream in unit test" }]
  });
});

afterEach(async () => {
  if (previousRoot === undefined) {
    delete process.env.KTX_PROJECT_ROOT;
  } else {
    process.env.KTX_PROJECT_ROOT = previousRoot;
  }
  if (previousAuditDb === undefined) {
    delete process.env.LUCY_AUDIT_DB;
  } else {
    process.env.LUCY_AUDIT_DB = previousAuditDb;
  }
  if (projectRoot) {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

describe("POST /api/connections (Spec 124 Phase A)", () => {
  it("defaults to dryRun and never writes secret or yaml", async () => {
    await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;

    const app = await buildFreshServer();
    await app.ready();

    const response = await request(app.server)
      .post("/api/connections")
      .send({
        id: "demo-mysql",
        driver: "mysql",
        host: "db.internal",
        port: 3306,
        database: "analytics",
        username: "lucy_ro",
        password: "plain-secret-should-not-persist"
      })
      .expect(200);

    expect(response.body.ok).toBe(true);
    expect(response.body.data.secretRelPath).toBe(".ktx/secrets/demo-mysql-password");
    expect(ktxMcpReload.reloadKtxMcpAfterConfigWrite).not.toHaveBeenCalled();
    expect(response.body.data.proposedYaml).toContain("demo-mysql:");
    expect(JSON.stringify(response.body)).not.toContain("plain-secret-should-not-persist");
    expect(JSON.stringify(response.body)).not.toContain("inline-password-value");

    await expect(
      access(path.join(projectRoot, ".ktx", "secrets", "demo-mysql-password"))
    ).rejects.toMatchObject({ code: "ENOENT" });
    const yaml = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    expect(yaml).not.toContain("demo-mysql:");
  });

  it("UT-CONN-01: commits and reports executionRuntimeAck=true when reload + canary pass", async () => {
    await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;
    ktxMcpReload.reloadKtxMcpAfterConfigWrite.mockResolvedValueOnce({
      status: "reloaded",
      detail: "执行层已重读 ktx.yaml"
    });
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
        port: 3306,
        database: "analytics",
        username: "lucy_ro",
        password: "plain-secret-value",
        schemas: ["analytics"],
        dryRun: false
      })
      .expect(200);

    expect(response.body.ok).toBe(true);
    expect(response.body.data.written).toBe(true);
    expect(ktxMcpReload.reloadKtxMcpAfterConfigWrite).toHaveBeenCalledTimes(1);
    expect(ktxMcpReload.reloadKtxMcpAfterConfigWrite).toHaveBeenCalledWith(
      projectRoot,
      "demo-mysql",
      false,
      expect.objectContaining({ actor: "local-admin", changeType: "connection_create" })
    );
    expect(response.body.data.test.status).toBe("ok");
    expect(response.body.data.policyRuntimeAck).toBe(response.body.data.runtimeAck);
    expect(Array.isArray(response.body.data.policyRuntimeIssues)).toBe(true);
    expect(typeof response.body.data.catalogRuntimeAck).toBe("boolean");
    expect(response.body.data.executionRuntimeAck).toBe(true);
    expect(response.body.data.executionRuntimeStatus).toBe("ok");
    expect(response.body.data.executionDecisionReason).toBe("ok");
    expect(JSON.stringify(response.body)).not.toContain("plain-secret-value");

    await expect(
      readFile(path.join(projectRoot, ".ktx", "secrets", "demo-mysql-password"), "utf8")
    ).resolves.toBe("plain-secret-value");

    const yaml = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    expect(yaml).toContain("demo-mysql:");
    expect(yaml).not.toContain("plain-secret-value");
    expect(yaml).toMatch(/password:\s*file:/);
  });

  it("UT-CONN-01: keeps executionRuntimeAck=false with a non-empty reason when canary fails after reload", async () => {
    await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;
    ktxMcpReload.reloadKtxMcpAfterConfigWrite.mockResolvedValueOnce({
      status: "reloaded",
      detail: "ok"
    });
    mcpRuntimeCanary.runMcpRuntimeCanary.mockResolvedValueOnce({
      executionRuntimeAck: false,
      decisionReason: "execution_connection_not_loaded",
      checks: [{ name: "execution_query", status: "fail" as const, detail: "connection missing from daemon" }]
    });

    const app = await buildFreshServer();
    await app.ready();

    const response = await request(app.server)
      .post("/api/connections")
      .send({
        id: "demo-mysql",
        driver: "mysql",
        host: "db.internal",
        port: 3306,
        database: "analytics",
        username: "lucy_ro",
        password: "plain-secret-value",
        schemas: ["analytics"],
        dryRun: false
      })
      .expect(200);

    expect(response.body.ok).toBe(true);
    expect(response.body.data.written).toBe(true);
    expect(response.body.data.executionRuntimeAck).toBe(false);
    expect(response.body.data.executionDecisionReason).toBe("execution_connection_not_loaded");
    expect(response.body.data.executionRuntimeStatus).not.toBe("ok");
    expect(response.body.data.executionRuntimeError).toContain("connection missing");
  });

  it("does not report success when the execution runtime did not load the new connection", async () => {
    await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;
    ktxMcpReload.reloadKtxMcpAfterConfigWrite.mockResolvedValueOnce({
      status: "failed",
      detail: "执行层已重启，但没有确认新连接已加载"
    });

    const app = await buildFreshServer();
    await app.ready();

    const response = await request(app.server)
      .post("/api/connections")
      .send({
        id: "demo-mysql",
        driver: "mysql",
        host: "db.internal",
        port: 3306,
        database: "analytics",
        username: "lucy_ro",
        password: "plain-secret-value",
        schemas: ["analytics"],
        dryRun: false
      })
      .expect(503);

    expect(response.body.ok).toBe(false);
    expect(response.body.error.code).toBe("EXECUTION_RUNTIME_NOT_LOADED");
    expect(response.body.error.message).toBe(
      "连接配置已保存，但执行层重载忙或暂未就绪，请稍后刷新状态或重试重载（无需重复新建）。"
    );
    expect(response.body.error.detail).toMatchObject({
      connectionId: "demo-mysql",
      written: true,
      retryable: true,
      nextAction: "retry_reload_or_refresh"
    });
    expect(response.body.error.detail.writtenFiles).toEqual(["ktx.yaml", ".ktx/secrets/<redacted>"]);
    expect(response.headers["retry-after"]).toBe("3");
    const yaml = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    expect(yaml).toContain("demo-mysql:");
    const state = JSON.parse(await readFile(path.join(projectRoot, ".ktx-ui", "ktx-reload.state.json"), "utf8")) as {
      activation: string;
    };
    expect(state.activation).toBe("reload_required");
    expect(JSON.stringify(response.body)).not.toContain("plain-secret-value");
  });

  it("commits secret + yaml when connection test fails", async () => {
    await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;

    testConnectionState.queueOnce({
      status: "error",
      latencyMs: 3,
      reason: "Access denied for user",
      command: "ktx connection test bad-mysql",
      args: ["connection", "test", "bad-mysql"],
      exitCode: 1,
      stdout: "",
      stderr: "Access denied for user"
    });

    const app = await buildFreshServer();
    await app.ready();

    const response = await request(app.server)
      .post("/api/connections")
      .send({
        id: "bad-mysql",
        driver: "mysql",
        host: "db.internal",
        port: 3306,
        database: "analytics",
        username: "lucy_ro",
        password: "wrong-password",
        dryRun: false
      })
      .expect(200);

    expect(response.body.ok).toBe(true);
    expect(response.body.data.written).toBe(true);
    expect(response.body.data.test.status).toBe("error");
    expect(response.body.data.test.message).toContain("Access denied");
    expect(JSON.stringify(response.body)).not.toContain("wrong-password");

    await expect(
      readFile(path.join(projectRoot, ".ktx", "secrets", "bad-mysql-password"), "utf8")
    ).resolves.toBe("wrong-password");
    const yaml = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    expect(yaml).toContain("bad-mysql:");
    expect(yaml).not.toContain("wrong-password");
  });

  it("returns 409 when connection id already exists", async () => {
    await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;

    const app = await buildFreshServer();
    await app.ready();

    const response = await request(app.server)
      .post("/api/connections")
      .send({
        id: "mysql-aliyun",
        driver: "mysql",
        host: "db.internal",
        port: 3306,
        database: "analytics",
        username: "lucy_ro",
        password: "x",
        dryRun: false
      })
      .expect(409);

    expect(response.body.error.code).toBe("CONNECTION_ALREADY_EXISTS");
  });

  it("returns the endpoint gate inside the error envelope", async () => {
    await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_AUDIT_DB = auditDbPath;

    const app = await buildFreshServer();
    await app.ready();

    const response = await request(app.server)
      .post("/api/connections")
      .send({
        id: "warehouse-mysql",
        driver: "mysql",
        host: "localhost",
        port: 3306,
        database: "other_schema",
        username: "sc",
        schemas: ["other_schema"],
        dryRun: true
      })
      .expect(409);

    expect(response.body.ok).toBe(false);
    expect(response.body.error.code).toBe("ENDPOINT_ALREADY_CONNECTED");
    expect(response.body.error.detail.reason).toBe("reuse_existing_credentials");
    expect(response.body.error.detail.matches[0].id).toBe("mysql-aliyun");
    expect(response.body.code).toBeUndefined();
    expect(JSON.stringify(response.body)).not.toContain("inline-password-value");
  });

  it("returns 400 CONNECTION_ID_INVALID for illegal ids", async () => {
    await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;

    const app = await buildFreshServer();
    await app.ready();

    const response = await request(app.server)
      .post("/api/connections")
      .send({
        id: "BadId",
        driver: "mysql",
        host: "db.internal",
        port: 3306,
        database: "analytics",
        username: "lucy_ro"
      })
      .expect(400);

    expect(response.body.error.code).toBe("CONNECTION_ID_INVALID");
    expect(response.body.error.detail.pattern).toMatch(/a-z/);
  });

  it("POST /api/connections/probe returns CONNECTION_PASSWORD_REQUIRED without a password", async () => {
    await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;

    const app = await buildFreshServer();
    await app.ready();

    const response = await request(app.server)
      .post("/api/connections/probe")
      .send({
        driver: "mysql",
        host: "db.internal",
        port: 3306,
        database: "analytics",
        username: "lucy_ro"
      })
      .expect(400);

    expect(response.body.error.code).toBe("CONNECTION_PASSWORD_REQUIRED");
    expect(response.body.error.message).toBe("数据库密码为必填项");
  });

  it("POST /api/connections/probe tests without writing yaml or secret", async () => {
    await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;

    const app = await buildFreshServer();
    await app.ready();
    const before = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");

    const response = await request(app.server)
      .post("/api/connections/probe")
      .send({
        driver: "mysql",
        host: "db.internal",
        port: 3306,
        database: "analytics",
        username: "lucy_ro",
        password: "plain-secret-should-not-persist"
      })
      .expect(200);

    expect(response.body.ok).toBe(true);
    expect(response.body.data.status).toBe("ok");
    expect(JSON.stringify(response.body)).not.toContain("plain-secret-should-not-persist");
    await expect(readFile(path.join(projectRoot, "ktx.yaml"), "utf8")).resolves.toBe(before);
    await expect(
      access(path.join(projectRoot, ".ktx", "secrets", "probe-password"))
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("POST /api/connections/probe returns 200 with status error when test fails", async () => {
    await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;

    testConnectionState.queueOnce({
      status: "error",
      latencyMs: 3,
      reason: "Access denied for user",
      command: "ktx connection test probe",
      args: ["connection", "test", "probe"],
      exitCode: 1,
      stdout: "",
      stderr: "Access denied for user"
    });

    const app = await buildFreshServer();
    await app.ready();

    const response = await request(app.server)
      .post("/api/connections/probe")
      .send({
        driver: "mysql",
        host: "db.internal",
        port: 3306,
        database: "analytics",
        username: "lucy_ro",
        password: "wrong-password"
      })
      .expect(200);

    expect(response.body.ok).toBe(true);
    expect(response.body.data.status).toBe("error");
    expect(response.body.data.message).toContain("用户名或密码不正确");
    expect(JSON.stringify(response.body)).not.toContain("wrong-password");
  });

  it("REQ-0196 SC-01/02: rejects readonly:false on sqlserver create/probe with 400 SQLSERVER_READONLY_REQUIRED and classifies TLS probe failure", async () => {
    await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;

    const app = await buildFreshServer();
    await app.ready();

    const createRejected = await request(app.server)
      .post("/api/connections")
      .send({
        id: "demo-sql",
        driver: "sqlserver",
        readonly: false,
        host: "sql.internal",
        port: 1433,
        database: "dw",
        username: "lucy_ro",
        password: "pw",
        dryRun: true
      })
      .expect(400);
    expect(createRejected.body.error.code).toBe("SQLSERVER_READONLY_REQUIRED");

    const probeRejected = await request(app.server)
      .post("/api/connections/probe")
      .send({
        driver: "sqlserver",
        readonly: false,
        host: "sql.internal",
        port: 1433,
        database: "dw",
        username: "lucy_ro",
        password: "pw"
      })
      .expect(400);
    expect(probeRejected.body.error.code).toBe("SQLSERVER_READONLY_REQUIRED");

    testConnectionState.queueOnce({
      status: "error",
      latencyMs: 4,
      reason: "Failed to connect to sql.internal:1433 - self-signed certificate",
      command: "ktx connection test probe",
      args: ["connection", "test", "probe"],
      exitCode: 1,
      stdout: "",
      stderr: "self-signed certificate"
    });
    const probeTlsFail = await request(app.server)
      .post("/api/connections/probe")
      .send({
        driver: "sqlserver",
        host: "sql.internal",
        port: 1433,
        database: "dw",
        username: "lucy_ro",
        password: "pw",
        trustServerCertificate: false
      })
      .expect(200);
    expect(probeTlsFail.body.data.status).toBe("error");
    expect(probeTlsFail.body.data.message).toContain("trustServerCertificate");

    const preview = await request(app.server)
      .post("/api/connections")
      .send({
        id: "demo-sql",
        driver: "sqlserver",
        host: "sql.internal",
        port: 1433,
        database: "dw",
        username: "lucy_ro",
        password: "pw",
        trustServerCertificate: true,
        schemas: ["dbo"],
        dryRun: true
      })
      .expect(200);
    expect(preview.body.data.proposedYaml).toContain("trustServerCertificate: true");
    expect(preview.body.data.diff).toContain("trustServerCertificate: true");

    const created = await request(app.server)
      .post("/api/connections")
      .send({
        id: "demo-sql",
        driver: "sqlserver",
        host: "sql.internal",
        port: 1433,
        database: "dw",
        username: "lucy_ro",
        password: "pw",
        trustServerCertificate: true,
        schemas: ["dbo"],
        dryRun: false
      })
      .expect(200);
    expect(created.body.data.connection).toMatchObject({
      id: "demo-sql",
      driver: "sqlserver",
      readOnlyExpected: true,
      encrypt: true,
      trustServerCertificate: true
    });
    const yaml = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    expect(yaml).toContain("trustServerCertificate: true");
  });
});
