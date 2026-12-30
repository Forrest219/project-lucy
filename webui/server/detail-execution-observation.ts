import type { PublishAuthorityProof } from "./publish-authority.js";
import type { DetailGrainView } from "./proxy/detail-grain.js";

/** Bounded, in-process projection of the restricted raw-detail audit. No SQL,
 * connection values, user data, or row counts. Never used for authorization. */
export type DetailExecutionSummary = { verifiedSources: number; configRejectedSources: number };
type Observation = { sequence: number; scope: string; status: "verified" | "config_rejected" | "unknown" };
const observations = new Map<string, Observation>();
const MAX_SOURCES = 512;
let executionEpoch = 0;
let sequence = 0;

export function currentDetailExecutionEpoch(): number {
  return executionEpoch;
}

export function clearDetailExecutionObservations(): void {
  ++executionEpoch;
  observations.clear();
}

function scopeKey(proof: PublishAuthorityProof, digest: string): string | undefined {
  if (!digest || !proof.instanceId || !proof.servingGenerationId || !Number.isSafeInteger(proof.generation)) return;
  return JSON.stringify([proof.instanceId, proof.servingGenerationId, proof.generation, digest]);
}

/** Pin the request's generation before any async work. A late audit from a
 * previous reload or older request cannot restore stale evidence. */
export function beginDetailExecutionObservation(view: DetailGrainView) {
  const epoch = executionEpoch;
  const order = ++sequence;
  const { connectionId, sourceName } = view.executionSource;
  const key = JSON.stringify([view.proof.instanceId, connectionId, sourceName]);
  let scope: string | undefined;
  return {
    onConfigDigest(digest: string) {
      scope = scopeKey(view.proof, digest);
    },
    onAudit(detail: unknown, delivered: boolean) {
      if (epoch !== executionEpoch || !scope || (observations.get(key)?.sequence ?? 0) >= order) return;
      if (!detail || typeof detail !== "object") return;
      const event = detail as { stage?: unknown; cause?: unknown; outcome?: unknown; dispatch?: { directRead?: unknown } };
      const verified = delivered && event.stage === "read" && event.outcome === "ok" && event.dispatch?.directRead === "sent";
      const rejected = event.stage === "config"
        && (event.cause === "unsupported_option" || event.cause === "config_drift" || event.cause === "file_ref_missing");
      observations.delete(key);
      observations.set(key, { sequence: order, scope, status: verified ? "verified" : rejected ? "config_rejected" : "unknown" });
      if (observations.size > MAX_SOURCES) observations.delete(observations.keys().next().value!);
    }
  };
}

/** Bind the health cache to scalar evidence only, never retain a manifest. */
export function detailExecutionSummaryReader(proof: PublishAuthorityProof, digest: string) {
  const scope = scopeKey(proof, digest);
  const epoch = executionEpoch;
  return (): DetailExecutionSummary => {
    const result = { verifiedSources: 0, configRejectedSources: 0 };
    if (!scope || epoch !== executionEpoch) return result;
    for (const observation of observations.values()) {
      if (observation.scope !== scope) continue;
      if (observation.status === "verified") result.verifiedSources++;
      if (observation.status === "config_rejected") result.configRejectedSources++;
    }
    return result;
  };
}
