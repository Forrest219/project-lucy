/**
 * Lucy v0.25 (L25-14 §3.5 / §5.5) — provenance-aware Schema Manifest field catalog.
 *
 * Authority: docs/specs/lucy-20261022-v2p5-row-permission-management-spec.md
 *   §3.5 (R5 行级条件字段可诊断), §5.5 (清单来源、字段诊断与 0.20.Z 缺陷修复边界),
 *   §9 (V20 / V21).
 *
 * Contract:
 * - The catalog status is derived from REAL I/O and parsing, never from a
 *   field-binding failure. `catalogLoaded = true` only when the Schema Manifest
 *   path resolved, the file was read, the YAML parsed, and the target table's
 *   catalog was built.
 * - Every failure carries a stage (`resolve → read → parse → catalog`) plus the
 *   connection / schema / table identity, so R5 can attribute the failure to
 *   「清单不可用」(operations) instead of 「字段不存在」(the user).
 * - All three outcomes fail closed: a field that cannot be bound stays unbound.
 *
 * ── D-03 / G5 boundary (spec §1.5, §11 D7) ───────────────────────────────────
 * The manifest path is resolved from the schema name the BINDING asked for, and
 * from that name only: `<connection>/_schema/<schema>.yaml`.
 *
 * This module deliberately does NOT look for a case-insensitive match in the
 * real directory. The source map lower-cases the schema name when it reads the
 * Manifest file names, so on a case-sensitive filesystem a disk file
 * `BIDM.yaml` is NOT reachable as `bidm.yaml`. That miss is reported as
 * `manifest_unavailable` / `stage=resolve` — an operations-side fault — and
 * NEVER as 「字段不存在」.
 *
 * The real case-insensitive resolution belongs to the 0.20.Z maintenance line
 * (spec §11 D7; docs/qa/security-findings.yaml D-03 `fixedIn: null`).
 * {@link resolveManifestFilePath} is the single place where that behaviour would
 * be switched on; nothing else in this module may grow a directory scan that
 * matches a differently-cased file name.
 * ──────────────────────────────────────────────────────────────────────────────
 */
import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { getCatalogEpoch } from "./epoch-counters.js";
import { parse } from "yaml";
import { readCatalogYamlEntry, residentCatalogYamlByDigest } from "../catalog-yaml-cache.js";
import { loadContentPaths } from "../paths.js";
import type {
  ResolvedCatalogAdapterCapabilities,
  RowPolicyCatalogCapabilityStatus
} from "./row-policy-capability.js";

export function normalizeRef(value: string): string {
  return value.trim().toLowerCase();
}

export interface SourceFieldCatalog {
  columns: Set<string>;
  measures: Set<string>;
  /** Normalized column name → declared SQL data type (lowercase) from Schema Manifest or overlay. */
  columnTypes?: Map<string, string>;
  /** Normalized column name → declared collation (lowercase) when present in Schema Manifest. */
  columnCollations?: Map<string, string>;
}

