import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { Response as InjectResponse } from "light-my-request";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildRacsReceipt,
  canViewWalOperationReceipt,
  embedRacsReceiptInSummary,
  mergeTerminalIntoRacsReceipt,
  queryAccessWriteStatus,
  racsIdempotencyKey
} from "../admin/access-write-status.js";
import { recordConfigChange, resetAuditDbForTests, updateConfigChangeStatus } from "../admin/audit.js";
import { closeSecurityStore } from "../security/instance.js";
import { resetAdminsCache } from "../auth/admins-store.js";
import { readSessionClaims, resetSessionSecretCache } from "../auth/session.js";
import { trustedActorFromRequest } from "../security/request-actor.js";
import { claimInFlight, resetAuthorizationWriteLivenessForTests } from "../runtime/authorization-write-liveness.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "../access-store/wal-location.js";
import type { WalConnection } from "../access-store/wal-schema.js";
import { createOperationClaimWriter } from "../access-store/wal-operation-claims.js";
import { commitPreparedWalRevision, type WalCommitBaseline } from "../access-store/wal-revision-commit.js";
import { recordWalRuntimeAck } from "../access-store/wal-runtime-receipts.js";
import {
  createWalReceiptStatusLookup,
  openWalReceiptStatusSource,
  type WalOperationReceiptLookup,
  type WalReceiptStatusSource
} from "../access-store/wal-receipt-status.js";

const OPERATION_ID = "510a6c2d-2f0d-4f10-9c36-6d4db7d00171";
const OTHER_OPERATION_ID = "6a2f4f03-7d0c-4f52-9b2d-2c66d0b7a171";
const INFLIGHT_OPERATION_ID = "4f4b4e2e-1710-4171-8171-1710171e1710";
const OWNER_UID = "0171b055-0000-4000-8000-000000000171";
const OWNER_WAL_KEY = `account:${OWNER_UID}`;
const OPERATOR_UID = "0171b055-1111-4000-8000-000000000172";

const GENESIS: WalCommitBaseline = { policyRev: 0, accessCommitRev: 0, catalogRev: 0, templateRev: 0 };

let projectRoot: string;
let savedEnv: Record<string, string | undefined>;
let app: FastifyInstance;
let appLegacy: FastifyInstance | undefined;
let writer: WalConnection | undefined;
let reader: WalConnection | undefined;
let source: WalReceiptStatusSource | undefined;
let walLookup: WalOperationReceiptLookup | undefined;

const ENV_KEYS = [
  "KTX_PROJECT_ROOT",
  "LUCY_AUDIT_DB",
  "LUCY_WEBUI_AUTH",
  "LUCY_ADMINS_CONFIG_PATH",
  "LUCY_WEBUI_SESSION_SECRET"
] as const;

/** Capture the read-only authority lookup for injection into the NEXT built app. */
function captureReaderLookup(): void {
  if (!reader) throw new Error("reader not open");
  walLookup = createWalReceiptStatusLookup(reader.db);
}

function seedAuthority(conn: WalConnection): void {
  conn.db.exec(`UPDATE migration_state SET status = 'completed';
    INSERT INTO roles VALUES ('reporting', 1, 1, '{}', 1, 'initial', 'initial');`);
}

