import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseAccessConfigText, createConfirmedTokenHashResolver } from "../proxy/identity.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { stringifySafe } from "../yaml-safe.js";
import { readEntryPerfCounters, resetEntryPerfCounters } from "../entry-performance-timing.js";
import { openPrivateAccessWriter } from "./wal-location.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { openWalDataPlaneReader } from "./wal-reader.js";
import type { RevokedTokenRecord } from "./types.js";

const calls = vi.hoisted(() => ({ render: 0, digest: 0 }));
vi.mock("./wal-document.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("./wal-document.js")>();
  return { ...original, readWalAccessDocument: (...args: Parameters<typeof original.readWalAccessDocument>) => {
    calls.render += 1;
    return original.readWalAccessDocument(...args);
  } };
});
vi.mock("../proxy/acl.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../proxy/acl.js")>();
  return { ...original, computeAccessConfigDigest: (...args: Parameters<typeof original.computeAccessConfigDigest>) => {
    calls.digest += 1;
    return original.computeAccessConfigDigest(...args);
  } };
});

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

  it("REQ-0173 SC-09: renders once per committed data version, isolates callers, and re-reads after any commit", async () => {
    const root = await mkdtemp(join(tmpdir(), "lucy-wal-reader-memo-"));
    const tokenHash = `sha256:${"2".repeat(64)}`;
    const created = "2026-01-01T00:00:00.000Z";
    const role = { allow: { tools: ["wiki_search"] } };
    const canonical = {
      defaults: {}, roles: { restricted: role },
      users: [{ name: "Agent", role: "restricted", id: "bob", enabled: true,
        tokens: [{ label: "Fixture", hash: tokenHash, created, expires_at: null }] }]
    };
    const writer = await openPrivateAccessWriter(root);
    const reader = await openWalDataPlaneReader(root);
    try {
      importLegacyMigration(writer, {
        sourceDigest: "b".repeat(64), documentMetadata: { defaults: {} }, recoveryRequired: false, guards: [],
        roles: [{ id: "restricted", enabled: true, spec: role }],
        agents: [{ id: "bob", enabled: true, bindings: { name: "Agent", role: "restricted", ordinal: 0 } }],
        tokens: [{ hash: tokenHash, agentId: "bob", issuedAt: created, expiresAt: null, metadata: { label: "Fixture", ordinal: 0 } }],
        rowPolicyTemplates: [], revokedTokens: [],
        deps: { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables" }
      }, {
        capabilityDigest: "c".repeat(64), accessConfigDigest: computeAccessConfigDigest(parseAccessConfigText(stringifySafe(canonical)))
      });
      resetEntryPerfCounters();
      calls.render = 0;
      calls.digest = 0;
      const first = await reader.loadColdProof();
      if (first.status !== "ok") throw new Error("missing_fixture_proof");
      (first.snapshot.config.users as Array<{ name: string }>)[0]!.name = "mutated by caller";
      (first.snapshot.revokedTokens as RevokedTokenRecord[]).push({ tokenHash: `sha256:${"9".repeat(64)}`, revokedAt: created, reason: null });
      const second = await reader.loadColdProof();
      const third = await reader.loadColdProof();
      expect(readEntryPerfCounters().walColdProofBuilds).toBe(1);
      expect(calls).toEqual({ render: 1, digest: 1 });
      if (second.status !== "ok" || third.status !== "ok") throw new Error("memo_proof_unavailable");
      expect(second.snapshot.config).toEqual(canonical);
      expect(second.snapshot.revokedTokens).toEqual([]);
      expect(third.snapshot.raw).toBe(second.snapshot.raw);

      writer.db.prepare("INSERT INTO revoked_tokens(token_hash, revoked_at, reason) VALUES (?, ?, NULL)").run(tokenHash, created);
      const afterCommit = await reader.loadColdProof();
      expect(readEntryPerfCounters().walColdProofBuilds).toBe(2);
      expect(calls).toEqual({ render: 2, digest: 2 });
      expect(afterCommit).toMatchObject({ status: "ok", snapshot: { revokedTokens: [{ tokenHash }] } });
    } finally {
      await reader.close();
      writer.close();
      await rm(root, { force: true, recursive: true });
    }
  });
});
