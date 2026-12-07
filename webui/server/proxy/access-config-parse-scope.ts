import { AsyncLocalStorage } from "node:async_hooks";
import type { AccessConfig } from "./identity.js";

/**
 * Per-operation parse reuse for `access.yaml` text (REQ-0172).
 *
 * One admin write reads, re-renders, parses and digests the ~0.5 MiB access
 * config about eleven times, but only for two distinct texts (baseline and
 * candidate). Each parse costs 230-290 ms and 25-60 MiB of transient heap, so
 * inside an operation scope the same text is parsed once and every further
 * caller receives an independent deep copy (3-6 ms).
 *
 * What this does not do: it never skips reading the durable rows, re-rendering
 * the text, or comparing the digest with the authority. The cache key is the
 * text itself, so a changed row renders a different text and misses. Nothing
 * outlives the operation, failures are never cached, and callers never share a
 * mutable object.
 */
const MAX_ENTRIES = 3;

type Scope = { parsed: Map<string, AccessConfig>; parses: number; hits: number };

const storage = new AsyncLocalStorage<Scope>();

export function runInAccessConfigParseScope<T>(run: () => T): T {
  if (storage.getStore()) return run();
  return storage.run({ parsed: new Map(), parses: 0, hits: 0 }, run);
}

export function accessConfigParseScopeStats(): { parses: number; hits: number; entries: number } | undefined {
  const scope = storage.getStore();
  return scope && { parses: scope.parses, hits: scope.hits, entries: scope.parsed.size };
}

export function parseAccessConfigTextInScope(content: string, parseFresh: (text: string) => AccessConfig): AccessConfig {
  const scope = storage.getStore();
  if (!scope) return parseFresh(content);
  const cached = scope.parsed.get(content);
  if (cached) {
    scope.hits += 1;
    return structuredClone(cached);
  }
  const parsed = parseFresh(content);
  scope.parses += 1;
  scope.parsed.set(content, structuredClone(parsed));
  if (scope.parsed.size > MAX_ENTRIES) scope.parsed.delete(scope.parsed.keys().next().value as string);
  return parsed;
}
