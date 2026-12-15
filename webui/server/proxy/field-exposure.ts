/**
 * REQ-030-012 / P0-A — Source-level field exposure (库存 ≠ 暴露).
 *
 * 落点冻结（Plan 前置未齐时的可测最小实现，登记于此）：
 * - 台账：`semantic-layer/<conn>/_exposure/<source>.yaml`（Spec D3 首选）。
 *   发布种类 `field_exposure` 不参与 KTX 上传；KTX loader 对 `_exposure/` 未核实，
 *   若日后证实会当 source 加载，迁移到 contentRoot/exposure/（扩 CONTENT_DIR_NAMES）。
 * - 期望集合：`<projectRoot>/.ktx-ui/field-exposure/expected-ledgers.json`（Spec D19／S2c 候选）。
 * - 执行代次：`<projectRoot>/.ktx-ui/field-exposure/serving-generation.json`。
 * - 上游绑定：Strat-B（STOP_ADMISSION → DRAIN → mutate → RESUME／失败回滚或保持 STOP）。
 *   首期无 staging 索引指针；开放准入时强制 `upstreamExecutionGenerationId == generationId`。
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  isAlias,
  isScalar,
  parse as parseYaml,
  parseDocument,
  stringify as stringifyYaml,
  visit,
  type Document
} from "yaml";
import { resolveProjectRoot } from "../project.js";
import { loadContentPaths } from "../paths.js";

// ─── Reason codes (Spec D13) ────────────────────────────────────────────────

export const FIELD_NOT_EXPOSED = "field_not_exposed";
export const FIELD_EXPOSURE_UNAVAILABLE = "field_exposure_unavailable";
/** REQ-0272 — zero visible columns: identity + empty columns + this hint. */
export const NO_AVAILABLE_FIELDS_HINT = "no_available_fields";

const DISCOVERY_YAML_MAX_ALIAS = 32;
const DISCOVERY_YAML_MAX_NODES = 8_000;

/** Column object keys allowed under trim — typed only; no free text / SQL / samples. */
const COLUMN_ALLOWLIST_TYPES: Record<string, (value: unknown) => boolean> = {
  name: (value) => typeof value === "string" && value.trim().length > 0,
  type: (value) => typeof value === "string",
  role: (value) => typeof value === "string",
  pk: (value) => typeof value === "boolean",
  nullable: (value) => typeof value === "boolean",
  expr: (value) => typeof value === "string"
};

/** Measure / segment / join def keys that may survive trim after expr closure. */
const DEF_ALLOWLIST_TYPES: Record<string, (value: unknown) => boolean> = {
  expr: (value) => typeof value === "string",
  on: (value) => typeof value === "string",
  to: (value) => typeof value === "string",
  relationship: (value) => typeof value === "string"
};

/** Reject prototype-chain / constructor pollution keys on maps under trim. */
const DANGEROUS_OBJECT_KEYS = new Set(["__proto__", "prototype", "constructor"]);

/** MCP tools/call result keys that may remain after discovery trim. */
const MCP_RESULT_SAFE_KEYS = new Set(["content", "structuredContent", "_meta", "isError"]);

/** content[] entry keys retained after text-carrier rebuild. */
const CONTENT_ENTRY_SAFE_KEYS = new Set(["type", "text"]);

/** JSON-RPC response root keys retained under trim. */
const JSONRPC_ROOT_SAFE_KEYS = new Set(["jsonrpc", "id", "result", "error"]);

/**
 * REQ-0272 — discovery trim `_meta` contract.
 * Only typed, proven protocol fields survive; unknown extensions / free-text nests are dropped.
 * MCP: `_meta.progressToken`. Lucy: scalars + shallow identity / guardrail / result shapes
 * (see withLucyResultMeta) plus exposureDigest / exposure.digest / lucy.progressToken.
 */
const META_TOP_LEVEL_KEYS = new Set(["progressToken", "lucy"]);
const META_LUCY_STRING_KEYS = new Set([
  "contract",
  "tool",
  "upstreamTool",
  "exposureDigest",
  "reason",
  "next_step_skipped_reason"
]);
const META_LUCY_BOOL_KEYS = new Set(["retryable"]);
const META_GUARDRAIL_BOOL_KEYS = new Set(["rawSqlAllowed", "writeOperationsAllowed"]);
const META_GUARDRAIL_NUMBER_KEYS = new Set([
  "defaultLimit",
  "maxLimit",
  "maxConcurrentQueries",
  "effectiveLimit"
]);
const META_RESULT_NULLABLE_NUMBER_KEYS = new Set(["rowCount", "columnCount"]);
const META_PROVENANCE_NULLABLE_STRING_KEYS = new Set(["connectionId", "sourceName"]);
const META_PROVENANCE_STRING_KEYS = new Set(["sourceResolution", "truncation"]);
const META_PROVENANCE_BOUNDED_KEYS = new Set([
  "measures",
  "dimensions",
  "filters",
  "segments",
  "orderBy"
]);
const META_SOURCE_REF_STRING_KEYS = new Set([
  "connectionId",
  "schema",
  "sourceName",
  "physicalTable",
  "extractionMethod",
  "confidence"
]);
const META_QUERY_GUARD_STRING_KEYS = new Set(["source", "mode", "status"]);
const META_QUERY_GUARD_STRING_ARRAY_KEYS = new Set(["requiredFilterColumns"]);

type InventoryShape = "array" | "map";
export const FIELD_EXPOSURE_LEDGER_VERSION = 1;
export const EXPECTED_SET_SCHEMA_VERSION = 1;
export const KNOWN_EMPTY_EXPECTED_DIGEST = "sha256:expected-empty-v1";

/** Passthrough tools under D26 first-period fail-closed (SC-30). */
export const PASSTHROUGH_TOOLS = [
  "entity_details",
  "sl_validate",
  "dictionary_search",
  "discover_data"
] as const;
export type PassthroughTool = (typeof PASSTHROUGH_TOOLS)[number];

export const SENSITIVE_META_PASSTHROUGH_TOOLS = new Set<string>([
  "dictionary_search",
  "discover_data"
]);
export const TABLE_TOUCHING_PASSTHROUGH_TOOLS = new Set<string>([
  "entity_details",
  "sl_validate"
]);

/** Tools that hit upstream semantic execution under AdmissionMode STOP. */
export const UPSTREAM_SEMANTIC_TOOLS = new Set<string>([
  "lucy_query",
  "lucy_read_source",
  "entity_details",
  "sl_validate",
  "dictionary_search",
  "discover_data"
]);

// ─── Types ──────────────────────────────────────────────────────────────────

export type ExposureState = "unconfigured" | "configured" | "unavailable";
export type ExposureMode = "unconfigured" | "full_expose" | "trimmed";
export type ExpectedSetState = "ready" | "unavailable";
export type AdmissionMode = "OPEN" | "STOP_ADMISSION" | "DRAINING";

export type SourceRef = {
  connectionId: string;
  schema: string;
  sourceName: string;
};

export type ExposureSet = {
  excluded: Set<string>;
  state: ExposureState;
  mode: ExposureMode | null;
  version: number | null;
  digest: string | null;
  reason?: string;
};

export type ExpectedSetLoad = {
  state: ExpectedSetState;
  set: Set<string>;
  digest: string | null;
  generationId: string | null;
  reason?: string;
  expectedSetRequired: boolean;
};

export type FieldExposureLedger = {
  version: number;
  source: SourceRef;
  excluded_columns: string[];
  updated_at: string;
};

export type ExecutionGeneration = {
  generationId: string;
  /** Absolute paths keyed by sourceKey → ledger yaml text (activated view). */
  exposureLedgersBySource: Map<string, string>;
  exposureDigestPerSource: Map<string, string>;
  expectedSetLoad: ExpectedSetLoad;
  /** Opaque definition view handle for same-gen resolution (may be empty in unit tests). */
  semanticDefinitionView: { generationId: string; digest: string };
  indexConsumptionVersion: { boundGenerationId: string; digest: string };
  upstreamExecutionGenerationId: string;
  activatedAt: string;
};

export type ActivatedSnapshot = ExecutionGeneration & {
  admissionMode: AdmissionMode;
};

export type ExposureDecision =
  | { allow: true; fullInventory: true; mode: ExposureMode; excluded?: undefined }
  | { allow: true; fullInventory: false; mode: "trimmed"; excluded: Set<string> }
  | { allow: false; reason: typeof FIELD_EXPOSURE_UNAVAILABLE; source?: SourceRef };

export type FieldRefCarrier =
  | "dimensions"
  | "filters"
  | "order_by"
  | "measures"
  | "segments";

export type NamedFieldRef = {
  raw: string;
  carrier: FieldRefCarrier;
  /** Column-ish token after last `.` when source-qualified; else whole raw. */
  columnHint: string;
};

export type ResolveRefResult =
  | { kind: "IDENTITY_COLUMN"; conn: string; schema: string; sourceName: string; column: string }
  | { kind: "UNPARSEABLE" }
  | { kind: "AMBIGUOUS" }
  | { kind: "LEGAL_ZERO_COLUMN_SOURCE" };

export type QueryExposureVerdict =
  | { denyReason: null; exposureDigest?: string | null }
  | {
      denyReason: typeof FIELD_NOT_EXPOSED | typeof FIELD_EXPOSURE_UNAVAILABLE;
      attribution: Record<string, unknown>;
      exposureDigest?: string | null;
    };

export type PassthroughScope = {
  unavailable: boolean;
  touchesTrimmed: boolean;
  involved: SourceRef[] | "INSTANCE_WIDE" | "UNKNOWN";
};

export type PassthroughAdmit =
  | { allow: true }
  | { allow: false; reason: typeof FIELD_EXPOSURE_UNAVAILABLE };

/** Evidence registry: tool → payloads proven to contain no field names (S3c). */
const evidenceNoFieldNames = new Map<PassthroughTool, boolean>();

export function setPassthroughEvidenceNoFieldNames(
  tool: PassthroughTool,
  value: boolean
): void {
  evidenceNoFieldNames.set(tool, value);
}

export function getPassthroughEvidenceNoFieldNames(tool: string): boolean {
  return evidenceNoFieldNames.get(tool as PassthroughTool) === true;
}

export function resetPassthroughEvidenceForTests(): void {
  evidenceNoFieldNames.clear();
}

// ─── Normalize / keys ───────────────────────────────────────────────────────

export function normalizeColumnName(name: string): string {
  return name.trim().toLowerCase();
}

export function normalizeColumnNames(names: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const name of names) {
    const n = normalizeColumnName(name);
    if (n) out.add(n);
  }
  return out;
}

export function sourceKey(conn: string, schema: string, sourceName: string): string {
  return `${normalizeColumnName(conn)}\0${normalizeColumnName(schema)}\0${normalizeColumnName(sourceName)}`;
}

export function sourceKeyFromRef(ref: SourceRef): string {
  return sourceKey(ref.connectionId, ref.schema, ref.sourceName);
}

