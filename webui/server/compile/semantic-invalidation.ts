/**
 * REQ-0377 — semantic publish / restore → compile disclosure invalidation.
 *
 * Only a SUBSTANTIAL source definition change (physical mapping, columns,
 * types, visibility, measures/formulas, segments, grain or partition keys —
 * descriptions explicitly excluded) invalidates a source's compile
 * confirmations. Description-only edits and unrelated source publishes leave
 * other sources untouched.
 */
import { parse } from "yaml";
import {
  invalidateAllCompileDisclosures,
  invalidateCompileDisclosuresForSources,
  notifyCompileDependencyChanging,
  type CompileInvalidationKind
} from "./invalidation.js";
import { canonicalCompileJson, compileSourceKey } from "./disclosure.js";

export interface CompileSemanticFileText {
  targetPath: string;
  text: string | null;
}

export interface CompileSemanticSourceRef {
  connectionId: string;
  sourceName: string;
}

const OVERLAY_RE = /^semantic-layer\/([^/]+)\/([^/]+)\.ya?ml$/i;
const MANIFEST_RE = /^semantic-layer\/([^/]+)\/_schema\/([^/]+)\.ya?ml$/i;

const DESCRIPTION_KEYS = new Set([
  "descriptions",
  "description",
  "ai",
  "human",
  "comment",
  "comments"
]);

function stripDescriptions(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripDescriptions);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (DESCRIPTION_KEYS.has(key)) continue;
      out[key] = stripDescriptions(item);
    }
    return out;
  }
  return value;
}

