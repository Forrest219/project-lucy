import { randomUUID } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { isAlias, isMap, isScalar, isSeq, parseDocument, visit } from "yaml";
import { z } from "zod";
import { registerDisplayTouchedPath, withDisplayWriteBarrier } from "./display-generation.js";
import { fold, joinColumnPair, PENDING_JOINS_KEY, toJoinTable, type JoinScope, type JoinTable } from "./join-inference.js";
import { resolveContentPaths } from "./paths.js";
import { readServingGenerationSnapshot } from "./proxy/field-exposure.js";
import { isInsidePublishCoordinator } from "./publish-coordinator.js";
import { sha256, type PublishPendingSnapshot } from "./publish-workbench-state.js";
import {
  atomicReplaceTarget, completeRecoveryJournal, createRecoveryJournal, latchSemanticRecoveryAdmission,
  markRecoveryEntryApplied, markRecoveryJournalBlocked, markRecoveryJournalFilesSaved,
  restoreRecoveryJournal, syncRuntimeMirrorTargets
} from "./semantic-recovery-journal.js";
import { assertCallerHoldsPublishWindow, readOrCreateSemanticInstanceId } from "./semantic-release-snapshots.js";

const identifier = /^[a-zA-Z_][a-zA-Z_0-9]*$/;
const manifestPath = /^semantic-layer\/([^./\\\0][^/\\\0]*)\/_schema\/([^./\\\0][^/\\\0]*)\.ya?ml$/i;
const pendingEdge = z.object({
  to: z.string().regex(identifier),
  on: z.string().min(1).max(1024),
  relationship: z.enum(["one_to_one", "one_to_many", "many_to_one"]),
  source: z.literal("formal")
}).strict();

type Reference = JoinScope & { to: string; pair: [string, string] };
type Candidate = { targetPath: string; originalDigest: string; newContent: string };
type Context = { actor: string; operationId: string; releaseId?: string };

function invalid(message = "待发布关联格式异常，请核对表结构后重新发布。") {
  return Object.assign(new Error(message), { code: "INVALID_PENDING_JOIN", statusCode: 409 });
}

function changed() {
  return Object.assign(new Error("待发布表结构已变化，请重新核对后再提交。"), {
    code: "PUBLISH_CONTENT_VERSION_CHANGED", statusCode: 409
  });
}

// Retain existing YAML nodes, including comments, unknown keys and quoted identifiers.
function convert(text: string, conn: string, schema: string, targets: JoinScope[], references: Reference[]): string | undefined {
  if (!text.includes(PENDING_JOINS_KEY) && !text.includes("\\")) return;
  const doc = parseDocument(text);
  if (doc.errors.length) throw invalid();
  const tables = doc.get("tables", true);
  if (!isMap(tables)) return;
  let converted = false;
  for (const { key, value } of tables.items) {
    if (!isMap(value) || !value.has(PENDING_JOINS_KEY)) continue;
    if (!converted) {
      visit(doc, (_, node) => {
        if (isAlias(node) || (node && typeof node === "object" && "anchor" in node && node.anchor)) throw invalid();
      });
    }
    const table = isScalar(key) ? key.value : undefined;
    const pending = value.get(PENDING_JOINS_KEY, true);
    const joins = value.get("joins", true);
    if (typeof table !== "string" || !identifier.test(table) || !isSeq(pending) || !pending.items.length ||
        (joins !== undefined && !isSeq(joins))) throw invalid();
    const seen = new Set<string>();
    const identity = (to: string, pair: [string, string]) => JSON.stringify([fold(to), ...pair]);
    if (isSeq(joins)) {
      for (const existing of joins.items) {
        if (!isMap(existing)) throw invalid();
        const to = existing.get("to");
        const on = existing.get("on");
        if (typeof to !== "string" || typeof on !== "string") throw invalid();
        const pair = joinColumnPair(on, table, to);
        if (pair) seen.add(identity(to, pair));
      }
    }
    for (const raw of pending.items) {
      if (!isMap(raw)) throw invalid();
      const parsed = pendingEdge.safeParse(raw.toJSON());
      if (!parsed.success || fold(parsed.data.to) === fold(table)) throw invalid();
      const { to, on } = parsed.data;
      const pair = joinColumnPair(on, table, to);
      if (!pair || seen.has(identity(to, pair))) throw invalid();
      seen.add(identity(to, pair));
      references.push({ conn, schema, table, to, pair });
    }
    if (isSeq(joins)) joins.items.push(...pending.items);
    else value.set("joins", pending);
    value.delete(PENDING_JOINS_KEY);
    targets.push({ conn, schema, table });
    converted = true;
  }
  return converted ? doc.toString({ lineWidth: 0 }) : undefined;
}

