// REQ-0199 D1. A draft is an authoring ledger. Only a successful publication
// may install its bytes into the independent serving generation.
import { randomUUID } from "node:crypto";
import { readSchemaColumns } from "../schema-structure.js";
import { isExposurePath, resolveContentPaths } from "../paths.js";
import {
  FIELD_EXPOSURE_UI_DIR, ledgerRelPath, loadExposureSet, normalizeColumnName as fold,
  parseLedgerYaml, readServingGenerationSnapshot, serializeLedger, sourceKeyFromRef
} from "../proxy/field-exposure.js";
import { PublishCoordinatorBusyError, withPublishCoordinator } from "../publish-coordinator.js";
import { sha256 } from "../publish-workbench-state.js";
import {
  assertSemanticWritesOpen, atomicReplaceTarget, completeRecoveryJournal, createRecoveryJournal,
  latchSemanticRecoveryAdmission, markRecoveryEntryApplied, restoreRecoveryJournal,
  type RecoveryJournalSurface
} from "../semantic-recovery-journal.js";
import { readOrCreateSemanticInstanceId } from "../semantic-release-snapshots.js";
import {
  hiddenInventory, ledgerScope, optionalFile, readDependencies, referencesFor, unavailable, type ExposureReference
} from "./exposure-references.js";
import { GovernanceError, type DraftRequest, type ExposureEdit, type GovernanceContext, type TableScope } from "./pruning-contract.js";

const invalid = () => new GovernanceError(400, "INVALID_FIELD_EXPOSURE", "请核对表标识、修改方式和字段清单。");
const stale = () => new GovernanceError(409, "FIELD_EXPOSURE_REVISION_CHANGED", "字段配置或引用已变化，请重新读取后再保存。");
function checkScope(scope: TableScope) {
  if (!scope || ![scope.sourceName, scope.schema].every(v => typeof v === "string" && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(v)) ||
    typeof scope.connectionId !== "string" || !/^[^./\\\0][^/\\\0]*$/.test(scope.connectionId)) throw invalid();
}
function sanitize(error: unknown): never {
  if (error instanceof GovernanceError) throw error;
  if (error instanceof PublishCoordinatorBusyError) {
    throw new GovernanceError(409, "PUBLISH_COORDINATOR_BUSY", "发布窗口正忙，请稍后重试。");
  }
  throw unavailable();
}

async function readState(root: string, scope: TableScope) {
  checkScope(scope);
  const dependencies = await readDependencies(root, scope.connectionId);
  const logical = ledgerScope(dependencies, scope);
  const targetPath = ledgerRelPath(scope.connectionId, logical.sourceName);
  if (!isExposurePath(targetPath)) throw invalid();
  const serving = await readServingGenerationSnapshot(root);
  if (serving.admissionMode !== "OPEN") throw unavailable();
  const active = loadExposureSet(logical.connectionId, logical.schema, logical.sourceName, serving);
  if (active.state === "unavailable") throw unavailable();
  const currentText = await optionalFile((await resolveContentPaths(root)).configDir, targetPath);
  const draft = currentText === null ? active : parseLedgerYaml(currentText, logical);
  if (draft.state === "unavailable") throw unavailable();
  const activeText = serving.exposureLedgersBySource.get(sourceKeyFromRef(logical));
  const references = referencesFor(dependencies, logical);
  return { logical, targetPath, currentText, activeText, references, generationId: serving.generationId,
    exposureDigest: active.digest, hiddenColumns: hiddenInventory(dependencies, logical),
    activeExcluded: [...active.excluded], draftExcluded: [...draft.excluded] };
}
type State = Awaited<ReturnType<typeof readState>>;
type Inventory = Awaited<ReturnType<typeof inventory>>;

function revision(state: State): string {
  return sha256(JSON.stringify([state.logical, state.activeText, state.currentText, state.references, state.hiddenColumns]));
}

/** Local only, including for unregistered candidate tables and profile cache hits. */
export async function readExposureContext(projectRoot: string, scope: TableScope) {
  try {
    const state = await readState(projectRoot, scope);
    return { activeExcluded: state.activeExcluded, references: state.references, revision: revision(state),
      logical: state.logical, generationId: state.generationId, exposureDigest: state.exposureDigest, hiddenColumns: state.hiddenColumns };
  } catch (e) { return sanitize(e); }
}

