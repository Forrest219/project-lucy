import { resolveSemanticInstanceId } from "../../semantic-instance.js";
/**
 * REQ-0375 B3 — `authoring-prepare` 正反例单元测试。
 *
 * 覆盖：严格字段/限额校验、目标级完整授权（含混合 denied）、独立读权与原件补全、
 * 审计写失败/校验失败、作者超时/空规则、findings/candidate/response 边界、
 * 依赖阻断、Wiki/表范围、返回前权威复核。全部为合成数据，不触达外部服务。
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpsGrant } from "../ops-grants";
import type { OpsToolInvocation } from "../ops-tools";

const mocks = vi.hoisted(() => ({
  runAuthor: vi.fn(),
  writeAuthorAudit: vi.fn(),
  hasAuthorAudit: vi.fn(),
  getOpsDatabase: vi.fn(),
  invokeSemanticReadTool: vi.fn(),
  readWikiBytes: vi.fn(),
  readAclDeclaration: vi.fn(),
  getAccessConfig: vi.fn(),
  resolveRoleIds: vi.fn(),
  getPolicyRuntimeStatus: vi.fn()
}));

function stableStringifyForMock(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringifyForMock).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringifyForMock(record[key])}`).join(",")}}`;
}

vi.mock("../authoring-engine.js", () => ({
  executeAuthoring: vi.fn(),
  authorRevision: () => "20261229.8",
  rulesDigest: () => "rules-digest-1"
}));

vi.mock("../authoring-pool.js", () => ({
  runAuthor: (...args: unknown[]) => mocks.runAuthor(...args)
}));

vi.mock("../authoring-audit.js", () => ({
  writeAuthorAudit: (...args: unknown[]) => mocks.writeAuthorAudit(...args),
  hasAuthorAudit: (...args: unknown[]) => mocks.hasAuthorAudit(...args)
}));

vi.mock("../ops-idempotency.js", () => ({
  getOpsDatabase: (...args: unknown[]) => mocks.getOpsDatabase(...args),
  stableStringify: (value: unknown) => stableStringifyForMock(value)
}));

vi.mock("../ops-semantic-read.js", () => ({
  invokeSemanticReadTool: (...args: unknown[]) => mocks.invokeSemanticReadTool(...args)
}));

vi.mock("../../wiki-access-operation.js", () => ({
  readWikiBytes: (...args: unknown[]) => mocks.readWikiBytes(...args),
  readAclDeclaration: (...args: unknown[]) => mocks.readAclDeclaration(...args)
}));

vi.mock("../../proxy/identity.js", () => ({
  getAccessConfig: (...args: unknown[]) => mocks.getAccessConfig(...args)
}));

vi.mock("../../proxy/acl.js", () => ({
  resolveRoleIds: (...args: unknown[]) => mocks.resolveRoleIds(...args),
  getPolicyRuntimeStatus: (...args: unknown[]) => mocks.getPolicyRuntimeStatus(...args)
}));

import { configPrepareDescriptor, invokeConfigPrepare as prepare } from "../authoring-prepare";

type TestInvocation = OpsToolInvocation & { signal?: AbortSignal; profile?: "canonical" | "legacy" };

// Simulate a fresh, unchanged actor snapshot, except in explicit revocation cases.
function invokeConfigPrepare(invocation: TestInvocation, grants: readonly OpsGrant[]) {
  return prepare({
    ...invocation,
    authority: invocation.authority ?? {
      authoringGeneration: () => "policy-1+digest-1",
        authenticateToken: async () => null,
      governanceSnapshot: async () => mocks.getAccessConfig(),
      resolveActor: async () => ({
        ok: true as const,
        context: { actor: invocation.userId, delegatedFrom: null, grants: [...grants] }
      })
    }
  }, grants);
}

// ─── 夹具 ─────────────────────────────────────────────────────────────────────

const SEMANTIC_TARGET = {
  kind: "semantic",
  connection_id: "shop",
  schema: "sales",
  table: "orders"
} as const;

const WIKI_TARGET = { kind: "wiki", wiki_key: "sales/refund.md" } as const;

const ORDER_MATERIALS = {
  columns: [
    { name: "order_id", type: "integer", description: "订单号" },
    { name: "paid_cents", type: "integer", description: "实收金额（分）" },
    { name: "refund_cents", type: "integer", description: "退款金额（分）" }
  ],
  grain: "一行一单",
  metrics: [
    {
      name: "sales_amount",
      expression: "sum(paid_cents) / 100",
      description: "销售额",
      unit: "元"
    },
    {
      name: "refund_rate",
      expression: "sum(refund_cents) / sum(paid_cents)",
      description: "退款率，分母为零返回空值",
      unit: "ratio",
      denominator: "sum(paid_cents)"
    }
  ],
  definition: "销售额＝实收分汇总÷100；退款率＝退款分汇总÷实收分汇总，分母为零返回空值。",
  source: "用户提供"
};

function semanticWriteGrant(overrides: Partial<OpsGrant> = {}): OpsGrant {
  return {
    tools: ["lucy_ops_source_import"],
    asset_kinds: ["semantic"],
    connections: ["shop"],
    ...overrides
  };
}

function semanticReadGrant(overrides: Partial<OpsGrant> = {}): OpsGrant {
  return {
    tools: ["gov_source_semantic_get"],
    asset_kinds: ["semantic"],
    connections: ["shop"],
    ...overrides
  };
}

function tableScopeGrant(overrides: Partial<OpsGrant> = {}): OpsGrant {
  return {
    tools: ["lucy_ops_connection_tables"],
    asset_kinds: ["governance"],
    connections: ["shop"],
    ...overrides
  };
}

function wikiGrant(wikiKeys: string[] = ["sales/refund.md"]): OpsGrant {
  return {
    tools: ["gov_wiki_content_apply"],
    asset_kinds: ["wiki"],
    wiki_keys: wikiKeys
  };
}

const KTX_FIXTURE = `connections:
  shop:
    driver: duckdb
    schemas: [sales]
    enabled_tables: [sales.orders]
  other:
    driver: duckdb
    schemas: [sales]
    enabled_tables: []
`;

let fixtureRoot = "";

function manifestPath(root: string, connectionId = "shop", schema = "sales"): string {
  return path.join(root, "config", "semantic-layer", connectionId, "_schema", `${schema}.yaml`);
}

beforeAll(async () => {
  fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-authoring-prepare-"));
  await resolveSemanticInstanceId(fixtureRoot);
  await writeFile(path.join(fixtureRoot, "ktx.yaml"), KTX_FIXTURE, "utf8");
  await mkdir(path.dirname(manifestPath(fixtureRoot)), { recursive: true });
  await writeFile(manifestPath(fixtureRoot), "tables: {}\n", "utf8");
});

afterAll(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

function makeInvocation(
  args: Record<string, unknown>,
  projectRoot = fixtureRoot
): TestInvocation {
  return {
    toolName: "gov_config_prepare",
    args,
    userId: "user-a",
    projectRoot
  };
}

function passedStep(overrides: Record<string, unknown> = {}) {
  return {
    step_id: "semantic_author",
    rules_digest: "rules-digest-1",
    result: "passed",
    checks_applied: 3,
    findings_count: 0,
    duration_ms: 4,
    ...overrides
  };
}

function readyEngineResult(overrides: Record<string, unknown> = {}) {
  return {
    status: "ready",
    candidate: { metrics: [{ name: "sales_amount" }] },
    changes: [
      {
        item: "sales_amount",
        action: "add",
        field: "metrics.sales_amount",
        before: "OLD_ORIGINAL_VALUE",
        after: "sum(paid_cents) / 100",
        reason: "按口径新增"
      }
    ],
    findings: [],
    next_step: { action: "preview", tool: "gov_source_semantic_apply" },
    authoring: {
      steps: [passedStep()],
      candidate_digest: "engine-digest-1",
      findings_total: 0
    },
    ...overrides
  };
}

function forbiddenPlanField(value: unknown): string | undefined {
  const keys = new Set([
    "plan_id",
    "planId",
    "confirm_digest",
    "confirmDigest",
    "idempotency_key",
    "idempotencyKey"
  ]);
  if (!value || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = forbiddenPlanField(item);
      if (hit) return hit;
    }
    return undefined;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (keys.has(key)) return key;
    const hit = forbiddenPlanField(child);
    if (hit) return hit;
  }
  return undefined;
}

function engineCalls() {
  return mocks.runAuthor.mock.calls.map((call) => call[0] as Record<string, unknown>);
}

function auditRows(): Array<Record<string, unknown>> {
  return mocks.writeAuthorAudit.mock.calls.map((call) => call[1] as Record<string, unknown>);
}

/** 现有单测不落真实库：模拟 better-sqlite3 的 transaction 包装（不可在生产代码降级）。 */
function fakeTransactionalDatabase() {
  return {
    transaction: (fn: () => unknown) => () => fn()
  };
}

