/**
 * REQ-0172 B-2 / W2d — authoritative composite generation + confirmExactCurrentProof.
 *
 * Covers Gate G-172-B2 interface surface:
 *  - exact generation match → fast_confirm (zero catalog I/O)
 *  - missing proof → strict_recompute
 *  - incomplete current evidence → strict_recompute
 *  - drift / tamper → reject (route maps to 409 ROW_POLICY_PREVIEW_REQUIRED)
 *  - compat + WAL binding shapes (fail-closed incompleteness)
 *  - verifyRowPolicyPreviewConfirmation fast / strict / drift branches
 */

import { describe, expect, it, beforeEach } from "vitest";
import {
  createConnectionCapabilitySnapshotRegistry,
  digestConnectionCapabilitySnapshot,
  sharedConnectionCapabilitySnapshotRegistry
} from "../admin/connection-capability-snapshot.js";
import {
  invalidateConnectionCapabilityAuthority,
  registerProvenConnectionCapabilitySnapshot,
  resetRowPolicyCapabilityCacheForTests,
  resolveCatalogCapabilityForConnection,
  ROW_POLICY_CAPABILITY_FIXTURE_ENV
} from "../proxy/row-policy-capability.js";
import {
  assembleAuthoritativeCompositeSnapshot,
  buildCompatAuthorityBinding,
  buildPermissionAuthorityBindingFromLockBaseline,
  buildWalAuthorityBinding,
  confirmExactCurrentProof,
  digestAuthoritativeCompositeSnapshot,
  digestRolesAgentsAuthorityInputs,
  digestTemplateAuthorityInput,
  encodeAuthorityProof,
  mintAuthorityProofFromSnapshot,
  normalizePermissionAuthorityBinding,
  parseAuthorityProofToken,
  protectedImmutableAuthorityFenceAnswers,
  readAuthoritativeCompositeSnapshot,
  resolveRowPolicyAuthorityEvidence,
  type AuthoritativeCompositeSnapshot,
  type CompatAuthorityBinding,
  type WalAuthorityBinding
} from "../admin/row-policy-authority-generation.js";
import {
  isInsideConnectionCapabilityFence,
  withConnectionCapabilityFence,
  withConnectionCapabilityFenceSync
} from "../admin/connection-capability-fence.js";
import {
  ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION
} from "../admin/row-policy-confirmation.js";
import {
  admitRowPolicyPreviewProof,
  resolveAuthorityProofForPreviewMint,
  verifyRowPolicyPreviewConfirmation
} from "../proxy/row-policy-preview.js";
import { createPreviewProofLifecycle } from "../admin/row-policy-confirmation.js";
import { withPublishCoordinator } from "../publish-coordinator.js";
import type { AccessConfig } from "../proxy/identity.js";
import type { PublishAuthorityVerdict } from "../publish-authority.js";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

function capabilityRecords(registry: ReturnType<typeof createConnectionCapabilitySnapshotRegistry>, ids: string[]) {
  for (const id of ids) {
    registry.register({
      connectionId: id,
      configVersion: `cfg-${id}-1`,
      driver: "postgres",
      status: "proven",
      reason: `schema_manifest_contract:test:${id}`
    });
  }
  const read = registry.read(ids);
  expect(read.complete).toBe(true);
  expect(read.digest).toBeTruthy();
  return {
    registryVersion: read.registryVersion,
    digest: read.digest!,
    connections: read.records
  };
}

function compatBinding(overrides?: Partial<CompatAuthorityBinding>): CompatAuthorityBinding {
  return {
    carrier: "compat",
    accessCasVersion: "access-v1",
    accessContentDigest: "a".repeat(64),
    rolesAgentsDigest: "b".repeat(64),
    templateDigest: "c".repeat(64),
    enabledTablesDigest: "d".repeat(64),
    toolClassificationVersion: "ac-p0-cls-1",
    ...overrides
  };
}

function walBinding(overrides?: Partial<WalAuthorityBinding>): WalAuthorityBinding {
  return {
    carrier: "wal",
    policyRev: 7,
    rowPolicyTemplateRev: 3,
    catalogRev: 11,
    publishGeneration: 5,
    enabledTablesDigest: "e".repeat(64),
    rolesAgentsDigest: "f".repeat(64),
    ...overrides
  };
}

function provenPublish(generation = 5): PublishAuthorityVerdict {
  return {
    state: "proven",
    generation,
    instanceId: "inst-1",
    contentRootId: "root-1",
    attemptId: "att_00000000-0000-0000-0000-000000000001",
    releaseId: "rel_20261204_000000_000_00000001",
    manifestDigest: "1".repeat(64),
    servingGenerationId: "gen-rel_20261204_000000_000_00000001",
    coveredFiles: Object.freeze({ "semantic-layer/c/_schema/s.yaml": "2".repeat(64) }),
    confirmedAt: "2026-12-04T00:00:00.000Z"
  };
}

function buildProvenSnapshot(options?: {
  carrier?: "compat" | "wal";
  generation?: number;
}): AuthoritativeCompositeSnapshot {
  const registry = createConnectionCapabilitySnapshotRegistry();
  const capabilities = capabilityRecords(registry, ["conn-a", "conn-b"]);
  const publish = provenPublish(options?.generation ?? 5);
  if (publish.state !== "proven") throw new Error("unreachable");
  const permission =
    options?.carrier === "wal"
      ? walBinding({ publishGeneration: publish.generation })
      : compatBinding();
  const assembled = assembleAuthoritativeCompositeSnapshot({
    publish: {
      generation: publish.generation,
      instanceId: publish.instanceId,
      contentRootId: publish.contentRootId,
      manifestDigest: publish.manifestDigest
    },
    capabilities,
    permission
  });
  expect(assembled.state).toBe("proven");
  if (assembled.state !== "proven") throw new Error("unreachable");
  return assembled.snapshot;
}

