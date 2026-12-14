/**
 * REQ-0271 · Grain display origin recorded during Hive source projection.
 *
 * Authority: docs/specs/lucy-20261214-hive-grain-disclosure-spec.md
 *
 * The origin is taken from the actual projection path that produced `grain`.
 * Callers must not infer origin from column-count or name equality.
 * `inferred_all_columns` is display-only and must never be treated as a
 * planner / execution grainOrigin (see detail-grain.ts + detail-eligibility.ts).
 *
 * Grain list parsing reuses `normalizeDetailGrain` so display and planner share
 * the same null / [] / illegal-character contract:
 * - missing key ≠ present `grain: null` ≠ present `grain: []`
 * - illegal members invalidate the whole declaration (no silent adoption)
 */

import { normalizeDetailGrain } from "../proxy/normalize-detail-grain.js";

export type GrainDisplayOrigin =
  | "governed_overlay"
  | "catalog_governed"
  | "manifest_pk"
  | "inferred_all_columns"
  | "none"
  | "unknown";

export type ManifestGrainProjection = {
  grain: string[];
  grainDisplayOrigin: GrainDisplayOrigin;
};

/**
 * Project the display grain for one manifest table entry.
 *
 * Priority (matches Spec / detail-grain planner for declared sources):
 *   1. catalog `grain` when present and non-empty → catalog_governed
 *   2. primary-key columns → manifest_pk
 *   3. otherwise all physical columns → inferred_all_columns (display only)
 *   4. no columns → none
 *
 * Distinctions (CR / planner-aligned):
 * - key absent (`undefined`) → continue to PK / all-columns
 * - `grain: []` → empty declaration, continue parsing
 * - `grain: null` or illegal members → unknown (does not fall through to PK)
 */
export function projectManifestGrain(input: {
  catalogGrain?: unknown;
  primaryKeyColumns: readonly string[];
  allColumnNames: readonly string[];
}): ManifestGrainProjection {
  if (input.catalogGrain !== undefined) {
    const catalog = normalizeDetailGrain(input.catalogGrain);
    if (catalog === null) {
      return { grain: [], grainDisplayOrigin: "unknown" };
    }
    if (catalog.length > 0) {
      return { grain: catalog, grainDisplayOrigin: "catalog_governed" };
    }
    // empty [] → fall through
  }

  const pk = normalizeDetailGrain([...input.primaryKeyColumns]) ?? [];
  if (pk.length > 0) {
    return { grain: pk, grainDisplayOrigin: "manifest_pk" };
  }

  const all = normalizeDetailGrain([...input.allColumnNames]) ?? [];
  if (all.length === 0) {
    return { grain: [], grainDisplayOrigin: "none" };
  }
  return { grain: all, grainDisplayOrigin: "inferred_all_columns" };
}

/**
 * Apply an overlay grain declaration onto a base projection.
 *
 * - Missing `grain` key → leave base unchanged.
 * - Present empty list → leave base unchanged (empty declaration continues parsing).
 * - Present non-empty list → governed_overlay (even when it covers every column).
 * - Present null / non-array / illegal members → unknown (no PK fallthrough).
 */
export function applyOverlayGrainDisplay(
  base: ManifestGrainProjection,
  overlayGrain: unknown,
  options: { grainKeyPresent: boolean }
): ManifestGrainProjection {
  if (!options.grainKeyPresent) return base;
  const normalized = normalizeDetailGrain(overlayGrain);
  if (normalized === null) {
    return { grain: base.grain, grainDisplayOrigin: "unknown" };
  }
  if (normalized.length === 0) return base;
  return { grain: normalized, grainDisplayOrigin: "governed_overlay" };
}

/**
 * Alias of shared `normalizeDetailGrain` for display callers / tests.
 * Empty array is valid; null / non-array / illegal members → null.
 */
export function normalizeGrainList(grain: unknown): string[] | null {
  return normalizeDetailGrain(grain);
}
