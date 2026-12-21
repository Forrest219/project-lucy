/**
 * Spec 162 §7.3 / WO-14 T4 / SC-23 — 广告日表消歧.
 *
 * An ambiguous column or measure resolves to an ACL-scoped list of qualified
 * `source.field` names. It never auto-joins: the caller chooses the source.
 * The name list uses the same function as every other permission denial
 * (Spec 162 §7.3), so a source outside the caller's ACL can never appear.
 *
 * Independent of the semantic publish gate (WO-14 T5): disambiguation is a
 * query-time hint, publishing is a write-time contract check. The alias
 * resolution below reads whatever the customer has already published; this
 * module never creates an alias and never emits a join.
 */

import { normalizeSourceRef } from "../source-name-registry.js";
import type { EffectivePermissions } from "./acl.js";

export type QualifiedName = {
  /** Qualified `source.field`, or the bare measure name when unqualified. */
  name: string;
  connectionId?: string;
  schema?: string;
  sourceName: string;
  field: string;
};

export type AmbiguityColumnFact = {
  name?: string;
  /** Declared semantic column type (`string` / `number` / `time` / `boolean`). */
  type?: string;
  /** Declared semantic column role (e.g. `time` / `dimension`). */
  role?: string;
  /** Derived-column SQL expression, when declared in the overlay. */
  expr?: string;
};

export type AmbiguityCandidateInput = {
  connectionId?: string;
  schema?: string;
  sourceName: string;
  columns?: ReadonlyArray<{ name?: string } | string>;
  /** Column type/role/expr metadata for query-time semantic guards. */
  columnSemantics?: ReadonlyArray<AmbiguityColumnFact & { name: string }>;
  measures?: ReadonlyArray<{ name?: string } | string>;
  /** REQ-0291 — declared segment names for filter-field misuse detection. */
  segments?: ReadonlyArray<{ name?: string } | string>;
  /** REQ-0282 §3.2.2 — canonical physical table, when the manifest declares one. */
  physicalTable?: string;
  /** REQ-0282 §3.2.2 — manifest / overlay / merged (both). */
  origin?: PublishedSourceOrigin;
};

export type PublishedSourceOrigin = "manifest" | "overlay" | "merged";

/**
 * REQ-0282 §3.2.2 — one published source fact keyed by
 * `(normalized connection, normalized sourceName)`. Connection-scoped source
 * names are globally unique per connection, so this key identifies exactly
 * one authorized candidate; the raw casing is preserved for execution.
 */
export type PublishedSourceFact = {
  readonly connectionId: string;
  readonly schema?: string;
  readonly sourceName: string;
  readonly physicalTable?: string;
  readonly origin: PublishedSourceOrigin;
  readonly columns: ReadonlyArray<{ name: string }>;
  readonly measures: ReadonlyArray<{ name: string }>;
  readonly segments: ReadonlyArray<{ name: string }>;
};

function fieldNameOf(item: { name?: string } | string): string {
  return typeof item === "string" ? item.trim() : (item?.name ?? "").trim();
}

export function qualifiedName(input: {
  connectionId?: string;
  schema?: string;
  sourceName: string;
  field: string;
}): QualifiedName {
  return {
    name: `${input.sourceName}.${input.field}`,
    connectionId: input.connectionId,
    schema: input.schema,
    sourceName: input.sourceName,
    field: input.field
  };
}

/**
 * Collect every `source.field` a role can see that could answer the
 * unqualified name. Sources already carry the ACL decision: this function
 * only reads sources the caller was granted.
 */
export function ambiguousFieldCandidates(
  sources: ReadonlyArray<AmbiguityCandidateInput>,
  unqualifiedField: string
): QualifiedName[] {
  const field = unqualifiedField.trim();
  if (!field) return [];
  const seen = new Set<string>();
  const candidates: QualifiedName[] = [];
  for (const source of sources) {
    if (!source.sourceName) continue;
    const names = [...(source.columns ?? []), ...(source.measures ?? [])];
    if (!names.some((item) => fieldNameOf(item) === field)) continue;
    const qualified = qualifiedName({
      connectionId: source.connectionId,
      schema: source.schema,
      sourceName: source.sourceName,
      field
    });
    if (seen.has(qualified.name)) continue;
    seen.add(qualified.name);
    candidates.push(qualified);
  }
  return candidates.sort((a, b) => a.name.localeCompare(b.name));
}

