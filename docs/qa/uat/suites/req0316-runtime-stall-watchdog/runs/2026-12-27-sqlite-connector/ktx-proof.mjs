import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import './order.cjs';
const root = '/usr/local/lib/node_modules/@kaelio/ktx';
const path = root + '/dist/connectors/sqlite/connector.js';
const { KtxSqliteScanConnector } = await import(path);
const Database = createRequire(path)('better-sqlite3');
const db = new Database('/tmp/orders.sqlite');
db.exec('CREATE TABLE orders(id INTEGER); INSERT INTO orders VALUES (1),(2),(3),(4),(5),(6)');
db.close();
writeFileSync('/tmp/diagstart', '');
const connectionId = 'fixture';
const connector = new KtxSqliteScanConnector({connectionId, connection: { driver:'sqlite', path:'/tmp/orders.sqlite' }});
const query = () => connector.executeReadOnly({connectionId, sql:'select count(*) as n from orders'}, {runId:'query'});
assert.deepEqual((await query()).rows, [[6]]);
let ok = 0, missing = 0;
await Promise.all(Array.from({length:6}, async () => {
  for(let i=0; i<8; i++) {
    try { assert.deepEqual((await query()).rows, [[6]]); ok++; }
    catch(e) {
      if (e.message !== 'SQLite read process exited before returning a result (code 0, signal null).') throw e;
      missing++;
    }
  }
}));
const events=readFileSync('/tmp/diag-order.ndjson','utf8').trim().split('\n').map(JSON.parse);
const exitFirst=events.filter(r=>r.event==='exit' && r.code===0 && events.findIndex(x=>x.event==='message'&&x.ordinal===r.ordinal)>events.indexOf(r)).length;
const summary = {sha256:createHash('sha256').update(readFileSync(path)).digest('hex'),ok,missing,
  forks:events.filter(r=>r.event==='fork').length, held:events.filter(r=>r.event==='held').length, exitFirst};
console.log(JSON.stringify(summary));
assert.equal(summary.forks,49);
assert.ok(exitFirst>=6);
assert.equal(missing,process.argv[2]==='before'?exitFirst:0);
