/**
 * REQ-0250 (I3) — Pure Static Zero-I/O `initialize` Runtime Instructions Fragment.
 *
 * Respects `INSTRUCTIONS_DYNAMIC_DEADLINE_MS = 1000` in `mcp-proxy.ts`:
 * - Zero disk I/O, zero network I/O, pure static in-memory constants.
 * - Appended to `initialize` instructions ONLY when `isDataModelingEnabled() === true` (SC-04, SC-12).
 * - Strictly zero hardcoded internal codenames (SC-11).
 */

import { isDataModelingEnabled, type DataModelingConfigOptions } from "./config.js";

export const DATA_MODELING_INSTRUCTIONS_HEADING = "## Data Modeling & Scheduled Derived Tables";

export const DATA_MODELING_INSTRUCTION_LINES: readonly string[] = [
  "",
  DATA_MODELING_INSTRUCTIONS_HEADING,
  "",
  "- Default to online data QA (`data_catalog_list` and `data_query_run`) for ad-hoc queries, metric checks, and multi-dimensional slicing.",
  "- When the user explicitly requests creating a recurring or scheduled derived table, solidifying a reusable metric table, or ingesting external data into a scheduled model: invoke `data_handoff_prepare` first to export the governed handoff context package instead of writing raw DDL/SQL.",
  "- Clearly inform the user that derived-table modeling and scheduling run as an asynchronous engineering workflow outside the online query budget window; observe progress via read-only status checks (which do not consume the online query-tier budget), and return to `data_query_run` once the staged release is approved and published.",
  "- When `answer_verifiability` includes `data_as_of`, `freshness_state`, or `derived_from` for a modeled view, surface the physical freshness watermark and upstream lineage in the answer. If `freshness_state` is `stale_error`, explicitly warn the user that the table has exceeded its freshness SLA; if `unknown`, disclose honestly without inventing a timestamp."
];

/**
 * Returns the static instruction lines when `modules.data_modeling.enabled === true`,
 * or an empty array when disabled (guaranteeing zero diff in disabled mode).
 */
export function getDataModelingInstructionLines(
  options: DataModelingConfigOptions = {}
): readonly string[] {
  if (!isDataModelingEnabled(options)) {
    return [];
  }
  return DATA_MODELING_INSTRUCTION_LINES;
}

/**
 * Appends the static instruction fragment to an existing markdown/text instructions string
 * ONLY when `modules.data_modeling.enabled === true`.
 */
export function appendDataModelingInstructionsIfEnabled(
  baseText: string,
  options: DataModelingConfigOptions = {}
): string {
  const lines = getDataModelingInstructionLines(options);
  if (lines.length === 0) return baseText;
  return `${baseText.trimEnd()}\n${lines.join("\n")}`;
}
