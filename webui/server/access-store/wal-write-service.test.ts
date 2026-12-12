/**
 * REQ-0171 T09 — control-plane WAL write service regression (REAL SQLite).
 *
 * Exercised contracts:
 *   - Role / Agent / Token writes commit through the service with the canonical
 *     post-state digest matching the SQL projection byte-for-byte ("post-state
 *     same digest"), readable back via the data-plane cold proof;
 *   - issue/grant race in BOTH orders (REQ-0161 §5.2): an ordinary Token issued
 *     first blocks the first W-A grant (`joint_commit_rejected`); a W-A grant
 *     committed first re-hits the owner gate on later Token writes ("forbidden"
 *     for a non-owner, allowed for the proven owner);
 *   - no unsafe rollback/replay: aborts leave every object byte-identical and
 *     the operation's terminal fate; identical resubmissions replay the exact
 *     durable receipt; digest/actor drift is a generic conflict;
 *   - pending gate & precise receipts: `recovery_required` blocks NEW writes
 *     but never an honest replay; `persisted` vs `runtimeAck` report exactly;
 *   - legal no-op: a same-content save commits without guard or digest drift.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "path";
import { describe, expect, it, vi } from "vitest";
import type { FastifyReply } from "fastify";
import { runRolesAgentPublishWindow } from "../admin/access-roles-agent-concurrent-edit.js";
import { stableJson } from "../config-digest.js";
import { tokenHashPrefixOf } from "../proxy/authorization-barrier.js";
import { GUARD_SCHEMA_VERSION } from "../runtime/authorization-write-liveness.js";
import type { WalDataPlaneActivation } from "./guarded-wal-commit.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { recordWalRuntimeAck } from "./wal-runtime-receipts.js";
import { readWalAccessDocument } from "./wal-document.js";
import { openPrivateAccessWriter } from "./wal-location.js";
import { createOperationClaimWriter } from "./wal-operation-claims.js";
import { openWalDataPlaneReader } from "./wal-reader.js";
import {
  canonicalAccessDocumentDigest,
  createWalAccessWriteService,
  type WalAccessWriteService,
  type WalNarrowingGuardContent,
  type WalWriteOperation
} from "./wal-write-service.js";

const DEPS = { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables", rowPolicyTemplateRev: 0 };
const T0 = "2026-01-01T00:00:00.000Z";
const later = "2027-01-01T00:00:00.000Z";
const sooner = "2026-06-01T00:00:00.000Z";
const hash = (n: number): string => `sha256:${n.toString(16).padStart(64, "0")}`;

const admin = { actor: "admin-a", actorIsOwner: false } as const;
const owner = { actor: "owner-a", actorIsOwner: true } as const;

interface SeedRole { id: string; spec: Record<string, unknown>; enabled?: boolean }
interface SeedAgent { id: string; bindings: Record<string, unknown>; enabled?: boolean }
interface SeedToken { hash: string; agentId: string; expiresAt?: string | null; metadata?: Record<string, unknown> }

interface Authority {
  root: string;
  writer: Awaited<ReturnType<typeof openPrivateAccessWriter>>;
  baselineDigest: string;
  cleanup(): Promise<void>;
}

/**
 * Seed via the reviewed migration import, then rebind rev-1's recorded digest
 * to the exact canonical digest of the imported rows (recomputed through the
 * SAME projection the data plane uses). Every later commit is produced by the
 * service itself and checked against the same recomputation — its digests are
 * never fixture-tampered.
 */
async function makeAuthority(seed: { roles: SeedRole[]; agents: SeedAgent[]; tokens?: SeedToken[] }): Promise<Authority> {
  const root = await mkdtemp(join(tmpdir(), "lucy-wal-write-service-"));
  const writer = await openPrivateAccessWriter(root);
  const tokens: { hash: string; agentId: string; issuedAt: string; expiresAt: string | null; metadata: Record<string, unknown> }[] = [];
  for (const agent of seed.agents) {
    (seed.tokens ?? []).forEach((token, index) => {
      if (token.agentId !== agent.id) return;
      tokens.push({
        hash: token.hash,
        agentId: agent.id,
        issuedAt: T0,
        expiresAt: token.expiresAt ?? null,
        metadata: { label: `token-${index}`, ...(token.metadata ?? {}), ordinal: index }
      });
    });
  }
  const outcome = importLegacyMigration(writer, {
    sourceDigest: "9".repeat(64),
    recoveryRequired: false,
    guards: [],
    documentMetadata: {},
    roles: seed.roles.map((role) => ({ id: role.id, enabled: role.enabled ?? true, spec: role.spec })),
    agents: seed.agents.map((agent, index) => ({
      id: agent.id, enabled: agent.enabled ?? true, bindings: { ordinal: index, ...agent.bindings }
    })),
    tokens,
    rowPolicyTemplates: [],
    revokedTokens: [],
    deps: { catalogRev: DEPS.catalogRev, sourceMapVersion: DEPS.sourceMapVersion, enabledTablesDigest: DEPS.enabledTablesDigest }
  }, { capabilityDigest: "8".repeat(64), accessConfigDigest: "7".repeat(64) });
  expect(outcome.status).toBe("imported");
  expect(recordWalRuntimeAck(writer.db, {
    operationId: `migration-import-${"9".repeat(64)}`, activePolicyRev: 1
  })).toMatchObject({ policyRev: 1, runtimeAck: true });
  const baselineDigest = canonicalAccessDocumentDigest(readWalAccessDocument(writer.db));
  writer.db.prepare("UPDATE policy_revisions SET access_config_digest = ? WHERE policy_rev = 1").run(baselineDigest);
  return {
    root,
    writer,
    baselineDigest,
    cleanup: async () => {
      writer.close();
      await rm(root, { recursive: true, force: true });
    }
  };
}

