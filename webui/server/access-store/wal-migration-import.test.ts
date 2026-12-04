import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { WalConnection } from "./wal-schema.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import {
  MigrationImportRefusal,
  importLegacyMigration,
  type MigrationImportPayload
} from "./wal-migration-import.js";

// Synthetic fixtures ONLY: every "hash" below is a fixed printable string. No
// real Token, credential or secret material ever appears in this file or in
// anything it writes to the database or test output.
const SOURCE_A = "a".repeat(64);
const SOURCE_B = "b".repeat(64);
const CAPABILITY_A = "c".repeat(64);
const CAPABILITY_B = "d".repeat(64);
const CONFIG_DIGEST = "e".repeat(64);
const digests = (capabilityDigest = CAPABILITY_A) => ({ capabilityDigest, accessConfigDigest: CONFIG_DIGEST });
const ACTIVE_TOKEN_HASH = `sha256:${"e".repeat(64)}`;
const REVOKED_TOKEN_HASH = `sha256:${"f".repeat(64)}`;
const OPERATION_A = `migration-import-${SOURCE_A}`;

async function withAuthority(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), "lucy-wal-import-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function payload(overrides: Partial<MigrationImportPayload> = {}): MigrationImportPayload {
  return {
    sourceDigest: SOURCE_A,
    documentMetadata: { defaults: { deny_tools: ["fixture-sensitive"] } },
    recoveryRequired: false,
    guards: [],
    deps: { catalogRev: 0, sourceMapVersion: "sources-2026-01", enabledTablesDigest: "enabled-2026-01" },
    roles: [{ id: "reporting", enabled: true, spec: { description: "Fixture role", permission_model_version: 2 } }],
    agents: [
      { id: "agent-alpha", enabled: true, bindings: { roleIds: ["reporting"], legacyAllow: { tables: ["public.orders"] } } },
      { id: "agent-beta", enabled: false, bindings: { roleIds: [] } }
    ],
    tokens: [{
      hash: ACTIVE_TOKEN_HASH,
      agentId: "agent-alpha",
      issuedAt: "2026-01-01T00:00:00.000Z",
      expiresAt: null,
      metadata: { label: "Fixture Token Alpha (synthetic)", token_hint: "fx...0001" }
    }],
    rowPolicyTemplates: [{
      id: "tenant-scope",
      name: "Fixture tenant scope",
      spec: { predicates: [{ field: "tenant_id", op: "eq", value: "$agent" }] }
    }],
    revokedTokens: [{ tokenHash: REVOKED_TOKEN_HASH, revokedAt: "2026-01-02T00:00:00.000Z", reason: "fixture-revocation" }],
    ...overrides
  };
}

function authorityCounts(conn: WalConnection) {
  const count = (table: string) => conn.db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number;
  return {
    roles: count("roles"),
    agents: count("agents"),
    tokens: count("tokens"),
    revokedTokens: count("revoked_tokens"),
    rowPolicyTemplates: count("row_policy_templates"),
    policyRevisions: count("policy_revisions"),
    idempotencyKeys: count("idempotency_keys"),
    revocationGuards: count("revocation_guards"),
    configChangeLog: count("config_change_log")
  };
}

