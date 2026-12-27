import { expect, it } from "vitest";
import type { SemanticAssetReleaseRecord } from "../../semantic-assets.js";
import { publishInput, releaseOutcome } from "../ops-semantic-plan-adapter.js";

const preview = {
  targets: [{ connection_id: "test", schema: "main", table: "orders" }],
  validation_id: "val_1"
};
const commit = {
  ...preview, dry_run: false, plan_id: "val_1", confirm_digest: "a".repeat(64),
  authorization_digest: "b".repeat(64), idempotency_key: "original"
};
const retry = { release_id: "rel_1", failed_attempt_id: "att_1" };

it("requires an explicit failed-attempt confirmation on top of the complete original request", () => {
  expect(publishInput.parse(commit)).not.toHaveProperty("retry_index");
  expect(publishInput.parse({ ...commit, retry_index: retry })).toHaveProperty("retry_index", retry);
  expect(publishInput.safeParse({ ...preview, retry_index: retry }).success).toBe(false);
  for (const retry_index of [true, {}, { ...retry, actor: "owner" }, { ...retry, failed_attempt_id: "" }])
    expect(publishInput.safeParse({ ...commit, retry_index }).success).toBe(false);
  for (const key of Object.keys(commit))
    expect(publishInput.safeParse({ ...commit, [key]: undefined, retry_index: retry }).success).toBe(false);
});

it("preserves the attempt handle but never invites a blocked release to retry", () => {
  const record = { id: "rel_1", attemptId: "att_1", status: "reindex_failed",
    activationStatus: "unconfirmed", recoveryRequired: false } as SemanticAssetReleaseRecord;
  expect(releaseOutcome(record)).toMatchObject({
    kind: "pending_activation", ok: null, release: { id: "rel_1", attemptId: "att_1" },
    detail: expect.stringContaining("retry_index")
  });
  expect(releaseOutcome({ ...record, recoveryRequired: true })).toMatchObject({
    kind: "recovery_required", ok: null, detail: expect.not.stringContaining("retry_index")
  });
});