/** Deterministic, conservative structural contraction analysis (test double). */
function structuralNarrowing(): ({ before, after }: {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}) => WalNarrowingGuardContent | null {
  type User = { id: string; enabled?: boolean; role?: string; roles?: string[]; allow?: Record<string, unknown>;
    tokens?: { hash: string; expires_at?: string | null }[] };
  type Doc = { roles?: Record<string, Record<string, unknown> | undefined>; users?: User[] };
  const usersOf = (doc: Doc) => new Map((doc.users ?? []).map((user) => [user.id, user]));
  const rolesOf = (user: User) => [...(user.roles ?? (user.role ? [user.role] : []))].sort();
  const roleWidenedOrEqual = (before: Record<string, unknown>, after: Record<string, unknown>): boolean => {
    if (stableJson(before) === stableJson(after)) return true;
    const beforeAllow = (before.allow ?? {}) as Record<string, unknown>;
    const afterAllow = (after.allow ?? {}) as Record<string, unknown>;
    const { description: _d1, allow: _a1, ...beforeMeta } = before as Record<string, unknown>;
    const { description: _d2, allow: _a2, ...afterMeta } = after as Record<string, unknown>;
    if (stableJson(beforeMeta) !== stableJson(afterMeta)) return false;
    for (const [key, beforeValue] of Object.entries(beforeAllow)) {
      const afterValue = afterAllow[key];
      if (key === "tools" || key === "ops" || key === "connections") {
        const nextSet = new Set(((afterValue as unknown[] | undefined) ?? []).map(stableJson));
        if (!((beforeValue as unknown[] | undefined) ?? []).every((item) => nextSet.has(stableJson(item)))) return false;
        continue;
      }
      if (key === "tableSelectors") {
        const remaining = (afterValue as Record<string, unknown>[] | undefined) ?? [];
        const widened = ((beforeValue as Record<string, unknown>[] | undefined) ?? []).every((prior) => {
          if (!prior || typeof prior !== "object") return false;
          const { names, ...rest } = prior as { names?: string[] };
          if (!Array.isArray(names)) return false;
          return remaining.some((next) => {
            const { names: nextNames, ...nextRest } = (next ?? {}) as { names?: string[] };
            return Array.isArray(nextNames) && stableJson(rest) === stableJson(nextRest) &&
              names.every((name) => nextNames.includes(name));
          });
        });
        if (!widened) return false;
        continue;
      }
      if (stableJson(beforeValue) !== stableJson(afterValue)) return false;
    }
    return true;
  };
  const expiryRank = (value: string | null | undefined): number =>
    value === null || value === undefined ? Number.POSITIVE_INFINITY : Date.parse(value);
  return ({ before, after }) => {
    const beforeDoc = before as Doc;
    const afterDoc = after as Doc;
    const revokedSubjects: string[] = [];
    const tokenHashes: string[] = [];
    const affected: { subjectId: string; tool: string; sourceKey: string; rowGrantRef: string; effect: "revoke" | "unverified" }[] = [];
    const afterUsers = usersOf(afterDoc);
    for (const [id, beforeUser] of usersOf(beforeDoc)) {
      const afterUser = afterUsers.get(id);
      if (!afterUser || (beforeUser.enabled !== false && afterUser.enabled === false)) {
        revokedSubjects.push(id);
        continue;
      }
      const nextTokens = new Map((afterUser.tokens ?? []).map((token) => [token.hash, token.expires_at ?? null]));
      for (const token of beforeUser.tokens ?? []) {
        const prefix = tokenHashPrefixOf({ hash: token.hash });
        if (!prefix) { affected.push({ subjectId: id, tool: "*", sourceKey: "*", rowGrantRef: "all", effect: "unverified" }); continue; }
        if (!nextTokens.has(token.hash)) {
          tokenHashes.push(prefix);
          continue;
        }
        if (expiryRank(nextTokens.get(token.hash)) < expiryRank(token.expires_at)) tokenHashes.push(prefix);
      }
      const beforeRoles = rolesOf(beforeUser);
      const afterRoles = rolesOf(afterUser);
      for (const roleId of beforeRoles) {
        if (!afterRoles.includes(roleId)) {
          affected.push({ subjectId: id, tool: "*", sourceKey: "*", rowGrantRef: "all", effect: "revoke" });
          continue;
        }
        const beforeSpec = beforeDoc.roles?.[roleId];
        const afterSpec = afterDoc.roles?.[roleId];
        if (!afterSpec) {
          affected.push({ subjectId: id, tool: "*", sourceKey: "*", rowGrantRef: "all", effect: "revoke" });
          continue;
        }
        if (beforeSpec && !roleWidenedOrEqual(beforeSpec, afterSpec)) {
          affected.push({ subjectId: id, tool: "*", sourceKey: "*", rowGrantRef: "all", effect: "unverified" });
        }
      }
      if (stableJson(beforeUser.allow ?? null) !== stableJson(afterUser.allow ?? null)) {
        affected.push({ subjectId: id, tool: "*", sourceKey: "*", rowGrantRef: "all", effect: "unverified" });
      }
    }
    if (revokedSubjects.length === 0 && tokenHashes.length === 0 && affected.length === 0) return null;
    const hasRevoke = revokedSubjects.length > 0 || tokenHashes.length > 0 || affected.some((ref) => ref.effect === "revoke");
    return {
      schemaVersion: GUARD_SCHEMA_VERSION,
      effect: hasRevoke ? "revoke" : "unverified",
      affected,
      ...(tokenHashes.length ? { tokenHashes } : {}),
      ...(revokedSubjects.length ? { revokedSubjects } : {})
    };
  };
}

