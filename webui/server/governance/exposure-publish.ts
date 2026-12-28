// REQ-0199. Validate exactly the ledgers which will be activated. In particular
// an unrelated upload must neither adopt a draft nor make it disappear from P.
import { parse } from "yaml";
import { isExposurePath, resolveContentPaths } from "../paths.js";
import {
  ledgerRelPath, normalizeColumnName as fold, parseLedgerYaml, readExposurePublicationBase, sourceKey
} from "../proxy/field-exposure.js";
import type { PublishGateViolation } from "../publish-gate.js";
import {
  sha256, writePublishBlob, type PublishPendingSnapshot, type PublishAttempt
} from "../publish-workbench-state.js";
import { optionalFile, readDependencies, referencesFor, unavailable } from "./exposure-references.js";
import type { TableScope } from "./pruning-contract.js";

export type ExposureChange = TableScope & { kind: "fieldExposure"; targetPath: string; content: string };
type Candidate = {
  connectionId: string; kind: string; targetPath: string; sourceName?: string; content: string;
};
type Conflict = TableScope & PublishGateViolation;
function problem(scope: TableScope, filePath: string, message: string): Conflict {
  return { ...scope, filePath, checkId: "exposure.unavailable", message };
}

function checkedLedger(file: Candidate): ExposureChange {
  const value = parse(file.content);
  const { connectionId, sourceName, targetPath, content } = file;
  const schema = value?.source?.schema;
  if (!sourceName || typeof schema !== "string" || !schema.trim() ||
      !isExposurePath(targetPath) || targetPath !== ledgerRelPath(connectionId, sourceName) ||
      !Array.isArray(value?.excluded_columns) || value.excluded_columns.some((c: unknown) => typeof c !== "string" || !c.trim()) ||
      parseLedgerYaml(content, { connectionId, schema, sourceName }).state !== "configured") throw unavailable();
  return { connectionId, schema, sourceName, targetPath, content, kind: "fieldExposure" };
}

async function checkLedgers(
  root: string, candidates: ExposureChange[], replacements = new Map<string, string>()
): Promise<Conflict[]> {
  const conflicts: Conflict[] = [];
  const connections = new Map<string, Awaited<ReturnType<typeof readDependencies>>>();
  for (const file of candidates) {
    const { connectionId, schema, sourceName } = file;
    const scope = { connectionId, schema, sourceName };
    const ledger = parseLedgerYaml(file.content, scope);
    if (ledger.mode === "full_expose") continue;
    try {
      const index = connections.get(connectionId) ?? await readDependencies(root, connectionId, replacements);
      connections.set(connectionId, index);
      for (const ref of referencesFor(index, scope)) {
        if (!ledger.excluded.has(ref.column)) continue;
        conflicts.push({
          ...scope, checkId: ["exposure", ref.kind, ref.name, sourceName, ref.column].join("."),
          filePath: ref.filePath,
          message: `${ref.kind} ${ref.name} 引用了未暴露列 ${sourceName}.${ref.column}（${ref.filePath} ${ref.location}）`
        });
      }
    } catch {
      conflicts.push(problem(scope, file.targetPath, "无法核对字段引用，请检查关联资产后重试。"));
    }
  }
  return conflicts;
}

export async function uploadExposureViolations(root: string, files: readonly Candidate[]): Promise<Conflict[]> {
  const inputs = files.filter(f => ["semanticSource", "schemaManifest", "fieldExposure", "caliberBinding"].includes(f.kind));
  if (!inputs.length) return [];
  const changes = inputs.filter(f => f.kind === "fieldExposure");
  const scopes = new Set(inputs.map(f => fold(f.connectionId)));
  const ledgers = new Map<string, ExposureChange>();
  try {
    for (const file of changes) {
      const ledger = checkedLedger(file);
      ledgers.set(sourceKey(ledger.connectionId, ledger.schema, ledger.sourceName), ledger);
    }
    const serving = await readExposurePublicationBase(root);
    for (const [identity, content] of serving.exposureLedgersBySource) {
      const [conn] = identity.split("\0");
      if (!scopes.has(conn) || ledgers.has(identity)) continue;
      const source = parse(content).source;
      const candidate = checkedLedger({
        kind: "fieldExposure", connectionId: source.connectionId, sourceName: source.sourceName,
        targetPath: ledgerRelPath(source.connectionId, source.sourceName), content
      });
      ledgers.set(identity, candidate);
    }
  } catch {
    const file = changes[0] ?? inputs[0];
    return [problem({ connectionId: file.connectionId, schema: "", sourceName: file.sourceName ?? "" },
      file.targetPath, "字段暴露台账无法核对，请检查语义源和字段清单。")];
  }
  return checkLedgers(root, [...ledgers.values()], new Map(inputs.map(f => [f.targetPath, f.content])));
}