async function inventory(root: string, scope: TableScope) {
  checkScope(scope);
  const result = await readSchemaColumns(root, scope.connectionId, scope.schema, {
    mode: "per-table", tables: [scope.sourceName], requestTimeoutMs: 5000
  }).catch(() => null);
  if (!result || result.status !== "ok" || result.rejections?.length || result.deferred?.length) {
    throw new GovernanceError(409, "FIELD_INVENTORY_UNAVAILABLE", "无法读取完整物理列，请检查源表和连接后重试。");
  }
  const rows = result.columns.filter(r => r.table === scope.sourceName);
  if (!rows.length) throw new GovernanceError(404, "FIELD_INVENTORY_EMPTY", "未找到表或表中没有可用物理列。");
  if (new Set(rows.map(row => fold(row.column))).size !== rows.length) {
    throw new GovernanceError(409, "FIELD_EXPOSURE_AMBIGUOUS", "字段名无法唯一识别，请检查表结构。");
  }
  return rows.map(r => ({ name: r.column, type: r.dataType }));
}

function snapshot(scope: TableScope, state: State, columns: Inventory) {
  const { connectionId, schema, sourceName } = scope;
  const names = new Map(columns.map(c => [fold(c.name), c.name]));
  const display = (key: string) => names.get(key) ?? key;
  const references = state.references.filter(r => names.has(r.column)).map(r => ({ ...r, column: display(r.column) }));
  const locked = new Set(references.map(r => r.column));
  const inventoryColumns = columns.map(c => ({ ...c, referenced: locked.has(c.name) }));
  const activeExcluded = state.activeExcluded.map(display);
  const draftExcluded = state.draftExcluded.map(display);
  const active = new Set(activeExcluded);
  const draft = new Set(draftExcluded);
  // Visibility is a separate semantic constraint. Keep the full inventory and
  // ledger diffs editable, but never feed hidden fields to Join inference.
  const hidden = new Set(state.hiddenColumns);
  return {
    connectionId, schema, sourceName, inventoryColumns, activeExcluded, draftExcluded,
    hasDraft: state.currentText !== null && state.currentText !== state.activeText,
    diff: { added: draftExcluded.filter(c => !active.has(c)), removed: activeExcluded.filter(c => !draft.has(c)) },
    references, revision: revision(state),
    exposedColumns: inventoryColumns.filter(c => !active.has(c.name) && !hidden.has(fold(c.name)))
  };
}

export async function getFieldExposure(ctx: GovernanceContext, scope: TableScope) {
  await ctx.authorize([scope.connectionId]);
  try {
    const columns = await inventory(ctx.projectRoot, scope);
    const state = await readState(ctx.projectRoot, scope);
    return snapshot(scope, state, columns);
  } catch (e) { return sanitize(e); }
}

function normalizeEdit(edit: ExposureEdit): ExposureEdit {
  checkScope(edit);
  const { connectionId, schema, sourceName, mode, expectedRevision } = edit;
  const list = (v: unknown): string[] => {
    if (!Array.isArray(v) || v.some(c => typeof c !== "string" || !c.trim())) throw invalid();
    return [...new Set(v.map(fold))].sort();
  };
  const base = { connectionId, schema, sourceName, mode, expectedRevision };
  if (mode === "replace" && edit.include === undefined && edit.exclude === undefined) {
    return { ...base, excludedColumns: list(edit.excludedColumns) };
  }
  if (mode !== "patch" || edit.excludedColumns !== undefined) throw invalid();
  const exclude = list(edit.exclude ?? []);
  const include = list(edit.include ?? []);
  if ((!exclude.length && !include.length) || exclude.some(v => include.includes(v))) throw invalid();
  return { ...base, exclude, include };
}

function plan(edit: ExposureEdit, state: State, columns: Inventory) {
  if (edit.expectedRevision !== undefined && revision(state) !== edit.expectedRevision) throw stale();
  const known = new Set(columns.map(c => fold(c.name)));
  if ([...edit.exclude ?? [], ...edit.excludedColumns ?? [], ...edit.include ?? []].some(c => !known.has(c))) {
    throw new GovernanceError(400, "FIELD_EXPOSURE_UNKNOWN_COLUMN", "字段不在物理库存中，请刷新表结构。");
  }
  const next = new Set(edit.excludedColumns ?? state.draftExcluded);
  for (const name of edit.exclude ?? []) next.add(name);
  for (const name of edit.include ?? []) next.delete(name);
  const same = (other: string[]) => next.size === other.length && other.every(c => next.has(c));
  if (!same(state.draftExcluded)) {
    const excluded = [...next].sort();
    state.currentText = same(state.activeExcluded) && state.activeText !== undefined
      ? state.activeText
      : serializeLedger({ version: 1, source: state.logical, excluded_columns: excluded, updated_at: new Date().toISOString() });
    state.draftExcluded = excluded;
  }
  const result = snapshot(edit, state, columns);
  const conflicts = result.references.filter(r => next.has(fold(r.column))).map(r => ({
    connectionId: edit.connectionId, schema: edit.schema, sourceName: edit.sourceName, ...r
  }));
  return { result, conflicts };
}