function dataPlane(overrides?: Partial<WalDataPlaneActivation>): WalDataPlaneActivation {
  return {
    installGuard: vi.fn<WalDataPlaneActivation["installGuard"]>(async () => ({ status: "active", mode: "installed" })),
    activatePolicy: vi.fn(async () => true),
    confirmCutoff: vi.fn(async () => true),
    reconcileGuard: vi.fn(async () => undefined),
    ...overrides
  };
}

function makeService(authority: Authority, plane = dataPlane()): {
  service: WalAccessWriteService;
  plane: WalDataPlaneActivation;
} {
  return {
    plane,
    service: createWalAccessWriteService(authority.writer, { dataPlane: plane, analyzeNarrowing: async (input) => structuralNarrowing()(input) })
  };
}

let seq = 0;
function writeOp(baselineDigest: string, changes: WalWriteOperation["changes"], extra?: Partial<WalWriteOperation>): WalWriteOperation {
  seq += 1;
  return {
    operationId: `op-${seq}`,
    requestDigest: seq.toString(16).padStart(64, "0"),
    writerGeneration: 7,
    baselineDigest,
    deps: DEPS,
    changes,
    ...extra
  };
}

const REPORTING_SPEC = { allow: { tools: ["lucy_catalog"], tableSelectors: [{ names: ["orders"] }] } };
const WIDER_SPEC = { allow: { tools: ["lucy_catalog", "lucy_query"], tableSelectors: [{ names: ["orders", "customers"] }] } };
const WA_SPEC = { allow: { tools: ["lucy_catalog"], tableSelectors: [{ names: ["orders"] }],
  ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["demo"] }] } };

describe("WAL first-durable verification timing", () => {
  it("includes service narrowing checks, stops before durable claim/activation, and does not mint timing for replay/refusal", async () => {
    const authority = await makeAuthority({ roles: [{ id: "reporter", spec: REPORTING_SPEC }], agents: [] });
    let now = 1_000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const plane = dataPlane({ activatePolicy: vi.fn(async () => { now += 83; return true; }) });
    const service = createWalAccessWriteService(authority.writer, {
      dataPlane: plane,
      analyzeNarrowing: async () => { now += 37; return null; }
    });
    const operation = writeOp(authority.baselineDigest, {
      roles: [{ op: "upsert", roleId: "reporter", expectVersion: 1, enabled: true, spec: WIDER_SPEC }]
    });
    const reply = { sent: false } as FastifyReply;
    try {
      await runRolesAgentPublishWindow("role_policy_save", authority.root, reply, async (_reply, timing) => {
        now += 11; // Route preparation before entering the real service.
        const outcome = await service.submit(owner, operation);
        expect(outcome.status).toBe("committed");
        expect(timing.firstDurableBoundary).toBe("wal_operation_claim");
        expect((timing.firstDurableAtMs ?? NaN) - timing.enteredAtMs).toBe(48);
        expect(now - timing.enteredAtMs).toBe(131);
        expect(authority.writer.db.prepare("SELECT status FROM idempotency_keys WHERE operation_id = ?").pluck().get(operation.operationId)).toBe("committed");
      });
      await runRolesAgentPublishWindow("role_policy_save", authority.root, reply, async (_reply, timing) => {
        expect((await service.submit(owner, operation)).status).toBe("replayed");
        expect(timing.firstDurableAtMs).toBeUndefined();
      });
      await runRolesAgentPublishWindow("role_policy_save", authority.root, reply, async (_reply, timing) => {
        const refused = await service.submit(owner, writeOp("f".repeat(64), operation.changes));
        expect(refused.status).toBe("refused");
        expect(timing.firstDurableAtMs).toBeUndefined();
      });
    } finally {
      clock.mockRestore();
      await authority.cleanup();
    }
  });
});

