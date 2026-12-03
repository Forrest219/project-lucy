import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computePolicyDigest } from "../config-digest.js";
import { readWalAccessDocument } from "./wal-document.js";
import { prepareWalJointRows, type WalJointRowsInput, type WalJointRowsOutcome } from "./wal-joint-rows.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import { commitPreparedWalRevision, type WalCommitBaseline } from "./wal-revision-commit.js";
import { recordWalRuntimeAck } from "./wal-runtime-receipts.js";
import type { WalConnection } from "./wal-schema.js";

/**
 * REQ-0171 T09 reviewer correction — the prepared reply carries a PURE projection
 * of the resulting access document, so the writer pipeline digests the proposal and
 * seals `change.accessConfigDigest` on the SAME plan instead of opening a
 * rollback-only probe write transaction. Parity is asserted against REAL committed
 * SQLite state (a second connection in WAL mode), and the pure ordering is
 * cross-checked against SQLite's own COLLATE BINARY / json_extract ORDER BY (the
 * former SQL projection).
 */

type Context = { root: string; writer: WalConnection; reader: WalConnection };

const T0 = "2026-01-01T00:00:00.000Z";
const EXP = "2027-01-01T00:00:00.000Z";
const DEPS = { catalogRev: 0, sourceMapVersion: "sources-v1", enabledTablesDigest: "tables-v1", rowPolicyTemplateRev: 0 };
const HASH_AMY = `sha256:${"a".repeat(64)}`;
const HASH_ZOE_1 = `sha256:${"b".repeat(64)}`;
const HASH_ZOE_2 = `sha256:${"c".repeat(64)}`;
const HASH_NEW = `sha256:${"d".repeat(64)}`;
// BMP `中` (U+4E2D, UTF-8 E4…) sorts before astral `🙂` (U+1F642, UTF-8 F0…); a naive
// UTF-16 code-unit compare would invert them — this pair pins binary-UTF-8 parity.
const ROLE_CJK = "中啊";
const ROLE_EMOJI = "🙂x";

async function withAuthority(templates: boolean, run: (ctx: Context) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "lucy-wal-projection-"));
  const writer = await openPrivateAccessWriter(root);
  const reader = await openPrivateAccessReader(root);
  try {
    seed(writer, templates);
    await run({ root, writer, reader });
  } finally {
    reader.close();
    writer.close();
    await rm(root, { recursive: true, force: true });
  }
}

function seed(writer: WalConnection, templates: boolean) {
  writer.db.exec(`
    UPDATE migration_state SET status = 'completed';
    UPDATE authority_metadata SET access_document_metadata = '{"docrev":7,"product":"lucy-wal-test"}';
    INSERT INTO roles (role_id, enabled, object_version, spec, updated_commit_rev, created_at, updated_at) VALUES
      ('alpha', 1, 1, '{"description":"alpha"}', 1, '${T0}', '${T0}'),
      ('beta', 1, 1, '{}', 1, '${T0}', '${T0}'),
      ('dormant', 0, 1, '{"description":"off"}', 1, '${T0}', '${T0}'),
      ('${ROLE_CJK}', 1, 1, '{}', 1, '${T0}', '${T0}'),
      ('${ROLE_EMOJI}', 1, 1, '{}', 1, '${T0}', '${T0}');
    INSERT INTO agents (agent_id, enabled, object_version, bindings, updated_commit_rev, created_at, updated_at) VALUES
      ('ghost', 0, 1, '{"name":"Ghost","ordinal":0,"role":"beta"}', 1, '${T0}', '${T0}'),
      ('amy', 1, 1, '{"name":"Amy","ordinal":1,"roles":["alpha"]}', 1, '${T0}', '${T0}'),
      ('zoe', 1, 1, '{"name":"Zoe","ordinal":2,"role":"alpha"}', 1, '${T0}', '${T0}');
    INSERT INTO tokens (token_hash, agent_id, issued_at, expires_at, issued_rev, metadata) VALUES
      ('${HASH_ZOE_1}', 'zoe', '${T0}', '${EXP}', 1, '{"label":"zoe-1","ordinal":2}'),
      ('${HASH_ZOE_2}', 'zoe', '${T0}', '${EXP}', 1, '{"label":"zoe-2","ordinal":1}'),
      ('${HASH_AMY}', 'amy', '${T0}', '${EXP}', 1, '{"label":"amy","ordinal":0}');
  `);
  if (templates) {
    writer.db.exec(`
      INSERT INTO row_policy_templates (template_id, name, object_version, spec, updated_template_rev, created_at, updated_at) VALUES
        ('tpl-b', 'second', 1, '{"where":"b = 1"}', 1, '${T0}', '${T0}'),
        ('tpl-a', 'first', 1, '{"where":"a = 1"}', 1, '${T0}', '${T0}');
    `);
  }
}

