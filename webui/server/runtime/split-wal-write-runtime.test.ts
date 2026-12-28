/**
 * REQ-0171 T09 — full WAL write runtime integration tests over a REAL
 * temporary SQLite authority (import → route ports → commit → cold proof).
 *
 * Layering: the data-plane activation boundary and the current-revision UDS
 * confirmation are scripted doubles (exactly like the reviewed
 * `split-wal-role-write.test.ts`), because the epoch-exact UDS client chain
 * is covered by `access-guard-client.test.ts` / `access-guard-channel.test.ts`.
 * What THIS suite proves end-to-end through the real wire-up:
 *   - the FOUR route ports share ONE private writer + verified reader;
 *   - Role create/patch/copy/delete keep exact operation replay
 *     (SHA request digest + UUID operation id + actor), row-version CAS and
 *     the exact owner denial preserved (`FORBIDDEN` ⇄ owner commit);
 *   - the whole-candidate digest compare refuses canonicalization drift
 *     BEFORE any claim (`CANDIDATE_DIGEST_MISMATCH`);
 *   - the Agent adapter preserves ordinal position and joins Token
 *     revocations atomically with the delete;
 *   - Token issue/renew/revoke keep the expected Agent + token identities
 *     CAS, ordinal ordering and renewal atomicity;
 *   - pending-vs-committed receipts stay honest: a failed activation is
 *     `runtimeAck:false` durable, and reconciliation settles ONLY after an
 *     exact CURRENT proof; `confirmActive` requires BOTH the durable acked
 *     receipt (no pending guard) AND the independent current confirmation.
 *
 * LEFT TO DOCKER: real `createSplitWalWriteRuntime` over a private UDS socket
 * against a real Proxy process and the production `prepareCommittedPolicy`
 * (KTX/ACL compile + private preparation file).
 */
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import * as publishAuthority from "../publish-authority.js";
import { walScope, walBoundary, verifyWalReissue } from "../recovery/wal-reissue.js";
import { sha256Hex, stableJson } from "../config-digest.js";
import { stringifySafe } from "../yaml-safe.js";
import { readEntryPerfCounters, resetEntryPerfCounters } from "../entry-performance-timing.js";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import { importLegacyMigration } from "../access-store/wal-migration-import.js";
import { openPrivateAccessWriter } from "../access-store/wal-location.js";
import { openWalDataPlaneReader } from "../access-store/wal-reader.js";
import { readWalOperationReceipt } from "../access-store/wal-receipt-status.js";
import { recordWalRuntimeAck } from "../access-store/wal-runtime-receipts.js";
import type { YamlRole } from "../admin/access-config.js";
import type { WalRoleRouteWriteCommand } from "../admin/roles.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import type { TrustedActor } from "../security/request-actor.js";
import { createSplitWalWritePorts, type SplitWalWriteRuntime } from "./split-wal-write-runtime.js";

const DEPS = { catalogRev: 0, sourceMapVersion: "sources-v1", enabledTablesDigest: "tables-v1" } as const;
const SOURCE_DIGEST = "9".repeat(64);
const T0 = "2026-01-01T00:00:00.000Z";
const LATER = "2027-01-01T00:00:00.000Z";
const hash = (n: number): string => `sha256:${n.toString(16).padStart(64, "0")}`;
const digest = (config: unknown): string =>
  computeAccessConfigDigest(parseAccessConfigText(stringifySafe(config, { lineWidth: 0 })));

const ANALYST_ROLE = { description: "Analyst role", allow: { connections: ["mysql"], tools: ["lucy_query"] } };
const OPS_ROLE: YamlRole = {
  description: "ops",
  allow: { ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["mysql"] }] }
};

const OWNER: TrustedActor = {
  actorId: "admin-1", actorType: "ui_admin", accountUid: "acc-1", role: "owner",
  authMode: "required", sessionId: null, requestId: null, actorIp: null
};

type Fixture = Awaited<ReturnType<typeof createFixture>>;

async function createFixture(withAuthority = false) {
  const root = await mkdtemp(join(tmpdir(), "lucy-split-wal-write-runtime-"));
  if (withAuthority) {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(root, "ktx.yaml"), "connections:\n  mysql:\n    type: mysql\n", "utf8");
  }
  const writer = await openPrivateAccessWriter(root);
  const documentVersion = {
    defaults: { deny_tools: ["sql_execution"] },
    roles: { analyst: ANALYST_ROLE },
    users: [{
      name: "Agent One", role: "analyst", id: "agent-1", enabled: true,
      tokens: [{ label: "token-0", hash: hash(1), created: T0, expires_at: null }]
    }]
  };
  const imported = importLegacyMigration(writer, {
    sourceDigest: SOURCE_DIGEST,
    recoveryRequired: false,
    guards: [],
    documentMetadata: { defaults: { deny_tools: ["sql_execution"] } },
    roles: [{ id: "analyst", enabled: true, spec: ANALYST_ROLE }],
    agents: [{ id: "agent-1", enabled: true, bindings: { name: "Agent One", role: "analyst", ordinal: 0 } }],
    tokens: [{
      hash: hash(1), agentId: "agent-1", issuedAt: T0, expiresAt: null,
      metadata: { label: "token-0", ordinal: 0 }
    }],
    rowPolicyTemplates: [],
    revokedTokens: [],
    deps: DEPS
  }, { accessConfigDigest: digest(documentVersion), capabilityDigest: "2".repeat(64) });
  expect(imported.status).toBe("imported");
  expect(recordWalRuntimeAck(writer.db, {
    operationId: `migration-import-${SOURCE_DIGEST}`, activePolicyRev: 1
  })).toMatchObject({ runtimeAck: true });

  const reader = await openWalDataPlaneReader(root);
  let activationOk = true;
  let prepareOk = true;
  let currentConfirmed = true;
  const activatePolicy = vi.fn<WalDataPlaneActivation["activatePolicy"]>(async () => activationOk);
  const activate: WalDataPlaneActivation = {
    installGuard: vi.fn<WalDataPlaneActivation["installGuard"]>(async () => ({ status: "active", mode: "installed" })),
    activatePolicy,
    confirmCurrent: vi.fn(async () => activationOk),
    confirmCutoff: vi.fn(async () => true),
    reconcileGuard: vi.fn(async () => undefined)
  };
  const confirmCurrent = vi.fn(async () => currentConfirmed);
  const runtime: SplitWalWriteRuntime = createSplitWalWritePorts({
    ...(withAuthority ? { projectRoot: root } : {}),
    reader,
    writer,
    activate,
    prepareCommittedPolicy: async () => prepareOk,
    confirmCurrent
  });
  return {
    root, writer, reader, runtime, activatePolicy, confirmCurrent,
    setActivationOk(value: boolean) { activationOk = value; },
    setPrepareOk(value: boolean) { prepareOk = value; },
    setCurrentConfirmed(value: boolean) { currentConfirmed = value; },
    async close() {
      runtime.close();
      await reader.close();
      await rm(root, { recursive: true, force: true });
    }
  };
}

