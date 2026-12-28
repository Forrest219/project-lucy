/**
 * REQ-0282 — `lucy_read_source` authorized physical-name alias resolution.
 *
 * Contracts (docs/specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md):
 *   1. public MCP arguments (+ optional `nameKind`) and the canonical
 *      whitelist execution arguments;
 *   2. one immutable same-generation bundle (catalog index, SourceMap,
 *      semantic YAML snapshot, field-exposure snapshot, queryGuard snapshot);
 *   3. `nameKind`-constrained candidate collection and candidate-level full
 *      target authorization on the SAME snapshot;
 *   4. resolution before authorization, KTX/Hive bound to one argument object;
 *   5. indistinguishable `source_not_found` and redacted catalog failures.
 *
 * The bundle is derived from ONE batch of in-memory YAML bytes and fenced
 * before/after that read; a partial read, YAML error or a write window is
 * never silently skipped.
 */

import { createHash } from "node:crypto";
import { glob, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { normalizeSourceRef } from "../source-name-registry.js";
import {
  ordinaryReadSourceGrants,
  authorizeAndRewrite,
  buildSourceMapFromParsed,
  effectivePermissions,
  type AclDecision,
  type ParsedSourceMapEntry,
  type RoleResolutionResult,
  type SourceMapState
} from "./acl.js";
import type { Identity } from "./identity.js";
import { admitSourceForDiscovery, loadServingGeneration, type ActivatedSnapshot } from "./field-exposure.js";
import {
  AmbiguityCatalogLoadError,
  collectAmbiguityFacts,
  type AmbiguityCatalog,
  type ParsedCatalogEntry
} from "./query-guardrails.js";
import { parseQueryGuardDocument, resolveQueryGuardFromDocument, type QueryGuardConfig } from "./query-guard.js";
import {
  buildCanonicalExecArgs,
  buildCatalogFactIndex,
  buildExactSourceEscapeHints,
  collectReadSourceCandidates,
  type CanonicalReadSourceExecArgs,
  type CatalogFactIndex,
  type ReadSourceCandidate,
  type ReadSourceNameKind
} from "./source-ambiguity.js";
import {
  buildLocalAuthoritativeSource,
  type LocalAuthoritativeSource
} from "./scoped-read-source-projection.js";

export const SOURCE_NOT_FOUND_MESSAGE =
  "未找到与请求匹配的语义来源，或该来源不在当前角色的授权范围内。"
  + "请先调用 lucy_catalog 查看当前角色已授权的来源后重试；"
  + "若目录中确无该来源，继续调整过滤条件或参数无法解决，请改用其他可用来源。";

const CONNECTION_KEYS = ["connectionId", "connection_id", "connection"] as const;
const SOURCE_KEYS = ["sourceName", "source_name", "source", "table"] as const;

// ─── contract 1: argument validation ───────────────────────────────────────

export type NormalizedReadSourceInput = {
  readonly connectionId: string;
  readonly sourceName: string;
  readonly schema?: string;
  readonly nameKind?: ReadSourceNameKind;
};

export type ReadSourceValidation =
  | { readonly ok: true; readonly input: NormalizedReadSourceInput }
  | { readonly ok: false; readonly reason: string };

function invalid(code: string): ReadSourceValidation {
  return { ok: false, reason: `invalid_arguments:lucy_read_source:${code}` };
}

function stringGroup(
  record: Record<string, unknown>,
  keys: readonly string[]
): { ok: true; values: string[] } | { ok: false } {
  const values: string[] = [];
  for (const key of keys) {
    if (!Object.hasOwn(record, key) || record[key] === undefined) continue;
    const value = record[key];
    // Even when another alias carries a valid string, a blank/null/non-string
    // member of the same group is a malformed request (fail closed).
    if (typeof value !== "string" || value.trim() === "") return { ok: false };
    values.push(value.trim());
  }
  return { ok: true, values };
}

/**
 * REQ-0282 §3.1.2 — strict public-argument validation: required aliases,
 * blank/null/non-string rejection, conflicting alias keys and the `nameKind`
 * enum. Runs before any resolution or ACL work.
 */
export function validateAndNormalizeReadSourceInput(rawArgs: unknown): ReadSourceValidation {
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    return invalid("arguments_object_required");
  }
  const record = rawArgs as Record<string, unknown>;

  const connection = stringGroup(record, CONNECTION_KEYS);
  if (!connection.ok) return invalid("invalid_argument_type");
  if (connection.values.length === 0) return invalid("connection_required");
  const connectionIds = new Set(connection.values.map(normalizeSourceRef));
  if (connectionIds.size > 1) return invalid("conflicting_connection_aliases");

  const source = stringGroup(record, SOURCE_KEYS);
  if (!source.ok) return invalid("invalid_argument_type");
  if (source.values.length === 0) return invalid("source_required");
  const sourceNames = new Set(source.values.map(normalizeSourceRef));
  if (sourceNames.size > 1) return invalid("conflicting_source_aliases");

  let schema: string | undefined;
  if (Object.hasOwn(record, "schema") && record.schema !== undefined) {
    if (typeof record.schema !== "string" || record.schema.trim() === "") {
      return invalid("invalid_argument_type");
    }
    schema = record.schema.trim();
  }

  let nameKind: ReadSourceNameKind | undefined;
  if (Object.hasOwn(record, "nameKind") && record.nameKind !== undefined) {
    if (record.nameKind !== "source" && record.nameKind !== "table") {
      return invalid("invalid_name_kind");
    }
    nameKind = record.nameKind;
  }

  return {
    ok: true,
    input: {
      connectionId: connection.values[0]!,
      sourceName: source.values[0]!,
      ...(schema ? { schema } : {}),
      ...(nameKind ? { nameKind } : {})
    }
  };
}

