/**
 * REQ-0271 · MCP grain disclosure (`detailEligibility`) for authorized source reads.
 *
 * Authority: docs/specs/lucy-20261214-hive-grain-disclosure-spec.md
 *
 * Attaches an optional summary on lucy_read_source success, explain results, and
 * detail-planning denials. Omits when disclosure is unsafe (zero visible columns,
 * hidden identity deps, unresolved source, stale generation, or canDisclose=false).
 * Never writes the summary into governance YAML bodies; never invents displayOrigin
 * from column counts.
 */

import {
  isAlias,
  isScalar,
  parseDocument,
  stringify as stringifyYaml,
  visit,
  type Document
} from "yaml";
import type { GrainDisplayOrigin } from "../hive/grain-display.js";
import {
  buildDetailEligibilitySummary,
  GRAIN_UNPROVEN_HANDOFF_MESSAGE,
  type DetailEligibilitySummary,
  type PlannerGrainOrigin
} from "./detail-eligibility.js";
import {
  captureDetailGrainView,
  detailGrainViewIsCurrent,
  resolvePublishedDetailGrain,
  type DetailGrainFailure,
  type DetailGrainOrigin
} from "./detail-grain.js";

export { GRAIN_UNPROVEN_HANDOFF_MESSAGE };

const DETAIL_ELIGIBILITY_KEY = "detailEligibility" as const;
const YAML_MAX_ALIAS = 32;
const YAML_MAX_NODES = 8_000;
const DANGEROUS_OBJECT_KEYS = new Set(["__proto__", "prototype", "constructor"]);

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

export type GrainDisclosureVisibilityInput = {
  canDisclose: boolean;
  visibleColumnCount: number;
  identityVisible: boolean;
};

export type GrainDisclosureEligibilityResolution = {
  summary: DetailEligibilitySummary | null;
  displayOrigin: GrainDisplayOrigin;
  plannerGrainOrigin?: PlannerGrainOrigin | null;
  plannerDetailReason?: DetailGrainFailure | null;
  plannerGrainColumns?: string[];
  proofCurrent: boolean;
};

type SourceDocView = {
  columns: unknown;
  grain: unknown;
  grainDisplayOrigin?: GrainDisplayOrigin;
  ok?: unknown;
};

type AttachSite = {
  /** Document used for column / grain / recorded-origin inspection. */
  view: SourceDocView;
  /** Object that receives the optional detailEligibility sibling. */
  target: Record<string, unknown>;
  /** When set, rewrite this content entry text after attaching. */
  textCarrier?: {
    entry: Record<string, unknown>;
    format: "json" | "yaml";
    /** Envelope object serialized into text (yaml sibling stays intact). */
    envelope: Record<string, unknown>;
  };
};

function bareColumnName(name: string): string {
  const trimmed = name.trim();
  const dot = trimmed.lastIndexOf(".");
  return dot >= 0 ? trimmed.slice(dot + 1) : trimmed;
}

function objectHasDangerousKeys(obj: Record<string, unknown>): boolean {
  for (const key of Object.keys(obj)) {
    if (DANGEROUS_OBJECT_KEYS.has(key)) return true;
  }
  return false;
}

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
    if (nodes > YAML_MAX_NODES) {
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

function parseBoundedDocument(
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
    const doc = parseDocument(trimmed, { uniqueKeys: true, strict: true });
    if (!yamlDocumentIsSafe(doc)) return { ok: false };
    return {
      ok: true,
      value: doc.toJS({ maxAliasCount: YAML_MAX_ALIAS }),
      format: "yaml"
    };
  } catch {
    return { ok: false };
  }
}

function encodeDocument(value: unknown, format: "json" | "yaml"): string {
  if (format === "json") return JSON.stringify(value);
  return stringifyYaml(value);
}

function isYamlEnvelope(obj: Record<string, unknown>): boolean {
  return typeof obj.yaml === "string";
}

function sourceDocFromYamlEnvelope(
  obj: Record<string, unknown>
): { ok: true; doc: Record<string, unknown> } | { ok: false } {
  const parsed = parseBoundedDocument(obj.yaml as string);
  if (!parsed.ok) return { ok: false };
  if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return { ok: false };
  }
  return { ok: true, doc: parsed.value as Record<string, unknown> };
}