type RoleSnapshot = Extract<Awaited<ReturnType<Fixture["runtime"]["ports"]["roles"]["readSnapshot"]>>, { status: "ok" }>["snapshot"];

function roleCommand(snapshot: RoleSnapshot, input: {
  kind: "create" | "patch" | "delete" | "copy";
  roleId: string;
  operationId: string;
  actorIsOwner?: boolean;
  changedRole?: YamlRole;
  previousRole?: YamlRole;
  candidateAccessDigest?: string;
}): WalRoleRouteWriteCommand {
  const roles = { ...snapshot.config.roles };
  if (input.kind === "delete") delete roles[input.roleId];
  else if (input.changedRole) roles[input.roleId] = input.changedRole;
  const candidateConfig = { ...snapshot.config, roles };
  return {
    kind: input.kind,
    roleId: input.roleId,
    actor: "account:acc-1",
    actorIsOwner: input.actorIsOwner ?? false,
    operationId: input.operationId,
    requestDigest: sha256Hex(input.operationId),
    expectedVersion: snapshot.version,
    expectedPolicyRev: snapshot.policyRev,
    expectedDeps: snapshot.deps,
    candidateConfig,
    candidateAccessDigest: input.candidateAccessDigest ?? digest(candidateConfig),
    ...(input.changedRole !== undefined ? { changedRole: input.changedRole } : {}),
    ...(input.previousRole !== undefined ? { previousRole: input.previousRole } : {}),
    changedAgentIds: []
  } as const;
}

async function readRoleSnapshot(runtime: SplitWalWriteRuntime): Promise<RoleSnapshot> {
  const read = await runtime.ports.roles.readSnapshot();
  if (read.status !== "ok") throw new Error(`role snapshot unavailable: ${read.status}`);
  return read.snapshot;
}

