import { chmod, lstat, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";

async function withRoot(fn: (root: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "lucy-authority-"));
  try {
    await fn(directory);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

describe("private access authority files", () => {
  it("the reader never creates the DB and the writer creates private WAL files", async () => {
    await withRoot(async (root) => {
      await expect(openPrivateAccessReader(root)).rejects.toMatchObject({ code: "ENOENT" });
      const directory = join(root, ".lucy-access");
      await expect(lstat(directory)).rejects.toMatchObject({ code: "ENOENT" });
      const writer = await openPrivateAccessWriter(root);
      try {
        writer.db.exec("UPDATE authority_metadata SET policy_rev = 1 WHERE singleton = 1");
        const reader = await openPrivateAccessReader(root);
        try {
          expect((await lstat(directory)).mode & 0o777).toBe(0o700);
          for (const suffix of ["", "-shm", "-wal"]) {
            expect((await lstat(writer.dbPath + suffix)).mode & 0o777).toBe(0o600);
          }
          expect(reader.db.prepare("SELECT policy_rev FROM authority_metadata").pluck().get()).toBe(1);
          await chmod(writer.dbPath, 0o644);
          await expect(openPrivateAccessReader(root)).rejects.toThrow("access_authority_file_unverified");
        } finally {
          reader.close();
        }
      } finally {
        writer.close();
      }
    });
  });

  it("refuses foreign directory or file paths carried by symlinks", async () => {
    await withRoot(async (root) => {
      await withRoot(async (outside) => {
        const directory = join(root, ".lucy-access");
        await symlink(outside, directory, "dir");
        await expect(openPrivateAccessWriter(root)).rejects.toThrow("access_authority_directory_unverified");
        await rm(directory);
        const writer = await openPrivateAccessWriter(root);
        writer.close();
        await rm(writer.dbPath);
        const sentinel = join(outside, "private");
        await writeFile(sentinel, "untouched", { mode: 0o600 });
        await symlink(sentinel, writer.dbPath);
        await expect(openPrivateAccessWriter(root)).rejects.toThrow("access_authority_file_unverified");
        await expect(openPrivateAccessReader(root)).rejects.toThrow("access_authority_file_unverified");
      });
    });
  });
});
