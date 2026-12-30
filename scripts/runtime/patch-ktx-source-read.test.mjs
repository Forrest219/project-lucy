import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, stat, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createLucySourceReader, createLucyComputableSources } from './ktx-source-read.mjs';

test('installer pins the release and rejects absent, duplicate or altered anchors', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lucy-ktx-read-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dist = join(dir, 'dist');
  const target = join(dist, 'context/mcp/local-project-ports.js');
  await mkdir(join(dist, 'context/mcp'), { recursive: true });
  const anchor = "import { readLocalSlSource } from '../../context/sl/local-sl.js';";
  const queryFile = join(dist, 'context/sl/local-query.js');
  await mkdir(join(dist, 'context/sl'), { recursive: true });
  const originalQuery = `async function loadComputableSources(project, connectionId) {
    const records = (await loadLocalSlSourceRecords(project, { connectionId })).filter((record) => record.source.table || record.source.sql);
    const knownSourceNames = new Set(records.map((record) => record.source.name));
    return records.map((record) => toResolvedWire(withResolvableJoinsOnly(record.source, knownSourceNames)));
}
export async function compileLocalSlQuery(project, options) {
  const connectionId = options.connectionId;
  const sources = await loadComputableSources(project, connectionId);
  return sources;
}`;
  await writeFile(queryFile, originalQuery);
  const caller = `
import { compileLocalSlQuery } from '../../context/sl/local-query.js';
async function query() {return await compileLocalSlQuery(project, {});}

const source = await readLocalSlSource(project, {});
return source ? { sourceName: source.name, yaml: source.yaml } : null;`;
  const install = () => spawnSync(process.execPath, [fileURLToPath(new URL('./patch-ktx-source-read.cjs', import.meta.url))],
    { env: { ...process.env, KTX_DIST_ROOT: dist }, encoding: 'utf8' }).status;
  const version = version => writeFile(join(dir, 'package.json'), JSON.stringify({ name: '@kaelio/ktx', version }));
  await version('0.16.1');
  await writeFile(target, anchor + caller);
  assert.notEqual(install(), 0);
  await version('0.16.0');
  for (const src of [caller, anchor, anchor + anchor + caller, anchor + caller.replace('source.yaml', 'source.extra')]) {
    await writeFile(target, src);
    assert.notEqual(install(), 0);
  }
  await writeFile(target, anchor + caller);
  for (const changed of [originalQuery.repeat(2), originalQuery.replace('record.source.table', 'record.source.extra'),
    originalQuery.replace('const sources =', 'let sources =')]) {
    await writeFile(queryFile, changed);
    assert.notEqual(install(), 0);
    assert.equal(await readFile(target, 'utf8'), anchor + caller);
  }
  await writeFile(queryFile, originalQuery);
  assert.equal(install(), 0);
  const installed = await readFile(target, 'utf8');
  const adapter = join(dist, 'context/mcp/ktx-source-read.mjs');
  assert.equal((await stat(adapter)).mode & 0o777, 0o644);
  assert.deepEqual(await readFile(adapter), await readFile(new URL('./ktx-source-read.mjs', import.meta.url)));
  assert.match(installed, /lucy-source-read-v1/);
  assert.match(installed, /compileLucyMcpSlQuery as compileLocalSlQuery/);
  const patched = await readFile(queryFile, 'utf8');
  assert.match(patched, /lucy-query-input-v1/);
  assert.equal(install(), 0);
  assert.equal(await readFile(queryFile, 'utf8'), patched);
  await writeFile(queryFile, patched.replace('loadMcpSources', 'broken'));
  assert.notEqual(install(), 0);
  await writeFile(queryFile, patched);
  assert.equal(await readFile(target, 'utf8'), installed);
  await writeFile(target, installed.replace('createLucySourceReader', 'broken'));
  assert.notEqual(install(), 0);
});

