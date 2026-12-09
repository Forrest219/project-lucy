import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseJsonOffMainThread, shouldOffloadYamlParse } from "./yaml-parse-async";

/**
 * REQ-0173 SC-10 — compiled Manifest JSON keyed by the source YAML sha256.
 * Lives beside the WAL authority (`.lucy-access`, 0700, owner-checked); files
 * are 0600. A file is used only when its header names the requested source
 * sha256 and the payload bytes hash to the recorded payload sha256; anything
 * else is a miss and the caller parses the YAML.
 */
const FORMAT = "lucy-compiled-manifest-v1";
export const compiledManifestStoreLimits = {
  maxFileBytes: 64 * 1024 * 1024,
  maxEntries: 4096,
  maxTotalBytes: 256 * 1024 * 1024
};

/** Test-only pause point between writing the temporary file and renaming it. */
export const compiledManifestStoreTestHooks: { beforeRename?: () => Promise<void> } = {};

let directory: string | null = null;
// File name -> bytes, oldest first; bounds the store while the process runs.
const entries = new Map<string, number>();
let entryBytes = 0;
// Writes run one at a time so each reserves its room before its temporary file exists.
let writeQueue: Promise<unknown> = Promise.resolve();

function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(task, task);
  writeQueue = run.catch(() => undefined);
  return run;
}

export function compiledManifestStoreEnabled(): boolean {
  return directory !== null;
}

const ESCAPE_SLICE = 65536;

/** Escaped UTF-8 bytes of `text` as a JSON string, counted slice by slice; stops once over `budget`. */
function escapedBytes(text: string, budget: number): number {
  if (text.length > budget) return budget + 1;
  let bytes = 2;
  for (let start = 0; start < text.length && bytes <= budget; start += ESCAPE_SLICE) {
    bytes += Buffer.byteLength(JSON.stringify(text.slice(start, start + ESCAPE_SLICE))) - 2;
  }
  return bytes;
}

/**
 * Bounded pre-check before `JSON.stringify`: YAML aliases share objects and
 * expand when serialized; strings and keys count as their escaped UTF-8 bytes.
 * Mirrors `jsonCompileFits` in yaml-parse-worker.mjs.
 */
export function jsonCompileFits(value: unknown, maxBytes: number): boolean {
  const seen = new Set<object>();
  const stack: unknown[] = [value];
  let bytes = 0;
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === null || typeof node !== "object") {
      bytes += typeof node === "string" ? escapedBytes(node, maxBytes - bytes) : 24;
    } else {
      if (seen.has(node)) return false;
      seen.add(node);
      bytes += 2;
      for (const key of Object.keys(node)) {
        bytes += escapedBytes(key, maxBytes - bytes) + 2;
        stack.push((node as Record<string, unknown>)[key]);
      }
    }
    if (bytes > maxBytes) return false;
  }
  return true;
}

function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function entryPath(dir: string, sourceSha256: string, json: boolean): string {
  return path.join(dir, `${sourceSha256}.${json ? "json-mode" : "plain"}.json`);
}

function ownedPrivate(stats: { mode: number; uid: number }, mode: number): boolean {
  const uid = process.getuid?.();
  return (stats.mode & 0o777) === mode && (uid === undefined || stats.uid === uid);
}

async function privateDirectory(dir: string): Promise<boolean> {
  try {
    await mkdir(dir, { mode: 0o700 });
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") throw error;
  }
  const stats = await lstat(dir);
  return stats.isDirectory() && ownedPrivate(stats, 0o700);
}

/**
 * Enables the store under `<projectRoot>/.lucy-access` (same directory check
 * as the WAL authority, `access-store/wal-location.ts`); `null` disables it.
 */
export async function configureCompiledManifestStore(projectRoot: string | null): Promise<boolean> {
  await writeQueue;
  directory = null;
  entries.clear();
  entryBytes = 0;
  if (projectRoot === null) return false;
  const authority = path.resolve(projectRoot, ".lucy-access");
  const dir = path.join(authority, "compiled-manifests");
  if (!(await privateDirectory(authority)) || !(await privateDirectory(dir))) return false;
  await loadEntries(dir);
  directory = dir;
  return true;
}

