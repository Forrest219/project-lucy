import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  registerRowPolicyTemplateRoutes,
  rowPolicyTemplateTableKey,
} from "../admin/routes/row-policy.js";
import * as rowPolicyTemplates from "../admin/row-policy-templates.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => ({
    prepare: vi.fn(() => ({ get: vi.fn(() => undefined), all: vi.fn(() => []), run: vi.fn() })),
    exec: vi.fn(),
    pragma: vi.fn(),
  })),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => {}),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn(),
}));

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
`;

const FIN_SCHEMA_YAML = `tables:
  fin_ledger:
    table: fin.fin_ledger
    columns:
      - name: region
      - name: status
`;

const FIN_LEDGER_OVERLAY_YAML = `columns:
  - name: region
  - name: status
measures:
  - name: total_sales
`;

const TEMPLATE_BY_REGION = `  by_region:
    description: 按大区限定行
    predicates:
      - field: region
        op: eq
        value: East
`;

function accessYaml(options: { templates?: string; roles?: string }): string {
  return `${options.templates ? `row_policy_templates:\n${options.templates}` : ""}roles:
${options.roles ?? ""}users:
  - id: agent_a
    name: Agent A
    roles: [east_role]
    enabled: true
    tokens: []
defaults:
  deny_tools: []
`;
}

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeProject(accessYamlText: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-p1-row-policy-templates-batch-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), accessYamlText, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), FIN_SCHEMA_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "fin_ledger.yaml"), FIN_LEDGER_OVERLAY_YAML, "utf8");
  return root;
}

function buildApp() {
  const app = Fastify();
  app.addHook("onRequest", async (request) => {
    request.lucyAdmin = {
      session: null,
      admin: {
        id: "admin_a",
        account_uid: "uid_admin_a",
        display_name: "Admin A",
        role: "owner",
        enabled: true,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      stateUnavailable: false,
      authMode: "required",
    };
  });
  return app;
}

beforeEach(() => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("POST /api/admin/row-policy/templates/batch (REQ-0131)", () => {
  const table = { connectionId: "warehouse", schema: "fin", sourceName: "fin_ledger" };
  const tableKey = rowPolicyTemplateTableKey(table);

  it("rejects more than 600 tables with a stable 4xx", async () => {
    projectRoot = await makeProject(accessYaml({ templates: TEMPLATE_BY_REGION }));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildApp();
    registerRowPolicyTemplateRoutes(app);
    await app.ready();

    const tables = Array.from({ length: 601 }, (_, index) => ({
      connectionId: "warehouse",
      schema: "fin",
      sourceName: `table_${index}`,
    }));
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates/batch",
      payload: { tables },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("ROW_POLICY_TEMPLATES_BATCH_LIMIT");
    await app.close();
  });

  it("batch item matches single-table GET for bindable catalog", async () => {
    projectRoot = await makeProject(accessYaml({ templates: TEMPLATE_BY_REGION }));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildApp();
    registerRowPolicyTemplateRoutes(app);
    await app.ready();

    const getRes = await app.inject({
      method: "GET",
      url: `/api/admin/row-policy/templates?connectionId=${table.connectionId}&schema=${table.schema}&sourceName=${table.sourceName}`,
    });
    const batchRes = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates/batch",
      payload: { tables: [table] },
    });
    expect(batchRes.statusCode).toBe(200);
    const batchBody = batchRes.json();
    expect(batchBody.data.items[tableKey].status).toBe("ok");
    expect(batchBody.data.items[tableKey].summary).toEqual(getRes.json().data);
    await app.close();
  });

  it("reports no_template when the catalog is empty", async () => {
    projectRoot = await makeProject(accessYaml({}));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildApp();
    registerRowPolicyTemplateRoutes(app);
    await app.ready();

    const res = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates/batch",
      payload: { tables: [table] },
    });
    expect(res.json().data.items[tableKey].status).toBe("no_template");
    await app.close();
  });

  it("onlyWithTemplates omits no_template keys and increments missingCount", async () => {
    projectRoot = await makeProject(accessYaml({}));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const app = buildApp();
    registerRowPolicyTemplateRoutes(app);
    await app.ready();

    const res = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates/batch",
      payload: { tables: [table], onlyWithTemplates: true },
    });
    const body = res.json().data;
    expect(body.items[tableKey]).toBeUndefined();
    expect(body.missingCount).toBe(1);
    await app.close();
  });

  it("returns per-key error instead of masking as no_template", async () => {
    projectRoot = await makeProject(accessYaml({ templates: TEMPLATE_BY_REGION }));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    vi.spyOn(rowPolicyTemplates, "rowPolicyTemplateUsabilityForTable").mockRejectedValueOnce(
      new Error("catalog read failed")
    );

    const app = buildApp();
    registerRowPolicyTemplateRoutes(app);
    await app.ready();

    const res = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates/batch",
      payload: { tables: [table] },
    });
    const item = res.json().data.items[tableKey];
    expect(item.status).toBe("error");
    expect(item.error?.code).toBe("ROW_POLICY_TEMPLATE_BATCH_ITEM_FAILED");
    expect(item.error?.message).toContain("catalog read failed");
    await app.close();
  });
});