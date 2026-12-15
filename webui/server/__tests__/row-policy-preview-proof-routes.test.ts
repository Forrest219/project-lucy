import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../index";
import { computeRoleBaseObjectVersion, serializeBaseObjectVersion } from "../admin/access-object-version.js";
import type { YamlAccessConfig, YamlRole } from "../admin/access-config.js";

/**
 * REQ-0172 W2c (B-1) — preview proof at the REAL routes (app.inject, no socket).
 *
 * Authority: docs/specs/lucy-20261202-wide-role-cartesian-elimination-spec.md
 * 「凭据线格式和生命周期（B-1）」+「重放顺序」.
 *
 * Covered:
 *  - preview with `operation` signs a proof; the four write entries consume it;
 *  - committed consumes the proof (a duplicate legacy attempt is rejected);
 *  - tampered affected arrays / wrong actor / stale object → 409 binding_mismatch;
 *  - a well-formed but never-issued proof → 409 unknown (never silently accepted);
 *  - absence of the field keeps the legacy strict recompute path working;
 *  - RACS same-ID + identical-request replay wins over the consumed proof;
 *  - the setup wizard signs role.create and the forwarded proof saves cleanly;
 *  - proof bytes never appear in responses, audit summaries or receipts.
 */

const actorOverride = vi.hoisted(() => ({
  current: null as { accountUid: string; actorId: string } | null
}));

vi.mock("../security/request-actor.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../security/request-actor.js")>();
  return {
    ...actual,
    trustedActorFromRequest: (request: Parameters<typeof actual.trustedActorFromRequest>[0]) => {
      const actor = actual.trustedActorFromRequest(request);
      return actorOverride.current ? { ...actor, ...actorOverride.current } : actor;
    }
  };
});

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

const ACCESS_YAML = `roles:
  analyst:
    description: Analyst role
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - lucy_query
  denylist:
    description: Deletable scoped role
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: East
      tools:
        - lucy_query
  plaindel:
    description: Deletable plain role
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - lucy_query
users:
  - id: zhangsan
    name: 张三
    enabled: true
    role: analyst
    tokens: []
defaults:
  deny_tools: []
`;

const TABLE = { connection: "warehouse", schema: "fin", name: "fin_ledger" };

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-proof-routes-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), FIN_SCHEMA_YAML, "utf8");
  return root;
}

function scopedAllow(value: string) {
  return {
    connections: ["warehouse"],
    tableSelectors: [
      {
        connection: "warehouse",
        schema: "fin",
        names: ["fin_ledger"],
        row_access: "scoped",
        row_policy: { predicates: [{ field: "region", op: "eq", value }] }
      }
    ],
    tools: ["lucy_query"]
  };
}

function draftRole(value: string) {
  return { description: "Analyst role", permission_model_version: 2, allow: scopedAllow(value) };
}

type App = Awaited<ReturnType<typeof buildServer>>;

async function preview(
  app: App,
  body: Record<string, unknown>
): Promise<{ statusCode: number; confirmation: Record<string, unknown>; proof?: string }> {
  const res = await app.inject({ method: "POST", url: "/api/admin/roles/preview-row-policy", payload: body });
  expect(res.statusCode).toBe(200);
  const data = res.json().data as { ok: boolean; confirmation?: Record<string, unknown> };
  expect(data.ok).toBe(true);
  expect(data.confirmation).toBeDefined();
  return {
    statusCode: res.statusCode,
    confirmation: data.confirmation!,
    proof: data.confirmation?.previewProof as string | undefined
  };
}

async function patchRole(app: App, value: string, confirmation?: unknown): Promise<{ statusCode: number; body: any }> {
  const res = await app.inject({
    method: "PATCH",
    url: "/api/admin/roles/analyst",
    payload: {
      dryRun: false,
      patch: { allow: scopedAllow(value) },
      ...(confirmation === undefined ? {} : { rowPolicyConfirmation: confirmation })
    }
  });
  return { statusCode: res.statusCode, body: res.json() };
}

/** Save with `previewProof` removed → the legacy strict-recompute path. */
function stripProof(confirmation: Record<string, unknown>): Record<string, unknown> {
  const { previewProof: _ignored, ...rest } = confirmation;
  return rest;
}

async function accessText(): Promise<string> {
  return readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
}