function parseObject(text: string | null): Record<string, unknown> | null {
  if (text === null || !text.trim()) return null;
  try {
    const parsed = parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

interface FingerprintEntry {
  connectionId: string;
  sourceName: string;
  manifest: string | null;
  overlay: string | null;
}

function collectSourceFingerprints(
  files: readonly CompileSemanticFileText[]
): { ok: true; entries: Map<string, FingerprintEntry> } | { ok: false; reason: string } {
  const entries = new Map<string, FingerprintEntry>();
  const ensure = (connectionId: string, sourceName: string): FingerprintEntry => {
    const key = compileSourceKey(connectionId, sourceName);
    let entry = entries.get(key);
    if (!entry) {
      entry = { connectionId, sourceName, manifest: null, overlay: null };
      entries.set(key, entry);
    }
    return entry;
  };
  for (const file of files) {
    if (!file.targetPath.startsWith("semantic-layer/")) continue;
    const manifestMatch = MANIFEST_RE.exec(file.targetPath);
    if (manifestMatch) {
      const connectionId = manifestMatch[1]!;
      const parsed = parseObject(file.text ?? "");
      if (file.text !== null && parsed === null) {
        return { ok: false, reason: `manifest_unparsable:${file.targetPath}` };
      }
      const tables = parsed && parsed.tables && typeof parsed.tables === "object" && !Array.isArray(parsed.tables)
        ? (parsed.tables as Record<string, unknown>)
        : {};
      for (const [sourceName, tableDef] of Object.entries(tables)) {
        ensure(connectionId, sourceName).manifest = canonicalCompileJson(stripDescriptions(tableDef));
      }
      continue;
    }
    const overlayMatch = OVERLAY_RE.exec(file.targetPath);
    if (overlayMatch && overlayMatch[2] !== "_schema") {
      const connectionId = overlayMatch[1]!;
      const sourceName = overlayMatch[2]!;
      if (file.text === null) {
        ensure(connectionId, sourceName).overlay = null;
        continue;
      }
      const parsed = parseObject(file.text);
      if (parsed === null) {
        return { ok: false, reason: `overlay_unparsable:${file.targetPath}` };
      }
      ensure(connectionId, sourceName).overlay = canonicalCompileJson(stripDescriptions(parsed));
    }
  }
  return { ok: true, entries };
}

function fingerprintOf(entry: FingerprintEntry | undefined): string {
  return canonicalCompileJson({
    manifest: entry?.manifest ?? null,
    overlay: entry?.overlay ?? null
  });
}

/**
 * Pure comparison of before/after semantic-layer file texts.
 * Returns only sources whose compile-relevant substance actually changed.
 */
export function computeCompileSubstanceChangedSources(
  before: readonly CompileSemanticFileText[],
  after: readonly CompileSemanticFileText[]
): { ok: true; sources: CompileSemanticSourceRef[] } | { ok: false; reason: string } {
  const beforeParsed = collectSourceFingerprints(before);
  if (!beforeParsed.ok) return beforeParsed;
  const afterParsed = collectSourceFingerprints(after);
  if (!afterParsed.ok) return afterParsed;
  const keys = new Set([...beforeParsed.entries.keys(), ...afterParsed.entries.keys()]);
  const changed: CompileSemanticSourceRef[] = [];
  for (const key of [...keys].sort()) {
    const beforeEntry = beforeParsed.entries.get(key);
    const afterEntry = afterParsed.entries.get(key);
    if (fingerprintOf(beforeEntry) === fingerprintOf(afterEntry)) continue;
    const sample = afterEntry ?? beforeEntry!;
    changed.push({ connectionId: sample.connectionId, sourceName: sample.sourceName });
  }
  return { ok: true, sources: changed };
}

/** Invalidate only the substantially changed sources; close all on uncertainty. */
export function invalidateCompileDisclosuresForSemanticChange(input: {
  projectRoot: string;
  before: readonly CompileSemanticFileText[];
  after: readonly CompileSemanticFileText[];
  reason: string;
  kind?: CompileInvalidationKind;
}): { changedSources: CompileSemanticSourceRef[]; invalidatedAll: boolean; sequence?: number } {
  const comparison = computeCompileSubstanceChangedSources(input.before, input.after);
  if (!comparison.ok) {
    invalidateAllCompileDisclosures({
      reason: `${input.reason}:${comparison.reason}`,
      kind: input.kind ?? "semantic_publish",
      projectRoot: input.projectRoot
    });
    return { changedSources: [], invalidatedAll: true };
  }
  if (comparison.sources.length === 0) {
    // REQ-0377 T4 — an unrelated / description-only publish changes the
    // published semantic generation without changing any source substance.
    // No confirmation is invalidated (no re-sign needed), but any in-flight
    // compile snapshot must observe the generation change and return stale
    // so a retry uses the current `semantic_version`.
    notifyCompileDependencyChanging({
      kind: input.kind ?? "semantic_publish",
      reason: `${input.reason}:no_substance_change`,
      sources: [],
      allSources: false,
      projectRoot: input.projectRoot
    });
    return { changedSources: [], invalidatedAll: false };
  }
  const result = invalidateCompileDisclosuresForSources(comparison.sources, {
    reason: input.reason,
    kind: input.kind ?? "semantic_publish",
    projectRoot: input.projectRoot
  });
  return {
    changedSources: comparison.sources,
    invalidatedAll: result.allSources,
    sequence: result.sequence
  };
}

/** Invalidate all compile bindings for the named `connectionId/sourceName` keys. */
export function invalidateCompileDisclosuresForSemanticSourceKeys(input: {
  projectRoot: string;
  sourceKeys: readonly string[];
  reason: string;
  kind?: CompileInvalidationKind;
}): void {
  const sources: CompileSemanticSourceRef[] = [];
  for (const key of input.sourceKeys) {
    const index = key.indexOf("/");
    if (index <= 0 || index === key.length - 1) continue;
    sources.push({ connectionId: key.slice(0, index), sourceName: key.slice(index + 1) });
  }
  if (sources.length === 0) {
    invalidateAllCompileDisclosures({
      reason: input.reason,
      kind: input.kind ?? "semantic_publish",
      projectRoot: input.projectRoot
    });
    return;
  }
  invalidateCompileDisclosuresForSources(sources, {
    reason: input.reason,
    kind: input.kind ?? "semantic_publish",
    projectRoot: input.projectRoot
  });
}

// ─── Evidence-driven invalidation ────────────────────────────────────────────

export interface CompileEvidenceChangeRef {
  connectionId: string;
  schema?: string;
  table: string;
}

/**
 * Resolve evidence physical table tuples to logical source names and
 * invalidate those sources. Uses the source map when available; falls back to
 * the physical leaf name (which normally equals the logical source name).
 */
export async function invalidateCompileDisclosuresForEvidenceChange(input: {
  projectRoot: string;
  entries: readonly CompileEvidenceChangeRef[];
  reason: string;
  kind?: CompileInvalidationKind;
}): Promise<{ sources: CompileSemanticSourceRef[]; invalidatedAll: boolean }> {
  if (input.entries.length === 0) return { sources: [], invalidatedAll: false };
  const sources = new Map<string, CompileSemanticSourceRef>();
  let reverseLookup: Map<string, { sourceName: string }> | undefined;
  try {
    const acl = await import("../proxy/acl.js");
    const map = await acl.loadSourceMapSnapshot({ fresh: true });
    if (!map.compileError) {
      reverseLookup = new Map();
      for (const [key, entry] of map.reverse.entries()) {
        reverseLookup.set(key, { sourceName: entry.sourceName });
      }
    }
  } catch {
    reverseLookup = undefined;
  }
  for (const entry of input.entries) {
    const resolveLogical = (): string => {
      if (reverseLookup && entry.schema) {
        const lookupKey = `${entry.connectionId.trim().toLowerCase()}\u0000${`${entry.schema}.${entry.table}`.trim().toLowerCase()}`;
        const direct = reverseLookup.get(lookupKey);
        if (direct) return direct.sourceName;
      }
      return entry.table;
    };
    const sourceName = resolveLogical();
    sources.set(compileSourceKey(entry.connectionId, sourceName), {
      connectionId: entry.connectionId,
      sourceName
    });
  }
  const list = [...sources.values()];
  invalidateCompileDisclosuresForSources(list, {
    reason: input.reason,
    kind: input.kind ?? "evidence",
    projectRoot: input.projectRoot
  });
  return { sources: list, invalidatedAll: list.length === 0 };
}
