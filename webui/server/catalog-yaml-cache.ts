import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readFile, realpath, stat } from "node:fs/promises";
import { parseDocument } from "yaml";
import { currentRevisionLedger, metaSignature } from "./display-revisions";
import { createLatestCoalescer } from "./runtime/latest-coalescer";
import { countEntryPerf } from "./entry-performance-timing";
import {
  compiledManifestStoreEnabled,
  compiledManifestStoreLimits,
  loadCompiledManifest,
  storeCompiledManifest,
  storeCompiledPayload
} from "./compiled-manifest-store";
import { parseYamlOffMainThread, parseYamlOffMainThreadCompiled, shouldOffloadYamlParse } from "./yaml-parse-async";

// Keep the formal catalog's per-table overlays resident within the byte cap.
const MAX_FILES = 4096;
const MAX_SOURCE_BYTES = 16 * 1024 * 1024;

// P1-82：同一文件的并发 realpath／stat 共享一次尾随执行（调用后才开始，无陈旧窗口），
// 避免 N 个并发问数各自对同一批 YAML 排队占用 libuv 线程池。
const coalescedRealpath = createLatestCoalescer((file: string) => realpath(file));
const coalescedStat = createLatestCoalescer((file: string) => stat(file));

type ParsedFile = { meta: string; digest: string; bytes: number; value: unknown; bothModes?: boolean };
export type OverlayScan = () => ReadonlySet<string>;

type CatalogReadOptions = {
  json?: boolean;
  /** Lazily built admission hint. Never participates in revision checks. */
  overlayScan?: OverlayScan;
};
type FileRead = { value: unknown; digest: string } | { unsharedText: string };

// Keyed by path and parse mode: JSON mode turns YAML timestamps into strings.
const files = new Map<string, ParsedFile>();

function residentKey(file: string, json: boolean): string {
  return `${json ? "json" : "plain"}\0${file}`;
}
const pending = new Map<string, Promise<FileRead | null>>();
let retainedBytes = 0;

function freezeValue(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return true;
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return false;
  Object.freeze(value);
  return Object.values(value).every(freezeValue);
}

function forget(file: string): void {
  const prior = files.get(file);
  if (!prior) return;
  retainedBytes -= prior.bytes;
  files.delete(file);
}

