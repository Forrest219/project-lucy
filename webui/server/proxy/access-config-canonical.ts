import { stringifySafe } from "../yaml-safe.js";
import { computeAccessConfigDigest } from "./acl.js";
import { accessConfigParseScopeActive, memoizeStringInScope } from "./access-config-parse-scope.js";
import { parseAccessConfigText, type AccessConfig } from "./identity.js";

/**
 * The exact JSON form of a document made only of plain objects, arrays,
 * strings, finite numbers, booleans and null — where two documents have the
 * same JSON form exactly when they render the same YAML. Anything else
 * (Date, -0, holes or undefined in arrays, class instances) is not keyed.
 */
function plainDocumentKey(value: unknown): string | undefined {
  try {
    return JSON.stringify(value, function (this: Record<string, unknown>, key: string, json: unknown) {
      const raw = this[key];
      if (raw === undefined) {
        if (Array.isArray(this)) throw new Error("not_plain");
        return json;
      }
      if (typeof raw === "number" && (!Number.isFinite(raw) || Object.is(raw, -0))) throw new Error("not_plain");
      if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
        const proto = Object.getPrototypeOf(raw);
        if (proto !== Object.prototype && proto !== null) throw new Error("not_plain");
      }
      if (typeof raw === "function" || typeof raw === "symbol" || typeof raw === "bigint") throw new Error("not_plain");
      return json;
    });
  } catch {
    return undefined;
  }
}

/** `stringifySafe(document, { lineWidth: 0 })` — the canonical access.yaml rendering. */
export function renderAccessYaml(document: unknown): string {
  return memoizeStringInScope("render", accessConfigParseScopeActive() ? plainDocumentKey(document) : undefined,
    () => stringifySafe(document, { lineWidth: 0 }));
}

/** `computeAccessConfigDigest(parseAccessConfigText(raw))`; `parsed` may supply that parse. */
export function accessConfigDigestOfYaml(raw: string, parsed?: AccessConfig): string {
  return memoizeStringInScope("digest", raw, () => computeAccessConfigDigest(parsed ?? parseAccessConfigText(raw)));
}
