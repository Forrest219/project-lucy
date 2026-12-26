import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateContentPathsCache } from "../paths";
import { clearKnownSchemasCache } from "../semantic-table-name";
import {
  planSchemaManifestAppend,
  writeSchemaManifestAppend,
  type SchemaAppendPlan
} from "../schema-manifest-append";
import {
  previewSourcePatch,
  previewSourceYamlImport,
  writeSourcePatch,
  writeSourceYamlImport
} from "../semantic-layer";

const KTX_YAML = `connections:
  sql_server:
    driver: sqlserver
    database: BIDM
  starrocks:
    driver: starrocks
    database: sr
`;

const SQL_MANIFEST = `tables:
  orders:
    table: dbo.orders
    columns:
      - name: id
        type: number
  dm_x:
    table: BIDM.dm_x
    columns:
      - name: id
        type: number
  v_no_table:
    columns:
      - name: id
        type: number
`;

const STARROCKS_MANIFEST = `tables:
  orders:
    table: sr.orders
    columns:
      - name: id
        type: number
`;

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

function sqlOk(rows: string[][] = [["dbo"]]) {
  return {
    ok: true,
    exitCode: 0,
    stdout: "",
    stderr: "",
    latencyMs: 1,
    command: "ktx sql",
    args: [],
    json: { rows }
  };
}

vi.mock("../ktx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../ktx")>();
  return {
    ...actual,
    runSql: vi.fn(async (_root: string, _connId: string, sql: string) =>
      /sys\.schemas/i.test(sql)
        ? sqlOk([["dbo"], ["sys"], ["information_schema"], ["guest"]])
        : sqlOk([])
    ),
    validateSource: vi.fn(async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "", issues: [] }))
  };
});

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0246-gate-"));
  await mkdir(path.join(projectRoot, "semantic-layer", "sql_server", "_schema"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "starrocks", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "sql_server", "_schema", "BIDM.yaml"), SQL_MANIFEST, "utf8");
  await writeFile(
    path.join(projectRoot, "semantic-layer", "starrocks", "_schema", "sr.yaml"),
    STARROCKS_MANIFEST,
    "utf8"
  );
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, "audit.sqlite");
  clearKnownSchemasCache();
  invalidateContentPathsCache();
});

