import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuditDb, resetAuditDbForTests } from "../admin/audit.js";
import { closeAuditDb, getAuditDatabase, writeLog } from "../proxy/audit.js";
import { parse as parseYaml } from "yaml";
import { loadDeclaredJoinEdges } from "../proxy/source-join-graph.js";
import { previewSourceYamlImport, readSource, writeSourcePatch } from "../semantic-layer.js";
import { summarizeArgsForAudit } from "../proxy/audit-privacy.js";
import { bootstrapEmptyServingGeneration, fieldExposureUiDir, ledgerRelPath, loadServingGeneration, persistServingGeneration,
  resetFieldExposureRuntimeForTests, SERVING_GENERATION_FILENAME, sourceKey } from "../proxy/field-exposure.js";
import { buildTestLedgerText } from "../proxy/field-exposure-publish.js";
import { decideJoinSuggestion, readJoinSuggestions } from "../join-suggestions.js";
import { writeJoinCandidates } from "../joins-sidecar.js";
import { invalidateContentPathsCache } from "../paths.js";
import { systemActor } from "../security/request-actor.js";
import { __test, publishSemanticAssets, validateSemanticAssets } from "../semantic-assets.js";

const manifest = `tables:
  orders:
    table: sales.orders
    columns:
      - { name: id, type: number, pk: true }
      - { name: customer_id, type: number }
    foreignKeys:
      - { fromColumn: customer_id, toTable: customers, toColumn: id, constraintName: customer_fk }
  customers:
    table: sales.customers
    columns:
      - { name: id, type: number, pk: true }
`;
const scope = { conn: "retail", schema: "sales", table: "orders" };
const actor = systemActor("test-governor");
let root: string;
let file: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-join-"));
  file = path.join(root, "semantic-layer/retail/_schema/sales.yaml");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, manifest);
  await writeFile(path.join(root, "ktx.yaml"), `connections:
  retail:
    driver: mysql
    schemas: [sales]
    enabled_tables: [sales.orders, sales.customers]
`);
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_CONTENT_ROOT", ".");
  vi.stubEnv("LUCY_AUDIT_DB", path.join(root, ".ktx-ui/audit.sqlite"));
  invalidateContentPathsCache();
});
afterEach(async () => {
  resetAuditDbForTests();
  closeAuditDb();
  resetFieldExposureRuntimeForTests();
  invalidateContentPathsCache();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

async function decision() {
  const { suggestions, revision } = await readJoinSuggestions(root, scope);
  return { revision, id: suggestions[0].id };
}

describe("join recommendations on real local files", () => {
  it("preserves an explicit FK through full Manifest validation and staging", async () => {
    const validated = await validateSemanticAssets(root, {
      files: [{ filename: "sales.yaml", content: manifest }], defaultConnectionId: "retail"
    });
    expect(validated.errors).toEqual([]);
    expect(validated.valid).toBe(true);
    const staged = await __test.readSnapshot(root, validated.validationId);
    expect(staged?.files[0].content).toBe(manifest);
    expect((await readJoinSuggestions(root, scope)).suggestions[0].evidence).toContain("foreign_key");
  });

  it("reads only unique successful, complete, same-connection query audit records through the native audit writer", async () => {
    const sql = "SELECT o.id FROM sales.orders o JOIN sales.customers c ON o.customer_id = c.id WHERE c.id = 33688";
    const log = (id: string, conn: string, outcome: "ok" | "error", extra = 0) => writeLog({
      ts: new Date().toISOString(), userId: "unit", requestId: id, durationMs: 10,
      argsSummary: summarizeArgsForAudit("lucy_query", { connectionId: conn, measures: ["orders.sales"] }),
      tool: "lucy_query", outcome, sqlText: sql, sqlOriginalBytes: Buffer.byteLength(sql) + extra
    });
    await log("a", "retail", "ok");
    await log("b", "retail", "error");
    await log("c", "other", "ok");
    await log("d", "retail", "ok", 1);
    const before = await readJoinSuggestions(root, scope);
    expect(before.auditUnavailable).toBe(false);
    expect(before.suggestions[0].evidence).not.toContain("audit_sql");
    await log("e", "retail", "ok");
    // A string prefilter is not proof of a valid edge. Do not let 256 false
    // positives consume the 2,000-record window before reaching the valid pair.
    // Populate the same 256 distinct misses through the native writer in bounded
    // batches. Each batch drains before the next, and all writes precede the read.
    for (let offset = 0; offset < 256; offset += 16) {
      await Promise.all(Array.from({ length: 16 }, (_, index) => writeLog({
        ts: new Date().toISOString(), userId: "unit", requestId: "miss" + (offset + index), durationMs: 10,
        argsSummary: summarizeArgsForAudit("lucy_query", { connectionId: "retail", measures: ["orders.sales"] }),
        tool: "lucy_query", outcome: "ok", sqlText: "SELECT joined_at FROM orders", sqlOriginalBytes: 28
      })));
    }
    const result = await readJoinSuggestions(root, scope);
    expect(result.suggestions[0].evidence).toContain("audit_sql");
    expect(JSON.stringify(result)).not.toContain("33688");
  });

  it("removes exposed keys immediately on generation change and rejects stale decisions", async () => {
    const d = await decision();
    const serving = bootstrapEmptyServingGeneration("trim");
    const key = sourceKey("retail", "sales", "orders");
    serving.expectedSetLoad.set.add(key);
    serving.expectedSetLoad.expectedSetRequired = true;
    serving.exposureLedgersBySource.set(key, buildTestLedgerText({ connectionId: "retail", schema: "sales", sourceName: "orders" }, ["customer_id"]));
    await persistServingGeneration(serving, { projectRoot: root });
    expect((await readJoinSuggestions(root, scope)).suggestions).toEqual([]);
    await expect(decideJoinSuggestion(root, scope, d, "accept", actor)).rejects.toMatchObject({ statusCode: 409 });
    expect(await readFile(file, "utf8")).toBe(manifest);
  });

  it("matches the catalog SQL Server case-insensitive enabled-table policy", async () => {
    const ktx = path.join(root, "ktx.yaml");
    const config = (await readFile(ktx, "utf8")).replace("mysql", "sqlserver")
      .replace("sales.orders, sales.customers", "SALES.Orders, SALES.Customers");
    await writeFile(ktx, config);
    expect((await readJoinSuggestions(root, scope)).suggestions).toHaveLength(1);
  });

  it("does not replace the pinned MCP generation on missing or broken exposure files", async () => {
    const serving = bootstrapEmptyServingGeneration("active");
    serving.expectedSetLoad.expectedSetRequired = true;
    await persistServingGeneration(serving, { projectRoot: root });
    const activeFile = path.join(await fieldExposureUiDir(root), SERVING_GENERATION_FILENAME);
    await rm(activeFile);
    await expect(readJoinSuggestions(root, scope)).rejects.toMatchObject({ code: "JOIN_EXPOSURE_UNAVAILABLE" });
    expect(await loadServingGeneration({ projectRoot: root })).toBe(serving);
    await writeFile(activeFile, "{");
    await expect(readJoinSuggestions(root, scope)).rejects.toMatchObject({ code: "JOIN_EXPOSURE_UNAVAILABLE" });
    expect(await loadServingGeneration({ projectRoot: root })).toBe(serving);
  });

  it("refuses append to a YAML sequence shared with another table", async () => {
    const shared = manifest.replace("    foreignKeys:", "    joins: &empty []\n    foreignKeys:") +
      "    joins: *empty\n";
    await writeFile(file, shared);
    await expect(decideJoinSuggestion(root, scope, await decision(), "accept", actor))
      .rejects.toMatchObject({ code: "JOIN_SHARED_YAML" });
    expect(await readFile(file, "utf8")).toBe(shared);
  });

  it("retains only the selected edge even after the original signal disappears", async () => {
    const d = await decision();
    await expect(decideJoinSuggestion(root, scope, d, "keep", actor)).resolves.toMatchObject({ kept: true });
    await writeJoinCandidates(root, []);
    await writeFile(file, manifest.replace(/    foreignKeys:.*?  customers:/s, "  customers:").replaceAll(", pk: true", ""));
    const stored = await readJoinSuggestions(root, scope);
    expect(stored.suggestions).toEqual([expect.objectContaining({ id: d.id, relationship: null, evidence: ["stored"] })]);
    await expect(decideJoinSuggestion(root, scope, { ...d, revision: stored.revision }, "accept", actor))
      .rejects.toMatchObject({ code: "JOIN_CARDINALITY_UNKNOWN" });
  });

  it("restores prior decisions when completing the audit fails", async () => {
    await decideJoinSuggestion(root, scope, await decision(), "keep", actor);
    const db = await getAuditDatabase();
    db.exec(`CREATE TRIGGER fail_ignore BEFORE UPDATE ON config_change_log
      WHEN OLD.source = 'join_suggestion_ignore' AND NEW.write_status = 'committed'
      BEGIN SELECT RAISE(ABORT, 'terminal unavailable'); END;`);
    await expect(decideJoinSuggestion(root, scope, await decision(), "ignore", actor)).rejects.toThrow();
    expect((await readJoinSuggestions(root, scope)).suggestions[0].evidence).toContain("stored");
    expect(db.prepare("SELECT write_status FROM config_change_log WHERE source = 'join_suggestion_ignore'").get())
      .toMatchObject({ write_status: "rolled_back" });
  });

  it("persists an audited ignore independently of legacy sidecar replacement", async () => {
    const d = await decision();
    await decideJoinSuggestion(root, scope, d, "ignore", actor);
    await writeJoinCandidates(root, []);
    expect((await readJoinSuggestions(root, scope)).suggestions).toEqual([]);
    const db = await getAuditDatabase();
    expect(db.prepare("SELECT actor, write_status FROM config_change_log WHERE source = 'join_suggestion_ignore'").get())
      .toMatchObject({ actor: "test-governor", write_status: "committed" });
    await writeFile(path.join(root, ".ktx-ui/ignored-joins.json"), "{}");
    await expect(readJoinSuggestions(root, scope)).rejects.toMatchObject({ code: "JOIN_HISTORY_UNAVAILABLE" });
  });

  it("keeps drafts private after unrelated manual edits, excludes them from the MCP graph and rejects duplicate writes", async () => {
    await decideJoinSuggestion(root, scope, await decision(), "accept", actor);
    const detail = await readSource(root, scope.conn, scope.schema, scope.table);
    expect(detail.pendingJoins).toMatchObject([{ to: "customers", on: "orders.customer_id = customers.id" }]);
    expect(detail.model.joins).toEqual([]);
    expect(detail.rawYaml).not.toContain("x_lucy_pending_joins");
    expect(detail.rawYaml).not.toContain("orders.customer_id = customers.id");
    expect((await readJoinSuggestions(root, scope)).suggestions).toEqual([]);
    const checkGraph = () => loadDeclaredJoinEdges([{ connectionId: scope.conn, schema: scope.schema, sourceName: scope.table, physicalTable: "sales.orders" }]);
    expect(await checkGraph()).toEqual([]);
    const duplicate = { to: "customers", on: "customers.id = orders.customer_id", relationship: "many_to_one", source: "manual" } as const;
    await expect(writeSourcePatch(root, scope.conn, scope.schema, scope.table, { joins: [duplicate] }, actor))
      .rejects.toMatchObject({ code: "JOIN_ALREADY_PENDING" });
    await expect(previewSourceYamlImport(root, scope.conn, scope.schema, scope.table,
      JSON.stringify({ table: "sales.orders", joins: [duplicate] }))).rejects.toMatchObject({ code: "JOIN_ALREADY_PENDING" });
    await writeSourcePatch(root, scope.conn, scope.schema, scope.table, { tableDescription: "updated" }, actor);
    const record = parseYaml(await readFile(file, "utf8")).tables.orders;
    expect(record.joins).toBeUndefined();
    expect(record.x_lucy_pending_joins).toHaveLength(1);
    expect(await checkGraph()).toEqual([]);
    const db = await getAuditDatabase();
    expect(db.prepare("SELECT actor, write_status FROM config_change_log WHERE source = 'join_suggestion_accept'").get())
      .toMatchObject({ actor: "test-governor", write_status: "committed" });
  });

  it("rolls back the draft when its terminal audit cannot be stored", async () => {
    const db = await getAuditDb();
    db.exec(`CREATE TRIGGER fail_draft BEFORE UPDATE ON config_change_log
      WHEN OLD.source = 'join_suggestion_accept' AND NEW.write_status = 'committed'
      BEGIN SELECT RAISE(ABORT, 'terminal unavailable'); END;`);
    await expect(decideJoinSuggestion(root, scope, await decision(), "accept", actor)).rejects.toThrow();
    expect(await readFile(file, "utf8")).toBe(manifest);
    expect(db.prepare("SELECT write_status FROM config_change_log WHERE source = 'join_suggestion_accept'").get())
      .toMatchObject({ write_status: "rolled_back" });
  });

  it("re-evaluates under lock, never overwrites concurrent edits and accepts exactly once", async () => {
    const d = await decision();
    await expect(decideJoinSuggestion(root, scope, { ...d, on: "arbitrary" }, "accept", actor)).rejects.toMatchObject({ statusCode: 400 });
    await writeFile(file, manifest + "# concurrent change\n");
    await expect(decideJoinSuggestion(root, scope, d, "accept", actor)).rejects.toMatchObject({ statusCode: 409 });
    const current = await decision();
    await expect(decideJoinSuggestion(root, scope, current, "accept", actor)).resolves.toMatchObject({ saved: true, activated: false });
    const content = await readFile(file, "utf8");
    expect(content).toContain("orders.customer_id = customers.id");
    expect(content).toContain("concurrent change");
    await expect(decideJoinSuggestion(root, scope, current, "accept", actor)).rejects.toMatchObject({ statusCode: 409 });
    expect(await readFile(file, "utf8")).toBe(content);
  });
});

describe("Manifest join exposure contract", () => {
  const qualified = manifest.replace("    foreignKeys:", `    joins:
      - { to: customers, "on": "orders.customer_id = customers.id", relationship: many_to_one, source: formal }
    foreignKeys:`);
  const upload = (content: string) => ({ filename: "sales.yaml", content });
  const trim = (sourceName = "orders", column = "customer_id") => ({
    filename: sourceName + ".yaml",
    content: buildTestLedgerText({ connectionId: "retail", schema: "sales", sourceName }, [column])
  });
  const validate = (...files: ReturnType<typeof trim>[]) => validateSemanticAssets(root, { files, defaultConnectionId: "retail" });

  it.each([["orders", "customer_id"], ["customers", "id"]])("rejects a ledger-only change on %s after accepting a join", async (table, column) => {
    await decideJoinSuggestion(root, scope, await decision(), "accept", actor);
    const result = await validate(trim(table, column));
    expect(result.valid).toBe(false);
    expect(result.errors).toContainEqual(expect.objectContaining({
      code: "CONTRACT_VIOLATION", message: expect.stringContaining(table + "." + column)
    }));
    expect(await __test.readSnapshot(root, result.validationId)).toBeFalsy();
  });

  it("combines incoming files with pending replacements taking precedence over disk", async () => {
    expect((await validate(trim(), upload(qualified))).valid).toBe(false);
    expect((await validate(upload(qualified), trim("customers", "id"))).valid).toBe(false);
    await writeFile(file, qualified);
    expect((await validate(trim(), upload(manifest))).valid).toBe(true);
    expect((await validate(trim("orders", "id"))).valid).toBe(true);
    expect((await validate(trim(), upload(qualified.replace("source: formal", "source: candidate")))).valid).toBe(true);
    // REQ-0199 B1 applies to every explicit reference, even when AJ would
    // never infer a relationship from that expression.
    const nonEquality = qualified.replace(" = customers.id", " IS NULL");
    const blocked = await validate(trim(), upload(nonEquality));
    expect(blocked.valid).toBe(false);
    expect(blocked.errors).toContainEqual(expect.objectContaining({
      code: "CONTRACT_VIOLATION",
      filePath: "semantic-layer/retail/_schema/sales.yaml",
      message: expect.stringMatching(/orders\.customer_id.*tables\.orders\.joins\[0\]\.on/)
    }));
    expect((await validate(trim(), upload(nonEquality.replace("orders.customer_id", "orders.id")))).valid).toBe(true);
  });

  it("rejects creation, removal, modification and early promotion of private drafts via full Manifest uploads", async () => {
    const draft = qualified.replace("    joins:", "    x_lucy_pending_joins:");
    expect((await validate(upload(draft))).valid).toBe(false);
    await writeFile(file, draft);
    expect((await validate(upload(manifest))).valid).toBe(false);
    expect((await validate(upload(draft.replace("many_to_one", "one_to_one")))).valid).toBe(false);
    expect((await validate(upload(draft.replace("    foreignKeys:", `    joins:
      - { to: customers, "on": "customers.id = orders.customer_id" }
    foreignKeys:`)))).valid).toBe(false);
    expect((await validate(upload(draft + "# edit\n"))).valid).toBe(true);
  });

  it("catches a pending reverse equality against an existing target ledger", async () => {
    const ledger = path.join(root, ledgerRelPath(scope.conn, "customers"));
    await mkdir(path.dirname(ledger), { recursive: true });
    await writeFile(ledger, trim("customers", "id").content);
    const result = await validate(upload(qualified.replace("orders.customer_id = customers.id", "customers.id = orders.customer_id")));
    expect(result.valid).toBe(false);
    expect(result.errors[0].message).toContain("customers.id");
  });

  it("re-checks a ledger-only publish when the Manifest changes after validation", async () => {
    const initial = await validate(trim());
    expect(initial.valid).toBe(true);
    await writeFile(file, qualified);
    const reindexImpl = vi.fn();
    await expect(publishSemanticAssets(root, { validationId: initial.validationId, confirmOverwrite: true },
      { reindexImpl })).rejects.toMatchObject({ code: "VALIDATION_GATE_FAILED", message: expect.stringContaining("orders.customer_id") });
    expect(reindexImpl).not.toHaveBeenCalled();
    await expect(readFile(path.join(root, ledgerRelPath(scope.conn, "orders")))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reports the manual workbench conflict and stops reindex before activation", async () => {
    const ledger = path.join(root, ledgerRelPath(scope.conn, "customers"));
    await mkdir(path.dirname(ledger), { recursive: true });
    await writeFile(ledger, trim("customers", "id").content);
    await writeFile(file, qualified);
    const { buildServer } = await import("../index.js");
    const app = await buildServer();
    try {
      const preview = await app.inject({ method: "POST", url: "/api/validate-changed", payload: {} });
      expect(preview.statusCode).toBe(200);
      expect(preview.json().data.results).toContainEqual(expect.objectContaining({
        table: "orders", validation: expect.objectContaining({ ok: false, stderr: expect.stringContaining("customers.id") })
      }));
      const publish = await app.inject({ method: "POST", url: "/api/semantic-assets/reindex", payload: {} });
      expect(publish.statusCode).toBe(409);
      expect(publish.json().error).toMatchObject({ code: "VALIDATION_GATE_FAILED", message: expect.stringContaining("customers.id") });
    } finally {
      await app.close();
    }
  }, 20_000);
});