type Target = { targetPath: string; newContent: string; previous: string | null; surface?: RecoveryJournalSurface };

// The key receipt and every ledger share one write-ahead journal. A crash
// before completion rolls the entire batch back. No activation is involved.
async function save(ctx: GovernanceContext, targets: Target[]) {
  if (!targets.length) return;
  const root = ctx.projectRoot;
  const paths = await resolveContentPaths(root);
  const id = "draft_" + randomUUID();
  const journal = await createRecoveryJournal(root, {
    operationId: id, releaseId: id, actor: ctx.actor,
    instanceId: await readOrCreateSemanticInstanceId(root), targets
  });
  try {
    for (const { order, originalDigest } of journal.entries) {
      const { targetPath, previous, newContent, surface } = targets[order];
      const base = surface === "ktx_sibling" ? root : paths.configDir;
      if ((previous === null ? null : sha256(previous)) !== originalDigest ||
          await optionalFile(base, targetPath) !== previous) throw stale();
      await atomicReplaceTarget(root, targetPath, newContent, surface);
      if (!await markRecoveryEntryApplied(root, journal.journalId, order)) throw unavailable();
    }
    for (const target of targets) {
      const base = target.surface === "ktx_sibling" ? root : paths.configDir;
      if (await optionalFile(base, target.targetPath) !== target.newContent) throw stale();
    }
    if (!await completeRecoveryJournal(root, journal.journalId)) throw unavailable();
  } catch (e) {
    const restored = await restoreRecoveryJournal(root, journal.journalId).catch(() => null);
    if (!restored || restored.recoveryRequired) latchSemanticRecoveryAdmission();
    throw e;
  }
}

export async function setFieldExposureDraft(ctx: GovernanceContext, request: DraftRequest) {
  const root = ctx.projectRoot;
  const connections = [...new Set(request.targets.map(t => t.connectionId))];
  await ctx.authorize(connections);
  try {
    if (!request.targets.length || (request.idempotencyKey !== undefined &&
      (typeof request.idempotencyKey !== "string" || !request.idempotencyKey.trim()))) throw invalid();
    const edits = request.targets.map(normalizeEdit);
    const dryRun = request.dryRun === true;
    // No network wait while the shared publish coordinator is occupied.
    const columns: Inventory[] = [];
    for (const edit of edits) columns.push(await inventory(root, edit));
    const execute = async () => {
      await ctx.authorize(connections);
      await assertSemanticWritesOpen(root);
      const receipt = !dryRun && request.idempotencyKey
        ? FIELD_EXPOSURE_UI_DIR + "/draft-keys/" + sha256(JSON.stringify([ctx.actor, request.idempotencyKey])) + ".json" : null;
      const digest = sha256(JSON.stringify(edits));
      const existing = receipt ? await optionalFile(root, receipt) : null;
      if (existing !== null && existing !== digest) {
        throw new GovernanceError(409, "FIELD_EXPOSURE_IDEMPOTENCY_CONFLICT", "幂等键已绑定其他修改，请更换后重试。");
      }
      const seen = new Set<string>();
      const targets: Target[] = [];
      const results: ReturnType<typeof snapshot>[] = [];
      const conflicts: (ExposureReference & TableScope)[] = [];
      for (const [i, edit] of edits.entries()) {
        const state = await readState(root, edit);
        if (seen.has(fold(state.targetPath))) throw invalid();
        seen.add(fold(state.targetPath));
        if (existing !== null) {
          // A replay observes current state, never reapplies an old patch over a newer edit.
          results.push(snapshot(edit, state, columns[i]));
          continue;
        }
        const previous = state.currentText;
        const planned = plan(edit, state, columns[i]);
        results.push(planned.result);
        conflicts.push(...planned.conflicts);
        if (state.currentText !== null && previous !== state.currentText) {
          targets.push({ targetPath: state.targetPath, previous, newContent: state.currentText });
        }
      }
      if (conflicts.length) {
        throw new GovernanceError(409, "FIELD_EXPOSURE_REFERENCED", "字段仍被引用，请先移除引用或保留暴露。", conflicts);
      }
      if (existing === null && !dryRun) {
        if (receipt) targets.push({ targetPath: receipt, surface: "ktx_sibling", previous: null, newContent: digest });
        await ctx.authorize(connections);
        await save(ctx, targets);
      }
      return { results, activated: false as const, dryRun };
    };
    return dryRun ? await execute() : await withPublishCoordinator("semantic_table_save", execute, { projectRoot: root });
  } catch (e) { return sanitize(e); }
}