function asSourceDocView(doc: Record<string, unknown>): SourceDocView | null {
  if (!("columns" in doc) && doc.ok === false) {
    return { columns: undefined, grain: undefined, ok: false };
  }
  if (!("columns" in doc) && typeof doc.ok !== "boolean" && !isYamlEnvelope(doc)) {
    return null;
  }
  const origin = recordedDisplayOriginFromValue(doc.grainDisplayOrigin);
  return {
    columns: doc.columns,
    grain: doc.grain,
    grainDisplayOrigin: origin,
    ok: doc.ok
  };
}

function recordedDisplayOriginFromValue(origin: unknown): GrainDisplayOrigin | undefined {
  if (
    origin === "governed_overlay" ||
    origin === "catalog_governed" ||
    origin === "manifest_pk" ||
    origin === "inferred_all_columns" ||
    origin === "none" ||
    origin === "unknown"
  ) {
    return origin;
  }
  return undefined;
}

function collectAttachSites(
  root: Record<string, unknown>
): { ok: true; sites: AttachSite[] } | { ok: false } {
  const sites: AttachSite[] = [];

  const considerObject = (
    obj: Record<string, unknown>,
    textCarrier?: AttachSite["textCarrier"]
  ): true | false | "deny" => {
    if (isYamlEnvelope(obj)) {
      const parsed = sourceDocFromYamlEnvelope(obj);
      if (!parsed.ok) return "deny";
      const view = asSourceDocView(parsed.doc);
      if (!view) return "deny";
      sites.push({ view, target: obj, textCarrier });
      return true;
    }
    if ("columns" in obj || typeof obj.ok === "boolean") {
      const view = asSourceDocView(obj);
      if (!view) return "deny";
      sites.push({ view, target: obj, textCarrier });
      return true;
    }
    return false;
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
        if (entry.type !== "text" || typeof entry.text !== "string") return { ok: false };
        const parsed = parseBoundedDocument(entry.text);
        if (!parsed.ok) return { ok: false };
        if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
          return { ok: false };
        }
        const valueObj = parsed.value as Record<string, unknown>;
        const textCarrier: AttachSite["textCarrier"] = {
          entry,
          format: parsed.format,
          envelope: valueObj
        };
        const hit = considerObject(valueObj, textCarrier);
        if (hit === "deny" || hit === false) return { ok: false };
      }
    }

    if (resultHit === false && sites.length === 0) return { ok: false };
  }

  if (sites.length === 0) return { ok: false };
  return { ok: true, sites };
}

function columnRecordName(col: Record<string, unknown>): string | null {
  if (typeof col.name === "string") return col.name;
  if (typeof col.column === "string") return col.column;
  if (typeof col.field === "string") return col.field;
  return null;
}

/** Count visible columns from a lucy_read_source-shaped payload or source doc. */
export function countVisibleColumnsFromPayload(payload: unknown): number {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return 0;
  const obj = payload as Record<string, unknown>;
  if (isYamlEnvelope(obj)) {
    const parsed = sourceDocFromYamlEnvelope(obj);
    if (!parsed.ok) return 0;
    return countColumnsInventory(parsed.doc.columns);
  }
  return countColumnsInventory(obj.columns);
}

function countColumnsInventory(columns: unknown): number {
  if (Array.isArray(columns)) return columns.length;
  if (columns && typeof columns === "object") {
    const record = columns as Record<string, unknown>;
    if (objectHasDangerousKeys(record)) return 0;
    return Object.keys(record).filter((k) => !DANGEROUS_OBJECT_KEYS.has(k)).length;
  }
  return 0;
}

/** Collect bare column names from columns array or map. */
export function visibleColumnNameSet(payload: unknown): Set<string> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return new Set();
  const obj = payload as Record<string, unknown>;
  if (isYamlEnvelope(obj)) {
    const parsed = sourceDocFromYamlEnvelope(obj);
    if (!parsed.ok) return new Set();
    return columnNameSetFromInventory(parsed.doc.columns);
  }
  return columnNameSetFromInventory(obj.columns);
}

