/**
 * REQ-0293 D5 & D11 — Object type metadata sidecar (`.ktx-ui/object-types.json`).
 *
 * Never writes to Schema Manifest (avoids touching KTX `TABLE_KEYS` / ingest).
 * Uses an independent per-root async write lock (avoiding unrelated capability
 * snapshot invalidation) plus atomic temp-file (0600) + rename replacement.
 */
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import {
  buildObjectTypeEvidence,
  type ObjectType,
  type ObjectTypeEvidence
} from "./object-types";
import { invalidateCompileDisclosuresForEvidenceChange } from "./compile/semantic-invalidation.js";

export const OBJECT_TYPES_SIDECAR_REL = ".ktx-ui/object-types.json";
/** v2 adds the compile base-table evidence snapshot; v1 files remain readable. */
export const OBJECT_TYPES_SIDECAR_VERSION = 2;
export const OBJECT_TYPES_LEGACY_SIDECAR_VERSION = 1;
export const OBJECT_TYPES_STALE_MS = 24 * 60 * 60 * 1000;

export type ObjectTypeSidecarTableEntry = {
  objectType: ObjectType;
  evidence: ObjectTypeEvidence;
};

export type ObjectTypeSidecarSchemaEntry = {
  generation: number;
  observedAt: string;
  tables: Record<string, ObjectTypeSidecarTableEntry>;
};

/** Compile evidence origin kind (Spec §基表证据、确认摘要与发布). */
export type CompileEvidenceKind =
  | "mysql_information_schema"
  | "doris_fe_internal"
  | "doris_fe_hms_external";

/** Proof that a partition key is a date (or a proven YYYY-MM-DD string). */
export type CompilePartitionDateFormatProof =
  | "date_type"
  | "yyyy_mm_dd_string"
  | "date"
  | "yyyy-mm-dd"
  | "yyyy_mm_dd"
  | "fixed_yyyy_mm_dd_string"
  | "unproven";

export interface CompilePartitionKeyEvidence {
  name: string;
  type: string;
  position: number;
  dateFormatProof: CompilePartitionDateFormatProof;
}

export type CompileSyncStatus = "complete" | "partial" | "failed";

/**
 * v2 compile base-table evidence snapshot for one exact
 * `(instanceId, connectionId, catalog, schema, table)` tuple (case-sensitive).
 */
export interface CompileBaseTableEvidence {
  instanceId: string;
  connectionId: string;
  catalog: string;
  schema: string;
  table: string;
  mappingFingerprint: string;
  tableType: ObjectType;
  evidenceKind: CompileEvidenceKind;
  /** Hive table kind for external catalogs (`MANAGED_TABLE` / `EXTERNAL_TABLE` / ...). */
  hmsTableKind?: string;
  partitionKeys: CompilePartitionKeyEvidence[];
  observedAt: string;
  syncSeq: number;
  syncStatus: CompileSyncStatus;
  invalidatedAt?: string;
  invalidationReason?: string;
}

export type CompileEvidenceScope = {
  instanceId: string;
  connectionId: string;
  catalog: string;
  schema: string;
};

export type CompileEvidenceTableRef = CompileEvidenceScope & { table: string };

export type CompileEvidenceLookupResult =
  | { state: "found"; evidence: CompileBaseTableEvidence }
  | { state: "missing" }
  | { state: "corrupt"; detail: string }
  | { state: "legacy_unverified" };

export type ObjectTypeSidecarFile = {
  version: 2;
  entries: Record<string, Record<string, ObjectTypeSidecarSchemaEntry>>;
  compileEvidence?: Record<string, CompileBaseTableEvidence>;
};

export type ObjectTypeLookupResult = {
  objectType: ObjectType;
  evidence: ObjectTypeEvidence;
  stale: boolean;
  corrupted: boolean;
};

const COMPILE_EVIDENCE_KINDS: ReadonlySet<string> = new Set([
  "mysql_information_schema",
  "doris_fe_internal",
  "doris_fe_hms_external"
]);
const COMPILE_SYNC_STATUSES: ReadonlySet<string> = new Set(["complete", "partial", "failed"]);
const COMPILE_DATE_PROOFS: ReadonlySet<string> = new Set([
  "date_type",
  "yyyy_mm_dd_string",
  "date",
  "yyyy-mm-dd",
  "yyyy_mm_dd",
  "fixed_yyyy_mm_dd_string",
  "unproven"
]);

