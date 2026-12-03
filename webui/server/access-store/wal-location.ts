import { constants } from "node:fs";
import { lstat, mkdir, open } from "node:fs/promises";
import path from "node:path";
import { openControlWriterConnection, openDataPlaneReaderConnection, type OpenWalConnectionOptions } from "./wal-schema.js";

async function authorityLocation(projectRoot: string, create: boolean): Promise<string> {
  const directory = path.resolve(projectRoot, ".lucy-access");
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  const stats = await lstat(directory);
  const uid = process.getuid?.();
  if (!stats.isDirectory() || (stats.mode & 0o777) !== 0o700 || (uid !== undefined && stats.uid !== uid)) {
    throw new Error("access_authority_directory_unverified");
  }
  const database = path.join(directory, "access.sqlite");
  if (create) {
    try {
      const file = await open(database, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
      await file.close();
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") throw error;
    }
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    try {
      const file = await lstat(database + suffix);
      if (!file.isFile() || file.nlink !== 1 || (file.mode & 0o777) !== 0o600 || (uid !== undefined && file.uid !== uid)) {
        throw new Error("access_authority_file_unverified");
      }
    } catch (error: unknown) {
      if (suffix === "" || (error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    }
  }
  return database;
}

export async function openPrivateAccessWriter(projectRoot: string, options?: OpenWalConnectionOptions) {
  return openControlWriterConnection(await authorityLocation(projectRoot, true), options);
}

export async function openPrivateAccessReader(projectRoot: string, options?: OpenWalConnectionOptions) {
  return openDataPlaneReaderConnection(await authorityLocation(projectRoot, false), options);
}
