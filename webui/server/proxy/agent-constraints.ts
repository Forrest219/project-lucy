/**
 * AC-P1.5 Agent Constraints — compile + FinalRows AND (Spec 100 / WO-61 WP-I1/I2).
 * Gate B approved 2026-08-09.
 */
import { createHash } from "node:crypto";
import {
  loadSourceFieldCatalog,
  bindRowPolicyField,
  mergeRowGrants,
  parseRowPolicyShape,
  validatePredicateAgainstColumnType,
  type ResolvedRowPolicyPredicate,
  type RowGrant,
  type RowPolicyPredicateInput
} from "./row-policy.js";
import type { RowPolicyCatalogPhase } from "./row-policy-catalog.js";

/** Spec 100 §6 — exact integers. */
export const MAX_ROLE_ARMS_PER_SOURCE = 16;
export const MAX_CONSTRAINT_PREDICATES_PER_SOURCE = 16;
export const MAX_PREDICATES_PER_DNF_ARM = 32;
export const MAX_DNF_ARMS_PER_SOURCE = 64;
export const MAX_DNF_PREDICATES_TOTAL_PER_SOURCE = 512;

export interface ConstraintSourceBindingInput {
  connection: string;
  schema?: string;
  names: string[];
  predicates: RowPolicyPredicateInput[];
}

export interface CompiledAgentConstraints {
  /** Key: connectionId\\0sourceName → AND predicates (AgentConstraints ≠ TRUE). */
  bySource: Map<string, ResolvedRowPolicyPredicate[]>;
}

export type CompileAgentConstraintsResult =
  | { ok: true; constraints: CompiledAgentConstraints }
  | { ok: false; reason: string };

export interface CapabilitySourceRef {
  connectionId: string;
  sourceName: string;
  schema?: string;
  physicalTable: string;
  rowGrant: RowGrant;
}

function normalizeRef(value: string): string {
  return value.trim().toLowerCase();
}

export function constraintsSourceKey(connectionId: string, sourceName: string): string {
  return `${normalizeRef(connectionId)}\0${normalizeRef(sourceName)}`;
}

function isScalar(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function scalarEncode(value: string | number | boolean): string {
  if (typeof value === "string") return `s:${value}`;
  if (typeof value === "boolean") return `b:${value ? "1" : "0"}`;
  return `n:${value}`;
}

/**
 * Spec 100 §5.4 — literal domain intersection (typed strict equality, no case fold).
 *
 * Kept as its own function so the intersection does not read back the very
 * accumulator it is assigned to: `domain = new Set([...domain].filter(...))`
 * makes the compiler resolve the spread's element type circularly, and the
 * predicate parameter then collapses to `never`. The runtime semantics are
 * unchanged — this is the same intersection, just not self-referential.
 */
function intersectDomains(a: Set<string>, b: Set<string>): Set<string> {
  return new Set([...a].filter((item) => b.has(item)));
}

/**
 * Spec 100 §5.4 + REQ-0273 §4 — same-field literal unsatisfiability on an AND group.
 * Values compared with typed strict equality (no case fold).
 * Positive constraints (`eq`/`in`) intersect first; `not_in` exclusions are unioned
 * and subtracted from the positive domain. An exclusion-only group is never pruned
 * as unsatisfiable.
 */
export function isAndGroupUnsatisfiable(predicates: ResolvedRowPolicyPredicate[]): boolean {
  const byField = new Map<string, ResolvedRowPolicyPredicate[]>();
  for (const pred of predicates) {
    const key = `${normalizeRef(pred.sourceName)}\0${normalizeRef(pred.field)}`;
    const list = byField.get(key) ?? [];
    list.push(pred);
    byField.set(key, list);
  }

  for (const group of byField.values()) {
    let positiveDomain: Set<string> | null = null;
    const excludedDomain = new Set<string>();
    for (const pred of group) {
      if (pred.op === "not_in") {
        const values = pred.values ?? [];
        if (values.length === 0) return true;
        for (const value of values) {
          if (!isScalar(value)) return true;
          excludedDomain.add(scalarEncode(value));
        }
        continue;
      }
      let next: Set<string>;
      if (pred.op === "eq") {
        if (pred.value === undefined || !isScalar(pred.value)) return true;
        next = new Set([scalarEncode(pred.value)]);
      } else {
        const values = pred.values ?? [];
        if (values.length === 0) return true;
        next = new Set(values.map(scalarEncode));
        if (next.size === 0) return true;
      }
      if (positiveDomain === null) {
        positiveDomain = next;
      } else {
        positiveDomain = intersectDomains(positiveDomain, next);
      }
      if (positiveDomain.size === 0) return true;
    }
    if (positiveDomain !== null && excludedDomain.size > 0) {
      const remaining = [...positiveDomain].filter((item) => !excludedDomain.has(item));
      if (remaining.length === 0) return true;
    }
  }
  return false;
}

export function parseAgentConstraintsShape(
  raw: unknown
): { ok: true; bindings: ConstraintSourceBindingInput[] } | { ok: false; reason: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "constraints_invalid_shape" };
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "sources") return { ok: false, reason: "constraints_invalid_shape" };
  }
  if (!Array.isArray(record.sources) || record.sources.length === 0) {
    return { ok: false, reason: "constraints_invalid_shape" };
  }

  const bindings: ConstraintSourceBindingInput[] = [];
  for (const item of record.sources) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, reason: "constraints_invalid_shape" };
    }
    const binding = item as Record<string, unknown>;
    if (binding.prefix !== undefined) return { ok: false, reason: "constraints_invalid_shape" };
    if (typeof binding.connection !== "string" || !binding.connection.trim()) {
      return { ok: false, reason: "constraints_invalid_shape" };
    }
    if (binding.schema !== undefined && typeof binding.schema !== "string") {
      return { ok: false, reason: "constraints_invalid_shape" };
    }
    if (!Array.isArray(binding.names) || binding.names.length === 0 || binding.names.some((n) => typeof n !== "string" || !n.trim())) {
      return { ok: false, reason: "constraints_invalid_shape" };
    }
    const parsed = parseRowPolicyShape({ predicates: binding.predicates }, { allowV2: false });
    if (!parsed.ok) {
      // Map row_policy shape failures to constraints_invalid_shape except field/op codes tests expect.
      if (parsed.reason.startsWith("row_policy_op_forbidden") || parsed.reason.startsWith("row_policy_field_unresolved")) {
        return { ok: false, reason: parsed.reason };
      }
      return { ok: false, reason: "constraints_invalid_shape" };
    }
    bindings.push({
      connection: binding.connection.trim(),
      schema: typeof binding.schema === "string" ? binding.schema : undefined,
      names: binding.names.map((name) => String(name)),
      predicates: parsed.predicates
    });
  }
  return { ok: true, bindings };
}

