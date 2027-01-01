/**
 * REQ-0375 v0.5 — ops-batch 提交期实时制品复验、已认领恢复优先、
 * 预览取消与审计映射透传。
 */

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  revision: "20261229.8",
  rulesDigest: "rules-digest-v1",
  artifactAvailable: true,
  customOutcome: null as any,
  directInputs: [] as any[],
  authorCalls: [] as Array<{ input: any; signal?: AbortSignal }>,
  runAuthorImpl: null as null | ((input: any, signal?: AbortSignal) => Promise<any>)
}));

vi.mock("../authoring-engine.js", () => ({
  executeAuthoring: vi.fn(() => {
    throw new Error("executeAuthoring must not be called directly by ops-batch");
  }),
  authorRevision: () => hoisted.revision,
  rulesDigest: () => hoisted.rulesDigest
}));

vi.mock("../authoring-pool.js", () => ({
  runAuthor: async (input: any, signal?: AbortSignal) => {
    hoisted.authorCalls.push({ input, signal });
    if (hoisted.runAuthorImpl) return hoisted.runAuthorImpl(input, signal);
    return readyResult(input);
  }
}));

vi.mock("../authoring-artifact.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../authoring-artifact.js")>();
  return {
    ...actual,
    assertAuthorManifest: vi.fn(async () => {
      if (!hoisted.artifactAvailable) throw new Error("ops_authoring_unavailable");
    })
  };
});

vi.mock("../authoring-preview.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../authoring-preview.js")>();
  return {
    ...actual,
    runDirectAuthoringPreview: vi.fn(async (input: any) => {
      hoisted.directInputs.push(input);
      if (hoisted.customOutcome) return hoisted.customOutcome;
      return actual.runDirectAuthoringPreview(input);
    })
  };
});

import { getOpsToolSpec } from "../control-plane";
import {
  runOpsCommit,
  runOpsPreview,
  type OpsGroupContext,
  type OpsGroupVerifyResult,
  type OpsPlan,
  type OpsPlanBuildContext,
  type OpsPlanDraft,
  type OpsPlanTarget,
  type OpsRollbackResult,
  type OpsToolAdapter
} from "../ops-batch";
import { claimAttemptTransaction } from "../ops-audit";
import {
  getOpsDatabase,
  loadOperationRow,
  loadPlanRow,
  loadTargetRow,
  operationKey,
  targetKey,
  upsertOperationRow
} from "../ops-idempotency";
import type { OpsGrant } from "../ops-grants";

const TOOL = "gov_schema_manifest_apply";
const TARGET_ID = "conn_a:s1:new_orders";
const MANIFEST_YAML = "name: new_orders\ngrain:\n  - id\n";
const GRANTS: OpsGrant[] = [
  { tools: [TOOL], asset_kinds: ["semantic"], connections: ["conn_a"] }
];

function manifestTarget(): OpsPlanTarget {
  return {
    id: TARGET_ID,
    groupId: `g:${TARGET_ID}`,
    connectionId: "conn_a",
    payload: {
      connectionId: "conn_a",
      schemaName: "s1",
      table: "new_orders",
      yaml: MANIFEST_YAML
    },
    before: { before_image_digest: "before-digest" },
    after: {
      schema_name: "s1",
      rel_path: "semantic-layer/conn_a/_schema/s1.yaml",
      table: "new_orders",
      diff: "",
      proposed_yaml: MANIFEST_YAML,
      warnings: []
    },
    blockers: [],
    writeSet: ["semantic-layer/conn_a/_schema/s1.yaml"],
    audit: {
      changeType: "semantic_table_append",
      assetKind: "semantic",
      targetId: TARGET_ID,
      filePath: "semantic-layer/conn_a/_schema/s1.yaml"
    }
  };
}

class FakeAdapter implements OpsToolAdapter {
  readonly toolName = TOOL;
  executedGroups: string[] = [];
  rolledBackGroups: string[] = [];
  verifyCalls: string[] = [];
  verifyVerdict: "succeeded" | "failed" | "unknown" = "succeeded";
  failExecute = false;
  planTargets: OpsPlanTarget[] = [manifestTarget()];