// Journal recovery resolves these paths lexically. Reject links on either surface
// before registering a target so recovery cannot follow an author-provided alias.
async function fileDigest(base: string, rel: string, expected?: string) {
  let current = base;
  for (const part of rel.split("/")) {
    current = path.join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink()) throw invalid("待发布表结构路径包含符号链接。");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        if (expected === undefined) return;
        throw changed();
      }
      throw error;
    }
  }
  const bytes = await readFile(current);
  const digest = sha256(bytes);
  if (expected !== undefined && digest !== expected) throw changed();
  return { digest, bytes };
}

// An accepted suggestion can outlive the table or either column. Resolve the
// unqualified target across the same connection, including unchanged schemas.
async function checkReferences(configDir: string, references: Reference[], files: PublishPendingSnapshot["currentFiles"]) {
  const key = (conn: string, table: string) => JSON.stringify([conn, fold(table)]);
  const required = new Set(references.flatMap(r => [key(r.conn, r.table), key(r.conn, r.to)]));
  const connections = new Set(references.map(r => r.conn));
  const tables = new Map<string, JoinTable | undefined>();
  const dependencies = new Map<string, string>();
  for (const { kind, logicalPath, digest } of files) {
    if (kind !== "schema_manifest") continue;
    const match = manifestPath.exec(logicalPath);
    if (!match || !connections.has(match[1])) continue;
    const [, conn, schema] = match;
    const file = await fileDigest(configDir, logicalPath, digest);
    if (!file) throw changed();
    dependencies.set(logicalPath, digest);
    const doc = parseDocument(file.bytes.toString("utf8"));
    if (doc.errors.length) throw invalid();
    const entries = doc.get("tables", true);
    if (!isMap(entries)) continue;
    for (const { key: name, value } of entries.items) {
      if (!isScalar(name) || typeof name.value !== "string") continue;
      const table = name.value;
      const id = key(conn, table);
      if (!required.has(id)) continue;
      if (!isMap(value) || tables.has(id)) throw invalid("待发布关联引用的表不明确，请核对表结构。");
      tables.set(id, toJoinTable({ conn, schema, table }, value.toJSON(), new Set(), digest));
    }
  }
  for (const { conn, schema, table, to, pair } of references) {
    const source = tables.get(key(conn, table));
    const target = tables.get(key(conn, to));
    const left = source?.columns.get(pair[0]);
    const right = target?.columns.get(pair[1]);
    if (source?.schema !== schema || target?.table !== to || !left || !right || left.type !== right.type) {
      throw invalid("待发布关联引用的表或字段已变化，请重新核对后再提交。");
    }
  }
  return dependencies;
}

