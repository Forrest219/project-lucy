/**
 * REQ-0148 / SC-05 — independent-source settle can reach failed + STALE,
 * and retry guards return not_failed (409) / cooling_down (429).
 *
 * Live UAT uses `.ktx-ui/semantic-settle-fault.json` (readback_mismatch).
 * Unit tests use skipReload + the same fault file (or readbackOverride).
 */

import { mkdir, mkdtemp, readFile, rm, writeFile, access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeSemanticDefinitionsDigest, extractOverlayDefinitions } from "../semantic-execution-defs";
import {
  SEMANTIC_SETTLE_FAULT_FILE_REL,
  armSemanticExecutionStale,
  isSemanticExecutionStale,
  resetSemanticExecutionGateForTests,
  retrySemanticExecution,
  setSemanticSettleHooksForTests,
  settleSemanticExecution,
  type SemanticExecutionReleasePatch,
  type SemanticExecutionDetails
} from "../semantic-execution-settle";

const SOURCE_KEY = "uat_t3m_scale/t_00021";
const OVERLAY_REL = "semantic-layer/uat_t3m_scale/t_00021.yaml";

const OVERLAY_TEXT = [
  "table: uat_t3m_scale.t_00021",
  "descriptions: { name: spx05 }",
  "measures:",
  "  - name: uat_spx_headcount",
  '    expr: "count(*)"',
  '    filter: "c0 > 5"'
].join("\n") + "\n";

let projectRoot: string;

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "semantic-settle-spx05-"));
  resetSemanticExecutionGateForTests();
  setSemanticSettleHooksForTests({ skipReload: true });
  await mkdir(path.dirname(path.resolve(projectRoot, OVERLAY_REL)), { recursive: true });
  await writeFile(path.resolve(projectRoot, OVERLAY_REL), OVERLAY_TEXT, "utf8");
});

afterEach(async () => {
  resetSemanticExecutionGateForTests();
  await rm(projectRoot, { recursive: true, force: true });
});

function acceptedBySource() {
  // filter 经 stableJson 序列化后带引号，必须与 extractOverlayDefinitions 一致。
  return { [SOURCE_KEY]: extractOverlayDefinitions(OVERLAY_TEXT).measures };
}

function patchRecorder() {
  const patches: Array<{ releaseId: string; patch: SemanticExecutionReleasePatch }> = [];
  return {
    patches,
    updateReleaseRecord: async (
      _root: string,
      releaseId: string,
      patch: SemanticExecutionReleasePatch
    ) => {
      patches.push({ releaseId, patch });
      return patch;
    }
  };
}

async function armReadbackMismatchFault(sources: string[] = [SOURCE_KEY]): Promise<void> {
  await mkdir(path.resolve(projectRoot, ".ktx-ui"), { recursive: true });
  await writeFile(
    path.resolve(projectRoot, SEMANTIC_SETTLE_FAULT_FILE_REL),
    `${JSON.stringify({ version: 1, mode: "readback_mismatch", sources, consume: true }, null, 2)}\n`,
    "utf8"
  );
}