test('MCP reads use exact input, refresh on edits and never reuse a failed load', async () => {
  const files = new Map([['schema.yaml', 'x'.repeat(140000)], ['overlay.yaml', 'one']]);
  let builds = 0;
  let fail = false;
  const project = { fileStore: {
    listFiles: async () => ({ files: [...files.keys()] }),
    readFile: async p => { if (fail) throw Error('read failed'); return { content: files.get(p) }; }
  }};
  const read = createLucySourceReader({
    assertSafeConnectionId: id => { if (id === 'invalid') throw Error('bad id'); return id; },
    isSlYamlPath: p => p.endsWith('.yaml'), federated: 'fed',
    original: async () => 'original',
    load: async ({ fileStore }, { connectionId }) => {
      builds++;
      const names = (await fileStore.listFiles('semantic-layer/' + connectionId)).files;
      const v = (await fileStore.readFile('overlay.yaml')).content;
      if (v === 'bad') throw Error('parse failed');
      return ['a','b'].map(name => ({ name, yaml: connectionId + v + names.length }));
    }
  });
  const get = (sourceName = 'a', connectionId = 'c') => read(project, { connectionId, sourceName });
  assert.equal((await get()).yaml, 'cone2');
  assert.equal((await get('b')).name, 'b');
  assert.equal(await get('absent'), null);
  assert.equal(builds, 1);
  fail = true;
  await assert.rejects(get(), /read failed/);
  fail = false;
  files.set('overlay.yaml', 'two');
  assert.equal((await get()).yaml, 'ctwo2');
  files.set('new.yaml', 'extra');
  assert.equal((await get()).yaml, 'ctwo3');
  assert.equal((await get('a','other')).yaml, 'othertwo3');
  assert.equal(builds, 4);
  files.set('overlay.yaml', 'bad');
  await assert.rejects(get(), /parse failed/);
  await assert.rejects(get(), /parse failed/);
  assert.equal(builds, 6);
  assert.equal(await get('a','fed'), 'original');
  await assert.rejects(get('a','invalid'), /bad id/);
});

test('bounds, duplicates, project isolation and overlapping edits', async () => {
  const input = { connectionId: 'one', sourceName: 'source' };
  let files = ['s.yaml'];
  let content = 'small';
  let builds = 0;
  let duplicate = false;
  let expanded = false;
  const project = { fileStore: {
    listFiles: async () => ({ files }),
    readFile: async () => ({ content })
  }};
  let release;
  const paused = new Promise(resolve => { release = resolve; });
  let signal;
  const entered = new Promise(resolve => { signal = resolve; });
  const read = createLucySourceReader({
    assertSafeConnectionId: id => id, isSlYamlPath: () => true, federated: 'fed',
    original: async () => 'original',
    load: async ({ fileStore }) => {
      builds++;
      const { content: snapshot } = await fileStore.readFile('s.yaml');
      if (snapshot.startsWith('old')) {
        signal();
        await paused;
      }
      const row = { name: 'source', yaml: expanded ? 'a'.repeat(33 * 1024 * 1024) : snapshot.slice(0, 3) };
      return duplicate ? [row, row] : [row];
    }
  });
  const get = (scope = project) => read(scope, input);
  await get();
  await get();
  assert.equal(builds, 2);
  files = Array.from({ length: 4097 }, (_, i) => String(i));
  assert.equal(await get(), 'original');
  files = ['s.yaml'];
  content = 'a'.repeat(33 * 1024 * 1024);
  assert.equal(await get(), 'original');
  content = 'a'.repeat(140000);
  duplicate = true;
  await get();
  await get();
  assert.equal(builds, 4);
  duplicate = false;
  expanded = true;
  await get();
  await get();
  assert.equal(builds, 6);
  expanded = false;
  await get();
  await get();
  await get({ ...project });
  assert.equal(builds, 8);
  content = 'old' + content;
  const pending = get();
  await entered;
  content = 'new' + content.slice(3);
  assert.equal((await get()).yaml, 'new');
  release();
  assert.equal((await pending).yaml, 'old');
  assert.equal((await get()).yaml, 'new');
});

