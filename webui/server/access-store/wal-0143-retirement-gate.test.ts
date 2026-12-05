import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readWalAccessDocument } from "./wal-document.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { commitPreparedWalRevision } from "./wal-revision-commit.js";
import { recordWalRuntimeAck } from "./wal-runtime-receipts.js";
import type { WalConnection } from "./wal-schema.js";
import { canonicalAccessDocumentDigest } from "./wal-write-service.js";
import {
  evaluateReq0143RetirementGate,
  REQ0143_RETIREMENT_REQUIRED_SC04_CHECKS,
  type Req0143Sc04Evidence
} from "./wal-0143-retirement-gate.js";

const SOURCE_A = "a".repeat(64);
const SOURCE_B = "b".repeat(64);
const ACTIVE_TOKEN = `sha256:${"c".repeat(64)}`;
const CREATED = "2026-01-01T00:00:00.000Z";

async function withRoot(run: (root: string) => Promise<void>) {
  const base = await mkdtemp(path.join(tmpdir(), "lucy-wal-0143-gate-"));
  const root = path.join(base, "wal");
  await mkdir(root, { recursive: true, mode: 0o700 });
  try {
    await run(root);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

async function seedConvergedWal(root: string): Promise<WalConnection> {
  const writer = await openPrivateAccessWriter(root);
  const imported = importLegacyMigration(writer, {
    sourceDigest: SOURCE_A,
    documentMetadata: { defaults: { deny_tools: ["gate-fixture"] } },
    recoveryRequired: false,
    guards: [],
    roles: [{ id: "restricted", enabled: true, spec: { allow: { tools: ["wiki_search"] } } }],
    agents: [{ id: "agent-0143", enabled: true, bindings: { name: "Agent", role: "restricted", ordinal: 0 } }],
    tokens: [{
      hash: ACTIVE_TOKEN,
      agentId: "agent-0143",
      issuedAt: CREATED,
      expiresAt: null,
      metadata: { label: "Fixture Token", ordinal: 0 }
    }],
    rowPolicyTemplates: [],
    revokedTokens: [],
    deps: { catalogRev: 0, sourceMapVersion: "gate-sources", enabledTablesDigest: "gate-tables" }
  }, { capabilityDigest: "d".repeat(64), accessConfigDigest: "e".repeat(64) });
  expect(imported).toMatchObject({ status: "imported", policyRev: 1 });
  expect(recordWalRuntimeAck(writer.db, { operationId: `migration-import-${SOURCE_A}`, activePolicyRev: 1 }))
    .toMatchObject({ runtimeAck: true });
  const digest = canonicalAccessDocumentDigest(readWalAccessDocument(writer.db));
  writer.db.prepare("UPDATE policy_revisions SET access_config_digest = ? WHERE policy_rev = 1").run(digest);
  return writer;
}

function fullEvidence(overrides: Partial<Req0143Sc04Evidence> = {}): Req0143Sc04Evidence {
  return {
    policyRev: 1,
    sourceDigest: SOURCE_A,
    checks: {
      ackTimeoutFenced: true,
      streamCutoff2s: true,
      gapRecovery: true,
      commitFailureRelease: true,
      proxyRestartColdLoad: true,
      rollbackNoResurrection: true
    },
    ...overrides
  };
}

describe("REQ-0143 legacy protection retirement gate", () => {
  it("returns eligible only when WAL authority is converged and all SC-04 checks match current rev and lineage", async () => {
    await withRoot(async (root) => {
      const writer = await seedConvergedWal(root);
      const reader = await openPrivateAccessReader(root);
      try {
        expect(evaluateReq0143RetirementGate(reader, fullEvidence())).toEqual({
          status: "eligible",
          policyRev: 1,
          accessCommitRev: 1,
          sourceDigest: SOURCE_A,
          verifiedChecks: [...REQ0143_RETIREMENT_REQUIRED_SC04_CHECKS]
        });
      } finally {
        await reader.close();
        writer.close();
      }
    });
  });

  it("blocks when SC-04 evidence is missing or any required check is false", async () => {
    await withRoot(async (root) => {
      const writer = await seedConvergedWal(root);
      const reader = await openPrivateAccessReader(root);
      try {
        expect(evaluateReq0143RetirementGate(reader, null)).toEqual({
          status: "blocked",
          reason: "missing_sc04_evidence"
        });
        expect(evaluateReq0143RetirementGate(reader, undefined)).toEqual({
          status: "blocked",
          reason: "missing_sc04_evidence"
        });

        for (const check of REQ0143_RETIREMENT_REQUIRED_SC04_CHECKS) {
          const incomplete = fullEvidence();
          incomplete.checks[check] = false;
          expect(evaluateReq0143RetirementGate(reader, incomplete)).toEqual({
            status: "blocked",
            reason: "sc04_check_incomplete",
            missingChecks: [check]
          });
        }
      } finally {
        await reader.close();
        writer.close();
      }
    });
  });

  it("blocks on policyRev drift or sourceDigest lineage mismatch", async () => {
    await withRoot(async (root) => {
      const writer = await seedConvergedWal(root);
      const reader = await openPrivateAccessReader(root);
      try {
        expect(evaluateReq0143RetirementGate(reader, fullEvidence({ sourceDigest: SOURCE_B }))).toEqual({
          status: "blocked",
          reason: "sc04_source_digest_mismatch"
        });
        expect(evaluateReq0143RetirementGate(reader, fullEvidence({ policyRev: 2 }))).toEqual({
          status: "blocked",
          reason: "sc04_policy_rev_mismatch"
        });

        // Advance WAL to rev 2 and verify stale rev-1 SC-04 evidence is rejected.
        writer.db.prepare(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('op-rev2', 'owner', 'req-rev2', 'claimed', 'initial', 'initial')`).run();
        const digest = canonicalAccessDocumentDigest(readWalAccessDocument(writer.db));
        const committed = commitPreparedWalRevision(writer.db, {
          operationId: "op-rev2",
          actor: "owner",
          requestDigest: "req-rev2",
          expected: { policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 },
          accessConfigDigest: digest,
          changedRoleIds: [],
          changedAgentIds: [],
          deps: { catalogRev: 0, rowPolicyTemplateRev: 0, sourceMapVersion: "gate-sources", enabledTablesDigest: "gate-tables" },
          checkRows: () => "ok",
          applyPreparedRows: () => undefined
        });
        expect(committed.status).toBe("committed");
        expect(recordWalRuntimeAck(writer.db, { operationId: "op-rev2", activePolicyRev: 2 }))
          .toMatchObject({ runtimeAck: true });

        expect(evaluateReq0143RetirementGate(reader, fullEvidence({ policyRev: 1 }))).toEqual({
          status: "blocked",
          reason: "sc04_policy_rev_mismatch"
        });
        expect(evaluateReq0143RetirementGate(reader, fullEvidence({ policyRev: 2 }))).toMatchObject({
          status: "eligible",
          policyRev: 2
        });
      } finally {
        await reader.close();
        writer.close();
      }
    });
  });

  it("blocks when active guards, unsettled operations, or unverified writer/unmigrated state exist", async () => {
    await withRoot(async (root) => {
      const writer = await seedConvergedWal(root);
      const reader = await openPrivateAccessReader(root);
      try {
        // Writer connection is rejected (must use read-only data-plane-reader).
        expect(evaluateReq0143RetirementGate(writer, fullEvidence())).toEqual({
          status: "blocked",
          reason: "authority_unverified"
        });

        // Active pending narrowing guard blocks retirement.
        writer.db.prepare(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('op-guard', 'owner', 'req-guard', 'not_committed', 'initial', 'initial')`).run();
        writer.db.prepare(`INSERT INTO revocation_guards (operation_id, writer_generation, state, guard, installed_at)
          VALUES ('op-guard', 1, 'pending', '{}', 'initial')`).run();
        expect(evaluateReq0143RetirementGate(reader, fullEvidence())).toEqual({
          status: "blocked",
          reason: "active_guards"
        });
        writer.db.prepare("DELETE FROM revocation_guards WHERE operation_id = 'op-guard'").run();
        writer.db.prepare("DELETE FROM idempotency_keys WHERE operation_id = 'op-guard'").run();

        // Unsettled claimed / recovery_required operation blocks retirement.
        writer.db.prepare(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('op-pending', 'owner', 'req-pending', 'claimed', 'initial', 'initial')`).run();
        expect(evaluateReq0143RetirementGate(reader, fullEvidence())).toEqual({
          status: "blocked",
          reason: "unsettled_operations"
        });
        writer.db.prepare("UPDATE idempotency_keys SET status = 'recovery_required' WHERE operation_id = 'op-pending'").run();
        expect(evaluateReq0143RetirementGate(reader, fullEvidence())).toEqual({
          status: "blocked",
          reason: "unsettled_operations"
        });
      } finally {
        await reader.close();
        writer.close();
      }
    });

    // Fresh unmigrated WAL is blocked with authority_unverified.
    await withRoot(async (emptyRoot) => {
      const writer = await openPrivateAccessWriter(emptyRoot);
      const reader = await openPrivateAccessReader(emptyRoot);
      try {
        expect(evaluateReq0143RetirementGate(reader, fullEvidence())).toEqual({
          status: "blocked",
          reason: "authority_unverified"
        });
      } finally {
        await reader.close();
        writer.close();
      }
    });
  });
});