describe("legacy authority import kernel", () => {
  it("imports the payload atomically with a linked receipt, then replays retry as an exact no-op", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        const first = importLegacyMigration(writer, payload(), digests());
        const persistedMetadata = writer.db.prepare("SELECT access_document_metadata FROM authority_metadata").pluck().get();
        expect(JSON.parse(persistedMetadata as string)).toEqual(payload().documentMetadata);
        expect(first).toMatchObject({
          status: "imported",
          sourceDigest: SOURCE_A,
          policyRev: 1,
          counts: { roles: 1, agents: 2, tokens: 1, rowPolicyTemplates: 1, revokedTokens: 1 }
        });

        expect(reader.db.prepare("SELECT role_id, enabled, object_version, spec, updated_commit_rev FROM roles").all())
          .toEqual([{
            role_id: "reporting",
            enabled: 1,
            object_version: 1,
            spec: JSON.stringify(payload().roles[0].spec),
            updated_commit_rev: 1
          }]);
        expect(reader.db.prepare("SELECT agent_id, enabled, object_version, updated_commit_rev FROM agents ORDER BY agent_id").all())
          .toEqual([
            { agent_id: "agent-alpha", enabled: 1, object_version: 1, updated_commit_rev: 1 },
            { agent_id: "agent-beta", enabled: 0, object_version: 1, updated_commit_rev: 1 }
          ]);
        const token = reader.db.prepare("SELECT agent_id, issued_at, expires_at, issued_rev, metadata FROM tokens WHERE token_hash = ?")
          .get(ACTIVE_TOKEN_HASH) as { agent_id: string; issued_at: string; expires_at: string | null; issued_rev: number; metadata: string };
        expect(token).toMatchObject({ agent_id: "agent-alpha", expires_at: null, issued_rev: 1 });
        const metadata = JSON.parse(token.metadata) as Record<string, unknown>;
        expect(metadata).toEqual({ label: "Fixture Token Alpha (synthetic)", token_hint: "fx...0001" });
        for (const forbidden of ["hash", "token", "secret", "plaintext", "password"]) {
          expect(metadata).not.toHaveProperty(forbidden);
        }
        expect(reader.db.prepare("SELECT updated_template_rev FROM row_policy_templates WHERE template_id = 'tenant-scope'").pluck().get()).toBe(1);
        expect(reader.db.prepare("SELECT revoked_at, reason FROM revoked_tokens WHERE token_hash = ?").get(REVOKED_TOKEN_HASH))
          .toEqual({ revoked_at: "2026-01-02T00:00:00.000Z", reason: "fixture-revocation" });

        const operation = reader.db.prepare("SELECT actor, status, policy_rev, persisted, runtime_ack, receipt FROM idempotency_keys WHERE operation_id = ?")
          .get(OPERATION_A) as { actor: string; status: string; policy_rev: number; persisted: number; runtime_ack: number; receipt: string };
        expect(operation).toMatchObject({ actor: "migration-import", status: "committed", policy_rev: 1, persisted: 1, runtime_ack: 0 });
        expect(JSON.parse(operation.receipt)).toMatchObject({
          format: "migration-import-v1",
          operationId: OPERATION_A,
          policyRev: 1,
          persisted: true,
          runtimeAck: false,
          sourceDigest: SOURCE_A,
          counts: { roles: 1, agents: 2, tokens: 1, rowPolicyTemplates: 1, revokedTokens: 1 }
        });

        const revision = reader.db.prepare(`SELECT base_rev, access_commit_rev, catalog_rev, row_policy_template_rev, operation_id,
          access_config_digest, source_map_version, enabled_tables_digest, guard_watermark, changed_role_ids, changed_agent_ids,
          participating_revs FROM policy_revisions WHERE policy_rev = 1`).get() as Record<string, unknown>;
        expect(revision).toMatchObject({
          base_rev: 0,
          access_commit_rev: 1,
          catalog_rev: 0,
          row_policy_template_rev: 1,
          operation_id: OPERATION_A,
          access_config_digest: CONFIG_DIGEST,
          guard_watermark: 0,
          changed_role_ids: '["reporting"]',
          changed_agent_ids: '["agent-alpha","agent-beta"]'
        });
        expect(JSON.parse(revision.participating_revs as string))
          .toEqual({ policyRev: 0, accessCommitRev: 0, catalogRev: 0, templateRev: 0 });
        expect(reader.db.prepare("SELECT policy_rev, access_commit_rev, catalog_rev, row_policy_template_rev, guard_watermark FROM authority_metadata").get())
          .toEqual({ policy_rev: 1, access_commit_rev: 1, catalog_rev: 0, row_policy_template_rev: 1, guard_watermark: 0 });

        const marker = reader.db.prepare("SELECT status, source_digest, started_at, completed_at FROM migration_state WHERE singleton = 1")
          .get() as { status: string; source_digest: string; started_at: string; completed_at: string };
        expect(marker).toMatchObject({ status: "completed", source_digest: SOURCE_A });
        expect(marker.completed_at).toBe(marker.started_at);
        const checkpoints = {
          completedAt: marker.completed_at,
          metadataUpdatedAt: reader.db.prepare("SELECT updated_at FROM authority_metadata").pluck().get()
        };

        const retry = importLegacyMigration(writer, payload(), digests());
        expect(retry).toEqual({ status: "noop", sourceDigest: SOURCE_A, policyRev: 1 });
        expect(reader.db.prepare("SELECT completed_at FROM migration_state").pluck().get()).toBe(checkpoints.completedAt);
        expect(reader.db.prepare("SELECT updated_at FROM authority_metadata").pluck().get()).toBe(checkpoints.metadataUpdatedAt);
        expect(authorityCounts(reader)).toEqual({
          roles: 1, agents: 2, tokens: 1, revokedTokens: 1, rowPolicyTemplates: 1,
          policyRevisions: 1, idempotencyKeys: 1, revocationGuards: 0, configChangeLog: 1
        });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("refuses an occupied authority, a different completed source and a tampered marker without writing", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      try {
        writer.db.exec("INSERT INTO roles VALUES ('stray', 1, 1, '{}', 1, 'initial', 'initial')");
        expect(importLegacyMigration(writer, payload(), digests())).toEqual({ status: "conflict", reason: "authority_occupied" });
        expect(authorityCounts(writer)).toMatchObject({ roles: 1, idempotencyKeys: 0, policyRevisions: 0 });
        expect(writer.db.prepare("SELECT status FROM migration_state").pluck().get()).toBe("");
        writer.db.exec("DELETE FROM roles");
        writer.db.exec("UPDATE migration_state SET status = 'in_progress'");
        expect(importLegacyMigration(writer, payload(), digests())).toEqual({ status: "conflict", reason: "migration_marker_inconsistent" });
        writer.db.exec("UPDATE migration_state SET status = ''");

        expect(importLegacyMigration(writer, payload(), digests())).toMatchObject({ status: "imported" });
        expect(importLegacyMigration(writer, payload({ sourceDigest: SOURCE_B }), digests(CAPABILITY_B)))
          .toEqual({ status: "conflict", reason: "completed_for_different_source" });
        expect(importLegacyMigration(writer, payload(), digests(CAPABILITY_B)))
          .toEqual({ status: "conflict", reason: "migration_marker_inconsistent" });
        expect(authorityCounts(writer)).toMatchObject({ roles: 1, idempotencyKeys: 1, policyRevisions: 1, configChangeLog: 1 });

        writer.db.exec("DELETE FROM policy_revisions; DELETE FROM idempotency_keys;");
        expect(importLegacyMigration(writer, payload(), digests()))
          .toEqual({ status: "conflict", reason: "migration_marker_inconsistent" });
        expect(writer.db.prepare("SELECT status FROM migration_state").pluck().get()).toBe("completed");
        expect(authorityCounts(writer)).toMatchObject({ roles: 1, idempotencyKeys: 0, policyRevisions: 0, configChangeLog: 1 });
      } finally {
        writer.close();
      }
    });
  });

  it("leaves every row uncommitted when a durable write is injected to fail, then imports cleanly", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        writer.db.exec("CREATE TRIGGER fail_ledger BEFORE INSERT ON config_change_log BEGIN SELECT RAISE(ABORT, 'fixture'); END;");
        expect(importLegacyMigration(writer, payload(), digests())).toEqual({ status: "uncertain" });
        expect(authorityCounts(reader)).toEqual({
          roles: 0, agents: 0, tokens: 0, revokedTokens: 0, rowPolicyTemplates: 0,
          policyRevisions: 0, idempotencyKeys: 0, revocationGuards: 0, configChangeLog: 0
        });
        expect(reader.db.prepare("SELECT policy_rev, access_commit_rev, row_policy_template_rev FROM authority_metadata").get())
          .toEqual({ policy_rev: 0, access_commit_rev: 0, row_policy_template_rev: 0 });
        expect(reader.db.prepare("SELECT status, source_digest, completed_at FROM migration_state").get())
          .toEqual({ status: "", source_digest: null, completed_at: null });

        writer.db.exec("DROP TRIGGER fail_ledger");
        expect(importLegacyMigration(writer, payload(), digests())).toMatchObject({ status: "imported", policyRev: 1 });
        expect(reader.db.prepare("SELECT status FROM migration_state").pluck().get()).toBe("completed");
        expect(authorityCounts(reader)).toMatchObject({ roles: 1, idempotencyKeys: 1, policyRevisions: 1, configChangeLog: 1 });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("refuses invalid payloads before touching the authority", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      try {
        const attempt = (input: MigrationImportPayload, digest: string = CAPABILITY_A): string | null => {
          try {
            importLegacyMigration(writer, input, digests(digest));
          } catch (error) {
            expect(error).toBeInstanceOf(MigrationImportRefusal);
            return (error as MigrationImportRefusal).code;
          }
          return null;
        };
        expect(attempt(payload(), "")).toBe("missing_capability_digest");
        expect(attempt(payload({ sourceDigest: "not-a-digest" }))).toBe("invalid_payload");
        expect(attempt(payload({ roles: [payload().roles[0], payload().roles[0]] }))).toBe("duplicate_key");
        expect(attempt(payload({
          tokens: [
            payload().tokens[0],
            { hash: ACTIVE_TOKEN_HASH, agentId: "agent-beta", issuedAt: "2026-01-03T00:00:00.000Z", metadata: {} }
          ]
        }))).toBe("duplicate_key");
        expect(attempt(payload({
          tokens: [{ hash: `sha256:${"0".repeat(64)}`, agentId: "ghost", issuedAt: "2026-01-03T00:00:00.000Z", metadata: {} }]
        }))).toBe("unresolved_reference");
        expect(attempt(payload({
          tokens: [{ ...payload().tokens[0], hash: "plaintext-looking-credential" }]
        }))).toBe("invalid_payload");
        expect(attempt(payload({
          tokens: [{ ...payload().tokens[0], metadata: { label: "fixture", value: "plaintext-looking-credential" } }]
        }))).toBe("invalid_payload");
        expect(attempt(payload({ documentMetadata: { users: [] } }))).toBe("invalid_payload");
        expect(attempt(payload({ recoveryRequired: true }))).toBe("unresolved_recovery");
        expect(attempt(payload({ guards: [{ operationId: "op-fixture" }] }))).toBe("unresolved_guards");
        expect(attempt(payload({
          roles: [{ id: "reporting", enabled: true, spec: { compile: () => true } as unknown as Record<string, unknown> }]
        }))).toBe("invalid_payload");
        expect(attempt(payload({
          tokens: [{ ...payload().tokens[0], metadata: { weight: Number.POSITIVE_INFINITY } }]
        }))).toBe("invalid_payload");
        expect(attempt(payload({
          agents: [{ id: "agent-alpha", enabled: true, bindings: [] as unknown as Record<string, unknown> }]
        }))).toBe("invalid_payload");

        expect(authorityCounts(writer)).toEqual({
          roles: 0, agents: 0, tokens: 0, revokedTokens: 0, rowPolicyTemplates: 0,
          policyRevisions: 0, idempotencyKeys: 0, revocationGuards: 0, configChangeLog: 0
        });
        expect(writer.db.prepare("SELECT status FROM migration_state").pluck().get()).toBe("");
      } finally {
        writer.close();
      }
    });
  });

  it("never confirms durably from inside a nested transaction", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      try {
        const nested = writer.db.transaction(() => importLegacyMigration(writer, payload(), digests()));
        expect(nested()).toEqual({ status: "refused", reason: "nested_transaction" });
        expect(() => writer.db.transaction(() => {
          expect(importLegacyMigration(writer, payload(), digests())).toEqual({ status: "refused", reason: "nested_transaction" });
          throw new Error("outer_abort_fixture");
        })()).toThrow("outer_abort_fixture");
        expect(authorityCounts(writer)).toMatchObject({ roles: 0, idempotencyKeys: 0, policyRevisions: 0, configChangeLog: 0 });
        expect(writer.db.prepare("SELECT status, source_digest FROM migration_state").get()).toEqual({ status: "", source_digest: null });
      } finally {
        writer.close();
      }
    });
  });
});
