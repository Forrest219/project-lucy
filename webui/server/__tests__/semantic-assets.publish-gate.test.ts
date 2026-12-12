// REQ-0246 D1/D4 — semantic-assets 第五/第四发布入口门禁集成。
//
// 覆盖：
//  - validate 阶段对 SQL Server 两段脏名/缺省 table: 的拒绝与 warning 通道；
//  - publish 在发布互斥临界区内复跑门禁，拒绝先于 promoting/journal；
//  - acknowledgeQueryBindRisk 不得越过 D1；
//  - 未改动脏文件幂等重发仍拒绝；
//  - 并发双发均拒绝且无 promoting/journal 残留；
//  - 回滚开关关闭时审计记录 gate_disabled / starrocks_gate_disabled。

import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateContentPathsCache } from "../paths";
import { clearKnownSchemasCache } from "../semantic-table-name";

const KTX_YAML = `connections:
  sql_server:
    driver: sqlserver
    database: BIDM
    schemas:
      - BIDM
      - dbo
    enabled_tables:
      - BIDM.dm_x
      - dbo.orders
  starrocks:
    driver: starrocks
    schemas:
      - sr
    enabled_tables:
      - sr.orders
`;

const SQL_MANIFEST = `tables: {}
`;

const STARROCKS_MANIFEST = `tables:
  orders:
    table: sr.orders
    columns:
      - name: id
        type: number
`;

const DIRTY_OVERLAY = `name: dm_x
table: BIDM.dm_x
grain:
  - id
`;

const CLEAN_OVERLAY = `name: dm_x
table: BIDM.dbo.dm_x
grain:
  - id
`;

const AMBIGUOUS_OVERLAY = `name: orders
table: dbo.orders
grain:
  - id
`;

const STARROCKS_DIRTY_OVERLAY = `name: orders
table: sr.orders
grain:
  - id
measures:
  - name: 中文合计
    expr: sum(\`金额)
`;

let projectRoot: string;
let auditDbPath: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousSqlServerGate: string | undefined;
let previousStarRocksGate: string | undefined;

