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
import { isDeepStrictEqual } from "node:util";
import { coldStartSliceSpent, yieldToEventLoop } from "../admin/yield-slices.js";
import { currentMcpReloadGeneration } from "../runtime/mcp-process-work.js";
import { currentProcessPublishHolder } from "../publish-coordinator.js";
import { PUBLISH_BASELINE_REL } from "../publish-workbench-state.js";
import { parse as parseYaml } from "yaml";
import { residentCatalogYamlByDigest } from "../catalog-yaml-cache.js";
import {
  compiledManifestStoreEnabled, compiledManifestStoreLimits, loadCompiledManifest, storeCompiledPayload
} from "../compiled-manifest-store.js";
import {
  OFF_THREAD_YAML_THRESHOLD_BYTES, parseYamlOffMainThread, parseYamlOffMainThreadCompiled, withReadSourceWorkerBudget
} from "../yaml-parse-async.js";
import { normalizeSourceRef } from "../source-name-registry.js";
import {
  authorizeAndRewrite,
  buildSourceMapFromParsed,
  effectivePermissions,
  type AclDecision,
  type ParsedSourceMapEntry,
  type RoleResolutionResult,
  type SourceMapState
} from "./acl.js";
import type { Identity } from "./identity.js";
import {
  EXPECTED_LEDGERS_FILENAME, FIELD_EXPOSURE_UI_DIR, SERVING_GENERATION_FILENAME,
  loadServingGeneration, type ActivatedSnapshot
} from "./field-exposure.js";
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

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

