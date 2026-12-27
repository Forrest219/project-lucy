import { compileForcedFiltersToUpstreamFilterExprs } from "../proxy/row-policy.js";
import { buildRlsGuardContext } from "../proxy/rls-guard-context.js";
import { resolveRlsAnalyticalFlags } from "../proxy/scoped-sql-literal.js";
import { checkHiveSql } from "./ast-check.js";
import { compileHiveQuery } from "./compile-bridge.js";
import { hiveWorkerConnection } from "./connection-runtime.js";
import { checkHivePartitionGate } from "./partition-gate.js";
import { adaptHiveDetailQueryForCompiler, bindHiveQuerySources, buildHiveCompilerQuery, normalizeHiveQueryArgs } from "./row-policy.js";
import { bindHs2Connection, getManagedHs2Worker } from "./hs2-worker.js";
import { buildHiveSourceClosure, readHivePublishedGeneration, toCompilerSources } from "./source-closure.js";
import type { HiveProxyExecutionContext } from "./proxy-hook.js";

const fail = (reason: string, detail = reason) => ({ ok: false as const, reason, detail });

/** REQ-0137 §3.4.3 #3 — does the request carry controlled `measures[].expr`? */
function argsContainExprMeasure(args: unknown): boolean {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  const measures = (args as { measures?: unknown }).measures;
  if (!Array.isArray(measures)) return false;
  return measures.some(
    (item) =>
      item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      Object.prototype.hasOwnProperty.call(item, "expr") &&
      (item as { expr?: unknown }).expr !== undefined &&
      (item as { expr?: unknown }).expr !== null
  );
}

