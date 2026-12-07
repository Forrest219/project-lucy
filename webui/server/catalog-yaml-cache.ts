import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { parse, parseDocument } from "yaml";
import { currentRevisionLedger, metaSignature } from "./display-revisions";
import { createLatestCoalescer } from "./runtime/latest-coalescer";
import { countEntryPerf } from "./entry-performance-timing";
import { parseYamlOffMainThread, shouldOffloadYamlParse } from "./yaml-parse-async";

// Keep the formal catalog's per-table overlays resident within the byte cap.
const MAX_FILES = 4096;
const MAX_SOURCE_BYTES = 16 * 1024 * 1024;

// P1-82：同一文件的并发 realpath／stat 共享一次尾随执行（调用后才开始，无陈旧窗口），
// 避免 N 个并发问数各自对同一批 YAML 排队占用 libuv 线程池。
const coalescedRealpath = createLatestCoalescer((file: string) => realpath(file));
const coalescedStat = createLatestCoalescer((file: string) => stat(file));

type ParsedFile = { meta: string; digest: string; bytes: number; value: unknown };
type FileRead = { value: unknown; digest: string } | { unsharedText: string };

const files = new Map<string, ParsedFile>();
const pending = new Map<string, Promise<FileRead | null>>();
let retainedBytes = 0;

// Iterative, allocation-light deep freeze (REQ-0171 D171-06): no per-object
// `Object.values` array across the hundreds of thousands of manifest nodes.
// Returns false on the first non-plain object (Date, Set, Uint8Array, ...).
function freezeValue(value: unknown): boolean {
  if (value === null || typeof value !== "object") return true;
  const stack: object[] = [value];
  while (stack.length > 0) {
    const node = stack.pop() as Record<string, unknown>;
    if (Object.isFrozen(node)) continue;
    const isArray = Array.isArray(node);
    if (!isArray && Object.getPrototypeOf(node) !== Object.prototype) return false;
    Object.freeze(node);
    if (isArray) {
      const items = node as unknown as unknown[];
      for (let i = 0; i < items.length; i += 1) {
        const child = items[i];
        if (child !== null && typeof child === "object") stack.push(child);
      }
    } else {
      for (const key in node) {
        const child = node[key];
        if (child !== null && typeof child === "object") stack.push(child);
      }
    }
  }
  return true;
}

function forget(file: string): void {
  const prior = files.get(file);
  if (!prior) return;
  retainedBytes -= prior.bytes;
  files.delete(file);
}

function remember(file: string, entry: ParsedFile): void {
  forget(file);
  if (entry.bytes > MAX_SOURCE_BYTES) return;
  files.set(file, entry);
  retainedBytes += entry.bytes;
  while (files.size > MAX_FILES || retainedBytes > MAX_SOURCE_BYTES) {
    const oldest = files.keys().next().value;
    if (oldest === undefined) break;
    forget(oldest);
  }
}

// 只读观测：累计 YAML 解析墙钟（P1-75 增量 B 拆分 enrich_ms 用）；并发请求的差值会互相混入，仅作定位参考。
let parseMsTotal = 0;
export function catalogYamlParseMsTotal(): number {
  return parseMsTotal;
}

async function parseFileAsync(file: string, text: string, json = false): Promise<unknown> {
  const started = performance.now();
  try {
    countEntryPerf("catalogYamlParses");
    if (file.includes("/_schema/")) countEntryPerf("manifestParses");
    if (shouldOffloadYamlParse(text)) {
      return await parseYamlOffMainThread(text, { json });
    }
    if (!json) return parse(text);
    const document = parseDocument(text, { prettyErrors: true });
    if (document.errors.length > 0) throw document.errors[0];
    return document.toJSON();
  } finally {
    parseMsTotal += performance.now() - started;
  }
}

async function parseStableFile(file: string, meta: string, json = false): Promise<FileRead | null> {
  const content = await readFile(file);
  if (metaSignature(await stat(file)) !== meta) return null;
  const text = content.toString("utf8");
  const value = await parseFileAsync(file, text, json);
  // YAML 1.1 tags can construct mutable Date, Set and binary objects.
  // Fresh conversion preserves their types without sharing mutable state.
  if (!freezeValue(value)) return { unsharedText: text };
  const entry = { meta, digest: createHash("sha256").update(content).digest("hex"), bytes: content.length, value };
  remember(file, entry);
  return entry;
}

/**
 * The resident frozen value parsed from exactly the bytes with this SHA-256 hex
 * digest, or `undefined`. Never reads or parses: callers that already hold
 * fresh bytes use it to skip a second parse of identical content.
 */
export async function residentCatalogYamlByDigest(filePath: string, digest: string): Promise<unknown | undefined> {
  let file: string;
  try {
    file = await coalescedRealpath(filePath);
  } catch {
    return undefined;
  }
  const cached = files.get(file);
  return cached?.digest === digest ? cached.value : undefined;
}

/**
 * The resident frozen value for this file when its current stat signature (and
 * any accepted revision digest) still matches, else `undefined`. Never reads or
 * parses and never inserts: lets a cold scan reuse an existing parse without
 * retaining a new one.
 */
export async function peekResidentCatalogYaml(filePath: string): Promise<{ value: unknown } | undefined> {
  try {
    const file = await coalescedRealpath(filePath);
    const cached = files.get(file);
    if (!cached) return undefined;
    const meta = metaSignature(await coalescedStat(file));
    const accepted = currentRevisionLedger()?.get(file);
    const verifiedDigest = accepted?.meta === meta ? accepted.digest : undefined;
    if (cached.meta !== meta || (verifiedDigest !== undefined && cached.digest !== verifiedDigest)) return undefined;
    return { value: cached.value };
  } catch {
    return undefined;
  }
}

/** Reuse file facts only. Callers own path admission, validation and authorization. */
export async function readCatalogYaml(filePath: string, options: { json?: boolean } = {}): Promise<unknown> {
  return (await readCatalogYamlEntry(filePath, options)).value;
}

/** {@link readCatalogYaml} plus the SHA-256 hex digest of the bytes the value was parsed from. */
export async function readCatalogYamlEntry(
  filePath: string,
  options: { json?: boolean } = {}
): Promise<{ value: unknown; digest: string }> {
  const file = await coalescedRealpath(filePath);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let meta: string;
    try {
      meta = metaSignature(await coalescedStat(file));
    } catch (error) {
      forget(file);
      throw error;
    }
    const accepted = currentRevisionLedger()?.get(file);
    const verifiedDigest = accepted?.meta === meta ? accepted.digest : undefined;
    const cached = files.get(file);
    if (cached?.meta === meta && (verifiedDigest === undefined || cached.digest === verifiedDigest)) {
      files.delete(file);
      files.set(file, cached);
      countEntryPerf("catalogYamlHits");
      return { value: cached.value, digest: cached.digest };
    }
    const key = JSON.stringify([file, meta, verifiedDigest, Boolean(options.json)]);
    let work = pending.get(key);
    if (work) {
      countEntryPerf("catalogYamlJoins");
    } else {
      work = parseStableFile(file, meta, Boolean(options.json)).finally(() => pending.delete(key));
      pending.set(key, work);
    }
    const fresh = await work;
    if (fresh) {
      if (!("unsharedText" in fresh)) return { value: fresh.value, digest: fresh.digest };
      return {
        value: await parseFileAsync(file, fresh.unsharedText, options.json),
        digest: createHash("sha256").update(fresh.unsharedText).digest("hex")
      };
    }
  }
  throw new Error("File changed while reading catalog YAML");
}
