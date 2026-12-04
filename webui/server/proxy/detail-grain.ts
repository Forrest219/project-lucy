import { parseDocument } from "yaml";
import { resolveProjectRoot } from "../project.js";
import {
  comparePublishAuthority,
  expectationFromProof,
  readPublishAuthority,
  readVerifiedCoveredBytes,
  type PublishAuthorityProof
} from "../publish-authority.js";
import {
  committedSourceMap,
  resolveCanonicalSourceKey,
  type QueryFieldExposureView
} from "./acl.js";
import { admitToolsCallEntry, loadServingGeneration } from "./field-exposure.js";

export type DetailGrainOrigin = "governed_overlay" | "catalog_governed" | "manifest_pk";
export type DetailGrainFailure = "no_grain" | "row_identity_unproven" | "definition_invalid"
  | "definition_or_generation_unavailable";
export type DetailGrainResolution =
  | { status: "ok"; columns: string[]; grainOrigin: DetailGrainOrigin }
  | { status: "deny"; detailReason: DetailGrainFailure };

export type DetailGrainView = QueryFieldExposureView & {
  projectRoot: string;
  proof: PublishAuthorityProof;
  executionSource: { connectionId: string; sourceName: string };
};

function exposureKey(view: QueryFieldExposureView): string {
  const snapshot = view.exposureSnapshot;
  return JSON.stringify([
    snapshot.generationId, snapshot.upstreamExecutionGenerationId, snapshot.admissionMode,
    snapshot.semanticDefinitionView, snapshot.indexConsumptionVersion,
    snapshot.expectedSetLoad,
    [...snapshot.exposureLedgersBySource].sort(([a], [b]) => a.localeCompare(b))
  ]);
}

/** The caller holds a semantic-work lease until its real MCP work settles. */
export async function captureDetailGrainView(connectionId: string, sourceName: string): Promise<DetailGrainView | null> {
  try {
    const projectRoot = await resolveProjectRoot();
    const sourceMap = await committedSourceMap();
    const identity = await resolveCanonicalSourceKey(connectionId, sourceName, { sourceMap });
    if (!identity) return null;
    const executionSource = { connectionId: identity.connectionId, sourceName: identity.sourceName };
    const proof = await readPublishAuthority(projectRoot, { executionSource });
    if (proof.state !== "proven") return null;
    const exposureSnapshot = await loadServingGeneration({ projectRoot, forceReload: true });
    if (exposureSnapshot.generationId !== proof.servingGenerationId
      || !admitToolsCallEntry("lucy_query", exposureSnapshot).allow) return null;
    const view = { projectRoot, proof, sourceMap, exposureSnapshot, executionSource };
    return await detailGrainViewIsCurrent(view) ? view : null;
  } catch {
    return null;
  }
}

export async function detailGrainViewIsCurrent(view: DetailGrainView): Promise<boolean> {
  try {
    const current = await readPublishAuthority(view.projectRoot, { executionSource: view.executionSource });
    if (comparePublishAuthority(current, expectationFromProof(view.proof)) !== "match") return false;
    const exposureSnapshot = await loadServingGeneration({ projectRoot: view.projectRoot, forceReload: true });
    return admitToolsCallEntry("lucy_query", exposureSnapshot).allow
      && exposureKey({ sourceMap: view.sourceMap, exposureSnapshot }) === exposureKey(view);
  } catch {
    return false;
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Empty is a valid declaration; any invalid member invalidates the WHOLE key. */
export function normalizeDetailGrain(grain: unknown): string[] | null {
  if (!Array.isArray(grain)) return null;
  if (grain.some((column) => typeof column !== "string" || !column.trim()
    || !/^[\p{L}\p{N}_$]+$/u.test(column.trim()))) return null;
  return [...new Set(grain.map((column: string) => column.trim()))];
}

const unavailable = (): DetailGrainResolution => ({
  status: "deny", detailReason: "definition_or_generation_unavailable"
});
const invalid = (): DetailGrainResolution => ({ status: "deny", detailReason: "definition_invalid" });

/** No disk fallback. Missing overlays are absent from the complete consumed tree. */
async function publishedYaml(view: DetailGrainView, logicalPath: string): Promise<unknown> {
  if (!Object.prototype.hasOwnProperty.call(view.proof.coveredFiles, logicalPath)) return undefined;
  const result = await readVerifiedCoveredBytes(view.projectRoot, view.proof, logicalPath);
  if (result.state === "absent") return undefined;
  if (result.state !== "ok") throw new Error("Published detail input unavailable");
  const document = parseDocument(result.bytes.toString("utf8"));
  if (document.errors.length) return null;
  return document.toJSON();
}

export async function resolvePublishedDetailGrain(
  view: DetailGrainView, connectionId: string, sourceName: string
): Promise<DetailGrainResolution> {
  try {
    const identity = await resolveCanonicalSourceKey(connectionId, sourceName, { sourceMap: view.sourceMap });
    if (!identity) return unavailable();
    const base = `semantic-layer/${identity.connectionId}`;
    const manifest = await publishedYaml(view, `${base}/_schema/${identity.schema}.yaml`);
    if (manifest === undefined) return unavailable();
    if (!record(manifest) || !record(manifest.tables)) return invalid();
    const definition = manifest.tables[identity.sourceName];
    if (!record(definition)) return unavailable();
    if (typeof definition.table !== "string"
      || definition.table.toLowerCase() !== identity.physicalTable.toLowerCase()) return unavailable();
    const overlay = await publishedYaml(view, `${base}/${identity.sourceName}.yaml`);
    if (overlay !== undefined && !record(overlay)) return invalid();

    const columnNames = new Set<string>();
    const primaryKey: string[] = [];
    for (const column of Array.isArray(definition.columns) ? definition.columns : []) {
      const name = typeof column === "string" ? column : record(column) ? column.name : undefined;
      if (typeof name !== "string" || normalizeDetailGrain([name]) === null) return invalid();
      columnNames.add(name.trim());
      if (record(column) && column.pk === true) primaryKey.push(name.trim());
    }
    if (record(overlay) && Array.isArray(overlay.columns)) {
      for (const column of overlay.columns) {
        if (record(column) && typeof column.name === "string" && typeof column.expr === "string") {
          columnNames.add(column.name.trim());
        }
      }
    }
    const governed = (grain: unknown, grainOrigin: DetailGrainOrigin): DetailGrainResolution | null => {
      const columns = normalizeDetailGrain(grain);
      if (columns === null || columns.some((column) => !columnNames.has(column))) return invalid();
      return columns.length ? { status: "ok", columns, grainOrigin } : null;
    };
    let resolution: DetailGrainResolution | null = null;
    if (record(overlay) && Object.prototype.hasOwnProperty.call(overlay, "grain")) {
      resolution = governed(overlay.grain, "governed_overlay");
    }
    if (!resolution && Object.prototype.hasOwnProperty.call(definition, "grain")) {
      resolution = governed(definition.grain, "catalog_governed");
    }
    resolution ??= primaryKey.length
      ? { status: "ok", columns: primaryKey, grainOrigin: "manifest_pk" }
      : { status: "deny", detailReason: columnNames.size ? "row_identity_unproven" : "no_grain" };
    return await detailGrainViewIsCurrent(view) ? resolution : unavailable();
  } catch {
    return unavailable();
  }
}