export function digestText(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

// ─── Paths ──────────────────────────────────────────────────────────────────

export const FIELD_EXPOSURE_UI_DIR = ".ktx-ui/field-exposure";
export const EXPECTED_LEDGERS_FILENAME = "expected-ledgers.json";
export const SERVING_GENERATION_FILENAME = "serving-generation.json";

export async function fieldExposureUiDir(projectRoot?: string): Promise<string> {
  const root = projectRoot ?? (await resolveProjectRoot());
  return path.join(root, FIELD_EXPOSURE_UI_DIR);
}

export function ledgerRelPath(connectionId: string, sourceName: string): string {
  return path.posix.join(
    "semantic-layer",
    connectionId,
    "_exposure",
    `${sourceName}.yaml`
  );
}

export async function ledgerAbsolutePath(
  connectionId: string,
  sourceName: string
): Promise<string> {
  const paths = await loadContentPaths();
  return path.join(paths.semanticLayer, connectionId, "_exposure", `${sourceName}.yaml`);
}

export function isFieldExposureLogicalPath(logicalPath: string): boolean {
  const parts = logicalPath.split("/");
  // semantic-layer/<conn>/_exposure/<source>.yaml
  return (
    parts[0] === "semantic-layer" &&
    parts.length >= 4 &&
    parts[2] === "_exposure" &&
    /\.ya?ml$/i.test(parts[parts.length - 1] ?? "")
  );
}

// ─── Expected set (D19／D25) ────────────────────────────────────────────────

export type ExpectedLedgersDocument = {
  schemaVersion: number;
  generationId: string;
  expectedSetRequired: boolean;
  sources: Array<{ connectionId: string; schema: string; sourceName: string }>;
};

export function trustedEmptyExpectedSet(generationId: string | null = null): ExpectedSetLoad {
  return {
    state: "ready",
    set: new Set(),
    digest: KNOWN_EMPTY_EXPECTED_DIGEST,
    generationId,
    expectedSetRequired: false
  };
}

export function parseExpectedSetDocument(
  raw: string,
  servingGenerationId: string | null
): ExpectedSetLoad {
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    return {
      state: "unavailable",
      set: new Set(),
      digest: null,
      generationId: null,
      reason: "expected_set_corrupt",
      expectedSetRequired: true
    };
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return {
      state: "unavailable",
      set: new Set(),
      digest: null,
      generationId: null,
      reason: "expected_set_corrupt",
      expectedSetRequired: true
    };
  }
  const record = doc as Record<string, unknown>;
  const schemaVersion = record.schemaVersion;
  if (schemaVersion !== EXPECTED_SET_SCHEMA_VERSION) {
    return {
      state: "unavailable",
      set: new Set(),
      digest: null,
      generationId: typeof record.generationId === "string" ? record.generationId : null,
      reason: "expected_set_unsupported_version",
      expectedSetRequired: true
    };
  }
  const generationId = typeof record.generationId === "string" ? record.generationId : null;
  if (servingGenerationId && generationId && generationId !== servingGenerationId) {
    return {
      state: "unavailable",
      set: new Set(),
      digest: null,
      generationId,
      reason: "expected_set_generation_mismatch",
      expectedSetRequired: true
    };
  }
  const expectedSetRequired = record.expectedSetRequired === true;
  const sources = Array.isArray(record.sources) ? record.sources : null;
  if (!sources) {
    return {
      state: "unavailable",
      set: new Set(),
      digest: null,
      generationId,
      reason: "expected_set_corrupt",
      expectedSetRequired: true
    };
  }
  const set = new Set<string>();
  for (const entry of sources) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    if (
      typeof e.connectionId !== "string" ||
      typeof e.schema !== "string" ||
      typeof e.sourceName !== "string"
    ) {
      return {
        state: "unavailable",
        set: new Set(),
        digest: null,
        generationId,
        reason: "expected_set_corrupt",
        expectedSetRequired: true
      };
    }
    set.add(sourceKey(e.connectionId, e.schema, e.sourceName));
  }
  return {
    state: "ready",
    set,
    digest: digestText(raw),
    generationId,
    expectedSetRequired
  };
}

export async function loadExpectedSetFromDisk(
  uiDir: string,
  servingGenerationId: string | null
): Promise<ExpectedSetLoad> {
  const filePath = path.join(uiDir, EXPECTED_LEDGERS_FILENAME);
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      // Trusted empty sentinel when feature never enabled (D25).
      return trustedEmptyExpectedSet(servingGenerationId);
    }
    return {
      state: "unavailable",
      set: new Set(),
      digest: null,
      generationId: null,
      reason: "expected_set_unreadable",
      expectedSetRequired: true
    };
  }
  return parseExpectedSetDocument(raw, servingGenerationId);
}

export async function writeExpectedSetDocument(
  uiDir: string,
  doc: ExpectedLedgersDocument
): Promise<void> {
  await mkdir(uiDir, { recursive: true });
  const payload = `${JSON.stringify(doc, null, 2)}\n`;
  await writeFile(path.join(uiDir, EXPECTED_LEDGERS_FILENAME), payload, "utf8");
}

// ─── Ledger parse ───────────────────────────────────────────────────────────

export function parseLedgerYaml(
  text: string,
  expected: SourceRef
): ExposureSet {
  let parsed: unknown;
  try {
    parsed = parseYaml(text);
  } catch {
    return {
      excluded: new Set(),
      state: "unavailable",
      mode: null,
      version: null,
      digest: null,
      reason: "ledger_corrupt"
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      excluded: new Set(),
      state: "unavailable",
      mode: null,
      version: null,
      digest: null,
      reason: "ledger_corrupt"
    };
  }
  const record = parsed as Record<string, unknown>;
  if (record.version !== FIELD_EXPOSURE_LEDGER_VERSION) {
    return {
      excluded: new Set(),
      state: "unavailable",
      mode: null,
      version: typeof record.version === "number" ? record.version : null,
      digest: null,
      reason: "ledger_unsupported_version"
    };
  }
  const source = record.source;
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    return {
      excluded: new Set(),
      state: "unavailable",
      mode: null,
      version: FIELD_EXPOSURE_LEDGER_VERSION,
      digest: null,
      reason: "ledger_source_mismatch"
    };
  }
  const src = source as Record<string, unknown>;
  if (
    normalizeColumnName(String(src.connectionId ?? "")) !== normalizeColumnName(expected.connectionId) ||
    normalizeColumnName(String(src.schema ?? "")) !== normalizeColumnName(expected.schema) ||
    normalizeColumnName(String(src.sourceName ?? "")) !== normalizeColumnName(expected.sourceName)
  ) {
    return {
      excluded: new Set(),
      state: "unavailable",
      mode: null,
      version: FIELD_EXPOSURE_LEDGER_VERSION,
      digest: null,
      reason: "ledger_source_mismatch"
    };
  }
  const excludedRaw = Array.isArray(record.excluded_columns)
    ? record.excluded_columns.filter((c): c is string => typeof c === "string")
    : null;
  if (!excludedRaw) {
    return {
      excluded: new Set(),
      state: "unavailable",
      mode: null,
      version: FIELD_EXPOSURE_LEDGER_VERSION,
      digest: null,
      reason: "ledger_corrupt"
    };
  }
  const excluded = normalizeColumnNames(excludedRaw);
  const mode: ExposureMode = excluded.size === 0 ? "full_expose" : "trimmed";
  return {
    excluded,
    state: "configured",
    mode,
    version: FIELD_EXPOSURE_LEDGER_VERSION,
    digest: digestText(text)
  };
}

export function serializeLedger(ledger: FieldExposureLedger): string {
  return stringifyYaml(ledger);
}

export function loadExposureSet(
  conn: string,
  schema: string,
  sourceName: string,
  snapshot: Pick<ActivatedSnapshot, "expectedSetLoad" | "exposureLedgersBySource">
): ExposureSet {
  if (snapshot.expectedSetLoad.state === "unavailable") {
    return {
      excluded: new Set(),
      state: "unavailable",
      mode: null,
      version: null,
      digest: null,
      reason: snapshot.expectedSetLoad.reason ?? "expected_set_unavailable"
    };
  }
  const key = sourceKey(conn, schema, sourceName);
  const expected = snapshot.expectedSetLoad.set.has(key);
  const text = snapshot.exposureLedgersBySource.get(key);
  if (text === undefined) {
    if (expected) {
      return {
        excluded: new Set(),
        state: "unavailable",
        mode: null,
        version: null,
        digest: "missing-after-expected",
        reason: "expected_ledger_missing"
      };
    }
    return {
      excluded: new Set(),
      state: "unconfigured",
      mode: "unconfigured",
      version: null,
      digest: null
    };
  }
  return parseLedgerYaml(text, { connectionId: conn, schema, sourceName });
}

export function exposureDecision(
  exposureSet: ExposureSet,
  _toolName?: string,
  sourceRef?: SourceRef
): ExposureDecision {
  if (exposureSet.state === "unavailable") {
    return { allow: false, reason: FIELD_EXPOSURE_UNAVAILABLE, source: sourceRef };
  }
  if (exposureSet.mode === "unconfigured" || exposureSet.mode === "full_expose") {
    return { allow: true, fullInventory: true, mode: exposureSet.mode! };
  }
  return {
    allow: true,
    fullInventory: false,
    mode: "trimmed",
    excluded: exposureSet.excluded
  };
}

export function snapshotHasAnyTrimmed(snapshot: Pick<ActivatedSnapshot, "exposureLedgersBySource" | "expectedSetLoad">): boolean {
  if (snapshot.expectedSetLoad.state === "unavailable") return false;
  for (const [key, text] of snapshot.exposureLedgersBySource) {
    const [conn, schema, sourceName] = key.split("\0");
    if (!conn || !schema || !sourceName) continue;
    const set = parseLedgerYaml(text, { connectionId: conn, schema, sourceName });
    if (set.state === "configured" && set.mode === "trimmed") return true;
  }
  return false;
}

export function snapshotHasAnyExpectedFault(
  snapshot: Pick<ActivatedSnapshot, "expectedSetLoad">
): boolean {
  return snapshot.expectedSetLoad.state === "unavailable";
}

export function snapshotHasAnyTrimmedOrExpectedFault(
  snapshot: Pick<ActivatedSnapshot, "exposureLedgersBySource" | "expectedSetLoad">
): boolean {
  return snapshotHasAnyExpectedFault(snapshot) || snapshotHasAnyTrimmed(snapshot);
}

// ─── Serving generation / AdmissionMode (Strat-B) ───────────────────────────

type DurableServingRecord = {
  generationId: string;
  upstreamExecutionGenerationId: string;
  activatedAt: string;
  admissionMode: AdmissionMode;
  expectedSetRequired: boolean;
  semanticDefinitionDigest: string;
  indexConsumptionDigest: string;
  /** sourceKey → ledger yaml */
  ledgers: Record<string, string>;
};

let cachedServing: ActivatedSnapshot | null = null;
let servingLoadError: string | null = null;

/**
 * Strat-B DRAIN in-flight tracker (first-period).
 * Enter/Leave wraps upstream semantic tools/call bodies when wired; beginAdmissionDrain
 * waits until zero or `waitMs` elapses. Timeout does **not** cancel in-flight work.
 */
let upstreamSemanticInFlight = 0;

export function trackUpstreamSemanticEnter(): void {
  upstreamSemanticInFlight += 1;
}

export function trackUpstreamSemanticLeave(): void {
  upstreamSemanticInFlight = Math.max(0, upstreamSemanticInFlight - 1);
}

export function getUpstreamSemanticInFlightForTests(): number {
  return upstreamSemanticInFlight;
}

/** Production default grace; Vitest / NODE_ENV=test → 0 so unit suites stay fast. */
export function defaultAdmissionDrainWaitMs(): number {
  if (typeof process !== "undefined") {
    const override = process.env.LUCY_ADMISSION_DRAIN_WAIT_MS;
    if (override !== undefined && override !== "" && Number.isFinite(Number(override))) {
      return Math.max(0, Number(override));
    }
    if (process.env.VITEST || process.env.NODE_ENV === "test") return 0;
  }
  return 500;
}

export function resetFieldExposureRuntimeForTests(): void {
  cachedServing = null;
  servingLoadError = null;
  evidenceNoFieldNames.clear();
  upstreamSemanticInFlight = 0;
}