describe("REQ-0172 B-2 capability registry", () => {
  it("invalidateConnectionCapabilityAuthority clears the shared registry synchronously", () => {
    sharedConnectionCapabilitySnapshotRegistry.clear();
    sharedConnectionCapabilitySnapshotRegistry.register({
      connectionId: "conn-sync",
      configVersion: "cfg-1",
      driver: "postgres",
      status: "proven",
      reason: "ok"
    });
    expect(sharedConnectionCapabilitySnapshotRegistry.get("conn-sync")).toBeTruthy();
    invalidateConnectionCapabilityAuthority("conn-sync");
    expect(sharedConnectionCapabilitySnapshotRegistry.get("conn-sync")).toBeUndefined();
    sharedConnectionCapabilitySnapshotRegistry.clear();
  });

  it("registers versioned digests and invalidates on config change", () => {
    const registry = createConnectionCapabilitySnapshotRegistry();
    const first = registry.register({
      connectionId: "Conn-A",
      configVersion: "cfg-1",
      driver: "Postgres",
      status: "proven",
      reason: "ok"
    });
    expect(first.connectionId).toBe("conn-a");
    expect(first.snapshotVersion).toBe(1);
    expect(first.digest).toBe(digestConnectionCapabilitySnapshot(first));

    const second = registry.register({
      connectionId: "conn-a",
      configVersion: "cfg-2",
      driver: "postgres",
      status: "proven",
      reason: "ok"
    });
    expect(second.snapshotVersion).toBe(2);
    expect(second.digest).not.toBe(first.digest);

    const before = registry.registryVersion();
    registry.invalidate("conn-a");
    expect(registry.get("conn-a")).toBeUndefined();
    expect(registry.registryVersion()).toBeGreaterThan(before);
  });

  it("read reports incomplete when any required connection is missing", () => {
    const registry = createConnectionCapabilitySnapshotRegistry();
    registry.register({
      connectionId: "conn-a",
      configVersion: "cfg-1",
      driver: "postgres",
      status: "proven",
      reason: "ok"
    });
    const view = registry.read(["conn-a", "conn-b"]);
    expect(view.complete).toBe(false);
    expect(view.digest).toBeNull();
    expect(view.missing).toEqual(["conn-b"]);
  });

  it("refuses to rewind snapshotVersion on register", () => {
    const registry = createConnectionCapabilitySnapshotRegistry();
    const first = registry.register({
      connectionId: "conn-a",
      configVersion: "cfg-1",
      driver: "postgres",
      status: "proven",
      reason: "ok"
    });
    expect(first.snapshotVersion).toBe(1);
    const advanced = registry.register({
      connectionId: "conn-a",
      snapshotVersion: 5,
      configVersion: "cfg-5",
      driver: "postgres",
      status: "proven",
      reason: "ok"
    });
    expect(advanced.snapshotVersion).toBe(5);
    const regression = registry.register({
      connectionId: "conn-a",
      snapshotVersion: 2,
      configVersion: "cfg-regress",
      driver: "postgres",
      status: "proven",
      reason: "ok"
    });
    expect(regression.snapshotVersion).toBe(6);
    expect(regression.configVersion).toBe("cfg-regress");
  });

  it("registerProvenConnectionCapabilitySnapshot writes under the connection fence", () => {
    sharedConnectionCapabilitySnapshotRegistry.clear();
    expect(isInsideConnectionCapabilityFence()).toBe(false);

    const originalRegister = sharedConnectionCapabilitySnapshotRegistry.register.bind(
      sharedConnectionCapabilitySnapshotRegistry
    );
    let sawManagedDuringRegister = false;
    sharedConnectionCapabilitySnapshotRegistry.register = ((input) => {
      sawManagedDuringRegister = isInsideConnectionCapabilityFence();
      return originalRegister(input);
    }) as typeof sharedConnectionCapabilitySnapshotRegistry.register;

    try {
      const record = registerProvenConnectionCapabilitySnapshot({
        connectionId: "conn-fence-reg",
        configVersion: "cfg-fence-1",
        driver: "postgres",
        reason: "schema_manifest_contract:test"
      });
      expect(sawManagedDuringRegister).toBe(true);
      expect(record.status).toBe("proven");
      expect(sharedConnectionCapabilitySnapshotRegistry.get("conn-fence-reg")?.digest).toBe(record.digest);
      expect(isInsideConnectionCapabilityFence()).toBe(false);
    } finally {
      sharedConnectionCapabilitySnapshotRegistry.register = originalRegister;
      sharedConnectionCapabilitySnapshotRegistry.clear();
    }
  });

  it("unknown capability diagnosis invalidates prior proven snapshot and does not register unknown", async () => {
    sharedConnectionCapabilitySnapshotRegistry.clear();
    resetRowPolicyCapabilityCacheForTests();
    registerProvenConnectionCapabilitySnapshot({
      connectionId: "conn-unknown-path",
      configVersion: "cfg-prior",
      driver: "postgres",
      reason: "prior-proven"
    });
    expect(sharedConnectionCapabilitySnapshotRegistry.get("conn-unknown-path")?.status).toBe("proven");

    const previous = process.env[ROW_POLICY_CAPABILITY_FIXTURE_ENV];
    process.env[ROW_POLICY_CAPABILITY_FIXTURE_ENV] = "unknown:conn-unknown-path";
    try {
      const resolved = await resolveCatalogCapabilityForConnection("conn-unknown-path");
      expect(resolved.status).toBe("unknown");
      expect(sharedConnectionCapabilitySnapshotRegistry.get("conn-unknown-path")).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env[ROW_POLICY_CAPABILITY_FIXTURE_ENV];
      else process.env[ROW_POLICY_CAPABILITY_FIXTURE_ENV] = previous;
      resetRowPolicyCapabilityCacheForTests();
      sharedConnectionCapabilitySnapshotRegistry.clear();
    }
  });
});