export type AmbiguousFieldHint = {
  /** Dimension of the question that was ambiguous. */
  kind: "column" | "measure";
  field: string;
  /** ACL-scoped qualified names. Empty when nothing readable matches. */
  candidates: QualifiedName[];
  repair: string;
  /** SC-23 / Spec 162 §4: never generate a join. */
  autoJoinGenerated: false;
};

/**
 * SC-23 — the repair hint is a list of ACL-scoped qualified names. When the
 * name is not ambiguous across the readable set there is no hint at all, so a
 * resolvable query is never answered with a disambiguation prompt.
 */
export function ambiguousFieldHint(input: {
  kind: "column" | "measure";
  field: string;
  sources: ReadonlyArray<AmbiguityCandidateInput>;
}): AmbiguousFieldHint | null {
  const field = input.field.trim();
  if (!field) return null;
  const candidates = ambiguousFieldCandidates(input.sources, field);
  if (candidates.length < 2) return null;
  const label = input.kind === "measure" ? "度量" : "列";
  return {
    kind: input.kind,
    field,
    candidates,
    repair: `${label} ${field} 在多个来源中存在。请改用限定名：${candidates.map((c) => c.name).join("、")}。`,
    autoJoinGenerated: false
  };
}

/**
 * Physical-name alias resolution for `lucy_read_source`.
 *
 * When the customer has published a physical-table → semantic-source alias,
 * the alias resolves. When nothing is published the source stays not found and
 * the caller gets a repair hint — the proxy never invents a binding.
 */
export type SourceAlias = {
  physicalTable: string;
  sourceName: string;
  connectionId?: string;
  schema?: string;
};

export type AliasResolution =
  | { status: "resolved"; sourceName: string; connectionId?: string; schema?: string }
  | { status: "not_found"; repair: string };

export function resolveSourceAlias(
  requested: string,
  aliases: readonly SourceAlias[],
  readableSourceNames: ReadonlySet<string>
): AliasResolution {
  const raw = requested.trim();
  if (!raw) return { status: "not_found", repair: "请提供 source 名称或物理表名。" };

  // A published alias only helps when the target is readable by this role.
  const match = aliases.find((alias) => alias.physicalTable === raw);
  if (match) {
    if (!readableSourceNames.has(match.sourceName)) {
      return {
        status: "not_found",
        repair: `别名 ${match.physicalTable} 指向的来源当前角色无权读取。请改用当前角色已授权的来源。`
      };
    }
    return {
      status: "resolved",
      sourceName: match.sourceName,
      connectionId: match.connectionId,
      schema: match.schema
    };
  }

  // No alias published: the source stays not found rather than being guessed.
  return {
    status: "not_found",
    repair: `未找到来源 ${raw}。若它由物理表别名提供，请先在语义层发布别名后重试。`
  };
}

// ─── REQ-0173 T01 — canonical grant + indexed catalog facts ────────────────
//
// The shared catalog facts below carry no authorization: they are fields,
// measures and aliases keyed by canonical (connection, schema, source)
// identity. Each request filters the candidate set through its own current
// normalized grant, so a bare same-name can never extend visibility across
// connections or schemas. The legacy `ReadonlySet<string>` adapters keep the
// pre-existing broad semantics for callers that still pass raw name sets.

/**
 * Normalized per-request grant view. `names` preserves every accepted name
 * form the caller may type (bare source, physical table, `connection.source`,
 * wildcard); `canonical` / `connectionNames` are the structured dimensions
 * used for candidate visibility and alias-target authorization; `bareNames`
 * is empty for structured grants so same-name facts in other connections or
 * schemas never leak into repair hints.
 */
export type VisibleSourceGrant = {
  readonly all: boolean;
  readonly names: ReadonlySet<string>;
  readonly canonical: ReadonlySet<string>;
  readonly connectionNames: ReadonlySet<string>;
  readonly bareNames: ReadonlySet<string>;
};

const EMPTY_NAME_SET: ReadonlySet<string> = new Set();

/** `\0` cannot appear in a normalized name (trim + quote stripping leave no control chars). */
const KEY_SEPARATOR = "\0";

function canonicalKeyOf(connectionId: string | undefined, schema: string | undefined, sourceName: string): string {
  return `${normalizeSourceRef(connectionId ?? "")}${KEY_SEPARATOR}${normalizeSourceRef(schema ?? "")}${KEY_SEPARATOR}${normalizeSourceRef(sourceName)}`;
}

function connectionNameKeyOf(connectionId: string | undefined, sourceName: string): string {
  return `${normalizeSourceRef(connectionId ?? "")}${KEY_SEPARATOR}${normalizeSourceRef(sourceName)}`;
}