function buildSnapshotFromDurable(
  record: DurableServingRecord,
  expected: ExpectedSetLoad
): ActivatedSnapshot {
  const ledgers = new Map<string, string>(Object.entries(record.ledgers ?? {}));
  const digests = new Map<string, string>();
  for (const [key, text] of ledgers) {
    digests.set(key, digestText(text));
  }
  return {
    generationId: record.generationId,
    exposureLedgersBySource: ledgers,
    exposureDigestPerSource: digests,
    expectedSetLoad: expected,
    semanticDefinitionView: {
      generationId: record.generationId,
      digest: record.semanticDefinitionDigest
    },
    indexConsumptionVersion: {
      boundGenerationId: record.generationId,
      digest: record.indexConsumptionDigest
    },
    upstreamExecutionGenerationId: record.upstreamExecutionGenerationId,
    activatedAt: record.activatedAt,
    admissionMode: record.admissionMode
  };
}

/** Bootstrap: never-enabled feature → OPEN + trusted empty expected. */
export function bootstrapEmptyServingGeneration(
  generationId = "gen-bootstrap"
): ActivatedSnapshot {
  return {
    generationId,
    exposureLedgersBySource: new Map(),
    exposureDigestPerSource: new Map(),
    expectedSetLoad: trustedEmptyExpectedSet(generationId),
    semanticDefinitionView: { generationId, digest: digestText("empty-def") },
    indexConsumptionVersion: { boundGenerationId: generationId, digest: digestText("empty-idx") },
    upstreamExecutionGenerationId: generationId,
    activatedAt: new Date(0).toISOString(),
    admissionMode: "OPEN"
  };
}

export async function loadServingGeneration(
  options: { projectRoot?: string; forceReload?: boolean } = {}
): Promise<ActivatedSnapshot> {
  if (cachedServing && !options.forceReload) return cachedServing;
  const uiDir = await fieldExposureUiDir(options.projectRoot);
  const filePath = path.join(uiDir, SERVING_GENERATION_FILENAME);
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      const boot = bootstrapEmptyServingGeneration();
      cachedServing = boot;
      servingLoadError = null;
      return boot;
    }
    servingLoadError = "serving_generation_unreadable";
    const fail = bootstrapEmptyServingGeneration("gen-unresolvable");
    fail.expectedSetLoad = {
      state: "unavailable",
      set: new Set(),
      digest: null,
      generationId: null,
      reason: servingLoadError,
      expectedSetRequired: true
    };
    fail.admissionMode = "STOP_ADMISSION";
    cachedServing = fail;
    return fail;
  }
  let record: DurableServingRecord;
  try {
    record = JSON.parse(raw) as DurableServingRecord;
  } catch {
    servingLoadError = "serving_generation_corrupt";
    const fail = bootstrapEmptyServingGeneration("gen-unresolvable");
    fail.expectedSetLoad = {
      state: "unavailable",
      set: new Set(),
      digest: null,
      generationId: null,
      reason: servingLoadError,
      expectedSetRequired: true
    };
    fail.admissionMode = "STOP_ADMISSION";
    cachedServing = fail;
    return fail;
  }
  if (
    !record.generationId ||
    !record.upstreamExecutionGenerationId ||
    !record.admissionMode
  ) {
    servingLoadError = "serving_generation_corrupt";
    const fail = bootstrapEmptyServingGeneration("gen-unresolvable");
    fail.expectedSetLoad = {
      state: "unavailable",
      set: new Set(),
      digest: null,
      generationId: null,
      reason: servingLoadError,
      expectedSetRequired: true
    };
    fail.admissionMode = "STOP_ADMISSION";
    cachedServing = fail;
    return fail;
  }
  // Transition / binding mismatch → keep STOP until recovered (SC-26).
  if (
    record.admissionMode === "OPEN" &&
    record.upstreamExecutionGenerationId !== record.generationId
  ) {
    record = { ...record, admissionMode: "STOP_ADMISSION" };
  }
  const expected = await loadExpectedSetFromDisk(uiDir, record.generationId);
  // If expectedSetRequired was true historically but file missing → unavailable already.
  if (record.expectedSetRequired && expected.state === "ready" && !expected.expectedSetRequired && expected.set.size === 0) {
    // Durable says required but disk returned trusted-empty sentinel (missing file).
    const unavailable: ExpectedSetLoad = {
      state: "unavailable",
      set: new Set(),
      digest: null,
      generationId: record.generationId,
      reason: "expected_set_missing",
      expectedSetRequired: true
    };
    const snap = buildSnapshotFromDurable(record, unavailable);
    cachedServing = snap;
    servingLoadError = null;
    return snap;
  }
  const snap = buildSnapshotFromDurable(record, expected);
  cachedServing = snap;
  servingLoadError = null;
  return snap;
}

export function pinServingGeneration(snapshot: ActivatedSnapshot): ActivatedSnapshot {
  cachedServing = snapshot;
  return snapshot;
}

export async function persistServingGeneration(
  snapshot: ActivatedSnapshot,
  options: { projectRoot?: string } = {}
): Promise<void> {
  const uiDir = await fieldExposureUiDir(options.projectRoot);
  await mkdir(uiDir, { recursive: true });
  const record: DurableServingRecord = {
    generationId: snapshot.generationId,
    upstreamExecutionGenerationId: snapshot.upstreamExecutionGenerationId,
    activatedAt: snapshot.activatedAt,
    admissionMode: snapshot.admissionMode,
    expectedSetRequired: snapshot.expectedSetLoad.expectedSetRequired,
    semanticDefinitionDigest: snapshot.semanticDefinitionView.digest,
    indexConsumptionDigest: snapshot.indexConsumptionVersion.digest,
    ledgers: Object.fromEntries(snapshot.exposureLedgersBySource)
  };
  await writeFile(
    path.join(uiDir, SERVING_GENERATION_FILENAME),
    `${JSON.stringify(record, null, 2)}\n`,
    "utf8"
  );
  // Keep expected set in sync when ready.
  if (snapshot.expectedSetLoad.state === "ready") {
    const sources: ExpectedLedgersDocument["sources"] = [];
    for (const key of snapshot.expectedSetLoad.set) {
      const [connectionId, schema, sourceName] = key.split("\0");
      if (connectionId && schema && sourceName) {
        sources.push({ connectionId, schema, sourceName });
      }
    }
    await writeExpectedSetDocument(uiDir, {
      schemaVersion: EXPECTED_SET_SCHEMA_VERSION,
      generationId: snapshot.generationId,
      expectedSetRequired: snapshot.expectedSetLoad.expectedSetRequired,
      sources
    });
  }
  cachedServing = snapshot;
}

/**
 * Strat-B activation helper: STOP → install generation → set upstream=gen → OPEN.
 * Callers that cannot keep old upstream must stop admission before mutating shared index.
 */
export async function activateExecutionGenerationStratB(
  next: Omit<ActivatedSnapshot, "admissionMode"> & { admissionMode?: AdmissionMode },
  options: { projectRoot?: string } = {}
): Promise<ActivatedSnapshot> {
  const stopped: ActivatedSnapshot = {
    ...next,
    admissionMode: "STOP_ADMISSION",
    upstreamExecutionGenerationId: next.upstreamExecutionGenerationId
  };
  await persistServingGeneration(stopped, options);
  // Drain is a no-op barrier in-process for unit tests; production waits on in-flight.
  const open: ActivatedSnapshot = {
    ...next,
    admissionMode: "OPEN",
    upstreamExecutionGenerationId: next.generationId
  };
  await persistServingGeneration(open, options);
  return open;
}

/**
 * SC-26 — 索引已跑新定义但暴露激活确认失败时，强制 STOP，禁止「上游 V2 + serving V1 + OPEN」。
 * 注意：本函数**不**改写 `upstreamExecutionGenerationId`。索引 mutate 成功后须改用
 * `markUpstreamIndexAdvanced`／`settle(index_succeeded_keep_stop)`，否则后续
 * `index_failed`→`forceResumeAdmission` 会因标签仍相等而误 OPEN。
 */
export async function forceStopAdmission(
  options: { projectRoot?: string } = {}
): Promise<ActivatedSnapshot> {
  const current = await loadServingGeneration({
    projectRoot: options.projectRoot,
    forceReload: true
  });
  const stopped: ActivatedSnapshot = {
    ...current,
    admissionMode: "STOP_ADMISSION"
  };
  await persistServingGeneration(stopped, options);
  return stopped;
}

/** Durable sentinel prefix：共享索引已消费新于 serving 的定义（OPEN 前禁 RESUME）。 */
export const UPSTREAM_INDEX_ADVANCED_PREFIX = "index-advanced:";

export function isUpstreamAheadOfServing(
  snapshot: Pick<ActivatedSnapshot, "upstreamExecutionGenerationId" | "generationId">
): boolean {
  return snapshot.upstreamExecutionGenerationId !== snapshot.generationId;
}

/**
 * 共享索引 mutate 成功后、激活／align 确认前：耐久写入
 * `upstreamExecutionGenerationId ≠ generationId`（或保留已有错位），并 STOP。
 * 之后任意 `forceResumeAdmission`／`settle(index_failed)` 见此态只 STOP，
 * 直至 `align`／激活成功或显式回滚上游。
 */
export async function markUpstreamIndexAdvanced(
  options: { projectRoot?: string; advancedId?: string } = {}
): Promise<ActivatedSnapshot> {
  const current = await loadServingGeneration({
    projectRoot: options.projectRoot,
    forceReload: true
  });
  const advancedId =
    options.advancedId ??
    (isUpstreamAheadOfServing(current)
      ? current.upstreamExecutionGenerationId
      : `${UPSTREAM_INDEX_ADVANCED_PREFIX}${Date.now().toString(36)}`);
  const next: ActivatedSnapshot = {
    ...current,
    admissionMode: "STOP_ADMISSION",
    upstreamExecutionGenerationId: advancedId
  };
  await persistServingGeneration(next, options);
  return next;
}

/**
 * Strat-B 可观测排空窗：在 STOP 之后、改写共享索引之前切到 DRAINING。
 * 与 STOP 一样拒绝触达上游语义执行的新请求；供发布窗口探针断言「非 OPEN」。
 *
 * First-period minimal barrier (documented):
 * 1. Persist `DRAINING` immediately (observable; new upstream tools denied).
 * 2. Bounded wait for tracked in-flight (`trackUpstreamSemanticEnter/Leave`) until
 *    zero or `waitMs` elapses (default via `defaultAdmissionDrainWaitMs`).
 * 3. Does **not** cancel in-flight upstream work after timeout; caller may still
 *    mutate the shared index while DRAINING/STOP continues to reject new admission.
 */
export async function beginAdmissionDrain(
  options: { projectRoot?: string; waitMs?: number } = {}
): Promise<ActivatedSnapshot> {
  const current = await loadServingGeneration({
    projectRoot: options.projectRoot,
    forceReload: true
  });
  const draining: ActivatedSnapshot = {
    ...current,
    admissionMode: "DRAINING"
  };
  await persistServingGeneration(draining, options);
  const waitMs = options.waitMs ?? defaultAdmissionDrainWaitMs();
  if (waitMs > 0) {
    const deadline = Date.now() + waitMs;
    let observedInFlight = upstreamSemanticInFlight > 0;
    while (Date.now() < deadline) {
      if (upstreamSemanticInFlight > 0) observedInFlight = true;
      if (observedInFlight && upstreamSemanticInFlight === 0) break;
      if (!observedInFlight) {
        // Registry unused: full bounded grace so DRAIN is still a real wait window.
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - Date.now())));
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  return draining;
}

/**
 * Strat-B：共享索引未成功切到新代（reindex 失败）时恢复 OPEN。
 * 若 upstream≠serving（含 `index-advanced:*` 哨兵／激活失败半通）则保持 STOP，
 * 禁止「真实上游已新代 + serving 旧代 + OPEN」。
 */