function revisions(writer: Authority["writer"]): { policyRev: number; accessCommitRev: number } {
  return writer.db.prepare("SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev FROM authority_metadata WHERE singleton = 1")
    .get() as { policyRev: number; accessCommitRev: number };
}

function storedDigest(writer: Authority["writer"], policyRev: number): string {
  return writer.db.prepare("SELECT access_config_digest FROM policy_revisions WHERE policy_rev = ?").pluck().get(policyRev) as string;
}

function recomputedDigest(writer: Authority["writer"]): string {
  return canonicalAccessDocumentDigest(readWalAccessDocument(writer.db));
}

async function coldProofOk(root: string, expectedPolicyRev: number): Promise<void> {
  const reader = await openWalDataPlaneReader(root);
  try {
    const proof = await reader.loadColdProof();
    expect(proof.status).toBe("ok");
    if (proof.status !== "ok") return;
    expect(proof.snapshot.policyRev).toBe(expectedPolicyRev);
  } finally {
    await reader.close();
  }
}

describe("WAL write service — widening, no-op and digest exactness", () => {
  it("commits a widening role save with NO guard and a canonical post-state digest readable by the data plane", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: [{ id: "svc", bindings: { roles: ["reporting"] } }]
    });
    try {
      const { service, plane } = makeService(authority);
      const result = await service.submit(admin, writeOp(authority.baselineDigest, {
        roles: [{ op: "upsert", roleId: "reporting", expectVersion: 1, enabled: true, spec: WIDER_SPEC }]
      }));
      expect(result).toMatchObject({
        status: "committed",
        guard: null,
        changedRoleIds: ["reporting"],
        changedAgentIds: ["svc"],
        affectedAgentIds: ["svc"],
        writeGrantAgentIds: [],
        receipt: { policyRev: 2, persisted: true, runtimeAck: true }
      });
      expect(plane.installGuard).not.toHaveBeenCalled();
      expect(plane.activatePolicy).toHaveBeenCalledTimes(1);
      expect(vi.mocked(plane.activatePolicy).mock.calls[0][0]).toMatchObject({ baseRev: 1, newRev: 2, changedRoleIds: ["reporting"], changedAgentIds: ["svc"] });
      expect(authority.writer.db.prepare("SELECT object_version FROM roles WHERE role_id = 'reporting'").pluck().get()).toBe(2);
      // Post-state same digest: committed digest == immediate recomputation == data-plane cold proof.
      expect(storedDigest(authority.writer, 2)).toBe(recomputedDigest(authority.writer));
      expect(storedDigest(authority.writer, 2)).not.toBe(authority.baselineDigest);
      await coldProofOk(authority.root, 2);
    } finally {
      await authority.cleanup();
    }
  });

  it("commits a legal no-op save: same content, same digest, no guard, new revision", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: []
    });
    try {
      const { service, plane } = makeService(authority);
      const result = await service.submit(admin, writeOp(authority.baselineDigest, {
        roles: [{ op: "upsert", roleId: "reporting", expectVersion: 1, enabled: true, spec: REPORTING_SPEC }],
        agents: [],
        tokens: []
      }));
      expect(result).toMatchObject({ status: "committed", guard: null, receipt: { persisted: true, runtimeAck: true, policyRev: 2 } });
      expect(plane.installGuard).not.toHaveBeenCalled();
      expect(storedDigest(authority.writer, 2)).toBe(authority.baselineDigest);
      expect(storedDigest(authority.writer, 2)).toBe(recomputedDigest(authority.writer));
      await coldProofOk(authority.root, 2);
    } finally {
      await authority.cleanup();
    }
  });
});

