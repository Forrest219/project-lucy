/**
 * REQ-0375 B4 — 直接预览作者复核 / v2 计划绑定 / 审计与幂等提交顺序。
 *
 * 覆盖：
 * - 四个原工具（表范围、语义导入、Manifest 追加、Wiki 正文）预览派生最终目标与候选；
 * - v2 计划 `authoring` 绑定与 `authoring_runs` 同事务落盘；v1 计划摘要逐字节不变；
 * - 作者不可用 / 超时 / 忙 / 空规则 / 审计失败：保留原预览并标降级（v1）；
 * - 摘要：`candidate_digest`、`findings_digest`、`authoring_digest`、请求指纹；
 * - 提交：幂等重放判定后、再授权与认领前核验 v2 绑定与审计行；缺失/失配稳定码且
 *   不重新生成作者结果；已成交重放优先；v1 旧计划按原合同提交；
 * - 发现截断（阻断优先 ≤20，未展示发现不得 ready）与 `passed` 必须 `checks_applied>0`。
 *
 * 作者执行池与审计以测试替身注入：审计替身直接向传入的 SQLite 写
 * `authoring_runs`，以真实检验事务回滚语义；`executeAuthoring` 若被直接调用即失败。
 */

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  revision: "20261229.8",
  rulesDigest: "rules-digest-v1",
  calls: [] as Array<{ input: any; signal?: AbortSignal }>,
  runAuthorImpl: null as null | ((input: any, signal?: AbortSignal) => Promise<any>),
  failAuditWrite: false
}));

vi.mock("../authoring-engine.js", () => ({
  executeAuthoring: vi.fn(() => {
    throw new Error("executeAuthoring must not be called directly by B4");
  }),
  authorRevision: () => hoisted.revision,
  rulesDigest: () => hoisted.rulesDigest
}));

vi.mock("../authoring-pool.js", () => ({
  runAuthor: async (input: any, signal?: AbortSignal) => {
    hoisted.calls.push({ input, signal });
    if (!hoisted.runAuthorImpl) {
      throw Object.assign(new Error("ops_authoring_unavailable"), {
        code: "ops_authoring_unavailable"
      });
    }
    return hoisted.runAuthorImpl(input, signal);
  }
}));

vi.mock("../authoring-audit.js", () => ({
  writeAuthorAudit: (db: any, row: any) => {
    if (hoisted.failAuditWrite) throw new Error("injected authoring audit failure");
    db.prepare(
      `INSERT OR REPLACE INTO authoring_runs
         (run_id, plan_id, actor, tool, intent, target_kind, target_digest, candidate_digest, revision,
          rules_digest, status, elapsed_ms, steps_json, failure_category, policy_generation, instance,
          deleted_at)
       VALUES
         (@run_id, @plan_id, @actor, @tool, @intent, @target_kind, @target_digest, @candidate_digest,
          @revision, @rules_digest, @status, @elapsed_ms, @steps_json, @failure_category,
          @policy_generation, @instance, NULL)`
    ).run({
      run_id: row.run_id,
      plan_id: row.plan_id ?? null,
      actor: row.actor,
      tool: row.tool,
      intent: row.intent ?? null,
      target_kind: row.target_kind ?? null,
      target_digest: row.target_digest,
      candidate_digest: row.candidate_digest,
      revision: row.revision,
      rules_digest: row.rules_digest,
      status: row.status,
      elapsed_ms: row.elapsed_ms,
      steps_json: JSON.stringify(row.steps ?? []),
      failure_category: row.failure_category ?? null,
      policy_generation: row.policy_generation ?? null,
      instance: row.instance ?? null
    });
  },
  hasAuthorAudit: (db: any, runId: string, planId: string, candidateDigest: string) => {
    const row = db
      .prepare(
        `SELECT 1 AS ok FROM authoring_runs
         WHERE run_id = ? AND plan_id = ? AND candidate_digest = ? AND deleted_at IS NULL`
      )
      .get(runId, planId, candidateDigest);
    return Boolean(row);
  }
}));

import { getOpsToolSpec } from "../control-plane";
import {
  canonicalPlanPayload,
  computePlanDigest,
  runOpsCommit,
  runOpsPreview,
  type OpsGroupContext,
  type OpsPlan,
  type OpsPlanBuildContext,
  type OpsPlanDraft,
  type OpsPlanTarget,
  type OpsRollbackResult,
  type OpsToolAdapter
} from "../ops-batch";
import {
  candidateDigestOf,
  computeAuthoringDigest,
  requestFingerprintOf,
  runDirectAuthoringPreview,
  setDirectPreviewInternalFacts,
  verifyAuthoringPlanBinding
} from "../authoring-preview";
import { getOpsDatabase, loadPlanRow, savePlanRow } from "../ops-idempotency";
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

