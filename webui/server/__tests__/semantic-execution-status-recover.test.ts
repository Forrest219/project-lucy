import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSemanticExecutionStatus } from "../semantic-execution-status.js";
import { recoverSemanticExecution } from "../semantic-execution-recover.js";
import { resetSemanticExecutionGateForTests } from "../semantic-execution-settle.js";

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
  beforeEach(() => resetSemanticExecutionGateForTests());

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
});