describe("WAL write service — replay, conflict and CAS", () => {
  it("replays the exact durable receipt without re-executing, and treats digest drift as a generic conflict", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: []
    });
    try {
      const { service, plane } = makeService(authority);
      const op = writeOp(authority.baselineDigest, {
        roles: [{ op: "upsert", roleId: "reporting", expectVersion: 1, enabled: true, spec: WIDER_SPEC }]
      });
      expect(await service.submit(owner, op)).toMatchObject({ status: "committed", receipt: { policyRev: 2, runtimeAck: true } });
      const replay = await service.submit(owner, op);
      expect(replay).toEqual({ status: "replayed", operationId: op.operationId, receipt: { operationId: op.operationId, policyRev: 2, persisted: true, runtimeAck: true } });
      expect(plane.activatePolicy).toHaveBeenCalledTimes(1);
      expect(authority.writer.db.prepare("SELECT object_version FROM roles WHERE role_id = 'reporting'").pluck().get()).toBe(2);
      expect(authority.writer.db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(2);

      const drift = await service.submit(owner, { ...op, requestDigest: "f".repeat(64) });
      expect(drift).toMatchObject({ status: "refused", reason: "conflict" });
      expect(authority.writer.db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(2);

      expect(service.lookup(op.operationId)).toEqual({
        status: "committed",
        receipt: { operationId: op.operationId, policyRev: 2, persisted: true, runtimeAck: true }
      });
      expect(service.lookup("op-never-seen")).toEqual({ status: "unknown" });
    } finally {
      await authority.cleanup();
    }
  });

  it("refuses a stale observed baseline BEFORE any claim and never advances the authority", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: []
    });
    try {
      const { service } = makeService(authority);
      const first = await service.submit(admin, writeOp(authority.baselineDigest, {
        roles: [{ op: "upsert", roleId: "stale-target", expectVersion: null, enabled: true, spec: REPORTING_SPEC }]
      }));
      expect(first.status).toBe("committed");
      const stale = await service.submit(admin, writeOp(authority.baselineDigest, {
        roles: [{ op: "upsert", roleId: "stale-target", expectVersion: 1, enabled: true, spec: REPORTING_SPEC }]
      }));
      expect(stale).toMatchObject({ status: "refused", reason: "stale_baseline" });
      expect(service.lookup(stale.operationId)).toEqual({ status: "unknown" });
      expect(revisions(authority.writer)).toEqual({ policyRev: 2, accessCommitRev: 2 });
    } finally {
      await authority.cleanup();
    }
  });

  it("refuses a sealed expected result digest that the authoritative probe cannot reproduce", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: []
    });
    try {
      const { service } = makeService(authority);
      const result = await service.submit(admin, writeOp(authority.baselineDigest, {
        roles: [{ op: "upsert", roleId: "reporting", expectVersion: 1, enabled: true, spec: WIDER_SPEC }]
      }, { expectedResultDigest: "f".repeat(64) }));
      expect(result).toMatchObject({ status: "refused", reason: "result_digest_mismatch" });
      expect(service.lookup(result.operationId)).toEqual({ status: "unknown" });
      expect(revisions(authority.writer)).toEqual({ policyRev: 1, accessCommitRev: 1 });
    } finally {
      await authority.cleanup();
    }
  });

  it("refuses stale object CAS without claiming and leaves the object byte-identical", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: []
    });
    try {
      const { service } = makeService(authority);
      const wrong = await service.submit(admin, writeOp(authority.baselineDigest, {
        roles: [{ op: "upsert", roleId: "reporting", expectVersion: 99, enabled: true, spec: WIDER_SPEC }]
      }));
      expect(wrong).toMatchObject({ status: "refused", reason: "object_version_changed" });
      expect(service.lookup(wrong.operationId)).toEqual({ status: "unknown" });

      const insertOnExisting = await service.submit(admin, writeOp(authority.baselineDigest, {
        roles: [{ op: "upsert", roleId: "reporting", expectVersion: null, enabled: true, spec: WIDER_SPEC }]
      }));
      expect(insertOnExisting).toMatchObject({ status: "refused", reason: "object_version_changed" });
      const stored = authority.writer.db.prepare("SELECT spec, object_version FROM roles WHERE role_id = 'reporting'")
        .get() as { spec: string; object_version: number };
      expect(JSON.parse(stored.spec)).toEqual(REPORTING_SPEC);
      expect(stored.object_version).toBe(1);
      expect(revisions(authority.writer)).toEqual({ policyRev: 1, accessCommitRev: 1 });
    } finally {
      await authority.cleanup();
    }
  });
});