/**
 * Build the normalized grant from the request's current effective
 * permissions. The `names` set reproduces the pre-existing readable-name
 * construction exactly (alias target checks and name-form acceptance rely on
 * it); structured dimensions come from the canonical EffectiveSource tuples.
 */
export function buildVisibleSourceGrant(
  permissions: Pick<EffectivePermissions, "tables" | "sources">
): VisibleSourceGrant {
  const names = new Set<string>();
  const canonical = new Set<string>();
  const connectionNames = new Set<string>();
  const all = permissions.tables.includes("*");
  if (all) names.add("*");
  for (const source of permissions.sources) {
    if (source.sourceName) names.add(source.sourceName);
    if (source.table) names.add(source.table);
    if (source.connectionId && source.sourceName) names.add(`${source.connectionId}.${source.sourceName}`);
    if (source.sourceName) {
      canonical.add(canonicalKeyOf(source.connectionId, source.schema, source.sourceName));
      connectionNames.add(connectionNameKeyOf(source.connectionId, source.sourceName));
    }
  }
  return { all, names, canonical, connectionNames, bareNames: EMPTY_NAME_SET };
}

/**
 * Adapter for callers that still pass a raw readable-name set: identical to
 * the historical semantics (wildcard, bare sourceName, `connection.source`).
 */
export function visibleSourceGrantFromNames(names: ReadonlySet<string>): VisibleSourceGrant {
  return {
    all: names.has("*"),
    names,
    canonical: EMPTY_NAME_SET,
    connectionNames: EMPTY_NAME_SET,
    bareNames: names
  };
}

/** Deterministic scan counters for REQ-0173 T01 local evidence. Counters are
 * process-wide and additive; concurrent requests mix into them, so treat
 * cross-request deltas as diagnostic only (same convention as entry
 * performance counters). */
const ambiguityScanCounters = {
  fieldIndexLookups: 0,
  aliasIndexLookups: 0,
  visibilityChecks: 0
};

export function readAmbiguityScanCounters(): Readonly<typeof ambiguityScanCounters> {
  return { ...ambiguityScanCounters };
}

export function resetAmbiguityScanCounters(): void {
  ambiguityScanCounters.fieldIndexLookups = 0;
  ambiguityScanCounters.aliasIndexLookups = 0;
  ambiguityScanCounters.visibilityChecks = 0;
}

export function sourceVisibleInGrant(
  source: Pick<AmbiguityCandidateInput, "connectionId" | "schema" | "sourceName">,
  grant: VisibleSourceGrant
): boolean {
  ambiguityScanCounters.visibilityChecks += 1;
  if (grant.all) return true;
  if (grant.canonical.has(canonicalKeyOf(source.connectionId, source.schema, source.sourceName))) return true;
  // Schema-less catalog facts (overlay-only sources) describe the same logical
  // source as their manifest grant; match them by (connection, source) only.
  if (!normalizeSourceRef(source.schema ?? "")
    && grant.connectionNames.has(connectionNameKeyOf(source.connectionId, source.sourceName))) {
    return true;
  }
  if (grant.bareNames.size > 0) {
    if (grant.bareNames.has(source.sourceName)) return true;
    if (source.connectionId && grant.bareNames.has(`${source.connectionId}.${source.sourceName}`)) return true;
  }
  return false;
}

/**
 * Indexed catalog facts. `byField` maps an exact (case-sensitive, trimmed)
 * field name to the sources declaring it, so a lookup touches only the
 * candidate set; `aliasByPhysical` keeps the first published alias per
 * physical table; `measuresBySource` buckets aggregated measure names by the
 * source string the catalog recorded ("" for source-less entries).
 */
export type CatalogFactIndex = {
  byField: Map<string, AmbiguityCandidateInput[]>;
  aliasByPhysical: Map<string, SourceAlias>;
  measuresBySource: Map<string, string[]>;
  /**
   * REQ-0282 §3.3.2 — category 1: exact semantic name, keyed by
   * `${normalizeSourceRef(connectionId)}\0${normalizeSourceRef(sourceName)}`.
   */
  publishedBySourceName: Map<string, PublishedSourceFact[]>;
  /**
   * REQ-0282 §3.3.2 — category 2: full physical table name, keyed by the
   * normalized physical table. Multiple sources may map to one physical table.
   */
  aliasesByPhysical: Map<string, SourceAlias[]>;
  /** Set when the published catalog itself is not coherent (duplicate names). */
  compileError?: string;
};

