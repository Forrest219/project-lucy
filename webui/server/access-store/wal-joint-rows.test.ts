import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hasEffectiveControlPlaneWriteGrant } from "../ops/ops-grants.js";
import { prepareWalJointRows, type WalJointRowsInput, type WalJointRowsOutcome } from "./wal-joint-rows.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import { commitPreparedWalRevision, type WalCommitBaseline } from "./wal-revision-commit.js";
import { recordWalRuntimeAck } from "./wal-runtime-receipts.js";
import type { WalConnection } from "./wal-schema.js";

type Context = { root: string; writer: WalConnection; reader: WalConnection };

async function withAuthority(run: (ctx: Context) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "lucy-wal-joint-rows-"));
  const writer = await openPrivateAccessWriter(root);
  const reader = await openPrivateAccessReader(root);
  try {
    seed(writer);
    await run({ root, writer, reader });
  } finally {
    reader.close();
    writer.close();
    await rm(root, { recursive: true, force: true });
  }
}

const T0 = "2026-01-01T00:00:00.000Z";
const DEPS = { catalogRev: 0, sourceMapVersion: "sources-v1", enabledTablesDigest: "tables-v1", rowPolicyTemplateRev: 0 };
const WRITE_SPEC = {
  description: "config ops",
  allow: { ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["demo"] }] }
};
/** The SECOND named SC write tool — W-A must apply to it exactly like `lucy_ops_connection_tables`. */
const SOURCE_IMPORT_SPEC = {
  description: "import semantics",
  allow: { ops: [{ tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"], connections: ["demo"] }] }
};
/** A declared connection the project no longer lists: dormant scopes still count as W-A (fail-closed). */
const DORMANT_SCOPE_SPEC = {
  description: "dormant scope",
  allow: { ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["ghost-404"] }] }
};
/** `read_only` on the second named tool denies write — never W-A. */
const READONLY_IMPORT_SPEC = {
  description: "read only import",
  allow: { ops: [{ tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"], connections: ["demo"], instance_scope: "read_only" }] }
};
/** A WRITE tool in the registry but NOT one of the two declared W-A tools. */
const CONCEPT_WRITE_SPEC = {
  description: "concept authority",
  allow: { ops: [{ tools: ["lucy_ops_concept_set_canonical"], asset_kinds: ["governance"] }] }
};

const HASH_B1 = `sha256:${"1".repeat(64)}`;
const HASH_B2 = `sha256:${"2".repeat(64)}`;
const HASH_C1 = `sha256:${"3".repeat(64)}`;
const HASH_C2 = `sha256:${"4".repeat(64)}`;
const HASH_D1 = `sha256:${"5".repeat(64)}`;
const HASH_E1 = `sha256:${"6".repeat(64)}`;
const HASH_E2 = `sha256:${"7".repeat(64)}`;
const HASH_E3 = `sha256:${"8".repeat(64)}`;

const WRITER_SPEC = JSON.stringify({
  allow: { ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["demo"] }] }
});

describe("§5.2.1 effective control-plane write predicate", () => {
  it.each([
    ["lucy_ops_concept_scan", true],
    ["lucy_ops_concept_set_canonical", true],
    ["lucy_ops_concept_reject", true],
    ["lucy_ops_concept_list", false],
    ["lucy_ops_concept_show", false],
    ["lucy_ops_concept_summary", false]
  ] as const)("classifies %s without a connection scope", (tool, expected) => {
    expect(hasEffectiveControlPlaneWriteGrant({
      roles: { concept: { allow: { ops: [{ tools: [tool], asset_kinds: ["governance"] }] } } }
    }, ["concept"], [])).toBe(expected);
  });

  it("does not count read_only, cross-grant stitching or unbound concept writes", () => {
    const write = { tools: ["lucy_ops_concept_set_canonical"], asset_kinds: ["governance"] };
    expect(hasEffectiveControlPlaneWriteGrant({ roles: {
      concept: { allow: { ops: [{ ...write, instance_scope: "read_only" }] } }
    } }, ["concept"], null)).toBe(false);
    expect(hasEffectiveControlPlaneWriteGrant({ roles: {
      tool: { allow: { ops: [{ ...write, asset_kinds: [] }] } },
      kind: { allow: { ops: [{ tools: ["lucy_ops_concept_list"], asset_kinds: ["governance"] }] } }
    } }, ["tool", "kind"], null)).toBe(false);
    expect(hasEffectiveControlPlaneWriteGrant({ roles: {
      concept: { allow: { ops: [write] } }
    } }, ["reader"], null)).toBe(false);
  });
});

function seed(writer: WalConnection) {
  writer.db.exec(`
    UPDATE migration_state SET status = 'completed';
    INSERT INTO roles (role_id, enabled, object_version, spec, updated_commit_rev, created_at, updated_at) VALUES
      ('shared', 1, 1, '{}', 1, '${T0}', '${T0}'),
      ('reader', 1, 1, '{}', 1, '${T0}', '${T0}'),
      ('writer', 1, 1, '${WRITER_SPEC}', 1, '${T0}', '${T0}');
    INSERT INTO agents (agent_id, enabled, object_version, bindings, updated_commit_rev, created_at, updated_at) VALUES
      ('alice', 1, 1, '{"name":"Alice","role":"shared","ordinal":0}', 1, '${T0}', '${T0}'),
      ('bob', 1, 1, '{"name":"Bob","roles":["shared"],"ordinal":1}', 1, '${T0}', '${T0}'),
      ('carol', 1, 1, '{"name":"Carol","role":"writer","ordinal":2}', 1, '${T0}', '${T0}'),
      ('dave', 1, 1, '{"name":"Dave","roles":["reader"],"ordinal":3}', 1, '${T0}', '${T0}'),
      ('erin', 1, 1, '{"name":"Erin","roles":["svc"],"ordinal":4}', 1, '${T0}', '${T0}'),
      ('erin2', 1, 1, '{"name":"Erin2","roles":["svc2"],"ordinal":5}', 1, '${T0}', '${T0}'),
      ('erin3', 1, 1, '{"name":"Erin3","roles":["svc3"],"ordinal":6}', 1, '${T0}', '${T0}');
    INSERT INTO tokens (token_hash, agent_id, issued_at, expires_at, issued_rev, metadata) VALUES
      ('${HASH_B1}', 'bob', '${T0}', '2027-01-01T00:00:00.000Z', 1, '{"label":"bob-live","ordinal":0}'),
      ('${HASH_B2}', 'bob', '${T0}', '2020-01-01T00:00:00.000Z', 1, '{"label":"bob-expired","ordinal":1}'),
      ('${HASH_C1}', 'carol', '${T0}', '2027-01-01T00:00:00.000Z', 1, '{"label":"carol-key","ordinal":0}'),
      ('${HASH_E1}', 'erin', '${T0}', '2027-01-01T00:00:00.000Z', 1, '{"label":"erin-key","ordinal":0}'),
      ('${HASH_E2}', 'erin2', '${T0}', '2027-01-01T00:00:00.000Z', 1, '{"label":"erin2-key","ordinal":0}'),
      ('${HASH_E3}', 'erin3', '${T0}', '2027-01-01T00:00:00.000Z', 1, '{"label":"erin3-key","ordinal":0}');
  `);
}

function baseline(writer: WalConnection): WalCommitBaseline {
  return writer.db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
    catalog_rev AS catalogRev, row_policy_template_rev AS templateRev FROM authority_metadata WHERE singleton = 1`)
    .get() as WalCommitBaseline;
}

function claim(writer: WalConnection, operationId: string, actor = "owner-admin") {
  writer.db.prepare(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
    VALUES (?, ?, ?, 'claimed', ?, ?)`).run(operationId, actor, `request-${operationId}`, T0, T0);
}

function intent(
  writer: WalConnection,
  operationId: string,
  actorIsOwner: boolean,
  overrides: Partial<WalJointRowsInput>
): WalJointRowsInput {
  return {
    operationId,
    actor: actorIsOwner ? "owner-admin" : "ops-admin",
    actorIsOwner,
    requestDigest: `request-${operationId}`,
    accessConfigDigest: "sealed-resulting-document-digest",
    expected: baseline(writer),
    deps: DEPS,
    ...overrides
  };
}

const grantSharedOps = (writer: WalConnection, operationId: string, actorIsOwner = true) =>
  prepareWalJointRows(writer, intent(writer, operationId, actorIsOwner, {
    roles: [{ op: "upsert", roleId: "shared", expectVersion: 1, enabled: true, spec: WRITE_SPEC }]
  }));

function revokeInput(hash: string, agentId: string, issuedAt: string, expiresAt: string | null): NonNullable<WalJointRowsInput["tokens"]>[number] {
  return { op: "revoke", tokenHash: hash, expect: { agentId, issuedAt, expiresAt }, reason: "first_write_grant" };
}

function committed(writer: WalConnection, operationId: string, outcome: WalJointRowsOutcome, actor?: string) {
  if (outcome.status !== "prepared") throw new Error(`expected a prepared plan, got ${outcome.status}`);
  claim(writer, operationId, actor);
  const result = commitPreparedWalRevision(writer.db, outcome.change);
  if (result.status === "committed") {
    expect(recordWalRuntimeAck(writer.db, {
      operationId, activePolicyRev: result.notice.newRev
    })).toMatchObject({ operationId, runtimeAck: true });
  }
  return result;
}

describe("cross-object prepared rows (REQ-0161 §5.2)", () => {
  it("blocks a first write grant until EVERY historical token of EVERY bound agent is durably revoked", async () => {
    await withAuthority(async ({ writer, reader }) => {
      // bob shares `shared` with alice and carries one LIVE plus one EXPIRED token.
      const refused = grantSharedOps(writer, "G1");
      expect(refused).toMatchObject({ status: "refused", reason: "joint_commit_rejected" });
      expect(writer.db.prepare("SELECT spec FROM roles WHERE role_id = 'shared'").pluck().get()).toBe("{}");
      expect(writer.db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(0);

      // A non-WA revocation is ordinary work; the expired token still blocks the grant.
      const revokeOne = prepareWalJointRows(writer, intent(writer, "R1", false, {
        tokens: [revokeInput(HASH_B1, "bob", T0, "2027-01-01T00:00:00.000Z")]
      }));
      expect(committed(writer, "R1", revokeOne, "ops-admin")).toMatchObject({ status: "committed", notice: { baseRev: 0, newRev: 1, changedAgentIds: ["bob"] } });
      expect(writer.db.prepare("SELECT reason FROM revoked_tokens WHERE token_hash = ?").pluck().get(HASH_B1)).toBe("first_write_grant");
      expect(grantSharedOps(writer, "G2")).toMatchObject({ status: "refused", reason: "joint_commit_rejected" });

      const revokeTwo = prepareWalJointRows(writer, intent(writer, "R2", false, {
        tokens: [revokeInput(HASH_B2, "bob", T0, "2020-01-01T00:00:00.000Z")]
      }));
      expect(committed(writer, "R2", revokeTwo, "ops-admin")).toMatchObject({ status: "committed", notice: { newRev: 2 } });

      const prepared = grantSharedOps(writer, "G3");
      expect(prepared).toMatchObject({
        status: "prepared",
        affectedAgentIds: ["alice", "bob"],
        writeGrantAgentIds: ["alice", "bob"]
      });
      const outcome = committed(writer, "G3", prepared);
      expect(outcome).toMatchObject({ status: "committed", persisted: true, runtimeAck: false });
      if (outcome.status !== "committed") throw new Error("unreachable");
      expect(outcome.notice).toMatchObject({ baseRev: 2, newRev: 3, changedRoleIds: ["shared"], changedAgentIds: ["alice", "bob"] });
      expect(outcome.transactionMs).toBeGreaterThanOrEqual(0);

      const role = reader.db.prepare("SELECT spec, object_version, updated_commit_rev FROM roles WHERE role_id = 'shared'")
        .get() as { spec: string; object_version: number; updated_commit_rev: number };
      expect(role.object_version).toBe(2);
      expect(role.updated_commit_rev).toBe(3);
      expect(JSON.parse(role.spec)).toEqual(WRITE_SPEC);
      expect(reader.db.prepare("SELECT token_hash FROM revoked_tokens ORDER BY token_hash").pluck().all())
        .toEqual([HASH_B1, HASH_B2].sort());
    });
  });

  it("enforces arrival order both ways: a live ordinary token fences the grant, a committed grant fences non-owner credentials", async () => {
    await withAuthority(async ({ writer }) => {
      // Ordinary token committed first for the not-yet-authorized dave.
      const issue = prepareWalJointRows(writer, intent(writer, "T1", false, {
        tokens: [{ op: "issue", tokenHash: HASH_D1, agentId: "dave", issuedAt: T0, expiresAt: null, metadata: { label: "dave-key", ordinal: 0 } }]
      }));
      expect(committed(writer, "T1", issue, "ops-admin")).toMatchObject({ status: "committed", notice: { newRev: 1 } });
      // The later first-grant must fail until that token is durably revoked.
      expect(prepareWalJointRows(writer, intent(writer, "G1", true, {
        roles: [{ op: "upsert", roleId: "reader", expectVersion: 1, enabled: true, spec: WRITE_SPEC }]
      }))).toMatchObject({ status: "refused", reason: "joint_commit_rejected" });

      // W-A first, then only authenticated owner-qualified issuance/renewal/revocation.
      expect(prepareWalJointRows(writer, intent(writer, "T2", false, {
        tokens: [{ op: "issue", tokenHash: HASH_C2, agentId: "carol", issuedAt: T0, expiresAt: null }]
      }))).toMatchObject({ status: "refused", reason: "forbidden" });
      const ownerIssue = prepareWalJointRows(writer, intent(writer, "T3", true, {
        tokens: [{ op: "issue", tokenHash: HASH_C2, agentId: "carol", issuedAt: T0, expiresAt: null, metadata: { label: "carol-2", ordinal: 1 } }]
      }));
      expect(committed(writer, "T3", ownerIssue)).toMatchObject({ status: "committed", notice: { changedAgentIds: ["carol"] } });

      expect(prepareWalJointRows(writer, intent(writer, "T4", false, {
        tokens: [{ op: "renew", tokenHash: HASH_C1, expect: { agentId: "carol", issuedAt: T0, expiresAt: "2027-01-01T00:00:00.000Z" }, expiresAt: "2028-06-01T00:00:00.000Z" }]
      }))).toMatchObject({ status: "refused", reason: "forbidden" });
      const ownerRenew = prepareWalJointRows(writer, intent(writer, "T5", true, {
        tokens: [{
          op: "renew", tokenHash: HASH_C1,
          expect: { agentId: "carol", issuedAt: T0, expiresAt: "2027-01-01T00:00:00.000Z" },
          expiresAt: "2028-06-01T00:00:00.000Z", metadata: { label: "carol-renewed", ordinal: 0 }
        }]
      }));
      expect(committed(writer, "T5", ownerRenew)).toMatchObject({ status: "committed", notice: { newRev: 3 } });
      const renewed = writer.db.prepare("SELECT issued_at, expires_at, issued_rev, metadata FROM tokens WHERE token_hash = ?")
        .get(HASH_C1) as { issued_at: string; expires_at: string; issued_rev: number; metadata: string };
      expect(renewed).toEqual({
        issued_at: T0, expires_at: "2028-06-01T00:00:00.000Z", issued_rev: 3, metadata: '{"label":"carol-renewed","ordinal":0}'
      });

      const ownerRevoke = prepareWalJointRows(writer, intent(writer, "T6", true, {
        tokens: [{ op: "revoke", tokenHash: HASH_C1, expect: { agentId: "carol", issuedAt: T0, expiresAt: "2028-06-01T00:00:00.000Z" }, reason: "owner_revoke" }]
      }));
      expect(committed(writer, "T6", ownerRevoke)).toMatchObject({ status: "committed" });
      expect(writer.db.prepare("SELECT reason FROM revoked_tokens WHERE token_hash = ?").pluck().get(HASH_C1)).toBe("owner_revoke");

      // A removed write scope is a plain narrowing; a later RE-grant must again require every
      // credential issued meanwhile (HASH_C2 remains live) to be durably revoked first.
      const narrow = prepareWalJointRows(writer, intent(writer, "G2", true, {
        roles: [{ op: "upsert", roleId: "writer", expectVersion: 1, enabled: true, spec: { description: "narrowed" } }]
      }));
      expect(committed(writer, "G2", narrow)).toMatchObject({ status: "committed" });
      expect(prepareWalJointRows(writer, intent(writer, "G3", true, {
        roles: [{ op: "upsert", roleId: "writer", expectVersion: 2, enabled: true, spec: WRITE_SPEC }]
      }))).toMatchObject({ status: "refused", reason: "joint_commit_rejected" });
    });
  });

  it("rejects stale object previews and proves the in-transaction durable compare", async () => {
    await withAuthority(async ({ writer }) => {
      expect(prepareWalJointRows(writer, intent(writer, "V1", true, {
        roles: [{ op: "upsert", roleId: "shared", expectVersion: 99, enabled: true, spec: {} }]
      }))).toMatchObject({ status: "refused", reason: "object_version_changed" });
      expect(prepareWalJointRows(writer, intent(writer, "V2", true, {
        agents: [{ op: "upsert", agentId: "alice", expectVersion: null, enabled: true, bindings: { name: "Alice", role: "shared" } }]
      }))).toMatchObject({ status: "refused", reason: "object_version_changed" });
      expect(prepareWalJointRows(writer, intent(writer, "V3", false, {
        tokens: [{ op: "renew", tokenHash: HASH_B1, expect: { agentId: "bob", issuedAt: "2026-06-01T00:00:00.000Z", expiresAt: null }, expiresAt: null }]
      }))).toMatchObject({ status: "refused", reason: "object_version_changed" });
      expect(prepareWalJointRows(writer, intent(writer, "V4", false, {
        tokens: [{ op: "revoke", tokenHash: HASH_C1, expect: { agentId: "carol", issuedAt: T0, expiresAt: "2027-01-01T00:00:00.000Z" } }],
        expected: { policyRev: 7, accessCommitRev: 7, catalogRev: 0, templateRev: 0 }
      }))).toMatchObject({ status: "refused", reason: "dependencies_changed" });

      // In-transaction durable compare: mutate raw rows after preparation (out-of-band drift proof).
      const rolePlan = prepareWalJointRows(writer, intent(writer, "V5", true, {
        roles: [{ op: "upsert", roleId: "shared", expectVersion: 1, enabled: true, spec: { description: "moved" } }]
      }));
      if (rolePlan.status !== "prepared") throw new Error("unreachable");
      writer.db.exec("UPDATE roles SET spec = '{\"tampered\":true}' WHERE role_id = 'shared'");
      expect(rolePlan.change.checkRows(writer.db)).toBe("OBJECT_VERSION_CHANGED");
      writer.db.exec("UPDATE roles SET spec = '{}' WHERE role_id = 'shared'");

      const agentPlan = prepareWalJointRows(writer, intent(writer, "V6", false, {
        agents: [{ op: "upsert", agentId: "alice", expectVersion: 1, enabled: true, bindings: { name: "Alice", role: "shared", note: "n" } }]
      }));
      if (agentPlan.status !== "prepared") throw new Error("unreachable");
      writer.db.exec("UPDATE agents SET object_version = 2 WHERE agent_id = 'alice'");
      expect(agentPlan.change.checkRows(writer.db)).toBe("OBJECT_VERSION_CHANGED");
      writer.db.exec("UPDATE agents SET object_version = 1 WHERE agent_id = 'alice'");

      // The sealed first-grant invariant re-reads CURRENT durable token rows inside the commit.
      writer.db.exec(`DELETE FROM tokens WHERE token_hash = '${HASH_E1}';
        INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES ('${HASH_E1}', '${T0}', 'setup');`);
      const grantPlan = prepareWalJointRows(writer, intent(writer, "V7", true, {
        roles: [{ op: "upsert", roleId: "svc", expectVersion: null, enabled: true, spec: WRITE_SPEC }]
      }));
      if (grantPlan.status !== "prepared") throw new Error("unreachable");
      expect(grantPlan.writeGrantAgentIds).toEqual(["erin"]);
      writer.db.prepare("INSERT INTO tokens (token_hash, agent_id, issued_at, expires_at, issued_rev, metadata) VALUES (?, 'erin', ?, NULL, 1, '{}')")
        .run(`sha256:${"9".repeat(64)}`, T0);
      expect(grantPlan.change.checkRows(writer.db)).toBe("JOINT_COMMIT_REJECTED");
      writer.db.prepare("DELETE FROM tokens WHERE agent_id = 'erin'").run();

      expect(writer.db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(0);
    });
  });

  it("seals joint row dependencies to the prepared baseline: no unverified catalog or template generation advance", async () => {
    await withAuthority(async ({ writer }) => {
      const current = baseline(writer);
      expect(prepareWalJointRows(writer, intent(writer, "DP1", true, {
        deps: { ...DEPS, catalogRev: current.catalogRev + 1 },
        roles: [{ op: "upsert", roleId: "shared", expectVersion: 1, enabled: true, spec: WRITE_SPEC }]
      }))).toMatchObject({ status: "refused", reason: "dependencies_changed" });
      expect(prepareWalJointRows(writer, intent(writer, "DP2", true, {
        deps: { ...DEPS, rowPolicyTemplateRev: current.templateRev + 1 },
        roles: [{ op: "upsert", roleId: "shared", expectVersion: 1, enabled: true, spec: WRITE_SPEC }]
      }))).toMatchObject({ status: "refused", reason: "dependencies_changed" });
      // No revision, no authority movement and no claim residue from the refusals.
      expect(writer.db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(0);
      expect(writer.db.prepare("SELECT catalog_rev, row_policy_template_rev FROM authority_metadata").get())
        .toEqual({ catalog_rev: current.catalogRev, row_policy_template_rev: current.templateRev });
    });
  });

  it("rolls every prepared row back when the durable audit write fails mid-commit", async () => {
    await withAuthority(async ({ writer, reader }) => {
      const plan = prepareWalJointRows(writer, intent(writer, "A1", false, {
        roles: [{ op: "upsert", roleId: "shared", expectVersion: 1, enabled: true, spec: { description: "v2" } }],
        tokens: [revokeInput(HASH_B1, "bob", T0, "2027-01-01T00:00:00.000Z")]
      }));
      if (plan.status !== "prepared") throw new Error("unreachable");
      claim(writer, "A1", "ops-admin");
      writer.db.exec("CREATE TRIGGER compromised_audit BEFORE INSERT ON config_change_log BEGIN SELECT RAISE(ABORT, 'fixture'); END;");
      expect(commitPreparedWalRevision(writer.db, plan.change)).toEqual({
        status: "not_committed",
        code: "WRITE_TRANSACTION_ROLLED_BACK"
      });

      expect(writer.db.prepare("SELECT spec FROM roles WHERE role_id = 'shared'").pluck().get()).toBe("{}");
      expect(writer.db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(0);
      expect(writer.db.prepare("SELECT policy_rev, access_commit_rev FROM authority_metadata").get()).toEqual({ policy_rev: 0, access_commit_rev: 0 });
      expect(writer.db.prepare("SELECT status FROM idempotency_keys WHERE operation_id = 'A1'").pluck().get()).toBe("claimed");
      expect(writer.db.prepare("SELECT COUNT(*) FROM tokens WHERE token_hash = ?").pluck().get(HASH_B1)).toBe(1);
      expect(writer.db.prepare("SELECT COUNT(*) FROM revoked_tokens").pluck().get()).toBe(0);
      // The second connection only ever saw the last committed state.
      expect(reader.db.prepare("SELECT COUNT(*) FROM tokens").pluck().get()).toBe(6);
      expect(reader.db.prepare("SELECT spec FROM roles WHERE role_id = 'shared'").pluck().get()).toBe("{}");
    });
  });

  it("keeps deletes fully guarded and makes revokes durable with the delete", async () => {
    await withAuthority(async ({ writer, reader }) => {
      expect(prepareWalJointRows(writer, intent(writer, "D1", true, {
        agents: [{ op: "delete", agentId: "bob", expectVersion: 1 }]
      }))).toMatchObject({ status: "refused", reason: "unresolved_reference" });

      const drained = prepareWalJointRows(writer, intent(writer, "D2", true, {
        agents: [{ op: "delete", agentId: "bob", expectVersion: 1 }],
        tokens: [
          revokeInput(HASH_B1, "bob", T0, "2027-01-01T00:00:00.000Z"),
          revokeInput(HASH_B2, "bob", T0, "2020-01-01T00:00:00.000Z")
        ]
      }));
      expect(committed(writer, "D2", drained)).toMatchObject({ status: "committed", notice: { changedAgentIds: ["bob"] } });
      expect(writer.db.prepare("SELECT COUNT(*) FROM agents WHERE agent_id = 'bob'").pluck().get()).toBe(0);
      expect(writer.db.prepare("SELECT COUNT(*) FROM tokens WHERE agent_id = 'bob'").pluck().get()).toBe(0);
      expect(reader.db.prepare("SELECT token_hash FROM revoked_tokens ORDER BY token_hash").pluck().all())
        .toEqual([HASH_B1, HASH_B2].sort());

      expect(prepareWalJointRows(writer, intent(writer, "D3", false, {
        roles: [{ op: "delete", roleId: "shared", expectVersion: 1 }]
      }))).toMatchObject({ status: "refused", reason: "unresolved_reference" });

      const unbindAndDelete = prepareWalJointRows(writer, intent(writer, "D4", false, {
        agents: [{ op: "upsert", agentId: "alice", expectVersion: 1, enabled: true, bindings: { name: "Alice", ordinal: 0 } }],
        roles: [{ op: "delete", roleId: "shared", expectVersion: 1 }]
      }));
      expect(committed(writer, "D4", unbindAndDelete, "ops-admin"))
        .toMatchObject({ status: "committed", notice: { changedRoleIds: ["shared"], changedAgentIds: ["alice"] } });
      expect(writer.db.prepare("SELECT COUNT(*) FROM roles WHERE role_id = 'shared'").pluck().get()).toBe(0);

      expect(prepareWalJointRows(writer, intent(writer, "D5", false, {
        agents: [{ op: "delete", agentId: "dave", expectVersion: 1 }],
        tokens: [{ op: "issue", tokenHash: `sha256:${"a".repeat(64)}`, agentId: "dave", issuedAt: T0, expiresAt: null }]
      }))).toMatchObject({ status: "refused", reason: "unresolved_reference" });

      // Deleting a W-A Agent is owner work: drain its credential in the same change.
      expect(prepareWalJointRows(writer, intent(writer, "D6", false, {
        agents: [{ op: "delete", agentId: "carol", expectVersion: 1 }],
        tokens: [revokeInput(HASH_C1, "carol", T0, "2027-01-01T00:00:00.000Z")]
      }))).toMatchObject({ status: "refused", reason: "forbidden" });
      const drainCarol = prepareWalJointRows(writer, intent(writer, "D7", true, {
        agents: [{ op: "delete", agentId: "carol", expectVersion: 1 }],
        tokens: [revokeInput(HASH_C1, "carol", T0, "2027-01-01T00:00:00.000Z")]
      }));
      expect(committed(writer, "D7", drainCarol)).toMatchObject({ status: "committed" });
      expect(writer.db.prepare("SELECT COUNT(*) FROM agents WHERE agent_id = 'carol'").pluck().get()).toBe(0);
      expect(writer.db.prepare("SELECT COUNT(*) FROM tokens WHERE token_hash = ?").pluck().get(HASH_C1)).toBe(0);
      expect(writer.db.prepare("SELECT reason FROM revoked_tokens WHERE token_hash = ?").pluck().get(HASH_C1)).toBe("first_write_grant");
    });
  });

  it("reuses the exact grant rule: no cross-grant stitching, read_only never writes, disabled roles grant nothing", async () => {
    await withAuthority(async ({ writer }) => {
      // Splitting tool and asset-kinds across two grants must NOT fabricate write authorization.
      // The role WRITE itself carries allow.ops and is owner work even without W-A.
      expect(prepareWalJointRows(writer, intent(writer, "S1a", false, {
        roles: [{
          op: "upsert", roleId: "svc", expectVersion: null, enabled: true,
          spec: {
            allow: {
              ops: [
                { tools: ["lucy_ops_connection_tables"], asset_kinds: [] },
                { tools: ["lucy_ops_concept_list"], asset_kinds: ["governance"] }
              ]
            }
          }
        }]
      }))).toMatchObject({ status: "refused", reason: "forbidden" });
      const stitched = prepareWalJointRows(writer, intent(writer, "S1", true, {
        roles: [{
          op: "upsert", roleId: "svc", expectVersion: null, enabled: true,
          spec: {
            allow: {
              ops: [
                { tools: ["lucy_ops_connection_tables"], asset_kinds: [] },
                { tools: ["lucy_ops_concept_list"], asset_kinds: ["governance"] }
              ]
            }
          }
        }]
      }));
      if (stitched.status !== "prepared") throw new Error("unreachable");
      expect(stitched.writeGrantAgentIds).toEqual([]);
      expect(committed(writer, "S1", stitched)).toMatchObject({ status: "committed" });
      expect(writer.db.prepare("SELECT COUNT(*) FROM revoked_tokens").pluck().get()).toBe(0);
      // …and erin's ordinary Token path is not owner-gated by the stitched grants.
      const erinIssue = prepareWalJointRows(writer, intent(writer, "S1b", false, {
        tokens: [{ op: "issue", tokenHash: `sha256:${"b".repeat(64)}`, agentId: "erin", issuedAt: T0, expiresAt: null }]
      }));
      expect(committed(writer, "S1b", erinIssue, "ops-admin")).toMatchObject({ status: "committed" });

      const readOnly = prepareWalJointRows(writer, intent(writer, "S2", true, {
        roles: [{
          op: "upsert", roleId: "svc2", expectVersion: null, enabled: true,
          spec: { allow: { ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["demo"], instance_scope: "read_only" }] } }
        }]
      }));
      expect(committed(writer, "S2", readOnly)).toMatchObject({ status: "committed" });
      // read_only never yields W-A: an operator still revokes erin2's ordinary credential.
      const erin2Revoke = prepareWalJointRows(writer, intent(writer, "S2b", false, {
        tokens: [revokeInput(HASH_E2, "erin2", T0, "2027-01-01T00:00:00.000Z")]
      }));
      expect(committed(writer, "S2b", erin2Revoke, "ops-admin")).toMatchObject({ status: "committed" });

      // The identical grant without read_only IS write authorization (erin3's live token blocks it).
      expect(prepareWalJointRows(writer, intent(writer, "S3", true, {
        roles: [{ op: "upsert", roleId: "svc3", expectVersion: null, enabled: true, spec: WRITE_SPEC }]
      }))).toMatchObject({ status: "refused", reason: "joint_commit_rejected" });

      // A disabled role carries no usable authorization at all. Writing it is still owner work
      // (it carries allow.ops), but afterwards erin3's ordinary Token path stays open to operators.
      expect(prepareWalJointRows(writer, intent(writer, "S4a", false, {
        roles: [{ op: "upsert", roleId: "svc3", expectVersion: null, enabled: false, spec: WRITE_SPEC }]
      }))).toMatchObject({ status: "refused", reason: "forbidden" });
      const disabled = prepareWalJointRows(writer, intent(writer, "S4", true, {
        roles: [{ op: "upsert", roleId: "svc3", expectVersion: null, enabled: false, spec: WRITE_SPEC }]
      }));
      if (disabled.status !== "prepared") throw new Error("unreachable");
      expect(disabled.writeGrantAgentIds).toEqual([]);
      expect(committed(writer, "S4", disabled)).toMatchObject({ status: "committed" });
      const erin3Issue = prepareWalJointRows(writer, intent(writer, "S4b", false, {
        tokens: [{ op: "issue", tokenHash: `sha256:${"c".repeat(64)}`, agentId: "erin3", issuedAt: T0, expiresAt: null }]
      }));
      expect(committed(writer, "S4b", erin3Issue, "ops-admin")).toMatchObject({ status: "committed" });

      // Any write-carrying role write remains owner-only through this port.
      expect(prepareWalJointRows(writer, intent(writer, "S5", false, {
        roles: [{ op: "upsert", roleId: "writer", expectVersion: 1, enabled: true, spec: WRITE_SPEC }]
      }))).toMatchObject({ status: "refused", reason: "forbidden" });
    });
  });

  it("applies the SAME declared W-A predicate as legacy: both named SC tools, dormant scopes, read_only denial", async () => {
    await withAuthority(async ({ writer }) => {
      // `lucy_ops_source_import` is W-A exactly like `lucy_ops_connection_tables`:
      // erin's live token fences the first grant of the second named tool as well.
      expect(prepareWalJointRows(writer, intent(writer, "W1", true, {
        roles: [{ op: "upsert", roleId: "svc", expectVersion: null, enabled: true, spec: SOURCE_IMPORT_SPEC }]
      }))).toMatchObject({ status: "refused", reason: "joint_commit_rejected" });

      const drainErin = prepareWalJointRows(writer, intent(writer, "W2", false, {
        tokens: [revokeInput(HASH_E1, "erin", T0, "2027-01-01T00:00:00.000Z")]
      }));
      expect(committed(writer, "W2", drainErin, "ops-admin")).toMatchObject({ status: "committed" });

      const grant = prepareWalJointRows(writer, intent(writer, "W3", true, {
        roles: [{ op: "upsert", roleId: "svc", expectVersion: null, enabled: true, spec: SOURCE_IMPORT_SPEC }]
      }));
      expect(grant).toMatchObject({ status: "prepared", writeGrantAgentIds: ["erin"] });
      expect(committed(writer, "W3", grant)).toMatchObject({ status: "committed" });
      // The Token gate is owner-only exactly as for the first named tool.
      expect(prepareWalJointRows(writer, intent(writer, "W4", false, {
        tokens: [{ op: "issue", tokenHash: `sha256:${"a".repeat(64)}`, agentId: "erin", issuedAt: T0, expiresAt: null }]
      }))).toMatchObject({ status: "refused", reason: "forbidden" });

      // Dormant scopes: a DECLARED connection the project no longer lists still counts (fail-closed).
      expect(prepareWalJointRows(writer, intent(writer, "W5", true, {
        roles: [{ op: "upsert", roleId: "svc2", expectVersion: null, enabled: true, spec: DORMANT_SCOPE_SPEC }]
      }))).toMatchObject({ status: "refused", reason: "joint_commit_rejected" });

      // read_only on the second named tool denies write: erin2 keeps its ordinary operator path.
      const readOnly = prepareWalJointRows(writer, intent(writer, "W6", true, {
        roles: [{ op: "upsert", roleId: "svc2", expectVersion: null, enabled: true, spec: READONLY_IMPORT_SPEC }]
      }));
      expect(readOnly).toMatchObject({ status: "prepared", writeGrantAgentIds: [] });
      expect(committed(writer, "W6", readOnly)).toMatchObject({ status: "committed" });
      const erin2Issue = prepareWalJointRows(writer, intent(writer, "W7", false, {
        tokens: [{ op: "issue", tokenHash: `sha256:${"a".repeat(64)}`, agentId: "erin2", issuedAt: T0, expiresAt: null }]
      }));
      expect(committed(writer, "W7", erin2Issue, "ops-admin")).toMatchObject({ status: "committed" });

      // No explicit connections at all = no write authorization (fail-closed absence):
      // the grant itself is owner work but is NOT fenced by erin3's live token.
      const scopeLess = prepareWalJointRows(writer, intent(writer, "W8", true, {
        roles: [{
          op: "upsert", roleId: "svc3", expectVersion: null, enabled: true,
          spec: { allow: { ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"] }] } }
        }]
      }));
      expect(scopeLess).toMatchObject({ status: "prepared", writeGrantAgentIds: [] });
      expect(committed(writer, "W8", scopeLess)).toMatchObject({ status: "committed" });
    });
  });

  it("R2-W3／§5.2.1: concept write is a first control-plane write grant (fences tokens)", async () => {
    await withAuthority(async ({ writer }) => {
      // §5.2.1 group 1: concept write counts — erin's live token fences the grant
      // (non-owner may refuse as forbidden OR joint_commit_rejected; owner proves fence).
      expect(prepareWalJointRows(writer, intent(writer, "C1", false, {
        roles: [{ op: "upsert", roleId: "svc", expectVersion: null, enabled: true, spec: CONCEPT_WRITE_SPEC }]
      })).status).toBe("refused");
      expect(prepareWalJointRows(writer, intent(writer, "C2", true, {
        roles: [{ op: "upsert", roleId: "svc", expectVersion: null, enabled: true, spec: CONCEPT_WRITE_SPEC }]
      }))).toMatchObject({ status: "refused", reason: "joint_commit_rejected" });

      const drain = prepareWalJointRows(writer, intent(writer, "C3", false, {
        tokens: [revokeInput(HASH_E1, "erin", T0, "2027-01-01T00:00:00.000Z")]
      }));
      expect(committed(writer, "C3", drain, "ops-admin")).toMatchObject({ status: "committed" });

      const grant = prepareWalJointRows(writer, intent(writer, "C4", true, {
        roles: [{ op: "upsert", roleId: "svc", expectVersion: null, enabled: true, spec: CONCEPT_WRITE_SPEC }]
      }));
      expect(grant).toMatchObject({ status: "prepared", writeGrantAgentIds: ["erin"] });
      expect(committed(writer, "C4", grant)).toMatchObject({ status: "committed" });

      // After concept write, Token issue needs owner (effective write set non-empty).
      expect(prepareWalJointRows(writer, intent(writer, "C5", false, {
        tokens: [{ op: "issue", tokenHash: HASH_C2, agentId: "erin", issuedAt: T0, expiresAt: null }]
      }))).toMatchObject({ status: "refused", reason: "forbidden" });
      const ownerIssue = prepareWalJointRows(writer, intent(writer, "C6", true, {
        tokens: [{ op: "issue", tokenHash: HASH_C2, agentId: "erin", issuedAt: T0, expiresAt: null }]
      }));
      expect(committed(writer, "C6", ownerIssue)).toMatchObject({ status: "committed" });
    });
  });

  it("R2-W3／§5.2.1 group 2: expansion while already writable does not force mass revoke", async () => {
    await withAuthority(async ({ writer }) => {
      // carol already has Wave-1 write via `writer` role and keeps HASH_C1 live.
      const expanded = {
        description: "wave-a plus concept",
        allow: {
          ops: [
            { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["demo"] },
            { tools: ["lucy_ops_concept_set_canonical"], asset_kinds: ["governance"] }
          ]
        }
      };
      const grant = prepareWalJointRows(writer, intent(writer, "X1", true, {
        roles: [{ op: "upsert", roleId: "writer", expectVersion: 1, enabled: true, spec: expanded }]
      }));
      // Already writable → not a first-grant transition; live token stays.
      expect(grant).toMatchObject({ status: "prepared", writeGrantAgentIds: [] });
      expect(committed(writer, "X1", grant)).toMatchObject({ status: "committed" });
      expect(writer.db.prepare("SELECT COUNT(*) FROM tokens WHERE token_hash = ?").pluck().get(HASH_C1)).toBe(1);
    });
  });

  it.each([WRITE_SPEC, CONCEPT_WRITE_SPEC])("requires a separate confirmed first grant before issuing its Token (%j)", async (spec) => {
    await withAuthority(async ({ writer }) => {
      // dave has no historical Token: an empty pre-state must not allow issuance
      // in the same batch as his first grant, even for the owner.
      expect(prepareWalJointRows(writer, intent(writer, "FIRST-ISSUE", true, {
        roles: [{ op: "upsert", roleId: "reader", expectVersion: 1, enabled: true, spec }],
        tokens: [{ op: "issue", tokenHash: HASH_D1, agentId: "dave", issuedAt: T0, expiresAt: null }]
      }))).toMatchObject({ status: "refused", reason: "joint_commit_rejected" });
      expect(writer.db.prepare("SELECT spec FROM roles WHERE role_id = 'reader'").pluck().get()).toBe("{}");
      expect(writer.db.prepare("SELECT COUNT(*) FROM tokens WHERE agent_id = 'dave'").pluck().get()).toBe(0);
      expect(writer.db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(0);

      // Another Agent's ordinary issuance can share the batch. After the grant
      // has committed and been acknowledged, dave's explicit owner issuance works.
      const grant = prepareWalJointRows(writer, intent(writer, "FIRST", true, {
        roles: [{ op: "upsert", roleId: "reader", expectVersion: 1, enabled: true, spec }],
        tokens: [{ op: "issue", tokenHash: HASH_D1, agentId: "alice", issuedAt: T0, expiresAt: null }]
      }));
      expect(grant).toMatchObject({ status: "prepared", writeGrantAgentIds: ["dave"] });
      expect(committed(writer, "FIRST", grant)).toMatchObject({ status: "committed" });
      const issue = prepareWalJointRows(writer, intent(writer, "AFTER-FIRST", true, {
        tokens: [{ op: "issue", tokenHash: HASH_C2, agentId: "dave", issuedAt: T0, expiresAt: null }]
      }));
      expect(committed(writer, "AFTER-FIRST", issue)).toMatchObject({ status: "committed" });
    });
  });

  it("counts concept write in another bound Role before Wave-1 expansion, then fences a grant after total loss", async () => {
    await withAuthority(async ({ writer }) => {
      const initial = prepareWalJointRows(writer, intent(writer, "REVERSE-SETUP", true, {
        roles: [{ op: "upsert", roleId: "concept", expectVersion: null, enabled: true, spec: CONCEPT_WRITE_SPEC }],
        agents: [{ op: "upsert", agentId: "dave", expectVersion: 1, enabled: true, bindings: { roles: ["reader", "concept"] } }]
      }));
      expect(committed(writer, "REVERSE-SETUP", initial)).toMatchObject({ status: "committed" });
      const issue = prepareWalJointRows(writer, intent(writer, "REVERSE-KEY", true, {
        tokens: [{ op: "issue", tokenHash: HASH_D1, agentId: "dave", issuedAt: T0, expiresAt: null }]
      }));
      expect(committed(writer, "REVERSE-KEY", issue)).toMatchObject({ status: "committed" });
      const expansion = {
        roles: [{ op: "upsert" as const, roleId: "reader", expectVersion: 1, enabled: true, spec: WRITE_SPEC }]
      };
      expect(prepareWalJointRows(writer, intent(writer, "REVERSE-OPS", false, expansion)))
        .toMatchObject({ status: "refused", reason: "forbidden" });
      const grant = prepareWalJointRows(writer, intent(writer, "REVERSE-OWNER", true, expansion));
      expect(grant).toMatchObject({ status: "prepared", writeGrantAgentIds: [] });
      expect(committed(writer, "REVERSE-OWNER", grant)).toMatchObject({ status: "committed" });
      expect(writer.db.prepare("SELECT COUNT(*) FROM tokens WHERE token_hash = ?").pluck().get(HASH_D1)).toBe(1);
      expect(writer.db.prepare("SELECT COUNT(*) FROM revoked_tokens WHERE token_hash = ?").pluck().get(HASH_D1)).toBe(0);

      const loss = prepareWalJointRows(writer, intent(writer, "LOSE-ALL", true, {
        roles: [
          { op: "upsert", roleId: "reader", expectVersion: 2, enabled: true, spec: {} },
          { op: "upsert", roleId: "concept", expectVersion: 1, enabled: true, spec: {} }
        ]
      }));
      expect(committed(writer, "LOSE-ALL", loss)).toMatchObject({ status: "committed" });
      expect(prepareWalJointRows(writer, intent(writer, "REGRANT-CONCEPT", true, {
        roles: [{ op: "upsert", roleId: "concept", expectVersion: 2, enabled: true, spec: CONCEPT_WRITE_SPEC }]
      }))).toMatchObject({ status: "refused", reason: "joint_commit_rejected" });
    });
  });
});