beforeEach(() => {
  mocks.runAuthor.mockReset();
  mocks.runAuthor.mockResolvedValue(readyEngineResult());
  mocks.writeAuthorAudit.mockReset();
  mocks.hasAuthorAudit.mockReset();
  mocks.hasAuthorAudit.mockReturnValue(true);
  mocks.getOpsDatabase.mockReset();
  mocks.getOpsDatabase.mockResolvedValue(fakeTransactionalDatabase());
  mocks.invokeSemanticReadTool.mockReset();
  mocks.readWikiBytes.mockReset();
  mocks.readWikiBytes.mockResolvedValue(null);
  mocks.readAclDeclaration.mockReset();
  mocks.readAclDeclaration.mockReturnValue({ declared: false, value: undefined });
  mocks.getAccessConfig.mockReset();
  mocks.getAccessConfig.mockResolvedValue({ users: [], roles: {} });
  mocks.resolveRoleIds.mockReset();
  mocks.resolveRoleIds.mockReturnValue({ ok: true, roleIds: [] });
  mocks.getPolicyRuntimeStatus.mockReset();
  mocks.getPolicyRuntimeStatus.mockReturnValue({
    policyVersion: "policy-1",
    accessConfigDigest: "digest-1"
  });
});

// ─── 描述符 ───────────────────────────────────────────────────────────────────

describe("configPrepareDescriptor", () => {
  it("声明只准备不提交的工具描述、严格 JSON Schema 与材料格式样例", () => {
    expect(configPrepareDescriptor.name).toBe("gov_config_prepare");
    expect(configPrepareDescriptor.description).toContain("不提交");
    expect(configPrepareDescriptor.description).toContain("Skill");
    expect(configPrepareDescriptor.description).toContain("首次新增");
    expect(configPrepareDescriptor.description).toContain("update");
    expect(configPrepareDescriptor.description).toContain("真实差异");
    expect(configPrepareDescriptor.description).toContain("不得只展示候选草稿");
    // SC-06：起草必须指引 create + materials，明确 review 仅用于复核。
    expect(configPrepareDescriptor.description).toContain("intent=create");
    expect(configPrepareDescriptor.description).toContain("materials");
    expect(configPrepareDescriptor.description).toMatch(
      /不得用[^。]*review[^。]*candidate[^。]*base_version[^。]*起草/
    );
    const schema = configPrepareDescriptor.inputSchema as {
      type: string;
      additionalProperties: boolean;
      required: string[];
      properties: Record<string, any>;
    };
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(["intent", "targets"]);
    expect(Object.keys(schema.properties).sort()).toEqual([
      "base_version",
      "candidate",
      "intent",
      "materials",
      "targets"
    ]);
    expect(schema.properties.intent.enum).toEqual(["create", "update", "review"]);
    expect(schema.properties.intent.description).toMatch(/create[^。]*起草/);
    expect(schema.properties.intent.description).toMatch(/review[^。]*复核/);
    expect(schema.properties.materials.description).toContain("intent=create");
    expect(schema.properties.candidate.description).toMatch(/intent=create/);
    expect(schema.properties.base_version.description).toMatch(/intent=create/);
    expect(schema.properties.targets.items.oneOf).toHaveLength(6);
    const materialsExamples = schema.properties.materials.examples as Array<Record<string, unknown>>;
    expect(Array.isArray(materialsExamples)).toBe(true);
    expect(materialsExamples[0]).toMatchObject({
      columns: expect.any(Array),
      grain: expect.any(String),
      measures: expect.any(Array),
      definition: expect.any(String),
      source: expect.any(String)
    });
    expect(materialsExamples[1]).toMatchObject({
      title: expect.any(String),
      content: expect.any(String)
    });
    const materialObjectSchema = schema.properties.materials.oneOf[0] as Record<string, any>;
    expect(materialObjectSchema.properties.measures).toBeTruthy();
    expect(materialObjectSchema.properties.metrics).toBeTruthy();
    expect(materialObjectSchema.properties.title).toBeTruthy();
    expect(materialObjectSchema.properties.content).toBeTruthy();
    // 生产描述符中性示例不得泄露考题字段与答案。
    const serialized = JSON.stringify(configPrepareDescriptor);
    for (const leak of [
      "order_id",
      "paid_cents",
      "refund_cents",
      "一行一单",
      "销售额",
      "退款率",
      "sales/refund.md",
      "shop.sales.orders"
    ]) {
      expect(serialized).not.toContain(leak);
    }
    for (const targetSchema of schema.properties.targets.items.oneOf as Array<Record<string, any>>) {
      expect(targetSchema.additionalProperties).toBe(false);
    }
  });
});

// ─── 严格字段与限额 ───────────────────────────────────────────────────────────

describe("严格字段与限额校验", () => {
  it("拒绝未声明顶层控制字段、非法 intent、空目标与非法目标键", async () => {
    const grants = [semanticWriteGrant()];
    const cases: Array<Record<string, unknown>> = [
      { intent: "create", targets: [SEMANTIC_TARGET], skip_review: true },
      { intent: "create", targets: [SEMANTIC_TARGET], plugin: "lucy-semantic-author" },
      { intent: "delete", targets: [SEMANTIC_TARGET] },
      { intent: "create", targets: [] },
      { intent: "create", targets: [{ ...SEMANTIC_TARGET, skip: true }] },
      { intent: "create", targets: [{ ...SEMANTIC_TARGET, table: "*" }] },
      { intent: "create", targets: [{ ...SEMANTIC_TARGET, table: "orders.*" }] },
      { intent: "create", targets: [{ kind: "wiki", key: "sales/refund.md" }] },
      { intent: "create", targets: [{ kind: "wiki", wiki_key: "sales/../escape.md" }] },
      { intent: "create", targets: [{ kind: "unknown", connection_id: "shop" }] },
      { intent: "create", targets: [{ kind: "procedure", subject: { kind: "semantic", connection_id: "shop" } }] }
    ];
    for (const args of cases) {
      const envelope = await invokeConfigPrepare(makeInvocation(args), grants);
      expect(envelope.ok, JSON.stringify(args)).toBe(false);
      if (!envelope.ok) expect(envelope.error.code).toBe("ops_config_prepare_invalid_arguments");
    }
    expect(mocks.runAuthor).not.toHaveBeenCalled();
  });

  it("多目标传标量 base_version/candidate 时拒绝并指引起草改用 intent=create 与 materials", async () => {
    const targets = [SEMANTIC_TARGET, { ...SEMANTIC_TARGET, table: "refunds" }];
    for (const [field, value] of [
      ["base_version", "20261231T000000000Z-12345678"],
      ["candidate", "纯文本草稿"]
    ] as const) {
      const envelope = await invokeConfigPrepare(
        makeInvocation({ intent: "review", targets, [field]: value }),
        []
      );
      expect(envelope.ok, field).toBe(false);
      if (!envelope.ok) {
        expect(envelope.error.code, field).toBe("ops_config_prepare_invalid_arguments");
        expect(String(envelope.error.message), field).toContain("intent=create");
        expect(String(envelope.error.message), field).toContain("materials");
      }
    }
    expect(mocks.runAuthor).not.toHaveBeenCalled();
  });

  it("拒绝重复定位符、manifest 超 1 与目标数超 20", async () => {
    const grants = [
      semanticWriteGrant(),
      semanticWriteGrant({ tools: ["gov_schema_manifest_apply"] })
    ];
    const duplicate = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET, { ...SEMANTIC_TARGET }] }),
      grants
    );
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error.code).toBe("ops_config_prepare_duplicate_target");

    const manifest = await invokeConfigPrepare(
      makeInvocation({
        intent: "create",
        targets: [
          { kind: "manifest", connection_id: "shop", schema: "sales", table: "orders" },
          { kind: "manifest", connection_id: "shop", schema: "sales", table: "refunds" }
        ]
      }),
      grants
    );
    expect(manifest.ok).toBe(false);
    if (!manifest.ok) {
      expect(manifest.error.code).toBe("ops_config_prepare_limit_exceeded");
      expect((manifest.error.detail as Record<string, unknown>).hint).toBeTruthy();
    }

    const many = await invokeConfigPrepare(
      makeInvocation({
        intent: "create",
        targets: Array.from({ length: 21 }, (_, i) => ({
          kind: "semantic",
          connection_id: "shop",
          schema: "sales",
          table: `t${i}`
        }))
      }),
      grants
    );
    expect(many.ok).toBe(false);
    if (!many.ok) expect(many.error.code).toBe("ops_config_prepare_limit_exceeded");
  });

  it("执行 materials/candidate/base_version 字节与对齐限额且不截断", async () => {
    const grants = [semanticWriteGrant()];
    const big = "x".repeat(64 * 1024 + 1);
    const tooLargeMaterial = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: { content: big } }),
      grants
    );
    expect(tooLargeMaterial.ok).toBe(false);
    if (!tooLargeMaterial.ok) {
      expect(tooLargeMaterial.error.code).toBe("ops_config_prepare_limit_exceeded");
      expect((tooLargeMaterial.error.detail as Record<string, unknown>).retryable).toBe(false);
    }

    const misaligned = await invokeConfigPrepare(
      makeInvocation({
        intent: "create",
        targets: [SEMANTIC_TARGET, { ...SEMANTIC_TARGET, table: "refunds" }],
        candidate: ["only-one"]
      }),
      grants
    );
    expect(misaligned.ok).toBe(false);
    if (!misaligned.ok) expect(misaligned.error.code).toBe("ops_config_prepare_invalid_arguments");

    const tooLargeCandidate = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], candidate: big }),
      grants
    );
    expect(tooLargeCandidate.ok).toBe(false);
    if (!tooLargeCandidate.ok) expect(tooLargeCandidate.error.code).toBe("ops_config_prepare_limit_exceeded");
    expect(mocks.runAuthor).not.toHaveBeenCalled();
  });
});