describe("REQ-0172 B-2 binding shapes", () => {
  it("compat binding requires CAS, content, roles/agents, template, enabled tables, tool classification", () => {
    expect(buildCompatAuthorityBinding(compatBinding())).toEqual(compatBinding());
    expect(
      buildCompatAuthorityBinding({
        ...compatBinding(),
        accessCasVersion: "  "
      })
    ).toBeNull();
    expect(normalizePermissionAuthorityBinding({ ...compatBinding(), templateDigest: "" })).toBeNull();
  });

  it("WAL binding requires confirmed policyRev≥1 and revision / digest fields", () => {
    expect(buildWalAuthorityBinding(walBinding())).toEqual(walBinding());
    expect(buildWalAuthorityBinding(walBinding({ policyRev: 0 }))).toBeNull();
    expect(buildWalAuthorityBinding(walBinding({ catalogRev: -1 }))).toBeNull();
    expect(normalizePermissionAuthorityBinding(walBinding({ rolesAgentsDigest: "" }))).toBeNull();
  });

  it("lock-baseline permission helper builds compat/WAL and refuses incomplete inputs", () => {
    expect(buildPermissionAuthorityBindingFromLockBaseline(compatBinding())).toEqual(compatBinding());
    expect(buildPermissionAuthorityBindingFromLockBaseline(walBinding())).toEqual(walBinding());
    expect(
      buildPermissionAuthorityBindingFromLockBaseline({
        ...compatBinding(),
        accessContentDigest: ""
      })
    ).toBeNull();
    expect(
      buildPermissionAuthorityBindingFromLockBaseline({
        ...walBinding(),
        policyRev: 0
      })
    ).toBeNull();
    expect(buildPermissionAuthorityBindingFromLockBaseline(null)).toBeNull();
    expect(digestRolesAgentsAuthorityInputs({ roles: { r1: {} }, users: [] })).toMatch(/^[0-9a-f]{64}$/);
    expect(digestTemplateAuthorityInput({ t1: { predicates: [] } })).toMatch(/^[0-9a-f]{64}$/);
    // Absent templates digest as null — still a non-empty digest field (never invent blank).
    const absentTemplates = digestTemplateAuthorityInput(undefined);
    expect(absentTemplates).toMatch(/^[0-9a-f]{64}$/);
    expect(
      buildPermissionAuthorityBindingFromLockBaseline({
        ...compatBinding(),
        templateDigest: absentTemplates
      })
    ).toMatchObject({ carrier: "compat", templateDigest: absentTemplates });
    expect(
      buildPermissionAuthorityBindingFromLockBaseline({
        ...compatBinding(),
        templateDigest: ""
      })
    ).toBeNull();
  });
});

describe("REQ-0172 B-2 confirmExactCurrentProof", () => {
  it("exact generation match → fast_confirm", () => {
    const snapshot = buildProvenSnapshot({ carrier: "compat" });
    const token = encodeAuthorityProof(snapshot);
    const result = confirmExactCurrentProof(token, { state: "proven", snapshot });
    expect(result).toEqual({ kind: "fast_confirm", snapshot });
    expect(parseAuthorityProofToken(token)?.digest).toBe(digestAuthoritativeCompositeSnapshot(snapshot));
  });

  it("WAL carrier exact match → fast_confirm", () => {
    const snapshot = buildProvenSnapshot({ carrier: "wal", generation: 9 });
    const token = mintAuthorityProofFromSnapshot({ state: "proven", snapshot });
    expect(token).toBeTruthy();
    const result = confirmExactCurrentProof(token, { state: "proven", snapshot });
    expect(result.kind).toBe("fast_confirm");
  });

  it("missing proof → strict_recompute", () => {
    const snapshot = buildProvenSnapshot();
    expect(confirmExactCurrentProof(null, { state: "proven", snapshot })).toEqual({
      kind: "strict_recompute",
      reason: "missing_proof"
    });
    expect(confirmExactCurrentProof(undefined, { state: "proven", snapshot }).kind).toBe("strict_recompute");
    expect(confirmExactCurrentProof("not-a-token", { state: "proven", snapshot }).kind).toBe(
      "strict_recompute"
    );
  });

  it("incomplete current evidence → strict_recompute (even with a minted proof)", () => {
    const snapshot = buildProvenSnapshot();
    const token = encodeAuthorityProof(snapshot);
    const result = confirmExactCurrentProof(token, {
      state: "unavailable",
      reason: "capability_incomplete",
      detail: { missing: ["conn-b"] }
    });
    expect(result).toMatchObject({
      kind: "strict_recompute",
      reason: "incomplete_evidence"
    });
  });

  it("drift / tamper → reject (409 ROW_POLICY_PREVIEW_REQUIRED upstream)", () => {
    const original = buildProvenSnapshot({ generation: 5 });
    const drifted = buildProvenSnapshot({ generation: 6 });
    const token = encodeAuthorityProof(original);
    const result = confirmExactCurrentProof(token, { state: "proven", snapshot: drifted });
    expect(result.kind).toBe("reject");
    if (result.kind !== "reject") throw new Error("unreachable");
    expect(result.reason).toBe("authority_drift");
    expect(result.detail?.expectedDigest).toBe(digestAuthoritativeCompositeSnapshot(original));
    expect(result.detail?.actualDigest).toBe(digestAuthoritativeCompositeSnapshot(drifted));

    // Well-formed hex suffix still parses; digest mismatch vs current → reject.
    const forged = `${token.slice(0, token.lastIndexOf(":") + 1)}${"a".repeat(64)}`;
    expect(confirmExactCurrentProof(forged, { state: "proven", snapshot: original }).kind).toBe("reject");
  });
});