export async function forceResumeAdmission(
  options: { projectRoot?: string } = {}
): Promise<ActivatedSnapshot> {
  const current = await loadServingGeneration({
    projectRoot: options.projectRoot,
    forceReload: true
  });
  if (isUpstreamAheadOfServing(current)) {
    return forceStopAdmission(options);
  }
  const open: ActivatedSnapshot = {
    ...current,
    admissionMode: "OPEN"
  };
  await persistServingGeneration(open, options);
  return open;
}

/**
 * Arm Strat-B before any shared-index mutate (publish `runReindex` + manual reindex).
 * On failure keeps STOP and returns false — caller must not call reindex.
 */
export async function armSharedIndexMutationBarrier(
  options: { projectRoot?: string; waitMs?: number } = {}
): Promise<boolean> {
  try {
    await forceStopAdmission(options);
    await beginAdmissionDrain(options);
    return true;
  } catch {
    await forceStopAdmission(options).catch(() => undefined);
    return false;
  }
}

/**
 * After a successful shared-index mutate: advance ExecutionGeneration so
 * `upstreamExecutionGenerationId == generationId` and OPEN.
 * Used by manual reindex and by publish when there is no fieldExposure ledger to merge
 * (avoids silently leaving DRAINING).
 */
export async function alignServingGenerationAfterSharedIndexSuccess(
  options: { projectRoot?: string; generationId: string }
): Promise<ActivatedSnapshot> {
  const previous = await loadServingGeneration({
    projectRoot: options.projectRoot,
    forceReload: true
  });
  const generationId = options.generationId;
  const next: ActivatedSnapshot = {
    ...previous,
    generationId,
    expectedSetLoad: {
      ...previous.expectedSetLoad,
      generationId:
        previous.expectedSetLoad.state === "ready"
          ? generationId
          : previous.expectedSetLoad.generationId,
      digest:
        previous.expectedSetLoad.state === "ready"
          ? `sha256:expected-${generationId}`
          : previous.expectedSetLoad.digest
    },
    semanticDefinitionView: {
      generationId,
      digest: previous.semanticDefinitionView.digest
    },
    indexConsumptionVersion: {
      boundGenerationId: generationId,
      digest: previous.indexConsumptionVersion.digest
    },
    upstreamExecutionGenerationId: generationId,
    activatedAt: new Date().toISOString(),
    admissionMode: "OPEN"
  };
  return activateExecutionGenerationStratB(next, { projectRoot: options.projectRoot });
}

/**
 * Settle Strat-B after shared-index mutate.
 * - index_failed → RESUME only when upstream==serving (else STOP；含 index-advanced 哨兵)
 * - index_succeeded_keep_stop → STOP + 耐久 upstream≠serving（禁后续 index_failed 误 OPEN）
 * - index_succeeded_align → advance generation + OPEN
 */
export async function settleSharedIndexMutationBarrier(
  options: {
    projectRoot?: string;
    outcome: "index_failed" | "index_succeeded_keep_stop" | "index_succeeded_align";
    generationId?: string;
  }
): Promise<ActivatedSnapshot> {
  if (options.outcome === "index_failed") {
    return forceResumeAdmission(options);
  }
  if (options.outcome === "index_succeeded_keep_stop") {
    return markUpstreamIndexAdvanced(options);
  }
  const generationId =
    options.generationId ?? `gen-reindex-${Date.now().toString(36)}`;
  return alignServingGenerationAfterSharedIndexSuccess({
    projectRoot: options.projectRoot,
    generationId
  });
}

export function requestWouldHitUpstreamSemanticExecution(toolName: string): boolean {
  return UPSTREAM_SEMANTIC_TOOLS.has(toolName);
}

export function admitToolsCallEntry(
  toolName: string,
  snapshot: ActivatedSnapshot
): { allow: true } | { allow: false; reason: typeof FIELD_EXPOSURE_UNAVAILABLE } {
  if (
    (snapshot.admissionMode === "STOP_ADMISSION" || snapshot.admissionMode === "DRAINING") &&
    requestWouldHitUpstreamSemanticExecution(toolName)
  ) {
    return { allow: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
  if (
    snapshot.admissionMode === "OPEN" &&
    snapshot.upstreamExecutionGenerationId !== snapshot.generationId
  ) {
    return { allow: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
  return { allow: true };
}

// ─── Discovery trim (D21／D22／REQ-0272) ─────────────────────────────────────

export type CarrierKind = "read_source_columns" | "hive_columns" | "generic_columns";

/** Shared visible model for discovery carriers; GR may reuse for grain disclosure. */
export type VisibleSourceModel = {
  identity: {
    name?: string;
    connectionId?: string;
    schema?: string;
    sourceName?: string;
    table?: string;
  };
  columns: unknown[];
  /** Original columns inventory shape so YAML/JSON rebuilds stay compatible. */
  columnsShape: InventoryShape;
  measures?: Record<string, unknown>;
  measuresShape?: InventoryShape;
  segments?: Record<string, unknown>;
  segmentsShape?: InventoryShape;
  grain?: unknown[];
  joins?: unknown;
  noAvailableFieldsHint?: typeof NO_AVAILABLE_FIELDS_HINT;
};

export type DiscoveryTrimOptions = {
  /** Authorized object identity; payload identity must match when present. */
  authorizedSource?: SourceRef;
};

export function stripUnexposedColumnsFromArray(
  columns: unknown,
  excluded: Set<string>
): { ok: true; columns: unknown } | { ok: false; reason: string } {
  const normalized = normalizeColumnsInventory(columns);
  if (!normalized.ok) return normalized;
  const next: unknown[] = [];
  for (const col of normalized.columns) {
    if (typeof col === "string") {
      if (!excluded.has(normalizeColumnName(col))) next.push(col);
      continue;
    }
    const name = columnRecordName(col);
    if (name === null) return { ok: false, reason: "column_missing_name" };
    if (!excluded.has(normalizeColumnName(name))) next.push(col);
  }
  return { ok: true, columns: next };
}

function normalizeColumnsInventory(
  columns: unknown
):
  | {
      ok: true;
      columns: Array<string | Record<string, unknown>>;
      shape: InventoryShape;
    }
  | { ok: false; reason: string } {
  if (Array.isArray(columns)) {
    const out: Array<string | Record<string, unknown>> = [];
    for (const col of columns) {
      if (typeof col === "string") {
        out.push(col);
        continue;
      }
      if (col && typeof col === "object" && !Array.isArray(col)) {
        out.push(col as Record<string, unknown>);
        continue;
      }
      return { ok: false, reason: "column_unrecognized_shape" };
    }
    return { ok: true, columns: out, shape: "array" };
  }
  if (columns && typeof columns === "object") {
    const record = columns as Record<string, unknown>;
    if (objectHasDangerousKeys(record)) {
      return { ok: false, reason: "dangerous_object_key" };
    }
    const out: Array<Record<string, unknown>> = [];
    for (const [name, def] of Object.entries(record)) {
      if (!name.trim()) return { ok: false, reason: "column_missing_name" };
      if (DANGEROUS_OBJECT_KEYS.has(name)) {
        return { ok: false, reason: "dangerous_object_key" };
      }
      if (def && typeof def === "object" && !Array.isArray(def)) {
        out.push({ ...(def as Record<string, unknown>), name });
        continue;
      }
      if (def === null || def === undefined) {
        out.push({ name });
        continue;
      }
      return { ok: false, reason: "column_unrecognized_shape" };
    }
    return { ok: true, columns: out, shape: "map" };
  }
  return { ok: false, reason: "columns_not_array" };
}

function objectHasDangerousKeys(obj: Record<string, unknown>): boolean {
  for (const key of Object.keys(obj)) {
    if (DANGEROUS_OBJECT_KEYS.has(key)) return true;
  }
  return false;
}

function columnRecordName(col: Record<string, unknown>): string | null {
  if (typeof col.name === "string") return col.name;
  if (typeof col.column === "string") return col.column;
  if (typeof col.field === "string") return col.field;
  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function freeTextMentionsExcluded(text: string, excluded: Set<string>): boolean {
  const lower = text.toLowerCase();
  for (const col of excluded) {
    if (!col) continue;
    const re = new RegExp(`(?:^|[^a-z0-9_])${escapeRegExp(col)}(?:[^a-z0-9_]|$)`, "i");
    if (re.test(lower)) return true;
  }
  return false;
}

function exprTouchesExcluded(expr: string, excluded: Set<string>): boolean {
  for (const match of expr.matchAll(/\b([A-Za-z_][\w]*)\.([A-Za-z_][\w]*)\b/g)) {
    if (excluded.has(normalizeColumnName(match[2]!))) return true;
  }
  return freeTextMentionsExcluded(expr, excluded);
}

function projectAllowlistedColumn(
  col: string | Record<string, unknown>,
  excluded: Set<string>
): { ok: true; column: string | Record<string, unknown> | null } | { ok: false } {
  if (typeof col === "string") {
    return {
      ok: true,
      column: excluded.has(normalizeColumnName(col)) ? null : col
    };
  }
  const name = columnRecordName(col);
  if (name === null) return { ok: false };
  if (excluded.has(normalizeColumnName(name))) {
    return { ok: true, column: null };
  }
  if (typeof col.expr === "string" && exprTouchesExcluded(col.expr, excluded)) {
    return { ok: true, column: null };
  }
  // sql / samples / notes / descriptions are never copied; column identity may remain.
  const out: Record<string, unknown> = {};
  for (const [key, guard] of Object.entries(COLUMN_ALLOWLIST_TYPES)) {
    if (!(key in col)) continue;
    const value = col[key];
    if (!guard(value)) return { ok: false };
    out[key] = value;
  }
  if (typeof out.name !== "string") out.name = name;
  return { ok: true, column: out };
}

function projectAllowlistedDefRecord(
  record: Record<string, unknown>,
  excluded: Set<string>
): { kind: "keep"; value: Record<string, unknown> } | { kind: "omit" } | { kind: "fail" } {
  const exprCarrier =
    typeof record.expr === "string"
      ? record.expr
      : typeof record.on === "string"
        ? record.on
        : typeof record.sql === "string"
          ? record.sql
          : null;
  if (exprCarrier !== null && exprTouchesExcluded(exprCarrier, excluded)) {
    return { kind: "omit" };
  }
  // Raw sql text cannot be proven as a safe semantic — omit the whole def.
  if (typeof record.sql === "string" && typeof record.expr !== "string" && typeof record.on !== "string") {
    return { kind: "omit" };
  }
  const out: Record<string, unknown> = {};
  for (const [key, guard] of Object.entries(DEF_ALLOWLIST_TYPES)) {
    if (!(key in record)) continue;
    if (key === "sql") continue;
    const value = record[key];
    if (!guard(value)) return { kind: "fail" };
    out[key] = value;
  }
  return { kind: "keep", value: out };
}

function projectNamedDefs(
  value: unknown,
  excluded: Set<string>
):
  | { ok: true; value?: Record<string, unknown>; shape?: InventoryShape }
  | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined };
  const out: Record<string, unknown> = {};
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false };
      const record = item as Record<string, unknown>;
      if (typeof record.name !== "string" || !record.name.trim()) return { ok: false };
      if (DANGEROUS_OBJECT_KEYS.has(record.name)) return { ok: false };
      const projected = projectAllowlistedDefRecord(record, excluded);
      if (projected.kind === "fail") return { ok: false };
      if (projected.kind === "omit") continue;
      out[record.name] = projected.value;
    }
    return {
      ok: true,
      value: Object.keys(out).length > 0 ? out : undefined,
      shape: "array"
    };
  }
  if (!value || typeof value !== "object") return { ok: false };
  const recordMap = value as Record<string, unknown>;
  if (objectHasDangerousKeys(recordMap)) return { ok: false };
  for (const [name, def] of Object.entries(recordMap)) {
    if (DANGEROUS_OBJECT_KEYS.has(name)) return { ok: false };
    if (!def || typeof def !== "object" || Array.isArray(def)) return { ok: false };
    const projected = projectAllowlistedDefRecord(def as Record<string, unknown>, excluded);
    if (projected.kind === "fail") return { ok: false };
    if (projected.kind === "omit") continue;
    out[name] = projected.value;
  }
  return {
    ok: true,
    value: Object.keys(out).length > 0 ? out : undefined,
    shape: "map"
  };
}

