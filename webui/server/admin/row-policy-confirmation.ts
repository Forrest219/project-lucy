/**
 * Lucy v0.25 (L25-14 §14.2) — the row-policy save confirmation contract (R2).
 *
 * Authority: docs/specs/lucy-20261022-v2p5-row-permission-management-spec.md
 *   §14.2.1 (预览确认合同), §14.2.2 (规范性预览与保存流程), §14.6 (V08–V13),
 *   §3.2 (R2 最终行约束预览).
 *
 * Contract:
 * - A standalone preview signs a confirmation ONLY when every affected table
 *   produced its final row constraints. A failed table may be reported as a
 *   diagnostic, but never as material a save could accept.
 * - The confirmation binds FIVE independent digests. They live on different
 *   levels and must never be compared across levels:
 *   · `candidateDigest`      — the whole in-memory access candidate,
 *   · `baseAccessVersion`    — the access.yaml CAS baseline,
 *   · `basePolicyVersion`    — the runtime policy input baseline,
 *   · `compileInputsDigest`  — every non-access compile input,
 *   · `impactDigest`         — the normalized affected table / Agent sets.
 * - A write entry point that can change a row policy MUST consume the
 *   confirmation and must re-derive every digest INSIDE the shared publish
 *   window. The server never trusts the table / Agent list the client echoes
 *   back — it recomputes and compares all of them.
 * - A missing confirmation, a failed preview, a changed candidate, a changed
 *   baseline or a changed impact surface is rejected with HTTP 409 /
 *   `ROW_POLICY_PREVIEW_REQUIRED`, and the rejection happens BEFORE the durable
 *   intent and before any configuration write: zero configuration write, zero
 *   row-policy intent.
 *
 * REQ-0172 (B-1) — optional `previewProof` on the SAME confirmation object;
 *   authority docs/specs/lucy-20261202-wide-role-cartesian-elimination-spec.md
 *   「凭据线格式和生命周期（B-1）」. Absent → legacy strict recompute; a
 *   present-but-malformed / null / empty / non-canonical field fails parsing
 *   outright. The mint / claim / settle contract sits in the B-1 section
 *   below. Raw proofs NEVER enter logs, disk, audit, YAML / WAL or receipts,
 *   and RACS replay stays OUTSIDE this module: the write route resolves exact
 *   RACS receipts BEFORE claiming — proof bytes never feed the RACS request
 *   digest, and a proof is not a write authorization and never replaces CAS.
 */
import { randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import { sha256Hex, stableJson } from "../config-digest.js";

/**
 * Version of the confirmation vocabulary.
 *
 * Bumped when the SHAPE of the confirmation changes in a way that invalidates an
 * already-issued confirmation.
 */
export const ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION = "v0.25-row-policy-confirmation-1";

/** The table a preview / impact is computed for: connection / schema / table. */
export interface RowPolicyConfirmationTable {
  connectionId: string;
  schema: string;
  sourceName: string;
}

export interface RowPolicyPreviewConfirmation {
  vocabularyVersion: string;
  /** Digest of the draft-overlaid in-memory access candidate. */
  candidateDigest: string;
  /** The access.yaml version the preview was based on (the CAS baseline). */
  baseAccessVersion: string;
  /** The runtime policy input baseline the preview was based on. */
  basePolicyVersion: string;
  /** Digest of every non-access compile input that took part. */
  compileInputsDigest: string;
  /** Digest of the normalized affected table / Agent sets. */
  impactDigest: string;
  /** The COMPLETE affected table set, sorted and de-duplicated. */
  affectedTables: RowPolicyConfirmationTable[];
  /** The COMPLETE affected Agent set, sorted and de-duplicated. */
  affectedAgentIds: string[];
  /**
   * REQ-0172 (B-1) — optional preview proof: the canonical unpadded base64url
   * of 32 CSPRNG bytes, minted by a successful COMPLETE preview. Absent →
   * legacy strict recompute. Present-but-malformed / null / empty /
   * non-canonical fails the whole confirmation parse before reaching here.
   */
  previewProof?: string;
}

/**
 * The rejection reasons the save path may report.
 *
 * `detail.reason` distinguishes them so the Admin UI can say what to do next.
 */
export type RowPolicyPreviewRejectionReason =
  | "missing"
  | "preview_failed"
  | "candidate_mismatch"
  | "baseline_changed"
  | "compile_inputs_changed"
  | "impact_changed"
  /** REQ-0172 B-2 — proven authority composite drifted or the proof token was tampered. */
  | "authority_drift";

export const ROW_POLICY_PREVIEW_REQUIRED_CODE = "ROW_POLICY_PREVIEW_REQUIRED";

export interface RowPolicyPreviewRejection {
  reason: RowPolicyPreviewRejectionReason;
  message: string;
  /** Optional extra facts (the expected / actual digest, the failing table). */
  detail?: Record<string, unknown>;
}

/**
 * Canonical table identity key. The table identity is normalized, so the same
 * table always produces the same key no matter how the caller spelled it.
 */
export function rowPolicyTableKey(table: RowPolicyConfirmationTable): string {
  return `${table.connectionId.trim().toLowerCase()}\u0000${table.schema.trim().toLowerCase()}\u0000${table.sourceName
    .trim()
    .toLowerCase()}`;
}

/** Sort + de-duplicate a table set into its canonical form. */
export function normalizeAffectedTables(
  tables: RowPolicyConfirmationTable[]
): RowPolicyConfirmationTable[] {
  const byKey = new Map<string, RowPolicyConfirmationTable>();
  for (const table of tables) {
    const connectionId = table.connectionId.trim().toLowerCase();
    const schema = table.schema.trim().toLowerCase();
    const sourceName = table.sourceName.trim().toLowerCase();
    if (!connectionId || !schema || !sourceName) continue;
    const normalized: RowPolicyConfirmationTable = { connectionId, schema, sourceName };
    byKey.set(rowPolicyTableKey(normalized), normalized);
  }
  return [...byKey.values()].sort((a, b) => rowPolicyTableKey(a).localeCompare(rowPolicyTableKey(b)));
}

/** Sort + de-duplicate an Agent id set into its canonical form. */
export function normalizeAffectedAgentIds(agentIds: string[]): string[] {
  return [...new Set(agentIds.map((id) => id.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b)
  );
}

/**
 * The impact digest.
 *
 * It binds the SORTED, DE-DUPLICATED affected table set AND the affected Agent
 * set. The table / Agent list is derived from the before / after configuration
 * and the Agent Role Sets — never from what the client echoed back.
 */
export function digestImpact(impact: {
  tables: RowPolicyConfirmationTable[];
  agentIds: string[];
  /** REQ-0273 SC-13 — participating grants, templates and personal limits. */
  dependencies?: unknown;
}): string {
  return sha256Hex(
    stableJson({
      vocabulary: ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION,
      tables: normalizeAffectedTables(impact.tables),
      agentIds: normalizeAffectedAgentIds(impact.agentIds),
      dependencies: impact.dependencies ?? null
    })
  );
}

/**
 * The compile-inputs digest.
 *
 * It must cover EVERY non-access input that took part in the compilation:
 * the source map and its version, the enabled-table set and its digest, the tool
 * classification version, the ACTUAL CONTENT digest of each affected table's
 * Schema Manifest, the ACTUAL CONTENT digest of the overlay that took part in
 * the compilation, and the server-resolved catalog capability.
 *
 * A path digest is not enough: the file may have been rewritten in place.
 */
export function digestCompileInputs(inputs: {
  sourceMapVersion: string;
  enabledTablesDigest: string;
  toolClassificationVersion: string;
  tables: Array<{
    connectionId: string;
    schema: string;
    sourceName: string;
    manifestContentDigest: string;
    overlayContentDigest?: string;
    catalogCapability: string;
    catalogCapabilityReason: string;
  }>;
}): string {
  const tables = inputs.tables
    .map((table) => ({
      connectionId: table.connectionId.trim().toLowerCase(),
      schema: table.schema.trim().toLowerCase(),
      sourceName: table.sourceName.trim().toLowerCase(),
      manifestContentDigest: table.manifestContentDigest,
      overlayContentDigest: table.overlayContentDigest ?? "",
      catalogCapability: table.catalogCapability,
      catalogCapabilityReason: table.catalogCapabilityReason
    }))
    .sort((a, b) =>
      `${a.connectionId}\u0000${a.schema}\u0000${a.sourceName}`.localeCompare(
        `${b.connectionId}\u0000${b.schema}\u0000${b.sourceName}`
      )
    );
  return sha256Hex(
    stableJson({
      vocabulary: ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION,
      sourceMapVersion: inputs.sourceMapVersion,
      enabledTablesDigest: inputs.enabledTablesDigest,
      toolClassificationVersion: inputs.toolClassificationVersion,
      tables
    })
  );
}

/**
 * Parse an untrusted confirmation off the wire.
 *
 * Returns `undefined` when the payload is missing or does not carry every
 * required field — the save path then rejects with `missing`.
 */
export function parseRowPolicyConfirmation(raw: unknown): RowPolicyPreviewConfirmation | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const vocabularyVersion = record.vocabularyVersion;
  const candidateDigest = record.candidateDigest;
  const baseAccessVersion = record.baseAccessVersion;
  const basePolicyVersion = record.basePolicyVersion;
  const compileInputsDigest = record.compileInputsDigest;
  const impactDigest = record.impactDigest;
  const affectedTables = record.affectedTables;
  const affectedAgentIds = record.affectedAgentIds;

  if (typeof vocabularyVersion !== "string" || !vocabularyVersion.trim()) return undefined;
  if (typeof candidateDigest !== "string" || !candidateDigest.trim()) return undefined;
  if (typeof baseAccessVersion !== "string" || !baseAccessVersion.trim()) return undefined;
  if (typeof basePolicyVersion !== "string" || !basePolicyVersion.trim()) return undefined;
  if (typeof compileInputsDigest !== "string" || !compileInputsDigest.trim()) return undefined;
  if (typeof impactDigest !== "string" || !impactDigest.trim()) return undefined;
  if (!Array.isArray(affectedTables)) return undefined;
  if (!Array.isArray(affectedAgentIds)) return undefined;
  if (!affectedAgentIds.every((id) => typeof id === "string")) return undefined;

  const proof = parsePreviewProofWire(record.previewProof);
  if (proof.kind === "malformed") return undefined;

  const tables: RowPolicyConfirmationTable[] = [];
  for (const item of affectedTables) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return undefined;
    const entry = item as Record<string, unknown>;
    if (typeof entry.connectionId !== "string") return undefined;
    if (typeof entry.schema !== "string") return undefined;
    if (typeof entry.sourceName !== "string") return undefined;
    tables.push({
      connectionId: entry.connectionId,
      schema: entry.schema,
      sourceName: entry.sourceName
    });
  }

  return {
    vocabularyVersion,
    candidateDigest,
    baseAccessVersion,
    basePolicyVersion,
    compileInputsDigest,
    impactDigest,
    affectedTables: tables,
    affectedAgentIds: affectedAgentIds as string[],
    ...(proof.kind === "valid" ? { previewProof: proof.proof } : {})
  };
}

