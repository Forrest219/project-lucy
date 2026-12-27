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

export const OBJECT_TYPES_SIDECAR_REL = ".ktx-ui/object-types.json";
export const OBJECT_TYPES_SIDECAR_VERSION = 1;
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

export type ObjectTypeSidecarFile = {
  version: 1;
  entries: Record<string, Record<string, ObjectTypeSidecarSchemaEntry>>;
};

export type ObjectTypeLookupResult = {
  objectType: ObjectType;
  evidence: ObjectTypeEvidence;
  stale: boolean;
  corrupted: boolean;
};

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
  return { version: OBJECT_TYPES_SIDECAR_VERSION, entries: {} };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function readSidecarRaw(
  projectRoot: string,
  onWarning?: (message: string) => void
): Promise<{ data: ObjectTypeSidecarFile; corrupted: boolean }> {
  const target = sidecarPath(projectRoot);
  let text: string;
  try {
    text = await fs.readFile(target, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { data: emptySidecar(), corrupted: false };
    }
    onWarning?.(`object-types sidecar read error: ${err instanceof Error ? err.message : String(err)}`);
    return { data: emptySidecar(), corrupted: true };
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!isPlainObject(parsed) || parsed.version !== OBJECT_TYPES_SIDECAR_VERSION || !isPlainObject(parsed.entries)) {
      onWarning?.("object-types sidecar schema invalid; falling back to UNKNOWN");
      return { data: emptySidecar(), corrupted: true };
    }
    return { data: parsed as ObjectTypeSidecarFile, corrupted: false };
  } catch (err) {
    onWarning?.(`object-types sidecar corrupted JSON: ${err instanceof Error ? err.message : String(err)}`);
    return { data: emptySidecar(), corrupted: true };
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
      }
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