/** Real claim + real WAL short commit; returns the committed policy revision. */
function commitOperation(conn: WalConnection, operationId: string, actor: string, base = GENESIS): number {
  expect(createOperationClaimWriter(conn).claim({
    operationId, actor, requestDigest: `request-${operationId}`
  })).toEqual({ status: "claimed" });
  const outcome = commitPreparedWalRevision(conn.db, {
    operationId,
    actor,
    requestDigest: `request-${operationId}`,
    expected: base,
    accessConfigDigest: `cfg-${operationId}`,
    changedRoleIds: ["reporting"],
    changedAgentIds: [],
    deps: { catalogRev: 0, rowPolicyTemplateRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables" },
    checkRows: () => "ok",
    applyPreparedRows: (db, rev) => {
      db.prepare("UPDATE roles SET object_version = object_version + 1, updated_commit_rev = ? WHERE role_id = 'reporting'")
        .run(rev);
      return undefined;
    }
  });
  expect(outcome).toMatchObject({ status: "committed", persisted: true, runtimeAck: false });
  if (outcome.status !== "committed") throw new Error("commit failed in test setup");
  return outcome.notice.newRev;
}

async function seedLegacyCommittedReceipt(operationId: string): Promise<void> {
  const receipt = buildRacsReceipt({
    submitterAccountUid: OWNER_UID,
    submitterActorId: "operator-a",
    objectKind: "role",
    objectId: "analyst",
    requestDigest: "a".repeat(64),
    baseObjectVersion: "role/analyst@v1",
    committedObjectVersion: "role/analyst@v2",
    candidateConfigDigest: "b".repeat(64)
  });
  const id = await recordConfigChange({
    filePath: "webui/config/access.yaml",
    changeType: "role_update",
    actor: receipt.submitterActorId,
    assetKind: "governance",
    operation: "role.update",
    targetId: receipt.objectId,
    newSummary: embedRacsReceiptInSummary({ label: receipt.objectId }, receipt),
    idempotencyKey: racsIdempotencyKey(operationId),
    writeStatus: "pending"
  });
  expect(id).toBeTruthy();
  await updateConfigChangeStatus({
    id: id!,
    writeStatus: "committed",
    newSummary: embedRacsReceiptInSummary(
      { label: receipt.objectId },
      mergeTerminalIntoRacsReceipt(receipt, {
        runtimeAck: true,
        effectiveDigest: receipt.candidateConfigDigest,
        writeStatus: "committed"
      })
    )
  });
}

async function startApp(): Promise<void> {
  const { buildServer } = await import("../index.js");
  app = buildServer({ accessWriteStatusWalLookup: walLookup ?? null });
  await app.ready();
}

function sessionCookie(response: InjectResponse): string {
  const raw = response.headers["set-cookie"];
  const first = Array.isArray(raw) ? raw[0] : String(raw);
  return first.split(";")[0];
}

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-access-write-status-wal-"));
  await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  savedEnv = {};
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
});

afterEach(async () => {
  source?.close();
  reader?.close();
  writer?.close();
  source = undefined;
  reader = undefined;
  writer = undefined;
  walLookup = undefined;
  if (app) await app.close();
  if (appLegacy) await appLegacy.close();
  appLegacy = undefined;
  closeSecurityStore();
  resetAuthorizationWriteLivenessForTests();
  resetAuditDbForTests();
  resetAdminsCache();
  resetSessionSecretCache();
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  await rm(projectRoot, { recursive: true, force: true });
});