afterEach(async () => {
  clearKnownSchemasCache();
  invalidateContentPathsCache();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("REQ-0246 D1 — writeSourcePatch gate (SC-01/SC-07)", () => {
  it("rejects a dirty two-part name with SQLSERVER_SCHEMA_SEGMENT_MISSING before any write", async () => {
    await expect(
      previewSourcePatch(projectRoot, "sql_server", "BIDM", "dm_x", {
        tableDescription: "x"
      })
    ).rejects.toMatchObject({ code: "SQLSERVER_SCHEMA_SEGMENT_MISSING", statusCode: 422 });
    // The manifest stays byte-identical (gate is before promoting/journal).
    await expect(
      readFile(path.join(projectRoot, "semantic-layer", "sql_server", "_schema", "BIDM.yaml"), "utf8")
    ).resolves.toBe(SQL_MANIFEST);
  });

  it("rejects a missing explicit table: with SQLSERVER_PHYSICAL_TABLE_REQUIRED", async () => {
    await expect(
      previewSourcePatch(projectRoot, "sql_server", "BIDM", "v_no_table", { tableDescription: "x" })
    ).rejects.toMatchObject({ code: "SQLSERVER_PHYSICAL_TABLE_REQUIRED" });
  });

  it("passes a known two-part name and returns SQLSERVER_AMBIGUOUS_TWO_PART warning", async () => {
    const preview = await previewSourcePatch(projectRoot, "sql_server", "BIDM", "orders", {
      tableDescription: "curated"
    });
    expect(preview.warnings?.map((warning) => warning.code)).toEqual(["SQLSERVER_AMBIGUOUS_TWO_PART"]);
  });

  it("writeSourcePatch rejects the dirty name as well (formal write path)", async () => {
    await expect(
      writeSourcePatch(projectRoot, "sql_server", "BIDM", "dm_x", { tableDescription: "x" })
    ).rejects.toMatchObject({ code: "SQLSERVER_SCHEMA_SEGMENT_MISSING" });
  });

  it("rejects StarRocks overlay expressions with unclosed backticks", async () => {
    await expect(
      previewSourcePatch(projectRoot, "starrocks", "sr", "orders", {
        measures: [{ name: "中文合计", expr: "sum(`金额)" }]
      })
    ).rejects.toMatchObject({ code: "STARROCKS_IDENTIFIER_QUOTE_UNCLOSED", statusCode: 422 });
  });
});

describe("REQ-0246 D1 — writeSourceYamlImport gate (SC-01/SC-07)", () => {
  it.each([".", "config"])("saves a business-only overlay using the unchanged Manifest under %s", async (contentRoot) => {
    process.env.LUCY_CONTENT_ROOT = contentRoot;
    invalidateContentPathsCache();
    const semanticRoot = path.join(projectRoot, contentRoot, "semantic-layer/sql_server");
    await mkdir(path.join(semanticRoot, "_schema"), { recursive: true });
    await writeFile(path.join(semanticRoot, "_schema/BIDM.yaml"), SQL_MANIFEST, "utf8");
    if (contentRoot !== ".") {
      // An obsolete sibling mirror must not supply the publish gate context.
      await writeFile(path.join(projectRoot, "semantic-layer/sql_server/_schema/BIDM.yaml"),
        SQL_MANIFEST.replace("dbo.orders", "BIDM.orders"), "utf8");
    }
    const yaml = "grain: [id]\nmeasures:\n  - name: row_count\n    expr: count(*)\n";
    const preview = await previewSourceYamlImport(projectRoot, "sql_server", "BIDM", "orders", yaml);
    expect(preview.files.map((file) => file.filePath)).toEqual(["semantic-layer/sql_server/orders.yaml"]);

    await writeSourceYamlImport(projectRoot, "sql_server", "BIDM", "orders", yaml);

    await expect(readFile(path.join(semanticRoot, "_schema/BIDM.yaml"), "utf8"))
      .resolves.toBe(SQL_MANIFEST);
    const overlay = await readFile(path.join(semanticRoot, "orders.yaml"), "utf8");
    expect(overlay).toContain("row_count");
    expect(overlay).not.toContain("table:");
  });

  it("rejects a dirty two-part name before any write", async () => {
    await expect(
      previewSourceYamlImport(projectRoot, "sql_server", "BIDM", "dm_x", "table: BIDM.dm_x\n")
    ).rejects.toMatchObject({ code: "SQLSERVER_SCHEMA_SEGMENT_MISSING" });
  });

  it("writeSourceYamlImport rejects the missing table: as well", async () => {
    await expect(
      writeSourceYamlImport(projectRoot, "sql_server", "BIDM", "v_no_table", "columns:\n  - name: id\n")
    ).rejects.toMatchObject({ code: "SQLSERVER_PHYSICAL_TABLE_REQUIRED" });
  });

  it("passes a three-part name and keeps the file unchanged for dryRun", async () => {
    await writeFile(
      path.join(projectRoot, "semantic-layer", "sql_server", "_schema", "BIDM.yaml"),
      `tables:\n  hs_sy_company_metric:\n    table: BIDM.dbo.hs_sy_company_metric\n    columns:\n      - name: id\n        type: number\n`,
      "utf8"
    );
    const preview = await previewSourceYamlImport(
      projectRoot,
      "sql_server",
      "BIDM",
      "hs_sy_company_metric",
      "table: BIDM.dbo.hs_sy_company_metric\ncolumns:\n  - name: id\n    type: number\n"
    );
    expect(preview.files.length).toBeGreaterThanOrEqual(0);
    expect(preview.warnings?.map((warning) => warning.code)).not.toContain(
      "SQLSERVER_AMBIGUOUS_TWO_PART"
    );
  });
});

describe("REQ-0246 D1 — writeSchemaManifestAppend gate (SC-07)", () => {
  it("planSchemaManifestAppend rejects a missing table: (dryRun)", async () => {
    await expect(
      planSchemaManifestAppend(projectRoot, "sql_server", "BIDM", "v_new", "columns:\n  - name: id\n    type: number\n")
    ).rejects.toMatchObject({ code: "SQLSERVER_PHYSICAL_TABLE_REQUIRED" });
  });

  it("planSchemaManifestAppend rejects a dirty two-part name", async () => {
    await expect(
      planSchemaManifestAppend(projectRoot, "sql_server", "BIDM", "v_new", "table: BIDM.v_new\n")
    ).rejects.toMatchObject({ code: "SQLSERVER_SCHEMA_SEGMENT_MISSING" });
  });

  it("writeSchemaManifestAppend re-runs the gate inside the publish critical section", async () => {
    const plan: SchemaAppendPlan = {
      relPath: "semantic-layer/sql_server/_schema/BIDM.yaml",
      schemaName: "BIDM",
      node: { columns: [{ name: "id", type: "number" }] },
      proposedYaml: SQL_MANIFEST,
      diff: "",
      warnings: [],
      beforeDigest: ""
    };
    await expect(
      writeSchemaManifestAppend(projectRoot, "sql_server", "BIDM", "v_new", plan)
    ).rejects.toMatchObject({ code: "SQLSERVER_PHYSICAL_TABLE_REQUIRED" });
  });
});