/** Human-readable explanation for each rejection reason. */
export function describeRowPolicyPreviewRejection(reason: RowPolicyPreviewRejectionReason): string {
  switch (reason) {
    case "missing":
      return "保存前必须先取得最终行约束预览确认；缺少确认，本次未写入任何配置。";
    case "preview_failed":
      return "最终行约束预览未通过，保存已被拒绝；本次未写入任何配置。";
    case "candidate_mismatch":
      return "待保存的角色与预览时的候选不一致，请重新预览后再保存。";
    case "baseline_changed":
      return "预览基线已变化（access.yaml 或运行策略输入），请重新预览后再保存。";
    case "compile_inputs_changed":
      return "编译输入已变化（源映射／启用表／清单／overlay／工具分类／目录能力），请重新预览后再保存。";
    case "impact_changed":
      return "受影响表或 Agent 集合已变化，请重新预览后再保存。";
    case "authority_drift":
      return "权威代次已变化或预览证明已失效，请重新预览后再保存。";
  }
}

/* ------------------------------------------------------------------------
 * REQ-0172 (B-1) — preview proof lifecycle.
 *
 * Self-contained credential store for the FUTURE fast confirmation path; no
 * route consumes it yet. Invariants:
 * - RAW PROOF AT REST IS FORBIDDEN: entries key on SHA-256 of the wire proof;
 *   the raw bytes leave the server exactly once at mint and never enter logs,
 *   disk, audit, YAML / WAL or receipts. This module logs nothing.
 * - MINT BINDS THE PREVIEW OUTCOME ONLY (actor account+identity / project /
 *   exact operation / source+target ids+versions / five digests / canonical
 *   affected arrays), collapsed into ONE SHA-256 binding digest — entries
 *   hold NO arrays. The preview API knows only `operation` and
 *   `copySourceRoleId`, so the write-attempt identity CANNOT be known at
 *   mint: the FIRST matching claim binds the non-empty operationId +
 *   business requestDigest, and later claims must reproduce BOTH. A legacy
 *   claim (both null) is single-use.
 * - EXACTNESS: any drift rejects WITHOUT consuming. At most ONE outstanding
 *   claim per entry; each claim carries a fresh in-process nonce, so stale
 *   or foreign settle handles never touch a live claim. `committed` /
 *   `uncertain` consume; `confirmed_not_committed` re-arms only entries
 *   holding a non-empty operation ID.
 * - B-2 authority evidence stays on the server. A successful claim returns
 *   the evidence from minting for comparison with current evidence. An
 *   incomplete comparison uses strict recomputation.
 * - RACS REPLAY IS EXTERNAL: the write route resolves exact RACS receipts
 *   BEFORE claiming; proof bytes never join the RACS request digest, and a
 *   proof is not a write authorization and never replaces CAS.
 * ------------------------------------------------------------------------ */

