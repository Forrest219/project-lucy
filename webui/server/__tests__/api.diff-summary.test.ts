// REQ-0150 — the light pending summary for the /overview "待处理事项" region.
//
// Coverage:
//  - `/api/diff-summary` returns count + digest on the SAME snapshot
//    generation as the full `/api/diff` (parity contract).
//  - The light path NEVER reads per-file diff evidence — asserted with a spy
//    on `readPublishEvidence` (the evidence-read entry that
//    `buildPendingChangedFiles` drives per file). The full path is kept as a
//    control so the spy is proven not to be a no-op.
//  - The full `/api/diff` still returns a non-empty diff body when a
//    comparable proven baseline exists (the workbench is not hollowed out).
//  - SC-05: both paths answer `Content-Encoding` when the client accepts
//    gzip/br, regardless of payload size.

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  advancePublishBaseline,
  capturePublishConsumption
} from "../publish-workbench-state";

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

const MANIFEST = `tables:
  ai_intl_ad_daily:
    table: chatbi.ai_intl_ad_daily
    columns:
      - name: date
        type: time
`;

const OVERLAY = `name: ai_intl_ad_daily
grain:
  - date
measures:
  - name: spend
    expr: sum(spend)
`;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-diff-summary-"));
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  demo:
    driver: mysql
    schemas:
      - chatbi
    enabled_tables:
      - chatbi.ai_intl_ad_daily
