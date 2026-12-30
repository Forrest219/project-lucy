import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-reindex-api-"));
  await writeFile(
    path.join(root, "ktx.yaml"),
    "connections:\n  customer-db:\n    driver: mysql\n    schemas:\n      - chatbi\n",
    "utf8"
  );
  await mkdir(path.join(root, "semantic-layer", "customer-db", "_schema"), {
    recursive: true
  });
  await writeFile(
    path.join(root, "semantic-layer", "customer-db", "_schema", "chatbi.yaml"),
    "tables: {}\n",
    "utf8"
  );
  return root;
}

async function buildFreshServer() {
  const { buildServer } = await import("../index");
  return buildServer();
}

// Transform the full route graph once before timing requests. Each case
// still resets modules and constructs its server with its own root and mocks.
beforeAll(async () => {
  await import("../index");
});

beforeEach(() => {
  vi.resetModules();
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  vi.clearAllMocks();
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (projectRoot) {
    await rm(projectRoot, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50
    });
  }
});

describe("POST /api/semantic-assets/reindex", () => {
  it("runs incremental KTX reindex and returns the subprocess result", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const reindexProject = vi.fn(async () => ({
      exitCode: 0,
      stdout: "indexed",
      stderr: ""
    }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return { ...actual, reindexProject };
    });

    const app = await buildFreshServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/semantic-assets/reindex")
      .send({})
      .expect(200);

    expect(res.body.ok).toBe(true);
    expect(res.body.data.force).toBe(false);
    expect(res.body.data.reindex).toMatchObject({
      ok: true,
      exitCode: 0,
      stdout: "indexed",
      stderr: ""
    });
    expect(res.body.data.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(res.body.data.finishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(reindexProject).toHaveBeenCalledWith(projectRoot, { force: false });
    // Strat-B：成功手动 reindex 后须 OPEN 且 upstream==serving（禁混代 OPEN）
    const { loadServingGeneration, resetFieldExposureRuntimeForTests } = await import(
      "../proxy/field-exposure.js"
    );
    const serving = await loadServingGeneration({ projectRoot, forceReload: true });
    expect(serving.admissionMode).toBe("OPEN");
    expect(serving.upstreamExecutionGenerationId).toBe(serving.generationId);
    resetFieldExposureRuntimeForTests();
    await app.close();
  });

  it("supports a forced rebuild and preserves non-zero exit status in data", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const reindexProject = vi.fn(async () => ({
      exitCode: 2,
      stdout: "",
      stderr: "reindex failed"
    }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return { ...actual, reindexProject };
    });

    const app = await buildFreshServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/semantic-assets/reindex")
      .send({ force: true })
      .expect(200);

    expect(res.body.data.force).toBe(true);
    expect(res.body.data.reindex).toMatchObject({
      ok: false,
      exitCode: 2,
      stderr: "reindex failed"
    });
    expect(reindexProject).toHaveBeenCalledWith(projectRoot, { force: true });
    // 索引失败 RESUME 后仍不得留下混代 OPEN（upstream 须 == serving）
    const { loadServingGeneration, resetFieldExposureRuntimeForTests } = await import(
      "../proxy/field-exposure.js"
    );
    const afterFail = await loadServingGeneration({ projectRoot, forceReload: true });
    expect(afterFail.admissionMode).toBe("OPEN");
    expect(afterFail.upstreamExecutionGenerationId).toBe(afterFail.generationId);

    // 同窗再成功：必须经 Strat-B 对齐代次，禁止「上游新代 + serving 旧代 + OPEN」
    reindexProject.mockResolvedValueOnce({
      exitCode: 0,
      stdout: "indexed",
      stderr: ""
    });
    await request(app.server).post("/api/semantic-assets/reindex").send({}).expect(200);
    const afterOk = await loadServingGeneration({ projectRoot, forceReload: true });
    expect(afterOk.admissionMode).toBe("OPEN");
    expect(afterOk.upstreamExecutionGenerationId).toBe(afterOk.generationId);
    resetFieldExposureRuntimeForTests();
    await app.close();
  });

  it("keeps STOP on later index_failed after index-success half-open (D23 Critical)", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const reindexProject = vi.fn(async () => ({
      exitCode: 0,
      stdout: "indexed",
      stderr: ""
    }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return { ...actual, reindexProject };
    });

    const app = await buildFreshServer();
    await app.ready();
    await request(app.server).post("/api/semantic-assets/reindex").send({}).expect(200);

    const {
      loadServingGeneration,
      markUpstreamIndexAdvanced,
      resetFieldExposureRuntimeForTests
    } = await import("../proxy/field-exposure.js");
    // 模拟：索引成功＋激活失败半通（upstream 已新于 serving，准入 STOP）
    const half = await markUpstreamIndexAdvanced({ projectRoot });
    expect(half.admissionMode).toBe("STOP_ADMISSION");
    expect(half.upstreamExecutionGenerationId).not.toBe(half.generationId);

    reindexProject.mockResolvedValueOnce({
      exitCode: 3,
      stdout: "",
      stderr: "reindex failed again"
    });
    await request(app.server).post("/api/semantic-assets/reindex").send({}).expect(200);

    const afterLaterFail = await loadServingGeneration({ projectRoot, forceReload: true });
    expect(afterLaterFail.admissionMode).toBe("STOP_ADMISSION");
    expect(afterLaterFail.upstreamExecutionGenerationId).not.toBe(afterLaterFail.generationId);
    resetFieldExposureRuntimeForTests();
    await app.close();
  });

  it("writes a webui_manual_reindex history record visible from /api/semantic-assets/releases", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const reindexProject = vi.fn(async () => ({
      exitCode: 0,
      stdout: "indexed",
      stderr: ""
    }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return { ...actual, reindexProject };
    });

    const app = await buildFreshServer();
    await app.ready();
    const reindexRes = await request(app.server)
      .post("/api/semantic-assets/reindex")
      .send({})
      .expect(200);

    const historyRes = await request(app.server)
      .get("/api/semantic-assets/releases")
      .expect(200);

    expect(historyRes.body.data.records[0]).toMatchObject({
      trigger: "webui_manual_reindex",
      actor: expect.any(String),
      reindex: { ok: true, exitCode: 0 }
    });
    expect(historyRes.body.data.records[0].id).toBe(reindexRes.body.data.id);
    expect(historyRes.body.data.records[0].files).toEqual([]);
    expect(historyRes.body.data.records[0].changedSources).toEqual([]);
    expect(historyRes.body.data.total).toBe(1);
    await app.close();
  });

  it("records the workbench's pending semantic yaml on the reindex history row", async () => {
    projectRoot = await makeProject();
    await mkdir(path.join(projectRoot, "semantic-layer", "demo", "_schema"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "semantic-layer", "demo", "_schema", "chatbi.yaml"),
      `tables:
  ai_intl_ad_daily:
    table: chatbi.ai_intl_ad_daily
    columns:
      - name: date
        type: string
    descriptions:
      ai: Ad daily.
`,
      "utf8"
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const reindexProject = vi.fn(async () => ({
      exitCode: 0,
      stdout: "indexed",
      stderr: ""
    }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return {
        ...actual,
        reindexProject,
        validateSource: vi.fn(async () => ({
          ok: true,
          exitCode: 0,
          stdout: "Valid semantic-layer source",
          stderr: "",
          issues: []
        }))
      };
    });

    const app = await buildFreshServer();
    await app.ready();
    await request(app.server)
      .post("/api/sources/demo/chatbi/ai_intl_ad_daily/import")
      .send({
        dryRun: false,
        acknowledgeQueryBindRisk: true,
        yaml: `name: ai_intl_ad_daily
table: chatbi.ai_intl_ad_daily
grain:
  - date
measures:
  - name: spend
    expr: sum(spend)
    description: Spend.
`
      })
      .expect(200);
    await request(app.server).post("/api/semantic-assets/reindex").send({}).expect(200);

    const historyRes = await request(app.server).get("/api/semantic-assets/releases").expect(200);
    expect(historyRes.body.data.records[0]).toMatchObject({
      trigger: "webui_manual_reindex",
      connectionIds: ["demo"],
      changedSources: [{ connectionId: "demo", sourceName: "ai_intl_ad_daily" }],
      files: [
        expect.objectContaining({
          targetPath: "semantic-layer/demo/ai_intl_ad_daily.yaml",
          kind: "semanticSource"
        })
      ]
    });
    expect(historyRes.body.data.records[0].files[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    const diffRes = await request(app.server).get("/api/diff").expect(200);
    expect(diffRes.body.data.files).toEqual([]);
    await app.close();
  });

  it("REQ-0225 P6: a successful manual reindex record is activation-confirmed once admission is aligned", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const reindexProject = vi.fn(async () => ({ exitCode: 0, stdout: "indexed", stderr: "" }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return { ...actual, reindexProject };
    });

    const app = await buildFreshServer();
    await app.ready();
    await request(app.server).post("/api/semantic-assets/reindex").send({}).expect(200);
    const records = (await request(app.server).get("/api/semantic-assets/releases").expect(200)).body.data.records;
    expect(records[0]).toMatchObject({
      trigger: "webui_manual_reindex",
      status: "published",
      activationStatus: "confirmed"
    });
    await app.close();
  });

  it("REQ-0225: a manual reindex over a grain-only semantic change leaves the publish authority proven", async () => {
    projectRoot = await makeProject();
    await mkdir(path.join(projectRoot, "semantic-layer", "demo", "_schema"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "semantic-layer", "demo", "_schema", "chatbi.yaml"),
      `tables:
  ai_intl_ad_daily:
    table: chatbi.ai_intl_ad_daily
    columns:
      - name: date
        type: string
    descriptions:
      ai: Ad daily.
`,
      "utf8"
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const reindexProject = vi.fn(async () => ({ exitCode: 0, stdout: "indexed", stderr: "" }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return {
        ...actual,
        reindexProject,
        validateSource: vi.fn(async () => ({
          ok: true,
          exitCode: 0,
          stdout: "Valid semantic-layer source",
          stderr: "",
          issues: []
        }))
      };
    });

    const app = await buildFreshServer();
    await app.ready();
    await request(app.server)
      .post("/api/sources/demo/chatbi/ai_intl_ad_daily/import")
      .send({
        dryRun: false,
        acknowledgeQueryBindRisk: true,
        yaml: `name: ai_intl_ad_daily
table: chatbi.ai_intl_ad_daily
grain:
  - date
`
      })
      .expect(200);
    await request(app.server).post("/api/semantic-assets/reindex").send({}).expect(200);

    const { readPublishAuthority } = await import("../publish-authority");
    const records = (await request(app.server).get("/api/semantic-assets/releases").expect(200)).body.data.records;
    expect(records[0]).toMatchObject({ trigger: "webui_manual_reindex" });
    expect(records[0].files.length).toBeGreaterThan(0);
    const verdict = await readPublishAuthority(projectRoot);
    expect(verdict, JSON.stringify(verdict)).toMatchObject({ state: "proven" });
    await app.close();
  });

  it("keeps pending files when index sync fails", async () => {
    projectRoot = await makeProject();
    await mkdir(path.join(projectRoot, "semantic-layer", "demo", "_schema"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "semantic-layer", "demo", "_schema", "chatbi.yaml"),
      "tables:\n  ai_intl_ad_daily:\n    columns:\n      - name: date\n        type: string\n",
      "utf8"
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const reindexProject = vi.fn(async () => ({
      exitCode: 1,
      stdout: "",
      stderr: "reindex failed"
    }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return { ...actual, reindexProject, validateSource: vi.fn(async () => ({
        ok: true,
        exitCode: 0,
        stdout: "Valid semantic-layer source",
        stderr: "",
        issues: []
      })) };
    });

    const app = await buildFreshServer();
    await app.ready();
    await request(app.server)
      .post("/api/sources/demo/chatbi/ai_intl_ad_daily/import")
      .send({
        dryRun: false,
        acknowledgeQueryBindRisk: true,
        yaml: "name: ai_intl_ad_daily\ngrain:\n  - date\nmeasures:\n  - name: spend\n    expr: sum(spend)\n    description: Spend.\n"
      })
      .expect(200);
    await request(app.server).post("/api/semantic-assets/reindex").send({}).expect(200);
    const diffRes = await request(app.server).get("/api/diff").expect(200);
    expect(diffRes.body.data.files.map((file: { filePath: string }) => file.filePath)).toContain(
      "semantic-layer/demo/ai_intl_ad_daily.yaml"
    );
    await app.close();
  });

  it("separates a written overlay from a deleted one and leaves mirror-only files in place", async () => {
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-reindex-split-"));
    const contentRoot = path.join(projectRoot, "config");
    const overlayDir = path.join(contentRoot, "semantic-layer", "mysql-aliyun");
    await mkdir(path.join(overlayDir, "_schema"), { recursive: true });
    await mkdir(path.join(projectRoot, "semantic-layer", "mysql-aliyun"), { recursive: true });
    const manifest = `tables:
  ai_intl_ad_daily:
    columns:
      - name: date
        type: string
  ai_intl_country_daily:
    columns:
      - name: date
        type: string
`;
    await writeFile(path.join(overlayDir, "_schema", "chatbi.yaml"), manifest, "utf8");
    await writeFile(path.join(overlayDir, "ai_intl_ad_daily.yaml"), "name: ai_intl_ad_daily\n", "utf8");
    await writeFile(path.join(overlayDir, "ai_intl_country_daily.yaml"), "name: ai_intl_country_daily\n", "utf8");
    await writeFile(
      path.join(projectRoot, "semantic-layer", "mysql-aliyun", "ai_intl_country_daily.yaml"),
      "name: ai_intl_country_daily\n",
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  mysql-aliyun:
    driver: mysql
    host: localhost
    port: 3306
    database: dataforai
    username: sc
    password: inline-secret
    schemas:
      - chatbi
    enabled_tables:
      - chatbi.ai_intl_ad_daily
      - chatbi.ai_intl_country_daily
`,
      "utf8"
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = contentRoot;
    const reindexProject = vi.fn(async () => ({
      exitCode: 0,
      stdout: "indexed",
      stderr: ""
    }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return {
        ...actual,
        reindexProject,
        validateSource: vi.fn(async () => ({
          ok: true,
          exitCode: 0,
          stdout: "Valid semantic-layer source",
          stderr: "",
          issues: []
        }))
      };
    });

    const app = await buildFreshServer();
    await app.ready();
    const removed = await request(app.server)
      .post("/api/connections/mysql-aliyun/schemas/remove")
      .send({ schema: "chatbi", dryRun: false, deleteManifest: true, deleteOverlays: true });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);

    await mkdir(path.join(overlayDir, "_schema"), { recursive: true });
    await writeFile(path.join(overlayDir, "_schema", "chatbi.yaml"), manifest, "utf8");
    await request(app.server)
      .post("/api/sources/mysql-aliyun/chatbi/ai_intl_ad_daily/import")
      .send({
        dryRun: false,
        acknowledgeQueryBindRisk: true,
        yaml: "name: ai_intl_ad_daily\ngrain:\n  - date\nmeasures:\n  - name: spend\n    expr: sum(spend)\n    description: Spend.\n"
      })
      .expect(200);
    await request(app.server).post("/api/semantic-assets/reindex").send({}).expect(200);

    const historyRes = await request(app.server).get("/api/semantic-assets/releases").expect(200);
    const record = historyRes.body.data.records[0];
    expect(record.changedSources).toEqual([
      { connectionId: "mysql-aliyun", sourceName: "ai_intl_ad_daily" }
    ]);
    expect(record.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          targetPath: "semantic-layer/mysql-aliyun/_schema/chatbi.yaml",
          kind: "schemaManifest",
          sha256: expect.stringMatching(/^[0-9a-f]{64}$/)
        }),
        expect.objectContaining({
          targetPath: "semantic-layer/mysql-aliyun/ai_intl_ad_daily.yaml",
          kind: "semanticSource",
          sha256: expect.stringMatching(/^[0-9a-f]{64}$/)
        }),
        expect.objectContaining({
          targetPath: "semantic-layer/mysql-aliyun/ai_intl_country_daily.yaml",
          kind: "semanticSource",
          sha256: "",
          overwritten: false
        })
      ])
    );

    const diffRes = await request(app.server).get("/api/diff").expect(200);
    expect(diffRes.body.data.files).toEqual([]);
    expect(diffRes.body.data.mirrorOnlySemanticFiles).toContain(
      "semantic-layer/mysql-aliyun/ai_intl_country_daily.yaml"
    );
    await expect(access(path.join(overlayDir, "ai_intl_country_daily.yaml"))).rejects.toMatchObject({
      code: "ENOENT"
    });
    await access(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "ai_intl_country_daily.yaml"));
    await app.close();
  });

  it("records a failed manual reindex as reindex_failed and returns 409 when a publish lock is present", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const reindexProject = vi.fn(async () => ({
      exitCode: 0,
      stdout: "indexed",
      stderr: ""
    }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return { ...actual, reindexProject };
    });

    // Drop a synthetic publish lock file and confirm the route short-circuits
    // with the documented `REINDEX_IN_PROGRESS` error envelope.
    const lockDir = path.join(projectRoot, ".ktx-ui");
    await mkdir(lockDir, { recursive: true });
    await writeFile(
      path.join(lockDir, "semantic-publish.lock"),
      JSON.stringify({ validationId: "in-progress", releaseId: "rel_pending" }),
      "utf8"
    );

    const app = await buildFreshServer();
    await app.ready();
    const lockedRes = await request(app.server)
      .post("/api/semantic-assets/reindex")
      .send({})
      .expect(409);

    expect(lockedRes.body.error.code).toBe("REINDEX_IN_PROGRESS");
    // Reindex must not have run while the publish lock was held.
    expect(reindexProject).not.toHaveBeenCalled();

    // Remove the synthetic lock and re-run; this time it should succeed and
    // record a failed (non-zero exit) reindex entry into the history.
    reindexProject.mockResolvedValueOnce({
      exitCode: 1,
      stdout: "",
      stderr: "ktx admin reindex failed"
    });
    const { rm } = await import("node:fs/promises");
    await rm(path.join(lockDir, "semantic-publish.lock"), { force: true });

    const okRes = await request(app.server)
      .post("/api/semantic-assets/reindex")
      .send({})
      .expect(200);
    expect(okRes.body.data.reindex.ok).toBe(false);

    const historyRes = await request(app.server)
      .get("/api/semantic-assets/releases")
      .expect(200);
    expect(historyRes.body.data.records[0]).toMatchObject({
      trigger: "webui_manual_reindex",
      status: "reindex_failed",
      reindex: { ok: false, exitCode: 1 }
    });
    await app.close();
  });

  it("returns release records in newest-first order so the audit page renders latest at the top", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    // The route only writes a single record, so we use the __test export to
    // seed multiple entries with explicit timestamps and verify the API
    // returns them sorted by `createdAt` descending.
    const { __test } = await import("../semantic-assets");
    const baseRecord = {
      actor: "local-admin",
      status: "published" as const,
      trigger: "webui_publish" as const,
      connectionIds: [],
      files: [],
      changedSources: [],
      validation: { ok: true, results: [] },
      reindex: { ok: true, exitCode: 0, stdout: "", stderr: "" }
    };
    await __test.appendReleaseRecord(projectRoot, {
      ...baseRecord,
      id: "rel_old",
      createdAt: "2026-07-31T01:00:00.000Z"
    });
    await __test.appendReleaseRecord(projectRoot, {
      ...baseRecord,
      id: "rel_new",
      createdAt: "2026-07-31T05:00:00.000Z"
    });
    await __test.appendReleaseRecord(projectRoot, {
      ...baseRecord,
      id: "rel_mid",
      createdAt: "2026-07-31T03:00:00.000Z"
    });

    const app = await buildFreshServer();
    await app.ready();
    const res = await request(app.server)
      .get("/api/semantic-assets/releases")
      .expect(200);
    const ids = res.body.data.records.map((r: { id: string }) => r.id);
    expect(ids).toEqual(["rel_new", "rel_mid", "rel_old"]);
    expect(res.body.data.total).toBe(3);
    await app.close();
  });

  it("filters, paginates, and exports publish history CSV (Spec 113)", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { __test } = await import("../semantic-assets");
    const base = {
      actor: "local-admin",
      connectionIds: [] as string[],
      files: [] as [],
      changedSources: [] as [],
      validation: { ok: true, results: [] as [] }
    };
    await __test.appendReleaseRecord(projectRoot, {
      ...base,
      id: "rel_pub",
      createdAt: "2026-07-31T05:00:00.000Z",
      status: "published",
      trigger: "webui_publish",
      reindex: { ok: true, exitCode: 0, stdout: "", stderr: "" }
    });
    await __test.appendReleaseRecord(projectRoot, {
      ...base,
      id: "idx_fail",
      createdAt: "2026-07-31T04:00:00.000Z",
      status: "reindex_failed",
      trigger: "webui_manual_reindex",
      reindex: { ok: false, exitCode: 1, stdout: "", stderr: "boom" }
    });
    await __test.appendReleaseRecord(projectRoot, {
      ...base,
      id: "rel_old_pub",
      createdAt: "2026-06-01T00:00:00.000Z",
      status: "published",
      trigger: "webui_publish",
      actor: "other-admin",
      reindex: { ok: true, exitCode: 0, stdout: "", stderr: "" }
    });

    const app = await buildFreshServer();
    await app.ready();

    const filtered = await request(app.server)
      .get("/api/semantic-assets/releases")
      .query({ trigger: "webui_publish", limit: 1, offset: 0 })
      .expect(200);
    expect(filtered.body.data.total).toBe(2);
    expect(filtered.body.data.records).toHaveLength(1);
    expect(filtered.body.data.records[0].id).toBe("rel_pub");

    const reindexFailed = await request(app.server)
      .get("/api/semantic-assets/releases")
      .query({ reindexStatus: "failed" })
      .expect(200);
    expect(reindexFailed.body.data.total).toBe(1);
    expect(reindexFailed.body.data.records[0].id).toBe("idx_fail");

    const csvRes = await request(app.server)
      .get("/api/semantic-assets/releases/export.csv")
      .query({ trigger: "webui_manual_reindex" })
      .expect(200);
    expect(csvRes.headers["content-type"]).toMatch(/text\/csv/);
    expect(csvRes.headers["content-disposition"]).toMatch(/publish-history-\d{8}-\d{6}\.csv/);
    const csv = String(csvRes.text);
    expect(csv.split("\n")[0]).toBe(
      "序号,发布时间,发布状态,触发方式,操作人,变更范围,规模,重建索引状态,发布 ID"
    );
    expect(csv).toContain("WebUI 强制重建索引");
    expect(csv).toContain("idx_fail");
    expect(csv).not.toContain("rel_pub");

    await app.close();
  });
});