/** Fixed proof lifetime from issuance, on a MONOTONIC clock. No renewal. */
export const PREVIEW_PROOF_TTL_MS = 5 * 60 * 1000;

/** Hard cap of live proofs per control-plane process. */
export const PREVIEW_PROOF_MAX_ENTRIES = 512;

/** A proof is 32 CSPRNG bytes → the CANONICAL unpadded base64url (43 chars). */
export const PREVIEW_PROOF_WIRE_LENGTH = 43;
const PREVIEW_PROOF_RAW_BYTES = 32;
const PREVIEW_PROOF_WIRE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const PREVIEW_PROOF_BINDING_VOCABULARY = "v0.40-preview-proof-binding-1";

/** The write operations a proof may bind. */
export type PreviewProofOperation = "role.create" | "role.patch" | "role.delete" | "role.copy";

export const PREVIEW_PROOF_OPERATIONS: readonly PreviewProofOperation[] = [
  "role.create",
  "role.patch",
  "role.delete",
  "role.copy"
];

/** Object identity + version. `version: null` = the object must NOT exist. */
export interface PreviewProofObjectRef {
  roleId: string;
  version: string | null;
}

/**
 * What the MINTED proof binds: the successful preview's outcome context.
 * Affected arrays feed the binding DIGEST only — they are never persisted.
 */
