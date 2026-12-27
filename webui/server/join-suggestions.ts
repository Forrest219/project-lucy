import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { z } from "zod";
import { isSqlServerDriver } from "../src/lib/enabled-table-identity.js";
import { auditedWriteFile } from "./admin/config-audit-write.js";
import { assertReadable } from "./fs-safe.js";
import { digest, fold, inferJoinSuggestions, toJoinTable, type AuditEdge, type JoinProfileReader, type JoinScope, type JoinTable } from "./join-inference.js";
import { joinProfileReader, profileVersion, readProfileConfigRevision } from "./governance/profiling-cache.js";
import { readJoinCandidates } from "./joins-sidecar.js";
import { loadContentPaths } from "./paths.js";
import { readConnections } from "./project.js";
import { resolveAuditDbFilePath } from "./proxy/audit.js";
import { fieldExposureUiDir, loadExpectedSetFromDisk, loadExposureSet, readServingGenerationSnapshot } from "./proxy/field-exposure.js";
import { withPublishCoordinator } from "./publish-coordinator.js";
import { auditActorFields, type TrustedActor } from "./security/request-actor.js";
import { assertSafeSegment, readYamlDocument, resolveSchemaManifestPath, valueAsRecord, writeSourcePatch } from "./semantic-layer.js";
import type { JoinSuggestionList } from "../shared/join-suggestions.js";

const ignoredPath = ".ktx-ui/ignored-joins.json";
const hex = z.string().regex(/^[a-f0-9]{64}$/);
const decision = z.object({ id: hex, revision: hex }).strict();
const historySchema = z.object({
  version: z.literal(1),
  ids: z.array(hex),
  retained: z.array(z.object({
    conn: z.string(), schema: z.string(), fromTable: z.string(), targetSchema: z.string(),
    join: z.object({ to: z.string(), on: z.string() }).strict(), confidence: z.literal("candidate")
  }).strict()).default([])
}).strict();

function problem(statusCode: number, code: string, message: string) {
  return Object.assign(new Error(message), { statusCode, code });
}

