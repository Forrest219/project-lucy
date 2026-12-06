import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ClickhouseReadonlyRequiredError,
  DuckdbPathForbiddenError,
  DuckdbReadonlyRequiredError,
  resolveSafeDuckdbPath
} from "../sqlite-path-guard";
import {
  createConnection,
  ConnectionEndpointUnsupportedDriverError,
  probeConnection,
  updateConnectionEndpoint,
  updateSqliteConnectionPath
} from "../project";
import { listLiveSchemas, resolveWireProtocol } from "../live-catalog";
import {
  clearLiveTablesCache,
  createSqlLiveTableProvider,
  readLiveTables,
  supportsTableList
} from "../live-tables";
import {
  buildMinimalSchemaManifest,
  mapColumnType,
  previewSchemaStructure,
  sqlStringLiteral
} from "../schema-structure";
import { patchRemoveSchemaYaml, validateEnabledTables } from "../enabled-tables";
import {
  resolveSchemaManifestCatalogCapability
} from "../proxy/row-policy-capability";
import { authorizeAndRewrite, resetEffectivePolicyForTests } from "../proxy/acl";
import { invalidateContentPathsCache } from "../paths";
import type { ConnectionInfo } from "../model";
import type { ConnectionTestResult } from "../ktx";

let projectRoot: string;
let prevProjectRoot: string | undefined;
let prevContentRoot: string | undefined;

function sqlOk(rows: Array<Array<string | number>>) {
  return {
    ok: true as const,
    exitCode: 0,
    stdout: "",
    stderr: "",
    latencyMs: 1,
    command: "ktx sql",
    args: ["sql"],
    json: { rows },
    rows
  };
}

function okTest(connId: string): ConnectionTestResult {
  return {
    status: "ok",
    latencyMs: 4,
    detail: "ok",
    command: `ktx connection test ${connId}`,
    args: ["connection", "test", connId],
    exitCode: 0,
    stdout: "ok",
    stderr: ""
  };
}

function clickhouseConn(overrides: Partial<ConnectionInfo> = {}): ConnectionInfo {
  return {
    id: "ch-analytics",
    driver: "clickhouse",
    engine: "clickhouse",
    wireProtocol: "clickhouse",
    host: "clickhouse-db",
    port: "8123",
    database: "ch_demo",
    readOnlyExpected: true,
    schemas: ["ch_demo"],
    enabledTables: [],
    ...overrides
  };
}

function duckdbConn(database = "data/analytics.duckdb", overrides: Partial<ConnectionInfo> = {}): ConnectionInfo {
  return {
    id: "local-duckdb",
    driver: "duckdb",
    engine: "duckdb",
    wireProtocol: "duckdb",
    database,
    readOnlyExpected: true,
    schemas: ["main"],
    enabledTables: [],
    ...overrides
  };
}

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-analytical-loop-"));
  await mkdir(path.join(projectRoot, "data"), { recursive: true });
  await mkdir(path.join(projectRoot, "db"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\nsetup: {}\n", "utf8");
  prevProjectRoot = process.env.KTX_PROJECT_ROOT;
  prevContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  invalidateContentPathsCache();
  clearLiveTablesCache();
  resetEffectivePolicyForTests();
});

