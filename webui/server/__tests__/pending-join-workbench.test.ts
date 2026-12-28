import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { buildServer } from "../index.js";
import { invalidateContentPathsCache } from "../paths.js";
import { resetAuditDbForTests } from "../admin/audit.js";
import { closeAuditDb } from "../proxy/audit.js";
import { resetFieldExposureRuntimeForTests, readServingGenerationSnapshot } from "../proxy/field-exposure.js";
import { listOpenRecoveryJournals } from "../semantic-recovery-journal.js";
import { advancePublishBaseline, capturePublishConsumption, readPublishPendingSnapshot } from "../publish-workbench-state.js";
import { reindexProject } from "../ktx.js";

vi.mock("../ktx.js", async (original) => ({
  ...(await original<typeof import("../ktx.js")>()),
  reindexProject: vi.fn()
}));

const authorManifest = `tables:
  orders:
    table: sales.orders
    columns:
      - { name: id, type: number, pk: true }
      - { name: customer_id, type: number }
    x_lucy_pending_joins:
      - { to: customers, on: "orders.customer_id = customers.id", relationship: many_to_one, source: formal }
  customers:
    table: sales.customers
    columns:
      - { name: id, type: number, pk: true }
`;
let root: string;
let file: string;
let app: ReturnType<typeof buildServer>;
const post = (suffix: string, payload = {}) =>
  app.inject({ method: "POST", url: "/api/" + suffix, payload });

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-join-workbench-"));
  file = path.join(root, "semantic-layer/retail/_schema/sales.yaml");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), `connections:
  retail:
    driver: mysql
    schemas: [sales]
    enabled_tables: [sales.orders, sales.customers]
`);
  await writeFile(file, authorManifest);
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_CONTENT_ROOT", ".");
  vi.stubEnv("LUCY_AUDIT_DB", path.join(root, ".ktx-ui/audit.sqlite"));
  vi.mocked(reindexProject).mockReset();
  invalidateContentPathsCache();
  app = buildServer();
  await app.ready();
});
afterEach(async () => {
  await app?.close();
  resetAuditDbForTests();
  closeAuditDb();
  resetFieldExposureRuntimeForTests();
  invalidateContentPathsCache();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

describe("pending joins through the publish workbench", () => {
  it("requires confirmation of the same Manifest, including an initial baseline", async () => {
    const preview = await post("validate-changed");
    expect(preview.statusCode, preview.body).toBe(200);
    const { results, pendingDigest } = preview.json().data;
    expect(results).toContainEqual(expect.objectContaining({
      table: "orders", validation: expect.objectContaining({ ok: true })
    }));
    expect((await post("semantic-assets/reindex")).statusCode).toBe(409);
    await writeFile(file, authorManifest + "# concurrently edited\n");
    expect((await post("semantic-assets/reindex", { pendingDigest })).statusCode).toBe(409);
    expect(reindexProject).not.toHaveBeenCalled();
    expect(await readFile(file, "utf8")).toBe(authorManifest + "# concurrently edited\n");
  });

  it("keeps the draft on the workbench when a different upload indexes the same bytes", async () => {
    const captured = await capturePublishConsumption(root);
    await advancePublishBaseline(root, { expectedGeneration: 0, files: captured.files });
    const current = await readPublishPendingSnapshot(root);
    expect(current.changes).toContainEqual(expect.objectContaining({
      logicalPath: "semantic-layer/retail/_schema/sales.yaml", changeType: "modified"
    }));
    const preview = await post("validate-changed");
    expect(preview.json().data.results).toContainEqual(expect.objectContaining({ table: "orders" }));
    expect(await readFile(file, "utf8")).toBe(authorManifest);
  });

  it.each(["ok", "nonzero", "throw"])("indexes only promoted bytes under drain and settles %s", async outcome => {
    const { pendingDigest } = (await post("validate-changed")).json().data;
    let mode: string | undefined;
    let during: string | undefined;
    vi.mocked(reindexProject).mockImplementation(async () => {
      mode = (await readServingGenerationSnapshot(root)).admissionMode;
      during = await readFile(file, "utf8");
      if (outcome === "throw") throw new Error("index runner failed");
      return { exitCode: outcome === "ok" ? 0 : 1, stdout: "", stderr: "" };
    });
    const response = await post("semantic-assets/reindex", { pendingDigest });
    expect(reindexProject, response.body).toHaveBeenCalledOnce();
    expect(mode).toBe("DRAINING");
    expect(parse(during!).tables.orders.joins).toEqual(parse(authorManifest).tables.orders.x_lucy_pending_joins);
    expect(during).not.toContain("x_lucy_pending_joins");
    expect(await listOpenRecoveryJournals(root)).toHaveLength(0);
    const snapshot = await readPublishPendingSnapshot(root, undefined, { bypassCache: true });
    expect((await readServingGenerationSnapshot(root)).admissionMode).toBe("OPEN");
    if (outcome === "ok") {
      expect(response.statusCode, response.body).toBe(200);
      expect(await readFile(file, "utf8")).toBe(during);
      expect(snapshot.changes).toHaveLength(0);
    } else {
      expect(await readFile(file, "utf8")).toBe(authorManifest);
      expect(snapshot.pendingDigest).toBe(pendingDigest);
    }
  }, 20_000);
});
