import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ktxMcpReload = vi.hoisted(() => ({
  reloadKtxMcpAfterConfigWrite: vi.fn(async () => ({ status: "reloaded", detail: "ok" })),
  reloadKtxMcpExecutionRuntime: vi.fn(async () => ({ status: "reloaded", detail: "ok" }))
}));

vi.mock("../ktx-mcp-reload.js", () => ktxMcpReload);

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousEvalDb: string | undefined;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req030-025-publish-"));
  await writeFile(
    path.join(root, "ktx.yaml"),
    "connections:\n  demo:\n    driver: mysql\n    schemas:\n      - chatbi\n",
    "utf8"
  );
  await mkdir(path.join(root, "semantic-layer", "demo", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "semantic-layer", "demo", "_schema", "chatbi.yaml"),
    "tables: {}\n",
    "utf8"
  );
  await mkdir(path.join(root, "wiki", "asset"), { recursive: true });
  await writeFile(
    path.join(root, "wiki", "asset", "req030-025-smoke.md"),
    "# 资产域发布 smoke 夹具\n",
    "utf8"
  );
  await mkdir(path.join(root, ".ktx-ui", "eval"), { recursive: true });
  return root;
}

beforeEach(() => {
  vi.resetModules();
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousEvalDb = process.env.LUCY_EVAL_DB;
  vi.clearAllMocks();
});

afterEach(async () => {
  const { resetEvalDb } = await import("../eval/db");
  resetEvalDb();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousEvalDb === undefined) delete process.env.LUCY_EVAL_DB;
  else process.env.LUCY_EVAL_DB = previousEvalDb;
  if (projectRoot) {
    await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe("REQ-030-025 SC-08 — publish success path maps domains and enqueues advisory smoke", () => {
  it("returns real evalDomains and records skipped_empty_active_set without creating a run", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_EVAL_DB = path.join(projectRoot, ".ktx-ui", "eval", "smoke.sqlite");

    const reindexProject = vi.fn(async () => ({ exitCode: 0, stdout: "indexed", stderr: "" }));
    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return { ...actual, reindexProject };
    });

    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();

    const diffRes = await request(app.server).get("/api/diff").expect(200);
    expect(diffRes.body.data.evalDomains).toContain("asset");
    expect(diffRes.body.data.evalDomains).not.toContain("all");
    expect(diffRes.body.data.evalDomains).not.toContain("req030-025-smoke");

    const res = await request(app.server).post("/api/semantic-assets/reindex").send({}).expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.reindex.ok).toBe(true);
    expect(res.body.data.evalDomains).toContain("asset");
    expect(res.body.data.publishSmoke).toMatchObject({
      domains: expect.arrayContaining(["asset"]),
      enqueued: [],
      skipped: expect.arrayContaining([
        expect.objectContaining({ domain: "asset", reason: "skipped_empty_active_set" })
      ])
    });

    const db = await (await import("../eval/db")).getEvalDb();
    const runCount = db.prepare("SELECT COUNT(*) AS n FROM eval_run").get() as { n: number };
    expect(runCount.n).toBe(0);
    const events = db.prepare("SELECT * FROM eval_publish_smoke_event WHERE domain = 'asset'").all() as Array<{
      domain: string;
      trigger: string;
      status: string;
    }>;
    expect(events.some((event) => event.trigger === "publish_smoke" && event.status === "skipped_empty_active_set")).toBe(true);

    await app.close();
  });
});
