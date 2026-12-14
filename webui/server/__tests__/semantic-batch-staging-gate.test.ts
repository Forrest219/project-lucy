// REQ-0246 D1 — semantic-batch-service staging 预检复用共享发布门禁。
//
// 维护包导入在触达任何正式写入/快照之前，必须对候选 overlay 与其同名
// Manifest 条目执行同一 SQL Server 对象名门禁；脏名返回与 PUT/import/append
// 相同的稳定错误码，并且不留下 staging/snapshot。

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
    enabled_tables:
      - BIDM.dm_x
`;

const MANIFEST = `tables:
  dm_x:
    table: BIDM.dm_x
    columns:
      - name: id
        type: number
`;

const OVERLAY = `name: dm_x
table: BIDM.dm_x
grain:
  - id
`;

const EDITED_OVERLAY = `name: dm_x
table: BIDM.dm_x
grain:
  - id
measures:
  - name: total
    expr: count(*)
`;

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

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
        /sys\.schemas/i.test(sql) ? sqlOk() : sqlOk([])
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
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0246-batch-gate-"));
  await writeFileAt("ktx.yaml", KTX_YAML);
  await writeFileAt("semantic-layer/sql_server/_schema/BIDM.yaml", MANIFEST);
  await writeFileAt("semantic-layer/sql_server/dm_x.yaml", OVERLAY);
}

async function freshApp() {
  const { buildServer } = await import("../index");
  const app = buildServer();
  await app.ready();
  return app;
}

async function editOverlayInPackage(
  base64: string,
  entryPath: string,
  replacement: string
): Promise<string> {
  const bytes = Buffer.from(base64, "base64");
  const { readZipEntries, buildMaintenanceZip } = await import("../semantic-maintenance-package");
  const entries = readZipEntries(bytes);
  const files = entries.map((entry) => ({
    name: entry.name,
    data: entry.name === entryPath ? Buffer.from(replacement, "utf8") : entry.data
  }));
  return buildMaintenanceZip(files).toString("base64");
}

beforeEach(async () => {
  vi.resetModules();
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  vi.clearAllMocks();
  await makeProject();
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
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
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("REQ-0246 D1 — batch staging pre-check", () => {
  it.each([false, true])("rechecks the Manifest for a business-only overlay at publish (changed=%s)", async (changed) => {
    mockKtx();
    const manifest = MANIFEST.replace("BIDM.dm_x", "BIDM.dbo.dm_x");
    const original = "grain: [id]\n";
    const editedOverlay = "grain: [id]\nmeasures:\n  - name: row_count\n    expr: count(*)\n";
    await writeFileAt("semantic-layer/sql_server/_schema/BIDM.yaml", manifest);
    await writeFileAt("semantic-layer/sql_server/dm_x.yaml", original);
    const app = await freshApp();
    try {
      const scope = await request(app.server)
        .post("/api/semantic-assets/scopes")
        .send({ refs: [{ connectionId: "sql_server", schema: "BIDM", table: "dm_x" }] });
      expect(scope.status).toBe(200);
      const exported = await request(app.server)
        .post("/api/semantic-assets/export")
        .send({ packageKind: "semantic-maintenance-package/v1", scopeId: scope.body.data.scopeId });
      expect(exported.status).toBe(200);
      const bytes = await readFile(path.join(projectRoot, ".ktx-ui/exports", `${exported.body.data.exportId}.zip`));
      const edited = await editOverlayInPackage(bytes.toString("base64"), "overlays/sql_server/dm_x.yaml", editedOverlay);
      const staged = await request(app.server)
        .post("/api/semantic-assets/validate")
        .send({ packages: [{ filename: "maintenance.zip", contentBase64: edited }] });
      expect(staged.status).toBe(200);
      expect(staged.body.data.valid).toBe(true);

      if (changed) await writeFileAt("semantic-layer/sql_server/_schema/BIDM.yaml", MANIFEST);
      const published = await request(app.server)
        .post("/api/semantic-assets/publish")
        .send({
          validationId: staged.body.data.validationId,
          planDigest: staged.body.data.planDigest,
          overwriteTargets: staged.body.data.overwriteSet,
          idempotencyKey: "manifest-backed-overlay"
        });
      if (changed) {
        expect(published.status).toBe(422);
        expect(published.body.error.code).toBe("SQLSERVER_SCHEMA_SEGMENT_MISSING");
        expect(await readFile(path.join(projectRoot, "semantic-layer/sql_server/dm_x.yaml"), "utf8")).toBe(original);
      } else {
        expect(published.status).toBe(200);
        expect(published.body.data.accepted).toBe(true);
        expect(await readFile(path.join(projectRoot, "semantic-layer/sql_server/dm_x.yaml"), "utf8")).toBe(editedOverlay);
        // Wait for the existing asynchronous index task before removing its fixture.
        const { readSemanticAssetRelease } = await import("../semantic-assets");
        await vi.waitFor(async () => {
          const release = await readSemanticAssetRelease(projectRoot, published.body.data.release.id);
          expect(release?.status).toBe("published");
        });
      }
    } finally {
      await app.close();
    }
  });

  it("rejects a dirty two-part SQL Server candidate before any snapshot/staging effect", async () => {
    mockKtx();
    const app = await freshApp();

    const scope = await request(app.server)
      .post("/api/semantic-assets/scopes")
      .send({ refs: [{ connectionId: "sql_server", schema: "BIDM", table: "dm_x" }] });
    expect(scope.status).toBe(200);
    const scopeId = scope.body.data.scopeId as string;

    const exported = await request(app.server)
      .post("/api/semantic-assets/export")
      .send({ packageKind: "semantic-maintenance-package/v1", scopeId });
    expect(exported.status).toBe(200);
    const exportId = exported.body.data.exportId as string;
    const bytes = await readFile(path.join(projectRoot, ".ktx-ui/exports", `${exportId}.zip`));
    const edited = await editOverlayInPackage(
      bytes.toString("base64"),
      "overlays/sql_server/dm_x.yaml",
      EDITED_OVERLAY
    );

    const res = await request(app.server)
      .post("/api/semantic-assets/validate")
      .send({ packages: [{ filename: "maintenance.zip", contentBase64: edited }] });

    expect(res.status).toBe(422);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe("SQLSERVER_SCHEMA_SEGMENT_MISSING");

    // No validation snapshot and no formal write.
    const snapshots = await readdir(
      path.join(projectRoot, ".ktx-ui", "semantic-asset-snapshots")
    ).catch(() => [] as string[]);
    expect(snapshots).toEqual([]);
    await expect(
      readFile(path.join(projectRoot, "semantic-layer/sql_server/dm_x.yaml"), "utf8")
    ).resolves.toBe(OVERLAY);

    await app.close();
  });
});
