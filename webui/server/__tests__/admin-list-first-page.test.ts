import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentStatisticsDisplayTestState } from "../admin/agents.js";
import { buildServer } from "../index";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";
import { registerOpsStepRoutes, setOpsStepReadInjector } from "../admin/ops-steps.js";
import type { RowPolicyFilterOptions, RowPolicyTableList } from "../admin/row-policy-views.js";
import Fastify from "fastify";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const { readOpsStepJournal } = vi.hoisted(() => ({
  readOpsStepJournal: vi.fn()
}));

vi.mock("../runtime/ops-step-journal.js", () => ({
  getOpsStepJournal: () => ({ read: readOpsStepJournal })
}));

function agentUsers(count: number): string {
  const users = Array.from({ length: count }, (_, i) => {
    const id = `agent_${String(i + 1).padStart(3, "0")}`;
    return `  - id: ${id}
    name: Agent ${i + 1}
    enabled: true
    role: analyst
    tokens: []`;
  }).join("\n");
  return `roles:
  analyst:
    description: Analyst
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
      tools:
        - lucy_query
users:
${users}
defaults:
  deny_tools:
    - sql_execution
`;
}

function roleYaml(count: number, offset = 0): string {
  const roles = Array.from({ length: count }, (_, i) => {
    const id = `role_${String(i + 1 + offset).padStart(3, "0")}`;
    return `  ${id}:
    description: Role ${i + 1}
    allow:
      connections: [mysql-aliyun]
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names: [superstore_orders]
      tools: [lucy_query]`;
  }).join("\n");
  return `roles:
${roles}
users: []
defaults:
  deny_tools:
    - sql_execution
`;
}

function tokenYaml(count: number): string {
  const users = Array.from({ length: count }, (_, i) => {
    const id = `tok_${String(i + 1).padStart(3, "0")}`;
    return `  - id: ${id}
    name: Token user ${i + 1}
    enabled: true
    role: analyst
    tokens:
      - label: device-${i + 1}
        hash: sha256:${String(i).padStart(64, "a")}
        created: "2026-01-01"`;
  }).join("\n");
  return `roles:
  analyst:
    description: Analyst
    allow:
      connections: [mysql-aliyun]
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names: [superstore_orders]
      tools: [lucy_query]
users:
${users}
defaults:
  deny_tools:
    - sql_execution
`;
}

/** mock 按 `RowPolicyTableList` 现行契约构造（SnapshotIdentity 四元组身份）。 */
function mockRowPolicyList(total: number): RowPolicyTableList {
  return {
    snapshot: {
      identity: {
        configVersion: "test",
        policyVersion: "test",
        sourceMapVersion: "test",
        capabilityDigest: "test"
      },
      state: "ok" as const,
      problem: null,
      failures: []
    },
    state: "ok" as const,
    status: "ok" as const,
    tables: Array.from({ length: Math.min(50, total) }, (_, i) => ({
      connectionId: "mysql-aliyun",
      schema: "dataforai",
      sourceName: `mock_table_${i + 1}`,
      physicalTable: `dataforai.mock_table_${i + 1}`,
      roleCount: 1,
      agentCount: 1,
      effectiveRowGrant: {
        kind: "scoped" as const,
        digest: "mock",
        predicates: [],
        orArms: [[]]
      },
      restricted: true,
      grantStatus: "scoped" as const
    })),
    failures: [],
    page: { page: 1, pageSize: 50, total }
  };
}