export function buildCatalogFactIndex(facts: {
  sources: readonly AmbiguityCandidateInput[];
  aliases: readonly SourceAlias[];
  aggregatedMeasures: ReadonlyArray<{ source?: string; name: string }>;
  compileError?: string;
}): CatalogFactIndex {
  const byField = new Map<string, AmbiguityCandidateInput[]>();
  const aliasByPhysical = new Map<string, SourceAlias>();
  const aliasesByPhysical = new Map<string, SourceAlias[]>();
  const measuresBySource = new Map<string, string[]>();
  const publishedBySourceName = new Map<string, PublishedSourceFact[]>();

  for (const source of facts.sources) {
    if (!source.sourceName) continue;
    const seen = new Set<string>();
    for (const item of [...(source.columns ?? []), ...(source.measures ?? [])]) {
      const field = fieldNameOf(item);
      if (!field || seen.has(field)) continue;
      seen.add(field);
      const bucket = byField.get(field);
      if (bucket) bucket.push(source);
      else byField.set(field, [source]);
    }
    const publishedKey = `${normalizeSourceRef(source.connectionId ?? "")}${KEY_SEPARATOR}${normalizeSourceRef(source.sourceName)}`;
    const fact: PublishedSourceFact = {
      connectionId: source.connectionId ?? "",
      ...(source.schema ? { schema: source.schema } : {}),
      sourceName: source.sourceName,
      ...(source.physicalTable ? { physicalTable: source.physicalTable } : {}),
      origin: source.origin ?? "manifest",
      columns: (source.columns ?? []).map((item) => ({ name: fieldNameOf(item) })).filter((item) => item.name),
      measures: (source.measures ?? []).map((item) => ({ name: fieldNameOf(item) })).filter((item) => item.name),
      segments: (source.segments ?? []).map((item) => ({ name: fieldNameOf(item) })).filter((item) => item.name)
    };
    const publishedBucket = publishedBySourceName.get(publishedKey);
    if (publishedBucket) publishedBucket.push(fact);
    else publishedBySourceName.set(publishedKey, [fact]);
  }

  for (const alias of facts.aliases) {
    if (!alias.physicalTable || !alias.sourceName) continue;
    if (!aliasByPhysical.has(alias.physicalTable)) aliasByPhysical.set(alias.physicalTable, alias);
    const normalizedPhysical = normalizeSourceRef(alias.physicalTable);
    const bucket = aliasesByPhysical.get(normalizedPhysical);
    if (bucket) bucket.push(alias);
    else aliasesByPhysical.set(normalizedPhysical, [alias]);
  }

  for (const measure of facts.aggregatedMeasures) {
    if (!measure.name) continue;
    const key = measure.source ?? "";
    const bucket = measuresBySource.get(key);
    if (bucket) bucket.push(measure.name);
    else measuresBySource.set(key, [measure.name]);
  }

  return {
    byField,
    aliasByPhysical,
    measuresBySource,
    publishedBySourceName,
    aliasesByPhysical,
    ...(facts.compileError ? { compileError: facts.compileError } : {})
  };
}

/**
 * Aggregated measure names applicable to the query's named source. Equivalent
 * to the historical filter: source-less entries apply everywhere; an exact
 * match or a separator-delimited suffix (`conn.daily` / `conn/daily` matches
 * a catalog `daily`) applies to the named source.
 */
export function indexedAggregatedMeasureNames(index: CatalogFactIndex, source: string | undefined): string[] {
  if (!source) return [...index.measuresBySource.values()].flat();
  const names: string[] = [];
  const seen = new Set<string>();
  const collect = (key: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    const bucket = index.measuresBySource.get(key);
    if (bucket) names.push(...bucket);
  };
  collect("");
  collect(source);
  for (let indexOfChar = 0; indexOfChar < source.length; indexOfChar += 1) {
    const char = source[indexOfChar];
    if (char === "." || char === "/") collect(source.slice(indexOfChar + 1));
  }
  return names;
}

/**
 * Indexed ambiguity hint: only the candidate set (sources actually declaring
 * the field) is evaluated against the request's current grant. Same dedupe,
 * sort, threshold and repair text as `ambiguousFieldHint`.
 */