// ─── contract 2: coherent same-generation bundle ───────────────────────────

export type SemanticSourceSnapshot = {
  readonly connectionId: string;
  readonly schema?: string;
  readonly sourceName: string;
  readonly physicalTable?: string;
  readonly origin: "manifest" | "overlay" | "merged";
  /** Raw manifest/overlay documents from the same in-memory batch (REQ-0278 C). */
  readonly joins?: unknown;
  readonly documents: ReadonlyArray<unknown>;
};

export type CoherentReadSourceBundle = {
  readonly integrity: "complete";
  readonly catalog: AmbiguityCatalog;
  readonly catalogIndex: CatalogFactIndex;
  readonly sourceMap: SourceMapState;
  readonly semanticYamlSnapshot: ReadonlyMap<string, SemanticSourceSnapshot>;
  readonly fieldExposureSnapshot: ActivatedSnapshot;
  readonly queryGuardSnapshot: QueryGuardConfig | null;
  /** REQ-0282 §3.2.3 — pinned local authority per (connection, source). */
  readonly authoritativeSources: ReadonlyMap<string, LocalAuthoritativeSource | null>;
  /** SHA-256 over every covered file's path + digest, for audit/diagnostics. */
  readonly fingerprint: string;
};

export type ReadSourceBundleOutcome =
  | { readonly ok: true; readonly bundle: CoherentReadSourceBundle }
  | { readonly ok: false; readonly reason: string };

type FenceEntry = { relative: string; mtimeMs: number; size: number };

/** Test-only pause points (concurrent publish window injection). */
export const readSourceBundleTestHooks: {
  beforeFenceRecheck?: () => Promise<void>;
  afterRead?: () => Promise<void>;
} = {};

export type ReadSourceBundleDeps = {
  readonly projectRoot: string;
  readonly semanticLayerDir: string;
  readonly connectionId?: string;
  readonly signal?: AbortSignal;
  readonly now?: () => number;
  // ── test seams: production never injects these. ──────────────────────────
  readonly readFileImpl?: typeof readFile;
  readonly statImpl?: typeof stat;
  readonly loadFieldExposure?: () => Promise<ActivatedSnapshot>;
  readonly parseYamlImpl?: (text: string) => unknown;
};