  operationAudit() {
    return {
      filePath: "semantic-layer",
      changeType: "semantic_table_append",
      assetKind: "semantic" as const
    };
  }

  parseTargets(request: Record<string, unknown>): unknown[] {
    return Array.isArray(request.targets) ? request.targets : [];
  }

  targetId(target: unknown): string {
    return (target as { id: string }).id;
  }

  connectionId(target: unknown): string {
    return (target as { connectionId: string }).connectionId;
  }

  async buildPlan(_ctx: OpsPlanBuildContext): Promise<OpsPlanDraft> {
    return {
      perTarget: this.planTargets,
      groups: this.planTargets.map((target) => ({
        id: target.groupId,
        memberIds: [target.id],
        sharedFiles: [...target.writeSet]
      })),
      blockers: []
    };
  }

  async executeGroup(ctx: OpsGroupContext): Promise<void> {
    if (this.failExecute) throw new Error("injected execution failure");
    this.executedGroups.push(ctx.group.id);
  }

  async rollbackGroup(ctx: OpsGroupContext): Promise<OpsRollbackResult> {
    this.rolledBackGroups.push(ctx.group.id);
    return { complete: true };
  }

  async verifyGroup(ctx: OpsGroupContext): Promise<OpsGroupVerifyResult> {
    this.verifyCalls.push(ctx.group.id);
    return {
      members: ctx.members.map((member) => ({ id: member.id, state: this.verifyVerdict }))
    };
  }
}

function readyResult(input: any): any {
  return {
    status: "ready",
    candidate: input.candidate ?? input.target,
    changes: [],
    findings: [],
    next_step: { action: "preview" },
    authoring: {
      request_id: "engine-req",
      revision: hoisted.revision,
      rules_digest: hoisted.rulesDigest,
      status: "ready",
      checks_applied: 3,
      findings_total: 0,
      steps: [
        {
          step_id: "orchestrate",
          rules_digest: hoisted.rulesDigest,
          result: "passed",
          checks_applied: 1,
          findings_count: 0,
          duration_ms: 1
        },
        {
          step_id: "semantic_review",
          rules_digest: hoisted.rulesDigest,
          result: "passed",
          checks_applied: 2,
          findings_count: 0,
          duration_ms: 1
        }
      ]
    }
  };
}

let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousContentRoot: string | undefined;

beforeAll(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0375-v05-batch-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
});

afterAll(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  const database = await getOpsDatabase();
  database.exec(`
    DROP TABLE IF EXISTS authoring_runs;
    DELETE FROM ops_operations;
    DELETE FROM ops_targets;
    DELETE FROM ops_plans;
    DELETE FROM config_change_log;
  `);
  hoisted.revision = "20261229.8";
  hoisted.rulesDigest = "rules-digest-v1";
  hoisted.artifactAvailable = true;
  hoisted.customOutcome = null;
  hoisted.directInputs = [];
  hoisted.authorCalls = [];
  hoisted.runAuthorImpl = null;
});

afterEach(async () => {
  const { resetAuditDbForTests } = await import("../../admin/audit");
  resetAuditDbForTests();
});

async function runPreview(
  adapter: FakeAdapter,
  options?: Record<string, unknown>
) {
  return runOpsPreview({
    adapter,
    projectRoot,
    actor: "ops_agent",
    delegatedFrom: null,
    request: { targets: [], dry_run: true },
    grants: GRANTS,
    ...(options ?? {})
  });
}

async function runCommit(
  adapter: FakeAdapter,
  planId: string,
  confirmDigest: string,
  idempotencyKey: string
) {
  return runOpsCommit({
    adapter,
    projectRoot,
    actor: "ops_agent",
    delegatedFrom: null,
    idempotencyKey,
    planId,
    confirmDigest,
    requestTargetIds: [TARGET_ID],
    grants: GRANTS,
    tool: getOpsToolSpec(TOOL)
  });
}

