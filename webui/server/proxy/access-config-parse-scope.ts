import { AsyncLocalStorage } from "node:async_hooks";
import type { AccessConfig } from "./identity.js";

/**
 * Per-operation reuse of the pure steps of the access-config canonical chain
 * (REQ-0172): document → YAML text → parsed config → digest, plus the plain
 * `access.yaml` / `ktx.yaml` parses an admin write repeats.
 *
 * One wide admin write used to re-derive the ~0.5 MiB access config from
 * scratch in every layer: about ten YAML renders, ten parses and several
 * digests (3.3 GiB of allocation for one PATCH), for only two or three distinct
 * inputs. Inside an operation scope each step runs once per distinct input.
 *
 * What this does not do: it never skips reading the durable rows or the file,
 * and never skips comparing a digest with the authority. Keys are the content
 * itself (the text, or the exact JSON form of a plain document), so changed
 * rows or files miss. Nothing outlives the operation, throws are never cached,
 * and callers that may mutate a result get an independent deep copy.
 */
const MAX_ENTRIES = 3;

type Kind = "access-config" | "render" | "digest" | "access-yaml" | "ktx-yaml";
type Memo = { values: Map<string, unknown>; parses: number; hits: number };
type Scope = Map<Kind, Memo>;

const storage = new AsyncLocalStorage<Scope>();

export function runInAccessConfigParseScope<T>(run: () => T): T {
  if (storage.getStore()) return run();
  return storage.run(new Map(), run);
}

export function accessConfigParseScopeStats(kind: Kind = "access-config"): { parses: number; hits: number; entries: number } | undefined {
  const scope = storage.getStore();
  if (!scope) return undefined;
  const memo = scope.get(kind);
  return { parses: memo?.parses ?? 0, hits: memo?.hits ?? 0, entries: memo?.values.size ?? 0 };
}

function memoize<T>(kind: Kind, key: string | undefined, compute: () => T, copy: (value: T) => T): T {
  const scope = storage.getStore();
  if (!scope || key === undefined) return compute();
  let memo = scope.get(kind);
  if (!memo) scope.set(kind, memo = { values: new Map(), parses: 0, hits: 0 });
  if (memo.values.has(key)) {
    memo.hits += 1;
    return copy(memo.values.get(key) as T);
  }
  const value = compute();
  memo.parses += 1;
  memo.values.set(key, copy(value));
  if (memo.values.size > MAX_ENTRIES) memo.values.delete(memo.values.keys().next().value as string);
  return value;
}

const same = <T>(value: T) => value;

export function parseAccessConfigTextInScope(content: string, parseFresh: (text: string) => AccessConfig): AccessConfig {
  return memoize<AccessConfig>("access-config", content, () => parseFresh(content), (value) => structuredClone(value));
}

/** Plain YAML parse of a file's text; the result is copied for every caller. */
export function memoizeYamlParseInScope<T>(kind: "access-yaml" | "ktx-yaml", text: string, parse: (text: string) => T): T {
  return memoize<T>(kind, text, () => parse(text), (value) => structuredClone(value));
}

/** Memoize a string-valued pure step by key; `key` undefined computes without memo. */
export function memoizeStringInScope(kind: "render" | "digest", key: string | undefined, compute: () => string): string {
  return memoize(kind, storage.getStore() ? key : undefined, compute, same);
}

export function accessConfigParseScopeActive(): boolean {
  return storage.getStore() !== undefined;
}