function connectionSchemaMatches(
  binding: ConstraintSourceBindingInput,
  source: CapabilitySourceRef
): boolean {
  if (normalizeRef(binding.connection) !== normalizeRef(source.connectionId)) return false;
  if (binding.schema !== undefined && normalizeRef(binding.schema) !== normalizeRef(source.schema ?? "")) {
    return false;
  }
  return true;
}

/** Spec 100 §4 — each `names[]` entry must resolve to ≥1 capability source. */
function nameMatchesSource(name: string, source: CapabilitySourceRef): boolean {
  const n = normalizeRef(name);
  return n === normalizeRef(source.sourceName) || n === normalizeRef(source.physicalTable);
}

function uniqueCapabilitySources(capabilities: CapabilitySourceRef[]): CapabilitySourceRef[] {
  const map = new Map<string, CapabilitySourceRef>();
  for (const source of capabilities) {
    const key = constraintsSourceKey(source.connectionId, source.sourceName);
    if (!map.has(key)) map.set(key, source);
  }
  return [...map.values()];
}

function roleArmsForGrant(grant: RowGrant): number {
  if (grant.kind === "all") return 0;
  return grant.orArms.length;
}

/**
 * REQ-0172 SC-02 — a limit breach names the breached axis, the FINAL count
 * (post exact-dedupe / post bind) and the hard limit. Counts only: predicate
 * values never travel in this detail. The machine `reason` string is unchanged
 * so every existing contract keyed on `final_rows_limit_exceeded` still holds.
 */
export interface FinalRowsLimitFailure {
  reason: "final_rows_limit_exceeded";
  axis:
    | "role_arms_per_source"
    | "constraint_predicates_per_source"
    | "predicates_per_dnf_arm"
    | "dnf_arms_per_source"
    | "dnf_predicates_total_per_source";
  count: number;
  limit: number;
}

/**
 * Spec 100 §6 — hard limits per sourceKey, counted after field bind / before EffectivePolicy write.
 * Applies with or without Agent `constraints` (absorbed R / C / R∧C).
 */
