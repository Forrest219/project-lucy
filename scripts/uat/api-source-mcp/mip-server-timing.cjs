// Feed this file to node on stdin in the isolated MIP container only.
// Keep request IDs private and avoid selecting arguments, rows, usernames or reasons.
const { createHash } = require("node:crypto");
const Database = require("/app/webui/node_modules/better-sqlite3");
const db = new Database("/data/lucy/.ktx-ui/audit.sqlite", {readonly:true, fileMustExist:true});
try {
  const rows = db.prepare(`
    SELECT a.id, a.ts, a.rpc_request_id AS rpc, a.tool, a.duration_ms AS total,
           json_extract(a.timeout_diagnostics_json,'$.stage_timings.ingress_to_dispatch_ms') AS ingress,
           json_extract(a.timeout_diagnostics_json,'$.stage_timings.upstream_roundtrip_ms') AS upstream,
           json_extract(a.timeout_diagnostics_json,'$.stage_timings.dispatch_to_first_byte_ms') AS firstByte,
           json_extract(a.timeout_diagnostics_json,'$.stage_timings.total_ms') AS diag,
           json_array_length(a.timeout_diagnostics_json,'$.attempts') AS attempts,
           s.stage, s.started_at_ms AS start, s.duration_ms AS elapsed
    FROM access_log AS a LEFT JOIN access_trace_span AS s ON a.id=s.access_log_id
    WHERE a.rpc_request_id IS NOT NULL AND a.rpc_request_id <> ''
    ORDER BY a.id,s.seq`).all();
  const timings = new Map();
  const startById = new Map(rows.filter(r => r.stage === "admission").map(r => [r.id,r.start]));
  for (const {id,ts,rpc,tool,total,stage,start,elapsed,ingress,upstream,firstByte,diag,attempts} of rows) {
    if (!timings.has(id)) timings.set(id, {
      key:createHash("sha256").update(String(rpc)).digest("hex"), ts:Date.parse(ts), ms:total,
      diagMs:Number.isFinite(diag) ? diag : null, attempts:Number.isInteger(attempts) ? attempts : null,
      ingressMs:Number.isFinite(ingress) ? ingress : null, upstreamMs:Number.isFinite(upstream) ? upstream : null,
      firstByteMs:Number.isFinite(firstByte) ? firstByte : null,
      tool:/^[a-zA-Z0-9_/.:-]{1,80}$/.test(tool) ? tool : null, spans:[]
    });
    if (stage !== null) timings.get(id).spans.push({stage,ms:elapsed,offsetMs:startById.has(id) ? start-startById.get(id) : null});
  }
  process.stdout.write(JSON.stringify([...timings.values()])+"\n");
} finally { db.close(); }
