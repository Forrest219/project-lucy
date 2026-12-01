/** REQ-0142 — one predicate for the unscoped metadata denial, including historical audit rows. */
export const UNSCOPED_METADATA_DENIAL = "unscoped_metadata_requires_full_inventory";

const HISTORICAL_PREFIX = "sensitive_metadata_forbidden";

export function isUnscopedMetadataDenial(reason: string): boolean {
  return reason === UNSCOPED_METADATA_DENIAL || reason.startsWith(HISTORICAL_PREFIX);
}

/**
 * REQ-0147 — 未过全库清单即从清单隐藏并拒绝直调的四个全域元数据工具。
 * `discover_data`／`dictionary_search` 的隐藏与拒绝是 REQ-0142 已有行为；
 * `entity_details` 与角色已授予的 `sl_validate` 是本条新增。
 */
export const UNSCOPED_METADATA_GATE_TOOLS: ReadonlySet<string> = new Set([
  "entity_details",
  "sl_validate",
  "discover_data",
  "dictionary_search"
]);
