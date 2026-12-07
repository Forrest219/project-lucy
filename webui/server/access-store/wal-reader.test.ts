import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseAccessConfigText, createConfirmedTokenHashResolver } from "../proxy/identity.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { stringifySafe } from "../yaml-safe.js";
import { openPrivateAccessWriter } from "./wal-location.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { openWalDataPlaneReader } from "./wal-reader.js";

describe("WAL data-plane cold proof", () => {
  it("reads one exact imported revision, preserves the durable revocation, and rejects a damaged document", async () => {
    const root = await mkdtemp(join(tmpdir(), "lucy-wal-reader-"));
    const tokenHash = `sha256:${"1".repeat(64)}`;
    const created = "2026-01-01T00:00:00.000Z";
    const role = { allow: { tools: ["wiki_search"] } };
    const defaults = { deny_tools: ["lucy_query"] };
    const canonical = {
      defaults, roles: { restricted: role },
      users: [{ name: "Agent", role: "restricted", id: "alice", enabled: true,
        tokens: [{ label: "Fixture", hash: tokenHash, created, expires_at: null }] }]
    };
    const writer = await openPrivateAccessWriter(root);
    const reader = await openWalDataPlaneReader(root);
    try {
      expect(await reader.loadColdProof()).toMatchObject({ status: "unavailable", stage: "access_authority" });
      const imported = importLegacyMigration(writer, {
        sourceDigest: "a".repeat(64), documentMetadata: { defaults }, recoveryRequired: false, guards: [],
        roles: [{ id: "restricted", enabled: true, spec: role }],
        agents: [{ id: "alice", enabled: true, bindings: { name: "Agent", role: "restricted", ordinal: 0 } }],
        tokens: [{ hash: tokenHash, agentId: "alice", issuedAt: created, expiresAt: null, metadata: { label: "Fixture", ordinal: 0 } }],
        rowPolicyTemplates: [], revokedTokens: [{ tokenHash, revokedAt: created }],
        deps: { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables" }
      }, {
        capabilityDigest: "c".repeat(64), accessConfigDigest: computeAccessConfigDigest(parseAccessConfigText(stringifySafe(canonical)))
      });
      expect(imported).toMatchObject({ status: "imported", policyRev: 1 });
      const proof = await reader.loadColdProof();
      expect(proof).toMatchObject({ status: "ok", snapshot: { policyRev: 1, config: canonical, recovery: { required: false } } });
      if (proof.status !== "ok") throw new Error("missing_fixture_proof");
      const resolveToken = createConfirmedTokenHashResolver(parseAccessConfigText(proof.snapshot.raw), proof.snapshot.revokedTokens.map((r) => r.tokenHash));
      expect(resolveToken(tokenHash)).toMatchObject({ ok: false, reason: "token_revoked" });
      expect(await reader.isTokenRevoked(tokenHash)).toEqual({ ok: true, value: true });
      writer.db.prepare("UPDATE roles SET spec='{}' WHERE role_id = 'restricted'").run();
      expect(await reader.loadColdProof()).toMatchObject({ status: "unavailable", stage: "access_authority" });
    } finally {
      await reader.close();
      writer.close();
      await rm(root, { force: true, recursive: true });
    }
  });
});

describe("WAL data-plane peekAuthorityVersion (REQ-0213)", () => {
  it("matches loadColdProof().snapshot.version, is null before authority exists and while recovery is required", async () => {
    const root = await mkdtemp(join(tmpdir(), "lucy-wal-reader-peek-"));
    const tokenHash = `sha256:${"2".repeat(64)}`;
    const created = "2026-01-01T00:00:00.000Z";
    const role = { allow: { tools: ["wiki_search"] } };
    const defaults = { deny_tools: ["lucy_query"] };
    const canonical = {
      defaults, roles: { restricted: role },
      users: [{ name: "Agent", role: "restricted", id: "alice", enabled: true,
        tokens: [{ label: "Fixture", hash: tokenHash, created, expires_at: null }] }]
    };
    const writer = await openPrivateAccessWriter(root);
    const reader = await openWalDataPlaneReader(root);
    try {
      expect(await reader.peekAuthorityVersion?.()).toBeNull();
      importLegacyMigration(writer, {
        sourceDigest: "a".repeat(64), documentMetadata: { defaults }, recoveryRequired: false, guards: [],
        roles: [{ id: "restricted", enabled: true, spec: role }],
        agents: [{ id: "alice", enabled: true, bindings: { name: "Agent", role: "restricted", ordinal: 0 } }],
        tokens: [{ hash: tokenHash, agentId: "alice", issuedAt: created, expiresAt: null, metadata: { label: "Fixture", ordinal: 0 } }],
        rowPolicyTemplates: [], revokedTokens: [],
        deps: { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables" }
      }, {
        capabilityDigest: "c".repeat(64), accessConfigDigest: computeAccessConfigDigest(parseAccessConfigText(stringifySafe(canonical)))
      });
      const proof = await reader.loadColdProof();
      if (proof.status !== "ok") throw new Error("missing_fixture_proof");
      expect(await reader.peekAuthorityVersion?.()).toBe(proof.snapshot.version);

      writer.db.prepare(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
        VALUES ('op-recovery', 'owner', 'req', 'recovery_required', 'initial', 'initial')`).run();
      expect(await reader.peekAuthorityVersion?.()).toBeNull();

      await reader.close();
      expect(await reader.peekAuthorityVersion?.()).toBeNull();
    } finally {
      await reader.close();
      writer.close();
      await rm(root, { force: true, recursive: true });
    }
  });
});