describe("GET /api/admin/access-write-status/:operationId — explicit WAL profile", () => {
  beforeEach(async () => {
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
    process.env.LUCY_WEBUI_AUTH = "off";
    resetAuditDbForTests();
    writer = await openPrivateAccessWriter(projectRoot);
    seedAuthority(writer);
    reader = await openPrivateAccessReader(projectRoot);
    captureReaderLookup();
    await startApp();
  });

  it("never falls back to the legacy audit receipt when the WAL authority is explicit", async () => {
    await seedLegacyCommittedReceipt(OPERATION_ID);
    const response = await app.inject({ method: "GET", url: `/api/admin/access-write-status/${OPERATION_ID}` });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({
      operationId: OPERATION_ID,
      outcome: "unknown",
      disclosure: "no_durable_record"
    });
  });

  it("surfaces a claimed operation as unknown with persisted/runtimeAck both false", async () => {
    expect(createOperationClaimWriter(writer!).claim({
      operationId: OPERATION_ID, actor: OWNER_WAL_KEY, requestDigest: `request-${OPERATION_ID}`
    })).toEqual({ status: "claimed" });
    const response = await app.inject({ method: "GET", url: `/api/admin/access-write-status/${OPERATION_ID}` });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({
      operationId: OPERATION_ID,
      outcome: "unknown",
      persisted: false,
      runtimeAck: false,
      disclosure: "operation_claimed"
    });
  });

  it("surfaces a persisted commit and runtime activation pending separately", async () => {
    const rev = commitOperation(writer!, OPERATION_ID, OWNER_WAL_KEY);
    expect(rev).toBe(1);
    const response = await app.inject({ method: "GET", url: `/api/admin/access-write-status/${OPERATION_ID}` });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    // Exactly the shape the existing 1s/15s frontend poller consumes:
    // persisted=true, runtimeAck=false at the exact policyRev keeps polling.
    expect(data).toEqual({
      operationId: OPERATION_ID,
      outcome: "committed",
      persisted: true,
      runtimeAck: false,
      policyRev: 1,
      disclosure: "runtime_activation_pending"
    });
  });

  it("surfaces a late runtime ack recorded after a cold control-plane restart", async () => {
    const rev = commitOperation(writer!, OPERATION_ID, OWNER_WAL_KEY);
    writer!.close(); // control plane stops cold before the data plane activates
    reader!.close();

    const restarted = await openPrivateAccessWriter(projectRoot);
    expect(recordWalRuntimeAck(restarted.db, { operationId: OPERATION_ID, activePolicyRev: rev }))
      .toEqual({ operationId: OPERATION_ID, policyRev: 1, persisted: true, runtimeAck: true });
    const ackAudit = restarted.db.prepare(
      "SELECT status, summary FROM config_change_log WHERE operation_id = ? AND status = 'runtime_activated'"
    ).get(OPERATION_ID) as { status: string; summary: string } | undefined;
    expect(ackAudit?.status).toBe("runtime_activated");
    restarted.close();

    // A restarted control plane builds a NEW app wired to a fresh read-only
    // source — the lookup is per app instance, never re-pointed in place.
    await app.close();
    source = await openWalReceiptStatusSource(projectRoot);
    walLookup = source;
    await startApp();

    const response = await app.inject({ method: "GET", url: `/api/admin/access-write-status/${OPERATION_ID}` });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({
      operationId: OPERATION_ID,
      outcome: "committed",
      persisted: true,
      runtimeAck: true,
      policyRev: 1
    });
  });

  it("fails closed on a stale mismatched recorded revision", async () => {
    const rev = commitOperation(writer!, OPERATION_ID, OWNER_WAL_KEY);
    expect(recordWalRuntimeAck(writer!.db, { operationId: OPERATION_ID, activePolicyRev: rev }))
      .toMatchObject({ runtimeAck: true });
    writer!.db.prepare("UPDATE idempotency_keys SET policy_rev = 99 WHERE operation_id = ?").run(OPERATION_ID);
    const response = await app.inject({ method: "GET", url: `/api/admin/access-write-status/${OPERATION_ID}` });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    // A stale rev never surfaces success, and no partial receipt leaks through.
    expect(data.outcome).toBe("unknown");
    expect(data.disclosure).toBe("committed_receipt_evidence_missing");
    expect(data.persisted).toBeUndefined();
    expect(data.runtimeAck).toBeUndefined();
    expect(data.policyRev).toBeUndefined();
  });

  it("fails closed when the committed audit summary carries the activation flag", async () => {
    commitOperation(writer!, OPERATION_ID, OWNER_WAL_KEY);
    // The committed marker must describe persisted:true/runtimeAck:false at
    // the exact revision — claiming activation inside it is contradictory.
    writer!.db.prepare(
      "UPDATE config_change_log SET summary = json_set(summary, '$.runtimeAck', json('true')) WHERE operation_id = ? AND status = 'committed'"
    ).run(OPERATION_ID);
    const response = await app.inject({ method: "GET", url: `/api/admin/access-write-status/${OPERATION_ID}` });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.outcome).toBe("unknown");
    expect(data.disclosure).toBe("committed_receipt_evidence_missing");
    expect(data.persisted).toBeUndefined();
    expect(data.runtimeAck).toBeUndefined();
    expect(data.policyRev).toBeUndefined();
  });

  it("fails closed when the runtime_activated audit summary drops persistence", async () => {
    const rev = commitOperation(writer!, OPERATION_ID, OWNER_WAL_KEY);
    expect(recordWalRuntimeAck(writer!.db, { operationId: OPERATION_ID, activePolicyRev: rev }))
      .toMatchObject({ runtimeAck: true });
    // The runtime_activated marker must describe persisted:true/runtimeAck:true
    // — an acknowledgment that forgot the persisted stage is contradictory.
    writer!.db.prepare(
      "UPDATE config_change_log SET summary = json_set(summary, '$.persisted', json('false')) WHERE operation_id = ? AND status = 'runtime_activated'"
    ).run(OPERATION_ID);
    const response = await app.inject({ method: "GET", url: `/api/admin/access-write-status/${OPERATION_ID}` });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.outcome).toBe("unknown");
    expect(data.disclosure).toBe("committed_receipt_evidence_missing");
    expect(data.persisted).toBeUndefined();
    expect(data.runtimeAck).toBeUndefined();
    expect(data.policyRev).toBeUndefined();
  });

  it("binds the receipt to the claiming account_uid, not a reused display id", async () => {
    commitOperation(writer!, OPERATION_ID, OWNER_WAL_KEY);
    const foreign = trustedActorFromRequest({
      lucyAdmin: {
        admin: {
          id: "operator-a",
          account_uid: OPERATOR_UID,
          role: "operator",
          display_name: "Op",
          password_hash: "scrypt:x",
          created_at: new Date().toISOString()
        },
        session: null,
        stateUnavailable: false,
        authMode: "required"
      }
    } as never);
    expect(await queryAccessWriteStatus(OPERATION_ID, foreign, { walLookup: walLookup! })).toBeNull();
    expect(canViewWalOperationReceipt(foreign, OWNER_WAL_KEY)).toBe(false);
    const displayIdReuse = { ...foreign, accountUid: null, actorId: OWNER_UID };
    expect(canViewWalOperationReceipt(displayIdReuse, OWNER_WAL_KEY)).toBe(false);
    const claimant = { ...foreign, accountUid: OWNER_UID };
    expect(await queryAccessWriteStatus(OPERATION_ID, claimant, { walLookup: walLookup! })).toMatchObject({
      outcome: "committed",
      persisted: true,
      runtimeAck: false,
      policyRev: 1
    });
    // The same operation queried without any option flow stays pure legacy.
    expect(await queryAccessWriteStatus(OPERATION_ID, undefined, {})).toMatchObject({
      outcome: "unknown",
      disclosure: "no_durable_record"
    });
  });
});