function baseline(writer: WalConnection): WalCommitBaseline {
  return writer.db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
    catalog_rev AS catalogRev, row_policy_template_rev AS templateRev FROM authority_metadata WHERE singleton = 1`)
    .get() as WalCommitBaseline;
}

function intent(writer: WalConnection, operationId: string, overrides: Partial<WalJointRowsInput>): WalJointRowsInput {
  // Deliberately NO accessConfigDigest: the seam under test seals it post-prepare.
  return {
    operationId,
    actor: "owner-admin",
    actorIsOwner: true,
    requestDigest: `request-${operationId}`,
    expected: baseline(writer),
    deps: DEPS,
    ...overrides
  };
}

type DocUser = {
  id: string;
  enabled: boolean;
  tokens: { hash: string; label?: string; created: string; expires_at: string | null }[];
};
type Doc = Record<string, unknown> & {
  roles: Record<string, unknown>;
  users: DocUser[];
  row_policy_templates?: Record<string, unknown>;
};

function prepareOnly(writer: WalConnection, operationId: string, overrides: Partial<WalJointRowsInput>) {
  const outcome = prepareWalJointRows(writer, intent(writer, operationId, overrides));
  if (outcome.status !== "prepared") throw new Error(`expected a prepared plan, got ${outcome.status}`);
  return outcome;
}

/** The correction's glue: seal the digest computed from the pure projection onto the SAME plan — no re-prepare, no probe write transaction. */
function sealAndCommit(writer: WalConnection, operationId: string, outcome: Extract<WalJointRowsOutcome, { status: "prepared" }>) {
  expect(outcome.change.accessConfigDigest).toBe("");
  const digest = computePolicyDigest(outcome.projectedDocument); // same formula as the service-side computeAccessConfigDigest
  outcome.change.accessConfigDigest = digest;
  writer.db.prepare(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
    VALUES (?, ?, ?, 'claimed', ?, ?)`).run(operationId, "owner-admin", `request-${operationId}`, T0, T0);
  const result = commitPreparedWalRevision(writer.db, outcome.change);
  if (result.status !== "committed") {
    throw new Error(`commit refused: ${result.status === "not_committed" ? result.code : result.status}`);
  }
  expect(recordWalRuntimeAck(writer.db, { operationId, activePolicyRev: result.notice.newRev }))
    .toMatchObject({ operationId, runtimeAck: true });
  return { ...result, digest };
}

/** Byte-parity: the projected proposal equals the document read back from REAL committed rows on the second connection. */
function expectParity(projected: Record<string, unknown>, reader: WalConnection): Doc {
  const committed = readWalAccessDocument(reader.db) as Doc;
  expect(committed).toEqual(projected);
  expect(computePolicyDigest(committed)).toBe(computePolicyDigest(projected));
  return committed;
}

function storedDigest(writer: WalConnection, policyRev: number): string {
  return writer.db.prepare("SELECT access_config_digest FROM policy_revisions WHERE policy_rev = ?").pluck().get(policyRev) as string;
}