export async function prepareExposurePublication(root: string, snapshot: PublishPendingSnapshot) {
  const candidates: ExposureChange[] = [];
  const conflicts: Conflict[] = [];
  const changed = new Set(snapshot.changes.filter(c => c.kind === "field_exposure").map(c => c.logicalPath));
  for (const { logicalPath } of snapshot.changes) {
    if (!changed.has(logicalPath) || snapshot.currentFiles.some(f => f.logicalPath === logicalPath)) continue;
    conflicts.push(problem({ connectionId: logicalPath.split("/")[1], schema: "", sourceName: "" },
      logicalPath, "请通过清空排除集恢复字段暴露，不可直接删除台账。"));
  }
  const { configDir } = await resolveContentPaths(root);
  for (const { kind, logicalPath, digest } of snapshot.currentFiles) {
    if (kind !== "field_exposure") continue;
    const [, connectionId, name] = logicalPath.split("/");
    const sourceName = name.replace(/\.yaml$/, "");
    try {
      const content = await optionalFile(configDir, logicalPath);
      if (content === null || sha256(content) !== digest) throw unavailable();
      candidates.push(checkedLedger({ kind: "fieldExposure", connectionId, sourceName, targetPath: logicalPath, content }));
    } catch {
      conflicts.push(problem({ connectionId, schema: "", sourceName }, logicalPath,
        "字段暴露配置已更改或台账不可用，请刷新待发布内容。"));
    }
  }
  conflicts.push(...await checkLedgers(root, candidates));
  const files = candidates.filter(f => changed.has(f.targetPath));
  try {
    await readExposurePublicationBase(root);
  } catch {
    const target = files[0] ?? candidates[0];
    const { connectionId = "", schema = "", sourceName = "", targetPath = "exposure" } = target ?? {};
    conflicts.push(problem({ connectionId, schema, sourceName },
      targetPath, "生效字段暴露与期望台账不一致，请先恢复完整发布状态。"));
  }
  return {
    files, conflicts,
    async verify() {
      for (const file of files) {
        if (await optionalFile(configDir, file.targetPath) !== file.content) throw unavailable();
      }
    }
  };
}

/**
 * P1-26 ledgers are consumed by Lucy, never by the upstream index. Keep the
 * complete on-disk capture for drift detection, but commit only serving bytes
 * into the baseline AND its matching attempt, including after a restart.
 */
export async function bindActivatedExposure(root: string, attempt: PublishAttempt): Promise<void> {
  const paths = Object.keys(attempt.consumedFiles).filter(isExposurePath);
  if (!paths.length) return;
  const serving = await readExposurePublicationBase(root);
  if (serving.admissionMode !== "OPEN" || serving.expectedSetLoad.state !== "ready" ||
      serving.generationId !== "gen-" + attempt.releaseId) throw unavailable();
  const byPath = new Map<string, string>();
  for (const [identity, content] of serving.exposureLedgersBySource) {
    const [connectionId, , sourceName] = identity.split("\0");
    byPath.set(ledgerRelPath(connectionId, sourceName), content);
  }
  const files = { ...attempt.consumedFiles };
  for (const file of paths) {
    const active = byPath.get(fold(file));
    const digest = active === undefined ? null : sha256(active);
    if (files[file] === digest) continue;
    if (digest && active !== undefined) await writePublishBlob(root, digest, Buffer.from(active));
    files[file] = digest;
  }
  attempt.consumedFiles = files;
  attempt.consumedDigest = sha256(JSON.stringify(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))));
}