describe("GET /api/admin/access-write-status/:operationId — WAL profile with real login", () => {
  beforeEach(async () => {
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
    process.env.LUCY_WEBUI_AUTH = "required";
    process.env.LUCY_ADMINS_CONFIG_PATH = path.join(projectRoot, "webui", "config", "admins.yaml");
    process.env.LUCY_WEBUI_SESSION_SECRET = "test-session-secret-32bytes-min!!";
    await writeFile(process.env.LUCY_ADMINS_CONFIG_PATH, 'version: "1"\nadmins: []\n', "utf8");
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), "users: []\n", "utf8");
    await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
    resetAdminsCache();
    resetSessionSecretCache();
    writer = await openPrivateAccessWriter(projectRoot);
    seedAuthority(writer);
    reader = await openPrivateAccessReader(projectRoot);
    captureReaderLookup();
    await startApp();
  });

  it("closes the receipt to other accounts and opens it to the claimant owner", async () => {
    const boot = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      payload: { adminId: "boss", displayName: "Boss", password: "correct-horse" }
    });
    expect(boot.statusCode).toBe(200);
    const ownerCookie = sessionCookie(boot);
    const ownerUid = (await readSessionClaims({ headers: { cookie: ownerCookie } } as never))?.uid;
    expect(ownerUid).toBeTruthy();

    commitOperation(writer!, OPERATION_ID, `account:${ownerUid}`);

    const created = await app.inject({
      method: "POST",
      url: "/api/admin/admins",
      headers: { cookie: ownerCookie },
      payload: { adminId: "operatorx", displayName: "Operator X", password: "correct-horse-2" }
    });
    expect(created.statusCode).toBe(200);
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { adminId: "operatorx", password: "correct-horse-2" }
    });
    expect(login.statusCode).toBe(200);
    const operatorCookie = sessionCookie(login);

    const ownerSees = await app.inject({
      method: "GET",
      url: `/api/admin/access-write-status/${OPERATION_ID}`,
      headers: { cookie: ownerCookie }
    });
    expect(ownerSees.statusCode).toBe(200);
    expect(ownerSees.json().data).toMatchObject({
      outcome: "committed",
      persisted: true,
      runtimeAck: false,
      policyRev: 1
    });

    const operatorSees = await app.inject({
      method: "GET",
      url: `/api/admin/access-write-status/${OPERATION_ID}`,
      headers: { cookie: operatorCookie }
    });
    expect(operatorSees.statusCode).toBe(403);
    expect(operatorSees.json().error.code).toBe("ACCESS_WRITE_STATUS_FORBIDDEN");

    const unknownForOperator = await app.inject({
      method: "GET",
      url: `/api/admin/access-write-status/${OTHER_OPERATION_ID}`,
      headers: { cookie: operatorCookie }
    });
    expect(unknownForOperator.statusCode).toBe(200);
    expect(unknownForOperator.json().data.disclosure).toBe("no_durable_record");
  });
});

