import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  saveProfile, loadProfile, listProfiles, removeProfile, installRuntime, repairLock,
} from '../scripts/lib/store.mjs';

async function fixture(t) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'lucy-connect-store-')));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  return { temp, state: path.join(temp, 'private state') };
}

const profile = (changes = {}) => ({
  endpoint: 'http://127.0.0.1:7879/mcp', token: 'private-test-credential-alpha',
  client: 'codex', serverName: 'lucy-work', state: 'configured', ...changes,
});
const code = (expected) => (error) => error?.code === expected;

test('persists isolated private profiles and only returns non-sensitive list metadata', async (t) => {
  const { state } = await fixture(t);
  const saved = await saveProfile(state, 'east', profile({ registration: { command: 'node', args: ['runtime.mjs', 'bridge', '--profile', 'east'] } }));
  assert.equal((await loadProfile(state, 'east')).token, profile().token);
  assert.equal((await fs.stat(state)).mode & 0o777, 0o700);
  assert.equal((await fs.stat(path.join(state, 'profiles'))).mode & 0o777, 0o700);
  assert.equal((await fs.stat(path.join(state, 'profiles/east.json'))).mode & 0o777, 0o600);
  const listed = await listProfiles(state);
  assert.deepEqual(listed, [{ name: 'east', endpoint: profile().endpoint, client: 'codex', serverName: 'lucy-work', state: 'configured' }]);
  assert.ok(!JSON.stringify(listed).includes(saved.token));
  assert.ok(!JSON.stringify(listed).includes(saved.revision));
  assert.ok(!JSON.stringify(listed).includes('registration'));
});

test('same configuration is idempotent and distinct instances or credentials require explicit replacement', async (t) => {
  const { state } = await fixture(t);
  const first = await saveProfile(state, 'work', profile());
  const again = await saveProfile(state, 'work', profile());
  assert.equal(again.revision, first.revision);
  await assert.rejects(saveProfile(state, 'work', profile({ endpoint: 'https://other.example/mcp' })), code('PROFILE_EXISTS'));
  await assert.rejects(saveProfile(state, 'work', profile({ token: 'other-private-credential' })), code('PROFILE_EXISTS'));
  assert.equal((await loadProfile(state, 'work')).token, first.token);
  const replaced = await saveProfile(state, 'work', profile({ token: 'other-private-credential' }), { replace: true, expectedRevision: first.revision });
  assert.notEqual(replaced.revision, first.revision);
  await assert.rejects(saveProfile(state, 'work', profile(), { replace: true, expectedRevision: first.revision }), code('PROFILE_CONFLICT'));
  assert.equal((await loadProfile(state, 'work')).token, 'other-private-credential');
});

test('concurrent same-name writers cannot silently replace one another', async (t) => {
  const { state } = await fixture(t);
  // Initialize the ownership marker before exercising the write lock.
  await saveProfile(state, 'seed', profile());
  const results = await Promise.allSettled([
    saveProfile(state, 'race', profile({ token: 'race-private-token-one' })),
    saveProfile(state, 'race', profile({ token: 'race-private-token-two' })),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.find((result) => result.status === 'rejected').reason.code, 'PROFILE_EXISTS');
  const winner = results.find((result) => result.status === 'fulfilled').value;
  assert.equal((await loadProfile(state, 'race')).token, winner.token);
  assert.equal((await fs.readdir(state)).some((name) => name.includes('.tmp') || name === '.write.lock'), false);
});

test('concurrent first-time initialization retains a valid ownership marker', async (t) => {
  const { state } = await fixture(t);
  const results = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => saveProfile(state, `profile-${i}`, profile())));
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 5, results.filter((r) => r.status === 'rejected').map((r) => r.reason.code).join(','));
  assert.equal((await listProfiles(state)).length, 5);
});

test('independent profiles do not reuse credentials and removal preserves other profiles and runtime', async (t) => {
  const { temp, state } = await fixture(t);
  const a = await saveProfile(state, 'east', profile());
  await saveProfile(state, 'west', profile({ token: 'private-test-credential-west' }));
  const source = path.join(temp, 'source');
  await fs.mkdir(path.join(source, 'scripts'), { recursive: true });
  await fs.writeFile(path.join(source, 'scripts/run.mjs'), 'export const fixture = true;\n');
  const runtime = await installRuntime(state, source, { files: ['scripts/run.mjs'] });
  await assert.rejects(removeProfile(state, 'east', { expectedRevision: 'stale' }), code('PROFILE_CONFLICT'));
  assert.equal(await removeProfile(state, 'east', { expectedRevision: a.revision }), true);
  assert.equal(await removeProfile(state, 'east'), false);
  assert.equal((await loadProfile(state, 'west')).token, 'private-test-credential-west');
  assert.equal(await fs.readFile(path.join(runtime.runtimeDir, 'scripts/run.mjs'), 'utf8'), 'export const fixture = true;\n');
});

