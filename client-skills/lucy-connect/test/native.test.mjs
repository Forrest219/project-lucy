import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { addConnection, removeConnection, replaceConnection, matchesRegistration, inspectConnection, clientVersion } from '../scripts/lib/native.mjs';

const oldRegistration = { command: '/usr/local/bin/node', args: ['/private/old/runtime.mjs', 'bridge', '--profile', 'work'] };
const newRegistration = { command: '/usr/local/bin/node', args: ['/private/new/runtime.mjs', 'bridge', '--profile', 'work'] };
const clone = (value) => JSON.parse(JSON.stringify(value));
const codexEntry = (name, registration) => ({
  name, enabled: true, disabled_reason: null,
  transport: { type: 'stdio', ...clone(registration), env: null, env_vars: [], cwd: null },
  startup_timeout_sec: null, tool_timeout_sec: null, auth_status: 'unsupported',
});
const claudeEntry = (registration) => ({ type: 'stdio', ...clone(registration), env: {} });
const code = (expected) => (error) => error?.code === expected;

function fakeClient(client, options = {}) {
  const entries = new Map();
  const calls = [];
  const shape = (name, registration) => client === 'codex' ? codexEntry(name, registration) : claudeEntry(registration);
  const config = {
    readConfig: async () => ({ customUserField: { keep: true }, mcpServers: Object.fromEntries(entries) }),
    env: { CLAUDE_CONFIG_DIR: '/private/isolated-claude-test' },
    run: async (targetClient, args) => {
      assert.equal(targetClient, client);
      calls.push([...args]);
      if (args[0] === '--version') return { stdout: 'client 1.2.3' };
      if (args[1] === 'list') return { stdout: JSON.stringify([...entries.values()]) };
      if (args[1] === 'remove') {
        const name = args.at(-1);
        entries.delete(name);
        await options.afterRemove?.({ entries, name, shape });
        return { stdout: 'removed' };
      }
      if (args[1] === 'add') {
        const separator = args.indexOf('--');
        const name = args[separator - 1];
        const registration = { command: args[separator + 1], args: args.slice(separator + 2) };
        await options.beforeAdd?.({ entries, name, registration, shape });
        entries.set(name, shape(name, registration));
        await options.afterAdd?.({ entries, name, registration, shape });
        return { stdout: 'added' };
      }
      throw new Error('unexpected fake native operation');
    },
  };
  return { entries, calls, shape, config };
}

test('ownership checks include nested Codex transport fields and meaningful top-level edits', () => {
  const original = codexEntry('lucy-work', oldRegistration);
  assert.equal(matchesRegistration(original, oldRegistration), true);
  for (const mutate of [
    (entry) => { entry.transport.custom_flag = true; },
    (entry) => { entry.transport.custom_flag = null; },
    (entry) => { entry.transport.env = { KEEP_USER_ENV: 'value' }; },
    (entry) => { entry.transport.env_vars = ['KEEP_USER_ENV']; },
    (entry) => { entry.transport.cwd = '/user/project'; },
    (entry) => { entry.enabled = false; },
    (entry) => { entry.disabled_reason = 'user choice'; },
    (entry) => { entry.startup_timeout_sec = 40; },
    (entry) => { entry.enabled_tools = ['user-selected']; },
    (entry) => { entry.transport.args.push('--user-change'); },
  ]) {
    const changed = clone(original); mutate(changed);
    assert.equal(matchesRegistration(changed, oldRegistration), false);
  }
  assert.equal(matchesRegistration(claudeEntry(oldRegistration), oldRegistration), true);
  assert.equal(matchesRegistration({ ...claudeEntry(oldRegistration), custom: true }, oldRegistration), false);
  assert.equal(matchesRegistration({ ...claudeEntry(oldRegistration), cwd: null }, oldRegistration), false);
});