async function auditRowsJson(): Promise<string> {
  const { getAuditDb } = await import("../admin/audit");
  const db = await getAuditDb();
  const rows = db
    .prepare("SELECT id, change_type, old_summary, new_summary, diff FROM config_change_log ORDER BY id")
    .all() as Array<Record<string, unknown>>;
  return JSON.stringify(rows);
}

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  projectRoot = await makeProject();
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  actorOverride.current = null;
});

afterEach(async () => {
  // Drain the proxy writer as well as the admin handle before removing the fixture.
  const { closeRebuildWriteWorker } = await import("../proxy/audit-rebuild-write.js");
  const { closeAuditDb } = await import("../proxy/audit.js");
  const { resetAuditDbForTests } = await import("../admin/audit");
  await closeRebuildWriteWorker();
  closeAuditDb();
  resetAuditDbForTests();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("preview proof at the real routes (B-1)", () => {
  it("preview with operation signs a proof; the bound PATCH save commits and consumes it", async () => {
    const app = buildServer();
    await app.ready();

    const { confirmation, proof } = await preview(app, {
      roleId: "analyst",
      role: draftRole("East"),
      tables: [TABLE],
      operation: "role.patch"
    });
    expect(proof).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const save = await patchRole(app, "East", confirmation);
    expect(save.statusCode).toBe(200);
    expect(save.body.data.status).toBe("committed");

    // The exact duplicate (same proof) is rejected: committed consumed it.
    const duplicate = await patchRole(app, "East", confirmation);
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.body.error.code).toBe("ROW_POLICY_PREVIEW_REQUIRED");
    expect(duplicate.body.error.detail.reason).toBe("unknown");

    // Proof bytes never surface: not in responses, not in the audit channel.
    expect(JSON.stringify(confirmation)).toContain(proof); // (the echo itself)
    expect(JSON.stringify(save.body)).not.toContain(proof);
    expect(JSON.stringify(duplicate.body)).not.toContain(proof);
    expect(await auditRowsJson()).not.toContain(proof);
    await app.close();
  });

  it("legacy confirmation (no operation at preview) keeps the strict-recompute save working", async () => {
    const app = buildServer();
    await app.ready();
    const { confirmation, proof } = await preview(app, {
      roleId: "analyst",
      role: draftRole("East"),
      tables: [TABLE]
    });
    expect(proof).toBeUndefined();
    const save = await patchRole(app, "East", confirmation);
    expect(save.statusCode).toBe(200);
    expect(save.body.data.status).toBe("committed");
    await app.close();
  });

  it("a well-formed but never-issued proof is never silently accepted", async () => {
    const app = buildServer();
    await app.ready();
    const { confirmation } = await preview(app, {
      roleId: "analyst",
      role: draftRole("East"),
      tables: [TABLE]
    });
    const forged = randomBytes(32).toString("base64url");
    const save = await patchRole(app, "East", { ...confirmation, previewProof: forged });
    expect(save.statusCode).toBe(409);
    expect(save.body.error.detail.reason).toBe("unknown");
    expect(JSON.stringify(save.body)).not.toContain(forged);
    await app.close();
  });

  it("tampered affected arrays are refused WITHOUT consuming the proof", async () => {
    const app = buildServer();
    await app.ready();
    const { confirmation, proof } = await preview(app, {
      roleId: "analyst",
      role: draftRole("East"),
      tables: [TABLE],
      operation: "role.patch"
    });
    const tampered = { ...confirmation, affectedAgentIds: [...(confirmation.affectedAgentIds as string[]), "mallory"] };
    const rejected = await patchRole(app, "East", tampered);
    expect(rejected.statusCode).toBe(409);
    expect(rejected.body.error.detail.reason).toBe("binding_mismatch");

    const retry = await patchRole(app, "East", confirmation);
    expect(retry.statusCode).toBe(200);
    expect(JSON.stringify(retry.body)).not.toContain(proof);
    await app.close();
  });

  it("a proof minted for another actor rejects with binding_mismatch", async () => {
    const app = buildServer();
    await app.ready();
    const { confirmation } = await preview(app, {
      roleId: "analyst",
      role: draftRole("East"),
      tables: [TABLE],
      operation: "role.patch"
    });
    actorOverride.current = { accountUid: "uid_mallory", actorId: "mallory" };
    const save = await patchRole(app, "East", confirmation);
    expect(save.statusCode).toBe(409);
    expect(save.body.error.detail.reason).toBe("binding_mismatch");
    await app.close();
  });

  it("a stale proof (object moved meanwhile) rejects with binding_mismatch", async () => {
    const app = buildServer();
    await app.ready();
    const { confirmation } = await preview(app, {
      roleId: "analyst",
      role: draftRole("East"),
      tables: [TABLE],
      operation: "role.patch"
    });
    // An unrelated legitimate save advances the object version in between.
    const interim = await preview(app, { roleId: "analyst", role: draftRole("West"), tables: [TABLE] });
    const moved = await patchRole(app, "West", interim.confirmation);
    expect(moved.statusCode).toBe(200);

    const stale = await patchRole(app, "East", confirmation);
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error.detail.reason).toBe("binding_mismatch");
    await app.close();
  });

  it("RACS same-ID + identical-request replay wins over the consumed proof", async () => {
    const app = buildServer();
    await app.ready();
    const cfg = parse(await accessText()) as YamlAccessConfig;
    const baseObjectVersion = serializeBaseObjectVersion(
      computeRoleBaseObjectVersion("analyst", cfg.roles!.analyst as YamlRole)
    );
    const clientOperationId = randomUUID();
    const dry = await app.inject({
      method: "PATCH",
      url: "/api/admin/roles/analyst",
      payload: { dryRun: true, patch: { allow: scopedAllow("East") }, baseObjectVersion, operationId: clientOperationId }
    });
    expect(dry.statusCode).toBe(200);
    const previewToken = (dry.json().data as { previewToken: string }).previewToken;
    expect(previewToken).toContain("racs-v1");

    const { confirmation } = await preview(app, {
      roleId: "analyst",
      role: draftRole("East"),
      tables: [TABLE],
      operation: "role.patch"
    });
    const payload = {
      dryRun: false,
      patch: { allow: scopedAllow("East") },
      baseObjectVersion,
      previewToken,
      operationId: clientOperationId,
      rowPolicyConfirmation: confirmation
    };
    const first = await app.inject({ method: "PATCH", url: "/api/admin/roles/analyst", payload });
    expect(first.statusCode).toBe(200);
    expect(first.json().data.written).toBe(true);
    const auditId = first.json().data.auditId;

    // The exact retry replays the recorded receipt even though the proof was consumed.
    const retry = await app.inject({ method: "PATCH", url: "/api/admin/roles/analyst", payload });
    expect(retry.statusCode).toBe(200);
    expect(retry.json().data.auditId).toBe(auditId);
    await app.close();
  });

  it("create, copy and delete consume their bound proofs", async () => {
    const app = buildServer();
    await app.ready();

    const createPreview = await preview(app, {
      roleId: "east_role",
      role: draftRole("East"),
      tables: [TABLE],
      operation: "role.create"
    });
    expect(createPreview.proof).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const created = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      payload: { dryRun: false, roleId: "east_role", role: draftRole("East"), rowPolicyConfirmation: createPreview.confirmation }
    });
    expect(created.statusCode).toBe(200);
    expect(await accessText()).toContain("east_role:");

    const copyPreview = await preview(app, {
      roleId: "east_copy",
      role: draftRole("East"),
      tables: [TABLE],
      operation: "role.copy",
      copySourceRoleId: "east_role"
    });
    expect(copyPreview.proof).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const copied = await app.inject({
      method: "POST",
      url: "/api/admin/roles/east_role/copy",
      payload: { dryRun: false, newRoleId: "east_copy", role: draftRole("East"), rowPolicyConfirmation: copyPreview.confirmation }
    });
    expect(copied.statusCode).toBe(200);
    expect(await accessText()).toContain("east_copy:");

    const deletePreview = await preview(app, {
      roleId: "denylist",
      removeRole: true,
      tables: [TABLE],
      operation: "role.delete"
    });
    expect(deletePreview.proof).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const removed = await app.inject({
      method: "DELETE",
      url: "/api/admin/roles/denylist",
      payload: { dryRun: false, rowPolicyConfirmation: deletePreview.confirmation }
    });
    expect(removed.statusCode).toBe(200);
    expect(await accessText()).not.toContain("denylist:");

    // Duplicates with the consumed proofs are refused.
    const duplicateCreate = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      payload: { dryRun: false, roleId: "east_role", role: draftRole("East"), rowPolicyConfirmation: createPreview.confirmation }
    });
    expect(duplicateCreate.statusCode).toBe(409); // ROLE_ID_TAKEN (proof consumed too)
    await app.close();
  });

  it("the setup wizard signs role.create and the forwarded proof saves cleanly", async () => {
    const app = buildServer();
    await app.ready();
    const wizardBody = {
      agentId: "zhangsan",
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "fin_ledger",
      predicates: [{ field: "region", op: "eq", value: "East" }]
    };
    const dry = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/setup-wizard",
      payload: { ...wizardBody, dryRun: true }
    });
    expect(dry.statusCode).toBe(200);
    const data = dry.json().data as {
      roleId: string;
      confirmation: Record<string, unknown> & { previewProof?: string };
    };
    expect(data.confirmation.previewProof).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const applied = await app.inject({
      method: "POST",
      url: "/api/admin/row-policy/setup-wizard",
      payload: { ...wizardBody, dryRun: false, replaceRoles: true, rowPolicyConfirmation: data.confirmation }
    });
    expect(applied.statusCode).toBe(200);
    expect(await accessText()).toContain(`${data.roleId}:`);
    await app.close();
  });

  it("rejects an unknown operation at the preview route", async () => {
    const app = buildServer();
    await app.ready();
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/roles/preview-row-policy",
      payload: { roleId: "analyst", tables: [TABLE], operation: "role.nuke" }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("INVALID_PREVIEW_OPERATION");
    await app.close();
  });
});