function fingerprintOf(entries: readonly FenceEntry[], ktxDigest: string): string {
  const hash = createHash("sha256");
  for (const entry of [...entries].sort((left, right) => left.relative.localeCompare(right.relative))) {
    hash.update(`${entry.relative}\0${entry.mtimeMs}\0${entry.size}\n`);
  }
  hash.update(`ktx\0${ktxDigest}`);
  return hash.digest("hex");
}

export function snapshotKey(connectionId: string, sourceName: string): string {
  return `${normalizeSourceRef(connectionId)}\0${normalizeSourceRef(sourceName)}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

async function listYamlFiles(semanticLayerDir: string): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of glob("**/*.yaml", { cwd: semanticLayerDir })) {
    const normalized = entry.split(path.sep).join("/");
    if (normalized.split("/").includes("node_modules")) continue;
    files.push(normalized);
  }
  return files.sort();
}

async function buildOnce(deps: ReadSourceBundleDeps): Promise<ReadSourceBundleOutcome & { retryable?: boolean }> {
  const now = deps.now ?? Date.now;
  const readFileImpl = deps.readFileImpl ?? readFile;
  const statImpl = deps.statImpl ?? stat;
  const parseImpl = deps.parseYamlImpl ?? ((text: string) => parseYaml(text));

  if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };

  let files: string[];
  try {
    files = await listYamlFiles(deps.semanticLayerDir);
  } catch {
    return { ok: false, reason: "catalog_listing_failed" };
  }
  if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };

  const ktxPath = path.join(deps.projectRoot, "ktx.yaml");
  const fingerprintPre: FenceEntry[] = [];
  let ktxPre: FenceEntry | null = null;
  try {
    for (const relative of files) {
      const info = await statImpl(path.join(deps.semanticLayerDir, relative));
      fingerprintPre.push({ relative, mtimeMs: info.mtimeMs, size: info.size });
    }
    const ktxInfo = await statImpl(ktxPath);
    ktxPre = { relative: "ktx.yaml", mtimeMs: ktxInfo.mtimeMs, size: ktxInfo.size };
  } catch {
    return { ok: false, reason: "catalog_listing_failed" };
  }

  const entries: ParsedCatalogEntry[] = [];
  const digests: string[] = [];
  for (const relative of files) {
    let bytes: Buffer;
    try {
      bytes = await readFileImpl(path.join(deps.semanticLayerDir, relative));
    } catch {
      return { ok: false, reason: `catalog_partial_load_error:${relative}` };
    }
    let parsed: unknown;
    try {
      parsed = parseImpl(bytes.toString("utf8"));
    } catch {
      return { ok: false, reason: `catalog_partial_load_error:${relative}` };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, reason: `catalog_partial_load_error:${relative}` };
    }
    digests.push(`${relative}\0${createHash("sha256").update(bytes).digest("hex")}`);
    entries.push({ relative, parsed });
  }

  let ktxBytes: Buffer | null = null;
  try {
    ktxBytes = await readFileImpl(ktxPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
      return { ok: false, reason: "catalog_partial_load_error:ktx.yaml" };
    }
  }
  const ktxDigest = ktxBytes ? createHash("sha256").update(ktxBytes).digest("hex") : "absent";

  await readSourceBundleTestHooks.afterRead?.();
  if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };

  const manifestEntries: ParsedSourceMapEntry[] = entries
    .filter((entry) => entry.relative.split("/").includes("_schema"))
    .map((entry) => ({ relative: entry.relative, parsed: entry.parsed }));
  const sourceMap = await buildSourceMapFromParsed(manifestEntries, now());
  if (sourceMap.compileError) {
    return { ok: false, reason: sourceMap.compileError };
  }

  const catalog = collectAmbiguityFacts(entries);
  if (catalog.compileError) {
    return { ok: false, reason: catalog.compileError };
  }

  const fieldExposureSnapshot = await (deps.loadFieldExposure ?? (() => loadServingGeneration()))();

  let queryGuardSnapshot: QueryGuardConfig | null = null;
  if (ktxBytes) {
    let ktxParsed: unknown;
    try {
      ktxParsed = parseImpl(ktxBytes.toString("utf8"));
    } catch {
      return { ok: false, reason: "catalog_partial_load_error:ktx.yaml" };
    }
    const ktxRecord = asRecord(ktxParsed);
    if (!ktxRecord) return { ok: false, reason: "catalog_partial_load_error:ktx.yaml" };
    const connections = asRecord(ktxRecord.connections) ?? {};
    const requestedConnection = normalizeSourceRef(deps.connectionId ?? "");
    const connectionKey = Object.keys(connections).find(
      (key) => normalizeSourceRef(key) === requestedConnection
    );
    const connection = connectionKey ? asRecord(connections[connectionKey]) ?? {} : {};
    const parsedGuard = parseQueryGuardDocument(connection.query_guard);
    if (!parsedGuard.ok) {
      return { ok: false, reason: "catalog_partial_load_error:ktx.yaml#query_guard" };
    }
    queryGuardSnapshot = resolveQueryGuardFromDocument(parsedGuard.config, (deps.connectionId ?? "").trim());
  }

  await readSourceBundleTestHooks.beforeFenceRecheck?.();

  // Post fence: the file set and every file's metadata must be unchanged.
  let filesAfter: string[];
  try {
    filesAfter = await listYamlFiles(deps.semanticLayerDir);
  } catch {
    return { ok: false, reason: "bundle_build_fence_mismatch", retryable: true };
  }
  if (filesAfter.length !== files.length || filesAfter.some((file, index) => file !== files[index])) {
    return { ok: false, reason: "bundle_build_fence_mismatch", retryable: true };
  }
  const fingerprintPost: FenceEntry[] = [];
  try {
    for (const relative of filesAfter) {
      const info = await statImpl(path.join(deps.semanticLayerDir, relative));
      fingerprintPost.push({ relative, mtimeMs: info.mtimeMs, size: info.size });
    }
    const ktxInfo = await statImpl(ktxPath);
    if (!ktxPre || ktxInfo.mtimeMs !== ktxPre.mtimeMs || ktxInfo.size !== ktxPre.size) {
      return { ok: false, reason: "bundle_build_fence_mismatch", retryable: true };
    }
  } catch {
    return { ok: false, reason: "bundle_build_fence_mismatch", retryable: true };
  }
  const fingerprint = fingerprintOf(fingerprintPre, digests.join("\n"));
  if (fingerprintOf(fingerprintPost, digests.join("\n")) !== fingerprint) {
    return { ok: false, reason: "bundle_build_fence_mismatch", retryable: true };
  }

  const semanticYamlSnapshot = new Map<string, SemanticSourceSnapshot>();
  const authoritativeSources = new Map<string, LocalAuthoritativeSource | null>();
  const documentsBySource = new Map<string, unknown[]>();
  for (const entry of entries) {
    const record = asRecord(entry.parsed);
    if (!record) continue;
    const parts = entry.relative.split("/");
    const connectionId = parts[0] ?? "";
    if (parts.includes("_schema")) {
      const tables = asRecord(record.tables);
      if (!tables) continue;
      for (const sourceName of Object.keys(tables)) {
        const key = snapshotKey(connectionId, sourceName);
        const list = documentsBySource.get(key);
        if (list) list.push(entry.parsed);
        else documentsBySource.set(key, [entry.parsed]);
      }
      continue;
    }
    const sourceName = typeof record.name === "string" && record.name.trim()
      ? record.name.trim()
      : path.basename(entry.relative, ".yaml");
    if (!sourceName || sourceName.startsWith("_")) continue;
    const key = snapshotKey(connectionId, sourceName);
    const list = documentsBySource.get(key);
    if (list) list.push(entry.parsed);
    else documentsBySource.set(key, [entry.parsed]);
  }
  for (const source of catalog.sources) {
    const key = snapshotKey(source.connectionId ?? "", source.sourceName);
    const snapshot: SemanticSourceSnapshot = {
      connectionId: source.connectionId ?? "",
      ...(source.schema ? { schema: source.schema } : {}),
      sourceName: source.sourceName,
      ...(source.physicalTable ? { physicalTable: source.physicalTable } : {}),
      origin: source.origin ?? "manifest",
      documents: documentsBySource.get(key) ?? []
    };

    // Local authority: schema-level table definition (manifest) overridden by
    // the source overlay, both from the same in-memory batch.
    const connDir = source.connectionId ?? "";
    const schemaRelative = source.schema ? `${connDir}/_schema/${source.schema}.yaml` : null;
    const schemaEntry = schemaRelative
      ? entries.find((entry) => entry.relative === schemaRelative)
      : undefined;
    const tables = asRecord(asRecord(schemaEntry?.parsed)?.tables);
    const tableDef = tables ? asRecord(tables[source.sourceName]) : null;
    const overlayEntry = entries.find((entry) => entry.relative === `${connDir}/${source.sourceName}.yaml`);
    const overlayDoc = asRecord(overlayEntry?.parsed);
    semanticYamlSnapshot.set(key, { ...snapshot, joins: overlayDoc?.joins ?? tableDef?.joins });
    authoritativeSources.set(
      key,
      buildLocalAuthoritativeSource(tableDef ?? null, overlayDoc)
    );
  }

  return {
    ok: true,
    bundle: {
      integrity: "complete",
      catalog,
      catalogIndex: buildCatalogFactIndex(catalog),
      sourceMap,
      semanticYamlSnapshot,
      fieldExposureSnapshot,
      queryGuardSnapshot,
      authoritativeSources,
      fingerprint
    }
  };
}

/**
 * REQ-0282 §3.2.3 — acquire the five-component bundle with a
 * read-before / in-memory-derivation / read-after fence. A single retry is
 * allowed inside the request budget; a second mismatch fails closed.
 */
export async function acquireCoherentReadSourceBundle(
  deps: ReadSourceBundleDeps
): Promise<ReadSourceBundleOutcome> {
  let lastReason = "bundle_build_fence_mismatch";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const outcome = await buildOnce(deps);
    if (outcome.ok) return outcome;
    lastReason = outcome.reason;
    if (!("retryable" in outcome) || outcome.retryable !== true) {
      return { ok: false, reason: lastReason };
    }
  }
  return { ok: false, reason: lastReason };
}

// ─── contract 3/5: candidate authorization + decision ──────────────────────

export type AuthorizedReadSourceTarget = {
  readonly candidate: ReadSourceCandidate;
  readonly execArgs: CanonicalReadSourceExecArgs;
  readonly aclDecision: AclDecision;
};

export type ReadSourceResolution =
  | { readonly status: "invalid_arguments"; readonly reason: string }
  | { readonly status: "bundle_unavailable"; readonly reason: string }
  | { readonly status: "authorization_snapshot_unavailable" }
  | { readonly status: "source_not_found"; readonly internalReason: string }
  | {
      readonly status: "ambiguous_source";
      readonly targets: ReadonlyArray<AuthorizedReadSourceTarget>;
      readonly hints: ReadonlyArray<{ connectionId: string; sourceName: string; nameKind: "source" }>;
    }
  | {
      readonly status: "resolved";
      readonly target: AuthorizedReadSourceTarget;
      readonly permissions: Extract<RoleResolutionResult, { ok: true }>["permissions"];
      readonly bundle: CoherentReadSourceBundle;
      readonly input: NormalizedReadSourceInput;
    };

export type ResolveReadSourceDeps = ReadSourceBundleDeps & {
  readonly identity: Identity;
  readonly rawArgs: unknown;
  readonly loadPermissions?: () => Promise<RoleResolutionResult>;
  readonly authorizeCandidate?: typeof authorizeAndRewrite;
};

export async function resolveReadSourceRequest(
  deps: ResolveReadSourceDeps
): Promise<ReadSourceResolution> {
  const validation = validateAndNormalizeReadSourceInput(deps.rawArgs);
  if (!validation.ok) return { status: "invalid_arguments", reason: validation.reason };
  const input = validation.input;

  const bundleOutcome = await acquireCoherentReadSourceBundle({
    ...deps,
    connectionId: input.connectionId
  });
  if (!bundleOutcome.ok) {
    return { status: "bundle_unavailable", reason: bundleOutcome.reason };
  }
  const bundle = bundleOutcome.bundle;

  let permissions: RoleResolutionResult;
  try {
    permissions = await (deps.loadPermissions ?? (() => effectivePermissions(deps.identity)))();
  } catch {
    return { status: "authorization_snapshot_unavailable" };
  }
  if (!permissions.ok) {
    return { status: "authorization_snapshot_unavailable" };
  }

  const candidates = collectReadSourceCandidates({
    connectionId: input.connectionId,
    ...(input.schema ? { schema: input.schema } : {}),
    requested: input.sourceName,
    nameKind: input.nameKind,
    index: bundle.catalogIndex
  });

  const authorize = deps.authorizeCandidate ?? authorizeAndRewrite;
  const authorized: AuthorizedReadSourceTarget[] = [];
  let lastDenial = "source_not_found";
  for (const candidate of candidates) {
    const execArgs = buildCanonicalExecArgs(candidate);
    const aclDecision = await authorize(
      deps.identity,
      "lucy_read_source",
      execArgs,
      undefined,
      {
        sourceMap: bundle.sourceMap,
        resolution: permissions,
        exposureSnapshot: bundle.fieldExposureSnapshot
      }
    );
    if (aclDecision.allowed) {
      authorized.push({ candidate, execArgs, aclDecision });
    } else {
      lastDenial = aclDecision.reason ?? "source_not_found";
    }
  }

  if (authorized.length === 0) {
    return { status: "source_not_found", internalReason: lastDenial };
  }
  if (authorized.length > 1) {
    return {
      status: "ambiguous_source",
      targets: authorized,
      hints: buildExactSourceEscapeHints(authorized.map((target) => target.candidate))
    };
  }
  return { status: "resolved", target: authorized[0]!, bundle, input, permissions: permissions.permissions };
}

// ─── contract 5: public failure rendering ──────────────────────────────────

export type ReadSourceFailureRender = {
  readonly reason: string;
  readonly repair: string;
  readonly failureDimension: "参数不合法" | "用法与语义" | "系统可用性";
  readonly data?: Record<string, unknown>;
  /** Internal audit detail (never returned to the caller). */
  readonly detail?: string;
};

/**
 * REQ-0282 §3.5 — every read-source failure maps to the frozen public
 * vocabulary. Internal reasons (catalog partial load, duplicate names,
 * unauthorized target names) never reach the caller.
 */
export function renderReadSourceFailure(resolution: ReadSourceResolution): ReadSourceFailureRender {
  switch (resolution.status) {
    case "invalid_arguments":
      return {
        reason: "invalid_arguments",
        repair: "请仅传入规范参数 connectionId 与 sourceName（可选 schema、nameKind），不要混用空白、null、非字符串或多别名键。",
        failureDimension: "参数不合法",
        detail: resolution.reason
      };
    case "bundle_unavailable":
      return {
        reason: "semantic_catalog_unavailable",
        repair: "语义目录配置校验未通过或快照暂不可用，请稍后重试或联系治理方/运维排查。",
        failureDimension: "系统可用性",
        detail: resolution.reason
      };
    case "authorization_snapshot_unavailable":
      return {
        reason: "authorization_snapshot_unavailable",
        repair: "当前权限快照暂不可用，请稍后重试或联系运维排查。",
        failureDimension: "系统可用性",
        detail: "authorization_snapshot_unavailable"
      };
    case "source_not_found":
      return {
        reason: "source_not_found",
        repair: SOURCE_NOT_FOUND_MESSAGE,
        failureDimension: "用法与语义",
        detail: internalDenialReason(resolution.internalReason)
      };
    case "ambiguous_source":
      return {
        reason: "ambiguous_source",
        repair: `来源对应多个已授权语义来源。请改用 \`nameKind: "source"\` 并传入以下任一唯一参数重试：${resolution.hints
          .map((hint) => `{ connectionId: "${hint.connectionId}", sourceName: "${hint.sourceName}", nameKind: "source" }`)
          .join("、")}。`,
        failureDimension: "用法与语义",
        detail: "ambiguous_source",
        data: {
          candidates: resolution.hints.map((hint) => ({
            connectionId: hint.connectionId,
            sourceName: hint.sourceName,
            nameKind: hint.nameKind
          }))
        }
      };
    default:
      return {
        reason: "semantic_catalog_unavailable",
        repair: "语义目录配置校验未通过或快照暂不可用，请稍后重试或联系治理方/运维排查。",
        failureDimension: "系统可用性"
      };
  }
}

