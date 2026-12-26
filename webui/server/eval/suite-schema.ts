// ─── Eval Suite canonical schema (M43) ────────────────────────────────────────
// Canonical parser, validator, and hash helper for Lucy-recognized Eval YAML.
// See `webui/docs/46-eval-yaml-exchange-and-result-archive-spec.md` §5–§7.

import { createHash } from "node:crypto";
import { parseDocument, isMap, isSeq } from "yaml";
import {
  EVAL_RESULT_VERSION,
  EVAL_RESULT_VERSION_KEY,
  EVAL_RESULT_VERSION_LEGACY_KEY,
  EVAL_SUITE_KIND,
  EVAL_SUITE_KIND_LEGACY,
  EVAL_SUITE_SCHEMA_KEY,
  EVAL_SUITE_SCHEMA_LEGACY_KEY,
  EVAL_SUITE_SCHEMA_VERSION,
  OFFLINE_BATCH_RUNNER_KIND,
  OFFLINE_BATCH_RUNNER_KIND_LEGACY,
  type EvalResultImport,
  type EvalSuite,
  type EvalSuiteCase
} from "../../src/lib/types.js";
import { validateToolAssertions } from "./tool-assertions.js";

export {
  EVAL_RESULT_VERSION_KEY,
  EVAL_RESULT_VERSION_LEGACY_KEY,
  EVAL_SUITE_KIND,
  EVAL_SUITE_KIND_LEGACY,
  EVAL_SUITE_SCHEMA_KEY,
  EVAL_SUITE_SCHEMA_LEGACY_KEY,
  OFFLINE_BATCH_RUNNER_KIND,
  OFFLINE_BATCH_RUNNER_KIND_LEGACY
};

// ─── error model ──────────────────────────────────────────────────────────────

export type SuiteSchemaErrorCode =
  | "INVALID_YAML"
  | "CONFLICTING_SCHEMA_ALIAS"
  | "SCHEMA_VERSION_MISMATCH"
  | "KIND_MISMATCH"
  | "REQUIRED_FIELD_MISSING"
  | "INVALID_FIELD_TYPE"
  | "INVALID_SAFE_ID"
  | "INVALID_CASE_TYPE"
  | "INVALID_EXPECTED_SOURCE"
  | "DUPLICATE_CASE_ID"
  | "MISSING_QUESTION"
  | "MISSING_TURNS"
  | "TOO_MANY_CASES"
  | "RESULT_VERSION_MISMATCH"
  | "RESULT_REQUIRED_FIELD"
  | "RESULT_INVALID_STATUS"
  | "RESULT_INVALID_TIMESTAMP"
  | "RESULT_EMPTY"
  | "RESULT_DUPLICATE_CASE_ID"
  | "RESULT_SUITE_ID_SUSPICIOUS"
  | "INVALID_TOOL_ASSERTION"
  | "SENSITIVE_FIELD_DETECTED";

export type SuiteSchemaError = {
  code: SuiteSchemaErrorCode;
  /** JSON-pointer-ish path, e.g. `cases[3].id`. Empty for top-level errors. */
  path: string;
  message: string;
};

export const SAFE_ID_REGEX = /^[a-z0-9][a-z0-9_-]*$/;
export const SAFE_DOMAIN_REGEX = /^[a-z0-9][a-z0-9_-]*$/;
export const SAFE_CASE_ID_MAX = 200;
export const MAX_CASES_PER_IMPORT = 500;
export const MAX_SUITE_BYTES = 2 * 1024 * 1024; // 2 MB per spec §10
export const MAX_RESULT_BYTES = 2 * 1024 * 1024;
export const MAX_CASE_TEXT_BYTES = 32 * 1024;

function err(code: SuiteSchemaErrorCode, path: string, message: string): SuiteSchemaError {
  return { code, path, message };
}

