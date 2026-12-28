/**
 * REQ-0257 SC-06 / SC-08 typed model port. Not QCF-v043 UAT.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createVerifiedCostContext,
  issueProducerCapability,
  registerModelUsageProducer,
  resetModelUsageProducersForTests,
  resetProducerCapabilitiesForTests
} from "../proxy/question-cost-contract.js";
import { writeModelUsageFinal, writeModelUsageFinalBatch } from "../proxy/model-usage-facts.js";
import type { ModelUsageFinal } from "../proxy/question-cost-contract.js";

let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousContentRoot: string | undefined;

beforeEach(async () => {
  vi.resetModules();
  resetModelUsageProducersForTests();
  resetProducerCapabilitiesForTests();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-qcf-model-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, "audit.sqlite");
});

afterEach(async () => {
  const audit = await import("../proxy/audit.js");
  audit.closeAuditDb();
  resetModelUsageProducersForTests();
  resetProducerCapabilitiesForTests();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

function producer() {
  registerModelUsageProducer({
    producerKey: "fixture-producer",
    providers: ["fixture-provider"],
    models: ["fixture-model"],
    usageSchemaKeys: ["fixture-schema-v1"]
  });
  return issueProducerCapability("fixture-producer");
}

function snapshot(ctx: { modelCallKey: string }, revision: number, extras: Partial<ModelUsageFinal> = {}): ModelUsageFinal {
  return {
    modelCallKey: ctx.modelCallKey,
    revision,
    snapshotKind: "final",
    provider: "fixture-provider",
    model: "fixture-model",
    usageSchemaKey: "fixture-schema-v1",
    observedAt: Date.now(),
    finishedAt: Date.now(),
    elapsedMs: 12,
    inputTokens: 3,
    outputTokens: 5,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    reasoningTokens: null,
    totalTokens: 8,
    missingReasons: {
      cacheReadTokens: "not_observed",
      cacheWriteTokens: "not_observed",
      reasoningTokens: "not_observed"
    },
    observability: "producer_observed",
    ...extras
  };
}

describe("REQ-0257 model usage port", () => {
  it("SC-06: rejects forged ctx, unknown keys, delta snapshots, and malformed keys", async () => {
    const capability = producer();
    const audit = await import("../proxy/audit.js");
    const db = await audit.getAuditDatabase();
    const ctx = createVerifiedCostContext({
      instanceKey: "inst-a",
      principalKey: "agent-a",
      scopeKey: "scope-a",
      producerKey: "fixture-producer",
      producerCapability: capability
    });
    expect((await writeModelUsageFinal({ ...ctx }, snapshot(ctx, 0), db)).status).toBe("invalid");
    expect((await writeModelUsageFinal(ctx, snapshot(ctx, 0, { snapshotKind: "delta" }), db)).reason).toBe("invalid_snapshot_kind");
    expect((await writeModelUsageFinal(ctx, { ...snapshot(ctx, 0), extra: 1 } as ModelUsageFinal, db)).reason).toBe("unknown_key");
    expect((await writeModelUsageFinal(ctx, snapshot(ctx, 0, { inputTokens: -1 }), db)).status).toBe("invalid");
    const tampered = { ...ctx, captureAnchorMs: ctx.captureAnchorMs + 1 };
    expect((await writeModelUsageFinal(tampered, snapshot(ctx, 0), db)).status).toBe("invalid");
  });

  it("SC-06: insert, replay, conflict, stale, higher revision replace, immutable identity", async () => {
    const capability = producer();
    const audit = await import("../proxy/audit.js");
    const db = await audit.getAuditDatabase();
    const now = Date.now();
    const ctx = createVerifiedCostContext({
      instanceKey: "inst-a",
      principalKey: "agent-a",
      scopeKey: "scope-a",
      producerKey: "fixture-producer",
      producerCapability: capability,
      nowMs: now
    });
    const first = snapshot(ctx, 1, { observedAt: now, finishedAt: now });
    expect((await writeModelUsageFinal(ctx, first, db, now)).status).toBe("inserted");
    expect((await writeModelUsageFinal(ctx, first, db, now)).status).toBe("replayed");
    expect((await writeModelUsageFinal(ctx, { ...first, inputTokens: 4 }, db, now)).status).toBe("conflict");
    expect((await writeModelUsageFinal(ctx, snapshot(ctx, 0, { observedAt: now, finishedAt: now }), db, now)).status).toBe("stale");
    expect((await writeModelUsageFinal(ctx, snapshot(ctx, 2, { observedAt: now, finishedAt: now, inputTokens: 9 }), db, now)).status).toBe("updated");
    const row = db.prepare(`SELECT revision, input_tokens FROM model_usage_facts`).get() as { revision: number; input_tokens: number };
    expect(row.revision).toBe(2);
    expect(row.input_tokens).toBe(9);
    expect((await writeModelUsageFinal(ctx, snapshot(ctx, 3, { observedAt: now, finishedAt: now, model: "other-model" }), db, now)).status).toBe("invalid");
  });

  it("SC-06/08: live inquiry can confirm before access_log; candidate/op-only stay unassigned; later parent does not upgrade", async () => {
    const capability = producer();
    const audit = await import("../proxy/audit.js");
    const db = await audit.getAuditDatabase();
    const now = Date.now();
    db.prepare(
      `INSERT INTO conversation_turns (turn_id, session_id, user_id, token_hash_prefix, question_source, created_at)
       VALUES ('turn-live', 'sess-1', 'agent-a', 'tok-a', 'reported', ?)`
    ).run(new Date(now).toISOString());
    const confirmed = createVerifiedCostContext({
      instanceKey: "inst-a",
      principalKey: "agent-a",
      scopeKey: "scope-a",
      producerKey: "fixture-producer",
      producerCapability: capability,
      inquiryKey: "turn-live",
      association: "confirmed",
      sessionId: "sess-1",
      tokenHashPrefix: "tok-a",
      nowMs: now
    });
    expect((await writeModelUsageFinal(confirmed, snapshot(confirmed, 1, { observedAt: now, finishedAt: now }), db, now)).status).toBe("inserted");
    expect((db.prepare(`SELECT association, inquiry_key FROM model_usage_facts WHERE model_call_key = ?`).get(confirmed.modelCallKey) as { association: string; inquiry_key: string }).association).toBe("confirmed");

    const candidate = createVerifiedCostContext({
      instanceKey: "inst-a",
      principalKey: "agent-a",
      scopeKey: "scope-a",
      producerKey: "fixture-producer",
      producerCapability: capability,
      inquiryKey: "turn-live",
      association: "candidate",
      operationId: "op-1",
      nowMs: now
    });
    expect((await writeModelUsageFinal(candidate, snapshot(candidate, 1, { observedAt: now, finishedAt: now }), db, now)).status).toBe("inserted");
    const cand = db.prepare(`SELECT association, inquiry_key FROM model_usage_facts WHERE model_call_key = ?`).get(candidate.modelCallKey) as {
      association: string;
      inquiry_key: string | null;
    };
    expect(cand.association).toBe("unassigned");
    expect(cand.inquiry_key).toBeNull();
    expect((await writeModelUsageFinal(candidate, snapshot(candidate, 2, { observedAt: now, finishedAt: now }), db, now)).status).toBe("updated");
    const frozen = db.prepare(`SELECT association, inquiry_key FROM model_usage_facts WHERE model_call_key = ?`).get(candidate.modelCallKey) as {
      association: string;
      inquiry_key: string | null;
    };
    expect(frozen.association).toBe("unassigned");
    expect(frozen.inquiry_key).toBeNull();
  });

  it("SC-08: expired anchor cannot resurrect after purge; deleted confirmed parent returns expired_parent", async () => {
    const capability = producer();
    const audit = await import("../proxy/audit.js");
    const { runAuditRetention } = await import("../proxy/audit-retention.js");
    const db = await audit.getAuditDatabase();
    const now = Date.now();
    const oldAnchor = now - 366 * 24 * 60 * 60 * 1000;
    const expiredCtx = createVerifiedCostContext({
      instanceKey: "inst-a",
      principalKey: "agent-a",
      scopeKey: "scope-a",
      producerKey: "fixture-producer",
      producerCapability: capability,
      nowMs: oldAnchor
    });
    expect((await writeModelUsageFinal(expiredCtx, snapshot(expiredCtx, 1, { observedAt: oldAnchor, finishedAt: oldAnchor }), db, now)).status).toBe("expired");

    db.prepare(
      `INSERT INTO conversation_turns (turn_id, session_id, user_id, token_hash_prefix, question_source, created_at)
       VALUES ('turn-old', 'sess-1', 'agent-a', 'tok-a', 'reported', ?)`
    ).run(new Date(now - 400 * 24 * 60 * 60 * 1000).toISOString());
    const liveCtx = createVerifiedCostContext({
      instanceKey: "inst-a",
      principalKey: "agent-a",
      scopeKey: "scope-a",
      producerKey: "fixture-producer",
      producerCapability: capability,
      inquiryKey: "turn-old",
      association: "confirmed",
      sessionId: "sess-1",
      tokenHashPrefix: "tok-a",
      nowMs: now
    });
    // Force confirmed row even if inquiry window is stale by inserting then deleting parent.
    db.prepare(
      `INSERT INTO model_usage_facts (
         producer_key, scope_key, model_call_key, revision, schema_version, content_sha256,
         instance_key, principal_key, project_key, operation_id, inquiry_key, association,
         provider, model, usage_schema_key, observability, observed_at, finished_at, retention_anchor,
         elapsed_ms, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens,
         total_tokens, missing_reasons_json
       ) VALUES (?, ?, ?, 1, 1, 'hash', 'inst-a', 'agent-a', NULL, NULL, 'turn-old', 'confirmed',
         'fixture-provider', 'fixture-model', 'fixture-schema-v1', 'producer_observed', ?, ?, ?,
         1, 1, 1, NULL, NULL, NULL, 2, '{}')`
    ).run(liveCtx.producerKey, liveCtx.scopeKey, liveCtx.modelCallKey, now, now, liveCtx.captureAnchorMs);
    db.prepare(`DELETE FROM conversation_turns WHERE turn_id = 'turn-old'`).run();
    expect((await writeModelUsageFinal(liveCtx, snapshot(liveCtx, 2, { observedAt: now, finishedAt: now }), db, now)).status).toBe("expired_parent");

    const fresh = createVerifiedCostContext({
      instanceKey: "inst-a",
      principalKey: "agent-a",
      scopeKey: "scope-a",
      producerKey: "fixture-producer",
      producerCapability: capability,
      nowMs: now - 10
    });
    expect((await writeModelUsageFinal(fresh, snapshot(fresh, 1, { observedAt: now, finishedAt: now }), db, now)).status).toBe("inserted");
    await runAuditRetention({ database: db, now: new Date(now + 366 * 24 * 60 * 60 * 1000), journeyStateDir: path.join(projectRoot, "journeys") });
    expect(db.prepare(`SELECT COUNT(*) AS c FROM model_usage_facts WHERE model_call_key = ?`).get(fresh.modelCallKey) as { c: number }).toEqual({ c: 0 });
    expect((await writeModelUsageFinal(fresh, snapshot(fresh, 2, { observedAt: now, finishedAt: now }), db, now + 366 * 24 * 60 * 60 * 1000)).status).toBe("expired");
  });

  it("batch over 32 is invalid and missing producer leaves table empty", async () => {
    const capability = producer();
    const audit = await import("../proxy/audit.js");
    const db = await audit.getAuditDatabase();
    const ctx = createVerifiedCostContext({
      instanceKey: "inst-a",
      principalKey: "agent-a",
      scopeKey: "scope-a",
      producerKey: "fixture-producer",
      producerCapability: capability
    });
    const batch = await writeModelUsageFinalBatch(
      Array.from({ length: 33 }, () => ({ ctx, input: snapshot(ctx, 1) })),
      db
    );
    expect(Array.isArray(batch)).toBe(false);
    expect((batch as { status: string }).status).toBe("invalid");
    resetModelUsageProducersForTests();
    expect(db.prepare(`SELECT COUNT(*) AS c FROM model_usage_facts`).get() as { c: number }).toEqual({ c: 0 });
  });
});