/** Read-only planning. The caller owns the manual publish window and index barrier. */
export async function preparePendingJoins(
  projectRoot: string,
  snapshot: Pick<PublishPendingSnapshot, "changes" | "currentFiles" | "complete">,
  context?: Context
) {
  const { configDir } = await resolveContentPaths(projectRoot);
  const candidates: Candidate[] = [];
  const targets: JoinScope[] = [];
  const references: Reference[] = [];
  for (const { logicalPath, currentDigest, kind, changeType } of snapshot.changes) {
    if (kind !== "schema_manifest" || changeType === "deleted") continue;
    const match = manifestPath.exec(logicalPath);
    if (!match || !currentDigest) throw invalid();
    const original = await fileDigest(configDir, logicalPath, currentDigest);
    if (!original) throw changed();
    const newContent = convert(original.bytes.toString("utf8"), match[1], match[2], targets, references);
    if (newContent !== undefined) candidates.push({ targetPath: logicalPath, originalDigest: currentDigest, newContent });
  }
  if (!candidates.length) return;
  if (!snapshot.complete) throw changed();
  const dependencies = await checkReferences(configDir, references, snapshot.currentFiles);
  const originalMirrors = new Map<string, string | undefined>();

  const operationId = context?.operationId ?? "att_manual_" + randomUUID();
  let journalId: string | undefined;
  let state: "prepared" | "writing" | "saved" | "committed" | "rolled_back" | "blocked" = "prepared";
  async function checkWindow() {
    if (!isInsidePublishCoordinator(projectRoot) ||
        (await assertCallerHoldsPublishWindow(projectRoot)).kind !== "manual_reindex" ||
        (await resolveContentPaths(projectRoot)).configDir !== configDir) throw changed();
  }
  async function failClosed(): Promise<never> {
    state = "blocked";
    const message = "待发布关联的恢复证据不完整，请核对恢复日志和执行代次。";
    if (journalId) await markRecoveryJournalBlocked(projectRoot, journalId, message).catch(() => undefined);
    latchSemanticRecoveryAdmission();
    throw Object.assign(new Error(message), { code: "semantic_recovery_required", statusCode: 409 });
  }
  const scopes = ["D", "P"] as const;
  const registerTargets = () => {
    for (const file of candidates) registerDisplayTouchedPath(path.join(configDir, file.targetPath), scopes);
  };
  async function verifyFiles(promoted: boolean) {
    for (const file of candidates) {
      const digest = promoted ? sha256(file.newContent) : file.originalDigest;
      await fileDigest(configDir, file.targetPath, digest);
      await fileDigest(projectRoot, file.targetPath, digest);
    }
  }

  return {
    targets,
    async promote() {
      if (state !== "prepared") throw changed();
      await checkWindow();
      const serving = await readServingGenerationSnapshot(projectRoot);
      if (serving.admissionMode !== "DRAINING" || serving.expectedSetLoad.state !== "ready") throw changed();
      for (const [rel, digest] of dependencies) await fileDigest(configDir, rel, digest);
      for (const file of candidates) {
        originalMirrors.set(file.targetPath, (await fileDigest(projectRoot, file.targetPath))?.digest);
      }
      state = "writing";
      const journal = await createRecoveryJournal(projectRoot, {
        operationId, releaseId: context?.releaseId ?? operationId,
        actor: context?.actor ?? "system:pending-joins",
        instanceId: await readOrCreateSemanticInstanceId(projectRoot),
        targets: candidates
      });
      journalId = journal.journalId;
      await withDisplayWriteBarrier(scopes, async () => {
        registerTargets();
        for (const { order, originalDigest } of journal.entries) {
          const file = candidates[order];
          if (originalDigest !== file.originalDigest) throw changed();
          await fileDigest(configDir, file.targetPath, originalDigest);
          await atomicReplaceTarget(projectRoot, file.targetPath, file.newContent);
          if (!await markRecoveryEntryApplied(projectRoot, journal.journalId, order)) throw changed();
        }
        await syncRuntimeMirrorTargets(projectRoot, candidates.map(f => f.targetPath));
        await verifyFiles(true);
        if (!await markRecoveryJournalFilesSaved(projectRoot, journal.journalId)) throw changed();
      });
      state = "saved";
    },
    // Only on a known pre-index or indexing failure, before dropping STOP.
    async rollback() {
      if (state === "committed" || state === "rolled_back") return;
      if (state === "blocked") throw changed();
      if (!journalId) { state = "rolled_back"; return; }
      const id = journalId;
      try {
        await checkWindow();
        await withDisplayWriteBarrier(scopes, async () => {
          registerTargets();
          // Generic recovery resynchronises the runtime mirror even after a
          // content conflict. Do not let it replace a third party's edit.
          for (const { targetPath, newContent, originalDigest } of candidates) {
            const next = sha256(newContent);
            const author = (await fileDigest(configDir, targetPath))?.digest;
            const mirror = (await fileDigest(projectRoot, targetPath))?.digest;
            if (author !== originalDigest && author !== next) throw changed();
            if (mirror !== originalMirrors.get(targetPath) && mirror !== next) throw changed();
          }
          const restored = await restoreRecoveryJournal(projectRoot, id);
          if (!restored || restored.recoveryRequired) throw changed();
          await verifyFiles(false);
        });
        state = "rolled_back";
      } catch {
        return failClosed();
      }
    },
    // A missing terminal journal after activation must never trigger a blind rollback.
    async commit() {
      if (state === "committed") return;
      if (state !== "saved" || !journalId) throw changed();
      try {
        await checkWindow();
        await verifyFiles(true);
        if (!await completeRecoveryJournal(projectRoot, journalId)) throw changed();
        state = "committed";
      } catch {
        return failClosed();
      }
    }
  };
}