export interface PreviewProofMintInput {
  projectId: string;
  actorAccountId: string;
  actorIdentityId: string;
  operation: PreviewProofOperation;
  target: PreviewProofObjectRef;
  /** Present exactly for `role.copy`: the source Role id + version. */
  source: PreviewProofObjectRef | null;
  candidateDigest: string;
  baseAccessVersion: string;
  basePolicyVersion: string;
  compileInputsDigest: string;
  impactDigest: string;
  /** Canonicalized (sorted, de-duplicated) before digesting. */
  affectedTables: readonly RowPolicyConfirmationTable[];
  affectedAgentIds: readonly string[];
  /** Optional authority evidence (B-2), held only on the server. */
  authorityProof?: string | null;
}

/**
 * Mint context + the write-attempt identity the preview could NOT know. Both
 * fields non-empty, or both null (legacy write entry point → single-use).
 * Bound on the FIRST matching claim, then immutable for the entry's life.
 */
export interface PreviewProofClaimInput extends Omit<PreviewProofMintInput, "authorityProof"> {
  /** Idempotency / operation ID of THIS write attempt. */
  operationId: string | null;
  /** Stable business request digest of THIS write attempt (RACS key material). */
  requestDigest: string | null;
}

/** Classification of the raw `previewProof` wire field. */
export type PreviewProofWireParse =
  | { kind: "absent" }
  | { kind: "malformed" }
  | { kind: "valid"; proof: string };

/**
 * Classify the raw `previewProof` field taken off the wire.
 *
 * `undefined` (field absent) → `absent` → legacy strict recompute. Explicit
 * `null`, non-string, empty, wrong length / charset, or a NON-CANONICAL
 * encoding (padding, non-zero trailing bits — anything that is not the exact
 * unpadded base64url of 32 bytes) → `malformed` → the confirmation MUST be
 * rejected (409), never coerced into the legacy path.
 */
export function parsePreviewProofWire(raw: unknown): PreviewProofWireParse {
  if (raw === undefined) return { kind: "absent" };
  if (typeof raw !== "string" || !PREVIEW_PROOF_WIRE_PATTERN.test(raw)) return { kind: "malformed" };
  const bytes = Buffer.from(raw, "base64url");
  if (bytes.length !== PREVIEW_PROOF_RAW_BYTES || bytes.toString("base64url") !== raw) {
    return { kind: "malformed" };
  }
  return { kind: "valid", proof: raw };
}

/**
 * True when the raw confirmation object carries an explicitly present
 * `previewProof` field (any value, including `null` / malformed). An explicit
 * field must be admitted or rejected with 409 — it must NEVER silently
 * degrade to the legacy strict path, even on routes that require no
 * confirmation at all.
 */
export function hasExplicitPreviewProofField(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  return (raw as Record<string, unknown>).previewProof !== undefined;
}

/** Why a claim was refused. All map to 409 `ROW_POLICY_PREVIEW_REQUIRED`. */
export type PreviewProofClaimFailureReason =
  /** The wire field was present but not a well-formed 43-char base64url proof. */
  | "malformed"
  /** No live entry for this proof: never issued, already consumed, or process restarted. */
  | "unknown"
  /** The entry existed but its fixed TTL had passed. */
  | "expired"
  /** Another claim on this proof is currently outstanding. */
  | "in_flight"
  /** Any binding drift: actor / project / operation / object / digests / impact. */
  | "binding_mismatch";

/**
 * The terminal of a write attempt that held a claim. Mirrors the RACS outcome
 * classification; the RECEIPT itself stays outside this module.
 */
export type PreviewProofTerminal =
  /** The write durably committed. Consumes the proof. */
  | "committed"
  /** The outcome cannot be proven either way. Consumes the proof. */
  | "uncertain"
  /** The write provably did NOT commit. Releases OPERATION-ID entries for retry. */
  | "confirmed_not_committed";

/**
 * Opaque handle for ONE outstanding claim: the `nonce` is a fresh in-process
 * identity per claim, so a stale / foreign handle can never settle a live
 * claim. Not serializable, never logged, never crosses the wire.
 */
