import { compileForcedFiltersToUpstreamFilterExprs } from "../proxy/row-policy.js";
import { checkHiveSql } from "./ast-check.js";
import { compileHiveQuery } from "./compile-bridge.js";
import { hiveWorkerConnection } from "./connection-runtime.js";
import { checkHivePartitionGate } from "./partition-gate.js";
import { adaptHiveDetailQueryForCompiler, bindHiveQuerySources, buildHiveCompilerQuery, normalizeHiveQueryArgs } from "./row-policy.js";
import { bindHs2Connection, getManagedHs2Worker } from "./hs2-worker.js";
import { buildHiveSourceClosure, readHivePublishedGeneration, toCompilerSources } from "./source-closure.js";
import type { HiveProxyExecutionContext } from "./proxy-hook.js";

const fail = (reason: string, detail = reason) => ({ ok: false as const, reason, detail });

export function createProductionHiveContext(deps?: {
  compile?: typeof compileHiveQuery;
}): HiveProxyExecutionContext {
  const compileImpl = deps?.compile ?? compileHiveQuery;
  return {
    async compiledSqlForCall(input) {
      const { connection, projectRoot, authority } = input;
      if (!authority || input.tool === "lucy_read_source") return fail("hive_authorized_query_required");
      const normalized = normalizeHiveQueryArgs(input.args);
      if (!normalized.ok) return fail(normalized.reason);
      const generation = await readHivePublishedGeneration(projectRoot, connection.id, {
        enabledTables: connection.enabledTables
      });
      if (!generation.ok) return fail(generation.reason, generation.detail);
      const closure = buildHiveSourceClosure(generation.value);
      if (!closure.ok) return fail(closure.reason, closure.detail);

      const allowed = new Set(authority.physicalTables.filter((table) => connection.enabledTables.includes(table)));
      const physicalSources = closure.value.sources.filter((source) => source.table && allowed.has(source.table));
      const logical = new Map<string, string>();
      const counts = new Map<string, number>();
      for (const source of physicalSources) counts.set(source.tableName, (counts.get(source.tableName) ?? 0) + 1);
      for (const source of physicalSources) {
        logical.set(source.name, source.name);
        if (counts.get(source.tableName) === 1 && !logical.has(source.tableName)) logical.set(source.tableName, source.name);
      }
      const bindings = bindHiveQuerySources(normalized.request, { sourceNameByLogicalName: logical });
      if (!bindings.ok) return fail(bindings.reason);
      if (!physicalSources.length) return fail("hive_authorized_source_required");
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
