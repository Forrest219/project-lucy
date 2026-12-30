import { beforeEach, describe, expect, it } from "vitest";
import { beginDetailExecutionObservation, clearDetailExecutionObservations, detailExecutionSummaryReader } from "../detail-execution-observation";
import type { DetailGrainView } from "../proxy/detail-grain";

const view = {
  proof: { instanceId: "lab", servingGenerationId: "gen-test", generation: 2 },
  executionSource: { connectionId: "mysql", sourceName: "sample" }
} as DetailGrainView;
const success = { stage: "read", outcome: "ok", dispatch: { directRead: "sent" } };
const rejected = { stage: "config", cause: "unsupported_option" };
const empty = { verifiedSources: 0, configRejectedSources: 0 };

describe("URD-13 scoped detail audit observation", () => {
  beforeEach(clearDetailExecutionObservations);

  it("never infers a success from a missing digest, an undelivered response or a non-dispatch", () => {
    const read = detailExecutionSummaryReader(view.proof, "a");
    beginDetailExecutionObservation(view).onAudit(success, true);
    expect(read()).toEqual(empty);
    for (const delivered of [false, true]) {
      const attempt = beginDetailExecutionObservation(view);
      attempt.onConfigDigest("a");
      attempt.onAudit(delivered ? { ...success, dispatch: { directRead: "not_sent" } } : success, delivered);
      expect(read()).toEqual(empty);
    }
  });

  it("matches instance, publication, configuration and live execution epoch and ignores late evidence", () => {
    const read = detailExecutionSummaryReader(view.proof, "a");
    const stale = beginDetailExecutionObservation(view);
    stale.onConfigDigest("a");
    const current = beginDetailExecutionObservation(view);
    current.onConfigDigest("a");
    current.onAudit(rejected, false);
    stale.onAudit(success, true);
    expect(read()).toEqual({ verifiedSources: 0, configRejectedSources: 1 });
    for (const patch of [{ generation: 3 }, { instanceId: "other" }, { servingGenerationId: "gen-other" }]) {
      expect(detailExecutionSummaryReader({ ...view.proof, ...patch }, "a")()).toEqual(empty);
    }
    expect(detailExecutionSummaryReader(view.proof, "b")()).toEqual(empty);
    const pending = beginDetailExecutionObservation(view);
    pending.onConfigDigest("a");
    clearDetailExecutionObservations();
    pending.onAudit(success, true);
    expect(read()).toEqual(empty);
    expect(detailExecutionSummaryReader(view.proof, "a")()).toEqual(empty);
  });
});
