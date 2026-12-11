/**
 * REQ-0149 D1 — one Manifest field checker shared by the upload path and the
 * formal semantic publish path.
 *
 * A Schema Manifest (`semantic-layer/<connection>/_schema/<schema>.yaml`) only
 * carries physical table/column metadata. Business semantics (`measures`,
 * `segments`, `grain`) must live in a standalone overlay source file. KTX never
 * compiles manifest-only measures, so accepting them here would leave the source
 * permanently `semantic_execution_stale`.
 */

const OVERLAY_ONLY_KEYS = ["grain", "measures", "segments"] as const;

export type ManifestOverlayViolation = {
  /** `null` when the key is at the YAML root instead of a `tables[*]` entry. */
  table: string | null;
  key: string;
};

function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

/**
 * Returns the first business-semantics field found in a Schema Manifest, or
 * `null` when the document is a legal manifest. Checks the YAML root first
 * (legacy upload behavior) and then every `tables[*]` entry (the real leak
 * surface from the production incident).
 */
export function findManifestOverlayField(doc: unknown): ManifestOverlayViolation | null {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return null;
  const root = doc as Record<string, unknown>;
  const topLevel = OVERLAY_ONLY_KEYS.find((key) => hasOwn(root, key));
  if (topLevel) return { table: null, key: topLevel };

  const tables = root.tables;
  if (!tables || typeof tables !== "object" || Array.isArray(tables)) return null;
  for (const [table, entry] of Object.entries(tables as Record<string, unknown>)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const key = OVERLAY_ONLY_KEYS.find((candidate) =>
      hasOwn(entry as Record<string, unknown>, candidate)
    );
    if (key) return { table, key };
  }
  return null;
}

export function manifestOverlayMessage(violation: ManifestOverlayViolation): string {
  const where = violation.table ? `表 ${violation.table} 的` : "顶层";
  return `业务语义字段 ${violation.key}（${where}）应写入 semantic overlay，不应写入 Schema Manifest；请迁移至 semantic-layer/<connection>/<source>.yaml。`;
}