/** Core YAML 1.2 tags only — reject !!js/* and other non-data tags (REQ-0272). */
const CORE_YAML_TAGS = new Set([
  "tag:yaml.org,2002:str",
  "tag:yaml.org,2002:int",
  "tag:yaml.org,2002:float",
  "tag:yaml.org,2002:bool",
  "tag:yaml.org,2002:null",
  "tag:yaml.org,2002:map",
  "tag:yaml.org,2002:seq",
  "tag:yaml.org,2002:binary",
  "tag:yaml.org,2002:timestamp",
  "tag:yaml.org,2002:merge",
  "tag:yaml.org,2002:omap",
  "tag:yaml.org,2002:pairs",
  "tag:yaml.org,2002:set"
]);

function isCoreYamlTag(tag: string | undefined): boolean {
  if (tag === undefined || tag === "!" || tag === "?") return true;
  return CORE_YAML_TAGS.has(tag);
}

function yamlDocumentIsSafe(doc: Document): boolean {
  if (doc.errors.length > 0) return false;
  let nodes = 0;
  let safe = true;
  visit(doc, (_key, node) => {
    if (!node || typeof node !== "object") return undefined;
    nodes += 1;
    if (nodes > DISCOVERY_YAML_MAX_NODES) {
      safe = false;
      return visit.BREAK;
    }
    if (isAlias(node)) return undefined;
    const tag = (node as { tag?: string }).tag;
    if (!isCoreYamlTag(tag)) {
      safe = false;
      return visit.BREAK;
    }
    if (isScalar(node) && typeof node.value === "string" && node.value.includes("\u0000")) {
      safe = false;
      return visit.BREAK;
    }
    return undefined;
  });
  return safe;
}

function parseBoundedDiscoveryDocument(
  text: string
): { ok: true; value: unknown; format: "json" | "yaml" } | { ok: false } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false };
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return { ok: true, value: JSON.parse(trimmed) as unknown, format: "json" };
    } catch {
      // fall through to YAML
    }
  }
  try {
    const doc = parseDocument(trimmed, {
      uniqueKeys: true,
      strict: true
    });
    if (!yamlDocumentIsSafe(doc)) return { ok: false };
    // Alias budget is enforced at toJS (ParseOptions has no maxAliasCount).
    return { ok: true, value: doc.toJS({ maxAliasCount: DISCOVERY_YAML_MAX_ALIAS }), format: "yaml" };
  } catch {
    return { ok: false };
  }
}

function sourceIdentityConflict(
  doc: Record<string, unknown>,
  authorized: SourceRef | undefined
): boolean {
  if (!authorized) return false;
  const checks: Array<[unknown, string]> = [
    [doc.connectionId, authorized.connectionId],
    [doc.schema, authorized.schema],
    [doc.sourceName ?? doc.table, authorized.sourceName]
  ];
  for (const [raw, expected] of checks) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    // Empty authorized schema means unresolved pin — skip that field only.
    // Literal "_" is never a soft pin (REQ-0272 final CR).
    if (!expected.trim()) continue;
    if (normalizeColumnName(raw) !== normalizeColumnName(expected)) return true;
  }
  return false;
}

/**
 * When request schema is missing, reuse the unique trusted ledger / expected-set key
 * for (connectionId, sourceName). Ambiguous same-name sources deny; zero matches keep
 * the legacy empty-schema path (caller must not invent "_").
 */
export function resolveDiscoverySourceSchema(
  connectionId: string,
  schema: string,
  sourceName: string,
  snapshot: Pick<ActivatedSnapshot, "exposureLedgersBySource" | "expectedSetLoad">
):
  | { ok: true; schema: string }
  | { ok: false; reason: typeof FIELD_EXPOSURE_UNAVAILABLE } {
  const trimmedSchema = schema.trim();
  if (trimmedSchema && trimmedSchema !== "_") {
    return { ok: true, schema: trimmedSchema };
  }
  const connN = normalizeColumnName(connectionId);
  const nameN = normalizeColumnName(sourceName);
  if (!connN || !nameN) {
    return { ok: true, schema: "" };
  }
  const schemas = new Set<string>();
  const considerKey = (key: string) => {
    const [c, s, n] = key.split("\0");
    if (!c || !s || !n) return;
    if (c === connN && n === nameN && s !== "_") schemas.add(s);
  };
  for (const key of snapshot.exposureLedgersBySource.keys()) considerKey(key);
  if (snapshot.expectedSetLoad.state === "ready") {
    for (const key of snapshot.expectedSetLoad.set) considerKey(key);
  }
  if (schemas.size === 1) return { ok: true, schema: [...schemas][0]! };
  if (schemas.size > 1) return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  return { ok: true, schema: "" };
}

function projectJoins(
  value: unknown,
  excluded: Set<string>
): { ok: true; value?: unknown } | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined };
  if (Array.isArray(value)) {
    const next: unknown[] = [];
    for (const join of value) {
      if (!join || typeof join !== "object" || Array.isArray(join)) return { ok: false };
      const projected = projectAllowlistedDefRecord(join as Record<string, unknown>, excluded);
      if (projected.kind === "fail") return { ok: false };
      if (projected.kind === "omit") continue;
      next.push(projected.value);
    }
    return { ok: true, value: next.length > 0 ? next : undefined };
  }
  return projectNamedDefs(value, excluded);
}

function projectGrain(value: unknown, excluded: Set<string>): { ok: true; value?: unknown[] } | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined };
  if (!Array.isArray(value)) return { ok: false };
  const next: unknown[] = [];
  for (const entry of value) {
    if (typeof entry === "string") {
      const bare = entry.includes(".") ? entry.slice(entry.lastIndexOf(".") + 1) : entry;
      if (!excluded.has(normalizeColumnName(bare))) next.push(entry);
      continue;
    }
    // Non-string grain entries are unsafe to rewrite under trim.
    return { ok: false };
  }
  return { ok: true, value: next };
}

/**
 * Project a source-description object onto the allowlisted visible model.
 * Exported for REQ-0271 grain disclosure to reuse the same visibility rules.
 */
export function projectAllowlistedSourceModel(
  sourceDoc: Record<string, unknown>,
  decision: Extract<ExposureDecision, { allow: true; fullInventory: false }>,
  options?: { sourceName?: string; authorizedSource?: SourceRef }
):
  | { ok: true; model: VisibleSourceModel }
  | { ok: false; reason: typeof FIELD_EXPOSURE_UNAVAILABLE } {
  void options?.sourceName;
  if (sourceIdentityConflict(sourceDoc, options?.authorizedSource)) {
    return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
  if (!("columns" in sourceDoc)) {
    return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
  // Non-empty row payloads cannot be proven column-safe under discovery trim.
  if ("rows" in sourceDoc) {
    if (!Array.isArray(sourceDoc.rows)) {
      return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
    }
    if (sourceDoc.rows.length > 0) {
      return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
    }
  }
  const normalized = normalizeColumnsInventory(sourceDoc.columns);
  if (!normalized.ok) return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };

  const closed = closeDerivedColumnChain(normalized.columns, decision.excluded);
  if (!closed.ok) return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  const columns = closed.columns;
  // Dependents omitted by closure expand the blocked set for measures/segments/grain.
  const blocked = new Set(decision.excluded);
  for (const name of closed.omittedNames) blocked.add(name);

  const measures = projectNamedDefs(sourceDoc.measures, blocked);
  if (!measures.ok) return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  const segments = projectNamedDefs(sourceDoc.segments, blocked);
  if (!segments.ok) return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  const joins = projectJoins(sourceDoc.joins, blocked);
  if (!joins.ok) return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  const grain = projectGrain(sourceDoc.grain, blocked);
  if (!grain.ok) return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };

  const identity: VisibleSourceModel["identity"] = {};
  for (const key of ["name", "connectionId", "schema", "sourceName", "table"] as const) {
    if (typeof sourceDoc[key] === "string") identity[key] = sourceDoc[key] as string;
  }

  const model: VisibleSourceModel = {
    identity,
    columns,
    columnsShape: normalized.shape
  };
  if (measures.value) {
    model.measures = measures.value;
    model.measuresShape = measures.shape;
  }
  if (segments.value) {
    model.segments = segments.value;
    model.segmentsShape = segments.shape;
  }
  if (joins.value !== undefined) model.joins = joins.value;
  if (grain.value) model.grain = grain.value;
  if (columns.length === 0) model.noAvailableFieldsHint = NO_AVAILABLE_FIELDS_HINT;
  return { ok: true, model };
}

/**
 * Omit columns whose expr references an excluded/omitted name, iterating to a fixpoint
 * so derived_a(start_pv) and derived_b(derived_a) both drop when start_pv is hidden.
 */
function closeDerivedColumnChain(
  inventory: Array<string | Record<string, unknown>>,
  excluded: Set<string>
):
  | { ok: true; columns: unknown[]; omittedNames: Set<string> }
  | { ok: false } {
  type Kept = { name: string; column: string | Record<string, unknown> };
  const omittedNames = new Set<string>();
  let candidates: Kept[] = [];
  for (const col of inventory) {
    const projected = projectAllowlistedColumn(col, excluded);
    if (!projected.ok) return { ok: false };
    if (projected.column === null) {
      const name =
        typeof col === "string" ? normalizeColumnName(col) : columnRecordName(col);
      if (name) omittedNames.add(normalizeColumnName(name));
      continue;
    }
    const name =
      typeof projected.column === "string"
        ? normalizeColumnName(projected.column)
        : columnRecordName(projected.column as Record<string, unknown>);
    if (!name) return { ok: false };
    candidates.push({ name: normalizeColumnName(name), column: projected.column });
  }

  let changed = true;
  while (changed) {
    changed = false;
    const blocked = new Set(excluded);
    for (const name of omittedNames) blocked.add(name);
    const next: Kept[] = [];
    for (const item of candidates) {
      if (typeof item.column !== "string") {
        const expr = item.column.expr;
        if (typeof expr === "string" && exprTouchesExcluded(expr, blocked)) {
          omittedNames.add(item.name);
          changed = true;
          continue;
        }
      }
      next.push(item);
    }
    candidates = next;
  }
  return {
    ok: true,
    columns: candidates.map((item) => item.column),
    omittedNames
  };
}

function rebuildSourceDocFromModel(
  original: Record<string, unknown>,
  model: VisibleSourceModel
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ["name", "connectionId", "schema", "sourceName", "table"] as const) {
    if (typeof original[key] === "string") out[key] = original[key];
    else if (typeof model.identity[key] === "string") out[key] = model.identity[key];
  }
  out.columns = reshapeColumns(model.columns, model.columnsShape);
  if (model.measures) {
    out.measures = reshapeNamedDefs(model.measures, model.measuresShape ?? "map");
  }
  if (model.segments) {
    out.segments = reshapeNamedDefs(model.segments, model.segmentsShape ?? "map");
  }
  if (model.grain) out.grain = model.grain;
  if (model.joins !== undefined) out.joins = model.joins;
  // Only empty rows are safe to retain; non-empty rows are rejected earlier.
  if (Array.isArray(original.rows) && original.rows.length === 0) out.rows = [];
  for (const key of ["ok", "rowCount", "totalRows", "dialect", "jdbcInvokeCount"] as const) {
    if (key in original) out[key] = original[key];
  }
  if (model.noAvailableFieldsHint) out.noAvailableFieldsHint = model.noAvailableFieldsHint;
  return out;
}

