/**
 * REQ-0130 — 行权限配置任务向导 API（SC-04–SC-11、SC-13–SC-18）.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";
import {
  allocateSetupWizardRoleId,
  sanitizeSetupWizardRoleId,
  SETUP_WIZARD_AUDIT_ACTION,
  SETUP_WIZARD_DEFAULT_TOOLS
} from "../admin/row-policy-setup-wizard.js";
import { resetRowPolicyCapabilityCacheForTests } from "../proxy/row-policy-capability.js";
import { resetRowPolicyCatalogCacheForTests } from "../proxy/row-policy.js";

const { recordConfigChange } = vi.hoisted(() => ({
  recordConfigChange: vi.fn(async () => 1)
}));

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange,
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

let denyOwnerForOps = false;
vi.mock("../auth/guard.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../auth/guard.js")>();
  return {
    ...actual,
    requireOwnerForOps: vi.fn(async (request, reply, message) => {
      if (!denyOwnerForOps) {
        return actual.requireOwnerForOps(request, reply, message);
      }
      await reply.status(403).send({
        ok: false,
        error: { code: "OWNER_REQUIRED", message: message ?? "仅所有者可变更影响控制面可达范围的角色" }
      });
      return false;
    })
  };
});

const ACCESS_WITH_AGENT = `roles:
  analyst:
    description: Analyst role
    permission_model_version: 2
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
          row_access: all
      tools:
        - lucy_query
  ops_reader:
    description: Ops touching
    permission_model_version: 2
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
          row_access: all
      tools:
        - lucy_query
      ops:
        - tools:
            - lucy_ops_concept_list
users:
  - id: zhangsan
    name: 张三
    enabled: true
    roles:
      - analyst
    tokens: []
  - id: ops_agent
    name: Ops Agent
    enabled: true
    roles:
      - ops_reader
    tokens: []
  - id: constrained
    name: Constrained
    enabled: true
    roles:
      - analyst
    constraints:
      sources:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
          predicates:
            - field: region
              op: eq
              value: East
    tokens: []
defaults:
  deny_tools:
    - sql_execution
    - sql_dialect_notes
`;

let projectRoot: string;
let prevRoot: string | undefined;
let prevAuth: string | undefined;

async function makeProject(yamlContent = ACCESS_WITH_AGENT) {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-setup-wizard-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), yamlContent, "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
    `tables:
  superstore_orders:
    table: dataforai.superstore_orders
    columns:
      - name: region
      - name: category
`,
    "utf8"
  );
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "dataforai"), { recursive: true });
  await writeFile(
    path.join(root, "semantic-layer", "mysql-aliyun", "dataforai", "superstore_orders.yaml"),
    `columns:
  - name: region
  - name: category
measures:
  - name: order_count
`,
    "utf8"
  );
  return root;
}

async function accessText() {
  return readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
}

const PREDICATES = [{ field: "region", op: "eq", value: "East" }];

function wizardBody(extra: Record<string, unknown> = {}) {
  return {
    agentId: "zhangsan",
    connectionId: "mysql-aliyun",
    schema: "dataforai",
    sourceName: "superstore_orders",
    predicates: PREDICATES,
    ...extra
  };
}

beforeEach(async () => {
  projectRoot = await makeProject();
  prevRoot = process.env.KTX_PROJECT_ROOT;
  prevAuth = process.env.LUCY_WEBUI_AUTH;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_WEBUI_AUTH = "off";
  denyOwnerForOps = false;
  recordConfigChange.mockClear();
  resetRowPolicyCatalogCacheForTests();
  resetRowPolicyCapabilityCacheForTests();
});

afterEach(async () => {
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  if (prevAuth === undefined) delete process.env.LUCY_WEBUI_AUTH;
  else process.env.LUCY_WEBUI_AUTH = prevAuth;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("sanitize / allocate roleId", () => {
  it("SC-15 sanitizes and allocates without colliding", () => {
    const id = sanitizeSetupWizardRoleId("zhangsan", "superstore_orders");
    expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(id.startsWith("rp_")).toBe(true);
    const taken = new Set([id]);
    const allocated = allocateSetupWizardRoleId(undefined, "zhangsan", "superstore_orders", taken);
    expect(allocated.conflict).toBe(true);
    expect(allocated.roleId).not.toBe(id);
    expect(allocated.roleId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });
});

describe("GET /api/admin/row-policy/value-candidates", () => {
  it("SC-08 returns unavailable without blocking (honest empty candidates)", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .get(
        "/api/admin/row-policy/value-candidates?connectionId=mysql-aliyun&schema=dataforai&sourceName=superstore_orders&field=region"
      )
      .expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.unavailable).toBe(true);
    expect(res.body.data.message).toMatch(/手填/);
    await app.close();
  });

  it("SC-17 contract: candidates never become a hard reject surface on missing values", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();
    const dry = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(wizardBody({ dryRun: true, predicates: [{ field: "region", op: "eq", value: "NOT_IN_CANDIDATES" }] }))
      .expect(200);
    expect(dry.body.ok).toBe(true);
    expect(dry.body.data.confirmation).toBeTruthy();
    await app.close();
  });
});

describe("POST /api/admin/row-policy/setup-wizard", () => {
  it("SC-04 dryRun does not create Role or change Agent", async () => {
    const before = await accessText();
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(wizardBody({ dryRun: true }))
      .expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.dryRun).toBe(true);
    expect(res.body.data.confirmation).toBeTruthy();
    expect(res.body.data.toolsDefault).toEqual(expect.arrayContaining(["lucy_query"]));
    expect(res.body.data.toolsDefault).not.toContain("lucy_read_source");
    expect(await accessText()).toBe(before);
    await app.close();
  });

  it("SC-07 default tools include lucy_query and exclude lucy_read_source", async () => {
    expect(SETUP_WIZARD_DEFAULT_TOOLS).toContain("lucy_query");
    expect(SETUP_WIZARD_DEFAULT_TOOLS).not.toContain("lucy_read_source");
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(wizardBody({ dryRun: true }))
      .expect(200);
    expect(res.body.data.role.allow.tools).toEqual([...SETUP_WIZARD_DEFAULT_TOOLS]);
    await app.close();
  });

  it("SC-09 rejects unknown Agent with Chinese reason", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(wizardBody({ dryRun: true, agentId: "ghost" }))
      .expect(400);
    expect(res.body.ok).toBe(false);
    expect(String(res.body.error?.message ?? "")).toMatch(/Agent/);
    await app.close();
  });

  it("SC-13／SC-14 commit gates: missing confirmation → 409; missing replaceRoles → 400; zero write", async () => {
    const before = await accessText();
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();
    const dry = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(wizardBody({ dryRun: true }))
      .expect(200);

    const noConfirm = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(
        wizardBody({
          dryRun: false,
          replaceRoles: true,
          roleId: dry.body.data.roleId
        })
      )
      .expect(409);
    expect(noConfirm.body.error.code).toBe("ROW_POLICY_PREVIEW_REQUIRED");

    const noReplace = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(
        wizardBody({
          dryRun: false,
          rowPolicyConfirmation: dry.body.data.confirmation,
          roleId: dry.body.data.roleId
        })
      )
      .expect(400);
    expect(noReplace.body.error.code).toBe("REPLACE_ROLES_REQUIRED");
    expect(await accessText()).toBe(before);
    await app.close();
  });

  it("SC-05／SC-06／SC-11／SC-18 commit replaces Agent roles with scoped single-table Role", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();
    const dry = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(wizardBody({ dryRun: true }))
      .expect(200);

    const commit = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(
        wizardBody({
          dryRun: false,
          replaceRoles: true,
          roleId: dry.body.data.roleId,
          rowPolicyConfirmation: dry.body.data.confirmation
        })
      )
      .expect(200);

    expect(commit.body.ok).toBe(true);
    expect(commit.body.data.roleId).toBe(dry.body.data.roleId);
    expect(commit.body.data.roleHref).toBe(`/admin/roles/${dry.body.data.roleId}`);
    expect(commit.body.data.deepLinks.role).toContain(`/admin/roles/`);
    expect(commit.body.data.action).toBe(SETUP_WIZARD_AUDIT_ACTION);

    const yaml = await accessText();
    expect(yaml).toContain(`${dry.body.data.roleId}:`);
    expect(yaml).toContain("row_access: scoped");
    expect(yaml).toContain("superstore_orders");
    expect(yaml).toMatch(/roles:\s*\n\s*-\s*[^\n]*rp_/);

    const agents = await request(app.server).get("/api/admin/agents").expect(200);
    const zhangsan = agents.body.data.agents.find((row: { id: string }) => row.id === "zhangsan");
    expect(zhangsan.roles).toEqual([dry.body.data.roleId]);

    expect(recordConfigChange).toHaveBeenCalledWith(
      expect.objectContaining({
        changeType: SETUP_WIZARD_AUDIT_ACTION,
        targetId: dry.body.data.roleId
      })
    );
    await app.close();
  });

  it("SC-15 preferred existing roleId → 409 and no rebind", async () => {
    const before = await accessText();
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();
    const dry = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(wizardBody({ dryRun: true, roleId: "analyst" }))
      .expect(409);
    expect(dry.body.error.code).toBe("ROLE_ID_TAKEN");
    expect(await accessText()).toBe(before);
    await app.close();
  });

  it("SC-10 Role ok + Agent fail → partial, not ok, with compensate", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();
    const dry = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(wizardBody({ dryRun: true }))
      .expect(200);

    const originalInject = app.inject.bind(app);
    let roleCreateDone = false;
    // Fastify inject overloads confuse vitest spy typing; cast keeps runtime behavior.
    vi.spyOn(app, "inject").mockImplementation((async (opts: any) => {
      const options = (typeof opts === "string" ? { url: opts } : opts) as { method?: string; url?: string };
      const url = String(options.url ?? "");
      if (options.method === "POST" && url.startsWith("/api/admin/roles") && !url.includes("preview")) {
        const result = await originalInject(opts);
        roleCreateDone = true;
        return result;
      }
      if (roleCreateDone && options.method === "PATCH" && url.includes("/api/admin/agents/")) {
        return {
          statusCode: 500,
          json: () => ({ ok: false, error: { code: "FORCED_AGENT_FAIL", message: "forced" } })
        };
      }
      return originalInject(opts);
    }) as any);

    const commit = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(
        wizardBody({
          dryRun: false,
          replaceRoles: true,
          roleId: dry.body.data.roleId,
          rowPolicyConfirmation: dry.body.data.confirmation
        })
      );

    expect(commit.status).toBeGreaterThanOrEqual(400);
    expect(commit.body.ok).not.toBe(true);
    expect(commit.body.partial).toBe(true);
    expect(commit.body.error.code).toBe("SETUP_WIZARD_PARTIAL");
    expect(commit.body.error.detail.roleId).toBe(dry.body.data.roleId);
    expect(commit.body.error.detail.failedStep).toBe("agent_roles");
    expect(commit.body.error.detail.compensate).toEqual(
      expect.objectContaining({ deletedRole: expect.any(Boolean) })
    );
    await app.close();
  });

  it("SC-16 non-owner against ops-touching Agent → refuse before write", async () => {
    denyOwnerForOps = true;
    const before = await accessText();
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();
    const dry = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(
        wizardBody({
          dryRun: true,
          agentId: "ops_agent"
        })
      )
      .expect(200);

    const commit = await request(app.server)
      .post("/api/admin/row-policy/setup-wizard")
      .send(
        wizardBody({
          dryRun: false,
          replaceRoles: true,
          agentId: "ops_agent",
          roleId: dry.body.data.roleId,
          rowPolicyConfirmation: dry.body.data.confirmation
        })
      )
      .expect(403);
    expect(commit.body.error.code).toBe("OWNER_REQUIRED");
    expect(await accessText()).toBe(before);
    await app.close();
  });
});
