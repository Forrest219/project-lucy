/**
 * REQ-0183 D-G8 — a stale field-exposure ledger in the ktx sibling view must
 * be pruned before ktx walks semantic-layer. The content-root ledger stays.
 */
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reindexProject } from "../ktx";
import { invalidateContentPathsCache } from "../paths";

let projectRoot: string | undefined;
let configDir: string | undefined;

beforeEach(() => {
  invalidateContentPathsCache();
});

afterEach(async () => {
  delete process.env.LUCY_CONTENT_ROOT;
  invalidateContentPathsCache();
  if (projectRoot) {
    await rm(projectRoot, { recursive: true, force: true });
    projectRoot = undefined;
  }
  if (configDir) {
    await rm(configDir, { recursive: true, force: true });
    configDir = undefined;
  }
});

describe("prepareSemanticLayerForKtx via reindexProject", () => {
  it("prunes stale sibling _exposure directories and keeps the content-root ledger", async () => {
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-ktx-prune-root-"));
    configDir = await mkdtemp(path.join(os.tmpdir(), "lucy-ktx-prune-config-"));
    process.env.LUCY_CONTENT_ROOT = configDir;
    invalidateContentPathsCache();

    const connDir = path.join(configDir, "semantic-layer", "demo");
    await mkdir(path.join(connDir, "_exposure"), { recursive: true });
    await writeFile(path.join(connDir, "orders.yaml"), "name: orders\n", "utf8");
    const ledgerPath = path.join(connDir, "_exposure", "orders.yaml");
    await writeFile(ledgerPath, "version: 1\nexcluded_columns: [secret]\n", "utf8");

    const staleSiblingLedger = path.join(projectRoot, "semantic-layer", "demo", "_exposure", "orders.yaml");
    await mkdir(path.dirname(staleSiblingLedger), { recursive: true });
    await writeFile(staleSiblingLedger, "version: 1\nexcluded_columns: [secret]\n", "utf8");

    const result = await reindexProject(projectRoot, {
      execFileImpl: vi.fn((
        _cmd: string,
        _args: readonly string[],
        _opts: unknown,
        cb: (error: null, stdout: string, stderr: string) => void
      ) => {
        cb(null, "reindex\tok", "");
      }) as never
    });
    expect(result.exitCode).toBe(0);

    await expect(stat(staleSiblingLedger)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(ledgerPath)).resolves.toBeTruthy();
  });
});