const directory = Array.from({ length: 3440 }, (_, i) => 's' + i + '.yaml');
const reader = overrides => createLucySourceReader({
  assertSafeConnectionId: id => id,
  isSlYamlPath: path => path.endsWith('.yaml'),
  federated: 'fed',
  original: async (_, { sourceName }) => 'fallback:' + sourceName,
  ...overrides
});

test('a burst of 96 distinct sources uses one bounded scan of 3440 files, including warm staggered calls', async () => {
  let lists = 0, reads = 0, active = 0, peak = 0, loads = 0;
  const project = { fileStore: {
    listFiles: async () => { lists++; return { files: [...directory].reverse() }; },
    readFile: async path => {
      reads++;
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return { content: path + 'x'.repeat(128) };
    }
  }};
  const read = reader({ load: async ({ fileStore }) => {
    loads++;
    const { files } = await fileStore.listFiles('semantic-layer/one');
    assert.deepEqual(files, [...directory].sort());
    return Promise.all(files.map(async name => ({ name, yaml: (await fileStore.readFile(name)).content })));
  }});
  const get = sourceName => read(project, { connectionId: 'one', sourceName });
  const names = directory.slice(0, 96);
  const rows = await Promise.all(names.map(get));
  assert.deepEqual(rows, names.map(name => ({ name, yaml: name + 'x'.repeat(128) })));
  assert.deepEqual({ lists, reads, loads }, { lists: 1, reads: 3440, loads: 1 });
  assert.ok(peak > 1 && peak <= 8);
  const first = get(names[0]);
  await new Promise(resolve => setTimeout(resolve, 2));
  const second = get(names[0]);
  const absent = get('absent');
  assert.notEqual(await first, await second);
  assert.equal(await absent, null);
  assert.deepEqual({ lists, reads, loads }, { lists: 2, reads: 6880, loads: 1 });
});

test('seal before listing and reading, queue behind two snapshots, then observe later edits', async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const listed = Promise.withResolvers();
  const reading = Promise.withResolvers();
  let lists = 0;
  let value = 'old';
  const project = { fileStore: {
    listFiles: async () => {
      if (++lists === 1) {
        listed.resolve();
        await first.promise;
        return { files: ['first.yaml'] };
      }
      return { files: ['s.yaml'] };
    },
    readFile: async path => {
      const content = path === 'first.yaml' ? 'first' : value;
      if (content === 'old') {
        reading.resolve();
        await second.promise;
      }
      return { content };
    }
  }};
  const read = reader({ load: async ({ fileStore }) => {
    const { files } = await fileStore.listFiles('semantic-layer/c');
    return [{ name: 's', yaml: (await fileStore.readFile(files[0])).content }];
  }});
  const get = () => read(project, { connectionId: 'c', sourceName: 's' });
  const a = get();
  await listed.promise;
  const b = get();
  await reading.promise;
  value = 'new';
  const c = get();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lists, 2);
  first.resolve();
  assert.equal((await a).yaml, 'first');
  assert.equal((await c).yaml, 'new');
  second.resolve();
  assert.equal((await b).yaml, 'old');
  assert.equal(lists, 3);
});

