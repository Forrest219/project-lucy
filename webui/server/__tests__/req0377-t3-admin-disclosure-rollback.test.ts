/**
 * REQ-0377 Batch 3 (T3) — Admin role compile disclosure API, copy/export/import,
 * change propagation invalidation, and rollback preflight/cleanup.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { stringify, parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

import { registerRoleRoutes } from "../admin/roles.js";
import { registerRowPolicyRoutes } from "../admin/row-policy-routes.js";
import { registerRowPolicyTemplateRoutes } from "../admin/routes/row-policy.js";
import { readAccessYaml } from "../admin/access-config.js";
import {
  computeCompileMappingFingerprint
} from "../compile/evidence.js";
import {
  configureCompilePreviewStoreForTests,
  resetCompilePreviewStoreForTests,
  checkCompileConfirmationInvalidation,
  getCompileSourceInvalidationFact,
  invalidateCompileDisclosuresForSources,
  compileSourceKey
} from "../compile/index.js";
import { recordCompileEvidenceSnapshot } from "../object-types-sidecar.js";
import { readOrCreateSemanticInstanceId } from "../semantic-release-snapshots.js";
import {
  invalidateCompileDisclosuresForSemanticChange,
  computeCompileSubstanceChangedSources
} from "../compile/semantic-invalidation.js";
import {
  assertCompileImportAllowed,
  redactRoleForExport,
  redactAccessConfigForExport
} from "../compile/transfer.js";
import {
  runCompileRollbackPreflight,
  executeCompileRollbackCleanup
} from "../compile/rollback-preflight.js";
import {
  resetCompileInvalidationStateForTests
} from "../compile/invalidation.js";
import { evaluateDelegatedCompileChange } from "../ops/delegated-role.js";

const INSTANCE_DIGEST_COLUMNS = `      - name: region
        type: varchar(32)
        nullable: false
      - name: amount
        type: decimal(12,2)
        nullable: true`;

const SCHEMA_YAML = `tables:
  orders:
    table: fin.orders
    columns:
${INSTANCE_DIGEST_COLUMNS}
  returns:
    table: fin.returns
    columns:
      - name: region
        type: varchar(32)
        nullable: false
      - name: amount
        type: decimal(12,2)
        nullable: true
`;

const ORDERS_OVERLAY_YAML = `name: orders
measures:
  - name: total_amount
    expr: sum(amount)
    description: 销售额
`;

const RETURNS_OVERLAY_YAML = `name: returns
measures:
  - name: total_amount
    expr: sum(amount)
    description: 退货额
`;

let root = "";
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDbEnv: string | undefined;

async function writeAccess(roles: Record<string, unknown>, users: unknown[] = [], extra: Record<string, unknown> = {}) {
  await writeFile(
    path.join(root, "webui", "config", "access.yaml"),
    stringify({ roles, users, ...extra }),
    "utf8"
  );
}

function compileRole(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const base: Record<string, unknown> = {
    description: "compile orders",
    permission_model_version: 2,
    allow: {
      connections: ["warehouse"],
      tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
      tools: ["data_query_compile"]
    }
  };
  return { ...base, ...overrides };
}

async function seedEvidence(
  entries: Array<{ table: string; tableType?: string; syncSeq?: number; observedAt?: string }> = [
    { table: "orders" },
    { table: "returns" }
  ]
): Promise<string> {
  const instanceId = await readOrCreateSemanticInstanceId(root);
  const now = Date.now();
  const observedAt = new Date(now - 60_000).toISOString();
  const evidenceEntries = entries.map((entry) => ({
    instanceId,
    connectionId: "warehouse",
    catalog: "",
    schema: "fin",
    table: entry.table,
    mappingFingerprint: computeCompileMappingFingerprint({
      instanceId,
      connectionId: "warehouse",
      catalog: "",
      schema: "fin",
      table: entry.table,
      evidenceKind: "mysql_information_schema"
    }),
    tableType: (entry.tableType ?? "BASE TABLE") as never,
    evidenceKind: "mysql_information_schema" as const,
    partitionKeys: [],
    observedAt: entry.observedAt ?? observedAt,
    syncSeq: entry.syncSeq ?? 1,
    syncStatus: "complete" as const
  }));
  await recordCompileEvidenceSnapshot(root, {
    scope: { instanceId, connectionId: "warehouse", catalog: "", schema: "fin" },
    entries: evidenceEntries,
    syncSeq: 1,
    syncStatus: "complete",
    now: () => now
  });
  return instanceId;
}

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify();
  app.addHook("onRequest", async (request) => {
    const actor = request.headers["x-test-actor"];
    if (actor === "deny") {
      request.lucyAdmin = {
        session: null,
        admin: {
          id: "deny",
          account_uid: "uid-deny",
          display_name: "Deny",
          role: "operator",
          enabled: true,
          created_at: "2026-01-01T00:00:00.000Z"
        },
        stateUnavailable: false,
        authMode: "required"
      };
      return;
    }
    if (typeof actor === "string" && actor.startsWith("owner:")) {
      const id = actor.slice("owner:".length);
      request.lucyAdmin = {
        session: null,
        admin: {
          id,
          account_uid: `uid-${id}`,
          display_name: id,
          role: "owner",
          enabled: true,
          created_at: "2026-01-01T00:00:00.000Z"
        },
        stateUnavailable: false,
        authMode: "required"
      };
      return;
    }
    request.lucyAdmin = { session: null, admin: null, stateUnavailable: false, authMode: "open" };
  });
  registerRoleRoutes(app);
  registerRowPolicyRoutes(app, async () => readAccessYaml(root));
  registerRowPolicyTemplateRoutes(app);
  await app.ready();
  return app;
}

function headersFor(actor?: string): Record<string, string> {
  return actor ? { "x-test-actor": actor } : {};
}

async function postRole(app: FastifyInstance, payload: Record<string, unknown>, actor?: string) {
  return app.inject({
    method: "POST",
    url: "/api/admin/roles",
    payload,
    headers: headersFor(actor)
  });
}

async function patchRole(app: FastifyInstance, roleId: string, payload: Record<string, unknown>, actor?: string) {
  return app.inject({
    method: "PATCH",
    url: `/api/admin/roles/${roleId}`,
    payload,
    headers: headersFor(actor)
  });
}

async function getRole(app: FastifyInstance, roleId: string, actor?: string) {
  return app.inject({ method: "GET", url: `/api/admin/roles/${roleId}`, headers: headersFor(actor) });
}

function compileIntent(action: "grant" | "refresh" | "revoke", sources: Array<{ connectionId: string; sourceName: string }>) {
  return { action, sources };
}

function confirmationFromPreview(preview: Array<{ connectionId: string; sourceName: string; definitionDigest?: string | null }>) {
  return {
    accepted: true,
    sources: preview.map((item) => ({
      connectionId: item.connectionId,
      sourceName: item.sourceName,
      ...(item.definitionDigest ? { definitionDigest: item.definitionDigest } : {})
    }))
  };
}

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDbEnv = process.env.LUCY_AUDIT_DB;
  resetCompileInvalidationStateForTests();
  resetCompilePreviewStoreForTests();
  root = await mkdtemp(path.join(os.tmpdir(), "ktx-req0377-t3-"));
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(root, ".ktx-ui", "audit.sqlite");
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    stringify({
      connections: {
        warehouse: {
          driver: "mysql",
          engine: "mysql",
          wire_protocol: "mysql",
          database: "fin",
          enabled_tables: ["fin.orders", "fin.returns"]
        }
      }
    }),
    "utf8"
  );
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), SCHEMA_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "orders.yaml"), ORDERS_OVERLAY_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "returns.yaml"), RETURNS_OVERLAY_YAML, "utf8");
  await writeAccess({}, []);
  await seedEvidence();
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDbEnv === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDbEnv;
  resetCompileInvalidationStateForTests();
  resetCompilePreviewStoreForTests();
  await rm(root, { recursive: true, force: true });
  root = "";
});

describe("REQ-0377 T3 — admin compile preview / confirm / readback", () => {
  it("previews and confirms grant atomically; GET readback exposes compileStatus without writable bindings", async () => {
    const app = await buildApp();
    const roleId = "compile_orders";
    const role = compileRole({
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          {
            connection: "warehouse",
            schema: "fin",
            names: ["orders"],
            row_access: "scoped",
            row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
          }
        ],
        tools: ["data_query_compile"]
      }
    });
    const intent = compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }]);
    const previewRes = await postRole(app, { dryRun: true, roleId, role, compileIntent: intent });
    expect(previewRes.statusCode, previewRes.body).toBe(200);
    const preview = JSON.parse(previewRes.body).data as Record<string, any>;
    expect(preview.previewToken).toMatch(/^compile-v1-preview:/);
    expect(preview.baseObjectVersion).toContain("role:");
    expect(preview.compileInputsDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(Date.parse(preview.expiresAt) - Date.now()).toBeLessThanOrEqual(300_000);
    expect(preview.compilePreview).toHaveLength(1);
    const item = preview.compilePreview[0];
    expect(item).toMatchObject({
      connectionId: "warehouse",
      sourceName: "orders",
      physicalMapping: {
        engine: "mysql",
        database: "fin",
        table: "orders",
        physicalTable: "fin.orders",
        tableType: "BASE TABLE",
        evidenceKind: "mysql_information_schema"
      },
      formulas: [{ name: "total_amount", column: "amount", aggregation: "SUM" }],
      disclosableRowPredicate: { kind: "column_eq", column: "region", valueType: "string", value: "East" },
      status: "stale"
    });
    expect(item.visibleColumns).toEqual(
      expect.arrayContaining([
        { name: "region", type: "varchar(32)" },
        { name: "amount", type: "decimal(12,2)" }
      ])
    );
    expect(item.definitionDigest).toMatch(/^[0-9a-f]{64}$/);

    // Missing confirmation rejected with zero writes.
    const noConfirm = await postRole(app, {
      dryRun: false,
      roleId,
      role,
      compileIntent: intent,
      baseObjectVersion: preview.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID()
    });
    expect(noConfirm.statusCode).toBe(400);
    expect(JSON.parse(noConfirm.body).error.code).toBe("COMPILE_CONFIRMATION_REQUIRED");

    const rowPolicyPreviewRes = await app.inject({
      method: "POST",
      url: "/api/admin/roles/preview-row-policy",
      payload: {
        roleId,
        role,
        tables: [{ connection: "warehouse", schema: "fin", name: "orders" }],
        operation: "role.create",
        confirmationOnly: true
      }
    });
    expect(rowPolicyPreviewRes.statusCode, rowPolicyPreviewRes.body).toBe(200);
    const rowPolicyConfirmation = JSON.parse(rowPolicyPreviewRes.body).data.confirmation;
    const confirmRes = await postRole(app, {
      dryRun: false,
      roleId,
      role,
      rowPolicyConfirmation,
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview),
      baseObjectVersion: preview.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID()
    });
    expect(confirmRes.statusCode, confirmRes.body).toBe(200);
    const confirmed = JSON.parse(confirmRes.body);
    expect(confirmed.ok).toBe(true);
    expect(confirmed.data.compileStatus?.[0]).toMatchObject({ connectionId: "warehouse", sourceName: "orders", status: "valid" });

    const persisted = await readAccessYaml(root);
    const saved = persisted.config.roles?.[roleId];
    expect(saved?.allow?.tools).toContain("data_query_compile");
    const record = saved?.compileDisclosure?.sources?.[compileSourceKey("warehouse", "orders")];
    expect(record).toMatchObject({
      connectionId: "warehouse",
      sourceName: "orders",
      grantRevision: 1,
      definitionDigest: item.definitionDigest
    });
    expect(record?.confirmedAt).toEqual(expect.any(String));

    const readback = await getRole(app, roleId);
    expect(readback.statusCode).toBe(200);
    const detail = JSON.parse(readback.body).data;
    expect(detail.compileStatus).toEqual([
      expect.objectContaining({
        connectionId: "warehouse",
        sourceName: "orders",
        status: "valid",
        grantRevision: 1,
        definitionDigest: item.definitionDigest
      })
    ]);
    expect(JSON.stringify(detail)).not.toContain("compileDisclosure");
  });

  it("rejects non-concrete selectors/sources, missing intent, self-submitted disclosure", async () => {
    const app = await buildApp();
    const catalogBound = compileRole({
      allow: {
        connections: ["warehouse"],
        source_scope: "catalog_bound",
        tools: ["data_query_compile"]
      }
    });
    const badShape = await postRole(app, {
      dryRun: true,
      roleId: "bad_bound",
      role: catalogBound,
      compileIntent: compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }])
    });
    expect(badShape.statusCode).toBe(400);

    const prefixRole = {
      permission_model_version: 1,
      allow: {
        connections: ["warehouse"],
        tableSelectors: [{ connection: "warehouse", schema: "fin", prefix: "ord" }],
        tools: ["data_query_compile"]
      }
    };
    const badPrefix = await postRole(app, {
      dryRun: true,
      roleId: "bad_prefix",
      role: prefixRole,
      compileIntent: compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }])
    });
    expect(badPrefix.statusCode).toBe(400);

    const role = compileRole();
    const missingIntent = await postRole(app, { dryRun: true, roleId: "no_intent", role });
    expect(missingIntent.statusCode).toBe(400);
    expect(JSON.parse(missingIntent.body).error.code).toBe("COMPILE_INTENT_REQUIRED");

    const wrongSources = await postRole(app, {
      dryRun: true,
      roleId: "wrong_sources",
      role,
      compileIntent: compileIntent("grant", [{ connectionId: "warehouse", sourceName: "returns" }])
    });
    expect(wrongSources.statusCode).toBe(400);
    expect(JSON.parse(wrongSources.body).error.code).toBe("COMPILE_INTENT_INVALID");

    const injected = await postRole(app, {
      dryRun: true,
      roleId: "inject",
      role: { ...role, compileDisclosure: { roleId: "inject", sources: {} } },
      compileIntent: compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }])
    });
    expect(injected.statusCode).toBe(400);
    expect(JSON.parse(injected.body).error.code).toBe("COMPILE_DISCLOSURE_FORBIDDEN");
  });

  it("G-deny (operator without definition-view permission) receives 403 with zero preview content", async () => {
    const app = await buildApp();
    const role = compileRole();
    const res = await postRole(
      app,
      {
        dryRun: true,
        roleId: "denied_role",
        role,
        compileIntent: compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }])
      },
      "deny"
    );
    expect(res.statusCode).toBe(403);
    const body = JSON.parse(res.body);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("COMPILE_PERMISSION_REQUIRED");
    expect(JSON.stringify(body)).not.toContain("compilePreview");
    expect(JSON.stringify(body)).not.toContain("physicalMapping");
    const config = await readAccessYaml(root);
    expect(config.config.roles?.denied_role).toBeUndefined();
  });

  it("enforces preview token TTL 300s, operator binding, and one-time consumption", async () => {
    let nowMs = Date.now();
    configureCompilePreviewStoreForTests({ now: () => nowMs, reset: true });
    const app = await buildApp();
    const roleId = "ttl_role";
    const role = compileRole();
    const intent = compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }]);
    const previewRes = await postRole(app, { dryRun: true, roleId, role, compileIntent: intent });
    expect(previewRes.statusCode, previewRes.body).toBe(200);
    const preview = JSON.parse(previewRes.body).data;
    expect(Date.parse(preview.expiresAt) - nowMs).toBeLessThanOrEqual(300_000);

    // Operator mismatch: preview issued by owner alice, confirmation by another identity → 403.
    const alicePreview = await postRole(app, { dryRun: true, roleId, role, compileIntent: intent }, "owner:alice");
    expect(alicePreview.statusCode, alicePreview.body).toBe(200);
    const aliceData = JSON.parse(alicePreview.body).data;
    const otherOperator = await postRole(app, {
      dryRun: false,
      roleId,
      role,
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(aliceData.compilePreview),
      baseObjectVersion: aliceData.baseObjectVersion,
      previewToken: aliceData.previewToken,
      compileInputsDigest: aliceData.compileInputsDigest,
      operationId: randomUUID()
    });
    expect(otherOperator.statusCode).toBe(403);

    // Expired token → 400.
    nowMs += 301_000;
    const expired = await postRole(
      app,
      {
        dryRun: false,
        roleId,
        role,
        compileIntent: intent,
        compileConfirmation: confirmationFromPreview(preview.compilePreview),
        baseObjectVersion: preview.baseObjectVersion,
        previewToken: preview.previewToken,
        compileInputsDigest: preview.compileInputsDigest,
        operationId: randomUUID()
      },
    );
    expect(expired.statusCode).toBe(400);
    expect(JSON.parse(expired.body).error.code).toBe("COMPILE_PREVIEW_EXPIRED");
    const config = await readAccessYaml(root);
    expect(config.config.roles?.[roleId]).toBeUndefined();

    // Fresh preview then confirm; consumed token cannot be reused for another operation.
    const fresh = await postRole(app, { dryRun: true, roleId, role, compileIntent: intent });
    const freshPreview = JSON.parse(fresh.body).data;
    const confirmBody = {
      dryRun: false,
      roleId,
      role,
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(freshPreview.compilePreview),
      baseObjectVersion: freshPreview.baseObjectVersion,
      previewToken: freshPreview.previewToken,
      compileInputsDigest: freshPreview.compileInputsDigest,
      operationId: randomUUID()
    };
    const confirmed = await postRole(app, confirmBody);
    expect(confirmed.statusCode, confirmed.body).toBe(200);

    // Same operationId + same content replays the original receipt.
    const replay = await postRole(app, confirmBody);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(JSON.parse(replay.body)).toEqual(JSON.parse(confirmed.body));

    // Same operationId with different content is rejected 409.
    const conflict = await postRole(app, { ...confirmBody, role: { ...role, description: "changed content" } });
    expect(conflict.statusCode).toBe(409);
    expect(JSON.parse(conflict.body).error.code).toBe("COMPILE_PREVIEW_CONFLICT");

    // Consumed token cannot be reused even with a new operationId.
    const readback = await getRole(app, roleId);
    const detail = JSON.parse(readback.body).data;
    const reusePatch = await patchRole(app, roleId, {
      dryRun: false,
      baseObjectVersion: detail.baseObjectVersion,
      previewToken: freshPreview.previewToken,
      compileInputsDigest: freshPreview.compileInputsDigest,
      operationId: randomUUID(),
      patch: { description: role.description, allow: role.allow },
      compileIntent: compileIntent("refresh", [{ connectionId: "warehouse", sourceName: "orders" }]),
      compileConfirmation: confirmationFromPreview(freshPreview.compilePreview)
    });
    expect(reusePatch.statusCode).toBe(409);
    expect(JSON.parse(reusePatch.body).error.code).toBe("COMPILE_PREVIEW_CONSUMED");
  });

  it("rejects concurrent base version 409 and dependency digest drift 409 with zero partial writes", async () => {
    const app = await buildApp();
    const roleId = "compile_orders";
    await writeAccess({ [roleId]: compileRole() }, []);
    const readback = await getRole(app, roleId);
    const detail = JSON.parse(readback.body).data;
    const intent = compileIntent("refresh", [{ connectionId: "warehouse", sourceName: "orders" }]);
    const previewRes = await patchRole(app, roleId, { dryRun: true, baseObjectVersion: detail.baseObjectVersion, patch: { description: "d", allow: compileRole().allow }, compileIntent: intent });
    expect(previewRes.statusCode, previewRes.body).toBe(200);
    const preview = JSON.parse(previewRes.body).data;

    // Concurrent version change (description edit changes baseObjectVersion).
    const concurrent = await patchRole(app, roleId, {
      dryRun: false,
      baseObjectVersion: "role:stale:0000000000000000000000000000000000000000000000000000000000000000",
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID(),
      patch: { description: "d", allow: compileRole().allow },
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview)
    });
    expect(concurrent.statusCode).toBe(409);

    // Dependency drift: change overlay formula after preview.
    await writeFile(
      path.join(root, "semantic-layer", "warehouse", "orders.yaml"),
      `name: orders\nmeasures:\n  - name: total_amount\n    expr: sum(region)\n`,
      "utf8"
    );
    const drift = await patchRole(app, roleId, {
      dryRun: false,
      baseObjectVersion: detail.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID(),
      patch: { description: "d", allow: compileRole().allow },
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview)
    });
    expect(drift.statusCode).toBe(409);
    const config = await readAccessYaml(root);
    expect(config.config.roles?.[roleId]?.compileDisclosure).toBeUndefined();
  });

  it("revoke needs only target keys and succeeds even when evidence metadata is unavailable", async () => {
    const app = await buildApp();
    const roleId = "compile_revoke";
    const role = compileRole({
      allow: {
        connections: ["warehouse"],
        tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
        tools: ["data_query_compile", "lucy_query"]
      }
    });
    const intent = compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }]);
    const previewRes = await postRole(app, { dryRun: true, roleId, role, compileIntent: intent });
    const preview = JSON.parse(previewRes.body).data;
    const confirmRes = await postRole(app, {
      dryRun: false,
      roleId,
      role,
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview),
      baseObjectVersion: preview.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID()
    });
    expect(confirmRes.statusCode, confirmRes.body).toBe(200);

    // Break evidence: expired / failed sync.
    await recordCompileEvidenceSnapshot(root, {
      scope: {
        instanceId: await readOrCreateSemanticInstanceId(root),
        connectionId: "warehouse",
        catalog: "",
        schema: "fin"
      },
      entries: [],
      syncSeq: 2,
      syncStatus: "failed",
      successful: false
    });
    const detail = JSON.parse((await getRole(app, roleId)).body).data;
    const revokeRole = {
      ...role,
      allow: {
        connections: ["warehouse"],
        tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
        tools: ["lucy_query"]
      }
    };
    const revokeIntent = compileIntent("revoke", [{ connectionId: "warehouse", sourceName: "orders" }]);
    const revokePreview = await patchRole(app, roleId, {
      dryRun: true,
      baseObjectVersion: detail.baseObjectVersion,
      patch: { description: role.description, allow: revokeRole.allow },
      compileIntent: revokeIntent
    });
    expect(revokePreview.statusCode, revokePreview.body).toBe(200);
    const rp = JSON.parse(revokePreview.body).data;
    expect(rp.compilePreview[0]).toMatchObject({
      connectionId: "warehouse",
      sourceName: "orders",
      physicalMapping: null,
      definitionDigest: preview.compilePreview[0].definitionDigest
    });
    const revokeConfirm = await patchRole(app, roleId, {
      dryRun: false,
      baseObjectVersion: detail.baseObjectVersion,
      previewToken: rp.previewToken,
      compileInputsDigest: rp.compileInputsDigest,
      operationId: randomUUID(),
      patch: { description: role.description, allow: revokeRole.allow },
      compileIntent: revokeIntent,
      compileConfirmation: confirmationFromPreview(rp.compilePreview)
    });
    expect(revokeConfirm.statusCode, revokeConfirm.body).toBe(200);
    const after = (await readAccessYaml(root)).config.roles?.[roleId];
    expect(after?.allow?.tools).toEqual(["lucy_query"]);
    expect(after?.compileDisclosure).toBeUndefined();
  });
});

describe("REQ-0377 T3 — copy / export / import", () => {
  it("copy strips SQL 编译 and disclosure with a notice, and refuses when tools become empty", async () => {
    const app = await buildApp();
    await writeAccess(
      {
        source_role: compileRole({
          allow: {
            connections: ["warehouse"],
            tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
            tools: ["data_query_compile", "lucy_query"]
          },
          compileDisclosure: {
            roleId: "source_role",
            sources: {
              "warehouse::orders": {
                connectionId: "warehouse",
                sourceName: "orders",
                grantRevision: 1,
                definitionDigest: "a".repeat(64),
                confirmedAt: "2026-12-31T00:00:00.000Z"
              }
            }
          }
        }),
        only_compile: compileRole()
      },
      []
    );
    const copyRes = await app.inject({
      method: "POST",
      url: "/api/admin/roles/source_role/copy",
      payload: { dryRun: true, newRoleId: "copied_role" }
    });
    expect(copyRes.statusCode, copyRes.body).toBe(200);
    const data = JSON.parse(copyRes.body).data;
    expect(data.copyNotices?.[0]).toContain("SQL 编译");
    const proposed = parse(data.proposedYaml) as { roles: Record<string, any> };
    expect(proposed.roles.copied_role?.allow?.tools).toEqual(["lucy_query"]);
    expect(proposed.roles.copied_role?.compileDisclosure).toBeUndefined();
    expect(proposed.roles.source_role?.allow?.tools).toContain("data_query_compile");

    const emptyRes = await app.inject({
      method: "POST",
      url: "/api/admin/roles/only_compile/copy",
      payload: { dryRun: true, newRoleId: "empty_copy" }
    });
    expect(emptyRes.statusCode).toBe(400);
    expect(JSON.parse(emptyRes.body).error.code).toBe("COMPILE_STRIPPED_EMPTY_TOOLS");
  });

  it("ordinary export redacts compile bindings/tokens and marks re-confirmation; import rejects compile payloads", () => {
    const role = compileRole({
      allow: {
        connections: ["warehouse"],
        tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
        tools: ["data_query_compile", "lucy_query"]
      },
      compileDisclosure: { roleId: "r", sources: {} },
      previewToken: "compile-v1-preview:x",
      compilePreview: [{}]
    });
    const redacted = redactRoleForExport(role);
    expect(redacted.requiresReconfirmation).toBe(true);
    expect(redacted.notices.length).toBeGreaterThan(0);
    expect(JSON.stringify(redacted.role)).not.toContain("compileDisclosure");
    expect(JSON.stringify(redacted.role)).not.toContain("previewToken");
    expect(JSON.stringify(redacted.role)).not.toContain("compilePreview");

    const cfg = redactAccessConfigForExport({ roles: { r: role, plain: { allow: { tools: ["lucy_query"] } } }, users: [] });
    expect(cfg.requiresReconfirmationRoleIds).toEqual(["r"]);
    expect(JSON.stringify(cfg.config)).not.toContain("compileDisclosure");

    expect(assertCompileImportAllowed({ roles: { r: { allow: { tools: ["data_query_compile"] } } } }).ok).toBe(false);
    expect(
      assertCompileImportAllowed({
        roles: { r: { allow: { tools: ["lucy_query"] }, compileDisclosure: { roleId: "r", sources: {} } } }
      }).ok
    ).toBe(false);
    expect(assertCompileImportAllowed({ roles: { r: { allow: { tools: ["lucy_query"] } } } }).ok).toBe(true);
  });
});

describe("REQ-0377 T3 — change propagation & invalidation", () => {
  async function confirmedRole(app: FastifyInstance, roleId: string, role = compileRole()) {
    const intent = compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }]);
    const previewRes = await postRole(app, { dryRun: true, roleId, role, compileIntent: intent });
    const preview = JSON.parse(previewRes.body).data;
    const confirmRes = await postRole(app, {
      dryRun: false,
      roleId,
      role,
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview),
      baseObjectVersion: preview.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID()
    });
    expect(confirmRes.statusCode, confirmRes.body).toBe(200);
    const saved = (await readAccessYaml(root)).config.roles?.[roleId]?.compileDisclosure;
    const record = saved?.sources?.[compileSourceKey("warehouse", "orders")];
    return { preview, record: record! };
  }

  it("semantic publish/restore invalidates only substantially changed sources; description-only and restore still require re-confirm", async () => {
    const app = await buildApp();
    const roleId = "compile_sem";
    const role = compileRole({
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          { connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" },
          { connection: "warehouse", schema: "fin", names: ["returns"], row_access: "all" }
        ],
        tools: ["data_query_compile"]
      }
    });
    const intent = compileIntent("grant", [
      { connectionId: "warehouse", sourceName: "orders" },
      { connectionId: "warehouse", sourceName: "returns" }
    ]);
    const previewRes = await postRole(app, { dryRun: true, roleId, role, compileIntent: intent });
    const preview = JSON.parse(previewRes.body).data;
    const confirmRes = await postRole(app, {
      dryRun: false,
      roleId,
      role,
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview),
      baseObjectVersion: preview.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID()
    });
    expect(confirmRes.statusCode, confirmRes.body).toBe(200);
    const saved = (await readAccessYaml(root)).config.roles?.[roleId]?.compileDisclosure;
    const ordersRecord = saved?.sources?.[compileSourceKey("warehouse", "orders")]!;
    const returnsRecord = saved?.sources?.[compileSourceKey("warehouse", "returns")]!;

    const before = [
      { targetPath: "semantic-layer/warehouse/orders.yaml", text: ORDERS_OVERLAY_YAML },
      { targetPath: "semantic-layer/warehouse/returns.yaml", text: RETURNS_OVERLAY_YAML }
    ];
    const descriptionOnly = [
      {
        targetPath: "semantic-layer/warehouse/orders.yaml",
        text: "name: orders\nmeasures:\n  - name: total_amount\n    expr: sum(amount)\n    description: 新描述\n"
      },
      { targetPath: "semantic-layer/warehouse/returns.yaml", text: RETURNS_OVERLAY_YAML }
    ];
    // Description-only edit does not invalidate any source.
    expect(computeCompileSubstanceChangedSources(before, descriptionOnly)).toEqual({ ok: true, sources: [] });
    expect(invalidateCompileDisclosuresForSemanticChange({ projectRoot: root, before, after: descriptionOnly, reason: "desc_only" }).changedSources).toEqual([]);
    expect(checkCompileConfirmationInvalidation({ roleId, connectionId: "warehouse", sourceName: "orders", confirmedAt: ordersRecord.confirmedAt }).valid).toBe(true);

    // Formula change on orders invalidates ONLY orders.
    const ordersChanged = [
      {
        targetPath: "semantic-layer/warehouse/orders.yaml",
        text: "name: orders\nmeasures:\n  - name: total_amount\n    expr: sum(amount)\n    description: 销售额\n  - name: extra\n    expr: sum(amount)\n"
      },
      { targetPath: "semantic-layer/warehouse/returns.yaml", text: RETURNS_OVERLAY_YAML }
    ];
    const changeResult = invalidateCompileDisclosuresForSemanticChange({
      projectRoot: root,
      before,
      after: ordersChanged,
      reason: "semantic_publish_changed"
    });
    expect(changeResult.changedSources).toEqual([{ connectionId: "warehouse", sourceName: "orders" }]);
    expect(checkCompileConfirmationInvalidation({ roleId, connectionId: "warehouse", sourceName: "orders", confirmedAt: ordersRecord.confirmedAt }).valid).toBe(false);
    expect(checkCompileConfirmationInvalidation({ roleId, connectionId: "warehouse", sourceName: "returns", confirmedAt: returnsRecord.confirmedAt }).valid).toBe(true);

    // Restoring the old definition later still requires explicit re-confirmation.
    const restoreResult = invalidateCompileDisclosuresForSemanticChange({
      projectRoot: root,
      before: ordersChanged,
      after: before,
      reason: "semantic_restore_changed"
    });
    expect(restoreResult.changedSources).toEqual([{ connectionId: "warehouse", sourceName: "orders" }]);
    expect(checkCompileConfirmationInvalidation({ roleId, connectionId: "warehouse", sourceName: "orders", confirmedAt: ordersRecord.confirmedAt }).valid).toBe(false);
    expect(getCompileSourceInvalidationFact("warehouse", "orders")?.sequence).toBeGreaterThan(0);
  });

  it("evidence substance drift invalidates only the changed source; plain refresh keeps confirmation valid", async () => {
    const app = await buildApp();
    const roleId = "compile_ev";
    const role = compileRole({
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          { connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" },
          { connection: "warehouse", schema: "fin", names: ["returns"], row_access: "all" }
        ],
        tools: ["data_query_compile"]
      }
    });
    const intent = compileIntent("grant", [
      { connectionId: "warehouse", sourceName: "orders" },
      { connectionId: "warehouse", sourceName: "returns" }
    ]);
    const previewRes = await postRole(app, { dryRun: true, roleId, role, compileIntent: intent });
    const preview = JSON.parse(previewRes.body).data;
    await postRole(app, {
      dryRun: false,
      roleId,
      role,
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview),
      baseObjectVersion: preview.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID()
    });
    const saved = (await readAccessYaml(root)).config.roles?.[roleId]?.compileDisclosure;
    const ordersRecord = saved?.sources?.[compileSourceKey("warehouse", "orders")]!;
    const returnsRecord = saved?.sources?.[compileSourceKey("warehouse", "returns")]!;

    const ordersSeqBefore = getCompileSourceInvalidationFact("warehouse", "orders")?.sequence ?? 0;
    const returnsSeqBefore = getCompileSourceInvalidationFact("warehouse", "returns")?.sequence ?? 0;
    // Plain refresh with identical substance: no new invalidation.
    await seedEvidence([
      { table: "orders", syncSeq: 2 },
      { table: "returns", syncSeq: 2 }
    ]);
    expect(getCompileSourceInvalidationFact("warehouse", "orders")?.sequence ?? 0).toBe(ordersSeqBefore);
    expect(getCompileSourceInvalidationFact("warehouse", "returns")?.sequence ?? 0).toBe(returnsSeqBefore);
    expect(checkCompileConfirmationInvalidation({ roleId, connectionId: "warehouse", sourceName: "orders", confirmedAt: ordersRecord.confirmedAt }).valid).toBe(true);

    // returns changes tableType to VIEW in a newer complete sync: only returns invalidated.
    const instanceId = await readOrCreateSemanticInstanceId(root);
    await recordCompileEvidenceSnapshot(root, {
      scope: { instanceId, connectionId: "warehouse", catalog: "", schema: "fin" },
      entries: [
        {
          instanceId,
          connectionId: "warehouse",
          catalog: "",
          schema: "fin",
          table: "orders",
          mappingFingerprint: computeCompileMappingFingerprint({
            instanceId,
            connectionId: "warehouse",
            catalog: "",
            schema: "fin",
            table: "orders",
            evidenceKind: "mysql_information_schema"
          }),
          tableType: "BASE TABLE",
          evidenceKind: "mysql_information_schema",
          partitionKeys: [],
          observedAt: new Date(Date.now() - 30_000).toISOString(),
          syncSeq: 3,
          syncStatus: "complete"
        },
        {
          instanceId,
          connectionId: "warehouse",
          catalog: "",
          schema: "fin",
          table: "returns",
          mappingFingerprint: computeCompileMappingFingerprint({
            instanceId,
            connectionId: "warehouse",
            catalog: "",
            schema: "fin",
            table: "returns",
            evidenceKind: "mysql_information_schema"
          }),
          tableType: "VIEW",
          evidenceKind: "mysql_information_schema",
          partitionKeys: [],
          observedAt: new Date(Date.now() - 30_000).toISOString(),
          syncSeq: 3,
          syncStatus: "complete"
        }
      ],
      syncSeq: 3,
      syncStatus: "complete",
      now: () => Date.now()
    });
    expect(getCompileSourceInvalidationFact("warehouse", "returns")?.sequence ?? 0).toBeGreaterThan(returnsSeqBefore);
    expect(getCompileSourceInvalidationFact("warehouse", "orders")?.sequence ?? 0).toBe(ordersSeqBefore);
    expect(checkCompileConfirmationInvalidation({ roleId, connectionId: "warehouse", sourceName: "orders", confirmedAt: ordersRecord.confirmedAt }).valid).toBe(true);
    expect(checkCompileConfirmationInvalidation({ roleId, connectionId: "warehouse", sourceName: "returns", confirmedAt: returnsRecord.confirmedAt }).valid).toBe(false);

    // Per-source readback: returns unavailable, orders valid.
    const detail = JSON.parse((await getRole(app, roleId)).body).data;
    const byKey = Object.fromEntries(
      (detail.compileStatus as Array<{ connectionId: string; sourceName: string; status: string }>).map((item) => [
        `${item.connectionId}::${item.sourceName}`,
        item.status
      ])
    );
    expect(byKey["warehouse::orders"]).toBe("valid");
    expect(byKey["warehouse::returns"]).toBe("unavailable");
  });

  it("row policy template changes propagate through the reverse index to every referencing source", async () => {
    const app = await buildApp();
    const roleId = "tpl_role";
    const role = compileRole({
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          {
            connection: "warehouse",
            schema: "fin",
            names: ["orders"],
            row_access: "scoped",
            row_policy: { template: "by_region" }
          }
        ],
        tools: ["data_query_compile"]
      }
    });
    await writeAccess(
      {},
      [],
      {
        row_policy_templates: {
          by_region: {
            description: "按大区",
            predicates: [{ field: "region", op: "eq", value: "East" }]
          }
        }
      }
    );
    const intent = compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }]);
    const previewRes = await postRole(app, { dryRun: true, roleId, role, compileIntent: intent });
    expect(previewRes.statusCode, previewRes.body).toBe(200);
    const preview = JSON.parse(previewRes.body).data;
    const rowPolicyPreviewRes = await app.inject({
      method: "POST",
      url: "/api/admin/roles/preview-row-policy",
      payload: {
        roleId,
        role,
        tables: [{ connection: "warehouse", schema: "fin", name: "orders" }],
        operation: "role.create",
        confirmationOnly: true
      }
    });
    expect(rowPolicyPreviewRes.statusCode, rowPolicyPreviewRes.body).toBe(200);
    const rowPolicyConfirmation = JSON.parse(rowPolicyPreviewRes.body).data.confirmation;
    expect(rowPolicyConfirmation).toBeTruthy();
    const confirmRes = await postRole(app, {
      dryRun: false,
      roleId,
      role,
      rowPolicyConfirmation,
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview),
      baseObjectVersion: preview.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID()
    });
    expect(confirmRes.statusCode, confirmRes.body).toBe(200);
    const saved = (await readAccessYaml(root)).config.roles?.[roleId]?.compileDisclosure;
    const record = saved?.sources?.[compileSourceKey("warehouse", "orders")]!;
    const seqBefore = getCompileSourceInvalidationFact("warehouse", "orders")?.sequence ?? 0;

    // Description-only template patch: no invalidation.
    const dryDesc = await app.inject({
      method: "PATCH",
      url: "/api/admin/row-policy/templates/by_region",
      payload: {
        dryRun: true,
        description: "新描述",
        predicates: [{ field: "region", op: "eq", value: "East" }]
      }
    });
    expect(dryDesc.statusCode, dryDesc.body).toBe(200);
    const descDry = JSON.parse(dryDesc.body).data;
    const commitDesc = await app.inject({
      method: "PATCH",
      url: "/api/admin/row-policy/templates/by_region",
      payload: {
        dryRun: false,
        version: descDry.version,
        candidateDigest: descDry.candidateDigest,
        description: "新描述",
        predicates: [{ field: "region", op: "eq", value: "East" }]
      }
    });
    expect(commitDesc.statusCode, commitDesc.body).toBe(200);
    expect(getCompileSourceInvalidationFact("warehouse", "orders")?.sequence ?? 0).toBe(seqBefore);
    expect(checkCompileConfirmationInvalidation({ roleId, connectionId: "warehouse", sourceName: "orders", confirmedAt: record.confirmedAt }).valid).toBe(true);

    // Predicate change: reverse index invalidates orders.
    const dryPred = await app.inject({
      method: "PATCH",
      url: "/api/admin/row-policy/templates/by_region",
      payload: {
        dryRun: true,
        description: "新描述",
        predicates: [{ field: "region", op: "eq", value: "West" }]
      }
    });
    const predDry = JSON.parse(dryPred.body).data;
    const commitPred = await app.inject({
      method: "PATCH",
      url: "/api/admin/row-policy/templates/by_region",
      payload: {
        dryRun: false,
        version: predDry.version,
        candidateDigest: predDry.candidateDigest,
        description: "新描述",
        predicates: [{ field: "region", op: "eq", value: "West" }]
      }
    });
    expect(commitPred.statusCode, commitPred.body).toBe(200);
    expect(getCompileSourceInvalidationFact("warehouse", "orders")?.sequence ?? 0).toBeGreaterThan(seqBefore);
    expect(checkCompileConfirmationInvalidation({ roleId, connectionId: "warehouse", sourceName: "orders", confirmedAt: record.confirmedAt }).valid).toBe(false);
  });

  it("row-policy confirmation matches PATCH candidate when role also carries server-managed compileDisclosure", async () => {
    const app = await buildApp();
    const roleId = "compile_rowpolicy_patch";
    const role = compileRole({
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          {
            connection: "warehouse",
            schema: "fin",
            names: ["orders"],
            row_access: "scoped",
            row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
          }
        ],
        tools: ["data_query_compile"]
      }
    });
    const intent = compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }]);
    const previewRes = await postRole(app, { dryRun: true, roleId, role, compileIntent: intent });
    expect(previewRes.statusCode, previewRes.body).toBe(200);
    const preview = JSON.parse(previewRes.body).data;
    const rpCreate = await app.inject({
      method: "POST",
      url: "/api/admin/roles/preview-row-policy",
      payload: {
        roleId,
        role,
        tables: [{ connection: "warehouse", schema: "fin", name: "orders" }],
        operation: "role.create",
        confirmationOnly: true
      }
    });
    expect(rpCreate.statusCode, rpCreate.body).toBe(200);
    const confirmRes = await postRole(app, {
      dryRun: false,
      roleId,
      role,
      rowPolicyConfirmation: JSON.parse(rpCreate.body).data.confirmation,
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview),
      baseObjectVersion: preview.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID()
    });
    expect(confirmRes.statusCode, confirmRes.body).toBe(200);
    expect((await readAccessYaml(root)).config.roles?.[roleId]?.compileDisclosure).toBeTruthy();

    // WebUI readback strips compileDisclosure; the draft it previews and saves
    // therefore never contains it. The PATCH candidate must match on the same basis.
    const detail = JSON.parse((await getRole(app, roleId)).body).data;
    const savedRole = (await readAccessYaml(root)).config.roles?.[roleId]!;
    const clientCandidate = {
      description: "updated description",
      permission_model_version: 2,
      allow: detail.role.allow
    };
    expect("compileDisclosure" in clientCandidate).toBe(false);
    const rpPatch = await app.inject({
      method: "POST",
      url: "/api/admin/roles/preview-row-policy",
      payload: {
        roleId,
        role: clientCandidate,
        tables: [{ connection: "warehouse", schema: "fin", name: "orders" }],
        operation: "role.patch",
        confirmationOnly: true
      }
    });
    expect(rpPatch.statusCode, rpPatch.body).toBe(200);
    const rowPolicyConfirmation = JSON.parse(rpPatch.body).data.confirmation;
    expect(rowPolicyConfirmation).toBeTruthy();
    const patchDry = await patchRole(app, roleId, {
      dryRun: true,
      baseObjectVersion: detail.baseObjectVersion,
      patch: { description: "updated description", allow: detail.role.allow }
    });
    expect(patchDry.statusCode, patchDry.body).toBe(200);
    const patchPreview = JSON.parse(patchDry.body).data;
    const patchRes = await patchRole(app, roleId, {
      dryRun: false,
      baseObjectVersion: detail.baseObjectVersion,
      previewToken: patchPreview.previewToken,
      patch: { description: "updated description", allow: detail.role.allow },
      rowPolicyConfirmation,
      operationId: randomUUID()
    });
    expect(patchRes.statusCode, patchRes.body).toBe(200);
    const after = (await readAccessYaml(root)).config.roles?.[roleId]!;
    expect(after.description).toBe("updated description");
    expect(after.compileDisclosure).toEqual(savedRole.compileDisclosure);
    expect(savedRole.compileDisclosure).toBeTruthy();
  });

  it("role patch invalidation is per-source and skips description-only edits", async () => {
    const app = await buildApp();
    const roleId = "compile_role_inv";
    const role = compileRole({
      allow: {
        connections: ["warehouse"],
        tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
        tools: ["data_query_compile"]
      }
    });
    await writeAccess(
      {
        ordinary: {
          description: "ordinary",
          permission_model_version: 2,
          allow: {
            connections: ["warehouse"],
            tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
            tools: ["lucy_query"]
          }
        }
      },
      []
    );
    const previewRes = await postRole(app, { dryRun: true, roleId, role, compileIntent: compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }]) });
    const preview = JSON.parse(previewRes.body).data;
    await postRole(app, {
      dryRun: false,
      roleId,
      role,
      compileIntent: compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }]),
      compileConfirmation: confirmationFromPreview(preview.compilePreview),
      baseObjectVersion: preview.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID()
    });
    const record = (await readAccessYaml(root)).config.roles?.[roleId]?.compileDisclosure?.sources?.[compileSourceKey("warehouse", "orders")]!;
    const seqBefore = getCompileSourceInvalidationFact("warehouse", "orders")?.sequence ?? 0;

    // Description-only patch of the compile role must not invalidate or re-sign.
    const detail = JSON.parse((await getRole(app, roleId)).body).data;
    const descPatch = await patchRole(app, roleId, {
      dryRun: false,
      version: detail.version,
      patch: { description: "only description changed", allow: role.allow }
    });
    expect(descPatch.statusCode, descPatch.body).toBe(200);
    expect(getCompileSourceInvalidationFact("warehouse", "orders")?.sequence ?? 0).toBe(seqBefore);
    expect(checkCompileConfirmationInvalidation({ roleId, connectionId: "warehouse", sourceName: "orders", confirmedAt: record.confirmedAt }).valid).toBe(true);
    const afterDesc = (await readAccessYaml(root)).config.roles?.[roleId]!;
    expect(afterDesc.compileDisclosure).toEqual((await readAccessYaml(root)).config.roles?.[roleId]?.compileDisclosure);
    expect(afterDesc.compileDisclosure?.sources?.[compileSourceKey("warehouse", "orders")]?.definitionDigest).toBe(record.definitionDigest);

    // Ordinary role change on the same source invalidates the compile confirmation.
    const ordinaryDetail = JSON.parse((await getRole(app, "ordinary")).body).data;
    const ordinaryPatch = await patchRole(app, "ordinary", {
      dryRun: false,
      version: ordinaryDetail.version,
      patch: {
        description: "ordinary",
        allow: {
          connections: ["warehouse"],
          tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
          tools: ["lucy_query", "lucy_explain_query"]
        }
      }
    });
    expect(ordinaryPatch.statusCode, ordinaryPatch.body).toBe(200);
    expect(getCompileSourceInvalidationFact("warehouse", "orders")?.sequence ?? 0).toBeGreaterThan(seqBefore);
    expect(checkCompileConfirmationInvalidation({ roleId, connectionId: "warehouse", sourceName: "orders", confirmedAt: record.confirmedAt }).valid).toBe(false);
  });
});

describe("REQ-0377 T3 — targeted refresh & acknowledgement safety", () => {
  async function createTwoSourceRole(app: FastifyInstance, roleId: string) {
    const role = compileRole({
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          { connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" },
          { connection: "warehouse", schema: "fin", names: ["returns"], row_access: "all" }
        ],
        tools: ["data_query_compile"]
      }
    });
    const intent = compileIntent("grant", [
      { connectionId: "warehouse", sourceName: "orders" },
      { connectionId: "warehouse", sourceName: "returns" }
    ]);
    const previewRes = await postRole(app, { dryRun: true, roleId, role, compileIntent: intent });
    expect(previewRes.statusCode, previewRes.body).toBe(200);
    const preview = JSON.parse(previewRes.body).data;
    const confirmRes = await postRole(app, {
      dryRun: false,
      roleId,
      role,
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview),
      baseObjectVersion: preview.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID()
    });
    expect(confirmRes.statusCode, confirmRes.body).toBe(200);
    return role;
  }

  it("targeted refresh re-signs only the stale source and keeps other valid bindings untouched", async () => {
    const app = await buildApp();
    const roleId = "compile_subset_refresh";
    const role = await createTwoSourceRole(app, roleId);
    const saved = (await readAccessYaml(root)).config.roles?.[roleId]?.compileDisclosure!;
    const returnsBefore = saved.sources[compileSourceKey("warehouse", "returns")]!;
    const ordersBefore = saved.sources[compileSourceKey("warehouse", "orders")]!;

    invalidateCompileDisclosuresForSources(
      [{ connectionId: "warehouse", sourceName: "orders" }],
      { reason: "semantic_publish_changed", projectRoot: root }
    );
    const staleDetail = JSON.parse((await getRole(app, roleId)).body).data;
    const staleMap = Object.fromEntries(
      (staleDetail.compileStatus as Array<{ sourceName: string; status: string }>).map((x) => [x.sourceName, x.status])
    );
    expect(staleMap).toEqual({ orders: "stale", returns: "valid" });

    const intent = compileIntent("refresh", [{ connectionId: "warehouse", sourceName: "orders" }]);
    const dryPatch = await patchRole(app, roleId, {
      dryRun: true,
      baseObjectVersion: staleDetail.baseObjectVersion,
      patch: { description: role.description, allow: role.allow },
      compileIntent: intent
    });
    expect(dryPatch.statusCode, dryPatch.body).toBe(200);
    const preview = JSON.parse(dryPatch.body).data;
    expect(preview.compilePreview).toHaveLength(1);
    expect(preview.compilePreview[0]).toMatchObject({ sourceName: "orders" });

    const commit = await patchRole(app, roleId, {
      dryRun: false,
      baseObjectVersion: staleDetail.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID(),
      patch: { description: role.description, allow: role.allow },
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview)
    });
    expect(commit.statusCode, commit.body).toBe(200);

    const after = (await readAccessYaml(root)).config.roles?.[roleId]?.compileDisclosure!;
    expect(after.sources[compileSourceKey("warehouse", "returns")]).toEqual(returnsBefore);
    expect(after.sources[compileSourceKey("warehouse", "orders")]!.confirmedAt).not.toBe(ordersBefore.confirmedAt);
    expect(after.sources[compileSourceKey("warehouse", "orders")]!.grantRevision).toBe(ordersBefore.grantRevision + 1);
    const readback = JSON.parse((await getRole(app, roleId)).body).data;
    const statusMap = Object.fromEntries(
      (readback.compileStatus as Array<{ sourceName: string; status: string }>).map((x) => [x.sourceName, x.status])
    );
    expect(statusMap).toEqual({ orders: "valid", returns: "valid" });
    expect(checkCompileConfirmationInvalidation({
      roleId,
      connectionId: "warehouse",
      sourceName: "returns",
      confirmedAt: returnsBefore.confirmedAt
    }).valid).toBe(true);
  });

  it("failed targeted refresh does not acknowledge or resurrect any stale source", async () => {
    const app = await buildApp();
    const roleId = "compile_failed_refresh";
    const role = compileRole({
      allow: {
        connections: ["warehouse"],
        tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
        tools: ["data_query_compile"]
      }
    });
    const grantIntent = compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }]);
    const previewRes = await postRole(app, { dryRun: true, roleId, role, compileIntent: grantIntent });
    const preview = JSON.parse(previewRes.body).data;
    await postRole(app, {
      dryRun: false,
      roleId,
      role,
      compileIntent: grantIntent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview),
      baseObjectVersion: preview.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID()
    });
    invalidateCompileDisclosuresForSources(
      [{ connectionId: "warehouse", sourceName: "orders" }],
      { reason: "semantic_publish_changed", projectRoot: root }
    );
    const detail = JSON.parse((await getRole(app, roleId)).body).data;
    expect((detail.compileStatus as Array<{ status: string }>)[0]!.status).toBe("stale");

    // Candidate adds returns but the refresh intent only covers orders; the
    // save must fail with COMPILE_REFRESH_REQUIRED and leave orders stale.
    const candidateRole = compileRole({
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          { connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" },
          { connection: "warehouse", schema: "fin", names: ["returns"], row_access: "all" }
        ],
        tools: ["data_query_compile"]
      }
    });
    const refreshIntent = compileIntent("refresh", [{ connectionId: "warehouse", sourceName: "orders" }]);
    const dryPatch = await patchRole(app, roleId, {
      dryRun: true,
      baseObjectVersion: detail.baseObjectVersion,
      patch: { description: candidateRole.description, allow: candidateRole.allow },
      compileIntent: refreshIntent
    });
    expect(dryPatch.statusCode, dryPatch.body).toBe(200);
    const refreshPreview = JSON.parse(dryPatch.body).data;
    const failedCommit = await patchRole(app, roleId, {
      dryRun: false,
      baseObjectVersion: detail.baseObjectVersion,
      previewToken: refreshPreview.previewToken,
      compileInputsDigest: refreshPreview.compileInputsDigest,
      operationId: randomUUID(),
      patch: { description: candidateRole.description, allow: candidateRole.allow },
      compileIntent: refreshIntent,
      compileConfirmation: confirmationFromPreview(refreshPreview.compilePreview)
    });
    expect(failedCommit.statusCode).toBe(409);
    expect(JSON.parse(failedCommit.body).error.code).toBe("COMPILE_REFRESH_REQUIRED");

    const afterDetail = JSON.parse((await getRole(app, roleId)).body).data;
    expect((afterDetail.compileStatus as Array<{ status: string }>)[0]!.status).toBe("stale");
    const afterRole = (await readAccessYaml(root)).config.roles?.[roleId]!;
    expect(afterRole.allow?.tableSelectors).toHaveLength(1);
  });

  it("description-only edit keeps a stale compile confirmation stale (no acknowledgement resurrection)", async () => {
    const app = await buildApp();
    const roleId = "compile_desc_stale";
    const role = compileRole({
      allow: {
        connections: ["warehouse"],
        tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
        tools: ["data_query_compile"]
      }
    });
    const intent = compileIntent("grant", [{ connectionId: "warehouse", sourceName: "orders" }]);
    const previewRes = await postRole(app, { dryRun: true, roleId, role, compileIntent: intent });
    const preview = JSON.parse(previewRes.body).data;
    await postRole(app, {
      dryRun: false,
      roleId,
      role,
      compileIntent: intent,
      compileConfirmation: confirmationFromPreview(preview.compilePreview),
      baseObjectVersion: preview.baseObjectVersion,
      previewToken: preview.previewToken,
      compileInputsDigest: preview.compileInputsDigest,
      operationId: randomUUID()
    });
    invalidateCompileDisclosuresForSources(
      [{ connectionId: "warehouse", sourceName: "orders" }],
      { reason: "semantic_publish_changed", projectRoot: root }
    );
    const staleDetail = JSON.parse((await getRole(app, roleId)).body).data;
    expect((staleDetail.compileStatus as Array<{ status: string }>)[0]!.status).toBe("stale");

    const dryPatch = await patchRole(app, roleId, {
      dryRun: true,
      baseObjectVersion: staleDetail.baseObjectVersion,
      patch: { description: "only description changed", allow: role.allow }
    });
    expect(dryPatch.statusCode, dryPatch.body).toBe(200);
    const pv = JSON.parse(dryPatch.body).data;
    const commit = await patchRole(app, roleId, {
      dryRun: false,
      baseObjectVersion: staleDetail.baseObjectVersion,
      previewToken: pv.previewToken,
      operationId: randomUUID(),
      patch: { description: "only description changed", allow: role.allow }
    });
    expect(commit.statusCode, commit.body).toBe(200);
    const afterDetail = JSON.parse((await getRole(app, roleId)).body).data;
    expect((afterDetail.compileStatus as Array<{ status: string }>)[0]!.status).toBe("stale");
    expect((afterDetail.compileStatus as Array<{ recoverableReason: string }>)[0]!.recoverableReason).toContain("source_invalidated");
  });
});

describe("REQ-0377 T3 — gov_role_apply compile governance", () => {
  const compileWithBinding = compileRole({
    description: "old",
    allow: {
      connections: ["warehouse"],
      tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
      tools: ["data_query_compile", "lucy_query"]
    },
    compileDisclosure: {
      roleId: "compile_role",
      sources: {
        "warehouse::orders": {
          connectionId: "warehouse",
          sourceName: "orders",
          grantRevision: 3,
          definitionDigest: "b".repeat(64),
          confirmedAt: "2026-12-31T00:00:00.000Z"
        }
      }
    }
  });
  const payload = (overrides: Record<string, unknown> = {}) => ({
    description: "new description",
    permission_model_version: 2,
    allow: {
      connections: ["warehouse"],
      tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
      tools: ["data_query_compile", "lucy_query"]
    },
    ...overrides
  });

  it("permits only description-only updates and preserves compileDisclosure verbatim", () => {
    const decision = evaluateDelegatedCompileChange({
      toolName: "gov_role_apply",
      before: compileWithBinding as never,
      candidate: payload() as never,
      hasTemplate: false,
      action: "update"
    });
    expect(decision.kind).toBe("description_only");
    if (decision.kind !== "description_only") return;
    expect(decision.role.description).toBe("new description");
    expect(decision.role.compileDisclosure).toEqual((compileWithBinding as Record<string, unknown>).compileDisclosure);
    expect(decision.role.allow?.tools).toEqual(["data_query_compile", "lucy_query"]);
  });

  it("rejects granting, revoking, altering compile sources, or copying compile roles via delegated apply", () => {
    const ordinary = {
      description: "old",
      permission_model_version: 2,
      allow: {
        connections: ["warehouse"],
        tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
        tools: ["lucy_query"]
      }
    };
    // Grant compile to an ordinary role.
    expect(
      evaluateDelegatedCompileChange({
        toolName: "gov_role_apply",
        before: ordinary as never,
        candidate: payload({ description: "old" }) as never,
        hasTemplate: false,
        action: "update"
      }).kind
    ).toBe("deny");
    // Revoke compile tool.
    expect(
      evaluateDelegatedCompileChange({
        toolName: "gov_role_apply",
        before: compileWithBinding as never,
        candidate: payload({
          allow: {
            connections: ["warehouse"],
            tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
            tools: ["lucy_query"]
          }
        }) as never,
        hasTemplate: false,
        action: "update"
      }).kind
    ).toBe("deny");
    // Alter compile-bound source.
    expect(
      evaluateDelegatedCompileChange({
        toolName: "gov_role_apply",
        before: compileWithBinding as never,
        candidate: payload({
          allow: {
            connections: ["warehouse"],
            tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["returns"], row_access: "all" }],
            tools: ["data_query_compile", "lucy_query"]
          }
        }) as never,
        hasTemplate: false,
        action: "update"
      }).kind
    ).toBe("deny");
    // Copying from a compile role is rejected.
    expect(
      evaluateDelegatedCompileChange({
        toolName: "gov_role_apply",
        before: undefined,
        candidate: payload({ description: "old" }) as never,
        copySourceRole: compileWithBinding as never,
        copyId: "compile_role",
        hasTemplate: false,
        action: "create"
      }).kind
    ).toBe("deny");
    // Ordinary non-compile role edits are unaffected.
    expect(
      evaluateDelegatedCompileChange({
        toolName: "gov_role_apply",
        before: ordinary as never,
        candidate: ordinary as never,
        hasTemplate: false,
        action: "update"
      }).kind
    ).toBe("none");
  });
});

describe("REQ-0377 T3 — rollback preflight & targeted cleanup", () => {
  it("preflight blocks on residual compile tool, disclosure, unmounted roles, and pending operations", async () => {
    await writeAccess(
      {
        mounted_compile: compileRole({
          allow: {
            connections: ["warehouse"],
            tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["orders"], row_access: "all" }],
            tools: ["data_query_compile", "lucy_query"]
          },
          compileDisclosure: {
            roleId: "mounted_compile",
            sources: {
              "warehouse::orders": {
                connectionId: "warehouse",
                sourceName: "orders",
                grantRevision: 1,
                definitionDigest: "a".repeat(64),
                confirmedAt: "2026-12-31T00:00:00.000Z"
              }
            }
          }
        }),
        unmounted_compile: compileRole()
      },
      [{ id: "agent1", name: "Agent 1", enabled: true, role: "mounted_compile", tokens: [] }]
    );
    await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
    await writeFile(path.join(root, ".ktx-ui", "access-write-recovery.json"), "{}", "utf8");
    const preflight = await runCompileRollbackPreflight({ projectRoot: root, pendingOperations: ["op-pending"] });
    expect(preflight.safe).toBe(false);
    const codes = preflight.blockers.map((blocker) => blocker.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        "residual_compile_tool",
        "residual_compile_disclosure",
        "unmounted_compile_role",
        "pending_access_write_recovery",
        "pending_operation"
      ])
    );
    expect(preflight.checked.legacyRoleIds).toEqual(["mounted_compile", "unmounted_compile"]);
  });

  it("targeted cleanup removes only compile fields, deletes safe pure-compile roles, preserves other grants and validates with legacy loader", async () => {
    await writeAccess(
      {
        combo: compileRole({
          allow: {
            connections: ["warehouse"],
            tableSelectors: [
              {
                connection: "warehouse",
                schema: "fin",
                names: ["orders"],
                row_access: "scoped",
                row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
              }
            ],
            tools: ["data_query_compile", "lucy_query"]
          },
          compileDisclosure: {
            roleId: "combo",
            sources: {
              "warehouse::orders": {
                connectionId: "warehouse",
                sourceName: "orders",
                grantRevision: 1,
                definitionDigest: "a".repeat(64),
                confirmedAt: "2026-12-31T00:00:00.000Z"
              }
            }
          }
        }),
        pure_compile: compileRole(),
        keep: {
          description: "keep",
          permission_model_version: 2,
          allow: { tools: ["wiki_search"] }
        }
      },
      [{ id: "agent1", name: "Agent 1", enabled: true, role: "combo", tokens: [] }]
    );
    const result = await executeCompileRollbackCleanup({ projectRoot: root });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(result.safe).toBe(true);
    expect(result.validation.readbackOk).toBe(true);
    expect(result.validation.offlineLegacyLoadOk).toBe(true);
    expect(result.validation.offlineAclOk).toBe(true);
    const config = (await readAccessYaml(root)).config;
    expect(config.roles?.combo?.allow?.tools).toEqual(["lucy_query"]);
    expect(config.roles?.combo?.allow?.tableSelectors?.[0]).toMatchObject({
      row_access: "scoped",
      row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
    });
    expect(config.roles?.combo?.compileDisclosure).toBeUndefined();
    expect(config.roles?.pure_compile).toBeUndefined();
    expect(config.roles?.keep?.allow?.tools).toEqual(["wiki_search"]);
    const preflight = await runCompileRollbackPreflight({ projectRoot: root, ignoreLivePreviewTokens: true });
    expect(preflight.blockers.filter((blocker) => blocker.code.startsWith("residual") || blocker.code === "unmounted_compile_role")).toEqual([]);
  });

  it("blocks deleting a pure-compile role that is still referenced", async () => {
    await writeAccess(
      { pure_referenced: compileRole() },
      [{ id: "agent1", name: "Agent 1", enabled: true, role: "pure_referenced", tokens: [] }]
    );
    const result = await executeCompileRollbackCleanup({ projectRoot: root });
    expect(result.ok, JSON.stringify(result)).toBe(false);
    expect(result.blockers.some((blocker) => blocker.code === "unresolved_role_reference"), JSON.stringify(result.blockers)).toBe(true);
    const config = (await readAccessYaml(root)).config;
    expect(config.roles?.pure_referenced).toBeDefined();
    expect(config.roles?.pure_referenced?.allow?.tools).toEqual(["data_query_compile"]);
    expect(config.roles?.pure_referenced?.compileDisclosure).toBeUndefined();
  });

  it("pending operations block cleanup before any write", async () => {
    await writeAccess({ combo: compileRole() }, []);
    const before = await readFile(path.join(root, "webui", "config", "access.yaml"), "utf8");
    const result = await executeCompileRollbackCleanup({ projectRoot: root, pendingOperations: ["pending-op"] });
    expect(result.ok).toBe(false);
    expect(result.blockers[0]?.code).toBe("pending_operation");
    expect(await readFile(path.join(root, "webui", "config", "access.yaml"), "utf8")).toBe(before);
  });
});