describe("WAL write service — issue/grant race (REQ-0161 §5.2)", () => {
  it("an ordinary Token issued first blocks the first W-A grant until every Token is durably revoked", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: [{ id: "svc", bindings: { roles: ["reporting"] } }],
      tokens: [{ hash: hash(1), agentId: "svc" }]
    });
    try {
      const { service } = makeService(authority);
      const issue = await service.submit(admin, writeOp(authority.baselineDigest, {
        tokens: [{ op: "issue", tokenHash: hash(2), agentId: "svc", issuedAt: T0, expiresAt: null }]
      }));
      expect(issue).toMatchObject({ status: "committed", guard: null, receipt: { persisted: true, runtimeAck: true } });
      const digestAfterIssue = recomputedDigest(authority.writer);

      const staleGrant = await service.submit(owner, writeOp(authority.baselineDigest, {
        roles: [{ op: "upsert", roleId: "reporting", expectVersion: 1, enabled: true, spec: WA_SPEC }]
      }));
      expect(staleGrant).toMatchObject({ status: "refused", reason: "stale_baseline" });

      const grant = await service.submit(owner, writeOp(digestAfterIssue, {
        roles: [{ op: "upsert", roleId: "reporting", expectVersion: 1, enabled: true, spec: WA_SPEC }]
      }));
      expect(grant).toMatchObject({ status: "refused", reason: "joint_commit_rejected" });
      expect(service.lookup(grant.operationId)).toEqual({ status: "unknown" });
      expect(authority.writer.db.prepare("SELECT COUNT(*) FROM tokens").pluck().get()).toBe(2);
      expect(authority.writer.db.prepare("SELECT COUNT(*) FROM revoked_tokens").pluck().get()).toBe(0);
      expect(revisions(authority.writer)).toEqual({ policyRev: 2, accessCommitRev: 2 });
    } finally {
      await authority.cleanup();
    }
  });

  it("a committed W-A grant re-hits the owner gate on later Token writes; revocations precede the grant", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: [{ id: "svc", bindings: { roles: ["reporting"] } }],
      tokens: [{ hash: hash(1), agentId: "svc" }]
    });
    try {
      const plane = dataPlane();
      const service = createWalAccessWriteService(authority.writer, { dataPlane: plane, analyzeNarrowing: async (input) => structuralNarrowing()(input) });

      const revoke = await service.submit(admin, writeOp(authority.baselineDigest, {
        tokens: [{ op: "revoke", tokenHash: hash(1), expect: { agentId: "svc", issuedAt: T0, expiresAt: null }, reason: "rotation" }]
      }));
      expect(revoke.status).toBe("committed");
      expect(revoke.status === "committed" && revoke.guard?.tokenHashes).toEqual([hash(1).slice(0, 19)]);
      expect(plane.installGuard).toHaveBeenCalledTimes(1);
      expect(plane.confirmCutoff).toHaveBeenCalledTimes(1);
      const digestAfterRevoke = recomputedDigest(authority.writer);

      const grant = await service.submit(owner, writeOp(digestAfterRevoke, {
        roles: [{ op: "upsert", roleId: "reporting", expectVersion: 1, enabled: true, spec: WA_SPEC }]
      }));
      expect(grant).toMatchObject({ status: "committed", guard: null, writeGrantAgentIds: ["svc"] });
      const digestAfterGrant = recomputedDigest(authority.writer);

      const foreignIssue = await service.submit(admin, writeOp(digestAfterGrant, {
        tokens: [{ op: "issue", tokenHash: hash(3), agentId: "svc", issuedAt: T0, expiresAt: null }]
      }));
      expect(foreignIssue).toMatchObject({ status: "refused", reason: "forbidden" });
      expect(service.lookup(foreignIssue.operationId)).toEqual({ status: "unknown" });

      const ownerIssue = await service.submit(owner, writeOp(digestAfterGrant, {
        tokens: [{ op: "issue", tokenHash: hash(3), agentId: "svc", issuedAt: T0, expiresAt: later }]
      }));
      expect(ownerIssue).toMatchObject({ status: "committed", guard: null });
      expect(authority.writer.db.prepare("SELECT expires_at FROM tokens WHERE token_hash = ?").pluck().get(hash(3))).toBe(later);
      expect(authority.writer.db.prepare("SELECT COUNT(*) FROM revoked_tokens WHERE token_hash = ?").pluck().get(hash(1))).toBe(1);
      expect(storedDigest(authority.writer, revisions(authority.writer).policyRev)).toBe(recomputedDigest(authority.writer));
      await coldProofOk(authority.root, revisions(authority.writer).policyRev);
    } finally {
      await authority.cleanup();
    }
  });
});

