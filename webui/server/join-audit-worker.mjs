import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { register } from "tsx/esm/api";
register();
const { parseAuditEdge } = await import("./join-inference.ts");

// Open read-only: a recommendation must never initialize the audit schema or create a database.
// The inner limit bounds rows visited, also when no recent event belongs to this connection.
function readAudit({ file, connection }) {
  let db;
  try {
    const deadline = performance.now() + 120;
    db = new Database(file, { readonly: true, fileMustExist: true, timeout: 60 });
    const rows = db.prepare(`
      SELECT coalesce(operation_id, request_id) AS ref, sql_text AS sql
      FROM (
        SELECT operation_id, request_id, tool, outcome, args_summary, sql_text, sql_original_bytes
        FROM access_log WHERE ts >= ? ORDER BY ts DESC, id DESC LIMIT 2000
      )
      WHERE tool = 'lucy_query' AND outcome = 'ok' AND sql_text IS NOT NULL
        AND length(CAST(sql_text AS BLOB)) <= 8192
        AND length(CAST(sql_text AS BLOB)) = sql_original_bytes
        AND length(CAST(args_summary AS BLOB)) <= 16384
        AND CASE WHEN json_valid(args_summary) THEN json_extract(args_summary, '$.connectionId') END = ?
        AND instr(lower(sql_text), 'join') > 0
      LIMIT 256
    `).iterate(new Date(Date.now() - 7 * 86_400_000).toISOString(), connection);
    const seen = new Set();
    const result = [];
    for (const row of rows) {
      if (performance.now() > deadline) return;
      if (!row.ref || seen.has(row.ref)) continue;
      const edge = parseAuditEdge(row.sql);
      if (edge) {
        seen.add(row.ref);
        result.push(edge);
      }
    }
    return result;
  } catch {
    return;
  } finally {
    db?.close();
  }
}

parentPort.postMessage({ ready: true });
parentPort.postMessage({ edges: readAudit(workerData) });
