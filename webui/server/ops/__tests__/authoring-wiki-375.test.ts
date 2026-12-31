import { resolveSemanticInstanceId } from "../../semantic-instance.js";
/**
 * REQ-0375 SC-05 — ready Wiki 维护预览返回真实 expected_version 与机器可用参数指引。
 *
 * 覆盖：授权读回同原件的 ready 更新返回预览参数；
 * 无读通道 / 对象 ACL 拒绝 / 版本冲突 / 越界 / 最终复核漂移与 create 不返回或泄露预览参数；
 * 指引中的 expected_version 与 gov_wiki_content_apply 的真实版本算法及入参 schema 一致，
 * 且不复制完整正文。全部为合成数据，不触达外部服务。
 */

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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

import { invokeConfigPrepare as prepare } from "../authoring-prepare";
import { parseContentTargets } from "../wiki-adapter";
import { wikiContentHash } from "../../wiki-hash";

type TestInvocation = OpsToolInvocation & { signal?: AbortSignal; profile?: "canonical" | "legacy" };

const WIKI_KEY = "sales/refund.md";
const ORIGINAL =
  "---\nallowed_roles: [*]\n---\n# 退款率口径\n旧正文：实收金额与退款金额占比。\n";
const CANDIDATE =
  "---\nallowed_roles: [*]\n---\n# 退款率口径\n新正文：退款金额占实收金额，分母为零返回空值。\n";
const MODIFIED = ORIGINAL + "并发修改：不得在指引中泄露。";
const FRESH_BODY = "新正文：退款金额占实收金额，分母为零返回空值。";

function wikiWriteGrant(wikiKeys: string[] = [WIKI_KEY]): OpsGrant {
  return {
    tools: ["gov_wiki_content_apply"],
    asset_kinds: ["wiki"],
    wiki_keys: wikiKeys
  };
}

function readyEngineResult(overrides: Record<string, unknown> = {}) {
  return {
    status: "ready",
    candidate: CANDIDATE,
    changes: [{ item: WIKI_KEY, action: "update", field: "content" }],
    findings: [],
    next_step: { action: "preview", tool: "gov_wiki_content_apply" },
    authoring: {
      steps: [
        {
          step_id: "wiki_author",
          rules_digest: "rules-digest-1",
          result: "passed",
          checks_applied: 3,
          findings_count: 0,
          duration_ms: 2
        }
      ],
      candidate_digest: "wiki-digest-1",
      findings_total: 0
    },
    ...overrides
  };
}

function invokeConfigPrepare(
  args: Record<string, unknown>,
  grants: readonly OpsGrant[],
  options: {
    profile?: "canonical" | "legacy";
    freshGrants?: readonly OpsGrant[];
    projectRoot: string;
  }
) {
  const invocation: TestInvocation = {
    toolName: "gov_config_prepare",
    args,
    userId: "user-b",
    projectRoot: options.projectRoot,
    ...(options.profile ? { profile: options.profile } : {})
  };
  return prepare(
    {
      ...invocation,
      authority: {
        authoringGeneration: () => "policy-1+digest-1",
        authenticateToken: async () => null,
        governanceSnapshot: async () => mocks.getAccessConfig(),
        resolveActor: async () => ({
          ok: true as const,
          context: {
            actor: "user-b",
            delegatedFrom: null,
            grants: [...(options.freshGrants ?? grants)]
          }
        })
      }
    },
    grants
  );
}

let fixtureRoot = "";

beforeAll(async () => {
  fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-authoring-wiki-375-"));
  await resolveSemanticInstanceId(fixtureRoot);
});