/** YAML duplicate `kind` keys carrying both canonical/legacy values are an alias conflict. */
function detectDuplicateKindAliasConflict(text: string): SuiteSchemaError | null {
  const values = [...text.matchAll(/^kind:\s*["']?([^\n#]+?)["']?\s*(?:#.*)?$/gm)]
    .map((match) => match[1]?.trim())
    .filter((value): value is string => Boolean(value));
  if (values.length < 2) return null;
  if (new Set(values).size < 2) return null;
  if (!values.every((value) => value === EVAL_SUITE_KIND || value === EVAL_SUITE_KIND_LEGACY)) return null;
  return err(
    "CONFLICTING_SCHEMA_ALIAS",
    "kind",
    `Conflicting schema aliases: duplicate kind values ${JSON.stringify(values)}; keep only one spelling`
  );
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// ─── REQ-0262 Wave P0-B: dual-read / single-write alias resolution ───────────

/**
 * Frozen legacy protocol-key aliases (REQ-0262 §2.1). Kept as an explicit table
 * so the codename-freeze inventory still accounts for every legacy spelling the
 * compatibility window accepts.
 */
export const EVAL_SCHEMA_ALIAS_TABLE = {
  "lucy_eval_schema_version": "eval_schema_version",
  "lucy_eval_result_version": "eval_result_version"
} as const;

/**
 * Value aliases carried by a single key (e.g. `kind: eval_suite` vs
 * `kind: lucy_eval_suite`), as opposed to two spellings of the same key.
 */
export type AliasValuePair = { canonical: string; legacy: string };

export type AliasPairResolution =
  | {
      ok: true;
      present: boolean;
      value: unknown;
      source: "canonical" | "legacy" | "both" | "none";
      canonicalKey: string;
    }
  | {
      ok: false;
      error: SuiteSchemaError;
      canonicalKey: string;
      legacyKey: string;
    };

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function aliasValuesEqual(a: unknown, b: unknown): boolean {
  // "含显式空值／类型不同" must conflict: never coerce (1 vs "1" differs,
  // null vs absent was already excluded by hasOwn, null vs 1 differs).
  return typeof a === typeof b && Object.is(a, b);
}

/**
 * Resolves a canonical/legacy alias pair.
 *
 * Two forms are supported (Spec REQ-0262 §2.1):
 *  - key pair: `resolveAliasPair(doc, "eval_schema_version", "lucy_eval_schema_version")`
 *  - value pair: `resolveAliasPair(doc, "kind", { canonical: "eval_suite", legacy: "lucy_eval_suite" })`
 *
 * When both legacy and canonical fields are present in the same document:
 *  - semantically equivalent values are accepted (compat read) and folded to
 *    the canonical value;
 *  - non-equivalent values (including explicit null or different types) fail
 *    closed with `CONFLICTING_SCHEMA_ALIAS`. No silent side selection.
 */
export class ConflictingSchemaAliasError extends Error {
  readonly code = "CONFLICTING_SCHEMA_ALIAS";
  readonly path: string;
  readonly canonicalKey: string;
  readonly legacyKey: string;
  readonly error: SuiteSchemaError;

  constructor(error: SuiteSchemaError, canonicalKey: string, legacyKey: string) {
    super(error.message);
    this.name = "ConflictingSchemaAliasError";
    this.path = error.path;
    this.canonicalKey = canonicalKey;
    this.legacyKey = legacyKey;
    this.error = error;
  }
}

/**
 * Public resolver: returns the canonical value (or `undefined` when absent)
 * and throws `ConflictingSchemaAliasError` (code `CONFLICTING_SCHEMA_ALIAS`)
 * when both spellings are present with non-equivalent values.
 */
export function resolveAliasPair(
  doc: Record<string, unknown>,
  canonicalKey: string,
  legacyKeyOrValues: string | AliasValuePair
): unknown {
  const resolved = resolveAliasPairDetailed(doc, canonicalKey, legacyKeyOrValues);
  if (!resolved.ok) {
    throw new ConflictingSchemaAliasError(resolved.error, resolved.canonicalKey, resolved.legacyKey);
  }
  return resolved.value;
}

export function resolveAliasPairDetailed(
  doc: Record<string, unknown>,
  canonicalKey: string,
  legacyKeyOrValues: string | AliasValuePair
): AliasPairResolution {
  if (typeof legacyKeyOrValues === "object" && legacyKeyOrValues !== null) {
    const values = legacyKeyOrValues;
    if (!hasOwn(doc, canonicalKey)) {
      return { ok: true, present: false, value: undefined, source: "none", canonicalKey };
    }
    const raw = doc[canonicalKey];
    if (raw === values.canonical) {
      return { ok: true, present: true, value: values.canonical, source: "canonical", canonicalKey };
    }
    if (raw === values.legacy) {
      return { ok: true, present: true, value: values.canonical, source: "legacy", canonicalKey };
    }
    // Leave unrecognized values untouched so the caller reports its typed
    // mismatch error (KIND_MISMATCH / RESULT_REQUIRED_FIELD).
    return { ok: true, present: true, value: raw, source: "canonical", canonicalKey };
  }

  const legacyKey = legacyKeyOrValues;
  const hasCanonical = hasOwn(doc, canonicalKey);
  const hasLegacy = hasOwn(doc, legacyKey);
  if (hasCanonical && hasLegacy) {
    const canonicalValue = doc[canonicalKey];
    const legacyValue = doc[legacyKey];
    if (!aliasValuesEqual(canonicalValue, legacyValue)) {
      return {
        ok: false,
        canonicalKey,
        legacyKey,
        error: err(
          "CONFLICTING_SCHEMA_ALIAS",
          canonicalKey,
          `Conflicting schema aliases: ${canonicalKey}=${JSON.stringify(canonicalValue)} vs ${legacyKey}=${JSON.stringify(legacyValue)}; keep only one spelling or make both values equal`
        )
      };
    }
    return { ok: true, present: true, value: canonicalValue, source: "both", canonicalKey };
  }
  if (hasCanonical) {
    return { ok: true, present: true, value: doc[canonicalKey], source: "canonical", canonicalKey };
  }
  if (hasLegacy) {
    return { ok: true, present: true, value: doc[legacyKey], source: "legacy", canonicalKey };
  }
  return { ok: true, present: false, value: undefined, source: "none", canonicalKey };
}

/**
 * Normalizes legacy alias keys/values to their canonical neutral spelling
 * before canonical hashing or single-write serialization.
 */
export function normalizeSuiteAliases<T extends Record<string, unknown>>(suite: T): Record<string, unknown> {
  const out: Record<string, unknown> = { ...suite };
  if (!hasOwn(out, EVAL_SUITE_SCHEMA_KEY) && hasOwn(out, EVAL_SUITE_SCHEMA_LEGACY_KEY)) {
    out[EVAL_SUITE_SCHEMA_KEY] = out[EVAL_SUITE_SCHEMA_LEGACY_KEY];
  }
  delete out[EVAL_SUITE_SCHEMA_LEGACY_KEY];
  if (out.kind === EVAL_SUITE_KIND_LEGACY) out.kind = EVAL_SUITE_KIND;
  return out;
}

/** Normalizes a Result JSON document to canonical neutral fields (single-write). */
export function normalizeResultAliases<T extends Record<string, unknown>>(result: T): Record<string, unknown> {
  const out: Record<string, unknown> = { ...result };
  if (!hasOwn(out, EVAL_RESULT_VERSION_KEY) && hasOwn(out, EVAL_RESULT_VERSION_LEGACY_KEY)) {
    out[EVAL_RESULT_VERSION_KEY] = out[EVAL_RESULT_VERSION_LEGACY_KEY];
  }
  delete out[EVAL_RESULT_VERSION_LEGACY_KEY];
  if (isPlainObject(out.runner)) {
    const runner = { ...(out.runner as Record<string, unknown>) };
    if (runner.kind === OFFLINE_BATCH_RUNNER_KIND_LEGACY) runner.kind = OFFLINE_BATCH_RUNNER_KIND;
    out.runner = runner;
  }
  return out;
}

// ─── safe id / domain checks ──────────────────────────────────────────────────

export function isSafeId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= SAFE_CASE_ID_MAX && SAFE_ID_REGEX.test(id);
}

export function isSafeDomain(domain: unknown): domain is string {
  return typeof domain === "string" && domain.length > 0 && SAFE_DOMAIN_REGEX.test(domain);
}

// Reject path traversal and shell-meaningful characters even if they pass isSafeId.
export function assertSafeId(id: unknown, path: string, errors: SuiteSchemaError[]): asserts id is string {
  if (typeof id !== "string") {
    errors.push(err("REQUIRED_FIELD_MISSING", path, `${path} must be a string`));
    return;
  }
  if (id.length === 0) {
    errors.push(err("REQUIRED_FIELD_MISSING", path, `${path} is required and must be non-empty`));
    return;
  }
  if (!isSafeId(id)) {
    errors.push(
      err(
        "INVALID_SAFE_ID",
        path,
        `${path} "${id}" must match ${SAFE_ID_REGEX.toString()} (lowercase ASCII letters / digits / _ / -; must start with letter or digit)`
      )
    );
  }
}

// ─── canonical parse ──────────────────────────────────────────────────────────

export type ParseEvalSuiteResult =
  | { ok: true; suite: EvalSuite }
  | { ok: false; errors: SuiteSchemaError[] };

const VALID_CASE_TYPES = new Set<EvalSuiteCase["case_type"]>(["single_turn", "multi_turn"]);
const VALID_EXPECTED_SOURCES = new Set<NonNullable<EvalSuiteCase["expected_source"]>>([
  "semantic_layer",
  "raw_sql_fallback",
  "manual_debug_only"
]);

export function parseEvalSuite(text: string): ParseEvalSuiteResult {
  const errors: SuiteSchemaError[] = [];

  if (Buffer.byteLength(text, "utf8") >= MAX_SUITE_BYTES) {
    errors.push(
      err(
        "INVALID_YAML",
        "",
        `Suite YAML exceeds ${MAX_SUITE_BYTES} bytes (spec §10 limit). Use a smaller suite or split.`
      )
    );
    return { ok: false, errors };
  }

  const duplicateKindConflict = detectDuplicateKindAliasConflict(text);
  if (duplicateKindConflict) {
    return { ok: false, errors: [duplicateKindConflict] };
  }
  const doc = parseDocument(text, { prettyErrors: true });
  if (doc.errors.length > 0) {
    errors.push(err("INVALID_YAML", "", `YAML parse error: ${doc.errors[0].message}`));
    return { ok: false, errors };
  }
  const root = doc.toJSON();
  if (!isPlainObject(root)) {
    errors.push(err("INVALID_YAML", "", "Suite root must be a mapping"));
    return { ok: false, errors };
  }

  // eval_schema_version ← lucy_eval_schema_version (dual-read, conflict-closed)
  const versionResolution = resolveAliasPairDetailed(root, EVAL_SUITE_SCHEMA_KEY, EVAL_SUITE_SCHEMA_LEGACY_KEY);
  if (!versionResolution.ok) {
    return { ok: false, errors: [versionResolution.error] };
  }
  const schemaVersion = versionResolution.value;
  if (!versionResolution.present || schemaVersion === undefined || schemaVersion === null) {
    errors.push(err("REQUIRED_FIELD_MISSING", EVAL_SUITE_SCHEMA_KEY, `${EVAL_SUITE_SCHEMA_KEY} is required`));
  } else if (schemaVersion !== 1 && schemaVersion !== 2) {
    errors.push(
      err(
        "SCHEMA_VERSION_MISMATCH",
        EVAL_SUITE_SCHEMA_KEY,
        `${EVAL_SUITE_SCHEMA_KEY} must be 1 or 2 (got ${JSON.stringify(schemaVersion)})`
      )
    );
  }

  // kind: eval_suite ← lucy_eval_suite
  const kindResolution = resolveAliasPairDetailed(root, "kind", {
    canonical: EVAL_SUITE_KIND,
    legacy: EVAL_SUITE_KIND_LEGACY
  });
  if (!kindResolution.ok) {
    return { ok: false, errors: [kindResolution.error] };
  }
  const kind = kindResolution.value;
  if (!kindResolution.present || kind === undefined || kind === null) {
    errors.push(err("REQUIRED_FIELD_MISSING", "kind", "kind is required"));
  } else if (kind !== EVAL_SUITE_KIND) {
    errors.push(
      err(
        "KIND_MISMATCH",
        "kind",
        `kind must be ${JSON.stringify(EVAL_SUITE_KIND)} (got ${JSON.stringify(kind)})`
      )
    );
  }

  // suite_id
  const suiteId = root.suite_id;
  if (typeof suiteId !== "string" || suiteId.length === 0) {
    errors.push(err("REQUIRED_FIELD_MISSING", "suite_id", "suite_id is required"));
  } else if (!isSafeId(suiteId)) {
    errors.push(
      err(
        "INVALID_SAFE_ID",
        "suite_id",
        `suite_id "${suiteId}" must match ${SAFE_ID_REGEX.toString()}`
      )
    );
  }

  // domain
  const domain = root.domain;
  if (typeof domain !== "string" || domain.length === 0) {
    errors.push(err("REQUIRED_FIELD_MISSING", "domain", "domain is required"));
  } else if (!isSafeDomain(domain)) {
    errors.push(
      err(
        "INVALID_SAFE_ID",
        "domain",
        `domain "${domain}" must match ${SAFE_DOMAIN_REGEX.toString()} (used as filesystem path segment)`
      )
    );
  }

  // title
  const title = root.title;
  if (typeof title !== "string" || title.length === 0) {
    errors.push(err("REQUIRED_FIELD_MISSING", "title", "title is required"));
  }

  // cases
  const casesNode = root.cases;
  if (!Array.isArray(casesNode)) {
    errors.push(err("REQUIRED_FIELD_MISSING", "cases", "cases must be an array"));
  } else if (casesNode.length === 0) {
    errors.push(err("REQUIRED_FIELD_MISSING", "cases", "cases must contain at least one case"));
  } else if (casesNode.length > MAX_CASES_PER_IMPORT) {
    errors.push(
      err(
        "TOO_MANY_CASES",
        "cases",
        `cases[] contains ${casesNode.length} entries; MVP limit is ${MAX_CASES_PER_IMPORT}`
      )
    );
  } else {
    const seenIds = new Set<string>();
    casesNode.forEach((rawCase, idx) => {
      const casePath = `cases[${idx}]`;
      if (!isPlainObject(rawCase)) {
        errors.push(err("INVALID_FIELD_TYPE", casePath, `${casePath} must be a mapping`));
        return;
      }
      const caseId = rawCase.id;
      assertSafeId(caseId, `${casePath}.id`, errors);
      if (typeof caseId === "string" && isSafeId(caseId)) {
        if (seenIds.has(caseId)) {
          errors.push(err("DUPLICATE_CASE_ID", `${casePath}.id`, `duplicate case id "${caseId}"`));
        } else {
          seenIds.add(caseId);
        }
      }
      const caseType = rawCase.case_type;
      if (typeof caseType !== "string" || !VALID_CASE_TYPES.has(caseType as EvalSuiteCase["case_type"])) {
        errors.push(
          err(
            "INVALID_CASE_TYPE",
            `${casePath}.case_type`,
            `${casePath}.case_type must be one of ${Array.from(VALID_CASE_TYPES).join(", ")}`
          )
        );
      }
      const expectedSource = rawCase.expected_source;
      if (typeof expectedSource !== "string" || !VALID_EXPECTED_SOURCES.has(expectedSource as NonNullable<EvalSuiteCase["expected_source"]>)) {
        errors.push(
          err(
            "INVALID_EXPECTED_SOURCE",
            `${casePath}.expected_source`,
            `${casePath}.expected_source must be one of ${Array.from(VALID_EXPECTED_SOURCES).join(", ")}`
          )
        );
      }
      // REQ-030-025 D13 — review_status is a runnability gate in every schema version.
      if (rawCase.review_status !== undefined) {
        if (typeof rawCase.review_status !== "string" || (rawCase.review_status !== "active" && rawCase.review_status !== "needs_review")) {
          errors.push(
            err(
              "INVALID_FIELD_TYPE",
              `${casePath}.review_status`,
              `${casePath}.review_status must be active or needs_review`
            )
          );
        }
      }
      if (rawCase.candidate_sources !== undefined) {
        if (
          !Array.isArray(rawCase.candidate_sources) ||
          rawCase.candidate_sources.some((item) => typeof item !== "string")
        ) {
          errors.push(
            err(
              "INVALID_FIELD_TYPE",
              `${casePath}.candidate_sources`,
              `${casePath}.candidate_sources must be a string array`
            )
          );
        }
      }
      if (rawCase.tool_assertions !== undefined) {
        for (const problem of validateToolAssertions(rawCase.tool_assertions)) {
          errors.push(err("INVALID_TOOL_ASSERTION", `${casePath}.tool_assertions`, problem));
        }
      }
      if (caseType === "single_turn") {
        const question = rawCase.question;
        if (typeof question !== "string" || question.length === 0) {
          errors.push(
            err(
              "MISSING_QUESTION",
              `${casePath}.question`,
              `${casePath}.question is required for single_turn case`
            )
          );
        }
      } else if (caseType === "multi_turn") {
        const turns = rawCase.turns;
        if (!Array.isArray(turns) || turns.length === 0) {
          errors.push(
            err(
              "MISSING_TURNS",
              `${casePath}.turns`,
              `${casePath}.turns must be a non-empty array for multi_turn case`
            )
          );
        }
      }
      if (schemaVersion === 2) {
        validateV2Case(rawCase, casePath, errors);
      }
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  // Re-parse the document so we preserve raw scalars and unevaluated tags.
  // yaml's parseDocument preserves comments / ordering for round-trip; we only need
  // canonical JSON for hashing and a structured EvalSuite for the caller.
  const suite: EvalSuite = {
    eval_schema_version: schemaVersion as 1 | 2,
    kind: EVAL_SUITE_KIND,
    suite_id: root.suite_id as string,
    domain: root.domain as string,
    title: root.title as string,
    cases: casesNode as EvalSuiteCase[]
  };
  if (isPlainObject(root.snapshot)) suite.snapshot = root.snapshot as EvalSuite["snapshot"];
  if (isPlainObject(root.runner_hints)) suite.runner_hints = root.runner_hints as EvalSuite["runner_hints"];
  return { ok: true, suite };
}

// ─── legacy read (existing evals/<domain>/eval/<domain>-eval-cases.yaml) ────

export type LegacyParseResult = {
  cases: EvalSuiteCase[];
  metadata?: Record<string, unknown>;
  errors: SuiteSchemaError[];
};

export function parseLegacyEvalCases(text: string): LegacyParseResult {
  const errors: SuiteSchemaError[] = [];
  const doc = parseDocument(text, { prettyErrors: true });
  if (doc.errors.length > 0) {
    errors.push(err("INVALID_YAML", "", `YAML parse error: ${doc.errors[0].message}`));
    return { cases: [], errors };
  }
  const root = doc.toJSON();
  if (!isPlainObject(root)) {
    errors.push(err("INVALID_YAML", "", "Legacy eval file root must be a mapping"));
    return { cases: [], errors };
  }
  const rawCases = root.cases;
  if (!Array.isArray(rawCases)) {
    errors.push(err("REQUIRED_FIELD_MISSING", "cases", "legacy file missing `cases` array"));
    return { cases: [], errors };
  }

  const seenIds = new Set<string>();
  const cases: EvalSuiteCase[] = [];
  rawCases.forEach((rawCase, idx) => {
    const path = `cases[${idx}]`;
    if (!isPlainObject(rawCase)) {
      errors.push(err("INVALID_FIELD_TYPE", path, `${path} must be a mapping`));
      return;
    }
    const caseId = rawCase.id;
    if (!isSafeId(caseId)) {
      errors.push(err("INVALID_SAFE_ID", `${path}.id`, `legacy case id "${String(caseId)}" must be a safe id`));
    } else if (seenIds.has(caseId)) {
      errors.push(err("DUPLICATE_CASE_ID", `${path}.id`, `duplicate legacy case id "${caseId}"`));
    } else {
      seenIds.add(caseId);
    }
    cases.push(rawCase as unknown as EvalSuiteCase);
  });

  return {
    cases,
    metadata: isPlainObject(root.metadata) ? (root.metadata as Record<string, unknown>) : undefined,
    errors
  };
}

export function classifyEvalYaml(text: string): "canonical" | "legacy" | "unknown" {
  // Cheap sniff: peek at the first non-blank lines to detect schema version.
  // We deliberately do NOT use parseDocument here because classify is hot and
  // needs to handle partially malformed input without throwing.
  const firstLines = text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0)
    .slice(0, 12);
  const hasSchema = firstLines.some((l) => /^(?:lucy_)?eval_schema_version:\s*\S+/.test(l));
  const hasKind = firstLines.some((l) => /^kind:\s*(?:lucy_)?eval_suite\b/.test(l));
  if (hasSchema && hasKind) {
    return "canonical";
  }
  if (firstLines.some((l) => /^cases:\s*$/.test(l))) {
    return "legacy";
  }
  // Fallback: try canonical parse; if it has a kind but no schema_version, treat as legacy.
  try {
    const doc = parseDocument(text);
    if (!doc.errors.length) {
      const json = doc.toJSON();
      if (
        isPlainObject(json) &&
        json[EVAL_SUITE_SCHEMA_KEY] === undefined &&
        json[EVAL_SUITE_SCHEMA_LEGACY_KEY] === undefined &&
        Array.isArray(json.cases)
      ) {
        return "legacy";
      }
    }
  } catch {
    // ignore
  }
  return "unknown";
}

// ─── canonicalize + hash ──────────────────────────────────────────────────────

const HASH_IGNORED_TOP_KEYS = new Set(["suite_hash"]);

/**
 * Produces a deterministic JSON-shaped object suitable for sha256.
 * The output:
 *  - excludes `suite_hash` (which is the result of hashing itself)
 *  - sorts object keys recursively in lexicographic order
 *  - serializes with stable separators (no extra whitespace)
 * Hashing the canonical JSON ensures two semantically equivalent suites (e.g.
 * one with comments, different key ordering, or whitespace differences) produce
 * the same suite_hash.
 */
export function canonicalizeSuite(suite: EvalSuite): unknown {
  // Normalize legacy alias keys/values to the neutral spelling BEFORE hashing so
  // pre-REQ-0262 YAML and neutral YAML produce the same content hash.
  return canonicalizeInner(normalizeSuiteAliases(suite as unknown as Record<string, unknown>));
}

function canonicalizeInner(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(canonicalizeInner);
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    const keys = Object.keys(obj)
      .filter((k) => !HASH_IGNORED_TOP_KEYS.has(k) || k !== "suite_hash" || Object.keys(obj).length === 1)
      .sort();
    for (const k of keys) {
      if (k === "suite_hash") continue; // always exclude self
      sorted[k] = canonicalizeInner(obj[k]);
    }
    return sorted;
  }
  return value;
}

export function computeSuiteHash(suite: EvalSuite): string {
  const canonical = canonicalizeSuite(suite);
  const json = JSON.stringify(canonical);
  const digest = createHash("sha256").update(json, "utf8").digest("hex");
  return `sha256:${digest}`;
}

// ─── Result JSON (M43 §6) ─────────────────────────────────────────────────────

const AS_OF_KINDS = new Set(["yesterday", "this_month", "business_period"]);
const REVIEW_STATUSES = new Set(["active", "needs_review"]);
const VALID_OUTCOMES = new Set(["answered_ok", "answered_wrong", "not_answered"]);

function validateV2Case(rawCase: Record<string, unknown>, casePath: string, errors: SuiteSchemaError[]): void {
  const review = rawCase.review_status ?? "active";
  if (typeof review !== "string" || !REVIEW_STATUSES.has(review)) {
    errors.push(err("INVALID_FIELD_TYPE", `${casePath}.review_status`, `${casePath}.review_status must be active or needs_review`));
  }
  const binding = rawCase.as_of_binding;
  if (!isPlainObject(binding) || typeof binding.kind !== "string" || !AS_OF_KINDS.has(binding.kind)) {
    errors.push(err("REQUIRED_FIELD_MISSING", `${casePath}.as_of_binding.kind`, `${casePath}.as_of_binding.kind must be yesterday, this_month, or business_period`));
  }
  const executable = rawCase.executable;
  if (!isPlainObject(executable)) {
    errors.push(err("REQUIRED_FIELD_MISSING", `${casePath}.executable`, `${casePath}.executable is required for schema version 2`));
    return;
  }
  for (const key of ["required_measures", "grain", "required_columns"] as const) {
    if (!Array.isArray(executable[key]) || executable[key].some((item) => typeof item !== "string")) {
      errors.push(err("INVALID_FIELD_TYPE", `${casePath}.executable.${key}`, `${casePath}.executable.${key} must be a string array`));
    }
  }
  if (!Array.isArray(executable.required_filters)) {
    errors.push(err("INVALID_FIELD_TYPE", `${casePath}.executable.required_filters`, `${casePath}.executable.required_filters must be an array`));
  }
}

const VALID_RESULT_STATUSES = new Set(["PASS", "FAIL", "SKIPPED", "ERROR"]);

export type ParseEvalResultResult =
  | { ok: true; result: EvalResultImport }
  | { ok: false; errors: SuiteSchemaError[] };

const ISO_8601_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export function parseEvalResultImport(text: string): ParseEvalResultResult {
  const errors: SuiteSchemaError[] = [];

  if (Buffer.byteLength(text, "utf8") >= MAX_RESULT_BYTES) {
    errors.push(err("INVALID_YAML", "", `Result JSON exceeds ${MAX_RESULT_BYTES} bytes`));
    return { ok: false, errors };
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    errors.push(err("INVALID_YAML", "", `Result JSON parse error: ${(e as Error).message}`));
    return { ok: false, errors };
  }

  if (!isPlainObject(json)) {
    errors.push(err("INVALID_YAML", "", "Result JSON root must be a mapping"));
    return { ok: false, errors };
  }

  // eval_result_version ← lucy_eval_result_version (dual-read, conflict-closed)
  const versionResolution = resolveAliasPairDetailed(json, EVAL_RESULT_VERSION_KEY, EVAL_RESULT_VERSION_LEGACY_KEY);
  if (!versionResolution.ok) {
    return { ok: false, errors: [versionResolution.error] };
  }
  const version = versionResolution.value;
  if (!versionResolution.present || (version !== 1 && version !== 2)) {
    errors.push(
      err(
        "RESULT_VERSION_MISMATCH",
        EVAL_RESULT_VERSION_KEY,
        `${EVAL_RESULT_VERSION_KEY} must be 1 or 2 (got ${JSON.stringify(version)})`
      )
    );
  }

  for (const required of ["suite_id", "suite_hash", "domain", "runner", "started_at", "finished_at", "results"] as const) {
    if (json[required] === undefined || json[required] === null) {
      errors.push(err("RESULT_REQUIRED_FIELD", required, `${required} is required`));
    }
  }

  const suiteId = json.suite_id;
  if (typeof suiteId === "string" && !isSafeId(suiteId)) {
    errors.push(
      err(
        "RESULT_SUITE_ID_SUSPICIOUS",
        "suite_id",
        `suite_id "${suiteId}" must match ${SAFE_ID_REGEX.toString()}`
      )
    );
  }

  const suiteHash = json.suite_hash;
  if (typeof suiteHash !== "string" || !/^sha256:[a-f0-9]{64}$/.test(suiteHash)) {
    errors.push(
      err(
        "RESULT_REQUIRED_FIELD",
        "suite_hash",
        `suite_hash must match /^sha256:[a-f0-9]{64}$/ (got ${JSON.stringify(suiteHash)})`
      )
    );
  }

  for (const ts of ["started_at", "finished_at"] as const) {
    const value = json[ts];
    if (typeof value === "string" && !ISO_8601_RE.test(value)) {
      errors.push(err("RESULT_INVALID_TIMESTAMP", ts, `${ts} must be ISO 8601 (got ${JSON.stringify(value)})`));
    }
  }

  const runner = json.runner;
  const runnerKindResolution = isPlainObject(runner)
    ? resolveAliasPairDetailed(runner, "kind", {
        canonical: OFFLINE_BATCH_RUNNER_KIND,
        legacy: OFFLINE_BATCH_RUNNER_KIND_LEGACY
      })
    : null;
  if (runnerKindResolution && !runnerKindResolution.ok) {
    return { ok: false, errors: [runnerKindResolution.error] };
  }
  const runnerKind = runnerKindResolution?.ok ? runnerKindResolution.value : undefined;
  if (!isPlainObject(runner) || typeof runnerKind !== "string" || runnerKind.length === 0) {
    errors.push(err("RESULT_REQUIRED_FIELD", "runner", "runner.kind is required and must be a non-empty string"));
  } else if (version === 2) {
    if (runnerKind !== OFFLINE_BATCH_RUNNER_KIND) {
      errors.push(err("RESULT_REQUIRED_FIELD", "runner.kind", `runner.kind must be ${OFFLINE_BATCH_RUNNER_KIND}`));
    }
    if (typeof runner.model === "string" && runner.model.length > 0) {
      errors.push(err("RESULT_REQUIRED_FIELD", "runner.model", "runner.model must be empty"));
    }
    if (json.complete !== true) {
      errors.push(err("RESULT_REQUIRED_FIELD", "complete", "complete must be true; incomplete result files are rejected"));
    }
    if (typeof json.role_id !== "string" || json.role_id.length === 0) {
      errors.push(err("RESULT_REQUIRED_FIELD", "role_id", "role_id is required"));
    }
  }

  const results = json.results;
  if (!Array.isArray(results)) {
    errors.push(err("RESULT_REQUIRED_FIELD", "results", "results must be an array"));
  } else if (results.length === 0) {
    errors.push(err("RESULT_EMPTY", "results", "results must contain at least one entry"));
  } else {
    const seenIds = new Set<string>();
    results.forEach((entry, idx) => {
      const path = `results[${idx}]`;
      if (!isPlainObject(entry)) {
        errors.push(err("INVALID_FIELD_TYPE", path, `${path} must be a mapping`));
        return;
      }
      const caseId = entry.case_id;
      if (typeof caseId !== "string" || !isSafeId(caseId)) {
        errors.push(err("RESULT_REQUIRED_FIELD", `${path}.case_id`, `${path}.case_id must be a safe id`));
      } else if (seenIds.has(caseId)) {
        errors.push(err("RESULT_DUPLICATE_CASE_ID", `${path}.case_id`, `duplicate case_id "${caseId}"`));
      } else {
        seenIds.add(caseId);
      }
      if (version === 2) {
        const outcome = entry.outcome;
        if (typeof outcome !== "string" || !VALID_OUTCOMES.has(outcome)) {
          errors.push(err("RESULT_INVALID_STATUS", `${path}.outcome`, `${path}.outcome must be answered_ok, answered_wrong, or not_answered`));
        }
      }
      const status = entry.status;
      if (typeof status !== "string" || !VALID_RESULT_STATUSES.has(status)) {
        errors.push(
          err(
            "RESULT_INVALID_STATUS",
            `${path}.status`,
            `${path}.status must be one of ${Array.from(VALID_RESULT_STATUSES).join(", ")}`
          )
        );
      }
      if ((status === "FAIL" || status === "ERROR") && !Array.isArray(entry.failures) && typeof entry.error_message !== "string") {
        errors.push(
          err(
            "RESULT_REQUIRED_FIELD",
            `${path}.failures`,
            `${path}.failures[] or error_message is required for status=${status}`
          )
        );
      }
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  // Single-write contract: always hand callers the canonical neutral shape.
  const normalized = normalizeResultAliases(json as Record<string, unknown>);
  if (isPlainObject(runner)) {
    normalized.runner = { ...(runner as Record<string, unknown>), kind: runnerKind };
  }
  return { ok: true, result: normalized as unknown as EvalResultImport };
}

// ─── export internal helpers for tests ───────────────────────────────────────

export const __testing = {
  ISO_8601_RE,
  VALID_CASE_TYPES,
  VALID_EXPECTED_SOURCES,
  VALID_RESULT_STATUSES,
  HASH_IGNORED_TOP_KEYS
};

// suppress unused-import warnings when the yaml helpers aren't otherwise consumed.
void isMap;
void isSeq;