export interface PreviewProofClaim {
  readonly key: string;
  readonly nonce: symbol;
}

export type PreviewProofClaimResult =
  | { ok: true; claim: PreviewProofClaim; authorityProof: string | null }
  | { ok: false; reason: PreviewProofClaimFailureReason };

/** What `mint` returns. The proof string leaves the server exactly once. */
export interface PreviewProofIssue {
  /** Raw proof: canonical unpadded base64url over 32 CSPRNG bytes. Never stored. */
  previewProof: string;
  /** Monotonic process-local milliseconds (NOT wall-clock). */
  issuedAt: number;
  expiresAt: number;
}

/** Process-local proof lifecycle. */
export interface PreviewProofLifecycle {
  /** Issue a proof for a successfully COMPLETED preview. TypeError when the binding is inadmissible. */
  mint(input: PreviewProofMintInput): PreviewProofIssue;
  /**
   * Admit a presented proof + mint context + attempt identity into the
   * publish window. On success the caller performs ONE write attempt and MUST
   * call `settle` exactly once.
   */
  claim(rawProof: unknown, input: PreviewProofClaimInput): PreviewProofClaimResult;
  /** Record the attempt terminal. False for stale / foreign / expired handles. */
  settle(claim: PreviewProofClaim, terminal: PreviewProofTerminal): boolean;
  /** Live entry count. Diagnostics only; never exposes proofs. */
  size(): number;
}

/** Bounded entry memory: one binding digest + small scalars, NO arrays. */
interface PreviewProofEntry {
  expiresAt: number;
  bindingDigest: string;
  authorityProof: string | null;
  /** Write-attempt identity, bound on the first matching claim. */
  operationId: string | null;
  requestDigest: string | null;
  /** Non-null while exactly one claim is outstanding. */
  claimNonce: symbol | null;
}

function nonEmptyTrimmed(raw: unknown): string | undefined {
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

/** `null` = absent; `undefined` return = inadmissible. */
function normalizeObjectRef(
  raw: PreviewProofObjectRef | null | undefined
): PreviewProofObjectRef | null | undefined {
  if (raw === null || raw === undefined) return null;
  const roleId = nonEmptyTrimmed(raw.roleId);
  if (!roleId) return undefined;
  if (raw.version === null) return { roleId, version: null };
  const version = nonEmptyTrimmed(raw.version);
  return version === undefined ? undefined : { roleId, version };
}

/**
 * Validate + canonicalize the mint context and return its SHA-256 binding
 * digest (arrays are consumed transiently, never stored). `undefined` =
 * inadmissible. This digest is the ONLY equality criterion for claims.
 */
function digestPreviewProofMintContext(
  input: Omit<PreviewProofMintInput, "authorityProof">
): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const projectId = nonEmptyTrimmed(input.projectId);
  const actorAccountId = nonEmptyTrimmed(input.actorAccountId);
  const actorIdentityId = nonEmptyTrimmed(input.actorIdentityId);
  if (!projectId || !actorAccountId || !actorIdentityId) return undefined;
  if (!PREVIEW_PROOF_OPERATIONS.includes(input.operation)) return undefined;

  const target = normalizeObjectRef(input.target);
  const source = normalizeObjectRef(input.source);
  if (!target || source === undefined) return undefined;
  // Object-existence contract (spec 凭据绑定的对象身份): create / copy targets
  // must not exist yet; patch / delete bind the current version.
  if (input.operation === "role.create" || input.operation === "role.copy") {
    if (target.version !== null) return undefined;
  } else if (target.version === null) {
    return undefined;
  }
  if (input.operation === "role.copy") {
    if (!source || source.version === null) return undefined;
  } else if (source !== null) {
    return undefined;
  }

  const candidateDigest = nonEmptyTrimmed(input.candidateDigest);
  const baseAccessVersion = nonEmptyTrimmed(input.baseAccessVersion);
  const basePolicyVersion = nonEmptyTrimmed(input.basePolicyVersion);
  const compileInputsDigest = nonEmptyTrimmed(input.compileInputsDigest);
  const impactDigest = nonEmptyTrimmed(input.impactDigest);
  if (!candidateDigest || !baseAccessVersion || !basePolicyVersion || !compileInputsDigest || !impactDigest) {
    return undefined;
  }
  if (!Array.isArray(input.affectedTables) || !Array.isArray(input.affectedAgentIds)) return undefined;

  return sha256Hex(
    stableJson({
      vocabulary: PREVIEW_PROOF_BINDING_VOCABULARY,
      projectId,
      actorAccountId,
      actorIdentityId,
      operation: input.operation,
      target,
      source,
      candidateDigest,
      baseAccessVersion,
      basePolicyVersion,
      compileInputsDigest,
      impactDigest,
      affectedTables: normalizeAffectedTables([...input.affectedTables]),
      affectedAgentIds: normalizeAffectedAgentIds([...input.affectedAgentIds])
    })
  );
}