describe("prepared-plan resulting-document projection (REQ-0171 T09 correction)", () => {
  it("projects issue, renewal and revoke with byte parity and seals the digest onto the same plan", async () => {
    await withAuthority(true, async ({ writer, reader }) => {
      // Baseline ordering parity: the pure ordering matches SQLite's own ORDER BY semantics.
      const sqlRoles = (writer.db.prepare("SELECT role_id FROM roles WHERE enabled=1 ORDER BY role_id COLLATE BINARY")
        .all() as { role_id: string }[]).map((row) => row.role_id);
      const sqlAgents = (writer.db.prepare(`SELECT agent_id FROM agents
        ORDER BY COALESCE(json_extract(bindings, '$.ordinal'), 0), agent_id COLLATE BINARY`)
        .all() as { agent_id: string }[]).map((row) => row.agent_id);
      const sqlTokens = (writer.db.prepare(`SELECT agent_id, token_hash FROM tokens
        ORDER BY agent_id COLLATE BINARY, COALESCE(json_extract(metadata, '$.ordinal'), 0), token_hash COLLATE BINARY`)
        .all() as { agent_id: string; token_hash: string }[]);
      const baseDoc = readWalAccessDocument(reader.db) as Doc;
      expect(Object.keys(baseDoc.roles)).toEqual(sqlRoles);
      expect(Object.keys(baseDoc.roles)).toEqual(["alpha", "beta", ROLE_CJK, ROLE_EMOJI]);
      expect(baseDoc.users.map((user) => user.id)).toEqual(sqlAgents);
      expect(baseDoc.users.map((user) => user.id)).toEqual(["ghost", "amy", "zoe"]);
      expect(baseDoc.users.find((user) => user.id === "amy")!.tokens.map((token) => token.hash))
        .toEqual(sqlTokens.filter((row) => row.agent_id === "amy").map((row) => row.token_hash));
      expect(baseDoc.users.find((user) => user.id === "zoe")!.tokens.map((token) => token.hash))
        .toEqual(sqlTokens.filter((row) => row.agent_id === "zoe").map((row) => row.token_hash));
      // Metadata passthrough + missing-row rules.
      expect(baseDoc.product).toBe("lucy-wal-test");
      expect(baseDoc.docrev).toBe(7);
      const ghost = baseDoc.users.find((user) => user.id === "ghost")!;
      expect(ghost.enabled).toBe(false);
      expect(ghost.tokens).toEqual([]);
      expect(Object.keys(baseDoc.row_policy_templates!)).toEqual(["tpl-a", "tpl-b"]);

      // ── ISSUE: pure projection; the prepare performs NO preview writes.
      const issue = prepareOnly(writer, "P1", {
        tokens: [{ op: "issue", tokenHash: HASH_NEW, agentId: "zoe", issuedAt: "2026-02-01T00:00:00.000Z", expiresAt: null, metadata: { label: "zoe-3", ordinal: 5 } }]
      });
      expect(writer.db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(0);
      expect(writer.db.prepare("SELECT COUNT(*) FROM tokens").pluck().get()).toBe(3);
      expect(writer.db.inTransaction).toBe(false);
      const committedIssue = sealAndCommit(writer, "P1", issue);
      expect(storedDigest(writer, committedIssue.notice.newRev)).toBe(committedIssue.digest);
      const docAfterIssue = expectParity(issue.projectedDocument, reader);
      const zoeAfterIssue = docAfterIssue.users.find((user) => user.id === "zoe")!;
      expect(zoeAfterIssue.tokens.map((token) => token.hash)).toEqual([HASH_ZOE_2, HASH_ZOE_1, HASH_NEW]);
      const issued = zoeAfterIssue.tokens[2];
      expect(issued).toMatchObject({ label: "zoe-3", hash: HASH_NEW, created: "2026-02-01T00:00:00.000Z", expires_at: null });
      expect(issued).not.toHaveProperty("ordinal");

      // ── RENEWAL: reseats expiry + metadata (ordinal moves the entry), keeps identity.
      const renewal = prepareOnly(writer, "P2", {
        tokens: [{
          op: "renew", tokenHash: HASH_ZOE_2,
          expect: { agentId: "zoe", issuedAt: T0, expiresAt: EXP },
          expiresAt: "2030-06-01T00:00:00.000Z", metadata: { label: "zoe-2r", ordinal: 0 }
        }]
      });
      const committedRenewal = sealAndCommit(writer, "P2", renewal);
      expect(storedDigest(writer, committedRenewal.notice.newRev)).toBe(committedRenewal.digest);
      const docAfterRenewal = expectParity(renewal.projectedDocument, reader);
      const zoeAfterRenewal = docAfterRenewal.users.find((user) => user.id === "zoe")!;
      expect(zoeAfterRenewal.tokens.map((token) => token.hash)).toEqual([HASH_ZOE_2, HASH_ZOE_1, HASH_NEW]);
      expect(zoeAfterRenewal.tokens[0]).toMatchObject({ label: "zoe-2r", created: T0, expires_at: "2030-06-01T00:00:00.000Z" });

      // ── REVOKE: the token vanishes from the projected document exactly like the DELETE.
      const revoke = prepareOnly(writer, "P3", {
        tokens: [{ op: "revoke", tokenHash: HASH_AMY, expect: { agentId: "amy", issuedAt: T0, expiresAt: EXP }, reason: "rotation" }]
      });
      const committedRevoke = sealAndCommit(writer, "P3", revoke);
      expect(storedDigest(writer, committedRevoke.notice.newRev)).toBe(committedRevoke.digest);
      const docAfterRevoke = expectParity(revoke.projectedDocument, reader);
      expect(docAfterRevoke.users.find((user) => user.id === "amy")!.tokens).toEqual([]);
      expect(reader.db.prepare("SELECT reason FROM revoked_tokens WHERE token_hash = ?").pluck().get(HASH_AMY)).toBe("rotation");
    });
  });

  it("projects a same-ID role flip plus disabled and removed agents with byte parity", async () => {
    await withAuthority(false, async ({ writer, reader }) => {
      // Missing-row rule: no template rows on EITHER side → the key stays absent.
      expect(readWalAccessDocument(reader.db)).not.toHaveProperty("row_policy_templates");

      // ── SAME-ID ROLE: an upsert of the existing `alpha` reseats content, keeps position.
      const roleFlip = prepareOnly(writer, "R1", {
        roles: [{ op: "upsert", roleId: "alpha", expectVersion: 1, enabled: true, spec: { description: "alpha-v2", allow: { read: ["connections"] } } }]
      });
      const committedFlip = sealAndCommit(writer, "R1", roleFlip);
      expect(storedDigest(writer, committedFlip.notice.newRev)).toBe(committedFlip.digest);
      const docAfterFlip = expectParity(roleFlip.projectedDocument, reader);
      expect(Object.keys(docAfterFlip.roles)).toEqual(["alpha", "beta", ROLE_CJK, ROLE_EMOJI]);
      expect(docAfterFlip.roles.alpha).toEqual({ description: "alpha-v2", allow: { read: ["connections"] } });

      // ── DISABLED ROLE: a same-ID upsert with enabled=false drops the role key.
      const roleOff = prepareOnly(writer, "R2", {
        roles: [{ op: "upsert", roleId: "beta", expectVersion: 1, enabled: false, spec: {} }]
      });
      const committedOff = sealAndCommit(writer, "R2", roleOff);
      expect(storedDigest(writer, committedOff.notice.newRev)).toBe(committedOff.digest);
      const docAfterOff = expectParity(roleOff.projectedDocument, reader);
      expect(Object.keys(docAfterOff.roles)).toEqual(["alpha", ROLE_CJK, ROLE_EMOJI]);

      // ── DISABLED AGENT: stays in `users` with enabled=false and keeps its tokens.
      const agentOff = prepareOnly(writer, "R3", {
        agents: [{ op: "upsert", agentId: "zoe", expectVersion: 1, enabled: false, bindings: { name: "Zoe", ordinal: 2, role: "alpha" } }]
      });
      const committedAgentOff = sealAndCommit(writer, "R3", agentOff);
      expect(storedDigest(writer, committedAgentOff.notice.newRev)).toBe(committedAgentOff.digest);
      const docAfterAgentOff = expectParity(agentOff.projectedDocument, reader);
      const zoeOff = docAfterAgentOff.users.find((user) => user.id === "zoe")!;
      expect(zoeOff.enabled).toBe(false);
      expect(zoeOff.tokens.map((token) => token.hash)).toEqual([HASH_ZOE_2, HASH_ZOE_1]);

      // ── REMOVED AGENT: coupled revoke + delete disappears both the user and the token.
      const removal = prepareOnly(writer, "R4", {
        agents: [{ op: "delete", agentId: "amy", expectVersion: 1 }],
        tokens: [{ op: "revoke", tokenHash: HASH_AMY, expect: { agentId: "amy", issuedAt: T0, expiresAt: EXP }, reason: "agent_removed" }]
      });
      const committedRemoval = sealAndCommit(writer, "R4", removal);
      expect(storedDigest(writer, committedRemoval.notice.newRev)).toBe(committedRemoval.digest);
      const docAfterRemoval = expectParity(removal.projectedDocument, reader);
      expect(docAfterRemoval.users.map((user) => user.id)).toEqual(["ghost", "zoe"]);
      expect(docAfterRemoval.users.some((user) => user.id === "amy")).toBe(false);
      expect(docAfterRemoval).not.toHaveProperty("row_policy_templates");
      // The removed durable rows are really gone — and no plan left preview residue.
      expect(writer.db.prepare("SELECT COUNT(*) FROM tokens").pluck().get()).toBe(2);
      expect(writer.db.prepare("SELECT COUNT(*) FROM agents WHERE agent_id = 'amy'").pluck().get()).toBe(0);
    });
  });
});