function columnNameSetFromInventory(columns: unknown): Set<string> {
  const names = new Set<string>();
  if (Array.isArray(columns)) {
    for (const col of columns) {
      if (typeof col === "string" && col.trim()) {
        names.add(bareColumnName(col).toLowerCase());
        continue;
      }
      if (col && typeof col === "object" && !Array.isArray(col)) {
        const name = columnRecordName(col as Record<string, unknown>);
        if (name && name.trim()) names.add(bareColumnName(name).toLowerCase());
      }
    }
    return names;
  }
  if (columns && typeof columns === "object") {
    const record = columns as Record<string, unknown>;
    if (objectHasDangerousKeys(record)) return names;
    for (const key of Object.keys(record)) {
      if (!key.trim() || DANGEROUS_OBJECT_KEYS.has(key)) continue;
      names.add(bareColumnName(key).toLowerCase());
    }
  }
  return names;
}

/**
 * Identity refs remain visible when every grain column appears in the visible set.
 * Empty identity list (unproven / no declared grain) does not force omission.
 */
export function areIdentityColumnsVisible(
  identityColumns: readonly string[] | undefined,
  visibleNames: ReadonlySet<string>
): boolean {
  if (!identityColumns || identityColumns.length === 0) return true;
  for (const col of identityColumns) {
    if (!visibleNames.has(bareColumnName(col).toLowerCase())) return false;
  }
  return true;
}

export function recordedDisplayOriginFromPayload(payload: unknown): GrainDisplayOrigin | undefined {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const obj = payload as Record<string, unknown>;
  if (isYamlEnvelope(obj)) {
    const parsed = sourceDocFromYamlEnvelope(obj);
    if (!parsed.ok) return undefined;
    return recordedDisplayOriginFromValue(parsed.doc.grainDisplayOrigin);
  }
  return recordedDisplayOriginFromValue(obj.grainDisplayOrigin);
}

export function extractGrainColumnsFromPayload(payload: Record<string, unknown>): string[] {
  let grain: unknown = payload.grain;
  if (isYamlEnvelope(payload)) {
    const parsed = sourceDocFromYamlEnvelope(payload);
    if (!parsed.ok) return [];
    grain = parsed.doc.grain;
  }
  if (!Array.isArray(grain)) return [];
  const out: string[] = [];
  for (const entry of grain) {
    if (typeof entry === "string" && entry.trim()) out.push(entry.trim());
  }
  return out;
}

function mapPlannerOrigin(origin: DetailGrainOrigin | undefined): PlannerGrainOrigin | null {
  if (origin === "governed_overlay" || origin === "catalog_governed" || origin === "manifest_pk") {
    return origin;
  }
  return null;
}

/**
 * displayOrigin comes only from recorded projection or a verified planner origin
 * for a registered source. Never infer inferred_all_columns from deny reasons or
 * column-count equality.
 */
function displayOriginFromResolution(input: {
  recorded?: GrainDisplayOrigin;
  plannerOrigin?: DetailGrainOrigin | null;
}): GrainDisplayOrigin {
  if (input.recorded) return input.recorded;
  if (
    input.plannerOrigin === "governed_overlay" ||
    input.plannerOrigin === "catalog_governed" ||
    input.plannerOrigin === "manifest_pk"
  ) {
    return input.plannerOrigin;
  }
  return "unknown";
}

/**
 * Same-generation eligibility: capture view once, resolve planner grain, combine
 * with recorded display origin when the Hive path already projected it.
 */