/** Exact, unambiguous, case-sensitive tuple key. */
export function compileEvidenceTupleKey(tuple: CompileEvidenceTableRef): string {
  return JSON.stringify([tuple.instanceId, tuple.connectionId, tuple.catalog, tuple.schema, tuple.table]);
}

function validateCompileBaseTableEvidence(raw: unknown): CompileBaseTableEvidence | null {
  if (!isPlainObject(raw)) return null;
  const strings = [
    "instanceId",
    "connectionId",
    "catalog",
    "schema",
    "table",
    "mappingFingerprint",
    "observedAt"
  ] as const;
  for (const key of strings) {
    if (typeof raw[key] !== "string") return null;
  }
  for (const required of ["instanceId", "connectionId", "schema", "table", "mappingFingerprint", "observedAt"] as const) {
    if ((raw[required] as string).length === 0) return null;
  }
  if (typeof raw.tableType !== "string" || !raw.tableType) return null;
  if (typeof raw.evidenceKind !== "string" || !COMPILE_EVIDENCE_KINDS.has(raw.evidenceKind)) return null;
  if (typeof raw.syncStatus !== "string" || !COMPILE_SYNC_STATUSES.has(raw.syncStatus)) return null;
  if (typeof raw.syncSeq !== "number" || !Number.isSafeInteger(raw.syncSeq) || raw.syncSeq < 0) return null;
  if (!Array.isArray(raw.partitionKeys)) return null;
  for (const key of raw.partitionKeys) {
    if (!isPlainObject(key)) return null;
    if (typeof key.name !== "string" || !key.name.trim()) return null;
    if (typeof key.type !== "string" || !key.type.trim()) return null;
    if (typeof key.position !== "number" || !Number.isSafeInteger(key.position) || key.position < 0) return null;
    if (typeof key.dateFormatProof !== "string" || !COMPILE_DATE_PROOFS.has(key.dateFormatProof)) return null;
  }
  if (raw.hmsTableKind !== undefined && typeof raw.hmsTableKind !== "string") return null;
  if (raw.invalidatedAt !== undefined && typeof raw.invalidatedAt !== "string") return null;
  if (raw.invalidationReason !== undefined && typeof raw.invalidationReason !== "string") return null;
  return {
    instanceId: raw.instanceId as string,
    connectionId: raw.connectionId as string,
    catalog: raw.catalog as string,
    schema: raw.schema as string,
    table: raw.table as string,
    mappingFingerprint: raw.mappingFingerprint as string,
    tableType: raw.tableType as ObjectType,
    evidenceKind: raw.evidenceKind as CompileEvidenceKind,
    ...(raw.hmsTableKind !== undefined ? { hmsTableKind: raw.hmsTableKind as string } : {}),
    partitionKeys: (raw.partitionKeys as Array<Record<string, unknown>>).map((key) => ({
      name: key.name as string,
      type: key.type as string,
      position: key.position as number,
      dateFormatProof: key.dateFormatProof as CompilePartitionDateFormatProof
    })),
    observedAt: raw.observedAt as string,
    syncSeq: raw.syncSeq as number,
    syncStatus: raw.syncStatus as CompileSyncStatus,
    ...(raw.invalidatedAt !== undefined ? { invalidatedAt: raw.invalidatedAt as string } : {}),
    ...(raw.invalidationReason !== undefined ? { invalidationReason: raw.invalidationReason as string } : {})
  };
}

const writeQueues = new Map<string, Promise<void>>();

async function withSidecarWriteLock<T>(projectRoot: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(projectRoot);
  const previous = writeQueues.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => gate);
  writeQueues.set(key, chained);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (writeQueues.get(key) === chained) {
      writeQueues.delete(key);
    }
  }
}

function sidecarPath(projectRoot: string): string {
  return path.join(projectRoot, OBJECT_TYPES_SIDECAR_REL);
}

