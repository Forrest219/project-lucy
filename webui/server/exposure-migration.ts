import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { EXPOSURE_DIR_NAME, exposurePath, resolveContentPaths } from "./paths.js";

async function directoryExists(dir: string): Promise<boolean> {
  const info = await lstat(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!info) return false;
  if (!info.isDirectory()) throw new Error(`字段暴露目录不是普通目录，拒绝迁移：${dir}`);
  return true;
}

function matchesLedger(bytes: Buffer, connectionId: string, sourceName: string): boolean {
  try {
    const ledger = parse(bytes.toString("utf8"));
    return ledger?.version === 1 && ledger.source?.connectionId === connectionId &&
      ledger.source?.sourceName === sourceName && typeof ledger.source?.schema === "string" &&
      ledger.source.schema.trim() !== "" && Array.isArray(ledger.excluded_columns) &&
      ledger.excluded_columns.every((value: unknown) => typeof value === "string");
  } catch {
    return false;
  }
}

/**
 * P1-26 D4. Install an intact file without replacing an existing ledger.
 * Once all installs succeed, move the legacy directory (including conflicts
 * and unrelated files) outside both scans. Repeating after interruption is safe.
 * Nothing here changes the activated generation or the expected ledger set.
 */
export async function migrateLegacyExposureLedgers(projectRoot: string) {
  const migrated: string[] = [];
  const removedDirs: string[] = [];
  const paths = await resolveContentPaths(projectRoot);
  if (!(await directoryExists(paths.semanticLayer))) return { migrated, removedDirs };
  const root = exposurePath(paths);
  for (const conn of await readdir(paths.semanticLayer, { withFileTypes: true })) {
    if (!conn.isDirectory() || conn.name.startsWith(".")) continue;
    const legacy = path.join(paths.semanticLayer, conn.name, "_exposure");
    if (!(await directoryExists(legacy))) continue;
    const destDir = path.join(root, conn.name);
    for (const dir of [root, destDir]) {
      await mkdir(dir, { recursive: true });
      await directoryExists(dir);
    }
    for (const file of await readdir(legacy, { withFileTypes: true })) {
      if (!file.isFile() || !/^[A-Za-z_][A-Za-z0-9_-]*\.ya?ml$/i.test(file.name)) continue;
      const sourceName = path.parse(file.name).name;
      const bytes = await readFile(path.join(legacy, file.name));
      if (!matchesLedger(bytes, conn.name, sourceName)) continue;
      const filename = `${sourceName}.yaml`;
      const dest = path.join(destDir, filename);
      const temp = path.join(destDir, `.migrating-${randomUUID()}`);
      try {
        await writeFile(temp, bytes, { flag: "wx", mode: 0o600 });
        await link(temp, dest);
        migrated.push(path.posix.join(EXPOSURE_DIR_NAME, conn.name, filename));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !(await lstat(dest)).isFile()) throw error;
      } finally {
        await rm(temp, { force: true });
      }
    }
    await rename(legacy, path.join(root, `.legacy-${conn.name}-${randomUUID()}`));
    removedDirs.push(legacy);
  }
  return { migrated, removedDirs };
}
