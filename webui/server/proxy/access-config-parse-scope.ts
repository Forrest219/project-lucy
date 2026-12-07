import { AsyncLocalStorage } from "node:async_hooks";
import type { AccessConfig } from "./identity.js";

/**
 * Per-operation reuse of access-config work (REQ-0172, REQ-0213 / D171-07).
 *
 * One admin write used to read, re-render, parse and digest the ~0.5 MiB
 * access config about eleven times, but only for two distinct documents
 * (baseline and candidate). Each full pass costs 150-400 ms and 25-60 MiB of
 * transient heap, so inside an operation scope:
 *
 *  - the same raw text is parsed once and later callers of `parseAccessConfigText`
 *    receive an independent deep copy (kept for callers that still hand us text);
 *  - a verified authoritative document (raw + config + digest) is shared by
 *    the reads of ONE write, keyed by `(authority, policyRev, digest)`;
 *  - canonical renders and digests of an immutable-by-contract candidate are
 *    memoized by OBJECT IDENTITY (`WeakMap`), never by serializing the whole
 *    document into a key;
 *  - digests of a raw text are memoized by the text (strings only, no clone).
 *
 * What this does not do: it never skips reading the durable header, never
 * serves a document across a revision change, and nothing outlives the
 * operation. Failures are never cached.
 */
const MAX_ENTRIES = 3;

type Scope = {
  parsed: Map<string, AccessConfig>;
  parses: number;
  hits: number;
  fullParses: number;
  fullRenders: number;
  fullDigests: number;
  fullReconstructions: number;
  verified: Map<string, unknown>;
  textDigests: Map<string, string>;
  renders: WeakMap<object, string>;
  digests: WeakMap<object, string>;
};

const storage = new AsyncLocalStorage<Scope>();

function newScope(): Scope {
  return {
    parsed: new Map(), parses: 0, hits: 0, fullParses: 0, fullRenders: 0, fullDigests: 0, fullReconstructions: 0,
    verified: new Map(), textDigests: new Map(), renders: new WeakMap(), digests: new WeakMap()
  };
}

export function runInAccessConfigParseScope<T>(run: () => T): T {
  if (storage.getStore()) return run();
  return storage.run(newScope(), run);
}

export function accessConfigParseScopeActive(): boolean {
  return storage.getStore() !== undefined;
}

export function accessConfigParseScopeStats(): { parses: number; hits: number; entries: number } | undefined {
  const scope = storage.getStore();
  return scope && { parses: scope.parses, hits: scope.hits, entries: scope.parsed.size };
}

/**
 * Observable counter of FULL-document passes inside the current operation scope
 * (`undefined` outside a scope): YAML parses and canonical YAML renders of a
 * whole access document, as recorded by the shared helpers. A parse that a
 * caller performs directly (not through these helpers) is not seen here.
 */
export function accessConfigFullProcessStats(): {
  parses: number;
  renders: number;
  digests: number;
  reconstructions: number;
} | undefined {
  const scope = storage.getStore();
  return scope && {
    parses: scope.fullParses,
    renders: scope.fullRenders,
    digests: scope.fullDigests,
    reconstructions: scope.fullReconstructions
  };
}

export function countAccessConfigFullParse(): void {
  const scope = storage.getStore();
  if (scope) scope.fullParses += 1;
}

export function countAccessConfigFullRender(): void {
  const scope = storage.getStore();
  if (scope) scope.fullRenders += 1;
}

export function countAccessConfigFullDigest(): void {
  const scope = storage.getStore();
  if (scope) scope.fullDigests += 1;
}

export function countAccessConfigFullReconstruction(): void {
  const scope = storage.getStore();
  if (scope) scope.fullReconstructions += 1;
}

function bounded<K, V>(map: Map<string, V>, key: string, value: V): void {
  map.set(key, value);
  if (map.size > MAX_ENTRIES) map.delete(map.keys().next().value as K & string);
}

export function parseAccessConfigTextInScope(
  content: string,
  parseFresh: (text: string) => AccessConfig,
  mode: "strict" | "permissive" = "strict"
): AccessConfig {
  const scope = storage.getStore();
  if (!scope) return parseFresh(content);
  const cacheKey = `${mode}:${content}`;
  const cached = scope.parsed.get(cacheKey);
  if (cached) {
    scope.hits += 1;
    return structuredClone(cached);
  }
  const parsed = parseFresh(content);
  scope.parses += 1;
  scope.fullParses += 1;
  bounded(scope.parsed, cacheKey, structuredClone(parsed));
  return parsed;
}

/** The verified document of one authority revision, shared by every read of this operation. */
export function recallVerifiedDocument<T>(key: string): T | undefined {
  return storage.getStore()?.verified.get(key) as T | undefined;
}

export function rememberVerifiedDocument(key: string, value: unknown): void {
  const scope = storage.getStore();
  if (scope) bounded(scope.verified, key, value);
}

/** Digest of a raw text, computed once per distinct text per operation. */
export function memoizeTextDigest(text: string, compute: () => string): string {
  const scope = storage.getStore();
  if (!scope) return compute();
  const cached = scope.textDigests.get(text);
  if (cached !== undefined) return cached;
  const digest = compute();
  bounded(scope.textDigests, text, digest);
  return digest;
}

/**
 * Object-identity memo. Valid only because candidate documents are treated as
 * immutable once handed to a commit; outside a scope nothing is memoized.
 */
export function memoizeRenderByObject(document: object, compute: () => string): string {
  const scope = storage.getStore();
  if (!scope) return compute();
  const cached = scope.renders.get(document);
  if (cached !== undefined) return cached;
  const rendered = compute();
  scope.renders.set(document, rendered);
  return rendered;
}

export function memoizeDigestByObject(document: object, compute: () => string): string {
  const scope = storage.getStore();
  if (!scope) return compute();
  const cached = scope.digests.get(document);
  if (cached !== undefined) return cached;
  const digest = compute();
  scope.digests.set(document, digest);
  return digest;
}
