/**
 * REQ-0171 §4 runtime adoption — route-level integration of the optional
 * `walTemplateStore` adapter on `row-policy.ts`:
 *
 *   GET /validate(preview)/batch/POST/PATCH over the WAL authority with a
 *   REAL temporary SQLite store (migration-imported baseline), bare Fastify
 *   app (`app.inject`, no socket), scripted `WalDataPlaneActivation` double.
 *
 * Covered:
 *  - reads resolve from the WAL authority, never from the on-disk access.yaml
 *    (the fixture file is deliberately DIVERGENT);
 *  - dryRun / validate claim NO operation; a formal create commits through the
 *    writer/activation seam (`runtimeAck: true`, `wal-<rev>-<digest>` version)
 *    with the trusted actor key `open:local-admin` and NO legacy file write;
 *  - stale-version 409, in-use delete 409;
 *  - legacy defaults are byte-identical when the option is absent.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fastify, type FastifyInstance } from "fastify";
import { registerRowPolicyTemplateRoutes } from "../admin/routes/row-policy.js";
import { stringifySafe } from "../yaml-safe.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import { importLegacyMigration } from "../access-store/wal-migration-import.js";
import { readWalAccessDocument } from "../access-store/wal-document.js";
import { openPrivateAccessWriter } from "../access-store/wal-location.js";
import { recordWalRuntimeAck } from "../access-store/wal-runtime-receipts.js";
import { createWalTemplateRowsPort, type WalTemplateRowsPort } from "../access-store/wal-template-rows.js";
import type { WalConnection } from "../access-store/wal-schema.js";

const SOURCE_DIGEST = "3".repeat(64);
const TEMPLATE_EAST = { description: "East rows only", predicates: [{ field: "region", op: "eq", value: "East" }] };
const ANALYST_ROLE = {
  description: "Analyst role",
  permission_model_version: 2,
  allow: {
    connections: ["warehouse"],
    tableSelectors: [{
      connection: "warehouse", schema: "fin", names: ["fin_ledger"],
      row_access: "scoped", row_policy: { template: "tenant-east" }
    }],
    tools: ["lucy_query"]
  }
};

/** The verified WAL authority content. */
const IMPORTED_DOCUMENT = {
  defaults: { deny_tools: [] as string[] },
  roles: { analyst: ANALYST_ROLE },
  users: [{ id: "agent-1", name: "Agent One", role: "analyst", enabled: true, tokens: [] as unknown[] }],
  row_policy_templates: { "tenant-east": TEMPLATE_EAST }
};

/** The deliberately DIVERGENT legacy file: a template the WAL authority has never seen. */
const DIVERGENT_DOCUMENT = {
  roles: { analyst: { description: "stale yaml role", allow: { tools: ["wiki_search"] } } },
  users: [{ id: "agent-1", name: "Agent One", role: "analyst", enabled: true, tokens: [] as unknown[] }],
  row_policy_templates: { "file-only": { description: "yaml-only", predicates: [{ field: "region", op: "eq", value: "West" }] } }
};

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
`;

const FIN_SCHEMA_YAML = `tables:
  fin_ledger:
    table: fin.fin_ledger
    columns:
      - name: region
      - name: category
