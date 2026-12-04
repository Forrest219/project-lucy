/**
 * REQ-0172 B-2 — fast-path authoritative composite generation.
 *
 * Authority: docs/specs/lucy-20261202-wide-role-cartesian-elimination-spec.md
 * 「快路径权威代次（B-2）」; Plan W2d; Gate G-172-B2.
 *
 * Inside the publish / connection write fence the control plane reads a small
 * composite snapshot:
 *   - semantic publish: PublishBaseline.generation + project/content-root
 *     identity + verified publish manifest digest (via publish-authority);
 *   - connection capability: fence-registered per-connection snapshot
 *     version + digest (see connection-capability-snapshot.ts);
 *   - permission carrier: compat (access.yaml CAS / content / role·agent /
 *     template / enabled tables / tool classification) OR WAL (confirmed
 *     policyRev / rowPolicyTemplateRev / catalogRev·publish gen / enabled
 *     tables / role·agent constraints).
 *
 * Fast path (`confirmExactCurrentProof`) only when EVERY dependency proves an
 * immutable version under those fences; otherwise strict recompute. Known
 * drift → reject (route maps to 409 ROW_POLICY_PREVIEW_REQUIRED) with zero
 * write / revoke intent. Fast path takes only the small authority records —
 * zero per-table catalog I/O.
 *
 * Host-editable content trees, read-side caches, TTL, mtime, async watchers
 * and bare `sourceMapVersion` never alone prove authority. Holding publish /
 * connection ALS locks also cannot alone turn externally writable content into
 * an immutable generation — mint additionally requires
 * {@link answerContentFenceManaged} = `managed` (protected fixture or a real
 * content-fence producer). Absent that answer, evidence stays
 * `fence_not_exclusive` and save takes strict recompute.
 */

import { sha256Hex, stableJson } from "../config-digest.js";
import {
  comparePublishAuthority,
  expectationFromProof,
  readPublishAuthority,
  type PublishAuthorityExpectation,
  type PublishAuthorityReadOptions,
  type PublishAuthorityVerdict
} from "../publish-authority.js";
import { isInsidePublishCoordinator } from "../publish-coordinator.js";
import { isInsideConnectionCapabilityFence } from "./connection-capability-fence.js";
import {
  sharedConnectionCapabilitySnapshotRegistry,
  type ConnectionCapabilitySnapshotRecord,
  type ConnectionCapabilitySnapshotRegistry
} from "./connection-capability-snapshot.js";

export const AUTHORITY_COMPOSITE_VOCABULARY = "v0.40-authority-composite-1";

/** Compat carrier binding — lock-internal access.yaml authority. */
export interface CompatAuthorityBinding {
  carrier: "compat";
  /** access.yaml CAS / object version read inside the write fence. */
  accessCasVersion: string;
  /** Full access content digest (computeAccessConfigDigest). */
  accessContentDigest: string;
  /** Digest of the role / Agent constraint inputs that bound the preview. */
  rolesAgentsDigest: string;
  /** Referenced row-policy template digest. */
  templateDigest: string;
  enabledTablesDigest: string;
  toolClassificationVersion: string;
}

/**
 * WAL carrier binding — confirmed policy revision authority.
 * External catalog inputs are verified separately (not folded into this
 * binding's equality alone).
 */
export interface WalAuthorityBinding {
  carrier: "wal";
  /** Confirmed (runtime-acked) policy revision. */
  policyRev: number;
  rowPolicyTemplateRev: number;
  /** Catalog revision and/or verified publish generation. */
  catalogRev: number;
  /** Verified publish generation mirrored into the WAL deps (0 when absent). */
  publishGeneration: number;
  enabledTablesDigest: string;
  rolesAgentsDigest: string;
}

export type PermissionAuthorityBinding = CompatAuthorityBinding | WalAuthorityBinding;

/** Semantic publish leg of the composite (proven only). */
export interface PublishAuthorityBinding {
  generation: number;
  instanceId: string;
  contentRootId: string;
  manifestDigest: string;
}

/** Capability leg — only when every required connection has a registered snapshot. */
export interface CapabilityAuthorityBinding {
  registryVersion: number;
  digest: string;
  connections: readonly ConnectionCapabilitySnapshotRecord[];
}

