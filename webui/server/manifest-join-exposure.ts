import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { parseDocument } from "yaml";
import { assertReadable } from "./fs-safe.js";
import { isDeepStrictEqual } from "node:util";
import { joinColumnPair, overlapsPendingJoin, PENDING_JOINS_KEY } from "./join-inference.js";
import { resolveContentPaths } from "./paths.js";
import { ledgerRelPath, normalizeColumnName, parseLedgerYaml, readServingGenerationSnapshot } from "./proxy/field-exposure.js";
import { checkExposureReferenceContract, type CandidateLedger } from "./proxy/field-exposure-publish.js";
import type { PublishPendingSnapshot } from "./publish-workbench-state.js";
import type { PublishGateViolation } from "./publish-gate.js";

type ChangedFile = {
  kind: string;
  targetPath: string;
  connectionId: string;
  sourceName?: string;
  schema?: string;
  content: string;
};
type Violation = PublishGateViolation & { connectionId: string; schema: string; sourceName: string };
const record = (v: unknown) => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const key = normalizeColumnName;
function parse(text: string) {
  const doc = parseDocument(text);
  if (doc.errors.length) return {};
  return record(doc.toJS({ maxAliasCount: 100 }));
}

function ledger(connectionId: string, sourceName: string, text: string): CandidateLedger {
  const schema = record(parse(text).source).schema;
  return { connectionId, sourceName, schema: typeof schema === "string" ? schema : "", text, expected: true };
}

// The manual workbench and the upload API must check the same candidate state.
// Use the canonical ledger path helper, including after the P1-26 migration.
export async function pendingJoinExposureViolations(
  root: string, snapshot: Pick<PublishPendingSnapshot, "changes">
): Promise<Violation[]> {
  const paths = await resolveContentPaths(root);
  const files: ChangedFile[] = [];
  for (const { logicalPath, kind, changeType } of snapshot.changes) {
    if (changeType === "deleted" || (kind !== "schema_manifest" && kind !== "field_exposure")) continue;
    const sourceName = path.posix.basename(logicalPath, ".yaml");
    const parts = logicalPath.split("/");
    const connectionId = parts[1];
    if (kind === "field_exposure" && logicalPath !== ledgerRelPath(connectionId, sourceName)) continue;
    const content = await readFile(await assertReadable(paths, paths.configDir, logicalPath), "utf8");
    files.push({
      kind: kind === "schema_manifest" ? "manualManifest" : "fieldExposure",
      targetPath: logicalPath, connectionId, content, sourceName, schema: sourceName
    });
  }
  return manifestJoinExposureViolations(root, files);
}

