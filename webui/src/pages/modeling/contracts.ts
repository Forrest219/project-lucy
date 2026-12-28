import { z } from "zod";

export const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$/);
const time = z.iso.datetime();
const text = z.string().min(1).max(512);
const state = z.enum(["queued", "running", "succeeded", "failed", "cancelled", "skipped", "unknown"]);
const actions = z.array(z.string());
const version = { revision_id: id.nullable(), git_sha: id.nullable() };
const timing = { started_at: time.nullable(), finished_at: time.nullable(), state };
const runSchema = z.object({
  product_id: id, run_id: id, ...version, actions, ...timing, source_kind: id,
  environment: z.enum(["sandbox", "production", "unknown"]), trigger: z.enum(["manual", "scheduled", "handoff", "unknown"]),
  queued_at: time.nullable(), duration_ms: z.int().nonnegative().nullable(), failed_task_id: id.nullable(), trace_id: id.nullable()
});
export type Run = z.infer<typeof runSchema>;
const taskSchema = z.object({
  task_id: id, label: text, state,
  attempts: z.array(z.object({
    attempt: z.int().positive(), ...timing, reason_code: id.nullable(),
    log_availability: z.enum(["available", "unavailable", "expired", "restricted", "unknown"])
  }))
});
export type Task = z.infer<typeof taskSchema>;
export const detailSchema = runSchema.extend({
  tasks: z.array(taskSchema), link_state: z.enum(["verified", "missing_link", "conflict", "restricted"]),
  events: z.array(z.object({
    event_id: id, occurred_at: time, source_kind: id, kind: id, trace_id: id.nullable(),
    refs: z.object({ product_id: id, handoff_id: id.optional(), job_id: id.optional(), run_id: id.optional(),
      revision_id: id.optional(), git_sha: id.optional(), activation_id: z.int().positive().optional(),
      publish_id: id.optional(), batch_id: id.optional() })
  }))
});
export type Detail = z.infer<typeof detailSchema>;
export const logSchema = z.object({
  product_id: id, run_id: id, task_id: id, attempt: z.int().positive(), truncated: z.boolean(),
  entries: z.array(z.object({ position: id, timestamp: time, level: z.enum(["INFO", "WARN", "ERROR"]), code: id,
    message: z.string().min(1).max(2048) })).max(200)
});

const gate = z.enum(["PASS", "FAIL", "BLOCKED", "UNKNOWN"]);
const freshness = z.enum(["fresh", "stale_warn", "stale_error", "unknown"]);
export const productSchema = z.object({
  product_id: id, name: text, team: text.nullable(), definition: text.nullable(), card_status: id.nullable(), stage: id,
  active_revision_id: id.nullable(), candidate_revision_ids: z.array(id), actions,
  last_prod_run: runSchema.nullable(), last_successful_prod_run: runSchema.nullable(),
  schedule_paused: z.boolean().nullable(), schedule_label: text.nullable(), next_scheduled_at: time.nullable(),
  freshness: z.object({ scope: z.enum(["source_sync", "product", "unknown"]), source_ref: id.nullable(),
    data_as_of: time.nullable(), freshness_state: freshness, threshold_minutes: z.int().nonnegative().nullable() }),
  gate_summary: z.object({ revision_id: id.nullable(), run_id: id.nullable(), result: gate, checked_at: time.nullable(),
    checks: z.array(z.object({ name: text, result: gate, reason_code: id.nullable() })) }).nullable(),
  outputs: z.array(z.object({ output_id: id, label: text, ...version })),
  lineage: z.array(z.object({ source_ref: id, label: text, output_id: id })),
  publication: z.object({ state: z.enum(["published", "staged", "rejected", "unknown"]), batch_id: id.nullable(),
    submitted_by: text.nullish(), approved_by: text.nullish(), reloaded: z.boolean().nullish(),
    approval_audit_pending: z.boolean().optional()
  }).nullish()
}).refine(p => [p.last_prod_run, p.last_successful_prod_run].every(r =>
  !r || (r.product_id === p.product_id && r.environment === "production"))
  && (!p.last_successful_prod_run || p.last_successful_prod_run.state === "succeeded"));
export type Product = z.infer<typeof productSchema>;

function list<T extends z.ZodType, K extends typeof state | typeof freshness>(item: T, keys: K) {
  return z.object({
    items: z.array(item).max(50), snapshot_id: id,
    summary: z.discriminatedUnion("complete", [
      z.object({ complete: z.literal(true), total: z.int().nonnegative(), counts: z.record(keys, z.int().nonnegative()) }),
      z.object({ complete: z.literal(false), total: z.null(), counts: z.null() })
    ])
  });
}
export const productsSchema = list(productSchema, freshness).extend({
  publication_counts: z.object({ staged: z.int().nonnegative(), published: z.int().nonnegative() }).nullish()
});
export const runsSchema = list(runSchema, state);