test('concurrent scopes, failures and fallback preserve caller-specific behavior', async () => {
  let mode = 'ok';
  let loads = 0;
  const scope = content => ({ fileStore: {
    listFiles: async () => {
      if (mode === 'list') throw Error('list failed');
      return { files: mode === 'duplicate' ? ['a.yaml', 'a.yaml'] : ['a.yaml'] };
    },
    readFile: async () => {
      if (mode === 'read') throw Error('read failed');
      return { content };
    }
  }});
  const read = reader({ load: async ({ fileStore }, { connectionId }) => {
    loads++;
    if (mode === 'load') throw Error('load failed');
    const { content } = await fileStore.readFile('a.yaml');
    return ['a', 'b'].map(name => ({ name, yaml: connectionId + content + name }));
  }});
  const p = scope('p'), q = scope('q');
  const get = (sourceName, project = p, connectionId = 'c') => read(project, { sourceName, connectionId });
  const rows = await Promise.all([get('a'), get('b'), get('a', q), get('b', p, 'd')]);
  assert.deepEqual(rows.map(r => r.yaml), ['cpa', 'cpb', 'cqa', 'dpb']);
  assert.equal(loads, 3);
  for (const failure of ['list', 'read', 'load']) {
    mode = failure;
    await Promise.all(['a', 'b'].map(name => assert.rejects(get(name), new RegExp(failure + ' failed'))));
    mode = 'ok';
    assert.equal((await get('a')).yaml, 'cpa');
  }
  mode = 'duplicate';
  assert.deepEqual(await Promise.all([get('a'), get('b')]), ['fallback:a', 'fallback:b']);
});

test('parallel reads keep sorted error/fallback precedence, drain a failed group and retry fresh', async () => {
  let mode = 'fallback';
  let reads = 0;
  const paths = directory.slice(0, 256).sort();
  const project = { fileStore: {
    listFiles: async () => ({ files: [...paths].reverse() }),
    readFile: async path => {
      reads++;
      if (path === paths[0]) {
        await new Promise(resolve => setImmediate(resolve));
        if (mode === 'fallback') return { content: null };
        if (mode === 'error') throw Error('first error');
      }
      if (path === paths[1] && mode !== 'ok') throw Error('second error');
      return { content: path };
    }
  }};
  const read = reader({ load: async ({ fileStore }) => {
    const { content } = await fileStore.readFile(paths[0]);
    return [{ name: 'a', yaml: content }];
  }});
  const get = sourceName => read(project, { connectionId: 'c', sourceName });
  assert.deepEqual(await Promise.all([get('a'), get('b')]), ['fallback:a', 'fallback:b']);
  assert.equal(reads, 8);
  mode = 'error';
  await Promise.all(['a', 'b'].map(name => assert.rejects(get(name), /first error/)));
  assert.equal(reads, 16);
  mode = 'ok';
  assert.equal((await get('a')).yaml, paths[0]);
  assert.equal(reads, 16 + paths.length);
});

test('oversize, malformed, federated and disabled reads share two original slots per project', async () => {
  const oversized = 'x'.repeat(32 * 1024 * 1024 + 1);
  const project = { fileStore: {
    listFiles: async dir => ({ files: dir.endsWith('/many')
      ? Array.from({ length: 4097 }, (_, i) => i + '.yaml')
      : [dir + '/one.yaml'] }),
    readFile: async path => ({ content: path.includes('/huge/') ? oversized
      : path.includes('/invalid/') ? null : 'small' })
  }};
  const gate = Promise.withResolvers();
  let active = 0, peak = 0, count = 0;
  const read = reader({
    original: async (scope, input) => {
      if (scope !== project) return 'other project';
      count++;
      peak = Math.max(peak, ++active);
      await gate.promise;
      active--;
      if (input.sourceName === '1') throw Error('original failed');
      if (input.sourceName === '2') return null;
      return input;
    },
    load: async () => [{ name: 'plain', yaml: 'ready' }]
  });
  const connections = ['many', 'huge', 'invalid', 'fed'];
  const inputs = Array.from({ length: 96 }, (_, i) => ({
    connectionId: connections[i % connections.length], sourceName: String(i)
  }));
  const requests = inputs.map(input => read(project, input));
  const previous = process.env.LUCY_DISABLE_SOURCE_READ_REUSE;
  try {
    process.env.LUCY_DISABLE_SOURCE_READ_REUSE = '1';
    inputs.push({ connectionId: 'disabled', sourceName: 'disabled' });
    requests.push(read(project, inputs.at(-1)));
  } finally {
    if (previous === undefined) delete process.env.LUCY_DISABLE_SOURCE_READ_REUSE;
    else process.env.LUCY_DISABLE_SOURCE_READ_REUSE = previous;
  }
  const outcomes = Promise.allSettled(requests);
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(active, 2);
    assert.equal(await read({ ...project }, inputs[0]), 'other project');
    assert.equal((await read(project, { connectionId: 'normal', sourceName: 'plain' })).yaml, 'ready');
  } finally {
    gate.resolve();
  }
  for (const [i, result] of (await outcomes).entries()) {
    if (i === 1) assert.match(result.reason.message, /original failed/);
    else assert.equal(result.value, i === 2 ? null : inputs[i]);
  }
  assert.deepEqual({ peak, active, count }, { peak: 2, active: 0, count: inputs.length });
});