/**
 * Fully-proven composite snapshot. Every leg present. This is the ONLY shape
 * that may back a fast confirm.
 */
export interface AuthoritativeCompositeSnapshot {
  vocabulary: typeof AUTHORITY_COMPOSITE_VOCABULARY;
  publish: PublishAuthorityBinding;
  capabilities: CapabilityAuthorityBinding;
  permission: PermissionAuthorityBinding;
}

export type AuthoritativeCompositeUnavailableReason =
  | "publish_unavailable"
  | "publish_changed"
  | "capability_incomplete"
  | "capability_empty"
  | "permission_incomplete"
  | "fence_not_exclusive";

export interface AuthoritativeCompositeUnavailable {
  state: "unavailable";
  reason: AuthoritativeCompositeUnavailableReason;
  detail?: Record<string, unknown>;
}

export type AuthoritativeCompositeVerdict =
  | { state: "proven"; snapshot: AuthoritativeCompositeSnapshot }
  | AuthoritativeCompositeUnavailable;

/** Outcomes of {@link confirmExactCurrentProof}. */
export type ConfirmExactCurrentProofResult =
  | { kind: "fast_confirm"; snapshot: AuthoritativeCompositeSnapshot }
  | { kind: "strict_recompute"; reason: "missing_proof" | "incomplete_evidence"; detail?: Record<string, unknown> }
  | { kind: "reject"; reason: "authority_drift" | "tampered"; detail?: Record<string, unknown> };

export interface ReadAuthoritativeCompositeOptions {
  /** Connection ids that participated in the preview impact surface. */
  connectionIds: readonly string[];
  /** Fence-owned permission carrier binding (compat or WAL). */
  permission: PermissionAuthorityBinding;
  /**
   * Optional publish-authority read options (exact contentPaths under the
   * fence). Defaults to a fresh resolve inside readPublishAuthority.
   */
  publish?: PublishAuthorityReadOptions;
  /** Injected capability registry (tests). Defaults to the process registry. */
  capabilityRegistry?: ConnectionCapabilitySnapshotRegistry;
  /**
   * Fence-management answer for the publish leg. Required for a proven
   * composite: absence / unknown / not_managed → unavailable (strict).
   */
  publishFenceManaged?: "managed" | "not_managed" | "unknown";
  /**
   * Fence-management answer for the connection capability leg. Same rules.
   */
  connectionFenceManaged?: "managed" | "not_managed" | "unknown";
  /**
   * Content-fence answer: the covered content root is exclusively managed as
   * an immutable generation (protected fixture or publish content-fence
   * producer). ALS publish/connection locks alone never invent this.
   */
  contentFenceManaged?: "managed" | "not_managed" | "unknown";
  /**
   * Optional pre-read publish verdict (when the fence owner already holds one).
   * When omitted, this module reads via {@link readPublishAuthority}.
   */
  publishVerdict?: PublishAuthorityVerdict;
  /**
   * Catalog I/O counter hook — fast path MUST NOT invoke this. Strict
   * recompute paths elsewhere own per-table reads.
   */
  onCatalogIo?: () => void;
}