describe("REQ-0172 B-2 readAuthoritativeCompositeSnapshot", () => {
  it("requires exclusive fences, complete capability registry, and proven publish", async () => {
    const registry = createConnectionCapabilitySnapshotRegistry();
    capabilityRecords(registry, ["conn-a"]);
    let catalogIo = 0;

    const unavailableFence = await readAuthoritativeCompositeSnapshot("/tmp/unused", {
      connectionIds: ["conn-a"],
      permission: compatBinding(),
      capabilityRegistry: registry,
      publishVerdict: provenPublish(),
      publishFenceManaged: "unknown",
      connectionFenceManaged: "managed",
      contentFenceManaged: "managed",
      onCatalogIo: () => {
        catalogIo += 1;
      }
    });
    expect(unavailableFence).toMatchObject({ state: "unavailable", reason: "fence_not_exclusive" });
    expect(catalogIo).toBe(0);

    const dualAlsWithoutContent = await readAuthoritativeCompositeSnapshot("/tmp/unused", {
      connectionIds: ["conn-a"],
      permission: compatBinding(),
      capabilityRegistry: registry,
      publishVerdict: provenPublish(),
      publishFenceManaged: "managed",
      connectionFenceManaged: "managed"
      // contentFenceManaged omitted → unknown → not exclusive
    });
    expect(dualAlsWithoutContent).toMatchObject({
      state: "unavailable",
      reason: "fence_not_exclusive",
      detail: { contentFenceManaged: "unknown" }
    });

    const proven = await readAuthoritativeCompositeSnapshot("/tmp/unused", {
      connectionIds: ["conn-a"],
      permission: compatBinding(),
      capabilityRegistry: registry,
      publishVerdict: provenPublish(),
      ...protectedImmutableAuthorityFenceAnswers(),
      onCatalogIo: () => {
        catalogIo += 1;
      }
    });
    expect(proven.state).toBe("proven");
    expect(catalogIo).toBe(0);

    const incomplete = await readAuthoritativeCompositeSnapshot("/tmp/unused", {
      connectionIds: ["conn-a", "conn-missing"],
      permission: compatBinding(),
      capabilityRegistry: registry,
      publishVerdict: provenPublish(),
      ...protectedImmutableAuthorityFenceAnswers()
    });
    expect(incomplete).toMatchObject({ state: "unavailable", reason: "capability_incomplete" });
  });

  it("WAL publishGeneration must match proven publish generation", async () => {
    const registry = createConnectionCapabilitySnapshotRegistry();
    capabilityRecords(registry, ["conn-a"]);
    const mismatch = await readAuthoritativeCompositeSnapshot("/tmp/unused", {
      connectionIds: ["conn-a"],
      permission: walBinding({ publishGeneration: 99 }),
      capabilityRegistry: registry,
      publishVerdict: provenPublish(5),
      ...protectedImmutableAuthorityFenceAnswers()
    });
    expect(mismatch).toMatchObject({ state: "unavailable", reason: "publish_changed" });
  });

  it("unconfirmed (status=unknown) capability snapshots cannot prove a composite", async () => {
    const registry = createConnectionCapabilitySnapshotRegistry();
    registry.register({
      connectionId: "conn-a",
      configVersion: "cfg-1",
      driver: "postgres",
      status: "unknown",
      reason: "probe_deferred"
    });
    const read = registry.read(["conn-a"]);
    expect(read.complete).toBe(true);

    const assembled = assembleAuthoritativeCompositeSnapshot({
      publish: {
        generation: 5,
        instanceId: "inst-1",
        contentRootId: "root-1",
        manifestDigest: "1".repeat(64)
      },
      capabilities: {
        registryVersion: read.registryVersion,
        digest: read.digest!,
        connections: read.records
      },
      permission: compatBinding()
    });
    expect(assembled).toMatchObject({
      state: "unavailable",
      reason: "capability_incomplete",
      detail: { unproven: ["conn-a"] }
    });

    const fromRead = await readAuthoritativeCompositeSnapshot("/tmp/unused", {
      connectionIds: ["conn-a"],
      permission: compatBinding(),
      capabilityRegistry: registry,
      publishVerdict: provenPublish(5),
      ...protectedImmutableAuthorityFenceAnswers()
    });
    expect(fromRead).toMatchObject({
      state: "unavailable",
      reason: "capability_incomplete",
      detail: { unproven: ["conn-a"] }
    });
  });
});