/** The attempt identity must arrive as a PAIR: both non-empty, or both null (legacy). */
function normalizeAttemptIdentity(
  operationId: unknown,
  requestDigest: unknown
): { operationId: string; requestDigest: string } | { operationId: null; requestDigest: null } | undefined {
  if (operationId === null && requestDigest === null) return { operationId: null, requestDigest: null };
  const id = nonEmptyTrimmed(operationId);
  const digest = nonEmptyTrimmed(requestDigest);
  return id !== undefined && digest !== undefined ? { operationId: id, requestDigest: digest } : undefined;
}

export interface PreviewProofLifecycleDeps {
  /** Clock injection for tests. Defaults to the MONOTONIC performance.now(). */
  now?: () => number;
  /** Entropy injection for tests. Defaults to crypto.randomBytes. */
  randomBytes?: (size: number) => Buffer;
}

/** Tests build isolated instances; `sharedPreviewProofLifecycle` is production's. */
export function createPreviewProofLifecycle(deps?: PreviewProofLifecycleDeps): PreviewProofLifecycle {
  const now = deps?.now ?? (() => performance.now());
  const entropy = deps?.randomBytes ?? ((size: number) => randomBytes(size));
  // Map insertion order == issuance order; the first key is the oldest entry.
  const entries = new Map<string, PreviewProofEntry>();

  const isExpired = (entry: PreviewProofEntry, at: number): boolean => at >= entry.expiresAt;

  const evictForInsert = (at: number): void => {
    if (entries.size < PREVIEW_PROOF_MAX_ENTRIES) return;
    for (const [key, entry] of entries) {
      if (isExpired(entry, at)) entries.delete(key); // Expired entries go first …
    }
    while (entries.size >= PREVIEW_PROOF_MAX_ENTRIES) {
      const oldest = entries.keys().next();
      if (oldest.done) break;
      entries.delete(oldest.value); // … then the oldest-issued.
    }
  };

  return {
    mint(input: PreviewProofMintInput): PreviewProofIssue {
      const bindingDigest = digestPreviewProofMintContext(input);
      const authorityProof = input?.authorityProof == null ? null : nonEmptyTrimmed(input.authorityProof);
      if (!bindingDigest || authorityProof === undefined) throw new TypeError("preview proof binding is not admissible");
      const issuedAt = now();
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const proof = entropy(PREVIEW_PROOF_RAW_BYTES).toString("base64url");
        const key = sha256Hex(proof); // Only the SHA-256 of the wire string is kept.
        const existing = entries.get(key);
        if (existing && !isExpired(existing, issuedAt)) continue;
        evictForInsert(issuedAt);
        entries.set(key, {
          expiresAt: issuedAt + PREVIEW_PROOF_TTL_MS,
          bindingDigest,
          authorityProof,
          operationId: null,
          requestDigest: null,
          claimNonce: null
        });
        return { previewProof: proof, issuedAt, expiresAt: issuedAt + PREVIEW_PROOF_TTL_MS };
      }
      throw new Error("preview proof mint failed: repeated CSPRNG collision");
    },

    claim(rawProof: unknown, input: PreviewProofClaimInput): PreviewProofClaimResult {
      const wire = parsePreviewProofWire(rawProof);
      if (wire.kind !== "valid") return { ok: false, reason: "malformed" };
      const key = sha256Hex(wire.proof);
      const entry = entries.get(key);
      if (!entry) return { ok: false, reason: "unknown" };
      const at = now();
      if (isExpired(entry, at)) {
        entries.delete(key);
        return { ok: false, reason: "expired" };
      }
      if (entry.claimNonce !== null) return { ok: false, reason: "in_flight" };
      const bindingDigest = digestPreviewProofMintContext(input);
      const attempt = normalizeAttemptIdentity(input?.operationId, input?.requestDigest);
      // Any drift rejects — and must NOT consume the owner's entry.
      if (!attempt || bindingDigest !== entry.bindingDigest) {
        return { ok: false, reason: "binding_mismatch" };
      }
      if (entry.operationId === null && entry.requestDigest === null) {
        // First claim on this proof: bind THIS attempt's identity …
        entry.operationId = attempt.operationId;
        entry.requestDigest = attempt.requestDigest;
      } else if (entry.operationId !== attempt.operationId || entry.requestDigest !== attempt.requestDigest) {
        // … and a proof NEVER switches operation IDs / request digests later.
        return { ok: false, reason: "binding_mismatch" };
      }
      entry.claimNonce = Symbol();
      return { ok: true, claim: { key, nonce: entry.claimNonce }, authorityProof: entry.authorityProof };
    },

    settle(claim: PreviewProofClaim, terminal: PreviewProofTerminal): boolean {
      if (!claim || typeof claim.key !== "string" || typeof claim.nonce !== "symbol") return false;
      const entry = entries.get(claim.key);
      if (!entry || entry.claimNonce !== claim.nonce) return false;
      if (isExpired(entry, now())) {
        entries.delete(claim.key);
        return false;
      }
      const releaseForRetry = terminal === "confirmed_not_committed" && entry.operationId !== null;
      if (releaseForRetry) {
        entry.claimNonce = null;
      } else {
        entries.delete(claim.key);
      }
      return true;
    },

    size(): number {
      return entries.size;
    }
  };
}

