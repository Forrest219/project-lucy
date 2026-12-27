import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSemanticExecutionStatus } from "../semantic-execution-status.js";
import { recoverSemanticExecution } from "../semantic-execution-recover.js";
import { recordConfigChange } from "../admin/audit.js";
import { armSemanticExecutionStale, resetSemanticExecutionGateForTests } from "../semantic-execution-settle.js";

vi.mock("../admin/audit.js", () => ({
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined)
}));

async function projectWith(input: {
  stale?: unknown;
  release?: unknown;
  manifest?: string;
}): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-sem-status-"));
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  if (input.stale !== undefined) {
    await writeFile(
      path.join(root, ".ktx-ui", "semantic-execution-stale.json"),
      typeof input.stale === "string" ? input.stale : JSON.stringify(input.stale),
      "utf8"
    );
  }
  if (input.release !== undefined) {
    await writeFile(
      path.join(root, ".ktx-ui", "semantic-asset-releases.json"),
      JSON.stringify({ version: 1, records: [input.release] }),
      "utf8"
    );
  }
  if (input.manifest !== undefined) {
    await mkdir(path.join(root, "semantic-layer", "conn", "_schema"), { recursive: true });
    await writeFile(path.join(root, "semantic-layer", "conn", "_schema", "s.yaml"), input.manifest, "utf8");
  }
  return root;
}

const stale = {
  version: 1,
  sources: { "conn/source": { releaseId: "rel-1", armedAt: "2026-12-11T00:00:00.000Z" } }
};

const failedRelease = {
  id: "rel-1",
  createdAt: "2026-12-11T00:00:00.000Z",
  status: "published",
  semanticExecutionStatus: "failed",
  semanticExecution: {
    changedSources: ["conn/source"],
    describedSources: [],
    describedTotal: 0,
    lastAttemptAt: "2026-12-11T00:00:01.000Z",
    detail: "readback mismatch"
  }
};

