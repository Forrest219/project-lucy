/**
 * REQ-0225 P3 — the publish authority's fail-closed verdict was invisible: the
 * data plane only ever said `definition_or_generation_unavailable`. A read-only
 * status endpoint names the reason and the recovery action. It never recovers
 * anything by itself.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-authority-status-"));
  await writeFile(
    path.join(root, "ktx.yaml"),
    "connections:\n  customer-db:\n    driver: mysql\n    schemas:\n      - chatbi\n",
    "utf8"
  );
  await mkdir(path.join(root, "semantic-layer", "customer-db", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "semantic-layer", "customer-db", "_schema", "chatbi.yaml"),
    "tables: {}\n",
    "utf8"
  );
  return root;
}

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
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("GET /api/semantic-assets/publish-authority", () => {
  it("names the reason and the recovery action when no proven baseline exists, without recovering", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();

    const res = await request(app.server).get("/api/semantic-assets/publish-authority").expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data).toMatchObject({
      state: "unavailable",
      reason: "baseline_missing",
      action: "run_sync_index"
    });
    expect(String(res.body.data.hint)).toContain("同步索引");
    // Read-only: asking must not create a baseline.
    const again = await request(app.server).get("/api/semantic-assets/publish-authority").expect(200);
    expect(again.body.data.state).toBe("unavailable");
    await app.close();
  });

  it("reports proven after a successful sync", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const reindexProject = vi.fn(async () => ({ exitCode: 0, stdout: "indexed", stderr: "" }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return { ...actual, reindexProject };
    });
    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();
    await request(app.server).post("/api/semantic-assets/reindex").send({}).expect(200);

    const res = await request(app.server).get("/api/semantic-assets/publish-authority").expect(200);
    expect(res.body.data).toMatchObject({ state: "proven" });
    expect(typeof res.body.data.generation).toBe("number");
    expect(res.body.data.reason).toBeUndefined();
    await app.close();
  });

  it("REQ-0225 reproduction: >100 later release records after a sync do not evict the evidence (release_missing)", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const reindexProject = vi.fn(async () => ({ exitCode: 0, stdout: "indexed", stderr: "" }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return { ...actual, reindexProject };
    });
    const { buildServer } = await import("../index");
    const { recordManualReindex } = await import("../semantic-assets");
    const app = await buildServer();
    await app.ready();
    await request(app.server).post("/api/semantic-assets/reindex").send({}).expect(200);
    expect((await request(app.server).get("/api/semantic-assets/publish-authority")).body.data.state).toBe("proven");

    // The field pattern: ~100 Manifest uploads append records, none advances the baseline.
    for (let i = 0; i < 105; i += 1) {
      await recordManualReindex(projectRoot, { force: false, reindex: { ok: true, exitCode: 0, stdout: "", stderr: "" } });
    }

    const res = await request(app.server).get("/api/semantic-assets/publish-authority").expect(200);
    expect(res.body.data, JSON.stringify(res.body.data)).toMatchObject({ state: "proven" });
    await app.close();
  });
});
