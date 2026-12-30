/**
 * REQ-0235 D2 (SC-03 / SC-04) — detail-grain 异常三分区、外层响应契约与审计分类。
 *
 * 覆盖：
 * - SC-03 Arm 1：readPublishAuthority / loadServingGeneration 抛运行时 I/O 异常 →
 *   captureDetailGrainView 返回 internal_error（带 stage 与脱敏 causeSummary），
 *   detailGrainViewIsCurrent 返回 "error"；
 * - SC-03 Arm 2：readVerifiedCoveredBytes 返回 hash_mismatch（内容完整性失败）→
 *   PublishedContentUnavailableError 窄捕获归入 definition_or_generation_unavailable，
 *   绝不归入 detail_grain_internal_error；非预期运行时异常归入 detail_grain_internal_error；
 * - SC-03 Arm 3：mapReasonCode 将 detail_grain_internal_error 归入 internal_error（非 acl_denied）；
 * - SC-04：正常未发布（proof_not_proven）/ 世代失配（generation_mismatch）/ 准入拒绝（admission_denied）
 *   仍返回 fail-closed 的非 internal_error 分类。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapReasonCode } from "../proxy/audit-trace-span.js";

const FAKE_SOURCE_KEY = {
  connectionId: "sqlite-demo",
  sourceName: "orders",
  schema: "main",
  physicalTable: "orders"
};

const FAKE_PROOF = {
  state: "proven" as const,
  servingGenerationId: "gen-001",
  coveredFiles: {
    "semantic-layer/sqlite-demo/_schema/main.yaml": "sha256:abc"
  }
};

const FAKE_SNAPSHOT = {
  generationId: "gen-001",
  upstreamExecutionGenerationId: "gen-001",
  admissionMode: "enforce",
  semanticDefinitionView: "v1",
  indexConsumptionVersion: "v1",
  expectedSetLoad: "ok",
  exposureLedgersBySource: new Map<string, unknown>()
};

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock("../project.js");
  vi.doUnmock("../publish-authority.js");
  vi.doUnmock("./acl.js");
  vi.doUnmock("./field-exposure.js");
});

describe("REQ-0235 D2 — detail-grain 异常三分区与判别联合 (SC-03 / SC-04)", () => {
  it("SC-03 Arm 1a: readPublishAuthority 抛出运行时 I/O 异常 → internal_error 且 causeSummary 脱敏去路径/凭证", async () => {
    vi.doMock("../project.js", () => ({
      resolveProjectRoot: vi.fn().mockResolvedValue("/tmp/mock-project")
    }));
    vi.doMock("../proxy/acl.js", () => ({
      committedSourceMap: vi.fn().mockResolvedValue(new Map()),
      resolveCanonicalSourceKey: vi.fn().mockResolvedValue(FAKE_SOURCE_KEY)
    }));
    vi.doMock("../publish-authority.js", () => ({
      readPublishAuthority: vi.fn().mockRejectedValue(
        new Error("EACCES: permission denied /var/lib/lucy/secret/authority.json Bearer sk_live_secret_999")
      ),
      comparePublishAuthority: vi.fn(),
      expectationFromProof: vi.fn(),
      readVerifiedCoveredBytes: vi.fn()
    }));
    vi.doMock("../proxy/field-exposure.js", () => ({
      loadServingGeneration: vi.fn(),
      admitToolsCallEntry: vi.fn()
    }));

    const { captureDetailGrainView } = await import("../proxy/detail-grain.js");
    const res = await captureDetailGrainView("sqlite-demo", "orders");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("internal_error");
      expect(res.stage).toBe("read_publish_authority");
      expect(res.causeSummary).toContain("EACCES");
      expect(res.causeSummary).not.toContain("/var/lib/lucy/secret/authority.json");
      expect(res.causeSummary).not.toContain("sk_live_secret_999");
    }
  });

  it("SC-03 Arm 1b: loadServingGeneration 抛出异常 → internal_error (stage=load_serving_generation)", async () => {
    vi.doMock("../project.js", () => ({
      resolveProjectRoot: vi.fn().mockResolvedValue("/tmp/mock-project")
    }));
    vi.doMock("../proxy/acl.js", () => ({
      committedSourceMap: vi.fn().mockResolvedValue(new Map()),
      resolveCanonicalSourceKey: vi.fn().mockResolvedValue(FAKE_SOURCE_KEY)
    }));
    vi.doMock("../publish-authority.js", () => ({
      readPublishAuthority: vi.fn().mockResolvedValue(FAKE_PROOF),
      comparePublishAuthority: vi.fn().mockReturnValue("match"),
      expectationFromProof: vi.fn().mockReturnValue({}),
      readVerifiedCoveredBytes: vi.fn()
    }));
    vi.doMock("../proxy/field-exposure.js", () => ({
      loadServingGeneration: vi.fn().mockRejectedValue(new Error("SQLITE_BUSY: database is locked")),
      admitToolsCallEntry: vi.fn()
    }));

    const { captureDetailGrainView } = await import("../proxy/detail-grain.js");
    const res = await captureDetailGrainView("sqlite-demo", "orders");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("internal_error");
      expect(res.stage).toBe("load_serving_generation");
      expect(res.causeSummary).toContain("SQLITE_BUSY");
    }
  });

  it("SC-03 Arm 1c: detailGrainViewIsCurrent 区分 current / stale / error 三态", async () => {
    const readPublishAuthority = vi.fn();
    const comparePublishAuthority = vi.fn();
    const loadServingGeneration = vi.fn();
    const admitToolsCallEntry = vi.fn();

    vi.doMock("../publish-authority.js", () => ({
      readPublishAuthority,
      comparePublishAuthority,
      expectationFromProof: vi.fn().mockReturnValue({}),
      readVerifiedCoveredBytes: vi.fn()
    }));
    vi.doMock("../proxy/field-exposure.js", () => ({
      loadServingGeneration,
      admitToolsCallEntry
    }));

    const { detailGrainViewIsCurrent } = await import("../proxy/detail-grain.js");
    const view = {
      projectRoot: "/tmp/mock-project",
      proof: FAKE_PROOF,
      sourceMap: new Map(),
      exposureSnapshot: FAKE_SNAPSHOT,
      executionSource: { connectionId: "sqlite-demo", sourceName: "orders" }
    } as never;

    // 1) current
    readPublishAuthority.mockResolvedValueOnce(FAKE_PROOF);
    comparePublishAuthority.mockReturnValueOnce("match");
    loadServingGeneration.mockResolvedValueOnce(FAKE_SNAPSHOT);
    admitToolsCallEntry.mockReturnValueOnce({ allow: true });
    expect(await detailGrainViewIsCurrent(view)).toBe("current");

    // 2) stale (世代切换 / mismatch)
    readPublishAuthority.mockResolvedValueOnce(FAKE_PROOF);
    comparePublishAuthority.mockReturnValueOnce("mismatch");
    expect(await detailGrainViewIsCurrent(view)).toBe("stale");

    // 3) error (I/O 异常)
    readPublishAuthority.mockRejectedValueOnce(new Error("EIO: disk failure"));
    expect(await detailGrainViewIsCurrent(view)).toBe("error");
  });

  it("SC-03 Arm 2: blob hash 校验失败（PublishedContentUnavailableError）归入 fail-closed，非预期异常归入 detail_grain_internal_error", async () => {
    const readVerifiedCoveredBytes = vi.fn();
    vi.doMock("../proxy/acl.js", () => ({
      committedSourceMap: vi.fn().mockResolvedValue(new Map()),
      resolveCanonicalSourceKey: vi.fn().mockResolvedValue(FAKE_SOURCE_KEY)
    }));
    vi.doMock("../publish-authority.js", () => ({
      readPublishAuthority: vi.fn().mockResolvedValue(FAKE_PROOF),
      comparePublishAuthority: vi.fn().mockReturnValue("match"),
      expectationFromProof: vi.fn().mockReturnValue({}),
      readVerifiedCoveredBytes
    }));
    vi.doMock("../proxy/field-exposure.js", () => ({
      loadServingGeneration: vi.fn().mockResolvedValue(FAKE_SNAPSHOT),
      admitToolsCallEntry: vi.fn().mockReturnValue({ allow: true })
    }));

    const { resolvePublishedDetailGrain } = await import("../proxy/detail-grain.js");
    const view = {
      projectRoot: "/tmp/mock-project",
      proof: FAKE_PROOF,
      sourceMap: new Map(),
      exposureSnapshot: FAKE_SNAPSHOT,
      executionSource: { connectionId: "sqlite-demo", sourceName: "orders" }
    } as never;

    // 完整性失败（hash_mismatch）→ 必须归入 definition_or_generation_unavailable，不得归入 internal_error
    readVerifiedCoveredBytes.mockResolvedValueOnce({ state: "hash_mismatch" });
    const integrityDeny = await resolvePublishedDetailGrain(view, "sqlite-demo", "orders");
    expect(integrityDeny).toMatchObject({
      status: "deny",
      detailReason: "definition_or_generation_unavailable",
      stage: "published_content_unavailable",
      causeSummary: "hash_mismatch"
    });

    // 非预期运行时异常 → 必须归入 detail_grain_internal_error
    readVerifiedCoveredBytes.mockRejectedValueOnce(new Error("ENOENT: unexpected fs error"));
    const runtimeErr = await resolvePublishedDetailGrain(view, "sqlite-demo", "orders");
    expect(runtimeErr).toMatchObject({
      status: "deny",
      detailReason: "detail_grain_internal_error",
      stage: "read_manifest"
    });
  });

  it("SC-04: 正常未发布 / 世代失配 / 准入拒绝保持 fail-closed 且不归入 internal_error", async () => {
    const readPublishAuthority = vi.fn();
    const loadServingGeneration = vi.fn();
    const admitToolsCallEntry = vi.fn();

    vi.doMock("../project.js", () => ({
      resolveProjectRoot: vi.fn().mockResolvedValue("/tmp/mock-project")
    }));
    vi.doMock("../proxy/acl.js", () => ({
      committedSourceMap: vi.fn().mockResolvedValue(new Map()),
      resolveCanonicalSourceKey: vi.fn().mockResolvedValue(FAKE_SOURCE_KEY)
    }));
    vi.doMock("../publish-authority.js", () => ({
      readPublishAuthority,
      comparePublishAuthority: vi.fn().mockReturnValue("match"),
      expectationFromProof: vi.fn().mockReturnValue({}),
      readVerifiedCoveredBytes: vi.fn()
    }));
    vi.doMock("../proxy/field-exposure.js", () => ({
      loadServingGeneration,
      admitToolsCallEntry
    }));

    const { captureDetailGrainView } = await import("../proxy/detail-grain.js");

    // 1) 未发布（proof_not_proven）
    readPublishAuthority.mockResolvedValueOnce({ state: "unproven" });
    const unproven = await captureDetailGrainView("sqlite-demo", "orders");
    expect(unproven).toEqual({
      ok: false,
      reason: "not_proven",
      stage: "proof_not_proven",
      causeSummary: "unproven"
    });

    // 2) 世代失配（generation_mismatch）
    readPublishAuthority.mockResolvedValueOnce(FAKE_PROOF);
    loadServingGeneration.mockResolvedValueOnce({ ...FAKE_SNAPSHOT, generationId: "gen-old" });
    const mismatch = await captureDetailGrainView("sqlite-demo", "orders");
    expect(mismatch).toEqual({
      ok: false,
      reason: "unavailable",
      stage: "generation_mismatch"
    });

    // 3) 准入拒绝（admission_denied）
    readPublishAuthority.mockResolvedValueOnce(FAKE_PROOF);
    loadServingGeneration.mockResolvedValueOnce(FAKE_SNAPSHOT);
    admitToolsCallEntry.mockReturnValueOnce({ allow: false });
    const denied = await captureDetailGrainView("sqlite-demo", "orders");
    expect(denied).toEqual({
      ok: false,
      reason: "unavailable",
      stage: "admission_denied"
    });
  });

  it("SC-03 Arm 3: 审计分类将 detail_grain_internal_error 归入 internal_error 而非 acl_denied", () => {
    const internalMapped = mapReasonCode({
      decisionReason: "detail_grain_internal_error",
      outcome: "error"
    });
    expect(internalMapped.code).toBe("internal_error");
    expect(internalMapped.errorCategory).toBe("upstream_failed");

    const failClosedMapped = mapReasonCode({
      decisionReason: "field_exposure_unavailable",
      outcome: "error"
    });
    expect(failClosedMapped.code).not.toBe("internal_error");
  });
});

it("offloads identical verified manifest bytes once per generation without skipping the blob or generation checks", async () => {
  const worker = await import("../yaml-parse-async.js");
  const parse = vi.spyOn(worker, "parseYamlOffMainThread");
  const bytes = (name: string) => Buffer.from(
    "tables:\n  orders:\n    table: orders\n    columns: [{name: " + name + ", pk: true}]\n#" +
    "表".repeat(Math.ceil(worker.OFF_THREAD_YAML_THRESHOLD_BYTES / 3))
  );
  const blob = vi.fn().mockResolvedValue({ state: "ok", bytes: bytes("id") });
  const compare = vi.fn().mockReturnValue("match");
  vi.doMock("../proxy/acl.js", () => ({ resolveCanonicalSourceKey: async () => FAKE_SOURCE_KEY }));
  vi.doMock("../publish-authority.js", () => ({
    readPublishAuthority: async () => FAKE_PROOF, comparePublishAuthority: compare,
    expectationFromProof: () => ({}), readVerifiedCoveredBytes: blob
  }));
  vi.doMock("../proxy/field-exposure.js", () => ({
    loadServingGeneration: async () => FAKE_SNAPSHOT, admitToolsCallEntry: () => ({ allow: true })
  }));
  const { resolvePublishedDetailGrain } = await import("../proxy/detail-grain.js");
  const view = { projectRoot: "/tmp/test", proof: FAKE_PROOF, sourceMap: new Map(),
    exposureSnapshot: FAKE_SNAPSHOT, executionSource: FAKE_SOURCE_KEY };
  const run = (v = view) => resolvePublishedDetailGrain(v as never, "sqlite-demo", "orders");
  try {
    for (let i = 0; i < 2; i++) expect(await run()).toMatchObject({ status: "ok", columns: ["id"] });
    expect(parse).toHaveBeenCalledTimes(1);
    expect(blob).toHaveBeenCalledTimes(2);
    expect(compare).toHaveBeenCalledTimes(2);
    await run({ ...view });
    expect(blob).toHaveBeenCalledTimes(3);
    expect(parse).toHaveBeenCalledTimes(1);
    await run({ ...view, proof: { ...FAKE_PROOF, servingGenerationId: "gen-002" } });
    expect(parse).toHaveBeenCalledTimes(2);
    blob.mockResolvedValueOnce({ state: "ok", bytes: bytes("pk") });
    expect(await run()).toMatchObject({ columns: ["pk"] });
    blob.mockResolvedValueOnce({ state: "hash_mismatch" });
    expect(await run()).toMatchObject({ status: "deny", stage: "published_content_unavailable" });
    blob.mockResolvedValueOnce({ state: "ok", bytes: Buffer.concat([Buffer.from("x: [\n"), bytes("pk")]) });
    expect(await run()).toMatchObject({ status: "deny", detailReason: "definition_invalid" });
    parse.mockRejectedValueOnce(new Error("worker terminated"));
    expect(await run()).toMatchObject({ status: "deny", detailReason: "detail_grain_internal_error" });
    compare.mockReturnValueOnce("mismatch");
    expect(await run()).toMatchObject({ status: "deny", stage: "view_stale" });
  } finally { parse.mockRestore(); }
});