/** The control-plane process cache: bounded, TTL'd, wipe-on-restart. */
export const sharedPreviewProofLifecycle: PreviewProofLifecycle = createPreviewProofLifecycle();

/**
 * Map the request actor to the proof binding identity. Open / demo sessions
 * carry no account uid — fall back DETERMINISTICALLY so mint and claim agree.
 */
export function proofActorFields(actor: { accountUid: string | null | undefined; actorId: string }): {
  actorAccountId: string;
  actorIdentityId: string;
} {
  return { actorAccountId: actor.accountUid ?? `open:${actor.actorId}`, actorIdentityId: actor.actorId };
}

/** Human-readable explanation for each claim-refusal reason (409 detail). */
export function describePreviewProofClaimFailure(reason: PreviewProofClaimFailureReason): string {
  switch (reason) {
    case "malformed":
      return "预览凭据格式不合规，请重新预览后再保存。";
    case "unknown":
      return "预览凭据不存在、已过期或已被使用，请重新预览后再保存。";
    case "expired":
      return "预览凭据已过期，请重新预览后再保存。";
    case "in_flight":
      return "同一预览凭据正在处理中，请稍后重试或重新预览。";
    case "binding_mismatch":
      return "请求与预览绑定不一致（操作者／项目／操作／对象版本或影响范围已变化），请重新预览后再保存。";
  }
}