export function enforceFinalRowsLimits(
  source: CapabilitySourceRef,
  constraintPreds: ResolvedRowPolicyPredicate[]
): FinalRowsLimitFailure | null {
  const fail = (
    axis: FinalRowsLimitFailure["axis"],
    count: number,
    limit: number
  ): FinalRowsLimitFailure => ({ reason: "final_rows_limit_exceeded", axis, count, limit });
  const roleArms = roleArmsForGrant(source.rowGrant);
  if (roleArms > MAX_ROLE_ARMS_PER_SOURCE) return fail("role_arms_per_source", roleArms, MAX_ROLE_ARMS_PER_SOURCE);
  if (constraintPreds.length > MAX_CONSTRAINT_PREDICATES_PER_SOURCE) {
    return fail("constraint_predicates_per_source", constraintPreds.length, MAX_CONSTRAINT_PREDICATES_PER_SOURCE);
  }

  // FinalRows=TRUE — no DNF arm/predicate size checks.
  if (source.rowGrant.kind === "all" && constraintPreds.length === 0) return null;

  // Absorbed C: all ∧ Constraints → single arm C.
  if (source.rowGrant.kind === "all") {
    if (constraintPreds.length > MAX_PREDICATES_PER_DNF_ARM) {
      return fail("predicates_per_dnf_arm", constraintPreds.length, MAX_PREDICATES_PER_DNF_ARM);
    }
    if (constraintPreds.length > MAX_DNF_PREDICATES_TOTAL_PER_SOURCE) {
      return fail("dnf_predicates_total_per_source", constraintPreds.length, MAX_DNF_PREDICATES_TOTAL_PER_SOURCE);
    }
    return null;
  }

  // Absorbed R (C≡TRUE) or R∧C — count pre-prune DNF on Role arms.
  const dnfArms = source.rowGrant.orArms.length;
  if (dnfArms > MAX_DNF_ARMS_PER_SOURCE) return fail("dnf_arms_per_source", dnfArms, MAX_DNF_ARMS_PER_SOURCE);
  let total = 0;
  for (const arm of source.rowGrant.orArms) {
    const perArm = arm.length + constraintPreds.length;
    if (perArm > MAX_PREDICATES_PER_DNF_ARM) {
      return fail("predicates_per_dnf_arm", perArm, MAX_PREDICATES_PER_DNF_ARM);
    }
    total += perArm;
  }
  if (total > MAX_DNF_PREDICATES_TOTAL_PER_SOURCE) {
    return fail("dnf_predicates_total_per_source", total, MAX_DNF_PREDICATES_TOTAL_PER_SOURCE);
  }
  return null;
}

/**
 * Compile Agent `constraints` (Spec 100 §3–§6).
 * Caller must already have Role Set capabilities (for source-in-capability checks).
 *
 * An optional {@link RowPolicyCatalogPhase} pins catalog reads to that phase's
 * fresh memo (preview / strict save phases only); without it the historical
 * process-global display cache applies.
 */
export async function compileAgentConstraints(
  raw: unknown,
  capabilities: CapabilitySourceRef[],
  catalogPhase?: RowPolicyCatalogPhase
): Promise<CompileAgentConstraintsResult> {
  const parsed = parseAgentConstraintsShape(raw);
  if (!parsed.ok) return parsed;

  const capSources = uniqueCapabilitySources(capabilities);
  const bySource = new Map<string, ResolvedRowPolicyPredicate[]>();

  for (const binding of parsed.bindings) {
    // Spec 100 §4: every name in b.names must fall into EffectiveDataCapabilities.
    // Mixed valid+invalid (e.g. [fin_ledger, typo]) must fail — not silently drop typo.
    const matchedKeys = new Map<string, CapabilitySourceRef>();
    for (const name of binding.names) {
      const nameHits = capSources.filter(
        (source) => connectionSchemaMatches(binding, source) && nameMatchesSource(name, source)
      );
      if (nameHits.length === 0) {
        return { ok: false, reason: "constraints_source_not_in_capability" };
      }
      for (const source of nameHits) {
        matchedKeys.set(constraintsSourceKey(source.connectionId, source.sourceName), source);
      }
    }

    for (const source of matchedKeys.values()) {
      const catalog = await loadSourceFieldCatalog(source.connectionId, source.sourceName, source.schema, catalogPhase);
      const resolved: ResolvedRowPolicyPredicate[] = [];
      for (const pred of binding.predicates) {
        const bound = bindRowPolicyField(pred.field, source.sourceName, catalog);
        if (!bound.ok) return { ok: false, reason: bound.reason };
        const typeCheck = validatePredicateAgainstColumnType(pred, bound.field, catalog);
        if (!typeCheck.ok) return { ok: false, reason: typeCheck.reason };
        resolved.push({
          field: bound.field,
          sourceName: bound.sourceName,
          op: pred.op,
          value: pred.value,
          values: pred.values
        });
      }

      const key = constraintsSourceKey(source.connectionId, source.sourceName);
      const merged = [...(bySource.get(key) ?? []), ...resolved];
      bySource.set(key, merged);
    }
  }

  for (const [key, preds] of bySource) {
    if (preds.length > MAX_CONSTRAINT_PREDICATES_PER_SOURCE) {
      return { ok: false, reason: "final_rows_limit_exceeded" };
    }
    if (isAndGroupUnsatisfiable(preds)) {
      return { ok: false, reason: "final_rows_unsatisfiable" };
    }
    const source = capSources.find(
      (item) => constraintsSourceKey(item.connectionId, item.sourceName) === key
    );
    if (!source) continue;
    const limitFail = enforceFinalRowsLimits(source, preds);
    if (limitFail) return { ok: false, reason: limitFail.reason };
  }

  // Role-arm overflow even when this source has no constraints (Spec 100 §6).
  for (const source of capSources) {
    if (roleArmsForGrant(source.rowGrant) > MAX_ROLE_ARMS_PER_SOURCE) {
      return { ok: false, reason: "final_rows_limit_exceeded" };
    }
  }

  return { ok: true, constraints: { bySource } };
}

