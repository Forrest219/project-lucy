// REQ-0199 D2/D3/D6. REST and control-plane MCP authorize the physical
// connection first. No data-plane session, pool or arbitrary SQL entrypoint.
import { readFile } from "node:fs/promises";
import { assertReadable } from "../fs-safe.js";
import { digest, fold } from "../join-inference.js";
import { resolveContentPaths } from "../paths.js";
import { readExposureContext } from "./field-exposure-service.js";
import { findProfile, profileVersion, readProfileConfigRevision, rememberProfile } from "./profiling-cache.js";
import { executeProfileTask, invalid, profilePlan, resolveProfileTarget, timeout, unavailable } from "./profiling-engine.js";
import { MAX_PREVIEW_ROWS, MAX_PROFILE_SAMPLE_ROWS, type ColumnSummary, type Profile } from "./profiling-statistics.js";
import { GovernanceError, type TableScope } from "./pruning-contract.js";

const PREVIEW_TIMEOUT_MS = 5000;
const PROFILE_TIMEOUT_MS = 8000;
const DEFAULT_CONCURRENCY = 2;
const active = new Set<string>();

async function leased<T>(scope: TableScope, work: () => Promise<T>): Promise<T> {
  const setting = process.env.LUCY_PROFILING_MAX_CONCURRENCY ?? process.env.PROFILING_MAX_CONCURRENCY;
  const max = setting === undefined ? DEFAULT_CONCURRENCY : Math.min(DEFAULT_CONCURRENCY, Math.floor(Number(setting)));
  const key = scope.connectionId;
  if (!(active.size < max) || active.has(key)) {
    throw new GovernanceError(429, "PROFILING_BUSY", "探查暂忙，请稍后重试。其他表结构操作仍可继续。");
  }
  active.add(key);
  try { return await work(); }
  catch (error) {
    if (error instanceof GovernanceError) throw error;
    throw unavailable();
  } finally { active.delete(key); }
}

// Only local, side-effect-free metadata reads run here. Driver timeouts
// terminate the child and await close before releasing the connection lease.
async function metadata<T>(deadline: number, read: () => Promise<T>): Promise<T> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw timeout();
  let timer: NodeJS.Timeout | undefined;
  const expire = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(timeout()), remaining); });
  try {
    const result = await Promise.race([read(), expire]);
    if (Date.now() >= deadline) throw timeout();
    return result;
  } finally { clearTimeout(timer); }
}

function changed() {
  return new GovernanceError(409, "PROFILING_SOURCE_CHANGED", "探查期间表结构或生效配置已变化，请刷新后重试。");
}

function clamp(n: number, min: number, max: number) {
  if (!Number.isSafeInteger(n)) invalid();
  return Math.min(max, Math.max(min, n));
}

export async function previewTableRows(root: string, scope: TableScope, options: { limit?: number } = {}) {
  return leased(scope, async () => {
    const deadline = Date.now() + PREVIEW_TIMEOUT_MS;
    const limit = clamp(options.limit ?? 20, 1, MAX_PREVIEW_ROWS);
    const { configRevision, ...target } = await metadata(deadline, () => resolveProfileTarget(root, scope));
    const result = await executeProfileTask({ target, deadline, ...profilePlan(target.engine, scope, "preview", limit) });
    if (!("rows" in result)) throw unavailable();
    if (await metadata(deadline, () => readProfileConfigRevision(root)) !== configRevision) throw changed();
    return result;
  });
}

// Bind the cache to exactly the same source, manifest, endpoint and serving
// generation as Join. References and drafts are independently recomputed on
// reads, so neither saving a draft nor a cached result can activate a change.
async function context(root: string, scope: TableScope, configRevision: string) {
  const state = await readExposureContext(root, scope);
  const { connectionId, schema, sourceName } = state.logical;
  const filename = schema + ".yaml";
  const paths = await resolveContentPaths(root);
  const rel = "semantic-layer/" + connectionId + "/_schema/" + filename;
  const text = await readFile(await assertReadable(paths, root, rel), "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
    return undefined; // a physical candidate might not have a manifest yet
  });
  const manifest = text === undefined ? undefined : digest([filename, text]);
  if (await readProfileConfigRevision(root) !== configRevision) throw changed();
  const version = profileVersion(configRevision, state.generationId, state.exposureDigest, manifest, sourceName);
  const hidden = new Set([...state.activeExcluded, ...state.hiddenColumns].map(fold));
  const referenced = new Set(state.references.map(r => fold(r.column)));
  return { source: sourceName, version, referenced, hidden };
}

const labels = {
  all_null: "样本全部为空", single_constant: "样本只有一个非空值", technical_noise: "可能为内部技术字段"
};
function reason(column: ColumnSummary, sampled: number): keyof typeof labels | undefined {
  if (!sampled) return;
  if (column.nullCount === sampled) return "all_null";
  if (column.approxDistinct === 1) return "single_constant";
  if (/(?:^|_)etl_|_bak$|^(?:is_deleted|del_flag|row_version)$/i.test(column.name)) return "technical_noise";
}

function project(profile: Profile, state: Awaited<ReturnType<typeof context>>, cacheHit: boolean) {
  const columns = profile.columns.map(c => ({
    ...c, topValues: [...c.topValues], sampleTopValues: [...c.topValues], referenced: state.referenced.has(fold(c.name))
  }));
  const exposedColumns = columns.filter(c => !state.hidden.has(fold(c.name)));
  const pruningCandidates = exposedColumns.flatMap(column => {
    const code = !column.referenced && reason(column, profile.sampledRows);
    return code ? [{
      column: column.name, reasonCode: code, reasonLabel: labels[code],
      confidence: code === "technical_noise" ? 0.6 : 0.95
    }] : [];
  });
  return { ...profile, columns, exposedColumns, pruningCandidates, cacheHit };
}

export async function profileTableColumns(
  root: string, scope: TableScope, options: { sampleRows?: number; refresh?: boolean } = {}
) {
  return leased(scope, async () => {
    const deadline = Date.now() + PROFILE_TIMEOUT_MS;
    if (options.refresh !== undefined && typeof options.refresh !== "boolean") invalid();
    const limit = clamp(options.sampleRows ?? 1000, 100, MAX_PROFILE_SAMPLE_ROWS);
    const { configRevision, ...target } = await metadata(deadline, () => resolveProfileTarget(root, scope));
    const before = await metadata(deadline, () => context(root, scope, configRevision));
    const cached = !options.refresh && findProfile(root, scope, before.version, limit);
    if (cached) return project(cached, before, true);
    const result = await executeProfileTask({ target, deadline, ...profilePlan(target.engine, scope, "profile", limit) });
    if (!("sampledRows" in result)) throw unavailable();
    const state = await metadata(deadline, () => context(root, scope, configRevision));
    if (state.version !== before.version) throw changed();
    const output = project(result, state, false);
    rememberProfile({
      root, scope, limit, profile: result, source: state.source, version: state.version,
      exposed: new Set(output.exposedColumns.map(c => c.name))
    });
    return output;
  });
}

/** D6: optional enrichment only. No driver calls or fallback samples. */
export async function cachedExposedColumns(root: string, scope: TableScope) {
  try {
    const { configRevision } = await resolveProfileTarget(root, scope);
    const state = await context(root, scope, configRevision);
    const profile = findProfile(root, scope, state.version);
    return profile && project(profile, state, true).exposedColumns;
  } catch { return undefined; }
}