function remember(file: string, entry: ParsedFile, overlayScan?: OverlayScan): void {
  forget(file);
  if (entry.bytes > MAX_SOURCE_BYTES) return;
  // A scan as large as the resident set can evict every upcoming hit.
  // Avoid displacing the next overlay in the same scan. Unrelated old
  // entries, narrow reads and the strict guard still rotate through the LRU.
  if (overlayScan && (files.size >= MAX_FILES || retainedBytes + entry.bytes > MAX_SOURCE_BYTES)) {
    const oldest = files.keys().next().value;
    const paths = overlayScan();
    if (oldest && paths.size >= files.size && paths.has(oldest.slice(oldest.indexOf("\0") + 1))) return;
  }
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

async function parseFileAsync(
  file: string,
  text: string,
  json = false,
  compiled = false
): Promise<{ value: unknown; compiledPayload?: string; otherModeValue?: unknown }> {
  const started = performance.now();
  try {
    countEntryPerf("catalogYamlParses");
    if (file.includes("/_schema/")) countEntryPerf("manifestParses");
    if (shouldOffloadYamlParse(text)) {
      return compiled
        ? await parseYamlOffMainThreadCompiled(text, { json, maxBytes: compiledManifestStoreLimits.maxFileBytes })
        : { value: await parseYamlOffMainThread(text, { json }) };
    }
    const document = parseDocument(text, { prettyErrors: true });
    if (document.errors.length > 0) throw document.errors[0];
    // One syntax parse supplies both read-only projections. Explicit timestamp
    // tags still keep Date in plain mode and ISO text in JSON mode.
    const plain = document.toJS();
    const jsonValue = document.toJSON();
    return { value: json ? jsonValue : plain, otherModeValue: json ? plain : jsonValue };
  } finally {
    parseMsTotal += performance.now() - started;
  }
}

async function parseWithCompiledManifest(file: string, text: string, digest: string, json: boolean): Promise<{ value: unknown; otherModeValue?: unknown }> {
  if (!file.includes("/_schema/") || !compiledManifestStoreEnabled()) return parseFileAsync(file, text, json);
  const compiled = await loadCompiledManifest(digest, json);
  if (compiled !== undefined) {
    countEntryPerf("compiledManifestHits");
    return { value: compiled };
  }
  const { value, compiledPayload, otherModeValue } = await parseFileAsync(file, text, json, true);
  if (compiledPayload !== undefined) await storeCompiledPayload(digest, json, compiledPayload);
  else if (!shouldOffloadYamlParse(text)) await storeCompiledManifest(digest, json, value);
  return { value, ...(otherModeValue !== undefined ? { otherModeValue } : {}) };
}

async function parseStableFile(
  file: string, meta: string, { json = false, overlayScan }: CatalogReadOptions
): Promise<FileRead | null> {
  const content = await readFile(file);
  if (metaSignature(await stat(file)) !== meta) return null;
  const text = content.toString("utf8");
  const digest = createHash("sha256").update(content).digest("hex");
  const parsed = await parseWithCompiledManifest(file, text, digest, json);
  const { value } = parsed;
  // A newer one-mode parse must not be shadowed by an older shared entry.
  const prior = files.get(residentKey(file, false));
  if (prior?.bothModes && (prior.meta !== meta || prior.digest !== digest)) {
    forget(residentKey(file, false));
  }
  const immutable = freezeValue(value);
  if (Object.hasOwn(parsed, "otherModeValue") && freezeValue(parsed.otherModeValue)) {
    // At 3,400 overlays two identical projections per path exhaust the 4,096
    // entry LRU on EVERY sequential scan. Charge a single immutable graph
    // once. Different projections (notably timestamps) stay mode-specific.
    if (immutable && isDeepStrictEqual(value, parsed.otherModeValue)) {
      const entry = { meta, digest, bytes: content.length, value, bothModes: true };
      forget(residentKey(file, true));
      remember(residentKey(file, false), entry, overlayScan);
      return entry;
    }
    remember(residentKey(file, !json), { meta, digest, bytes: content.length, value: parsed.otherModeValue }, overlayScan);
  }
  // YAML 1.1 tags can construct mutable Date, Set and binary objects.
  // Fresh conversion preserves their types without sharing mutable state.
  if (!immutable) return { unsharedText: text };
  const entry = { meta, digest, bytes: content.length, value };
  remember(residentKey(file, json), entry, overlayScan);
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
  const cached = files.get(residentKey(file, false));
  return cached?.digest === digest ? cached.value : undefined;
}

/**
 * A covered blob is read and verified independently on every invocation.
 * Share only its immutable JSON parse in the existing byte-bounded LRU,
 * never the caller's proof, connection visibility, grain or policy decision.
 * Separate namespace from entries that are admitted by filesystem metadata.
 */
export async function parseVerifiedDetailManifest(
  root: string, logicalPath: string, generation: string, bytes: Buffer
): Promise<unknown> {
  const key = "published-json\0" + JSON.stringify([root, logicalPath]);
  const digest = createHash("sha256").update(bytes).digest("hex");
  const entry = files.get(key);
  if (entry && entry.meta === generation && entry.digest === digest) {
    files.delete(key);
    files.set(key, entry);
    return entry.value;
  }
  const value = await parseYamlOffMainThread(bytes.toString("utf8"), { json: true });
  if (bytes.length <= MAX_SOURCE_BYTES && freezeValue(value)) {
    remember(key, { meta: generation, digest, bytes: bytes.length, value });
  }
  return value;
}

/** Reuse file facts only. Callers own path admission, validation and authorization. */
export async function readCatalogYaml(filePath: string, options: CatalogReadOptions = {}): Promise<unknown> {
  return (await readCatalogYamlEntry(filePath, options)).value;
}

/** Scheduling hint only. A hit does not establish freshness or even existence. */
export function hasPlainCatalogSlot(absolutePath: string): boolean {
  return files.has(residentKey(absolutePath, false));
}

/** {@link readCatalogYaml} plus the SHA-256 hex digest of the bytes the value was parsed from. */
export async function readCatalogYamlEntry(
  filePath: string,
  options: CatalogReadOptions = {}
): Promise<{ value: unknown; digest: string }> {
  const file = await coalescedRealpath(filePath);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let meta: string;
    try {
      meta = metaSignature(await coalescedStat(file));
    } catch (error) {
      forget(residentKey(file, false));
      forget(residentKey(file, true));
      throw error;
    }
    const accepted = currentRevisionLedger()?.get(file);
    const verifiedDigest = accepted?.meta === meta ? accepted.digest : undefined;
    const plain = residentKey(file, false);
    const resident = options.json && !files.get(plain)?.bothModes ? residentKey(file, true) : plain;
    const cached = files.get(resident);
    if (cached?.meta === meta && (verifiedDigest === undefined || cached.digest === verifiedDigest)) {
      files.delete(resident);
      files.set(resident, cached);
      countEntryPerf("catalogYamlHits");
      return { value: cached.value, digest: cached.digest };
    }
    const key = JSON.stringify([file, meta, verifiedDigest, Boolean(options.json)]);
    let work = pending.get(key);
    if (work) {
      countEntryPerf("catalogYamlJoins");
    } else {
      work = parseStableFile(file, meta, options).finally(() => pending.delete(key));
      pending.set(key, work);
    }
    const fresh = await work;
    if (fresh) {
      if (!("unsharedText" in fresh)) return { value: fresh.value, digest: fresh.digest };
      return {
        value: (await parseFileAsync(file, fresh.unsharedText, options.json)).value,
        digest: createHash("sha256").update(fresh.unsharedText).digest("hex")
      };
    }
  }
  throw new Error("File changed while reading catalog YAML");
}