`,
    "utf8"
  );
  await mkdir(path.join(root, "semantic-layer", "demo", "_schema"), { recursive: true });
  await writeFile(path.join(root, "semantic-layer", "demo", "_schema", "chatbi.yaml"), MANIFEST, "utf8");
  await writeFile(path.join(root, "semantic-layer", "demo", "ai_intl_ad_daily.yaml"), OVERLAY, "utf8");
  return root;
}

function mockKtx() {
  vi.doMock("../ktx", async () => {
    const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
    return {
      ...actual,
      reindexProject: vi.fn(async () => ({ exitCode: 0, stdout: "indexed", stderr: "" })),
      validateSource: vi.fn(async () => ({
        ok: true,
        exitCode: 0,
        stdout: "Valid semantic-layer source",
        stderr: "",
        issues: []
      }))
    };
  });
}

async function buildFreshServer() {
  const { buildServer } = await import("../index");
  return buildServer();
}

beforeEach(async () => {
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
    await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe("GET /api/diff-summary", () => {
  it("matches the full /api/diff generation and carries no per-file diff", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    mockKtx();

    const app = await buildFreshServer();
    await app.ready();

    const light = await request(app.server).get("/api/diff-summary").expect(200);
    const full = await request(app.server).get("/api/diff").expect(200);

    expect(light.body.data.pendingFileCount).toBe(full.body.data.files.length);
    expect(light.body.data.pendingDigest).toBe(full.body.data.pendingDigest);
    expect(light.body.data.pendingDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(light.body.data.complete).toBe(true);
    expect(light.body.data.baselineState).toBe("uninitialized");

    const lightText = JSON.stringify(light.body);
    expect(lightText).not.toContain('"files"');
    expect(lightText).not.toContain('"diff"');
    // The contract budget is 8KiB decoded; a real summary is two fields.
    expect(Buffer.byteLength(lightText, "utf8")).toBeLessThanOrEqual(8 * 1024);

    await app.close();
  });

  it("never reads diff evidence on the light path, while the full path does", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    mockKtx();

    // Spy on the evidence-read entry (the read `buildPendingChangedFiles`
    // drives per pending file) and keep it calling through. Same module-namespace
    // spy pattern as event-loop-relief.test.ts.
    const publishImpact = await import("../publish-impact.js");
    const actualReadPublishEvidence = publishImpact.readPublishEvidence;
    const readPublishEvidence = vi
      .spyOn(publishImpact, "readPublishEvidence")
      .mockImplementation(async (...args) => await actualReadPublishEvidence(...args));

    const app = await buildFreshServer();
    await app.ready();

    // The light path answers without touching ANY evidence read.
    await request(app.server).get("/api/diff-summary").expect(200);
    expect(readPublishEvidence).not.toHaveBeenCalled();

    // Control: the same spy on the full path proves it is not a no-op.
    await request(app.server).get("/api/diff").expect(200);
    expect(readPublishEvidence).toHaveBeenCalled();

    await app.close();
  });

  it("keeps a non-empty diff on the full path when a comparable baseline exists", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    mockKtx();

    // Commit the current content as the proven baseline, then edit the file
    // on disk — the pending batch now has a trustworthy previous version.
    const capture = await capturePublishConsumption(projectRoot);
    await advancePublishBaseline(projectRoot, {
      expectedGeneration: 0,
      files: capture.files
    });
    await writeFile(
      path.join(projectRoot, "semantic-layer", "demo", "ai_intl_ad_daily.yaml"),
      `${OVERLAY}  - name: clicks\n    expr: sum(clicks)\n`,
      "utf8"
    );

    const app = await buildFreshServer();
    await app.ready();

    const light = await request(app.server).get("/api/diff-summary").expect(200);
    const full = await request(app.server).get("/api/diff").expect(200);

    expect(light.body.data.pendingFileCount).toBe(1);
    expect(light.body.data.pendingDigest).toBe(full.body.data.pendingDigest);
    const changed = full.body.data.files.find(
      (file: { filePath: string }) => file.filePath === "semantic-layer/demo/ai_intl_ad_daily.yaml"
    );
    expect(changed?.diff).toBeTruthy();
    expect(changed.diff.length).toBeGreaterThan(0);

    await app.close();
  });

  it("reports a zero count on BOTH paths after the baseline consumes the content (CR F-04)", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    mockKtx();

    // Commit the current content as the proven baseline with no edits since:
    // the pending batch is empty on both reads.
    const capture = await capturePublishConsumption(projectRoot);
    await advancePublishBaseline(projectRoot, {
      expectedGeneration: 0,
      files: capture.files
    });

    const app = await buildFreshServer();
    await app.ready();

    const light = await request(app.server).get("/api/diff-summary").expect(200);
    const full = await request(app.server).get("/api/diff").expect(200);

    expect(light.body.data.pendingFileCount).toBe(0);
    expect(full.body.data.files).toHaveLength(0);
    expect(light.body.data.pendingDigest).toBe(full.body.data.pendingDigest);
    expect(light.body.data.complete).toBe(true);

    await app.close();
  });

  it("surfaces an incomplete snapshot instead of a fabricated zero (CR F-03)", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    mockKtx();

    // A damaged baseline is `needs_verification` with an empty change list —
    // the summary must carry that state, not a silent 0 (the
    // publish-workbench-state invariant: an unusable snapshot is never
    // "everything is published").
    const stateDir = path.join(projectRoot, ".ktx-ui", "publish-workbench");
    await mkdir(stateDir, { recursive: true });
    await writeFile(path.join(stateDir, "baseline.json"), "{ not json", "utf8");

    const app = await buildFreshServer();
    await app.ready();

    const light = await request(app.server).get("/api/diff-summary").expect(200);
    expect(light.body.data.complete).toBe(false);
    expect(light.body.data.baselineState).toBe("needs_verification");

    await app.close();
  });
});

describe("REQ-0150 compression (SC-05)", () => {
  it("answers Content-Encoding on both paths when the client accepts gzip/br", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    mockKtx();

    const app = await buildFreshServer();
    await app.ready();

    const lightGzip = await request(app.server)
      .get("/api/diff-summary")
      .set("Accept-Encoding", "gzip")
      .expect(200);
    expect(lightGzip.headers["content-encoding"]).toBe("gzip");
    expect(lightGzip.headers["vary"]).toContain("Accept-Encoding");

    const lightBr = await request(app.server)
      .get("/api/diff-summary")
      .set("Accept-Encoding", "br")
      .expect(200);
    expect(lightBr.headers["content-encoding"]).toBe("br");

    const fullGzip = await request(app.server).get("/api/diff").set("Accept-Encoding", "gzip").expect(200);
    expect(fullGzip.headers["content-encoding"]).toBe("gzip");
    expect(fullGzip.headers["vary"]).toContain("Accept-Encoding");

    const fullBr = await app.inject({ method: "GET", url: "/api/diff", headers: { "accept-encoding": "br" } });
    expect(fullBr.statusCode).toBe(200);
    expect(fullBr.headers["content-encoding"]).toBe("br");
    const { brotliDecompressSync } = await import("node:zlib");
    expect(JSON.parse(brotliDecompressSync(fullBr.rawPayload).toString())).toEqual(fullGzip.body);

    // An explicit `q=0` rejection is honored (CR F-05).
    const rejected = await request(app.server)
      .get("/api/diff-summary")
      .set("Accept-Encoding", "gzip;q=0")
      .expect(200);
    expect(rejected.headers["content-encoding"]).toBeUndefined();

    // superagent sends `Accept-Encoding: gzip, deflate` by default, so the
    // negative case must explicitly opt out with `identity`.
    const plain = await request(app.server)
      .get("/api/diff-summary")
      .set("Accept-Encoding", "identity")
      .expect(200);
    expect(plain.headers["content-encoding"]).toBeUndefined();

    await app.close();
  });
});