export async function resolveDetailEligibilityForSource(input: {
  connectionId: string;
  sourceName: string;
  visibility: GrainDisclosureVisibilityInput;
  recordedDisplayOrigin?: GrainDisplayOrigin;
  planner?: {
    grainOrigin?: DetailGrainOrigin | null;
    detailReason?: DetailGrainFailure | null;
    grainColumns?: readonly string[];
    proofCurrent: boolean;
  };
}): Promise<GrainDisclosureEligibilityResolution> {
  const visibility = input.visibility;
  if (!visibility.canDisclose || visibility.visibleColumnCount <= 0 || !visibility.identityVisible) {
    return {
      summary: null,
      displayOrigin: input.recordedDisplayOrigin ?? "unknown",
      proofCurrent: input.planner?.proofCurrent ?? false
    };
  }

  let proofCurrent = input.planner?.proofCurrent ?? false;
  let plannerGrainOrigin: PlannerGrainOrigin | null = mapPlannerOrigin(input.planner?.grainOrigin ?? undefined);
  let plannerDetailReason: DetailGrainFailure | null = input.planner?.detailReason ?? null;
  let plannerGrainColumns = input.planner?.grainColumns ? [...input.planner.grainColumns] : [];

  if (!input.planner) {
    const captured = await captureDetailGrainView(input.connectionId, input.sourceName);
    if (!captured.ok) {
      // Unresolved / unknown source: do not disclose eligibility.
      if (captured.reason === "unavailable" && captured.stage === "source_unresolved") {
        return {
          summary: null,
          displayOrigin: input.recordedDisplayOrigin ?? "unknown",
          proofCurrent: false
        };
      }
      proofCurrent = false;
      const displayOrigin = input.recordedDisplayOrigin ?? "unknown";
      return {
        summary: buildDetailEligibilitySummary({
          canDisclose: visibility.canDisclose,
          visibleColumnCount: visibility.visibleColumnCount,
          proofCurrent: false,
          displayOrigin,
          identityVisible: visibility.identityVisible
        }),
        displayOrigin,
        proofCurrent: false
      };
    }

    const grain = await resolvePublishedDetailGrain(
      captured.view,
      input.connectionId,
      input.sourceName
    );

    // Mid-generation / revoke after trim+await: never attach a summary from a
    // stale view (would disclose old identity / hidden deps).
    const current = await detailGrainViewIsCurrent(captured.view);
    if (current !== "current") {
      return {
        summary: null,
        displayOrigin: input.recordedDisplayOrigin ?? "unknown",
        proofCurrent: false
      };
    }

    proofCurrent = true;
    if (grain.status === "ok") {
      plannerGrainOrigin = mapPlannerOrigin(grain.grainOrigin);
      plannerGrainColumns = grain.columns;
      plannerDetailReason = null;
    } else {
      plannerDetailReason = grain.detailReason;
      plannerGrainOrigin = null;
      plannerGrainColumns = [];
    }
  }

  const displayOrigin = displayOriginFromResolution({
    recorded: input.recordedDisplayOrigin,
    plannerOrigin: plannerGrainOrigin
  });

  const summary = buildDetailEligibilitySummary({
    canDisclose: visibility.canDisclose,
    visibleColumnCount: visibility.visibleColumnCount,
    proofCurrent,
    displayOrigin,
    identityVisible: visibility.identityVisible,
    plannerGrainOrigin,
    plannerDetailReason
  });

  return {
    summary,
    displayOrigin,
    plannerGrainOrigin,
    plannerDetailReason,
    plannerGrainColumns,
    proofCurrent
  };
}

/** Attach or omit `detailEligibility` on a plain object payload. */
export function attachDetailEligibility(
  payload: Record<string, unknown>,
  summary: DetailEligibilitySummary | null
): Record<string, unknown> {
  if (!summary) {
    if (!Object.prototype.hasOwnProperty.call(payload, DETAIL_ELIGIBILITY_KEY)) return payload;
    const next = { ...payload };
    delete next[DETAIL_ELIGIBILITY_KEY];
    return next;
  }
  return { ...payload, [DETAIL_ELIGIBILITY_KEY]: summary };
}

function applySummaryToSites(
  sites: AttachSite[],
  summary: DetailEligibilitySummary | null
): void {
  for (const site of sites) {
    if (!summary) {
      delete site.target[DETAIL_ELIGIBILITY_KEY];
    } else {
      site.target[DETAIL_ELIGIBILITY_KEY] = summary;
    }
    if (site.textCarrier) {
      // Re-encode the same envelope object (yaml string unchanged; summary sibling only).
      site.textCarrier.entry.text = encodeDocument(
        site.textCarrier.envelope,
        site.textCarrier.format
      );
      site.textCarrier.entry.type = "text";
    }
  }
}

function primaryViewFromSites(sites: AttachSite[]): SourceDocView {
  return sites[0]!.view;
}

/**
 * Hive / KTX lucy_read_source success path after exposure trim.
 * Supports bare columns objects, column maps, `{sourceName,yaml}` envelopes,
 * JSON-RPC `content[].text` (JSON or YAML), and `structuredContent` copies.
 * Summary is a sibling of yaml — never written into the YAML definition body.
 */