describe("explicit WAL profile beside a pure-legacy app — no authority bleed", () => {
  beforeEach(async () => {
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
    process.env.LUCY_WEBUI_AUTH = "off";
    resetAuditDbForTests();
    writer = await openPrivateAccessWriter(projectRoot);
    seedAuthority(writer);
    reader = await openPrivateAccessReader(projectRoot);
    captureReaderLookup();
    // Two independent app instances alive at the SAME time in one process:
    // one wired to the WAL authority, one with no option (pure legacy).
    const { buildServer } = await import("../index.js");
    app = buildServer({ accessWriteStatusWalLookup: walLookup });
    appLegacy = buildServer();
    await Promise.all([app.ready(), appLegacy.ready()]);
  });

  it("keeps each app on its own receipt authority in both directions", async () => {
    const walRev = commitOperation(writer!, OPERATION_ID, OWNER_WAL_KEY);
    expect(walRev).toBe(1);
    await seedLegacyCommittedReceipt(OTHER_OPERATION_ID);
    claimInFlight({
      operationId: INFLIGHT_OPERATION_ID,
      accountUid: OWNER_UID,
      actorId: "operator-a",
      objectKind: "role",
      objectId: "analyst",
      action: "edit",
      requestDigest: "a".repeat(64)
    });

    // The WAL app answers from the authority lookup alone...
    const walAppCommitted = await app.inject({
      method: "GET",
      url: `/api/admin/access-write-status/${OPERATION_ID}`
    });
    expect(walAppCommitted.statusCode).toBe(200);
    expect(walAppCommitted.json().data).toEqual({
      operationId: OPERATION_ID,
      outcome: "committed",
      persisted: true,
      runtimeAck: false,
      policyRev: 1,
      disclosure: "runtime_activation_pending"
    });
    // ...the legacy-only receipt is invisible to it (WAL missing is final)...
    const walAppSeesLegacyOp = await app.inject({
      method: "GET",
      url: `/api/admin/access-write-status/${OTHER_OPERATION_ID}`
    });
    expect(walAppSeesLegacyOp.statusCode).toBe(200);
    expect(walAppSeesLegacyOp.json().data).toEqual({
      operationId: OTHER_OPERATION_ID,
      outcome: "unknown",
      disclosure: "no_durable_record"
    });
    // ...and a WAL miss never falls through to the live in-flight registry.
    const walAppSeesInFlight = await app.inject({
      method: "GET",
      url: `/api/admin/access-write-status/${INFLIGHT_OPERATION_ID}`
    });
    expect(walAppSeesInFlight.statusCode).toBe(200);
    expect(walAppSeesInFlight.json().data).toEqual({
      operationId: INFLIGHT_OPERATION_ID,
      outcome: "unknown",
      disclosure: "no_durable_record"
    });

    // The sibling legacy app, built with no option, keeps pure-legacy behavior...
    const legacyAppCommitted = await appLegacy!.inject({
      method: "GET",
      url: `/api/admin/access-write-status/${OTHER_OPERATION_ID}`
    });
    expect(legacyAppCommitted.statusCode).toBe(200);
    expect(legacyAppCommitted.json().data).toMatchObject({
      outcome: "committed",
      committedObjectVersion: "role/analyst@v2",
      committedConfigDigest: "b".repeat(64)
    });
    const legacyAppSeesInFlight = await appLegacy!.inject({
      method: "GET",
      url: `/api/admin/access-write-status/${INFLIGHT_OPERATION_ID}`
    });
    expect(legacyAppSeesInFlight.statusCode).toBe(200);
    expect(legacyAppSeesInFlight.json().data).toMatchObject({
      outcome: "unknown",
      disclosure: "request_in_flight",
      durable: false
    });
    // ...and never learns about the WAL authority wired into the sibling app.
    const legacyAppSeesWalOp = await appLegacy!.inject({
      method: "GET",
      url: `/api/admin/access-write-status/${OPERATION_ID}`
    });
    expect(legacyAppSeesWalOp.statusCode).toBe(200);
    expect(legacyAppSeesWalOp.json().data).toEqual({
      operationId: OPERATION_ID,
      outcome: "unknown",
      disclosure: "no_durable_record"
    });
  });
});