describe("REQ-0148 SC-05 independent-source settle failure seam", () => {
  it("fault file forces failed while independent overlay stays on disk, arms STALE, and consumes the seam", async () => {
    await armReadbackMismatchFault();
    const recorder = patchRecorder();

    const outcome = await settleSemanticExecution({
      projectRoot,
      releaseId: "rel_spx05_unit_fail",
      actor: "uat_admin",
      trigger: "publish",
      changed: [SOURCE_KEY],
      acceptedBySource: acceptedBySource(),
      described: [],
      describedTotal: 0,
      updateReleaseRecord: recorder.updateReleaseRecord
    });

    expect(outcome.status).toBe("failed");
    expect(outcome.detail).toMatch(/读回度量定义与发布接受内容不一致/);
    expect(await isSemanticExecutionStale(projectRoot, "uat_t3m_scale", "t_00021")).toBe(true);
    const gate = JSON.parse(
      await readFile(path.resolve(projectRoot, ".ktx-ui/semantic-execution-stale.json"), "utf8")
    ) as { sources: Record<string, { waitingDigest?: string; waitingGeneration?: string }> };
    expect(gate.sources[SOURCE_KEY]).toMatchObject({
      releaseId: "rel_spx05_unit_fail",
      waitingDigest: computeSemanticDefinitionsDigest(acceptedBySource()[SOURCE_KEY]),
      waitingGeneration: "gen-rel_spx05_unit_fail"
    });
    expect(gate.sources[SOURCE_KEY]?.waitingDigest).toMatch(/^sha256:[0-9a-f]{64}$/);

    const overlay = await readFile(path.resolve(projectRoot, OVERLAY_REL), "utf8");
    expect(overlay).toContain("uat_spx_headcount");

    await expect(access(path.resolve(projectRoot, SEMANTIC_SETTLE_FAULT_FILE_REL))).rejects.toThrow();

    const terminal = recorder.patches.at(-1)?.patch;
    expect(terminal?.semanticExecutionStatus).toBe("failed");
    expect(terminal?.semanticExecution?.changedSources).toEqual([SOURCE_KEY]);
  });

  it("retry on non-failed is not_failed; cooling window returns cooling_down", async () => {
    const lastAttemptAt = new Date().toISOString();
    const details: SemanticExecutionDetails = {
      changedSources: [SOURCE_KEY],
      describedSources: [],
      describedTotal: 0,
      lastAttemptAt
    };
    const recorder = patchRecorder();

    const notFailed = await retrySemanticExecution({
      projectRoot,
      release: {
        id: "rel_spx05_confirmed",
        semanticExecutionStatus: "confirmed",
        semanticExecution: details
      },
      actor: "uat_admin",
      updateReleaseRecord: recorder.updateReleaseRecord
    });
    expect(notFailed).toEqual({ kind: "not_failed" });

    const cooling = await retrySemanticExecution({
      projectRoot,
      release: {
        id: "rel_spx05_cooling",
        semanticExecutionStatus: "failed",
        semanticExecution: details
      },
      actor: "uat_admin",
      updateReleaseRecord: recorder.updateReleaseRecord,
      now: () => new Date(Date.parse(lastAttemptAt) + 5_000)
    });
    expect(cooling.kind).toBe("cooling_down");
    if (cooling.kind === "cooling_down") {
      expect(cooling.retryAfterSeconds).toBeGreaterThan(0);
      expect(cooling.retryAfterSeconds).toBeLessThanOrEqual(60);
    }
  });

  it("after fault-driven failed, a later retry without fault can confirm (skipReload + matching readback)", async () => {
    await armReadbackMismatchFault();
    const recorder = patchRecorder();
    const fail = await settleSemanticExecution({
      projectRoot,
      releaseId: "rel_spx05_then_retry",
      actor: "uat_admin",
      trigger: "publish",
      changed: [SOURCE_KEY],
      acceptedBySource: acceptedBySource(),
      described: [],
      describedTotal: 0,
      updateReleaseRecord: recorder.updateReleaseRecord
    });
    expect(fail.status).toBe("failed");

    setSemanticSettleHooksForTests({
      skipReload: true,
      readbackOverride: () => acceptedBySource()[SOURCE_KEY]
    });

    const retry = await retrySemanticExecution({
      projectRoot,
      release: {
        id: "rel_spx05_then_retry",
        semanticExecutionStatus: "failed",
        semanticExecution: {
          changedSources: [SOURCE_KEY],
          describedSources: [],
          describedTotal: 0,
          lastAttemptAt: new Date(Date.now() - 61_000).toISOString()
        }
      },
      actor: "uat_admin",
      updateReleaseRecord: recorder.updateReleaseRecord
    });
    expect(retry.kind).toBe("settled");
    if (retry.kind === "settled") {
      expect(retry.outcome.status).toBe("confirmed");
    }
    expect(await isSemanticExecutionStale(projectRoot, "uat_t3m_scale", "t_00021")).toBe(false);
  });

  it("REQ-0295 P-01: described-only confirmed settle clears stale gate while failed settle keeps it armed", async () => {
    await armReadbackMismatchFault();
    const recorder = patchRecorder();
    const initialFail = await settleSemanticExecution({
      projectRoot,
      releaseId: "rel_lucy040_initial_fail",
      actor: "uat_admin",
      trigger: "publish",
      changed: [SOURCE_KEY],
      acceptedBySource: acceptedBySource(),
      described: [],
      describedTotal: 0,
      updateReleaseRecord: recorder.updateReleaseRecord
    });
    expect(initialFail.status).toBe("failed");
    expect(await isSemanticExecutionStale(projectRoot, "uat_t3m_scale", "t_00021")).toBe(true);

    // 1) A failing described-only settle must remain fail-closed and keep STALE armed.
    await armReadbackMismatchFault();
    const descFail = await settleSemanticExecution({
      projectRoot,
      releaseId: "rel_lucy040_desc_fail",
      actor: "uat_admin",
      trigger: "publish",
      changed: [],
      acceptedBySource: {},
      described: [SOURCE_KEY],
      describedTotal: 1,
      updateReleaseRecord: recorder.updateReleaseRecord
    });
    expect(descFail.status).toBe("failed");
    expect(await isSemanticExecutionStale(projectRoot, "uat_t3m_scale", "t_00021")).toBe(true);

    // Also arm an unrelated source to confirm described-only clear stays scoped.
    await armSemanticExecutionStale(projectRoot, "rel_other_unrelated", ["uat_t3m_scale/t_unrelated"]);
    expect(await isSemanticExecutionStale(projectRoot, "uat_t3m_scale", "t_unrelated")).toBe(true);

    // 2) A confirmed described-only settle clears the stale gate for the described source
    // without disturbing unrelated stale sources.
    setSemanticSettleHooksForTests({
      skipReload: true,
      readbackOverride: () => acceptedBySource()[SOURCE_KEY]
    });
    const descConfirmed = await settleSemanticExecution({
      projectRoot,
      releaseId: "rel_lucy040_desc_ok",
      actor: "uat_admin",
      trigger: "publish",
      changed: [],
      acceptedBySource: {},
      described: [SOURCE_KEY],
      describedTotal: 1,
      updateReleaseRecord: recorder.updateReleaseRecord
    });
    expect(descConfirmed.status).toBe("confirmed");
    expect(await isSemanticExecutionStale(projectRoot, "uat_t3m_scale", "t_00021")).toBe(false);
    expect(await isSemanticExecutionStale(projectRoot, "uat_t3m_scale", "t_unrelated")).toBe(true);
  });
});