// ─── WP-I2 FinalRows AND / DNF (Spec 100 §5 / §8) ────────────────────────────

type TypedScalar = { t: "string" | "number" | "boolean"; v: string | number | boolean };

function toTypedScalar(value: string | number | boolean): TypedScalar {
  if (typeof value === "string") return { t: "string", v: value };
  if (typeof value === "boolean") return { t: "boolean", v: value };
  return { t: "number", v: value };
}

function typedScalarSortKey(scalar: TypedScalar): string {
  return `${scalar.t}\0${String(scalar.v)}`;
}

function normLeafForDigest(pred: ResolvedRowPolicyPredicate): Record<string, unknown> {
  const leaf: Record<string, unknown> = {
    sourceName: normalizeRef(pred.sourceName),
    field: normalizeRef(pred.field),
    op: pred.op
  };
  if (pred.op === "eq") {
    leaf.value = pred.value === undefined ? null : toTypedScalar(pred.value);
  } else {
    const values = [...(pred.values ?? [])].map(toTypedScalar);
    values.sort((a, b) => typedScalarSortKey(a).localeCompare(typedScalarSortKey(b)));
    // Deduplicate by typed key while preserving first original TypedScalar.
    const seen = new Set<string>();
    leaf.values = values.filter((item) => {
      const key = typedScalarSortKey(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  return leaf;
}

/** Spec 100 §8 — FinalRowsDigest over pruned DNF (values preserve case/type). */
export function finalRowsDigest(orArms: ResolvedRowPolicyPredicate[][]): string {
  if (orArms.length === 0) return "TRUE";
  const normDnf = orArms
    .map((arm) =>
      [...arm]
        .map(normLeafForDigest)
        .sort((a, b) =>
          `${a.sourceName}\0${a.field}\0${a.op}\0${JSON.stringify(a.value ?? a.values)}`.localeCompare(
            `${b.sourceName}\0${b.field}\0${b.op}\0${JSON.stringify(b.value ?? b.values)}`
          )
        )
    )
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return createHash("sha256").update(JSON.stringify(normDnf)).digest("hex").slice(0, 16);
}

/**
 * Spec 100 §5 — build the scoped FinalRows grant from a DNF (OR of AND groups).
 *
 * `orArms` is the DNF itself: one inner array per OR arm, each inner array the
 * AND predicates of that arm. `predicates` is the flattened view (debug / digest
 * input), `orArms` is the evaluated shape.
 */
function scopedFinalRows(orArms: ResolvedRowPolicyPredicate[][]): Extract<RowGrant, { kind: "scoped" }> {
  const predicates = orArms.flat();
  return {
    kind: "scoped",
    digest: finalRowsDigest(orArms),
    predicates,
    orArms
  };
}

/**
 * Spec 100 §5 — FinalRows = EffectiveRowGrant AND AgentConstraints (DNF + prune).
 * Compile-time and hot-path share this function; empty after prune → unsatisfiable.
 */
export function synthesizeFinalRows(
  effectiveGrant: RowGrant,
  constraints: ResolvedRowPolicyPredicate[] | undefined
): { ok: true; finalRows: RowGrant } | { ok: false; reason: "final_rows_unsatisfiable" } {
  const c = constraints && constraints.length > 0 ? constraints : undefined;

  if (effectiveGrant.kind === "all" && !c) {
    return { ok: true, finalRows: { kind: "all" } };
  }
  if (effectiveGrant.kind === "all" && c) {
    if (isAndGroupUnsatisfiable(c)) return { ok: false, reason: "final_rows_unsatisfiable" };
    return { ok: true, finalRows: scopedFinalRows([c]) };
  }
  if (effectiveGrant.kind === "scoped" && !c) {
    return { ok: true, finalRows: effectiveGrant };
  }

  // Both non-TRUE: ∨_i (R_i ∧ C), drop unsatisfiable arms.
  if (effectiveGrant.kind !== "scoped" || !c) {
    return { ok: true, finalRows: effectiveGrant };
  }
  const kept: ResolvedRowPolicyPredicate[][] = [];
  for (const arm of effectiveGrant.orArms) {
    const merged = [...arm, ...c];
    if (!isAndGroupUnsatisfiable(merged)) kept.push(merged);
  }
  if (kept.length === 0) return { ok: false, reason: "final_rows_unsatisfiable" };
  return { ok: true, finalRows: scopedFinalRows(kept) };
}

/**
 * Build per-source FinalRows for an Agent (compile-time).
 * Fails closed if any source's DNF prunes to empty.
 *
 * `internSourceKey` (REQ-0172 Day-0): an optional phase-scoped interner. When
 * supplied, the per-source record key is the phase-shared string instance for
 * that (connection, source) pair instead of a fresh allocation, so preview
 * phases resolving hundreds of Agents over thousands of sources do not retain
 * one equivalent string copy per (Agent, source). Key equality is unchanged —
 * interning is a pure allocation-sharing device with no observable semantic.
 */
export function compileFinalRowsBySource(
  capabilities: CapabilitySourceRef[],
  constraintsBySource: Map<string, ResolvedRowPolicyPredicate[]> | undefined,
  internSourceKey?: (key: string) => string
):
  | { ok: true; finalRowsBySource: Record<string, RowGrant> }
  // REQ-0172 SC-02 — the limit branch carries the exact (post-dedupe) count
  // and the hard limit so Admin write routes can echo them in `error.detail`.
  // No predicate values ever ride this detail.
  | { ok: false; reason: string; detail?: { reason: "final_rows_limit_exceeded"; axis: FinalRowsLimitFailure["axis"]; count: number; limit: number } } {
  const out: Record<string, RowGrant> = {};
  const mergedBySource = new Map<string, CapabilitySourceRef>();
  for (const source of capabilities) {
    const rawKey = constraintsSourceKey(source.connectionId, source.sourceName);
    const key = internSourceKey ? internSourceKey(rawKey) : rawKey;
    const existing = mergedBySource.get(key);
    if (!existing) {
      mergedBySource.set(key, source);
      continue;
    }
    // SC-14: the same source can arrive once per tool. Keep the union of grants
    // instead of the first tool after sort, which may belong to only one role.
    mergedBySource.set(key, { ...existing, rowGrant: mergeRowGrants(existing.rowGrant, source.rowGrant) });
  }
  for (const [key, source] of mergedBySource) {
    const preds = constraintsBySource?.get(key) ?? [];
    // Spec 100 §6 — enforce even when Agent has no `constraints` key (absorbed R).
    const limitFail = enforceFinalRowsLimits(source, preds);
    if (limitFail) return { ok: false, reason: limitFail.reason, detail: { reason: limitFail.reason, axis: limitFail.axis, count: limitFail.count, limit: limitFail.limit } };
    const synthesized = synthesizeFinalRows(source.rowGrant, preds.length > 0 ? preds : undefined);
    if (!synthesized.ok) return synthesized;
    out[key] = synthesized.finalRows;
  }
  return { ok: true, finalRowsBySource: out };
}

export function lookupFinalRows(
  finalRowsBySource: Record<string, RowGrant> | undefined,
  connectionId: string,
  sourceName: string,
  fallbackGrant: RowGrant
): RowGrant {
  const key = constraintsSourceKey(connectionId, sourceName);
  return finalRowsBySource?.[key] ?? fallbackGrant;
}

