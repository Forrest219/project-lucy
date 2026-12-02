import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../index";
import { validateSource } from "../ktx";

vi.mock("../ktx", () => ({
  validateSource: vi.fn(async () => ({
    ok: true,
    exitCode: 0,
    stdout: "Valid semantic-layer source",
    stderr: "",
    issues: []
  }))
}));

const ktxMcpReload = vi.hoisted(() => ({
  reloadKtxMcpAfterConfigWrite: vi.fn(async (): Promise<{ status: "reloaded" | "started" | "skipped" | "failed"; detail: string }> => ({ status: "reloaded", detail: "ok" }))
}));

vi.mock("../ktx-mcp-reload.js", () => ({
  reloadKtxMcpAfterConfigWrite: ktxMcpReload.reloadKtxMcpAfterConfigWrite,
  reloadKtxMcpExecutionRuntime: ktxMcpReload.reloadKtxMcpAfterConfigWrite
}));

let projectRoot: string;
let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;

const schemaRelPath = "semantic-layer/mysql-aliyun/_schema/dataforai.yaml";
const schemaYaml = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
    columns:
      - name: id
        type: number
        descriptions:
          ai: Machine text.
    descriptions:
      ai: Demo table.
  superstore_people:
    table: dataforai.superstore_people
    columns:
      - name: id
        type: number
    descriptions:
      ai: Demo people table.