function nonEmpty(raw: unknown): string | undefined {
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

function assertCompatBinding(binding: CompatAuthorityBinding): CompatAuthorityBinding | null {
  const accessCasVersion = nonEmpty(binding.accessCasVersion);
  const accessContentDigest = nonEmpty(binding.accessContentDigest);
  const rolesAgentsDigest = nonEmpty(binding.rolesAgentsDigest);
  const templateDigest = nonEmpty(binding.templateDigest);
  const enabledTablesDigest = nonEmpty(binding.enabledTablesDigest);
  const toolClassificationVersion = nonEmpty(binding.toolClassificationVersion);
  if (
    !accessCasVersion ||
    !accessContentDigest ||
    !rolesAgentsDigest ||
    !templateDigest ||
    !enabledTablesDigest ||
    !toolClassificationVersion
  ) {
    return null;
  }
  return {
    carrier: "compat",
    accessCasVersion,
    accessContentDigest,
    rolesAgentsDigest,
    templateDigest,
    enabledTablesDigest,
    toolClassificationVersion
  };
}

function assertWalBinding(binding: WalAuthorityBinding): WalAuthorityBinding | null {
  const enabledTablesDigest = nonEmpty(binding.enabledTablesDigest);
  const rolesAgentsDigest = nonEmpty(binding.rolesAgentsDigest);
  if (!enabledTablesDigest || !rolesAgentsDigest) return null;
  for (const field of ["policyRev", "rowPolicyTemplateRev", "catalogRev", "publishGeneration"] as const) {
    const value = binding[field];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  }
  if (binding.policyRev < 1) return null;
  return {
    carrier: "wal",
    policyRev: binding.policyRev,
    rowPolicyTemplateRev: binding.rowPolicyTemplateRev,
    catalogRev: binding.catalogRev,
    publishGeneration: binding.publishGeneration,
    enabledTablesDigest,
    rolesAgentsDigest
  };
}

/** Normalize + validate a permission carrier binding. Null = incomplete. */
export function normalizePermissionAuthorityBinding(
  binding: PermissionAuthorityBinding | null | undefined
): PermissionAuthorityBinding | null {
  if (!binding || typeof binding !== "object") return null;
  if (binding.carrier === "compat") return assertCompatBinding(binding);
  if (binding.carrier === "wal") return assertWalBinding(binding);
  return null;
}

/** Canonical digest of a proven composite — the B-1 `authorityProof` token. */
export function digestAuthoritativeCompositeSnapshot(snapshot: AuthoritativeCompositeSnapshot): string {
  const capabilityConnections = [...snapshot.capabilities.connections]
    .map((record) => ({
      connectionId: record.connectionId,
      snapshotVersion: record.snapshotVersion,
      digest: record.digest
    }))
    .sort((a, b) => a.connectionId.localeCompare(b.connectionId));
  return sha256Hex(
    stableJson({
      vocabulary: AUTHORITY_COMPOSITE_VOCABULARY,
      publish: {
        generation: snapshot.publish.generation,
        instanceId: snapshot.publish.instanceId,
        contentRootId: snapshot.publish.contentRootId,
        manifestDigest: snapshot.publish.manifestDigest
      },
      capabilities: {
        registryVersion: snapshot.capabilities.registryVersion,
        digest: snapshot.capabilities.digest,
        connections: capabilityConnections
      },
      permission: snapshot.permission
    })
  );
}

/** Encode a proven snapshot as the server-held `authorityProof` string. */
export function encodeAuthorityProof(snapshot: AuthoritativeCompositeSnapshot): string {
  // Use `:` — vocabulary itself contains `.` (e.g. `v0.40-…`).
  return `${AUTHORITY_COMPOSITE_VOCABULARY}:${digestAuthoritativeCompositeSnapshot(snapshot)}`;
}

export function parseAuthorityProofToken(raw: string | null | undefined): {
  vocabulary: string;
  digest: string;
} | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const trimmed = raw.trim();
  const separator = trimmed.indexOf(":");
  if (separator <= 0 || separator === trimmed.length - 1) return null;
  const vocabulary = trimmed.slice(0, separator);
  const digest = trimmed.slice(separator + 1);
  if (vocabulary !== AUTHORITY_COMPOSITE_VOCABULARY) return null;
  if (!/^[0-9a-f]{64}$/.test(digest)) return null;
  return { vocabulary, digest };
}

/**
 * Build a proven composite from already-verified legs. Returns unavailable
 * when any leg is missing — never fabricates.
 */
