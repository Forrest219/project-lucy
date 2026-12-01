/** REQ-0142 — one predicate for the unscoped metadata denial, including historical audit rows. */
export const UNSCOPED_METADATA_DENIAL = "unscoped_metadata_requires_full_inventory";

const HISTORICAL_PREFIX = "sensitive_metadata_forbidden";

export function isUnscopedMetadataDenial(reason: string): boolean {
  return reason === UNSCOPED_METADATA_DENIAL || reason.startsWith(HISTORICAL_PREFIX);
}