// A publication may start and finish between observations, even if no
// source changes. Include the durable exposure inputs as well as the cached
// activated snapshot. An absent bootstrap file is distinct from a read error.
async function publishRevision(root: string): Promise<string> {
  const files = [
    PUBLISH_BASELINE_REL,
    path.join(FIELD_EXPOSURE_UI_DIR, SERVING_GENERATION_FILENAME),
    path.join(FIELD_EXPOSURE_UI_DIR, EXPECTED_LEDGERS_FILENAME)
  ];
  const revisions = await Promise.all(files.map(async relative => {
    try {
      return sha256(await readFile(path.join(root, relative)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "bootstrap";
      throw error;
    }
  }));
  return revisions.join("/");
}

function snapshotKey(connectionId: string, sourceName: string): string {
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

// LUCY-043: parse the bytes that the fence actually read. A path/mtime hit
// alone cannot prove that a cached document belongs to this request.
async function parseBundleDocument(
  bytes: Buffer, digest: string, manifestPath?: string, parseOverride?: ReadSourceBundleDeps["parseYamlImpl"]
): Promise<unknown> {
  if (parseOverride) return parseOverride(bytes.toString("utf8"));
  if (bytes.length < OFF_THREAD_YAML_THRESHOLD_BYTES) return parseYaml(bytes.toString("utf8"));
  // Only schema manifests may enter the compiled store. Never persist ktx.yaml.
  if (manifestPath) {
    const resident = await residentCatalogYamlByDigest(manifestPath, digest);
    if (resident !== undefined) return resident;
    if (compiledManifestStoreEnabled()) {
      const compiled = await loadCompiledManifest(digest, false);
      if (compiled !== undefined) return compiled;
      const { value, compiledPayload } = await parseYamlOffMainThreadCompiled(bytes.toString("utf8"), {
        maxBytes: compiledManifestStoreLimits.maxFileBytes
      });
      if (compiledPayload !== undefined) await storeCompiledPayload(digest, false, compiledPayload);
      return value;
    }
  }
  return parseYamlOffMainThread(bytes.toString("utf8"));
}

// Never start the next batch until all I/O from this one has settled. A large
// manifest gets its own batch. Stat sizes guide scheduling only, never trust.
const READ_WIDTH = 8;
function* readBatches(files: FenceEntry[]) {
  for (let start = 0; start < files.length;) {
    let end = start + 1;
    let bytes = files[start].size;
    while (end < files.length && end - start < READ_WIDTH &&
      bytes + files[end].size < OFF_THREAD_YAML_THRESHOLD_BYTES) {
      bytes += files[end++].size;
    }
    yield files.slice(start, end);
    start = end;
  }
}

async function buildOnce(deps: ReadSourceBundleDeps): Promise<ReadSourceBundleOutcome & { retryable?: boolean }> {
  const now = deps.now ?? Date.now;
  const readFileImpl = deps.readFileImpl ?? readFile;
  const statImpl = deps.statImpl ?? stat;

  if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };

  const mismatch = { ok: false, reason: "bundle_build_fence_mismatch", retryable: true } as const;
  const generation = currentMcpReloadGeneration();
  const publisher = currentProcessPublishHolder();
  const loadExposure = deps.loadFieldExposure ?? (() => loadServingGeneration({ projectRoot: deps.projectRoot }));
  let fieldExposureSnapshot: ActivatedSnapshot;
  let baseline: string;
  try {
    baseline = await publishRevision(deps.projectRoot);
    fieldExposureSnapshot = structuredClone(await loadExposure());
    if (fieldExposureSnapshot.admissionMode !== "OPEN"
      || fieldExposureSnapshot.generationId !== fieldExposureSnapshot.upstreamExecutionGenerationId
      || fieldExposureSnapshot.expectedSetLoad.state !== "ready") return mismatch;
  } catch {
    return mismatch;
  }

  let files: string[];
  try {
    files = await listYamlFiles(deps.semanticLayerDir);
  } catch {
    return { ok: false, reason: "catalog_listing_failed" };
  }
  if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };

  const ktxPath = path.join(deps.projectRoot, "ktx.yaml");
  const fingerprintPre: FenceEntry[] = [];
  let ktxPre: FenceEntry;
  try {
    for (let i = 0; i < files.length; i += READ_WIDTH) {
      if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };
      const batch = files.slice(i, i + READ_WIDTH);
      const stats = await Promise.allSettled(batch.map(async relative => {
        const { mtimeMs, size } = await statImpl(path.join(deps.semanticLayerDir, relative));
        return { relative, mtimeMs, size };
      }));
      for (const result of stats) {
        if (result.status === "rejected") return { ok: false, reason: "catalog_listing_failed" };
        fingerprintPre.push(result.value);
      }
    }
    if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };
    const ktxInfo = await statImpl(ktxPath);
    ktxPre = { relative: "ktx.yaml", mtimeMs: ktxInfo.mtimeMs, size: ktxInfo.size };
  } catch {
    return { ok: false, reason: "catalog_listing_failed" };
  }

  const entries: ParsedCatalogEntry[] = [];
  const digests = new Map<string, string>();
  for (const batch of readBatches(fingerprintPre)) {
    if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };
    const reads = await Promise.allSettled(batch.map(async ({ relative }) =>
      readFileImpl(path.join(deps.semanticLayerDir, relative))));
    for (const [i, result] of reads.entries()) {
      if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };
      const { relative } = batch[i];
      const error = { ok: false, reason: `catalog_partial_load_error:${relative}` } as const;
      if (result.status === "rejected") return error;
      const bytes = result.value;
      const digest = sha256(bytes);
      let parsed: unknown;
      try {
        parsed = await parseBundleDocument(bytes, digest,
          relative.split("/").includes("_schema") ? path.join(deps.semanticLayerDir, relative) : undefined,
          deps.parseYamlImpl);
      } catch {
        return error;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return error;
      digests.set(relative, digest);
      entries.push({ relative, parsed });
    }
  }

  if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };
  let ktxBytes: Buffer;
  try {
    ktxBytes = await readFileImpl(ktxPath);
  } catch {
    // An ENOENT between the pre-stat and read must never silently disable guards.
    return { ok: false, reason: "catalog_partial_load_error:ktx.yaml" };
  }
  const ktxDigest = sha256(ktxBytes);

  await readSourceBundleTestHooks.afterRead?.();
  if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };

  const manifestEntries: ParsedSourceMapEntry[] = entries
    .filter((entry) => entry.relative.split("/").includes("_schema"))
    .map((entry) => ({ relative: entry.relative, parsed: entry.parsed }));
  const sourceMap = await buildSourceMapFromParsed(manifestEntries, now());
  if (sourceMap.compileError) {
    return { ok: false, reason: sourceMap.compileError };
  }

  let sliceStarted = performance.now();
  const catalog = collectAmbiguityFacts(entries);
  if (catalog.compileError) {
    return { ok: false, reason: catalog.compileError };
  }

  let queryGuardSnapshot: QueryGuardConfig;
  {
    let ktxParsed: unknown;
    try {
      ktxParsed = await parseBundleDocument(ktxBytes, ktxDigest, undefined, deps.parseYamlImpl);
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

  const parsedByPath = new Map(entries.map(entry => [entry.relative, entry.parsed]));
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
    if (coldStartSliceSpent(sliceStarted)) {
      await yieldToEventLoop();
      sliceStarted = performance.now();
    }
    if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };
    const key = snapshotKey(source.connectionId ?? "", source.sourceName);
    semanticYamlSnapshot.set(key, {
      connectionId: source.connectionId ?? "",
      ...(source.schema ? { schema: source.schema } : {}),
      sourceName: source.sourceName,
      ...(source.physicalTable ? { physicalTable: source.physicalTable } : {}),
      origin: source.origin ?? "manifest",
      documents: documentsBySource.get(key) ?? []
    });

    // Local authority: schema-level table definition (manifest) overridden by
    // the source overlay, both from the same in-memory batch.
    const connDir = source.connectionId ?? "";
    const schemaRelative = source.schema ? `${connDir}/_schema/${source.schema}.yaml` : null;
    const schemaDoc = schemaRelative ? asRecord(parsedByPath.get(schemaRelative)) : null;
    const tables = asRecord(schemaDoc?.tables);
    const tableDef = tables ? asRecord(tables[source.sourceName]) : null;
    const overlayDoc = asRecord(parsedByPath.get(`${connDir}/${source.sourceName}.yaml`));
    authoritativeSources.set(
      key,
      buildLocalAuthoritativeSource(tableDef ?? null, overlayDoc)
    );
  }

  const catalogIndex = buildCatalogFactIndex(catalog);
  await readSourceBundleTestHooks.beforeFenceRecheck?.();

  // The post fence must read its own bytes. Size and mtime alone cannot
  // identify a rewrite, and the KTX guard is part of the very same bundle.
  const fingerprint = createHash("sha256").update(`ktx\0${ktxDigest}\n`);
  try {
    for (const batch of readBatches(fingerprintPre)) {
      if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };
      const checks = await Promise.allSettled(batch.map(async entry => {
        const absolute = path.join(deps.semanticLayerDir, entry.relative);
        const info = await statImpl(absolute);
        if (deps.signal?.aborted || info.mtimeMs !== entry.mtimeMs || info.size !== entry.size) return false;
        return sha256(await readFileImpl(absolute)) === digests.get(entry.relative);
      }));
      if (checks.some(check => check.status === "rejected" || !check.value)) return mismatch;
      for (const { relative } of batch) fingerprint.update(`${relative}\0${digests.get(relative)}\n`);
    }
    if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };
    const ktxInfo = await statImpl(ktxPath);
    if (ktxInfo.mtimeMs !== ktxPre.mtimeMs || ktxInfo.size !== ktxPre.size
      || sha256(await readFileImpl(ktxPath)) !== ktxDigest) return mismatch;
    if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };
    const filesAfter = await listYamlFiles(deps.semanticLayerDir);
    if (filesAfter.length !== files.length || filesAfter.some((file, index) => file !== files[index])
      || baseline !== await publishRevision(deps.projectRoot)
      || !isDeepStrictEqual(fieldExposureSnapshot, await loadExposure())
      || currentProcessPublishHolder() !== publisher
      || currentMcpReloadGeneration() !== generation) return mismatch;
  } catch {
    return mismatch;
  }

  return {
    ok: true,
    bundle: {
      integrity: "complete",
      catalog,
      catalogIndex,
      sourceMap,
      semanticYamlSnapshot,
      fieldExposureSnapshot,
      queryGuardSnapshot,
      authoritativeSources,
      fingerprint: fingerprint.digest("hex")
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
  return withReadSourceWorkerBudget(deps.signal, async () => {
    for (let attempt = 0; ; attempt++) {
      const outcome = await buildOnce(deps);
      if (deps.signal?.aborted) return { ok: false, reason: "request_aborted" };
      if (outcome.ok) return outcome;
      if (attempt === 1 || !outcome.retryable) return { ok: false, reason: outcome.reason };
    }
  });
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
  | { readonly status: "semantic_execution_stale" }
  | { readonly status: "source_not_found"; readonly internalReason: string }
  | {
      readonly status: "ambiguous_source";
      readonly targets: ReadonlyArray<AuthorizedReadSourceTarget>;
      readonly hints: ReadonlyArray<{ connectionId: string; sourceName: string; nameKind: "source" }>;
    }
  | {
      readonly status: "resolved";
      readonly target: AuthorizedReadSourceTarget;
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

  const loadPermissions = deps.loadPermissions ?? (() => effectivePermissions(deps.identity));
  let permissions: RoleResolutionResult;
  try {
    permissions = await loadPermissions();
  } catch {
    return { status: "authorization_snapshot_unavailable" };
  }
  if (!permissions.ok) {
    return { status: "authorization_snapshot_unavailable" };
  }

  const permissionRevision = permissions.permissions.snapshotHash;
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
    // REQ-0363: an orphan business file has no physical binding. A grant
    // for a different source with the same table name cannot identify it.
    if (candidate.origin === "overlay") {
      const key = snapshotKey(candidate.connectionId, candidate.sourceName);
      const source = bundle.semanticYamlSnapshot.get(key);
      const standalone = source?.documents.some(document => {
        const record = asRecord(document);
        return record?.table || record?.sql;
      });
      if (!standalone && !permissions.permissions.capabilities.some(grant =>
        grant.tool === "lucy_read_source" && snapshotKey(grant.connectionId, grant.sourceName) === key
      )) continue;
    }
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
    // A post-authorization execution hold must not remove a candidate
    // from ambiguity resolution or redirect a user to another definition.
    if (aclDecision.allowed || aclDecision.reason==="semantic_execution_stale") {
      authorized.push({ candidate, execArgs, aclDecision });
    } else {
      lastDenial = aclDecision.reason ?? "source_not_found";
    }
  }

  // Candidate checks can yield. Do not expose an old grant, even in hints.
  if (authorized.length > 0) {
    try {
      const latest = await loadPermissions();
      if (!latest.ok || latest.permissions.snapshotHash !== permissionRevision || deps.signal?.aborted) {
        return { status: "authorization_snapshot_unavailable" };
      }
    } catch {
      return { status: "authorization_snapshot_unavailable" };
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
  const target = authorized[0]!;
  if (!target.aclDecision.allowed) return { status: "semantic_execution_stale" };
  // Overlay-only candidates do not have a manifest entry in the ACL source
  // map. Check the canonical key only after authorization and disambiguation.
  const { candidate } = target;
  if (candidate.origin === "overlay") {
    const { isSemanticExecutionStale } = await import("../semantic-execution-settle.js");
    if (await isSemanticExecutionStale(deps.projectRoot, candidate.connectionId, candidate.sourceName)) {
      return { status: "semantic_execution_stale" };
    }
  }
  return { status: "resolved", target, bundle, input };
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
    case "semantic_execution_stale":
      return { reason: "semantic_execution_stale",failureDimension:"系统可用性",
        repair:"新口径尚未装载到问数面。请联系治理管理员核对并重验，再用原请求重试。" };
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
