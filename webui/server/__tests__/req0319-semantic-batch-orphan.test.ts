import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  INTERRUPTED_BY_RESTART,
  INSTANCE_RESTARTED_REASON,
  reconcileSemanticBatchOrphans
} from "../runtime/semantic-batch-orphan-reconcile.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots.length = 0;
});

async function setupTaskDir() {
  const projectRoot = await mkdtemp(path.join(tmpdir(), "req0319-orphan-"));
  roots.push(projectRoot);
  const tasksDir = path.join(projectRoot, ".ktx-ui", "semantic-batch-tasks");
  await mkdir(tasksDir, { recursive: true });
  await writeFile(path.join(tasksDir, "queued-old.json"), JSON.stringify({
    taskId: "task-queued-old",
    status: "queued",
    runtimeRunId: "run_previous"
  }));
  await writeFile(path.join(tasksDir, "running-old.json"), JSON.stringify({
    taskId: "task-running-old",
    status: "running",
    runtimeRunId: "run_previous"
  }));
  await writeFile(path.join(tasksDir, "running-legacy.json"), JSON.stringify({
    taskId: "task-running-legacy",
    status: "running"
  }));
  await writeFile(path.join(tasksDir, "running-current.json"), JSON.stringify({
    taskId: "task-running-current",
    status: "running",
    runtimeRunId: "run_current"
  }));
  await writeFile(path.join(tasksDir, "completed-old.json"), JSON.stringify({
    taskId: "task-completed-old",
    status: "completed",
    runtimeRunId: "run_previous"
  }));
  await writeFile(path.join(tasksDir, "broken.json"), "{bad json");
  return { projectRoot, tasksDir };
}

describe("REQ-0319 §4.1 semantic batch orphan reconciliation", () => {
  it("recovers queued/running records from older runs and is idempotent", async () => {
    const { projectRoot, tasksDir } = await setupTaskDir();
    const first = await reconcileSemanticBatchOrphans(projectRoot, {
      runtimeRunId: "run_current",
      now: () => Date.parse("2026-12-27T15:00:00.000Z")
    });
    expect(first.scanned).toBe(5);
    expect(first.recovered.sort()).toEqual(["task-queued-old", "task-running-legacy", "task-running-old"]);
    expect(first.unchanged).toBe(2);
    expect(first.invalid).toEqual(["broken.json"]);

    for (const name of ["queued-old.json", "running-old.json", "running-legacy.json"]) {
      const record = JSON.parse(await readFile(path.join(tasksDir, name), "utf8"));
      expect(record.status).toBe(INTERRUPTED_BY_RESTART);
      expect(record.recoveryReason).toBe(INSTANCE_RESTARTED_REASON);
      expect(record.finishedAt).toBe("2026-12-27T15:00:00.000Z");
    }
    const completed = JSON.parse(await readFile(path.join(tasksDir, "completed-old.json"), "utf8"));
    expect(completed.status).toBe("completed");
    expect(completed.finishedAt).toBeUndefined();

    const second = await reconcileSemanticBatchOrphans(projectRoot, { runtimeRunId: "run_current" });
    expect(second.recovered).toEqual([]);
    expect(second.unchanged).toBe(5);
  });
});
