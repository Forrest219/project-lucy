/**
 * REQ-0375 返工 — 过期 v2 计划拒绝 & 语义预览不重读文件。
 *
 * 覆盖：
 * - `verifyAuthoringPlanBinding` 核验当前 `authorRevision()` 与 `rulesDigest()`：
 *   换版、规则摘要更新、运行时制品不可用（抛错 / unavailable）均拒绝旧 v2；
 *   当前值一致时接受；v1 计划（无 `authoring`）不核验当前修订；
 * - 语义预览只依据 `target.before.files` 中 Overlay 自身的 `contentHash` 判定存量：
 *   空字符串 SHA-256 视为缺失；跳过 `_schema/` Manifest；`base_version` 取 Overlay
 *   自身摘要；不访问磁盘（projectRoot 指向不存在路径亦不影响结果）。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  revision: "20261229.8",
  rulesDigest: "rules-digest-v1",
  revisionImpl: null as null | (() => string),
  rulesDigestImpl: null as null | (() => string),
  authorCalls: [] as any[]
}));

vi.mock("../authoring-engine.js", () => ({
  executeAuthoring: vi.fn(() => {
    throw new Error("executeAuthoring must not be called directly");
  }),
  authorRevision: () => (hoisted.revisionImpl ? hoisted.revisionImpl() : hoisted.revision),
  rulesDigest: () => (hoisted.rulesDigestImpl ? hoisted.rulesDigestImpl() : hoisted.rulesDigest)
}));

vi.mock("../authoring-pool.js", () => ({
  runAuthor: async (input: any) => {
    hoisted.authorCalls.push(input);
    return {
      status: "ready",
      authoring: {
        revision: hoisted.revision,
        rules_digest: hoisted.rulesDigest,
        checks_applied: 1,
        steps: [
          {
            step_id: "semantic_author",
            result: "passed",
            checks_applied: 1,
            findings_count: 0,
            duration_ms: 1
          }
        ]
      },
      findings: []
    };
  }
}));

import {
  candidateDigestOf,
  computeAuthoringDigest,
  requestFingerprintOf,
  runDirectAuthoringPreview,
  sha256Hex,
  verifyAuthoringPlanBinding
} from "../authoring-preview";

const TOOL = "gov_schema_manifest_apply";
const TARGET = {
  id: "conn_a:s1:orders",
  connectionId: "conn_a",
  payload: {
    connectionId: "conn_a",
    schemaName: "s1",
    table: "orders",
    yaml: "name: orders\n"
  }
};

function planBase() {
  return {
    planId: "plan_stale",
    toolName: TOOL,
    actor: "ops_agent",
    delegatedFrom: null,
    perTarget: [TARGET]
  };
}

function v2Plan(overrides: { revision?: string; rules_digest?: string } = {}) {
  const base = planBase();
  const bindingWithoutDigest = {
    plan_schema_version: 2 as const,
    request_id: "auth_stale",
    revision: overrides.revision ?? hoisted.revision,
    rules_digest: overrides.rules_digest ?? hoisted.rulesDigest,
    request_fingerprint: requestFingerprintOf(base),
    per_target: [
      {
        id: TARGET.id,
        candidate_digest: candidateDigestOf(TARGET.payload),
        status: "ready",
        findings_digest: "fd"
      }
    ]
  };
  return {
    ...base,
    authoring: {
      ...bindingWithoutDigest,
      authoring_digest: computeAuthoringDigest(bindingWithoutDigest)
    }
  };
}

const auditOk = () => true;

describe("verifyAuthoringPlanBinding — 当前修订/规则摘要核验", () => {
  beforeEach(() => {
    hoisted.revision = "20261229.8";
    hoisted.rulesDigest = "rules-digest-v1";
    hoisted.revisionImpl = null;
    hoisted.rulesDigestImpl = null;
    hoisted.authorCalls = [];
  });

  it("当前修订与规则摘要一致时接受 v2 计划", () => {
    expect(verifyAuthoringPlanBinding(v2Plan(), auditOk)).toEqual({ ok: true });
  });

  it("v1 计划不核验当前修订（即使制品不可用也通过）", () => {
    hoisted.revisionImpl = () => {
      throw new Error("unavailable");
    };
    hoisted.rulesDigestImpl = () => "";
    expect(verifyAuthoringPlanBinding(planBase(), () => false)).toEqual({ ok: true });
  });

  it("不兼容换版后拒绝旧 v2 计划", () => {
    hoisted.revision = "20261230.1";
    expect(verifyAuthoringPlanBinding(v2Plan({ revision: "20261229.8" }), auditOk)).toEqual({
      ok: false,
      code: "ops_plan_authoring_mismatch",
      reason: "authoring_revision_mismatch"
    });
  });

  it("规则摘要更新后拒绝旧 v2 计划", () => {
    hoisted.rulesDigest = "rules-digest-v2";
    expect(verifyAuthoringPlanBinding(v2Plan({ rules_digest: "rules-digest-v1" }), auditOk)).toEqual({
      ok: false,
      code: "ops_plan_authoring_mismatch",
      reason: "authoring_rules_digest_mismatch"
    });
  });

  it("当前修订不可用（抛错或 unavailable）时 fail-closed 拒绝旧 v2", () => {
    const plan = v2Plan();
    hoisted.revisionImpl = () => {
      throw new Error("artifact missing");
    };
    expect(verifyAuthoringPlanBinding(plan, auditOk)).toEqual({
      ok: false,
      code: "ops_plan_authoring_mismatch",
      reason: "authoring_revision_mismatch"
    });
    hoisted.revisionImpl = () => "unavailable";
    expect(verifyAuthoringPlanBinding(plan, auditOk)).toEqual({
      ok: false,
      code: "ops_plan_authoring_mismatch",
      reason: "authoring_revision_mismatch"
    });
  });

  it("当前规则摘要不可用（抛错或空串）时 fail-closed 拒绝旧 v2", () => {
    const plan = v2Plan();
    hoisted.rulesDigestImpl = () => {
      throw new Error("rules digest unavailable");
    };
    expect(verifyAuthoringPlanBinding(plan, auditOk)).toEqual({
      ok: false,
      code: "ops_plan_authoring_mismatch",
      reason: "authoring_rules_digest_mismatch"
    });
    hoisted.rulesDigestImpl = () => "";
    expect(verifyAuthoringPlanBinding(plan, auditOk)).toEqual({
      ok: false,
      code: "ops_plan_authoring_mismatch",
      reason: "authoring_rules_digest_mismatch"
    });
  });
});

describe("语义预览 — 仅从 before.files 判断 Overlay 存量（不重读磁盘）", () => {
  beforeEach(() => {
    hoisted.revision = "20261229.8";
    hoisted.rulesDigest = "rules-digest-v1";
    hoisted.revisionImpl = null;
    hoisted.rulesDigestImpl = null;
    hoisted.authorCalls = [];
  });

  async function runSemantic(options: {
    action?: string;
    versionId?: string;
    before?: unknown;
  }) {
    const result = await runDirectAuthoringPreview({
      // 指向不存在的目录：若实现尝试 fs 探查则无法命中存量。
      projectRoot: "/nonexistent/lucy-content-root",
      actor: "ops_agent",
      delegatedFrom: null,
      toolName: "gov_source_semantic_apply",
      planId: "plan_semantic",
      request: { dry_run: true },
      perTarget: [
        {
          id: "conn_a:s1:orders",
          connectionId: "conn_a",
          payload: {
            connectionId: "conn_a",
            schema: "s1",
            table: "orders",
            action: options.action ?? "import",
            yaml: "grain:\n  - order_id\n",
            ...(options.versionId ? { versionId: options.versionId } : {})
          },
          before: options.before
        }
      ],
      now: () => 0
    });
    return {
      result,
      call: hoisted.authorCalls[hoisted.authorCalls.length - 1]!
    };
  }

  it("Overlay 非空哈希 → update，base_version 取 Overlay 自身摘要而非 Manifest", async () => {
    const { result, call } = await runSemantic({
      before: {
        files: [
          { filePath: "semantic-layer/conn_a/_schema/s1.yaml", contentHash: "manifest-hash" },
          { filePath: "semantic-layer/conn_a/orders.yaml", contentHash: "overlay-hash" }
        ]
      }
    });
    expect(result.ok).toBe(true);
    expect(call.intent).toBe("update");
    expect(call.base_version).toBe("overlay-hash");
    expect(call.target).toEqual({
      kind: "semantic",
      connection_id: "conn_a",
      schema: "s1",
      table: "orders"
    });
  });

  it("Overlay 哈希为空字符串 SHA-256 → 缺失，create 且不带 base_version", async () => {
    const emptyHash = sha256Hex("");
    const { result, call } = await runSemantic({
      before: {
        files: [
          { filePath: "semantic-layer/conn_a/_schema/s1.yaml", contentHash: "manifest-hash" },
          { filePath: "semantic-layer/conn_a/orders.yaml", contentHash: emptyHash }
        ]
      }
    });
    expect(result.ok).toBe(true);
    expect(call.intent).toBe("create");
    expect(call.base_version).toBeUndefined();
  });

  it("跳过 _schema/ 文件：仅有 Manifest 时视为 Overlay 缺失", async () => {
    const { result, call } = await runSemantic({
      before: {
        files: [
          { filePath: "semantic-layer/conn_a/_schema/s1.yaml", contentHash: "manifest-hash" }
        ]
      }
    });
    expect(result.ok).toBe(true);
    expect(call.intent).toBe("create");
    expect(call.base_version).toBeUndefined();
  });

  it("before 缺失或非目标表路径 → create，不误取其他文件哈希", async () => {
    const { result, call } = await runSemantic({
      before: {
        files: [
          { filePath: "semantic-layer/conn_a/refunds.yaml", contentHash: "other-overlay-hash" }
        ]
      }
    });
    expect(result.ok).toBe(true);
    expect(call.intent).toBe("create");
    expect(call.base_version).toBeUndefined();
  });

  it("restore 保持 review 与 versionId 作为 base_version", async () => {
    const { result, call } = await runSemantic({
      action: "restore",
      versionId: "ver-7",
      before: {
        files: [{ filePath: "semantic-layer/conn_a/orders.yaml", contentHash: "overlay-hash" }]
      }
    });
    expect(result.ok).toBe(true);
    expect(call.intent).toBe("review");
    expect(call.base_version).toBe("ver-7");
  });
});
