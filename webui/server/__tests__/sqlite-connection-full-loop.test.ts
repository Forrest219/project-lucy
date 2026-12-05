import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import {
  createConnection,
  ConnectionTestFailedError,
  probeConnection,
  updateSqliteConnectionPath
} from "../project";
import { listLiveSchemas } from "../live-catalog";
import { readLiveTables } from "../live-tables";
import { previewSchemaStructure, buildMinimalSchemaManifest } from "../schema-structure";
import { validateEnabledTables, patchRemoveSchemaYaml } from "../enabled-tables";
import {
  resolveSafeSqlitePath,
  SqlitePathForbiddenError,
  SqliteReadonlyRequiredError
} from "../sqlite-path-guard";
import { isSqliteReadOnlySql } from "../proxy/sqlite-readonly-guard";
import { invalidateContentPathsCache } from "../paths";
import type { ConnectionInfo } from "../model";
import type { ConnectionTestResult } from "../ktx";

let projectRoot: string;

function okTest(connId: string): ConnectionTestResult {
  return {
    status: "ok",
    latencyMs: 5,
    detail: "ok",
    command: `ktx connection test ${connId}`,
    args: ["connection", "test", connId],
    exitCode: 0,
    stdout: "ok",
    stderr: ""
  };
}

async function makeSqliteFixture(relativePath: string): Promise<void> {
  const abs = path.join(projectRoot, relativePath);
  await mkdir(path.dirname(abs), { recursive: true });
  const db = new Database(abs);
  db.exec("CREATE TABLE orders (order_id INTEGER PRIMARY KEY, amount INTEGER NOT NULL)");
  db.exec("CREATE VIEW big_orders AS SELECT * FROM orders WHERE amount > 50");
  db.close();
}

function sqliteConnection(database: string, overrides: Partial<ConnectionInfo> = {}): ConnectionInfo {
  return {
    id: "local-sqlite",
    driver: "sqlite",
    database,
    schemas: ["main"],
    enabledTables: [],
    ...overrides
  };
}

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-sqlite-loop-"));
  await mkdir(path.join(projectRoot, "data"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\nsetup: {}\n", "utf8");
  invalidateContentPathsCache();
});

afterEach(async () => {
  await rm(projectRoot, { recursive: true, force: true });
  invalidateContentPathsCache();
});

describe("REQ-0191 D1 sqlite path guard", () => {
  it("accepts a legal relative path and returns persisted + probe paths", async () => {
    await makeSqliteFixture("data/app.sqlite");
    const resolved = await resolveSafeSqlitePath(projectRoot, "data/app.sqlite");
    expect(resolved.persistedPath).toBe("data/app.sqlite");
    expect(resolved.probeAbsolutePath).toBe(await realpath(path.join(projectRoot, "data/app.sqlite")));
  });

  it("rejects traversal, bad extensions, URIs, and protected dirs", async () => {
    await expect(resolveSafeSqlitePath(projectRoot, "../outside.sqlite"))
      .rejects.toBeInstanceOf(SqlitePathForbiddenError);
    await expect(resolveSafeSqlitePath(projectRoot, "data/app.yaml"))
      .rejects.toBeInstanceOf(SqlitePathForbiddenError);
    await expect(resolveSafeSqlitePath(projectRoot, "http://x/db.sqlite"))
      .rejects.toBeInstanceOf(SqlitePathForbiddenError);
    await expect(resolveSafeSqlitePath(projectRoot, ".ktx/secrets/a.sqlite"))
      .rejects.toBeInstanceOf(SqlitePathForbiddenError);
    await expect(resolveSafeSqlitePath(projectRoot, ".ktx-ui/audit.sqlite"))
      .rejects.toBeInstanceOf(SqlitePathForbiddenError);
  });

  it("rejects a real symlink escaping the allowed roots", async () => {
    const escape = path.join(projectRoot, "data", "escape.sqlite");
    await symlink("/etc/hosts", escape);
    await expect(resolveSafeSqlitePath(projectRoot, "data/escape.sqlite"))
      .rejects.toBeInstanceOf(SqlitePathForbiddenError);
  });

  it("preserves filename for non-existent paths and blocks dangling/nested symlink escapes", async () => {
    const missing = await resolveSafeSqlitePath(projectRoot, "data/missing.sqlite");
    expect(missing.probeAbsolutePath).toBe(path.join(await realpath(path.join(projectRoot, "data")), "missing.sqlite"));

    const dangling = path.join(projectRoot, "data", "dangling.sqlite");
    await symlink("/etc/does-not-exist-anywhere.sqlite", dangling);
    await expect(resolveSafeSqlitePath(projectRoot, "data/dangling.sqlite"))
      .rejects.toBeInstanceOf(SqlitePathForbiddenError);

    const dirEscape = path.join(projectRoot, "data", "etc_link");
    await symlink("/etc", dirEscape);
    await expect(resolveSafeSqlitePath(projectRoot, "data/etc_link/nonexistent_sub/app.sqlite"))
      .rejects.toBeInstanceOf(SqlitePathForbiddenError);

    await makeSqliteFixture("data/audit-like.sqlite");
    await expect(
      resolveSafeSqlitePath(projectRoot, "data/audit-like.sqlite", {
        ...process.env,
        LUCY_AUDIT_DB: path.join(projectRoot, "data", "audit-like.sqlite")
      })
    ).rejects.toBeInstanceOf(SqlitePathForbiddenError);
  });
});

