/**
 * REQ-0171 T09 — split-WAL role description write port, integration tests
 * over a REAL temporary SQLite authority (import → commit → cold proof).
 *
 * Layering: the data-plane activation boundary is a scripted
 * `WalDataPlaneActivation` double (exactly like the reviewed
 * `wal-role-update.test.ts`), because the epoch-exact UDS client chain is
 * covered by `access-guard-client.test.ts` / `access-guard-channel.test.ts`.
 *
 * LEFT TO DOCKER (sockets + real compilation): the real
 * `createWalDataPlaneActivation` over a private UDS socket against a real
 * Proxy process, and the production `prepareCommittedPolicy` closure
 * (`commitSplitReadOnlyPolicy` → `captureCommittedAclPreparation` → private
 * preparation file) — both are wired in
 * `createProductionSplitWalRoleWritePort` and need the split test profile
 * containers.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { stringifySafe } from "../yaml-safe.js";
import type { YamlRole } from "../admin/access-config.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import type { AccessColdSnapshot } from "../access-store/types.js";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import { importLegacyMigration } from "../access-store/wal-migration-import.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "../access-store/wal-location.js";
import { openWalDataPlaneReader } from "../access-store/wal-reader.js";
import { recordWalRuntimeAck } from "../access-store/wal-runtime-receipts.js";
import type { PolicyRevisionNotice } from "../access-store/policy-revisions.js";
import {
  createSplitWalRoleWritePort, type SplitWalRolePatchOutcome, type SplitWalRoleWritePortDeps
} from "./split-wal-role-write.js";

const deps = { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables", rowPolicyTemplateRev: 0 };

const ANALYST_ROLE: YamlRole = {
  description: "Original description",
  allow: { connections: ["mysql-aliyun"], tools: ["lucy_query"] }
};
const ROW_GUARDED_ROLE: YamlRole = {
  description: "row policy carrier",
  allow: {
    connections: ["mysql-aliyun"],
    tableSelectors: [{ connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"],
      row_access: "scoped", row_policy: { predicates: [{ field: "tenant_id", op: "eq", value: 1 }] } }]
  }
};
const DISABLED_ROLE: YamlRole = { description: "disabled", allow: { tools: ["lucy_query"] } };

const IMPORTED_DOCUMENT = {
  defaults: { deny_tools: ["sql_execution"] },
  roles: { analyst: ANALYST_ROLE, row_guarded: ROW_GUARDED_ROLE },
  users: [{ id: "agent-1", name: "Agent One", role: "analyst", enabled: true, tokens: [] }]
};

type Fixture = Awaited<ReturnType<typeof createFixture>>;

async function createFixture(options?: { reconcileTiming?: SplitWalRoleWritePortDeps["reconcileTiming"] }) {
  const root = await mkdtemp(join(tmpdir(), "lucy-split-wal-role-write-"));
  const writer = await openPrivateAccessWriter(root);
  const reader = await openWalDataPlaneReader(root);
  const sql = await openPrivateAccessReader(root);
  // Digest over EXACTLY the document the WAL reader reconstructs from these rows.
  const accessConfigDigest = computeAccessConfigDigest(parseAccessConfigText(stringifySafe(IMPORTED_DOCUMENT, { lineWidth: 0 })));
  const imported = importLegacyMigration(writer, {
    sourceDigest: "1".repeat(64), recoveryRequired: false, guards: [],
    documentMetadata: { defaults: { deny_tools: ["sql_execution"] } },
    roles: [
      { id: "analyst", enabled: true, spec: ANALYST_ROLE as unknown as Record<string, unknown> },
      { id: "row_guarded", enabled: true, spec: ROW_GUARDED_ROLE as unknown as Record<string, unknown> },
      { id: "disabled_role", enabled: false, spec: DISABLED_ROLE as unknown as Record<string, unknown> }
    ],
    agents: [{ id: "agent-1", enabled: true, bindings: { name: "Agent One", role: "analyst" } }],
    tokens: [], rowPolicyTemplates: [], revokedTokens: [], deps
  }, { accessConfigDigest, capabilityDigest: "2".repeat(64) });
  expect(imported.status).toBe("imported");
  // Mirrors the startup reconciliation: the imported rev-1 receipt is runtime-settled before commits.
  recordWalRuntimeAck(writer.db, { operationId: `migration-import-${"1".repeat(64)}`, activePolicyRev: 1 });

  const events: string[] = [];
  const prepared: AccessColdSnapshot[] = [];
  let failPrepare = false;
  let failActivation = false;
  const activatePolicy = vi.fn<WalDataPlaneActivation["activatePolicy"]>(async (notice) => {
    events.push("activate");
    expect(notice.newRev).toBe(notice.baseRev + 1);
    return !failActivation;
  });
  const activate: WalDataPlaneActivation = {
    installGuard: vi.fn<WalDataPlaneActivation["installGuard"]>(async () => ({ status: "active", mode: "installed" })),
    activatePolicy,
    confirmCutoff: vi.fn(async () => true),
    reconcileGuard: vi.fn(async () => undefined)
  };
  const port = createSplitWalRoleWritePort({
    reader,
    writer,
    activate,
    prepareCommittedPolicy: async (snapshot) => {
      events.push("prepare");
      prepared.push(snapshot);
      return !failPrepare;
    },
    ...(options?.reconcileTiming ? { reconcileTiming: options.reconcileTiming } : {})
  });

  return {
    root, reader, writer, sql, events, prepared, port, activatePolicy,
    setFailPrepare(value: boolean) { failPrepare = value; },
    setFailActivation(value: boolean) { failActivation = value; },
    async snapshot() {
      const snapshot = await port.readSnapshot();
      if (!snapshot) throw new Error("authority unavailable");
      return snapshot;
    },
    async run(command: {
      operationId?: string; roleId: string; description: string; expectedVersion: string;
    }): Promise<SplitWalRolePatchOutcome> {
      return port.commitDescriptionPatch({ actor: "test-owner", ...command });
    },
    async close() {
      port.close();
      await reader.close();
      sql.close();
      writer.close();
      await rm(root, { recursive: true, force: true });
    }
  };
}

function rolesRow(fixture: Fixture, roleId = "analyst") {
  return fixture.sql.db.prepare("SELECT spec, object_version, updated_commit_rev FROM roles WHERE role_id = ?")
    .get(roleId) as { spec: string; object_version: number; updated_commit_rev: number } | undefined;
}

function operationRow(fixture: Fixture, operationId: string) {
  return fixture.sql.db.prepare(`SELECT actor, request_digest, status, policy_rev, persisted, runtime_ack, receipt
    FROM idempotency_keys WHERE operation_id = ?`).get(operationId) as
    { actor: string; request_digest: string; status: string; policy_rev: number | null;
      persisted: number; runtime_ack: number; receipt: string | null } | undefined;
}

function runtimeActivatedCount(fixture: Fixture, operationId: string): number {
  return fixture.sql.db.prepare(`SELECT COUNT(*) AS n FROM config_change_log
    WHERE operation_id = ? AND status = 'runtime_activated'`).pluck().get(operationId) as number;
}

describe("REQ-0171 T09 split-WAL role description write port", () => {
  it("commits a description-only PATCH through the sole writer with the exact committed WAL proof", async () => {
    const fixture = await createFixture();
    try {
      const snapshot = await fixture.snapshot();
      expect(snapshot.version.startsWith("wal-1-")).toBe(true);

      const outcome = await fixture.run({
        roleId: "analyst", description: "Renamed description", expectedVersion: snapshot.version
      });
      expect(outcome).toMatchObject({ kind: "committed", policyRev: 2, runtimeAck: true, changedAgentIds: ["agent-1"] });
      if (outcome.kind !== "committed") throw new Error("expected committed");
      expect(outcome.operationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(outcome.version).toBe(`wal-2-${computeAccessConfigDigest(parseAccessConfigText(stringifySafe({
        ...IMPORTED_DOCUMENT,
        roles: { ...IMPORTED_DOCUMENT.roles, analyst: { ...ANALYST_ROLE, description: "Renamed description" } }
      }, { lineWidth: 0 })))}`);

      // Exact committed WAL proof: the entire prior role is preserved; only
      // `description` changed, and the roles row advanced exactly once.
      expect(JSON.parse(rolesRow(fixture)!.spec)).toEqual({ ...ANALYST_ROLE, description: "Renamed description" });
      expect(rolesRow(fixture)!.object_version).toBe(2);
      const revision = fixture.sql.db.prepare(`SELECT operation_id, base_rev, changed_role_ids, changed_agent_ids,
        access_config_digest FROM policy_revisions WHERE policy_rev = 2`).get() as
        { operation_id: string; base_rev: number; changed_role_ids: string; changed_agent_ids: string;
          access_config_digest: string };
      expect(revision).toMatchObject({ operation_id: outcome.operationId, base_rev: 1 });
      expect(JSON.parse(revision.changed_role_ids)).toEqual(["analyst"]);
      expect(JSON.parse(revision.changed_agent_ids)).toEqual(["agent-1"]);
      expect(outcome.version).toBe(`wal-2-${revision.access_config_digest}`);

      // The durable policyRev receipt is runtime-acknowledged exactly once.
      const row = operationRow(fixture, outcome.operationId)!;
      expect(row).toMatchObject({ actor: "test-owner", status: "committed", policy_rev: 2, persisted: 1, runtime_ack: 1 });
      expect(JSON.parse(row.receipt!)).toEqual({ operationId: outcome.operationId, policyRev: 2, persisted: true, runtimeAck: true });
      expect(fixture.sql.db.prepare(`SELECT status, COUNT(*) AS n FROM config_change_log
        WHERE operation_id = ? GROUP BY status ORDER BY status`).all(outcome.operationId)).toEqual([
        { status: "committed", n: 1 }, { status: "runtime_activated", n: 1 }
      ]);

      // Order: SQLite commit → KTX/ACL preparation FROM THE COMMITTED SNAPSHOT → activation.
      expect(fixture.events).toEqual(["prepare", "activate"]);
      expect(fixture.prepared).toHaveLength(1);
      expect(fixture.prepared[0]!.policyRev).toBe(2);
      expect(fixture.prepared[0]!.version).toBe(outcome.version);
      expect(fixture.prepared[0]!.raw).toContain("Renamed description");
      expect(parseAccessConfigText(fixture.prepared[0]!.raw).roles?.analyst?.allow).toEqual(ANALYST_ROLE.allow);
      expect(fixture.activatePolicy).toHaveBeenCalledTimes(1);
      expect(fixture.activatePolicy.mock.calls[0]?.[0]).toMatchObject({
        operationId: outcome.operationId, baseRev: 1, newRev: 2,
        changedRoleIds: ["analyst"], changedAgentIds: ["agent-1"]
      });

      // No YAML carrier is fabricated in this profile.
      await expect(import("node:fs/promises").then(({ lstat }) =>
        lstat(join(fixture.root, "webui", "config", "access.yaml")).then(() => true, () => false))).resolves.toBe(false);

      // The read path in this mode serves the newly committed state.
      const next = await fixture.snapshot();
      expect(next.version).toBe(outcome.version);
      expect(next.config.roles?.analyst?.description).toBe("Renamed description");
    } finally {
      await fixture.close();
    }
  });

  it("refuses a stale version CAS, a disabled or missing role and a row-policy role without claiming", async () => {
    const fixture = await createFixture();
    try {
      expect(await fixture.run({ roleId: "analyst", description: "x", expectedVersion: "wal-0-stale" }))
        .toEqual({ kind: "version_conflict" });
      const snapshot = await fixture.snapshot();
      expect(await fixture.run({ roleId: "ghost", description: "x", expectedVersion: snapshot.version }))
        .toEqual({ kind: "role_changed" });
      expect(await fixture.run({ roleId: "disabled_role", description: "x", expectedVersion: snapshot.version }))
        .toEqual({ kind: "role_changed" });
      expect(await fixture.run({ roleId: "row_guarded", description: "x", expectedVersion: snapshot.version }))
        .toEqual({ kind: "slice_refused", reason: "row_policy" });
      expect(fixture.sql.db.prepare(`SELECT COUNT(*) AS n FROM idempotency_keys
        WHERE operation_id NOT LIKE 'migration-import-%'`).pluck().get()).toBe(0);
      expect(fixture.activatePolicy).not.toHaveBeenCalled();
      expect(fixture.prepared).toEqual([]);
    } finally {
      await fixture.close();
    }
  });

  it("reports committed-but-unconfirmed when preparation fails and never claims runtimeAck or activates", async () => {
    const fixture = await createFixture();
    try {
      fixture.setFailPrepare(true);
      const snapshot = await fixture.snapshot();
      const outcome = await fixture.run({
        roleId: "analyst", description: "Persisted but unconfirmed", expectedVersion: snapshot.version
      });
      expect(outcome).toMatchObject({ kind: "committed", policyRev: 2, runtimeAck: false });
      if (outcome.kind !== "committed") throw new Error("expected committed");
      // The WAL commit itself IS durable (written must not be denied), …
      expect(JSON.parse(rolesRow(fixture)!.spec).description).toBe("Persisted but unconfirmed");
      // … but the receipt must NOT claim runtimeAck and no activation happened.
      expect(operationRow(fixture, outcome.operationId))
        .toMatchObject({ status: "committed", policy_rev: 2, persisted: 1, runtime_ack: 0 });
      expect(runtimeActivatedCount(fixture, outcome.operationId)).toBe(0);
      expect(fixture.events).toEqual(["prepare"]);
      expect(fixture.activatePolicy).not.toHaveBeenCalled();
    } finally {
      await fixture.close();
    }
  });

  it("reports committed-but-unconfirmed when the activation ack fails", async () => {
    const fixture = await createFixture();
    try {
      fixture.setFailActivation(true);
      const snapshot = await fixture.snapshot();
      const outcome = await fixture.run({
        roleId: "analyst", description: "Activation unacknowledged", expectedVersion: snapshot.version
      });
      expect(outcome).toMatchObject({ kind: "committed", policyRev: 2, runtimeAck: false });
      if (outcome.kind !== "committed") throw new Error("expected committed");
      expect(operationRow(fixture, outcome.operationId)).toMatchObject({ status: "committed", runtime_ack: 0 });
      expect(runtimeActivatedCount(fixture, outcome.operationId)).toBe(0);
      expect(fixture.events).toEqual(["prepare", "activate"]);
    } finally {
      await fixture.close();
    }
  });

  it("replays the exact same claimed operation and conflicts on a digest mismatch", async () => {
    const fixture = await createFixture();
    try {
      const snapshot = await fixture.snapshot();
      const operationId = "11111111-2222-4333-8444-555555555555";
      const first = await fixture.run({ operationId, roleId: "analyst", description: "once", expectedVersion: snapshot.version });
      expect(first).toMatchObject({ kind: "committed", operationId, policyRev: 2, runtimeAck: true });

      // Same operationId + same request digest + same actor → exact replay.
      const replay = await fixture.run({ operationId, roleId: "analyst", description: "once", expectedVersion: snapshot.version });
      expect(replay).toMatchObject({ kind: "replayed", operationId, policyRev: 2 });
      if (replay.kind === "replayed") {
        expect(replay.receipt).toMatchObject({ operationId, policyRev: 2, persisted: true, runtimeAck: true });
      }

      // Same operationId but a DIFFERENT description → generic conflict, no second commit.
      const conflict = await fixture.run({ operationId, roleId: "analyst", description: "twice", expectedVersion: snapshot.version });
      expect(conflict).toEqual({ kind: "claim_refused", code: "OPERATION_CONFLICT" });
      expect(fixture.sql.db.prepare("SELECT COUNT(*) AS n FROM policy_revisions").pluck().get()).toBe(2);
      expect(JSON.parse(rolesRow(fixture)!.spec).description).toBe("once");
      expect(fixture.activatePolicy).toHaveBeenCalledTimes(1);
    } finally {
      await fixture.close();
    }
  });

  it("fences fresh writes while the current runtime confirmation is unproved, and the exact retry settles the receipt", async () => {
    const fixture = await createFixture();
    try {
      fixture.setFailActivation(true);
      const snapshot = await fixture.snapshot();
      const operationId = "22222222-3333-4333-8444-666666666666";
      const first = await fixture.run({ operationId, roleId: "analyst", description: "pending runtime", expectedVersion: snapshot.version });
      expect(first).toMatchObject({ kind: "committed", operationId, policyRev: 2, runtimeAck: false });
      if (first.kind !== "committed") throw new Error("expected committed");

      // The pending CURRENT revision fences every FRESH later write…
      expect(await fixture.run({ roleId: "analyst", description: "fresh write", expectedVersion: first.version }))
        .toEqual({ kind: "runtime_confirmation_pending" });
      // …without touching the candidate or planting a claim row…
      expect(fixture.sql.db.prepare(`SELECT COUNT(*) AS n FROM idempotency_keys
        WHERE operation_id NOT LIKE 'migration-import-%' AND status = 'claimed'`).pluck().get()).toBe(0);
      expect(JSON.parse(rolesRow(fixture)!.spec).description).toBe("pending runtime");
      // …and the previously committed lawful read snapshot keeps serving.
      expect((await fixture.snapshot()).version).toBe(first.version);

      // The exact retry (same actor + same original request digest) reports
      // the durable receipt BEFORE any role/version-dependent check; without
      // an exact current/activation proof it must NOT advance.
      const stillPending = await fixture.run({ operationId, roleId: "analyst", description: "pending runtime", expectedVersion: snapshot.version });
      expect(stillPending).toMatchObject({
        kind: "replayed", operationId, policyRev: 2, receipt: { persisted: true, runtimeAck: false }
      });
      expect(runtimeActivatedCount(fixture, operationId)).toBe(0);

      // Once the exact activation proof exists, the SAME retry advances the
      // receipt — and only then unblocks the fresh write.
      fixture.setFailActivation(false);
      const settled = await fixture.run({ operationId, roleId: "analyst", description: "pending runtime", expectedVersion: snapshot.version });
      expect(settled).toMatchObject({
        kind: "replayed", operationId, policyRev: 2, receipt: { persisted: true, runtimeAck: true }
      });
      expect(runtimeActivatedCount(fixture, operationId)).toBe(1);
      expect(operationRow(fixture, operationId)).toMatchObject({ status: "committed", policy_rev: 2, runtime_ack: 1 });

      const fresh = await fixture.run({ roleId: "analyst", description: "fresh write", expectedVersion: first.version });
      expect(fresh).toMatchObject({ kind: "committed", policyRev: 3, runtimeAck: true });
      expect(JSON.parse(rolesRow(fixture)!.spec).description).toBe("fresh write");
    } finally {
      await fixture.close();
    }
  });

  it("settles the pending current receipt through the port-owned bounded background reconcile", async () => {
    const fixture = await createFixture({ reconcileTiming: { pollMs: 10, budgetMs: 2_000 } });
    try {
      fixture.setFailActivation(true);
      const snapshot = await fixture.snapshot();
      const outcome = await fixture.run({ roleId: "analyst", description: "deferred prove", expectedVersion: snapshot.version });
      expect(outcome).toMatchObject({ kind: "committed", policyRev: 2, runtimeAck: false });
      if (outcome.kind !== "committed") throw new Error("expected committed");
      // While the confirmation is unproved a fresh write stays fenced.
      expect(await fixture.run({ roleId: "analyst", description: "blocked", expectedVersion: outcome.version }))
        .toEqual({ kind: "runtime_confirmation_pending" });
      // When the data plane catches up, the bounded background reconcile
      // advances the durable receipt without any retry.
      fixture.setFailActivation(false);
      await vi.waitFor(() => {
        expect(operationRow(fixture, outcome.operationId)).toMatchObject({ runtime_ack: 1 });
      }, { timeout: 1_500, interval: 10 });
      expect(runtimeActivatedCount(fixture, outcome.operationId)).toBe(1);
      expect(await fixture.run({ roleId: "analyst", description: "after settle", expectedVersion: outcome.version }))
        .toMatchObject({ kind: "committed", policyRev: 3 });
    } finally {
      await fixture.close();
    }
  });
});
