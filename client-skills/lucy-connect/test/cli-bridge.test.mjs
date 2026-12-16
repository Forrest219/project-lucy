import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { main } from '../scripts/lucy-connect.mjs';
import { buildPackage, verifyPackage } from '../scripts/package.mjs';
import { loadProfile } from '../scripts/lib/store.mjs';
import { matchesRegistration } from '../scripts/lib/native.mjs';

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOKEN = 'synthetic-forward-test-lucy-personal-token';

async function fixture(t) {
  const temporary = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'lucy cli forward ')));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const source = path.join(temporary, 'trusted-package');
  const release = await buildPackage({ sourceDir: SOURCE, outDir: source });
  await verifyPackage({ dir: source, expectedManifestSha256: release.manifestSha256 });
  const state = path.join(temporary, 'private state');
  const skill = path.join(temporary, 'skills', 'lucy-connect');
  const credential = path.join(temporary, '个人凭据 token.txt');
  await fs.writeFile(credential, TOKEN + '\n', { mode: 0o600 });
  const entries = new Map();
  entries.set('other-company-service', { command: 'other-program', args: ['keep'] });
  const registrations = [];
  let ordinaryOutput = '';
  const context = {
    credentialStoreMode: 'private-file',
    sourceDir: source,
    output: { write: (text) => { ordinaryOutput += text; } },
    error: { write: (text) => { ordinaryOutput += text; } },
    native: {
      clientBinary: (client) => client,
      clientVersion: async () => 'synthetic-adapter-1',
      inspectConnection: async (_client, name) => entries.get(name) ?? null,
      matchesRegistration,
      addConnection: async (client, name, registration) => {
        registrations.push({ client, name, registration });
        entries.set(name, { type: 'stdio', ...registration });
      },
      removeConnection: async (_client, name, expected) => {
        assert.ok(matchesRegistration(entries.get(name), expected));
        entries.delete(name);
      },
    },
  };
  return { temporary, source, state, skill, credential, context, entries, registrations, release, output: () => ordinaryOutput };
}

async function companyService(t) {
  let nextSession = 0;
  const sessions = new Set();
  const calls = [];
  const server = http.createServer(async (req, res) => {
    assert.equal(req.headers.authorization, `Bearer ${TOKEN}`);
    const session = req.headers['mcp-session-id'];
    if (req.method === 'DELETE') {
      assert.ok(sessions.has(session));
      calls.push({ method: 'DELETE', session });
      res.writeHead(204); res.end();
      return;
    }
    let bytes = '';
    for await (const chunk of req) bytes += chunk;
    const message = JSON.parse(bytes);
    calls.push({ method: message.method, id: message.id, session });
    let result;
    if (message.method === 'initialize') {
      assert.equal(session, undefined);
      const created = `forward-session-${++nextSession}`;
      sessions.add(created);
      res.setHeader('mcp-session-id', created);
      result = {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'synthetic-company-lucy', version: '0.42.0-test' },
        instructions: '此合成夹具只允许读取 East 范围；回答时保留来源。',
      };
    } else {
      assert.ok(sessions.has(session));
      assert.equal(req.headers['mcp-protocol-version'], '2025-03-26');
      if (!Object.hasOwn(message, 'id')) {
        res.writeHead(204); res.end();
        return;
      }
      if (message.method === 'tools/list') {
        result = { tools: [{ name: 'lucy_query', description: '读取授权合成数据', inputSchema: { type: 'object' } }] };
      } else {
        assert.equal(message.method, 'tools/call');
        assert.equal(message.params.name, 'lucy_query');
        assert.equal(message.params.arguments.region, 'East');
        result = {
          content: [{ type: 'text', text: '金额合计 300；来源 fixture.orders；范围 East。' }],
          structuredContent: { rows: [{ total: 300 }], source: 'fixture.orders', region: 'East' },
          isError: false,
        };
      }
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return { endpoint: `http://127.0.0.1:${server.address().port}/mcp`, calls, sessions };
}

function launchRegisteredClient(t, registration) {
  const child = spawn(registration.command, registration.args, { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const events = new EventEmitter();
  const messages = [];
  let buffer = '';
  let stdout = '';
  let stderr = '';
  let failure;
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
    buffer += chunk;
    for (;;) {
      const end = buffer.indexOf('\n');
      if (end < 0) break;
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      try {
        const message = JSON.parse(line);
        messages.push(message);
        events.emit('message', message);
      } catch (error) { failure = error; events.emit('message', null); }
    }
  });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.on('error', (error) => { failure = error; events.emit('message', null); });
  const exited = new Promise((resolve) => child.on('close', (code) => { resolve(code); events.emit('message', null); }));
  async function response(id) {
    for (;;) {
      if (failure) throw failure;
      const found = messages.find((message) => message.id === id);
      if (found) return found;
      if (child.exitCode !== null) throw new Error(`Registered runtime exited before reply; stderr=${stderr}`);
      await once(events, 'message', { signal: AbortSignal.timeout(3500) });
    }
  }
  return {
    send: (message) => child.stdin.write(JSON.stringify(message) + '\n'),
    response,
    async close() {
      child.stdin.end();
      const code = await exited;
      assert.equal(code, 0, stderr);
      assert.equal(stderr, '');
      assert.equal(stdout.includes(TOKEN), false);
      assert.equal(stderr.includes(TOKEN), false);
    },
  };
}

async function firstBusinessQuestion(t, registration) {
  const client = launchRegisteredClient(t, registration);
  client.send({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'independent-forward-test', version: '1' } } });
  const initialized = await client.response(0);
  assert.equal(initialized.result.instructions, '此合成夹具只允许读取 East 范围；回答时保留来源。');
  client.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  client.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
  const discovery = await client.response(1);
  assert.equal(discovery.result.tools[0].name, 'lucy_query');
  client.send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'lucy_query', arguments: { region: 'East', question: 'East 的金额合计是多少？请给来源。' } } });
  const answer = await client.response(2);
  assert.deepEqual(answer.result.structuredContent, { rows: [{ total: 300 }], source: 'fixture.orders', region: 'East' });
  assert.match(answer.result.content[0].text, /来源 fixture\.orders/u);
  await client.close();
}