/**
 * REQ-0282 §3.5.2 — the frozen internal audit vocabulary never carries a table
 * or source name. Raw ACL codes collapse to one of the four allowed reasons.
 */
function internalDenialReason(reason: string): string {
  if (reason.startsWith("unknown_or_forbidden_connection")) return "unknown_or_forbidden_connection";
  if (reason.startsWith("table_forbidden") || reason.startsWith("capability_forbidden")
    || reason.startsWith("explicit_table_required") || reason.startsWith("row_policy")
    || reason.startsWith("field_exposure")) {
    return "target_acl_denied";
  }
  return "source_not_found";
}

export { AmbiguityCatalogLoadError, type ReadSourceNameKind };

/** One permission snapshot, one stale-store read, no per-edge I/O. */
export async function readRelationScope(
  identity: Identity, resolution: Extract<ReadSourceResolution, { status: "resolved" }>
): Promise<import("./read-source-joins.js").RelationScope | undefined> {
  const { bundle, target, permissions } = resolution;
  const { connectionId, sourceName } = target.candidate;
  const main = bundle.semanticYamlSnapshot.get(snapshotKey(connectionId, sourceName));
  if (!main?.joins || target.aclDecision.rowPolicyScopedReadSource) return;
  const { semanticStaleKeysForDiscovery } = await import("../semantic-execution-settle.js");
  const { bindMcpAuthorizationRefs } = await import("./authorization-barrier.js");
  const [grantFor, stale] = await Promise.all([
    ordinaryReadSourceGrants(identity, permissions, bundle.sourceMap), semanticStaleKeysForDiscovery()
  ]);
  const cache = new Map<string, Set<string> | undefined>();
  const refs: Array<NonNullable<ReturnType<typeof grantFor>>> = [];
  function resolve(name: string) {
    const matches = collectReadSourceCandidates({
      connectionId, requested: name, nameKind: "source", index: bundle.catalogIndex
    });
    if (matches.length !== 1) return;
    const match = matches[0];
    const key = snapshotKey(connectionId, name);
    const source = bundle.semanticYamlSnapshot.get(key);
    if (!source?.schema || !source.physicalTable || match.schema !== source.schema
        || match.physicalTable !== source.physicalTable || stale.has(`${connectionId}/${source.sourceName}`)) return;
    const ref = grantFor({
      connectionId: normalizeSourceRef(connectionId), sourceName: normalizeSourceRef(source.sourceName),
      schema: normalizeSourceRef(source.schema), physicalTable: normalizeSourceRef(source.physicalTable)
    });
    if (!ref) return;
    const admitted = admitSourceForDiscovery({ connectionId, schema: source.schema, sourceName: source.sourceName },
      bundle.fieldExposureSnapshot);
    const columns = bundle.authoritativeSources.get(key)?.columns;
    if (!admitted.allow || !columns) return;
    refs.push(ref);
    const excluded = admitted.decision.excluded;
    return new Set([...columns.keys()].filter(col => !excluded?.has(col)));
  }
  return {
    definitions: main.joins,
    columns(name) {
      if (!cache.has(name)) cache.set(name, resolve(name));
      return cache.get(name);
    },
    bind() { if (refs.length) bindMcpAuthorizationRefs(refs); }
  };
}
