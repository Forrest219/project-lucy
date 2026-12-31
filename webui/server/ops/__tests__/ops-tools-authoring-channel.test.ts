import { resolveSemanticInstanceId } from "../../semantic-instance.js";
/**
 * REQ-0375 v0.5 — `ops-tools` 服务端传递层回归：
 * - 准备结果 `next_step.tool` 按调用 profile 投影（canonical → gov_*，legacy → 旧名）；
 * - 直接预览把 signal / instance / policyGeneration 透传给批处理选项；
 * - 准备调用原样接收服务端 signal / profile。
 */

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { opsOk } from "../ops-envelope.js";

const mocks = vi.hoisted(() => ({
  runOpsPreview: vi.fn(),
  runOpsCommit: vi.fn(),
  invokeConfigPrepare: vi.fn()
}));

vi.mock("../ops-batch.js", async (importActual) => {
  const actual = await importActual<typeof import("../ops-batch.js")>();
  return {
    ...actual,
    runOpsPreview: (...args: unknown[]) => mocks.runOpsPreview(...args),
    runOpsCommit: (...args: unknown[]) => mocks.runOpsCommit(...args)
  };
});

vi.mock("../authoring-prepare.js", async (importActual) => {
  const actual = await importActual<typeof import("../authoring-prepare.js")>();
  return {
    ...actual,
    invokeConfigPrepare: (...args: unknown[]) => mocks.invokeConfigPrepare(...args)
  };
});

vi.mock("../../proxy/acl.js", async (importActual) => {
  const actual = await importActual<typeof import("../../proxy/acl.js")>();
  return {
    ...actual,
    getPolicyRuntimeStatus: () => ({
      policyVersion: "pv-1",
      degradedGlobal: false,
      degradedAgents: [],
      issues: [],
      accessConfigDigest: "digest-1",
      sourceMapVersion: "sm-1",
      enabledTablesDigest: "et-1"
    })
  };
});

import { createSnapshotOpsAuthority, invokeOpsTool } from "../ops-tools.js";

const SNAPSHOT = `roles:
  config_a:
    allow:
      ops:
        - tools:
            - lucy_ops_source_import
          asset_kinds:
            - semantic
          connections:
            - shop
users:
  - id: a
    enabled: true
    roles:
      - config_a
    tokens:
      - value: local-test-credential
defaults:
  deny_tools: []
`;

const KTX_YAML = `connections:
  shop:
    driver: duckdb
    schemas:
      - s1
    enabled_tables:
      - orders
`;

let projectRoot: string;

beforeAll(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-ops-tools-authoring-channel-"));
  await resolveSemanticInstanceId(projectRoot);
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
});

afterAll(async () => {
  await rm(projectRoot, { recursive: true, force: true });
});

beforeEach(() => {
  mocks.runOpsPreview.mockReset();
  mocks.runOpsCommit.mockReset();
  mocks.invokeConfigPrepare.mockReset();
});

function authority() {
  return { ...createSnapshotOpsAuthority({ raw: SNAPSHOT, revokedTokenHashes: [] }), authoringGeneration: () => "pv-1+digest-1" };
}

function prepareInvocation(profile?: "canonical" | "legacy", signal?: AbortSignal) {
  return {
    toolName: "gov_config_prepare",
    args: {
      intent: "review",
      targets: [{ kind: "semantic", connection_id: "shop", schema: "s1", table: "orders" }]
    },
    userId: "a",
    projectRoot,
    authority: authority(),
    ...(profile === undefined ? {} : { profile }),
    ...(signal === undefined ? {} : { signal })
  };
}

describe("REQ-0375 v0.5 ops-tools 作者通道", () => {
  it.each(["legacy", "canonical"] as const)("将 %s 和外部取消信号交给准备处理器", async profile => {
    const signal = new AbortController().signal;
    mocks.invokeConfigPrepare.mockResolvedValue(opsOk({ targets: [] }));
    const result = await invokeOpsTool(prepareInvocation(profile, signal));
    expect(mocks.invokeConfigPrepare).toHaveBeenCalledWith(
      expect.objectContaining({ profile, signal }),
      expect.any(Array)
    );
    expect(result).toEqual(opsOk({ targets: [] }));
  });

  it("只读准备的控制面不可用不复用写者码，也不提示写幂等键", async () => {
    mocks.invokeConfigPrepare.mockResolvedValue({
      ok: false,
      error: {
        code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
        message: "配置服务暂不可用",
        detail: { retryable: true, idempotency_key: "must-not-leak" }
      }
    });
    const result = await invokeOpsTool(prepareInvocation("legacy"));
    expect(result).toEqual({
      ok: false,
      error: {
        code: "control_plane_unavailable",
        message: expect.any(String),
        detail: { retryable: true }
      }
    });
    expect(JSON.stringify(result)).not.toContain("idempotency_key");
  });

  it("直接预览把 signal / instance / policyGeneration 透传批处理选项", async () => {
    mocks.runOpsPreview.mockResolvedValue(opsOk({ plan_id: "p1", confirm_digest: "c1" }));
    const controller = new AbortController();
    const result = await invokeOpsTool({
      toolName: "lucy_ops_source_import",
      args: {
        dry_run: true,
        targets: [{
          connectionId: "shop",
          schema: "s1",
          table: "orders",
          yaml: "grain:\n  - id\n"
        }]
      },
      userId: "a",
      projectRoot,
      authority: authority(),
      profile: "legacy",
      signal: controller.signal
    });
    expect(result).toEqual(opsOk({ plan_id: "p1", confirm_digest: "c1" }));
    expect(mocks.runOpsPreview).toHaveBeenCalledTimes(1);
    const options = mocks.runOpsPreview.mock.calls[0]![0] as Record<string, unknown>;
    expect(options.signal).toBe(controller.signal);
    expect(options.instance).toBe(
      await resolveSemanticInstanceId(projectRoot)
    );
    expect(options.policyGeneration).toBe("pv-1+digest-1");
  });
});