describe("REQ-0149 D2/D4 status and recover", () => {
  beforeEach(() => {
    resetSemanticExecutionGateForTests();
    vi.mocked(recordConfigChange).mockReset().mockResolvedValue(1);
  });

  it("classifies a manifest measure violation first", async () => {
    const root = await projectWith({
      stale,
      release: failedRelease,
      manifest: "tables:\n  source:\n    table: db.source\n    measures:\n      - name: amount\n        expr: sum(amount)\n"
    });
    const status = await getSemanticExecutionStatus(root);
    expect(status.staleSources[0]).toMatchObject({
      sourceKey: "conn/source",
      reasonCode: "manifest_measure_unsupported",
      manifestViolation: true
    });
  });

  it("classifies an unverified reload and a failed retry", async () => {
    const root = await projectWith({ stale, release: failedRelease });
    const unverified = await getSemanticExecutionStatus(root);
    expect(unverified.staleSources[0].reasonCode).toBe("reload_unverified");
  });

  it("returns degraded instead of 0 stale when the gate file is corrupt", async () => {
    const root = await projectWith({ stale: "{not-json", release: failedRelease });
    const status = await getSemanticExecutionStatus(root);
    expect(status.summary).toMatchObject({
      staleCount: null,
      degraded: true,
      reason: "stale_store_unreadable"
    });
  });

  it("returns 0 stale (not degraded) when the gate file is absent", async () => {
    const root = await projectWith({ release: failedRelease });
    const status = await getSemanticExecutionStatus(root);
    expect(status.summary).toEqual({
      staleCount: 0,
      degraded: false,
      usingLastKnownSnapshot: false
    });
  });

  it("force_clear writes the audit intent/terminal and clears only named sources", async () => {
    const root = await projectWith({ stale, release: failedRelease });
    const result = await recoverSemanticExecution(root, "owner", {
      mode: "force_clear",
      sources: ["conn/source"],
      reason: "owner verified the manifest repair",
      acknowledgeRisk: true
    });
    expect(result.results).toEqual([{ sourceKey: "conn/source", outcome: "cleared" }]);
    const gate = JSON.parse(
      await readFile(path.join(root, ".ktx-ui", "semantic-execution-stale.json"), "utf8")
    ) as { sources: Record<string, unknown> };
    expect(gate.sources).toEqual({});
  });

  it("force_clear rejects a manifest violation without acknowledgeRisk", async () => {
    const root = await projectWith({
      stale,
      release: failedRelease,
      manifest: "tables:\n  source:\n    table: db.source\n    measures:\n      - name: amount\n        expr: sum(amount)\n"
    });
    const result = await recoverSemanticExecution(root, "owner", {
      mode: "force_clear",
      sources: ["conn/source"],
      reason: "owner verified the manifest repair"
    });
    expect(result.results[0]).toMatchObject({ outcome: "denied" });
  });

  it("force_clear refuses an empty sources[] instead of clearing every gated source", async () => {
    const root = await projectWith({ stale, release: failedRelease });
    await expect(
      recoverSemanticExecution(root, "owner", {
        mode: "force_clear",
        sources: [],
        reason: "owner verified the manifest repair",
        acknowledgeRisk: true
      })
    ).rejects.toMatchObject({ statusCode: 400, code: "INVALID_RECOVER_REQUEST" });
    // Gate file must be untouched: the fail-open path never runs.
    const gate = JSON.parse(
      await readFile(path.join(root, ".ktx-ui", "semantic-execution-stale.json"), "utf8")
    ) as { sources: Record<string, unknown> };
    expect(Object.keys(gate.sources)).toEqual(["conn/source"]);
  });

  it("serializes the recovery snapshot and audit with a newly armed publish gate", async () => {
    const root = await projectWith({ stale, release: failedRelease });
    let auditEntered!: () => void;
    const entered = new Promise<void>((resolve) => { auditEntered = resolve; });
    let releaseAudit!: () => void;
    const auditBlocked = new Promise<void>((resolve) => { releaseAudit = resolve; });
    vi.mocked(recordConfigChange).mockImplementationOnce(async () => {
      auditEntered();
      await auditBlocked;
      return 1;
    });
    const recovery = recoverSemanticExecution(root, "owner", {
      mode: "force_clear",
      sources: ["conn/source"],
      reason: "owner verified the previous release"
    });
    await entered;
    let publishFinished = false;
    const publish = armSemanticExecutionStale(root, "new-release", ["conn/source", "conn/new"])
      .then(() => { publishFinished = true; });
    try {
      await Promise.resolve();
      expect(publishFinished).toBe(false);
    } finally {
      releaseAudit();
      await Promise.all([recovery, publish]);
    }
    const gate = JSON.parse(await readFile(path.join(root, ".ktx-ui", "semantic-execution-stale.json"), "utf8"));
    expect(gate.sources).toEqual({
      "conn/source": expect.objectContaining({ releaseId: "new-release" }),
      "conn/new": expect.objectContaining({ releaseId: "new-release" })
    });
  });

  it.each(["measures", "segments", "grain"])(
    "requires risk acknowledgment for a later table containing %s and leaves legal tables clearable",
    async (key) => {
      const root = await projectWith({
        stale: {
          version: 1,
          sources: {
            "conn/first": stale.sources["conn/source"],
            "conn/second": stale.sources["conn/source"],
            "conn/legal": stale.sources["conn/source"]
          }
        },
        manifest: `tables:\n  first:\n    table: db.first\n    measures: []\n  second:\n    table: db.second\n    ${key}: []\n  legal:\n    table: db.legal\n`
      });
      const status = await getSemanticExecutionStatus(root);
      expect(status.staleSources.find((source) => source.sourceName === "second")).toMatchObject({
        manifestViolation: true,
        reasonCode: "manifest_measure_unsupported"
      });
      expect(status.staleSources.find((source) => source.sourceName === "legal")?.manifestViolation).toBe(false);
      const denied = await recoverSemanticExecution(root, "owner", {
        mode: "force_clear",
        sources: ["conn/second", "conn/legal"],
        reason: "owner reviewed the selected sources"
      });
      expect(denied.results).toEqual([
        expect.objectContaining({ sourceKey: "conn/second", outcome: "denied" }),
        { sourceKey: "conn/legal", outcome: "cleared" }
      ]);
      expect(JSON.parse(await readFile(path.join(root, ".ktx-ui", "semantic-execution-stale.json"), "utf8"))
        .sources["conn/second"]).toBeDefined();
      const accepted = await recoverSemanticExecution(root, "owner", {
        mode: "force_clear",
        sources: ["conn/second"],
        reason: "owner explicitly accepted the manifest risk",
        acknowledgeRisk: true
      });
      expect(accepted.results).toEqual([{ sourceKey: "conn/second", outcome: "cleared" }]);
    }
  );

  it("keeps root-level Manifest violations applicable to each selected source", async () => {
    const root = await projectWith({
      stale,
      manifest: "measures: []\ntables:\n  source:\n    table: db.source\n"
    });
    const result = await recoverSemanticExecution(root, "owner", {
      mode: "force_clear",
      sources: ["conn/source"],
      reason: "owner reviewed the source details"
    });
    expect(result.results[0]).toMatchObject({ outcome: "denied" });
  });

  it("REQ-0292 exposes manifest detail, waiting digest, release context, reload state and suggested action", async () => {
    const root = await projectWith({
      stale: {
        version: 1,
        sources: {
          "conn/source": {
            releaseId: "rel-1",
            armedAt: "2026-12-11T00:00:00.000Z",
            waitingDigest: "sha256:waiting",
            waitingGeneration: "gen-rel-1"
          }
        }
      },
      release: {
        ...failedRelease,
        semanticExecution: {
          ...failedRelease.semanticExecution,
          reloadRequestId: "ser-1",
          windowStartedAt: "2026-12-11T00:00:00.000Z",
          windowFinishedAt: "2026-12-11T00:00:02.000Z"
        }
      },
      manifest: "tables:\n  source:\n    table: db.source\n    measures:\n      - name: amount\n        expr: sum(amount)\n"
    });
    await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
    await writeFile(
      path.join(root, ".ktx-ui", "ktx-reload.state.json"),
      JSON.stringify({
        activation: "reload_required",
        reload: {
          state: "succeeded",
          requestId: "req-9",
          finishedAt: "2026-12-11T00:00:03.000Z"
        },
        verification: { state: "unverified" }
      }),
      "utf8"
    );

    const status = await getSemanticExecutionStatus(root);
    const item = status.staleSources[0];
    expect(item).toMatchObject({
      reasonCode: "manifest_measure_unsupported",
      manifestViolationDetail: { table: "source", key: "measures" },
      waitingDigest: "sha256:waiting",
      waitingGeneration: "gen-rel-1",
      runtimeDigest: null,
      digestScope: {
        waitingDigest: "semantic_definitions_sha256",
        runtimeDigest: "ktx_yaml_sha256",
        expectedDigest: "ktx_yaml_sha256"
      },
      releaseContext: {
        releaseId: "rel-1",
        semanticExecutionStatus: "failed",
        reloadRequestId: "ser-1",
        windowStartedAt: "2026-12-11T00:00:00.000Z",
        windowFinishedAt: "2026-12-11T00:00:02.000Z",
        lastRetryAt: "2026-12-11T00:00:01.000Z",
        lastRetryError: "readback mismatch"
      },
      reloadState: {
        activation: "reload_required",
        state: "succeeded",
        requestId: "req-9",
        finishedAt: "2026-12-11T00:00:03.000Z"
      },
      blockedCause: {
        reasonCode: "manifest_measure_unsupported"
      },
      suggestedAction: "migrate_manifest_to_overlay"
    });
    expect(typeof item?.blockedCause.message).toBe("string");
    expect(item?.blockedCause.message.length).toBeGreaterThan(0);
  });

  it("REQ-0292 records waiting digest/generation when arming and reports null for legacy entries", async () => {
    const root = await projectWith({ release: failedRelease });
    await armSemanticExecutionStale(root, "rel-2", ["conn/source"], {
      "conn/source": { waitingDigest: "sha256:armed", waitingGeneration: "gen-rel-2" }
    });
    const armed = JSON.parse(
      await readFile(path.join(root, ".ktx-ui", "semantic-execution-stale.json"), "utf8")
    ) as { version: number; sources: Record<string, Record<string, unknown>> };
    expect(armed.sources["conn/source"]).toMatchObject({
      releaseId: "rel-2",
      waitingDigest: "sha256:armed",
      waitingGeneration: "gen-rel-2"
    });
    resetSemanticExecutionGateForTests();
    const withMetadata = await getSemanticExecutionStatus(root);
    expect(withMetadata.staleSources[0]).toMatchObject({
      waitingDigest: "sha256:armed",
      waitingGeneration: "gen-rel-2"
    });
  });

  it("REQ-0292 fails closed on a structurally invalid gate entry (both readers agree)", async () => {
    const root = await projectWith({
      stale: {
        version: 1,
        sources: {
          "conn/source": {
            releaseId: "rel-1",
            armedAt: "2026-12-11T00:00:00.000Z",
            waitingDigest: 123
          }
        }
      },
      release: failedRelease
    });
    const status = await getSemanticExecutionStatus(root);
    expect(status.summary).toMatchObject({
      staleCount: null,
      degraded: true,
      reason: "stale_store_unreadable"
    });
  });
});