export async function attachDetailEligibilityToReadSourcePayload(input: {
  /** Only from the rechecked discovery lease. Never inferred from wire columns. */
  fullInventory?: boolean;
  payload: Record<string, unknown>;
  connectionId?: string;
  sourceName?: string;
  identityVisible?: boolean;
  canDisclose?: boolean;
}): Promise<Record<string, unknown>> {
  const collected = collectAttachSites(input.payload);
  if (!collected.ok) return input.payload;

  const sites = collected.sites;
  const view = primaryViewFromSites(sites);
  if (view.ok === false) return input.payload;

  const connectionId = input.connectionId?.trim() ?? "";
  const sourceName = input.sourceName?.trim() ?? "";
  if (!connectionId || !sourceName) return input.payload;

  const visibleColumnCount = countColumnsInventory(view.columns);
  if (visibleColumnCount <= 0 || input.canDisclose === false) {
    applySummaryToSites(sites, null);
    return input.payload;
  }

  const recorded = view.grainDisplayOrigin;
  const payloadGrain = Array.isArray(view.grain)
    ? view.grain.filter((x): x is string => typeof x === "string" && Boolean(x.trim()))
    : [];
  const visibleNames = columnNameSetFromInventory(view.columns);

  const resolved = await resolveDetailEligibilityForSource({
    connectionId,
    sourceName,
    recordedDisplayOrigin: recorded,
    visibility: {
      canDisclose: true,
      visibleColumnCount,
      identityVisible: true
    }
  });

  // Re-check identity against the trimmed carrier after await (hidden deps / revoke).
  const identityColumns =
    resolved.plannerGrainColumns && resolved.plannerGrainColumns.length > 0
      ? resolved.plannerGrainColumns
      : payloadGrain;
  // A nonexistent key on a proven, untrimmed source is invalid, not a hidden
  // column. The summary carries only the diagnosis and never any key names.
  const invalidFullSource = input.fullInventory === true && resolved.summary?.identity === "invalid";
  const identityVisible = input.identityVisible
    ?? (invalidFullSource || areIdentityColumnsVisible(identityColumns, visibleNames));

  if (!identityVisible) {
    applySummaryToSites(sites, null);
    return input.payload;
  }

  // null means intentional omit (unknown source, stale generation, unsafe disclosure).
  applySummaryToSites(sites, resolved.summary);
  return input.payload;
}

/**
 * lucy_explain_query local result — reuse detailPlanning when present.
 * Explain never executes the query.
 */
export async function attachDetailEligibilityToExplainResult(input: {
  result: Record<string, unknown>;
  connectionId?: string;
  sourceName?: string;
  detailPlanning?: Record<string, unknown>;
  canDisclose?: boolean;
  visibleColumnCount?: number;
  identityVisible?: boolean;
  recordedDisplayOrigin?: GrainDisplayOrigin;
}): Promise<Record<string, unknown>> {
  if (input.canDisclose === false) {
    return attachDetailEligibility(input.result, null);
  }
  const connectionId = input.connectionId?.trim() ?? "";
  const sourceName = input.sourceName?.trim() ?? "";
  if (!connectionId || !sourceName) return input.result;

  const planning = input.detailPlanning ??
    (input.result.detailPlanning && typeof input.result.detailPlanning === "object"
      ? (input.result.detailPlanning as Record<string, unknown>)
      : undefined);

  const plannerGrainOrigin =
    typeof planning?.grainOrigin === "string"
      ? mapPlannerOrigin(planning.grainOrigin as DetailGrainOrigin)
      : null;
  const plannerDetailReason =
    planning && planning.available === false && typeof planning.detail_reason === "string"
      ? (planning.detail_reason as DetailGrainFailure)
      : planning && planning.available === false && typeof planning.denyReason === "string"
        ? mapExplainDenyToDetailReason(String(planning.denyReason))
        : null;

  const grainFields = Array.isArray(planning?.grainFields)
    ? planning!.grainFields.filter((x): x is string => typeof x === "string")
    : [];

  const visibleColumnCount =
    typeof input.visibleColumnCount === "number"
      ? input.visibleColumnCount
      : grainFields.length > 0
        ? grainFields.length
        : 0;
  if (visibleColumnCount <= 0) {
    return attachDetailEligibility(input.result, null);
  }

  const resolved = await resolveDetailEligibilityForSource({
    connectionId,
    sourceName,
    recordedDisplayOrigin: input.recordedDisplayOrigin,
    visibility: {
      canDisclose: true,
      visibleColumnCount,
      identityVisible: input.identityVisible !== false
    },
    planner: {
      grainOrigin: plannerGrainOrigin,
      detailReason: plannerDetailReason,
      grainColumns: grainFields,
      proofCurrent: plannerDetailReason !== "definition_or_generation_unavailable"
        && plannerDetailReason !== "detail_grain_internal_error"
    }
  });

  return attachDetailEligibility(input.result, resolved.summary);
}

