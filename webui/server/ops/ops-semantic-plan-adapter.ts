/** L25-16 W-B. A validation id identifies an existing maintenance package.
 * Requested refs never limit the files activated by a whole-project index. */
import { z } from "zod";
import { computePolicyDigest as digest, stableJson } from "../config-digest.js";
import type { BatchConsumptionReceipt } from "../semantic-batch-handoff.js";
import type { SemanticAssetReleaseRecord } from "../semantic-assets.js";
import { getOpsToolSpec } from "./control-plane.js";
import { Outcome } from "./ops-outcome.js";

export const publishTool = "lucy_ops_semantic_publish";
export const publishSpec = getOpsToolSpec(publishTool)!;
const id = z.string().min(1).max(256).regex(/^[^\x00-\x1f\x7f]+$/);
const hex = z.string().regex(/^[a-f0-9]{64}$/);
const ref = z.object({ connection_id: id, schema: id, table: id }).strict();
const common = z.object({
  validation_id: id,
  targets: z.array(ref).min(1).max(200)
});
export const publishInput = z.union([
  common.extend({ dry_run: z.literal(true).optional() }).strict(),
  common.extend({
    dry_run: z.literal(false), plan_id: id, confirm_digest: hex, plan_digest: hex.optional(),
    authorization_digest: hex, idempotency_key: id,
    retry_index: z.object({ release_id: id, failed_attempt_id: id }).strict().optional()
  }).strict()
]);
export const semanticPublishDescriptor = {
  name: publishTool, description: publishSpec.description,
  inputSchema: {
    type: "object", additionalProperties: false, required: ["validation_id", "targets"],
    properties: {
      validation_id: { type: "string", description: "已交接维护包的暂存标识，不能使用任务号或报告号。" },
      targets: { type: "array", minItems: 1, maxItems: 200, description: "声明的批内表，预演和确认保持一致。提交始终包含全部生效对象。",
        items: { type: "object", additionalProperties: false, required: ["connection_id", "schema", "table"],
          properties: { connection_id: { type: "string" }, schema: { type: "string" }, table: { type: "string" } } } },
      dry_run: { type: "boolean", default: true, description: "默认预演。提交时设为 false，带回计划标识、两项摘要和幂等键。" },
      plan_id: { type: "string" }, confirm_digest: { type: "string", description: "预演返回的完整计划摘要。" },
      plan_digest: { type: "string", description: "若提供必须与 confirm_digest 相同。" },
      authorization_digest: { type: "string", description: "预演返回的本次消费授权摘要。" },
      retry_index: { type: "object", additionalProperties: false, required: ["release_id", "failed_attempt_id"],
        description: "仅在 reindex_failed 且核对原批完整范围后显式重试索引，保留原提交参数和原键。普通复核请省略。",
        properties: { release_id: { type: "string" }, failed_attempt_id: { type: "string" } } },
      idempotency_key: { type: "string", maxLength: 256, description: "提交和复核始终使用原键。" }
    }
  }
};

type RequestedRef = z.infer<typeof ref>;
export function buildPublishPlan(receipt: BatchConsumptionReceipt, requested: RequestedRef[]) {
  const available = new Set(receipt.refs.map(({connectionId, schema, table}) =>
    stableJson({ connection_id: connectionId, schema, table })));
  const refs = requested.map(stableJson).sort();
  if (!refs.every(key => available.has(key)) || new Set(refs).size !== refs.length) return null;
  const group = receipt.batchId;
  const targets = receipt.effectiveTargets;
  return {
    receipt, refs,
    authorizationDigest: digest({ receipt, refs, tool: publishTool }),
    groups: [{ id: group, members: targets, shared_files: targets }],
    perTarget: targets.map(path => ({
      id: path, group_id: group, connection_id: path.split("/")[1],
      change: receipt.candidates.includes(path) ? "candidate" : "pending_disk_change"
    }))
  };
}
export type PublishPlan = NonNullable<ReturnType<typeof buildPublishPlan>>;

export function releaseOutcome(record: SemanticAssetReleaseRecord) {
  // Never return raw KTX diagnostics, identity hashes, receipts, diffs or user keys.
  const activation = record.terminalAuditPending ? "unconfirmed" : record.activationStatus ?? "unknown";
  const execution = record.semanticExecutionStatus ?? "unknown";
  const recovery = record.recoveryRequired ?? "unknown";
  const release = {
    id: record.id, attemptId: record.attemptId, status: record.terminalAuditPending && record.status === "published" ? "reindexing" : record.status,
    activationStatus: activation, semanticExecutionStatus: execution, recoveryRequired: recovery
  };
  const keep = { release, activation, execution };
  if (recovery !== false) return Outcome.recoveryRequired({ keep, detail: "请先由有权人员核验并完成整批恢复，不要重复提交。" });
  if (record.status === "promote_failed" || record.status === "blocked")
    return Outcome.failed("ops_publish_failed", { keep });
  if (record.status !== "published" || activation !== "confirmed")
    return Outcome.pendingActivation({ keep, detail: record.status === "reindex_failed"
      ? "索引失败。核对原批全部对象后，使用原提交参数和原键，附 retry_index，填入 release_id 与 failed_attempt_id。"
      : "尚未确认生效，请使用原幂等键复核，索引失败时由有权人员重试索引。" });
  return Outcome.succeeded({ ...keep, detail: execution === "confirmed"
    ? "索引和问数面均已确认，请用原问题核对业务口径。"
    : execution === "failed" ? "索引已确认，问数面装载失败。请由有权人员在原发布记录重试装载，再用原键复核。"
    : "索引已确认，问数面装载尚未核实。请保留原问题和幂等键。" });
}