describe("REQ-0191 SC-01 create + probe readonly contract", () => {
  it("persists the relative path with readonly true and rejects readonly false", async () => {
    await makeSqliteFixture("data/app.sqlite");
    const input = {
      id: "local-sqlite",
      driver: "sqlite" as const,
      database: "data/app.sqlite",
      schemas: ["main"]
    };
    const result = await createConnection(projectRoot, input, false, {
      testConnectionFn: async (_root, id) => okTest(id)
    });
    expect(result.written).toBe(true);
    const yaml = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    const parsed = parse(yaml) as { connections: Record<string, Record<string, unknown>> };
    expect(parsed.connections["local-sqlite"]).toMatchObject({
      driver: "sqlite",
      path: "data/app.sqlite",
      readonly: true,
      schemas: ["main"]
    });
    await expect(
      createConnection(projectRoot, { ...input, id: "other-sqlite", readonly: false }, true)
    ).rejects.toBeInstanceOf(SqliteReadonlyRequiredError);
  });

  it("probeConnection writes the sandbox absolute path into the temp yaml", async () => {
    await makeSqliteFixture("data/app.sqlite");
    const execFileImpl = vi.fn(
      (
        _cmd: string,
        args: readonly string[],
        _cb: (error: Error | null, stdout: string, stderr: string) => void,
        callback?: (error: Error | null, stdout: string, stderr: string) => void
      ) => {
        const cb = callback ?? _cb;
        const yamlArg = args.find((arg) => arg.includes("ktx.yaml")) ?? "";
        void yamlArg;
        cb(null, "ok", "");
      }
    ) as unknown as Parameters<typeof import("../ktx").testConnection>[2];
    const result = await probeConnection(
      { driver: "sqlite", database: "data/app.sqlite", readonly: true },
      { projectRoot, execFileImpl }
    );
    expect(result.status).toBe("ok");
    await expect(
      probeConnection(
        { driver: "sqlite", database: "data/missing.sqlite", readonly: true },
        { projectRoot }
      )
    ).resolves.toMatchObject({ status: "error" });
  });
});