const AGGREGATE_CALL_RE =
  /\b(sum|count|avg|min|max|stddev|std|variance|group_concat|array_agg|string_agg)\s*\(/i;
const WINDOW_RE = /\b(over\s*\(|partition\s+by|rows\s+between|range\s+between)\b/i;
const EXPR_UNSAFE_RE = /;|--|\/\*|\*\//;
/** Keywords / row-level helpers allowed beside physical column identifiers. */
const EXPR_ALLOWED_IDENTS = new Set(
  [
    "and",
    "or",
    "not",
    "case",
    "when",
    "then",
    "else",
    "end",
    "null",
    "true",
    "false",
    "as",
    "in",
    "is",
    "like",
    "between",
    "cast",
    "year",
    "month",
    "day",
    "hour",
    "minute",
    "second",
    "interval",
    "extract",
    "from",
    "distinct"
  ].map((s) => s.toLowerCase())
);

/**
 * Spec 99 §3.2 — prove overlay computed/dimension is row-level and source-local.
 * Exported for unit tests.
 */
export function isProvenRowLevelExpr(
  expr: unknown,
  sourceName: string,
  physicalColumns: Set<string>
): boolean {
  if (typeof expr !== "string" || !expr.trim()) return false;
  const e = expr.trim();
  if (AGGREGATE_CALL_RE.test(e) || WINDOW_RE.test(e) || EXPR_UNSAFE_RE.test(e)) return false;

  for (const match of e.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    const left = match[1]!;
    const right = match[2]!;
    if (normalizeRef(left) !== normalizeRef(sourceName)) return false;
    if (!physicalColumns.has(normalizeRef(right))) return false;
  }

  // Fail-closed on bare identifiers that are neither physical columns nor allowlisted helpers.
  const withoutStrings = e.replace(/'[^']*'|"[^"]*"/g, " ");
  const withoutQualified = withoutStrings.replace(
    /\b[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*\b/g,
    " "
  );
  const withoutFuncs = withoutQualified.replace(/\b[A-Za-z_][A-Za-z0-9_]*\s*(?=\()/g, " ");
  for (const match of withoutFuncs.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    const id = normalizeRef(match[1]!);
    if (EXPR_ALLOWED_IDENTS.has(id) || physicalColumns.has(id)) continue;
    return false;
  }
  return true;
}

export type OverlayField = { name?: string; expr?: unknown; type?: unknown; data_type?: unknown; dataType?: unknown };

function extractColumnType(col: Record<string, unknown>): string | undefined {
  const raw = col.type ?? col.data_type ?? col.dataType;
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractColumnCollation(col: Record<string, unknown>): string | undefined {
  const raw = col.collation ?? col.collate;
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function addProvenOverlayFields(
  fields: OverlayField[] | undefined,
  sourceName: string,
  physical: Set<string>,
  into: Set<string>,
  columnTypes?: Map<string, string>
): void {
  for (const field of fields ?? []) {
    if (typeof field?.name !== "string" || !field.name.trim()) continue;
    const name = normalizeRef(field.name);
    // Overlay name that is already a physical column: allow (documentation / alias).
    if (physical.has(name) && (field.expr === undefined || field.expr === null || field.expr === "")) {
      into.add(name);
      if (columnTypes && !columnTypes.has(name)) {
        const declaredType = extractColumnType(field as Record<string, unknown>);
        if (declaredType) columnTypes.set(name, declaredType);
      }
      continue;
    }
    if (isProvenRowLevelExpr(field.expr, sourceName, physical)) {
      into.add(name);
      if (columnTypes) {
        const declaredType = extractColumnType(field as Record<string, unknown>);
        if (declaredType) columnTypes.set(name, declaredType);
      }
    }
  }
}

// ─── R5 provenance contract ────────────────────────────────────────────────────

/** Stage at which the Schema Manifest could not be turned into a field catalog. */
export type RowPolicyCatalogStage = "resolve" | "read" | "parse" | "catalog";

export type RowPolicyCatalogStatus = "loaded" | "manifest_unavailable" | "catalog_capability_unknown";

/** The four-tuple minus the field: connection / schema / table. */
export interface RowPolicyTableIdentity {
  connectionId: string;
  schema: string;
  sourceName: string;
}

/**
 * Deployment / adapter declaration for the field catalog.
 *
 * `schemaManifestCatalogProven === false` means the adapter or deployment cannot
 * prove that a Schema Manifest catalog is available. R5 then attributes the
 * failure to 「目录能力未知」and fails closed — it must never be guessed into
 * 「字段不存在」.
 *
 * Spec §14.4.1: the value is resolved BY THE SERVER. `undefined` is not
 * `proven`; a caller that passes nothing gets the server-resolved capability.
 */
export interface RowPolicyAdapterCapabilities {
  schemaManifestCatalogProven?: boolean;
  /** Why the capability resolved the way it did. */
  reason?: string;
  /** The resolved capability status. */
  status?: RowPolicyCatalogCapabilityStatus;
}

export type RowPolicyCatalogResult =
  | {
      status: "loaded";
      catalogLoaded: true;
      /**
       * The table's field catalog. `null` when the table exposes neither bindable
       * columns nor measures — the legacy `loadSourceFieldCatalog` shape, kept so
       * the existing `row_policy_field_unresolved:{no_catalog|unknown}` reason codes
       * do not drift.
       */
      catalog: SourceFieldCatalog | null;
      /** Semantic-layer-relative manifest path (deployment independent). */
      manifestPath: string;
      manifestPathDigest: string;
      /**
       * Digest of the Manifest CONTENT (not of its path).
       *
       * Spec §14.2.1: 「只记录 Manifest 路径摘要不足以证明内容未变」. The preview
       * confirmation binds the compile inputs to the actual bytes that were read.
       */
      manifestContentDigest: string;
      /** Digest of the overlay CONTENT that took part in the compilation. */
      overlayContentDigest?: string;
      connectionId: string;
      schema: string;
      sourceName: string;
    }
  | {
      status: "manifest_unavailable";
      catalogLoaded: false;
      stage: RowPolicyCatalogStage;
      reason: string;
      /**
       * Best-effort catalog gathered before the failure (the overlay may still
       * expose measures). `null` when nothing usable was found.
       */
      catalog: SourceFieldCatalog | null;
      connectionId: string;
      schema: string;
      sourceName: string;
    }
  | {
      status: "catalog_capability_unknown";
      catalogLoaded: false;
      reason: string;
      catalog: null;
      connectionId: string;
      schema: string;
      sourceName: string;
    };

interface CachedCatalog {
  catalog: SourceFieldCatalog | null;
  status: RowPolicyCatalogStatus;
  stage?: RowPolicyCatalogStage;
  reason?: string;
  manifestPath?: string;
  manifestPathDigest?: string;
  manifestContentDigest?: string;
  overlayContentDigest?: string;
}

const catalogCache = new Map<string, { epoch: number; signature: string; entry: CachedCatalog }>();

/**
 * REQ-0171 S5 / REQ-0172 — the display cache misses per SOURCE, but a Schema
 * Manifest holds thousands of tables: without sharing, every scoped table of a
 * wide Role re-read and re-parsed the whole file (2,800-table Role ×
 * 3,200-table manifest → 124 s and ≈950 MiB RSS from up to 8 concurrent full
 * parse trees). Misses of the display path therefore read the manifest through
 * the shared frozen `readCatalogYaml` value (the same parse the source map
 * already holds) and keep only the per-file table index, keyed by the content
 * digest and dropped shortly after its last use. Phase reads never use this.
 */
const DISPLAY_MANIFEST_FILE_RETENTION_MS = 5_000;
const DISPLAY_MANIFEST_FILE_MAX_ENTRIES = 4;
const displayManifestFiles = new Map<string, {
  digest: string;
  resolved: ResolvedManifestFile;
  timer?: NodeJS.Timeout;
}>();

function scheduleDisplayManifestFileEviction(absPath: string): void {
  const record = displayManifestFiles.get(absPath);
  if (!record) return;
  if (record.timer) clearTimeout(record.timer);
  record.timer = setTimeout(() => {
    if (displayManifestFiles.get(absPath) === record) displayManifestFiles.delete(absPath);
  }, DISPLAY_MANIFEST_FILE_RETENTION_MS);
  record.timer.unref?.();
}

function isYamlParseError(error: unknown): boolean {
  return error instanceof Error && /^YAML/.test(error.name);
}

async function displayResolvedManifestFile(absPath: string, relPath: string): Promise<ResolvedManifestFile> {
  let read: { value: unknown; digest: string };
  try {
    read = await readCatalogYamlEntry(absPath);
  } catch (error) {
    if (isYamlParseError(error)) {
      return {
        relPath,
        failure: { stage: "parse", reason: `manifest_unparsable:${relPath}:${errorMessage(error)}` }
      };
    }
    return {
      relPath,
      failure: {
        stage: isMissingFileError(error) ? "resolve" : "read",
        reason: `manifest_unreadable:${relPath}:${errorMessage(error)}`
      }
    };
  }
  const contentDigest = read.digest.slice(0, 32);
  const hit = displayManifestFiles.get(absPath);
  if (hit && hit.digest === contentDigest) {
    scheduleDisplayManifestFileEviction(absPath);
    return hit.resolved;
  }
  if (hit?.timer) clearTimeout(hit.timer);
  displayManifestFiles.delete(absPath);
  const root = validateManifestRoot(read.value);
  const resolved: ResolvedManifestFile = root.ok
    ? { relPath, contentDigest, tables: root.tables, tableIndex: indexManifestTables(root.tables) }
    : { relPath, contentDigest, failure: { stage: root.failure.stage, reason: `${root.failure.reason}:${relPath}` } };
  while (displayManifestFiles.size >= DISPLAY_MANIFEST_FILE_MAX_ENTRIES) {
    const oldest = displayManifestFiles.keys().next().value as string;
    const evicted = displayManifestFiles.get(oldest);
    if (evicted?.timer) clearTimeout(evicted.timer);
    displayManifestFiles.delete(oldest);
  }
  displayManifestFiles.set(absPath, { digest: contentDigest, resolved });
  scheduleDisplayManifestFileEviction(absPath);
  return resolved;
}

export function resetRowPolicyCatalogCacheForTests(): void {
  catalogCache.clear();
  for (const record of displayManifestFiles.values()) if (record.timer) clearTimeout(record.timer);
  displayManifestFiles.clear();
}

/**
 * REQ-0172 Day-0 follow-up — optional phase-owned Schema Manifest memo.
 *
 * One preview or strict save/lock phase reads MANY tables out of the SAME
 * Schema Manifest file; reading + parsing the whole manifest per individual
 * table is what blew up the wide-Role phase (≈2,800 tables × one manifest →
 * ≈2,800 full reads + parses). A phase carries each RESOLVED file's fresh
 * bytes, parsed + root-validated document and actual-content digest, so the
 * phase pays one physical read/parse per resolved file while every table
 * keeps its own pick/validation and failure-attribution branches.
 *
 * Contract:
 * - Phase-owned only: created per preview / save phase and dropped with it.
 *   Nothing crosses a phase, a request or a mutable reload.
 * - Fresh bytes only: a memo record is filled by an actual read + parse in
 *   THIS phase — phase freshness never derives from a stat / epoch signature,
 *   and phase facts are NEVER written into the process-global
 *   `catalogCache` display cache.
 * - The recorded digest is SHA-256 over the actual content read — exactly
 *   what the direct (non-phase) path reports.
 */
export interface RowPolicyCatalogPhase {
  /**
   * The per-source fresh catalog reads of THIS phase, keyed exactly like the
   * process-global cache. Entries are built fresh inside the phase and shared
   * only within it — the phase never reads from or writes to `catalogCache`.
   */
  readonly entries: Map<string, Promise<CachedCatalog>>;
  /** Read/parse memo keyed by the RESOLVED absolute manifest file path. */
  readonly files: Map<string, Promise<ResolvedManifestFile>>;
  /**
   * Truthful read count: increments exactly when the phase invokes a physical
   * manifest read/parse (a `files` memo miss). Hits perform none.
   */
  manifestFileReads: number;
  /**
   * REQ-0172 H-01 — true once {@link disposeRowPolicyCatalogPhase} has torn
   * down this phase at the end of its lifetime. Any accidental post-dispose
   * read fails closed instead of silently re-reading drifted disk bytes
   * (Codex B-04 guard).
   */
  disposed: boolean;
}

export function createRowPolicyCatalogPhase(): RowPolicyCatalogPhase {
  return { entries: new Map(), files: new Map(), manifestFileReads: 0, disposed: false };
}

/**
 * REQ-0172 H-01 — terminal teardown of a phase-owned catalog memo.
 *
 * Drops all retained field Sets (`entries`) and parsed Schema Manifest ASTs
 * (`files`) while preserving `manifestFileReads` as a truthful counter. Marks
 * the phase `disposed` so no subsequent call can silently miss and re-read
 * potentially drifted disk bytes (Codex B-04). Idempotent.
 */
export function disposeRowPolicyCatalogPhase(phase: RowPolicyCatalogPhase): void {
  phase.entries.clear();
  phase.files.clear();
  phase.disposed = true;
}

function catalogCacheKey(connectionId: string, sourceName: string, schema?: string): string {
  return `${normalizeRef(connectionId)}\0${normalizeRef(sourceName)}\0${normalizeRef(schema ?? "")}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * A missing file is a RESOLUTION failure (the requested path does not exist);
 * every other I/O failure is a READ failure. Both are `manifest_unavailable`.
 */
function isMissingFileError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT" || code === "ENOTDIR") return true;
  return /no such file/i.test(errorMessage(error));
}

/**
 * ── D-03 / G5 RESOLUTION ──────────────────────────────────────────────────────
 * Resolve the Schema Manifest file for one schema, from the schema name the
 * BINDING asked for.
 *
 * The source map lower-cases the schema name when it reads the Manifest file
 * names, while the files on disk keep their original case (`BIDM.yaml`). On a
 * case-sensitive filesystem the plain `bidm.yaml` path does not exist, so the
 * resolution scans the schema directory and matches the manifest file name
 * case-insensitively — the behaviour spec §5.5 prescribes, and the only place
 * allowed to grow such a scan.
 *
 * The exact disk file name that was matched is returned, so the caller reports
 * the real path in its reason / manifestPath instead of the requested one.
 *
 * When the directory cannot be listed, the requested path is returned unchanged
 * and the caller reports `manifest_unavailable` / `stage=resolve` (operations) —
 * never as 「字段不存在」.
 * ──────────────────────────────────────────────────────────────────────────────
 */
export async function resolveManifestFilePath(schemaDir: string, schema: string): Promise<string> {
  const requested = path.join(schemaDir, `${schema}.yaml`);
  const want = normalizeRef(schema);
  let entries: string[];
  try {
    entries = await readdir(schemaDir);
  } catch {
    return requested;
  }
  for (const entry of entries) {
    if (!entry.endsWith(".yaml") && !entry.endsWith(".yml")) continue;
    if (normalizeRef(entry.replace(/\.ya?ml$/i, "")) !== want) continue;
    return path.join(schemaDir, entry);
  }
  return requested;
}

interface ManifestTableEntry {
  columns?: Array<{ name?: string }>;
}

/**
 * Spec §14.4.2 — reliable catalog structure.
 *
 * A Manifest is only a RELIABLE catalog when its shape proves the target table's
 * column set. YAML being parseable is NOT enough: `tables: {fin: {}}` and
 * `columns: "oops"` parse fine and would otherwise be reported as 「字段不存在」.
 *
 * The stage split is fixed by the contract:
 * - shape invalid (root / `tables` / table entry / `columns` array / column item /
 *   column name) → `parse`
 * - target table absent, target structure unbuildable, duplicate normalized
 *   column name → `catalog`
 */
interface ShapeFailure {
  stage: RowPolicyCatalogStage;
  reason: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Validate the Manifest root and its `tables` map.
 *
 * Returns the `tables` record on success; a shape failure on failure.
 */
function validateManifestRoot(
  manifest: unknown
): { ok: true; tables: Record<string, unknown> } | { ok: false; failure: ShapeFailure } {
  if (!isPlainObject(manifest)) {
    return { ok: false, failure: { stage: "parse", reason: "manifest_root_invalid" } };
  }
  const tables = manifest.tables;
  if (!isPlainObject(tables)) {
    return { ok: false, failure: { stage: "parse", reason: "manifest_tables_invalid" } };
  }
  return { ok: true, tables };
}

/**
 * Pick the target table entry. A missing target is a `catalog` failure — the
 * document is well-formed, the table simply is not in it.
 *
 * When a first-wins normalized-name index is supplied (built once per parsed
 * manifest), the normalized fallback consults it instead of re-scanning every
 * key — same first-match outcome as the historical scan, in O(1).
 */
function pickManifestTableEntry(
  tables: Record<string, unknown>,
  sourceName: string,
  normalizedIndex?: ReadonlyMap<string, unknown>
): { ok: true; entry: unknown } | { ok: false; failure: ShapeFailure } {
  const direct = tables[sourceName];
  if (direct !== undefined) return { ok: true, entry: direct };
  const want = normalizeRef(sourceName);
  if (normalizedIndex) {
    // `.has`, not a truthy `.get`: a key present with an `undefined` entry
    // still wins — exactly like the historical `Object.entries(...).find(...)`
    // scan, which returns such a [key, undefined] pair.
    if (normalizedIndex.has(want)) return { ok: true, entry: normalizedIndex.get(want) };
  } else {
    const found = Object.entries(tables).find(([key]) => normalizeRef(key) === want);
    if (found) return { ok: true, entry: found[1] };
  }
  return {
    ok: false,
    failure: { stage: "catalog", reason: `manifest_table_absent:${normalizeRef(sourceName)}` }
  };
}

/**
 * First-wins normalized-name index over a validated `tables` record.
 *
 * Registers the FIRST entry per normalized key, in insertion order, exactly
 * like the historical `Object.entries(...).find(...)` scan it replaces. The
 * values are the immutable parsed YAML nodes — callers only ever read them
 * through `validateManifestTableEntry`.
 */
function indexManifestTables(tables: Record<string, unknown>): ReadonlyMap<string, unknown> {
  const index = new Map<string, unknown>();
  for (const [key, entry] of Object.entries(tables)) {
    const normalized = normalizeRef(key);
    if (!index.has(normalized)) index.set(normalized, entry);
  }
  return index;
}

/**
 * Validate one table entry and extract its physical column set.
 *
 * `columns` must be EXPLICITLY present as an array. An absent `columns` is not a
 * zero-column table — it is an unreliable catalog, so it must never be reported
 * as 「字段不存在」.
 */
function validateManifestTableEntry(
  entry: unknown
): { ok: true; columns: Set<string>; columnTypes: Map<string, string>; columnCollations: Map<string, string> } | { ok: false; failure: ShapeFailure } {
  if (!isPlainObject(entry)) {
    return { ok: false, failure: { stage: "parse", reason: "manifest_table_entry_invalid" } };
  }
  const columns = entry.columns;
  if (!Array.isArray(columns)) {
    return {
      ok: false,
      failure: {
        stage: "parse",
        reason: columns === undefined ? "manifest_columns_missing" : "manifest_columns_not_array"
      }
    };
  }
  const physical = new Set<string>();
  const columnTypes = new Map<string, string>();
  const columnCollations = new Map<string, string>();
  for (const col of columns) {
    if (!isPlainObject(col)) {
      return { ok: false, failure: { stage: "parse", reason: "manifest_column_invalid" } };
    }
    const name = col.name;
    if (typeof name !== "string" || !name.trim()) {
      return { ok: false, failure: { stage: "parse", reason: "manifest_column_name_invalid" } };
    }
    const normalized = normalizeRef(name);
    if (physical.has(normalized)) {
      // A duplicate normalized column name is a CATALOG conflict: the column set
      // cannot be claimed complete. It must not be silently de-duplicated.
      return {
        ok: false,
        failure: { stage: "catalog", reason: `manifest_duplicate_column:${normalized}` }
      };
    }
    physical.add(normalized);
    const declaredType = extractColumnType(col);
    if (declaredType) columnTypes.set(normalized, declaredType);
    const declaredCollation = extractColumnCollation(col);
    if (declaredCollation) columnCollations.set(normalized, declaredCollation);
  }
  return { ok: true, columns: physical, columnTypes, columnCollations };
}

interface PhysicalColumnsOutcome {
  columns: Set<string>;
  columnTypes?: Map<string, string>;
  columnCollations?: Map<string, string>;
  status: "loaded" | "manifest_unavailable";
  stage?: RowPolicyCatalogStage;
  reason?: string;
  /** Semantic-layer-relative manifest path. */
  manifestPath?: string;
  /** Digest of the Manifest CONTENT that was read. */
  contentDigest?: string;
}

function contentDigestOf(content: string): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 32);
}

/**
 * One RESOLVED manifest file as read and parsed ONCE in a phase.
 *
 * Immutable after construction: the `tables` record and the first-wins
 * normalized-name index are shared read-only across the tables parsed out of
 * this file; per-table validation still builds each caller's own column set.
 */
export interface ResolvedManifestFile {
  /** Semantic-layer-relative path (used verbatim in reasons / manifestPath). */
  readonly relPath: string;
  /** The root-validated document's `tables` record; absent when `failure` is set. */
  readonly tables?: Record<string, unknown>;
  /**
   * The first-wins index over `tables`; attached by the shared-file memos
   * (`phaseResolvedManifestFile`／`displayResolvedManifestFile`) and absent
   * when `failure` is set.
   */
  readonly tableIndex?: ReadonlyMap<string, unknown>;
  /** SHA-256 digest over the actual content read (absent on read failure). */
  readonly contentDigest?: string;
  /** The attributed read/parse/root failure, when the file could not be used. */
  readonly failure?: ShapeFailure;
}

/**
 * The single copy of the resolved-file pipeline: read fresh bytes → digest
 * the actual content → parse → root-validate. Every failure keeps its
 * historical stage + attributed reason. The first-wins table index is built
 * by the shared-file memos (once per resolved file).
 */
async function readResolvedManifestFile(absPath: string, relPath: string): Promise<ResolvedManifestFile> {
  let content: string;
  try {
    content = await readFile(absPath, "utf-8");
  } catch (error) {
    return {
      relPath,
      failure: {
        stage: isMissingFileError(error) ? "resolve" : "read",
        reason: `manifest_unreadable:${relPath}:${errorMessage(error)}`
      }
    };
  }
  const fullDigest = createHash("sha256").update(content).digest("hex");
  const contentDigest = fullDigest.slice(0, 32);
  let manifest: unknown;
  try {
    manifest = (await residentCatalogYamlByDigest(absPath, fullDigest)) ?? parse(content);
  } catch (error) {
    return {
      relPath,
      contentDigest,
      failure: { stage: "parse", reason: `manifest_unparsable:${relPath}:${errorMessage(error)}` }
    };
  }
  const root = validateManifestRoot(manifest);
  if (!root.ok) {
    return {
      relPath,
      contentDigest,
      failure: { stage: root.failure.stage, reason: `${root.failure.reason}:${relPath}` }
    };
  }
  return { relPath, contentDigest, tables: root.tables };
}

/**
 * Phase-memoized variant: at most ONE physical read/parse per resolved file
 * per phase (the memo stores the PROMISE so concurrent first loads share the
 * same read). Fresh bytes always — never a stat/epoch-trusted answer. The
 * first-wins table index is built here, once per resolved file, because the
 * phase shares the file across MANY table picks.
 */
function phaseResolvedManifestFile(
  phase: RowPolicyCatalogPhase,
  absPath: string,
  relPath: string
): Promise<ResolvedManifestFile> {
  if (phase.disposed) {
    return Promise.reject(new Error("row_policy_catalog_phase_disposed"));
  }
  let pending = phase.files.get(absPath);
  if (!pending) {
    phase.manifestFileReads += 1;
    pending = readResolvedManifestFile(absPath, relPath).then((resolved) =>
      resolved.tables ? { ...resolved, tableIndex: indexManifestTables(resolved.tables) } : resolved
    );
    phase.files.set(absPath, pending);
  }
  return pending;
}

/**
 * Read the physical columns of one table out of the Schema Manifest, with the
 * stage of any failure. When a schema is requested, ONLY the requested path is
 * read (D-03 policy). When no schema is requested, the schema directory is
 * scanned — the legacy behaviour — and every file is still read by its exact
 * disk name.
 *
 * An optional {@link RowPolicyCatalogPhase} memoizes the resolved-file
 * read/parse across the tables of one phase; the per-table pick / validation
 * branches and their failure attribution run unchanged for every table.
 */
async function loadPhysicalColumnsWithProvenance(
  connectionId: string,
  sourceName: string,
  schema?: string,
  phase?: RowPolicyCatalogPhase
): Promise<PhysicalColumnsOutcome> {
  const empty = new Set<string>();
  const semanticLayer = (await loadContentPaths()).semanticLayer;
  const schemaDir = path.join(semanticLayer, connectionId, "_schema");
  const relDir = `${normalizeRef(connectionId)}/_schema`;

  if (schema) {
    const file = await resolveManifestFilePath(schemaDir, schema);
    // The resolved file may keep its original case on disk (`BIDM.yaml`); report
    // the real relative path so the reason and manifestPath point at the file
    // that was actually read.
    const relPath = `${relDir}/${path.basename(file)}`;
    const resolved = phase
      ? await phaseResolvedManifestFile(phase, file, relPath)
      : await displayResolvedManifestFile(file, relPath);
    if (resolved.failure) {
      return {
        columns: empty,
        status: "manifest_unavailable",
        stage: resolved.failure.stage,
        reason: resolved.failure.reason
      };
    }
    const entry = pickManifestTableEntry(resolved.tables!, sourceName, resolved.tableIndex);
    if (!entry.ok) {
      return {
        columns: empty,
        status: "manifest_unavailable",
        stage: entry.failure.stage,
        reason: `${entry.failure.reason}:${relPath}`
      };
    }
    const validated = validateManifestTableEntry(entry.entry);
    if (!validated.ok) {
      return {
        columns: empty,
        status: "manifest_unavailable",
        stage: validated.failure.stage,
        reason: `${validated.failure.reason}:${relPath}`
      };
    }
    return {
      columns: validated.columns,
      columnTypes: validated.columnTypes,
      columnCollations: validated.columnCollations,
      status: "loaded",
      manifestPath: resolved.relPath,
      contentDigest: resolved.contentDigest
    };
  }

  // No schema requested: scan the schema directory (legacy behaviour).
  let entries: string[];
  try {
    entries = await readdir(schemaDir);
  } catch (error) {
    return {
      columns: empty,
      status: "manifest_unavailable",
      stage: "resolve",
      reason: `manifest_dir_unavailable:${relDir}:${errorMessage(error)}`
    };
  }
  const files = entries
    .filter((entry) => entry.endsWith(".yaml") || entry.endsWith(".yml"))
    .sort((a, b) => a.localeCompare(b));
  let firstFailure: { stage: RowPolicyCatalogStage; reason: string } | undefined;
  for (const fileName of files) {
    const relPath = `${relDir}/${fileName}`;
    const resolved = phase
      ? await phaseResolvedManifestFile(phase, path.join(schemaDir, fileName), relPath)
      : await displayResolvedManifestFile(path.join(schemaDir, fileName), relPath);
    if (resolved.failure) {
      firstFailure ??= resolved.failure;
      continue;
    }
    const entry = pickManifestTableEntry(resolved.tables!, sourceName, resolved.tableIndex);
    if (!entry.ok) {
      firstFailure ??= {
        stage: entry.failure.stage,
        reason: `${entry.failure.reason}:${relPath}`
      };
      continue;
    }
    const validated = validateManifestTableEntry(entry.entry);
    if (!validated.ok) {
      firstFailure ??= {
        stage: validated.failure.stage,
        reason: `${validated.failure.reason}:${relPath}`
      };
      continue;
    }
    const columns = validated.columns;
    if (columns.size === 0) continue;
    return {
      columns,
      columnTypes: validated.columnTypes,
      columnCollations: validated.columnCollations,
      status: "loaded",
      manifestPath: resolved.relPath,
      contentDigest: resolved.contentDigest
    };
  }
  return {
    columns: empty,
    status: "manifest_unavailable",
    stage: firstFailure?.stage ?? "catalog",
    reason: firstFailure?.reason ?? `manifest_table_absent:${relDir}:${normalizeRef(sourceName)}`
  };
}

function manifestPathDigest(manifestPath: string): string {
  return createHash("sha256").update(manifestPath).digest("hex").slice(0, 16);
}

interface OverlayOutcome {
  /** Proven overlay fields and measures. */
  columns: Set<string>;
  measures: Set<string>;
  columnTypes: Map<string, string>;
  /** Digest of the overlay CONTENT (absent when the overlay is optional and missing). */
  contentDigest?: string;
  /** Set when the overlay could not be used. */
  failure?: ShapeFailure;
}

/**
 * Spec §14.4.2 — the overlay that takes part in the compilation must be validated.
 *
 * The overlay is OPTIONAL: a missing overlay file is not a fault (the physical
 * columns already form a catalog). Every other overlay fault is a real fault and
 * must NOT be swallowed:
 * - YAML syntax failure → `parse`
 * - read failure (other than "missing") → `catalog`
 * - invalid `columns` / `dimensions` / `measures` structure → `catalog`
 *
 * An overlay fault may never be attributed to 「字段不存在」.
 */
async function loadOverlayWithProvenance(
  connectionId: string,
  sourceName: string,
  physicalColumns: Set<string>
): Promise<OverlayOutcome> {
  const columns = new Set<string>();
  const measures = new Set<string>();
  const columnTypes = new Map<string, string>();
  const overlayPath = path.join(
    (await loadContentPaths()).semanticLayer,
    connectionId,
    `${sourceName}.yaml`
  );
  const relPath = `${normalizeRef(connectionId)}/${sourceName}.yaml`;

  let content: string;
  try {
    content = await readFile(overlayPath, "utf-8");
  } catch (error) {
    if (isMissingFileError(error)) {
      // The overlay is optional. Nothing to add, nothing to blame.
      return { columns, measures, columnTypes };
    }
    return {
      columns,
      measures,
      columnTypes,
      failure: { stage: "catalog", reason: `overlay_unreadable:${relPath}:${errorMessage(error)}` }
    };
  }

  let yaml: unknown;
  try {
    yaml = parse(content);
  } catch (error) {
    return {
      columns,
      measures,
      columnTypes,
      failure: { stage: "parse", reason: `overlay_unparsable:${relPath}:${errorMessage(error)}` }
    };
  }

  if (yaml === null || yaml === undefined) {
    // An empty overlay document carries no fields; treat it as an absent overlay.
    return { columns, measures, columnTypes, contentDigest: contentDigestOf(content) };
  }
  if (!isPlainObject(yaml)) {
    return {
      columns,
      measures,
      columnTypes,
      failure: { stage: "catalog", reason: `overlay_root_invalid:${relPath}` }
    };
  }

  for (const key of ["columns", "dimensions", "measures"] as const) {
    const value = yaml[key];
    if (value === undefined || value === null) continue;
    if (!Array.isArray(value)) {
      return {
        columns,
        measures,
        columnTypes,
        failure: { stage: "catalog", reason: `overlay_${key}_not_array:${relPath}` }
      };
    }
    for (const item of value) {
      if (!isPlainObject(item)) {
        return {
          columns,
          measures,
          columnTypes,
          failure: { stage: "catalog", reason: `overlay_${key}_item_invalid:${relPath}` }
        };
      }
      if (item.name !== undefined && typeof item.name !== "string") {
        return {
          columns,
          measures,
          columnTypes,
          failure: { stage: "catalog", reason: `overlay_${key}_name_invalid:${relPath}` }
        };
      }
    }
  }

  addProvenOverlayFields(yaml.columns as OverlayField[] | undefined, sourceName, physicalColumns, columns, columnTypes);
  addProvenOverlayFields(yaml.dimensions as OverlayField[] | undefined, sourceName, physicalColumns, columns, columnTypes);
  for (const measure of (yaml.measures as Array<{ name?: unknown }> | undefined) ?? []) {
    if (typeof measure?.name === "string" && measure.name.trim()) {
      measures.add(normalizeRef(measure.name));
    }
  }

  return { columns, measures, columnTypes, contentDigest: contentDigestOf(content) };
}

async function buildCachedCatalog(
  connectionId: string,
  sourceName: string,
  schema?: string,
  phase?: RowPolicyCatalogPhase
): Promise<CachedCatalog> {
  const physical = await loadPhysicalColumnsWithProvenance(connectionId, sourceName, schema, phase);
  const columns = new Set<string>(physical.columns);
  const measures = new Set<string>();
  const columnTypes = new Map<string, string>(physical.columnTypes ?? []);
  const columnCollations = new Map<string, string>(physical.columnCollations ?? []);

  const overlay = await loadOverlayWithProvenance(connectionId, sourceName, physical.columns);
  for (const name of overlay.columns) columns.add(name);
  for (const name of overlay.measures) measures.add(name);
  for (const [name, declaredType] of overlay.columnTypes) {
    if (!columnTypes.has(name)) columnTypes.set(name, declaredType);
  }

  const built: SourceFieldCatalog = {
    columns,
    measures,
    ...(columnTypes.size > 0 ? { columnTypes } : {}),
    ...(columnCollations.size > 0 ? { columnCollations } : {})
  };
  const catalog = columns.size === 0 && measures.size === 0 ? null : built;

  if (physical.status === "loaded" && !overlay.failure) {
    const manifestPath = physical.manifestPath ?? `${normalizeRef(connectionId)}/_schema/${schema ?? ""}.yaml`;
    return {
      catalog,
      status: "loaded",
      manifestPath,
      manifestPathDigest: manifestPathDigest(manifestPath),
      manifestContentDigest: physical.contentDigest ?? "",
      overlayContentDigest: overlay.contentDigest
    };
  }
  if (physical.status === "loaded" && overlay.failure) {
    // The physical columns loaded, but the overlay that takes part in the
    // compilation is not usable. The catalog is NOT reliable, so the failure is
    // attributed to the overlay's stage — never to 「字段不存在」.
    return {
      catalog,
      status: "manifest_unavailable",
      stage: overlay.failure.stage,
      reason: overlay.failure.reason,
      manifestPath: physical.manifestPath,
      manifestPathDigest: manifestPathDigest(physical.manifestPath ?? ""),
      manifestContentDigest: physical.contentDigest ?? "",
      overlayContentDigest: overlay.contentDigest
    };
  }
  return {
    catalog,
    status: "manifest_unavailable",
    stage: physical.stage ?? "resolve",
    reason: physical.reason ?? "manifest_unavailable"
  };
}

async function cachedCatalogEntry(
  connectionId: string,
  sourceName: string,
  schema?: string,
  phase?: RowPolicyCatalogPhase
): Promise<CachedCatalog> {
  if (phase) {
    if (phase.disposed) {
      throw new Error("row_policy_catalog_phase_disposed");
    }
    // Phase-owned freshness: the phase NEVER consults the process-global
    // display cache — not as a stat/epoch-trusted source of truth, and not as
    // a sink for this phase's fresh reads. Within the phase each canonical
    // source is still read at most once (fresh bytes, phase-scoped memo).
    // Manifest table pick gives exact spelling precedence, so the phase memo
    // keys by exact spelling — sources differing only by case stay distinct.
    const key = JSON.stringify([connectionId, sourceName, schema ?? ""]);
    let pending = phase.entries.get(key);
    if (!pending) {
      pending = buildCachedCatalog(connectionId, sourceName, schema, phase);
      phase.entries.set(key, pending);
    }
    return pending;
  }
  const key = catalogCacheKey(connectionId, sourceName, schema);
  const hit = catalogCache.get(key);
  // REQ-0132 §2.3: same catalogEpoch → serve from memory, skip readdir + serial stat().
  const currentEpoch = getCatalogEpoch();
  const signature = await catalogFileSignature(connectionId, sourceName);
  if (hit && hit.epoch === currentEpoch && hit.signature === signature) return hit.entry;
  // Epoch or on-disk content changed: rebuild (or reattach entry when signature alone drifted).
  if (hit && hit.epoch !== currentEpoch && hit.signature === signature) {
    // Content unchanged despite the epoch bump (e.g. unrelated file triggered it).
    catalogCache.set(key, { epoch: currentEpoch, signature, entry: hit.entry });
    return hit.entry;
  }
  const built = await buildCachedCatalog(connectionId, sourceName, schema);
  catalogCache.set(key, { epoch: currentEpoch, signature, entry: built });
  return built;
}

async function statToken(file: string): Promise<string> {
  try {
    const info = await stat(file);
    return `${info.mtimeMs}:${info.size}:${info.ino}`;
  } catch {
    return "missing";
  }
}

/**
 * 字段目录依赖：Manifest 目录（增删改名）、其中全部 YAML 文件、以及 Source overlay。
 * 任一项的 mtime／size／inode 变化即视为失效；取不到 stat 记 `missing`，同样参与比较。
 */
async function catalogFileSignature(connectionId: string, sourceName: string): Promise<string> {
  const semanticLayer = (await loadContentPaths()).semanticLayer;
  const schemaDir = path.join(semanticLayer, connectionId, "_schema");
  const parts: string[] = [await statToken(schemaDir)];
  let names: string[] = [];
  try {
    names = (await readdir(schemaDir)).filter((n) => n.endsWith(".yaml") || n.endsWith(".yml")).sort();
  } catch {
    // 目录缺失已由 schemaDir 的 `missing` 记录
  }
  for (const name of names) parts.push(`${name}=${await statToken(path.join(schemaDir, name))}`);
  parts.push(`overlay=${await statToken(path.join(semanticLayer, connectionId, `${sourceName}.yaml`))}`);
  return parts.join("|");
}

/**
 * Legacy helper kept for callers that only need the physical column set.
 *
 * The provenance-aware sibling is {@link loadSourceFieldCatalogWithProvenance};
 * this wrapper keeps the historical signature (and the historical "first file that
 * yields columns wins" behaviour when no schema is requested).
 */
export async function loadPhysicalColumnsFromSchema(
  _projectRoot: string,
  connectionId: string,
  sourceName: string,
  schema?: string
): Promise<Set<string>> {
  const outcome = await loadPhysicalColumnsWithProvenance(connectionId, sourceName, schema);
  return outcome.columns;
}

/**
 * Spec 99 §3.2 catalog = _schema physical columns ∪ proven row-level overlay
 * computed/dimensions. Measures are tracked separately and never bindable.
 *
 * Legacy shape, kept unchanged for existing callers: `null` when the table
 * exposes neither columns nor measures.
 *
 * An optional {@link RowPolicyCatalogPhase} pins the read to that phase's own
 * fresh memo, bypassing the process-global stat/epoch display cache.
 */
export async function loadSourceFieldCatalog(
  connectionId: string,
  sourceName: string,
  schema?: string,
  phase?: RowPolicyCatalogPhase
): Promise<SourceFieldCatalog | null> {
  const entry = await cachedCatalogEntry(connectionId, sourceName, schema, phase);
  return entry.catalog;
}

/**
 * R5 §5.5 — load the field catalog for one table WITH its provenance.
 *
 * The result is a discriminated union: `loaded`, `manifest_unavailable`
 * (with the failing stage) or `catalog_capability_unknown`. The adapter
 * capability check happens BEFORE any I/O, and its outcome is never cached as a
 * manifest failure.
 *
 * Spec §14.4.1: the capability is resolved BY THE SERVER. When the caller does
 * not pass an explicit capability, the server resolves it from the adapter and
 * the deployment — a missing argument is never interpreted as `proven`.
 *
 * An optional {@link RowPolicyCatalogPhase} pins the read to that phase's own
 * fresh memo: the read/parse is shared by every table resolving to the same
 * manifest file inside the phase, and nothing is served from (or persisted
 * into) the process-global stat/epoch display cache.
 */
export async function loadSourceFieldCatalogWithProvenance(
  tableKey: RowPolicyTableIdentity,
  adapterCapabilities?: RowPolicyAdapterCapabilities,
  phase?: RowPolicyCatalogPhase
): Promise<RowPolicyCatalogResult> {
  const identity = {
    connectionId: tableKey.connectionId,
    schema: tableKey.schema,
    sourceName: tableKey.sourceName
  };

  const capabilities = adapterCapabilities ?? (await resolveServerCatalogCapability(tableKey.connectionId));

  if (capabilities.schemaManifestCatalogProven !== true) {
    return {
      status: "catalog_capability_unknown",
      catalogLoaded: false,
      reason: `catalog_capability_not_proven:${capabilities.reason}`,
      catalog: null,
      ...identity
    };
  }

  const entry = await cachedCatalogEntry(
    tableKey.connectionId,
    tableKey.sourceName,
    tableKey.schema || undefined,
    phase
  );

  if (entry.status === "loaded") {
    return {
      status: "loaded",
      catalogLoaded: true,
      catalog: entry.catalog,
      manifestPath: entry.manifestPath ?? "",
      manifestPathDigest: entry.manifestPathDigest ?? "",
      manifestContentDigest: entry.manifestContentDigest ?? "",
      overlayContentDigest: entry.overlayContentDigest,
      ...identity
    };
  }

  return {
    status: "manifest_unavailable",
    catalogLoaded: false,
    stage: entry.stage ?? "resolve",
    reason: entry.reason ?? "manifest_unavailable",
    catalog: entry.catalog,
    ...identity
  };
}

/**
 * Spec §14.4.1 — the server-side capability resolution, shared by the preview,
 * the pre-save final preview and the runtime compile.
 *
 * The result is the SAME resolution the preview binds into its compile-inputs
 * digest, so a preview can never claim a capability the runtime does not have.
 */
export async function resolveServerCatalogCapability(
  connectionId: string
): Promise<ResolvedCatalogAdapterCapabilities> {
  const { resolveCatalogCapabilityForConnection, toAdapterCapabilities } = await import(
    "./row-policy-capability.js"
  );
  return toAdapterCapabilities(await resolveCatalogCapabilityForConnection(connectionId));
}