function emptySidecar(): ObjectTypeSidecarFile {
  return { version: OBJECT_TYPES_SIDECAR_VERSION, entries: {}, compileEvidence: {} };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function readSidecarRaw(
  projectRoot: string,
  onWarning?: (message: string) => void
): Promise<{ data: ObjectTypeSidecarFile; corrupted: boolean; sourceVersion: 1 | 2 | null }> {
  const target = sidecarPath(projectRoot);
  let text: string;
  try {
    text = await fs.readFile(target, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { data: emptySidecar(), corrupted: false, sourceVersion: null };
    }
    onWarning?.(`object-types sidecar read error: ${err instanceof Error ? err.message : String(err)}`);
    return { data: emptySidecar(), corrupted: true, sourceVersion: null };
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (
      !isPlainObject(parsed) ||
      (parsed.version !== OBJECT_TYPES_SIDECAR_VERSION && parsed.version !== OBJECT_TYPES_LEGACY_SIDECAR_VERSION) ||
      !isPlainObject(parsed.entries)
    ) {
      onWarning?.("object-types sidecar schema invalid; falling back to UNKNOWN");
      return { data: emptySidecar(), corrupted: true, sourceVersion: null };
    }
    if (parsed.version === OBJECT_TYPES_LEGACY_SIDECAR_VERSION) {
      return {
        data: {
          version: OBJECT_TYPES_SIDECAR_VERSION,
          entries: parsed.entries as ObjectTypeSidecarFile["entries"],
          compileEvidence: {}
        },
        corrupted: false,
        sourceVersion: 1
      };
    }
    if (parsed.compileEvidence !== undefined && !isPlainObject(parsed.compileEvidence)) {
      onWarning?.("object-types sidecar compileEvidence invalid");
      return { data: emptySidecar(), corrupted: true, sourceVersion: 2 };
    }
    return {
      data: {
        version: OBJECT_TYPES_SIDECAR_VERSION,
        entries: parsed.entries as ObjectTypeSidecarFile["entries"],
        compileEvidence: (parsed.compileEvidence as ObjectTypeSidecarFile["compileEvidence"]) ?? {}
      },
      corrupted: false,
      sourceVersion: 2
    };
  } catch (err) {
    onWarning?.(`object-types sidecar corrupted JSON: ${err instanceof Error ? err.message : String(err)}`);
    return { data: emptySidecar(), corrupted: true, sourceVersion: null };
  }
}

async function writeSidecarAtomic(projectRoot: string, data: ObjectTypeSidecarFile): Promise<void> {
  const target = sidecarPath(projectRoot);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await fs.chmod(tmp, 0o600);
  await fs.rename(tmp, target);
}

export type RecordObjectTypesInput = {
  table: string;
  objectType: ObjectType;
  evidence: ObjectTypeEvidence;
};

/**
 * Record discovered object types for a single (connectionId, schema) under write lock.
 * Discards stale writes whose `generation` is older than the already-stored generation.
 */
export async function recordObjectTypes(
  projectRoot: string,
  connectionId: string,
  schema: string,
  entries: RecordObjectTypesInput[],
  generation: number,
  options: { now?: () => number; onWarning?: (message: string) => void } = {}
): Promise<{ written: boolean; discardedAsStale: boolean }> {
  const now = options.now ?? Date.now;
  return withSidecarWriteLock(projectRoot, async () => {
    const { data } = await readSidecarRaw(projectRoot, options.onWarning);
    const connEntries = isPlainObject(data.entries[connectionId])
      ? { ...data.entries[connectionId] }
      : {};
    const existing = connEntries[schema];
    if (existing && typeof existing.generation === "number" && existing.generation > generation) {
      return { written: false, discardedAsStale: true };
    }
    const tables: Record<string, ObjectTypeSidecarTableEntry> = {};
    for (const entry of entries) {
      tables[entry.table] = {
        objectType: entry.objectType,
        evidence: entry.evidence
      };
    }
    connEntries[schema] = {
      generation,
      observedAt: new Date(now()).toISOString(),
      tables
    };
    const next: ObjectTypeSidecarFile = {
      version: OBJECT_TYPES_SIDECAR_VERSION,
      entries: {
        ...data.entries,
        [connectionId]: connEntries
      },
      ...(data.compileEvidence ? { compileEvidence: data.compileEvidence } : {})
    };
    await writeSidecarAtomic(projectRoot, next);
    return { written: true, discardedAsStale: false };
  });
}

/**
 * Look up a table's object type from the sidecar.
 * Missing, corrupted, expired (>24h), or generation-mismatched entries return `"UNKNOWN"`
 * and NEVER throw or fall back to `"BASE TABLE"`.
 */
export async function readObjectTypeFromSidecar(
  projectRoot: string,
  connectionId: string,
  schema: string,
  table: string,
  options: {
    expectedGeneration?: number;
    now?: () => number;
    maxAgeMs?: number;
    onWarning?: (message: string) => void;
  } = {}
): Promise<ObjectTypeLookupResult> {
  const now = options.now ?? Date.now;
  const maxAgeMs = options.maxAgeMs ?? OBJECT_TYPES_STALE_MS;
  const fallback = (stale: boolean, corrupted: boolean, detail: string): ObjectTypeLookupResult => ({
    objectType: "UNKNOWN",
    evidence: buildObjectTypeEvidence("unknown", "low", new Date(now()).toISOString(), detail),
    stale,
    corrupted
  });

  const { data, corrupted } = await readSidecarRaw(projectRoot, options.onWarning);
  if (corrupted) {
    return fallback(false, true, "sidecar:corrupted");
  }
  const schemaEntry = data.entries[connectionId]?.[schema];
  if (!schemaEntry || !isPlainObject(schemaEntry.tables)) {
    return fallback(false, false, "sidecar:absent");
  }
  if (
    typeof options.expectedGeneration === "number" &&
    schemaEntry.generation !== options.expectedGeneration
  ) {
    return fallback(true, false, "sidecar:generation_mismatch");
  }
  const observedMs = Date.parse(schemaEntry.observedAt);
  if (!Number.isFinite(observedMs) || now() - observedMs > maxAgeMs) {
    return fallback(true, false, "sidecar:expired");
  }
  const direct = schemaEntry.tables[table];
  const matched =
    direct ??
    Object.entries(schemaEntry.tables).find(
      ([name]) => name.toLowerCase() === table.toLowerCase()
    )?.[1];
  if (!matched) {
    return fallback(false, false, "sidecar:table_absent");
  }
  return {
    objectType: matched.objectType,
    evidence: matched.evidence,
    stale: false,
    corrupted: false
  };
}

/**
 * Best-effort lookup of a table/source's object type across all non-expired schemas of a connection.
 * Used when the caller only knows `(connectionId, sourceName)` (e.g. MCP detail-grain denial).
 * Never throws or folds unknown into `"BASE TABLE"`.
 */
export async function findObjectTypeInConnectionSidecar(
  projectRoot: string,
  connectionId: string,
  tableOrSource: string,
  options: { now?: () => number; maxAgeMs?: number } = {}
): Promise<ObjectType> {
  const now = options.now ?? Date.now;
  const maxAgeMs = options.maxAgeMs ?? OBJECT_TYPES_STALE_MS;
  const { data, corrupted } = await readSidecarRaw(projectRoot);
  if (corrupted) return "UNKNOWN";
  const connEntries = data.entries[connectionId];
  if (!isPlainObject(connEntries)) return "UNKNOWN";
  const bare = tableOrSource.includes(".")
    ? tableOrSource.slice(tableOrSource.lastIndexOf(".") + 1)
    : tableOrSource;
  const targetLower = bare.toLowerCase();
  const matchedTypes = new Set<ObjectType>();
  for (const schemaEntry of Object.values(connEntries)) {
    if (!schemaEntry || !isPlainObject(schemaEntry.tables)) continue;
    const observedMs = Date.parse(schemaEntry.observedAt);
    if (!Number.isFinite(observedMs) || now() - observedMs > maxAgeMs) continue;
    for (const [name, entry] of Object.entries(schemaEntry.tables)) {
      if (name.toLowerCase() === targetLower) {
        matchedTypes.add(entry.objectType);
      }
    }
  }
  if (matchedTypes.size === 1) return [...matchedTypes][0]!;
  return "UNKNOWN";
}

// ─── v2 Compile base-table evidence snapshot ─────────────────────────────────

/**
 * Exact, case-sensitive lookup of one v2 compile evidence record.
 * Old v1 entries (or v2 files whose table only has a legacy v1 entry) are
 * reported `legacy_unverified`; they never fall back to case-insensitive match.
 */
export async function readCompileEvidenceSnapshot(
  projectRoot: string,
  tuple: CompileEvidenceTableRef,
  options: { onWarning?: (message: string) => void } = {}
): Promise<CompileEvidenceLookupResult> {
  const { data, corrupted, sourceVersion } = await readSidecarRaw(projectRoot, options.onWarning);
  if (corrupted) return { state: "corrupt", detail: "sidecar_corrupted" };
  if (sourceVersion === 1) return { state: "legacy_unverified" };
  const key = compileEvidenceTupleKey(tuple);
  const raw = data.compileEvidence?.[key];
  if (raw === undefined) {
    const legacyEntry = data.entries[tuple.connectionId]?.[tuple.schema]?.tables?.[tuple.table];
    if (legacyEntry) return { state: "legacy_unverified" };
    return { state: "missing" };
  }
  const validated = validateCompileBaseTableEvidence(raw);
  if (!validated) return { state: "corrupt", detail: "compile_evidence_record_invalid" };
  if (
    validated.instanceId !== tuple.instanceId ||
    validated.connectionId !== tuple.connectionId ||
    validated.catalog !== tuple.catalog ||
    validated.schema !== tuple.schema ||
    validated.table !== tuple.table
  ) {
    // Exact match only — a mismatched tuple is never served as a fallback.
    return { state: "missing" };
  }
  return { state: "found", evidence: validated };
}

export interface RecordCompileEvidenceSnapshotInput {
  scope: CompileEvidenceScope;
  entries: readonly CompileBaseTableEvidence[];
  syncSeq: number;
  /** Only "complete" establishes valid compile evidence. */
  syncStatus: CompileSyncStatus;
  /** True for a paginated read — never establishes or overwrites evidence. */
  paginated?: boolean;
  /** False explicitly marks a failed sync that must block old evidence. */
  successful?: boolean;
  now?: () => number;
  onWarning?: (message: string) => void;
}

export interface RecordCompileEvidenceResult {
  written: boolean;
  discardedAsStale: boolean;
  reason?: string;
  discardedKeys?: string[];
  invalidated?: number;
}

/**
 * Write a complete, successful, non-paginated sync snapshot atomically.
 *
 * Rules (Spec §基表证据):
 *  - partial / failed / empty syncs NEVER overwrite newer valid state;
 *  - an older `syncSeq` late response NEVER overwrites a newer record;
 *  - a complete sync invalidates previously stored entries under the same
 *    scope that are absent from the new list (removed table / DDL drift);
 *  - a fresh complete record clears any prior invalidation fields.
 */
export async function recordCompileEvidenceSnapshot(
  projectRoot: string,
  input: RecordCompileEvidenceSnapshotInput
): Promise<RecordCompileEvidenceResult> {
  const now = input.now ?? Date.now;
  if (input.paginated === true) {
    return { written: false, discardedAsStale: false, reason: "paginated_sync" };
  }
  if (!Number.isSafeInteger(input.syncSeq) || input.syncSeq < 0) {
    return { written: false, discardedAsStale: false, reason: "invalid_sync_seq" };
  }
  for (const field of ["instanceId", "connectionId", "catalog", "schema"] as const) {
    if (typeof input.scope[field] !== "string") {
      return { written: false, discardedAsStale: false, reason: "invalid_scope" };
    }
  }
  if (!input.scope.instanceId || !input.scope.connectionId || !input.scope.schema) {
    return { written: false, discardedAsStale: false, reason: "invalid_scope" };
  }

  const invalidateScopeEntries = async (reason: string): Promise<RecordCompileEvidenceResult> => {
    return withSidecarWriteLock(projectRoot, async () => {
      const { data } = await readSidecarRaw(projectRoot, input.onWarning);
      const store: Record<string, CompileBaseTableEvidence> = { ...(data.compileEvidence ?? {}) };
      const invalidatedAt = new Date(now()).toISOString();
      let invalidated = 0;
      let skippedNewer = 0;
      for (const [key, existing] of Object.entries(store)) {
        if (
          existing.instanceId !== input.scope.instanceId ||
          existing.connectionId !== input.scope.connectionId ||
          existing.catalog !== input.scope.catalog ||
          existing.schema !== input.scope.schema
        ) {
          continue;
        }
        if (existing.syncSeq > input.syncSeq) {
          skippedNewer += 1;
          continue;
        }
        store[key] = {
          ...existing,
          syncSeq: Math.max(existing.syncSeq, input.syncSeq),
          syncStatus: "failed",
          invalidatedAt,
          invalidationReason: reason
        };
        invalidated += 1;
      }
      if (invalidated === 0) {
        return {
          written: false,
          discardedAsStale: skippedNewer > 0,
          reason: skippedNewer > 0 ? "stale_failure_discarded" : `${reason}_noop`,
          ...(skippedNewer > 0 ? { discardedKeys: [] } : {})
        };
      }
      await writeSidecarAtomic(projectRoot, {
        version: OBJECT_TYPES_SIDECAR_VERSION,
        entries: data.entries,
        compileEvidence: store
      });
      return {
        written: false,
        discardedAsStale: skippedNewer > 0,
        reason: `${reason}_invalidated`,
        invalidated
      };
    });
  };

  // A failed sync explicitly blocks old evidence without replacing it with a
  // new valid snapshot (an older-sequence late failure cannot block newer state).
  if (input.successful === false || input.syncStatus === "failed") {
    return invalidateScopeEntries("sync_failed");
  }
  if (input.syncStatus !== "complete") {
    return { written: false, discardedAsStale: false, reason: "sync_not_complete" };
  }
  // A complete sync with zero tables means the scope has no tables; block old
  // evidence for that scope (never overwrite it with an empty "valid" state).
  if (!Array.isArray(input.entries) || input.entries.length === 0) {
    return invalidateScopeEntries("empty_complete_sync");
  }

  const incoming = new Map<string, CompileBaseTableEvidence>();
  for (const raw of input.entries) {
    if (raw.syncStatus !== "complete") {
      return { written: false, discardedAsStale: false, reason: "entry_sync_not_complete" };
    }
    const normalized = validateCompileBaseTableEvidence({
      ...raw,
      syncSeq: input.syncSeq,
      syncStatus: "complete",
      invalidatedAt: undefined,
      invalidationReason: undefined
    });
    if (!normalized) {
      return { written: false, discardedAsStale: false, reason: "invalid_entry" };
    }
    if (
      normalized.instanceId !== input.scope.instanceId ||
      normalized.connectionId !== input.scope.connectionId ||
      normalized.catalog !== input.scope.catalog ||
      normalized.schema !== input.scope.schema
    ) {
      return { written: false, discardedAsStale: false, reason: "scope_mismatch" };
    }
    incoming.set(compileEvidenceTupleKey(normalized), normalized);
  }

  return withSidecarWriteLock(projectRoot, async () => {
    const { data } = await readSidecarRaw(projectRoot, input.onWarning);
    const store: Record<string, CompileBaseTableEvidence> = { ...(data.compileEvidence ?? {}) };
    const discardedKeys: string[] = [];
    const compileChangedEntries: Array<{ connectionId: string; schema: string; table: string }> = [];
    let changed = false;

    const substance = (entry: CompileBaseTableEvidence): string => JSON.stringify({
      instanceId: entry.instanceId,
      connectionId: entry.connectionId,
      catalog: entry.catalog,
      schema: entry.schema,
      table: entry.table,
      mappingFingerprint: entry.mappingFingerprint,
      tableType: entry.tableType,
      evidenceKind: entry.evidenceKind,
      hmsTableKind: entry.hmsTableKind ?? null,
      partitionKeys: [...entry.partitionKeys].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
    });

    for (const [key, entry] of incoming) {
      const existing = store[key];
      if (existing && Number.isSafeInteger(existing.syncSeq) && existing.syncSeq > input.syncSeq) {
        discardedKeys.push(key);
        continue;
      }
      if (existing && substance(existing) !== substance(entry)) {
        compileChangedEntries.push({ connectionId: entry.connectionId, schema: entry.schema, table: entry.table });
      }
      store[key] = entry;
      changed = true;
    }

    // A complete sync lists every table in scope; absent prior entries are invalidated.
    const invalidatedAt = new Date(now()).toISOString();
    for (const [key, existing] of Object.entries(store)) {
      if (incoming.has(key)) continue;
      if (
        existing.instanceId !== input.scope.instanceId ||
        existing.connectionId !== input.scope.connectionId ||
        existing.catalog !== input.scope.catalog ||
        existing.schema !== input.scope.schema
      ) {
        continue;
      }
      if (existing.syncSeq > input.syncSeq) continue;
      if (existing.invalidatedAt && existing.invalidationReason === "absent_in_complete_sync") continue;
      store[key] = {
        ...existing,
        syncSeq: input.syncSeq,
        syncStatus: "failed",
        invalidatedAt,
        invalidationReason: "absent_in_complete_sync"
      };
      compileChangedEntries.push({ connectionId: existing.connectionId, schema: existing.schema, table: existing.table });
      changed = true;
    }

    if (!changed) {
      return {
        written: false,
        discardedAsStale: discardedKeys.length > 0,
        ...(discardedKeys.length > 0 ? { discardedKeys } : {})
      };
    }
    if (compileChangedEntries.length > 0) {
      // REQ-0377 T3 — substantial evidence change (type/mapping/partition)
      // invalidates that source's compile confirmations; plain refresh of the
      // same definition does not. Barrier runs before the evidence write.
      await invalidateCompileDisclosuresForEvidenceChange({
        projectRoot,
        entries: compileChangedEntries,
        reason: "evidence_substance_changed",
        kind: "evidence_sync"
      }).catch(() => undefined);
    }
    const next: ObjectTypeSidecarFile = {
      version: OBJECT_TYPES_SIDECAR_VERSION,
      entries: data.entries,
      compileEvidence: store
    };
    await writeSidecarAtomic(projectRoot, next);
    return {
      written: true,
      discardedAsStale: discardedKeys.length > 0,
      ...(discardedKeys.length > 0 ? { discardedKeys } : {})
    };
  });
}

export interface InvalidateCompileEvidenceTarget {
  instanceId: string;
  connectionId: string;
  catalog?: string;
  schema?: string;
  table?: string;
}

/** Verbose aliases kept for callers that prefer the shorter name. */
export const readCompileEvidence = readCompileEvidenceSnapshot;
export const recordCompileEvidence = recordCompileEvidenceSnapshot;

/**
 * Explicitly block old evidence immediately (known DDL, target change, or sync
 * failure). Advances the record sequence so a late older response cannot
 * resurrect it; a later newer complete sync may restore valid evidence.
 */
export async function invalidateCompileEvidence(
  projectRoot: string,
  target: InvalidateCompileEvidenceTarget,
  options: {
    reason: string;
    now?: () => number;
    syncSeq?: number;
    onWarning?: (message: string) => void;
  }
): Promise<{ invalidated: number }> {
  const now = options.now ?? Date.now;
  return withSidecarWriteLock(projectRoot, async () => {
    const { data } = await readSidecarRaw(projectRoot, options.onWarning);
    const store: Record<string, CompileBaseTableEvidence> = { ...(data.compileEvidence ?? {}) };
    const invalidatedAt = new Date(now()).toISOString();
    let invalidated = 0;
    const changedEntries: Array<{ connectionId: string; schema: string; table: string }> = [];
    for (const [key, existing] of Object.entries(store)) {
      if (existing.instanceId !== target.instanceId) continue;
      if (existing.connectionId !== target.connectionId) continue;
      if (target.catalog !== undefined && existing.catalog !== target.catalog) continue;
      if (target.schema !== undefined && existing.schema !== target.schema) continue;
      if (target.table !== undefined && existing.table !== target.table) continue;
      const nextSeq = Math.max(
        existing.syncSeq,
        typeof options.syncSeq === "number" ? options.syncSeq : existing.syncSeq + 1
      );
      store[key] = {
        ...existing,
        syncSeq: nextSeq,
        syncStatus: "failed",
        invalidatedAt,
        invalidationReason: options.reason
      };
      changedEntries.push({ connectionId: existing.connectionId, schema: existing.schema, table: existing.table });
      invalidated += 1;
    }
    if (invalidated === 0) return { invalidated: 0 };
    // REQ-0377 T3 — explicit evidence invalidation (known DDL / target change)
    // records a compile invalidation fact so a restored old definition still
    // requires re-confirmation.
    await invalidateCompileDisclosuresForEvidenceChange({
      projectRoot,
      entries: changedEntries,
      reason: `evidence_invalidated:${options.reason}`,
      kind: "evidence"
    }).catch(() => undefined);
    await writeSidecarAtomic(projectRoot, {
      version: OBJECT_TYPES_SIDECAR_VERSION,
      entries: data.entries,
      compileEvidence: store
    });
    return { invalidated };
  });
}

export type UnknownRatioWindowEntry = {
  totalObjects: number;
  unknownNonPermissionObjects: number;
};

/**
 * REQ-0293 D11 — Unknown ratio observability gate:
 * triggers admin warning + matrix downgrade to `gated` when >20% non-permission UNKNOWN
 * persists across 3 consecutive refresh windows.
 */
export function shouldDegradeUnknownRatio(windows: UnknownRatioWindowEntry[]): boolean {
  if (windows.length < 3) return false;
  const recent = windows.slice(-3);
  return recent.every(
    (w) => w.totalObjects > 0 && w.unknownNonPermissionObjects / w.totalObjects > 0.2
  );
}