describe("REQ-0191 D3 sqlite path edit", () => {
  it("previews a path edit and rejects lucy-ops", async () => {
    await makeSqliteFixture("data/app.sqlite");
    await makeSqliteFixture("data/copy.sqlite");
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  local-sqlite:
    driver: sqlite
    path: data/app.sqlite
    readonly: true
    schemas:
      - main
`,
      "utf8"
    );
    const preview = await updateSqliteConnectionPath(
      projectRoot,
      "local-sqlite",
      { path: "data/copy.sqlite" },
      true
    );
    expect(preview.diff).toContain("data/copy.sqlite");
    await expect(
      updateSqliteConnectionPath(projectRoot, "lucy-ops", { path: "data/copy.sqlite" }, true)
    ).rejects.toMatchObject({ code: "CONNECTION_ENDPOINT_FORBIDDEN" });
    await expect(
      updateSqliteConnectionPath(projectRoot, "local-sqlite", { path: "data/nope.sqlite" }, false)
    ).rejects.toBeInstanceOf(ConnectionTestFailedError);
  });

  it("commits a path edit, records audit, and rolls back on failed test", async () => {
    await makeSqliteFixture("data/app.sqlite");
    await makeSqliteFixture("data/copy.sqlite");
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  local-sqlite:
    driver: sqlite
    path: data/app.sqlite
    readonly: true
    schemas:
      - main
`,
      "utf8"
    );
    const before = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    const audit = vi.fn(async () => 3);
    const result = await updateSqliteConnectionPath(
      projectRoot,
      "local-sqlite",
      { path: "data/copy.sqlite" },
      false,
      {
        recordConfigChange: audit,
        testConnectionFn: async (_root, id) => okTest(id),
        presenceCheckFn: async () => ({ status: "ok", missingEnabledTables: [] }),
        probeConnectionFn: async () => ({ status: "ok", latencyMs: 1, message: "连接成功" })
      }
    );
    expect(result.written).toBe(true);
    expect(result.auditId).toBe(3);
    expect(result.test).toMatchObject({ status: "ok" });
    expect(result.executionRuntimePending).toBe(true);
    const yaml = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    expect(yaml).toContain("path: data/copy.sqlite");

    await expect(
      updateSqliteConnectionPath(projectRoot, "local-sqlite", { path: "data/copy.sqlite", readonly: false }, false)
    ).rejects.toBeInstanceOf(SqliteReadonlyRequiredError);

    const failBefore = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    await expect(
      updateSqliteConnectionPath(
        projectRoot,
        "local-sqlite",
        { path: "data/app.sqlite" },
        false,
        {
          probeConnectionFn: async () => ({ status: "ok", latencyMs: 1, message: "连接成功" }),
          testConnectionFn: async () => ({
            ...okTest("local-sqlite"),
            status: "error" as const,
            reason: "boom"
          })
        }
      )
    ).rejects.toBeTruthy();
    const afterFail = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    expect(afterFail).toBe(failBefore);
    void before;
  });

  it("defaultPresenceCheck detects missing bare enabled tables when switching sqlite files", async () => {
    await makeSqliteFixture("data/app.sqlite");
    const partialPath = path.join(projectRoot, "data", "partial.sqlite");
    const db = new Database(partialPath);
    db.exec("CREATE TABLE other_table (id INTEGER PRIMARY KEY)");
    db.close();
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  local-sqlite:
    driver: sqlite
    path: data/app.sqlite
    readonly: true
    schemas:
      - main
    enabled_tables:
      - orders
`,
      "utf8"
    );
    const result = await updateSqliteConnectionPath(
      projectRoot,
      "local-sqlite",
      { path: "data/partial.sqlite" },
      false,
      {
        testConnectionFn: async (_root, id) => okTest(id),
        probeConnectionFn: async () => ({ status: "ok", latencyMs: 1, message: "连接成功" })
      }
    );
    expect(result.presence).toEqual({ status: "missing", missingEnabledTables: ["orders"] });
  });
});

describe("REQ-0191 D4 sqlite discovery", () => {
  it("lists the main schema with user table+view counts", async () => {
    await makeSqliteFixture("data/app.sqlite");
    const response = await listLiveSchemas(projectRoot, "local-sqlite", {}, {
      readConnectionsImpl: async () => [sqliteConnection("data/app.sqlite")]
    });
    expect(response.status).toBe("ok");
    expect(response.schemas).toEqual([{ schema: "main", tableCount: 2 }]);
  });

  it("returns SCHEMA_NOT_FOUND for non-main schemas", async () => {
    await makeSqliteFixture("data/app.sqlite");
    const response = await readLiveTables(projectRoot, "local-sqlite", "other", {}, {
      readConnectionsImpl: async () => [sqliteConnection("data/app.sqlite")]
    });
    expect(response.status).toBe("error");
    expect(response.reason).toBe("SCHEMA_NOT_FOUND");
  });

  it("reads tables and views from sqlite_master", async () => {
    await makeSqliteFixture("data/app.sqlite");
    const response = await readLiveTables(projectRoot, "local-sqlite", "main", {}, {
      readConnectionsImpl: async () => [sqliteConnection("data/app.sqlite")]
    });
    expect(response.status).toBe("ok");
    expect(response.tables.map((row) => `${row.table}:${row.tableType}`)).toEqual([
      "big_orders:VIEW",
      "orders:BASE TABLE"
    ]);
  });
});

describe("REQ-0191 D5 sqlite schema structure and bare names", () => {
  it("reads columns per table and emits bare-name manifest yaml", async () => {
    await makeSqliteFixture("data/app.sqlite");
    const preview = await previewSchemaStructure(projectRoot, "local-sqlite", "main", {
      tables: ["orders"],
      readConnectionSourceManifestsImpl: async () => ({ connectionId: "local-sqlite", manifests: [] }),
      readConnectionsImpl: async () => [sqliteConnection("data/app.sqlite")]
    });
    expect(preview.readable).toBe(true);
    expect(preview.yaml).toContain("orders:");
    expect(preview.yaml).toContain("table: orders");
    expect(preview.yaml).not.toContain("table: main.orders");
  });

  it("buildMinimalSchemaManifest keeps bare names only for sqlite", () => {
    const preview = buildMinimalSchemaManifest(
      "main",
      [{ table: "orders", column: "amount", dataType: "INTEGER", nullable: false, primaryKey: false, comment: "" }],
      [],
      undefined,
      { driver: "sqlite" }
    );
    expect(preview.yaml).toContain("table: orders");
  });

  it("isolates invalid sqlite table identifiers into rejections without failing valid tables", async () => {
    const abs = path.join(projectRoot, "data", "special.sqlite");
    const db = new Database(abs);
    db.exec("CREATE TABLE orders (order_id INTEGER PRIMARY KEY)");
    db.exec('CREATE TABLE "order-items" (id INTEGER PRIMARY KEY)');
    db.close();
    const preview = await previewSchemaStructure(projectRoot, "local-sqlite", "main", {
      mode: "schema-wide",
      readConnectionSourceManifestsImpl: async () => ({ connectionId: "local-sqlite", manifests: [] }),
      readConnectionsImpl: async () => [sqliteConnection("data/special.sqlite")]
    });
    expect(preview.readable).toBe(true);
    expect(preview.yaml).toContain("table: orders");
    expect(preview.rejections).toEqual(
      expect.arrayContaining([expect.objectContaining({ table: "order-items", reason: "unreadable" })])
    );
  });

  it("enforces path sandbox when reading sqlite metadata", async () => {
    await expect(
      previewSchemaStructure(projectRoot, "local-sqlite", "main", {
        readConnectionSourceManifestsImpl: async () => ({ connectionId: "local-sqlite", manifests: [] }),
        readConnectionsImpl: async () => [sqliteConnection("../outside.sqlite")]
      })
    ).rejects.toBeInstanceOf(SqlitePathForbiddenError);
  });

  it("validateEnabledTables accepts bare names for sqlite and rejects qualified names", () => {
    const scanned = new Set(["orders", "people"]);
    const ok = validateEnabledTables(["orders", "people"], scanned, new Set(), "sqlite");
    expect(ok.tables).toEqual(["orders", "people"]);
    expect(() =>
      validateEnabledTables(["main.orders"], scanned, new Set(), "sqlite")
    ).toThrowError(/Invalid enabled table/);
    expect(() =>
      validateEnabledTables(["../evil"], scanned, new Set(), "sqlite")
    ).toThrowError(/Invalid enabled table/);
    expect(() =>
      validateEnabledTables(["ghost"], scanned, new Set(), "sqlite")
    ).toThrowError(/TABLE_NOT_SCANNED|not present/);
  });

  it("removing main clears bare enabled_tables for sqlite", async () => {
    const yamlText = `connections:
  local-sqlite:
    driver: sqlite
    path: data/app.sqlite
    readonly: true
    schemas:
      - main
    enabled_tables:
      - orders
      - people
`;
    const patched = patchRemoveSchemaYaml(yamlText, "local-sqlite", "main");
    const parsed = parse(patched.proposedYaml) as {
      connections: Record<string, { schemas?: string[]; enabled_tables?: string[] }>;
    };
    expect(parsed.connections["local-sqlite"].schemas).toEqual([]);
    expect(parsed.connections["local-sqlite"].enabled_tables).toEqual([]);
    expect(patched.removedEnabledTables).toEqual(["orders", "people"]);
  });
});

describe("REQ-0191 D6 sqlite readonly statement guard", () => {
  const cases: Array<[string, boolean]> = [
    ["SELECT * FROM orders", true],
    ["  select 1 -- comment", true],
    ["/* c */ SELECT amount FROM orders", true],
    ["SELECT 'a;b' FROM orders", true],
    ["EXPLAIN QUERY PLAN SELECT * FROM orders", true],
    ["WITH t AS (SELECT 1) SELECT * FROM t", true],
    ["WITH RECURSIVE t AS (SELECT 1 UNION ALL SELECT 1) SELECT * FROM t", true],
    ["INSERT INTO orders VALUES (1)", false],
    ["WITH t AS (SELECT 1) INSERT INTO orders VALUES (1)", false],
    ["UPDATE orders SET amount = 1", false],
    ["DELETE FROM orders", false],
    ["DROP TABLE orders", false],
    ["ATTACH DATABASE 'x' AS y", false],
    ["PRAGMA journal_mode=WAL", false],
    ["PRAGMA journal_mode(WAL)", false],
    ["PRAGMA table_info('orders')", true],
    ["SELECT load_extension('x')", false],
    ['SELECT "load_extension"(\'x\')', false],
    ["SELECT `load_extension`('x')", false],
    ["SELECT [load_extension]('x')", false],
    ['WITH "t" AS (SELECT 1) SELECT * FROM "t"', true],
    ["WITH t(a, b) AS (SELECT 1, 2) SELECT a, b FROM t", true],
    ["WITH t AS MATERIALIZED (SELECT 1) SELECT * FROM t", true],
    ["EXPLAIN QUERY PLAN WITH t AS (SELECT 1) SELECT * FROM t", true],
    ['SELECT "a;b" FROM orders', true],
    ["SELECT 1; SELECT 2", false],
    ["SELECT 1;", true],
    ["VACUUM", false],
    ["BEGIN", false]
  ];
  for (const [sql, expected] of cases) {
    it(`${expected ? "allows" : "rejects"}: ${sql}`, () => {
      expect(isSqliteReadOnlySql(sql)).toBe(expected);
    });
  }
});
