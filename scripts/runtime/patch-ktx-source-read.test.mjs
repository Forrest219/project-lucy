import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, stat, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createLucySourceReader } from './ktx-source-read.mjs';

test('installer pins the release and rejects absent, duplicate or altered anchors', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lucy-ktx-read-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dist = join(dir, 'dist');
  const target = join(dist, 'context/mcp/local-project-ports.js');
  await mkdir(join(dist, 'context/mcp'), { recursive: true });
  const anchor = "import { readLocalSlSource } from '../../context/sl/local-sl.js';";
  const caller = `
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
  assert.equal(install(), 0);
  const installed = await readFile(target, 'utf8');
  const adapter = join(dist, 'context/mcp/ktx-source-read.mjs');
  assert.equal((await stat(adapter)).mode & 0o777, 0o644);
  assert.deepEqual(await readFile(adapter), await readFile(new URL('./ktx-source-read.mjs', import.meta.url)));
  assert.match(installed, /lucy-source-read-v1/);
  assert.equal(install(), 0);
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