describe("WAL write service — Agent and Token lifecycles", () => {
  it("narrows on disable/renew-earlier, widens on renew-later, and deletes an agent only with coupled revokes", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: [{ id: "svc", bindings: { roles: ["reporting"] } }],
      tokens: [{ hash: hash(1), agentId: "svc", expiresAt: sooner, metadata: { label: "primary" } }]
    });
    try {
      const { service, plane } = makeService(authority);
      const renewLater = await service.submit(admin, writeOp(authority.baselineDigest, {
        tokens: [{ op: "renew", tokenHash: hash(1), expect: { agentId: "svc", issuedAt: T0, expiresAt: sooner }, expiresAt: later }]
      }));
      expect(renewLater).toMatchObject({ status: "committed", guard: null });
      expect(plane.installGuard).not.toHaveBeenCalled();

      const renewEarlier = await service.submit(admin, writeOp(recomputedDigest(authority.writer), {
        tokens: [{ op: "renew", tokenHash: hash(1), expect: { agentId: "svc", issuedAt: T0, expiresAt: later }, expiresAt: sooner }]
      }));
      expect(renewEarlier.status).toBe("committed");
      expect(renewEarlier.status === "committed" && renewEarlier.guard?.tokenHashes).toEqual([hash(1).slice(0, 19)]);
      expect(plane.installGuard).toHaveBeenCalledTimes(1);

      const coupled = await service.submit(admin, writeOp(recomputedDigest(authority.writer), {
        agents: [
          { op: "upsert", agentId: "svc", expectVersion: 1, enabled: false, bindings: { ordinal: 0, roles: ["reporting"] } }
        ]
      }));
      expect(coupled.status).toBe("committed");
      expect(coupled.status === "committed" && coupled.guard?.revokedSubjects).toEqual(["svc"]);

      const deletion = await service.submit(admin, writeOp(recomputedDigest(authority.writer), {
        agents: [{ op: "delete", agentId: "svc", expectVersion: 2 }],
        tokens: [{ op: "revoke", tokenHash: hash(1), expect: { agentId: "svc", issuedAt: T0, expiresAt: sooner } }]
      }));
      expect(deletion.status).toBe("committed");
      expect(authority.writer.db.prepare("SELECT COUNT(*) FROM agents").pluck().get()).toBe(0);
      expect(authority.writer.db.prepare("SELECT COUNT(*) FROM tokens").pluck().get()).toBe(0);
      expect(authority.writer.db.prepare("SELECT COUNT(*) FROM revoked_tokens WHERE token_hash = ?").pluck().get(hash(1))).toBe(1);
      expect(storedDigest(authority.writer, revisions(authority.writer).policyRev)).toBe(recomputedDigest(authority.writer));
      await coldProofOk(authority.root, revisions(authority.writer).policyRev);
    } finally {
      await authority.cleanup();
    }
  });

  it("blocks an uncoupled agent delete before any claim", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: [{ id: "svc", bindings: { roles: ["reporting"] } }],
      tokens: [{ hash: hash(1), agentId: "svc" }]
    });
    try {
      const { service } = makeService(authority);
      const result = await service.submit(admin, writeOp(authority.baselineDigest, {
        agents: [{ op: "delete", agentId: "svc", expectVersion: 1 }]
      }));
      expect(result).toMatchObject({ status: "refused", reason: "unresolved_reference" });
      expect(service.lookup(result.operationId)).toEqual({ status: "unknown" });
      expect(revisions(authority.writer)).toEqual({ policyRev: 1, accessCommitRev: 1 });
    } finally {
      await authority.cleanup();
    }
  });
});