function reshapeColumns(columns: unknown[], shape: InventoryShape): unknown {
  if (shape === "array") return columns;
  const out: Record<string, unknown> = {};
  for (const col of columns) {
    if (typeof col === "string") {
      out[col] = {};
      continue;
    }
    if (!col || typeof col !== "object" || Array.isArray(col)) continue;
    const record = col as Record<string, unknown>;
    const name = columnRecordName(record);
    if (!name) continue;
    const rest: Record<string, unknown> = { ...record };
    delete rest.name;
    delete rest.column;
    delete rest.field;
    out[name] = rest;
  }
  return out;
}

function reshapeNamedDefs(
  defs: Record<string, unknown>,
  shape: InventoryShape
): unknown {
  if (shape === "map") return defs;
  return Object.entries(defs).map(([name, def]) => {
    if (def && typeof def === "object" && !Array.isArray(def)) {
      return { name, ...(def as Record<string, unknown>) };
    }
    return { name };
  });
}

function encodeDiscoveryText(value: unknown, format: "json" | "yaml"): string {
  if (format === "json") return JSON.stringify(value);
  return stringifyYaml(value);
}

function isYamlEnvelope(obj: Record<string, unknown>): boolean {
  return typeof obj.yaml === "string";
}

function sourceDocFromYamlEnvelope(
  obj: Record<string, unknown>
): { ok: true; doc: Record<string, unknown> } | { ok: false } {
  const parsed = parseBoundedDiscoveryDocument(obj.yaml as string);
  if (!parsed.ok) return { ok: false };
  if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return { ok: false };
  }
  const doc = { ...(parsed.value as Record<string, unknown>) };
  if (typeof obj.sourceName === "string" && obj.sourceName.trim()) {
    if (typeof doc.sourceName !== "string") doc.sourceName = obj.sourceName;
    if (typeof doc.name !== "string") doc.name = obj.sourceName;
  }
  return { ok: true, doc };
}

function visibleColumnSignature(model: VisibleSourceModel): string {
  return model.columns
    .map((col) => {
      if (typeof col === "string") return normalizeColumnName(col);
      if (col && typeof col === "object" && !Array.isArray(col)) {
        const name = columnRecordName(col as Record<string, unknown>);
        return name ? normalizeColumnName(name) : "?";
      }
      return "?";
    })
    .join("\0");
}

type DiscoveryCarrierSite = {
  sourceDoc: Record<string, unknown>;
  rebuild: (model: VisibleSourceModel) => void;
};

function collectDiscoveryCarrierSites(
  root: Record<string, unknown>
): { ok: true; sites: DiscoveryCarrierSite[] } | { ok: false } {
  const sites: DiscoveryCarrierSite[] = [];

  const considerObject = (obj: Record<string, unknown>): true | false | "deny" => {
    if (isYamlEnvelope(obj)) {
      const parsed = sourceDocFromYamlEnvelope(obj);
      if (!parsed.ok) return "deny";
      if (!("columns" in parsed.doc)) return "deny";
      const envelopeSourceName =
        typeof obj.sourceName === "string" && obj.sourceName.trim()
          ? obj.sourceName
          : undefined;
      sites.push({
        sourceDoc: parsed.doc,
        rebuild: (model) => {
          const rebuilt = rebuildSourceDocFromModel(parsed.doc, model);
          const yamlDoc = { ...rebuilt };
          // Envelope identity stays on sourceName; yaml keeps internal name/columns.
          for (const key of Object.keys(obj)) delete obj[key];
          if (envelopeSourceName) obj.sourceName = envelopeSourceName;
          else if (typeof rebuilt.sourceName === "string") obj.sourceName = rebuilt.sourceName;
          else if (typeof rebuilt.name === "string") obj.sourceName = rebuilt.name;
          obj.yaml = stringifyYaml(yamlDoc);
        }
      });
      return true;
    }
    if ("columns" in obj) {
      sites.push({
        sourceDoc: obj,
        rebuild: (model) => {
          const rebuilt = rebuildSourceDocFromModel(obj, model);
          for (const key of Object.keys(obj)) delete obj[key];
          Object.assign(obj, rebuilt);
        }
      });
      return true;
    }
    return false;
  };

  const scrubContentEntry = (entry: Record<string, unknown>) => {
    for (const key of Object.keys(entry)) {
      if (!CONTENT_ENTRY_SAFE_KEYS.has(key)) delete entry[key];
    }
    entry.type = "text";
  };

  const rootHit = considerObject(root);
  if (rootHit === "deny") return { ok: false };

  if ("result" in root) {
    const result = root.result;
    if (!result || typeof result !== "object" || Array.isArray(result)) return { ok: false };
    const r = result as Record<string, unknown>;

    const resultHit = considerObject(r);
    if (resultHit === "deny") return { ok: false };

    if ("structuredContent" in r) {
      const structured = r.structuredContent;
      if (!structured || typeof structured !== "object" || Array.isArray(structured)) {
        return { ok: false };
      }
      const structuredHit = considerObject(structured as Record<string, unknown>);
      if (structuredHit === "deny" || structuredHit === false) return { ok: false };
    }

    if ("content" in r) {
      if (!Array.isArray(r.content)) return { ok: false };
      for (const item of r.content) {
        if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false };
        const entry = item as Record<string, unknown>;
        // Non-text / missing text under trim is an unclassified carrier.
        if (entry.type !== "text" || typeof entry.text !== "string") return { ok: false };
        const parsed = parseBoundedDiscoveryDocument(entry.text);
        if (!parsed.ok) return { ok: false };
        if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
          return { ok: false };
        }
        const valueObj = parsed.value as Record<string, unknown>;
        if (isYamlEnvelope(valueObj)) {
          const inner = sourceDocFromYamlEnvelope(valueObj);
          if (!inner.ok) return { ok: false };
          const envelopeSourceName =
            typeof valueObj.sourceName === "string" && valueObj.sourceName.trim()
              ? valueObj.sourceName
              : undefined;
          sites.push({
            sourceDoc: inner.doc,
            rebuild: (model) => {
              const rebuilt = rebuildSourceDocFromModel(inner.doc, model);
              const envelope: Record<string, unknown> = {};
              if (envelopeSourceName) envelope.sourceName = envelopeSourceName;
              else if (typeof rebuilt.sourceName === "string") envelope.sourceName = rebuilt.sourceName;
              else if (typeof rebuilt.name === "string") envelope.sourceName = rebuilt.name;
              envelope.yaml = stringifyYaml(rebuilt);
              entry.text = encodeDiscoveryText(envelope, parsed.format);
              scrubContentEntry(entry);
            }
          });
          continue;
        }
        if (!("columns" in valueObj)) return { ok: false };
        sites.push({
          sourceDoc: valueObj,
          rebuild: (model) => {
            const rebuilt = rebuildSourceDocFromModel(valueObj, model);
            entry.text = encodeDiscoveryText(rebuilt, parsed.format);
            scrubContentEntry(entry);
          }
        });
      }
    }

    // result itself was not a columns/yaml carrier → unknown siblings (e.g. data) deny.
    // When result WAS a carrier, rebuildSourceDocFromModel already wiped non-model keys.
    if (resultHit === false) {
      for (const key of Object.keys(r)) {
        if (!MCP_RESULT_SAFE_KEYS.has(key)) return { ok: false };
      }
    }
  }

  if (sites.length === 0) return { ok: false };
  return { ok: true, sites };
}

function isJsonRpcId(value: unknown): boolean {
  return value === null || typeof value === "string" || typeof value === "number";
}

function isProgressToken(value: unknown): boolean {
  return typeof value === "string" || typeof value === "number";
}

/** Bounded request-echo values only — no nested inventory / description objects. */
function sanitizeBoundedMetaValue(value: unknown, depth = 0): unknown | undefined {
  if (depth > 4) return undefined;
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value) {
      const cleaned = sanitizeBoundedMetaValue(item, depth + 1);
      if (cleaned === undefined) return undefined;
      out.push(cleaned);
    }
    return out;
  }
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    if (DANGEROUS_OBJECT_KEYS.has(key)) return undefined;
    // Inventory-shaped nests are never protocol meta under trim.
    if (key === "columns" || key === "yaml" || key === "description" || key === "annotations") {
      return undefined;
    }
    const cleaned = sanitizeBoundedMetaValue(record[key], depth + 1);
    if (cleaned === undefined) return undefined;
    out[key] = cleaned;
  }
  return out;
}

function sanitizeMetaStringRecord(
  value: unknown,
  allowedKeys: Set<string>
): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const key of Object.keys(record)) {
    if (DANGEROUS_OBJECT_KEYS.has(key) || !allowedKeys.has(key)) continue;
    if (typeof record[key] === "string") out[key] = record[key] as string;
  }
  return out;
}

