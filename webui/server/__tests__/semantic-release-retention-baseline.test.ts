/**
 * REQ-0225 P1 — the publish authority reads the WHOLE release sidecar and fails
 * closed with `release_missing` when the baseline's release is absent. The sidecar
 * keeps only the newest 100 records, so a burst of later records (e.g. Manifest
 * uploads, which never advance the baseline) must not evict the release the
 * baseline points to.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readAllSemanticAssetReleaseRecords,
  recordManualReindex
} from "../semantic-assets";

let root: string;

const REINDEX_OK = { ok: true, exitCode: 0, stdout: "", stderr: "" };

async function appendRecord(): Promise<string> {
  const record = await recordManualReindex(root, { force: false, reindex: REINDEX_OK });
  return record.id;
}

async function pointBaselineAt(releaseId: string): Promise<void> {
  const dir = path.join(root, ".ktx-ui", "publish-workbench");
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, "baseline.json"),
    JSON.stringify({
      version: 1,
      generation: 1,
      instanceId: "i",
      contentRootId: "c",
      complete: true,
      confirmedAt: "2026-12-03T00:00:00.000Z",
      releaseId,
      attemptId: "att_x",
      files: {}
    }),
    "utf8"
  );
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-retention-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("REQ-0225 P1 release retention keeps the baseline release", () => {
  it("keeps the baseline's release after more than 100 later records", async () => {
    const baselineReleaseId = await appendRecord();
    await pointBaselineAt(baselineReleaseId);
    for (let i = 0; i < 105; i += 1) await appendRecord();

    const ids = (await readAllSemanticAssetReleaseRecords(root)).map((r) => r.id);
    expect(ids).toContain(baselineReleaseId);
  });

  it("stays bounded: only the baseline release is protected beyond the cap", async () => {
    const baselineReleaseId = await appendRecord();
    await pointBaselineAt(baselineReleaseId);
    for (let i = 0; i < 205; i += 1) await appendRecord();

    const records = await readAllSemanticAssetReleaseRecords(root);
    expect(records.length).toBeLessThanOrEqual(101);
  });

  it("without a baseline the cap is unchanged (oldest are dropped)", async () => {
    const first = await appendRecord();
    for (let i = 0; i < 105; i += 1) await appendRecord();

    const ids = (await readAllSemanticAssetReleaseRecords(root)).map((r) => r.id);
    expect(ids).not.toContain(first);
    expect(ids.length).toBe(100);
  });
});