afterEach(async () => {
  if (prevProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevProjectRoot;
  if (prevContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = prevContentRoot;
  invalidateContentPathsCache();
  clearLiveTablesCache();
  resetEffectivePolicyForTests();
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0115 D3 DuckDB path sandbox", () => {
  it("accepts legal .duckdb/.db paths in default dirs and custom LUCY_DUCKDB_ALLOWED_DIRS", async () => {
    const filePath = path.join(projectRoot, "data", "analytics.duckdb");
    await writeFile(filePath, "duckdb-stub", "utf8");
    const resolved = await resolveSafeDuckdbPath(projectRoot, "data/analytics.duckdb");
    expect(resolved.persistedPath).toBe("data/analytics.duckdb");
    expect(resolved.probeAbsolutePath).toBe(await realpath(filePath));

    await mkdir(path.join(projectRoot, "warehouse"), { recursive: true });
    const customPath = path.join(projectRoot, "warehouse", "mart.db");
    await writeFile(customPath, "duckdb-stub", "utf8");
    const custom = await resolveSafeDuckdbPath(projectRoot, "warehouse/mart.db", {
      ...process.env,
      LUCY_DUCKDB_ALLOWED_DIRS: "warehouse"
    });
    expect(custom.persistedPath).toBe("warehouse/mart.db");
    expect(custom.probeAbsolutePath).toBe(await realpath(customPath));
  });

  it("rejects traversal, non-duckdb extensions, URIs, protected dirs, NUL bytes, and symlink escapes", async () => {
    for (const bad of [
      "../outside.duckdb",
      "data/app.sqlite",
      "data/app.yaml",
      "file:///etc/hosts",
      ".ktx/secrets/a.duckdb",
      ".ktx-ui/audit.duckdb",
      "webui/config/a.duckdb",
      "data/evil\0.duckdb",
      "/etc/passwd"
    ]) {
      await expect(resolveSafeDuckdbPath(projectRoot, bad))
        .rejects.toBeInstanceOf(DuckdbPathForbiddenError);
    }

    const escape = path.join(projectRoot, "data", "escape.duckdb");
    await symlink("/etc/hosts", escape);
    await expect(resolveSafeDuckdbPath(projectRoot, "data/escape.duckdb"))
      .rejects.toBeInstanceOf(DuckdbPathForbiddenError);

    const dangling = path.join(projectRoot, "data", "dangling.duckdb");
    await symlink("/etc/does-not-exist.duckdb", dangling);
    await expect(resolveSafeDuckdbPath(projectRoot, "data/dangling.duckdb"))
      .rejects.toBeInstanceOf(DuckdbPathForbiddenError);

    const filePath = path.join(projectRoot, "data", "audit-dup.duckdb");
    await writeFile(filePath, "stub", "utf8");
    await expect(
      resolveSafeDuckdbPath(projectRoot, "data/audit-dup.duckdb", {
        ...process.env,
        LUCY_AUDIT_DB: filePath
      })
    ).rejects.toBeInstanceOf(DuckdbPathForbiddenError);
  });
});

describe("REQ-0115 D1/D2/D3 create, probe, and edit enforcement", () => {
  it("enforces readonly: true for clickhouse and duckdb on create and probe", async () => {
    const duckFile = path.join(projectRoot, "data", "analytics.duckdb");
    await writeFile(duckFile, "stub", "utf8");

    await expect(
      createConnection(
        projectRoot,
        {
          id: "ch-bad",
          driver: "clickhouse",
          host: "clickhouse-db",
          port: 8123,
          database: "ch_demo",
          username: "lucy_ro",
          password: "secret",
          readonly: false
        },
        true
      )
    ).rejects.toBeInstanceOf(ClickhouseReadonlyRequiredError);

    await expect(
      probeConnection(
        {
          driver: "clickhouse",
          host: "clickhouse-db",
          port: 8123,
          database: "ch_demo",
          username: "lucy_ro",
          password: "secret",
          readonly: false
        },
        { projectRoot }
      )
    ).rejects.toBeInstanceOf(ClickhouseReadonlyRequiredError);

    await expect(
      createConnection(
        projectRoot,
        {
          id: "duck-bad",
          driver: "duckdb",
          database: "data/analytics.duckdb",
          readonly: false
        },
        true
      )
    ).rejects.toBeInstanceOf(DuckdbReadonlyRequiredError);

    await expect(
      probeConnection(
        { driver: "duckdb", database: "data/analytics.duckdb", readonly: false },
        { projectRoot }
      )
    ).rejects.toBeInstanceOf(DuckdbReadonlyRequiredError);

    const chCreated = await createConnection(
      projectRoot,
      {
        id: "ch-analytics",
        driver: "clickhouse",
        host: "clickhouse-db",
        port: 8123,
        database: "ch_demo",
        username: "lucy_ro",
        password: "secret",
        schemas: ["ch_demo"],
        ssl: true
      },
      false,
      { testConnectionFn: async (_root, id) => okTest(id) }
    );
    expect(chCreated.written).toBe(true);

    const duckCreated = await createConnection(
      projectRoot,
      {
        id: "local-duckdb",
        driver: "duckdb",
        database: "data/analytics.duckdb",
        schemas: ["main"]
      },
      false,
      { testConnectionFn: async (_root, id) => okTest(id) }
    );
    expect(duckCreated.written).toBe(true);

    const yamlText = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    const parsed = parse(yamlText) as { connections: Record<string, Record<string, unknown>> };
    expect(parsed.connections["ch-analytics"]).toMatchObject({
      driver: "clickhouse",
      host: "clickhouse-db",
      port: 8123,
      database: "ch_demo",
      username: "lucy_ro",
      ssl: true,
      readonly: true,
      schemas: ["ch_demo"]
    });
    expect(parsed.connections["local-duckdb"]).toMatchObject({
      driver: "duckdb",
      path: "data/analytics.duckdb",
      readonly: true,
      schemas: ["main"]
    });
  });

  it("supports ClickHouse endpoint edit (enforced readonly) and DuckDB path edit", async () => {
    const fileA = path.join(projectRoot, "data", "a.duckdb");
    const fileB = path.join(projectRoot, "data", "b.duckdb");
    await writeFile(fileA, "a", "utf8");
    await writeFile(fileB, "b", "utf8");

    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  ch-analytics:
    driver: clickhouse
    host: ch-1
    port: 8123
    database: ch_demo
    username: lucy_ro
    password: secret
    readonly: true
    schemas:
      - ch_demo
  local-duckdb:
    driver: duckdb
    path: data/a.duckdb
    readonly: true
    schemas:
      - main
`,
      "utf8"
    );

    await expect(
      updateConnectionEndpoint(
        projectRoot,
        "ch-analytics",
        { host: "ch-2", port: 8443, username: "lucy_ro", readonly: false },
        false
      )
    ).rejects.toBeInstanceOf(ClickhouseReadonlyRequiredError);

    const chEdited = await updateConnectionEndpoint(
      projectRoot,
      "ch-analytics",
      { host: "ch-2", port: 8443, username: "lucy_ro", ssl: true },
      false,
      {
        recordConfigChange: async () => 1,
        testConnectionFn: async (_root, id) => okTest(id),
        presenceCheckFn: async () => ({ status: "ok", missingEnabledTables: [] })
      }
    );
    expect(chEdited.written).toBe(true);
    const chYaml = parse(await readFile(path.join(projectRoot, "ktx.yaml"), "utf8")) as {
      connections: Record<string, Record<string, unknown>>;
    };
    expect(chYaml.connections["ch-analytics"]).toMatchObject({
      host: "ch-2",
      port: 8443,
      ssl: true,
      readonly: true
    });

    await expect(
      updateConnectionEndpoint(
        projectRoot,
        "local-duckdb",
        { host: "ignored", port: 1234, username: "u" },
        true
      )
    ).rejects.toBeInstanceOf(ConnectionEndpointUnsupportedDriverError);

    await expect(
      updateSqliteConnectionPath(
        projectRoot,
        "local-duckdb",
        { path: "data/b.duckdb", readonly: false },
        false
      )
    ).rejects.toBeInstanceOf(DuckdbReadonlyRequiredError);

    const duckEdited = await updateSqliteConnectionPath(
      projectRoot,
      "local-duckdb",
      { path: "data/b.duckdb" },
      false,
      {
        recordConfigChange: async () => 2,
        testConnectionFn: async (_root, id) => okTest(id),
        presenceCheckFn: async () => ({ status: "ok", missingEnabledTables: [] }),
        probeConnectionFn: async () => ({ status: "ok", latencyMs: 1, message: "连接成功" })
      }
    );
    expect(duckEdited.written).toBe(true);
    const duckYaml = parse(await readFile(path.join(projectRoot, "ktx.yaml"), "utf8")) as {
      connections: Record<string, Record<string, unknown>>;
    };
    expect(duckYaml.connections["local-duckdb"].path).toBe("data/b.duckdb");
  });
});

describe("REQ-0115 D4 live discovery, D5 schema-structure + bare names, and row-policy capability", () => {
  it("resolves protocols, blocks system schemas, distinguishes empty vs missing schema, and reads tables", async () => {
    expect(resolveWireProtocol(clickhouseConn())).toBe("clickhouse");
    expect(resolveWireProtocol(duckdbConn())).toBe("duckdb");
    expect(supportsTableList("clickhouse")).toBe(true);
    expect(supportsTableList("duckdb")).toBe(true);

    const chSchemas = await listLiveSchemas(projectRoot, "ch-analytics", {}, {
      readConnectionsImpl: async () => [clickhouseConn()],
      runSqlImpl: async () =>
        sqlOk([
          ["system", 99],
          ["ch_demo", 2],
          ["empty_stage", 0]
        ])
    });
    expect(chSchemas.status).toBe("ok");
    expect(chSchemas.schemas).toEqual([
      { schema: "ch_demo", tableCount: 2 },
      { schema: "empty_stage", tableCount: 0 }
    ]);

    const chSystemBlock = await readLiveTables(projectRoot, "ch-analytics", "system", {}, {
      readConnectionsImpl: async () => [clickhouseConn()],
      provider: createSqlLiveTableProvider({
        readConnectionsImpl: async () => [clickhouseConn()]
      })
    });
    expect(chSystemBlock.status).toBe("error");
    expect(chSystemBlock.reason).toBe("SCHEMA_NOT_FOUND");

    const chMissing = await readLiveTables(projectRoot, "ch-analytics", "no_such_db", {}, {
      readConnectionsImpl: async () => [clickhouseConn()],
      provider: createSqlLiveTableProvider({
        readConnectionsImpl: async () => [clickhouseConn()],
        runSqlImpl: async () => sqlOk([])
      })
    });
    expect(chMissing.status).toBe("error");
    expect(chMissing.reason).toBe("SCHEMA_NOT_FOUND");

    const chEmpty = await readLiveTables(projectRoot, "ch-analytics", "empty_stage", {}, {
      readConnectionsImpl: async () => [clickhouseConn()],
      provider: createSqlLiveTableProvider({
        readConnectionsImpl: async () => [clickhouseConn()],
        runSqlImpl: async (_root, _conn, sql) => sqlOk(sql.includes("system.databases") ? [[1]] : [])
      })
    });
    expect(chEmpty.status).toBe("ok");
    expect(chEmpty.tables).toEqual([]);

    const duckSystemBlock = await readLiveTables(projectRoot, "local-duckdb", "pg_catalog", {}, {
      readConnectionsImpl: async () => [duckdbConn()],
      provider: createSqlLiveTableProvider({
        readConnectionsImpl: async () => [duckdbConn()]
      })
    });
    expect(duckSystemBlock.status).toBe("error");
    expect(duckSystemBlock.reason).toBe("SCHEMA_NOT_FOUND");

    const duckTables = await readLiveTables(projectRoot, "local-duckdb", "main", {}, {
      readConnectionsImpl: async () => [duckdbConn()],
      provider: createSqlLiveTableProvider({
        readConnectionsImpl: async () => [duckdbConn()],
        runSqlImpl: async () =>
          sqlOk([
            ["orders", "BASE TABLE", "", 5],
            ["v_orders", "VIEW", "", 5]
          ])
      })
    });
    expect(duckTables.status).toBe("ok");
    expect(duckTables.tables.map((t) => `${t.table}:${t.tableType}`)).toEqual([
      "orders:BASE TABLE",
      "v_orders:VIEW"
    ]);
  });

  it("unwraps ClickHouse/DuckDB native types cleanly and uses Branch B bare names for DuckDB only", async () => {
    for (const nativeType of [
      "Int8",
      "Int64",
      "Int256",
      "UInt64",
      "Float64",
      "Decimal(12, 2)",
      "Decimal64(2)",
      "Nullable(Int64)",
      "LowCardinality(Nullable(Int32))",
      "HUGEINT",
      "UTINYINT",
      "VARINT"
    ]) {
      expect(mapColumnType(nativeType)).toEqual({ type: "number", downgraded: false });
    }
    for (const timeType of [
      "Date",
      "Date32",
      "DateTime",
      "DateTime64(3, 'Asia/Shanghai')",
      "Nullable(DateTime64(3))",
      "TIMESTAMP_MS"
    ]) {
      expect(mapColumnType(timeType)).toEqual({ type: "time", downgraded: false });
    }
    for (const strType of [
      "String",
      "FixedString(16)",
      "LowCardinality(String)",
      "LowCardinality(Nullable(String))",
      "Nullable(FixedString(8))",
      "VARCHAR"
    ]) {
      expect(mapColumnType(strType)).toEqual({ type: "string", downgraded: false });
    }

    expect(sqlStringLiteral("a\\b'c", true)).toBe("'a\\\\b''c'");
    expect(sqlStringLiteral("a\\b'c", false)).toBe("'a\\b''c'");

    const chPreview = await previewSchemaStructure(projectRoot, "ch-analytics", "ch_demo", {
      tables: ["orders"],
      readConnectionSourceManifestsImpl: async () => ({ connectionId: "ch-analytics", manifests: [] }),
      readConnectionsImpl: async () => [clickhouseConn()],
      runSqlImpl: async () =>
        sqlOk([
          ["orders", "order_id", "Int64", "NO", "PRI", ""],
          ["orders", "region", "LowCardinality(String)", "NO", "", ""],
          ["orders", "amount", "Decimal(12, 2)", "NO", "", ""],
          ["orders", "order_date", "Date", "NO", "", ""]
        ])
    });
    expect(chPreview.readable).toBe(true);
    expect(chPreview.downgraded).toEqual([]);
    expect(chPreview.yaml).toContain("table: ch_demo.orders");

    const duckPreview = buildMinimalSchemaManifest(
      "main",
      [{ table: "orders", column: "amount", dataType: "DECIMAL(12,2)", nullable: false, primaryKey: true, comment: "" }],
      [],
      undefined,
      { driver: "duckdb" }
    );
    expect(duckPreview.yaml).toContain("table: orders");
    expect(duckPreview.yaml).not.toContain("table: main.orders");

    expect(validateEnabledTables(["orders"], new Set(["orders"]), new Set(), "duckdb").tables).toEqual(["orders"]);
    expect(() => validateEnabledTables(["main.orders"], new Set(["orders"]), new Set(), "duckdb"))
      .toThrowError(/Invalid enabled table/);

    const patchedDuckYaml = patchRemoveSchemaYaml(
      `connections:\n  local-duckdb:\n    driver: duckdb\n    path: data/a.duckdb\n    readonly: true\n    schemas:\n      - main\n    enabled_tables:\n      - orders\n`,
      "local-duckdb",
      "main"
    );
    const parsedDuck = parse(patchedDuckYaml.proposedYaml) as {
      connections: Record<string, { schemas?: string[]; enabled_tables?: string[] }>;
    };
    expect(parsedDuck.connections["local-duckdb"].schemas).toEqual([]);
    expect(parsedDuck.connections["local-duckdb"].enabled_tables).toEqual([]);

    const prevMode = process.env.LUCY_DEPLOYMENT_MODE;
    process.env.LUCY_DEPLOYMENT_MODE = "compose";
    try {
      const deployment = {
        form: "docker_compose",
        schemaManifestCatalogSupported: true,
        semanticLayerRoot: projectRoot,
        reason: "test"
      };
      const capCh = await resolveSchemaManifestCatalogCapability(
        { id: "ch-analytics", driver: "clickhouse", engine: "clickhouse" },
        deployment
      );
      const capDuck = await resolveSchemaManifestCatalogCapability(
        { id: "local-duckdb", driver: "duckdb", engine: "duckdb" },
        deployment
      );
      expect(capCh.status).toBe("proven");
      expect(capDuck.status).toBe("proven");
    } finally {
      if (prevMode === undefined) delete process.env.LUCY_DEPLOYMENT_MODE;
      else process.env.LUCY_DEPLOYMENT_MODE = prevMode;
    }
  });

  it("wires isAnalyticalReadOnlySql into proxy ACL for ClickHouse and DuckDB (including database alias)", async () => {
    await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
    await mkdir(path.join(projectRoot, "semantic-layer", "ch-analytics", "_schema"), { recursive: true });
    await mkdir(path.join(projectRoot, "semantic-layer", "local-duckdb", "_schema"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  ch-analytics:
    driver: clickhouse
    host: ch
    port: 8123
    database: ch_demo
    username: lucy_ro
    readonly: true
    schemas:
      - ch_demo
    enabled_tables:
      - ch_demo.orders
  local-duckdb:
    driver: duckdb
    path: data/a.duckdb
    readonly: true
    schemas:
      - main
    enabled_tables:
      - orders
`,
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "semantic-layer", "ch-analytics", "_schema", "ch_demo.yaml"),
      `tables:\n  orders:\n    table: ch_demo.orders\n    columns:\n      - name: order_id\n`,
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "semantic-layer", "local-duckdb", "_schema", "main.yaml"),
      `tables:\n  orders:\n    table: orders\n    columns:\n      - name: order_id\n`,
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      `users:
  - id: full_agent
    name: Full
    enabled: true
    allow:
      connections:
        - ch-analytics
        - local-duckdb
      tables:
        - ch_demo.orders
        - main.orders
      tools:
        - lucy_query
`,
      "utf8"
    );
    resetEffectivePolicyForTests();

    const chDeny = await authorizeAndRewrite(
      { userId: "full_agent", client: "test", tokenLabel: "t", tokenHashPrefix: "sha256:x" },
      "lucy_query",
      { connectionId: "ch-analytics", sql: "INSERT INTO ch_demo.orders VALUES (9)" }
    );
    expect(chDeny).toEqual({ allowed: false, reason: "CLICKHOUSE_READONLY_VIOLATION" });

    const duckDeny = await authorizeAndRewrite(
      { userId: "full_agent", client: "test", tokenLabel: "t", tokenHashPrefix: "sha256:x" },
      "lucy_query",
      { database: "local-duckdb", sql: "COPY orders TO '/tmp/out.parquet'" }
    );
    expect(duckDeny).toEqual({ allowed: false, reason: "DUCKDB_READONLY_VIOLATION" });
  });
});
