// Shared by Hive display and query planning. Keep this independent of publication and audit initialization.
/** Empty is a valid declaration; any invalid member invalidates the WHOLE key. */
export function normalizeDetailGrain(grain: unknown): string[] | null {
  if (!Array.isArray(grain)) return null;
  if (grain.some((column) => typeof column !== "string" || !column.trim()
    || !/^[\p{L}\p{N}_$]+$/u.test(column.trim()))) return null;
  return [...new Set(grain.map((column: string) => column.trim()))];
}
