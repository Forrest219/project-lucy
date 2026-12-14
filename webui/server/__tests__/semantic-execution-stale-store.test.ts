import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  armSemanticExecutionStale,
  clearSemanticExecutionStale,
  isSemanticExecutionStale,
  resetSemanticExecutionGateForTests
} from "../semantic-execution-settle.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, readFile: vi.fn(actual.readFile), rename: vi.fn(actual.rename) };
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("semantic execution stale store commits", () => {
  let root: string;
  let gate: string;

  beforeEach(async () => {
    vi.mocked(rename).mockReset();
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    vi.mocked(rename).mockImplementation(actual.rename);
    vi.mocked(readFile).mockClear();
    resetSemanticExecutionGateForTests();
    root = await mkdtemp(path.join(os.tmpdir(), "lucy-stale-store-"));
    gate = path.join(root, ".ktx-ui", "semantic-execution-stale.json");
    await mkdir(path.dirname(gate), { recursive: true });
    await writeFile(gate, JSON.stringify({
      version: 1,
      sources: { "conn/old": { releaseId: "old-release", armedAt: "2026-12-11" } }
    }));
    expect(await isSemanticExecutionStale(root, "conn", "old")).toBe(true);
  });

  afterEach(async () => {
    resetSemanticExecutionGateForTests();
    await rm(root, { recursive: true, force: true });
  });

  it("keeps healthy reads in memory", async () => {
    const reads = vi.mocked(readFile).mock.calls.length;
    expect(await isSemanticExecutionStale(root, "conn", "old")).toBe(true);
    expect(await isSemanticExecutionStale(root, "conn", "new")).toBe(false);
    expect(vi.mocked(readFile).mock.calls).toHaveLength(reads);
  });

  it.each(["arm", "clear"] as const)(
    "serializes overlapping %s and the opposite mutation without exposing an uncommitted cache",
    async (first) => {
      const entered = deferred();
      const release = deferred();
      const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
      vi.mocked(rename).mockImplementationOnce(async (...args) => {
        entered.resolve();
        await release.promise;
        return actual.rename(...args);
      });

      const firstWrite = first === "arm"
        ? armSemanticExecutionStale(root, "new-release", ["conn/new"])
        : clearSemanticExecutionStale(root, ["conn/old"]);
      await entered.promise;
      let secondFinished = false;
      const secondWrite = (first === "arm"
        ? clearSemanticExecutionStale(root, ["conn/old"])
        : armSemanticExecutionStale(root, "new-release", ["conn/new"])
      ).then(() => { secondFinished = true; });

      try {
        expect(await isSemanticExecutionStale(root, "conn", "old")).toBe(true);
        expect(await isSemanticExecutionStale(root, "conn", "new")).toBe(false);
        expect(secondFinished).toBe(false);
      } finally {
        release.resolve();
        await Promise.all([firstWrite, secondWrite]);
      }

      expect(JSON.parse(await readFile(gate, "utf8")).sources).toEqual({
        "conn/new": expect.objectContaining({ releaseId: "new-release" })
      });
      expect(await isSemanticExecutionStale(root, "conn", "old")).toBe(false);
      expect(await isSemanticExecutionStale(root, "conn", "new")).toBe(true);
    }
  );

  it.each(["arm", "clear"] as const)("keeps the committed cache after a failed %s rename", async (operation) => {
    vi.mocked(rename).mockRejectedValueOnce(new Error("injected gate rename failure"));
    const mutation = operation === "arm"
      ? armSemanticExecutionStale(root, "new-release", ["conn/new"])
      : clearSemanticExecutionStale(root, ["conn/old"]);
    await expect(mutation).rejects.toThrow("injected gate rename failure");
    expect(await isSemanticExecutionStale(root, "conn", "old")).toBe(true);
    expect(await isSemanticExecutionStale(root, "conn", "new")).toBe(false);
    expect(Object.keys(JSON.parse(await readFile(gate, "utf8")).sources)).toEqual(["conn/old"]);

    // A rejected mutation must also release the queue for the next publisher.
    await armSemanticExecutionStale(root, "next-release", ["conn/next"]);
    expect(await isSemanticExecutionStale(root, "conn", "next")).toBe(true);
  });
});
