import fs from "node:fs";
import path from "node:path";
import Database from "/app/webui/node_modules/better-sqlite3/lib/index.js";

const SEMANTIC_DIR = "/data/lucy/config/semantic-layer/demo-mysql";
const AUDIT_DB = "/data/lucy/.ktx-ui/audit.sqlite";
const NUM_SOURCES = Number(process.env.RCA_NUM_SOURCES || 3400);
const NUM_ACCESS_ROWS = Number(process.env.RCA_NUM_ACCESS_ROWS || 120000);
const NUM_TRACE_ROWS = Number(process.env.RCA_NUM_TRACE_ROWS || 120000);
const AGENT_ID = process.env.RCA_AGENT_ID || "rca-agent";

console.log(`[seed] Starting scale fixture: sources=${NUM_SOURCES}, access_log=${NUM_ACCESS_ROWS}, trace_events=${NUM_TRACE_ROWS}, agent=${AGENT_ID}`);

// 1. Seed 3,400 semantic YAML overlays (~5KB each => ~17MB total, exceeding 16MiB LRU cap just like 3,400-source prod)
const t0 = Date.now();
fs.mkdirSync(SEMANTIC_DIR, { recursive: true });
const colsBlock = Array.from({ length: 24 }, (_, c) =>
  `  - name: col_${c}\n    type: ${c % 2 === 0 ? "number" : "string"}\n    descriptions:\n      ai: "Synthetic enterprise business column ${c} with detailed governance metadata and metric lineage description for realistic 3400-source YAML scale"`
).join("\n");
const measuresBlock = Array.from({ length: 6 }, (_, m) =>
  `  - name: metric_${m}\n    expr: "sum(col_${m * 2})"\n    description: "Aggregated KPI measure ${m} for scale benchmark"`
).join("\n");

let writtenFiles = 0;
let totalBytes = 0;
for (let i = 0; i < NUM_SOURCES; i++) {
  const name = `scale_tbl_${String(i).padStart(4, "0")}`;
  const filePath = path.join(SEMANTIC_DIR, `${name}.yaml`);
  const content = [
    `name: ${name}`,
    `grain:`,
    `  - col_0`,
    `columns:`,
    colsBlock,
    `measures:`,
    measuresBlock,
    `segments:`,
    `  - name: active_rows`,
    `    expr: "col_0 > 0"`,
    `    description: "Active business rows"`,
    ""
  ].join("\n");
  fs.writeFileSync(filePath, content, "utf8");
  writtenFiles++;
  totalBytes += Buffer.byteLength(content);
}
console.log(`[seed] Semantic YAMLs: written=${writtenFiles}, totalBytes=${(totalBytes / 1024 / 1024).toFixed(2)} MiB in ${Date.now() - t0}ms`);

// 2. Seed audit.sqlite with realistic 30-day access_log + trace_events + evidence_events
const t1 = Date.now();
const db = new Database(AUDIT_DB);
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");

const accessCols = db.prepare("PRAGMA table_info(access_log)").all().map((r) => r.name);
console.log(`[seed] access_log columns count: ${accessCols.length}`);

const existingAccess = db.prepare("SELECT COUNT(*) AS c FROM access_log WHERE user_id = ?").get(AGENT_ID).c;
if (existingAccess < NUM_ACCESS_ROWS) {
  const toInsert = NUM_ACCESS_ROWS - existingAccess;
  const nowMs = Date.now();
  const spanMs = 28 * 24 * 3600 * 1000;
  const insertAccess = db.prepare(`
    INSERT INTO access_log (
      ts, user_id, tool, outcome, duration_ms, args_summary, tables,
      lucy_session_id, client, response_bytes, request_id, trace_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const payloadArgs = JSON.stringify({
    measures: [{ expr: "SUM(orders.amount)", name: "total_amount" }],
    dimensions: [{ field: "orders.region" }, { field: "orders.status" }],
    limit: 1000,
    note: "x".repeat(400)
  });
  const tablesJson = JSON.stringify(["dataforai.orders"]);
  const batchSize = 5000;
  const runBatch = db.transaction((startIdx, count) => {
    for (let k = 0; k < count; k++) {
      const idx = startIdx + k;
      const ts = new Date(nowMs - spanMs + Math.floor((idx / toInsert) * spanMs)).toISOString();
      const sess = `sess_rca_${Math.floor(idx / 8)}`;
      insertAccess.run(
        ts,
        AGENT_ID,
        "lucy_query",
        "ok",
        120 + (idx % 300),
        payloadArgs,
        tablesJson,
        sess,
        "rca-monitor",
        4096,
        `req_rca_${idx}`,
        `trace_rca_${idx}`
      );
    }
  });
  for (let i = 0; i < toInsert; i += batchSize) {
    runBatch(i, Math.min(batchSize, toInsert - i));
  }
  console.log(`[seed] Inserted ${toInsert} access_log rows in ${Date.now() - t1}ms`);
} else {
  console.log(`[seed] access_log already has ${existingAccess} rows for ${AGENT_ID}`);
}

const t2 = Date.now();
const existingTrace = db.prepare("SELECT COUNT(*) AS c FROM trace_events").get().c;
if (existingTrace < NUM_TRACE_ROWS) {
  const toInsert = NUM_TRACE_ROWS - existingTrace;
  const nowMs = Date.now();
  const spanMs = 28 * 24 * 3600 * 1000;
  const insertTrace = db.prepare(`
    INSERT INTO trace_events (
      trace_id, session_id, turn_id, span_id, parent_span_id, span_type,
      actor_kind, actor_id, status, started_at, ended_at, request_id,
      policy_decision_json, artifact_hashes_json, metadata_json, created_at
    ) VALUES (?, ?, NULL, ?, NULL, 'mcp_tools_call', 'agent', ?, 'ok', ?, ?, ?, '{}', '[]', ?, ?)
  `);
  const insertEv = db.prepare(`
    INSERT INTO evidence_events (
      trace_event_id, trace_id, evidence_kind, evidence_ref, evidence_version,
      evidence_hash, relation, reviewer_json, metadata_json, created_at
    ) VALUES (?, ?, 'source', 'demo-mysql.orders', '1', 'abc123', 'cited', NULL, '{}', ?)
  `);
  const metaJson = JSON.stringify({ tool: "lucy_query", pad: "p".repeat(600) });
  const batchSize = 5000;
  const runBatch = db.transaction((startIdx, count) => {
    for (let k = 0; k < count; k++) {
      const idx = startIdx + k;
      const ts = new Date(nowMs - spanMs + Math.floor((idx / toInsert) * spanMs)).toISOString();
      const tid = `trace_rca_${idx}`;
      const info = insertTrace.run(tid, `sess_rca_${Math.floor(idx / 8)}`, `span_${idx}`, AGENT_ID, ts, ts, `req_${idx}`, metaJson, ts);
      insertEv.run(info.lastInsertRowid, tid, ts);
    }
  });
  for (let i = 0; i < toInsert; i += batchSize) {
    runBatch(i, Math.min(batchSize, toInsert - i));
  }
  console.log(`[seed] Inserted ${toInsert} trace_events + evidence_events in ${Date.now() - t2}ms`);
} else {
  console.log(`[seed] trace_events already has ${existingTrace} rows`);
}

db.pragma("wal_checkpoint(TRUNCATE)");
db.close();
const stat = fs.statSync(AUDIT_DB);
console.log(`[seed] Done! audit.sqlite size = ${(stat.size / 1024 / 1024).toFixed(2)} MiB`);