describe("WAL write service — two-phase receipts, pending gate and no unsafe abort", () => {
  it("reports persisted WITHOUT activation when the data plane stalls, then converges on poll", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: [{ id: "svc", bindings: { roles: ["reporting"] } }],
      tokens: [{ hash: hash(1), agentId: "svc" }]
    });
    try {
      const plane = dataPlane({ activatePolicy: vi.fn(async () => false) });
      const service = createWalAccessWriteService(authority.writer, { dataPlane: plane, analyzeNarrowing: async (input) => structuralNarrowing()(input) });
      const result = await service.submit(admin, writeOp(authority.baselineDigest, {
        tokens: [{ op: "revoke", tokenHash: hash(1), expect: { agentId: "svc", issuedAt: T0, expiresAt: null } }]
      }));
      expect(result).toMatchObject({ status: "committed", receipt: { persisted: true, runtimeAck: false, policyRev: 2 } });
      expect(plane.confirmCutoff).not.toHaveBeenCalled();
      expect(authority.writer.db.prepare("SELECT state FROM revocation_guards").pluck().get()).toBe("pending");
      const lookup = service.lookup(result.operationId);
      expect(lookup).toEqual({ status: "committed", receipt: { operationId: result.operationId, policyRev: 2, persisted: true, runtimeAck: false } });

      // The data plane catches up later: the durable receipt flips runtimeAck only.
      expect(recordWalRuntimeAck(authority.writer.db, { operationId: result.operationId, activePolicyRev: 2 }))
        .toEqual({ operationId: result.operationId, policyRev: 2, persisted: true, runtimeAck: true });
      const converged = service.lookup(result.operationId);
      expect(converged).toEqual({ status: "committed", receipt: { operationId: result.operationId, policyRev: 2, persisted: true, runtimeAck: true } });
    } finally {
      await authority.cleanup();
    }
  });

  it("reports recovery_required WITH the proven persisted+activated receipt when cutoff cannot be confirmed", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: [{ id: "svc", bindings: { roles: ["reporting"] } }],
      tokens: [{ hash: hash(1), agentId: "svc" }]
    });
    try {
      const plane = dataPlane({ confirmCutoff: vi.fn(async () => false) });
      const service = createWalAccessWriteService(authority.writer, { dataPlane: plane, analyzeNarrowing: async (input) => structuralNarrowing()(input) });
      const result = await service.submit(admin, writeOp(authority.baselineDigest, {
        tokens: [{ op: "revoke", tokenHash: hash(1), expect: { agentId: "svc", issuedAt: T0, expiresAt: null } }]
      }));
      expect(result).toEqual({
        status: "recovery_required",
        operationId: result.operationId,
        receipt: { operationId: result.operationId, policyRev: 2, persisted: true, runtimeAck: true }
      });
      expect(authority.writer.db.prepare("SELECT state FROM revocation_guards").pluck().get()).toBe("pending");
      expect(revisions(authority.writer)).toEqual({ policyRev: 2, accessCommitRev: 2 });
    } finally {
      await authority.cleanup();
    }
  });

  it("blocks NEW writes behind the pending gate while replays stay consultable", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: []
    });
    try {
      const { service } = makeService(authority);
      const committedOp = writeOp(authority.baselineDigest, {
        roles: [{ op: "upsert", roleId: "reporting", expectVersion: 1, enabled: true, spec: WIDER_SPEC }]
      });
      const committed = await service.submit(admin, committedOp);
      expect(committed.status).toBe("committed");

      const claims = createOperationClaimWriter(authority.writer);
      expect(claims.claim({ operationId: "op-stuck", actor: "admin-a", requestDigest: "e".repeat(64) })).toEqual({ status: "claimed" });
      authority.writer.db.prepare("UPDATE idempotency_keys SET status = 'recovery_required' WHERE operation_id = 'op-stuck'").run();

      const blocked = await service.submit(admin, writeOp(recomputedDigest(authority.writer), {
        roles: [{ op: "upsert", roleId: "other", expectVersion: null, enabled: true, spec: REPORTING_SPEC }]
      }));
      expect(blocked).toMatchObject({ status: "refused", reason: "access_recovery_required" });
      expect(service.lookup(blocked.operationId)).toEqual({ status: "unknown" });
      expect(service.lookup("op-stuck")).toEqual({ status: "recovery_required" });

      const replay = await service.submit(admin, committedOp);
      expect(replay).toEqual({ status: "replayed", operationId: committedOp.operationId,
        receipt: { operationId: committedOp.operationId, policyRev: 2, persisted: true, runtimeAck: true } });
    } finally {
      await authority.cleanup();
    }
  });

  it("a guard-ack timeout aborts cleanly: no residue, terminal not_committed, no unsafe replay", async () => {
    const authority = await makeAuthority({
      roles: [{ id: "reporting", spec: REPORTING_SPEC }],
      agents: [{ id: "svc", bindings: { roles: ["reporting"] } }],
      tokens: [{ hash: hash(1), agentId: "svc" }]
    });
    try {
      const plane = dataPlane({ installGuard: vi.fn(async () => ({ status: "unknown" } as const)) });
      const service = createWalAccessWriteService(authority.writer, { dataPlane: plane, analyzeNarrowing: async (input) => structuralNarrowing()(input) });
      const op = writeOp(authority.baselineDigest, {
        tokens: [{ op: "revoke", tokenHash: hash(1), expect: { agentId: "svc", issuedAt: T0, expiresAt: null } }]
      });
      const result = await service.submit(admin, op);
      expect(result).toMatchObject({ status: "not_committed", reason: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
      expect(service.lookup(op.operationId)).toEqual({ status: "not_committed" });
      expect(authority.writer.db.prepare("SELECT state FROM revocation_guards").pluck().get()).toBe("not_committed");
      expect(authority.writer.db.prepare("SELECT COUNT(*) FROM tokens").pluck().get()).toBe(1);
      expect(revisions(authority.writer)).toEqual({ policyRev: 1, accessCommitRev: 1 });
      expect(recomputedDigest(authority.writer)).toBe(authority.baselineDigest);
      expect(plane.activatePolicy).not.toHaveBeenCalled();

      const replay = await service.submit(admin, op);
      expect(replay).toEqual({ status: "not_committed", operationId: op.operationId, reason: "operation_already_not_committed" });
      expect(plane.installGuard).toHaveBeenCalledTimes(1);
    } finally {
      await authority.cleanup();
    }
  });
});