function sanitizeMetaLucy(lucyRaw: unknown): Record<string, unknown> | undefined {
  if (!lucyRaw || typeof lucyRaw !== "object" || Array.isArray(lucyRaw)) return undefined;
  const lucy = lucyRaw as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const key of Object.keys(lucy)) {
    if (DANGEROUS_OBJECT_KEYS.has(key)) continue;
    const value = lucy[key];
    if (META_LUCY_STRING_KEYS.has(key)) {
      if (typeof value === "string") out[key] = value;
      continue;
    }
    if (META_LUCY_BOOL_KEYS.has(key)) {
      if (typeof value === "boolean") out[key] = value;
      continue;
    }
    if (key === "progressToken") {
      if (isProgressToken(value)) out.progressToken = value;
      continue;
    }
    if (key === "exposure") {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const digest = (value as Record<string, unknown>).digest;
        if (typeof digest === "string") out.exposure = { digest };
      }
      continue;
    }
    if (key === "sources") {
      if (!Array.isArray(value)) continue;
      const sources: Record<string, string>[] = [];
      for (const entry of value) {
        const cleaned = sanitizeMetaStringRecord(entry, META_SOURCE_REF_STRING_KEYS);
        if (cleaned && Object.keys(cleaned).length > 0) sources.push(cleaned);
      }
      out.sources = sources;
      continue;
    }
    if (key === "guardrails") {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const g = value as Record<string, unknown>;
      const guardrails: Record<string, unknown> = {};
      for (const gk of Object.keys(g)) {
        if (DANGEROUS_OBJECT_KEYS.has(gk)) continue;
        if (META_GUARDRAIL_BOOL_KEYS.has(gk) && typeof g[gk] === "boolean") guardrails[gk] = g[gk];
        if (META_GUARDRAIL_NUMBER_KEYS.has(gk) && typeof g[gk] === "number" && Number.isFinite(g[gk])) {
          guardrails[gk] = g[gk];
        }
      }
      if (Object.keys(guardrails).length > 0) out.guardrails = guardrails;
      continue;
    }
    if (key === "result") {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const res = value as Record<string, unknown>;
      const resultMeta: Record<string, unknown> = {};
      for (const rk of Object.keys(res)) {
        if (DANGEROUS_OBJECT_KEYS.has(rk)) continue;
        if (META_RESULT_NULLABLE_NUMBER_KEYS.has(rk)) {
          if (res[rk] === null || (typeof res[rk] === "number" && Number.isFinite(res[rk]))) {
            resultMeta[rk] = res[rk];
          }
        } else if (rk === "truncated" && (res[rk] === null || typeof res[rk] === "boolean")) {
          resultMeta.truncated = res[rk];
        }
      }
      if (Object.keys(resultMeta).length > 0) out.result = resultMeta;
      continue;
    }
    if (key === "provenance") {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const p = value as Record<string, unknown>;
      const provenance: Record<string, unknown> = {};
      for (const pk of Object.keys(p)) {
        if (DANGEROUS_OBJECT_KEYS.has(pk)) continue;
        if (META_PROVENANCE_NULLABLE_STRING_KEYS.has(pk)) {
          if (p[pk] === null || typeof p[pk] === "string") provenance[pk] = p[pk];
          continue;
        }
        if (META_PROVENANCE_STRING_KEYS.has(pk)) {
          if (typeof p[pk] === "string") provenance[pk] = p[pk];
          continue;
        }
        if (META_PROVENANCE_BOUNDED_KEYS.has(pk)) {
          const cleaned = sanitizeBoundedMetaValue(p[pk]);
          if (cleaned !== undefined) provenance[pk] = cleaned;
          continue;
        }
        if (pk === "freshness" && p[pk] && typeof p[pk] === "object" && !Array.isArray(p[pk])) {
          const f = p[pk] as Record<string, unknown>;
          const freshness: Record<string, unknown> = {};
          if (typeof f.status === "string") freshness.status = f.status;
          if (typeof f.tool === "string") freshness.tool = f.tool;
          // Omit free-text note (unproven under discovery trim).
          if (Object.keys(freshness).length > 0) provenance.freshness = freshness;
        }
        // Unknown provenance extensions dropped.
      }
      if (Object.keys(provenance).length > 0) out.provenance = provenance;
      continue;
    }
    if (key === "queryGuard") {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const qg = value as Record<string, unknown>;
      const queryGuard: Record<string, unknown> = {};
      for (const qk of Object.keys(qg)) {
        if (DANGEROUS_OBJECT_KEYS.has(qk)) continue;
        if (META_QUERY_GUARD_STRING_KEYS.has(qk) && typeof qg[qk] === "string") {
          queryGuard[qk] = qg[qk];
        } else if (META_QUERY_GUARD_STRING_ARRAY_KEYS.has(qk) && Array.isArray(qg[qk])) {
          const cols = (qg[qk] as unknown[]).filter((c): c is string => typeof c === "string");
          if (cols.length === (qg[qk] as unknown[]).length) queryGuard[qk] = cols;
        }
      }
      if (Object.keys(queryGuard).length > 0) out.queryGuard = queryGuard;
      continue;
    }
    // Unknown lucy extensions (e.g. arbitrary nested inventory copies) are discarded.
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Rebuild discovery `_meta` to the Lucy/MCP allowlist. Returns undefined when nothing safe remains.
 */
