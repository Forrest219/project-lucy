const fs = require("fs");
const [connId, schema] = process.argv.slice(2);
const file = "/data/lucy/.ktx-ui/live-table-discovery.json";
const state = JSON.parse(fs.readFileSync(file, "utf8"));
const conn = state.connections && state.connections[connId];
if (!conn) { console.error("no connection entry", connId); process.exit(1); }
conn.schemas = conn.schemas || {};
conn.schemas[schema] = conn.schemas[schema] || {};
delete conn.schemas[schema].lastAttemptAt;
conn.schemas[schema].nextAttemptAt = null;
conn.schemas[schema].status = conn.schemas[schema].status === "paused" ? "paused" : "ok";
fs.writeFileSync(file, JSON.stringify(state, null, 2) + "\n");
console.log("forced due", connId, schema, JSON.stringify(conn.schemas[schema]));