test('rejects traversal names, credential-bearing URLs, invalid states and metadata leakage', async (t) => {
  const { state } = await fixture(t);
  for (const name of ['../escape', '/absolute', 'UPPER', 'bad_name', '']) {
    await assert.rejects(saveProfile(state, name, profile()), code('INVALID_NAME'));
  }
  await assert.rejects(saveProfile(state, 'work', profile({ endpoint: 'https://user:password@example.test/mcp' })), code('INVALID_PROFILE'));
  await assert.rejects(saveProfile(state, 'work', profile({ endpoint: 'https://example.test/mcp?token=private' })), code('INVALID_PROFILE'));
  await assert.rejects(saveProfile(state, 'work', profile({ state: 'query_verified' })), code('INVALID_STATE'));
  await assert.rejects(saveProfile(state, 'work', profile({ registration: { args: [profile().token] } })), code('INVALID_PROFILE'));
  await assert.rejects(saveProfile(state, 'work', profile({ registration: { clientConfig: { Authorization: 'private' } } })), code('INVALID_PROFILE'));
  assert.equal(await listProfiles(state).then((x) => x.length), 0);
});

test('does not follow root, directory or profile symlinks', async (t) => {
  const { temp, state } = await fixture(t);
  await saveProfile(state, 'work', profile());
  await fs.symlink(state, path.join(temp, 'root-link'));
  await assert.rejects(loadProfile(path.join(temp, 'root-link'), 'work'), code('UNSAFE_PATH'));
  const outside = path.join(temp, 'outside.json');
  await fs.writeFile(outside, 'outside must remain unchanged', { mode: 0o600 });
  await fs.symlink(outside, path.join(state, 'profiles/linked.json'));
  await assert.rejects(loadProfile(state, 'linked'), code('UNSAFE_PATH'));
  await assert.rejects(saveProfile(state, 'linked', profile(), { replace: true }), code('UNSAFE_PATH'));
  await assert.rejects(removeProfile(state, 'linked'), code('UNSAFE_PATH'));
  assert.equal(await fs.readFile(outside, 'utf8'), 'outside must remain unchanged');
  await fs.unlink(path.join(state, 'profiles/linked.json'));
  await fs.rename(path.join(state, 'profiles'), path.join(temp, 'moved-profiles'));
  await fs.symlink(path.join(temp, 'moved-profiles'), path.join(state, 'profiles'));
  await assert.rejects(saveProfile(state, 'other', profile()), code('UNSAFE_PATH'));
});

test('refuses insecure files and unowned directories without revealing their contents', async (t) => {
  const { temp, state } = await fixture(t);
  await saveProfile(state, 'work', profile());
  await fs.chmod(path.join(state, 'profiles/work.json'), 0o644);
  await assert.rejects(loadProfile(state, 'work'), (error) => error.code === 'UNSAFE_PERMISSIONS' && !error.message.includes(profile().token));
  const unrelated = path.join(temp, 'unrelated');
  await fs.mkdir(unrelated, { mode: 0o700 });
  await fs.writeFile(path.join(unrelated, 'personal.txt'), 'keep this');
  await assert.rejects(saveProfile(unrelated, 'work', profile()), code('UNOWNED_DIRECTORY'));
  assert.equal(await fs.readFile(path.join(unrelated, 'personal.txt'), 'utf8'), 'keep this');
  const publicUnrelated = path.join(temp, 'existing-public-directory');
  await fs.mkdir(publicUnrelated, { mode: 0o755 });
  await fs.writeFile(path.join(publicUnrelated, 'personal.txt'), 'also keep this');
  await assert.rejects(saveProfile(publicUnrelated, 'work', profile()), code('UNSAFE_PERMISSIONS'));
  assert.equal((await fs.stat(publicUnrelated)).mode & 0o777, 0o755);
  assert.deepEqual(await fs.readdir(publicUnrelated), ['personal.txt']);
});

