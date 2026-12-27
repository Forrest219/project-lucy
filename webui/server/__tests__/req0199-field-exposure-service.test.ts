import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildServer } from "../index.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getFieldExposure, readExposureContext, setFieldExposureDraft } from "../governance/field-exposure-service.js";
import { GovernanceError } from "../governance/pruning-contract.js";
import { invalidateContentPathsCache } from "../paths.js";
import { isInsidePublishCoordinator } from "../publish-coordinator.js";
import { readPublishBaseline, readPublishPendingSnapshot } from "../publish-workbench-state.js";
import { loadExposureSet, readServingGenerationSnapshot, resetFieldExposureRuntimeForTests } from "../proxy/field-exposure.js";
import { uploadExposureViolations } from "../governance/exposure-publish.js";
import { buildTestLedgerText } from "../proxy/field-exposure-publish.js";
import * as journals from "../semantic-recovery-journal.js";
import { readSchemaColumns } from "../schema-structure.js";
import { reindexProject } from "../ktx.js";

vi.mock("../ktx.js", async importOriginal => ({
  ...await importOriginal<typeof import("../ktx.js")>(),
  reindexProject: vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "" })),
  validateSource: vi.fn(async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "", issues: [] }))
}));
vi.mock("../schema-structure.js", async importOriginal => ({
  ...await importOriginal<typeof import("../schema-structure.js")>(),
  readSchemaColumns: vi.fn(async (_root, _connection, _schema, options) => ({
    status: "ok", columns: ["ID", "customer_id", "amount", "region", "org", "city", "brand", "Empty", "tech"].map(column => ({
      table: options.tables[0], column, dataType: "varchar", nullable: true, primaryKey: false, comment: ""
    }))
  }))
}));

const orders = { connectionId: "demo", schema: "sales", sourceName: "orders" };
const customers = { ...orders, sourceName: "customers" };
const patch = { ...orders, mode: "patch" as const, exclude: ["empty"] };
const manifest = "config/semantic-layer/demo/_schema/sales.yaml";
const ledger = "config/exposure/demo/orders.yaml";
let root: string;
const authorize = vi.fn(async (_connections: string[]) => {});
const ctx = () => ({ projectRoot: root, actor: "owner", authorize });
const file = (rel: string) => path.join(root, rel);
async function put(rel: string, body: string) {
  await mkdir(path.dirname(file(rel)), { recursive: true });
  await writeFile(file(rel), body);
}
const inventory = `tables:
  orders:
    table: sales.orders
    columns:
      - {name: ID, type: number}
      - {name: Empty, type: string}
  customers:
    table: sales.customers
    columns: [{name: ID, type: number}]
`;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-adpp-exposure-"));
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_CONTENT_ROOT", "config");
  vi.stubEnv("LUCY_ACCESS_CONFIG_PATH", "");
  vi.clearAllMocks();
  resetFieldExposureRuntimeForTests();
  invalidateContentPathsCache();
  await put("ktx.yaml", "connections:\n  demo:\n    driver: mysql\n    schemas: [sales]\n    enabled_tables: [sales.orders, sales.customers]\n");
  await put(manifest, inventory);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetFieldExposureRuntimeForTests();
  invalidateContentPathsCache();
  await rm(root, { force: true, recursive: true, maxRetries: 3 });
});