for (const client of ['codex', 'claude-code']) {
  test(`${client}: install, remove only Skill, then cold-start the retained registered bridge and query with provenance`, { timeout: 12_000 }, async (t) => {
    const f = await fixture(t);
    const service = await companyService(t);
    await main(['install', '--client', client, '--profile', 'company', '--endpoint', service.endpoint, '--token-file', f.credential, '--skill-dir', f.skill, '--state-dir', f.state, '--manifest-sha256', f.release.manifestSha256], f.context);
    const profile = await loadProfile(f.state, 'company');
    assert.equal(profile.state, 'reload_pending');
    assert.equal(f.output().includes('query_verified'), false);
    assert.equal(f.output().includes(TOKEN), false);
    assert.equal(JSON.stringify(f.registrations).includes(TOKEN), false);
    assert.equal(profile.registration.args[0].startsWith(profile.runtimeDir + path.sep), true);
    for (const relative of ['scripts/lucy-connect.mjs', 'scripts/lib/store.mjs', 'scripts/lib/bridge.mjs', 'scripts/lib/native.mjs']) {
      assert.equal((await fs.stat(path.join(profile.runtimeDir, relative))).isFile(), true);
    }

    // Follow the actual stdio registration with a fresh child, not status().
    await firstBusinessQuestion(t, f.entries.get('lucy-company'));
    await main(['uninstall', '--profile', 'company', '--state-dir', f.state], f.context);
    await assert.rejects(fs.stat(f.skill), { code: 'ENOENT' });
    assert.ok(f.entries.has('lucy-company'));
    assert.equal(f.entries.get('other-company-service').command, 'other-program');
    await fs.rm(f.source, { recursive: true });
    await fs.rm(f.credential);

    // The source package and original credential input are also gone. A new
    // process has only retained runtime files plus the private profile.
    await firstBusinessQuestion(t, f.entries.get('lucy-company'));
    assert.equal(service.sessions.size, 2);
    assert.equal(service.calls.filter((call) => call.method === 'tools/call').length, 2);
    assert.equal(service.calls.filter((call) => call.method === 'DELETE').length, 2);
    assert.equal((await loadProfile(f.state, 'company')).state, 'reload_pending');
    assert.equal(f.output().includes(TOKEN), false);
    assert.equal(f.output().includes('query_verified'), false);
  });
}