test('lock contention and invalid replacement leave a complete original profile', async (t) => {
  const { state } = await fixture(t);
  const original = await saveProfile(state, 'work', profile());
  const before = await fs.readFile(path.join(state, 'profiles/work.json'));
  await fs.writeFile(path.join(state, '.write.lock'), 'another task', { mode: 0o600 });
  await assert.rejects(saveProfile(state, 'work', profile({ token: 'replacement-private-token' }), { replace: true, lockTimeoutMs: 30 }), code('STORE_BUSY'));
  assert.deepEqual(await fs.readFile(path.join(state, 'profiles/work.json')), before);
  await fs.unlink(path.join(state, '.write.lock'));
  await assert.rejects(saveProfile(state, 'work', profile({ state: 'tools_ready' }), { replace: true }), code('INVALID_STATE'));
  assert.equal((await loadProfile(state, 'work')).revision, original.revision);
  assert.ok(!(await fs.readdir(path.join(state, 'profiles'))).some((name) => name.endsWith('.tmp')));
});

test('unrecognized profile ownership cannot be removed', async (t) => {
  const { state } = await fixture(t);
  await saveProfile(state, 'seed', profile());
  const unowned = path.join(state, 'profiles/unowned.json');
  await fs.writeFile(unowned, JSON.stringify({ owner: 'somebody-else', token: 'never-display-this' }), { mode: 0o600 });
  await assert.rejects(removeProfile(state, 'unowned'), code('INVALID_OWNER'));
  assert.ok(await fs.stat(unowned));
});

test('runtime is independently copied, versioned and remains usable after source removal', async (t) => {
  const { temp, state } = await fixture(t);
  const source = path.join(temp, 'skill');
  await fs.mkdir(path.join(source, 'scripts/lib'), { recursive: true });
  await fs.writeFile(path.join(source, 'scripts/main.mjs'), "import { value } from './lib/example.mjs'; console.log(value);\n");
  await fs.writeFile(path.join(source, 'scripts/lib/example.mjs'), 'export const value = 42;\n');
  const first = await installRuntime(state, source, { version: '0.1.0', files: ['scripts/main.mjs', 'scripts/lib/example.mjs'] });
  const again = await installRuntime(state, source, { version: '0.1.0', files: ['scripts/lib/example.mjs', 'scripts/main.mjs'] });
  assert.deepEqual(again, first);
  assert.equal((await fs.stat(first.runtimeDir)).mode & 0o777, 0o700);
  assert.equal((await fs.stat(path.join(first.runtimeDir, 'scripts/main.mjs'))).mode & 0o777, 0o600);
  await fs.rm(source, { recursive: true });
  assert.equal(await fs.readFile(path.join(first.runtimeDir, 'scripts/lib/example.mjs'), 'utf8'), 'export const value = 42;\n');
});

test('runtime refuses source symlinks, traversal and corrupt installed copies', async (t) => {
  const { temp, state } = await fixture(t);
  const source = path.join(temp, 'skill');
  await fs.mkdir(path.join(source, 'scripts'), { recursive: true });
  await fs.writeFile(path.join(source, 'scripts/main.mjs'), 'export const value = 42;\n');
  const runtime = await installRuntime(state, source, { files: ['scripts/main.mjs'] });
  await fs.writeFile(path.join(runtime.runtimeDir, 'scripts/main.mjs'), 'tampered\n', { mode: 0o600 });
  await assert.rejects(installRuntime(state, source, { files: ['scripts/main.mjs'] }), code('RUNTIME_CORRUPT'));
  assert.equal(await fs.readFile(path.join(runtime.runtimeDir, 'scripts/main.mjs'), 'utf8'), 'tampered\n');
  await assert.rejects(installRuntime(state, source, { files: ['../escape.mjs'] }), code('UNSAFE_PATH'));
  await fs.symlink(path.join(source, 'scripts/main.mjs'), path.join(source, 'scripts/link.mjs'));
  await assert.rejects(installRuntime(state, source, { files: ['scripts/link.mjs'] }), code('UNSAFE_PATH'));
});

async function exitedChildLock(state) {
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e',
    "import fs from 'node:fs'; fs.writeFileSync(process.argv[1], JSON.stringify({owner:'lucy-connect',pid:process.pid})+'\\n',{mode:0o600});",
    path.join(state, '.write.lock')]);
}

test('explicit repair removes a proven exited child lock and preserves profiles and runtime', async (t) => {
  const { state } = await fixture(t);
  const original = await saveProfile(state, 'work', profile());
  const before = await fs.readFile(path.join(state, 'profiles/work.json'));
  await exitedChildLock(state);
  await assert.rejects(saveProfile(state, 'other', profile(), { lockTimeoutMs: 15 }), code('STORE_BUSY'));
  assert.deepEqual(await repairLock(state), { repaired: true });
  assert.deepEqual(await fs.readFile(path.join(state, 'profiles/work.json')), before);
  assert.equal((await loadProfile(state, 'work')).revision, original.revision);
  await saveProfile(state, 'other', profile({ token: 'new-profile-private-token' }));
  assert.equal((await listProfiles(state)).length, 2);
  assert.deepEqual(await repairLock(state), { repaired: false });
  assert.equal((await fs.readdir(state)).some((name) => name === '.repair.lock' || name.includes('quarantine')), false);
});