export function assembleAuthoritativeCompositeSnapshot(input: {
  publish: PublishAuthorityBinding | null | undefined;
  capabilities: CapabilityAuthorityBinding | null | undefined;
  permission: PermissionAuthorityBinding | null | undefined;
}): AuthoritativeCompositeVerdict {
  const permission = normalizePermissionAuthorityBinding(input.permission ?? null);
  if (!permission) {
    return { state: "unavailable", reason: "permission_incomplete" };
  }
  if (!input.publish) {
    return { state: "unavailable", reason: "publish_unavailable" };
  }
  if (!input.capabilities || !input.capabilities.digest || input.capabilities.connections.length === 0) {
    return {
      state: "unavailable",
      reason: input.capabilities && input.capabilities.connections.length === 0 ? "capability_empty" : "capability_incomplete"
    };
  }
  // Plan W2d / Spec B-2: unconfirmed capability snapshots cannot back a fast
  // path — status must be fence-proven for every participating connection.
  const unproven = input.capabilities.connections
    .filter((record) => record.status !== "proven")
    .map((record) => record.connectionId);
  if (unproven.length > 0) {
    return {
      state: "unavailable",
      reason: "capability_incomplete",
      detail: { unproven }
    };
  }
  return {
    state: "proven",
    snapshot: {
      vocabulary: AUTHORITY_COMPOSITE_VOCABULARY,
      publish: input.publish,
      capabilities: {
        registryVersion: input.capabilities.registryVersion,
        digest: input.capabilities.digest,
        connections: input.capabilities.connections
      },
      permission
    }
  };
}

/**
 * Read the authoritative composite snapshot INSIDE the write fence.
 *
 * Zero per-table catalog I/O: only publish-authority small records, the
 * capability registry, and the caller-supplied permission binding.
 */
export async function readAuthoritativeCompositeSnapshot(
  projectRoot: string,
  options: ReadAuthoritativeCompositeOptions
): Promise<AuthoritativeCompositeVerdict> {
  // Fast-path contract: callers must not touch per-table catalog I/O here.
  // `onCatalogIo` exists so tests can assert it is never invoked.
  void options.onCatalogIo;

  if (
    options.publishFenceManaged !== "managed" ||
    options.connectionFenceManaged !== "managed" ||
    options.contentFenceManaged !== "managed"
  ) {
    return {
      state: "unavailable",
      reason: "fence_not_exclusive",
      detail: {
        publishFenceManaged: options.publishFenceManaged ?? "unknown",
        connectionFenceManaged: options.connectionFenceManaged ?? "unknown",
        contentFenceManaged: options.contentFenceManaged ?? "unknown"
      }
    };
  }

  const permission = normalizePermissionAuthorityBinding(options.permission);
  if (!permission) {
    return { state: "unavailable", reason: "permission_incomplete" };
  }

  const registry = options.capabilityRegistry ?? sharedConnectionCapabilitySnapshotRegistry;
  const capabilityRead = registry.read(options.connectionIds);
  if (!capabilityRead.complete || !capabilityRead.digest) {
    return {
      state: "unavailable",
      reason: options.connectionIds.length === 0 ? "capability_empty" : "capability_incomplete",
      detail: { missing: capabilityRead.missing }
    };
  }
  const unproven = capabilityRead.records
    .filter((record) => record.status !== "proven")
    .map((record) => record.connectionId);
  if (unproven.length > 0) {
    return {
      state: "unavailable",
      reason: "capability_incomplete",
      detail: { unproven }
    };
  }

  const publishVerdict =
    options.publishVerdict ?? (await readPublishAuthority(projectRoot, options.publish));
  if (publishVerdict.state !== "proven") {
    return {
      state: "unavailable",
      reason: "publish_unavailable",
      detail: { publishReason: publishVerdict.reason }
    };
  }

  // WAL carrier separately mirrors publish generation when present.
  if (permission.carrier === "wal" && permission.publishGeneration > 0) {
    if (permission.publishGeneration !== publishVerdict.generation) {
      return {
        state: "unavailable",
        reason: "publish_changed",
        detail: {
          walPublishGeneration: permission.publishGeneration,
          provenGeneration: publishVerdict.generation
        }
      };
    }
  }

  return assembleAuthoritativeCompositeSnapshot({
    publish: {
      generation: publishVerdict.generation,
      instanceId: publishVerdict.instanceId,
      contentRootId: publishVerdict.contentRootId,
      manifestDigest: publishVerdict.manifestDigest
    },
    capabilities: {
      registryVersion: capabilityRead.registryVersion,
      digest: capabilityRead.digest,
      connections: capabilityRead.records
    },
    permission
  });
}

/**
 * Capture a mint-time authority proof token from a proven composite.
 * Returns null when the composite cannot be proven (mint stays authority-less
 * → save takes strict recompute).
 */
