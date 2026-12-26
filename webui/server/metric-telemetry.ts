import { OPS_EVIDENCE_CONNECTION_ID } from "./ops-evidence/contract.js";

/**
 * REQ-0253 — internal telemetry connections are never business metric binding
 * candidates. `lucy-ops` is the canonical ops-evidence connection; the legacy
 * `platform-telemetry` name is excluded under the same contract.
 */
const TELEMETRY_CONNECTION_IDS: ReadonlySet<string> = new Set([
  OPS_EVIDENCE_CONNECTION_ID,
  "platform-telemetry"
]);

export function isTelemetryConnectionId(connectionId: string): boolean {
  return TELEMETRY_CONNECTION_IDS.has(connectionId.trim().toLowerCase());
}