test('repair refuses an alive process, malformed or unknown ownership without revealing records', async (t) => {
  const { state } = await fixture(t);
  await saveProfile(state, 'work', profile());
  const lock = path.join(state, '.write.lock');
  const alive = JSON.stringify({ owner: 'lucy-connect', pid: process.pid });
  await fs.writeFile(lock, alive, { mode: 0o600 });
  await assert.rejects(repairLock(state), code('LOCK_OWNER_ALIVE'));
  assert.equal(await fs.readFile(lock, 'utf8'), alive);
  for (const record of ['damaged-lock-private-string', JSON.stringify({ owner: 'someone-else', pid: 1 }), JSON.stringify({ owner: 'lucy-connect', pid: -1 })]) {
    await fs.writeFile(lock, record, { mode: 0o600 });
    await assert.rejects(repairLock(state), (error) => {
      assert.equal(error.code, 'LOCK_OWNER_UNVERIFIED');
      assert.ok(!error.message.includes(record));
      return true;
    });
    assert.equal(await fs.readFile(lock, 'utf8'), record);
  }
  assert.equal((await fs.readdir(state)).includes('.repair.lock'), false);
});

test('repair rejects symlink or insecure locks and respects another repair coordinator', async (t) => {
  const { temp, state } = await fixture(t);
  await saveProfile(state, 'work', profile());
  const lock = path.join(state, '.write.lock');
  const outside = path.join(temp, 'outside-lock');
  await fs.writeFile(outside, 'outside remains', { mode: 0o600 });
  await fs.symlink(outside, lock);
  await assert.rejects(repairLock(state), code('UNSAFE_PATH'));
  assert.equal(await fs.readFile(outside, 'utf8'), 'outside remains');
  await fs.unlink(lock);
  await exitedChildLock(state);
  await fs.chmod(lock, 0o644);
  await assert.rejects(repairLock(state), code('UNSAFE_PERMISSIONS'));
  await fs.chmod(lock, 0o600);
  const bytes = await fs.readFile(lock);
  await fs.writeFile(path.join(state, '.repair.lock'), JSON.stringify({ owner: 'lucy-connect', pid: process.pid }), { mode: 0o600 });
  await assert.rejects(repairLock(state), code('STORE_REPAIR_BUSY'));
  assert.deepEqual(await fs.readFile(lock), bytes);
  assert.ok(await fs.stat(path.join(state, '.repair.lock')));
});

test('repair quarantines the stale inode and does not unlink a newly created writer lock', async (t) => {
  const { state } = await fixture(t);
  await saveProfile(state, 'work', profile());
  await exitedChildLock(state);
  const newOwner = JSON.stringify({ owner: 'lucy-connect', pid: process.pid });
  // Inject the real competing write immediately after the real atomic rename;
  // no timing or filesystem watcher quota is needed to exercise this window.
  const originalRename = fs.rename;
  fs.rename = async (source, destination) => {
    await originalRename(source, destination);
    if (source === path.join(state, '.write.lock') && path.basename(destination).startsWith('.write.lock.quarantine-')) {
      await fs.writeFile(path.join(state, '.write.lock'), newOwner, { flag: 'wx', mode: 0o600 });
    }
  };
  let result;
  try { result = await repairLock(state); }
  finally { fs.rename = originalRename; }
  assert.deepEqual(result, { repaired: true });
  assert.equal(await fs.readFile(path.join(state, '.write.lock'), 'utf8'), newOwner);
  await assert.rejects(repairLock(state), code('LOCK_OWNER_ALIVE'));
});

test('client namespace is persisted only as an absolute private metadata path and not listed', async (t) => {
  const { state, temp } = await fixture(t);
  const namespace = path.join(temp, 'client/config.toml');
  const saved = await saveProfile(state, 'work', profile({ clientNamespace: namespace }));
  assert.equal(saved.clientNamespace, namespace);
  assert.equal((await loadProfile(state, 'work')).clientNamespace, namespace);
  assert.ok(!JSON.stringify(await listProfiles(state)).includes(namespace));
  await assert.rejects(saveProfile(state, 'other', profile({ clientNamespace: 'relative-config.toml' })), code('INVALID_PROFILE'));
});