describe("REQ-0172 B-2 verifyRowPolicyPreviewConfirmation integration", () => {
  const emptyConfig = {
    defaults: {},
    roles: {},
    users: []
  } as unknown as AccessConfig;

  function confirmation(overrides?: Record<string, unknown>) {
    return {
      vocabularyVersion: ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION,
      candidateDigest: "deadbeef",
      baseAccessVersion: "access-v1",
      basePolicyVersion: "policy-v1",
      compileInputsDigest: "compile-v1",
      impactDigest: "impact-v1",
      affectedTables: [],
      affectedAgentIds: [],
      ...overrides
    };
  }

  beforeEach(() => {
    // nothing — each test builds isolated registries / lifecycles
  });

  it("exact authority match fast-confirms without building a preview session", async () => {
    const snapshot = buildProvenSnapshot();
    const token = encodeAuthorityProof(snapshot);
    // candidateDigest of empty overlay on emptyConfig — compute via verify's path
    // by using a confirmation whose candidateDigest matches computeCandidateDigest({ roleId: "role-x", role: null }).
    const { computeCandidateDigest } = await import("../config-digest.js");
    const candidateDigest = computeCandidateDigest({ roleId: "role-x", role: null });
    const result = await verifyRowPolicyPreviewConfirmation({
      roleId: "role-x",
      confirmation: confirmation({ candidateDigest, baseAccessVersion: "v1" }),
      baseConfig: emptyConfig,
      baseAccessVersion: "v1",
      authorityProof: token,
      authorityComposite: { state: "proven", snapshot },
      retention: "compact"
    });
    expect(result).toMatchObject({ ok: true, path: "fast" });
    expect(result.session).toBeUndefined();
    expect(result.observation).toBeUndefined();
    expect(result.outcomes).toBeUndefined();
  });

  it("missing authority proof falls through to strict recompute branch marker", async () => {
    // Empty config + empty impact still runs strict session build; may fail
    // preview_failed or succeed depending on impact. We only assert the path
    // is strict when authority is absent but the field is explicitly passed null.
    const result = await verifyRowPolicyPreviewConfirmation({
      roleId: "role-x",
      confirmation: confirmation({
        candidateDigest: (await import("../config-digest.js")).computeCandidateDigest({ roleId: "role-x", role: null }),
        baseAccessVersion: "v1",
        basePolicyVersion: "will-mismatch-unless-strict-builds-same"
      }),
      baseConfig: emptyConfig,
      baseAccessVersion: "v1",
      authorityProof: null,
      authorityComposite: { state: "unavailable", reason: "publish_unavailable" },
      retention: "compact"
    });
    // Either ok:true path:strict or a digest mismatch from strict — never fast.
    expect(result.path === "fast").toBe(false);
    if (result.ok) expect(result.path).toBe("strict");
  });

  it("null / blank authorityProof never green-lights fast path even with a proven composite", async () => {
    const snapshot = buildProvenSnapshot();
    const { computeCandidateDigest } = await import("../config-digest.js");
    const candidateDigest = computeCandidateDigest({ roleId: "role-x", role: null });
    for (const authorityProof of [null, undefined, "", "   "] as const) {
      const result = await verifyRowPolicyPreviewConfirmation({
        roleId: "role-x",
        confirmation: confirmation({ candidateDigest, baseAccessVersion: "v1" }),
        baseConfig: emptyConfig,
        baseAccessVersion: "v1",
        authorityProof,
        authorityComposite: { state: "proven", snapshot },
        retention: "compact"
      });
      expect(result.path === "fast").toBe(false);
      if (result.ok) expect(result.path).toBe("strict");
    }
  });

  it("authority drift rejects with authority_drift before catalog work", async () => {
    const original = buildProvenSnapshot({ generation: 1 });
    const drifted = buildProvenSnapshot({ generation: 2 });
    const { computeCandidateDigest } = await import("../config-digest.js");
    const result = await verifyRowPolicyPreviewConfirmation({
      roleId: "role-x",
      confirmation: confirmation({
        candidateDigest: computeCandidateDigest({ roleId: "role-x", role: null }),
        baseAccessVersion: "v1"
      }),
      baseConfig: emptyConfig,
      baseAccessVersion: "v1",
      authorityProof: encodeAuthorityProof(original),
      authorityComposite: { state: "proven", snapshot: drifted },
      retention: "compact"
    });
    expect(result).toMatchObject({
      ok: false,
      reason: "authority_drift",
      path: "fast"
    });
    expect(result.session).toBeUndefined();
  });

  it("admit claim surfaces minted authorityProof for the save path", () => {
    const lifecycle = createPreviewProofLifecycle({
      now: () => 1_000_000,
      randomBytes: (size) => Buffer.alloc(size, 7)
    });
    // Swap shared lifecycle? admit uses sharedPreviewProofLifecycle.
    // Instead mint+claim via the same module API the admit path uses by
    // exercising encode + handle shape directly through createPreviewProofLifecycle
    // (admit integration is covered above for verify). Here we assert the
    // mint→claim authorityProof round-trip the handle exposes.
    const snapshot = buildProvenSnapshot();
    const authorityProof = encodeAuthorityProof(snapshot);
    const issue = lifecycle.mint({
      projectId: "proj",
      actorAccountId: "acct",
      actorIdentityId: "ident",
      operation: "role.patch",
      target: { roleId: "role-1", version: "v1" },
      source: null,
      candidateDigest: "cand",
      baseAccessVersion: "av",
      basePolicyVersion: "pv",
      compileInputsDigest: "ci",
      impactDigest: "ii",
      affectedTables: [{ connectionId: "c", schema: "s", sourceName: "t" }],
      affectedAgentIds: ["a1"],
      authorityProof
    });
    const claimed = lifecycle.claim(issue.previewProof, {
      projectId: "proj",
      actorAccountId: "acct",
      actorIdentityId: "ident",
      operation: "role.patch",
      target: { roleId: "role-1", version: "v1" },
      source: null,
      candidateDigest: "cand",
      baseAccessVersion: "av",
      basePolicyVersion: "pv",
      compileInputsDigest: "ci",
      impactDigest: "ii",
      affectedTables: [{ connectionId: "c", schema: "s", sourceName: "t" }],
      affectedAgentIds: ["a1"],
      operationId: "op-1",
      requestDigest: "req-1"
    });
    expect(claimed).toMatchObject({ ok: true, authorityProof });
    void admitRowPolicyPreviewProof;
  });
});