describe("REQ-0310 large-manifest readback evidence", () => {
  it("rejects a correct response received after the shared deadline", async () => {
    const upstream = await import("../admin/mcp-runtime-reload.js");
    const clock = vi.spyOn(Date, "now");
    const call = vi.spyOn(upstream, "callUpstreamTool").mockImplementation(async (_name, _args, deadline) => {
      clock.mockReturnValue((deadline ?? 0) + 1);
      return { ok: true, payload: { sourceName: "t_00021", yaml: "name: t_00021" } };
    });
    try {
      const outcome = await settleSemanticExecution({
        projectRoot, releaseId: "rel_deadline", actor: "uat_admin", trigger: "publish",
        changed: [], acceptedBySource: { [SOURCE_KEY]: [] },
        described: [SOURCE_KEY], describedTotal: 1, updateReleaseRecord: patchRecorder().updateReleaseRecord
      });
      expect(outcome.status).toBe("failed");
      expect(outcome.detail).toContain("window_exhausted");
    } finally {
      clock.mockRestore();
      call.mockRestore();
    }
  });

  it.each([
    [{ ok: true, payload: { sourceName: "wrong", yaml: "name: wrong" } }, "source_mismatch"],
    [{ ok: true, payload: { sourceName: "t_00021", yaml: "" } }, "empty_source"],
    [{ ok: true, payload: { sourceName: "t_00021", yaml: "name: t_00021\nmeasures: [" } }, "invalid_yaml"],
    [{ ok: true, payload: { sourceName: "t_00021", yaml: "name: wrong" } }, "source_mismatch"],
    [{ ok: true, payload: { sourceName: "t_00021", yaml: "unrelated: 1" } }, "invalid_yaml"],
    [{ ok: false, kind: "unavailable", detail: "internal detail" }, "call_timeout"],
    [{ ok: false, kind: "error", detail: "internal detail" }, "upstream_error"]
  ] as const)("fails closed on invalid evidence for a description-only source (%s)", async (result, reason) => {
    const upstream = await import("../admin/mcp-runtime-reload.js");
    const call = vi.spyOn(upstream, "callUpstreamTool").mockResolvedValue(result);
    try {
      const recorder = patchRecorder();
      const outcome = await settleSemanticExecution({
        projectRoot, releaseId: "rel_readback", actor: "uat_admin", trigger: "publish",
        changed: [], acceptedBySource: { [SOURCE_KEY]: [] },
        described: [SOURCE_KEY], describedTotal: 1, updateReleaseRecord: recorder.updateReleaseRecord
      });
      expect(call).toHaveBeenCalledOnce();
      expect(outcome.status).toBe("failed");
      expect(outcome.detail).toContain(reason);
      expect(outcome.detail).not.toContain("internal detail");
    } finally {
      call.mockRestore();
    }
  });
});

