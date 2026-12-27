/**
 * REQ-0183 D-G8 + P1-26 D4 — a stale field-exposure ledger in the ktx sibling
 * view must be pruned before ktx walks semantic-layer, and any legacy ledger
 * under <contentRoot>/semantic-layer/<conn>/_exposure/ is migrated to
 * <contentRoot>/exposure/<conn>/ with the legacy directory removed.
 */
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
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
  it("prunes stale sibling _exposure directories and migrates legacy content-root ledger to exposure/", async () => {
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-ktx-prune-root-"));
    configDir = await mkdtemp(path.join(os.tmpdir(), "lucy-ktx-prune-config-"));
    process.env.LUCY_CONTENT_ROOT = configDir;
    invalidateContentPathsCache();

    const connDir = path.join(configDir, "semantic-layer", "demo");
    await mkdir(path.join(connDir, "_exposure"), { recursive: true });
    await writeFile(path.join(connDir, "orders.yaml"), "name: orders\n", "utf8");
    const legacyLedgerPath = path.join(connDir, "_exposure", "orders.yaml");
    const ledgerYaml = "version: 1\nsource: { connectionId: demo, schema: sales, sourceName: orders }\nexcluded_columns: [secret]\n";
    await writeFile(legacyLedgerPath, ledgerYaml, "utf8");

    const staleSiblingLedger = path.join(projectRoot, "semantic-layer", "demo", "_exposure", "orders.yaml");
    await mkdir(path.dirname(staleSiblingLedger), { recursive: true });
    await writeFile(staleSiblingLedger, ledgerYaml, "utf8");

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
    await expect(stat(legacyLedgerPath)).rejects.toMatchObject({ code: "ENOENT" });
    const migratedLedgerPath = path.join(configDir, "exposure", "demo", "orders.yaml");
    await expect(readFile(migratedLedgerPath, "utf8")).resolves.toBe(ledgerYaml);
  });
});
