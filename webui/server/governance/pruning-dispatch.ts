import { GovernanceError, type GovernanceContext, type TableScope, type ExposureEdit } from "./pruning-contract.js";
import type { PruningTool } from "./pruning-tools.js";

type Args = Record<string, unknown>;
const scopeKeys = ["connectionId", "schema", "sourceName"];
export const record = (x: unknown): x is Args => !!x && typeof x === "object" && !Array.isArray(x);
export const denied = () => new GovernanceError(403, "ops_grant_unmatched", "没有该连接的治理授权");
export function safeError(error: unknown): GovernanceError {
  if (error instanceof GovernanceError) return error;
  return new GovernanceError(503, "governance_unavailable", "暂时无法完成治理操作，请稍后重试");
}

function invalid(): never {
  throw new GovernanceError(400, "invalid_arguments", "请检查表标识、字段范围与选项");
}

function keys(args: Args, allowed: string[]) {
  if (Object.keys(args).some(k => !allowed.includes(k))) invalid();
}
function identifier(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value !== value.trim() ||
      value.length > 512 || /[\u0000-\u001f\u007f]/.test(value)) invalid();
  return value;
}
function scope(args: Args): TableScope {
  return {
    connectionId: identifier(args.connectionId), schema: identifier(args.schema),
    sourceName: identifier(args.sourceName)
  };
}
function columns(value: unknown) {
  if (!Array.isArray(value) || new Set(value).size !== value.length) invalid();
  return value.map(identifier);
}
function edit(args: Args): ExposureEdit {
  const target = {
    ...scope(args),
    ...(args.expectedRevision === undefined ? {} : { expectedRevision: identifier(args.expectedRevision) })
  };
  const common = [...scopeKeys, "mode", "expectedRevision"];
  if (args.mode === "replace") {
    keys(args, [...common, "excludedColumns"]);
    return { ...target, mode: "replace", excludedColumns: columns(args.excludedColumns) };
  }
  keys(args, [...common, "include", "exclude"]);
  if (args.mode !== "patch") invalid();
  const include = columns(args.include === undefined ? [] : args.include);
  const exclude = columns(args.exclude === undefined ? [] : args.exclude);
  if (!(include.length || exclude.length) || include.some(name => exclude.includes(name))) invalid();
  return { ...target, mode: "patch", include, exclude };
}
function flag(value: unknown) {
  if (value === undefined || typeof value === "boolean") return value;
  invalid();
}
function count(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) invalid();
  return value; // Source service clamps the request to the documented hard cap.
}

/** Both transports enter here. Do not disclose schema errors before verifying the full target set. */
export async function dispatchPruning(
  ctx: GovernanceContext, tool: PruningTool, input: unknown
): Promise<Record<string, unknown>> {
  const write = tool === "gov_field_exposure_set";
  const args = record(input) ? input : {};
  const targets = write && Array.isArray(args.targets) ? args.targets : [args];
  if (!targets.length) throw denied();
  const connections = targets.map((target: unknown) => {
    if (!record(target) || typeof target.connectionId !== "string" || !target.connectionId) throw denied();
    return target.connectionId;
  });
  const ids = [...new Set<string>(connections)];
  await ctx.authorize(ids);
  if (write) {
    keys(args, ["targets", "dryRun", "idempotencyKey"]);
    if (!Array.isArray(args.targets)) invalid();
    const edits = args.targets.map(edit);
    const dryRun = flag(args.dryRun);
    const idempotencyKey = args.idempotencyKey === undefined ? undefined : identifier(args.idempotencyKey);
    const { setFieldExposureDraft } = await import("./field-exposure-service.js");
    return { ...await setFieldExposureDraft(ctx, { targets: edits, dryRun, idempotencyKey }) };
  }
  const table = scope(args);
  let result: Record<string, unknown>;
  if (tool === "gov_field_exposure_get") {
    keys(args, scopeKeys);
    const { getFieldExposure } = await import("./field-exposure-service.js");
    const { cachedExposedColumns } = await import("./table-profiling-service.js");
    const snapshot = await getFieldExposure(ctx, table);
    const cached = await cachedExposedColumns(ctx.projectRoot, table);
    const byName = new Map(cached?.map(column => [column.name, column]));
    result = {
      ...snapshot,
      exposedColumns: snapshot.exposedColumns.map(column => ({ ...column, ...byName.get(column.name) }))
    };
  } else {
    const service = await import("./table-profiling-service.js");
    if (tool === "gov_table_preview") {
      keys(args, [...scopeKeys, "limit"]);
      result = { ...await service.previewTableRows(ctx.projectRoot, table, { limit: count(args.limit) }) };
    } else {
      keys(args, [...scopeKeys, "sampleRows", "refresh"]);
      result = { ...await service.profileTableColumns(ctx.projectRoot, table, {
        sampleRows: count(args.sampleRows), refresh: flag(args.refresh)
      }) };
    }
  }
  await ctx.authorize(ids);
  return result;
}