describe("REQ-0310 switch completion", () => {
  it("does not confirm a deletion while the old measure remains in the execution view", async () => {
    await writeFile(path.resolve(projectRoot, OVERLAY_REL), "table: uat_t3m_scale.t_00021\n");
    const stale = acceptedBySource()[SOURCE_KEY];
    const run = (readback: typeof stale) => {
      setSemanticSettleHooksForTests({ skipReload: true, readbackOverride: () => readback });
      return settleSemanticExecution({
        projectRoot, releaseId: "rel_delete_last", actor: "uat_admin", trigger: "manual_reindex",
        changed: [SOURCE_KEY], acceptedBySource: { [SOURCE_KEY]: [] },
        described: [], describedTotal: 0, updateReleaseRecord: patchRecorder().updateReleaseRecord
      });
    };
    expect((await run(stale)).status).toBe("failed");
    expect(await isSemanticExecutionStale(projectRoot, "uat_t3m_scale", "t_00021")).toBe(true);
    expect((await run([])).status).toBe("confirmed");
    expect(await isSemanticExecutionStale(projectRoot, "uat_t3m_scale", "t_00021")).toBe(false);
  });

  it("keeps changed sources gated if the confirmation cannot be committed", async () => {
    setSemanticSettleHooksForTests({ skipReload: true, readbackOverride: () => acceptedBySource()[SOURCE_KEY] });
    const recorder = patchRecorder();
    const outcome = await settleSemanticExecution({
      projectRoot, releaseId: "rel_failed_write", actor: "uat_admin", trigger: "manual_reindex",
      changed: [SOURCE_KEY], acceptedBySource: acceptedBySource(), described: [], describedTotal: 0,
      async updateReleaseRecord(root, id, patch) {
        if (patch.semanticExecutionStatus === "confirmed") throw new Error("storage fault");
        return recorder.updateReleaseRecord(root, id, patch);
      }
    });
    expect(outcome.status).toBe("failed");
    expect(recorder.patches.at(-1)?.patch.semanticExecutionStatus).toBe("failed");
    expect(await isSemanticExecutionStale(projectRoot, "uat_t3m_scale", "t_00021")).toBe(true);
  });
});