function sanitizeDiscoveryMeta(metaRaw: unknown): Record<string, unknown> | undefined {
  if (!metaRaw || typeof metaRaw !== "object" || Array.isArray(metaRaw)) return undefined;
  const meta = metaRaw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(meta)) {
    if (DANGEROUS_OBJECT_KEYS.has(key) || !META_TOP_LEVEL_KEYS.has(key)) continue;
    if (key === "progressToken") {
      if (isProgressToken(meta.progressToken)) out.progressToken = meta.progressToken;
      continue;
    }
    if (key === "lucy") {
      const lucy = sanitizeMetaLucy(meta.lucy);
      if (lucy) out.lucy = lucy;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function applySanitizedMeta(target: Record<string, unknown>, key = "_meta"): void {
  if (!(key in target)) return;
  const cleaned = sanitizeDiscoveryMeta(target[key]);
  if (cleaned) target[key] = cleaned;
  else delete target[key];
}

/**
 * After carrier rebuild, keep only allowlisted JSON-RPC / MCP result keys.
 * Rebuilds `_meta` to typed Lucy/MCP protocol fields; rejects illegal id/isError shapes.
 */
function sanitizeDiscoveryEnvelope(root: Record<string, unknown>): boolean {
  const looksJsonRpc =
    "jsonrpc" in root || (("id" in root || "result" in root) && typeof root.result !== "undefined");
  if (looksJsonRpc) {
    for (const key of Object.keys(root)) {
      if (JSONRPC_ROOT_SAFE_KEYS.has(key)) continue;
      // Outer identity / unknown root extensions are not protocol carriers under trim.
      return false;
    }
    if ("jsonrpc" in root && typeof root.jsonrpc !== "string") return false;
    if ("id" in root && !isJsonRpcId(root.id)) return false;
  }

  applySanitizedMeta(root);

  if ("result" in root) {
    const result = root.result;
    if (!result || typeof result !== "object" || Array.isArray(result)) return false;
    const r = result as Record<string, unknown>;
    if ("isError" in r && typeof r.isError !== "boolean") return false;
    applySanitizedMeta(r);

    // If result still looks like a source doc (columns), leave model rebuild as-is
    // for identity keys — but content/_meta siblings still must stay protocol-safe.
    if (!("columns" in r) && !isYamlEnvelope(r)) {
      for (const key of Object.keys(r)) {
        if (!MCP_RESULT_SAFE_KEYS.has(key)) return false;
      }
    }
    if (Array.isArray(r.content)) {
      for (const item of r.content) {
        if (!item || typeof item !== "object" || Array.isArray(item)) return false;
        const entry = item as Record<string, unknown>;
        for (const key of Object.keys(entry)) {
          if (!CONTENT_ENTRY_SAFE_KEYS.has(key)) return false;
        }
        if (entry.type !== undefined && entry.type !== "text") return false;
        if (entry.text !== undefined && typeof entry.text !== "string") return false;
      }
    }
  }
  return true;
}

/**
 * Trim every known discovery carrier from one shared visible model.
 * Never restores the original body on failure (D22／REQ-0272).
 */
export function applyDiscoveryTrim(
  payload: unknown,
  decision: Extract<ExposureDecision, { allow: true }>,
  carrierKind: CarrierKind,
  options?: DiscoveryTrimOptions
):
  | { ok: true; payload: unknown }
  | { ok: false; reason: typeof FIELD_EXPOSURE_UNAVAILABLE } {
  if (decision.fullInventory) {
    return { ok: true, payload };
  }
  if (!payload || typeof payload !== "object") {
    return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
  void carrierKind;
  try {
    // Work on a clone so failure paths never mutate the caller's original body.
    const root = structuredClone(payload) as Record<string, unknown>;
    // Outer envelope identity must not conflict with the authorized pin.
    if (sourceIdentityConflict(root, options?.authorizedSource)) {
      return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
    }
    const collected = collectDiscoveryCarrierSites(root);
    if (!collected.ok) {
      return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
    }

    const models: VisibleSourceModel[] = [];
    for (const site of collected.sites) {
      const projected = projectAllowlistedSourceModel(site.sourceDoc, decision, {
        authorizedSource: options?.authorizedSource,
        sourceName: options?.authorizedSource?.sourceName
      });
      if (!projected.ok) {
        return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
      }
      models.push(projected.model);
    }

    const signature = visibleColumnSignature(models[0]!);
    for (const model of models) {
      if (visibleColumnSignature(model) !== signature) {
        return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
      }
    }

    for (let i = 0; i < collected.sites.length; i += 1) {
      collected.sites[i]!.rebuild(models[i]!);
    }
    if (!sanitizeDiscoveryEnvelope(root)) {
      return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
    }
    return { ok: true, payload: root };
  } catch {
    return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
}

export function admitSourceForDiscovery(
  src: SourceRef,
  snapshot: ActivatedSnapshot,
  toolName = "lucy_read_source"
):
  | { allow: true; exposure: ExposureSet; decision: Extract<ExposureDecision, { allow: true }> }
  | { allow: false; reason: typeof FIELD_EXPOSURE_UNAVAILABLE } {
  const exposure = loadExposureSet(src.connectionId, src.schema, src.sourceName, snapshot);
  const decision = exposureDecision(exposure, toolName, src);
  if (!decision.allow) {
    return { allow: false, reason: decision.reason };
  }
  return { allow: true, exposure, decision };
}

/**
 * Rewrite catalog.examples so they do not name excluded columns (SC-21).
 * Conservative: drop any example that mentions `<source>.<excludedCol>` for a trimmed source.
 */
export function rewriteExamples(
  examples: string[],
  snapshot: ActivatedSnapshot
): string[] {
  if (!snapshotHasAnyTrimmed(snapshot)) return examples;
  const excludedBySource = new Map<string, Set<string>>();
  for (const [key, text] of snapshot.exposureLedgersBySource) {
    const [conn, schema, sourceName] = key.split("\0");
    if (!conn || !schema || !sourceName) continue;
    const set = parseLedgerYaml(text, { connectionId: conn, schema, sourceName });
    if (set.state === "configured" && set.mode === "trimmed") {
      excludedBySource.set(normalizeColumnName(sourceName), set.excluded);
    }
  }
  return examples.filter((example) => {
    for (const [sourceName, excluded] of excludedBySource) {
      for (const col of excluded) {
        const needle = `${sourceName}.${col}`;
        if (example.toLowerCase().includes(needle)) return false;
      }
    }
    return true;
  });
}

// ─── Query field validation (D10／D20／D24) ──────────────────────────────────

export function collectNamedFieldRefs(args: unknown): NamedFieldRef[] {
  if (!args || typeof args !== "object" || Array.isArray(args)) return [];
  const a = args as Record<string, unknown>;
  const refs: NamedFieldRef[] = [];

  const pushField = (raw: string, carrier: FieldRefCarrier) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const parts = trimmed.split(".");
    const columnHint = parts.length >= 2 ? parts[parts.length - 1]! : trimmed;
    refs.push({ raw: trimmed, carrier, columnHint });
  };

  for (const d of (a.dimensions as Array<{ field?: string }> | undefined) ?? []) {
    if (d?.field) pushField(d.field, "dimensions");
  }

  const orderKeys = ["order_by", "orderBy"] as const;
  for (const key of orderKeys) {
    for (const o of (a[key] as Array<{ field?: string }> | undefined) ?? []) {
      if (o?.field) pushField(o.field, "order_by");
    }
  }

  const filters = a.filters;
  if (Array.isArray(filters)) {
    for (const f of filters) {
      if (typeof f === "string") {
        // Best-effort: extract source.column tokens from string filters.
        let matched = 0;
        for (const match of f.matchAll(/\b([A-Za-z_][\w]*)\.([A-Za-z_][\w]*)\b/g)) {
          matched += 1;
          pushField(`${match[1]}.${match[2]}`, "filters");
        }
        // Non-empty string filter with zero extractable refs → unparseable marker (SC-20).
        if (matched === 0 && f.trim()) {
          refs.push({ raw: f.trim(), carrier: "filters", columnHint: "" });
        }
      } else if (f && typeof f === "object" && !Array.isArray(f)) {
        const fr = f as Record<string, unknown>;
        if (typeof fr.field === "string") pushField(fr.field, "filters");
      }
    }
  }

  const measures = a.measures;
  if (Array.isArray(measures)) {
    for (const m of measures) {
      if (typeof m === "string") {
        pushField(m, "measures");
      } else if (m && typeof m === "object" && !Array.isArray(m)) {
        const mr = m as Record<string, unknown>;
        if (typeof mr.expr === "string" && mr.expr.trim()) {
          for (const match of mr.expr.matchAll(/\b([A-Za-z_][\w]*)\.([A-Za-z_][\w]*)\b/g)) {
            pushField(`${match[1]}.${match[2]}`, "measures");
          }
        }
      }
    }
  }

  const segments = a.segments;
  if (Array.isArray(segments)) {
    for (const s of segments) {
      if (typeof s === "string") pushField(s, "segments");
    }
  }

  return refs;
}

export type SourceMapLookup = {
  /** Resolve sourceName (+ optional connection) to identity; null if unknown. */
  resolveSource?: (
    sourceName: string,
    connectionId?: string
  ) => { connectionId: string; schema: string; sourceName: string } | null;
};

export function resolveRefToIdentityAndColumn(
  ref: NamedFieldRef,
  argsConnectionId: string | undefined,
  lookup: SourceMapLookup,
  _definitionView?: ActivatedSnapshot["semanticDefinitionView"]
): ResolveRefResult {
  const parts = ref.raw.split(".");
  if (parts.length < 2) {
    // Bare column / segment name — cannot attribute without richer map.
    return { kind: "UNPARSEABLE" };
  }
  const sourceName = parts[0]!;
  const column = parts.slice(1).join(".");
  const resolved = lookup.resolveSource?.(sourceName, argsConnectionId);
  if (!resolved) {
    // Unknown source: treat as unparseable for exposure purposes.
    return { kind: "UNPARSEABLE" };
  }
  return {
    kind: "IDENTITY_COLUMN",
    conn: resolved.connectionId,
    schema: resolved.schema,
    sourceName: resolved.sourceName,
    column
  };
}

export function resolveInvolvedSources(
  args: unknown,
  lookup: SourceMapLookup
): SourceRef[] | "EMPTY" {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "EMPTY";
  const a = args as Record<string, unknown>;
  const connectionId = firstString(a, ["connectionId", "connection_id", "connection", "database"]);
  const found = new Map<string, SourceRef>();

  const addSourceName = (name: string | undefined) => {
    if (!name || typeof name !== "string") return;
    const resolved = lookup.resolveSource?.(name.trim(), connectionId);
    if (!resolved) return;
    const key = sourceKeyFromRef(resolved);
    found.set(key, resolved);
  };

  addSourceName(
    typeof a.sourceName === "string"
      ? a.sourceName
      : typeof a.source_name === "string"
        ? a.source_name
        : typeof a.source === "string"
          ? a.source
          : typeof a.table === "string"
            ? a.table
            : undefined
  );

  for (const ref of collectNamedFieldRefs(args)) {
    const parts = ref.raw.split(".");
    if (parts.length >= 2) addSourceName(parts[0]);
  }

  if (found.size === 0) return "EMPTY";
  return [...found.values()];
}

function firstString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const v = record[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

export function validateQueryFieldsAgainstExposure(
  args: unknown,
  lookup: SourceMapLookup,
  snapshot: ActivatedSnapshot
): QueryExposureVerdict {
  const involved = resolveInvolvedSources(args, lookup);
  if (involved === "EMPTY") {
    if (snapshotHasAnyTrimmedOrExpectedFault(snapshot)) {
      return {
        denyReason: FIELD_EXPOSURE_UNAVAILABLE,
        attribution: { kind: "unresolvable_sources" }
      };
    }
    return { denyReason: null };
  }

  let trimmedScope = false;
  let lastDigest: string | null = null;
  for (const src of involved) {
    const exposure = loadExposureSet(src.connectionId, src.schema, src.sourceName, snapshot);
    const decision = exposureDecision(exposure, "lucy_query", src);
    if (!decision.allow) {
      return {
        denyReason: decision.reason,
        attribution: { kind: "exposure_unavailable", source: src },
        exposureDigest: exposure.digest
      };
    }
    if (decision.mode === "trimmed") trimmedScope = true;
    if (exposure.digest) lastDigest = exposure.digest;
  }

  const argsRecord = args && typeof args === "object" && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : {};
  const connectionId = firstString(argsRecord, ["connectionId", "connection_id", "connection", "database"]);

  for (const ref of collectNamedFieldRefs(args)) {
    const resolved = resolveRefToIdentityAndColumn(
      ref,
      connectionId,
      lookup,
      snapshot.semanticDefinitionView
    );
    if (resolved.kind === "LEGAL_ZERO_COLUMN_SOURCE") continue;
    if (resolved.kind === "AMBIGUOUS") {
      if (trimmedScope || snapshotHasAnyTrimmed(snapshot)) {
        return {
          denyReason: FIELD_EXPOSURE_UNAVAILABLE,
          attribution: { kind: "ambiguous_ref", ref: ref.raw },
          exposureDigest: lastDigest
        };
      }
      continue;
    }
    if (resolved.kind === "UNPARSEABLE") {
      if (trimmedScope || snapshotHasAnyTrimmed(snapshot)) {
        return {
          denyReason: FIELD_NOT_EXPOSED,
          attribution: { kind: "unresolvable_ref", ref: ref.raw, carrier: ref.carrier },
          exposureDigest: lastDigest
        };
      }
      continue;
    }

    const exposure = loadExposureSet(
      resolved.conn,
      resolved.schema,
      resolved.sourceName,
      snapshot
    );
    const decision = exposureDecision(exposure, "lucy_query", {
      connectionId: resolved.conn,
      schema: resolved.schema,
      sourceName: resolved.sourceName
    });
    if (!decision.allow) {
      return {
        denyReason: decision.reason,
        attribution: { kind: "exposure_unavailable", column: resolved.column },
        exposureDigest: exposure.digest
      };
    }
    if (decision.fullInventory) continue;
    if (decision.excluded.has(normalizeColumnName(resolved.column))) {
      return {
        denyReason: FIELD_NOT_EXPOSED,
        attribution: {
          carrier: ref.carrier,
          column: resolved.column,
          source: resolved.sourceName
        },
        exposureDigest: exposure.digest
      };
    }
  }
  return { denyReason: null, exposureDigest: lastDigest };
}

// ─── Passthrough scope (D26／R3c) ───────────────────────────────────────────

export function extractPassthroughSources(
  toolName: string,
  args: unknown,
  lookup: SourceMapLookup
): SourceRef[] | "INSTANCE_WIDE" | "EMPTY" | "UNRESOLVABLE" {
  if (toolName === "dictionary_search" || toolName === "discover_data") {
    return "INSTANCE_WIDE";
  }
  if (toolName === "entity_details" || toolName === "sl_validate") {
    if (!args || typeof args !== "object" || Array.isArray(args)) return "EMPTY";
    const a = args as Record<string, unknown>;
    const connectionId = firstString(a, ["connectionId", "connection_id", "connection", "database"]);
    const found = new Map<string, SourceRef>();
    const add = (name: unknown) => {
      if (typeof name !== "string" || !name.trim()) return;
      const resolved = lookup.resolveSource?.(name.trim(), connectionId);
      if (!resolved) return;
      found.set(sourceKeyFromRef(resolved), resolved);
    };
    add(a.sourceName ?? a.source_name ?? a.source ?? a.table);
    // entity_details may carry entities list
    if (Array.isArray(a.entities)) {
      for (const ent of a.entities) {
        if (typeof ent === "string") add(ent);
        else if (ent && typeof ent === "object") {
          const er = ent as Record<string, unknown>;
          add(er.sourceName ?? er.source ?? er.table ?? er.name);
        }
      }
    }
    if (found.size === 0) return "EMPTY";
    return [...found.values()];
  }
  return "EMPTY";
}

export function resolvePassthroughScope(
  toolName: string,
  args: unknown,
  snapshot: ActivatedSnapshot,
  lookup: SourceMapLookup = {}
): PassthroughScope {
  if (
    snapshot.expectedSetLoad.state === "unavailable" ||
    snapshot.admissionMode !== "OPEN"
  ) {
    return { unavailable: true, touchesTrimmed: false, involved: "UNKNOWN" };
  }

  let involved = extractPassthroughSources(toolName, args, lookup);
  // R3c: EMPTY → INSTANCE_WIDE (forbid empty-loop allow).
  if (involved === "EMPTY") {
    involved = "INSTANCE_WIDE";
  }

  if (involved === "INSTANCE_WIDE") {
    if (snapshotHasAnyExpectedFault(snapshot)) {
      return { unavailable: true, touchesTrimmed: false, involved: "INSTANCE_WIDE" };
    }
    return {
      unavailable: false,
      touchesTrimmed: snapshotHasAnyTrimmed(snapshot),
      involved: "INSTANCE_WIDE"
    };
  }

  if (involved === "UNRESOLVABLE") {
    if (snapshotHasAnyTrimmedOrExpectedFault(snapshot)) {
      return { unavailable: true, touchesTrimmed: false, involved: "UNKNOWN" };
    }
    return { unavailable: false, touchesTrimmed: false, involved: "UNKNOWN" };
  }

  let touches = false;
  for (const src of involved) {
    const exp = loadExposureSet(src.connectionId, src.schema, src.sourceName, snapshot);
    if (exp.state === "unavailable") {
      return { unavailable: true, touchesTrimmed: false, involved };
    }
    if (exp.mode === "trimmed") touches = true;
  }
  return { unavailable: false, touchesTrimmed: touches, involved };
}

export function admitPassthroughForExposure(
  toolName: string,
  args: unknown,
  snapshot: ActivatedSnapshot,
  lookup: SourceMapLookup = {}
): PassthroughAdmit {
  const scope = resolvePassthroughScope(toolName, args, snapshot, lookup);
  if (scope.unavailable) {
    return { allow: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
  if (scope.touchesTrimmed && !getPassthroughEvidenceNoFieldNames(toolName)) {
    return { allow: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
  return { allow: true };
}

/**
 * After-auth hook for path A (sensitiveMetadata) and path B (tableTouching).
 * Must be invoked on BOTH authorizeAndRewrite exits (SC-30 insertion lock).
 */
export function afterAuthFieldExposureHook(
  toolName: string,
  args: unknown,
  snapshot: ActivatedSnapshot,
  lookup: SourceMapLookup = {}
): PassthroughAdmit | { allow: true; skip: true } {
  if (
    !SENSITIVE_META_PASSTHROUGH_TOOLS.has(toolName) &&
    !TABLE_TOUCHING_PASSTHROUGH_TOOLS.has(toolName)
  ) {
    return { allow: true, skip: true };
  }
  return admitPassthroughForExposure(toolName, args, snapshot, lookup);
}

// ─── Draft exposure (S6b：保存未发布不生效) ──────────────────────────────────

export type DraftExposureDoc = {
  connectionId: string;
  schema: string;
  sourceName: string;
  excluded_columns: string[];
  updated_at: string;
};

export async function draftExposurePath(
  connectionId: string,
  sourceName: string,
  projectRoot?: string
): Promise<string> {
  const uiDir = await fieldExposureUiDir(projectRoot);
  return path.join(uiDir, "drafts", connectionId, `${sourceName}.json`);
}

/** Workbench save → draft only；ServingGeneration 不变（SC-13／S6b）。 */
export async function writeDraftExposure(
  draft: DraftExposureDoc,
  options: { projectRoot?: string } = {}
): Promise<void> {
  const filePath = await draftExposurePath(draft.connectionId, draft.sourceName, options.projectRoot);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(draft, null, 2)}\n`, "utf8");
}

export async function readDraftExposure(
  connectionId: string,
  sourceName: string,
  options: { projectRoot?: string } = {}
): Promise<DraftExposureDoc | null> {
  const filePath = await draftExposurePath(connectionId, sourceName, options.projectRoot);
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as DraftExposureDoc;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** SC-14 fixed copy — 业务暴露裁剪 ≠ 列级安全（工作台／帮助／发布说明三处复用）。 */
export const FIELD_EXPOSURE_NOT_COLUMN_SECURITY_COPY =
  "业务暴露裁剪 ≠ 列级安全：字段暴露控制 Agent 数据面可见与可查范围，不提供列级 ACL／脱敏／按角色分列。";