// The upload API may replace an entire schema. It must never introduce an
// author-only draft, lose one, or promote it by copying it to ordinary joins.
async function validateUploadedDrafts(
  root: string, file: ChangedFile, incoming: Record<string, unknown>
): Promise<Violation[]> {
  const { targetPath, connectionId, schema } = file;
  const paths = await resolveContentPaths(root);
  let existing: Record<string, unknown> = {};
  try {
    const text = await readFile(await assertReadable(paths, root, targetPath), "utf8");
    existing = record(parse(text).tables);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const violations: Violation[] = [];
  for (const sourceName of new Set([...Object.keys(existing), ...Object.keys(incoming)])) {
    const previous = record(existing[sourceName])[PENDING_JOINS_KEY];
    const row = record(incoming[sourceName]);
    const next = row[PENDING_JOINS_KEY];
    if (previous === undefined && next === undefined) continue;
    if (!isDeepStrictEqual(previous, next) || overlapsPendingJoin(sourceName, previous, row.joins)) {
      violations.push({
        checkId: "exposure.join.pending", filePath: targetPath, connectionId, schema: schema ?? "", sourceName,
        message: "上传内容会新增、覆盖或提前启用待发布关联，请在发布工作台处理后重试。"
      });
    }
  }
  return violations;
}

export async function manifestJoinExposureViolations(root: string, files: readonly ChangedFile[]): Promise<Violation[]> {
  const changes = files.filter(f => f.kind === "fieldExposure" || f.kind === "schemaManifest" || f.kind === "manualManifest");
  if (!changes.length) return [];
  const paths = await resolveContentPaths(root);
  const violations: Violation[] = [];
  let serving: Awaited<ReturnType<typeof readServingGenerationSnapshot>> | undefined;
  for (const connectionId of new Set(changes.map(f => f.connectionId))) {
    const batch = changes.filter(f => f.connectionId === connectionId);
    const ledgers = new Map<string, CandidateLedger | undefined>();
    const trimmed = new Set<string>();
    const manifests = new Map<string, ChangedFile>();
    for (const file of batch) {
      if (file.kind !== "fieldExposure") manifests.set(file.targetPath, file);
      else if (file.sourceName) {
        const candidate = ledger(connectionId, file.sourceName, file.content);
        ledgers.set(key(file.sourceName), candidate);
        const set = parseLedgerYaml(file.content, candidate);
        if (set.mode === "trimmed" || set.state === "unavailable") trimmed.add(key(file.sourceName));
      }
    }
    // Read reverse references only for the affected connection. A pending replacement
    // shadows its old file so removing an edge and trimming its column together works.
    if (trimmed.size) {
      const dir = path.join(paths.semanticLayer, connectionId, "_schema");
      const entries = await readdir(dir, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT") return [];
        throw e;
      });
      for (const entry of entries) {
        if (!entry.isFile() || entry.name.startsWith(".") || !entry.name.endsWith(".yaml")) continue;
        const targetPath = path.posix.join("semantic-layer", connectionId, "_schema", entry.name);
        if (manifests.has(targetPath)) continue;
        manifests.set(targetPath, {
          kind: "existing", connectionId, targetPath, schema: path.basename(entry.name, ".yaml"),
          content: await readFile(await assertReadable(paths, paths.configDir, targetPath), "utf8")
        });
      }
    }
    async function currentLedger(sourceName: string) {
      const name = key(sourceName);
      if (ledgers.has(name)) return ledgers.get(name);
      const rel = ledgerRelPath(connectionId, sourceName);
      let found: CandidateLedger | undefined;
      try {
        found = ledger(connectionId, sourceName, await readFile(await assertReadable(paths, paths.configDir, rel), "utf8"));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        serving ??= await readServingGenerationSnapshot(root);
        for (const identity of serving.expectedSetLoad.set) {
          const [conn, schema, table] = identity.split("\0");
          if (conn !== key(connectionId) || table !== name) continue;
          found = { connectionId, sourceName, schema, text: serving.exposureLedgersBySource.get(identity) ?? null, expected: true };
          break;
        }
      }
      ledgers.set(name, found);
      return found;
    }
    for (const file of manifests.values()) {
      const tables = record(parse(file.content).tables);
      if (file.kind === "schemaManifest") violations.push(...await validateUploadedDrafts(root, file, tables));
      for (const [sourceName, table] of Object.entries(tables)) {
        const formal = record(table).joins;
        const pending = record(table)[PENDING_JOINS_KEY];
        const joins = [...(Array.isArray(formal) ? formal : []), ...(Array.isArray(pending) ? pending : [])];
        for (const [index, raw] of joins.entries()) {
          const { to, on, source } = record(raw);
          if (typeof to !== "string" || typeof on !== "string" || source === "candidate" || key(to) === key(sourceName)) continue;
          if (file.kind === "existing" && !trimmed.has(key(sourceName)) && !trimmed.has(key(to))) continue;
          const pair = joinColumnPair(on, sourceName, to);
          if (!pair) continue;
          const left = await currentLedger(sourceName);
          const right = await currentLedger(to);
          if (!left && !right) continue;
          const schema = file.schema ?? path.basename(file.targetPath, ".yaml");
          const targetPath = file.targetPath;
          const edge = { name: "join_" + index, on: sourceName + "." + pair[0] + " = " + to + "." + pair[1] };
          const errors = checkExposureReferenceContract({
            ledgers: [left, right].filter((l): l is CandidateLedger => l !== undefined),
            semanticSources: [
              { connectionId, schema, sourceName, targetPath, content: { joins: [edge] } },
              { connectionId, schema: right?.schema ?? schema, sourceName: to, targetPath, content: {} }
            ]
          });
          for (const error of errors) violations.push({ ...error, connectionId, schema, sourceName });
        }
      }
    }
  }
  return violations;
}