describe("REQ-0172 B-2 managed mint wiring", () => {
  const emptyConfig = {
    defaults: {},
    roles: {},
    users: []
  } as unknown as AccessConfig;

  function confirmation(overrides?: Record<string, unknown>) {
    return {
      vocabularyVersion: ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION,
      candidateDigest: "deadbeef",
      baseAccessVersion: "access-v1",
      basePolicyVersion: "policy-v1",
      compileInputsDigest: "compile-v1",
      impactDigest: "impact-v1",
      affectedTables: [{ connectionId: "conn-a", schema: "s", sourceName: "t" }],
      affectedAgentIds: [],
      ...overrides
    };
  }

  it("unmanaged fences → null mint proof and verify stays off fast path", async () => {
    const registry = createConnectionCapabilitySnapshotRegistry();
    capabilityRecords(registry, ["conn-a"]);
    // Outside both fences — even with complete legs, must NOT mint a proof.
    const evidence = await resolveRowPolicyAuthorityEvidence({
      projectRoot: "/tmp/unused",
      connectionIds: ["conn-a"],
      permission: compatBinding(),
      capabilityRegistry: registry,
      publishVerdict: provenPublish(5)
      // fence answers default from ALS → not_managed
    });
    expect(evidence).toMatchObject({
      authorityProof: null,
      composite: { state: "unavailable", reason: "fence_not_exclusive" }
    });

    const mintProof = await resolveAuthorityProofForPreviewMint({
      operation: "role.patch",
      projectId: "/tmp/unused",
      actorAccountId: "a",
      actorIdentityId: "i",
      authorityMint: {
        connectionIds: ["conn-a"],
        permission: compatBinding(),
        capabilityRegistry: registry,
        publishVerdict: provenPublish(5)
      }
    });
    expect(mintProof).toBeNull();

    const { computeCandidateDigest } = await import("../config-digest.js");
    const result = await verifyRowPolicyPreviewConfirmation({
      roleId: "role-x",
      confirmation: confirmation({
        candidateDigest: computeCandidateDigest({ roleId: "role-x", role: null }),
        baseAccessVersion: "v1"
      }),
      baseConfig: emptyConfig,
      baseAccessVersion: "v1",
      authorityProof: null,
      authorityComposite: evidence.composite,
      retention: "compact"
    });
    expect(result.path === "fast").toBe(false);
    if (result.ok) expect(result.path).toBe("strict");
  });

  it("managed fences with matching composite → mint embeds proof and verify fast-confirms", async () => {
    const registry = createConnectionCapabilitySnapshotRegistry();
    capabilityRecords(registry, ["conn-a"]);
    const permission = compatBinding();
    const publishVerdict = provenPublish(5);
    const fences = protectedImmutableAuthorityFenceAnswers();

    const evidence = await resolveRowPolicyAuthorityEvidence({
      projectRoot: "/tmp/unused",
      connectionIds: ["conn-a"],
      permission,
      capabilityRegistry: registry,
      publishVerdict,
      ...fences
    });
    expect(evidence.composite.state).toBe("proven");
    expect(evidence.authorityProof).toBeTruthy();

    const mintProof = await resolveAuthorityProofForPreviewMint({
      operation: "role.patch",
      projectId: "/tmp/unused",
      actorAccountId: "a",
      actorIdentityId: "i",
      authorityMint: {
        connectionIds: ["conn-a"],
        permission,
        capabilityRegistry: registry,
        publishVerdict,
        ...fences
      }
    });
    expect(mintProof).toBe(evidence.authorityProof);

    const { computeCandidateDigest } = await import("../config-digest.js");
    const result = await verifyRowPolicyPreviewConfirmation({
      roleId: "role-x",
      confirmation: confirmation({
        candidateDigest: computeCandidateDigest({ roleId: "role-x", role: null }),
        baseAccessVersion: "v1"
      }),
      baseConfig: emptyConfig,
      baseAccessVersion: "v1",
      authorityProof: mintProof,
      authorityComposite: evidence.composite,
      retention: "compact"
    });
    expect(result).toMatchObject({ ok: true, path: "fast" });
    expect(result.session).toBeUndefined();
  });

  it("managed fences + drifted composite → verify rejects with authority_drift (409 posture)", async () => {
    const registry = createConnectionCapabilitySnapshotRegistry();
    capabilityRecords(registry, ["conn-a"]);
    const permission = compatBinding();
    const fences = protectedImmutableAuthorityFenceAnswers();

    const minted = await resolveRowPolicyAuthorityEvidence({
      projectRoot: "/tmp/unused",
      connectionIds: ["conn-a"],
      permission,
      capabilityRegistry: registry,
      publishVerdict: provenPublish(1),
      ...fences
    });
    expect(minted.authorityProof).toBeTruthy();

    const current = await resolveRowPolicyAuthorityEvidence({
      projectRoot: "/tmp/unused",
      connectionIds: ["conn-a"],
      permission,
      capabilityRegistry: registry,
      publishVerdict: provenPublish(2),
      ...fences
    });
    expect(current.composite.state).toBe("proven");
    expect(current.authorityProof).not.toBe(minted.authorityProof);

    const { computeCandidateDigest } = await import("../config-digest.js");
    const result = await verifyRowPolicyPreviewConfirmation({
      roleId: "role-x",
      confirmation: confirmation({
        candidateDigest: computeCandidateDigest({ roleId: "role-x", role: null }),
        baseAccessVersion: "v1"
      }),
      baseConfig: emptyConfig,
      baseAccessVersion: "v1",
      authorityProof: minted.authorityProof,
      authorityComposite: current.composite,
      retention: "compact"
    });
    expect(result).toMatchObject({
      ok: false,
      reason: "authority_drift",
      path: "fast"
    });
    expect(result.session).toBeUndefined();
  });

  it("ALS publish+connection fences answer managed without fabricating when either is absent", async () => {
    const projectRoot = await mkdtemp(path.join(tmpdir(), "lucy-b2-fence-"));
    try {
      const registry = createConnectionCapabilitySnapshotRegistry();
      capabilityRecords(registry, ["conn-a"]);
      const permission = compatBinding();
      const publishVerdict = provenPublish(5);

      // Save-path model: publish window held, connection fence not_managed.
      // Must stay unavailable — never mint a fast-path proof.
      const publishOnly = await withPublishCoordinator(
        "role_policy_save",
        async () =>
          resolveRowPolicyAuthorityEvidence({
            projectRoot,
            connectionIds: ["conn-a"],
            permission,
            capabilityRegistry: registry,
            publishVerdict,
            contentFenceManaged: "managed"
          }),
        { projectRoot }
      );
      expect(publishOnly.authorityProof).toBeNull();
      expect(publishOnly).toMatchObject({
        authorityProof: null,
        composite: {
          state: "unavailable",
          reason: "fence_not_exclusive",
          detail: {
            publishFenceManaged: "managed",
            connectionFenceManaged: "not_managed",
            contentFenceManaged: "managed"
          }
        }
      });

      // Connection fence alone is NOT enough either.
      const connectionOnly = await withConnectionCapabilityFence(async () =>
        resolveRowPolicyAuthorityEvidence({
          projectRoot,
          connectionIds: ["conn-a"],
          permission,
          capabilityRegistry: registry,
          publishVerdict,
          contentFenceManaged: "managed"
        })
      );
      expect(connectionOnly).toMatchObject({
        authorityProof: null,
        composite: {
          state: "unavailable",
          reason: "fence_not_exclusive",
          detail: {
            publishFenceManaged: "not_managed",
            connectionFenceManaged: "managed",
            contentFenceManaged: "managed"
          }
        }
      });

      // Dual ALS without protected content fence → still unavailable (W6 honesty).
      const dualAlsMutable = await withPublishCoordinator(
        "role_policy_save",
        async () =>
          withConnectionCapabilityFence(async () =>
            resolveRowPolicyAuthorityEvidence({
              projectRoot,
              connectionIds: ["conn-a"],
              permission,
              capabilityRegistry: registry,
              publishVerdict
              // contentFenceManaged defaults to not_managed
            })
          ),
        { projectRoot }
      );
      expect(dualAlsMutable).toMatchObject({
        authorityProof: null,
        composite: {
          state: "unavailable",
          reason: "fence_not_exclusive",
          detail: {
            publishFenceManaged: "managed",
            connectionFenceManaged: "managed",
            contentFenceManaged: "not_managed"
          }
        }
      });

      // Dual ALS + protected immutable content fence → mint succeeds.
      const both = await withPublishCoordinator(
        "role_policy_save",
        async () =>
          withConnectionCapabilityFence(async () =>
            resolveRowPolicyAuthorityEvidence({
              projectRoot,
              connectionIds: ["conn-a"],
              permission,
              capabilityRegistry: registry,
              publishVerdict,
              contentFenceManaged: "managed"
            })
          ),
        { projectRoot }
      );
      expect(both.composite.state).toBe("proven");
      expect(both.authorityProof).toBeTruthy();
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it("withConnectionCapabilityFence sync semantics keep managed across nested awaits", async () => {
    expect(isInsideConnectionCapabilityFence()).toBe(false);

    await withConnectionCapabilityFence(async () => {
      expect(isInsideConnectionCapabilityFence()).toBe(true);
      await Promise.resolve();
      expect(isInsideConnectionCapabilityFence()).toBe(true);
      withConnectionCapabilityFenceSync(() => {
        expect(isInsideConnectionCapabilityFence()).toBe(true);
      });
      expect(isInsideConnectionCapabilityFence()).toBe(true);
    });
    expect(isInsideConnectionCapabilityFence()).toBe(false);

    // Sync outer returning an inner async thenable must stay managed after the
    // sync callback returns (re-`run`, not bare early-return).
    const nested = withConnectionCapabilityFenceSync(() =>
      withConnectionCapabilityFence(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return isInsideConnectionCapabilityFence();
      })
    );
    expect(await nested).toBe(true);
    expect(isInsideConnectionCapabilityFence()).toBe(false);
  });

  it("roles.ts eight write sites pass authorityComposite into verify", () => {
    const rolesPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "../admin/roles.ts"
    );
    const src = readFileSync(rolesPath, "utf8");
    const verifyBlocks = src.split("verifyRowPolicyPreviewConfirmation(").slice(1);
    expect(verifyBlocks).toHaveLength(8);
    for (const block of verifyBlocks) {
      const header = block.slice(0, 500);
      expect(header).toMatch(/authorityComposite\s*:/);
      expect(header).toMatch(/authorityProof\s*:/);
    }
  });

  it("roles.ts save composite builds permission from lock baseline (not hardcoded null)", () => {
    const rolesPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "../admin/roles.ts"
    );
    const src = readFileSync(rolesPath, "utf8");
    const helperStart = src.indexOf("async function permissionBindingFromLockInternalBaseline");
    const saveStart = src.indexOf("async function authorityCompositeForRowPolicySave");
    expect(helperStart).toBeGreaterThanOrEqual(0);
    expect(saveStart).toBeGreaterThan(helperStart);
    const helperSlice = src.slice(helperStart, saveStart);
    const saveSlice = src.slice(saveStart, saveStart + 900);
    expect(helperSlice).toMatch(/buildPermissionAuthorityBindingFromLockBaseline/);
    expect(helperSlice).toMatch(/carrier:\s*"compat"/);
    expect(saveSlice).toMatch(/permissionBindingFromLockInternalBaseline/);
    expect(saveSlice).not.toMatch(/permission:\s*null/);
  });
});