export function mintAuthorityProofFromSnapshot(
  verdict: AuthoritativeCompositeVerdict
): string | null {
  if (verdict.state !== "proven") return null;
  return encodeAuthorityProof(verdict.snapshot);
}

/**
 * Spec pseudo-code `confirmExactCurrentProof` — compare the minted authority
 * proof against the fence-fresh composite. Zero per-table catalog I/O.
 *
 * - missing / unparseable minted proof → strict_recompute
 * - current composite unavailable → strict_recompute (incomplete evidence)
 * - exact digest match → fast_confirm
 * - both proven but digests differ → reject (drift / tamper)
 */
export function confirmExactCurrentProof(
  mintedAuthorityProof: string | null | undefined,
  current: AuthoritativeCompositeVerdict
): ConfirmExactCurrentProofResult {
  const parsed = parseAuthorityProofToken(mintedAuthorityProof ?? null);
  if (!parsed) {
    return { kind: "strict_recompute", reason: "missing_proof" };
  }
  if (current.state !== "proven") {
    return {
      kind: "strict_recompute",
      reason: "incomplete_evidence",
      detail: { currentReason: current.reason, ...(current.detail ?? {}) }
    };
  }
  const currentDigest = digestAuthoritativeCompositeSnapshot(current.snapshot);
  const currentToken = encodeAuthorityProof(current.snapshot);
  if (currentDigest === parsed.digest && currentToken === `${parsed.vocabulary}:${parsed.digest}`) {
    return { kind: "fast_confirm", snapshot: current.snapshot };
  }
  // A well-formed minted proof that does not equal the current proven
  // composite is known drift (or a tampered token that still parsed).
  return {
    kind: "reject",
    reason: "authority_drift",
    detail: {
      expectedDigest: parsed.digest,
      actualDigest: currentDigest,
      publishGeneration: current.snapshot.publish.generation
    }
  };
}

/**
 * Classify a publish expectation against a fresh verdict (helper for carriers
 * that pin PublishAuthorityExpectation alongside the composite token).
 */
export function comparePinnedPublishExpectation(
  verdict: PublishAuthorityVerdict,
  expectation: PublishAuthorityExpectation
): "match" | "changed" | "unavailable" {
  return comparePublishAuthority(verdict, expectation);
}

export function publishExpectationFromComposite(
  snapshot: AuthoritativeCompositeSnapshot
): PublishAuthorityExpectation {
  return {
    instanceId: snapshot.publish.instanceId,
    contentRootId: snapshot.publish.contentRootId,
    generation: snapshot.publish.generation,
    manifestDigest: snapshot.publish.manifestDigest
  };
}

export function publishExpectationFromProofVerdict(
  verdict: PublishAuthorityVerdict
): PublishAuthorityExpectation | null {
  if (verdict.state !== "proven") return null;
  return expectationFromProof(verdict);
}

/** Compat binding shape builder — fails closed on incomplete inputs. */
export function buildCompatAuthorityBinding(input: {
  accessCasVersion: string;
  accessContentDigest: string;
  rolesAgentsDigest: string;
  templateDigest: string;
  enabledTablesDigest: string;
  toolClassificationVersion: string;
}): CompatAuthorityBinding | null {
  return assertCompatBinding({ carrier: "compat", ...input });
}

/** WAL binding shape builder — fails closed on incomplete inputs. */
export function buildWalAuthorityBinding(input: {
  policyRev: number;
  rowPolicyTemplateRev: number;
  catalogRev: number;
  publishGeneration: number;
  enabledTablesDigest: string;
  rolesAgentsDigest: string;
}): WalAuthorityBinding | null {
  return assertWalBinding({ carrier: "wal", ...input });
}

/**
 * Digest of role / Agent constraint inputs that bound the lock-internal baseline.
 * Used by the compat / WAL permission carrier — never a substitute for CAS.
 */
export function digestRolesAgentsAuthorityInputs(input: {
  roles?: unknown;
  users?: unknown;
}): string {
  return sha256Hex(
    stableJson({
      roles: input.roles ?? null,
      users: input.users ?? null
    })
  );
}