describe("REQ-0199 D1 — governed exposure drafts", () => {
  it("reads the physical inventory including non-Manifest columns and resolves logical aliases without touching serving", async () => {
    await put(manifest, inventory.replace("  orders:", "  purchase:").replace("name: Empty", "name: Empty, visibility: hidden"));
    const local = await readExposureContext(root, orders);
    expect(local.logical.sourceName).toBe("purchase");
    expect(local.hiddenColumns).toEqual(["empty"]);
    expect(vi.mocked(readSchemaColumns)).not.toHaveBeenCalled();
    const before = await getFieldExposure(ctx(), orders);
    expect(before.hasDraft).toBe(false);
    expect(before.inventoryColumns).toHaveLength(9);
    expect(before.exposedColumns).toHaveLength(8);
    expect(before.exposedColumns.map(c => c.name)).not.toContain("Empty");
    expect(before.inventoryColumns.some(c => c.name === "tech")).toBe(true);
    const dry = await setFieldExposureDraft(ctx(), { dryRun: true, targets: [patch] });
    expect(dry.results[0].diff).toEqual({ added: ["Empty"], removed: [] });
    const target = "config/exposure/demo/purchase.yaml";
    await expect(readFile(file(target))).rejects.toMatchObject({ code: "ENOENT" });
    const saved = await setFieldExposureDraft(ctx(), { targets: [{ ...patch, expectedRevision: before.revision }] });
    expect(saved.activated).toBe(false);
    expect(saved.results[0]).toMatchObject({ activeExcluded: [], draftExcluded: ["Empty"], hasDraft: true });
    expect(await getFieldExposure(ctx(), orders)).toEqual(saved.results[0]);
    expect(await readFile(file(target), "utf8")).toContain("sourceName: purchase");
    await expect(readFile(file(".ktx-ui/field-exposure/serving-generation.json"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(file("exposure/demo/purchase.yaml"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(setFieldExposureDraft(ctx(), { targets: [{ ...patch, expectedRevision: before.revision }] }))
      .rejects.toMatchObject({ code: "FIELD_EXPOSURE_REVISION_CHANGED" });
  });

  it("keeps Manifest and overlay visibility separate from ledger drafts in every net projection", async () => {
    await put(manifest, inventory.replace("name: Empty", "name: Empty, visibility: hidden"));
    await put("config/semantic-layer/demo/orders.yaml", `name: orders
table: sales.orders
columns: [{name: TECH, type: string, visibility: hidden}]
`);
    const request = { targets: [{ ...patch, exclude: ["region"] }], idempotencyKey: "visibility" };
    const read = await getFieldExposure(ctx(), orders);
    const dry = await setFieldExposureDraft(ctx(), { ...request, dryRun: true });
    const saved = await setFieldExposureDraft(ctx(), request);
    const replay = await setFieldExposureDraft(ctx(), request);
    for (const view of [read, dry.results[0], saved.results[0], replay.results[0]]) {
      expect(view.inventoryColumns).toHaveLength(9);
      expect(view.exposedColumns.map(c => c.name)).toEqual(["ID", "customer_id", "amount", "region", "org", "city", "brand"]);
      expect(view.activeExcluded).toEqual([]);
    }
    expect(saved.results[0].draftExcluded).toEqual(["region"]);
    expect(saved.results[0].diff).toEqual({ added: ["region"], removed: [] });
  });

  it("reports exact non-secret reference locations for both join ends, policies, measures, dimensions and caliber", async () => {
    await put(manifest, inventory.replace("  customers:", `    measures: [{name: total, expr: 'SUM(orders.amount)'}]
    dimensions: [{name: territory, column: region}]
    x_lucy_pending_joins: [{to: customers, on: 'orders.customer_id = customers.ID', source: formal}]
  customers:`));
    await put("config/semantic-layer/demo/orders.yaml", `name: orders
table: sales.orders
grain: [ID]
segments: {east: {expr: "region = 'Empty'"}}
`);
    await put("webui/config/access.yaml", `row_policy_templates:
  branch: {predicates: [{field: org, op: eq, value: protected_value}]}
roles:
  guard:
    allow:
      tableSelectors:
        - {connection: demo, schema: sales, names: [orders], row_policy: {template: branch}}
        - connection: demo
          names: [orders]
          row_policy:
            version: 2
            any_of: [{all_of: [{field: city, op: eq, value: protected_value}]}]
users: []
`);
    await put("config/caliber-bindings/sales.yaml", `bindingId: sales
status: published
source: orders
connectionId: demo
caliber: {filterFields: [orders.brand]}
`);
    const current = await getFieldExposure(ctx(), orders);
    expect(current.inventoryColumns.filter(c => !c.referenced).map(c => c.name)).toEqual(["Empty", "tech"]);
    expect(current.references).toContainEqual(expect.objectContaining({ column: "org", location: "row_policy_templates.branch.predicates[0].field" }));
    expect(current.references).toContainEqual(expect.objectContaining({ column: "amount", location: "tables.orders.measures[0].expr" }));
    expect(JSON.stringify(current)).not.toContain("protected_value");
    for (const dryRun of [true, false]) {
      const targets = [{ ...patch, exclude: ["amount", "org", "city", "brand", "customer_id", "region"] },
        { ...customers, mode: "replace" as const, excludedColumns: ["ID"] }];
      await expect(setFieldExposureDraft(ctx(), { targets, dryRun })).rejects.toMatchObject({
        statusCode: 409, code: "FIELD_EXPOSURE_REFERENCED", conflicts: expect.arrayContaining([
          expect.objectContaining({ column: "ID", kind: "join", sourceName: "customers" }),
          expect.objectContaining({ column: "customer_id", kind: "join", sourceName: "orders" }),
          expect.objectContaining({ column: "city", kind: "row_policy" }),
          expect.objectContaining({ column: "brand", kind: "caliber" }),
          expect.objectContaining({ column: "region", kind: "dimension" }),
          expect.objectContaining({ column: "amount", kind: "measure" })
        ])
      });
    }
    await expect(readFile(file(ledger))).rejects.toMatchObject({ code: "ENOENT" });
    const candidate = { ...orders, targetPath: ledger.slice(7), kind: "fieldExposure", content: buildTestLedgerText(orders, ["org"]) };
    expect(await uploadExposureViolations(root, [candidate])).toContainEqual(expect.objectContaining({ checkId: "exposure.row_policy.guard.orders.org" }));
    await setFieldExposureDraft(ctx(), { targets: [patch] });
  });

  it("matches scoped selectors without connection on logical and qualified physical names within the declared role", async () => {
    await put(manifest, inventory.replace("  orders:", "  purchase:"));
    await put("webui/config/access.yaml", `roles:
  regional:
    permission_model_version: 2
    allow:
      connections: [DEMO]
      tableSelectors:
        - {schema: SALES, names: [purchase], row_access: scoped, row_policy: {predicates: [{field: region, op: eq, value: A}]}}
        - {schema: sales, names: [sales.ORDERS], row_access: scoped, row_policy: {predicates: [{field: city, op: eq, value: B}]}}
        - {schema: hr, names: [purchase], row_access: scoped, row_policy: {predicates: [{field: Empty, op: eq, value: C}]}}
        - {connection: other, schema: sales, names: [purchase], row_access: scoped, row_policy: {predicates: [{field: tech, op: eq, value: D}]}}
  elsewhere:
    permission_model_version: 2
    allow:
      connections: [other]
      tableSelectors:
        - {schema: sales, names: [purchase], row_access: scoped, row_policy: {predicates: [{field: brand, op: eq, value: E}]}}
users:
  - id: limited
    constraints:
      sources:
        - {connection: demo, schema: sales, names: [sales.orders], predicates: [{field: org, op: eq, value: F}]}
`);
    const current = await getFieldExposure(ctx(), orders);
    expect(current.references.map(r => r.column).sort()).toEqual(["city", "org", "region"]);
    for (const dryRun of [true, false]) {
      await expect(setFieldExposureDraft(ctx(), { dryRun, targets: [{ ...patch, exclude: ["region", "city"] }] }))
        .rejects.toMatchObject({ code: "FIELD_EXPOSURE_REFERENCED", conflicts: expect.arrayContaining([
          expect.objectContaining({ column: "region", location: "roles.regional.allow.tableSelectors[0].row_policy.predicates[0].field" }),
          expect.objectContaining({ column: "city", location: "roles.regional.allow.tableSelectors[1].row_policy.predicates[0].field" })
        ]) });
    }
    const source = { ...orders, sourceName: "purchase" };
    const candidate = { ...source, targetPath: "exposure/demo/purchase.yaml", kind: "fieldExposure", content: buildTestLedgerText(source, ["city"]) };
    expect(await uploadExposureViolations(root, [candidate])).toContainEqual(expect.objectContaining({ checkId: "exposure.row_policy.regional.purchase.city" }));
    await setFieldExposureDraft(ctx(), { targets: [{ ...patch, exclude: ["Empty", "tech", "brand"] }] });
  });

  it("rechecks scope under lock, refuses invalid columns and symlinked roots", async () => {
    authorize.mockImplementationOnce(async () => {}).mockImplementationOnce(async () => {
      expect(isInsidePublishCoordinator(root)).toBe(true);
      throw new GovernanceError(403, "FORBIDDEN", "授权已撤销。");
    });
    await expect(setFieldExposureDraft(ctx(), { targets: [patch] })).rejects.toMatchObject({ statusCode: 403 });
    await expect(setFieldExposureDraft(ctx(), { targets: [{ ...patch, exclude: ["unknown"] }] }))
      .rejects.toMatchObject({ code: "FIELD_EXPOSURE_UNKNOWN_COLUMN" });
    await symlink(file("config/semantic-layer"), file("config/exposure"), "dir");
    await expect(setFieldExposureDraft(ctx(), { targets: [patch] })).rejects.toMatchObject({ code: "FIELD_EXPOSURE_UNAVAILABLE" });
    await expect(readFile(file(ledger))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rolls back the entire batch, including the receipt, then replays without undoing later changes", async () => {
    const batch = { targets: [patch, { ...patch, ...customers }], idempotencyKey: "request-1" };
    const spy = vi.spyOn(journals, "markRecoveryEntryApplied").mockRejectedValueOnce(new Error("private detail"));
    await expect(setFieldExposureDraft(ctx(), batch)).rejects.toMatchObject({ code: "FIELD_EXPOSURE_UNAVAILABLE" });
    spy.mockRestore();
    await expect(readFile(file(ledger))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await journals.listOpenRecoveryJournals(root)).toHaveLength(0);
    const saved = await setFieldExposureDraft(ctx(), batch);
    expect(saved.results.length).toBe(2);
    expect(await setFieldExposureDraft(ctx(), batch)).toEqual(saved);
    await expect(setFieldExposureDraft(ctx(), { ...batch, targets: [patch] }))
      .rejects.toMatchObject({ code: "FIELD_EXPOSURE_IDEMPOTENCY_CONFLICT" });
    const changed = await setFieldExposureDraft(ctx(), { targets: [{ ...patch, include: ["Empty"], exclude: ["tech"] }] });
    const replay = await setFieldExposureDraft(ctx(), batch);
    expect(replay.results[0]).toEqual(changed.results[0]);
    expect(replay.results[0].draftExcluded).toEqual(["tech"]);
  });
});

describe("REQ-0199 publication — public workbench boundaries", () => {
  it("revalidates references at commit, refuses stale or absent confirmation, retains failures and activates both directions", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const post = (url: string, payload: Record<string, unknown>) => ({
        async expect(expected: number) {
          const response = await app.inject({ method: "POST", url, payload });
          expect(response.statusCode, response.body).toBe(expected);
          return { body: response.json() };
        }
      });
      const validate = () => post("/api/validate-changed", {});
      const publish = (pendingDigest?: string) => post("/api/semantic-assets/reindex", { pendingDigest });
      const get = () => getFieldExposure(ctx(), orders);
      await setFieldExposureDraft(ctx(), { targets: [patch] });
      const check = await validate().expect(200);
      expect(check.body.data.results).toContainEqual(expect.objectContaining({
        conn: "demo", schema: "sales", table: "orders", validation: expect.objectContaining({ ok: true })
      }));
      const digest = check.body.data.pendingDigest;
      await publish().expect(409);
      await publish(digest + "x").expect(409);
      // The access file is deliberately outside the workbench digest. An ACL
      // change after preview must still be observed under the publish lock.
      const access = "webui/config/access.yaml";
      await put(access, `roles:
  regional:
    permission_model_version: 2
    allow:
      connections: [demo]
      tableSelectors:
        - {schema: sales, names: [orders], row_access: scoped, row_policy: {predicates: [{field: Empty, op: eq, value: A}]}}
users: []
`);
      const rejected = await validate().expect(200);
      expect(rejected.body.data.results.some((r: { validation: { ok: boolean } }) => !r.validation.ok)).toBe(true);
      await publish(digest).expect(409);
      expect(reindexProject).not.toHaveBeenCalled();
      await put(access, "roles: {}\nusers: []\n");
      vi.mocked(reindexProject).mockResolvedValueOnce({ exitCode: 1, stdout: "", stderr: "index failed" });
      await publish(digest).expect(200);
      expect(await get()).toMatchObject({ activeExcluded: [], draftExcluded: ["Empty"], hasDraft: true });
      expect((await readPublishPendingSnapshot(root)).changes.some(c => c.kind === "field_exposure")).toBe(true);
      await publish(digest).expect(200);
      const active = await get();
      expect(active).toMatchObject({ activeExcluded: ["Empty"], draftExcluded: ["Empty"], hasDraft: false });
      expect(active.exposedColumns.some(c => c.name === "Empty")).toBe(false);
      const serving = await readServingGenerationSnapshot(root);
      expect(loadExposureSet("demo", "sales", "orders", serving).excluded.has("empty")).toBe(true);
      expect((await readPublishPendingSnapshot(root)).changes).toEqual([]);
      await setFieldExposureDraft(ctx(), { targets: [{ ...orders, mode: "replace", excludedColumns: [] }] });
      expect((await get()).diff.removed).toEqual(["Empty"]);
      await publish((await validate().expect(200)).body.data.pendingDigest).expect(200);
      expect(await get()).toMatchObject({ activeExcluded: [], draftExcluded: [], hasDraft: false });
    } finally {
      await app.close();
    }
  }, 30_000);

  it("accepts a versioned empty expected set after clearing the last ledger", async () => {
    const { bootstrapEmptyServingGeneration, persistServingGeneration, readExposurePublicationBase } =
      await import("../proxy/field-exposure.js");
    const serving = bootstrapEmptyServingGeneration("gen-cleared");
    serving.expectedSetLoad.expectedSetRequired = true;
    await persistServingGeneration(serving, { projectRoot: root });
    expect((await readExposurePublicationBase(root)).expectedSetLoad).toMatchObject({
      state: "ready", generationId: "gen-cleared", expectedSetRequired: true, set: new Set()
    });
  });

  it("refuses to overwrite a broken generation with an unrelated upload or manual draft, then recovers", async () => {
    const { activateFieldExposureServingFromSnapshot } = await import("../semantic-assets.js");
    const { armSharedIndexMutationBarrier, sourceKeyFromRef } = await import("../proxy/field-exposure.js");
    const app = buildServer();
    const request = async () => {
      const { pendingDigest } = await readPublishPendingSnapshot(root);
      return app.inject({ method: "POST", url: "/api/semantic-assets/reindex", payload: { pendingDigest } });
    };
    const servingPath = ".ktx-ui/field-exposure/serving-generation.json";
    const expectedPath = ".ktx-ui/field-exposure/expected-ledgers.json";
    const read = (rel: string) => readFile(file(rel), "utf8");
    const b = { ...customers, kind: "fieldExposure" as const, targetPath: "exposure/demo/customers.yaml",
      content: buildTestLedgerText(customers, ["tech"]) };
    try {
      await app.ready();
      await setFieldExposureDraft(ctx(), { targets: [patch] });
      expect((await request()).statusCode).toBe(200);
      await setFieldExposureDraft(ctx(), { targets: [{ ...patch, ...customers, exclude: ["tech"] }] });
      const draft = await read("config/" + b.targetPath);
      const serving = await read(servingPath);
      const expected = await read(expectedPath);
      const original = JSON.parse(serving);
      const previous = JSON.parse(expected);
      const wrongLedger = { [sourceKeyFromRef(orders)]: b.content };
      expect(Object.keys(original.ledgers)).toEqual([sourceKeyFromRef(orders)]);
      const damaged: [string | null, string | null][] = [
        [null, expected], ["{", expected], [serving, null], [serving, "{"],
        [serving, JSON.stringify({ ...previous, generationId: "wrong" })],
        [serving, JSON.stringify({ ...previous, sources: [] })],
        [serving, JSON.stringify({ ...previous, sources: [orders, null] })],
        [JSON.stringify({ ...original, ledgers: {} }), expected],
        [JSON.stringify({ ...original, ledgers: wrongLedger }), expected]
      ];
      for (const [s, e] of damaged) {
        for (const [rel, bytes] of [[servingPath, s], [expectedPath, e]] as const) {
          if (bytes === null) await rm(file(rel), { force: true });
          else await put(rel, bytes);
        }
        expect((await request()).statusCode).toBe(409);
        expect(await uploadExposureViolations(root, [b])).toContainEqual(expect.objectContaining({ checkId: "exposure.unavailable" }));
        expect(await armSharedIndexMutationBarrier({ projectRoot: root, waitMs: 0 })).toBe(false);
        await expect(activateFieldExposureServingFromSnapshot(root, { files: [b] }, "unsafe")).rejects.toThrow("field_exposure_unavailable");
        expect(await read(servingPath).catch(() => null)).toBe(s);
        expect(await read(expectedPath).catch(() => null)).toBe(e);
        expect(await read("config/" + b.targetPath)).toBe(draft);
      }
      expect(reindexProject).toHaveBeenCalledTimes(1);
      await put(servingPath, serving);
      await put(expectedPath, expected);
      expect(await uploadExposureViolations(root, [b])).toEqual([]);
      vi.mocked(reindexProject).mockResolvedValueOnce({ exitCode: 1, stdout: "", stderr: "index failed" });
      expect((await request()).statusCode).toBe(200);
      expect(await getFieldExposure(ctx(), orders)).toMatchObject({ activeExcluded: ["Empty"] });
      expect(await getFieldExposure(ctx(), customers)).toMatchObject({ activeExcluded: [], draftExcluded: ["tech"] });
      expect((await request()).statusCode).toBe(200);
      expect(await getFieldExposure(ctx(), orders)).toMatchObject({ activeExcluded: ["Empty"] });
      expect(await getFieldExposure(ctx(), customers)).toMatchObject({ activeExcluded: ["tech"], hasDraft: false });
      expect((await readServingGenerationSnapshot(root)).expectedSetLoad.set.size).toBe(2);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("retains an unrelated draft across formal publication and startup reconciliation", async () => {
    const {
      beginPublishConsumptionEvidence, commitPublishConsumptionEvidence,
      reconcilePublishWorkbenchAttempts, recordManualReindex
    } = await import("../semantic-assets.js");
    const { alignServingGenerationAfterSharedIndexSuccess } = await import("../proxy/field-exposure.js");
    const { readPublishAttempt } = await import("../publish-workbench-state.js");
    await setFieldExposureDraft(ctx(), { targets: [patch] });
    const capture = await beginPublishConsumptionEvidence(root, "att_test", "other");
    await alignServingGenerationAfterSharedIndexSuccess({ projectRoot: root, generationId: "gen-other" });
    const committed = await commitPublishConsumptionEvidence(root, "att_test", "other", capture);
    expect(committed.advanced).toBe(true);
    const baseline = await readPublishBaseline(root);
    expect(baseline?.files["exposure/demo/orders.yaml"]).toBeNull();
    expect((await readPublishAttempt(root, "att_test"))?.consumedFiles).toEqual(baseline?.files);
    const pending = await readPublishPendingSnapshot(root);
    expect(pending.changes.map(c => c.logicalPath)).toEqual(["exposure/demo/orders.yaml"]);
    const release = await recordManualReindex(root, { force: false, reindex: { ok: true, exitCode: 0 } });
    await beginPublishConsumptionEvidence(root, "att_recovered", release.id);
    await alignServingGenerationAfterSharedIndexSuccess({ projectRoot: root, generationId: "gen-" + release.id });
    expect((await reconcilePublishWorkbenchAttempts(root)).committed).toContain("att_recovered");
    expect((await readPublishAttempt(root, "att_recovered"))?.consumedFiles).toEqual(baseline?.files);
    expect((await readPublishPendingSnapshot(root)).changes.map(c => c.logicalPath)).toEqual(["exposure/demo/orders.yaml"]);
  });
});
