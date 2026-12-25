/**
 * Call rows belonging to a set of inquiries (inquiry-pack export).
 *
 * A call belongs to an inquiry when its `lucy_turn_id` is one of the inquiry ids,
 * or it is linked to one through `inferred_turn_access_logs`. The id set grows with
 * the export window (thousands of inquiries), so it is loaded into a TEMP table and
 * joined once, instead of being expanded into two `IN (@turn0…@turnN)` lists with a
 * per-row `EXISTS` (P1-32 / F-1: ~114 s on 115k calls; set-based 0.3 s).
 *
 * REQ-0314 PR2 R3 fix: the previous `lucy_turn_id IN (…) OR id IN (SELECT …)` predicate
 * prevented SQLite from using `idx_al_lucy_turn_id` / the `access_log` PK, so every call
 * scanned all 1M `access_log` rows on the main thread (4.5 s `/api/livez` stall during
 * `export-inquiry-pack`). Both sources are now materialized into
 * `temp.inquiry_pack_matched_ids` with two separate indexed `INSERT OR IGNORE` statements,
 * and the call-row query joins that matched-id temp table.
 */
import type Database from "better-sqlite3";

type QueryRow = Record<string, unknown> & { id: number };

const TEMP_TABLE = "inquiry_pack_turn_ids";
const MATCHED_TABLE = "inquiry_pack_matched_ids";

// `lucy_turn_id IN (…)` can use `idx_al_lucy_turn_id`; the legacy `IFNULL(lucy_turn_id,'')`
// cannot. The two differ only for an inquiry id of '' (NULL then counts as ''), kept as an
// explicit branch. Exported for the EXPLAIN QUERY PLAN regression guardrail.
export const INQUIRY_PACK_REPORTED_TURN_INSERT_SQL =
  `INSERT OR IGNORE INTO temp.${MATCHED_TABLE} (access_log_id)
     SELECT id FROM access_log WHERE lucy_turn_id IN (SELECT id FROM temp.${TEMP_TABLE})`;
export const INQUIRY_PACK_REPORTED_TURN_EMPTY_INSERT_SQL =
  `INSERT OR IGNORE INTO temp.${MATCHED_TABLE} (access_log_id)
     SELECT id FROM access_log WHERE IFNULL(lucy_turn_id, '') IN (SELECT id FROM temp.${TEMP_TABLE})`;
export const INQUIRY_PACK_INFERRED_TURN_INSERT_SQL =
  `INSERT OR IGNORE INTO temp.${MATCHED_TABLE} (access_log_id)
     SELECT ital.access_log_id FROM inferred_turn_access_logs ital
     JOIN temp.${TEMP_TABLE} t ON t.id = ital.inferred_turn_id`;

function cleanupTempTables(database: Database.Database): void {
  database.exec(`DELETE FROM temp.${TEMP_TABLE}; DELETE FROM temp.${MATCHED_TABLE};`);
}

function createTempTables(database: Database.Database): void {
  database.exec(
    `CREATE TEMP TABLE IF NOT EXISTS ${TEMP_TABLE} (id TEXT PRIMARY KEY) WITHOUT ROWID;
     DELETE FROM temp.${TEMP_TABLE};
     CREATE TEMP TABLE IF NOT EXISTS ${MATCHED_TABLE} (access_log_id INTEGER PRIMARY KEY) WITHOUT ROWID;
     DELETE FROM temp.${MATCHED_TABLE};`
  );
}

/**
 * Populate `temp.inquiry_pack_matched_ids` from the inquiry id temp table using
 * two disjoint, indexable statements (no `OR` around the access_log predicate).
 */
function prepareMatchedTurnIds(database: Database.Database, turnIds: readonly string[]): void {
  const insert = database.prepare(`INSERT OR IGNORE INTO temp.${TEMP_TABLE} (id) VALUES (?)`);
  database.transaction(() => {
    for (const id of turnIds) insert.run(id);
  })();
  const reportedSql = turnIds.includes("")
    ? INQUIRY_PACK_REPORTED_TURN_EMPTY_INSERT_SQL
    : INQUIRY_PACK_REPORTED_TURN_INSERT_SQL;
  database.exec(reportedSql);
  database.exec(INQUIRY_PACK_INFERRED_TURN_INSERT_SQL);
}

export function selectInquiryPackCallRows(
  database: Database.Database,
  filter: { conditions: readonly string[]; params: Record<string, unknown> },
  turnIds: readonly string[]
): QueryRow[] {
  if (turnIds.length === 0) return [];
  try {
    createTempTables(database);
    prepareMatchedTurnIds(database, turnIds);
    // REQ-0314 PR2 R5: plain `JOIN` lets SQLite satisfy `ORDER BY ts DESC`
    // by walking `idx_al_ts` over the whole access_log and probing the tiny
    // matched-id temp table per row (1M-row scan). `CROSS JOIN` pins the
    // temp table as the outer loop so the query drives from the matched ids
    // and looks each row up by INTEGER PRIMARY KEY.
    return database
      .prepare(
        `SELECT access_log.* FROM temp.${MATCHED_TABLE} m
           CROSS JOIN access_log ON access_log.id = m.access_log_id
          WHERE ${filter.conditions.length > 0 ? filter.conditions.join(" AND ") : "1 = 1"}
          ORDER BY access_log.ts DESC, access_log.id DESC`
      )
      .all(filter.params) as QueryRow[];
  } finally {
    cleanupTempTables(database);
  }
}

/**
 * REQ-0314 T8 — keyset-batched variant of `selectInquiryPackCallRows`.
 * Uses the same TEMP-table matched-id set join but yields `(ts DESC, id DESC)` batches so
 * the inquiry-pack ZIP writer never materializes the full call window.
 */
export function* iterateInquiryPackCallRowsBatches(
  database: Database.Database,
  filter: { conditions: readonly string[]; params: Record<string, unknown> },
  turnIds: readonly string[],
  batchSize = 100
): Generator<QueryRow[], void, unknown> {
  if (turnIds.length === 0) return;
  try {
    createTempTables(database);
    prepareMatchedTurnIds(database, turnIds);
    let cursor: { ts: string; id: number } | null = null;
    while (true) {
      const conditions: string[] = [...filter.conditions];
      const params: Record<string, unknown> = { ...filter.params, limit: batchSize };
      if (cursor) {
        // Qualified so the cursor never resolves to the temp table's access_log_id.
        conditions.push(
          "(access_log.ts < @cursorTs OR (access_log.ts = @cursorTs AND access_log.id < @cursorId))"
        );
        params.cursorTs = cursor.ts;
        params.cursorId = cursor.id;
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
      const rows = database
        .prepare(
          // CROSS JOIN pins the small matched-id temp table as the outer loop;
          // see selectInquiryPackCallRows.
          `SELECT access_log.* FROM temp.${MATCHED_TABLE} m
             CROSS JOIN access_log ON access_log.id = m.access_log_id
            ${where}
            ORDER BY access_log.ts DESC, access_log.id DESC LIMIT @limit`
        )
        .all(params) as QueryRow[];
      if (rows.length === 0) break;
      yield rows;
      const last = rows[rows.length - 1]!;
      cursor = { ts: String(last.ts), id: Number(last.id) };
      if (rows.length < batchSize) break;
    }
  } finally {
    cleanupTempTables(database);
  }
}
