import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  registerRowPolicyTemplateRoutes,
  rowPolicyTemplateTableKey,
} from "../admin/routes/row-policy.js";
import * as acl from "../proxy/acl.js";
import * as rowPolicyCatalog from "../proxy/row-policy-catalog.js";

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
    // REQ-0172 SC-05 — the per-table failure seam is the field-catalog load
    // itself: the request shares one load per canonical source, so the loader
    // is where a broken read is observed. The response contract is unchanged:
    // the failed key reports `error`, never a disguised `no_template`.
    vi.spyOn(rowPolicyCatalog, "loadSourceFieldCatalogWithProvenance").mockRejectedValueOnce(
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

/**
 * REQ-0172 SC-05 — 批量端点的请求级基座与每规范来源目录共享。
 *
 * 修复前：每个请求表都重跑一次 `listRowPolicyTables`（读 access.yaml + 全角色
 * 编译），可用性判断逐「表 × 模板」重复加载字段目录。修复后：整个请求一次
 * 基座构建、每个规范来源至多一次目录读取；本用例用实际调用计数钉住——
 * 角色全部为 `row_access: all`（编译不加载目录），目录计数全部来自视图侧。
 */
describe("REQ-0172 SC-05 — 批量端点一次基座 + 每规范来源一次目录", () => {
  const TABLE_LEDGER = { connectionId: "warehouse", schema: "fin", sourceName: "fin_ledger" };
  const TABLE_BUDGET = { connectionId: "warehouse", schema: "fin", sourceName: "fin_budget" };

  const ALL_GRANT_ROLES = `  east_role:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          row_access: all
      tools:
        - lucy_query
  west_role:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          row_access: all
      tools:
        - lucy_query
`;

  const TWO_TEMPLATES = `${TEMPLATE_BY_REGION}  by_status:
    description: 按状态限定行
    predicates:
      - field: status
        op: eq
        value: SETTLED
`;

  const TWO_TABLE_SCHEMA_YAML = `tables:
  fin_ledger:
    table: fin.fin_ledger
    columns:
      - name: region
      - name: status
  fin_budget:
    table: fin.fin_budget
    columns:
      - name: region
      - name: status
`;

  it("builds the view base once and loads each canonical source catalog once", async () => {
    projectRoot = await makeProject(accessYaml({ templates: TWO_TEMPLATES, roles: `${ALL_GRANT_ROLES}\n` }));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    await writeFile(path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"), TWO_TABLE_SCHEMA_YAML, "utf8");
    await writeFile(path.join(projectRoot, "semantic-layer", "warehouse", "fin_budget.yaml"), FIN_LEDGER_OVERLAY_YAML, "utf8");
    const compileSpy = vi.spyOn(acl, "compileRoleForAdmin");
    const catalogSpy = vi.spyOn(rowPolicyCatalog, "loadSourceFieldCatalogWithProvenance");

    const app = buildApp();
    registerRowPolicyTemplateRoutes(app);
    await app.ready();

    const res = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates/batch",
      payload: { tables: [TABLE_LEDGER, TABLE_BUDGET] },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json().data;

    // 实际计数：2 个角色在整个请求中各编译一次（修复前为 2 × 2 次——每表各一遍）；
    // 2 个规范来源各读取一次目录（修复前为 2 表 × 2 模板 = 4 次）。
    expect(compileSpy).toHaveBeenCalledTimes(2);
    expect(catalogSpy).toHaveBeenCalledTimes(2);

    // 输出等价：两个键都在、双双 ok、逐键投影与全量 GET 的判定一致。
    expect(body.missingCount).toBe(0);
    for (const table of [TABLE_LEDGER, TABLE_BUDGET]) {
      const item = body.items[rowPolicyTemplateTableKey(table)];
      expect(item?.status).toBe("ok");
      expect(item?.summary.templates.map((template: { name: string }) => template.name)).toEqual([
        "by_region",
        "by_status",
      ]);
      for (const template of item?.summary.templates ?? []) {
        expect(template.usabilityByTable).toEqual([
          {
            connectionId: table.connectionId,
            schema: table.schema,
            sourceName: table.sourceName,
            usability: { status: "bindable" },
          },
        ]);
      }
    }
    await app.close();
  });

  it("onlyWithTemplates survives the shared-context projection", async () => {
    projectRoot = await makeProject(accessYaml({ roles: `${ALL_GRANT_ROLES}\n` }));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const compileSpy = vi.spyOn(acl, "compileRoleForAdmin");

    const app = buildApp();
    registerRowPolicyTemplateRoutes(app);
    await app.ready();

    const res = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates/batch",
      payload: { tables: [TABLE_LEDGER, TABLE_BUDGET], onlyWithTemplates: true },
    });
    const body = res.json().data;
    // 无模板：两键均被折叠进 missingCount；基座仍只构建一次（2 角色各编译一次）。
    expect(body.items).toEqual({});
    expect(body.missingCount).toBe(2);
    expect(compileSpy).toHaveBeenCalledTimes(2);
    await app.close();
  });
});

describe("REQ-0177 S3 B5 — row-policy template writes require owner", () => {
  function buildOperatorApp() {
    const app = Fastify();
    app.addHook("onRequest", async (request) => {
      request.lucyAdmin = {
        session: null,
        admin: {
          id: "op_a",
          account_uid: "uid_op_a",
          display_name: "Op A",
          role: "operator",
          enabled: true,
          created_at: "2026-01-01T00:00:00.000Z"
        },
        stateUnavailable: false,
        authMode: "required"
      };
    });
    registerRowPolicyTemplateRoutes(app);
    return app;
  }

  it("rejects Ops create/patch/delete with 403 OWNER_REQUIRED and zero writes; owner still previews", async () => {
    projectRoot = await makeProject(accessYaml({ templates: TEMPLATE_BY_REGION }));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const accessPath = path.join(projectRoot, "webui", "config", "access.yaml");
    const before = await readFile(accessPath, "utf8");

    const opApp = buildOperatorApp();
    await opApp.ready();
    const create = await opApp.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates",
      payload: { name: "by_status", predicates: [{ field: "status", op: "eq", value: "SETTLED" }] }
    });
    expect(create.statusCode).toBe(403);
    expect(create.json().error.code).toBe("OWNER_REQUIRED");

    const patch = await opApp.inject({
      method: "PATCH",
      url: "/api/admin/row-policy/templates/by_region",
      payload: { description: "changed" }
    });
    expect(patch.statusCode).toBe(403);
    expect(patch.json().error.code).toBe("OWNER_REQUIRED");

    const del = await opApp.inject({
      method: "DELETE",
      url: "/api/admin/row-policy/templates/by_region"
    });
    expect(del.statusCode).toBe(403);
    expect(del.json().error.code).toBe("OWNER_REQUIRED");
    expect(await readFile(accessPath, "utf8")).toBe(before);
    await opApp.close();

    // 对照：Owner 仍可预览模板写入（open/owner 主路径不被误杀）。
    const ownerApp = buildApp();
    registerRowPolicyTemplateRoutes(ownerApp);
    await ownerApp.ready();
    const ownerPreview = await ownerApp.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates",
      payload: {
        dryRun: true,
        name: "by_status",
        predicates: [{ field: "status", op: "eq", value: "SETTLED" }]
      }
    });
    expect(ownerPreview.statusCode).toBe(200);
    expect(ownerPreview.json().data.dryRun).toBe(true);
    await ownerApp.close();
  });
});