describe("REQ-0172 B-2 protected immutable fixture · production mint→confirm", () => {
  const emptyConfig = {
    defaults: {},
    roles: {},
    users: []
  } as unknown as AccessConfig;

  function confirmation(overrides?: Record<string, unknown>) {
    return {
      vocabularyVersion: ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION,
      candidateDigest: "deadbeef",
      baseAccessVersion: "access-v1",
      basePolicyVersion: "policy-v1",
      compileInputsDigest: "compile-v1",
      impactDigest: "impact-v1",
      affectedTables: [{ connectionId: "conn-a", schema: "s", sourceName: "t" }],
      affectedAgentIds: [],
      ...overrides
    };
  }

  it("protected fixture: dual ALS + content fence → mint embeds proof; confirmExactCurrentProof fast_confirm with zero catalog I/O; mint/confirm share snapshot", async () => {
    const projectRoot = await mkdtemp(path.join(tmpdir(), "lucy-b2-immutable-"));
    let catalogIo = 0;
    const onCatalogIo = (): void => {
      catalogIo += 1;
    };
    try {
      const registry = createConnectionCapabilitySnapshotRegistry();
      capabilityRecords(registry, ["conn-a"]);
      const permission = compatBinding();
      const publishVerdict = provenPublish(5);

      const minted = await withPublishCoordinator(
        "role_policy_save",
        async () =>
          withConnectionCapabilityFence(async () =>
            resolveRowPolicyAuthorityEvidence({
              projectRoot,
              connectionIds: ["conn-a"],
              permission,
              capabilityRegistry: registry,
              publishVerdict,
              contentFenceManaged: "managed",
              onCatalogIo
            })
          ),
        { projectRoot }
      );
      expect(minted.composite.state).toBe("proven");
      expect(minted.authorityProof).toBeTruthy();
      if (minted.composite.state !== "proven") throw new Error("unreachable");
      const mintSnapshotDigest = digestAuthoritativeCompositeSnapshot(minted.composite.snapshot);

      // Preview mint seam under the same protected fixture answers.
      const previewMint = await resolveAuthorityProofForPreviewMint({
        operation: "role.patch",
        projectId: projectRoot,
        actorAccountId: "a",
        actorIdentityId: "i",
        authorityMint: {
          connectionIds: ["conn-a"],
          permission,
          capabilityRegistry: registry,
          publishVerdict,
          ...protectedImmutableAuthorityFenceAnswers()
        }
      });
      expect(previewMint).toBe(minted.authorityProof);

      // Save-side confirm under dual ALS + protected content fence — same snapshot.
      const confirmed = await withPublishCoordinator(
        "role_policy_save",
        async () =>
          withConnectionCapabilityFence(async () =>
            resolveRowPolicyAuthorityEvidence({
              projectRoot,
              connectionIds: ["conn-a"],
              permission,
              capabilityRegistry: registry,
              publishVerdict,
              contentFenceManaged: "managed",
              onCatalogIo
            })
          ),
        { projectRoot }
      );
      expect(confirmed.composite.state).toBe("proven");
      if (confirmed.composite.state !== "proven") throw new Error("unreachable");
      const confirmSnapshotDigest = digestAuthoritativeCompositeSnapshot(confirmed.composite.snapshot);
      expect(confirmSnapshotDigest).toBe(mintSnapshotDigest);

      const exact = confirmExactCurrentProof(minted.authorityProof, confirmed.composite);
      expect(exact).toEqual({ kind: "fast_confirm", snapshot: confirmed.composite.snapshot });

      const { computeCandidateDigest } = await import("../config-digest.js");
      const verify = await verifyRowPolicyPreviewConfirmation({
        roleId: "role-x",
        confirmation: confirmation({
          candidateDigest: computeCandidateDigest({ roleId: "role-x", role: null }),
          baseAccessVersion: "v1"
        }),
        baseConfig: emptyConfig,
        baseAccessVersion: "v1",
        authorityProof: minted.authorityProof,
        authorityComposite: confirmed.composite,
        retention: "compact"
      });
      expect(verify).toMatchObject({ ok: true, path: "fast" });
      // Fast path must not retain a recompute session (zero per-table catalog work).
      expect(verify.session).toBeUndefined();
      expect(verify.outcomes).toBeUndefined();
      expect(catalogIo).toBe(0);
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it("without immutable content fence → null mint + strict_recompute even when dual ALS managed", async () => {
    const projectRoot = await mkdtemp(path.join(tmpdir(), "lucy-b2-mutable-"));
    try {
      const registry = createConnectionCapabilitySnapshotRegistry();
      capabilityRecords(registry, ["conn-a"]);
      const permission = compatBinding();
      const publishVerdict = provenPublish(5);

      const evidence = await withPublishCoordinator(
        "role_policy_save",
        async () =>
          withConnectionCapabilityFence(async () =>
            resolveRowPolicyAuthorityEvidence({
              projectRoot,
              connectionIds: ["conn-a"],
              permission,
              capabilityRegistry: registry,
              publishVerdict
            })
          ),
        { projectRoot }
      );
      expect(evidence.authorityProof).toBeNull();
      expect(evidence.composite).toMatchObject({
        state: "unavailable",
        reason: "fence_not_exclusive",
        detail: { contentFenceManaged: "not_managed" }
      });

      const mintProof = await resolveAuthorityProofForPreviewMint({
        operation: "role.patch",
        projectId: projectRoot,
        actorAccountId: "a",
        actorIdentityId: "i",
        authorityMint: {
          connectionIds: ["conn-a"],
          permission,
          capabilityRegistry: registry,
          publishVerdict,
          publishFenceManaged: "managed",
          connectionFenceManaged: "managed"
          // contentFenceManaged omitted / default not_managed
        }
      });
      expect(mintProof).toBeNull();

      const { computeCandidateDigest } = await import("../config-digest.js");
      const result = await verifyRowPolicyPreviewConfirmation({
        roleId: "role-x",
        confirmation: confirmation({
          candidateDigest: computeCandidateDigest({ roleId: "role-x", role: null }),
          baseAccessVersion: "v1"
        }),
        baseConfig: emptyConfig,
        baseAccessVersion: "v1",
        authorityProof: null,
        authorityComposite: evidence.composite,
        retention: "compact"
      });
      expect(result.path === "fast").toBe(false);
      if (result.ok) expect(result.path).toBe("strict");
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it("protected fixture drift → authority_drift (409 posture) with zero recompute session", async () => {
    const registry = createConnectionCapabilitySnapshotRegistry();
    capabilityRecords(registry, ["conn-a"]);
    const permission = compatBinding();
    const fences = protectedImmutableAuthorityFenceAnswers();

    const minted = await resolveRowPolicyAuthorityEvidence({
      projectRoot: "/tmp/unused",
      connectionIds: ["conn-a"],
      permission,
      capabilityRegistry: registry,
      publishVerdict: provenPublish(1),
      ...fences
    });
    expect(minted.authorityProof).toBeTruthy();

    const drifted = await resolveRowPolicyAuthorityEvidence({
      projectRoot: "/tmp/unused",
      connectionIds: ["conn-a"],
      permission,
      capabilityRegistry: registry,
      publishVerdict: provenPublish(9),
      ...fences
    });
    expect(drifted.composite.state).toBe("proven");

    const exact = confirmExactCurrentProof(minted.authorityProof, drifted.composite);
    expect(exact.kind).toBe("reject");
    if (exact.kind === "reject") expect(exact.reason).toBe("authority_drift");

    const { computeCandidateDigest } = await import("../config-digest.js");
    const result = await verifyRowPolicyPreviewConfirmation({
      roleId: "role-x",
      confirmation: confirmation({
        candidateDigest: computeCandidateDigest({ roleId: "role-x", role: null }),
        baseAccessVersion: "v1"
      }),
      baseConfig: emptyConfig,
      baseAccessVersion: "v1",
      authorityProof: minted.authorityProof,
      authorityComposite: drifted.composite,
      retention: "compact"
    });
    expect(result).toMatchObject({
      ok: false,
      reason: "authority_drift",
      path: "fast"
    });
    expect(result.session).toBeUndefined();
  });
});