async function seedProject(
  accessYaml: string,
  extra?: { ktxYaml?: string; schemaYaml?: string }
) {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-admin-list-page-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    extra?.ktxYaml ??
      `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), accessYaml, "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
    extra?.schemaYaml ?? "tables:\n  superstore_orders:\n    table: dataforai.superstore_orders\n",
    "utf8"
  );
  return root;
}

let projectRoot: string;
let prevRoot: string | undefined;
let prevAuth: string | undefined;

beforeEach(async () => {
  prevAuth = process.env.LUCY_WEBUI_AUTH;
  process.env.LUCY_WEBUI_AUTH = "off";
  prevRoot = process.env.KTX_PROJECT_ROOT;
  vi.useRealTimers();
  agentStatisticsDisplayTestState.setReader(async (input) => {
    const { agentStatsTestExports } = await import("../admin/agents.js");
    const { getAuditDb } = await import("../admin/audit.js");
    const { buildAgentStatsWindow } = await import("../admin/metric-window.js");
    const db = await getAuditDb();
    const window = buildAgentStatsWindow(input.range);
    const snapshot = agentStatsTestExports.captureAgentAuditReadSnapshot(db);
    return {
      asOf: window.endIso,
      window,
      snapshot,
      stats: [...agentStatsTestExports.queryAgentStatsFromDb(db, input.users, window, snapshot)],
      globalActiveTokenCount: agentStatsTestExports.queryGlobalActiveTokenCount(db, window, snapshot),
      tokenUsage: [...agentStatsTestExports.queryLastUsedMapFromDb(db, input.users.map((user) => user.id), snapshot, input.users, Date.parse(window.endIso))].map(
        ([id, tokens]) => [id, [...tokens]]
      )
    };
  });
});

afterEach(async () => {
  if (prevAuth === undefined) delete process.env.LUCY_WEBUI_AUTH;
  else process.env.LUCY_WEBUI_AUTH = prevAuth;
  agentStatisticsDisplayTestState.setReader();
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  vi.useRealTimers();
});

describe("REQ-0145 admin list first page", () => {
  it("GET /api/admin/agents search matches rows beyond page 1 before slice", { timeout: 120_000 }, async () => {
    projectRoot = await seedProject(agentUsers(55));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .get("/api/admin/agents?page=1&search=agent_055")
      .expect(200);
    expect(res.body.data.agents).toHaveLength(1);
    expect(res.body.data.agents[0].id).toBe("agent_055");
    expect(res.body.data.page.total).toBe(1);
    await app.close();
  });

  it("GET /api/admin/agents page=1 returns ≤50 rows and total ≥51", { timeout: 120_000 }, async () => {
    projectRoot = await seedProject(agentUsers(55));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents?page=1").expect(200);
    expect(res.body.data.agents.length).toBeLessThanOrEqual(50);
    expect(res.body.data.page.total).toBeGreaterThanOrEqual(51);
    await app.close();
  });

  it("GET /api/admin/tokens page=1 returns ≤50 rows and total ≥51", async () => {
    projectRoot = await seedProject(tokenYaml(55));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/tokens?page=1").expect(200);
    expect(res.body.data.tokens.length).toBeLessThanOrEqual(50);
    expect(res.body.data.page.total).toBeGreaterThanOrEqual(51);
    await app.close();
  });

  it("GET /api/admin/roles search matches rows beyond page 1 before slice", { timeout: 120_000 }, async () => {
    projectRoot = await seedProject(roleYaml(55));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .get("/api/admin/roles?includeTemplates=false&page=1&search=role_055")
      .expect(200);
    expect(res.body.data.roles).toHaveLength(1);
    expect(res.body.data.roles[0].id).toBe("role_055");
    expect(res.body.data.page.total).toBe(1);
    await app.close();
  });

  it("GET /api/admin/roles page=1 returns ≤50 rows and total ≥51", { timeout: 120_000 }, async () => {
    projectRoot = await seedProject(roleYaml(55));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/roles?includeTemplates=false&page=1").expect(200);
    expect(res.body.data.roles.length).toBeLessThanOrEqual(50);
    expect(res.body.data.page.total).toBeGreaterThanOrEqual(51);
    await app.close();
  });

  it("returns the role picker snapshot only on request and changes it when the same-size directory changes", { timeout: 120_000 }, async () => {
    projectRoot = await seedProject(roleYaml(55));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildServer();
    const rolesUrl = "/api/admin/roles?includeTemplates=false";
    try {
      const roster = await app.inject({ url: rolesUrl });
      expect(roster.statusCode).toBe(200);
      expect(roster.json().data).not.toHaveProperty("snapshotVersion");
      expect(roster.json().data.roles).toHaveLength(50);

      const first = await app.inject({ url: `${rolesUrl}&snapshot=1&page=1` });
      const second = await app.inject({ url: `${rolesUrl}&snapshot=1&page=2` });
      expect(first.statusCode).toBe(200);
      expect(second.statusCode).toBe(200);
      const firstData = first.json().data;
      const secondData = second.json().data;
      expect(firstData).toMatchObject({ ...roster.json().data, snapshotVersion: expect.any(String) });
      expect(secondData.snapshotVersion).toBe(firstData.snapshotVersion);
      expect(secondData.roles[0].id).toBe("role_051");

      await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), roleYaml(55, 1), "utf8");
      const shifted = await app.inject({ url: `${rolesUrl}&snapshot=1&page=2` });
      expect(shifted.statusCode).toBe(200);
      const shiftedData = shifted.json().data;
      expect(shiftedData.page.total).toBe(secondData.page.total);
      expect(shiftedData.roles[0].id).toBe("role_052");
      expect(shiftedData.snapshotVersion).toEqual(expect.any(String));
      expect(shiftedData.snapshotVersion).not.toBe(firstData.snapshotVersion);
    } finally {
      await app.close();
    }
  });

  it("rejects non-50 pageSize with 400 and migration guidance", async () => {
    projectRoot = await seedProject(agentUsers(2));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents?page=1&pageSize=25").expect(400);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe("BAD_REQUEST");
    expect(res.body.error.message).toBe("pageSize 固定为 50。");
    expect(res.body.error.detail).toContain("page=1..ceil(total/50)");
    expect(res.body.error.detail).toContain("data.page.total");
    expect(res.body.error.detail).toContain("不传 pageSize");
    expect(res.body.error.nextStep).toEqual({
      action: "paginate_by_page",
      pageSize: 50,
      pageRange: "page=1..ceil(total/50)",
      stopWhen: "累计行数达到 data.page.total",
      legacyMigration: "不传 pageSize（默认返回第 1 页），读取 data.page.total 决定是否继续翻页"
    });
    await app.close();
  });

  it("rejects invalid page with 400 and pagination guidance", async () => {
    projectRoot = await seedProject(agentUsers(2));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents?page=0").expect(400);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe("BAD_REQUEST");
    expect(res.body.error.message).toBe("page 须为不小于 1 的整数。");
    expect(res.body.error.detail).toContain("page 参数须为不小于 1 的整数");
    expect(res.body.error.detail).toContain("page=1");
    expect(res.body.error.detail).toContain("data.page.total");
    await app.close();
  });

  it("GET /api/admin/ops-steps paginates history after journal truncation metadata", async () => {
    const history = Array.from({ length: 60 }, (_, i) => ({
      key: `h-${i}`,
      op: "runtime_reload",
      opId: `op-${i}`,
      step: "write_config",
      phase: "leave" as const,
      ts: `2026-11-20T08:00:${String(i).padStart(2, "0")}.000Z`,
      elapsedMs: 100,
      result: "ok" as const,
      reasonCode: "",
      state: "ended",
      enteredAt: `2026-11-20T08:00:00.000Z`,
      durationMs: 100
    }));
    readOpsStepJournal.mockReturnValue({
      history,
      inFlight: [],
      historyTruncated: true,
      truncationReasons: ["row_limit"],
      stdoutWriteFailed: false,
      stdoutDroppedCount: 0,
      fileWritable: true,
      fileDroppedCount: 0,
      formatDroppedCount: 0,
      fileWriteReason: null,
      historyResidual: null
    });
    const app = Fastify({ logger: false });
    setOpsStepReadInjector(null);
    registerOpsStepRoutes(app);
    await app.ready();
    const res = await request(app.server).get("/api/admin/ops-steps?page=1").expect(200);
    expect(res.body.data.history.length).toBeLessThanOrEqual(50);
    expect(res.body.data.page.total).toBe(60);
    expect(res.body.data.historyTruncated).toBe(true);
    expect(res.body.data.truncationReasons).toContain("row_limit");
    await app.close();
  });

  it("GET /api/admin/ops-steps search matches rows beyond page 1 before slice", async () => {
    const history = Array.from({ length: 60 }, (_, i) => ({
      key: `h-${i}`,
      op: "runtime_reload",
      opId: `op-${i}`,
      step: "write_config",
      phase: "leave" as const,
      ts: `2026-11-20T08:00:${String(i).padStart(2, "0")}.000Z`,
      elapsedMs: 100,
      result: "ok" as const,
      reasonCode: "",
      state: "ended",
      enteredAt: `2026-11-20T08:00:00.000Z`,
      durationMs: 100
    }));
    readOpsStepJournal.mockReturnValue({
      history,
      inFlight: [],
      historyTruncated: true,
      truncationReasons: ["row_limit"],
      stdoutWriteFailed: false,
      stdoutDroppedCount: 0,
      fileWritable: true,
      fileDroppedCount: 0,
      formatDroppedCount: 0,
      fileWriteReason: null,
      historyResidual: null
    });
    const app = Fastify({ logger: false });
    setOpsStepReadInjector(null);
    registerOpsStepRoutes(app);
    await app.ready();
    const res = await request(app.server).get("/api/admin/ops-steps?page=1&search=op-59").expect(200);
    expect(res.body.data.history).toHaveLength(1);
    expect(res.body.data.history[0].opId).toBe("op-59");
    expect(res.body.data.page.total).toBe(1);
    await app.close();
  });

  it("GET /api/admin/ops-steps status=running keeps inFlight rows and filters ended history", async () => {
    const history = Array.from({ length: 3 }, (_, i) => ({
      key: `h-${i}`,
      op: "runtime_reload",
      opId: `op-${i}`,
      step: "write_config",
      phase: "leave" as const,
      ts: `2026-11-20T08:00:0${i}.000Z`,
      elapsedMs: 100,
      result: "ok" as const,
      reasonCode: "",
      state: "ended",
      enteredAt: "2026-11-20T08:00:00.000Z",
      durationMs: 100
    }));
    readOpsStepJournal.mockReturnValue({
      history,
      inFlight: [{
        key: "live-0",
        op: "runtime_reload",
        opId: "op-live",
        step: "write_config",
        phase: "enter" as const,
        ts: "2026-11-20T08:01:00.000Z",
        elapsedMs: 0,
        result: "running" as const,
        reasonCode: "",
        state: "running",
        enteredAt: "2026-11-20T08:01:00.000Z",
        durationMs: null
      }],
      historyTruncated: false,
      truncationReasons: [],
      stdoutWriteFailed: false,
      stdoutDroppedCount: 0,
      fileWritable: true,
      fileDroppedCount: 0,
      formatDroppedCount: 0,
      fileWriteReason: null,
      historyResidual: null
    });
    const app = Fastify({ logger: false });
    setOpsStepReadInjector(null);
    registerOpsStepRoutes(app);
    await app.ready();
    const res = await request(app.server).get("/api/admin/ops-steps?page=1&status=running").expect(200);
    expect(res.body.data.history).toHaveLength(0);
    expect(res.body.data.inFlight).toHaveLength(1);
    expect(res.body.data.inFlight[0].opId).toBe("op-live");
    expect(res.body.data.page.total).toBe(0);
    await app.close();
  });

  it("GET /api/admin/row-policy/views/tables page=1 returns ≤50 with total", async () => {
    projectRoot = await seedProject(agentUsers(1));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const rowViews = await import("../admin/row-policy-views.js");
    const listSpy = vi.spyOn(rowViews, "listRowPolicyTables").mockResolvedValue(mockRowPolicyList(55));
    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/row-policy/views/tables?page=1").expect(200);
    expect(listSpy).toHaveBeenCalledWith(
      projectRoot,
      expect.any(Object),
      expect.objectContaining({ page: 1, pageSize: 50, compileGrants: true })
    );
    expect(res.body.data.tables.length).toBeLessThanOrEqual(50);
    expect(res.body.data.page.total).toBeGreaterThanOrEqual(51);
    listSpy.mockRestore();
    await app.close();
  });

  it("GET /api/admin/row-policy/views/filter-options has no compiled grants", async () => {
    projectRoot = await seedProject(agentUsers(1));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const rowViews = await import("../admin/row-policy-views.js");
    const optionsSpy = vi.spyOn(rowViews, "listRowPolicyFilterOptions").mockResolvedValue({
      snapshot: {
        identity: {
          configVersion: "test",
          policyVersion: "test",
          sourceMapVersion: "test",
          capabilityDigest: "test"
        },
        state: "ok",
        problem: null,
        failures: []
      },
      state: "ok",
      status: "ok",
      connections: ["mysql-aliyun"],
      schemaOptions: [{ connectionId: "mysql-aliyun", schema: "dataforai" }],
      failures: []
    } satisfies RowPolicyFilterOptions);
    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/row-policy/views/filter-options").expect(200);
    expect(res.body.data.connections).toContain("mysql-aliyun");
    expect(res.body.data.schemaOptions.length).toBeGreaterThan(0);
    expect(res.body.data.tables).toBeUndefined();
    optionsSpy.mockRestore();
    await app.close();
  });

  it("compresses agent list JSON when Accept-Encoding includes gzip", { timeout: 120_000 }, async () => {
    projectRoot = await seedProject(agentUsers(55));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .get("/api/admin/agents?page=1")
      .set("Accept-Encoding", "gzip")
      .expect(200);
    expect(res.headers["content-encoding"]).toBe("gzip");
    await app.close();
  });
});