/** First explicit requested source name in the raw Hive request, if any. */
function firstHiveRequestedSource(args: unknown): string | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  const record = args as Record<string, unknown>;
  for (const key of ["sourceName", "source_name", "source", "table"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

export function createProductionHiveContext(deps?: {
  compile?: typeof compileHiveQuery;
}): HiveProxyExecutionContext {
  const compileImpl = deps?.compile ?? compileHiveQuery;
  return {
    async compiledSqlForCall(input) {
      const { connection, projectRoot, authority } = input;
      if (!authority || input.tool === "lucy_read_source") return fail("hive_authorized_query_required");
      const generation = await readHivePublishedGeneration(projectRoot, connection.id, {
        enabledTables: connection.enabledTables
      });
      if (!generation.ok) return fail(generation.reason, generation.detail);
      const closure = buildHiveSourceClosure(generation.value);
      if (!closure.ok) return fail(closure.reason, closure.detail);

      const allowed = new Set(authority.physicalTables.filter((table) => connection.enabledTables.includes(table)));
      const physicalSources = closure.value.sources.filter((source) => source.table && allowed.has(source.table));
      if (!physicalSources.length) return fail("hive_authorized_source_required");
      const logical = new Map<string, string>();
      const counts = new Map<string, number>();
      for (const source of physicalSources) counts.set(source.tableName, (counts.get(source.tableName) ?? 0) + 1);
      for (const source of physicalSources) {
        logical.set(source.name, source.name);
        if (counts.get(source.tableName) === 1 && !logical.has(source.tableName)) logical.set(source.tableName, source.name);
      }

      // REQ-0137 §3.4.3 #3 / §3.1.2 — controlled `measures[].expr` on the Hive
      // outlet binds against the same authoritative visible-column set as the KTX
      // outlet (semantic layer minus field-exposure `excluded`) MINUS the Hive
      // published closure's hidden columns (which are never expr-visible).
      // Bare column references resolve against the request's explicit source
      // (mirroring the KTX outlet's single-source inference); any other bare
      // multi-source reference stays fail-closed. Queries without expr keep the
      // v0.43.0 path untouched (no exposure lookups).
      let visibleColumnsBySource: Map<string, Set<string>> | undefined;
      let defaultSource: string | undefined;
      const requestedSource = firstHiveRequestedSource(input.args);
      if (requestedSource) defaultSource = logical.get(requestedSource);
      if (argsContainExprMeasure(input.args)) {
        const guardCtx = await buildRlsGuardContext({
          sources: physicalSources.map((source) => ({
            connectionId: connection.id,
            sourceName: source.name
          }))
        });
        if (!guardCtx.ok) {
          const flags = resolveRlsAnalyticalFlags();
          if (flags.exprEnabled && flags.phase0DProven) return fail(guardCtx.reason, guardCtx.reason);
        } else {
          visibleColumnsBySource = new Map();
          for (const source of physicalSources) {
            const key = source.name.trim().toLowerCase();
            const visible = guardCtx.visibleColumnsBySource.get(key);
            if (!visible) continue;
            const hidden = new Set(
              (closure.value.hiddenColumnsBySourceName.get(source.name) ?? []).map((column) =>
                column.trim().toLowerCase()
              )
            );
            visibleColumnsBySource.set(key, new Set([...visible].filter((column) => !hidden.has(column))));
          }
          if (!defaultSource && physicalSources.length === 1) defaultSource = physicalSources[0]!.name;
        }
      }
      const normalized = normalizeHiveQueryArgs(input.args, {
        ...(visibleColumnsBySource ? { visibleColumnsBySource } : {}),
        ...(defaultSource ? { defaultSource } : {})
      });
      if (!normalized.ok) return fail(normalized.reason);
      const bindings = bindHiveQuerySources(normalized.request, { sourceNameByLogicalName: logical });
      if (!bindings.ok) return fail(bindings.reason);
      const maxLimit = input.maxRows ?? 1000;
      const bare = buildHiveCompilerQuery({
        request: normalized.request, bindings: logical, forced: { filters: [], digests: [] }, maxLimit
      });
      if (!bare.ok) return fail(bare.reason);
      const adapted = adaptHiveDetailQueryForCompiler({
        query: bare.query,
        compilerSources: toCompilerSources(physicalSources)
      });
      const compile = (query: typeof adapted.query) => compileImpl({
        query,
        sources: adapted.compilerSources,
        policy: { predefinedMeasuresOnly: authority.predefinedMeasuresOnly, maxLimit }
      });
      const first = await compile(adapted.query);
      if (!first.ok) return fail(first.reason);
      const sourceAliasToPhysical = new Map(physicalSources.map((source) => [source.name, source.table!]));
      const agentAst = checkHiveSql({ allowedPhysicalTables: [...allowed], sourceAliasToPhysical, maxLimit, sql: first.sql });
      if (!agentAst.ok) return fail(agentAst.reason, agentAst.detail);
      const dependencies = new Set(agentAst.physicalTables);
      const hiddenColumns = new Set(physicalSources.filter((source) => dependencies.has(source.table!))
        .flatMap((source) => closure.value.hiddenColumnsBySourceName.get(source.name) ?? []));
      const astArgs = { allowedPhysicalTables: agentAst.physicalTables, sourceAliasToPhysical, hiddenColumns, maxLimit };
      const visible = checkHiveSql({ ...astArgs, sql: first.sql });
      if (!visible.ok) return fail(visible.reason, visible.detail);
      const profiles = new Map(agentAst.physicalTables.flatMap((table) => {
        const profile = closure.value.profilesByPhysicalTable.get(table);
        return profile ? [[table, profile] as const] : [];
      }));
      const gate = checkHivePartitionGate({ sql: first.sql, profilesByPhysicalTable: profiles });
      if (!gate.ok) return fail(gate.reason, gate.detail);

      let sql = first.sql;
      if (authority.forcedFilters) {
        const aliases = new Set<string>();
        const or = authority.forcedFilters.or.map((arm) => ({
          and: arm.and.map((leaf) => {
            const dot = leaf.field.indexOf(".");
            const alias = logical.get(leaf.field.slice(0, dot));
            if (!alias || dot <= 0) throw new Error("hive_forced_filter_source_not_bound");
            aliases.add(alias);
            return { ...leaf, field: `${alias}.${leaf.field.slice(dot + 1)}` };
          })
        }));
        const filters = compileForcedFiltersToUpstreamFilterExprs({ or });
        if (filters.length === 0 || aliases.size !== 1) return fail("hive_forced_filter_invalid");
        const rebuilt = await compile({ ...adapted.query, filters: [...filters, ...adapted.query.filters] });
        if (!rebuilt.ok) return fail(rebuilt.reason);
        const [sourceAlias] = aliases;
        const ast = checkHiveSql({
          ...astArgs,
          sql: rebuilt.sql,
          requiredPredicates: filters.map((expression) => ({ expression, sourceAlias: sourceAlias! }))
        });
        if (!ast.ok) return fail(ast.reason, ast.detail);
        sql = rebuilt.sql;
      }
      return { ok: true, sql, agentCompiledSql: first.sql, profilesByPhysicalTable: profiles, generation: generation.value.generation };
    },
    async readAuthorizedSource(input) {
      const sourceName = input.args.sourceName ?? input.args.source_name ?? input.args.source ?? input.args.table;
      const generation = await readHivePublishedGeneration(input.projectRoot, input.connection.id, {
        enabledTables: input.connection.enabledTables
      });
      if (!generation.ok) return fail(generation.reason, generation.detail);
      const closure = buildHiveSourceClosure(generation.value);
      if (!closure.ok) return fail(closure.reason, closure.detail);
      const source = closure.value.sources.find((entry) => entry.name === sourceName && entry.table
        && input.connection.enabledTables.includes(entry.table) && input.authority.physicalTables.includes(entry.table));
      if (!source?.table) return fail("hive_authorized_source_required");
      const { columns, measures, dimensions } = toCompilerSources([source])[0] ?? {};
      const profile = closure.value.profilesByPhysicalTable.get(source.table);
      return {
        ok: true, connectionId: input.connection.id, sourceName: source.name, physicalTable: source.table,
        columns, measures, dimensions, partitionStatus: profile?.status ?? "unknown", partitionKeys: profile?.keys ?? [],
        jdbcInvokeCount: 0, dialect: "hive"
      };
    },
    async workerForConnection(projectRoot, connection) {
      const runtime = await hiveWorkerConnection(projectRoot, connection);
      return runtime ? bindHs2Connection(getManagedHs2Worker(), runtime) : null;
    }
  };
}