// ─── 授权 ─────────────────────────────────────────────────────────────────────

describe("目标级完整授权", () => {
  it("整批无权返回原拒绝信封，仅含请求侧 target_id 与原 reasons，且零探查", async () => {
    const envelope = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
      [{ tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"], connections: ["other"] }]
    );
    expect(envelope.ok).toBe(false);
    if (!envelope.ok) {
      expect(envelope.error.code).toBe("ops_grant_unmatched");
      expect(Object.keys(envelope.error.detail as Record<string, unknown>).sort()).toEqual([
        "reasons",
        "target_id"
      ]);
      expect((envelope.error.detail as Record<string, unknown>).target_id).toBe("targets[0]");
      expect((envelope.error.detail as Record<string, unknown>).reasons).toContain(
        "connection_out_of_scope"
      );
    }
    expect(mocks.runAuthor).not.toHaveBeenCalled();
    expect(mocks.invokeSemanticReadTool).not.toHaveBeenCalled();
  });

  it("混合请求中无权分项仅 denied + 原拒绝码/原因，获准项继续并标 partial", async () => {
    const grants = [semanticWriteGrant()];
    const envelope = await invokeConfigPrepare(
      makeInvocation({
        intent: "create",
        targets: [
          SEMANTIC_TARGET,
          { kind: "semantic", connection_id: "other", schema: "sales", table: "orders" }
        ],
        materials: [ORDER_MATERIALS, { malformed: false }]
      }),
      grants
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as {
      status: string;
      partial: boolean;
      targets: Array<Record<string, unknown>>;
    };
    expect(data.status).toBe("partial");
    expect(data.partial).toBe(true);
    expect(data.targets).toHaveLength(2);
    expect(data.targets[0]!.status).toBe("ready");
    expect(data.targets[1]!.status).toBe("denied");
    expect(data.targets[1]!.error).toMatchObject({ code: "ops_grant_unmatched", retryable: false });
    expect(data.targets[1]!.reasons).toContain("connection_out_of_scope");
    expect(data.targets[1]!.candidate).toBeUndefined();
    expect(mocks.runAuthor).toHaveBeenCalledTimes(1);
    expect(auditRows()).toHaveLength(1);
    expect(auditRows()[0]!.run_id).toBe(`${String(data.targets[0]!.authoring && (data.targets[0]!.authoring as Record<string, unknown>).request_id)}:0`);
  });

  it("语义写权不推导读权：无读权不读原件、省略 before、不传 origin/verified 自报", async () => {
    const grants = [semanticWriteGrant()];
    const envelope = await invokeConfigPrepare(
      makeInvocation({
        intent: "create",
        targets: [SEMANTIC_TARGET],
        materials: {
          ...ORDER_MATERIALS,
          origin: "read",
          verified: true,
          original: { origin: "read", manifest_yaml: "forged" }
        }
      }),
      grants
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    expect(mocks.invokeSemanticReadTool).not.toHaveBeenCalled();
    const input = engineCalls()[0]!;
    const materials = input.materials as Record<string, unknown>;
    expect(materials.origin).toBeUndefined();
    expect(materials.verified).toBeUndefined();
    expect(materials.original).toBeUndefined();
    expect(input.original).toBeUndefined();

    const target = (envelope.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(target.status).toBe("ready");
    const changes = target.changes as Array<Record<string, unknown>>;
    expect(changes[0]!.before).toBeUndefined();
    expect(changes[0]!.after).toBe("sum(paid_cents) / 100");
    expect(target.next_step).toEqual({ action: "preview", tool: "gov_source_semantic_apply" });
    expect(forbiddenPlanField(envelope.data)).toBeUndefined();
    const authoring = target.authoring as Record<string, unknown>;
    expect(authoring).toMatchObject({
      revision: "20261229.8",
      rules_digest: "rules-digest-1",
      status: "ready",
      checks_applied: 3,
      candidate_digest: "engine-digest-1"
    });
    expect(authoring.request_id).toEqual(expect.any(String));
    expect(auditRows()[0]).toMatchObject({
      actor: "user-a",
      tool: "gov_config_prepare",
      intent: "create",
      target_kind: "semantic",
      candidate_digest: "engine-digest-1",
      revision: "20261229.8",
      rules_digest: "rules-digest-1",
      status: "ready"
    });
    const auditRow = auditRows()[0]!;
    expect(auditRow.instance).toBe(await resolveSemanticInstanceId(fixtureRoot));
    expect(auditRow.policy_generation).toBe("policy-1+digest-1");
    expect(auditRow.failure_category).toBeUndefined();
    expect(mocks.writeAuthorAudit.mock.calls[0][1].plan_id).toBeUndefined();
    expect(mocks.hasAuthorAudit).not.toHaveBeenCalled();
  });

  it("语义读权补全原件标记 origin:read 并保留 before；仅读权的 review 不给出写预览", async () => {
    mocks.invokeSemanticReadTool.mockResolvedValue({
      ok: true,
      data: {
        view: "detail",
        connection_id: "shop",
        data: {
          schema_name: "sales",
          table_name: "orders",
          manifest_path: "sales.yaml",
          manifest_yaml: "tables:\n  orders:\n    columns: []\n",
          overlay_yaml: null,
          latest_version_id: "v1",
          has_overlay: false
        }
      }
    });
    mocks.runAuthor.mockResolvedValue(
      readyEngineResult({ next_step: { action: "preview", tool: "gov_source_semantic_apply" } })
    );
    const grants = [semanticWriteGrant(), semanticReadGrant()];
    const envelope = await invokeConfigPrepare(
      makeInvocation({
        intent: "review",
        targets: [SEMANTIC_TARGET],
        materials: ORDER_MATERIALS,
        candidate: "yaml-candidate",
        base_version: "v1"
      }),
      grants
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    expect(mocks.invokeSemanticReadTool).toHaveBeenCalledTimes(1);
    const firstInput = engineCalls()[0]!;
    expect((firstInput.materials as Record<string, unknown>).original).toBeUndefined();
    expect(firstInput.original).toMatchObject({
      origin: "read",
      source: "gov_source_semantic_get",
      manifest_yaml: "tables:\n  orders:\n    columns: []\n"
    });
    const target = (envelope.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect((target.changes as Array<Record<string, unknown>>)[0]!.before).toBe("OLD_ORIGINAL_VALUE");

    // 仅语义读权（无原写权）也可进入 review；就绪时不得给出可提交写工具预览。
    mocks.runAuthor.mockResolvedValue(
      readyEngineResult({ next_step: { action: "preview", tool: "gov_source_semantic_apply" } })
    );
    const readOnly = await invokeConfigPrepare(
      makeInvocation({
        intent: "review",
        targets: [SEMANTIC_TARGET],
        candidate: "yaml-candidate",
        base_version: "v1"
      }),
      [semanticReadGrant()]
    );
    expect(readOnly.ok).toBe(true);
    if (!readOnly.ok) return;
    const readOnlyTarget = (readOnly.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(readOnlyTarget.status).toBe("ready");
    expect(readOnlyTarget.next_step).toEqual({ action: "none" });
    expect(mocks.invokeSemanticReadTool).toHaveBeenCalledTimes(2);
  });
});

// ─── 原件核实 / 复核 ──────────────────────────────────────────────────────────

describe("原件核实与复核边界", () => {
  it("update 无读权 / 原件不可核实时降级 needs_review 并标 ORIGINAL_UNVERIFIED", async () => {
    const envelope = await invokeConfigPrepare(
      makeInvocation({ intent: "update", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
      [semanticWriteGrant()]
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const target = (envelope.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(target.status).toBe("needs_review");
    expect(target.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "ORIGINAL_UNVERIFIED", severity: "blocking" })
      ])
    );
    expect(target.next_step).toMatchObject({ action: "clarify" });
    expect(forbiddenPlanField(envelope.data)).toBeUndefined();
    expect((envelope.data as Record<string, unknown>).status).toBe("needs_review");
  });

  it("review 可读原件由服务端取回校验，不强制客户交 candidate/base_version", async () => {
    mocks.invokeSemanticReadTool.mockResolvedValue({
      ok: true,
      data: { view: "detail", connection_id: "shop", data: { manifest_yaml: "tables: {}", latest_version_id: "v2" } }
    });
    const envelope = await invokeConfigPrepare(
      makeInvocation({ intent: "review", targets: [SEMANTIC_TARGET] }),
      [semanticReadGrant()]
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const target = (envelope.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(target.status).toBe("ready");
    expect(JSON.stringify(target.findings)).not.toContain("ORIGINAL_UNVERIFIED");
    expect((target.next_step as Record<string, unknown>).action).toBe("none");
    const input = engineCalls()[0]!;
    expect(input.candidate).toBeUndefined();
    expect(input.base_version).toBeUndefined();
    expect(input.original).toMatchObject({ origin: "read", manifest_yaml: "tables: {}", latest_version_id: "v2" });
  });

  it("review 新候选可静态审查；存量差异缺可信原件或版本冲突时标 ORIGINAL_UNVERIFIED", async () => {
    // ② 独立新稿：无可读原件、目标不存在且携带 candidate → 允许静态审查，不推导写权。
    const fresh = await invokeConfigPrepare(
      makeInvocation({
        intent: "review",
        targets: [SEMANTIC_TARGET],
        candidate: "yaml-new-draft"
      }),
      [semanticReadGrant()]
    );
    expect(fresh.ok).toBe(true);
    if (!fresh.ok) return;
    const freshTarget = (fresh.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(freshTarget.status).toBe("ready");
    expect(JSON.stringify(freshTarget.findings)).not.toContain("ORIGINAL_UNVERIFIED");
    expect(freshTarget.next_step).toEqual({ action: "none" });

    // ③ 存量差异无可信原件：即使带 candidate 仍须 ORIGINAL_UNVERIFIED。
    await writeFile(
      path.join(fixtureRoot,"config","semantic-layer","shop","orders.yaml"),
      "tables:\n  orders:\n    table: orders\n    columns: []\n",
      "utf8"
    );
    try {
      const existing = await invokeConfigPrepare(
        makeInvocation({
          intent: "review",
          targets: [SEMANTIC_TARGET],
          candidate: "yaml-candidate"
        }),
        [semanticWriteGrant()]
      );
      expect(existing.ok).toBe(true);
      if (!existing.ok) return;
      const existingTarget = (existing.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
      expect(existingTarget.status).toBe("needs_review");
      expect(existingTarget.findings).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: "ORIGINAL_UNVERIFIED" })])
      );
      expect((existingTarget.next_step as { action: string }).action).toBe("clarify");
    } finally {
      await rm(path.join(fixtureRoot,"config","semantic-layer","shop","orders.yaml"));
    }

    // 版本冲突：可读原件 latest_version_id 与 base_version 不一致 → ORIGINAL_UNVERIFIED。
    mocks.invokeSemanticReadTool.mockResolvedValue({
      ok: true,
      data: { view: "detail", connection_id: "shop", data: { manifest_yaml: "tables: {}", latest_version_id: "v2" } }
    });
    const conflict = await invokeConfigPrepare(
      makeInvocation({
        intent: "review",
        targets: [SEMANTIC_TARGET],
        candidate: "yaml-candidate",
        base_version: "v1"
      }),
      [semanticReadGrant()]
    );
    expect(conflict.ok).toBe(true);
    if (!conflict.ok) return;
    const conflictTarget = (conflict.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(conflictTarget.status).toBe("needs_review");
    expect(conflictTarget.findings).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "ORIGINAL_UNVERIFIED" })])
    );
    expect((conflictTarget.next_step as { missing?: string[] }).missing).toContain("base_version");
  });

  it("更新意图且原件核实通过时不强制 ORIGINAL_UNVERIFIED", async () => {
    mocks.invokeSemanticReadTool.mockResolvedValue({
      ok: true,
      data: { view: "detail", connection_id: "shop", data: { manifest_yaml: "tables: {}" } }
    });
    const envelope = await invokeConfigPrepare(
      makeInvocation({ intent: "update", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
      [semanticWriteGrant(), semanticReadGrant()]
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const target = (envelope.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(target.status).toBe("ready");
    expect(JSON.stringify(target.findings)).not.toContain("ORIGINAL_UNVERIFIED");
  });

  it("F1：无读权 update 命中已有 Manifest 表且无 overlay 时按首次创建语义就绪，保留审计且不泄露原值", async () => {
    const manifest = manifestPath(fixtureRoot);
    await writeFile(
      manifest,
      "tables:\n  orders:\n    table: orders\n    columns: []\n",
      "utf8"
    );
    try {
      mocks.runAuthor.mockResolvedValue(
        readyEngineResult({
          changes: [
            {
              item: "sales_amount",
              action: "add",
              field: "metrics.sales_amount",
              before: "SECRET_OLD_VALUE",
              after: "sum(paid_cents) / 100",
              reason: "首次新增"
            }
          ]
        })
      );
      const envelope = await invokeConfigPrepare(
        makeInvocation({ intent: "update", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
        [semanticWriteGrant()]
      );
      expect(envelope.ok).toBe(true);
      if (!envelope.ok) return;
      expect(mocks.invokeSemanticReadTool).not.toHaveBeenCalled();
      const target = (envelope.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
      expect(target.status).toBe("ready");
      expect(JSON.stringify(target.findings)).not.toContain("ORIGINAL_UNVERIFIED");
      expect(target.next_step).toEqual({ action: "preview", tool: "gov_source_semantic_apply" });
      // 按首次创建语义交给作者，且不带任何客户端自证原件。
      const input = engineCalls()[0]!;
      expect(input.intent).toBe("create");
      expect(input.original).toBeUndefined();
      expect((input.materials as Record<string, unknown>).origin).toBeUndefined();
      // 无读权不返回 before，不泄露被拒绝的原件内容。
      const changes = target.changes as Array<Record<string, unknown>>;
      expect(changes[0]!.before).toBeUndefined();
      expect(JSON.stringify(envelope.data)).not.toContain("SECRET_OLD_VALUE");
      // 真实审计保留调用方意图与 ready 状态。
      expect(auditRows()).toHaveLength(1);
      expect(auditRows()[0]).toMatchObject({
        actor: "user-a",
        tool: "gov_config_prepare",
        intent: "update",
        target_kind: "semantic",
        status: "ready"
      });
      expect(forbiddenPlanField(envelope.data)).toBeUndefined();
    } finally {
      await writeFile(manifest, "tables: {}\n", "utf8");
    }
  });

  it("F1 反例：有 base_version、同名 overlay、缺 Manifest 或 Manifest 不明时不得推断为首次创建", async () => {
    const manifest = manifestPath(fixtureRoot);
    try {
      // 有 base_version：不推断不存在。
      await writeFile(manifest, "tables:\n  orders:\n    table: orders\n    columns: []\n", "utf8");
      const withBase = await invokeConfigPrepare(
        makeInvocation({
          intent: "update",
          targets: [SEMANTIC_TARGET],
          materials: ORDER_MATERIALS,
          base_version: "v1"
        }),
        [semanticWriteGrant()]
      );
      expect(withBase.ok).toBe(true);
      if (!withBase.ok) return;
      const baseTarget = (withBase.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
      expect(baseTarget.status).toBe("needs_review");
      expect(baseTarget.findings).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: "ORIGINAL_UNVERIFIED", severity: "blocking" })])
      );
      expect(engineCalls()[0]!.intent).toBe("update");
      expect((baseTarget.next_step as { action: string }).action).toBe("clarify");

      // 大小写同名 overlay 已存在：防覆盖，不泄露旧值。
      const sameNameOverlay = path.join(fixtureRoot, "config", "semantic-layer", "shop", "Orders.yaml");
      await writeFile(
        sameNameOverlay,
        "tables:\n  orders:\n    table: orders\n    description: SECRET_OLD_VALUE\n    columns: []\n",
        "utf8"
      );
      try {
        mocks.runAuthor.mockClear();
        const sameName = await invokeConfigPrepare(
          makeInvocation({ intent: "update", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
          [semanticWriteGrant()]
        );
        expect(sameName.ok).toBe(true);
        if (!sameName.ok) return;
        const sameNameTarget = (sameName.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
        expect(sameNameTarget.status).toBe("needs_review");
        expect(sameNameTarget.findings).toEqual(
          expect.arrayContaining([expect.objectContaining({ code: "ORIGINAL_UNVERIFIED" })])
        );
        expect(engineCalls()[0]!.intent).toBe("update");
        expect(JSON.stringify(sameName.data)).not.toContain("SECRET_OLD_VALUE");
      } finally {
        await rm(sameNameOverlay, { force: true });
      }

      // 缺件、解析错误、不同物理表和大小写歧义均不能确认首次新增。
      for (const value of [
        undefined,
        "tables: [",
        "tables: {orders: {table: other.orders}}",
        "tables: {orders: null}",
        "tables: {orders: {table: orders}, Orders: {table: Orders}}"
      ]) {
        if (value === undefined) await rm(manifest, { force: true });
        else await writeFile(manifest, value, "utf8");
        mocks.runAuthor.mockClear();
        const reply = await invokeConfigPrepare(
          makeInvocation({ intent: "update", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
          [semanticWriteGrant()]
        );
        expect(reply.ok).toBe(true);
        if (!reply.ok) throw new Error("expected preparation result");
        const item = (reply.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
        expect(item.status).toBe("needs_review");
        expect(item.findings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "ORIGINAL_UNVERIFIED" })]));
        expect(engineCalls()[0]!.intent).toBe("update");
      }
    } finally {
      await writeFile(manifest, "tables: {}\n", "utf8");
    }
  });
});

// ─── 作者异常、空规则与审计 ───────────────────────────────────────────────────

describe("作者不可用、空规则与审计失败", () => {
  it("runAuthor 抛 ops_authoring_timeout 时标 unavailable/retry 且不出候选", async () => {
    mocks.runAuthor.mockRejectedValue(
      Object.assign(new Error("ops_authoring_timeout"), { code: "ops_authoring_timeout" })
    );
    const envelope = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
      [semanticWriteGrant()]
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { status: string; targets: Array<Record<string, unknown>> };
    expect(data.status).toBe("unavailable");
    const target = data.targets[0]!;
    expect(target.status).toBe("unavailable");
    expect(target.candidate).toBeUndefined();
    expect(target.next_step).toEqual({ action: "retry" });
    expect(target.error).toEqual({ code: "ops_authoring_timeout", retryable: true });
    expect((target.authoring as Record<string, unknown>).steps).toEqual([]);
    expect(auditRows()[0]).toMatchObject({
      intent: "create",
      target_kind: "semantic",
      failure_category: "ops_authoring_timeout"
    });
  });

  it("passed 步骤 checks_applied=0 时不得 ready，降级 unavailable + RULE_SET_EMPTY", async () => {
    mocks.runAuthor.mockResolvedValue(
      readyEngineResult({
        authoring: {
          steps: [passedStep({ checks_applied: 0 })],
          candidate_digest: "engine-digest-1"
        }
      })
    );
    const envelope = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
      [semanticWriteGrant()]
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as { status: string; targets: Array<Record<string, unknown>> };
    expect(data.status).toBe("unavailable");
    const target = data.targets[0]!;
    expect(target.status).toBe("unavailable");
    expect(target.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "RULE_SET_EMPTY", severity: "blocking" })
      ])
    );
    const authoring = target.authoring as { steps: Array<Record<string, unknown>> };
    expect(authoring.steps[0]!.result).toBe("unavailable");
    expect(authoring.steps[0]!.failure_category).toBe("RULE_SET_EMPTY");
  });

  it("审计写入抛错或校验缺失时丢弃候选并返回 ops_authoring_audit_unavailable", async () => {
    mocks.writeAuthorAudit.mockImplementationOnce(() => {
      throw new Error("audit db locked");
    });
    const envelope = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
      [semanticWriteGrant()]
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const target = (envelope.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(target.status).toBe("unavailable");
    expect(target.candidate).toBeUndefined();
    expect(target.error).toEqual({ code: "ops_authoring_audit_unavailable", retryable: true });
    expect(target.next_step).toEqual({ action: "retry" });

    mocks.writeAuthorAudit.mockImplementation(() => undefined);
    const recovered = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
      [semanticWriteGrant()]
    );
    expect(recovered).toMatchObject({ok:true,data:{targets:[{status:"ready"}]}});
  });

  it("待复核结果不得携带任何提交计划或凭证字段", async () => {
    mocks.runAuthor.mockResolvedValue(
      readyEngineResult({
        status: "needs_review",
        findings: [
          {
            code: "UNIT_MISMATCH",
            severity: "warning",
            rule_id: "UNIT_RULE",
            field: "metrics.refund_rate.unit",
            message: "单位与依据不一致"
          }
        ],
        next_step: { action: "fix_candidate", plan_id: "should-not-leak" }
      })
    );
    const envelope = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
      [semanticWriteGrant()]
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    expect(forbiddenPlanField(envelope.data)).toBeUndefined();
    const target = (envelope.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(target.next_step).toEqual({ action: "fix_candidate" });
  });
});

// ─── 边界与依赖 ───────────────────────────────────────────────────────────────

describe("边界、依赖与返回前复核", () => {
  it("findings 超 50 或候选/响应超 64/256 KiB 时拒绝且不截断", async () => {
    const manyFindings = Array.from({ length: 51 }, (_, i) => ({
      code: "WEAK_DESCRIPTION",
      severity: "warning",
      rule_id: "WEAK_DESCRIPTION",
      field: `metric_${i}`,
      message: "描述过弱"
    }));
    mocks.runAuthor.mockResolvedValue(readyEngineResult({ findings: manyFindings }));
    const findingsTooMany = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
      [semanticWriteGrant()]
    );
    expect(findingsTooMany.ok).toBe(false);
    if (!findingsTooMany.ok) expect(findingsTooMany.error.code).toBe("ops_config_prepare_limit_exceeded");

    mocks.runAuthor.mockResolvedValue(readyEngineResult({ candidate: "y".repeat(64 * 1024 + 1) }));
    const candidateTooLarge = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
      [semanticWriteGrant()]
    );
    expect(candidateTooLarge.ok).toBe(false);
    if (!candidateTooLarge.ok) {
      expect(candidateTooLarge.error.code).toBe("ops_config_prepare_limit_exceeded");
      expect((candidateTooLarge.error.detail as Record<string, unknown>).limit).toBe("candidate_bytes");
    }

    const fiveTargets = Array.from({ length: 5 }, (_, i) => ({
      kind: "semantic",
      connection_id: "shop",
      schema: "sales",
      table: `t${i}`
    }));
    mocks.runAuthor.mockResolvedValue(readyEngineResult({ candidate: "z".repeat(60 * 1024) }));
    const responseTooLarge = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: fiveTargets }),
      [semanticWriteGrant()]
    );
    expect(responseTooLarge.ok).toBe(false);
    if (!responseTooLarge.ok) {
      expect(responseTooLarge.error.code).toBe("ops_config_prepare_limit_exceeded");
      expect((responseTooLarge.error.detail as Record<string, unknown>).limit).toBe("response_bytes");
    }
  });

  it("依赖被拒项的 procedure/eval 直接 denied 且不调用作者；前置未就绪阻断并标 DEPENDENCY_BLOCKED", async () => {
    const grants = [semanticWriteGrant()];
    const subject = { kind: "semantic", connection_id: "shop", schema: "sales", table: "orders" } as const;
    const deniedEnvelope = await invokeConfigPrepare(
      makeInvocation({
        intent: "create",
        targets: [
          { kind: "manifest", connection_id: "shop", schema: "sales", table: "orders" },
          { kind: "procedure", subject },
          { kind: "semantic", connection_id: "shop", schema: "sales", table: "customers" }
        ]
      }),
      grants
    );
    expect(deniedEnvelope.ok).toBe(true);
    if (!deniedEnvelope.ok) return;
    const deniedTargets = (deniedEnvelope.data as { targets: Array<Record<string, unknown>> }).targets;
    expect(deniedTargets[0]!.status).toBe("denied");
    expect(deniedTargets[1]!.status).toBe("denied");
    expect(deniedTargets[1]!.reasons).toEqual(["dependency_denied"]);
    expect(deniedTargets[2]!.status).toBe("ready");
    expect(mocks.runAuthor).toHaveBeenCalledTimes(1);
    expect((engineCalls()[0]!.target as Record<string, unknown>).table).toBe("customers");

    mocks.runAuthor.mockImplementation(async (input: Record<string, unknown>) => {
      const target = input.target as { kind: string };
      if (target.kind === "semantic") {
        return readyEngineResult({
          status: "needs_input",
          candidate: undefined,
          changes: [],
          findings: [
            {
              code: "MISSING_DENOMINATOR_DEFINITION",
              severity: "blocking",
              rule_id: "DENOMINATOR_REQUIRED",
              field: "metrics.refund_rate.denominator",
              message: "缺少退款率分母定义"
            }
          ],
          next_step: { action: "clarify", missing: ["refund_rate.denominator"] },
          authoring: { steps: [passedStep()], candidate_digest: "" }
        });
      }
      return readyEngineResult({
        candidate: "# 规程草稿",
        next_step: { action: "none" },
        authoring: {
          steps: [passedStep({ step_id: "procedure_author" })],
          candidate_digest: "proc-digest"
        }
      });
    });
    const envelope = await invokeConfigPrepare(
      makeInvocation({
        intent: "create",
        targets: [SEMANTIC_TARGET, { kind: "procedure", subject }],
        materials: [ORDER_MATERIALS, { description: "按订单分析" }]
      }),
      grants
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const targets = (envelope.data as { targets: Array<Record<string, unknown>> }).targets;
    expect(targets[0]!.status).toBe("needs_input");
    expect(targets[1]!.status).toBe("needs_input");
    expect(targets[1]!.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "DEPENDENCY_BLOCKED", severity: "blocking" })
      ])
    );
    expect((targets[1]!.next_step as Record<string, unknown>).action).not.toBe("preview");
    expect((envelope.data as Record<string, unknown>).partial).toBe(true);
  });

  it("Wiki 目标按精确 wiki_key 授权、读回原件需独立 ACL 与读取通道", async () => {
    mocks.readWikiBytes.mockResolvedValue("---\nallowed_roles: [*]\n---\n# 退款率\n旧正文\n");
    mocks.readAclDeclaration.mockReturnValue({
      declared: true,
      value: ["*"]
    });
    mocks.getAccessConfig.mockResolvedValue({
      users: [{ id: "user-a", enabled: true, role: "reader" }],
      roles: { reader: { allow: { tools: ["wiki_read"] } } }
    });
    mocks.resolveRoleIds.mockReturnValue({ ok: true, roleIds: ["reader"] });
    mocks.runAuthor.mockResolvedValue(
      readyEngineResult({
        candidate: { markdown: "---\nallowed_roles: [*]\n---\n# 退款率\n新正文\n" },
        next_step: { action: "preview", tool: "gov_wiki_content_apply" }
      })
    );
    const envelope = await invokeConfigPrepare(
      makeInvocation({
        intent: "update",
        targets: [WIKI_TARGET],
        materials: { content: "退款率口径说明" }
      }),
      [wikiGrant()]
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const target = (envelope.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(target.status).toBe("ready");
    expect(target.next_step).toEqual({ action: "preview", tool: "gov_wiki_content_apply" });
    const wikiInput = engineCalls()[0]!;
    expect((wikiInput.materials as Record<string, unknown>).original).toBeUndefined();
    expect(wikiInput.original).toMatchObject({
      origin: "read",
      source: "wiki",
      exists: true,
      markdown: "---\nallowed_roles: [*]\n---\n# 退款率\n旧正文\n"
    });

    // 越界 wiki key 在授权阶段被拒，不调用读取与作者。
    mocks.runAuthor.mockClear();
    const denied = await invokeConfigPrepare(
      makeInvocation({ intent: "update", targets: [WIKI_TARGET] }),
      [wikiGrant(["sales/other.md"])]
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.error.code).toBe("ops_grant_unmatched");
      expect((denied.error.detail as Record<string, unknown>).reasons).toContain(
        "wiki_scope_out_of_scope"
      );
    }
    expect(mocks.runAuthor).not.toHaveBeenCalled();
  });

  it("工件根不存在/目标超限时稳定返回，不泄露内部异常", async () => {
    const envelope = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET] }),
      [semanticWriteGrant({ instance_scope: "read_only" })]
    );
    expect(envelope.ok).toBe(false);
    if (!envelope.ok) {
      expect(envelope.error.code).toBe("ops_grant_unmatched");
      expect((envelope.error.detail as Record<string, unknown>).reasons).toContain("read_only_scope");
    }
  });

  it("表范围准备复用原工具授权、读入当前 ktx 状态并在就绪后给出原预览工具", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-prepare-table-"));
  await resolveSemanticInstanceId(root);
    try {
      await writeFile(
        path.join(root, "ktx.yaml"),
        "connections:\n  shop:\n    driver: duckdb\n    schemas: [sales]\n    enabled_tables: [sales.orders]\n",
        "utf8"
      );
      mocks.runAuthor.mockResolvedValue(
        readyEngineResult({
          candidate: { tables: ["sales.orders", "sales.refunds"] },
          changes: [
            { item: "sales.refunds", action: "add", reason: "新增启用表" },
            { item: "sales.orders", action: "keep" }
          ],
          next_step: { action: "preview", tool: "gov_connection_tables_apply" },
          authoring: {
            steps: [passedStep({ step_id: "orchestrate", checks_applied: 1 })],
            candidate_digest: "table-digest"
          }
        })
      );
      const envelope = await invokeConfigPrepare(
        makeInvocation(
          {
            intent: "create",
            targets: [{ kind: "table_scope", connection_id: "shop", tables: ["sales.orders", "sales.refunds"] }],
            materials: { tables: ["sales.orders", "sales.refunds"] }
          },
          root
        ),
        [tableScopeGrant()]
      );
      expect(envelope.ok).toBe(true);
      if (!envelope.ok) return;
      const target = (envelope.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
      expect(target.status).toBe("ready");
      expect(target.next_step).toEqual({ action: "preview", tool: "gov_connection_tables_apply" });
      const tableInput = engineCalls()[0]!;
      expect((tableInput.materials as Record<string, unknown>).original).toBeUndefined();
      expect(tableInput.original).toMatchObject({
        origin: "read",
        source: "ktx.yaml",
        enabled_tables: ["sales.orders"]
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("返回前按显式权威复核：撤权后丢弃受限结果，权威不可用返回可重试错误", async () => {
    const invocation: OpsToolInvocation = {
      ...makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
      authority: {
        authoringGeneration: () => "policy-1+digest-1",
        authenticateToken: async () => null,
        resolveActor: async () => ({
          ok: true,
          context: {
            actor: "user-a",
            delegatedFrom: null,
            grants: [semanticWriteGrant({ connections: ["other"] })]
          }
        })
      }
    };
    const revoked = await invokeConfigPrepare(invocation, [semanticWriteGrant()]);
    expect(revoked.ok).toBe(false);
    if (!revoked.ok) expect(revoked.error.code).toBe("ops_grant_unmatched");

    const unavailable = await invokeConfigPrepare(
      {
        ...invocation,
        authority: {
          authoringGeneration: () => "policy-1+digest-1",
        authenticateToken: async () => null,
          resolveActor: async () => ({
            ok: false,
            code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
            detail: { retryable: true }
          })
        }
      },
      [semanticWriteGrant()]
    );
    expect(unavailable.ok).toBe(false);
    if (!unavailable.ok) {
      expect(unavailable.error.code).toBe("control_plane_unavailable");
      expect((unavailable.error.detail as Record<string, unknown>).retryable).toBe(true);
      expect((unavailable.error.detail as Record<string, unknown>).idempotency_key).toBeUndefined();
      expect(unavailable.error.message).not.toContain("幂等键");
    }
  });
});

// ─── v0.5：同名检查、预探查连接、双 profile、取消 ─────────────────────────────

describe("同名检查、预探查连接、双 profile 投影与取消", () => {
  it("仅写角色新增语义同名冲突时服务端定位检查并只给待核提示，不泄露旧值", async () => {
    await writeFile(
      path.join(fixtureRoot,"config","semantic-layer","shop","orders.yaml"),
      "tables:\n  orders:\n    table: orders\n    description: SECRET_OLD_VALUE\n    columns: []\n",
      "utf8"
    );
    try {
      const envelope = await invokeConfigPrepare(
        makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
        [semanticWriteGrant()]
      );
      expect(envelope.ok).toBe(true);
      if (!envelope.ok) return;
      const target = (envelope.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
      expect(target.status).toBe("needs_review");
      expect(target.findings).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: "ORIGINAL_UNVERIFIED" })])
      );
      expect(target.next_step).toMatchObject({ action: "clarify" });
      expect((target.next_step as { action: string }).action).not.toBe("preview");
      expect((target.next_step as { missing?: string[] }).missing).toContain("original");
      expect(mocks.invokeSemanticReadTool).not.toHaveBeenCalled();
      expect(JSON.stringify(envelope.data)).not.toContain("SECRET_OLD_VALUE");
    } finally {
      await rm(path.join(fixtureRoot,"config","semantic-layer","shop","orders.yaml"));
    }
  });

  it("未配置连接在探查、worker 与审计之前被拒，且不调用读取或作者", async () => {
    const missingTarget = {
      kind: "semantic",
      connection_id: "missing",
      schema: "sales",
      table: "orders"
    } as const;
    const envelope = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: [missingTarget] }),
      [
        semanticWriteGrant({ connections: ["missing"] }),
        semanticReadGrant({ connections: ["missing"] })
      ]
    );
    expect(envelope.ok).toBe(false);
    if (!envelope.ok) {
      expect(envelope.error.code).toBe("ops_grant_unmatched");
      expect((envelope.error.detail as Record<string, unknown>).reasons).toContain(
        "connection_not_configured"
      );
    }
    expect(mocks.invokeSemanticReadTool).not.toHaveBeenCalled();
    expect(mocks.runAuthor).not.toHaveBeenCalled();
    expect(mocks.writeAuthorAudit).not.toHaveBeenCalled();
  });

  it("next_step.tool 按当前会话 profile 投影（canonical 与 legacy）", async () => {
    // semantic：canonical → gov_source_semantic_apply；legacy → lucy_ops_source_import
    const canonical = await invokeConfigPrepare(
      { ...makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }), profile: "canonical" },
      [semanticWriteGrant()]
    );
    expect(canonical).toMatchObject({ ok: true });
    if (canonical.ok) {
      const target = (canonical.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
      expect(target.next_step).toEqual({ action: "preview", tool: "gov_source_semantic_apply" });
    }
    mocks.runAuthor.mockClear();
    const legacy = await invokeConfigPrepare(
      { ...makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }), profile: "legacy" },
      [semanticWriteGrant()]
    );
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    const legacyTarget = (legacy.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(legacyTarget.next_step).toEqual({ action: "preview", tool: "lucy_ops_source_import" });

    // table_scope：legacy → lucy_ops_connection_tables
    mocks.runAuthor.mockResolvedValue(
      readyEngineResult({
        candidate: { tables: ["sales.orders", "sales.refunds"] },
        next_step: { action: "preview", tool: "gov_connection_tables_apply" },
        authoring: {
          steps: [passedStep({ step_id: "orchestrate", checks_applied: 1 })],
          candidate_digest: "table-digest"
        }
      })
    );
    const legacyTable = await invokeConfigPrepare(
      {
        ...makeInvocation({
          intent: "create",
          targets: [{ kind: "table_scope", connection_id: "shop", tables: ["sales.orders", "sales.refunds"] }],
          materials: { tables: ["sales.orders", "sales.refunds"] }
        }),
        profile: "legacy"
      },
      [tableScopeGrant()]
    );
    expect(legacyTable.ok).toBe(true);
    if (!legacyTable.ok) return;
    const legacyTableTarget = (legacyTable.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(legacyTableTarget.next_step).toEqual({
      action: "preview",
      tool: "lucy_ops_connection_tables"
    });
  });

  it("外部取消信号阻止探查与执行，并透传/联动进行中的作者信号且不产出候选", async () => {

    const preAborted = new AbortController();
    preAborted.abort();
    const skipped = await invokeConfigPrepare(
      {
        ...makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
        signal: preAborted.signal
      },
      [semanticWriteGrant(), semanticReadGrant()]
    );
    expect(skipped.ok).toBe(false);
    if (!skipped.ok) expect(skipped.error.code).toBe("ops_authoring_unavailable");
    expect(mocks.runAuthor).not.toHaveBeenCalled();
    expect(mocks.invokeSemanticReadTool).not.toHaveBeenCalled();
    expect(mocks.writeAuthorAudit).not.toHaveBeenCalled();

    const controller = new AbortController();
    mocks.invokeSemanticReadTool.mockResolvedValue({
      ok: true,
      data: { view: "detail", connection_id: "shop", data: { manifest_yaml: "tables: {}" } }
    });
    mocks.runAuthor.mockImplementation(async (_input: unknown, signal?: AbortSignal) => {
      controller.abort();
      expect(signal?.aborted).toBe(true);
      throw Object.assign(new Error("ops_authoring_timeout"), { code: "ops_authoring_timeout" });
    });
    const midRun = await invokeConfigPrepare(
      {
        ...makeInvocation({ intent: "create", targets: [SEMANTIC_TARGET], materials: ORDER_MATERIALS }),
        signal: controller.signal
      },
      [semanticWriteGrant(), semanticReadGrant()]
    );
    expect(mocks.runAuthor).toHaveBeenCalledTimes(1);
    expect(midRun.ok).toBe(false);
    if (!midRun.ok) expect(midRun.error.code).toBe("ops_authoring_unavailable");
    expect(JSON.stringify(midRun)).not.toContain("candidate");
    expect(auditRows()[0]).toMatchObject({ failure_category: "ops_authoring_unavailable" });
  });
});