class FakeManifestAdapter implements OpsToolAdapter {
  readonly toolName = TOOL;
  executedGroups: string[] = [];
  rolledBackGroups: string[] = [];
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
    this.executedGroups.push(ctx.group.id);
  }

  async rollbackGroup(ctx: OpsGroupContext): Promise<OpsRollbackResult> {
    this.rolledBackGroups.push(ctx.group.id);
    return { complete: true };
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

// ─── 测试脚手架 ──────────────────────────────────────────────────────────────

let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousContentRoot: string | undefined;

beforeAll(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0375-authoring-preview-"));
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
    CREATE TABLE IF NOT EXISTS authoring_runs (
      run_id TEXT PRIMARY KEY,
      plan_id TEXT,
      actor TEXT NOT NULL,
      tool TEXT NOT NULL,
      intent TEXT,
      target_kind TEXT,
      target_digest TEXT NOT NULL,
      candidate_digest TEXT NOT NULL,
      revision TEXT NOT NULL,
      rules_digest TEXT NOT NULL,
      status TEXT NOT NULL,
      elapsed_ms INTEGER NOT NULL,
      steps_json TEXT NOT NULL,
      failure_category TEXT,
      policy_generation TEXT,
      instance TEXT,
      deleted_at TEXT
    );
    DELETE FROM ops_operations;
    DELETE FROM ops_targets;
    DELETE FROM ops_plans;
    DELETE FROM config_change_log;
    DELETE FROM authoring_runs;
  `);
  hoisted.revision = "20261229.8";
  hoisted.rulesDigest = "rules-digest-v1";
  hoisted.calls = [];
  hoisted.runAuthorImpl = async (input: any) => readyResult(input);
  hoisted.failAuditWrite = false;
});

afterEach(async () => {
  const { resetAuditDbForTests } = await import("../../admin/audit");
  resetAuditDbForTests();
});

async function auditCount(): Promise<number> {
  const database = await getOpsDatabase();
  const row = database
    .prepare("SELECT COUNT(*) AS n FROM authoring_runs")
    .get() as { n: number } | undefined;
  return row?.n ?? 0;
}

async function runPreview(
  adapter: FakeManifestAdapter,
  options?: { authoringTimeoutMs?: number }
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
  adapter: FakeManifestAdapter,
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

// ─── 直接预览：v2 绑定 / 审计 / 摘要 ─────────────────────────────────────────

describe("REQ-0375 B4 直接预览作者复核", () => {
  it("manifest 直接预览：v2 绑定 + 审计同事务落盘，原预览字段与顺序不变", async () => {
    const adapter = new FakeManifestAdapter();
    const envelope = await runPreview(adapter);
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data;

    // 原字段保持存在（作者只在 data 顶层追加 authoring）。
    expect(Object.keys(data).slice(0, 6)).toEqual([
      "mode",
      "plan_id",
      "confirm_digest",
      "expires_at",
      "per_target",
      "groups"
    ]);
    expect(data.mode).toBe("preview");
    expect(Array.isArray(data.per_target)).toBe(true);
    expect(data.blockers).toEqual([]);

    const authoring = data.authoring as Record<string, any>;
    expect(authoring.revision).toBe("20261229.8");
    expect(authoring.rules_digest).toBe("rules-digest-v1");
    expect(authoring.plan_id).toBe(data.plan_id);
    expect(authoring.plan_schema_version).toBe(2);
    expect(authoring.status).toBe("ready");
    expect(authoring.findings_total).toBe(0);
    expect(authoring.findings).toEqual([]);
    expect(authoring.degraded).toBeUndefined();
    expect(authoring.steps).toHaveLength(2);
    expect(authoring.targets).toEqual([
      {
        target_id: TARGET_ID,
        status: "ready",
        candidate_digest: candidateDigestOf(manifestTarget().payload),
        checks_applied: 3,
        findings_count: 0,
        step_ids: ["orchestrate", "semantic_review"]
      }
    ]);

    // 执行池收到派生目标与保留原字节的候选。
    expect(hoisted.calls).toHaveLength(1);
    const authorInput = hoisted.calls[0]!.input;
    expect(authorInput.intent).toBe("create");
    expect(authorInput.target).toEqual({
      kind: "manifest",
      connection_id: "conn_a",
      schema: "s1",
      table: "new_orders"
    });
    expect(authorInput.candidate).toBe(MANIFEST_YAML);
    expect(authorInput.base_version).toBe("before-digest");
    expect(authorInput.preview).toBe(true);

    // 审计行与 v2 计划同事务落盘。
    expect(await auditCount()).toBe(1);
    const database = await getOpsDatabase();
    const auditRow = database
      .prepare("SELECT * FROM authoring_runs WHERE run_id = ?")
      .get(`${authoring.request_id}:0`) as Record<string, any> | undefined;
    expect(auditRow).toBeTruthy();
    expect(auditRow!.plan_id).toBe(data.plan_id);
    expect(auditRow!.candidate_digest).toBe(candidateDigestOf(manifestTarget().payload));
    expect(auditRow!.status).toBe("ready");
    expect(auditRow!.tool).toBe(TOOL);
    expect(auditRow!.actor).toBe("ops_agent");
    expect(JSON.parse(auditRow!.steps_json)).toHaveLength(2);
    // 审计不存原始材料/候选正文。
    expect(JSON.stringify(auditRow)).not.toContain("new_orders\ngrain");

    // 持久化计划为 v2，摘要可复算且与响应一致。
    expect(typeof data.plan_id).toBe("string");
    const stored = loadPlanRow(database, String(data.plan_id))!;
    const plan = stored.plan as unknown as OpsPlan;
    expect(plan.authoring).toBeDefined();
    expect(plan.authoring!.plan_schema_version).toBe(2);
    expect(plan.authoring!.request_id).toBe(authoring.request_id);
    expect(plan.authoring!.request_fingerprint).toBe(
      requestFingerprintOf({
        toolName: TOOL,
        actor: "ops_agent",
        delegatedFrom: null,
        perTarget: manifestTargetsForFingerprint()
      })
    );
    expect(plan.authoring!.authoring_digest).toBe(computeAuthoringDigest(plan.authoring!));
    expect(computePlanDigest(plan)).toBe(data.confirm_digest);
    expect(computePlanDigest(plan)).toBe(stored.planDigest);
  });

  it("v1 计划规范化载荷不含 authoring 键（旧摘要逐字节不变）", () => {
    const target = manifestTarget();
    const plan: OpsPlan = {
      planId: "plan_v1",
      toolName: TOOL,
      actor: "ops_agent",
      delegatedFrom: null,
      perTarget: [target],
      groups: [{ id: `g:${TARGET_ID}`, memberIds: [TARGET_ID], sharedFiles: [...target.writeSet] }],
      blockers: [],
      createdAt: "2026-12-31T00:00:00.000Z",
      expiresAt: "2026-12-31T00:30:00.000Z",
      planDigest: ""
    };
    const canonical = canonicalPlanPayload(plan);
    expect(Object.prototype.hasOwnProperty.call(canonical, "authoring")).toBe(false);
    const manual = {
      toolName: plan.toolName,
      actor: plan.actor,
      delegatedFrom: plan.delegatedFrom,
      blockers: plan.blockers,
      createdAt: plan.createdAt,
      expiresAt: plan.expiresAt,
      groups: plan.groups,
      perTarget: plan.perTarget.map((item) => ({
        id: item.id,
        groupId: item.groupId,
        connectionId: item.connectionId,
        payload: item.payload,
        before: item.before,
        after: item.after,
        blockers: item.blockers,
        writeSet: item.writeSet,
        audit: {
          changeType: item.audit.changeType,
          assetKind: item.audit.assetKind,
          targetId: item.audit.targetId,
          filePath: item.audit.filePath
        }
      }))
    };
    expect(canonical).toEqual(manual);

    const withBinding: OpsPlan = {
      ...plan,
      authoring: {
        plan_schema_version: 2,
        request_id: "auth_x",
        revision: "20261229.8",
        rules_digest: "rules-digest-v1",
        request_fingerprint: "fp",
        per_target: [
          {
            id: TARGET_ID,
            candidate_digest: candidateDigestOf(target.payload),
            status: "ready",
            findings_digest: "fd"
          }
        ],
        authoring_digest: "ad"
      }
    };
    expect(computePlanDigest(withBinding)).not.toBe(computePlanDigest(plan));
    expect(canonicalPlanPayload(withBinding).authoring).toBeDefined();
  });

  it("四类原工具派生目标：表范围 / 语义导入 / Manifest / Wiki 与多目标 audit run_id 0 基序", async () => {
    const direct = async (
      toolName: string,
      perTarget: Array<Record<string, any>>,
      planId = "plan_direct"
    ) =>
      runDirectAuthoringPreview({
        projectRoot,
        actor: "ops_agent",
        delegatedFrom: null,
        toolName,
        planId,
        request: {},
        perTarget: perTarget as any
      });

    // 表范围：只编排，派生 connection/schema/tables。
    const tables = await direct("lucy_ops_connection_tables", [
      {
        id: "tables:conn_a",
        connectionId: "conn_a",
        payload: {
          connectionId: "conn_a",
          enabledTables: ["sales.orders"],
          baseline: { enabledTables: ["sales.items"] }
        },
        before: { enabledTables: ["sales.items"] },
        after: { enabledTables: ["sales.orders"] }
      }
    ]);
    expect(tables.ok).toBe(true);
    if (!tables.ok) return;
    const tableCall = hoisted.calls[hoisted.calls.length - 1]!.input;
    expect(tableCall.target).toEqual({
      kind: "table_scope",
      connection_id: "conn_a",
      schema: "sales",
      tables: ["sales.orders"]
    });
    expect(tableCall.intent).toBe("update");
    expect(tableCall.preview).toBe(true);
    expect(tableCall.candidate).toEqual({ enabled_tables: ["sales.orders"] });
    expect(tables.auditRows[0]!.run_id).toBe(`${tables.binding.request_id}:0`);

    // 语义导入：保留输入 YAML 原字节（新建 → create，无 overlay）。
    const semanticYaml = "grain:\n  - order_id\nmeasures:\n  - name: sales\n    expr: sum(paid_cents)\n";
    const semanticCreate = await direct(
      "gov_source_semantic_apply",
      [
        {
          id: "conn_a:s1:orders",
          connectionId: "conn_a",
          payload: {
            connectionId: "conn_a",
            schema: "s1",
            table: "orders",
            action: "import",
            yaml: semanticYaml
          },
          before: { files: [{ filePath: "semantic-layer/conn_a/_schema/s1.yaml", contentHash: "manifest-hash" }] }
        }
      ],
      "plan_semantic"
    );
    expect(semanticCreate.ok).toBe(true);
    const createCall = hoisted.calls[hoisted.calls.length - 1]!.input;
    expect(createCall.target).toEqual({
      kind: "semantic",
      connection_id: "conn_a",
      schema: "s1",
      table: "orders"
    });
    expect(createCall.candidate).toBe(semanticYaml);
    expect(createCall.intent).toBe("create");
    expect(createCall.base_version).toBeUndefined();

    // 仅以计划前像识别存量，不探查当前目录。
    const semanticUpdate = await direct(
      "lucy_ops_source_import",
      [
        {
          id: "conn_a:s1:orders",
          connectionId: "conn_a",
          before: { files: [{ filePath: "semantic-layer/conn_a/orders.yaml", contentHash: "existing-overlay" }] },
          payload: {
            connectionId: "conn_a",
            schema: "s1",
            table: "orders",
            action: "import",
            yaml: semanticYaml
          }
        }
      ],
      "plan_semantic_update"
    );
    expect(semanticUpdate.ok).toBe(true);
    expect(hoisted.calls[hoisted.calls.length - 1]!.input.intent).toBe("update");

    // 版本恢复：review + versionId 作为 base_version，不携带候选。
    const semanticRestore = await direct(
      "lucy_ops_source_import",
      [
        {
          id: "conn_a:s1:orders",
          connectionId: "conn_a",
          payload: {
            connectionId: "conn_a",
            schema: "s1",
            table: "orders",
            action: "restore",
            versionId: "ver-7"
          }
        }
      ],
      "plan_restore"
    );
    expect(semanticRestore.ok).toBe(true);
    const restoreCall = hoisted.calls[hoisted.calls.length - 1]!.input;
    expect(restoreCall.intent).toBe("review");
    expect(restoreCall.base_version).toBe("ver-7");
    expect(restoreCall.candidate).toBeUndefined();

    // Wiki 正文更新：规范化 key、原候选正文、expected 作为 base_version。
    const wiki = await direct(
      "gov_wiki_content_apply",
      [
        {
          id: "sales/refund.md",
          connectionId: "",
          payload: {
            key: "sales/refund.md",
            operation: "update",
            content: "退款率口径说明",
            expected: "ver-current"
          },
          before: { current_file_version: "ver-current" }
        }
      ],
      "plan_wiki"
    );
    expect(wiki.ok).toBe(true);
    const wikiCall = hoisted.calls[hoisted.calls.length - 1]!.input;
    expect(wikiCall.target).toEqual({ kind: "wiki", wiki_key: "sales/refund.md" });
    expect(wikiCall.intent).toBe("update");
    expect(wikiCall.candidate).toBe("退款率口径说明");
    expect(wikiCall.base_version).toBe("ver-current");

    // 多目标：per_target 与 targets[] 对齐，run_id 0 基 index，绑定摘要可复算。
    const multi = await direct(
      "gov_schema_manifest_apply",
      [
        {
          id: "conn_a:s1:t1",
          connectionId: "conn_a",
          payload: { connectionId: "conn_a", schemaName: "s1", table: "t1", yaml: "a: 1\n" }
        },
        {
          id: "conn_a:s1:t2",
          connectionId: "conn_a",
          payload: { connectionId: "conn_a", schemaName: "s1", table: "t2", yaml: "b: 2\n" }
        }
      ],
      "plan_multi"
    );
    expect(multi.ok).toBe(true);
    if (!multi.ok) return;
    expect(multi.auditRows.map((row) => row.run_id)).toEqual([
      `${multi.binding.request_id}:0`,
      `${multi.binding.request_id}:1`
    ]);
    expect(multi.responseAuthoring.targets).toHaveLength(2);
    expect(multi.binding.per_target.map((item) => item.id)).toEqual([
      "conn_a:s1:t1",
      "conn_a:s1:t2"
    ]);
    expect(multi.binding.authoring_digest).toBe(computeAuthoringDigest(multi.binding));
  });

  it("作者超时 / 忙 / 制品不可用：保留原预览、回落 v1 并标 degraded", async () => {
    // 超时：runAuthor 永不收敛 → 预算到期后降级，不拖垮原预览。
    hoisted.runAuthorImpl = () => new Promise(() => undefined);
    const timeoutAdapter = new FakeManifestAdapter();
    const timeoutPreview = previewOk(await runPreview(timeoutAdapter, { authoringTimeoutMs: 25 }));
    expect(timeoutPreview.authoring.status).toBe("unavailable");
    expect(timeoutPreview.authoring.degraded).toEqual({ reason: "ops_authoring_timeout" });
    expect(timeoutPreview.authoring.plan_schema_version).toBe(1);
    let stored = loadPlanRow(await getOpsDatabase(), timeoutPreview.plan_id)!;
    expect((stored.plan as any).authoring).toBeUndefined();
    expect(computePlanDigest(stored.plan as unknown as OpsPlan)).toBe(timeoutPreview.confirm_digest);

    // 执行池忙：稳定码透传。
    hoisted.runAuthorImpl = async () => {
      throw Object.assign(new Error("ops_authoring_busy"), { code: "ops_authoring_busy" });
    };
    const busyAdapter = new FakeManifestAdapter();
    const busyPreview = previewOk(await runPreview(busyAdapter));
    expect(busyPreview.authoring.degraded).toEqual({ reason: "ops_authoring_busy" });
    expect(busyPreview.authoring.plan_schema_version).toBe(1);
    stored = loadPlanRow(await getOpsDatabase(), busyPreview.plan_id)!;
    expect((stored.plan as any).authoring).toBeUndefined();

    // 规则制品不可用（authorRevision 返回 unavailable）：不调用执行池。
    hoisted.revision = "unavailable";
    const callsBefore = hoisted.calls.length;
    const unavailableAdapter = new FakeManifestAdapter();
    const unavailablePreview = previewOk(await runPreview(unavailableAdapter));
    expect(unavailablePreview.authoring.status).toBe("unavailable");
    expect(unavailablePreview.authoring.degraded).toEqual({
      reason: "ops_authoring_unavailable"
    });
    expect(hoisted.calls.length).toBe(callsBefore);
  });

  it("作者判定 needs_review：仍生成 v2 计划，原合同可提交（不新增提交期硬门禁）", async () => {
    hoisted.runAuthorImpl = async (input: any) => ({
      ...readyResult(input),
      status: "needs_review",
      findings: [
        {
          code: "UNIT_MISMATCH",
          severity: "blocking",
          rule_id: "UNIT_MISMATCH",
          field: "sales_amount.unit",
          message: "金额字段按分当元"
        }
      ],
      authoring: {
        ...readyResult(input).authoring,
        status: "needs_review",
        findings_total: 1
      }
    });
    const adapter = new FakeManifestAdapter();
    const preview = previewOk(await runPreview(adapter));
    expect(preview.authoring.status).toBe("needs_review");
    expect(preview.authoring.findings_total).toBe(1);
    expect(preview.authoring.findings[0]).toMatchObject({
      code: "UNIT_MISMATCH",
      severity: "blocking",
      rule_id: "UNIT_MISMATCH",
      field: "sales_amount.unit"
    });
    expect(preview.authoring.plan_schema_version).toBe(2);
    const stored = loadPlanRow(await getOpsDatabase(), preview.plan_id)!;
    expect((stored.plan as any).authoring.per_target[0].status).toBe("needs_review");

    const callsBefore = hoisted.calls.length;
    const committed = await runCommit(
      adapter,
      preview.plan_id,
      preview.confirm_digest,
      "idem-needs-review"
    );
    expect(committed.ok).toBe(true);
    expect(adapter.executedGroups).toEqual([`g:${TARGET_ID}`]);
    // 提交不重新生成作者结果。
    expect(hoisted.calls.length).toBe(callsBefore);
  });

  it("发现超 20 条：阻断优先展示 ≤20、findings_total 为全量且 status 不得 ready", async () => {
    const findings = Array.from({ length: 25 }, (_, index) => ({
      code: `F_${index}`,
      severity: "info",
      rule_id: `R_${String(index).padStart(2, "0")}`,
      field: `field_${index}`,
      message: `info ${index}`
    }));
    hoisted.runAuthorImpl = async (input: any) => {
      const base = readyResult(input);
      return {
        ...base,
        findings,
        authoring: { ...base.authoring, findings_total: findings.length }
      };
    };
    const adapter = new FakeManifestAdapter();
    const preview = previewOk(await runPreview(adapter));
    expect(preview.authoring.findings).toHaveLength(20);
    expect(preview.authoring.findings_total).toBe(25);
    expect(preview.authoring.status).not.toBe("ready");
    expect(preview.authoring.status).toBe("needs_review");
    // 计划仍为 v2（作者已执行且审计落盘）。
    expect(preview.authoring.plan_schema_version).toBe(2);
    expect(await auditCount()).toBeGreaterThan(0);
  });

  it("passed 步骤 checks_applied=0 或无 passed 步骤：判 unavailable 并降级 v1", async () => {
    hoisted.runAuthorImpl = async (input: any) => ({
      ...readyResult(input),
      authoring: {
        ...readyResult(input).authoring,
        steps: [
          {
            step_id: "semantic_author",
            rules_digest: hoisted.rulesDigest,
            result: "passed",
            checks_applied: 0,
            findings_count: 0,
            duration_ms: 1
          }
        ]
      }
    });
    const zeroChecks = previewOk(await runPreview(new FakeManifestAdapter()));
    expect(zeroChecks.authoring.status).toBe("unavailable");
    expect(zeroChecks.authoring.plan_schema_version).toBe(1);
    expect(zeroChecks.authoring.degraded?.reason).toBe("ops_authoring_unavailable");
    expect((loadPlanRow(await getOpsDatabase(), zeroChecks.plan_id)!.plan as any).authoring).toBeUndefined();

    hoisted.runAuthorImpl = async (input: any) => ({
      ...readyResult(input),
      authoring: { ...readyResult(input).authoring, steps: [], checks_applied: 0 }
    });
    const noSteps = previewOk(await runPreview(new FakeManifestAdapter()));
    expect(noSteps.authoring.status).toBe("unavailable");
    expect(noSteps.authoring.plan_schema_version).toBe(1);
    expect(noSteps.authoring.degraded?.reason).toBe("ops_authoring_unavailable");
  });

  it("审计写失败：回落 v1 原预览并标 ops_authoring_audit_unavailable，审计行随事务回滚", async () => {
    hoisted.failAuditWrite = true;
    const adapter = new FakeManifestAdapter();
    const preview = previewOk(await runPreview(adapter));
    expect(preview.authoring.status).toBe("unavailable");
    expect(preview.authoring.degraded).toEqual({
      reason: "ops_authoring_audit_unavailable"
    });
    expect(preview.authoring.plan_schema_version).toBe(1);
    expect(await auditCount()).toBe(0);
    const stored = loadPlanRow(await getOpsDatabase(), preview.plan_id)!;
    expect((stored.plan as any).authoring).toBeUndefined();
    expect(computePlanDigest(stored.plan as unknown as OpsPlan)).toBe(preview.confirm_digest);
    expect(preview.per_target.length).toBe(1);

    // 降级路径审计同样失败：仍保留 v1 原预览并标审计不可用。
    hoisted.runAuthorImpl = async () => {
      throw Object.assign(new Error("ops_authoring_busy"), { code: "ops_authoring_busy" });
    };
    const degraded = previewOk(await runPreview(new FakeManifestAdapter()));
    expect(degraded.authoring.status).toBe("unavailable");
    expect(degraded.authoring.degraded).toEqual({
      reason: "ops_authoring_audit_unavailable"
    });
    expect(degraded.authoring.plan_schema_version).toBe(1);
    expect(await auditCount()).toBe(0);
    expect((loadPlanRow(await getOpsDatabase(), degraded.plan_id)!.plan as any).authoring).toBeUndefined();
  });
});

// ─── REQ-0375 v0.5 P0-1 / P0-5 内部原文、restore 与审计冻结列 ─────────────────

describe("REQ-0375 v0.5 直接预览：内部原文/restore 传递与审计冻结列", () => {
  const direct = async (
    toolName: string,
    perTarget: Array<Record<string, any>>,
    overrides?: { signal?: AbortSignal; instance?: string; policyGeneration?: string }
  ) =>
    runDirectAuthoringPreview({
      projectRoot,
      actor: "ops_agent",
      delegatedFrom: null,
      toolName,
      planId: "plan_v05",
      request: {},
      perTarget: perTarget as any,
      ...(overrides ?? {})
    });

  it("语义 restore：历史字节作 candidate、当前原文作顶层 original，base_version 仅版本标识且不泄露", async () => {
    const original = {
      origin: "read",
      manifest_yaml: "tables:\n  orders:\n    table: orders\n",
      overlay_yaml: "grain:\n  - order_id\n"
    };
    const restoreCandidate = "grain:\n  - order_id\nmeasures:\n  - name: sales\n    expr: sum(paid) / 100\n";
    const target = {
      id: "conn_a:s1:orders",
      connectionId: "conn_a",
      payload: {
        connectionId: "conn_a",
        schema: "s1",
        table: "orders",
        action: "restore",
        versionId: "ver-7"
      },
      before: { files: [] }
    };
    setDirectPreviewInternalFacts(target, { original, restoreCandidate });
    const result = await direct("lucy_ops_source_import", [target]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const input = hoisted.calls[hoisted.calls.length - 1]!.input;
    expect(input.intent).toBe("review");
    expect(input.restore).toBe(true);
    expect(input.base_version).toBe("ver-7");
    expect(input.candidate).toBe(restoreCandidate);
    expect(input.original).toEqual(original);
    // 原文与历史字节绝不进入公共响应、审计行或计划绑定。
    const publicSurfaces = JSON.stringify({
      responseAuthoring: result.responseAuthoring,
      auditRows: result.auditRows,
      binding: result.binding
    });
    expect(publicSurfaces).not.toContain("order_id");
    expect(publicSurfaces).not.toContain("sum(paid)");
  });

  it("语义 import：当前原文经顶层 original 传递，base_version 仍为摘要标识", async () => {
    const original = { origin: "read", manifest_yaml: "tables:\n  orders:\n    table: orders\n" };
    const target = {
      id: "conn_a:s1:orders",
      connectionId: "conn_a",
      payload: {
        connectionId: "conn_a",
        schema: "s1",
        table: "orders",
        action: "import",
        yaml: "grain:\n  - order_id\n"
      },
      before: { files: [{ filePath: "semantic-layer/conn_a/orders.yaml", contentHash: "overlay-hash" }] }
    };
    setDirectPreviewInternalFacts(target, { original });
    const result = await direct("gov_source_semantic_apply", [target]);
    expect(result.ok).toBe(true);
    const input = hoisted.calls[hoisted.calls.length - 1]!.input;
    expect(input.intent).toBe("update");
    expect(input.base_version).toBe("overlay-hash");
    expect(input.candidate).toBe("grain:\n  - order_id\n");
    expect(input.original).toEqual(original);
    expect(input.restore).toBeUndefined();
  });

  it("Wiki restore：version_id 绑定 base_version，历史正文作 candidate、当前正文作 original", async () => {
    const original = { origin: "read", markdown: "---\nallowed_roles: []\n---\n当前正文\n" };
    const restoreCandidate = "---\nallowed_roles: []\n---\n历史正文\n";
    const target = {
      id: "finance/refund.md",
      connectionId: "",
      payload: {
        key: "finance/refund.md",
        operation: "restore",
        version_id: "ver-42",
        expected: "current-hash"
      },
      before: { current_file_version: "current-hash" }
    };
    setDirectPreviewInternalFacts(target, { original, restoreCandidate });
    const result = await direct("gov_wiki_content_apply", [target]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const input = hoisted.calls[hoisted.calls.length - 1]!.input;
    expect(input.intent).toBe("review");
    expect(input.restore).toBe(true);
    expect(input.base_version).toBe("ver-42");
    expect(input.candidate).toBe(restoreCandidate);
    expect(input.original).toEqual(original);
    const publicSurfaces = JSON.stringify({
      responseAuthoring: result.responseAuthoring,
      auditRows: result.auditRows,
      binding: result.binding
    });
    expect(publicSurfaces).not.toContain("历史正文");
    expect(publicSurfaces).not.toContain("当前正文");
  });

  it("Wiki update：当前正文作顶层 original，候选保持原字节", async () => {
    const original = { origin: "read", markdown: "旧正文\n" };
    const target = {
      id: "sales/refund.md",
      connectionId: "",
      payload: {
        key: "sales/refund.md",
        operation: "update",
        content: "退款率口径说明",
        expected: "ver-current"
      },
      before: { current_file_version: "ver-current" }
    };
    setDirectPreviewInternalFacts(target, { original });
    const result = await direct("gov_wiki_content_apply", [target]);
    expect(result.ok).toBe(true);
    const input = hoisted.calls[hoisted.calls.length - 1]!.input;
    expect(input.intent).toBe("update");
    expect(input.base_version).toBe("ver-current");
    expect(input.candidate).toBe("退款率口径说明");
    expect(input.original).toEqual(original);
    expect(input.restore).toBeUndefined();
  });

  it("预览审计行补齐 intent / target_kind / failure_category（成功为空）及实例与策略代次", async () => {
    const okTarget = {
      id: "conn_a:s1:orders",
      connectionId: "conn_a",
      payload: {
        connectionId: "conn_a",
        schema: "s1",
        table: "orders",
        action: "restore",
        versionId: "ver-7"
      },
      before: { files: [] }
    };
    const okResult = await direct("lucy_ops_source_import", [okTarget], {
      instance: "inst_1",
      policyGeneration: "policy_1"
    });
    expect(okResult.ok).toBe(true);
    const okRow = okResult.auditRows[0]!;
    expect(okRow.intent).toBe("review");
    expect(okRow.target_kind).toBe("semantic");
    expect(okRow.instance).toBe("inst_1");
    expect(okRow.policy_generation).toBe("policy_1");
    expect(okRow.failure_category).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(okRow, "failure_category")).toBe(false);

    hoisted.runAuthorImpl = async () => {
      throw Object.assign(new Error("ops_authoring_busy"), { code: "ops_authoring_busy" });
    };
    const busyResult = await direct("lucy_ops_source_import", [okTarget], {
      instance: "inst_2",
      policyGeneration: "policy_2"
    });
    expect(busyResult.ok).toBe(false);
    if (busyResult.ok) return;
    const busyRow = busyResult.auditRows[0]!;
    expect(busyRow.intent).toBe("review");
    expect(busyRow.target_kind).toBe("semantic");
    expect(busyRow.failure_category).toBe("ops_authoring_busy");
    expect(busyRow.instance).toBe("inst_2");
    expect(busyRow.policy_generation).toBe("policy_2");
  });

  it("AbortSignal：外部取消透传至执行池，取消后不产出成功结果且审计标失败分类", async () => {
    const controller = new AbortController();
    controller.abort();
    hoisted.runAuthorImpl = async (input: any, signal?: AbortSignal) => {
      if (signal?.aborted) {
        throw Object.assign(new Error("ops_authoring_timeout"), { code: "ops_authoring_timeout" });
      }
      return readyResult(input);
    };
    const target = {
      id: "conn_a:s1:orders",
      connectionId: "conn_a",
      payload: { connectionId: "conn_a", schema: "s1", table: "orders", action: "import", yaml: "a: 1\n" },
      before: { files: [] }
    };
    const result = await direct("gov_source_semantic_apply", [target], {
      signal: controller.signal,
      instance: "inst_abort",
      policyGeneration: "policy_abort"
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("ops_authoring_timeout");
    expect(result.auditRows[0]!.failure_category).toBe("ops_authoring_timeout");
    expect(result.auditRows[0]!.instance).toBe("inst_abort");
    expect(result.auditRows[0]!.policy_generation).toBe("policy_abort");
    expect(hoisted.calls[hoisted.calls.length - 1]!.signal?.aborted).toBe(true);
  });
});

// ─── 提交期 v2 绑定核验 / 幂等顺序 ──────────────────────────────────────────

describe("REQ-0375 B4 v2 计划绑定核验与幂等提交顺序", () => {
  it("v2 计划核验通过提交成功；审计缺失 / 候选摘要失配 / 绑定摘要失配 / 换版载荷被拒且不重新生成", async () => {
    const adapter = new FakeManifestAdapter();

    // 正例：v2 计划核验通过并提交。
    const preview = previewOk(await runPreview(adapter));
    const committed = await runCommit(adapter, preview.plan_id, preview.confirm_digest, "idem-ok");
    expect(committed.ok).toBe(true);
    expect(adapter.executedGroups).toEqual([`g:${TARGET_ID}`]);

    // 审计缺失 → ops_plan_authoring_missing。
    hoisted.calls = [];
    adapter.executedGroups = [];
    const missingPreview = previewOk(await runPreview(adapter));
    const database = await getOpsDatabase();
    database.exec("DELETE FROM authoring_runs");
    const callsBefore = hoisted.calls.length;
    const missing = await runCommit(
      adapter,
      missingPreview.plan_id,
      missingPreview.confirm_digest,
      "idem-missing-audit"
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error.code).toBe("ops_plan_authoring_missing");
      expect(missing.error.detail).toMatchObject({
        next_action: "re_preview",
        reason: "authoring_audit_missing"
      });
    }
    expect(adapter.executedGroups).toEqual([]);
    expect(hoisted.calls.length).toBe(callsBefore);

    // 候选摘要失配（重算 authoring_digest 与 planDigest，使失配只落在 candidate_digest）。
    const tamperedPreview = previewOk(await runPreview(adapter));
    const storedRow = loadPlanRow(database, tamperedPreview.plan_id)!;
    const storedPlan = storedRow.plan as unknown as OpsPlan;
    const baseBinding = { ...(storedPlan.authoring as any) };
    delete baseBinding.authoring_digest;
    baseBinding.per_target = baseBinding.per_target.map((entry: any, index: number) =>
      index === 0 ? { ...entry, candidate_digest: "tampered-digest" } : entry
    );
    storedPlan.authoring = {
      ...baseBinding,
      authoring_digest: computeAuthoringDigest(baseBinding)
    };
    storedPlan.planDigest = computePlanDigest(storedPlan);
    savePlanRow(database, {
      ...storedRow,
      planDigest: storedPlan.planDigest,
      plan: storedPlan as unknown as Record<string, unknown>
    });
    const tampered = await runCommit(
      adapter,
      tamperedPreview.plan_id,
      storedPlan.planDigest,
      "idem-candidate-mismatch"
    );
    expect(tampered.ok).toBe(false);
    if (!tampered.ok) {
      expect(tampered.error.code).toBe("ops_plan_authoring_mismatch");
      expect(tampered.error.detail).toMatchObject({
        next_action: "re_preview",
        reason: "candidate_digest_mismatch"
      });
    }
    expect(adapter.executedGroups).toEqual([]);

    // 绑定摘要失配（只改 authoring_digest，重算计划摘要）。
    const digestPreview = previewOk(await runPreview(adapter));
    const digestRow = loadPlanRow(database, digestPreview.plan_id)!;
    const digestPlan = digestRow.plan as unknown as OpsPlan;
    digestPlan.authoring = {
      ...(digestPlan.authoring as any),
      authoring_digest: "bad-authoring-digest"
    };
    digestPlan.planDigest = computePlanDigest(digestPlan);
    savePlanRow(database, {
      ...digestRow,
      planDigest: digestPlan.planDigest,
      plan: digestPlan as unknown as Record<string, unknown>
    });
    const digestMismatch = await runCommit(
      adapter,
      digestPreview.plan_id,
      digestPlan.planDigest,
      "idem-digest-mismatch"
    );
    expect(digestMismatch.ok).toBe(false);
    if (!digestMismatch.ok) {
      expect(digestMismatch.error.code).toBe("ops_plan_authoring_mismatch");
      expect(digestMismatch.error.detail).toMatchObject({
        next_action: "re_preview",
        reason: "authoring_digest_mismatch"
      });
    }

    // 旧版服务语义：v2 计划载荷被改但未重算摘要 → plan_digest_mismatch（fail-closed）。
    const legacyPreview = previewOk(await runPreview(adapter));
    const legacyRow = loadPlanRow(database, legacyPreview.plan_id)!;
    const legacyPlan = legacyRow.plan as unknown as OpsPlan;
    legacyPlan.perTarget[0]!.payload = {
      ...(legacyPlan.perTarget[0]!.payload as Record<string, unknown>),
      yaml: "name: tampered\n"
    };
    savePlanRow(database, {
      ...legacyRow,
      plan: legacyPlan as unknown as Record<string, unknown>
    });
    const legacy = await runCommit(
      adapter,
      legacyPreview.plan_id,
      legacyPreview.confirm_digest,
      "idem-legacy-mismatch"
    );
    expect(legacy.ok).toBe(false);
    if (!legacy.ok) expect(legacy.error.code).toBe("ops_plan_digest_mismatch");
  });

  it("幂等重放优先：已成交 v2 计划在审计清理后重放仍返回原回执", async () => {
    const adapter = new FakeManifestAdapter();
    const preview = previewOk(await runPreview(adapter));
    const first = await runCommit(adapter, preview.plan_id, preview.confirm_digest, "idem-replay");
    expect(first.ok).toBe(true);
    expect(adapter.executedGroups).toEqual([`g:${TARGET_ID}`]);

    // 清理审计行后重放同一幂等键：不得因绑定核验改判。
    (await getOpsDatabase()).exec("DELETE FROM authoring_runs");
    const replay = await runCommit(adapter, preview.plan_id, preview.confirm_digest, "idem-replay");
    expect(replay.ok).toBe(true);
    if (replay.ok) expect(replay.data.replayed).toBe(true);
    expect(adapter.executedGroups).toEqual([`g:${TARGET_ID}`]);
  });

  it("v1 旧计划按原合同提交，不补造作者痕迹也不受审计缺失影响", async () => {
    hoisted.runAuthorImpl = async () => {
      throw Object.assign(new Error("ops_authoring_unavailable"), {
        code: "ops_authoring_unavailable"
      });
    };
    const adapter = new FakeManifestAdapter();
    const preview = previewOk(await runPreview(adapter));
    expect(preview.authoring.plan_schema_version).toBe(1);
    const committed = await runCommit(adapter, preview.plan_id, preview.confirm_digest, "idem-v1");
    expect(committed.ok).toBe(true);
    if (committed.ok) expect(committed.data.operation_state).toBe("succeeded");
    expect(adapter.executedGroups).toEqual([`g:${TARGET_ID}`]);
  });

  it("verifyAuthoringPlanBinding：v1 缺省通过；缺失/失配稳定码；缺少审计行判 missing", () => {
    const target = manifestTarget();
    const planBase = {
      planId: "plan_check",
      toolName: TOOL,
      actor: "ops_agent",
      delegatedFrom: null,
      perTarget: [
        { id: target.id, connectionId: target.connectionId, payload: target.payload }
      ]
    };
    expect(verifyAuthoringPlanBinding(planBase, () => false)).toEqual({ ok: true });

    const binding = {
      plan_schema_version: 2,
      request_id: "auth_1",
      revision: "20261229.8",
      rules_digest: "rules-digest-v1",
      request_fingerprint: requestFingerprintOf(planBase),
      per_target: [
        {
          id: target.id,
          candidate_digest: candidateDigestOf(target.payload),
          status: "ready",
          findings_digest: "fd"
        }
      ],
      authoring_digest: ""
    };
    const { authoring_digest: _omit, ...withoutDigest } = binding;
    const full = {
      ...withoutDigest,
      authoring_digest: computeAuthoringDigest(withoutDigest)
    };
    expect(
      verifyAuthoringPlanBinding({ ...planBase, authoring: full }, (runId, planId, candidate) => {
        return runId === "auth_1:0" && planId === "plan_check" && candidate === candidateDigestOf(target.payload);
      })
    ).toEqual({ ok: true });
    expect(
      verifyAuthoringPlanBinding({ ...planBase, authoring: full }, () => false)
    ).toEqual({
      ok: false,
      code: "ops_plan_authoring_missing",
      reason: "authoring_audit_missing"
    });
    expect(
      verifyAuthoringPlanBinding(
        { ...planBase, authoring: { ...full, plan_schema_version: 1 } },
        () => true
      )
    ).toMatchObject({ ok: false, code: "ops_plan_authoring_mismatch" });
    expect(
      verifyAuthoringPlanBinding(
        { ...planBase, authoring: { ...full, per_target: [] } },
        () => true
      )
    ).toEqual({
      ok: false,
      code: "ops_plan_authoring_mismatch",
      reason: "per_target_length_mismatch"
    });
  });
});

function manifestTargetsForFingerprint() {
  const target = manifestTarget();
  return [
    {
      id: target.id,
      connectionId: target.connectionId,
      payload: target.payload
    }
  ];
}