function mapExplainDenyToDetailReason(denyReason: string): DetailGrainFailure | null {
  if (denyReason.includes("definition_invalid")) return "definition_invalid";
  if (denyReason.includes("row_identity_unproven") || denyReason.includes("detail_true_rows")) {
    return "row_identity_unproven";
  }
  if (denyReason.includes("no_grain")) return "no_grain";
  if (denyReason.includes("internal_error")) return "detail_grain_internal_error";
  if (denyReason.includes("field_exposure") || denyReason.includes("unavailable")) {
    return "definition_or_generation_unavailable";
  }
  return null;
}

/**
 * Detail-planning denial data. Adds summary + Chinese handoff when identity is
 * unproven; does not alter deny reason codes or execute queries.
 */
export async function attachDetailEligibilityToDetailDenial(input: {
  data: Record<string, unknown>;
  connectionId?: string;
  sourceName?: string;
  detailReason?: string;
  canDisclose?: boolean;
  recordedDisplayOrigin?: GrainDisplayOrigin;
}): Promise<Record<string, unknown>> {
  if (input.canDisclose === false) {
    return attachDetailEligibility(input.data, null);
  }
  const connectionId = input.connectionId?.trim() ?? "";
  const sourceName = input.sourceName?.trim() ?? "";
  const detailReasonRaw =
    input.detailReason ??
    (typeof input.data.detail_reason === "string" ? input.data.detail_reason : null);

  if (!connectionId || !sourceName || !detailReasonRaw) {
    return input.data;
  }

  // Hidden grain / exposure: omit summary (visibility protection).
  if (detailReasonRaw === "grain_not_exposed") {
    return attachDetailEligibility(input.data, null);
  }

  if (
    detailReasonRaw === "detail_grain_internal_error" ||
    detailReasonRaw === "definition_or_generation_unavailable"
  ) {
    const summary = buildDetailEligibilitySummary({
      canDisclose: true,
      visibleColumnCount: 1,
      proofCurrent: false,
      displayOrigin: input.recordedDisplayOrigin ?? "unknown",
      identityVisible: true
    });
    return attachDetailEligibility(input.data, summary);
  }

  const detailReason = detailReasonRaw as DetailGrainFailure;
  const resolved = await resolveDetailEligibilityForSource({
    connectionId,
    sourceName,
    recordedDisplayOrigin: input.recordedDisplayOrigin,
    visibility: {
      canDisclose: true,
      visibleColumnCount: 1,
      identityVisible: true
    },
    planner: {
      detailReason,
      grainOrigin: null,
      proofCurrent: true
    }
  });

  let next = attachDetailEligibility(input.data, resolved.summary);
  if (resolved.summary?.identity === "unproven") {
    const nextStep = next.next_step;
    if (nextStep && typeof nextStep === "object" && !Array.isArray(nextStep)) {
      next = {
        ...next,
        next_step: {
          ...(nextStep as Record<string, unknown>),
          message: GRAIN_UNPROVEN_HANDOFF_MESSAGE
        }
      };
    } else {
      next = {
        ...next,
        handoff: GRAIN_UNPROVEN_HANDOFF_MESSAGE
      };
    }
  }
  return next;
}

/**
 * Sync helper for tests / G1·G2: given display origin + planner outcome from the
 * same generation, build the required summary shape.
 */
export function buildSameGenerationEligibility(input: {
  displayOrigin: GrainDisplayOrigin;
  plannerGrainOrigin?: PlannerGrainOrigin | null;
  plannerDetailReason?: string | null;
  visibleColumnCount: number;
  proofCurrent?: boolean;
  identityVisible?: boolean;
}): DetailEligibilitySummary | null {
  return buildDetailEligibilitySummary({
    canDisclose: true,
    visibleColumnCount: input.visibleColumnCount,
    proofCurrent: input.proofCurrent !== false,
    displayOrigin: input.displayOrigin,
    identityVisible: input.identityVisible !== false,
    plannerGrainOrigin: input.plannerGrainOrigin,
    plannerDetailReason: input.plannerDetailReason
  });
}