/**
 * Digest of the row-policy template catalog that bound the lock-internal baseline.
 */
export function digestTemplateAuthorityInput(templates: unknown): string {
  return sha256Hex(stableJson({ templates: templates ?? null }));
}

export type LockInternalCompatPermissionBaseline = {
  carrier: "compat";
  accessCasVersion: string;
  accessContentDigest: string;
  rolesAgentsDigest: string;
  templateDigest: string;
  enabledTablesDigest: string;
  toolClassificationVersion: string;
};

export type LockInternalWalPermissionBaseline = {
  carrier: "wal";
  policyRev: number;
  rowPolicyTemplateRev: number;
  catalogRev: number;
  publishGeneration: number;
  enabledTablesDigest: string;
  rolesAgentsDigest: string;
};

export type LockInternalPermissionBaseline =
  | LockInternalCompatPermissionBaseline
  | LockInternalWalPermissionBaseline;

/**
 * Build an honest permission carrier from lock-internal baseline pieces
 * (compat CAS/version or WAL confirmed revs). Incomplete / missing → null
 * (strict recompute). Never invents fields.
 */
export function buildPermissionAuthorityBindingFromLockBaseline(
  baseline: LockInternalPermissionBaseline | PermissionAuthorityBinding | null | undefined
): PermissionAuthorityBinding | null {
  if (!baseline || typeof baseline !== "object") return null;
  if (baseline.carrier === "compat") {
    return buildCompatAuthorityBinding({
      accessCasVersion: baseline.accessCasVersion,
      accessContentDigest: baseline.accessContentDigest,
      rolesAgentsDigest: baseline.rolesAgentsDigest,
      templateDigest: baseline.templateDigest,
      enabledTablesDigest: baseline.enabledTablesDigest,
      toolClassificationVersion: baseline.toolClassificationVersion
    });
  }
  if (baseline.carrier === "wal") {
    return buildWalAuthorityBinding({
      policyRev: baseline.policyRev,
      rowPolicyTemplateRev: baseline.rowPolicyTemplateRev,
      catalogRev: baseline.catalogRev,
      publishGeneration: baseline.publishGeneration,
      enabledTablesDigest: baseline.enabledTablesDigest,
      rolesAgentsDigest: baseline.rolesAgentsDigest
    });
  }
  return null;
}

export type FenceManagedAnswer = "managed" | "not_managed" | "unknown";

/**
 * Honest publish-fence answer. Override only when the fence owner already
 * classified the window; otherwise derive from {@link isInsidePublishCoordinator}.
 */
export function answerPublishFenceManaged(override?: FenceManagedAnswer): FenceManagedAnswer {
  if (override !== undefined) return override;
  return isInsidePublishCoordinator() ? "managed" : "not_managed";
}

/**
 * Honest connection-capability fence answer. Override only when the fence
 * owner already classified the window; otherwise derive from
 * {@link isInsideConnectionCapabilityFence}. Never invents `managed` from
 * registry presence alone.
 */
export function answerConnectionFenceManaged(override?: FenceManagedAnswer): FenceManagedAnswer {
  if (override !== undefined) return override;
  return isInsideConnectionCapabilityFence() ? "managed" : "not_managed";
}

/**
 * Honest content-fence answer for immutable generation proofs.
 *
 * There is no process-global content-fence producer yet (publish reuse's
 * `verifyManagedContentFence` is request-scoped). Default is `not_managed`
 * so host-editable trees cannot mint from ALS lock markers alone. Protected
 * immutable fixtures and future fence owners pass `managed` explicitly with
 * real exclusive-management evidence.
 */
export function answerContentFenceManaged(override?: FenceManagedAnswer): FenceManagedAnswer {
  if (override !== undefined) return override;
  return "not_managed";
}

