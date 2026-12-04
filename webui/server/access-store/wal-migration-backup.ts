import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";
import { stableJson } from "../config-digest.js";
import type { AccessColdSnapshot, AccessDataPlaneReader } from "./types.js";

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function safetyState(snapshot: AccessColdSnapshot) {
  return {
    accessVersion: snapshot.version,
    revokedTokens: snapshot.revokedTokens,
    guards: snapshot.guards,
    recovery: snapshot.recovery
  };
}

async function verifyReadOnlyFile(file: string, expected: string): Promise<void> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stats = await handle.stat();
    const uid = process.getuid?.();
    if (!stats.isFile() || stats.nlink !== 1 || (stats.mode & 0o777) !== 0o400 ||
        (uid !== undefined && stats.uid !== uid) || stats.size !== Buffer.byteLength(expected) ||
        await handle.readFile("utf8") !== expected) {
      throw new Error("migration_backup_unverified");
    }
  } finally {
    await handle.close();
  }
}

async function publishReadOnlyFile(destination: string, contents: string): Promise<void> {
  try {
    await verifyReadOnlyFile(destination, contents);
    return;
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
  }
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, "wx", 0o400);
    try {
      await file.writeFile(contents, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    // The content-derived destination is identical for concurrent retries.
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
  await verifyReadOnlyFile(destination, contents);
}

/** Capture the old authority for explicit migration. An incomplete backup has no completion manifest. */
export async function captureLegacyMigrationBackup(projectRoot: string, reader: Pick<AccessDataPlaneReader, "loadColdProof">) {
  const proof = await reader.loadColdProof();
  if (proof.status !== "ok") throw new Error("migration_legacy_authority_unverified");
  const root = path.resolve(projectRoot, ".lucy-access");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const stats = await lstat(root);
  const uid = process.getuid?.();
  if (!stats.isDirectory() || (stats.mode & 0o777) !== 0o700 || (uid !== undefined && stats.uid !== uid)) {
    throw new Error("migration_backup_directory_unverified");
  }
  const { snapshot } = proof;
  const accessDigest = digest(snapshot.raw);
  const safety = safetyState(snapshot);
  const sourceDigest = digest(stableJson({ accessDigest, safety }));
  const sourceStamp = new Date(snapshot.mtimeMs).toISOString().replaceAll(":", "-");
  const yamlPath = path.join(root, `access.yaml.${sourceStamp}.${sourceDigest}.pre-migration.bak`);
  const manifestPath = path.join(root, `${sourceDigest}.pre-migration.json`);
  const manifest = `${stableJson({ format: 1, accessDigest, sourceDigest, safety })}\n`;
  await publishReadOnlyFile(yamlPath, snapshot.raw);
  const latest = await reader.loadColdProof();
  if (latest.status !== "ok" || latest.snapshot.raw !== snapshot.raw ||
      stableJson(safetyState(latest.snapshot)) !== stableJson(safety)) {
    throw new Error("migration_legacy_authority_changed");
  }
  await publishReadOnlyFile(manifestPath, manifest);
  const directory = await open(root, "r");
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
  return { snapshot, sourceDigest, yamlPath, manifestPath };
}