export function indexedAmbiguousFieldHint(input: {
  kind: "column" | "measure";
  field: string;
  index: CatalogFactIndex;
  grant: VisibleSourceGrant;
}): AmbiguousFieldHint | null {
  const field = input.field.trim();
  if (!field) return null;
  ambiguityScanCounters.fieldIndexLookups += 1;
  const facts = input.index.byField.get(field);
  if (!facts || facts.length < 2) return null;
  const seen = new Set<string>();
  const candidates: QualifiedName[] = [];
  for (const source of facts) {
    if (!sourceVisibleInGrant(source, input.grant)) continue;
    const qualified = qualifiedName({
      connectionId: source.connectionId,
      schema: source.schema,
      sourceName: source.sourceName,
      field
    });
    if (seen.has(qualified.name)) continue;
    seen.add(qualified.name);
    candidates.push(qualified);
  }
  if (candidates.length < 2) return null;
  candidates.sort((a, b) => a.name.localeCompare(b.name));
  const label = input.kind === "measure" ? "度量" : "列";
  return {
    kind: input.kind,
    field,
    candidates,
    repair: `${label} ${field} 在多个来源中存在。请改用限定名：${candidates.map((candidate) => candidate.name).join("、")}。`,
    autoJoinGenerated: false
  };
}

/**
 * Alias-target authorization against the normalized grant. The alias carries
 * its canonical target identity, so a bare same-name grant on another
 * connection or schema never resolves it.
 */
export function aliasTargetAuthorizedInGrant(alias: SourceAlias, grant: VisibleSourceGrant): boolean {
  if (grant.all) return true;
  if (grant.canonical.has(canonicalKeyOf(alias.connectionId, alias.schema, alias.sourceName))) return true;
  if (!normalizeSourceRef(alias.schema ?? "")
    && grant.connectionNames.has(connectionNameKeyOf(alias.connectionId, alias.sourceName))) {
    return true;
  }
  // Legacy raw-set semantics checked the alias target's bare sourceName only.
  return grant.bareNames.has(alias.sourceName);
}

/**
 * Indexed alias resolution: one `aliasByPhysical` lookup per request, then the
 * grant check on the alias target's canonical identity. Resolution and repair
 * texts are identical to `resolveSourceAlias`.
 */
export function resolveIndexedSourceAlias(
  requested: string,
  index: CatalogFactIndex,
  grant: VisibleSourceGrant
): AliasResolution {
  ambiguityScanCounters.aliasIndexLookups += 1;
  const raw = requested.trim();
  if (!raw) return { status: "not_found", repair: "请提供 source 名称或物理表名。" };
  const match = index.aliasByPhysical.get(raw);
  if (match) {
    if (!aliasTargetAuthorizedInGrant(match, grant)) {
      return {
        status: "not_found",
        repair: `别名 ${match.physicalTable} 指向的来源当前角色无权读取。请改用当前角色已授权的来源。`
      };
    }
    return {
      status: "resolved",
      sourceName: match.sourceName,
      connectionId: match.connectionId,
      schema: match.schema
    };
  }
  return {
    status: "not_found",
    repair: `未找到来源 ${raw}。若它由物理表别名提供，请先在语义层发布别名后重试。`
  };
}

// ─── REQ-0282 §3.3 — nameKind-constrained candidate collection ─────────────

export type ReadSourceNameKind = "source" | "table";

/** One catalog candidate under the request's connection (and optional schema). */
export type ReadSourceCandidate = {
  readonly connectionId: string;
  readonly sourceName: string;
  readonly schema?: string;
  readonly physicalTable?: string;
  readonly origin: PublishedSourceOrigin;
};

/** REQ-0282 §3.1.3 — the only keys ever forwarded to KTX / Hive / ACL. */
export type CanonicalReadSourceExecArgs = {
  connectionId: string;
  sourceName: string;
  schema?: string;
};

function candidateKeyOf(candidate: Pick<ReadSourceCandidate, "connectionId" | "schema" | "sourceName">): string {
  // Schema is part of the dedupe key so a catalog that (illegally) reuses one
  // sourceName across schemas keeps each record distinct here; the coherent
  // bundle already fails closed on `duplicate_source_name`.
  return `${normalizeSourceRef(candidate.connectionId)}${KEY_SEPARATOR}${normalizeSourceRef(candidate.schema ?? "")}${KEY_SEPARATOR}${normalizeSourceRef(candidate.sourceName)}`;
}

export function buildCanonicalExecArgs(candidate: ReadSourceCandidate): CanonicalReadSourceExecArgs {
  return {
    connectionId: candidate.connectionId,
    sourceName: candidate.sourceName,
    ...(candidate.schema ? { schema: candidate.schema } : {})
  };
}

