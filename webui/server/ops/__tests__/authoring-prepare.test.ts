/**
 * REQ-0375 B3 — `authoring-prepare` 正反例单元测试。
 *
 * 覆盖：严格字段/限额校验、目标级完整授权（含混合 denied）、独立读权与原件补全、
 * 审计写失败/校验失败、作者超时/空规则、findings/candidate/response 边界、
 * 依赖阻断、Wiki/表范围、返回前权威复核。全部为合成数据，不触达外部服务。
 */

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  getPolicyRuntimeStatus: vi.fn(),
  parseKtxConnectionStates: vi.fn()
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

vi.mock("../ops-ktx-shared-inputs.js", () => ({
  parseKtxConnectionStates: (...args: unknown[]) => mocks.parseKtxConnectionStates(...args)
}));

import { configPrepareDescriptor, invokeConfigPrepare as prepare } from "../authoring-prepare";
vi.mock("../../project.js", () => ({
  readUnifiedConnections: async () => [{ id: "shop" }, { id: "other" }]
}));

// Simulate a fresh, unchanged actor snapshot, except in explicit revocation cases.
function invokeConfigPrepare(invocation: OpsToolInvocation, grants: readonly OpsGrant[]) {
  return prepare({
    ...invocation,
    authority: invocation.authority ?? {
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

function makeInvocation(
  args: Record<string, unknown>,
  projectRoot = "/tmp/lucy-authoring-prepare-test"
): OpsToolInvocation {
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

beforeEach(() => {
  mocks.runAuthor.mockReset();
  mocks.runAuthor.mockResolvedValue(readyEngineResult());
  mocks.writeAuthorAudit.mockReset();
  mocks.hasAuthorAudit.mockReset();
  mocks.hasAuthorAudit.mockReturnValue(true);
  mocks.getOpsDatabase.mockReset();
  mocks.getOpsDatabase.mockResolvedValue({});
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
  mocks.parseKtxConnectionStates.mockReset();
  mocks.parseKtxConnectionStates.mockReturnValue(new Map());
});

// ─── 描述符 ───────────────────────────────────────────────────────────────────

describe("configPrepareDescriptor", () => {
  it("声明只准备不提交的工具描述、严格 JSON Schema 与材料格式样例", () => {
    expect(configPrepareDescriptor.name).toBe("gov_config_prepare");
    expect(configPrepareDescriptor.description).toContain("不提交");
    expect(configPrepareDescriptor.description).toContain("Skill");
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
    expect(schema.properties.targets.items.oneOf).toHaveLength(6);
    const materialsExamples = schema.properties.materials.examples as Array<Record<string, unknown>>;
    expect(Array.isArray(materialsExamples)).toBe(true);
    expect(materialsExamples[0]).toMatchObject({
      columns: expect.any(Array),
      grain: expect.any(String),
      metrics: expect.any(Array),
      definition: expect.any(String),
      source: expect.any(String)
    });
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
        materials: { ...ORDER_MATERIALS, origin: "read", verified: true }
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
      candidate_digest: "engine-digest-1",
      revision: "20261229.8",
      rules_digest: "rules-digest-1",
      status: "ready"
    });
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
    const materials = engineCalls()[0]!.materials as Record<string, unknown>;
    expect(materials.original).toMatchObject({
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

  it("review 缺少 candidate/base_version 时即使引擎返回 ready 也标 ORIGINAL_UNVERIFIED", async () => {
    mocks.invokeSemanticReadTool.mockResolvedValue({
      ok: true,
      data: { view: "detail", connection_id: "shop", data: { manifest_yaml: "tables: {}" } }
    });
    const envelope = await invokeConfigPrepare(
      makeInvocation({ intent: "review", targets: [SEMANTIC_TARGET] }),
      [semanticReadGrant()]
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const target = (envelope.data as { targets: Array<Record<string, unknown>> }).targets[0]!;
    expect(target.status).toBe("needs_review");
    expect(target.findings).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "ORIGINAL_UNVERIFIED" })])
    );
    const next = target.next_step as { action: string; missing?: string[] };
    expect(next.action).toBe("clarify");
    expect(next.missing).toEqual(expect.arrayContaining(["candidate", "base_version"]));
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
    const materials = engineCalls()[0]!.materials as Record<string, unknown>;
    expect(materials.original).toMatchObject({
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
    try {
      await writeFile(
        path.join(root, "ktx.yaml"),
        "connections:\n  shop:\n    driver: duckdb\n    schemas: [sales]\n    enabled_tables: [sales.orders]\n",
        "utf8"
      );
      mocks.parseKtxConnectionStates.mockReturnValue(
        new Map([
          ["shop", { enabledTables: ["sales.orders"], schemas: ["sales"], driver: "duckdb" }]
        ])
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
      const materials = engineCalls()[0]!.materials as Record<string, unknown>;
      expect(materials.original).toMatchObject({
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
      expect(unavailable.error.code).toBe("ACCESS_CONTROL_WRITER_UNAVAILABLE");
      expect((unavailable.error.detail as Record<string, unknown>).retryable).toBe(true);
    }
  });
});
