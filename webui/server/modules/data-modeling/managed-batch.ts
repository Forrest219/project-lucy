/** Strict wire checks for managed_batch_v1. No registration, state changes or remote calls. */
import { createHash } from "node:crypto";
import Ajv2020 from "ajv/dist/2020";
import { PUBLISH_SCHEMA_VERSION } from "./config";
import schema from "./schemas/managed-batch.v1.schema.json";

function invalid(): never {
  throw new Error("invalid managed batch");
}

function quote(text: string): string {
  if (/[\uD800-\uDFFF]/u.test(text)) invalid();
  return JSON.stringify(text);
}

/** RFC 8785 with the integer-only wire profile. Never re-enumerate sorted numeric keys. */
export function canonical(value: unknown): string {
  if (typeof value === "string") return quote(value);
  if (value === null || typeof value === "boolean" || Number.isSafeInteger(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) invalid();
  const obj = value as Record<string, unknown>;
  return "{" + Object.keys(obj).sort().map(k => quote(k) + ":" + canonical(obj[k])).join(",") + "}";
}

export function digest(value: unknown): string {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

/** Validate syntax first, then check the original tokens JSON.parse would collapse. */
export function parseWire(text: string): unknown {
  const result: unknown = JSON.parse(text);
  const stack: Set<string>[] = [];
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]|-?[0-9][0-9.eE+\-]*/g)) {
    const raw = token[0];
    if (raw === "{") stack.push(new Set());
    else if (raw === "}") stack.pop();
    else if (raw.endsWith(":")) {
      const key: string = JSON.parse(raw.slice(0, -1));
      const keys = stack[stack.length - 1];
      if (keys.has(key)) invalid();
      keys.add(key);
    } else if (!raw.startsWith('"') && /[eE.]/.test(raw)) invalid();
  }
  canonical(result);
  return result;
}

interface VersionEnvelope {
  product: { id: string; revision_id?: string; git_sha?: string };
  publish_id: string;
  idempotency_key: string;
}

/** Apply after publish.v1 schema validation, including on the non-batch native path. */
export function checkPublishIdentity(bundle: VersionEnvelope): "git" | "native" {
  const { id, git_sha, revision_id } = bundle.product;
  const native = Object.hasOwn(bundle.product, "revision_id");
  if (native === Object.hasOwn(bundle.product, "git_sha")) invalid();
  if (!native) {
    if (!git_sha?.trim() || /^moz:[^:]+:rev_[0-9a-f]{64}:prod$/.test(bundle.idempotency_key) ||
        /^pub_.+_rev_[0-9a-f]{64}$/.test(bundle.publish_id)) invalid();
    return "git";
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || !/^rev_[0-9a-f]{64}$/.test(revision_id ?? "")) invalid();
  if (bundle.publish_id !== `pub_${id}_${revision_id}` ||
      bundle.idempotency_key !== `moz:${id}:${revision_id}:prod`) invalid();
  return "native";
}

export interface BatchView {
  name: string;
  logical_id: string;
  overlay_file: string;
  upstream_lineage: string[];
  row_policy_inheritance: {
    preserved_keys: string[];
    requires_row_policy: boolean;
    inherited_from_tables: string[];
  };
}

interface RequestBody {
  bundle: VersionEnvelope & {
    schema_version: string;
    exported_at: string;
    product: { handoff_id: string | null };
    target_storage: { connection_id: string; schema: string; views: BatchView[] };
    wiki_files: { path: string }[];
    evidence_summary: {
      checked_at: string;
      batch: {
        snapshot_id: string; receipt_id: string; run_id: string; activation: number; output_digest: string;
        quality: string; warnings: string[];
        coverage: { start: string; end: string; partitions: string[] };
      };
    };
  };
  overlays: Record<string, string>;
  wiki_contents: Record<string, string>;
  idempotency_key: string;
}

const ajv = new Ajv2020({ ownProperties: true });
const validRequest = ajv.compile<RequestBody>(schema);

function ordered(keys: string[]) {
  return keys.every((key, i) => !i || key > keys[i - 1]);
}

function checkMap(paths: string[], body: Record<string, string>) {
  if (paths.length !== Object.keys(body).length || !paths.every(p => Object.hasOwn(body, p))) invalid();
}

function checkViews({ bundle, overlays, wiki_contents }: RequestBody) {
  const views = bundle.target_storage.views;
  const files = views.map(v => v.overlay_file);
  const wiki = bundle.wiki_files.map(w => w.path);
  if (!ordered(wiki) || !ordered(views.map(v => v.logical_id))) invalid();
  if (new Set([...files, ...wiki]).size !== files.length + wiki.length) invalid();
  if (new Set(views.map(v => v.name.toLowerCase())).size !== views.length) invalid();
  checkMap(files, overlays);
  checkMap(wiki, wiki_contents);
  for (const view of views) {
    const { preserved_keys: keys, inherited_from_tables: sources, requires_row_policy: required } =
      view.row_policy_inheritance;
    if (![keys, sources, view.upstream_lineage].every(ordered)) invalid();
    if (!sources.every(x => view.upstream_lineage.includes(x)) || /^ods_/i.test(view.name)) invalid();
    if (required !== Boolean(keys.length) || required !== Boolean(sources.length)) invalid();
  }
}

export function utcSeconds(stamp: string): number {
  const value = Date.parse(stamp);
  if (!Number.isFinite(value) || new Date(value).toISOString().replace(".000Z", "Z") !== stamp) invalid();
  return value / 1000;
}

export function validateManagedRequest(raw: unknown, header: string): RequestBody {
  if (!validRequest(raw)) invalid();
  const { bundle, idempotency_key: key } = raw;
  if (bundle.schema_version !== PUBLISH_SCHEMA_VERSION || checkPublishIdentity(bundle) !== "native") invalid();
  if (key !== header || key !== bundle.idempotency_key) invalid();
  utcSeconds(bundle.exported_at);
  utcSeconds(bundle.evidence_summary.checked_at);
  const { coverage, quality, warnings } = bundle.evidence_summary.batch;
  const parts = coverage.partitions;
  if (coverage.start !== parts[0] || coverage.end !== parts.at(-1)) invalid();
  if ((quality === "WARN") !== Boolean(warnings.length)) invalid();
  checkViews(raw);
  return raw;
}

export function checkManagedRequest(raw: unknown, header: string): string {
  return digest(validateManagedRequest(raw, header));
}
