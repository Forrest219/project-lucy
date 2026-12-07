import { stringifySafe } from "../yaml-safe.js";
import { computeAccessConfigDigest } from "./acl.js";
import {
  countAccessConfigFullDigest,
  countAccessConfigFullRender,
  memoizeDigestByObject,
  memoizeRenderByObject,
  memoizeTextDigest
} from "./access-config-parse-scope.js";
import { parseAccessConfigText, type AccessConfig } from "./identity.js";

/**
 * Canonical form of an access document (REQ-0213 D171-07).
 *
 * The reviewed canonicalization is `parse(render(document))`, digested with
 * `computeAccessConfigDigest`. For a document made only of plain objects,
 * arrays, well-formed text, finite numbers, booleans and null that round trip
 * is the identity (object keys whose value is `undefined` are dropped by the
 * renderer), so the digest and the parsed config can be derived directly from
 * the document, without a multi-megabyte render and parse. Anything this
 * module cannot PROVE is round-trip stable (`Date`, `-0`, `NaN`, holes or
 * `undefined` in arrays, control characters, lone surrogates, class instances,
 * a `__proto__` key, an `admin_principal_id` key, a malformed top level, ...)
 * takes the original round trip, so every edge case keeps its exact result,
 * error included.
 */

const MAX_DEPTH = 64;
const REJECT = Symbol("not-round-trip-stable");
const MULTILINE_TEXT = /[\r\n]/;
const UNSAFE_TEXT = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\ufeff]/;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const ADMIN_PRINCIPAL_KEY = "admin_principal_id";

function safeText(text: string): boolean {
  return !MULTILINE_TEXT.test(text) && !UNSAFE_TEXT.test(text) && !LONE_SURROGATE.test(text);
}

/**
 * Copy-on-write normalization: the same object when nothing changes, otherwise
 * copies only along the paths that held an `undefined`-valued key.
 */
function normalize(value: unknown, depth: number): unknown {
  if (value === null) return value;
  switch (typeof value) {
    case "string": return safeText(value) ? value : REJECT;
    case "boolean": return value;
    case "number": return Number.isFinite(value) && !Object.is(value, -0) ? value : REJECT;
    case "object": break;
    default: return REJECT;
  }
  if (depth > MAX_DEPTH) return REJECT;
  if (Array.isArray(value)) {
    let copy: unknown[] | undefined;
    for (let index = 0; index < value.length; index += 1) {
      const item = value[index];
      if (item === undefined) return REJECT;
      const next = normalize(item, depth + 1);
      if (next === REJECT) return REJECT;
      if (next !== item && !copy) copy = value.slice(0, index);
      if (copy) copy.push(next);
    }
    return copy ?? value;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return REJECT;
  const record = value as Record<string, unknown>;
  let copy: Record<string, unknown> | undefined;
  const keys = Object.keys(record);
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index]!;
    const item = record[key];
    if (item === undefined) {
      if (!copy) copy = pickKeys(record, keys, index);
      continue;
    }
    if (key === "__proto__" || key === ADMIN_PRINCIPAL_KEY || !safeText(key)) return REJECT;
    const next = normalize(item, depth + 1);
    if (next === REJECT) return REJECT;
    if (next !== item && !copy) copy = pickKeys(record, keys, index);
    if (copy) copy[key] = next;
  }
  return copy ?? value;
}

function pickKeys(record: Record<string, unknown>, keys: string[], upTo: number): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (let index = 0; index < upTo; index += 1) copy[keys[index]!] = record[keys[index]!];
  return copy;
}

/** The round-trip-equivalent config of a plain document, or `undefined` when it cannot be proven. */
function plainAccessConfig(document: unknown): AccessConfig | undefined {
  if (!document || typeof document !== "object" || Array.isArray(document)) return undefined;
  if (!Array.isArray((document as { users?: unknown }).users)) return undefined;
  const normalized = normalize(document, 0);
  return normalized === REJECT ? undefined : normalized as AccessConfig;
}

/** Canonical YAML text of an access document (the exact reviewed rendering). */
export function renderAccessYaml(document: unknown): string {
  const render = () => {
    countAccessConfigFullRender();
    return stringifySafe(document, { lineWidth: 0 });
  };
  return document !== null && typeof document === "object" ? memoizeRenderByObject(document, render) : render();
}

/**
 * Exactly `parseAccessConfigText(stringifySafe(document, { lineWidth: 0 }))`:
 * the same value, the same errors. Shares structure with `document` when it is
 * provably round-trip stable; callers must treat the result as read-only.
 */
export function accessConfigOfDocument(document: unknown): AccessConfig {
  return plainAccessConfig(document) ?? parseAccessConfigText(renderAccessYaml(document));
}

/**
 * Exactly `computeAccessConfigDigest(parseAccessConfigText(stringifySafe(document, { lineWidth: 0 })))`.
 */
export function accessConfigDigestOfDocument(document: unknown): string {
  const compute = () => {
    countAccessConfigFullDigest();
    const plain = plainAccessConfig(document);
    return plain ? computeAccessConfigDigest(plain) : computeAccessConfigDigest(parseAccessConfigText(renderAccessYaml(document)));
  };
  return document !== null && typeof document === "object" ? memoizeDigestByObject(document, compute) : compute();
}

/** `computeAccessConfigDigest(parseAccessConfigText(raw))`, computed once per distinct text per operation. */
export function accessConfigDigestOfYaml(raw: string, parsed?: AccessConfig): string {
  return memoizeTextDigest(raw, () => {
    countAccessConfigFullDigest();
    return computeAccessConfigDigest(parsed ?? parseAccessConfigText(raw));
  });
}

/** A verified document for a revision: what a cold proof returns, derived once. */
export type CanonicalAccessDocument = Readonly<{
  raw: string;
  config: AccessConfig;
  digest: string;
  rawDocument: Record<string, unknown>;
}>;

export function canonicalizeAccessDocument(document: Record<string, unknown>): CanonicalAccessDocument {
  const plain = plainAccessConfig(document);
  if (plain) {
    countAccessConfigFullDigest();
    const digest = computeAccessConfigDigest(plain);
    let rendered: string | undefined;
    return {
      get raw() {
        if (rendered === undefined) rendered = renderAccessYaml(document);
        return rendered;
      },
      config: plain,
      digest,
      rawDocument: document
    };
  }
  const raw = renderAccessYaml(document);
  const config = parseAccessConfigText(raw);
  countAccessConfigFullDigest();
  return { raw, config, digest: computeAccessConfigDigest(config), rawDocument: document };
}