describe("split-wal-write-runtime (REQ-0171 T09 full write integration)", () => {
  it("binds B2 only to the exact confirmed WAL generation and verified publication", async () => {
    const fixture = await createFixture(true);
    const publish = vi.spyOn(publishAuthority, "readPublishAuthority").mockResolvedValue({
      state: "proven", generation: 7, instanceId: "test-instance", contentRootId: "test-root",
      attemptId: "att_test", releaseId: "rel_test", manifestDigest: "a".repeat(64),
      servingGenerationId: "gen-rel_test", coveredFiles: {}, confirmedAt: T0
    });
    try {
      const imported = await readRoleSnapshot(fixture.runtime);
      expect(await fixture.runtime.ports.roles.commitRoleWrite(roleCommand(imported, {
        kind: "create", roleId: "b2_baseline", operationId: "op-b2-confirmed",
        actorIsOwner: true, changedRole: ANALYST_ROLE
      }))).toMatchObject({ kind: "committed", runtimeAck: true });
      const snapshot = await readRoleSnapshot(fixture.runtime);
      const binding = await fixture.runtime.ports.roles.readPermissionAuthority!(snapshot);
      expect(binding).toMatchObject({ carrier: "wal", policyRev: 2, publishGeneration: 7,
        catalogRev: snapshot.deps.catalogRev, rowPolicyTemplateRev: snapshot.deps.rowPolicyTemplateRev });
      expect(await fixture.runtime.ports.roles.readPermissionAuthority!({ ...snapshot, policyRev: 99 })).toBeNull();
      fixture.setCurrentConfirmed(false);
      expect(await fixture.runtime.ports.roles.readPermissionAuthority!(snapshot)).toBeNull();
      fixture.setCurrentConfirmed(true);
      publish.mockResolvedValue({ state: "unavailable", reason: "baseline_missing" });
      expect(await fixture.runtime.ports.roles.readPermissionAuthority!(snapshot)).toBeNull();
    } finally {
      publish.mockRestore();
      await fixture.close();
    }
  });
  it("Role create/patch/delete commit with exact CAS, replay, digest compare and owner denial", async () => {
    const fixture = await createFixture();
    try {
      const snapshot = await readRoleSnapshot(fixture.runtime);
      expect(snapshot.policyRev).toBe(1);

      // Whole-candidate digest compare fires BEFORE any claim.
      const mismatch = await fixture.runtime.ports.roles.commitRoleWrite(roleCommand(snapshot, {
        kind: "create", roleId: "reporting", operationId: "op-role-mismatch",
        actorIsOwner: true, changedRole: ANALYST_ROLE, candidateAccessDigest: "0".repeat(64)
      }));
      expect(mismatch).toEqual({ kind: "not_committed", operationId: "op-role-mismatch", reason: "CANDIDATE_DIGEST_MISMATCH" });
      expect(fixture.writer.db.prepare("SELECT 1 FROM idempotency_keys WHERE operation_id = 'op-role-mismatch'").get())
        .toBeUndefined();

      // Exact owner denial preserved: a non-owner cannot create an ops-carrying role.
      const denied = await fixture.runtime.ports.roles.commitRoleWrite(roleCommand(snapshot, {
        kind: "create", roleId: "ops_role", operationId: "op-role-denied",
        actorIsOwner: false, changedRole: OPS_ROLE
      }));
      expect(denied).toMatchObject({ kind: "not_committed", reason: "FORBIDDEN" });

      const created = await fixture.runtime.ports.roles.commitRoleWrite(roleCommand(snapshot, {
        kind: "create", roleId: "reporting", operationId: "op-role-create",
        actorIsOwner: true, changedRole: ANALYST_ROLE
      }));
      const candidateRoles = { ...(snapshot.config.roles ?? {}), reporting: ANALYST_ROLE };
      const candidateDigest = digest({ ...snapshot.config, roles: candidateRoles });
      expect(created).toMatchObject({
        kind: "committed", operationId: "op-role-create", policyRev: 2,
        version: `wal-2-${candidateDigest}`, runtimeAck: true
      });
      expect(fixture.activatePolicy).toHaveBeenCalledTimes(1);
      // The committed revision is re-proofed by the shared reader.
      const after = await readRoleSnapshot(fixture.runtime);
      expect(after.version).toBe(`wal-2-${candidateDigest}`);
      expect(after.config.roles?.reporting).toBeTruthy();

      // Exact replay (same operationId + actor + request digest) reports the durable receipt.
      const replayed = await fixture.runtime.ports.roles.commitRoleWrite(roleCommand(snapshot, {
        kind: "create", roleId: "reporting", operationId: "op-role-create",
        actorIsOwner: true, changedRole: ANALYST_ROLE
      }));
      expect(replayed).toMatchObject({ kind: "replayed", operationId: "op-role-create", policyRev: 2, runtimeAck: true });
      const gate = await fixture.runtime.ports.roles.replayRoleWrite({
        operationId: "op-role-create", actor: "account:acc-1", requestDigest: sha256Hex("op-role-create")
      });
      expect(gate).toMatchObject({ kind: "replayed", policyRev: 2, runtimeAck: true });

      // Stale CAS on the pre-commit snapshot stays a version conflict.
      const stale = await fixture.runtime.ports.roles.commitRoleWrite(roleCommand(snapshot, {
        kind: "create", roleId: "other", operationId: "op-role-stale", actorIsOwner: true, changedRole: ANALYST_ROLE
      }));
      expect(stale.kind).toBe("version_conflict");

      // Patch locks the fresh object row version; delete consumes it exactly.
      const patchedSpec = { ...ANALYST_ROLE, description: "reporting v2" };
      const patched = await fixture.runtime.ports.roles.commitRoleWrite(roleCommand(after, {
        kind: "patch", roleId: "reporting", operationId: "op-role-patch",
        actorIsOwner: true, previousRole: ANALYST_ROLE, changedRole: patchedSpec
      }));
      expect(patched).toMatchObject({ kind: "committed", policyRev: 3 });
      const beforeDelete = await readRoleSnapshot(fixture.runtime);
      const deleted = await fixture.runtime.ports.roles.commitRoleWrite(roleCommand(beforeDelete, {
        kind: "delete", roleId: "reporting", operationId: "op-role-delete",
        actorIsOwner: true, previousRole: patchedSpec
      }));
      expect(deleted).toMatchObject({ kind: "committed", policyRev: 4 });
      const afterDelete = await readRoleSnapshot(fixture.runtime);
      const gone = await fixture.runtime.ports.roles.commitRoleWrite(roleCommand(afterDelete, {
        kind: "delete", roleId: "reporting", operationId: "op-role-delete-again",
        actorIsOwner: true, previousRole: patchedSpec
      }));
      expect(gone).toEqual({ kind: "object_conflict", roleId: "reporting" });
    } finally {
      await fixture.close();
    }
  });

  it("Role patch with explicit-undefined optional spec fields persists strict-parseable canonical bytes", async () => {
    const fixture = await createFixture();
    try {
      const snapshot = await readRoleSnapshot(fixture.runtime);
      // 真实复现路径：`validateRoleShape` 给出的被验证候选自带 own-enumerable 的
      // 显式 `undefined` 可选键（无控制面授权的角色 = `allow.ops: undefined`，
      // 顶层 `permission_model_version: undefined`，未用的 `source_scope` 亦然）。
      const tableSelectors = Array.from({ length: 20 }, (_, index) => ({
        connection: "mysql",
        schema: "demo",
        names: [`table_${String(index + 1).padStart(2, "0")}`]
      }));
      const changedRole = {
        description: "Analyst role",
        permission_model_version: undefined,
        allow: {
          connections: ["mysql"],
          source_scope: undefined,
          tableSelectors,
          tools: ["lucy_query", "lucy_explain_query"],
          ops: undefined
        }
      } as unknown as YamlRole;
      const command = roleCommand(snapshot, {
        kind: "patch", roleId: "analyst", operationId: "op-role-undefined-optionals",
        actorIsOwner: true,
        previousRole: ANALYST_ROLE,
        changedRole
      });
      const committed = await fixture.runtime.ports.roles.commitRoleWrite(command);
      expect(committed).toMatchObject({
        kind: "committed", operationId: "op-role-undefined-optionals", policyRev: 2, runtimeAck: true
      });

      // Persist：durable 行内容必须是严格 parse 通过的规范 JSON ——
      // 事故字节 `"ops":undefined` 不得进入权威存储。
      const row = fixture.writer.db
        .prepare("SELECT spec FROM roles WHERE role_id = ?")
        .get("analyst") as { spec: string };
      expect(row.spec).not.toContain("undefined");
      const persisted = JSON.parse(row.spec) as { description?: unknown; allow?: Record<string, unknown> };
      expect(persisted.description).toBe("Analyst role");
      expect(persisted.allow?.tools).toEqual(["lucy_query", "lucy_explain_query"]);
      expect(Object.hasOwn(persisted.allow as object, "ops")).toBe(false);
      expect(Object.hasOwn(persisted.allow as object, "source_scope")).toBe(false);
      expect(Object.hasOwn(persisted, "permission_model_version")).toBe(false);

      // Round trip：验证过的读路径重新投射出同一逻辑形状，指纹与候选绑定一致。
      const after = await readRoleSnapshot(fixture.runtime);
      const role = after.config.roles?.analyst;
      expect(role?.allow?.tools).toEqual(["lucy_query", "lucy_explain_query"]);
      expect(Object.hasOwn(role?.allow as object, "ops")).toBe(false);
      expect(after.version).toBe(`wal-2-${command.candidateAccessDigest}`);
      expect(fixture.activatePolicy).toHaveBeenCalledTimes(1);

      // 同一 operationId 精确复读：直出既有持久回执，修订与回执均不移动。
      const replayed = await fixture.runtime.ports.roles.commitRoleWrite(command);
      expect(replayed).toMatchObject({
        kind: "replayed", operationId: "op-role-undefined-optionals", policyRev: 2, runtimeAck: true
      });
      expect(readWalOperationReceipt(fixture.writer.db, "op-role-undefined-optionals"))
        .toMatchObject({ kind: "committed", policyRev: 2, runtimeAck: true });
      expect(fixture.writer.db.prepare("SELECT policy_rev FROM authority_metadata WHERE singleton = 1").pluck().get())
        .toBe(2);
    } finally {
      await fixture.close();
    }
  });

  it("Agent adapter preserves ordinal and joins Token revocations atomically", async () => {
    const fixture = await createFixture();
    try {
      const snapshot = await fixture.runtime.ports.agents.readSnapshot(fixture.root);
      if (!snapshot) throw new Error("agent snapshot unavailable");

      const createOp = "517f3e6e-6b73-47f0-b1d7-3a4c7bdb8f01";
      const createDigest = sha256Hex("agent-create-payload");
      const NEW_AGENT = { id: "agent-2", name: "Agent Two", role: "analyst", enabled: true, tokens: [] };
      const created = await fixture.runtime.ports.agents.persistValidatedCandidate({
        projectRoot: fixture.root,
        expectedSnapshot: snapshot,
        actor: OWNER,
        operationId: createOp,
        requestDigest: createDigest,
        audit: { enabled: true, changeType: "agent_create", targetId: "agent-2" },
        agent: NEW_AGENT,
        revokeTokens: []
      });
      if (created.status !== "committed") throw new Error(`create refused: ${JSON.stringify(created)}`);
      // 提交/失败应答回传经验证的 operationId（access-write-status 可用客户端 UUID 查到）。
      expect(created.operationId).toBe(createOp);
      expect(created.snapshot.config.users?.map((user) => user.id)).toEqual(["agent-1", "agent-2"]);
      expect(created.runtimeAck).toBe(true);
      expect(readWalOperationReceipt(fixture.writer.db, createOp)).toMatchObject({
        kind: "committed", operationId: createOp, policyRev: 2, runtimeAck: true
      });
      const bindings = fixture.writer.db.prepare("SELECT bindings FROM agents WHERE agent_id = 'agent-2'").pluck().get() as string;
      expect(JSON.parse(bindings)).toMatchObject({ name: "Agent Two", role: "analyst", ordinal: 1 });

      // 端口级 replay：同 actor+payload 的持久回执先行应答；actor/payload 不符显式拒绝。
      const replayed = await fixture.runtime.ports.agents.replayAgentWrite({
        operationId: createOp, actor: "account:acc-1", requestDigest: createDigest
      });
      expect(replayed).toMatchObject({ kind: "replayed", operationId: createOp, policyRev: expect.any(Number), runtimeAck: true });
      expect(await fixture.runtime.ports.agents.replayAgentWrite({
        operationId: createOp, actor: "account:acc-1", requestDigest: sha256Hex("other-payload")
      })).toEqual({ kind: "payload_mismatch" });
      expect(await fixture.runtime.ports.agents.replayAgentWrite({
        operationId: createOp, actor: "account:someone-else", requestDigest: createDigest
      })).toEqual({ kind: "actor_mismatch" });
      expect(await fixture.runtime.ports.agents.replayAgentWrite({
        operationId: "0f5d3c0c-8619-4c4f-9d1c-4d2a4f7a5a9f", actor: "account:acc-1", requestDigest: createDigest
      })).toEqual({ kind: "none" });

      // 同 actor+payload 的提交复读：直接给出既有回执，不移动修订号。
      const revBeforeReplay = fixture.writer.db
        .prepare("SELECT policy_rev FROM authority_metadata WHERE singleton = 1").pluck().get() as number;
      const replayPersist = await fixture.runtime.ports.agents.persistValidatedCandidate({
        projectRoot: fixture.root,
        expectedSnapshot: snapshot,
        actor: OWNER,
        operationId: createOp,
        requestDigest: createDigest,
        audit: { enabled: true, changeType: "agent_create", targetId: "agent-2" },
        agent: NEW_AGENT,
        revokeTokens: []
      });
      expect(replayPersist).toEqual({ status: "replayed", operationId: createOp, policyRev: 2, runtimeAck: true });
      expect(fixture.writer.db
        .prepare("SELECT policy_rev FROM authority_metadata WHERE singleton = 1").pluck().get() as number)
        .toBe(revBeforeReplay);

      // 同 operationId 不同 payload：409 冲突，且回传 operationId。
      const conflictPayload = await fixture.runtime.ports.agents.persistValidatedCandidate({
        projectRoot: fixture.root,
        expectedSnapshot: snapshot,
        actor: OWNER,
        operationId: createOp,
        requestDigest: sha256Hex("tampered-payload"),
        audit: { enabled: true, changeType: "agent_create", targetId: "agent-2" },
        agent: NEW_AGENT,
        revokeTokens: []
      });
      expect(conflictPayload).toMatchObject({
        status: "refused", statusCode: 409, code: "OPERATION_CONFLICT", operationId: createOp
      });

      // The expected-snapshot CAS refuses a stale base exactly.
      const stale = await fixture.runtime.ports.agents.persistValidatedCandidate({
        projectRoot: fixture.root,
        expectedSnapshot: snapshot,
        actor: OWNER,
        operationId: "39d1d865-9d54-48dc-8be9-2a4be3719f01",
        requestDigest: sha256Hex("agent-stale-delete-payload"),
        audit: { enabled: true, changeType: "agent_delete", targetId: "agent-2" },
        agent: null,
        revokeTokens: []
      });
      expect(stale).toMatchObject({
        status: "refused", statusCode: 409, code: "VERSION_CONFLICT",
        operationId: "39d1d865-9d54-48dc-8be9-2a4be3719f01"
      });

      // Deleting agent-1 joins its remaining Token revocation into the SAME commit.
      const deleteOp = "44e5386d-0f7b-406e-b4f8-08a0cc5f2de1";
      const deleteDigest = sha256Hex("agent-delete-payload");
      const head = await fixture.runtime.ports.agents.readSnapshot(fixture.root);
      if (!head) throw new Error("agent snapshot unavailable");
      const deleted = await fixture.runtime.ports.agents.persistValidatedCandidate({
        projectRoot: fixture.root,
        expectedSnapshot: head,
        actor: OWNER,
        operationId: deleteOp,
        requestDigest: deleteDigest,
        audit: { enabled: true, changeType: "agent_delete", targetId: "agent-1" },
        agent: null,
        revokeTokens: [{ tokenHash: hash(1), revokedAt: T0, reason: "agent_deleted" }]
      });
      if (deleted.status !== "committed") throw new Error(`delete refused: ${JSON.stringify(deleted)}`);
      expect(deleted.snapshot.config.users?.map((user) => user.id)).toEqual(["agent-2"]);
      expect(fixture.writer.db.prepare("SELECT 1 FROM tokens WHERE token_hash = ?").get(hash(1))).toBeUndefined();
      expect(fixture.writer.db.prepare("SELECT 1 FROM revoked_tokens WHERE token_hash = ?").get(hash(1))).toBeDefined();

      // 删除复读：吊销时间戳是本次派生字段，绝不进入请求摘要 ——
      // 换了一个 revokedAt 的重试仍由持久回执先行应答（不再读现行对象）。
      const deleteReplay = await fixture.runtime.ports.agents.persistValidatedCandidate({
        projectRoot: fixture.root,
        expectedSnapshot: head,
        actor: OWNER,
        operationId: deleteOp,
        requestDigest: deleteDigest,
        audit: { enabled: true, changeType: "agent_delete", targetId: "agent-1" },
        agent: null,
        revokeTokens: [{ tokenHash: hash(1), revokedAt: LATER, reason: "agent_deleted" }]
      });
      expect(deleteReplay).toEqual({ status: "replayed", operationId: deleteOp, policyRev: 3, runtimeAck: true });
    } finally {
      await fixture.close();
    }
  });

  it("REQ-0174 retires a restored binding without overwriting a newer imported revocation", async () => {
    const fixture = await createFixture();
    try {
      const { db } = fixture.writer;
      const port = fixture.runtime.ports.tokens;
      db.prepare("INSERT INTO revoked_tokens(token_hash,revoked_at,reason) VALUES(?,?,?)")
        .run(hash(1), T0, "source_cutoff");
      const change = { op:"revoke" as const, tokenHash:hash(1),
        expect:{ agentId:"agent-1", issuedAt:T0, expiresAt:null }, reason:"manual_revoke" };
      const request = { actor:"account:acc-1", actorIsOwner:true, operationId:"revoke-after-restore",
        requestDigest:sha256Hex("revoke-after-restore"), expectedVersion:1, change };
      expect(await port.mutateToken(request)).toMatchObject({ status:"committed", ack:{ policyRuntimeAck:true } });
      expect(db.prepare("SELECT 1 FROM tokens WHERE token_hash=?").get(hash(1))).toBeUndefined();
      expect((await port.mutateToken(request)).status).toBe("replayed");
      expect(db.prepare("SELECT revoked_at,reason FROM revoked_tokens WHERE token_hash=?").all(hash(1)))
        .toEqual([{ revoked_at:T0, reason:"source_cutoff" }]);
    } finally { await fixture.close(); }
  });

  it("REQ-0174 requires post-restore WAL owner reissue, historical cutoff and activation for one unchanged scope", async () => {
    const fixture = await createFixture();
    try {
      const { db } = fixture.writer;
      const port = fixture.runtime.ports.tokens;
      const boundary = walBoundary(db);
      const agentId = "agent-1";
      const scope = walScope(db, agentId);
      const verify = () => verifyWalReissue(db, [hash(1)], boundary, "acc-1", agentId);
      expect(verify).toThrow("recovery_historical_credentials_not_revoked");
      const principal = { actor: "account:acc-1", actorIsOwner: true };
      const revoked = await port.mutateToken({
        ...principal, operationId:"revoke-original", requestDigest: sha256Hex("revoke-original"), expectedVersion:1,
        change:{ op:"revoke", tokenHash:hash(1), expect:{ agentId, issuedAt:T0, expiresAt:null }, reason:"manual_revoke" }
      });
      expect(revoked.status).toBe("committed");
      expect(verify).toThrow("recovery_replacement_ambiguous");
      const expires_at = "2099-01-01T00:00:00.000Z";
      const requestDigest = sha256Hex(stableJson({ scope:"lucy-admin-tokens", kind:"issue", agentId,
        label:"after", device_name:null, expires_at, agentObjectVersion:2, committedTokenHashes:[] }));
      const issued = await port.mutateToken({
        ...principal, operationId:"issue-replacement", requestDigest, expectedVersion:2,
        change:{ op:"issue", tokenHash:hash(2), agentId, issuedAt:T0, expiresAt:expires_at, metadata:{ label:"after" } }
      });
      expect(issued).toMatchObject({status:"committed",ack:{policyRuntimeAck:true}});
      expect(walScope(db, agentId)).toEqual(scope);
      expect(verify()).toEqual(hash(2));
      expect(() => verifyWalReissue(db, [hash(1)], boundary, "other-owner", agentId)).toThrow();
      expect(() => verifyWalReissue(db, [hash(1)], walBoundary(db), "acc-1", agentId)).toThrow();
      for (const mutation of [
        "UPDATE idempotency_keys SET runtime_ack=0",
        "UPDATE idempotency_keys SET request_digest='renewal'",
        "UPDATE idempotency_keys SET receipt='{}'",
        "DELETE FROM config_change_log WHERE status='runtime_activated'",
        "UPDATE agents SET enabled=0",
        "UPDATE tokens SET expires_at='2020-01-01T00:00:00.000Z'",
        "DELETE FROM revoked_tokens"
      ]) {
        db.exec("SAVEPOINT fault");
        try {
          db.exec(mutation);
          expect(verify).toThrow();
        } finally { db.exec("ROLLBACK TO fault; RELEASE fault"); }
      }
      expect(verify()).toEqual(hash(2));
      db.exec("UPDATE roles SET enabled=0");
      expect(walScope(db, agentId)).not.toEqual(scope);
    } finally { await fixture.close(); }
  });

  it("Token issue/renew/revoke keep expected Agent identity CAS, ordinal and renewal atomicity", async () => {
    const fixture = await createFixture();
    try {
      const snapshot = await fixture.runtime.ports.tokens.readSnapshot();
      if (!snapshot) throw new Error("token snapshot unavailable");
      expect(snapshot.agents).toHaveLength(1);
      expect(snapshot.agents[0]).toMatchObject({
        id: "agent-1", name: "Agent One", enabled: true, roles: ["analyst"],
        holdsWaveAWrite: false, holdsAllEnabledWide: false, objectVersion: 1
      });
      expect(snapshot.agents[0].tokens).toEqual([
        expect.objectContaining({ hash: hash(1), label: "token-0", durablyRevoked: false })
      ]);

      const issueMutation = {
        operationId: "op-token-issue",
        actor: "account:acc-1",
        actorIsOwner: true,
        requestDigest: sha256Hex("op-token-issue"),
        expectedVersion: 1,
        change: {
          op: "issue" as const, tokenHash: hash(2), agentId: "agent-1",
          issuedAt: T0, expiresAt: null, metadata: { label: "second" }
        }
      };
      const issued = await fixture.runtime.ports.tokens.mutateToken(issueMutation);
      expect(issued).toMatchObject({
        status: "committed", policyRev: 2,
        result: { agentId: "agent-1", label: "second", expires_at: null }
      });
      if (issued.status !== "committed") throw new Error(JSON.stringify(issued));
      expect(issued.ack?.policyRuntimeAck).toBe(true);
      const afterIssue = await fixture.runtime.ports.tokens.readSnapshot();
      expect(afterIssue?.agents[0].objectVersion).toBe(2);
      expect(afterIssue?.agents[0].tokens.map((token) => token.label)).toEqual(["token-0", "second"]);

      // Exact replay: no new write, durable receipt echoed, no new hash minted.
      const replayed = await fixture.runtime.ports.tokens.mutateToken(issueMutation);
      expect(replayed).toMatchObject({ status: "replayed", policyRev: 2 });

      // Stale Agent identity CAS is refused before claiming.
      const conflict = await fixture.runtime.ports.tokens.mutateToken({
        ...issueMutation, operationId: "op-token-issue-stale", requestDigest: sha256Hex("op-token-issue-stale"),
        expectedVersion: 1
      });
      expect(conflict).toEqual({ status: "conflict", reason: "object_version_changed" });

      const renewed = await fixture.runtime.ports.tokens.mutateToken({
        operationId: "op-token-renew",
        actor: "account:acc-1",
        actorIsOwner: true,
        requestDigest: sha256Hex("op-token-renew"),
        expectedVersion: 2,
        change: {
          op: "renew" as const, tokenHash: hash(1),
          expect: { agentId: "agent-1", issuedAt: T0, expiresAt: null }, expiresAt: LATER
        }
      });
      expect(renewed).toMatchObject({
        status: "committed", policyRev: 3, result: { agentId: "agent-1", label: "token-0", expires_at: LATER }
      });

      const revoked = await fixture.runtime.ports.tokens.mutateToken({
        operationId: "op-token-revoke",
        actor: "account:acc-1",
        actorIsOwner: true,
        requestDigest: sha256Hex("op-token-revoke"),
        expectedVersion: 3,
        change: {
          op: "revoke" as const, tokenHash: hash(2),
          expect: { agentId: "agent-1", issuedAt: T0, expiresAt: null }, reason: "manual_revoke"
        }
      });
      if (revoked.status !== "committed") throw new Error(JSON.stringify(revoked));
      expect(revoked.result.revokedAt).toBeTruthy();
      const afterRevoke = await fixture.runtime.ports.tokens.readSnapshot();
      expect(afterRevoke?.agents[0].tokens.map((token) => token.label)).toEqual(["token-0"]);
    } finally {
      await fixture.close();
    }
  });

  it("REQ-0173 SC-09: one Role write renders the whole access document at most twice (pre-commit and post-commit)", async () => {
    const fixture = await createFixture();
    try {
      const snapshot = await readRoleSnapshot(fixture.runtime);
      resetEntryPerfCounters();
      expect(await fixture.runtime.ports.roles.commitRoleWrite(roleCommand(snapshot, {
        kind: "create", roleId: "sc09_role", operationId: "op-sc09-role",
        actorIsOwner: true, changedRole: ANALYST_ROLE
      }))).toMatchObject({ kind: "committed" });
      expect(readEntryPerfCounters().walColdProofBuilds).toBeLessThanOrEqual(2);
    } finally {
      await fixture.close();
    }
  });

  it("REQ-0173 SC-09: Role, Agent and Token page reads reuse one cold proof per committed state", async () => {
    const fixture = await createFixture();
    try {
      expect(await fixture.runtime.ports.agents.readSnapshot(fixture.root)).not.toBeNull();
      resetEntryPerfCounters();
      for (let round = 0; round < 3; round += 1) {
        expect((await fixture.runtime.ports.roles.readSnapshot()).status).toBe("ok");
        expect(await fixture.runtime.ports.agents.readSnapshot(fixture.root)).not.toBeNull();
        expect(await fixture.runtime.ports.tokens.readSnapshot()).not.toBeNull();
      }
      expect(readEntryPerfCounters().walColdProofBuilds).toBe(0);
    } finally {
      await fixture.close();
    }
  });

  it("retries the same credential action after a proved WAL rollback without reusing its failed receipt", async () => {
    const fixture = await createFixture();
    try {
      const { db } = fixture.writer;
      const mutation = {
        operationId: "op-token-revoke-rollback",
        actor: "account:acc-1",
        actorIsOwner: true,
        requestDigest: sha256Hex("op-token-revoke-rollback"),
        expectedVersion: 1,
        change: {
          op: "revoke" as const, tokenHash: hash(1),
          expect: { agentId: "agent-1", issuedAt: T0, expiresAt: null }, reason: "manual_revoke"
        }
      };
      db.exec("CREATE TRIGGER revoke_fault BEFORE INSERT ON revoked_tokens BEGIN SELECT RAISE(ABORT, 'fixture'); END;");
      const failed = await fixture.runtime.ports.tokens.mutateToken(mutation);
      expect(failed).toMatchObject({ status: "unavailable", reason: "WRITE_TRANSACTION_ROLLED_BACK" });
      expect(readWalOperationReceipt(db, mutation.operationId)).toMatchObject({ kind: "not_committed" });
      expect(db.prepare("SELECT 1 FROM revoked_tokens WHERE token_hash = ?").get(hash(1))).toBeUndefined();
      db.exec("DROP TRIGGER revoke_fault;");

      const retried = await fixture.runtime.ports.tokens.mutateToken(mutation);
      expect(retried).toMatchObject({
        status: "committed", policyRev: 2,
        operationId: expect.stringMatching(/^[a-f0-9-]{36}$/)
      });
      expect(retried.operationId).not.toBe(mutation.operationId);
      expect(await fixture.runtime.ports.tokens.mutateToken(mutation)).toMatchObject({
        status: "replayed", policyRev: 2, operationId: retried.operationId
      });
      expect(readWalOperationReceipt(db, mutation.operationId)).toMatchObject({ kind: "not_committed" });
      expect(db.prepare("SELECT 1 FROM revoked_tokens WHERE token_hash = ?").get(hash(1))).toBeDefined();
    } finally {
      await fixture.close();
    }
  });

  it("row-policy template create commits through the shared writer + activation seam", async () => {
    const fixture = await createFixture();
    try {
      const baseline = await fixture.runtime.ports.templates.readWholeBaseline();
      if (!baseline) throw new Error("template baseline unavailable");
      expect(baseline.version).toMatch(/^wal-1-/);
      const TEMPLATE = { predicates: [{ field: "tier", op: "eq", value: "vip" }] };
      const before = structuredClone(baseline.config);
      const after = { ...structuredClone(baseline.config), row_policy_templates: { vip: TEMPLATE } };
      const outcome = await fixture.runtime.ports.templates.persistTemplateOperation({
        operationId: "op-template-create",
        actor: "account:acc-1",
        changeType: "row_policy_template_create",
        targetId: "vip",
        candidateDigest: "preview-digest",
        baselineVersion: baseline.version,
        before,
        after,
        changedRoleIds: [],
        changedAgentIds: []
      });
      expect(outcome).toMatchObject({ kind: "committed", operationId: "op-template-create", policyRev: 2 });
      const next = await fixture.runtime.ports.templates.readWholeBaseline();
      expect(next?.config.row_policy_templates).toEqual({ vip: TEMPLATE });
      expect(fixture.activatePolicy).toHaveBeenCalled();
    } finally {
      await fixture.close();
    }
  });

  it("leaves a live activation to its writer and reconciles only after it finishes", async () => {
    const fixture = await createFixture();
    let release = () => {};
    const pendingActivation = new Promise<boolean>((resolve) => { release = () => resolve(false); });
    fixture.activatePolicy.mockImplementationOnce(() => pendingActivation);
    const snapshot = await readRoleSnapshot(fixture.runtime);
    const write = fixture.runtime.ports.roles.commitRoleWrite(roleCommand(snapshot, {
      kind: "create", roleId: "live_activation", operationId: "op-live-activation",
      actorIsOwner: true, changedRole: ANALYST_ROLE
    }));
    try {
      await vi.waitFor(() => expect(fixture.activatePolicy).toHaveBeenCalledTimes(1));
      expect(await fixture.runtime.reconcilePendingAuthority()).toBe(false);
      expect(fixture.confirmCurrent).not.toHaveBeenCalled();
      release();
      expect(await write).toMatchObject({ kind: "committed", runtimeAck: false });
      expect(await fixture.runtime.reconcilePendingAuthority()).toBe(true);
      expect(fixture.confirmCurrent).toHaveBeenCalledTimes(1);
    } finally {
      release();
      await write.catch(() => undefined);
      await fixture.close();
    }
  });

  it("receipts stay honest: pending until exact CURRENT proof; confirmActive needs durable ack + current UDS", async () => {
    const fixture = await createFixture();
    try {
      // Activation unavailable at commit time: the receipt is durable but unconfirmed.
      fixture.setActivationOk(false);
      fixture.setCurrentConfirmed(false);
      const snapshot = await readRoleSnapshot(fixture.runtime);
      const pending = await fixture.runtime.ports.roles.commitRoleWrite(roleCommand(snapshot, {
        kind: "create", roleId: "reporting", operationId: "op-role-pending",
        actorIsOwner: true, changedRole: ANALYST_ROLE
      }));
      expect(pending).toMatchObject({ kind: "committed", policyRev: 2, runtimeAck: false });
      expect(await fixture.runtime.reconcilePendingAuthority()).toBe(false);
      const durable = fixture.writer.db.prepare(
        "SELECT runtime_ack FROM idempotency_keys WHERE operation_id = 'op-role-pending'").pluck().get();
      expect(durable).toBe(0);
      // confirmActive refuses while the durable ack is missing (even with a lying UDS).
      fixture.setCurrentConfirmed(true);
      const head = await readRoleSnapshot(fixture.runtime);
      const proof = await fixture.reader.loadColdProof();
      if (proof.status !== "ok") throw new Error("authority unavailable");
      const revision = proof.snapshot.policyRevision;
      expect(revision?.operationId).toBe("op-role-pending");
      expect(await fixture.runtime.confirmActive({
        version: head.version,
        operationId: revision?.operationId ?? null,
        policyRev: head.policyRev
      })).toBe(false);
      expect(await fixture.runtime.confirmActive({ version: head.version, operationId: null, policyRev: null })).toBe(false);

      // An exact CURRENT proof settles the pending receipt durably.
      const reconcile = await fixture.runtime.reconcilePendingAuthority();
      expect(reconcile).toBe(true);
      expect(fixture.writer.db.prepare(
        "SELECT runtime_ack FROM idempotency_keys WHERE operation_id = 'op-role-pending'").pluck().get()).toBe(1);
      // The replayed receipt now mirrors the upgraded durable truth.
      const gate = await fixture.runtime.ports.roles.replayRoleWrite({
        operationId: "op-role-pending", actor: "account:acc-1", requestDigest: sha256Hex("op-role-pending")
      });
      expect(gate).toMatchObject({ kind: "replayed", policyRev: 2, runtimeAck: true });

      // confirmActive: durable acked receipt + no pending guard + exact current confirmation.
      const confirmedHead = await readRoleSnapshot(fixture.runtime);
      expect(await fixture.runtime.confirmActive({
        version: confirmedHead.version, operationId: revision?.operationId ?? null, policyRev: revision?.rev ?? null
      })).toBe(true);
      // Independent current-side refusal flips the proof to missing.
      fixture.setCurrentConfirmed(false);
      expect(await fixture.runtime.confirmActive({
        version: confirmedHead.version, operationId: revision?.operationId ?? null, policyRev: revision?.rev ?? null
      })).toBe(false);
      // A stale revision marker never proofs the current one.
      expect(await fixture.runtime.confirmActive({
        version: confirmedHead.version, operationId: revision?.operationId ?? null, policyRev: (revision?.rev ?? 1) + 9
      })).toBe(false);
    } finally {
      await fixture.close();
    }
  });
});