function sqlOk(rows: string[][] = [["dbo"], ["sys"], ["information_schema"], ["guest"]]) {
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

function mockKtx(): void {
  vi.doMock("../ktx", async () => {
    const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
    return {
      ...actual,
      runSql: vi.fn(async (_root: string, _connId: string, sql: string) =>
        /sys\.schemas/i.test(sql)
          ? sqlOk()
          : sqlOk([])
      ),
      validateSource: vi.fn(async () => ({
        ok: true,
        exitCode: 0,
        stdout: "",
        stderr: "",
        issues: []
      })),
      reindexProject: vi.fn(async () => ({ exitCode: 0, stdout: "indexed", stderr: "" }))
    };
  });
}

async function writeFileAt(relPath: string, content: string): Promise<void> {
  const abs = path.join(projectRoot, relPath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
}

async function makeProject(): Promise<void> {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0246-assets-"));
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  await writeFileAt("ktx.yaml", KTX_YAML);
  await writeFileAt("semantic-layer/sql_server/_schema/BIDM.yaml", SQL_MANIFEST);
  await writeFileAt("semantic-layer/starrocks/_schema/sr.yaml", STARROCKS_MANIFEST);
}

async function freshApp() {
  const { buildServer } = await import("../index");
  const app = buildServer();
  await app.ready();
  return app;
}

async function validate(
  app: Awaited<ReturnType<typeof freshApp>>,
  files: Array<{ filename: string; content: string }>,
  extra: Record<string, unknown> = {}
) {
  return request(app.server)
    .post("/api/semantic-assets/validate")
    .send({ files, ...extra });
}

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

async function writeDirtySnapshot(validationId: string): Promise<void> {
  const snapshot = {
    validationId,
    createdAt: new Date().toISOString(),
    files: [
      {
        originalFilename: "dm_x.yaml",
        content: DIRTY_OVERLAY,
        kind: "semanticSource",
        connectionId: "sql_server",
        schema: "BIDM",
        sourceName: "dm_x",
        physicalTable: "BIDM.dm_x",
        targetPath: "semantic-layer/sql_server/dm_x.yaml",
        sha256: sha256(DIRTY_OVERLAY)
      }
    ],
    changedSources: [{ connectionId: "sql_server", sourceName: "dm_x" }],
    diff: ""
  };
  const dir = path.join(projectRoot, ".ktx-ui", "semantic-asset-snapshots");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${validationId}.json`), JSON.stringify(snapshot, null, 2), "utf8");
}

async function readReleaseRecords(): Promise<Array<Record<string, unknown>>> {
  try {
    const text = await readFile(
      path.join(projectRoot, ".ktx-ui", "semantic-asset-releases.json"),
      "utf8"
    );
    const parsed = JSON.parse(text) as { records?: Array<Record<string, unknown>> };
    return parsed.records ?? [];
  } catch {
    return [];
  }
}

async function readAuditRows(changeType: string): Promise<Array<Record<string, unknown>>> {
  const Database = (await import("better-sqlite3")).default;
  const db = new Database(auditDbPath, { readonly: true });
  try {
    const rows = db
      .prepare("SELECT change_type, new_summary FROM config_change_log WHERE change_type = ?")
      .all(changeType) as Array<Record<string, unknown>>;
    return rows;
  } finally {
    db.close();
  }
}

beforeEach(async () => {
  vi.resetModules();
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousSqlServerGate = process.env.LUCY_SQLSERVER_TABLE_IDENTITY_GATE;
  previousStarRocksGate = process.env.LUCY_STARROCKS_DIALECT_GATE;
  vi.clearAllMocks();
  await makeProject();
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
  clearKnownSchemasCache();
  invalidateContentPathsCache();
});

afterEach(async () => {
  clearKnownSchemasCache();
  invalidateContentPathsCache();
  for (const [key, value] of [
    ["KTX_PROJECT_ROOT", previousRoot],
    ["LUCY_CONTENT_ROOT", previousContentRoot],
    ["LUCY_AUDIT_DB", previousAuditDb],
    ["LUCY_SQLSERVER_TABLE_IDENTITY_GATE", previousSqlServerGate],
    ["LUCY_STARROCKS_DIALECT_GATE", previousStarRocksGate]
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("REQ-0246 D1 — semantic-assets validate gate", () => {
  it("rejects a dirty two-part SQL Server overlay with a three-part suggestion", async () => {
    mockKtx();
    const app = await freshApp();
    const res = await validate(app, [{ filename: "dm_x.yaml", content: DIRTY_OVERLAY }]);

    expect(res.status).toBe(200);
    expect(res.body.data.valid).toBe(false);
    const error = (res.body.data.errors as Array<{ code: string; message: string }>).find(
      (item) => item.code === "SQLSERVER_SCHEMA_SEGMENT_MISSING"
    );
    expect(error?.message).toContain("BIDM.dbo.dm_x");
    await app.close();
  });

  it("rejects a SQL Server manifest entry that omits table: (SC-07)", async () => {
    mockKtx();
    const app = await freshApp();
    const res = await validate(
      app,
      [
        {
          filename: "BIDM.yaml",
          content: "tables:\n  v_no_table:\n    columns:\n      - name: id\n        type: number\n"
        }
      ],
      { defaultSchema: "BIDM" }
    );

    expect(res.status).toBe(200);
    expect(res.body.data.valid).toBe(false);
    expect(
      (res.body.data.errors as Array<{ code: string }>).map((item) => item.code)
    ).toContain("SQLSERVER_PHYSICAL_TABLE_REQUIRED");
    await app.close();
  });

  it("returns SQLSERVER_AMBIGUOUS_TWO_PART in data.warnings for a known two-part name", async () => {
    mockKtx();
    const app = await freshApp();
    const res = await validate(app, [{ filename: "orders.yaml", content: AMBIGUOUS_OVERLAY }]);

    expect(res.status).toBe(200);
    expect(res.body.data.valid).toBe(true);
    const warning = (res.body.data.warnings as Array<{ code: string; message: string }>).find(
      (item) => item.code === "SQLSERVER_AMBIGUOUS_TWO_PART"
    );
    expect(warning?.message).toContain("dbo.orders");
    await app.close();
  });

  it("accepts a three-part SQL Server name with no warning", async () => {
    mockKtx();
    const app = await freshApp();
    const res = await validate(app, [{ filename: "dm_x.yaml", content: CLEAN_OVERLAY }]);

    expect(res.status).toBe(200);
    expect(res.body.data.valid).toBe(true);
    expect(
      (res.body.data.warnings as Array<{ code: string }>).map((item) => item.code)
    ).not.toContain("SQLSERVER_AMBIGUOUS_TWO_PART");
    await app.close();
  });
});

describe("REQ-0246 D1/D4 — semantic-assets publish re-runs the gate", () => {
  it("rejects inside the publish window before promoting/journal (no residue)", async () => {
    mockKtx();
    const app = await freshApp();
    const validationId = "val_req0246_dirty_publish";
    await writeDirtySnapshot(validationId);

    const res = await request(app.server)
      .post("/api/semantic-assets/publish")
      .send({ validationId });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("SQLSERVER_SCHEMA_SEGMENT_MISSING");
    const records = await readReleaseRecords();
    expect(records.some((record) => record.status === "promoting")).toBe(false);
    const journals = await readdir(
      path.join(projectRoot, ".ktx-ui", "semantic-recovery-journals")
    ).catch(() => [] as string[]);
    expect(journals).toEqual([]);
    await app.close();
  });

  it("does not let acknowledgeQueryBindRisk bypass D1", async () => {
    mockKtx();
    const app = await freshApp();
    const validationId = "val_req0246_ack_bypass";
    await writeDirtySnapshot(validationId);

    const res = await request(app.server)
      .post("/api/semantic-assets/publish")
      .send({ validationId, acknowledgeQueryBindRisk: true });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("SQLSERVER_SCHEMA_SEGMENT_MISSING");
    await app.close();
  });

  it("keeps rejecting an unchanged dirty snapshot on idempotent replay", async () => {
    mockKtx();
    const app = await freshApp();
    const validationId = "val_req0246_idempotent";
    await writeDirtySnapshot(validationId);

    const first = await request(app.server)
      .post("/api/semantic-assets/publish")
      .send({ validationId, idempotencyKey: "req0246-key" });
    const second = await request(app.server)
      .post("/api/semantic-assets/publish")
      .send({ validationId, idempotencyKey: "req0246-key" });

    expect(first.status).toBe(422);
    expect(second.status).toBe(422);
    expect(second.body.error.code).toBe("SQLSERVER_SCHEMA_SEGMENT_MISSING");
    expect(await readReleaseRecords()).toEqual([]);
    await app.close();
  });

  it("rejects concurrent dirty publishes without promoting/journal residue", async () => {
    mockKtx();
    const app = await freshApp();
    const validationId = "val_req0246_concurrent";
    await writeDirtySnapshot(validationId);

    const [first, second] = await Promise.all([
      request(app.server).post("/api/semantic-assets/publish").send({ validationId }),
      request(app.server).post("/api/semantic-assets/publish").send({ validationId })
    ]);

    expect([409, 422]).toContain(first.status);
    expect([409, 422]).toContain(second.status);
    expect([first, second].some((res) => res.status === 422)).toBe(true);
    expect((await readReleaseRecords()).some((record) => record.status === "promoting")).toBe(false);
    const journals = await readdir(
      path.join(projectRoot, ".ktx-ui", "semantic-recovery-journals")
    ).catch(() => [] as string[]);
    expect(journals).toEqual([]);
    await app.close();
  });

  it("records SQLSERVER_AMBIGUOUS_TWO_PART warningCodes on publish audit", async () => {
    mockKtx();
    const app = await freshApp();
    const validated = await validate(app, [
      { filename: "orders.yaml", content: AMBIGUOUS_OVERLAY }
    ]);
    expect(validated.body.data.valid).toBe(true);
    const validationId = validated.body.data.validationId as string;

    const res = await request(app.server)
      .post("/api/semantic-assets/publish")
      .send({ validationId, confirmOverwrite: true });

    expect(res.status).toBe(200);
    expect(
      (res.body.data.warnings as Array<{ code: string }>).map((item) => item.code)
    ).toContain("SQLSERVER_AMBIGUOUS_TWO_PART");
    const rows = await readAuditRows("semantic_publish");
    expect(rows.length).toBeGreaterThan(0);
    const summary = JSON.parse(String(rows[0]!.new_summary)) as {
      warningCodes?: string[];
    };
    expect(summary.warningCodes).toContain("SQLSERVER_AMBIGUOUS_TWO_PART");
    await app.close();
  });
});

describe("REQ-0246 R2-15 — rollback switches audit", () => {
  it("records gate_disabled and lets a dirty SQL Server name through when the switch is off", async () => {
    process.env.LUCY_SQLSERVER_TABLE_IDENTITY_GATE = "0";
    mockKtx();
    const app = await freshApp();
    const res = await validate(app, [{ filename: "dm_x.yaml", content: DIRTY_OVERLAY }]);

    expect(res.status).toBe(200);
    expect(res.body.data.valid).toBe(true);
    const rows = await readAuditRows("semantic_gate_disabled");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((row) => String(row.new_summary).includes("LUCY_SQLSERVER_TABLE_IDENTITY_GATE"))).toBe(
      true
    );
    await app.close();
  });

  it("records starrocks_gate_disabled when the StarRocks switch is off", async () => {
    process.env.LUCY_STARROCKS_DIALECT_GATE = "0";
    mockKtx();
    const app = await freshApp();
    const res = await validate(app, [
      { filename: "orders.yaml", content: STARROCKS_DIRTY_OVERLAY }
    ]);

    expect(res.status).toBe(200);
    expect(res.body.data.valid).toBe(true);
    const rows = await readAuditRows("semantic_gate_disabled");
    expect(
      rows.some((row) => String(row.new_summary).includes("LUCY_STARROCKS_DIALECT_GATE"))
    ).toBe(true);
    await app.close();
  });
});
