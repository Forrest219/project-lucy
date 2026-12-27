// Diagnostic only. Load the caller's installed connector, replace only the child transport.
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const path = resolve(process.argv[2], 'dist/connectors/sqlite/connector.js');
const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
const { KtxSqliteScanConnector } = await import(pathToFileURL(path).href);
const connectionId = 'fixture';
async function replay(order) {
  const signal = new AbortController();
  const child = new EventEmitter();
  const kills = [];
  child.exitCode = child.signalCode = null;
  child.kill = s => kills.push(s);
  child.send = () => {
    for (const event of order) {
      switch (event) {
        case 'exit0': child.emit('exit', child.exitCode = 0, null); break;
        case 'exit1': child.emit('exit', child.exitCode = 1, null); break;
        case 'signal': child.emit('exit', null, child.signalCode = 'SIGTERM'); break;
        case 'abort': signal.abort(); break;
        case 'ok': child.emit('message', { ok: true, headers: ['n'], rows: [{ n: 6 }], totalRows: 1 }); break;
        case 'error': child.emit('message', { ok: false, message: 'fixture error' }); break;
        case 'close': child.emit('close', child.exitCode, child.signalCode); break;
        default: throw new Error(event);
      }
    }
  };
  let spawns = 0;
  const connector = new KtxSqliteScanConnector({
    connectionId, connection: { driver: 'sqlite', path: 'unused.sqlite' },
    spawnReadQueryChild() { spawns++; return child; },
  });
  const result = await connector.executeReadOnly({ connectionId, sql: 'SELECT 6 AS n', maxRows: 1 },
    { signal: signal.signal }).then(({ rows }) => ({ rows }), e => ({ error: e.message }));
  assert.equal(spawns, 1);
  return { order, ...result, kills };
}
const results = [];
for (const events of [
  'ok exit0 close', 'exit0 ok close', 'error exit0 close', 'exit0 error close',
  'exit0 close', 'exit1 ok close', 'signal ok close', 'abort ok exit0 close',
]) results.push(await replay(events.split(' ')));
console.log(JSON.stringify({ sha256, results }, null, 2));