function previewOk(envelope: Awaited<ReturnType<typeof runOpsPreview>>): Record<string, any> {
  expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
  if (!envelope.ok) throw new Error("preview failed");
  return envelope.data;
}

async function tableCount(table: string): Promise<number> {
  const database = await getOpsDatabase();
  try {
    const row = database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as
      | { n: number }
      | undefined;
    return row?.n ?? 0;
  } catch {
    return 0;
  }
}

// ─── 提交期实时制品权威复验 ─────────────────────────────────────────────────

describe("REQ-0375 v0.5 提交期实时制品复验与恢复优先", () => {
  it("全新 v2 提交在运行期制品故障时拒绝，且不产生认领或写入", async () => {
    const adapter = new FakeAdapter();
    const preview = previewOk(await runPreview(adapter));
    expect(preview.authoring.plan_schema_version).toBe(2);

    hoisted.artifactAvailable = false;
    adapter.executedGroups = [];
    const database = await getOpsDatabase();
    const rejected = await runCommit(adapter, preview.plan_id, preview.confirm_digest, "idem-new-fault");
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.error.code).toBe("ops_plan_authoring_mismatch");
      expect(rejected.error.detail).toMatchObject({
        next_action: "re_preview",
        reason: "authoring_artifact_unavailable"
      });
    }
    expect(adapter.executedGroups).toEqual([]);
    expect(loadOperationRow(database, operationKey("idem-new-fault", TOOL))).toBeUndefined();
    expect(await tableCount("ops_operations")).toBe(0);
  });

  it("已成交同键重放不受运行期制品故障阻断", async () => {
    const adapter = new FakeAdapter();
    const preview = previewOk(await runPreview(adapter));
    const first = await runCommit(adapter, preview.plan_id, preview.confirm_digest, "idem-replay-fault");
    expect(first.ok).toBe(true);
    expect(adapter.executedGroups).toEqual([`g:${TARGET_ID}`]);

    hoisted.artifactAvailable = false;
    const replay = await runCommit(adapter, preview.plan_id, preview.confirm_digest, "idem-replay-fault");
    expect(replay.ok).toBe(true);
    if (replay.ok) expect(replay.data.replayed).toBe(true);
    expect(adapter.executedGroups).toEqual([`g:${TARGET_ID}`]);
  });

  it("已认领未终结恢复优先于新绑定校验，即使制品故障且规则换版", async () => {
    const adapter = new FakeAdapter();
    const preview = previewOk(await runPreview(adapter));
    const database = await getOpsDatabase();
    const stored = loadPlanRow(database, preview.plan_id)!;
    const plan = stored.plan as unknown as OpsPlan;
    const target = plan.perTarget[0]!;
    const idempotencyKey = "idem-claimed-recover";

    claimAttemptTransaction(database, {
      operationKey: operationKey(idempotencyKey, TOOL),
      toolName: TOOL,
      actor: "ops_agent",
      delegatedFrom: null,
      planId: plan.planId,
      planDigest: plan.planDigest,
      attempt: 1,
      execSet: [TARGET_ID],
      groupIds: [target.groupId],
      plan: plan as unknown as Record<string, unknown>,
      operationFilePath: "semantic-layer",
      operationChangeType: "semantic_table_append",
      operationAssetKind: "semantic",
      targets: [
        {
          targetKey: targetKey(idempotencyKey, TOOL, TARGET_ID),
          targetId: TARGET_ID,
          groupId: target.groupId,
          descriptor: target.audit,
          before: target.before,
          after: target.after
        }
      ]
    });

    hoisted.artifactAvailable = false;
    hoisted.revision = "20261230.1";
    const recovered = await runCommit(adapter, preview.plan_id, preview.confirm_digest, idempotencyKey);
    expect(recovered.ok, JSON.stringify(recovered)).toBe(true);
    if (recovered.ok) {
      expect(recovered.data.mode).toBe("recovery");
      expect(recovered.data.operation_state).toBe("succeeded");
    }
    expect(adapter.executedGroups).toEqual([]);
    expect(adapter.verifyCalls).toEqual([`g:${TARGET_ID}`]);
    expect(loadTargetRow(database, targetKey(idempotencyKey, TOOL, TARGET_ID))?.status).toBe("succeeded");
  });

  it("失败后重新认领仍按当前制品重新核验 v2，不跳过新提交门禁", async () => {
    const adapter = new FakeAdapter();
    const preview = previewOk(await runPreview(adapter));
    const idempotencyKey = "idem-failed-reclaim";
    adapter.failExecute = true;
    const first = await runCommit(adapter, preview.plan_id, preview.confirm_digest, idempotencyKey);
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.data.operation_state).toBe("failed");
    expect(adapter.executedGroups).toEqual([]);
    const database = await getOpsDatabase();
    expect(loadTargetRow(database, targetKey(idempotencyKey, TOOL, TARGET_ID))?.status).toBe("failed");

    adapter.failExecute = false;
    hoisted.artifactAvailable = false;
    const rejected = await runCommit(adapter, preview.plan_id, preview.confirm_digest, idempotencyKey);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.error.code).toBe("ops_plan_authoring_mismatch");
      expect(rejected.error.detail).toMatchObject({
        next_action: "re_preview",
        reason: "authoring_artifact_unavailable"
      });
    }
    expect(adapter.executedGroups).toEqual([]);
    expect(loadTargetRow(database, targetKey(idempotencyKey, TOOL, TARGET_ID))?.status).toBe("failed");
  });

  it("尚未认领的既有 operation 仍按当前制品核验 v2", async () => {
    const adapter = new FakeAdapter();
    const preview = previewOk(await runPreview(adapter));
    const database = await getOpsDatabase();
    const stored = loadPlanRow(database, preview.plan_id)!;
    const plan = stored.plan as unknown as OpsPlan;
    const idempotencyKey = "idem-unclaimed";
    upsertOperationRow(database, {
      operationKey: operationKey(idempotencyKey, TOOL),
      toolName: TOOL,
      actor: "ops_agent",
      delegatedFrom: null,
      planId: plan.planId,
      planDigest: plan.planDigest,
      status: "pending",
      attempt: 0,
      execSet: [TARGET_ID],
      groupIds: plan.perTarget.map((target) => target.groupId),
      result: {},
      plan: plan as unknown as Record<string, unknown>
    });

    hoisted.artifactAvailable = false;
    const rejected = await runCommit(adapter, preview.plan_id, preview.confirm_digest, idempotencyKey);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.error.code).toBe("ops_plan_authoring_mismatch");
    expect(adapter.executedGroups).toEqual([]);
  });

  it("v1 旧计划不新增制品门禁，按原合同成交", async () => {
    hoisted.runAuthorImpl = async () => {
      throw Object.assign(new Error("ops_authoring_busy"), { code: "ops_authoring_busy" });
    };
    const adapter = new FakeAdapter();
    const preview = previewOk(await runPreview(adapter));
    expect(preview.authoring.plan_schema_version).toBe(1);

    hoisted.artifactAvailable = false;
    const committed = await runCommit(adapter, preview.plan_id, preview.confirm_digest, "idem-v1-fault");
    expect(committed.ok, JSON.stringify(committed)).toBe(true);
    if (committed.ok) expect(committed.data.operation_state).toBe("succeeded");
    expect(adapter.executedGroups).toEqual([`g:${TARGET_ID}`]);
  });
});