afterAll(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

beforeEach(() => {
  mocks.runAuthor.mockReset();
  mocks.runAuthor.mockResolvedValue(readyEngineResult());
  mocks.writeAuthorAudit.mockReset();
  mocks.hasAuthorAudit.mockReset();
  mocks.hasAuthorAudit.mockReturnValue(true);
  mocks.getOpsDatabase.mockReset();
  mocks.getOpsDatabase.mockResolvedValue({transaction: (fn: () => void) => fn});
  mocks.invokeSemanticReadTool.mockReset();
  mocks.readWikiBytes.mockReset();
  mocks.readWikiBytes.mockResolvedValue(ORIGINAL);
  mocks.readAclDeclaration.mockReset();
  mocks.readAclDeclaration.mockReturnValue({ declared: true, value: ["*"] });
  mocks.getAccessConfig.mockReset();
  mocks.getAccessConfig.mockResolvedValue({
    users: [{ id: "user-b", enabled: true, role: "wiki-writer" }],
    roles: { "wiki-writer": { allow: { tools: ["wiki_read"] } } }
  });
  mocks.resolveRoleIds.mockReset();
  mocks.resolveRoleIds.mockReturnValue({ ok: true, roleIds: ["wiki-writer"] });
  mocks.getPolicyRuntimeStatus.mockReset();
  mocks.getPolicyRuntimeStatus.mockReturnValue({
    policyVersion: "policy-1",
    accessConfigDigest: "digest-1"
  });
});

describe("REQ-0375 Wiki 维护预览 expected_version 指引", () => {
  it("已授权读回同原件的 ready 更新返回真实版本与机器可用参数，且不回显正文", async () => {
    const grants = [wikiWriteGrant()];
    const envelope = await invokeConfigPrepare(
      {
        intent: "update",
        targets: [{ kind: "wiki", wiki_key: WIKI_KEY }],
        materials: { content: "退款率口径说明" }
      },
      grants,
      { projectRoot: fixtureRoot }
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const target = (envelope.data as {
      targets: Array<Record<string, unknown>>;
    }).targets[0]!;
    expect(target.status).toBe("ready");
    // next_step 形状保持冻结，不塞入额外字段。
    expect(target.next_step).toEqual({
      action: "preview",
      tool: "gov_wiki_content_apply"
    });

    const expected = wikiContentHash(ORIGINAL);
    expect(expected).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(target.preview_args).toEqual({
      tool: "gov_wiki_content_apply",
      args: {
        operation: "upload",
        targets: [{ key: WIKI_KEY, expected_version: expected }],
        dry_run: true
      },
      candidate: { source: "candidate", target: "args.targets[0].markdown" }
    });

    // 指引不含任何完整正文或原件敏感文本。
    const guidanceText = JSON.stringify(target.preview_args);
    expect(guidanceText).not.toContain("旧正文");
    expect(guidanceText).not.toContain("新正文");
    expect(guidanceText).not.toContain(FRESH_BODY);
    expect(guidanceText).not.toContain("allowed_roles");

    // 真实版本算法与 gov_wiki_content_apply 入参 schema 可直接接受该指引。
    const previewArgs = (target.preview_args as {
      args: { operation: string; targets: Array<Record<string, unknown>>; dry_run: boolean };
    }).args;
    const parsed = parseContentTargets({
      ...previewArgs,
      targets: [{ ...previewArgs.targets[0], markdown: CANDIDATE }]
    });
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      key: WIKI_KEY,
      operation: "upload",
      expected,
      markdown: CANDIDATE
    });

    // legacy 会话同样投影到同名工具并给出一致指引。
    const legacy = await invokeConfigPrepare(
      {
        intent: "update",
        targets: [{ kind: "wiki", wiki_key: WIKI_KEY }],
        materials: { content: "退款率口径说明" }
      },
      grants,
      { projectRoot: fixtureRoot, profile: "legacy" }
    );
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    const legacyTarget = (legacy.data as {
      targets: Array<Record<string, unknown>>;
    }).targets[0]!;
    expect(legacyTarget.next_step).toEqual({
      action: "preview",
      tool: "gov_wiki_content_apply"
    });
    expect(legacyTarget.preview_args).toEqual(target.preview_args);
  });

  it("base_version 传入真实 sha256: 版本时视同当前原件而非冲突", async () => {
    const grants = [wikiWriteGrant()];
    const envelope = await invokeConfigPrepare(
      {
        intent: "update",
        targets: [{ kind: "wiki", wiki_key: WIKI_KEY }],
        materials: { content: "退款率口径说明" },
        base_version: wikiContentHash(ORIGINAL)
      },
      grants,
      { projectRoot: fixtureRoot }
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const target = (envelope.data as {
      targets: Array<Record<string, unknown>>;
    }).targets[0]!;
    expect(target.status).toBe("ready");
    expect(target.preview_args).toMatchObject({
      args: {
        targets: [{ key: WIKI_KEY, expected_version: wikiContentHash(ORIGINAL) }]
      }
    });
  });

  it("无读通道时不追加指引且不泄露版本与原件", async () => {
    mocks.getAccessConfig.mockResolvedValue({
      users: [{ id: "user-b", enabled: true, role: "wiki-writer" }],
      roles: { "wiki-writer": { allow: { tools: [] } } }
    });
    const grants = [wikiWriteGrant()];
    const envelope = await invokeConfigPrepare(
      {
        intent: "update",
        targets: [{ kind: "wiki", wiki_key: WIKI_KEY }],
        materials: { content: "退款率口径说明" }
      },
      grants,
      { projectRoot: fixtureRoot }
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const target = (envelope.data as {
      targets: Array<Record<string, unknown>>;
    }).targets[0]!;
    expect(target.status).toBe("needs_review");
    expect(target.preview_args).toBeUndefined();
    expect(target.next_step).not.toMatchObject({ action: "preview" });
    expect(JSON.stringify(envelope.data)).not.toContain(wikiContentHash(ORIGINAL));
    expect(JSON.stringify(envelope.data)).not.toContain("旧正文");
    expect(mocks.readWikiBytes).not.toHaveBeenCalled();
  });

  it("对象 ACL 拒绝读取时不追加指引且不泄露原件", async () => {
    mocks.readAclDeclaration.mockReturnValue({ declared: true, value: ["finance"] });
    const grants = [wikiWriteGrant()];
    const envelope = await invokeConfigPrepare(
      {
        intent: "update",
        targets: [{ kind: "wiki", wiki_key: WIKI_KEY }],
        materials: { content: "退款率口径说明" }
      },
      grants,
      { projectRoot: fixtureRoot }
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const target = (envelope.data as {
      targets: Array<Record<string, unknown>>;
    }).targets[0]!;
    expect(target.status).toBe("needs_review");
    expect(target.preview_args).toBeUndefined();
    expect(target.next_step).not.toMatchObject({ action: "preview" });
    expect(JSON.stringify(envelope.data)).not.toContain(wikiContentHash(ORIGINAL));
    expect(JSON.stringify(envelope.data)).not.toContain("旧正文");
  });

  it("版本冲突时不追加指引、不泄露当前版本", async () => {
    const grants = [wikiWriteGrant()];
    const staleVersion = "sha256:" + "0".repeat(64);
    const envelope = await invokeConfigPrepare(
      {
        intent: "update",
        targets: [{ kind: "wiki", wiki_key: WIKI_KEY }],
        materials: { content: "退款率口径说明" },
        base_version: staleVersion
      },
      grants,
      { projectRoot: fixtureRoot }
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    const target = (envelope.data as {
      targets: Array<Record<string, unknown>>;
    }).targets[0]!;
    expect(target.status).toBe("needs_review");
    expect(target.preview_args).toBeUndefined();
    expect((target.next_step as { missing?: string[] }).missing).toContain("base_version");
    const serialized = JSON.stringify(envelope.data);
    expect(serialized).not.toContain(wikiContentHash(ORIGINAL));
    expect(serialized).not.toContain("旧正文");
  });

  it("越界 Wiki 键整批拒绝且不探查、不返回指引或版本", async () => {
    const envelope = await invokeConfigPrepare(
      {
        intent: "update",
        targets: [{ kind: "wiki", wiki_key: WIKI_KEY }],
        materials: { content: "退款率口径说明" }
      },
      [wikiWriteGrant(["sales/other.md"])],
      { projectRoot: fixtureRoot }
    );
    expect(envelope.ok).toBe(false);
    if (envelope.ok) return;
    expect(envelope.error.code).toBe("ops_grant_unmatched");
    expect(JSON.stringify(envelope)).not.toContain(WIKI_KEY);
    expect(JSON.stringify(envelope)).not.toContain(wikiContentHash(ORIGINAL));
    expect(mocks.readWikiBytes).not.toHaveBeenCalled();
    expect(mocks.runAuthor).not.toHaveBeenCalled();
  });

  it("返回前读回原件漂移时拒绝并丢弃指引", async () => {
    mocks.readWikiBytes
      .mockResolvedValueOnce(ORIGINAL)
      .mockResolvedValueOnce(MODIFIED);
    const grants = [wikiWriteGrant()];
    const envelope = await invokeConfigPrepare(
      {
        intent: "update",
        targets: [{ kind: "wiki", wiki_key: WIKI_KEY }],
        materials: { content: "退款率口径说明" }
      },
      grants,
      { projectRoot: fixtureRoot }
    );
    expect(envelope.ok).toBe(false);
    if (envelope.ok) return;
    expect(envelope.error.code).toBe("ops_grant_unmatched");
    expect((envelope.error.detail as { reasons?: string[] }).reasons).toContain(
      "read_authorization_changed"
    );
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain(wikiContentHash(ORIGINAL));
    expect(serialized).not.toContain("旧正文");
    expect(serialized).not.toContain("并发修改");
  });

  it("返回前撤权拒绝并丢弃指引", async () => {
    const grants = [wikiWriteGrant()];
    const envelope = await invokeConfigPrepare(
      {
        intent: "update",
        targets: [{ kind: "wiki", wiki_key: WIKI_KEY }],
        materials: { content: "退款率口径说明" }
      },
      grants,
      { projectRoot: fixtureRoot, freshGrants: [] }
    );
    expect(envelope.ok).toBe(false);
    if (envelope.ok) return;
    expect(envelope.error.code).toBe("ops_grant_unmatched");
    expect(JSON.stringify(envelope)).not.toContain(wikiContentHash(ORIGINAL));
    expect(JSON.stringify(envelope)).not.toContain("旧正文");
  });

  it("create 与非 ready 候选不追加维护预览指引", async () => {
    const grants = [wikiWriteGrant()];
    const created = await invokeConfigPrepare(
      {
        intent: "create",
        targets: [{ kind: "wiki", wiki_key: WIKI_KEY }],
        materials: { content: "退款率口径说明" }
      },
      grants,
      { projectRoot: fixtureRoot }
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const createdTarget = (created.data as {
      targets: Array<Record<string, unknown>>;
    }).targets[0]!;
    expect(createdTarget.preview_args).toBeUndefined();

    mocks.runAuthor.mockResolvedValue(
      readyEngineResult({
        status: "needs_review",
        findings: [
          {
            code: "MISSING_BODY_TEXT",
            severity: "blocking",
            rule_id: "WIKI_BODY",
            message: "正文缺少必需说明。"
          }
        ],
        next_step: { action: "fix_candidate" }
      })
    );
    const review = await invokeConfigPrepare(
      {
        intent: "update",
        targets: [{ kind: "wiki", wiki_key: WIKI_KEY }],
        materials: { content: "退款率口径说明" }
      },
      grants,
      { projectRoot: fixtureRoot }
    );
    expect(review.ok).toBe(true);
    if (!review.ok) return;
    const reviewTarget = (review.data as {
      targets: Array<Record<string, unknown>>;
    }).targets[0]!;
    expect(reviewTarget.status).toBe("needs_review");
    expect(reviewTarget.preview_args).toBeUndefined();
  });
});