/**
 * B-1 boundary: an explicitly present `previewProof` is guarded at EVERY
 * write entry — also on routes that require no row-policy confirmation.
 * Malformed / unknown / wrong-action proofs reject 409 BEFORE any audit or
 * configuration write; a well-formed proof bound to the matching complete
 * preview claims once and is consumed by the commit.
 */
function plainAllow() {
  return {
    connections: ["warehouse"],
    tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["fin_ledger"], row_access: "all" }],
    tools: ["lucy_query"]
  };
}

function plainRoleDraft() {
  return { description: "Plain role", permission_model_version: 2, allow: plainAllow() };
}

async function patchDescription(
  app: App,
  description: string,
  confirmation?: unknown
): Promise<{ statusCode: number; body: any }> {
  const res = await app.inject({
    method: "PATCH",
    url: "/api/admin/roles/analyst",
    payload: {
      dryRun: false,
      patch: { description },
      ...(confirmation === undefined ? {} : { rowPolicyConfirmation: confirmation })
    }
  });
  return { statusCode: res.statusCode, body: res.json() };
}

describe("B-1 boundary: an explicit previewProof is guarded at every write entry", () => {
  it("rejects a malformed proof on the no-row-policy PATCH before any write", async () => {
    const app = buildServer();
    await app.ready();
    // A REAL legacy confirmation envelope carrying a malformed proof field.
    const { confirmation } = await preview(app, { roleId: "analyst", role: plainRoleDraft(), tables: [TABLE] });
    const tampered = { ...confirmation, previewProof: "not-a-proof" };
    const before = await accessText();
    const auditBefore = await auditRowsJson();

    const save = await patchDescription(app, "must-not-land", tampered);
    expect(save.statusCode).toBe(409);
    expect(save.body.error.code).toBe("ROW_POLICY_PREVIEW_REQUIRED");
    expect(save.body.error.detail.reason).toBe("malformed");
    expect(JSON.stringify(save.body)).not.toContain("not-a-proof");

    expect(await accessText()).toBe(before);
    expect(await auditRowsJson()).toBe(auditBefore);
    await app.close();
  });

  it("rejects a well-formed but unknown proof on the no-row-policy PATCH", async () => {
    const app = buildServer();
    await app.ready();
    const { confirmation } = await preview(app, { roleId: "analyst", role: plainRoleDraft(), tables: [TABLE] });
    const forged = { ...confirmation, previewProof: randomBytes(32).toString("base64url") };
    const before = await accessText();
    const auditBefore = await auditRowsJson();

    const save = await patchDescription(app, "must-not-land", forged);
    expect(save.statusCode).toBe(409);
    expect(save.body.error.detail.reason).toBe("unknown");
    expect(await accessText()).toBe(before);
    expect(await auditRowsJson()).toBe(auditBefore);
    await app.close();
  });

  it("rejects a proof minted for another action (role.delete) on the no-row-policy PATCH", async () => {
    const app = buildServer();
    await app.ready();
    const { confirmation } = await preview(app, {
      roleId: "denylist",
      removeRole: true,
      tables: [TABLE],
      operation: "role.delete"
    });
    expect(confirmation.previewProof).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const before = await accessText();
    const auditBefore = await auditRowsJson();

    const save = await patchDescription(app, "must-not-land", confirmation);
    expect(save.statusCode).toBe(409);
    expect(save.body.error.detail.reason).toBe("binding_mismatch");
    // Refused WITHOUT consuming: the bound delete save still consumes its proof.
    expect(await accessText()).toBe(before);
    expect(await auditRowsJson()).toBe(auditBefore);
    const removed = await app.inject({
      method: "DELETE",
      url: "/api/admin/roles/denylist",
      payload: { dryRun: false, rowPolicyConfirmation: confirmation }
    });
    expect(removed.statusCode).toBe(200);
    await app.close();
  });

  it("a matching proof on the no-row-policy PATCH commits once and is consumed", async () => {
    const app = buildServer();
    await app.ready();
    const { confirmation, proof } = await preview(app, {
      roleId: "analyst",
      role: plainRoleDraft(),
      tables: [TABLE],
      operation: "role.patch"
    });
    expect(proof).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const save = await patchDescription(app, "boundary-proof-ok", confirmation);
    expect(save.statusCode).toBe(200);
    expect(save.body.data.status).toBe("committed");
    expect(await accessText()).toContain("boundary-proof-ok");
    expect(JSON.stringify(save.body)).not.toContain(proof);

    // Consumed by the commit: the duplicate proof attempt rejects pre-write.
    const duplicate = await patchDescription(app, "must-not-land", confirmation);
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.body.error.detail.reason).toBe("unknown");
    expect(await accessText()).not.toContain("must-not-land");
    await app.close();
  });

  it("rejects a malformed proof on the row-policy PATCH before any write", async () => {
    const app = buildServer();
    await app.ready();
    const { confirmation } = await preview(app, { roleId: "analyst", role: draftRole("East"), tables: [TABLE] });
    const before = await accessText();
    const auditBefore = await auditRowsJson();

    const save = await patchRole(app, "East", { ...confirmation, previewProof: null });
    expect(save.statusCode).toBe(409);
    expect(save.body.error.code).toBe("ROW_POLICY_PREVIEW_REQUIRED");
    expect(save.body.error.detail.reason).toBe("malformed");
    expect(await accessText()).toBe(before);
    expect(await auditRowsJson()).toBe(auditBefore);
    await app.close();
  });

  it("rejects an unknown proof on a no-row-policy CREATE before the role exists", async () => {
    const app = buildServer();
    await app.ready();
    const { confirmation } = await preview(app, { roleId: "plain_new", role: plainRoleDraft(), tables: [TABLE] });
    const auditBefore = await auditRowsJson();

    const created = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      payload: {
        dryRun: false,
        roleId: "plain_new",
        role: plainRoleDraft(),
        rowPolicyConfirmation: { ...confirmation, previewProof: randomBytes(32).toString("base64url") }
      }
    });
    expect(created.statusCode).toBe(409);
    expect(created.json().error.detail.reason).toBe("unknown");
    expect(await accessText()).not.toContain("plain_new:");
    expect(await auditRowsJson()).toBe(auditBefore);
    await app.close();
  });

  it("rejects a malformed proof on a no-row-policy COPY before the role exists", async () => {
    const app = buildServer();
    await app.ready();
    const { confirmation } = await preview(app, { roleId: "analyst_copy", role: plainRoleDraft(), tables: [TABLE] });
    const auditBefore = await auditRowsJson();

    const copied = await app.inject({
      method: "POST",
      url: "/api/admin/roles/analyst/copy",
      payload: {
        dryRun: false,
        newRoleId: "analyst_copy",
        role: plainRoleDraft(),
        rowPolicyConfirmation: { ...confirmation, previewProof: "tampered" }
      }
    });
    expect(copied.statusCode).toBe(409);
    expect(copied.json().error.detail.reason).toBe("malformed");
    expect(await accessText()).not.toContain("analyst_copy:");
    expect(await auditRowsJson()).toBe(auditBefore);
    await app.close();
  });

  it("rejects an unknown proof on a no-row-policy DELETE before the role is removed", async () => {
    const app = buildServer();
    await app.ready();
    const { confirmation } = await preview(app, { roleId: "plaindel", removeRole: true, tables: [TABLE] });
    const auditBefore = await auditRowsJson();

    const removed = await app.inject({
      method: "DELETE",
      url: "/api/admin/roles/plaindel",
      payload: {
        dryRun: false,
        rowPolicyConfirmation: { ...confirmation, previewProof: randomBytes(32).toString("base64url") }
      }
    });
    expect(removed.statusCode).toBe(409);
    expect(removed.json().error.detail.reason).toBe("unknown");
    expect(await accessText()).toContain("plaindel:");
    expect(await auditRowsJson()).toBe(auditBefore);
    await app.close();
  });
});