`;

function expectNoUnrelatedEnabledTablesDiff(diff: string) {
  expect(diff).not.toMatch(/^[+-]\s+(driver|host|schemas):/m);
  expect(diff).not.toMatch(/^[+-]\s+other-pg:/m);
  expect(diff).not.toMatch(/^[+-]\s+- public\.orders$/m);
}

function changedDiffBodyLines(diff: string): string[] {
  return diff.split("\n").filter((line) => /^[+-](?![+-]{2})/.test(line));
}

async function makeProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-webui-api-save-"));
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(root, schemaRelPath), schemaYaml, "utf8");
  return root;
}

beforeEach(async () => {
  projectRoot = await makeProject();
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  vi.clearAllMocks();
});

afterEach(async () => {
  if (previousRoot === undefined) {
    delete process.env.KTX_PROJECT_ROOT;
  } else {
    process.env.KTX_PROJECT_ROOT = previousRoot;
  }
  await rm(projectRoot, { recursive: true, force: true });
});

describe("source save API", () => {
  it("keeps dryRun as the default and does not write disk files", async () => {
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/sources/mysql-aliyun/dataforai/superstore_orders")
      .send({ patch: { tableDescription: "Human description." } })
      .expect(200);

    expect(response.body.data.diff).toContain("+      human: Human description.");
    // P1-89 D5 — dryRun 显式返回无变更信号。
    expect(response.body.data.noChanges).toBe(false);
    await expect(readFile(path.join(projectRoot, schemaRelPath), "utf8")).resolves.toBe(schemaYaml);
    expect(validateSource).not.toHaveBeenCalled();
    await app.close();
  });

  it("P1-89 SC-07: dryRun reports noChanges true when the patch has no effect", async () => {
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/sources/mysql-aliyun/dataforai/superstore_orders")
      .send({ dryRun: true, patch: {} })
      .expect(200);

    expect(response.body.data.noChanges).toBe(true);
    expect(response.body.data.files).toEqual([]);
    expect(response.body.data.diff).toBe("");
    await app.close();
  });

  it("P1-89 SC-01: returns an honest zero-write response for a no-change save without side effects", async () => {
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/sources/mysql-aliyun/dataforai/superstore_orders")
      .send({ dryRun: false, patch: {} })
      .expect(200);

    expect(response.body.data).toMatchObject({
      written: false,
      noChanges: true,
      writtenFiles: []
    });
    expect(response.body.data.version).toBeUndefined();
    expect(response.body.data.validation).toBeDefined();
    expect(Array.isArray(response.body.data.changedFiles)).toBe(true);
    await expect(readFile(path.join(projectRoot, schemaRelPath), "utf8")).resolves.toBe(schemaYaml);

    // 零写入不得产生版本快照。
    const versions = await request(app.server)
      .get("/api/sources/mysql-aliyun/dataforai/superstore_orders/versions")
      .expect(200);
    expect(versions.body.data.versions).toHaveLength(0);
    await app.close();
  });

  it("P1-89 SC-02: rejects unknown top-level body fields with a 400 and data.nextSteps", async () => {
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/sources/mysql-aliyun/dataforai/superstore_orders")
      .send({ yaml: "table: dataforai.superstore_orders", patch: {} })
      .expect(400);

    expect(response.body.ok).toBe(false);
    expect(response.body.error.code).toBe("INVALID_SOURCE_PATCH_BODY");
    expect(response.body.error.message).toContain("yaml");
    expect(response.body.error.message).toContain("patch.tableDescription");
    expect(Array.isArray(response.body.data.nextSteps)).toBe(true);
    expect(response.body.data.allowedKeys).toEqual([
      "patch",
      "dryRun",
      "restoredFromVersionId",
      "acknowledgeQueryBindRisk"
    ]);
    // dryRun 分支同样校验。
    const dryRunResponse = await request(app.server)
      .put("/api/sources/mysql-aliyun/dataforai/superstore_orders")
      .send({ model: "{}" })
      .expect(400);
    expect(dryRunResponse.body.error.code).toBe("INVALID_SOURCE_PATCH_BODY");
    await app.close();
  });

  it("writes through the save path only when dryRun is explicitly false and validates", async () => {
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/sources/mysql-aliyun/dataforai/superstore_orders")
      .send({
        dryRun: false,
        patch: {
          tableDescription: "Human description.",
          grain: ["id"],
          columns: [{ name: "id", description: "Human id." }]
        }
      })
      .expect(200);

    expect(response.body.data.written).toBe(true);
    expect(response.body.data.noChanges).toBe(false);
    expect(response.body.data.writtenFiles).toContain(schemaRelPath);
    expect(response.body.data.validation.ok).toBe(true);
    expect(response.body.data.version).toMatchObject({
      key: "mysql-aliyun/dataforai/superstore_orders",
      operation: "save"
    });
    expect(validateSource).toHaveBeenCalledWith(projectRoot, "mysql-aliyun", "dataforai", "superstore_orders");
    await expect(readFile(path.join(projectRoot, schemaRelPath), "utf8")).resolves.toContain("human: Human description.");
    await expect(readFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "superstore_orders.yaml"), "utf8")).resolves.toContain("grain:");

    const versionId = response.body.data.version.versionId;
    const listResponse = await request(app.server)
      .get("/api/sources/mysql-aliyun/dataforai/superstore_orders/versions")
      .expect(200);
    expect(listResponse.body.data.versions[0].versionId).toBe(versionId);

    const detailResponse = await request(app.server)
      .get(`/api/sources/mysql-aliyun/dataforai/superstore_orders/versions/${versionId}`)
      .expect(200);
    expect(detailResponse.body.data.rawYaml).toContain("human: Human description.");
    expect(detailResponse.body.data.rawYaml).toContain("grain:");
    expect(detailResponse.body.data.rawYaml).toContain("- id");

    const restoreResponse = await request(app.server)
      .post(`/api/sources/mysql-aliyun/dataforai/superstore_orders/versions/${versionId}/restore`)
      .send({})
      .expect(200);
    expect(restoreResponse.body.data.restoredFromVersionId).toBe(versionId);
    expect(restoreResponse.body.data.rawYaml).toContain("human: Human description.");
    await app.close();
  });

  it("rejects unsafe source path segments with the forbidden-path envelope", async () => {
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/sources/bad..conn/dataforai/superstore_orders")
      .send({ dryRun: false, patch: { tableDescription: "Nope" } })
      .expect(403);

    expect(response.body).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN_PATH" }
    });
    await app.close();
  });

});

describe("connection enabled_tables API", () => {
  async function writeConnectionProject() {
    await writeFile(path.join(projectRoot, "ktx.yaml"), `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
