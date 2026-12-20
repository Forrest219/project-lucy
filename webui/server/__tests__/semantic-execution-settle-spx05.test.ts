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
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { computeSemanticDefinitionsDigest, extractOverlayDefinitions } from "../semantic-execution-defs";
import {
  SEMANTIC_SETTLE_FAULT_FILE_REL,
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
});
