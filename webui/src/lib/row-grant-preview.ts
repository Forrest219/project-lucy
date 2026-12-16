/**
 * Spec 99 §8 / Spec 100 §10 — Admin Capability Preview must show real
 * rowGrant / FinalRows (TRUE or scoped digest). Never hardcode TRUE.
 * Never claim 「行级取数已生效」from compile-time preview alone.
 */

export type RowGrantPreview =
  | true
  | "all"
  | { kind: "all" }
  | { kind: "scoped"; digest: string; predicates?: unknown; orArms?: unknown };

function formatPredicateShort(pred: unknown): string | null {
  if (!pred || typeof pred !== "object" || Array.isArray(pred)) return null;
  const record = pred as { field?: unknown; op?: unknown; value?: unknown; values?: unknown };
  if (typeof record.field !== "string" || record.field.trim().length === 0) return null;
  const field = record.field.trim();
  if (record.op === "eq") {
    return `${field}=${String(record.value ?? "")}`;
  }
  if ((record.op === "in" || record.op === "not_in") && Array.isArray(record.values)) {
    const rendered = record.values.map((item) => String(item)).join(",");
    return record.op === "not_in" ? `${field} not in [${rendered}]` : `${field} in [${rendered}]`;
  }
  return field;
}

/** Display label for Data Capability Preview lines (rowGrant or FinalRows). */
export function formatRowGrantPreviewLabel(rowGrant: unknown): string {
  if (rowGrant === true || rowGrant === "all") return "TRUE";
  if (rowGrant && typeof rowGrant === "object" && !Array.isArray(rowGrant)) {
    const grant = rowGrant as { kind?: unknown; digest?: unknown; predicates?: unknown };
    if (grant.kind === "all") return "TRUE";
    if (grant.kind === "scoped" && typeof grant.digest === "string" && grant.digest.length > 0) {
      let label = `scoped:${grant.digest}`;
      if (Array.isArray(grant.predicates) && grant.predicates.length > 0) {
        const parts = grant.predicates
          .map((item) => formatPredicateShort(item))
          .filter((item): item is string => Boolean(item))
          .slice(0, 3);
        if (parts.length > 0) {
          label += ` · ${parts.join(" AND ")}`;
          if (grant.predicates.length > 3) label += " …";
        }
      }
      return label;
    }
  }
  return "unknown";
}

/** Spec 100 — FinalRows label; falls back to rowGrant when API omits finalRows. */
export function formatFinalRowsPreviewLabel(
  finalRows: unknown,
  rowGrantFallback?: unknown
): string {
  if (finalRows !== undefined && finalRows !== null) {
    return formatRowGrantPreviewLabel(finalRows);
  }
  return formatRowGrantPreviewLabel(rowGrantFallback);
}