test('a stale fallback never starts or looks like a missing source, even when its timer is delayed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  const gate = Promise.withResolvers();
  const started = [];
  const project = {};
  const read = reader({ original: async (_, input) => {
    started.push(input.sourceName);
    await gate.promise;
    return input.sourceName;
  }});
  const get = sourceName => read(project, { connectionId: 'fed', sourceName });
  const running = [get('a'), get('b')];
  const timedOut = { name: 'TimeoutError', message: /fallback queue timed out/ };
  const expired = assert.rejects(get('old'), timedOut);
  elapsed = 10_000;
  t.mock.timers.tick(10_000);
  await expired;
  // A wall of synchronous work can delay timer callbacks beyond the deadline.
  const delayed = assert.rejects(get('delayed'), timedOut);
  elapsed += 10_001;
  const fresh = get('fresh');
  assert.deepEqual(started, ['a', 'b']);
  gate.resolve();
  await delayed;
  assert.deepEqual(await Promise.all([...running, fresh]), ['a', 'b', 'fresh']);
  assert.deepEqual(started, ['a', 'b', 'fresh']);
});

test('MCP compiler input reuses only freshly verified complete projections with independent wire graphs', async () => {
  const files = new Map([['manifest.yaml', 'x'.repeat(140000)], ['overlay.yaml', 'old']]);
  let loads = 0, lists = 0, reads = 0;
  const project = { fileStore: {
    listFiles: async () => { lists++; return { files: [...files.keys()] }; },
    readFile: async path => { reads++; return { content: files.get(path) }; }
  }};
  const load = createLucyComputableSources({
    assertSafeConnectionId: id => id, isSlYamlPath: () => true, federated: 'fed',
    original: async ({ fileStore }, id) => {
      loads++;
      const names = (await fileStore.listFiles('semantic-layer/' + id)).files;
      const name = (await fileStore.readFile('overlay.yaml')).content;
      if (name === 'bad') throw Error('invalid overlay');
      return [{ name, id, joins: [{ to: 'other' }], names, flags: [undefined, NaN, -0] }];
    }
  });
  const query = (scope = project, id = 'db') => load(scope, id);
  const [a, b] = await Promise.all([query(), query()]);
  assert.deepEqual({ lists, reads, loads }, { lists: 1, reads: 2, loads: 1 });
  a[0].joins[0].to = 'changed';
  assert.equal(b[0].joins[0].to, 'other');
  assert.deepEqual(b[0].flags, [undefined, NaN, -0]);
  assert.deepEqual(await query(), b);
  assert.deepEqual({ lists, reads, loads }, { lists: 2, reads: 4, loads: 1 });
  files.set('overlay.yaml', 'new');
  assert.equal((await query())[0].name, 'new');
  files.set('other.yaml', 'xyz');
  assert.equal((await query())[0].names.length, 3);
  files.delete('other.yaml');
  assert.equal((await query())[0].names.length, 2);
  assert.equal(loads, 4);
  await query({ ...project });
  assert.equal((await query(project, 'other'))[0].id, 'other');
  assert.equal(loads, 6);
  files.set('overlay.yaml', 'bad');
  await assert.rejects(query(), /invalid overlay/);
  await assert.rejects(query(), /invalid overlay/);
  assert.equal(loads, 8);
});
