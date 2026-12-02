import { lstat, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AccessColdProof, AccessColdSnapshot } from "./types.js";
import { captureLegacyMigrationBackup } from "./wal-migration-backup.js";

const snapshot: AccessColdSnapshot = {
  config: { users: [] }, raw: "# exact backup bytes\nusers: []\n", version: "date-digest", mtimeMs: 1_735_689_600_000,
  guards: [], revokedTokens: [{ tokenHash: "sha256:fixture", revokedAt: "2025-01-01", reason: null }],
  recovery: { required: false },
  authority: { accessYamlPath: "", auditDbPath: "", revokedTokenCount: 1, guardCount: 0, loadedAtMs: 0 }
};

async function withRoot(work: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-migration-backup-"));
  try {
    await work(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("legacy authority backup", () => {
  it("retains original YAML and revocations in read-only private artifacts and safely replays", async () => {
    await withRoot(async (root) => {
      const reader = { loadColdProof: vi.fn(async (): Promise<AccessColdProof> => ({ status: "ok", snapshot })) };
      const backup = await captureLegacyMigrationBackup(root, reader);
      expect(await captureLegacyMigrationBackup(root, reader)).toEqual(backup);
      expect((await lstat(backup.yamlPath)).mode & 0o777).toBe(0o400);
      expect((await lstat(backup.manifestPath)).mode & 0o777).toBe(0o400);
      expect(await readFile(backup.yamlPath, "utf8")).toBe(snapshot.raw);
      expect(JSON.parse(await readFile(backup.manifestPath, "utf8"))).toMatchObject({
        sourceDigest: backup.sourceDigest, safety: { revokedTokens: snapshot.revokedTokens, accessVersion: snapshot.version }
      });
      expect(await readdir(path.dirname(backup.yamlPath))).toHaveLength(2);
    });
  });

  it("withholds a completion manifest if a revocation changes during backup", async () => {
    await withRoot(async (root) => {
      const reader = { loadColdProof: vi.fn<() => Promise<AccessColdProof>>()
        .mockResolvedValueOnce({ status: "ok", snapshot })
        .mockResolvedValueOnce({ status: "ok", snapshot: { ...snapshot, revokedTokens: [] } }) };
      await expect(captureLegacyMigrationBackup(root, reader)).rejects.toThrow("migration_legacy_authority_changed");
      expect(await readdir(path.join(root, ".lucy-access"))).toEqual([expect.stringMatching(/\.pre-migration\.bak$/)]);
    });
  });
});