it("C3 uses a single WAL claim, matching audit and monotonic delivery even after delayed ACK", async () => {
  const fixture = await createFixture(true);
  try {
    const port = fixture.runtime.credentialWal!;
    const baseline = await port.snapshot();
    const identity = { operationId: crypto.randomUUID(), keyHash: "b".repeat(64), actor: "mcp:test", requestDigest: "d".repeat(64) };
    const expiresAt = "2031-01-01T00:00:00.000Z";
    const stamp = { keyHash: identity.keyHash, action: "issue" as const, target: "agent-1",
      binding: "a".repeat(64), plan: crypto.randomUUID(), confirm: "5".repeat(64),
      delegation: "ticket", issuer: "owner", subject: null, validUntil: Date.now() + 90000,
      token: { token_id: "a".repeat(24), token_display_hint: null, expires_at: expiresAt } };
    const token = { op: "issue" as const, agentId: "agent-1", tokenHash: hash(3), issuedAt: T0, expiresAt, metadata: { label: "c3" } };
    const agent = baseline.config.users[0];
    const unsafe = { ...stamp, token: { ...stamp.token, extra: "forbidden" } };
    expect(await port.submit(identity, unsafe, baseline, agent, token)).toMatchObject({ status: "refused" });
    expect(port.lookup(identity)).toEqual({ status: "missing" });
    const expired = { ...identity, operationId: crypto.randomUUID(), keyHash: "8".repeat(64) };
    expect(await port.submit(expired, { ...stamp, keyHash: expired.keyHash, validUntil: Date.now() - 5 }, baseline, agent, token))
      .toMatchObject({ status: "not_committed" });
    expect(port.lookup(expired)).toEqual({ status: "not_committed" });
    expect(port.lookup({ ...expired, operationId: crypto.randomUUID(), actor: "mcp:another" })).toEqual({ status: "conflict" });

    fixture.setActivationOk(false);
    fixture.setCurrentConfirmed(false);
    expect(await port.submit(identity, stamp, baseline, agent, token))
      .toMatchObject({ status: "committed", receipt: { runtimeAck: false } });
    expect(port.lookup(identity)).toEqual({ status: "pending" });
    await expect(port.mark(identity, 2, "unconfirmed")).rejects.toThrow();
    fixture.setActivationOk(true);
    fixture.setCurrentConfirmed(true);
    expect(await fixture.runtime.reconcilePendingAuthority()).toBe(true);
    expect(port.lookup(identity)).toMatchObject({ status: "committed", delivery: "not_sent", metadata: stamp });
    await expect(port.mark(identity, 2, "received")).rejects.toThrow();
    await port.mark(identity, 2, "unconfirmed");
    expect(port.lookup(identity)).toMatchObject({ delivery: "unconfirmed" });
    await expect(port.mark(identity, 2, "unconfirmed")).rejects.toThrow();
    await port.mark(identity, 2, "received");
    expect(port.lookup(identity)).toMatchObject({ delivery: "received" });
    await expect(port.mark(identity, 2, "received")).rejects.toThrow();
    expect(port.lookup({ ...identity, actor: "mcp:other" })).toMatchObject({ status: "actor_mismatch" });
    expect(port.lookup({ ...identity, requestDigest: "1".repeat(64) })).toMatchObject({ status: "payload_mismatch" });
    expect(port.lookup({ ...identity, operationId: crypto.randomUUID() })).toMatchObject({ status: "conflict" });
    expect(await port.submit(identity, stamp, baseline, agent, token)).toBeNull();
    expect((await port.snapshot()).config.users[0].tokens).toHaveLength(2);
    fixture.writer.db.prepare("UPDATE idempotency_keys SET receipt=json_set(receipt,'$.delegated.issuer','other') WHERE operation_id=?")
      .run(identity.operationId);
    expect(port.lookup(identity)).toMatchObject({ status: "inconsistent" });
  } finally { await fixture.close(); }
});