`, "utf8");
  }

  it("keeps dryRun as the default and returns a diff", async () => {
    await writeConnectionProject();
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({ enabledTables: [] })
      .expect(200);

    expect(response.body.ok).toBe(true);
    expect(response.body.data.diff).toContain("-      - dataforai.superstore_orders");
    expect(response.body.data.oldEnabledTables).toEqual(["dataforai.superstore_orders"]);
    expect(response.body.data.newEnabledTables).toEqual([]);
    await expect(readFile(path.join(projectRoot, "ktx.yaml"), "utf8")).resolves.toContain("dataforai.superstore_orders");
    await app.close();
  });

  it("rejects invalid enabled table input", async () => {
    await writeConnectionProject();
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({ dryRun: true, enabledTables: ["../bad"] })
      .expect(400);

    expect(response.body.error.code).toBe("INVALID_ENABLED_TABLE");
    await app.close();
  });

  it("accepts a scanned SQL Server three-part physical table name", async () => {
    await mkdir(path.join(projectRoot, "semantic-layer", "sql_server", "_schema"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "semantic-layer", "sql_server", "_schema", "BIDM.yaml"),
      `tables:
  hs_sy_company_metric:
    table: bidm.dbo.hs_sy_company_metric
    columns:
      - name: id
        type: number