// ─── 预览选项、取消与审计映射 ───────────────────────────────────────────────

describe("REQ-0375 v0.5 预览选项转发、取消与审计透传", () => {
  it("将 signal、instance、policyGeneration 转发给直接预览并写入审计行", async () => {
    const adapter = new FakeAdapter();
    const controller = new AbortController();
    const preview = previewOk(
      await runPreview(adapter, {
        signal: controller.signal,
        instance: "inst-batch",
        policyGeneration: "gen-7"
      })
    );
    expect(preview.plan_id).toBeTruthy();
    const forwarded = hoisted.directInputs[0];
    expect(forwarded.signal).toBe(controller.signal);
    expect(forwarded.instance).toBe("inst-batch");
    expect(forwarded.policyGeneration).toBe("gen-7");

    const database = await getOpsDatabase();
    const row = database
      .prepare("SELECT instance_id, policy_generation, failure_category FROM authoring_runs LIMIT 1")
      .get() as Record<string, unknown>;
    expect(row).toMatchObject({
      instance_id: "inst-batch",
      policy_generation: "gen-7",
      failure_category: null
    });
  });

  it("外部取消后禁止保存预览计划与审计行", async () => {
    const adapter = new FakeAdapter();
    const controller = new AbortController();
    hoisted.runAuthorImpl = async () => {
      controller.abort();
      throw Object.assign(new Error("ops_authoring_timeout"), { code: "ops_authoring_timeout" });
    };
    const envelope = await runPreview(adapter, { signal: controller.signal });
    expect(envelope.ok).toBe(false);
    if (!envelope.ok) expect(envelope.error.code).toBe("ops_request_cancelled");
    expect(hoisted.directInputs[0].signal).toBe(controller.signal);
    expect(await tableCount("ops_plans")).toBe(0);
    expect(await tableCount("authoring_runs")).toBe(0);
  });

  it("已取消信号在算计划前即返回且不落任何计划", async () => {
    const adapter = new FakeAdapter();
    const controller = new AbortController();
    controller.abort();
    const envelope = await runPreview(adapter, { signal: controller.signal });
    expect(envelope.ok).toBe(false);
    if (!envelope.ok) expect(envelope.error.code).toBe("ops_request_cancelled");
    expect(hoisted.directInputs).toEqual([]);
    expect(hoisted.authorCalls).toEqual([]);
    expect(await tableCount("ops_plans")).toBe(0);
  });

  it("审计映射透传 intent、target_kind 与 failure_category", async () => {
    const adapter = new FakeAdapter();
    hoisted.customOutcome = {
      ok: false,
      reason: "ops_authoring_timeout",
      responseAuthoring: {
        request_id: "custom_req",
        revision: hoisted.revision,
        rules_digest: hoisted.rulesDigest,
        status: "unavailable",
        steps: [],
        targets: [],
        findings_total: 0,
        findings: []
      },
      auditRows: [
        {
          run_id: "custom_req:0",
          actor: "ops_agent",
          tool: TOOL,
          target_digest: "target-digest",
          candidate_digest: "candidate-digest",
          revision: hoisted.revision,
          rules_digest: hoisted.rulesDigest,
          status: "unavailable",
          elapsed_ms: 12,
          steps: [],
          instance: "inst-custom",
          policy_generation: "gen-custom",
          intent: "create",
          target_kind: "manifest",
          failure_category: "ops_authoring_timeout"
        }
      ]
    };
    previewOk(await runPreview(adapter));
    const database = await getOpsDatabase();
    const row = database
      .prepare(
        "SELECT instance_id, policy_generation, intent, target_kind, failure_category FROM authoring_runs WHERE request_id = ?"
      )
      .get("custom_req") as Record<string, unknown>;
    expect(row).toMatchObject({
      instance_id: "inst-custom",
      policy_generation: "gen-custom",
      intent: "create",
      target_kind: "manifest",
      failure_category: "ops_authoring_timeout"
    });
  });

  it("直接预览遇运行期制品故障时降级 v1，不调用作者执行池", async () => {
    const adapter = new FakeAdapter();
    hoisted.artifactAvailable = false;
    const preview = previewOk(await runPreview(adapter));
    expect(preview.authoring.plan_schema_version).toBe(1);
    expect(preview.authoring.status).toBe("unavailable");
    expect(preview.authoring.degraded).toEqual({ reason: "ops_authoring_unavailable" });
    expect(hoisted.authorCalls).toEqual([]);
    const stored = loadPlanRow(await getOpsDatabase(), preview.plan_id)!;
    expect((stored.plan as any).authoring).toBeUndefined();
  });
});