async function loadEntries(dir: string): Promise<void> {
  const names = await readdir(dir);
  for (const name of names.filter((candidate) => candidate.includes(".tmp-"))) {
    await rm(path.join(dir, name), { force: true });
  }
  const aged = await Promise.all(names.filter((name) => name.endsWith(".json")).map(async (name) => {
    const info = await stat(path.join(dir, name)).catch(() => null);
    return { name, size: info?.size ?? 0, mtimeMs: info?.mtimeMs ?? 0 };
  }));
  aged.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const { name, size } of aged) {
    entries.set(name, size);
    entryBytes += size;
  }
  await makeRoom(dir, 0, 0);
}

/** Booked bytes leave the ledger only once the file is gone. */
async function removeEntry(dir: string, name: string): Promise<boolean> {
  try {
    await rm(path.join(dir, name), { force: true });
  } catch {
    return false;
  }
  entryBytes -= entries.get(name) ?? 0;
  entries.delete(name);
  return true;
}

/** Evicts oldest entries until `count` more entries of `size` bytes fit; false when that is impossible. */
async function makeRoom(dir: string, count: number, size: number): Promise<boolean> {
  const limits = compiledManifestStoreLimits;
  while (entries.size + count > limits.maxEntries || entryBytes + size > limits.maxTotalBytes) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined || !(await removeEntry(dir, oldest))) return false;
  }
  return true;
}

/** The compiled value for exactly these source bytes, or `undefined` on any mismatch. */
export async function loadCompiledManifest(sourceSha256: string, json: boolean): Promise<unknown | undefined> {
  const dir = directory;
  if (dir === null) return undefined;
  let handle;
  try {
    handle = await open(entryPath(dir, sourceSha256, json), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || !ownedPrivate(info, 0o600) || info.size > compiledManifestStoreLimits.maxFileBytes) return undefined;
    const bytes = await handle.readFile();
    const newline = bytes.indexOf(0x0a);
    if (newline < 0) return undefined;
    const header = JSON.parse(bytes.subarray(0, newline).toString("utf8")) as Record<string, unknown>;
    const payload = bytes.subarray(newline + 1);
    if (header.format !== FORMAT || header.sourceSha256 !== sourceSha256 || header.payloadSha256 !== sha256(payload)) {
      return undefined;
    }
    const text = payload.toString("utf8");
    return shouldOffloadYamlParse(text) ? await parseJsonOffMainThread(text) : JSON.parse(text);
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

/**
 * Persists `value` for these source bytes when it survives a JSON round trip
 * unchanged. Returns whether a file was written; failures leave the YAML path
 * authoritative.
 */
export async function storeCompiledManifest(sourceSha256: string, json: boolean, value: unknown): Promise<boolean> {
  if (directory === null) return false;
  let payload: string | undefined;
  try {
    if (!jsonCompileFits(value, compiledManifestStoreLimits.maxFileBytes)) return false;
    payload = JSON.stringify(value);
    if (payload === undefined || !isDeepStrictEqual(JSON.parse(payload), value)) return false;
  } catch {
    return false;
  }
  return storeCompiledPayload(sourceSha256, json, payload);
}

/** Persists JSON text already checked to round-trip to the parsed value (the YAML worker does this for large files). */
export async function storeCompiledPayload(sourceSha256: string, json: boolean, payload: string): Promise<boolean> {
  const dir = directory;
  if (dir === null) return false;
  const header = JSON.stringify({ format: FORMAT, sourceSha256, payloadSha256: sha256(payload) });
  const content = `${header}\n${payload}`;
  const size = Buffer.byteLength(content, "utf8");
  if (size > compiledManifestStoreLimits.maxFileBytes) return false;
  const destination = entryPath(dir, sourceSha256, json);
  const name = path.basename(destination);
  return serialized(async () => {
    if (directory !== dir) return false;
    if (entries.has(name) && !(await removeEntry(dir, name))) return false;
    if (!(await makeRoom(dir, 1, size))) return false;
    const temporary = `${destination}.tmp-${randomUUID()}`;
    entries.set(name, size);
    entryBytes += size;
    try {
      const handle = await open(temporary, "wx", 0o600);
      try {
        await handle.writeFile(content, "utf8");
      } finally {
        await handle.close();
      }
      await compiledManifestStoreTestHooks.beforeRename?.();
      await rename(temporary, destination);
      return true;
    } catch {
      entries.delete(name);
      if (await rm(temporary, { force: true }).then(() => true, () => false)) {
        entryBytes -= size;
      } else {
        // The leftover temporary file keeps its reservation; eviction retries its removal.
        entries.set(path.basename(temporary), size);
      }
      return false;
    }
  });
}