`,
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  sql_server:
    driver: sqlserver
    enabled_tables: []
`,
      "utf8"
    );

    const app = buildServer();
    await app.ready();
    const listed = await request(app.server).get("/api/connections/sql_server/tables").expect(200);
    expect(listed.body.data.tables).toEqual(["BIDM.hs_sy_company_metric"]);
    expect(listed.body.data.physicalNames).toEqual({
      "BIDM.hs_sy_company_metric": "bidm.dbo.hs_sy_company_metric"
    });

    const response = await request(app.server)
      .put("/api/connections/sql_server/enabled-tables")
      .send({ dryRun: true, enabledTables: ["bidm.dbo.hs_sy_company_metric"] })
      .expect(200);

    expect(response.body.data.newEnabledTables).toEqual(["bidm.dbo.hs_sy_company_metric"]);
    expect(response.body.data.warnings).toEqual([]);
    await app.close();
  });

  it("rejects four-part enabled table input", async () => {
    await writeConnectionProject();
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({ dryRun: true, enabledTables: ["server.database.schema.table"] })
      .expect(400);

    expect(response.body.error.code).toBe("INVALID_ENABLED_TABLE");
    await app.close();
  });

  it("normalizes a SQL Server logical name to the Manifest physical name and drops the alias", async () => {
    await mkdir(path.join(projectRoot, "semantic-layer", "sql_server", "_schema"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "semantic-layer", "sql_server", "_schema", "BIDM.yaml"),
      `tables:
  dm_cpu_asset_cost:
    table: dbo.dm_cpu_asset_cost
    columns:
      - name: id
        type: number
`,
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  sql_server:
    driver: sqlserver
    enabled_tables:
      - dbo.dm_cpu_asset_cost
`,
      "utf8"
    );

    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/sql_server/enabled-tables")
      .send({
        dryRun: true,
        enabledTables: ["BIDM.dm_cpu_asset_cost", "DBO.dm_cpu_asset_cost"]
      })
      .expect(200);

    expect(response.body.data.newEnabledTables).toEqual(["dbo.dm_cpu_asset_cost"]);
    expect(response.body.data.warnings).toEqual([]);
    await app.close();
  });

  it("keeps an enabled name that does not map to a Manifest table", async () => {
    await mkdir(path.join(projectRoot, "semantic-layer", "sql_server", "_schema"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "semantic-layer", "sql_server", "_schema", "BIDM.yaml"),
      `tables:
  dm_cpu_asset_cost:
    table: dbo.dm_cpu_asset_cost
    columns:
      - name: id
        type: number
`,
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  sql_server:
    driver: sqlserver
    enabled_tables:
      - dbo.dm_cpu_asset_cost
      - bidm.dbo.dm_cpu_asset_cost
`,
      "utf8"
    );

    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/sql_server/enabled-tables")
      .send({
        dryRun: true,
        enabledTables: ["dbo.dm_cpu_asset_cost", "bidm.dbo.dm_cpu_asset_cost"]
      })
      .expect(200);

    expect(response.body.data.newEnabledTables).toEqual([
      "dbo.dm_cpu_asset_cost",
      "bidm.dbo.dm_cpu_asset_cost"
    ]);
    expect(response.body.data.warnings.map((warning: { table: string }) => warning.table)).toEqual([
      "bidm.dbo.dm_cpu_asset_cost"
    ]);
    await app.close();
  });

  it("rejects tables that are not in scanned schema files", async () => {
    await writeConnectionProject();
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({ dryRun: true, enabledTables: ["dataforai.not_scanned"] })
      .expect(400);

    expect(response.body.error.code).toBe("TABLE_NOT_SCANNED");
    await app.close();
  });

  // Spec 116: grandfather previously-enabled unscanned tables; warn, do not block.
  it("allows retaining previously enabled unscanned tables with warnings when adding scanned tables", async () => {
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - demo_finance.ads_finance_revenue_day
      - meta.field_abbr_dict
`,
      "utf8"
    );
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({
        dryRun: true,
        enabledTables: [
          "demo_finance.ads_finance_revenue_day",
          "meta.field_abbr_dict",
          "dataforai.superstore_orders"
        ]
      })
      .expect(200);

    expect(response.body.data.newEnabledTables).toEqual([
      "demo_finance.ads_finance_revenue_day",
      "meta.field_abbr_dict",
      "dataforai.superstore_orders"
    ]);
    expect(response.body.data.warnings).toEqual([
      {
        code: "ENABLED_TABLE_NOT_SCANNED",
        table: "demo_finance.ads_finance_revenue_day",
        message: "Table 'demo_finance.ads_finance_revenue_day' is enabled but not present in scanned semantic-layer schema"
      },
      {
        code: "ENABLED_TABLE_NOT_SCANNED",
        table: "meta.field_abbr_dict",
        message: "Table 'meta.field_abbr_dict' is enabled but not present in scanned semantic-layer schema"
      }
    ]);
    await app.close();
  });

  it("still rejects newly added unscanned tables even when orphans exist", async () => {
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - demo_finance.ads_finance_revenue_day
`,
      "utf8"
    );
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({
        dryRun: true,
        enabledTables: ["demo_finance.ads_finance_revenue_day", "dataforai.brand_new_unscanned"]
      })
      .expect(400);

    expect(response.body.error.code).toBe("TABLE_NOT_SCANNED");
    await app.close();
  });

  it("allows removing invalid enabled tables without warnings", async () => {
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - demo_finance.ads_finance_revenue_day
      - dataforai.superstore_orders
`,
      "utf8"
    );
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({
        dryRun: true,
        enabledTables: ["dataforai.superstore_orders"]
      })
      .expect(200);

    expect(response.body.data.newEnabledTables).toEqual(["dataforai.superstore_orders"]);
    expect(response.body.data.warnings).toEqual([]);
    await app.close();
  });

  it("writes only when dryRun:false and returns an audit id", async () => {
    await writeConnectionProject();
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({ dryRun: false, enabledTables: [] })
      .expect(200);

    expect(response.body.data.written).toBe(true);
    expect(response.body.data.auditId).toBeTruthy();
    expect(typeof response.body.data.policyVersion).toBe("string");
    expect(typeof response.body.data.runtimeAck).toBe("boolean");
    expect(response.body.data.policyRuntimeAck).toBe(response.body.data.runtimeAck);
    expect(Array.isArray(response.body.data.policyRuntimeIssues)).toBe(true);
    expect(typeof response.body.data.catalogRuntimeAck).toBe("boolean");
    expect(typeof response.body.data.executionRuntimeAck).toBe("boolean");
    expect(["unknown", "ok", "stale", "unavailable", "error"]).toContain(
      response.body.data.executionRuntimeStatus
    );
    if (!response.body.data.executionRuntimeAck) {
      expect(response.body.data.executionDecisionReason).toBeTruthy();
    }
    await expect(readFile(path.join(projectRoot, "ktx.yaml"), "utf8")).resolves.not.toContain("dataforai.superstore_orders");
    await app.close();
  });

  it("recompiles EffectivePolicy after enabled-tables write (Spec 131 P1-1)", async () => {
    await writeConnectionProject();
    await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      `roles: {}
users: []
defaults:
  deny_tools: []
  known_tools: []
  table_touching_tools: []
  sensitive_metadata_tools: []
  sensitive_table_prefixes: []
`,
      "utf8"
    );
    const app = buildServer();
    await app.ready();
    const before = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({ dryRun: false, enabledTables: ["dataforai.superstore_orders"] })
      .expect(200);
    expect(before.body.data.runtimeAck).toBe(true);
    expect(before.body.data.policyRuntimeAck).toBe(true);
    expect(before.body.data.policyVersion).toMatch(/^[a-f0-9]{64}$/);

    const after = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({
        dryRun: false,
        enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
      })
      .expect(200);
    expect(after.body.data.runtimeAck).toBe(true);
    expect(after.body.data.policyRuntimeAck).toBe(true);
    expect(after.body.data.policyVersion).toMatch(/^[a-f0-9]{64}$/);
    expect(after.body.data.policyVersion).not.toBe(before.body.data.policyVersion);
    await app.close();
  });

  // M45: enabled_tables patch must be AST-local so dry-run diff never
  // churns unrelated connections, fields or comments.
  it("emits a minimal diff for adding a single enabled table", async () => {
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `# header comment
connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
  other-pg:
    driver: postgres
    enabled_tables:
      - public.orders
schemas:
  - mysql-aliyun
`,
      "utf8"
    );
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({
        dryRun: true,
        enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
      })
      .expect(200);

    const diff = response.body.data.diff as string;
    // The actual structural change must be a single added enabled_table line.
    expect(diff).toContain("+      - dataforai.superstore_people");
    expectNoUnrelatedEnabledTablesDiff(diff);
    expect(changedDiffBodyLines(diff)).toEqual(["+      - dataforai.superstore_people"]);
    await app.close();
  });

  it("emits a minimal diff for removing a single enabled table", async () => {
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  mysql-aliyun:
    driver: mysql
    host: example.com
    schemas: ['dataforai']
    enabled_tables:
      - dataforai.superstore_orders
      - dataforai.superstore_people
  other-pg:
    driver: postgres
    enabled_tables:
      - public.orders
`,
      "utf8"
    );
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({
        dryRun: true,
        enabledTables: ["dataforai.superstore_orders"]
      })
      .expect(200);

    const diff = response.body.data.diff as string;
    expect(diff).toContain("-      - dataforai.superstore_people");
    expectNoUnrelatedEnabledTablesDiff(diff);
    expect(changedDiffBodyLines(diff)).toEqual(["-      - dataforai.superstore_people"]);
    await app.close();
  });

  it("uses the same patch function for dryRun:true and dryRun:false", async () => {
    await writeConnectionProject();
    const app = buildServer();
    await app.ready();

    const dryRunResponse = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({
        dryRun: true,
        enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
      })
      .expect(200);
    const proposed = dryRunResponse.body.data.proposedYaml as string;

    const writeResponse = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({
        dryRun: false,
        enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_people"]
      })
      .expect(200);
    expect(writeResponse.body.data.written).toBe(true);
    const written = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");

    // dryRun and write should produce the same body (modulo final newline).
    expect(written.replace(/\s+$/g, "")).toBe(proposed.replace(/\s+$/g, ""));
    await app.close();
  });

  it("converts flow-style connection maps before writing enabled_tables", async () => {
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  {
    mysql-aliyun:
      {
        driver: mysql,
        enabled_tables: [],
        schemas: [ dataforai ]
      }
  }
`,
      "utf8"
    );
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({ dryRun: false, enabledTables: ["dataforai.superstore_orders"] })
      .expect(200);

    expect(response.body.data.written).toBe(true);
    const written = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    expect(written).toContain("- dataforai.superstore_orders");
    expect(written).not.toMatch(/connections:\s*\n\s*\{/);
    expect(() => parse(written)).not.toThrow();
    await request(app.server).get("/api/project").expect(200);
    await app.close();
  });

  it("returns 200 written + executionRuntimePending when reload fails (REQ-0162 soft settle)", async () => {
    // REQ-0162 / Spec bulk-table-onboard: after ktx.yaml is on disk, settle failure
    // must NOT become a request-level 503. The write stays written:true and the
    // client sees executionRuntimePending:true instead of a fake rollback.
    await writeConnectionProject();
    ktxMcpReload.reloadKtxMcpAfterConfigWrite.mockResolvedValueOnce({ status: "failed", detail: "simulated reload failure" });
    const app = buildServer();
    await app.ready();
    const response = await request(app.server)
      .put("/api/connections/mysql-aliyun/enabled-tables")
      .send({ dryRun: false, enabledTables: ["dataforai.superstore_orders"] })
      .expect(200);

    expect(response.body.ok).toBe(true);
    expect(response.body.data.written).toBe(true);
    expect(response.body.data.executionRuntimePending).toBe(true);
    expect(response.body.data.executionRuntimeAck).toBe(false);
    const written = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    expect(written).toContain("- dataforai.superstore_orders");
    await app.close();
  });
});