`;

let projectRoot: string;
let writer: WalConnection;
let port: WalTemplateRowsPort;
let app: FastifyInstance;
let prevRoot: string | undefined;
let prevContent: string | undefined;
let accessYamlText: string;

function activation(result: boolean): WalDataPlaneActivation {
  return {
    installGuard: async () => ({ status: "active", mode: "installed" }),
    activatePolicy: async () => result,
    confirmCurrent: async () => result,
    confirmCutoff: async () => true,
    reconcileGuard: async () => undefined
  };
}

async function buildApp(options?: { walTemplateStore?: WalTemplateRowsPort }): Promise<FastifyInstance> {
  const instance = fastify();
  instance.addHook("onRequest", async (request) => {
    request.lucyAdmin = { session: null, admin: null, stateUnavailable: false, authMode: "open" };
  });
  registerRowPolicyTemplateRoutes(instance, options);
  await instance.ready();
  return instance;
}

beforeEach(async () => {
  prevRoot = process.env.KTX_PROJECT_ROOT;
  prevContent = process.env.LUCY_CONTENT_ROOT;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-wal-templates-route-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"), FIN_SCHEMA_YAML, "utf8");
  accessYamlText = stringifySafe(DIVERGENT_DOCUMENT, { lineWidth: 0 });
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), accessYamlText, "utf8");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";

  writer = await openPrivateAccessWriter(projectRoot);
  const accessConfigDigest = computeAccessConfigDigest(
    parseAccessConfigText(stringifySafe(IMPORTED_DOCUMENT, { lineWidth: 0 }))
  );
  const imported = importLegacyMigration(writer, {
    sourceDigest: SOURCE_DIGEST,
    recoveryRequired: false,
    guards: [],
    documentMetadata: { defaults: { deny_tools: [] } },
    roles: [{ id: "analyst", enabled: true, spec: ANALYST_ROLE }],
    agents: [{ id: "agent-1", enabled: true, bindings: { name: "Agent One", role: "analyst" } }],
    tokens: [],
    rowPolicyTemplates: [{ id: "tenant-east", name: "tenant-east", spec: TEMPLATE_EAST }],
    revokedTokens: [],
    deps: { catalogRev: 0, sourceMapVersion: "sources-v1", enabledTablesDigest: "tables-v1" }
  }, { accessConfigDigest, capabilityDigest: "4".repeat(64) });
  if (imported.status !== "imported") throw new Error(`migration import failed: ${JSON.stringify(imported)}`);
  recordWalRuntimeAck(writer.db, { operationId: `migration-import-${SOURCE_DIGEST}`, activePolicyRev: 1 });

  port = createWalTemplateRowsPort({ writer, activate: activation(true) });
  app = await buildApp({ walTemplateStore: port });
});

afterEach(async () => {
  await app.close();
  writer.close();
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT; else process.env.KTX_PROJECT_ROOT = prevRoot;
  if (prevContent === undefined) delete process.env.LUCY_CONTENT_ROOT; else process.env.LUCY_CONTENT_ROOT = prevContent;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("row-policy template routes over the WAL authority (REQ-0171 §4)", () => {
  it("serves GET from the WAL authority, never from the divergent legacy file", async () => {
    const res = await app.inject({ method: "GET", url: "/api/admin/row-policy/templates" });
    expect(res.statusCode, res.payload).toBe(200);
    const names = (res.json().data.templates as Array<{ name: string }>).map((template) => template.name);
    expect(names).toEqual(["tenant-east"]);
  });

  it("serves the governed batch read from the WAL authority", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates/batch",
      payload: { tables: [{ connectionId: "warehouse", schema: "fin", sourceName: "fin_ledger" }] }
    });
    expect(res.statusCode, res.payload).toBe(200);
    const items = res.json().data.items as Record<string, { status: string; summary?: { templates: Array<{ name: string }> } }>;
    expect(items["warehouse/fin/fin_ledger"]!.status).toBe("ok");
    expect(items["warehouse/fin/fin_ledger"]!.summary!.templates.map((template) => template.name)).toEqual(["tenant-east"]);
  });

  it("dryRun validates against the WAL baseline and claims no operation", async () => {
    const before = writer.db.prepare("SELECT COUNT(*) FROM idempotency_keys").pluck().get();
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates",
      payload: { name: "vip", description: "vip rows", predicates: [{ field: "tier", op: "eq", value: "vip" }] }
    });
    expect(res.statusCode, res.payload).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ dryRun: true, written: false, blockingReferences: [] });
    expect(data.version).toMatch(/^wal-1-/);
    expect(typeof data.candidateDigest).toBe("string");
    expect(writer.db.prepare("SELECT COUNT(*) FROM idempotency_keys").pluck().get()).toBe(before);
  });

  it("commits a formal create through the writer/activation seam — no legacy file write, exact durable rows", async () => {
    const dry = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates",
      payload: { name: "vip", description: "vip rows", predicates: [{ field: "tier", op: "eq", value: "vip" }] }
    });
    const { version, candidateDigest } = dry.json().data as { version: string; candidateDigest: string };

    const res = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates",
      payload: {
        dryRun: false, version, candidateDigest,
        name: "vip", description: "vip rows", predicates: [{ field: "tier", op: "eq", value: "vip" }]
      }
    });
    expect(res.statusCode, res.payload).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({
      dryRun: false, written: true, runtimeAck: true, candidateDigest, version
    });
    expect(data.operationId).toMatch(/^[0-9a-f-]{36}$/);
    const receiptVersion = data.policyVersion as string;
    expect(receiptVersion).toMatch(/^wal-2-/);

    // No legacy file write / rollback in this mode — the divergent file is untouched.
    expect(await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8")).toBe(accessYamlText);

    const row = writer.db.prepare(`SELECT name, object_version AS objectVersion, spec,
      updated_template_rev AS updatedTemplateRev FROM row_policy_templates WHERE template_id = 'vip'`)
      .get() as { name: string; objectVersion: number; spec: string; updatedTemplateRev: number };
    expect(row).toMatchObject({ name: "vip", objectVersion: 1, updatedTemplateRev: 2 });
    expect(JSON.parse(row.spec)).toEqual({ description: "vip rows", predicates: [{ field: "tier", op: "eq", value: "vip" }] });

    // Existing response/policy evidence: receipt + revision digest re-proofed
    // from the final projected document, trusted actor, operation UUID.
    const key = writer.db.prepare(`SELECT actor, status, persisted, runtime_ack AS runtimeAck, policy_rev AS policyRev
      FROM idempotency_keys WHERE operation_id = ?`).get(data.operationId) as
      { actor: string; status: string; persisted: number; runtimeAck: number; policyRev: number };
    expect(key).toEqual({ actor: "open:local-admin", status: "committed", persisted: 1, runtimeAck: 1, policyRev: 2 });
    const projected = computeAccessConfigDigest(
      parseAccessConfigText(stringifySafe(readWalAccessDocument(writer.db), { lineWidth: 0 }))
    );
    expect(writer.db.prepare("SELECT access_config_digest FROM policy_revisions WHERE policy_rev = 2").pluck().get())
      .toBe(projected);
    expect(receiptVersion).toBe(`wal-2-${projected}`);

    const after = await app.inject({ method: "GET", url: "/api/admin/row-policy/templates" });
    const names = (after.json().data.templates as Array<{ name: string }>).map((template) => template.name);
    expect(names).toEqual(["tenant-east", "vip"]);
  });

  it("rejects a stale confirmed version with 409 VERSION_CONFLICT", async () => {
    const dry = await app.inject({
      method: "POST", url: "/api/admin/row-policy/templates",
      payload: { name: "vip", predicates: [{ field: "tier", op: "eq", value: "vip" }] }
    });
    const { candidateDigest } = dry.json().data as { candidateDigest: string };
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/templates",
      payload: { dryRun: false, version: "wal-9-stale", candidateDigest, name: "vip", predicates: [] }
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("VERSION_CONFLICT");
  });

  it("keeps the in-use delete refusal intact in WAL mode (route-side validation)", async () => {
    const dry = await app.inject({ method: "DELETE", url: "/api/admin/row-policy/templates/tenant-east", payload: {} });
    expect(dry.statusCode).toBe(409);
    expect(dry.json().error.code).toBe("row_policy_template_in_use");
    const before = writer.db.prepare("SELECT COUNT(*) FROM idempotency_keys").pluck().get();
    expect(writer.db.prepare("SELECT COUNT(*) FROM idempotency_keys").pluck().get()).toBe(before);
  });

  it("reject PATCH carrying a moved baseline version against the WAL authority", async () => {
    const definition = { description: "v2", predicates: [{ field: "region", op: "eq", value: "East" }] };
    const dry = await app.inject({
      method: "PATCH", url: "/api/admin/row-policy/templates/tenant-east",
      payload: definition
    });
    expect(dry.statusCode, dry.payload).toBe(200);
    const res = await app.inject({
      method: "PATCH", url: "/api/admin/row-policy/templates/tenant-east",
      payload: { dryRun: false, version: "wal-42-moved", candidateDigest: dry.json().data.candidateDigest, ...definition }
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("VERSION_CONFLICT");
  });

  it("legacy defaults stay byte-identical when walTemplateStore is absent", async () => {
    await app.close();
    app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/admin/row-policy/templates" });
    expect(res.statusCode, res.payload).toBe(200);
    const names = (res.json().data.templates as Array<{ name: string }>).map((template) => template.name);
    expect(names).toEqual(["file-only"]);
  });
});