for (const client of ['codex', 'claude-code']) {
  test(`${client}: add/reuse/remove preserve unrelated connections and reject edited owned entries`, async () => {
    const fake = fakeClient(client);
    fake.entries.set('other', fake.shape('other', { command: 'other-client', args: ['keep'] }));
    assert.deepEqual(await addConnection(client, 'lucy-work', oldRegistration, fake.config), { reused: false });
    assert.deepEqual(await addConnection(client, 'lucy-work', oldRegistration, fake.config), { reused: true });
    const own = fake.entries.get('lucy-work');
    (own.transport || own).customUserFlag = true;
    await assert.rejects(removeConnection(client, 'lucy-work', oldRegistration, fake.config), code('CONNECTION_CONFLICT'));
    assert.equal(fake.entries.has('lucy-work'), true);
    delete (own.transport || own).customUserFlag;
    assert.deepEqual(await removeConnection(client, 'lucy-work', oldRegistration, fake.config), { absent: true });
    assert.equal(fake.entries.has('other'), true);
  });

  test(`${client}: replacement updates only the matching owned connection`, async () => {
    const fake = fakeClient(client);
    fake.entries.set('lucy-work', fake.shape('lucy-work', oldRegistration));
    fake.entries.set('other', fake.shape('other', { command: 'other-client', args: ['keep'] }));
    assert.deepEqual(await replaceConnection(client, 'lucy-work', oldRegistration, newRegistration, fake.config), { reused: false, replaced: true });
    assert.equal(matchesRegistration(fake.entries.get('lucy-work'), newRegistration), true);
    assert.equal(fake.entries.has('other'), true);
    await assert.rejects(replaceConnection(client, 'lucy-work', oldRegistration, newRegistration, fake.config), code('CONNECTION_CONFLICT'));
  });

  test(`${client}: failed new registration restores the old connection without reflecting native output`, async () => {
    const secret = 'native-output-secret-must-not-leak';
    const fake = fakeClient(client, { beforeAdd: ({ registration }) => {
      if (registration.args[0].includes('/new/')) throw Object.assign(new Error(secret), { stdout: secret, stderr: secret });
    } });
    fake.entries.set('lucy-work', fake.shape('lucy-work', oldRegistration));
    await assert.rejects(replaceConnection(client, 'lucy-work', oldRegistration, newRegistration, fake.config), (error) => {
      assert.equal(error.code, 'REGISTRATION_FAILED_ROLLED_BACK');
      assert.ok(!error.message.includes(secret));
      return true;
    });
    assert.equal(matchesRegistration(fake.entries.get('lucy-work'), oldRegistration), true);
  });

  test(`${client}: an intervening external same-name connection is never removed for rollback`, async () => {
    const external = { command: 'user-new-server', args: ['keep-me'] };
    const fake = fakeClient(client, { afterRemove: ({ entries, name, shape }) => entries.set(name, shape(name, external)) });
    fake.entries.set('lucy-work', fake.shape('lucy-work', oldRegistration));
    await assert.rejects(replaceConnection(client, 'lucy-work', oldRegistration, newRegistration, fake.config), code('CONNECTION_CONFLICT'));
    assert.equal(matchesRegistration(fake.entries.get('lucy-work'), external), true);
    assert.equal(fake.calls.filter((args) => args[1] === 'remove').length, 1);
    assert.equal(fake.calls.filter((args) => args[1] === 'add').length, 0);
  });

  test(`${client}: native success followed by a failed process exit is reconciled from actual state`, async () => {
    const fake = fakeClient(client, { afterAdd: ({ registration }) => {
      if (registration.args[0].includes('/new/')) throw new Error('failed after committed write');
    } });
    fake.entries.set('lucy-work', fake.shape('lucy-work', oldRegistration));
    assert.deepEqual(await replaceConnection(client, 'lucy-work', oldRegistration, newRegistration, fake.config), { reused: false, replaced: true });
    assert.equal(matchesRegistration(fake.entries.get('lucy-work'), newRegistration), true);
  });
}

