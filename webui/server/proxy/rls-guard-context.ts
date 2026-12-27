/**
 * REQ-0137 §3.1.2 / §3.4.1 — authoritative guard context for FinalRows-scoped
 * `lucy_query` / `lucy_explain_query` validation.
 *
 * Resolves, from local authority only (never upstream, never request params):
 *   1. the SQL dialect of every involved connection (all connections must agree
 *      and be one of the five governed dialects, otherwise `unknown`);
 *   2. the visible column set per source = local semantic-layer columns MINUS
 *      the identity field-exposure snapshot's `excluded` columns
 *      (`ExposureMode = "trimmed"`).
 *
 * Exposure unavailable (snapshot degraded / ledger unreadable / source missing
 * from the local semantic layer) fails closed with `field_exposure_unavailable`.
 */

import {
  exposureDecision,
  loadExposureSet,
  loadServingGeneration,
  FIELD_EXPOSURE_UNAVAILABLE,
  type ActivatedSnapshot
} from "./field-exposure.js";
import { normalizeSqlDialect, type NormalizedSqlDialect } from "./scoped-sql-literal.js";

export interface RlsGuardContextSource {
  connectionId: string;
  sourceName: string;
}

export type RlsGuardContextResult =
  | {
      ok: true;
      dialect: NormalizedSqlDialect;
      /** Keyed by source name (matched case-insensitively); values are lowercase columns. */
      visibleColumnsBySource: Map<string, Set<string>>;
    }
  | { ok: false; reason: typeof FIELD_EXPOSURE_UNAVAILABLE };

export async function buildRlsGuardContext(input: {
  sources: RlsGuardContextSource[];
  snapshot?: ActivatedSnapshot;
}): Promise<RlsGuardContextResult> {
  try {
    // Lazy imports: acl.ts (imported by proxy/audit.ts) must not pull the
    // semantic-layer / project graph into its module-init order — those graphs
    // already reference back into admin/audit.ts, which would make
    // ACCESS_LOG_COLUMNS capture an uninitialised binding. Both modules are
    // cached by the ESM loader after the first call.
    const [{ readUnifiedProject, resolveProjectRoot }, { listSources }, { resolveConnectionEngine }] =
      await Promise.all([
        import("../project.js"),
        import("../semantic-layer.js"),
        import("../semantic-table-name.js")
      ]);
    const projectRoot = await resolveProjectRoot();
    const snapshot = input.snapshot ?? (await loadServingGeneration());

    // ── Dialect: every involved connection must resolve to the same governed dialect.
    const project = await readUnifiedProject(projectRoot).catch(() => null);
    const connectionsById = new Map<string, { engine?: string; driver?: string }>();
    for (const connection of project?.connections ?? []) {
      connectionsById.set(String(connection.id ?? "").trim().toLowerCase(), {
        engine: (connection as { engine?: string }).engine,
        driver: (connection as { driver?: string }).driver
      });
    }
    const dialects = new Set<NormalizedSqlDialect>();
    let dialectUnknown = false;
    for (const source of input.sources) {
      const connection = connectionsById.get(source.connectionId.trim().toLowerCase());
      if (!connection) {
        dialectUnknown = true;
        continue;
      }
      const engine = resolveConnectionEngine(connection);
      const normalized = normalizeSqlDialect(engine);
      if (normalized === "unknown") dialectUnknown = true;
      else dialects.add(normalized);
    }
    const dialect: NormalizedSqlDialect =
      !dialectUnknown && dialects.size === 1 ? [...dialects][0]! : "unknown";

    // ── Visible columns: local semantic layer minus field-exposure excluded columns.
    const sources = await listSources(projectRoot, { skipAuthorizedCounts: true });
    const visibleColumnsBySource = new Map<string, Set<string>>();
    for (const source of input.sources) {
      const wantedConn = source.connectionId.trim().toLowerCase();
      const wantedName = source.sourceName.trim().toLowerCase();
      const entry =
        sources.find(
          (item) =>
            item.conn.trim().toLowerCase() === wantedConn &&
            item.table.trim().toLowerCase() === wantedName
        ) ??
        sources.find(
          (item) =>
            item.conn.trim().toLowerCase() === wantedConn &&
            item.qualifiedName.trim().toLowerCase() === wantedName
        );
      if (!entry) {
        return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
      }
      const exposure = loadExposureSet(entry.conn, entry.schema, entry.table, snapshot);
      const decision = exposureDecision(exposure, "lucy_query", {
        connectionId: entry.conn,
        schema: entry.schema,
        sourceName: entry.table
      });
      if (!decision.allow) {
        return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
      }
      const excluded = decision.fullInventory ? new Set<string>() : decision.excluded;
      const visible = new Set<string>();
      for (const column of entry.columnNames ?? []) {
        const trimmed = String(column ?? "").trim();
        if (!trimmed) continue;
        const key = trimmed.toLowerCase();
        if (!excluded.has(key)) visible.add(key);
      }
      visibleColumnsBySource.set(wantedName, visible);
    }

    return { ok: true, dialect, visibleColumnsBySource };
  } catch {
    return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
}