export function buildExactSourceEscapeHints(
  candidates: readonly ReadSourceCandidate[]
): Array<{ connectionId: string; sourceName: string; nameKind: "source" }> {
  return candidates.map((candidate) => ({
    connectionId: candidate.connectionId,
    sourceName: candidate.sourceName,
    nameKind: "source" as const
  }));
}

/**
 * REQ-0282 §3.3.2 — collect candidates strictly constrained by `nameKind`,
 * the normalized connection id and (when supplied) the normalized schema.
 *
 * - `"source"` looks ONLY at category 1 (exact semantic name).
 * - `"table"` looks ONLY at category 2 (full physical table name).
 * - `undefined` looks at categories 1, 2 and 3 (`connectionId.sourceName`).
 */
export function collectReadSourceCandidates(input: {
  /** Empty string = legacy raw-name callers that did not scope a connection. */
  connectionId: string;
  schema?: string;
  requested: string;
  nameKind: ReadSourceNameKind | undefined;
  index: CatalogFactIndex;
}): ReadSourceCandidate[] {
  const normConn = normalizeSourceRef(input.connectionId);
  const normSchema = input.schema ? normalizeSourceRef(input.schema) : undefined;
  const normReq = normalizeSourceRef(input.requested);
  if (!normReq) return [];
  ambiguityScanCounters.aliasIndexLookups += 1;

  const found = new Map<string, ReadSourceCandidate>();
  const pushFact = (fact: PublishedSourceFact): void => {
    if (normConn && normalizeSourceRef(fact.connectionId) !== normConn) return;
    const candidate: ReadSourceCandidate = {
      connectionId: fact.connectionId,
      sourceName: fact.sourceName,
      ...(fact.schema ? { schema: fact.schema } : {}),
      ...(fact.physicalTable ? { physicalTable: fact.physicalTable } : {}),
      origin: fact.origin
    };
    found.set(candidateKeyOf(candidate), candidate);
  };
  const pushAlias = (alias: SourceAlias): void => {
    const candidate: ReadSourceCandidate = {
      connectionId: alias.connectionId ?? "",
      sourceName: alias.sourceName,
      ...(alias.schema ? { schema: alias.schema } : {}),
      physicalTable: alias.physicalTable,
      origin: "manifest"
    };
    found.set(candidateKeyOf(candidate), candidate);
  };
  const pushSourceCategory = (normSource: string): void => {
    if (normConn) {
      for (const fact of input.index.publishedBySourceName.get(`${normConn}${KEY_SEPARATOR}${normSource}`) ?? []) {
        pushFact(fact);
      }
      return;
    }
    // Legacy raw-name caller without a connection: match the source name in
    // any connection; the request's own grant still filters visibility.
    for (const [key, facts] of input.index.publishedBySourceName) {
      if (!key.endsWith(`${KEY_SEPARATOR}${normSource}`)) continue;
      for (const fact of facts) pushFact(fact);
    }
  };
  const pushTableCategory = (normPhysical: string): void => {
    for (const alias of input.index.aliasesByPhysical.get(normPhysical) ?? []) {
      if (normConn && normalizeSourceRef(alias.connectionId ?? "") !== normConn) continue;
      pushAlias(alias);
    }
  };

  if (input.nameKind === "source") {
    pushSourceCategory(normReq);
  } else if (input.nameKind === "table") {
    pushTableCategory(normReq);
  } else {
    pushSourceCategory(normReq);
    pushTableCategory(normReq);
    // Category 3: `connectionId.sourceName` — strip the connection prefix; a
    // non-empty remainder is looked up in categories 1/2. Without a request
    // connection id the prefix is still accepted (legacy guard callers).
    const dot = normReq.indexOf(".");
    if (dot > 0) {
      const prefix = normReq.slice(0, dot);
      const rest = normReq.slice(dot + 1);
      if (normConn && prefix !== normConn) {
        // Prefix names another connection: never resolve it here.
      } else {
        if (rest && !rest.includes(".")) {
          pushSourceCategory(rest);
        }
        if (rest) pushTableCategory(rest);
      }
    }
  }

  const candidates = [...found.values()];
  const filtered = normSchema === undefined
    ? candidates
    : candidates.filter((candidate) =>
      Boolean(candidate.schema) && normalizeSourceRef(candidate.schema ?? "") === normSchema
    );
  return filtered.sort((left, right) =>
    left.sourceName.localeCompare(right.sourceName)
    || (left.schema ?? "").localeCompare(right.schema ?? "")
    || left.connectionId.localeCompare(right.connectionId)
  );
}