test('malformed native responses and unsupported Claude config variants stop without side effects', async () => {
  let writes = 0;
  await assert.rejects(addConnection('codex', 'lucy-work', oldRegistration, { run: async (_, args) => {
    if (args[1] === 'add') writes++;
    return { stdout: '{not a response' };
  } }), code('CLIENT_CONFIG_UNREADABLE'));
  assert.equal(writes, 0);
  await assert.rejects(inspectConnection('claude-code', 'lucy-work', { env: { CLAUDE_CONFIG_DIR: 'relative-config' } }), code('CLIENT_CONFIG_UNREADABLE'));
  await assert.rejects(inspectConnection('claude-code', 'lucy-work', { env: { CLAUDE_CONFIG_DIR: '/private/test', USE_STAGING_OAUTH: '1' } }), code('CLIENT_CONFIG_UNREADABLE'));
});

test('Claude inspection uses the explicitly isolated config directory and rejects file symlinks', async (t) => {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'lucy-claude-config-')));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const configFile = path.join(temp, '.claude.json');
  await fs.writeFile(configFile, JSON.stringify({ mcpServers: { 'lucy-work': claudeEntry(oldRegistration) }, userSentinel: true }));
  assert.equal(matchesRegistration(await inspectConnection('claude-code', 'lucy-work', { env: { CLAUDE_CONFIG_DIR: temp } }), oldRegistration), true);
  await fs.rename(configFile, path.join(temp, 'moved.json'));
  await fs.symlink(path.join(temp, 'moved.json'), configFile);
  await assert.rejects(inspectConnection('claude-code', 'lucy-work', { env: { CLAUDE_CONFIG_DIR: temp } }), code('CLIENT_CONFIG_UNREADABLE'));
});

test('isolated installed native clients preserve unrelated user config through add/replace/remove', {
  skip: process.env.LUCY_CONNECT_NATIVE_SMOKE !== '1',
}, async (t) => {
  const exec = promisify(execFile);
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'lucy-native-smoke-')));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const cwd = path.join(temp, 'neutral-workspace');
  await fs.mkdir(cwd);
  for (const client of ['codex', 'claude-code']) {
    const dir = path.join(temp, client);
    await fs.mkdir(dir);
    const env = { ...process.env, CODEX_HOME: dir, CLAUDE_CONFIG_DIR: dir,
      USE_STAGING_OAUTH: '', USE_LOCAL_OAUTH: '',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_AUTO_UPDATE: '1' };
    const options = { env, cwd };
    assert.match(await clientVersion(client, options), /^\d+\.\d+\.\d+/);
    if (client === 'codex') await fs.writeFile(path.join(dir, 'config.toml'), '[user_keep]\nsentinel = "preserve"\n');
    else await fs.writeFile(path.join(dir, '.claude.json'), JSON.stringify({ customUserField: { sentinel: 'preserve' }, mcpServers: {} }));
    const other = { command: process.execPath, args: ['unexecuted-other-server.mjs'] };
    await addConnection(client, 'other', other, options);
    await addConnection(client, 'lucy-work', oldRegistration, options);
    assert.equal(matchesRegistration(await inspectConnection(client, 'lucy-work', options), oldRegistration), true);
    await replaceConnection(client, 'lucy-work', oldRegistration, newRegistration, options);
    await removeConnection(client, 'lucy-work', newRegistration, options);
    assert.equal(await inspectConnection(client, 'lucy-work', options), null);
    assert.equal(matchesRegistration(await inspectConnection(client, 'other', options), other), true);
    if (client === 'codex') assert.match(await fs.readFile(path.join(dir, 'config.toml'), 'utf8'), /sentinel\s*=\s*"preserve"/);
    else assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, '.claude.json'), 'utf8')).customUserField, { sentinel: 'preserve' });
    // Explicitly use only the isolated environment even for the version probe.
    const command = client === 'codex' ? 'codex' : 'claude';
    await exec(command, ['--version'], { env, cwd, timeout: 20000 });
  }
});