export interface ResolveRowPolicyAuthorityEvidenceOptions {
  projectRoot: string;
  connectionIds: readonly string[];
  /** Fence-owned permission carrier. Null / incomplete → unavailable (strict). */
  permission: PermissionAuthorityBinding | null | undefined;
  publishFenceManaged?: FenceManagedAnswer;
  connectionFenceManaged?: FenceManagedAnswer;
  /** Immutable content-fence answer. Default {@link answerContentFenceManaged}. */
  contentFenceManaged?: FenceManagedAnswer;
  publish?: PublishAuthorityReadOptions;
  capabilityRegistry?: ConnectionCapabilitySnapshotRegistry;
  publishVerdict?: PublishAuthorityVerdict;
  onCatalogIo?: () => void;
}

export interface RowPolicyAuthorityEvidence {
  composite: AuthoritativeCompositeVerdict;
  /**
   * Non-null ONLY when the composite is proven under exclusive fences —
   * safe to embed into a B-1 mint / to compare via confirmExactCurrentProof.
   */
  authorityProof: string | null;
}

/**
 * Production mint / write-fence resolver: read the authoritative composite
 * under honest fence answers and optionally mint the B-2 proof token.
 *
 * - Publish, connection, or content fence not managed → `fence_not_exclusive`
 *   + null proof (strict). ALS alone never invents content immutability.
 * - All three managed + matching proven composite → proof for fast_confirm.
 * - Managed + incomplete / drifted inputs → unavailable or later reject.
 */
export async function resolveRowPolicyAuthorityEvidence(
  options: ResolveRowPolicyAuthorityEvidenceOptions
): Promise<RowPolicyAuthorityEvidence> {
  const publishFenceManaged = answerPublishFenceManaged(options.publishFenceManaged);
  const connectionFenceManaged = answerConnectionFenceManaged(options.connectionFenceManaged);
  const contentFenceManaged = answerContentFenceManaged(options.contentFenceManaged);

  if (
    publishFenceManaged !== "managed" ||
    connectionFenceManaged !== "managed" ||
    contentFenceManaged !== "managed"
  ) {
    return {
      composite: {
        state: "unavailable",
        reason: "fence_not_exclusive",
        detail: { publishFenceManaged, connectionFenceManaged, contentFenceManaged }
      },
      authorityProof: null
    };
  }

  const permission = normalizePermissionAuthorityBinding(options.permission);
  if (!permission) {
    return {
      composite: { state: "unavailable", reason: "permission_incomplete" },
      authorityProof: null
    };
  }

  const composite = await readAuthoritativeCompositeSnapshot(options.projectRoot, {
    connectionIds: options.connectionIds,
    permission,
    publishFenceManaged,
    connectionFenceManaged,
    contentFenceManaged,
    publish: options.publish,
    capabilityRegistry: options.capabilityRegistry,
    publishVerdict: options.publishVerdict,
    onCatalogIo: options.onCatalogIo
  });
  return {
    composite,
    authorityProof: mintAuthorityProofFromSnapshot(composite)
  };
}

/**
 * Protected immutable B-2 fixture inputs — the only honest way tests (and a
 * future content-fence producer) may claim `contentFenceManaged: "managed"`.
 * Callers must still hold / declare publish + connection fences as `managed`.
 */
export function protectedImmutableAuthorityFenceAnswers(overrides?: {
  publishFenceManaged?: FenceManagedAnswer;
  connectionFenceManaged?: FenceManagedAnswer;
  contentFenceManaged?: FenceManagedAnswer;
}): {
  publishFenceManaged: FenceManagedAnswer;
  connectionFenceManaged: FenceManagedAnswer;
  contentFenceManaged: FenceManagedAnswer;
} {
  return {
    publishFenceManaged: overrides?.publishFenceManaged ?? "managed",
    connectionFenceManaged: overrides?.connectionFenceManaged ?? "managed",
    // Fixture contract: content is exclusively managed / non host-editable.
    contentFenceManaged: overrides?.contentFenceManaged ?? "managed"
  };
}

/** Connection ids participating in a confirmation's impact surface. */
export function connectionIdsFromRowPolicyConfirmation(confirmation: {
  affectedTables?: ReadonlyArray<{ connectionId?: string }>;
} | null | undefined): string[] {
  const ids = new Set<string>();
  for (const table of confirmation?.affectedTables ?? []) {
    const id = typeof table.connectionId === "string" ? table.connectionId.trim() : "";
    if (id) ids.add(id);
  }
  return [...ids];
}