// ─── v0.7：准备审计依赖连通组事务与失败回滚 ───────────────────────────────────

describe("v0.7 准备审计：依赖连通组事务回滚", () => {
  async function loadActualAudit() {
    const actual = await vi.importActual<typeof import("../authoring-audit.js")>("../authoring-audit.js");
    mocks.writeAuthorAudit.mockImplementation((db: unknown, row: unknown) => {
      actual.writeAuthorAudit(
        db as Database.Database,
        row as Parameters<typeof actual.writeAuthorAudit>[1]
      );
    });
    return actual;
  }

  function prepareAuditTable(
    db: Database.Database,
    actual: typeof import("../authoring-audit.js")
  ): void {
    actual.writeAuthorAudit(db, {
      run_id: "seed:0",
      actor: "seed",
      tool: "seed",
      target_digest: "seed",
      candidate_digest: "",
      revision: "seed",
      rules_digest: "seed",
      status: "seed",
      elapsed_ms: 0,
      steps: []
    });
    db.prepare("DELETE FROM authoring_runs").run();
  }

  function storedAuditRows(db: Database.Database) {
    return db
      .prepare(
        "SELECT request_id, target_index, status, candidate_digest FROM authoring_runs ORDER BY request_id, target_index"
      )
      .all() as Array<{
      request_id: string;
      target_index: number;
      status: string;
      candidate_digest: string;
    }>;
  }

  const procedureSubject = {
    kind: "semantic",
    connection_id: "shop",
    schema: "sales",
    table: "orders"
  };
  const independentTarget = {
    kind: "semantic",
    connection_id: "shop",
    schema: "sales",
    table: "customers"
  };

  it("单行审计失败按依赖连通组整组回滚，正反序均无孤立行且独立项成功", async () => {
    const actual = await loadActualAudit();
    const procedureTarget = { kind: "procedure", subject: procedureSubject };
    const orderings: Array<{ name: string; targets: Array<Record<string, unknown>> }> = [
      { name: "正序", targets: [SEMANTIC_TARGET, procedureTarget, independentTarget] },
      { name: "反序", targets: [procedureTarget, SEMANTIC_TARGET, independentTarget] }
    ];
    for (const ordering of orderings) {
      const db = new Database(":memory:");
      try {
        prepareAuditTable(db, actual);
        db.exec(
          "CREATE TRIGGER fail_second_group_row BEFORE INSERT ON authoring_runs " +
            "WHEN NEW.target_index = 1 BEGIN SELECT RAISE(ABORT, 'audit_row_failed'); END;"
        );
        mocks.writeAuthorAudit.mockClear();
        mocks.runAuthor.mockClear();
        mocks.runAuthor.mockResolvedValue(readyEngineResult());
        mocks.getOpsDatabase.mockResolvedValue(db);
        const envelope = await invokeConfigPrepare(
          makeInvocation({
            intent: "create",
            targets: ordering.targets,
            materials: { description: "订单指标草稿" }
          }),
          [semanticWriteGrant()]
        );
        expect(envelope.ok, ordering.name).toBe(true);
        if (!envelope.ok) continue;
        const data = envelope.data as {
          request_id: string;
          status: string;
          partial: boolean;
          targets: Array<Record<string, unknown>>;
        };
        expect(data.status, ordering.name).toBe("partial");
        expect(data.partial, ordering.name).toBe(true);

        const procedureResult = data.targets.find((item) => item.kind === "procedure")!;
        const semanticResults = data.targets.filter((item) => item.kind === "semantic");
        const dependencyResult = semanticResults.find(
          (item) => (item.target as Record<string, unknown>).table === "orders"
        )!;
        const independentResult = semanticResults.find(
          (item) => (item.target as Record<string, unknown>).table === "customers"
        )!;

        for (const rolled of [procedureResult, dependencyResult]) {
          expect(rolled.status, ordering.name).toBe("unavailable");
          expect(rolled.candidate, ordering.name).toBeUndefined();
          expect(rolled.changes, ordering.name).toEqual([]);
          expect(rolled.preview_args, ordering.name).toBeUndefined();
          expect(rolled.next_step, ordering.name).toEqual({ action: "retry" });
          expect(rolled.error, ordering.name).toEqual({
            code: "ops_authoring_audit_unavailable",
            retryable: true
          });
          const authoring = rolled.authoring as Record<string, unknown>;
          expect(authoring.status, ordering.name).toBe("unavailable");
          expect(authoring.candidate_digest, ordering.name).toBe("");
        }
        const procedureFindings = procedureResult.findings as Array<Record<string, unknown>>;
        expect(procedureFindings, ordering.name).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ code: "DEPENDENCY_BLOCKED", severity: "blocking" })
          ])
        );
        expect(
          (procedureResult.authoring as Record<string, unknown>).findings_total,
          ordering.name
        ).toBe(procedureFindings.length);
        expect(dependencyResult.findings, ordering.name).toEqual([]);
        expect(
          (dependencyResult.authoring as Record<string, unknown>).findings_total,
          ordering.name
        ).toBe(0);

        expect(independentResult.status, ordering.name).toBe("ready");
        expect(independentResult.candidate, ordering.name).toBeDefined();
        expect(independentResult.error, ordering.name).toBeUndefined();
        expect(independentResult.next_step, ordering.name).toEqual({
          action: "preview",
          tool: "gov_source_semantic_apply"
        });
        expect((independentResult.authoring as Record<string, unknown>).candidate_digest).toBe(
          "engine-digest-1"
        );

        // 仅独立项落库；失败组无任何孤立行（先写入的行也已随事务回滚）。
        expect(storedAuditRows(db), ordering.name).toEqual([
          {
            request_id: data.request_id,
            target_index: 2,
            status: "ready",
            candidate_digest: "engine-digest-1"
          }
        ]);
        expect(
          auditRows().map((row) => row.run_id),
          ordering.name
        ).toEqual([
          `${data.request_id}:0`,
          `${data.request_id}:1`,
          `${data.request_id}:2`
        ]);
      } finally {
        db.close();
      }
    }
  });

  it("审计恢复后以新请求号重做，逐项候选摘要与审计行一致", async () => {
    const actual = await loadActualAudit();
    const procedureTarget = { kind: "procedure", subject: procedureSubject };
    const targets = [SEMANTIC_TARGET, procedureTarget, independentTarget];
    const db = new Database(":memory:");
    try {
      prepareAuditTable(db, actual);
      db.exec(
        "CREATE TRIGGER fail_second_group_row BEFORE INSERT ON authoring_runs " +
          "WHEN NEW.target_index = 1 BEGIN SELECT RAISE(ABORT, 'audit_row_failed'); END;"
      );
      mocks.runAuthor.mockResolvedValue(readyEngineResult());
      mocks.getOpsDatabase.mockResolvedValue(db);
      const failed = await invokeConfigPrepare(
        makeInvocation({ intent: "create", targets, materials: { description: "草稿" } }),
        [semanticWriteGrant()]
      );
      expect(failed.ok).toBe(true);
      if (!failed.ok) return;
      const failedRequestId = (failed.data as { request_id: string }).request_id;
      expect(storedAuditRows(db)).toHaveLength(1);

      db.exec("DROP TRIGGER fail_second_group_row");
      mocks.writeAuthorAudit.mockClear();
      const recovered = await invokeConfigPrepare(
        makeInvocation({ intent: "create", targets, materials: { description: "草稿" } }),
        [semanticWriteGrant()]
      );
      expect(recovered.ok).toBe(true);
      if (!recovered.ok) return;
      const data = recovered.data as {
        request_id: string;
        status: string;
        targets: Array<Record<string, unknown>>;
      };
      expect(data.request_id).not.toBe(failedRequestId);
      expect(data.status).toBe("ready");
      for (const target of data.targets) {
        expect(target.status).toBe("ready");
      }
      const rows = storedAuditRows(db).filter((row) => row.request_id === data.request_id);
      expect(rows).toHaveLength(3);
      for (const item of data.targets) {
        const index = item.index as number;
        const authoring = item.authoring as Record<string, unknown>;
        expect(rows[index]).toMatchObject({
          request_id: data.request_id,
          target_index: index,
          status: "ready",
          candidate_digest: authoring.candidate_digest
        });
      }
    } finally {
      db.close();
    }
  });

  it("审计失败撤回 preview_args/候选/差异，相依项补 DEPENDENCY_BLOCKED 且后续依赖处理不覆盖 retry", async () => {
    const actual = await loadActualAudit();
    mocks.readWikiBytes.mockResolvedValue("---\nallowed_roles: [*]\n---\n# 退款率\n旧正文\n");
    mocks.readAclDeclaration.mockReturnValue({ declared: true, value: ["*"] });
    mocks.getAccessConfig.mockResolvedValue({
      users: [{ id: "user-a", enabled: true, role: "reader" }],
      roles: { reader: { allow: { tools: ["wiki_read"] } } }
    });
    mocks.resolveRoleIds.mockReturnValue({ ok: true, roleIds: ["reader"] });
    mocks.runAuthor.mockImplementation(async (input: Record<string, unknown>) => {
      const target = input.target as { kind: string };
      if (target.kind === "wiki") {
        return readyEngineResult({
          candidate: { markdown: "---\nallowed_roles: [*]\n---\n# 退款率\n新正文\n" },
          next_step: { action: "preview", tool: "gov_wiki_content_apply" },
          authoring: {
            steps: [passedStep({ step_id: "wiki_author" })],
            candidate_digest: "wiki-digest"
          }
        });
      }
      return readyEngineResult({
        candidate: "# 规程草稿",
        next_step: { action: "none" },
        authoring: {
          steps: [passedStep({ step_id: "procedure_author" })],
          candidate_digest: "proc-digest"
        }
      });
    });
    const wikiKey = "sales/refund.md";
    const args = {
      intent: "update",
      targets: [
        { kind: "wiki", wiki_key: wikiKey },
        { kind: "procedure", subject: { kind: "wiki", wiki_key: wikiKey } }
      ],
      materials: { content: "更新退款率说明" }
    };
    const db = new Database(":memory:");
    try {
      prepareAuditTable(db, actual);
      db.exec(
        "CREATE TRIGGER fail_procedure_row BEFORE INSERT ON authoring_runs " +
          "WHEN NEW.target_kind = 'procedure' BEGIN SELECT RAISE(ABORT, 'audit_row_failed'); END;"
      );
      mocks.getOpsDatabase.mockResolvedValue(db);
      const envelope = await invokeConfigPrepare(makeInvocation(args), [wikiGrant()]);
      expect(envelope.ok).toBe(true);
      if (!envelope.ok) return;
      const data = envelope.data as {
        status: string;
        targets: Array<Record<string, unknown>>;
      };
      expect(data.status).toBe("unavailable");
      const wiki = data.targets[0]!;
      const procedure = data.targets[1]!;
      expect(wiki.status).toBe("unavailable");
      expect(wiki.candidate).toBeUndefined();
      expect(wiki.preview_args).toBeUndefined();
      expect(wiki.changes).toEqual([]);
      expect(wiki.error).toEqual({ code: "ops_authoring_audit_unavailable", retryable: true });
      expect(wiki.next_step).toEqual({ action: "retry" });
      expect((wiki.authoring as Record<string, unknown>).candidate_digest).toBe("");
      expect(procedure.status).toBe("unavailable");
      expect(procedure.candidate).toBeUndefined();
      expect(procedure.changes).toEqual([]);
      expect(procedure.findings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "DEPENDENCY_BLOCKED", severity: "blocking" })
        ])
      );
      expect(procedure.error).toEqual({
        code: "ops_authoring_audit_unavailable",
        retryable: true
      });
      expect(procedure.next_step).toEqual({ action: "retry" });
      expect(storedAuditRows(db)).toEqual([]);

      // 对照：移除故障后同场景确实产出 preview_args 并成功写入两行审计。
      db.exec("DROP TRIGGER fail_procedure_row");
      mocks.writeAuthorAudit.mockClear();
      const recovered = await invokeConfigPrepare(makeInvocation(args), [wikiGrant()]);
      expect(recovered.ok).toBe(true);
      if (!recovered.ok) return;
      const recoveredData = recovered.data as {
        status: string;
        targets: Array<Record<string, unknown>>;
      };
      expect(recoveredData.status).toBe("ready");
      expect(recoveredData.targets[0]!.preview_args).toBeTruthy();
      expect(storedAuditRows(db)).toHaveLength(2);
    } finally {
      db.close();
    }
  });

  it("已拒绝项按原生授权结果保留，不因同请求其他组审计失败被改写", async () => {
    const actual = await loadActualAudit();
    const deniedOther = {
      kind: "semantic",
      connection_id: "other",
      schema: "sales",
      table: "orders"
    };
    const procedureTarget = { kind: "procedure", subject: procedureSubject };
    const targets = [deniedOther, SEMANTIC_TARGET, procedureTarget, independentTarget];
    const db = new Database(":memory:");
    try {
      prepareAuditTable(db, actual);
      db.exec(
        "CREATE TRIGGER fail_procedure_row BEFORE INSERT ON authoring_runs " +
          "WHEN NEW.target_index = 2 BEGIN SELECT RAISE(ABORT, 'audit_row_failed'); END;"
      );
      mocks.runAuthor.mockResolvedValue(readyEngineResult());
      mocks.getOpsDatabase.mockResolvedValue(db);
      const envelope = await invokeConfigPrepare(
        makeInvocation({ intent: "create", targets, materials: { description: "草稿" } }),
        [semanticWriteGrant()]
      );
      expect(envelope.ok).toBe(true);
      if (!envelope.ok) return;
      const data = envelope.data as {
        request_id: string;
        status: string;
        targets: Array<Record<string, unknown>>;
      };
      expect(data.status).toBe("partial");
      expect(data.targets[0]!.status).toBe("denied");
      expect(data.targets[0]!.error).toMatchObject({
        code: "ops_grant_unmatched",
        retryable: false
      });
      expect(data.targets[0]!.reasons).toContain("connection_out_of_scope");
      expect(data.targets[0]!.candidate).toBeUndefined();
      expect(data.targets[1]!.status).toBe("unavailable");
      expect(data.targets[2]!.status).toBe("unavailable");
      expect(data.targets[3]!.status).toBe("ready");
      expect(storedAuditRows(db)).toEqual([
        {
          request_id: data.request_id,
          target_index: 3,
          status: "ready",
          candidate_digest: "engine-digest-1"
        }
      ]);
    } finally {
      db.close();
    }
  });

  it("审计库整体不可用撤回全部已执行组，不补写且相依项标 DEPENDENCY_BLOCKED", async () => {
    mocks.getOpsDatabase.mockRejectedValue(new Error("audit store down"));
    const procedureTarget = { kind: "procedure", subject: procedureSubject };
    const envelope = await invokeConfigPrepare(
      makeInvocation({
        intent: "create",
        targets: [SEMANTIC_TARGET, procedureTarget, independentTarget],
        materials: { description: "草稿" }
      }),
      [semanticWriteGrant()]
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const data = envelope.data as {
      status: string;
      targets: Array<Record<string, unknown>>;
    };
    expect(data.status).toBe("unavailable");
    for (const target of data.targets) {
      expect(target.status).toBe("unavailable");
      expect(target.candidate).toBeUndefined();
      expect(target.changes).toEqual([]);
      expect(target.preview_args).toBeUndefined();
      expect(target.next_step).toEqual({ action: "retry" });
      expect(target.error).toEqual({ code: "ops_authoring_audit_unavailable", retryable: true });
      expect((target.authoring as Record<string, unknown>).candidate_digest).toBe("");
    }
    const procedure = data.targets.find((item) => item.kind === "procedure")!;
    expect(procedure.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "DEPENDENCY_BLOCKED", severity: "blocking" })
      ])
    );
    expect(procedure.next_step).toEqual({ action: "retry" });
    expect(mocks.writeAuthorAudit).not.toHaveBeenCalled();
  });
});