async function readHistory(root: string): Promise<z.infer<typeof historySchema>> {
  try {
    const file = await assertReadable(await loadContentPaths(), root, ignoredPath);
    return historySchema.parse(JSON.parse(await readFile(file, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, ids: [], retained: [] };
    throw problem(503, "JOIN_HISTORY_UNAVAILABLE", "无法核实已处理的关联，请检查配置后重试。");
  }
}

// At most two read-only workers, including workers that are still terminating.
// Separate the loader startup budget from the 120 ms SQLite + parsing budget.
let activeReaders = 0;
async function readAudit(root: string, connection: string): Promise<AuditEdge[] | undefined> {
  if (activeReaders >= 2) return;
  const worker = new Worker(new URL("./join-audit-worker.mjs", import.meta.url), {
    workerData: { file: resolveAuditDbFilePath(root), connection },
    execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 48 }
  });
  activeReaders++;
  return new Promise(resolve => {
    function finish(edges?: AuditEdge[]) {
      clearTimeout(timer);
      resolve(edges);
      void worker.terminate().catch(() => undefined);
    }
    let timer = setTimeout(finish, 1200);
    worker.once("exit", () => { activeReaders--; clearTimeout(timer); resolve(undefined); });
    worker.once("error", () => finish());
    worker.on("message", ({ ready, edges }) => {
      if (!ready) return finish(edges);
      clearTimeout(timer);
      timer = setTimeout(finish, 120);
    });
  });
}

async function snapshot(root: string, scope: JoinScope, readProfile: JoinProfileReader = joinProfileReader(root)) {
  const { conn, schema, table } = scope;
  assertSafeSegment(table, "table");
  const rel = await resolveSchemaManifestPath(root, conn, schema);
  const canonical = { conn, schema: path.basename(rel, ".yaml"), table };
  const configRevision = await readProfileConfigRevision(root);
  const connection = (await readConnections(root)).find(c => c.id === conn);
  if (!connection) throw problem(404, "JOIN_CONNECTION_UNKNOWN", "连接不存在，请重新选择表。");
  const enableKey = isSqlServerDriver(connection.driver) ? fold : (name: string) => name;
  const enabled = new Set(connection.enabledTables.map(enableKey));
  const serving = await readServingGenerationSnapshot(root);
  const expected = await loadExpectedSetFromDisk(await fieldExposureUiDir(root), serving.generationId);
  if (serving.admissionMode !== "OPEN" || expected.state !== "ready" ||
    serving.expectedSetLoad.state !== "ready" || expected.digest !== serving.expectedSetLoad.digest) {
    throw problem(503, "JOIN_EXPOSURE_UNAVAILABLE", "字段暴露状态待核实，请在发布完成后重试。");
  }
  const paths = await loadContentPaths();
  const manifests = (await readdir(path.join(paths.semanticLayer, conn, "_schema"), { withFileTypes: true }))
    .filter(file => file.isFile() && file.name.endsWith(".yaml") && !file.name.startsWith("."))
    .map(file => file.name).sort();
  const versions: string[] = [];
  const tables: JoinTable[] = [];
  if (new Set(manifests.map(fold)).size !== manifests.length) {
    throw problem(409, "JOIN_SCHEMA_AMBIGUOUS", "存在同名 Schema，请核对表结构。");
  }
  let found = false;
  for (const name of manifests) {
    const schemaName = path.basename(name, ".yaml");
    const { doc, text } = await readYamlDocument(root, path.posix.join("semantic-layer", conn, "_schema", name));
    const entries = valueAsRecord(valueAsRecord(doc.toJS({ maxAliasCount: 100 })).tables);
    versions.push(digest([name, text]));
    for (const [source, raw] of Object.entries(entries)) {
      if (schemaName === canonical.schema && source === table) found = true;
      const logical = schemaName + "." + source;
      const qualified = valueAsRecord(raw).table;
      if (!enabled.has(enableKey(logical)) && !(typeof qualified === "string" && enabled.has(enableKey(qualified)))) continue;
      const exposure = loadExposureSet(conn, schemaName, source, serving);
      if (exposure.state === "unavailable") throw problem(503, "JOIN_EXPOSURE_UNAVAILABLE", "字段暴露状态待核实，请在发布完成后重试。");
      const version = profileVersion(configRevision, serving.generationId, exposure.digest, versions.at(-1), source);
      const model = toJoinTable({ conn, schema: schemaName, table: source }, raw, exposure.excluded, version, readProfile);
      if (model) tables.push(model);
    }
  }
  if (!found) throw problem(404, "JOIN_SOURCE_UNKNOWN", "源表不存在，请返回目录重新选择。");
  const stored = await readJoinCandidates(root);
  const history = await readHistory(root);
  const audit = await readAudit(root, conn).catch(() => undefined);
  if (await readProfileConfigRevision(root) !== configRevision) {
    throw problem(409, "JOIN_REVISION_CONFLICT", "连接配置已变化，请刷新后重试。");
  }
  const suggestions = inferJoinSuggestions(canonical, tables, audit ?? [], [...stored.candidates, ...history.retained], new Set(history.ids));
  const revision = digest([canonical, versions, serving.generationId, connection.enabledTables, suggestions]);
  return { canonical, history, data: { revision, suggestions, auditUnavailable: !audit } };
}

export async function readJoinSuggestions(root: string, scope: JoinScope, readProfile?: JoinProfileReader): Promise<JoinSuggestionList> {
  return (await snapshot(root, scope, readProfile)).data;
}

export async function decideJoinSuggestion(
  root: string, scope: JoinScope, body: unknown, action: "ignore" | "accept" | "keep", actor: TrustedActor, readProfile?: JoinProfileReader
) {
  const input = decision.safeParse(body);
  if (!input.success) throw problem(400, "INVALID_JOIN_DECISION", "请从推荐列表中重新选择关联。");
  const resolve = async () => {
    const { canonical, history, data } = await snapshot(root, scope, readProfile);
    const candidate = data.suggestions.find(s => s.id === input.data.id);
    if (!candidate || data.revision !== input.data.revision) {
      throw problem(409, "JOIN_REVISION_CONFLICT", "推荐关联已变化，请刷新后重新核对。");
    }
    const join = {
      to: candidate.target,
      on: canonical.table + "." + candidate.sourceColumn + " = " + candidate.target + "." + candidate.targetColumn
    };
    return { canonical, history, candidate, join };
  };
  if (action !== "accept") {
    return withPublishCoordinator("semantic_table_save", async () => {
      const { canonical, history, candidate, join } = await resolve();
      if (action === "keep") {
        if (candidate.evidence.includes("stored")) throw problem(409, "JOIN_ALREADY_KEPT", "已保留该候选，请刷新关联。");
        history.retained.push({
          conn: canonical.conn, schema: canonical.schema, fromTable: canonical.table,
          targetSchema: candidate.targetSchema, join, confidence: "candidate"
        });
      } else {
        history.ids.push(candidate.id);
      }
      const source = "join_suggestion_" + action;
      await auditedWriteFile(root, ignoredPath, JSON.stringify(history) + "\n", {
        enabled: true, changeType: source, assetKind: "semantic",
        ...auditActorFields(actor), source, operation: action,
        targetId: [canonical.conn, canonical.schema, canonical.table, candidate.id].join(":")
      }, { requireIntent: true, rollbackOnTerminalFailure: true });
      return action === "keep" ? { kept: true as const } : { ignored: true as const };
    }, { projectRoot: root });
  }
  const preview = await writeSourcePatch(root, scope.conn, scope.schema, scope.table, {}, actor, async () => {
    const { candidate, join } = await resolve();
    if (!candidate.relationship) throw problem(409, "JOIN_CARDINALITY_UNKNOWN", "请先核对两表的唯一键，再手工配置关联。");
    return { ...join, relationship: candidate.relationship, source: "formal" };
  });
  return { saved: true as const, activated: false as const, files: preview.files.map(file => file.filePath) };
}
